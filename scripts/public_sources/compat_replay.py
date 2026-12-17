"""Replay a mixture of archived references locally. No text, official IDs or names in the output."""
import argparse
from pathlib import Path

import pandas as pd

from . import compat_cohort as cc, compat_model as cm
from .inspection_cohort import DATA, EMPTY, check, load, sha

rc = cm.rc


def repaired():
    """Secondary audit only. The frozen FT tokenizer expects its historical missing-value token."""
    path = rc.HOME / "copies" / DATA.name
    repair = load(rc.DOC / "repairs.json")["inspection"]
    check(sha(path) == repair["copy_sha256"] and sha(DATA) == repair["original_sha256"], "Wrong repair copy")
    copy = pd.read_csv(path)
    check(len(copy) == repair["rows"] and copy.days_since_last.gt(0).all(), "Corrupt history")
    rows = copy[cm.INPUTS].copy()
    rows.index = "CLEAN:" + (copy.index+2).astype(str)
    rows["route"] = "FT_ARCHIVE"
    rows["raw"] = rows.violation_text
    rows.loc[copy.description_missing.to_numpy(), "violation_text"] = EMPTY
    return rows, copy


def audit_copy(model):
    """Report separately, without changing the registered test or selecting a new rule."""
    archive, copy = repaired()
    test = copy.split.eq("test")
    df = copy[test].reset_index(drop=True)
    rows = pd.read_csv(cm.HOME / "original.csv")
    check(df.risk_level.equals(rows.risk_level) and df.city.equals(rows.city), "Alignment error")
    result = model.compare(archive, archive.index[test])
    check(result.missing.equals(df.description_missing), "Missing flag drift")
    df["predicted"] = result.predicted
    delta = df.predicted.ne(rows.predicted)
    check(not delta[~df.same_day_repaired].any(), "Unexpected change outside corrected histories")
    return dict(repaired_rows=int(df.same_day_repaired.sum()), changed=int(delta.sum()),
                before=cm.ev.metrics(df.assign(predicted=rows.predicted)), after=cm.ev.metrics(df),
                corrected_subset=cm.ev.metrics(df[df.same_day_repaired]))


def outcomes(frames):
    # NYC scores were not retained as a column in phase III. Re-read the locked month only for review.
    scores = {}
    hashes = load(rc.c.REFERENCE / "cohort.json")["month_hashes"]
    for month in cc.fetch.MONTHS:
        file = rc.OLD / "source/raw" / f"nyc_{month}.json"
        check(sha(file) == hashes[file.name], "Unverified NYC response")
        for row in load(file):
            if rc.eligible("nyc", row):
                key = rc.site("nyc", row) + "_" + row["inspection_date"][:10]
                scores[key] = max(scores.get(key, float("-inf")), float(row["score"]))
    results = {}
    for name, frame in frames.items():
        if name == "original":
            continue
        for r in frame.itertuples():
            if name == "third":
                results[r.event] = rc.c.OUTCOMES[r.native] if r.city == "CHICAGO" else scores[r.event]
            else:
                results[r.event] = r.native_result
    return results


def replay(model, frames, table, keys):
    if any(k.startswith("CLEAN:") for k in keys):
        table = cm.catalog(table, repaired()[0])
    scored = model._score(table, keys)
    refs = outcomes(frames)
    return cm.present(scored, model.lock["review_confidence"], [refs.get(k) for k in keys],
                      table.city.reindex(keys).tolist())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--keys", type=Path, help="UTF-8, one archive key per line")
    options.add_argument("--example", action="store_true", help="Use real local references to test each route")
    options.add_argument("--audit-copy", action="store_true", help="Check the repaired same-day histories")
    args = parser.parse_args()
    check(cm.policy() == load(cm.DOC / "policy.json"), "Unverified model")
    if args.audit_copy:
        results = audit_copy(cm.Predictor())
        cc.freeze(cm.HOME / "copy_check.json", results)
        print(results)
        return
    frames, table, _ = cc.inputs()
    if args.example:
        key = frames["original"].event.iloc[0]
        items = [key, key.replace("CSV:", "CLEAN:")]
        for route in ["FT_NYC", "XGB_RAW", "FT_HISTORICAL"]:
            items.append(table.index[table.route.eq(route) & table.raw.str.len().gt(100)][0])
        items.append(table.index[table.raw.eq("")][0])
    else:
        items = [s.strip() for s in args.keys.read_text(encoding="utf-8-sig").splitlines()]
    check(bool(items), "Empty request")
    display = replay(cm.Predictor(), frames, table, items)
    print(display.astype(object).where(display.notna(), "—").to_string())


if __name__ == "__main__":
    main()
