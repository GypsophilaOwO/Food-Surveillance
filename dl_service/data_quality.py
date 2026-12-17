"""Shared data safeguards. Exclude audit keys, source outcomes and labels from model inputs."""
import hashlib
import unicodedata
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupShuffleSplit


def file_hash(path):
    with open(path, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def grouped(frame, right_fraction, key="entity_id", seed=42):
    if frame[key].isna().any() or frame[key].astype(str).str.strip().eq("").any():
        raise ValueError("Missing partition key")
    split = GroupShuffleSplit(n_splits=1, test_size=right_fraction, random_state=seed)
    i, j = next(split.split(frame, groups=frame[key]))
    left, right = (frame.iloc[idx].reset_index(drop=True) for idx in (i, j))
    if not set(left[key]).isdisjoint(right[key]):
        raise ValueError("Partition overlap")
    return left, right


def food_partitions(frame):
    """Union overlapping names, texts and source keys, including transitive recipe/barcode matches."""
    df = frame.copy()
    for key in ["product_name", "text"]:
        df[key] = df[key].str.replace("\x00", "", regex=False)
        if df[key].isna().any() or df[key].str.strip().eq("").any():
            raise ValueError("Missing food identity or input")
    # Retain the earliest partition's copy. A change of label is not a duplicate.
    if "split" in df:
        df = df.sort_values("split", key=lambda s: s.map({"train": 0, "val": 1, "test": 2}), kind="stable")
    columns = df.columns.difference(["split", "record_no", "food_group"])
    df = df.drop_duplicates(subset=list(columns)).sort_index().reset_index(drop=True)
    parent = list(range(len(df)))

    def root(x):
        while x != parent[x]:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def join(keys, min_len=1):
        first = {}
        for i, raw in enumerate(keys):
            text = " ".join(unicodedata.normalize("NFKC", str(raw)).casefold().split())
            if len(text) >= min_len:
                parent[root(i)] = root(first.setdefault(text, i))

    join(df["product_name"])
    join(df["text"])
    if "code" in df:
        join(df.code.fillna(""))
    if "source_key" in df:
        join(df.source_key.fillna(""))
    if "ingredients_text" in df:
        join(df.ingredients_text.fillna(""), 60)
    # Legacy OFF exports kept only the first 600 characters of the ingredient list.
    join((r.text.removeprefix(f"{r.product_name} | {r.category_group} | ").partition(" | additives: ")[0]
          for r in df[["product_name", "category_group", "text"]].itertuples()), 60)
    df["food_group"] = [root(i) for i in range(len(df))]
    _, rest = grouped(df, .2, "food_group")
    val, test = grouped(rest, .5, "food_group")
    df["split"] = np.select([df.food_group.isin(test.food_group), df.food_group.isin(val.food_group)],
                            ["test", "val"], default="train")
    return df


def food_for_training(path):
    # Python csv preserves characters following embedded NULs, unlike the C reader.
    df = pd.read_csv(path, engine="python", dtype={"code": str}, keep_default_na=False)
    if "record_no" not in df:
        df.insert(0, "record_no", np.arange(len(df)) + 2)
    if {"food_group", "nutrition_review", "label_review"}.issubset(df):
        if df.groupby("food_group").split.nunique().max() != 1:
            raise ValueError("Food identity crosses partitions")
        return df
    df = food_partitions(df)
    df["nutrition_review"] = (
        (df.fat_100g + df.sugars_100g + df.proteins_100g + df.sodium_100g).gt(101 + 1e-8)
        | (df.saturated_fat_100g - df.fat_100g).gt(.1 + 1e-8)
        | (df.energy_kcal_100g.eq(0) & (df.fat_100g + df.sugars_100g + df.proteins_100g).gt(1)))
    df["label_review"] = False
    if "declaration_known" in df or Path(path).name == "off_food_clean.csv":
        allergens = df.filter(regex=r"^allergen_").columns
        # Never use legacy peanut/nut co-labels or an absent declaration as ground truth.
        ambiguous = (df.allergen_peanuts.eq(1) & df.allergen_nuts.eq(1)
                     if "declaration_known" not in df else pd.Series(False, index=df.index))
        unknown = df[allergens].eq(0).all(axis=1)
        if "declaration_known" in df:
            unknown |= ~df.declaration_known.astype(str).str.lower().isin(["true", "1"])
        df["allergen_status"] = np.select([ambiguous, unknown], ["VERIFY_SOURCE", "UNKNOWN"],
                                           default="DECLARATION_LABELS")
        df.loc[unknown, allergens] = -1
        # Only the tree-nut target is ambiguous. Masking the whole row would erase
        # every positive peanut target in the historical OFF export.
        df.loc[ambiguous, "allergen_nuts"] = -1
    elif "has_raw" not in df:
        from prepare_chinese_datasets import compute_cn_risk_and_nova
        cols = ["product_name", "category_group", "energy_kcal_100g", "fat_100g", "saturated_fat_100g",
                "sugars_100g", "sodium_100g", "additives_n", "high_concern_additives", "cross_rule_hits"]
        assumed = [compute_cn_risk_and_nova(*values[:-1], has_raw=False, cross_hits=values[-1])[0]
                   for values in df[cols].itertuples(index=False, name=None)]
        df["label_review"] = df.risk_level.ne(assumed)
    return df
