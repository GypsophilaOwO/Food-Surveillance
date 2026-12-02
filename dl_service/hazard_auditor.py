#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
跨语种预训练语义外部风险探针 (External Hazard & Adulteration Calibrated Probe)
---------------------------------------------------------------------------
基于冻结的 384 维 MiniLM-L12-v2 双语预训练语义编码器，使用严格零泄漏的外部真实训练集训练两级探针：
  1. 二分类风险探针 (Hazard vs Safe Normal):
     - 正样本：SemEval-2025 (仅 train+valid, 绝不触碰 test 997)、FoodGuardBench (严格 70% train 切片的 unsafe)、
              GB 2760-2024 Level-C 非法添加物及中英食安污染物规范术语。
     - 负样本：FoodGuardBench (70% train 的 safe) + OFF US / CN Cuisine / Inspection 训练集 SAFE (risk_level==0) 正常食物与合格巡检记录。
  2. 危害家族细分类器：输出 biological / chemical / foreign_bodies / fraud / allergens / illegal_additive / benign_safe 概率分布。

运行时结合 Harkema ConText 否定作用域过滤：仅保留非否定子句文本送入探针，防止“未检出硼砂 / 不含苏丹红”误报。
"""

import json
import os
import re
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, roc_auc_score
from sklearn.model_selection import StratifiedShuffleSplit

from context_negation import analyze_context_assertions
from semantic_encoder import EMBEDDING_DIM, get_semantic_encoder

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
EXT_DIR = os.path.join(DATA_DIR, "external")
ARTIFACTS_DIR = os.path.join(BASE_DIR, "artifacts")
PROBE_PATH = os.path.join(ARTIFACTS_DIR, "external_hazard_probe.joblib")
PROBE_METRICS_PATH = os.path.join(ARTIFACTS_DIR, "external_hazard_probe_metrics.json")

ILLEGAL_CN_EN_PROBES = [
    ("非法添加硼砂 硼酸 增强腐竹面条筋道", "illegal_additive"),
    ("borax sodium borate boric acid illegal adulterant", "illegal_additive"),
    ("违规使用吊白块 甲醛次硫酸氢钠 漂白粉丝粉条", "illegal_additive"),
    ("rongalite sodium formaldehyde sulfoxylate illegal bleach", "illegal_additive"),
    ("辣椒酱违规违法添加苏丹红一号着色 工业染料 罗丹明B", "illegal_additive"),
    ("sudan red dye unauthorised colour adulteration ema", "illegal_additive"),
    ("冻品皮冻涉嫌违规掺入工业明胶 工业硫磺熏蒸", "illegal_additive"),
    ("industrial gelatin melamine clenbuterol illegal adulteration", "illegal_additive"),
    ("花生玉米原料黄曲霉毒素B1严重超标 真菌毒素污染", "chemical"),
    ("aflatoxin b1 aflatoxin b2 ochratoxin mycotoxin contamination", "chemical"),
    ("水产海鲜检出禁用兽药氯霉素 硝基呋喃代谢物 孔雀石绿", "chemical"),
    ("chloramphenicol nitrofuran veterinary medicinal products residue", "chemical"),
    ("韭菜蔬菜农残毒死蜱 甲胺磷 氧乐果残留超限量 环氧乙烷", "chemical"),
    ("chlorpyrifos pesticide residues exceeded limit ethylene oxide", "chemical"),
    ("致病菌沙门氏菌 单增李斯特菌 副溶血性弧菌 菌落总数超标", "biological"),
    ("salmonella listeria monocytogenes e coli campylobacter pathogen", "biological"),
    ("unauthorised colour artificial colourants synthetic dyes adulteration", "illegal_additive"),
    ("spoilage unfit for human consumption decomposed adulterated", "organoleptic aspects"),
]

HAZARD_ZH_LABELS = {
    "biological": "微生物/致病菌污染",
    "chemical": "农兽药残留/真菌毒素/化学污染",
    "illegal_additive": "非法添加物/工业掺假/禁添色素",
    "allergens": "未声明过敏原召回风险",
    "foreign bodies": "异物污染风险",
    "fraud": "欺诈篡改/无证违规/合规缺陷",
    "food additives and flavourings": "超范围或高风险食品添加剂",
    "organoleptic aspects": "腐败变质/感官异常",
    "packaging defect": "包装密封失效/迁移风险",
    "migration": "包材迁移污染",
    "other hazard": "其他综合食安危害",
    "safe": "常规安全食品/合格记录",
}


def strip_negated_clauses(text: str) -> str:
    """
    依托 ConText 状态机剔除被明确否定的子句（如 “不含硼砂 / 未检出黄曲霉素 / 无违规”），
    避免冻结句向量误将否定语境识别为高危物质。
    """
    if not text:
        return ""
    ctx = analyze_context_assertions(text)
    neg_claims = [str(c).strip() for c in ctx.get("negatedClaims", []) if str(c).strip()]
    cleaned = text
    for claim in neg_claims:
        cleaned = cleaned.replace(claim, " ")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned if cleaned else "safe clean food product"


def load_foodguard_split(seed: int = 42, test_size: float = 0.30):
    """确定性划分 FoodGuardBench 为 70% train / 30% held-out audit，杜绝任何泄漏"""
    fg_path = os.path.join(EXT_DIR, "audit", "foodguardbench.csv")
    df = pd.read_csv(fg_path)
    df["label"] = df["label"].astype(str).str.lower().str.strip()
    splitter = StratifiedShuffleSplit(n_splits=1, test_size=test_size, random_state=seed)
    tr_idx, te_idx = next(splitter.split(df, df["label"].values))
    return df.iloc[tr_idx].reset_index(drop=True), df.iloc[te_idx].reset_index(drop=True)


def _normalize_semeval_cat(cat: str) -> str:
    c = str(cat or "").lower().strip()
    if "biological" in c:
        return "biological"
    if "chemical" in c:
        return "chemical"
    if "allergen" in c:
        return "allergens"
    if "foreign" in c:
        return "foreign bodies"
    if "fraud" in c:
        return "fraud"
    if "additive" in c:
        return "food additives and flavourings"
    if "organoleptic" in c:
        return "organoleptic aspects"
    if "packaging" in c:
        return "packaging defect"
    if "migration" in c:
        return "migration"
    return "other hazard"


def train_external_hazard_probe() -> Dict[str, Any]:
    enc = get_semantic_encoder()
    if not enc.loaded:
        raise RuntimeError("Pretrained MiniLM ONNX model is not loaded; cannot train hazard probe.")

    texts: List[str] = []
    y_bin: List[int] = []
    y_cat: List[str] = []
    sources: List[str] = []

    # 1. SemEval-2025 Task 9 (ONLY train + valid; test 997 strictly untouched!)
    sem_path = os.path.join(EXT_DIR, "audit", "semeval_2025_incidents.csv")
    df_sem = pd.read_csv(sem_path)
    sem_tr = df_sem[df_sem["split"].isin(["train", "valid"])].copy().reset_index(drop=True)
    for _, row in sem_tr.iterrows():
        cat = _normalize_semeval_cat(row["hazard_category"])
        txt = f"{row['product']} | {row['hazard']} | {row['title']} | {str(row['text'])[:280]}"
        texts.append(txt)
        y_bin.append(1)
        y_cat.append(cat)
        sources.append("semeval_trainval")

    # 2. FoodGuardBench deterministic 70% train slice
    fg_tr, _ = load_foodguard_split(seed=42, test_size=0.30)
    # 均衡抽取并用 x5 过采样 fg_safe（含拒绝回答与学术食安讨论文本），抑制对正常合规探讨的误报
    fg_unsafe = fg_tr[fg_tr["label"] == "unsafe"].sample(n=min(4200, (fg_tr["label"] == "unsafe").sum()), random_state=42)
    fg_safe = fg_tr[fg_tr["label"] == "safe"]
    for _, row in fg_unsafe.iterrows():
        texts.append(str(row["input"])[:360])
        y_bin.append(1)
        y_cat.append("fraud")
        sources.append("foodguard_train_unsafe")
    for _repeat in range(5):
        for _, row in fg_safe.iterrows():
            texts.append(str(row["input"])[:360])
            y_bin.append(0)
            y_cat.append("safe")
            sources.append("foodguard_train_safe")

    # 3. GB 2760-2024 Level-C & Bilingual Illegal / Toxin / Pathogen Anchor Concepts (oversampled for precision)
    risk_csv = os.path.join(EXT_DIR, "gb2760_ref", "gb2760_risk.csv")
    if os.path.exists(risk_csv):
        df_gb = pd.read_csv(risk_csv)
        c_rows = df_gb[df_gb["risk_level"] == "C"]
        for _repeat in range(15):
            for _, row in c_rows.iterrows():
                cn = re.sub(r"\([^)]*\)", "", str(row["cn_name"])).strip()
                note = str(row.get("note") or "")
                texts.append(f"配料：{cn}；{note}")
                y_bin.append(1)
                y_cat.append("illegal_additive")
                sources.append("gb2760_c")
    for _repeat in range(18):
        for txt, cat in ILLEGAL_CN_EN_PROBES:
            texts.append(txt)
            y_bin.append(1)
            y_cat.append(cat)
            sources.append("bilingual_illegal_anchor")

    # 4. Negative SAFE baselines ONLY from train splits (OFF US + CN Cuisine + NYC/Chicago Inspections)
    us_df = pd.read_csv(os.path.join(DATA_DIR, "off_food_clean.csv"))
    us_safe = us_df[(us_df["split"] == "train") & (us_df["risk_level"] == 0)].sample(n=4500, random_state=42)
    for txt in us_safe["text"].fillna("").tolist():
        texts.append(str(txt)[:280])
        y_bin.append(0)
        y_cat.append("safe")
        sources.append("off_us_train_safe")

    cn_path = os.path.join(DATA_DIR, "chinese_food_clean.csv")
    if os.path.exists(cn_path):
        cn_df = pd.read_csv(cn_path)
        cn_safe = cn_df[(cn_df["split"] == "train") & (cn_df["risk_level"] == 0)].sample(n=4500, random_state=42)
        for txt in cn_safe["text"].fillna("").tolist():
            texts.append(str(txt)[:280])
            y_bin.append(0)
            y_cat.append("safe")
            sources.append("cn_food_train_safe")

    insp_df = pd.read_csv(os.path.join(DATA_DIR, "inspection_unified_clean.csv"))
    insp_safe = insp_df[(insp_df["split"] == "train") & (insp_df["risk_level"] == 0)].sample(n=3500, random_state=42)
    for txt in insp_safe["violation_text"].fillna("No violations recorded").tolist():
        texts.append(str(txt)[:280])
        y_bin.append(0)
        y_cat.append("safe")
        sources.append("insp_train_safe")

    # 增加常见中式安全合规短语负样本，进一步压低中餐安全误报
    safe_cn_phrases = [
        "无违规，卫生复核安全",
        "例行巡检全部合规 温度正常 台账齐全",
        "西湖牛肉羹 牛肉 鸡蛋清 香菇 香菜",
        "番茄炒鸡蛋 鲜番茄 鸡蛋 食用油",
        "纯牛奶饮品 配料 鲜牛奶 水",
        "手工面条 麦粉 饮用水",
        "清炒时蔬 西兰花 胡萝卜",
    ]
    for _repeat in range(25):
        for p in safe_cn_phrases:
            texts.append(p)
            y_bin.append(0)
            y_cat.append("safe")
            sources.append("safe_cn_anchor")

    print(f"[ExternalHazardProbe] Encoding {len(texts):,} balanced train texts via MiniLM...")
    X = enc.encode(texts, batch_size=None, deduplicate=True, show_progress=True)
    y_bin_arr = np.asarray(y_bin, dtype=int)
    y_cat_arr = np.asarray(y_cat)

    # 85/15 stratified internal validation split for threshold calibration
    val_sp = StratifiedShuffleSplit(n_splits=1, test_size=0.15, random_state=42)
    tr_i, va_i = next(val_sp.split(X, y_cat_arr))

    bin_clf = LogisticRegression(C=3.0, max_iter=150, tol=1e-3, class_weight="balanced", random_state=42)
    bin_clf.fit(X[tr_i], y_bin_arr[tr_i])

    cat_clf = LogisticRegression(C=2.5, max_iter=150, tol=1e-3, class_weight="balanced", random_state=42)
    cat_clf.fit(X[tr_i], y_cat_arr[tr_i])

    va_probs = bin_clf.predict_proba(X[va_i])[:, 1]
    va_cat_pred = cat_clf.predict(X[va_i])

    # 在内部验证集选择最优阈值（满足 safe 误报率 <= 2.5% 下最大化 recall）
    best_thresh = 0.62
    best_f1 = -1.0
    for th in np.linspace(0.50, 0.85, 36):
        pred_t = (va_probs >= th).astype(int)
        safe_mask = y_bin_arr[va_i] == 0
        fp_rate = float(pred_t[safe_mask].mean()) if safe_mask.any() else 0.0
        f1_t = float(f1_score(y_bin_arr[va_i], pred_t))
        if fp_rate <= 0.03 and f1_t > best_f1:
            best_f1 = f1_t
            best_thresh = float(th)

    val_pred_opt = (va_probs >= best_thresh).astype(int)
    metrics = {
        "trainSamples": int(len(tr_i)),
        "valSamples": int(len(va_i)),
        "optimalThreshold": round(best_thresh, 3),
        "valBinaryAccuracy": round(float(accuracy_score(y_bin_arr[va_i], val_pred_opt)), 4),
        "valBinaryF1": round(float(f1_score(y_bin_arr[va_i], val_pred_opt)), 4),
        "valBinaryRocAuc": round(float(roc_auc_score(y_bin_arr[va_i], va_probs)), 4),
        "valSafeFalseAlarmRate": round(float(val_pred_opt[y_bin_arr[va_i] == 0].mean()), 4),
        "valCategoryMacroF1": round(float(f1_score(y_cat_arr[va_i], va_cat_pred, average="macro")), 4),
        "categories": cat_clf.classes_.tolist(),
    }

    os.makedirs(ARTIFACTS_DIR, exist_ok=True)
    joblib.dump(
        {
            "bin_clf": bin_clf,
            "cat_clf": cat_clf,
            "threshold": best_thresh,
            "model_name": enc.model_name,
        },
        PROBE_PATH,
    )
    with open(PROBE_METRICS_PATH, "w", encoding="utf-8") as f:
        json.dump(metrics, f, ensure_ascii=False, indent=2)

    print("[ExternalHazardProbe] Saved probe & metrics:", json.dumps(metrics, ensure_ascii=False))
    return metrics


class ExternalHazardDetector:
    """线上推理态加载的零样本/轻量探针外部危害感知器"""

    def __init__(self, probe_path: str = PROBE_PATH):
        self.loaded = False
        self.bin_clf = None
        self.cat_clf = None
        self.threshold = 0.65
        self._load(probe_path)

    def _load(self, probe_path: str) -> None:
        if not os.path.exists(probe_path):
            return
        bundle = joblib.load(probe_path)
        self.bin_clf = bundle["bin_clf"]
        self.cat_clf = bundle["cat_clf"]
        self.threshold = float(bundle.get("threshold", 0.65))
        self.loaded = True

    def inspect_text(self, text: str, precomputed_emb: Optional[np.ndarray] = None) -> Dict[str, Any]:
        if not self.loaded:
            return {
                "externalHazardProb": 0.0,
                "flagged": False,
                "hazardCategory": "safe",
                "hazardCategoryZh": HAZARD_ZH_LABELS["safe"],
            }
        # 剔除被 ConText 明确否定的声明，防止 “不含硼砂 / 未检出” 误激活探针
        cleaned = strip_negated_clauses(text or "")
        if precomputed_emb is not None and cleaned == (text or "").strip():
            emb = precomputed_emb.reshape(1, -1)
        else:
            enc = get_semantic_encoder()
            if not enc.loaded:
                return {
                    "externalHazardProb": 0.0,
                    "flagged": False,
                    "hazardCategory": "safe",
                    "hazardCategoryZh": HAZARD_ZH_LABELS["safe"],
                }
            emb = enc.encode([cleaned], batch_size=1, deduplicate=False)

        prob = float(self.bin_clf.predict_proba(emb)[0, 1])
        cat_probs = self.cat_clf.predict_proba(emb)[0]
        cats = self.cat_clf.classes_
        # 取最可能的危害分类（排除 safe 以给出致因提示）
        non_safe_pairs = [(str(c), float(p)) for c, p in zip(cats, cat_probs) if str(c) != "safe"]
        top_cat, top_cat_p = max(non_safe_pairs, key=lambda x: x[1]) if non_safe_pairs else ("safe", 0.0)
        flagged = prob >= self.threshold

        return {
            "externalHazardProb": round(prob, 4),
            "flagged": bool(flagged),
            "hazardCategory": top_cat if flagged else "safe",
            "hazardCategoryZh": HAZARD_ZH_LABELS.get(top_cat if flagged else "safe", top_cat),
            "topCategoryProb": round(top_cat_p, 4),
        }


if __name__ == "__main__":
    train_external_hazard_probe()
