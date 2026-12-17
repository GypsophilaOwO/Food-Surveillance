#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
真实公共数据集清洗与多模态特征工程流水线
数据源：
1. Open Food Facts (en.openfoodfacts.org.products.csv.gz) -> 食品成分、添加剂、过敏原与危害分级
2. NYC DOHMH Restaurant Inspection Results -> 纽约市卫生局餐饮巡检记录
3. Chicago Food Inspections (archive.zip) -> 芝加哥公共卫生部餐饮巡检记录
"""

import json
import os
import re
import zipfile
import numpy as np
import pandas as pd
from sklearn.model_selection import GroupShuffleSplit
if __package__:
    from .data_quality import food_partitions, file_hash
else:
    from data_quality import food_partitions, file_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
ARTIFACTS_DIR = os.path.join(BASE_DIR, "artifacts")
DOWNLOADS_DIR = os.path.join(os.path.expanduser("~"), "Downloads")

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(ARTIFACTS_DIR, exist_ok=True)


def resolve_source_file(filename: str) -> str:
    candidates = [
        os.path.join(DATA_DIR, filename),
        os.path.join(DATA_DIR, "raw", filename),
        os.path.join(DOWNLOADS_DIR, filename),
    ]
    for path in candidates:
        if os.path.exists(path):
            return path
    raise FileNotFoundError(f"找不到数据文件 {filename}，已查找: {candidates}")


# ==============================================================================
# 1. Open Food Facts 清洗与特征抽取
# ==============================================================================
ALLERGEN_KEYS = [
    ("milk", ["milk"]),
    ("gluten", ["gluten", "wheat", "barley", "rye", "oats"]),
    ("soybeans", ["soybean", "soy"]),
    ("nuts", ["nut", "macadamia", "almond", "hazelnut", "walnut", "cashew", "pecan", "pistachio"]),
    ("peanuts", ["peanut"]),
    ("eggs", ["egg"]),
    ("seafood", ["fish", "crustacean", "mollusc", "shrimp", "crab", "salmon", "tuna", "shellfish"]),
    ("sesame", ["sesame"]),
]

HIGH_CONCERN_ADDITIVES_RE = re.compile(
    r"(nitrite|nitrate|e250|e251|benzoate|e211|sorbate|e202|tartrazine|e102|sunset yellow|e110|"
    r"allura red|e129|bromate|e924|bha|bht|e320|e321|sulfite|sulphite|e220|aspartame|e951|"
    r"acesulfame|e950|glutamate|e621|phosphoric|e338|carrageenan|e407)",
    re.IGNORECASE,
)

CROSS_RULE_PATTERNS = [
    (re.compile(r"(nitrite|nitrate|e250|e251)", re.I), re.compile(r"(fish|shrimp|prawn|crab|tuna|salmon|anchovy|seafood|meat|bacon|ham|sausage)", re.I)),
    (re.compile(r"(spinach|rhubarb|cocoa|chocolate|beet|almond|tea)", re.I), re.compile(r"(calcium|milk|cheese|yogurt|tofu|soy)", re.I)),
    (re.compile(r"(sulfite|sulphite|e220|e221|e223|e224)", re.I), re.compile(r"(wine|vinegar|dried|shrimp|fruit)", re.I)),
    (re.compile(r"(high fructose|corn syrup|glucose syrup|sugar)", re.I), re.compile(r"(phosphoric|caffeine|benzoate|e211|e338)", re.I)),
    (re.compile(r"(soy|lecithin|e322|carrageenan|e407)", re.I), re.compile(r"(milk|cream|whey|casein|emulsifier)", re.I)),
]


def declaration_masks(series, keywords):
    # OFF taxonomy tokens can be plural or preceded by a language tag.
    pattern = r"(?<![a-z])(?:" + "|".join(map(re.escape, keywords)) + r")s?(?![a-z])"
    return series.fillna("").str.contains(pattern, regex=True, case=False)


def map_off_category(cat_text: str) -> str:
    if not isinstance(cat_text, str):
        return "other"
    c = cat_text.lower()
    if re.search(r"\b(?:nuts?|peanuts?|almonds?|walnuts?|seeds?|tofu|soybeans?|plant[- ]proteins?)\b", c):
        return "plant_protein_nuts"
    if any(k in c for k in ["beverage", "drink", "juice", "soda", "tea", "coffee", "water"]):
        return "beverages"
    if any(k in c for k in ["dairy", "milk", "cheese", "yogurt", "butter", "ice cream"]):
        return "dairy"
    if any(k in c for k in ["snack", "chocolate", "candy", "sweet", "biscuit", "cookie", "chip", "dessert"]):
        return "snacks_sweets"
    if any(k in c for k in ["meat", "poultry", "fish", "seafood", "sausage", "ham", "chicken", "beef", "pork"]):
        return "meat_poultry_seafood"
    if any(k in c for k in ["bread", "bakery", "cereal", "pasta", "noodle", "flour", "rice", "grain"]):
        return "bakery_grains"
    if any(k in c for k in ["sauce", "condiment", "dressing", "spice", "vinegar", "oil", "seasoning"]):
        return "sauces_condiments"
    if any(k in c for k in ["fruit", "vegetable", "salad", "legume", "bean"]):
        return "fruits_vegetables"
    if any(k in c for k in ["meal", "pizza", "sandwich", "soup", "prepared"]):
        return "prepared_meals"
    if "plant-based" in c:
        return "plant_protein_nuts"
    return "other"


def count_cross_rules(text: str) -> int:
    hits = 0
    for p1, p2 in CROSS_RULE_PATTERNS:
        if p1.search(text) and p2.search(text):
            hits += 1
    return hits


def ascii_ratio(s: str) -> float:
    if not s:
        return 0.0
    ascii_chars = sum(1 for ch in s if ord(ch) < 128)
    return ascii_chars / len(s)


def prepare_open_food_facts(max_scan_rows: int = 5_500_000, target_samples: int = 120_000) -> dict:
    off_path = resolve_source_file("en.openfoodfacts.org.products.csv.gz")
    print(f"[OFF] 正在流式扫描 {off_path} (筛选销售地包含美国的商品) ...")

    usecols = [
        "code", "last_modified_t", "brands", "product_name", "countries_en", "categories_en",
        "ingredients_text", "allergens_en", "traces_en",
        "additives_n", "additives_en", "nutriscore_grade", "nova_group",
        "energy-kcal_100g", "fat_100g", "saturated-fat_100g", "sugars_100g",
        "proteins_100g", "sodium_100g",
    ]

    chunks = []
    scanned = 0
    for chunk in pd.read_csv(
        off_path,
        sep="\t",
        usecols=usecols,
        chunksize=150_000,
        low_memory=False,
        dtype={"code": str},
        on_bad_lines="error",
    ):
        scanned += len(chunk)
        chunk = chunk[
            chunk["ingredients_text"].notna()
            & chunk["product_name"].notna()
            & chunk["countries_en"].fillna("").str.contains("United States", case=False, regex=False)
            & chunk["nutriscore_grade"].isin(["a", "b", "c", "d", "e"])
            & chunk["nova_group"].isin([1, 2, 3, 4])
            & chunk["additives_n"].notna()
        ].copy()

        if chunk.empty:
            if scanned >= max_scan_rows:
                break
            continue

        # 过滤纯美方英文商品名及合理长度英文配料文本
        chunk["ingredients_text"] = chunk["ingredients_text"].astype(str).str.strip()
        chunk["product_name"] = chunk["product_name"].astype(str).str.strip()
        mask_len = (
            (chunk["ingredients_text"].str.len() >= 12)
            & (chunk["ingredients_text"].str.len() <= 1200)
            & (chunk["product_name"].str.len() >= 2)
        )
        mask_ascii = (chunk["ingredients_text"].map(ascii_ratio) >= 0.90) & (chunk["product_name"].map(ascii_ratio) >= 0.90)
        chunk = chunk[mask_len & mask_ascii]

        # 物理合理范围过滤
        num_cols = {
            "energy-kcal_100g": (0.0, 950.0),
            "fat_100g": (0.0, 100.0),
            "saturated-fat_100g": (0.0, 100.0),
            "sugars_100g": (0.0, 100.0),
            "proteins_100g": (0.0, 100.0),
            "sodium_100g": (0.0, 40.0),
            "additives_n": (0.0, 30.0),
        }
        for col, (lo, hi) in num_cols.items():
            chunk[col] = pd.to_numeric(chunk[col], errors="coerce")
            chunk = chunk[chunk[col].notna() & (chunk[col] >= lo) & (chunk[col] <= hi)]

        if not chunk.empty:
            chunks.append(chunk)

        total_collected = sum(len(c) for c in chunks)
        print(f"[OFF] 已扫描 {scanned:,} 行，累计合格样本 {total_collected:,} 行")
        if scanned >= max_scan_rows or total_collected >= target_samples * 3:
            break

    df = pd.concat(chunks, ignore_index=True)
    df = df.drop_duplicates().reset_index(drop=True)
    df["source_sha256"] = file_hash(off_path)

    # 衍生特征与标准化字段
    df["additives_en"] = df["additives_en"].fillna("").astype(str)
    df["categories_en"] = df["categories_en"].fillna("").astype(str)
    df["allergens_en"] = df["allergens_en"].fillna("").astype(str).str.lower()
    df["traces_en"] = df["traces_en"].fillna("").astype(str)

    df["ingredient_count"] = df["ingredients_text"].apply(
        lambda s: min(60, max(1, len([x for x in re.split(r"[,;]+", s) if x.strip()])))
    )
    df["high_concern_additives"] = df["additives_en"].apply(
        lambda s: len(HIGH_CONCERN_ADDITIVES_RE.findall(s))
    )
    df["additive_stack_index"] = (df["additives_n"] * 0.85 + df["high_concern_additives"] * 0.6).round(2)
    df["has_traces"] = (df["traces_en"].str.strip() != "").astype(int)
    df["category_group"] = df["categories_en"].apply(map_off_category)

    combined_for_rules = df["ingredients_text"] + " " + df["additives_en"]
    df["cross_rule_hits"] = combined_for_rules.apply(count_cross_rules)

    # 复合文本输入（严禁放入 allergens_en / traces_en / nutriscore / nova 以杜绝目标泄漏）
    df["text"] = (
        df["product_name"] + " | " + df["category_group"] + " | "
        + df["ingredients_text"].str.slice(0, 600)
        + np.where(df["additives_en"] != "", " | additives: " + df["additives_en"].str.slice(0, 200), "")
    )

    # 4 级食安危害校准标签（聚焦化学添加剂负荷/高关注添加剂/配伍规则/极端盐糖与重度超加工，避免单纯高脂奶酪等误判高危）
    g = df["nutriscore_grade"].values
    nova = df["nova_group"].values
    add_n = df["additives_n"].values
    hc_arr = df["high_concern_additives"].values
    cr_arr = df["cross_rule_hits"].values
    tr_arr = df["has_traces"].values
    na_arr = df["sodium_100g"].values
    sg_arr = df["sugars_100g"].values

    risk_level = np.zeros(len(df), dtype=int)
    for idx in range(len(df)):
        grade_i = g[idx]
        nova_i = int(nova[idx])
        add_i = float(add_n[idx])
        hc_i = int(hc_arr[idx])
        cr_i = int(cr_arr[idx])
        na_i = float(na_arr[idx])
        sg_i = float(sg_arr[idx])

        pts = 0.0
        if hc_i >= 3:
            pts += 4.5
        elif hc_i == 2:
            pts += 3.0
        elif hc_i == 1:
            pts += 1.8

        pts += cr_i * 2.4

        if add_i >= 7:
            pts += 2.4
        elif add_i >= 4:
            pts += 1.4
        elif add_i >= 1:
            pts += 0.4

        if nova_i >= 4:
            pts += 0.8
        elif nova_i == 3:
            pts += 0.2

        if na_i >= 1.5:
            pts += 1.8
        elif na_i >= 0.9:
            pts += 0.7

        if sg_i >= 35.0:
            pts += 1.6
        elif sg_i >= 22.0:
            pts += 0.7

        if grade_i == "e" and (nova_i >= 4 or add_i >= 2):
            pts += 1.4
        elif grade_i == "d" and nova_i >= 4:
            pts += 0.5

        if tr_arr[idx] == 1 and nova_i >= 3:
            pts += 0.2

        if pts >= 5.0:
            risk_level[idx] = 3  # HIGH_HAZARD
        elif pts >= 2.8:
            risk_level[idx] = 2  # MEDIUM_RISK
        elif pts >= 1.1:
            risk_level[idx] = 1  # LOW_RISK
        else:
            risk_level[idx] = 0  # SAFE

    df["risk_level"] = risk_level
    df["nova_label"] = df["nova_group"].astype(int) - 1

    # An absent declaration is unknown. Traces are separate from declared allergens.
    df["declaration_known"] = df["allergens_en"].str.strip().ne("")
    for allergen_name, keywords in ALLERGEN_KEYS:
        df[f"allergen_{allergen_name}"] = declaration_masks(df["allergens_en"], keywords).astype(int)
        df[f"trace_{allergen_name}"] = declaration_masks(df["traces_en"], keywords).astype(int)

    # Experimental quotas, not population prevalence.
    if len(df) > target_samples:
        class_caps = {
            0: int(target_samples * 0.45),
            1: int(target_samples * 0.27),
            2: int(target_samples * 0.17),
            3: int(target_samples * 0.11),
        }
        sampled_parts = []
        for cls in [0, 1, 2, 3]:
            part = df[df["risk_level"] == cls]
            cap = class_caps[cls]
            if len(part) > cap:
                part = part.sample(n=cap, random_state=42)
            sampled_parts.append(part)
        df = pd.concat(sampled_parts, ignore_index=True)
        df = df.sample(frac=1.0, random_state=42).reset_index(drop=True)

    # 统一列名并划分 train/val/test (80% / 10% / 10%)
    df = df.rename(columns={
        "energy-kcal_100g": "energy_kcal_100g",
        "saturated-fat_100g": "saturated_fat_100g",
    })

    df = food_partitions(df)

    keep_cols = [
        "code", "last_modified_t", "brands", "source_sha256", "countries_en", "categories_en",
        "ingredients_text", "allergens_en", "traces_en", "declaration_known", "food_group",
        *[f"trace_{k}" for k, _ in ALLERGEN_KEYS],
        "product_name", "category_group", "text",
        "ingredient_count", "additives_n", "high_concern_additives", "additive_stack_index",
        "has_traces", "cross_rule_hits",
        "energy_kcal_100g", "fat_100g", "saturated_fat_100g", "sugars_100g", "proteins_100g", "sodium_100g",
        "nutriscore_grade", "nova_label", "risk_level", "split",
    ] + [f"allergen_{k}" for k, _ in ALLERGEN_KEYS]

    out_path = os.path.join(DATA_DIR, "off_food_clean.csv")
    df[keep_cols].to_csv(out_path, index=False, encoding="utf-8")

    summary = {
        "file": out_path,
        "total_rows": int(len(df)),
        "risk_level_dist": {str(k): int(v) for k, v in df["risk_level"].value_counts().sort_index().items()},
        "nova_dist": {str(k): int(v) for k, v in df["nova_label"].value_counts().sort_index().items()},
        "allergen_positives": {f"allergen_{k}": int(df[f"allergen_{k}"].sum()) for k, _ in ALLERGEN_KEYS},
        "split_dist": {str(k): int(v) for k, v in df["split"].value_counts().items()},
    }
    print(f"[OFF] 清洗完成 -> {out_path} ({len(df):,} 行)")
    return summary


# ==============================================================================
# 2. NYC DOHMH + Chicago Food Inspections 清洗与统一对齐
# ==============================================================================
def map_facility_category(text: str) -> str:
    if not isinstance(text, str):
        return "other"
    t = text.lower()
    if any(k in t for k in ["school", "daycare", "hospital", "nursing", "long term", "cafeteria", "university"]):
        return "school_canteen_institution"
    if any(k in t for k in ["chinese", "japanese", "korean", "thai", "vietnamese", "asian", "indian", "sushi"]):
        return "restaurant_asian"
    if any(k in t for k in ["bakery", "coffee", "tea", "cafe", "donut", "ice cream", "juice", "smoothie"]):
        return "cafe_bakery_drinks"
    if any(k in t for k in ["pizza", "italian", "mexican", "latin", "spanish", "caribbean"]):
        return "restaurant_latin_italian"
    if any(k in t for k in ["grocery", "supermarket", "market", "deli", "convenience"]):
        return "grocery_market"
    if any(k in t for k in ["fast food", "chicken", "burger", "sandwich", "hotdog"]):
        return "fast_food_deli"
    if any(k in t for k in ["american", "restaurant", "steak", "seafood", "bar", "tavern", "grill", "mobile"]):
        return "restaurant_general"
    return "other"


def map_inspection_type(text: str) -> str:
    if not isinstance(text, str):
        return "other"
    t = text.lower()
    if "re-inspection" in t or "reinspection" in t:
        return "re_inspection"
    if "complaint" in t:
        return "complaint"
    if "license" in t or "pre-permit" in t or "initial" in t:
        return "license_pre_open"
    if "cycle" in t or "canvass" in t:
        return "routine_cycle"
    return "other"


def compute_prior_history(df: pd.DataFrame, entity_col: str, date_col: str) -> pd.DataFrame:
    """严格按时间先后顺序计算每次巡检之前的历史记录（绝对无当前检查泄漏）"""
    if df[[entity_col, date_col]].isna().any().any():
        raise ValueError("Inspection history requires entity and date")
    df = df.copy()
    df[date_col] = pd.to_datetime(df[date_col]).dt.normalize()
    df = df.sort_values([entity_col, date_col], kind="stable").reset_index(drop=True)
    daily = df.assign(high=df.risk_level.ge(2)).groupby([entity_col, date_col], sort=False).agg(
        n=("high", "size"), high=("high", "sum"), score=("risk_score_target", "sum"),
        crit=("is_critical_event", "sum")).reset_index()
    keys = ["n", "high", "score", "crit"]
    groups = daily.groupby(entity_col, sort=False)
    prev = groups[keys].cumsum() - daily[keys]
    count = prev.n.replace(0, np.nan)
    daily["prev_inspections"] = prev.n
    daily["prev_high_risk_count"] = prev.high
    daily["prev_avg_risk_score"] = (prev.score / count).fillna(20.).round(2)
    daily["prev_critical_rate"] = (prev.crit / count).fillna(0.).round(4)
    daily["days_since_last"] = groups[date_col].diff().dt.days.fillna(180).clip(upper=1095)
    df = df.merge(daily.drop(columns=keys), on=[entity_col, date_col], validate="many_to_one")
    return df


def prepare_inspections(nyc_cap: int = 70_000, chi_cap: int = 70_000) -> dict:
    nyc_path = resolve_source_file("DOHMH_New_York_City_Restaurant_Inspection_Results_20261127.csv")
    chi_zip_path = resolve_source_file("archive.zip")

    # --- A. 处理 NYC DOHMH ---
    print(f"[NYC] 正在读取并按事件聚合 {nyc_path} ...")
    nyc = pd.read_csv(
        nyc_path,
        usecols=[
            "CAMIS", "DBA", "CUISINE DESCRIPTION", "INSPECTION DATE",
            "VIOLATION DESCRIPTION", "CRITICAL FLAG", "SCORE", "INSPECTION TYPE",
        ],
        low_memory=False,
    )
    nyc = nyc.dropna(subset=["CAMIS"])
    nyc["CAMIS"] = nyc["CAMIS"].astype("int64")
    nyc = nyc[(nyc["INSPECTION DATE"] != "01/01/1900") & nyc["SCORE"].notna()].copy()
    nyc["insp_dt"] = pd.to_datetime(nyc["INSPECTION DATE"], format="%m/%d/%Y", errors="coerce")
    nyc = nyc[nyc["insp_dt"].notna()].copy()
    nyc["is_crit_row"] = (nyc["CRITICAL FLAG"] == "Critical").astype(int)

    nyc_events = nyc.groupby(["CAMIS", "insp_dt"], as_index=False).agg(
        dba=("DBA", "first"),
        cuisine_raw=("CUISINE DESCRIPTION", "first"),
        insp_type_raw=("INSPECTION TYPE", "first"),
        score=("SCORE", "max"),
        is_critical_event=("is_crit_row", "max"),
        violation_text=("VIOLATION DESCRIPTION", lambda s: " | ".join(dict.fromkeys([str(x).strip() for x in s.dropna() if str(x).strip()]))),
    )

    nyc_events["description_missing"] = nyc_events.violation_text.eq("")
    nyc_events["native_score"] = nyc_events.score
    nyc_events["native_result"] = ""
    nyc_events["source_key"] = "NYC_" + nyc_events.CAMIS.astype(str) + "_" + nyc_events.insp_dt.dt.strftime("%Y-%m-%d")
    nyc_events["source_sha256"] = file_hash(nyc_path)

    # Project-defined mapping, only used as a target.
    sc = nyc_events["score"].values
    crit = nyc_events["is_critical_event"].values
    nyc_risk = np.zeros(len(nyc_events), dtype=int)
    for i in range(len(nyc_events)):
        if sc[i] >= 28:
            nyc_risk[i] = 3
        elif sc[i] >= 21:
            nyc_risk[i] = 2
        elif sc[i] >= 14 or crit[i] == 1:
            nyc_risk[i] = 1
        else:
            nyc_risk[i] = 0

    nyc_events["risk_level"] = nyc_risk
    nyc_events["risk_score_target"] = np.clip(nyc_events["score"] * 2.0, 0.0, 100.0).round(2)
    nyc_events["baseline_risk_tier"] = 2.0
    nyc_events = compute_prior_history(nyc_events, "CAMIS", "insp_dt")
    nyc_events["city"] = "NYC"
    nyc_events["entity_id"] = "NYC_" + nyc_events["CAMIS"].astype(str)
    nyc_events["facility_category"] = nyc_events["cuisine_raw"].apply(map_facility_category)
    nyc_events["inspection_category"] = nyc_events["insp_type_raw"].apply(map_inspection_type)

    # --- B. 处理 Chicago Food Inspections ---
    print(f"[CHI] 正在读取 {chi_zip_path} ...")
    with zipfile.ZipFile(chi_zip_path) as z:
        with z.open("food-inspections.csv") as f:
            chi = pd.read_csv(
                f,
                usecols=["Inspection ID", "DBA Name", "License #", "Facility Type", "Risk", "Inspection Date", "Inspection Type", "Results", "Violations"],
                low_memory=False,
            )

    chi = chi[chi["Results"].isin(["Pass", "Pass w/ Conditions", "Fail"]) & chi["License #"].gt(0) & chi["Inspection ID"].notna()].copy()
    chi["insp_dt"] = pd.to_datetime(chi["Inspection Date"], errors="coerce")
    chi = chi[chi["insp_dt"].notna()].copy()

    chi["source_key"] = "CHI_" + chi["Inspection ID"].astype("int64").astype(str)
    chi = chi.drop_duplicates()
    if not chi.source_key.is_unique:
        raise ValueError("Conflicting rows for a Chicago inspection ID")
    chi["source_sha256"] = file_hash(chi_zip_path)
    chi["native_result"] = chi["Results"]
    chi["native_score"] = np.nan
    chi["violation_text"] = chi["Violations"].fillna("").str.strip()
    chi["description_missing"] = chi.violation_text.eq("")
    chi["has_viol"] = ~chi.description_missing

    res = chi["Results"].values
    hv = chi["has_viol"].values
    chi_risk = np.zeros(len(chi), dtype=int)
    chi_score = np.zeros(len(chi), dtype=float)
    chi_crit = np.zeros(len(chi), dtype=int)
    for i in range(len(chi)):
        if res[i] == "Fail":
            chi_risk[i] = 3
            chi_score[i] = 90.0
            chi_crit[i] = 1
        elif res[i] == "Pass w/ Conditions":
            chi_risk[i] = 2
            chi_score[i] = 65.0
            chi_crit[i] = 1
        elif hv[i]:
            chi_risk[i] = 1
            chi_score[i] = 32.0
            chi_crit[i] = 0
        else:
            chi_risk[i] = 0
            chi_score[i] = 10.0
            chi_crit[i] = 0

    chi["risk_level"] = chi_risk
    chi["risk_score_target"] = chi_score
    chi["is_critical_event"] = chi_crit
    chi["baseline_risk_tier"] = chi["Risk"].map({"Risk 1 (High)": 1.0, "Risk 2 (Medium)": 2.0, "Risk 3 (Low)": 3.0}).fillna(2.0)
    chi = compute_prior_history(chi, "License #", "insp_dt")
    chi["city"] = "CHICAGO"
    chi["entity_id"] = "CHI_" + chi["License #"].astype("int64").astype(str) + ".0"
    chi["dba"] = chi["DBA Name"].fillna("Unknown")
    chi["facility_category"] = chi["Facility Type"].apply(map_facility_category)
    chi["inspection_category"] = chi["Inspection Type"].apply(map_inspection_type)

    # 抽样均衡（按商户 entity_id 整体抽样，防止破坏组内历史与泄露）
    def sample_by_entity(df_in: pd.DataFrame, max_rows: int) -> pd.DataFrame:
        if len(df_in) <= max_rows:
            return df_in
        frac = max_rows / len(df_in)
        unique_ents = df_in["entity_id"].drop_duplicates().sample(frac=frac, random_state=42)
        return df_in[df_in["entity_id"].isin(set(unique_ents))].reset_index(drop=True)

    nyc_sub = sample_by_entity(nyc_events, nyc_cap)
    chi_sub = sample_by_entity(chi, chi_cap)

    cols = [
        "entity_id", "city", "dba", "facility_category", "inspection_category",
        "baseline_risk_tier", "prev_inspections", "prev_high_risk_count",
        "prev_avg_risk_score", "prev_critical_rate", "days_since_last",
        "violation_text", "risk_score_target", "risk_level", "insp_dt", "source_key",
        "native_result", "native_score", "is_critical_event", "description_missing", "source_sha256",
    ]
    unified = pd.concat([nyc_sub[cols], chi_sub[cols]], ignore_index=True)

    # 严格的按商户分组切分（同一家餐厅绝不同时出现在训练集和测试集）
    gss1 = GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=42)
    tr_idx, tmp_idx = next(gss1.split(unified, unified["risk_level"], unified["entity_id"]))
    tmp_df = unified.iloc[tmp_idx]
    gss2 = GroupShuffleSplit(n_splits=1, test_size=0.5, random_state=42)
    val_rel, test_rel = next(gss2.split(tmp_df, tmp_df["risk_level"], tmp_df["entity_id"]))

    unified["split"] = "train"
    unified.loc[tmp_df.iloc[val_rel].index, "split"] = "val"
    unified.loc[tmp_df.iloc[test_rel].index, "split"] = "test"

    out_path = os.path.join(DATA_DIR, "inspection_unified_clean.csv")
    unified.to_csv(out_path, index=False, encoding="utf-8")

    summary = {
        "file": out_path,
        "total_rows": int(len(unified)),
        "city_dist": {str(k): int(v) for k, v in unified["city"].value_counts().items()},
        "risk_level_dist": {str(k): int(v) for k, v in unified["risk_level"].value_counts().sort_index().items()},
        "split_dist": {str(k): int(v) for k, v in unified["split"].value_counts().items()},
    }
    print(f"[INSP] 清洗完成 -> {out_path} ({len(unified):,} 行)")
    return summary


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--off-only", action="store_true", help="Only rebuild United States off_food_clean.csv and refresh dataset_summary.json")
    args = parser.parse_args()

    summary_path = os.path.join(ARTIFACTS_DIR, "dataset_summary.json")
    existing_summary = {}
    if os.path.exists(summary_path):
        with open(summary_path, "r", encoding="utf-8") as f:
            existing_summary = json.load(f)

    off_summary = prepare_open_food_facts()
    insp_summary = existing_summary.get("inspections_unified") if args.off_only else prepare_inspections()
    if insp_summary is None:
        insp_summary = prepare_inspections()
    full_summary = {
        "open_food_facts": off_summary,
        "inspections_unified": insp_summary,
    }
    cn_csv = os.path.join(DATA_DIR, "chinese_food_clean.csv")
    if os.path.exists(cn_csv):
        cn_df = pd.read_csv(cn_csv, usecols=["risk_level", "nova_label", "split"] + [f"allergen_{k}" for k, _ in ALLERGEN_KEYS])
        full_summary["chinese_cuisine"] = {
            "file": cn_csv,
            "total_rows": int(len(cn_df)),
            "risk_level_dist": {str(k): int(v) for k, v in cn_df["risk_level"].value_counts().sort_index().items()},
            "nova_dist": {str(k): int(v) for k, v in cn_df["nova_label"].value_counts().sort_index().items()},
            "allergen_positives": {f"allergen_{k}": int(cn_df[f"allergen_{k}"].sum()) for k, _ in ALLERGEN_KEYS},
            "split_dist": {str(k): int(v) for k, v in cn_df["split"].value_counts().items()},
        }
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(full_summary, f, ensure_ascii=False, indent=2)
    print("\n=== 数据清洗总结 ===")
    print(json.dumps(full_summary, ensure_ascii=False, indent=2))
