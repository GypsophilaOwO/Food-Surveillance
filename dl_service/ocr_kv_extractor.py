#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
营养成分表空间坐标 KV 结构化抽取与布局标注器 (Step 2 Upgrade)
---------------------------------------------------------------------------
1. 双语空间网格对齐器 + GB 28050 (1+4 / 每100g / 每份 / NRV%) 解析引擎：
   - 自动检测手机横竖拍旋转框并在需要时做 90°/270° 方向矫正；
   - 按 bounding box Y 轴重叠聚类同行、按 X 轴对齐表头列（每100g / 每份 / NRV%），
     避免将百分比 `18% NRV` 误抓成能量或钠含量；
   - 自动执行 `kJ -> kcal (/4.184)`、`钠 mg -> sodium_100g (/1000)`、`Salt g -> sodium_100g (*0.3937)`
     以及 `每份 -> 每100g` 等比例归一化。
2. 轻量级 Coordinate + Token BiGRU 布局序列标注器 (`ocr_nutrient_layout_tagger.pt`)：
   - 直接在 `dl_service/data/external/ocr_kv/off_nutrient_layout_kv.jsonl`
     （2,884 训练样本 / 199 独立测试样本，71 类 BIO 营养实体标签）上训练；
   - 输出实测 Token F1、Span 匹配率及核心字段 MAE，与坐标规则解析互为兜底。

运行训练与评测:
  python dl_service/ocr_kv_extractor.py --train --eval-end-to-end
"""

import argparse
import hashlib
import json
import os
import re
from collections import Counter
from statistics import median
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ARTIFACTS_DIR = os.path.join(BASE_DIR, "artifacts")
OCR_KV_JSONL = os.path.join(BASE_DIR, "data", "external", "ocr_kv", "off_nutrient_layout_kv.jsonl")
TAGGER_CKPT_PATH = os.path.join(ARTIFACTS_DIR, "ocr_nutrient_layout_tagger.pt")
METRICS_PATH = os.path.join(ARTIFACTS_DIR, "ocr_kv_metrics.json")

HASH_BUCKETS = 4096
NUM_SHAPE_FLAGS = 9


def _token_shape_flags(tok: str) -> List[float]:
    s = tok.lower().strip()
    return [
        1.0 if re.search(r"\d", s) else 0.0,
        1.0 if ("kcal" in s or "千卡" in s or "大卡" in s) else 0.0,
        1.0 if ("kj" in s or "千焦" in s) else 0.0,
        1.0 if re.search(r"(?:^|[\d.,])(?:mg|毫克)\b", s) or "mg" in s else 0.0,
        1.0 if (re.search(r"(?:^|[\d.,])g\b", s) or s.endswith("克")) else 0.0,
        1.0 if "%" in s else 0.0,
        1.0 if ("100" in s and ("g" in s or "ml" in s or "克" in s or "毫升" in s)) else 0.0,
        1.0 if ("serving" in s or "portion" in s or "每份" in s) else 0.0,
        1.0 if any("\u4e00" <= ch <= "\u9fff" for ch in s) else 0.0,
    ]


def _hash_token(tok: str, vocab: Dict[str, int]) -> int:
    s = re.sub(r"\s+", " ", tok.lower()).strip()
    if s in vocab:
        return vocab[s]
    # 归一化数字减少 OOV，同时保留结构
    norm = re.sub(r"\d+", "<num>", s)
    if norm in vocab:
        return vocab[norm]
    h = int(hashlib.md5(norm.encode("utf-8")).hexdigest(), 16) % HASH_BUCKETS
    return len(vocab) + h


class NutrientLayoutBiGRU(nn.Module):
    def __init__(self, total_vocab: int, num_labels: int, emb_dim: int = 48, hidden_dim: int = 96):
        super().__init__()
        self.tok_emb = nn.Embedding(total_vocab, emb_dim, padding_idx=0)
        in_dim = emb_dim + 6 + NUM_SHAPE_FLAGS
        self.in_proj = nn.Sequential(
            nn.Linear(in_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.GELU(),
        )
        self.gru = nn.GRU(
            hidden_dim, hidden_dim, num_layers=1, batch_first=True, bidirectional=True
        )
        self.head = nn.Sequential(
            nn.Dropout(0.15),
            nn.Linear(hidden_dim * 2, num_labels),
        )

    def forward(self, tok_ids: torch.Tensor, geo_feats: torch.Tensor) -> torch.Tensor:
        emb = self.tok_emb(tok_ids)
        x = torch.cat([emb, geo_feats], dim=-1)
        x = self.in_proj(x)
        h, _ = self.gru(x)
        return self.head(h)


def _featurize_sequence(
    tokens: List[str],
    bboxes: List[List[int]],
    vocab: Dict[str, int],
    max_seq: int = 256,
) -> Tuple[np.ndarray, np.ndarray, int]:
    n = min(len(tokens), len(bboxes), max_seq)
    ids = np.zeros(max_seq, dtype=np.int64)
    geo = np.zeros((max_seq, 6 + NUM_SHAPE_FLAGS), dtype=np.float32)

    prev_cx, prev_cy = 0.0, 0.0
    for i in range(n):
        tok = str(tokens[i])
        ids[i] = _hash_token(tok, vocab)
        x1, y1, x2, y2 = bboxes[i][:4]
        cx = ((x1 + x2) * 0.5) / 1000.0
        cy = ((y1 + y2) * 0.5) / 1000.0
        bw = max(0.0, (x2 - x1) / 1000.0)
        bh = max(0.0, (y2 - y1) / 1000.0)
        dx = cx - prev_cx if i > 0 else 0.0
        dy = cy - prev_cy if i > 0 else 0.0
        prev_cx, prev_cy = cx, cy
        flags = _token_shape_flags(tok)
        geo[i] = np.clip([cx, cy, bw, bh, dx, dy] + flags, -2.0, 2.0)
    return ids, geo, n


_TAGGER_CACHE: Optional[dict] = None


def load_layout_tagger(ckpt_path: str = TAGGER_CKPT_PATH) -> Optional[dict]:
    global _TAGGER_CACHE
    if _TAGGER_CACHE is not None:
        return _TAGGER_CACHE
    if not os.path.exists(ckpt_path):
        return None
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(ckpt_path, map_location=device, weights_only=False)
    model = NutrientLayoutBiGRU(
        total_vocab=len(ckpt["vocab"]) + HASH_BUCKETS,
        num_labels=len(ckpt["labels"]),
    ).to(device)
    model.load_state_dict(ckpt["model_state"])
    model.eval()
    _TAGGER_CACHE = {"ckpt": ckpt, "model": model, "device": device}
    return _TAGGER_CACHE


# ---------------------------------------------------------------------------
# 中英多语种单位规整 + 坐标表格解析核心
# ---------------------------------------------------------------------------
_OCR_UNIT_FIX_RE = re.compile(r"(?<=\d)\s*(?:kl|kd|k[i1])\b", re.IGNORECASE)
_CN_JUSTIFIED_FIXES: Tuple[Tuple[re.Pattern, str], ...] = (
    (re.compile(r"能\s+量"), "能量"),
    (re.compile(r"热\s+量"), "热量"),
    (re.compile(r"蛋\s*白\s+质|蛋\s+白\s*质"), "蛋白质"),
    (re.compile(r"饱\s*和\s*脂\s+肪|饱\s+和\s*脂\s*肪"), "饱和脂肪"),
    (re.compile(r"反\s*式\s*脂\s+肪|反\s+式\s*脂\s*肪"), "反式脂肪"),
    (re.compile(r"脂\s+肪"), "脂肪"),
    (re.compile(r"碳\s*水\s*化\s*合\s*物"), "碳水化合物"),
    (re.compile(r"膳\s*食\s*纤\s*维"), "膳食纤维"),
    (re.compile(r"毫\s+克"), "mg"),
    (re.compile(r"千\s+焦"), "kJ"),
    (re.compile(r"千\s+卡|大\s+卡"), "kcal"),
)


def _clean_ocr_numeric_noise(text: str) -> str:
    s = str(text).strip()
    for pat, repl in _CN_JUSTIFIED_FIXES:
        s = pat.sub(repl, s)
    s = _OCR_UNIT_FIX_RE.sub("kJ", s)
    # 仅修正常见 `10gl` -> `10g` 等粘连尾部（不影响常规单词）
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*g[l1]\b", r"\1g", s, flags=re.IGNORECASE)
    return s


def _parse_val_unit(raw: str) -> Optional[Tuple[float, str]]:
    s = _clean_ocr_numeric_noise(raw)
    m = re.search(
        r"([-+]?\d+(?:[.,]\d+)?)\s*(kcal|kj|千卡|大卡|千焦|mg|毫克|ug|µg|g|克|ml|毫升|%)?",
        s,
        re.IGNORECASE,
    )
    if not m:
        return None
    try:
        val = float(m.group(1).replace(",", "."))
    except Exception:
        return None
    unit = (m.group(2) or "").lower()
    unit_map = {"千卡": "kcal", "大卡": "kcal", "千焦": "kj", "毫克": "mg", "克": "g", "毫升": "ml", "µg": "ug"}
    unit = unit_map.get(unit, unit)
    return val, unit


def _clean_line_parse_kv(row_text: str) -> Dict[str, float]:
    """解析单行或带冒号的营养KV（覆盖中文GB 28050与欧洲/美标行内紧凑表达）"""
    s = _clean_ocr_numeric_noise(row_text)
    out: Dict[str, float] = {}

    # 1. 能量 (同时处理 kJ 与 kcal)
    if any(k in s.lower() for k in ("能量", "热量", "energy", "energie", "energia", "calor")):
        m_kcal = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:kcal|千卡|大卡)", s, re.I)
        m_kj = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:kj|千焦)", s, re.I)
        if m_kcal:
            v = float(m_kcal.group(1).replace(",", "."))
            if 0 <= v <= 950:
                out["energyKcal100g"] = round(v, 1)
        if m_kj:
            kj = float(m_kj.group(1).replace(",", "."))
            if 0 <= kj <= 4000:
                out["energyKj100g"] = round(kj, 1)
                if "energyKcal100g" not in out:
                    out["energyKcal100g"] = round(kj / 4.184, 1)
        elif "energyKcal100g" not in out:
            # 能量：320（无单位兜底，排除 %）
            m_bare = re.search(r"(?:能量|热量|energy|energie)\s*[:：]?\s*(\d+(?:[.,]\d+)?)(?!\s*%)", s, re.I)
            if m_bare:
                v = float(m_bare.group(1).replace(",", "."))
                if 350 <= v <= 3900:
                    out["energyKj100g"] = round(v, 1)
                    out["energyKcal100g"] = round(v / 4.184, 1)
                elif 0 <= v <= 950:
                    out["energyKcal100g"] = round(v, 1)

    # 2. 常见宏量与钠/盐字段按关键词正则（支持同行多个字段并排或紧凑拼接）
    patterns = [
        ("saturatedFat100g", r"(?:饱和脂肪(?:酸)?|saturated\s*fat|acides?\s*gras\s*satur[eé]s?|ges[aä]ttigte|nasycen[eé])", 0.0, 100.0),
        ("transFat100g", r"(?:反式脂肪(?:酸)?|trans\s*fat)", 0.0, 50.0),
        ("fat100g", r"(?<!饱和)(?<!反式)(?:总?脂肪|fat|fett|lipides|mati[eè]res?\s*grasses?|tuky)", 0.0, 100.0),
        ("sugars100g", r"(?:其中\s*糖|糖分?|sugars?|sucres?|zucker|cukry)", 0.0, 100.0),
        ("carbohydrates100g", r"(?:碳水化合物|碳水|carbohydrates?|glucides?|kohlenhydrate|sacharidy)", 0.0, 100.0),
        ("fiber100g", r"(?:膳食纤维|纤维素?|fiber|fibre|ballaststoffe)", 0.0, 100.0),
        ("proteins100g", r"(?:蛋白质|蛋白|proteins?|prot[eé]ines?|eiwei[sß]|b[ií]lkoviny)", 0.0, 100.0),
    ]
    for key, label_pat, lo, hi in patterns:
        m = re.search(label_pat + r"[^0-9\n]{0,18}?(\d+(?:[.,]\d+)?)\s*(mg|毫克|g|克)?(?!\s*%)", s, re.I)
        if m:
            val = float(m.group(1).replace(",", "."))
            unit = (m.group(2) or "g").lower()
            if unit in ("mg", "毫克"):
                val = val / 1000.0
            if lo <= val <= hi:
                out[key] = round(val, 2)

    # 3. 钠 (mg/g) 与食盐 Salt (g -> Na)
    # Do not cross another field name or read an NRV percentage as mass.
    m_na = re.search(
        r"(?<![a-z])(?:钠|sodium|natrium)[\s:：/]*"
        r"(?:[（(]?(mg|毫克|g|克)[）)]?[\s:：/]*)?"
        r"(\d+(?:[.,]\d+)?)(?!\d|[.,]\d|\s*%)\s*(mg|毫克|g|克)?", s, re.I)
    if m_na and re.search(r"[钙铁锌钾镁磷硒铜锰]\s*$", s[:m_na.start()]):
        m_na = None  # two adjacent headings, no row geometry to separate them
    if m_na:
        v = float(m_na.group(2).replace(",", "."))
        u = (m_na.group(3) or m_na.group(1) or ("mg" if "钠" in s and v >= 10 else "g")).lower()
        na_g = v / 1000.0 if u in ("mg", "毫克") else v
        if 0.0 <= na_g <= 40.0:
            out["sodium100g"] = round(na_g, 3)
            out["sodiumMg100g"] = round(na_g * 1000.0, 1)
    else:
        m_salt = re.search(r"(?:食盐|盐分?|salt|sel|salz|s[uů]l)\b[^0-9\n]{0,14}?(\d+(?:[.,]\d+)?)\s*(mg|毫克|g|克)?(?!\s*%)", s, re.I)
        if m_salt:
            v = float(m_salt.group(1).replace(",", "."))
            u = (m_salt.group(2) or "g").lower()
            salt_g = v / 1000.0 if u in ("mg", "毫克") else v
            na_g = salt_g * 0.3937
            if 0.0 <= na_g <= 40.0:
                out["salt100g"] = round(salt_g, 3)
                out["sodium100g"] = round(na_g, 3)
                out["sodiumMg100g"] = round(na_g * 1000.0, 1)

    return out


def _table_slope(boxes: List[Any]) -> float:
    """Estimate the table baseline from nutrient headings, not side-panel text."""
    slopes = []
    for entry in boxes:
        if len(entry) < 2 or not entry[0] or len(entry[0]) != 4:
            continue
        text = _clean_ocr_numeric_noise(str(entry[1]))
        if not any(pattern.fullmatch(text) for _, pattern in _BARE_LABEL_PATTERNS):
            continue
        a, b, c, d = [(float(p[0]), float(p[1])) for p in entry[0]]
        dx = (b[0] - a[0]) + (c[0] - d[0])
        if dx > 0:
            slope = ((b[1] - a[1]) + (c[1] - d[1])) / dx
            if abs(slope) <= 0.35:
                slopes.append(slope)
    if len(slopes) < 3:
        return 0.0
    center = median(slopes)
    return center if median(abs(v - center) for v in slopes) <= 0.04 else 0.0


def _split_mineral_labels(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Split a tall two-mineral box only with two aligned, unit-bearing values."""
    values = [c for c in items if re.fullmatch(r"\d+(?:[.,]\d+)?\s*(?:mg|毫克)", c["text"], re.I)]
    result = []
    for label in items:
        text = re.sub(r"\s+", "", label["text"])
        h = label["h"]
        if h > 1.3 * label["w"] and re.fullmatch(r"钠[钙铁锌钾镁磷]|[钙铁锌钾镁磷]钠", text):
            nearby = sorted((v for v in values if label["x2"] < v["cx"] < label["x2"] + 5 * h
                             and abs(v["cy"] - label["cy"]) < h / 2), key=lambda v: v["cy"])
            if len(nearby) == 2:
                top, bottom = nearby
                if (abs(top["cx"] - bottom["cx"]) <= h / 3 and
                        top["cy"] < label["cy"] - h / 10 and bottom["cy"] > label["cy"] + h / 10 and
                        0.3 * h < bottom["cy"] - top["cy"] < 0.8 * h):
                    for name, value in zip(text, nearby):
                        result.append({**label, "text": name, "cy": value["cy"], "h": h / 2})
                    continue
        result.append(label)
    return result


def cluster_ocr_rows(raw_ocr_boxes: List[Any]) -> List[Dict[str, Any]]:
    """
    将 RapidOCR 返回的四点多边形框 `[(box, text, conf), ...]` 按空间 Y 坐标聚类成逻辑行，
    同一行内按 X 轴从左到右排列，保留表头与数值的横向对应关系。
    """
    items = []
    for entry in raw_ocr_boxes:
        if len(entry) < 2:
            continue
        box, txt = entry[0], str(entry[1]).strip()
        if not txt or not box:
            continue
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        x1, y1, x2, y2 = min(xs), min(ys), max(xs), max(ys)
        items.append({
            "text": txt,
            "x1": x1, "y1": y1, "x2": x2, "y2": y2,
            "cx": 0.5 * (x1 + x2), "cy": 0.5 * (y1 + y2),
            "w": max(1.0, x2 - x1), "h": max(1.0, y2 - y1),
        })

    if not items:
        return []

    # Project row centres onto the vertical axis of the table. Keep the raw
    # coordinates unchanged for column selection and the layout model.
    slope = _table_slope(raw_ocr_boxes)
    for item in items:
        item["cy"] -= slope * item["cx"]
    items = _split_mineral_labels(items)
    items.sort(key=lambda r: (r["cy"], r["x1"]))
    rows: List[Dict[str, Any]] = []
    for it in items:
        placed = False
        for row in reversed(rows[-4:]):
            tol = max(10.0, 0.58 * min(it["h"], row["avg_h"]))
            if abs(it["cy"] - row["avg_cy"]) <= tol:
                row["cells"].append(it)
                n = len(row["cells"])
                row["avg_cy"] = sum(c["cy"] for c in row["cells"]) / n
                row["avg_h"] = sum(c["h"] for c in row["cells"]) / n
                placed = True
                break
        if not placed:
            rows.append({"avg_cy": it["cy"], "avg_h": it["h"], "cells": [it]})

    for row in rows:
        row["cells"].sort(key=lambda c: c["x1"])
        # 剔除最末列纯 NRV 百分比干扰项后再拼接用于单行解析，完整保留 cells 备查
        non_pct = [c["text"] for c in row["cells"] if not re.fullmatch(r"\d+(?:[.,]\d+)?\s*%", c["text"].strip())]
        row["clean_row_text"] = "  ".join(non_pct if non_pct else [c["text"] for c in row["cells"]])
        row["full_row_text"] = "  ".join(c["text"] for c in row["cells"])
    return rows


def detect_needs_rotation(raw_ocr_boxes: List[Any]) -> Optional[int]:
    """检测是否整张包装被横拍导致文本竖排（长框高 > 宽）。返回 PIL transpose 角度（90 / 270）或 None。"""
    vertical_boxes = 0
    long_boxes = 0
    for entry in raw_ocr_boxes:
        if len(entry) < 2:
            continue
        box, txt = entry[0], str(entry[1]).strip()
        if len(txt) < 3:
            continue
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        bw, bh = max(xs) - min(xs), max(ys) - min(ys)
        long_boxes += 1
        if bh > bw * 1.45:
            vertical_boxes += 1
    if long_boxes >= 4 and vertical_boxes / long_boxes >= 0.55:
        return 90
    return None


_HEADER_BASIS_RE = re.compile(r"^(?:每|per|pour)?\s*100\s*(?:g|克|ml|毫升)\s*[:：)）]?$", re.IGNORECASE)


def _decode_tagger_outputs(
    tokens: List[str],
    pred_labels: List[str],
) -> Dict[str, float]:
    """将 BiGRU 布局预测出的 B-/I- 标签转成标准化营养 KV（支持 per 100g 优先，缺失时按 serving size 折算）"""
    spans: Dict[str, List[str]] = {}
    cur_ent: Optional[str] = None
    buf: List[str] = []

    def flush():
        nonlocal cur_ent, buf
        if cur_ent and buf:
            joined = " ".join(buf).strip()
            # 过滤表头基准词（如 "每100g" / "100g" / "100ml"）被误标为膳食纤维或脂肪等营养素
            if not _HEADER_BASIS_RE.match(joined) and "营养成分表" not in joined:
                spans.setdefault(cur_ent, []).append(joined)
        cur_ent, buf = None, []

    for tok, lab in zip(tokens, pred_labels):
        t = str(tok).replace("\n", " ").strip()
        if lab == "O":
            flush()
        elif lab.startswith("B-"):
            flush()
            cur_ent = lab[2:]
            buf.append(t)
        elif lab.startswith("I-") and cur_ent == lab[2:]:
            buf.append(t)
        else:
            flush()
    flush()

    def _first_num(ent: str) -> Optional[Tuple[float, str]]:
        for sp in spans.get(ent, []):
            parsed = _parse_val_unit(sp)
            if parsed is not None:
                return parsed
        return None

    res: Dict[str, float] = {}
    # 100g 直接字段
    direct_100g = [
        ("ENERGY_KCAL_100G", "energyKcal100g", "kcal", 0.0, 950.0),
        ("ENERGY_KJ_100G", "energyKj100g", "kj", 0.0, 4000.0),
        ("FAT_100G", "fat100g", "g", 0.0, 100.0),
        ("SATURATED_FAT_100G", "saturatedFat100g", "g", 0.0, 100.0),
        ("TRANS_FAT_100G", "transFat100g", "g", 0.0, 50.0),
        ("CARBOHYDRATES_100G", "carbohydrates100g", "g", 0.0, 100.0),
        ("SUGARS_100G", "sugars100g", "g", 0.0, 100.0),
        ("FIBER_100G", "fiber100g", "g", 0.0, 100.0),
        ("PROTEINS_100G", "proteins100g", "g", 0.0, 100.0),
        ("SODIUM_100G", "sodium100g", "g_from_mg_or_g", 0.0, 40.0),
        ("SALT_100G", "salt100g", "g", 0.0, 100.0),
    ]
    for ent, out_k, mode, lo, hi in direct_100g:
        parsed = _first_num(ent)
        if not parsed:
            continue
        val, unit = parsed
        if mode == "g_from_mg_or_g":
            if unit == "mg" or (unit == "" and val >= 15):
                val = val / 1000.0
        elif unit == "mg" and mode == "g":
            val = val / 1000.0
        if lo <= val <= hi:
            res[out_k] = round(val, 3 if "sodium" in out_k or "salt" in out_k else 2)

    if "energyKcal100g" not in res and "energyKj100g" in res:
        res["energyKcal100g"] = round(res["energyKj100g"] / 4.184, 1)
    if "sodium100g" not in res and "salt100g" in res:
        res["sodium100g"] = round(res["salt100g"] * 0.3937, 3)

    # 若缺 100g 但有明确 serving size + serving 值，则折算到 per 100g
    sv_parsed = _first_num("SERVING_SIZE")
    if sv_parsed and sv_parsed[0] > 0:
        sv_g = sv_parsed[0] if sv_parsed[1] in ("g", "ml", "") else None
        if sv_g and 1.0 <= sv_g <= 1000.0:
            scale = 100.0 / sv_g
            for s_ent, out_k, lo, hi in [
                ("ENERGY_KCAL_SERVING", "energyKcal100g", 0.0, 950.0),
                ("FAT_SERVING", "fat100g", 0.0, 100.0),
                ("SATURATED_FAT_SERVING", "saturatedFat100g", 0.0, 100.0),
                ("CARBOHYDRATES_SERVING", "carbohydrates100g", 0.0, 100.0),
                ("SUGARS_SERVING", "sugars100g", 0.0, 100.0),
                ("PROTEINS_SERVING", "proteins100g", 0.0, 100.0),
                ("SODIUM_SERVING", "sodium100g", 0.0, 40.0),
                ("SALT_SERVING", "salt100g", 0.0, 100.0),
            ]:
                if out_k in res:
                    continue
                p = _first_num(s_ent)
                if p:
                    val, unit = p
                    if out_k == "sodium100g" and (unit == "mg" or (unit == "" and val >= 15)):
                        val = val / 1000.0
                    elif unit == "mg" and out_k != "energyKcal100g":
                        val = val / 1000.0
                    scaled = val * scale
                    if lo <= scaled <= hi:
                        res[out_k] = round(scaled, 3 if "sodium" in out_k else 2)
            if "sodium100g" not in res and "salt100g" in res:
                res["sodium100g"] = round(res["salt100g"] * 0.3937, 3)

    return res


def predict_tokens_with_layout_tagger(
    tokens: List[str],
    bboxes_1000: List[List[int]],
) -> Dict[str, float]:
    bundle = load_layout_tagger()
    if bundle is None or not tokens:
        return {}
    ckpt = bundle["ckpt"]
    model = bundle["model"]
    device = bundle["device"]
    vocab = ckpt["vocab"]
    labels = ckpt["labels"]
    max_seq = int(ckpt.get("max_seq", 256))

    ids, geo, valid_n = _featurize_sequence(tokens, bboxes_1000, vocab, max_seq=max_seq)
    tok_t = torch.from_numpy(ids[None, :]).to(device)
    geo_t = torch.from_numpy(geo[None, :, :]).to(device)
    with torch.no_grad():
        logits = model(tok_t, geo_t)[0, :valid_n]
        pred_ids = logits.argmax(dim=-1).cpu().tolist()
    pred_labels = [labels[i] for i in pred_ids]
    return _decode_tagger_outputs(tokens[:valid_n], pred_labels)


_SERVING_BASIS_RE = re.compile(
    r"(?:每\s*(?:份|袋|包|瓶|罐|盒|支|杯|块|条|粒)|per\s*serving|serving\s*size)\s*[（(]?\s*(\d+(?:\.\d+)?)\s*(g|克|ml|毫升)\s*[)）]?",
    re.IGNORECASE,
)
_PER_100_HEADER_RE = re.compile(r"(?:每\s*100\s*(?:g|克|ml|毫升)|per\s*100\s*(?:g|ml)|100\s*(?:g|克|ml|毫升))", re.IGNORECASE)
_BARE_LABEL_PATTERNS: Tuple[Tuple[str, re.Pattern], ...] = (
    ("energy", re.compile(r"^(?:能量|热量|energy|energie|calor(?:ies|ías)?)\s*[:：]?$", re.I)),
    ("saturatedFat100g", re.compile(r"^(?:饱和脂肪(?:酸)?|saturated\s*fat)\s*[:：]?$", re.I)),
    ("transFat100g", re.compile(r"^(?:反式脂肪(?:酸)?|trans\s*fat)\s*[:：]?$", re.I)),
    ("fat100g", re.compile(r"^(?:总?脂肪|fat|fett|lipides)\s*[:：]?$", re.I)),
    ("carbohydrates100g", re.compile(r"^(?:碳水化合物|碳水|carbohydrates?|glucides?)\s*[:：]?$", re.I)),
    ("sugars100g", re.compile(r"^(?:其中\s*糖|糖分?|sugars?|sucres?)\s*[:：]?$", re.I)),
    ("fiber100g", re.compile(r"^(?:膳食纤维|纤维素?|fiber|fibre)\s*[:：]?$", re.I)),
    ("proteins100g", re.compile(r"^(?:蛋白质|蛋白|proteins?|prot[eé]ines?)\s*[:：]?$", re.I)),
    ("sodium100g", re.compile(r"^(?:钠|sodium|natrium)\s*[:：]?$", re.I)),
)


def _detect_gb28050_columns_and_serving(rows: List[Dict[str, Any]], full_text: str) -> Dict[str, Any]:
    """检测 GB 28050 表头列位置（每100g/100mL vs 每份XXg vs NRV%）及是否需要每份折算。"""
    col_100_x: Optional[float] = None
    col_serv_x: Optional[float] = None
    serving_g: Optional[float] = None
    serving_unit: str = "g"
    serving_raw: Optional[str] = None

    has_100g = bool(re.search(r"100\s*(?:g|克)", full_text, re.I))
    has_100ml = bool(re.search(r"100\s*(?:ml|毫升)", full_text, re.I))

    m_serv = _SERVING_BASIS_RE.search(full_text)
    if m_serv:
        try:
            sv = float(m_serv.group(1))
            if 1.0 <= sv <= 1500.0:
                serving_g = sv
                raw_u = m_serv.group(2).lower()
                serving_unit = "mL" if raw_u in ("ml", "毫升") else "g"
                serving_raw = f"{int(sv) if sv.is_integer() else sv}{serving_unit}"
        except Exception:
            serving_g = None

    for row in rows[:8]:
        for cell in row["cells"]:
            ct = _clean_ocr_numeric_noise(cell["text"])
            if col_100_x is None and _PER_100_HEADER_RE.search(ct):
                col_100_x = cell["cx"]
            if col_serv_x is None and _SERVING_BASIS_RE.search(ct):
                col_serv_x = cell["cx"]

    return {
        "has_100": has_100g or has_100ml,
        "is_ml": has_100ml or (not has_100g and serving_unit == "mL"),
        "col_100_x": col_100_x,
        "col_serv_x": col_serv_x,
        "serving_g": serving_g,
        "serving_raw": serving_raw,
        "needs_serving_scale": (not has_100g and not has_100ml and serving_g is not None),
    }


def _select_preferred_row_text(row: Dict[str, Any], col_100_x: Optional[float], col_serv_x: Optional[float]) -> str:
    """双列表（每100g + 每份）共存时，按 X 坐标优先保留靠向每100g列的数值单元格，剔除每份列与 NRV% 列干扰。"""
    cells = row["cells"]
    if col_100_x is None or col_serv_x is None or abs(col_100_x - col_serv_x) < 25.0 or len(cells) < 3:
        return row["clean_row_text"]

    kept: List[str] = []
    for c in cells:
        txt = c["text"].strip()
        if re.fullmatch(r"\d+(?:[.,]\d+)?\s*%", txt):
            continue
        is_numeric_cell = bool(re.fullmatch(r"[-+]?\d+(?:[.,]\d+)?\s*(?:kcal|kj|千卡|大卡|千焦|mg|毫克|ug|µg|g|克|ml|毫升)?", _clean_ocr_numeric_noise(txt), re.I))
        if is_numeric_cell:
            dist_100 = abs(c["cx"] - col_100_x)
            dist_serv = abs(c["cx"] - col_serv_x)
            if dist_serv + 12.0 < dist_100:
                continue
        kept.append(txt)
    return "  ".join(kept) if kept else row["clean_row_text"]


def _scale_kv_to_per_100(kv: Dict[str, float], serving_g: float) -> Dict[str, float]:
    """将按每份(serving_g)抽取的营养成分表数值等比例折算至每100g/100mL，并执行生理边界防护。"""
    if serving_g <= 0:
        return kv
    scale = 100.0 / serving_g
    bounds = {
        "energyKcal100g": (0.0, 950.0, 1),
        "energyKj100g": (0.0, 4000.0, 1),
        "fat100g": (0.0, 100.0, 2),
        "saturatedFat100g": (0.0, 100.0, 2),
        "transFat100g": (0.0, 50.0, 2),
        "carbohydrates100g": (0.0, 100.0, 2),
        "sugars100g": (0.0, 100.0, 2),
        "fiber100g": (0.0, 100.0, 2),
        "proteins100g": (0.0, 100.0, 2),
        "sodium100g": (0.0, 40.0, 3),
        "salt100g": (0.0, 100.0, 3),
    }
    scaled_out: Dict[str, float] = {}
    for k, v in kv.items():
        if k == "sodiumMg100g":
            continue
        if k in bounds:
            lo, hi, digits = bounds[k]
            sv = float(v) * scale
            if lo <= sv <= hi:
                scaled_out[k] = round(sv, digits)
        else:
            scaled_out[k] = v
    if "energyKcal100g" not in scaled_out and "energyKj100g" in scaled_out:
        scaled_out["energyKcal100g"] = round(scaled_out["energyKj100g"] / 4.184, 1)
    if "sodium100g" in scaled_out:
        scaled_out["sodiumMg100g"] = round(scaled_out["sodium100g"] * 1000.0, 1)
    return scaled_out


def extract_nutrition_kv_from_boxes(
    raw_ocr_boxes: List[Any],
    img_width: int = 1000,
    img_height: int = 1000,
) -> Dict[str, Any]:
    """
    从 RapidOCR 原始框中精准抽取营养成分表数值字典（双路互补）：
    1. 空间同行坐标 + 双列表头列对齐 + GB 28050（每100g/每100mL/每份折算/NRV%过滤）与跨行错位配对；
    2. 训练于 2,884 条 OFF Layout 数据集的 BiGRU 布局序列标注器（强力补全欧标/美标复杂多列排版）。
    """
    rows = cluster_ocr_rows(raw_ocr_boxes)
    kv: Dict[str, float] = {}

    full_text = "\n".join(_clean_ocr_numeric_noise(r["full_row_text"]) for r in rows)
    meta = _detect_gb28050_columns_and_serving(rows, full_text)
    if meta["needs_serving_scale"] and meta["serving_raw"]:
        basis = f"每份({meta['serving_raw']})折算每100{'mL' if meta['is_ml'] else 'g'}"
    elif meta["is_ml"]:
        basis = "每100mL"
    else:
        basis = "每100g"

    # 1. 行级空间对齐解析（双列优先选择每100g列）
    row_matched_keys: List[set] = []
    for idx, row in enumerate(rows):
        row_txt = _select_preferred_row_text(row, meta["col_100_x"], meta["col_serv_x"])
        parsed_row = _clean_line_parse_kv(row_txt)
        row_keys = set(parsed_row.keys())
        for k, v in parsed_row.items():
            if k not in kv:
                kv[k] = v

        # 1b. 弯曲/倾斜包装导致的“标签在上一行、数值在下一行”邻行补配对
        if not parsed_row and idx + 1 < len(rows):
            cleaned_cur = _clean_ocr_numeric_noise(row_txt)
            next_txt = _clean_ocr_numeric_noise(_select_preferred_row_text(rows[idx + 1], meta["col_100_x"], meta["col_serv_x"]))
            if (any(pat.match(cleaned_cur) for _, pat in _BARE_LABEL_PATTERNS)
                    and re.match(r"^\d+(?:[.,]\d+)?\s*(?:mg|毫克|g|克|kj|千焦|kcal|千卡)(?![a-z])", next_txt, re.I)):
                paired = _clean_line_parse_kv(f"{cleaned_cur} {next_txt}")
                for k, v in paired.items():
                    if k not in kv:
                        kv[k] = v
                        row_keys.add(k)
        row_matched_keys.append(row_keys)

    # 1c. 仅在整表没有其他矿物质且只有一个无标签毫克值时尝试补齐缺失的钠标签。
    cjk_chars = sum(1 for ch in full_text if "\u4e00" <= ch <= "\u9fff")
    # A tight crop can contain just one or two Chinese headings. The western
    # layout model otherwise fills missing fields from neighbouring numbers.
    is_cn_dominant = cjk_chars >= 6 or bool(re.search(
        r"营养成分|能量|蛋白质|脂肪|碳水|毫克|千焦|[钠钙铁锌钾镁磷硒铜锰]", full_text,
    ))
    if is_cn_dominant and sum(1 for k in ("energyKcal100g", "proteins100g", "fat100g", "carbohydrates100g") if k in kv) >= 2:
        if "sodium100g" not in kv and not re.search(
            r"[钠钙铁锌钾镁磷硒铜锰]|维生素|维他命|胆固醇|烟酸|叶酸|泛酸|牛磺酸|咖啡因|"
            r"sodium|calcium|iron|potassium|vitamin|cholesterol", full_text, re.I,
        ):
            matches = re.findall(r"(\d+(?:[.,]\d+)?)\s*(?:mg|毫克)", full_text, re.I)
            if len(matches) == 1 and re.search(
                r"(?m)^[ \t]*\d+(?:[.,]\d+)?\s*(?:mg|毫克)(?:[ \t]+\d+(?:[.,]\d+)?\s*%)?[ \t]*$", full_text, re.I,
            ):
                v_mg = float(matches[0].replace(",", "."))
                if 0.0 <= v_mg <= 15000.0:
                    kv["sodium100g"] = round(v_mg / 1000.0, 3)
                    kv["sodiumMg100g"] = round(v_mg, 1)

        # 若“脂肪”2字被小图漏检，但已匹配蛋白质与碳水化合物且其间存在未匹配克数行且满足 GB 28050 NRV(60g) 一致性校验
        if "fat100g" not in kv and "proteins100g" in kv and "carbohydrates100g" in kv:
            prot_rows = [i for i, ks in enumerate(row_matched_keys) if "proteins100g" in ks]
            carb_rows = [i for i, ks in enumerate(row_matched_keys) if "carbohydrates100g" in ks]
            if prot_rows and carb_rows and prot_rows[0] + 1 < carb_rows[0]:
                for mid_i in range(prot_rows[0] + 1, carb_rows[0]):
                    if row_matched_keys[mid_i]:
                        continue
                    row_txt = _clean_ocr_numeric_noise(_select_preferred_row_text(rows[mid_i], meta["col_100_x"], meta["col_serv_x"]))
                    m_g = re.search(r"(?<![a-z0-9.])(\d+(?:[.,]\d+)?)\s*(?:g|克)(?!\s*%)", row_txt, re.I)
                    m_pct = re.search(r"(\d+(?:[.,]\d+)?)\s*%", rows[mid_i]["full_row_text"])
                    if m_g:
                        v_g = float(m_g.group(1).replace(",", "."))
                        nrv_ok = True
                        if m_pct and not (meta["col_100_x"] and meta["col_serv_x"]):
                            pct_val = float(m_pct.group(1).replace(",", "."))
                            nrv_ok = abs((v_g / 60.0) * 100.0 - pct_val) <= 4.5
                        if 0.0 <= v_g <= 100.0 and nrv_ok:
                            kv["fat100g"] = round(v_g, 2)
                            break

    # 若仅含“每份(XXg/mL)”且无“每100g/mL”列，将规则抽取结果归一化到每100g/mL
    if meta["needs_serving_scale"] and meta["serving_g"] and kv:
        kv = _scale_kv_to_per_100(kv, float(meta["serving_g"]))

    # 2. 对多列紧凑英文/欧标包装运行 trained BiGRU Layout Tagger 补充缺失字段
    tagger_kv: Dict[str, float] = {}
    if not is_cn_dominant and re.search(r"[a-zA-ZÀ-ž]{4,}", full_text):
        tokens: List[str] = []
        bboxes_1000: List[List[int]] = []
        w_norm = max(1.0, float(img_width))
        h_norm = max(1.0, float(img_height))
        for row in rows:
            # 跳过纯表头锚点行，防止表头 "100g" 被误抓为实体值
            if re.search(r"^(?:营养成分表?|nutrition\s*facts|valeurs\s*nutritionnelles).*100\s*(?:g|克|ml|毫升)", row["clean_row_text"], re.I):
                continue
            for cell in row["cells"]:
                if _HEADER_BASIS_RE.match(cell["text"].strip()):
                    continue
                sub_toks = [t for t in re.split(r"\s+", _clean_ocr_numeric_noise(cell["text"])) if t]
                if not sub_toks:
                    continue
                bx1 = int(np.clip(cell["x1"] / w_norm * 1000.0, 0, 1000))
                by1 = int(np.clip(cell["y1"] / h_norm * 1000.0, 0, 1000))
                bx2 = int(np.clip(cell["x2"] / w_norm * 1000.0, 0, 1000))
                by2 = int(np.clip(cell["y2"] / h_norm * 1000.0, 0, 1000))
                for st in sub_toks:
                    tokens.append(st)
                    bboxes_1000.append([bx1, by1, bx2, by2])

        tagger_kv = predict_tokens_with_layout_tagger(tokens, bboxes_1000)

    used_tagger = False
    for k, v in tagger_kv.items():
        if k not in kv:
            kv[k] = v
            used_tagger = True

    if "energyKcal100g" not in kv and "energyKj100g" in kv:
        kv["energyKcal100g"] = round(kv["energyKj100g"] / 4.184, 1)
    if "sodium100g" in kv and "sodiumMg100g" not in kv:
        kv["sodiumMg100g"] = round(kv["sodium100g"] * 1000.0, 1)

    core_fields = [k for k in (
        "energyKcal100g", "proteins100g", "fat100g", "saturatedFat100g",
        "carbohydrates100g", "sugars100g", "fiber100g", "sodium100g"
    ) if k in kv]

    parse_method = (
        "营养表坐标与版面联合实测抽取"
        if (used_tagger and len(core_fields) > len(tagger_kv))
        else ("智能版面实测抽取" if used_tagger else ("营养表坐标实测抽取" if core_fields else "未检出营养表(品类均值回退)"))
    )

    out_dict: Dict[str, Any] = {
        **kv,
        "nutritionBasis": basis,
        "parseMethod": parse_method,
        "fieldsMatched": core_fields,
        "structuredRowTexts": [r["clean_row_text"] for r in rows],
    }
    if meta["serving_raw"]:
        out_dict["servingSizeRaw"] = meta["serving_raw"]
    return out_dict


def train_and_evaluate_layout_tagger(epochs: int = 12, batch_size: int = 32):
    if not os.path.exists(OCR_KV_JSONL):
        raise FileNotFoundError(f"找不到布局训练文件 {OCR_KV_JSONL}，请先运行 prepare_external_datasets.py")

    train_recs, test_recs = [], []
    with open(OCR_KV_JSONL, "r", encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            if r["split"] == "train":
                train_recs.append(r)
            else:
                test_recs.append(r)

    # 构建词表与标签词表
    tok_cnt = Counter()
    label_set = {"O"}
    for r in train_recs:
        for t in r["tokens"]:
            norm = re.sub(r"\d+", "<num>", re.sub(r"\s+", " ", str(t).lower()).strip())
            tok_cnt[norm] += 1
        for lab in r["ner_labels"]:
            label_set.add(lab)

    labels = ["O"] + sorted(l for l in label_set if l != "O")
    label2id = {l: i for i, l in enumerate(labels)}
    vocab = {"<pad>": 0}
    for tok, c in tok_cnt.most_common(1200):
        if c >= 2 and tok not in vocab:
            vocab[tok] = len(vocab)

    max_seq = 256

    def build_tensors(recs: List[dict]):
        n = len(recs)
        ids_arr = np.zeros((n, max_seq), dtype=np.int64)
        geo_arr = np.zeros((n, max_seq, 6 + NUM_SHAPE_FLAGS), dtype=np.float32)
        y_arr = np.full((n, max_seq), -100, dtype=np.int64)
        lens = np.zeros(n, dtype=np.int64)
        for i, r in enumerate(recs):
            ids, geo, ln = _featurize_sequence(r["tokens"], r["bboxes"], vocab, max_seq=max_seq)
            ids_arr[i] = ids
            geo_arr[i] = geo
            lens[i] = ln
            for j in range(ln):
                y_arr[i, j] = label2id.get(r["ner_labels"][j], 0)
        return ids_arr, geo_arr, y_arr, lens

    tr_ids, tr_geo, tr_y, _ = build_tensors(train_recs)
    te_ids, te_geo, te_y, te_lens = build_tensors(test_recs)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.manual_seed(42)
    model = NutrientLayoutBiGRU(total_vocab=len(vocab) + HASH_BUCKETS, num_labels=len(labels)).to(device)
    # 给非 'O' 营养标签适当加权以克服前景稀疏
    cls_weights = torch.ones(len(labels), dtype=torch.float32, device=device)
    cls_weights[0] = 0.35
    criterion = nn.CrossEntropyLoss(weight=cls_weights, ignore_index=-100)
    opt = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-4)

    n_tr = len(tr_ids)
    for ep in range(1, epochs + 1):
        model.train()
        perm = np.random.permutation(n_tr)
        tot_loss = 0.0
        for st in range(0, n_tr, batch_size):
            idx = perm[st:st + batch_size]
            xb = torch.tensor(tr_ids[idx], dtype=torch.long, device=device)
            gb = torch.tensor(tr_geo[idx], dtype=torch.float32, device=device)
            yb = torch.tensor(tr_y[idx], dtype=torch.long, device=device)
            opt.zero_grad()
            logits = model(xb, gb)
            loss = criterion(logits.view(-1, len(labels)), yb.view(-1))
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()
            tot_loss += float(loss.item()) * len(idx)

    # 在 199 条独立测试集上严格评测 BIO Token 准确率与 KV 字段误差
    model.eval()
    with torch.no_grad():
        te_logits = model(
            torch.tensor(te_ids, dtype=torch.long, device=device),
            torch.tensor(te_geo, dtype=torch.float32, device=device),
        )
        preds = te_logits.argmax(dim=-1).cpu().numpy()

    os.makedirs(ARTIFACTS_DIR, exist_ok=True)
    torch.save({
        "model_state": model.state_dict(),
        "vocab": vocab,
        "labels": labels,
        "max_seq": max_seq,
    }, TAGGER_CKPT_PATH)

    # 统计非 O 实体精准率/召回率/F1 以及数值字段 MAE
    tp = fp = fn = 0
    total_tok = correct_tok = 0
    core_gt_keys = ["energyKcal100g", "fat100g", "saturatedFat100g", "carbohydrates100g", "sugars100g", "proteins100g", "sodium100g"]
    key_map_gt = {
        "ENERGY_KCAL_100G": "energyKcal100g",
        "FAT_100G": "fat100g",
        "SATURATED_FAT_100G": "saturatedFat100g",
        "CARBOHYDRATES_100G": "carbohydrates100g",
        "SUGARS_100G": "sugars100g",
        "PROTEINS_100G": "proteins100g",
    }
    abs_errs: Dict[str, List[float]] = {k: [] for k in core_gt_keys}
    exact_tol_hits: Dict[str, List[int]] = {k: [] for k in core_gt_keys}

    for i, r in enumerate(test_recs):
        ln = int(te_lens[i])
        pred_labs = [labels[int(p)] for p in preds[i, :ln]]
        gt_labs = r["ner_labels"][:ln]
        for pl, gl in zip(pred_labs, gt_labs):
            total_tok += 1
            if pl == gl:
                correct_tok += 1
            if pl != "O" and pl == gl:
                tp += 1
            elif pl != "O" and pl != gl:
                fp += 1
            elif pl == "O" and gl != "O":
                fn += 1

        decoded = _decode_tagger_outputs(r["tokens"][:ln], pred_labs)
        gt_kv = r["nutrients_kv"]
        for gt_k, our_k in key_map_gt.items():
            if gt_k in gt_kv and gt_kv[gt_k].get("value") is not None and our_k in decoded:
                gv = float(gt_kv[gt_k]["value"])
                pv = float(decoded[our_k])
                err = abs(pv - gv)
                abs_errs[our_k].append(err)
                tol = max(0.25, 0.05 * gv)
                exact_tol_hits[our_k].append(1 if err <= tol else 0)
        # sodium_100g vs SALT_100G * 0.3937
        gt_na = None
        if "SODIUM_100G" in gt_kv and gt_kv["SODIUM_100G"].get("value") is not None:
            v = float(gt_kv["SODIUM_100G"]["value"])
            gt_na = v / 1000.0 if (gt_kv["SODIUM_100G"].get("unit") == "mg" or v >= 15) else v
        elif "SALT_100G" in gt_kv and gt_kv["SALT_100G"].get("value") is not None:
            gt_na = float(gt_kv["SALT_100G"]["value"]) * 0.3937
        if gt_na is not None and "sodium100g" in decoded:
            err = abs(decoded["sodium100g"] - gt_na)
            abs_errs["sodium100g"].append(err)
            exact_tol_hits["sodium100g"].append(1 if err <= max(0.05, 0.08 * gt_na) else 0)

    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2 * prec * rec) / max(1e-8, prec + rec)
    field_metrics = {}
    for k in core_gt_keys:
        if abs_errs[k]:
            field_metrics[k] = {
                "matchedSamples": len(abs_errs[k]),
                "mae": round(float(np.mean(abs_errs[k])), 3),
                "within5PctTolAcc": round(float(np.mean(exact_tol_hits[k])), 4),
            }

    metrics = {
        "trainSamples": len(train_recs),
        "testSamples": len(test_recs),
        "tokenAccuracy": round(correct_tok / max(1, total_tok), 4),
        "entityPrecision": round(prec, 4),
        "entityRecall": round(rec, 4),
        "entityTokenF1": round(f1, 4),
        "fieldExtractionMetrics": field_metrics,
    }
    return metrics


def eval_end_to_end_images(limit_test_images: int = 50) -> Dict[str, Any]:
    """端到端用 RapidOCR + 双路抽取器实测真实包装图片（OpenFoodFacts test_images + 中文样例图）"""
    from PIL import Image
    from rapidocr_onnxruntime import RapidOCR

    ocr = RapidOCR()
    test_recs = []
    with open(OCR_KV_JSONL, "r", encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            if r["split"] == "test" and r.get("image_file"):
                test_recs.append(r)

    test_recs = test_recs[:limit_test_images]
    extracted_hits = 0
    na_errs = []
    sugar_errs = []
    kcal_errs = []
    fat_errs = []
    prot_errs = []

    for r in test_recs:
        img_path = os.path.join(BASE_DIR, r["image_file"])
        if not os.path.exists(img_path):
            continue
        im = Image.open(img_path).convert("RGB")
        res, _ = ocr(np.array(im))
        raw_boxes = res or []
        rot = detect_needs_rotation(raw_boxes)
        if rot == 90:
            im2 = im.transpose(Image.Transpose.ROTATE_270)
            res2, _ = ocr(np.array(im2))
            if res2 and len(res2) >= len(raw_boxes):
                im, raw_boxes = im2, res2

        ext = extract_nutrition_kv_from_boxes(raw_boxes, img_width=im.width, img_height=im.height)
        if ext["fieldsMatched"]:
            extracted_hits += 1

        gt_kv = r["nutrients_kv"]
        if "ENERGY_KCAL_100G" in gt_kv and gt_kv["ENERGY_KCAL_100G"].get("value") is not None and "energyKcal100g" in ext:
            kcal_errs.append(abs(ext["energyKcal100g"] - float(gt_kv["ENERGY_KCAL_100G"]["value"])))
        if "FAT_100G" in gt_kv and gt_kv["FAT_100G"].get("value") is not None and "fat100g" in ext:
            fat_errs.append(abs(ext["fat100g"] - float(gt_kv["FAT_100G"]["value"])))
        if "SUGARS_100G" in gt_kv and gt_kv["SUGARS_100G"].get("value") is not None and "sugars100g" in ext:
            sugar_errs.append(abs(ext["sugars100g"] - float(gt_kv["SUGARS_100G"]["value"])))
        if "PROTEINS_100G" in gt_kv and gt_kv["PROTEINS_100G"].get("value") is not None and "proteins100g" in ext:
            prot_errs.append(abs(ext["proteins100g"] - float(gt_kv["PROTEINS_100G"]["value"])))
        gt_na = None
        if "SODIUM_100G" in gt_kv and gt_kv["SODIUM_100G"].get("value") is not None:
            v = float(gt_kv["SODIUM_100G"]["value"])
            gt_na = v / 1000.0 if (gt_kv["SODIUM_100G"].get("unit") == "mg" or v >= 15) else v
        elif "SALT_100G" in gt_kv and gt_kv["SALT_100G"].get("value") is not None:
            gt_na = float(gt_kv["SALT_100G"]["value"]) * 0.3937
        if gt_na is not None and "sodium100g" in ext:
            na_errs.append(abs(ext["sodium100g"] - gt_na))

    # 中文包装样例图定性验证（保留原始 6 张外部参考图 + 新增 GB 28050 六类真实版式端到端压测）
    from ocr_analyzer import extract_ocr_with_layout

    cn_dir = os.path.join(BASE_DIR, "data", "external", "ocr_ref", "sample_cn_images")
    cn_samples = {}
    if os.path.isdir(cn_dir):
        for fn in sorted(os.listdir(cn_dir)):
            if not fn.endswith((".png", ".jpg")):
                continue
            with open(os.path.join(cn_dir, fn), "rb") as img_f:
                ocr_out = extract_ocr_with_layout(img_f.read())
            ext = ocr_out["nutritionKv"]
            cn_samples[fn] = {
                "fieldsMatched": ext["fieldsMatched"],
                "parseMethod": ext["parseMethod"],
                "nutritionBasis": ext.get("nutritionBasis"),
                "extractedValues": {k: ext[k] for k in ext["fieldsMatched"]},
            }

    gb28050_suite = _eval_gb28050_packaging_suite(extract_ocr_with_layout)

    return {
        "offEndToEndTestedImages": len(test_recs),
        "imagesWithNutrientHit": extracted_hits,
        "e2eMaeByField": {
            "energyKcal100g": round(float(np.mean(kcal_errs)), 2) if kcal_errs else None,
            "fat100g": round(float(np.mean(fat_errs)), 2) if fat_errs else None,
            "sugars100g": round(float(np.mean(sugar_errs)), 2) if sugar_errs else None,
            "proteins100g": round(float(np.mean(prot_errs)), 2) if prot_errs else None,
            "sodium100g": round(float(np.mean(na_errs)), 3) if na_errs else None,
        },
        "e2eMatchedCounts": {
            "energyKcal100g": len(kcal_errs),
            "fat100g": len(fat_errs),
            "sugars100g": len(sugar_errs),
            "proteins100g": len(prot_errs),
            "sodium100g": len(na_errs),
        },
        "cnPackagingSampleChecks": cn_samples,
        "gb28050SuiteChecks": gb28050_suite,
    }


def _eval_gb28050_packaging_suite(extract_fn) -> Dict[str, Any]:
    """端到端实测国内 GB 28050 六类典型包装场景：100g / 100mL / 每份折算 / 双列优先 / 横拍90° / 微暗两端对齐空格"""
    import io
    from PIL import Image, ImageDraw, ImageFont

    font_candidates = [
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\simsun.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    ]
    font_path = next((fp for fp in font_candidates if os.path.exists(fp)), None)
    if font_path is None:
        return {"skipped": True, "reason": "No CJK font found"}

    font_title = ImageFont.truetype(font_path, 26)
    font_body = ImageFont.truetype(font_path, 22)

    def _render_label(rows_text: List[str], bg=(255, 255, 255), fg=(20, 20, 20), rotate_deg: int = 0) -> bytes:
        im = Image.new("RGB", (680, 70 + 42 * len(rows_text)), bg)
        draw = ImageDraw.Draw(im)
        for i, line in enumerate(rows_text):
            draw.text((28, 24 + i * 40), line, fill=fg, font=font_title if i == 0 else font_body)
        if rotate_deg == 90:
            im = im.transpose(Image.Transpose.ROTATE_90)
        elif rotate_deg == 270:
            im = im.transpose(Image.Transpose.ROTATE_270)
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        return buf.getvalue()

    cases = [
        (
            "cn_gb28050_100g_biscuit",
            _render_label([
                "营养成分表",
                "项目            每100克(g)    NRV%",
                "能量            2050千焦      24%",
                "蛋白质          7.2克         12%",
                "脂肪            22.5克        38%",
                "碳水化合物      64.0克        21%",
                "钠              420毫克       21%",
            ]),
            {"energyKcal100g": 490.0, "proteins100g": 7.2, "fat100g": 22.5, "carbohydrates100g": 64.0, "sodium100g": 0.42},
        ),
        (
            "cn_gb28050_100ml_zero_tea",
            _render_label([
                "营养成分表",
                "项目            每100毫升(mL)  NRV%",
                "能量            0千焦          0%",
                "蛋白质          0克            0%",
                "脂肪            0克            0%",
                "碳水化合物      0克            0%",
                "钠              18毫克         1%",
            ]),
            {"energyKcal100g": 0.0, "proteins100g": 0.0, "fat100g": 0.0, "carbohydrates100g": 0.0, "sodium100g": 0.018},
        ),
        (
            "cn_gb28050_per_serving_30g_chips",
            _render_label([
                "营养成分表",
                "项目            每份(30g)     NRV%",
                "能量            660千焦       8%",
                "蛋白质          1.8克         3%",
                "脂肪            9.6克         16%",
                "碳水化合物      16.2克        5%",
                "钠              180毫克       9%",
            ]),
            {"energyKcal100g": 525.8, "proteins100g": 6.0, "fat100g": 32.0, "carbohydrates100g": 54.0, "sodium100g": 0.6},
        ),
        (
            "cn_gb28050_dual_column_prefer_100g",
            _render_label([
                "营养成分表",
                "项目          每100g    每份(25g)   NRV%",
                "能量          1880kJ    470kJ       6%",
                "蛋白质        8.0g      2.0g        3%",
                "脂肪          16.0g     4.0g        7%",
                "碳水化合物    68.0g     17.0g       6%",
                "钠            360mg     90mg        5%",
            ]),
            {"energyKcal100g": 449.3, "proteins100g": 8.0, "fat100g": 16.0, "carbohydrates100g": 68.0, "sodium100g": 0.36},
        ),
        (
            "cn_gb28050_rotated_90_ccw",
            _render_label([
                "营养成分表（每100g）",
                "能量            1674kJ        20%",
                "蛋白质          9.5g          16%",
                "脂肪            12.0g         20%",
                "碳水化合物      62.5g         21%",
                "钠              520mg         26%",
            ], rotate_deg=90),
            {"energyKcal100g": 400.1, "proteins100g": 9.5, "fat100g": 12.0, "carbohydrates100g": 62.5, "sodium100g": 0.52},
        ),
        (
            "cn_gb28050_low_contrast_justified_spaces",
            _render_label([
                "营养成分表（每100g）",
                "能  量          1506千焦      18%",
                "蛋 白 质        6.4克         11%",
                "脂  肪          8.5克         14%",
                "碳 水 化 合 物  65.0克        22%",
                "钠              290毫克       15%",
            ], bg=(218, 222, 226), fg=(142, 146, 150)),
            {"energyKcal100g": 359.9, "proteins100g": 6.4, "fat100g": 8.5, "carbohydrates100g": 65.0, "sodium100g": 0.29},
        ),
    ]

    results = {}
    passed_cases = 0
    total_fields = 0
    matched_fields_5pct = 0
    for name, img_bytes, expected in cases:
        ocr_out = extract_fn(img_bytes)
        ext = ocr_out["nutritionKv"]
        case_ok = True
        field_ok_count = 0
        for fk, exp_v in expected.items():
            total_fields += 1
            got = ext.get(fk)
            tol = max(0.05 if fk == "sodium100g" else 1.0, abs(exp_v) * 0.05)
            if got is not None and abs(float(got) - exp_v) <= tol:
                matched_fields_5pct += 1
                field_ok_count += 1
            else:
                case_ok = False
        if case_ok:
            passed_cases += 1
        results[name] = {
            "passed": case_ok,
            "fieldsAccurate": f"{field_ok_count}/{len(expected)}",
            "nutritionBasis": ext.get("nutritionBasis"),
            "extractedValues": {k: ext.get(k) for k in expected.keys()},
        }

    return {
        "totalCases": len(cases),
        "passedCases": passed_cases,
        "fieldAccuracyWithin5Pct": round(matched_fields_5pct / max(1, total_fields), 4),
        "cases": results,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--train", action="store_true")
    parser.add_argument("--eval-end-to-end", action="store_true")
    parser.add_argument("--epochs", type=int, default=14)
    parser.add_argument("--e2e-limit", type=int, default=50)
    args = parser.parse_args()

    out: Dict[str, Any] = {}
    if os.path.exists(METRICS_PATH):
        try:
            with open(METRICS_PATH, "r", encoding="utf-8") as f:
                out = json.load(f)
        except Exception:
            out = {}
    if args.train:
        out["layoutTaggerMetrics"] = train_and_evaluate_layout_tagger(epochs=args.epochs)
    if args.eval_end_to_end:
        out["endToEndOcrMetrics"] = eval_end_to_end_images(limit_test_images=args.e2e_limit)

    if out:
        os.makedirs(ARTIFACTS_DIR, exist_ok=True)
        with open(METRICS_PATH, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=2)
        print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
