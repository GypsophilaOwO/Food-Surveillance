"""Build private repair copies and verify the historical audit issues. No original data writes."""
import json

import pandas as pd

from . import repair_cohort as rc
from .inspection_cohort import DL, sha, check, old_frame, load, STAGE2
from data_quality import grouped, food_for_training
from train_inspection_model import training_frame, NUM_COLS, CAT_COLS
from prepare_datasets import ALLERGEN_KEYS, declaration_masks
from inspection_evidence import MISSING_TEXT


def separation(parts, key):
    group_sets = [set(df[key]) for df in parts]
    overlap = sum(map(len, group_sets)) - len(set.union(*group_sets))
    check(overlap == 0, "Split leakage")
    return dict(overlap=overlap, counts=list(map(len, parts)), groups=list(map(len, group_sets)))


def partitions(df, group):
    train, val, test = (df[df.split.eq(k)] for k in ("train", "val", "test"))
    tune, cal = grouped(val, .5, group)
    return separation([train, tune, cal, test], group)


def repair_food(path, folder):
    check(sha(path) == load(STAGE2 / "screen.json")["input_sha256"][path.name], "Original food CSV changed")
    df = food_for_training(path)
    us = path.name.startswith("off")
    if us:
        check(df.allergen_peanuts.eq(1).sum() == 5513, "Peanut positives lost")
        check(df.loc[df.allergen_peanuts.eq(1), "allergen_nuts"].eq(-1).all(), "Unverified tree nut target")
        check(df.loc[df.allergen_status.eq("UNKNOWN")].filter(regex="^allergen_(?!status)").eq(-1).all().all(),
              "Missing declarations treated as negatives")
    removed = sorted(set(range(2, (120000 if us else 120101)+2)) - set(df.record_no))
    check(removed == ([55629] if us else []), "Unexpected deduplication")
    changed = []
    for i, r in enumerate(pd.read_csv(path, engine="python", usecols=["text", "product_name"],
                                      keep_default_na=False).itertuples(index=False), 2):
        for field, text in r._asdict().items():
            if "\x00" in text:
                check(df.loc[df.record_no == i, field].item() == text.replace("\x00", ""), "Lost NUL suffix")
                changed.append([i, field])
    check(len(changed) == (0 if us else 6), "Unexpected NUL count")
    out = folder / path.name
    df.to_csv(out, index=False, lineterminator="\n")
    reread = pd.read_csv(out, usecols=["product_name", "text"], keep_default_na=False)
    for field in reread:
        check(df[field].equals(reread[field]) and not reread[field].str.contains("\x00", regex=False).any(),
              "C parser did not preserve repaired text")
    review = df.nutrition_review | df.label_review
    return dict(original_sha256=sha(path), copy_sha256=sha(out), rows=len(df), removed=removed, repaired=changed,
                partitions=partitions(df, "food_group"), nutrition_review=int(df.nutrition_review.sum()),
                label_review=int(df.label_review.sum()), withheld_training=int((df.split.eq("train") & review).sum()),
                allergen_status=df.allergen_status.value_counts().to_dict() if us else None)


def repair_inspection(folder):
    old = old_frame()
    d = training_frame(old)
    check(d.days_since_last.gt(0).all(), "Unresolved same-day gap")
    check(len(old) == len(d), "Lost events")
    cols = NUM_COLS + CAT_COLS + ["violation_text"]
    d["conflicting_inputs"] = d.groupby(cols, sort=False).risk_level.transform("nunique").gt(1)
    d["description_missing"] = d.violation_text.eq(MISSING_TEXT)
    d["same_day_repaired"] = old.days_since_last.eq(0)
    out = folder / rc.c.DATA.name
    d.to_csv(out, index=False, lineterminator="\n")
    cross = {}
    for city, city_frame in d.groupby("city"):
        src = city_frame.sample(n=min(40000, len(city_frame)), random_state=42)
        dst = city_frame.sample(n=min(15000, len(city_frame)), random_state=42)
        cross[city] = dict(source=separation(grouped(src, .1), "entity_id"),
                           target=separation(grouped(dst, .05), "entity_id"))
    return dict(original_sha256=sha(rc.c.DATA), copy_sha256=sha(out), rows=len(d),
                same_day_repaired=int(d.same_day_repaired.sum()), missing=int(d.description_missing.sum()),
                conflicts_retained=int(d.conflicting_inputs.sum()), partitions=partitions(d, "entity_id"),
                cross_city=cross)


def off_check():
    # Replay the public tag sample. It is not a join to the historical products.
    meta = load(STAGE2 / "manifest.json")
    name = "off_peanut.json"
    src = rc.fetch.DEFAULT
    out = rc.HOME / "off"
    if not (out / "raw" / name).exists():
        (out / "raw").mkdir(exist_ok=True, parents=True)
        (out / "raw" / name).write_bytes(rc.fetch.verified(src, name, meta[name]))
    products = json.loads(rc.fetch.verified(out, name, meta[name]))["products"]
    tags = pd.Series([",".join(r.get("allergens_tags", [])) for r in products])
    traces = pd.Series([",".join(r.get("traces_tags", [])) for r in products])
    keys = dict(ALLERGEN_KEYS)
    peanut, nut = [declaration_masks(tags, keys[k]) for k in ("peanuts", "nuts")]
    traced = declaration_masks(traces, keys["nuts"])
    return dict(products=len(tags), peanut=int(peanut.sum()), declared_nut=int(nut.sum()),
                only_peanut_in_pair=int((peanut & ~nut).sum()),
                nuts_trace_among_peanut_only=int((peanut & ~nut & traced).sum()))


def run():
    folder = rc.HOME / "copies"
    folder.mkdir(exist_ok=True, parents=True)
    report = {key: repair_food(DL / f"data/{key}_food_clean.csv", folder) for key in ["chinese", "off"]}
    report.update(inspection=repair_inspection(folder), off_check=off_check())
    data = json.dumps(report, indent=2, allow_nan=False) + "\n"
    (rc.HOME / "repairs.json").write_text(data, encoding="utf-8")
    print(data)


if __name__ == "__main__":
    run()
