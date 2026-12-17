"""FoodSurveillance v2.3.1 — read-only audit of the three clean ML tables.

Run from the project root: python -B scripts/audit_training_data.py
No database, model inference, network requests or changes to training data.
"""
import argparse
import csv
import hashlib
import json
import platform
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.model_selection import GroupShuffleSplit, StratifiedShuffleSplit

ROOT = Path(__file__).resolve().parents[1]
DL = ROOT / "dl_service"
ART = DL / "artifacts"
SOURCES = {
    "food_cn": ("chinese_food_clean.csv", "chinese_cuisine", "中餐与食材"),
    "food_us": ("off_food_clean.csv", "open_food_facts", "美国销售食品"),
    "inspection": ("inspection_unified_clean.csv", "inspections_unified", "两城餐饮巡检"),
}
SPLITS = ["train", "val", "test"]
FOOD_NUM = ("ingredient_count additives_n high_concern_additives additive_stack_index "
            "has_traces cross_rule_hits energy_kcal_100g fat_100g saturated_fat_100g "
            "sugars_100g proteins_100g sodium_100g").split()
ALLERGENS = ["allergen_" + k for k in "milk gluten soybeans nuts peanuts eggs seafood sesame".split()]
INS_NUM = ("baseline_risk_tier prev_inspections prev_high_risk_count prev_avg_risk_score "
           "prev_critical_rate days_since_last").split()
FOOD_COLS = (["product_name", "category_group", "text"] + FOOD_NUM +
             ["nutriscore_grade", "nova_label", "risk_level", "split"] + ALLERGENS)
INS_COLS = (["entity_id", "city", "dba", "facility_category", "inspection_category"] + INS_NUM +
            ["violation_text", "risk_score_target", "risk_level", "split"])
FOOD_TYPES = ("meat_poultry_seafood prepared_meals dairy bakery_grains beverages snacks_sweets "
              "sauces_condiments plant_protein_nuts fruits_vegetables other").split()
FACILITIES = ("school_canteen_institution restaurant_asian cafe_bakery_drinks restaurant_latin_italian "
              "grocery_market fast_food_deli restaurant_general other").split()
INSP_TYPES = "re_inspection complaint license_pre_open routine_cycle other".split()
EMPTY_TEXT = "No violations recorded during routine inspection."
ACTIONS = ["retain", "review", "hold"]


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def dist(values):
    return {str(k): int(v) for k, v in values.value_counts().sort_index().items()}


def breakdown(group, values):
    return {str(k): dist(values.loc[idx]) for k, idx in group.groupby(group).groups.items()}


def read_clean(path, inspection):
    """Do not let a ragged CSV silently shift the identifier column into a pandas index."""
    cols = INS_COLS if inspection else FOOD_COLS
    rows = []
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f, strict=True)
        if next(reader, None) != cols:
            raise ValueError(f"{path.name}: 列名或顺序与训练表不一致")
        for n, row in enumerate(reader, 2):
            if len(row) != len(cols):
                raise ValueError(f"{path.name}: CSV 记录 {n} 列数异常")
            rows.append(row)
    raw = pd.DataFrame.from_records(rows, columns=cols)
    del rows
    # Match the training scripts' default parser as well as the intact CSV reader.
    d = pd.read_csv(path)
    if len(raw) != len(d) or d.empty or set(d.split) != set(SPLITS):
        raise ValueError(f"{path.name}: 行数或 split 异常")
    numeric = (INS_NUM + ["risk_score_target"] if inspection else FOOD_NUM + ["nova_label"] + ALLERGENS)
    numeric += ["risk_level"]
    for col in numeric:
        raw[col] = pd.to_numeric(raw[col], errors="coerce")
        d[col] = pd.to_numeric(d[col], errors="coerce")
        bad = ~np.isfinite(raw[col]) | ~np.isclose(raw[col], d[col], atol=1e-12, rtol=0)
        if bad.any():
            raise ValueError(f"{path.name}: {col} 非有限数值或读取不一致，CSV 记录 {bad.idxmax() + 2}")
    for col in set(cols) - set(numeric):
        d[col] = d[col].fillna("").astype(str)
    if not d.risk_level.isin(range(4)).all():
        raise ValueError(f"{path.name}: 存在未知风险标签")
    d["risk_level"] = d.risk_level.astype(int)
    return raw, d


class Ledger:
    """Actions apply to future baseline preparation. Never update the source files."""
    def __init__(self, d):
        self.split = d.split
        self.marks = {}
        self.flags = pd.Series("", index=d.index)
        self.priority = np.zeros(len(d), dtype=np.int8)
        self.first = pd.Series("", index=d.index)

    def flag(self, code, title, mask, action="review"):
        mask = pd.Series(mask, index=self.split.index).astype(bool)
        self.marks[code] = dict(title=title, action=action, count=int(mask.sum()),
                                split=dist(self.split[mask]))
        if mask.any():
            self.flags.loc[mask] += code + "|"
            self.priority[mask] = np.maximum(self.priority[mask], ACTIONS.index(action))

    def export(self, out, key):
        action = pd.Series(np.take(ACTIONS, self.priority), index=self.split.index)
        rows = pd.DataFrame(dict(dataset=key, record_no=self.split.index + 2, split=self.split,
                                 action=action, duplicate_of=self.first, flags=self.flags.str.rstrip("|")))
        rows.to_csv(out / f"{key}_rows.csv", encoding="utf-8-sig", index=False, lineterminator="\n")
        return dict(actions=dist(action), actions_by_split=breakdown(self.split, action), checks=self.marks)


def profile(raw, d, ledger):
    result = {}
    empty = damaged = pd.Series(False, index=d.index)
    for key, col in raw.items():
        item = {"unique": int(col.nunique())}
        if pd.api.types.is_numeric_dtype(col):
            item.update(min=float(col.min()), median=float(col.median()), max=float(col.max()),
                        zero=int(col.eq(0).sum()), missing=0)
        else:
            blank = col.str.strip().eq("")
            corrupt = col.str.contains("\ufffd", regex=False)
            nul = col.str.contains("\0", regex=False)
            changed = col.ne(d[key])
            if (nul | changed).any():
                ledger.flag(f"parser_{key}", f"{key} 含 NUL 或训练读取值不同", nul | changed, "hold")
            empty = empty | blank
            damaged = damaged | corrupt
            item.update(missing=int(blank.sum()), replacement=int(corrupt.sum()),
                        nul=int(nul.sum()), parser_changed=int(changed.sum()),
                        max_length=int(col.str.len().max()))
        result[key] = item
    ledger.flag("empty", "空白字段", empty, "hold")
    ledger.flag("encoding", "文本含替换字符", damaged)
    return result


def overlap(left, right):
    matched = right.isin(left)
    return dict(left=len(left), right=len(right), shared_keys=int(right[matched].nunique()),
                right_rows=int(matched.sum()))


def entity_overlap(left, right):
    check = overlap(left.entity_id, right.entity_id)
    last = left.groupby("entity_id").prev_inspections.max()
    # Ordinal position only. Same-day events cannot be time-ordered here.
    later = right.prev_inspections.lt(right.entity_id.map(last))
    check["right_before_left_by_history"] = int(later.sum())
    return check


def collisions(key, split, risk):
    """For each definition report both repeated groups and affected holdout rows."""
    keys = key[key.notna()]
    sizes = keys.value_counts()
    conflicts = risk.loc[keys.index].groupby(keys, sort=False).nunique()
    parts = {s: keys[split.loc[keys.index] == s] for s in SPLITS}
    return dict(rows=len(keys), unique=len(sizes), repeated_groups=int(sizes.gt(1).sum()),
                repeated_extra=len(keys) - len(sizes), conflicting_groups=int(conflicts.gt(1).sum()),
                train_val=overlap(parts["train"], parts["val"]),
                train_test=overlap(parts["train"], parts["test"]),
                val_test=overlap(parts["val"], parts["test"]))


def group_id(d, cols):
    # Factorize tuples of values, not approximate hashes of concatenated strings.
    return d.groupby(cols, sort=False, dropna=False).ngroup()


def normalized(s):
    return s.str.normalize("NFKC").str.casefold().str.replace(r"\s+", " ", regex=True).str.strip()


def check_repeats(raw, d, ledger, inspection):
    text = "violation_text" if inspection else "text"
    inputs = (INS_NUM + ["city", "facility_category", "inspection_category", text] if inspection
              else FOOD_NUM + ["category_group", text])
    exact = group_id(raw, [c for c in raw if c != "split"])
    preferred = d.split.map(dict(train=0, val=1, test=2)).sort_values(kind="stable").index
    original = exact.loc[preferred].drop_duplicates()
    first = exact.map(pd.Series(original.index + 2, index=original.values))
    extra = first.ne(d.index + 2)
    ledger.first.loc[extra] = first[extra].astype(str)
    ledger.flag("duplicate", "全字段重复的多余记录（忽略 split）", extra, "hold")
    features = group_id(d, inputs)
    conflicts = d.risk_level.groupby(features, sort=False).transform("nunique").gt(1)
    ledger.flag("conflict", "相同模型输入对应多个风险标签", conflicts)
    ledger.flag("seen_input", "验证或测试输入也出现在训练集",
                d.split.ne("train") & features.isin(features[d.split.eq("train")]), "retain")
    keys = {"exact": exact, "inputs": features, "text": normalized(d[text])}
    if inspection:
        keys["entity"] = d.entity_id
        keys["business_name"] = normalized(d.dba)
        reused = d.split.groupby(d.entity_id).transform("nunique").gt(1)
        ledger.flag("entity_overlap", "同一主体进入多个主分区", reused, "hold")
        ledger.flag("template_conflict", "占位句且同输入等级冲突",
                    conflicts & d.violation_text.eq(EMPTY_TEXT), "retain")
    else:
        keys["name"] = normalized(d.product_name)
        ledger.flag("seen_name", "验证或测试名称与训练集重合",
                    d.split.ne("train") & keys["name"].isin(keys["name"][d.split.eq("train")]), "retain")
        keys["category_numeric"] = group_id(d, ["category_group"] + FOOD_NUM)
        aux = group_id(d, ALLERGENS + ["nova_label"])
        ledger.flag("aux_conflict", "相同模型输入的过敏原或 NOVA 标签不同",
                    aux.groupby(features).transform("nunique").gt(1))
    return {k: collisions(v, d.split, d.risk_level) for k, v in keys.items()}


def primary_split(d, key):
    def divide(frame, size):
        if key == "inspection":
            s = GroupShuffleSplit(n_splits=1, test_size=size, random_state=42)
            return next(s.split(frame, frame.risk_level, frame.entity_id))
        seed = 2026 if key == "food_cn" else 42
        s = StratifiedShuffleSplit(n_splits=1, test_size=size, random_state=seed)
        return next(s.split(frame, frame.risk_level))
    _, tmp = divide(d, .2)
    val, test = divide(d.iloc[tmp], .5)
    expected = pd.Series("train", index=d.index)
    expected.iloc[tmp[val]] = "val"
    expected.iloc[tmp[test]] = "test"
    return expected


def stratified(d, size):
    splitter = StratifiedShuffleSplit(n_splits=1, test_size=size, random_state=42)
    a, b = next(splitter.split(d, d.risk_level))
    return d.iloc[a], d.iloc[b]


def cross_city(d):
    # Match run_cross_city_experiment, including the internal source validation subset.
    result = {}
    for city, part in d.groupby("city"):
        source = part.sample(n=min(40000, len(part)), random_state=42)
        n = int(.1 * len(source))
        target = part.sample(n=min(15000, len(part)), random_state=42)
        cal, test = stratified(target, .95)
        result[city] = dict(as_source=entity_overlap(source.iloc[n:], source.iloc[:n]),
                            as_target=entity_overlap(cal, test))
    return result

def off_risk(d):
    """Reproduce the OFF labeling policy in prepare_datasets.py, NOT a predictive baseline."""
    nova = d.nova_label + 1
    a, h = d.additives_n, d.high_concern_additives
    p = np.select([h >= 3, h == 2, h == 1], [4.5, 3., 1.8])
    p += d.cross_rule_hits.to_numpy() * 2.4
    p += np.select([a >= 7, a >= 4, a >= 1], [2.4, 1.4, .4])
    p += np.select([nova >= 4, nova == 3], [.8, .2])
    p += np.select([d.sodium_100g >= 1.5, d.sodium_100g >= .9], [1.8, .7])
    p += np.select([d.sugars_100g >= 35, d.sugars_100g >= 22], [1.6, .7])
    p += np.select([(d.nutriscore_grade == "e") & ((nova >= 4) | (a >= 2)),
                    (d.nutriscore_grade == "d") & (nova >= 4)], [1.4, .5])
    p += np.where(d.has_traces.eq(1) & nova.ge(3), .2, 0.)
    return pd.Series(np.select([p >= 5, p >= 2.8, p >= 1.1], [3, 2, 1]), index=d.index)


def cn_replay(d, ledger):
    # Reuse the current recipe rule. No build(), raw file reads or model imports.
    sys.path.insert(0, str(DL))
    try:
        from prepare_chinese_datasets import compute_cn_risk_and_nova
    finally:
        sys.path.pop(0)
    cols = ["product_name", "category_group", "energy_kcal_100g", "fat_100g", "saturated_fat_100g",
            "sugars_100g", "sodium_100g", "additives_n", "high_concern_additives", "cross_rule_hits"]
    results = [compute_cn_risk_and_nova(*args[:-1], has_raw=False, cross_hits=args[-1])
               for args in d[cols].itertuples(index=False, name=None)]
    risk, _, nova = zip(*results)
    pred = pd.Series(risk, index=d.index)
    mismatch = d.risk_level.ne(pred)
    # has_raw was dropped. Only check feasibility for the unresolved rows.
    alt = [compute_cn_risk_and_nova(*args[:-1], has_raw=True, cross_hits=args[-1])[0]
           for args in d.loc[mismatch, cols].itertuples(index=False, name=None)]
    unexplained = mismatch.copy()
    unexplained.loc[mismatch] = d.risk_level[mismatch].ne(alt)
    ledger.flag("cn_raw_unknown", "假设非生食时等级与规则复算不符", mismatch)
    ledger.flag("cn_unexplained", "两种生食假设均无法复算等级", unexplained)
    ledger.flag("cn_nova", "中餐 NOVA 与现有规则不符", d.nova_label.ne(nova))
    ledger.flag("cn_grade", "中餐等级与派生字母不符",
                d.risk_level.map(dict(enumerate("acde"))).ne(d.nutriscore_grade), "hold")
    return pred


def check_food(d, key, ledger, repeats):
    cn = key == "food_cn"
    bounds = (d.ingredient_count.lt(1) | d.energy_kcal_100g.gt(950) | d.sodium_100g.gt(40)
              | d[FOOD_NUM].lt(0).any(axis=1) | d[FOOD_NUM[7:11]].gt(100).any(axis=1)
              | ~d.nutriscore_grade.isin(list("abcde")) | ~d.nova_label.isin(range(4))
              | ~d.category_group.isin(FOOD_TYPES) | ~d.has_traces.isin([0, 1])
              | ~d[ALLERGENS].isin([0, 1]).all(axis=1))
    ledger.flag("food_domain", "数值、分类或辅助标签越界", bounds, "hold")
    stack = d.additives_n * .85 + d.high_concern_additives * (.7 if cn else .6)
    ledger.flag("stack", "添加剂指数与派生公式不符", (stack - d.additive_stack_index).abs().gt(.0051))
    ledger.flag("mass", "脂肪、糖、蛋白质和钠合计超过 101 g/100 g",
                (d.fat_100g + d.sugars_100g + d.proteins_100g + d.sodium_100g).gt(101 + 1e-8))
    ledger.flag("saturated", "饱和脂肪高于总脂肪超过 0.1 g/100 g",
                (d.saturated_fat_100g - d.fat_100g).gt(.1 + 1e-8))
    ledger.flag("energy", "零能量但脂肪、糖和蛋白质合计超过 1 g/100 g",
                d.energy_kcal_100g.eq(0) & (d.fat_100g + d.sugars_100g + d.proteins_100g).gt(1))
    result = dict(nova_dist=dist(d.nova_label), grade_by_risk=breakdown(d.risk_level, d.nutriscore_grade),
                  allergen_positives=d[ALLERGENS].sum().astype(int).to_dict(),
                  allergen_test=d.loc[d.split.eq("test"), ALLERGENS].sum().astype(int).to_dict(),
                  no_allergen_mark=int(d[ALLERGENS].sum(axis=1).eq(0).sum()),
                  peanuts_and_nuts=int((d.allergen_peanuts.eq(1) & d.allergen_nuts.eq(1)).sum()))
    if cn:
        pred = cn_replay(d, ledger)
        estimated = d.fat_100g.map(lambda f: round(f * .31, 2))
        result["sat_matches_31pct"] = int(d.saturated_fat_100g.eq(estimated).sum())
    else:
        pred = off_risk(d)
        ledger.flag("off_rule", "OFF 等级与规则复算不符", pred.ne(d.risk_level))
        prefix = d.product_name + " | " + d.category_group + " | "
        ingredient = pd.Series([text[len(p):].partition(" | additives: ")[0] if text.startswith(p) else ""
                                for p, text in zip(prefix, d.text)], index=d.index)
        ledger.flag("off_format", "无法提取配料片段", ingredient.str.strip().eq(""))
        result["ingredient_at_limit"] = int(ingredient.str.len().eq(600).sum())
        long = normalized(ingredient)
        long = long.where(long.str.len().ge(60))
        repeats["ingredients60"] = collisions(long, d.split, d.risk_level)
        ledger.flag("seen_recipe", "验证或测试配料片段与训练集重合（至少 60 字符）",
                    d.split.ne("train") & long.notna() & long.isin(long[d.split.eq("train")]), "retain")
    same = pred.eq(d.risk_level)
    result.update(rule_matches=int(same.sum()), rule_by_split=dist(d.split[same]),
                  mismatches_by_risk=breakdown(d.risk_level[~same], pred[~same]))
    return result


def check_inspection(d, ledger):
    city, entity = d.city, d.entity_id
    chi = city.eq("CHICAGO")
    ny = city.eq("NYC")
    risk, score = d.risk_level, d.risk_score_target
    bad = (~(ny | chi) | (ny & ~entity.str.startswith("NYC_")) | (chi & ~entity.str.startswith("CHI_"))
           | ~d.facility_category.isin(FACILITIES) | ~d.inspection_category.isin(INSP_TYPES)
           | ~d.baseline_risk_tier.isin([1, 2, 3]) | ~d.prev_critical_rate.between(0, 1)
           | ~d.days_since_last.between(0, 1095) | ~score.between(0, 100))
    ledger.flag("inspection_domain", "城市、主体标识、分类或分数越界", bad, "hold")
    # Check file-order consistency. Dates cannot be recovered from the clean table.
    count = d.groupby("entity_id", sort=False).cumcount()
    high = risk.ge(2).astype(int)
    prior_high = high.groupby(entity).cumsum() - high
    avg = ((score.groupby(entity).cumsum() - score) / count.replace(0, 1)).where(count.gt(0), 20)
    # For NYC, the critical-event flag is absent. Only test integer feasibility and increments.
    crit = (count * d.prev_critical_rate).round()
    delta = crit.groupby(entity).diff().fillna(0)
    crit_bad = ((d.prev_critical_rate - crit / count.clip(lower=1)).abs().gt(.000051)
                | ~delta.isin([0, 1]) | (chi & crit.ne(prior_high)))
    ledger.flag("history", "按文件顺序回算的历史特征不一致",
                (count.ne(d.prev_inspections) | prior_high.ne(d.prev_high_risk_count)
                 | (avg - d.prev_avg_risk_score).abs().gt(.0051) | crit_bad
                 | (count.eq(0) & d.days_since_last.ne(180))), "hold")
    tied = count.gt(0) & d.days_since_last.eq(0)
    ledger.flag("same_day", "历史间隔为 0 天，需核实先后或重复上报", tied)
    placeholder = d.violation_text.eq(EMPTY_TEXT)
    ledger.flag("template", "原违规文本缺失时的统一占位句", placeholder, "retain")
    ledger.flag("chi_clipped", "芝加哥违规描述达到 900 字符截断边界",
                chi & d.violation_text.str.len().eq(900), "retain")
    ledger.flag("chi_score", "芝加哥派生分数与标签不一致",
                chi & score.ne(risk.map({0: 10, 1: 32, 2: 65, 3: 90})), "hold")
    lower = np.select([score.ge(56), score.ge(42), score.ge(28)], [3, 2, 1])
    ledger.flag("ny_score", "纽约分数与等级不相容",
                ny & risk.ne(lower) & ~(score.lt(28) & risk.eq(1)), "hold")
    return dict(city_dist=dist(city), city_risk=breakdown(city, risk), city_split=breakdown(city, d.split),
                inspection_types=dist(d.inspection_category), entities=dist(city[count.eq(0)]),
                same_day_city=dist(city[tied]), same_day_entities=int(entity[tied].nunique()),
                days_at_limit=dist(city[d.days_since_last.eq(1095)]),
                template_by_city=breakdown(city[placeholder], risk[placeholder]),
                ny_critical_unknown=int((ny & score.lt(28)).sum()),
                chi_scores_by_risk=breakdown(risk[chi], score[chi]), cross_city=cross_city(d))


def cache_check(key, texts):
    path = ART / f"emb_{key}.npz"
    if not path.is_file():
        return None
    # Same sample/order as semantic_encoder._compute_corpus_signature. Not a full cache hash.
    sig = hashlib.sha1(f"n={len(texts)}|ml=96|dim=384".encode())
    for i in np.linspace(0, len(texts) - 1, min(64, len(texts)), dtype=int):
        sig.update(texts.iloc[i].encode("utf-8"))
    with np.load(path, allow_pickle=False) as stored:
        cached = str(stored["signature"].item())
    return cached == sig.hexdigest()[:16]


def benchmark(key, report):
    """Compare frozen artifacts; never infer training provenance just from matching counts."""
    summary_path = ART / "dataset_summary.json"
    metrics_path = ART / f"{key}_metrics.json"
    pt = ART / ("inspection_multimodal_ft.pt" if key == "inspection" else f"{key}_ft.pt")
    evidence = {}
    if pt.is_file():
        evidence["model_sha256"] = sha(pt)
    if summary_path.is_file():
        saved = read_json(summary_path)[SOURCES[key][1]]
        current = {**report, **report["details"]}
        fields = ["total_rows", "split_dist", "risk_level_dist"]
        fields += ["city_dist"] if key == "inspection" else ["allergen_positives", "nova_dist"]
        evidence["summary_matches"] = {k: current[k] == saved.get(k) for k in fields}
    if not metrics_path.is_file():
        return evidence
    metrics = read_json(metrics_path)
    model = metrics["flagship_model"]
    cm = np.asarray(model["confusion_matrix"], dtype=int)
    support = [report["risk_by_split"]["test"].get(str(i), 0) for i in range(4)]
    acc = float(cm.trace() / cm.sum())
    f1 = float(np.mean(2 * cm.diagonal() / (cm.sum(axis=0) + cm.sum(axis=1)).clip(min=1)))
    evidence.update(metrics_sha256=sha(metrics_path), matrix=cm.tolist(),
                    sizes_match=all(metrics[s + "_samples"] == n for s, n in report["split_dist"].items()),
                    test_support_matches=cm.sum(axis=1).tolist() == support,
                    accuracy_from_matrix=acc, macro_f1_from_matrix=f1,
                    scores_match=abs(acc - model["accuracy"]) < .000051 and abs(f1 - model["macro_f1"]) < .000051)
    snapshot = ROOT / "frontend/src/pages/trace/inspection-baseline.json"
    if key == "inspection" and snapshot.is_file():
        baseline = read_json(snapshot)
        evidence["frontend_matches"] = dict(data=baseline["dataSha256"] == report["sha256"],
                                            model=baseline["modelSha256"] == evidence.get("model_sha256"),
                                            matrix=baseline["confusionMatrix"] == cm.tolist())
    return evidence


def audit(key, folder, out):
    name, _, title = SOURCES[key]
    path = folder / name
    digest = sha(path)
    inspection = key == "inspection"
    raw, d = read_clean(path, inspection)
    ledger = Ledger(d)
    category = d.facility_category if inspection else d.category_group
    props = profile(raw, d, ledger)
    ledger.flag("split_replay", "主分区与现行脚本固定种子重放结果不同",
                d.split.ne(primary_split(d, key)))
    repeats = check_repeats(raw, d, ledger, inspection)
    del raw
    details = check_inspection(d, ledger) if inspection else check_food(d, key, ledger, repeats)
    tune, cal = stratified(d[d.split.eq("val")], .5)
    text = "violation_text" if inspection else "text"
    texts = pd.concat([part[text] for part in (d[d.split.eq("train")], tune, cal, d[d.split.eq("test")])])
    details["tune_calibration"] = (entity_overlap(tune, cal) if inspection else
                                   overlap(normalized(tune.product_name), normalized(cal.product_name)))
    report = dict(title=title, file=name, sha256=digest, total_rows=len(d), fields=props,
                  split_dist=dist(d.split), risk_level_dist=dist(d.risk_level),
                  risk_by_split=breakdown(d.split, d.risk_level), category_split=breakdown(category, d.split),
                  category_risk=breakdown(category, d.risk_level), repeats=repeats, details=details)
    report["evidence"] = benchmark(key, report)
    report["evidence"]["cache_sample_matches"] = cache_check(key, texts)
    if sha(path) != digest:
        raise RuntimeError(f"{name} 在审计期间发生变更，请重跑")
    report.update(ledger.export(out, key))
    return report


def export_queue(datasets, out):
    """A short review sheet with no business text, in hold-first order."""
    queue = {"hold": [], "review": []}
    for key, result in datasets.items():
        checks = result["checks"]
        with (out / f"{key}_rows.csv").open(encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                action = row["action"]
                if action == "retain":
                    continue
                reasons = [checks[c]["title"] for c in row["flags"].split("|")
                           if checks[c]["action"] != "retain"]
                queue[action].append([result["file"], row["record_no"], row["split"],
                                      row["duplicate_of"], " / ".join(reasons)])
    with (out / "review_queue.csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["处置建议", "清洗文件", "CSV 记录编号", "分区", "重复参照编号", "触发原因"])
        for action, label in (("hold", "隔离"), ("review", "复核")):
            if len(queue[action]) != sum(d["actions"].get(action, 0) for d in datasets.values()):
                raise RuntimeError(f"{action} 清单和汇总数量不一致")
            writer.writerows([label, *row] for row in queue[action])


def render(report, output):
    template = Path(__file__).with_name("training_audit.html").read_text(encoding="utf-8")
    body = json.dumps(report, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    output.write_text(template.replace("__AUDIT_JSON__", body.replace("<", "\\u003c")), encoding="utf-8")


def raw_candidates():
    """Presence in the paths used by the preparation code is not a provenance guarantee."""
    downloads = Path.home() / "Downloads"
    data = DL / "data"
    paths = {name: [downloads] for name in ["recipe_corpus_full.json", "Ta-da-recipe-dataset-main.zip",
                                            "china-food-composition-data-main.zip"]}
    paths["xiachufang_sample.jsonl"] = [data / "raw"]
    for name in ("en.openfoodfacts.org.products.csv.gz", "archive.zip",
                 "DOHMH_New_York_City_Restaurant_Inspection_Results_20261127.csv"):
        paths[name] = [data, data / "raw", downloads]
    return {name: any((p / name).is_file() for p in dirs) for name, dirs in paths.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DL / "data")
    parser.add_argument("--output", type=Path, default=ROOT / "target/audit-v2.3.1")
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    scripts = ["prepare_chinese_datasets.py", "prepare_datasets.py", "bilingual_mapper.py", "calibration.py",
               "train_food_model.py", "train_inspection_model.py", "semantic_encoder.py"]
    report = dict(version="2.3.1-audit.1", runtime=dict(python=platform.python_version(),
                  numpy=np.__version__, pandas=pd.__version__, sklearn=sklearn.__version__),
                  code_sha256={s: sha(DL / s) for s in scripts}, datasets={})
    report["code_sha256"][Path(__file__).name] = sha(Path(__file__))
    report["raw_candidates_present"] = raw_candidates()
    for key in SOURCES:
        print(f"Auditing {SOURCES[key][0]} ...", flush=True)
        r = audit(key, args.data_dir, args.output)
        report["datasets"][key] = r
        print(f"  {r['total_rows']:,}  {r['actions']}", flush=True)
    rows = list(report["datasets"].values())
    report["total"] = sum(r["total_rows"] for r in rows)
    for field, keys in (("actions", ACTIONS), ("split_dist", SPLITS)):
        report[field] = {k: sum(r[field].get(k, 0) for r in rows) for k in keys}
        if sum(report[field].values()) != report["total"]:
            raise RuntimeError(f"{field} 总计不一致")
    export_queue(report["datasets"], args.output)
    (args.output / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2,
                                                        allow_nan=False) + "\n", encoding="utf-8")
    render(report, args.output / "audit.html")
    print(f"{report['total']:,} records -> {args.output}")


if __name__ == "__main__":
    main()
