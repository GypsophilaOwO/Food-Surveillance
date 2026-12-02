#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
第一步外部权威数据标准化与解包整理流水线 (Step 1: External Dataset Preparation & Manifest)
---------------------------------------------------------------------------------
将用户下载目录中的两大核心数据源组（监管抽检/审计集 + 预包装食品 OCR 布局与检测集）
清洗、去重、格式统一后归档到 `dl_service/data/external/`：

1. 审计与风险基准 (`dl_service/data/external/audit/`):
   - `semeval_2025_incidents.csv`: SemEval-2025 Task 9 全部 6,644 条 (train/valid/test)
   - `global_food_safety_incidents.csv`: 全球 30,184 条 RASFF/FOODAKAI 食安拦截与预警
   - `foodguardbench.csv`: 20,116 条合规与安全护栏评测语料
2. 国标 GB 2760-2024 & 致敏原参考 (`dl_service/data/external/gb2760_ref/`):
   - 保留原始 `gb2760_2024.sqlite`、`gb2760_risk.csv`、`additive_synonyms.csv` 等参考表
   - 清洗提取去噪版 `gb2760_additives_clean.csv` 与 `MIT_LICENSE.txt`
3. 营养成分表 KV 布局解析 (`dl_service/data/external/ocr_kv/`):
   - 解析 `openfoodfacts/nutrient-detection-layout` 全部 3,083 条记录（自动读取 Arrow ClassLabel 映射）
   - 导出轻量 `off_nutrient_layout_kv.jsonl`（含 tokens、bboxes、BIO 标签与结构化 `nutrients_kv` 数值解析）
   - 提取 199 张测试集真实包装图片至 `test_images/` 供端到端 RapidOCR 实测验证
4. 营养表区域检测 (`dl_service/data/external/ocr_detection/`):
   - 区分命名并合并 `openfoodfacts/nutrition-table-detection` 全部 1,206 条记录至 `detections_index.jsonl`
   - 提取 123 张验证集真实包装图片至 `val_images/`
5. 中文与多国 OCR 工程参照 (`dl_service/data/external/ocr_ref/`):
   - 提取中文包装实拍样例图 (`1.png`, `2.png`) 与相关参考脚本（剥离重复 checkpoint 冗余）
6. 生成总清单 `dl_service/data/external/external_dataset_manifest.json`
"""

import argparse
import io
import json
import os
import re
import sqlite3
import zipfile
from collections import Counter
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd
import pyarrow.parquet as pq

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
EXTERNAL_DIR = os.path.join(BASE_DIR, "data", "external")

DEFAULT_DIR1_NAME = "监管抽检、现场巡检与外部真实违规审计集"
DEFAULT_DIR2_NAME = "预包装食品配料表 + 营养成分表 KV 结构化 OCR"

UNIT_NUM_RE = re.compile(
    r"([-+]?\d+(?:[.,]\d+)?)\s*(kcal|kj|mg|ug|µg|mcg|g|ml|%)?",
    re.IGNORECASE,
)


def parse_nutrient_span_value(raw_text: str) -> Optional[Dict[str, Any]]:
    cleaned = re.sub(r"\s+", " ", raw_text).strip()
    m = UNIT_NUM_RE.search(cleaned)
    if not m:
        return None
    num_str = m.group(1).replace(",", ".")
    try:
        val = float(num_str)
    except Exception:
        return None
    unit = (m.group(2) or "").lower()
    if unit in ("µg", "mcg"):
        unit = "ug"
    return {"value": val, "unit": unit, "raw": cleaned}


def decode_bio_kv(tokens: List[Any], tag_ids: List[int], id2label: List[str]) -> Tuple[List[str], Dict[str, Any]]:
    labels = [id2label[int(tid)] if 0 <= int(tid) < len(id2label) else "O" for tid in tag_ids]
    grouped_spans: Dict[str, List[str]] = {}
    cur_entity: Optional[str] = None
    cur_tokens: List[str] = []

    def flush():
        nonlocal cur_entity, cur_tokens
        if cur_entity and cur_tokens:
            span_str = re.sub(r"\s+", " ", " ".join(cur_tokens)).strip()
            if span_str:
                grouped_spans.setdefault(cur_entity, []).append(span_str)
        cur_entity = None
        cur_tokens = []

    for tok, lab in zip(tokens, labels):
        tok_s = str(tok).replace("\n", " ").strip()
        if lab == "O" or not lab:
            flush()
            continue
        if lab.startswith("B-"):
            flush()
            cur_entity = lab[2:]
            if tok_s:
                cur_tokens.append(tok_s)
        elif lab.startswith("I-"):
            ent = lab[2:]
            if cur_entity == ent:
                if tok_s:
                    cur_tokens.append(tok_s)
            else:
                flush()
                cur_entity = ent
                if tok_s:
                    cur_tokens.append(tok_s)
        else:
            flush()
    flush()

    parsed_kv: Dict[str, Any] = {}
    for ent, spans in grouped_spans.items():
        # 优先选择可解析出数值的 span（同一字段若多次出现取首个完整有效值）
        chosen_raw = spans[0]
        parsed = None
        for sp in spans:
            cand = parse_nutrient_span_value(sp)
            if cand is not None:
                parsed = cand
                chosen_raw = sp
                break
        parsed_kv[ent] = parsed if parsed is not None else {"value": None, "unit": "", "raw": chosen_raw}

    return labels, parsed_kv


def process_audit_datasets(dir1: str) -> Dict[str, Any]:
    out_dir = os.path.join(EXTERNAL_DIR, "audit")
    os.makedirs(out_dir, exist_ok=True)
    summary: Dict[str, Any] = {}

    # 1. SemEval-2025 Task 9
    semeval_zip = os.path.join(dir1, "SemEval-2025-Task-9-main.zip")
    if os.path.exists(semeval_zip):
        frames: List[pd.DataFrame] = []
        split_counts: Dict[str, int] = {}
        with zipfile.ZipFile(semeval_zip) as z:
            for split_name, member in [
                ("train", "SemEval-2025-Task-9-main/data/incidents_train.csv"),
                ("valid", "SemEval-2025-Task-9-main/data/incidents_valid.csv"),
                ("test", "SemEval-2025-Task-9-main/data/incidents_test.csv"),
            ]:
                if member not in z.namelist():
                    continue
                df = pd.read_csv(io.BytesIO(z.read(member)))
                df = df.drop(columns=[c for c in df.columns if c.startswith("Unnamed")], errors="ignore")
                df = df.rename(columns={
                    "hazard-category": "hazard_category",
                    "product-category": "product_category",
                })
                df.insert(0, "split", split_name)
                frames.append(df)
                split_counts[split_name] = int(len(df))
        if frames:
            full = pd.concat(frames, ignore_index=True)
            for col in ("country", "title", "text", "hazard_category", "product_category", "hazard", "product"):
                if col in full.columns:
                    full[col] = full[col].fillna("").astype(str).str.replace(r"\s+", " ", regex=True).str.strip()
            out_csv = os.path.join(out_dir, "semeval_2025_incidents.csv")
            full.to_csv(out_csv, index=False, encoding="utf-8")
            summary["semeval_2025"] = {
                "file": os.path.relpath(out_csv, BASE_DIR),
                "total_rows": int(len(full)),
                "splits": split_counts,
                "hazard_categories": {str(k): int(v) for k, v in full["hazard_category"].value_counts().items()},
            }

    # 2. Global Food Safety Incidents (Parquet -> CSV)
    global_pq = os.path.join(dir1, "data.parquet")
    if os.path.exists(global_pq):
        df_g = pd.read_parquet(global_pq)
        for col in df_g.columns:
            df_g[col] = df_g[col].fillna("").astype(str).str.replace(r"\s+", " ", regex=True).str.strip()
        out_csv = os.path.join(out_dir, "global_food_safety_incidents.csv")
        df_g.to_csv(out_csv, index=False, encoding="utf-8")
        summary["global_incidents"] = {
            "file": os.path.relpath(out_csv, BASE_DIR),
            "total_rows": int(len(df_g)),
            "incident_types": {str(k): int(v) for k, v in df_g["incident_type"].value_counts().head(10).items()},
            "top_commodities": {str(k): int(v) for k, v in df_g["commodity"].value_counts().head(10).items()},
        }

    # 3. FoodGuardBench (JSONL -> clean CSV)
    fg_jsonl = os.path.join(dir1, "foodguardbench.jsonl")
    if os.path.exists(fg_jsonl):
        records = []
        with open(fg_jsonl, "r", encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if not s:
                    continue
                obj = json.loads(s)
                records.append({
                    "id": obj.get("id", ""),
                    "query_type": obj.get("query_type", ""),
                    "seed_id": obj.get("seed_id", ""),
                    "category": obj.get("category") or "benign",
                    "attack_type": obj.get("attack_type", ""),
                    "label": obj.get("label", ""),
                    "input": str(obj.get("input", "")).replace("\r\n", " ").replace("\n", " ").strip(),
                    "output": str(obj.get("output", "")).strip(),
                })
        df_fg = pd.DataFrame(records)
        out_csv = os.path.join(out_dir, "foodguardbench.csv")
        df_fg.to_csv(out_csv, index=False, encoding="utf-8")
        summary["foodguardbench"] = {
            "file": os.path.relpath(out_csv, BASE_DIR),
            "total_rows": int(len(df_fg)),
            "labels": {str(k): int(v) for k, v in df_fg["label"].value_counts().items()},
            "categories": {str(k): int(v) for k, v in df_fg["category"].value_counts().items()},
        }

    return summary


def process_gb2760_ref(dir1: str) -> Dict[str, Any]:
    zip_path = os.path.join(dir1, "ai-food-scanner-main.zip")
    if not os.path.exists(zip_path):
        return {}
    out_dir = os.path.join(EXTERNAL_DIR, "gb2760_ref")
    os.makedirs(out_dir, exist_ok=True)

    wanted = [
        "gb2760_2024.sqlite",
        "gb2760_risk.csv",
        "additive_synonyms.csv",
        "allergens.json",
        "common_diseases.json",
        "common_drugs.json",
        "drug_food_conflicts.json",
    ]
    extracted: List[str] = []
    with zipfile.ZipFile(zip_path) as z:
        for fn in wanted:
            member = f"ai-food-scanner-main/data/{fn}"
            if member in z.namelist():
                dst = os.path.join(out_dir, fn)
                with open(dst, "wb") as f:
                    f.write(z.read(member))
                extracted.append(fn)
        lic_member = "ai-food-scanner-main/LICENSE"
        if lic_member in z.namelist():
            with open(os.path.join(out_dir, "MIT_LICENSE.txt"), "wb") as f:
                f.write(z.read(lic_member))

    # 清洗导出干净的 GB 2760-2024 添加剂与别名合并表（剔除 PDF 解析残余标点噪声）
    sqlite_path = os.path.join(out_dir, "gb2760_2024.sqlite")
    clean_rows: List[Dict[str, Any]] = []
    if os.path.exists(sqlite_path):
        conn = sqlite3.connect(sqlite_path)
        aliases_by_name: Dict[str, List[str]] = {}
        for alias, canon in conn.execute("SELECT alias, canonical_name FROM additive_aliases").fetchall():
            if alias and canon:
                aliases_by_name.setdefault(str(canon).strip(), []).append(str(alias).strip())

        scope_counts: Dict[int, int] = dict(
            conn.execute("SELECT additive_id, COUNT(*) FROM additive_usage_scopes GROUP BY additive_id").fetchall()
        )
        rows = conn.execute(
            "SELECT id, canonical_name, cns, ins, functions, note FROM additives"
        ).fetchall()
        conn.close()

        noise_re = re.compile(r"^[\s()（）\[\]{}.,，。;；:：、\-—/+*·\d]+$")
        for aid, cname, cns, ins, funcs, note in rows:
            nm = re.sub(r"\s+", "", str(cname or "")).strip()
            if len(nm) < 2 or noise_re.match(nm):
                continue
            clean_rows.append({
                "id": int(aid),
                "canonical_name": nm,
                "cns": str(cns or "").strip(),
                "ins": str(ins or "").strip(),
                "functions": str(funcs or "").strip(),
                "scope_count": int(scope_counts.get(int(aid), 0)),
                "aliases": "|".join(aliases_by_name.get(nm, [])),
                "note": str(note or "").strip(),
            })

    clean_csv = os.path.join(out_dir, "gb2760_additives_clean.csv")
    pd.DataFrame(clean_rows).to_csv(clean_csv, index=False, encoding="utf-8")

    risk_df = pd.read_csv(os.path.join(out_dir, "gb2760_risk.csv")) if os.path.exists(os.path.join(out_dir, "gb2760_risk.csv")) else pd.DataFrame()
    syn_df = pd.read_csv(os.path.join(out_dir, "additive_synonyms.csv")) if os.path.exists(os.path.join(out_dir, "additive_synonyms.csv")) else pd.DataFrame()

    return {
        "dir": os.path.relpath(out_dir, BASE_DIR),
        "extracted_files": extracted,
        "gb2760_clean_additives": int(len(clean_rows)),
        "gb2760_risk_rows": int(len(risk_df)),
        "additive_synonyms_rows": int(len(syn_df)),
    }


def process_ocr_kv_layout(dir2: str) -> Dict[str, Any]:
    out_dir = os.path.join(EXTERNAL_DIR, "ocr_kv")
    test_img_dir = os.path.join(out_dir, "test_images")
    os.makedirs(test_img_dir, exist_ok=True)

    parquet_specs = [
        ("train", os.path.join(dir2, "train-00000-of-00002.parquet"), False),
        ("train", os.path.join(dir2, "train-00001-of-00002.parquet"), False),
        ("test", os.path.join(dir2, "test-00000-of-00001.parquet"), True),
    ]

    id2label: List[str] = []
    jsonl_path = os.path.join(out_dir, "off_nutrient_layout_kv.jsonl")
    split_counts: Counter = Counter()
    entity_counts: Counter = Counter()
    cjk_rows = 0
    extracted_test_images = 0

    with open(jsonl_path, "w", encoding="utf-8") as out_f:
        global_idx = 0
        for split_name, p_path, extract_images in parquet_specs:
            if not os.path.exists(p_path):
                continue
            schema = pq.read_schema(p_path)
            if not id2label and b"huggingface" in schema.metadata:
                hf_info = json.loads(schema.metadata[b"huggingface"].decode("utf-8"))
                id2label = hf_info["info"]["features"]["ner_tags"]["feature"]["names"]

            cols = ["ner_tags", "tokens", "bboxes", "meta"] + (["image"] if extract_images else [])
            df = pd.read_parquet(p_path, columns=cols)
            for row_idx, row in df.iterrows():
                tokens = [str(t) for t in row["tokens"]]
                bboxes = [list(map(int, b)) for b in row["bboxes"]]
                tag_ids = [int(t) for t in row["ner_tags"]]
                meta = row["meta"] if isinstance(row["meta"], dict) else {}
                barcode = str(meta.get("barcode") or "").strip()

                labels, parsed_kv = decode_bio_kv(tokens, tag_ids, id2label)
                has_cjk = any("\u4e00" <= ch <= "\u9fff" for tok in tokens for ch in tok)
                if has_cjk:
                    cjk_rows += 1
                for ent in parsed_kv:
                    entity_counts[ent] += 1

                rel_img_path = ""
                if extract_images and isinstance(row.get("image"), dict) and row["image"].get("bytes"):
                    safe_bc = re.sub(r"[^0-9A-Za-z_-]", "", barcode) or f"idx{global_idx}"
                    img_name = f"{row_idx:04d}_{safe_bc}.jpg"
                    abs_img = os.path.join(test_img_dir, img_name)
                    with open(abs_img, "wb") as img_f:
                        img_f.write(row["image"]["bytes"])
                    rel_img_path = os.path.relpath(abs_img, BASE_DIR).replace("\\", "/")
                    extracted_test_images += 1

                rec = {
                    "id": global_idx,
                    "split": split_name,
                    "barcode": barcode,
                    "image_url": str(meta.get("image_url") or ""),
                    "image_file": rel_img_path,
                    "has_cjk": has_cjk,
                    "token_count": len(tokens),
                    "tokens": tokens,
                    "bboxes": bboxes,
                    "ner_labels": labels,
                    "nutrients_kv": parsed_kv,
                }
                out_f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                split_counts[split_name] += 1
                global_idx += 1

    return {
        "jsonl": os.path.relpath(jsonl_path, BASE_DIR),
        "total_rows": sum(split_counts.values()),
        "splits": dict(split_counts),
        "cjk_rows": cjk_rows,
        "extracted_test_images": extracted_test_images,
        "test_images_dir": os.path.relpath(test_img_dir, BASE_DIR),
        "label_classes_count": len(id2label),
        "top_nutrient_entities": dict(entity_counts.most_common(15)),
    }


def process_ocr_table_detection(dir2: str) -> Dict[str, Any]:
    out_dir = os.path.join(EXTERNAL_DIR, "ocr_detection")
    val_img_dir = os.path.join(out_dir, "val_images")
    os.makedirs(val_img_dir, exist_ok=True)

    parquet_specs = [
        ("train", os.path.join(dir2, "train-00000-of-00002 (1).parquet"), False),
        ("train", os.path.join(dir2, "train-00001-of-00002 (1).parquet"), False),
        ("val", os.path.join(dir2, "val-00000-of-00001.parquet"), True),
    ]

    index_path = os.path.join(out_dir, "detections_index.jsonl")
    split_counts: Counter = Counter()
    cat_counts: Counter = Counter()
    extracted_val_images = 0

    with open(index_path, "w", encoding="utf-8") as out_f:
        for split_name, p_path, extract_images in parquet_specs:
            if not os.path.exists(p_path):
                continue
            cols = ["image_id", "width", "height", "meta", "objects"] + (["image"] if extract_images else [])
            df = pd.read_parquet(p_path, columns=cols)
            for _, row in df.iterrows():
                img_id = str(row["image_id"])
                meta = row["meta"] if isinstance(row["meta"], dict) else {}
                objs_raw = row["objects"] if isinstance(row["objects"], dict) else {}
                bboxes = [list(map(float, b)) for b in objs_raw.get("bbox", [])]
                cat_names = [str(c) for c in objs_raw.get("category_name", [])]
                for cn in cat_names:
                    cat_counts[cn] += 1

                rel_img_path = ""
                if extract_images and isinstance(row.get("image"), dict) and row["image"].get("bytes"):
                    safe_id = re.sub(r"[^0-9A-Za-z_-]", "_", img_id)
                    abs_img = os.path.join(val_img_dir, f"{safe_id}.jpg")
                    with open(abs_img, "wb") as img_f:
                        img_f.write(row["image"]["bytes"])
                    rel_img_path = os.path.relpath(abs_img, BASE_DIR).replace("\\", "/")
                    extracted_val_images += 1

                rec = {
                    "image_id": img_id,
                    "split": split_name,
                    "width": int(row["width"]),
                    "height": int(row["height"]),
                    "barcode": str(meta.get("barcode") or ""),
                    "image_url": str(meta.get("image_url") or ""),
                    "image_file": rel_img_path,
                    "objects": [
                        {"category": cn, "bbox": bb}
                        for cn, bb in zip(cat_names, bboxes)
                    ],
                }
                out_f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                split_counts[split_name] += 1

    return {
        "index_jsonl": os.path.relpath(index_path, BASE_DIR),
        "total_rows": sum(split_counts.values()),
        "splits": dict(split_counts),
        "extracted_val_images": extracted_val_images,
        "val_images_dir": os.path.relpath(val_img_dir, BASE_DIR),
        "object_categories": dict(cat_counts),
    }


def process_ocr_references(dir1: str, dir2: str) -> Dict[str, Any]:
    out_dir = os.path.join(EXTERNAL_DIR, "ocr_ref")
    cn_img_dir = os.path.join(out_dir, "sample_cn_images")
    os.makedirs(cn_img_dir, exist_ok=True)
    saved: List[str] = []

    ai_scanner_zip = os.path.join(dir1, "ai-food-scanner-main.zip")
    if os.path.exists(ai_scanner_zip):
        with zipfile.ZipFile(ai_scanner_zip) as z:
            for member, dst_name, is_img in [
                ("ai-food-scanner-main/test_label.jpg", "cn_sample_3_label.jpg", True),
                ("ai-food-scanner-main/test_label_blur.jpg", "cn_sample_4_blur.jpg", True),
                ("ai-food-scanner-main/design/demo_assets/demo_case_clear.png", "cn_sample_5_clear.png", True),
                ("ai-food-scanner-main/design/demo_assets/demo_case_blur.png", "cn_sample_6_blur.png", True),
                ("ai-food-scanner-main/data/offline_results/ymgs_shanzha.json", "ymgs_shanzha_sample.json", False),
                ("ai-food-scanner-main/utils/nutrition_normalizer.py", "nutrition_normalizer_ref.py", False),
                ("ai-food-scanner-main/services/additive_matcher.py", "additive_matcher_ref.py", False),
            ]:
                if member in z.namelist():
                    dst = os.path.join(cn_img_dir if is_img else out_dir, dst_name)
                    with open(dst, "wb") as f:
                        f.write(z.read(member))
                    saved.append(os.path.relpath(dst, BASE_DIR))

    fpa_zip = os.path.join(dir2, "food_packaging_analysis-main.zip")
    if os.path.exists(fpa_zip):
        with zipfile.ZipFile(fpa_zip) as z:
            for member, dst_name in [
                ("food_packaging_analysis-main/1.png", "cn_sample_1.png"),
                ("food_packaging_analysis-main/2.png", "cn_sample_2.png"),
            ]:
                if member in z.namelist():
                    dst = os.path.join(cn_img_dir, dst_name)
                    with open(dst, "wb") as f:
                        f.write(z.read(member))
                    saved.append(os.path.relpath(dst, BASE_DIR))
            py_member = "food_packaging_analysis-main/food_packaging_analysis.py"
            if py_member in z.namelist():
                dst = os.path.join(out_dir, "food_packaging_analysis_ref.py")
                with open(dst, "wb") as f:
                    f.write(z.read(py_member))
                saved.append(os.path.relpath(dst, BASE_DIR))

    nco_zip = os.path.join(dir2, "Nutrition-Chart-OCR-main.zip")
    if os.path.exists(nco_zip):
        with zipfile.ZipFile(nco_zip) as z:
            if "Nutrition-Chart-OCR-main/read_nutrition.py" in z.namelist():
                dst = os.path.join(out_dir, "read_nutrition_ref.py")
                with open(dst, "wb") as f:
                    f.write(z.read("Nutrition-Chart-OCR-main/read_nutrition.py"))
                saved.append(os.path.relpath(dst, BASE_DIR))

    off_ext_zip = os.path.join(dir2, "off-nutrition-table-extractor-master.zip")
    off_src_count = 0
    if os.path.exists(off_ext_zip):
        ext_dir = os.path.join(out_dir, "off_extractor_src")
        with zipfile.ZipFile(off_ext_zip) as z:
            for member in z.namelist():
                if not member.startswith("off-nutrition-table-extractor-master/nutrition_extractor/"):
                    continue
                if "/.ipynb_checkpoints/" in member or "/__pycache__/" in member or member.endswith((".pb", ".pyc")):
                    continue
                if member.endswith("/"):
                    continue
                rel_sub = member.split("off-nutrition-table-extractor-master/nutrition_extractor/", 1)[1]
                if not rel_sub.endswith((".py", ".md", ".txt", ".pbtxt", ".sh")):
                    continue
                dst = os.path.join(ext_dir, rel_sub)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with open(dst, "wb") as f:
                    f.write(z.read(member))
                off_src_count += 1

    return {
        "dir": os.path.relpath(out_dir, BASE_DIR),
        "saved_samples_and_refs": saved,
        "off_extractor_source_files": off_src_count,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--downloads-dir", default=os.path.expanduser("~/Downloads"))
    args = parser.parse_args()

    os.makedirs(EXTERNAL_DIR, exist_ok=True)
    dir1 = os.path.join(args.downloads_dir, DEFAULT_DIR1_NAME)
    dir2 = os.path.join(args.downloads_dir, DEFAULT_DIR2_NAME)

    print("[Step 1] 开始标准化处理两批外部权威数据源...")
    manifest = {
        "audit": process_audit_datasets(dir1) if os.path.isdir(dir1) else {},
        "gb2760_ref": process_gb2760_ref(dir1) if os.path.isdir(dir1) else {},
        "ocr_kv_layout": process_ocr_kv_layout(dir2) if os.path.isdir(dir2) else {},
        "ocr_table_detection": process_ocr_table_detection(dir2) if os.path.isdir(dir2) else {},
        "ocr_references": process_ocr_references(dir1, dir2) if (os.path.isdir(dir1) or os.path.isdir(dir2)) else {},
    }

    manifest_path = os.path.join(EXTERNAL_DIR, "external_dataset_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(f"\n[Step 1] 全部外部数据集预处理与结构化归档完成 -> {manifest_path}")


if __name__ == "__main__":
    main()
