"""Compare both frozen baselines and the mixed-input predictor. No downloads or training."""
import argparse
import json
import platform
from pathlib import Path

import numpy as np
import pandas as pd

from . import compat_cohort as cc, compat_model as cm, repair_evaluation as r4
from .inspection_cohort import check, load, sha

ev, rc = cm.ev, cm.rc
REPLAY = {"original": "original", "third": "third", "fourth": "independent"}


def summarize(df, weights):
    d = ev.describe(df)
    m = np.array(d["overall"]["confusion"])
    d["highest_precision"] = float(m[3, 3] / m[:, 3].sum()) if m[:, 3].sum() else None
    d["highest_fp"] = int(m[:3, 3].sum())
    d["highest_fn"] = int(m[3, :3].sum())
    if set(weights) == set(d["cities"]):
        d["old_mix_accuracy"] = float(sum(w*d["cities"][k]["accuracy"] for k, w in weights.items()))
    if "day" in df:
        d.update(native_chicago=ev.native_chicago(df), months=ev.groups(df, df.day.str[:7]),
                 both_clear=ev.metrics(df[df.name_clear & ~df.seen_text & ~df.template]),
                 same_day=ev.metrics(df[df.same_day]),
                 long_chicago=ev.metrics(df[df.city.eq("CHICAGO") & df.full_text.str.len().gt(900)]))
    return d


def review(df, predictions, home, window, floor):
    audit = cm.present(predictions, floor, df.native_result, df.city)
    pointers = df[["source", "source_row", "day", "city", "native_result"]]
    output = pd.concat([pointers, audit], axis=1)
    missing = df.missing
    check(output.predicted.isna().equals(missing) and output.confidence.isna().equals(missing),
          "Exposed a grade without evidence")
    low = df.confidence.lt(floor)
    official = audit.review.str.contains("SOURCE_FAIL|SOURCE_CONDITIONAL")
    extra = audit.review.str.contains("SOURCE_SCORE_CONFLICT")
    flagged = audit.status.ne("REFERENCE_ONLY")
    missed = df.risk_level.eq(3) & df.predicted.ne(3)
    output.to_csv(home / f"{window}_review.csv", index=False, lineterminator="\n", encoding="utf-8-sig")
    return dict(missing=int(missing.sum()), missing_high=int((missing & df.risk_level.eq(3)).sum()),
                missing_high_missed=int((missing & missed).sum()), low=int(low.sum()), official=int(official.sum()),
                score_conflicts=int(extra.sum()), newly_flagged=int((extra & ~missing & ~low).sum()),
                combined=int(flagged.sum()), fraction=float(flagged.mean()), by_city=df[flagged].city.value_counts().to_dict(),
                missed_without_model_alert=int((missed & ~missing & ~low).sum()),
                missed_without_any_alert=int((missed & ~flagged).sum()), no_review=ev.metrics(df[~flagged]))


def evaluate(window, data, predictions, weights, home, floor):
    df = pd.concat([data.reset_index(drop=True), predictions], axis=1, verify_integrity=True)
    fields = ["city", "facility_category", "risk_level", "baseline", "direct", "compact", "predicted",
              "route", "missing", "confidence"]
    if "day" in df:
        fields += ["day", "name_clear", "seen_text", "template", "same_day", "native"]
    if window in REPLAY:
        previous = pd.read_csv(rc.HOME / (REPLAY[window] + ".csv"))
        for col, reference in [("risk_level", "risk_level"), ("baseline", "baseline"), ("direct", "predicted"),
                               ("predicted", "baseline" if window == "original" else "predicted")]:
            check(df[col].equals(previous[reference]), f"{window} changed prior predictions: {col}")
    candidate = df.predicted.eq(df.risk_level)
    original = df.baseline.eq(df.risk_level)
    result = dict(routes=df.route.value_counts().to_dict(), corrected=int((candidate & ~original).sum()),
                  regressed=int((original & ~candidate).sum()), changed_vs_direct=int(df.direct.ne(df.predicted).sum()),
                  changed_vs_ft=int(df.baseline.ne(df.predicted).sum()))
    for name, column in [("ft", "baseline"), ("direct", "direct"), ("compatible", "predicted")]:
        result[name] = summarize(df.assign(predicted=df[column]), weights)
    chi = df.city.eq("CHICAGO")
    compact = df[chi].assign(predicted=df.loc[chi, "compact"])
    result["compact_chicago"] = ev.metrics(compact)
    result["pair_ft"] = r4.paired(df)
    result["pair_direct"] = r4.paired(df.assign(baseline=df.direct))
    result["pair_chicago_ft"] = r4.paired(df[chi])
    if window in cc.WINDOWS:
        fields += ["source", "source_row", "native_result", "critical"]
        result["review"] = review(df, predictions, home, window, floor)
        result["source"] = dict(known_text=int(df.seen_text.sum()), clear_name=int(df.name_clear.sum()),
                                over_limit=int((chi & df.full_text.str.len().gt(900)).sum()))
        result["pair_chicago_compact"] = r4.paired(df[chi].assign(baseline=df.loc[chi, "compact"]))
        result["pair_months"] = {k: r4.paired(g) for k, g in df.groupby(df.day.str[:7])}
    output = df[fields].copy()
    output.insert(0, "site_index", pd.factorize(df.entity_id, sort=True)[0]+1)
    if window in cc.WINDOWS:
        output.loc[~candidate].to_csv(home / f"{window}_errors.csv", index=False, lineterminator="\n")
    output.to_csv(home / f"{window}.csv", index=False, lineterminator="\n")
    return result


def mixed_check(model, catalog, results):
    """Repeat inference through the normal endpoint after permuting all source types."""
    rows = pd.concat(results, ignore_index=True).sample(frac=1, random_state=ev.SEED).reset_index(drop=True)
    visible = model.predict(catalog, rows.event)
    check(visible.route.equals(rows.route), "Routing changed with order")
    check(visible.predicted.isna().equals(rows.missing), "Changed evidence state")
    ok = ~rows.missing
    check(visible.predicted[ok].eq(rows.predicted[ok]).all(), "Mixed inference changed a grade")
    return dict(rows=len(rows), checked=int(ok.sum()), hidden=int(rows.missing.sum()), route_changes=0, grade_changes=0)


def run(home=cm.HOME):
    import torch
    frames, table, meta = cc.inputs(home)
    model = cm.Predictor()
    weights = frames["original"].city.value_counts(normalize=True).to_dict()
    result = dict(version=meta["version"], policy=meta["policy"], cohort=sha(home / "cohort.json"),
                  weights=weights, runtime=dict(python=platform.python_version(), torch=str(torch.__version__),
                                                encoder=model.encoder.backend, numpy=np.__version__,
                                                pandas=pd.__version__, xgboost=cm.branch.xgb.__version__))
    all_rows = []
    for window, df in frames.items():
        pred = model.compare(table, df.event)
        all_rows.append(pred.assign(event=df.event.tolist()))
        report = evaluate(window, df, pred, weights, home, model.lock["review_confidence"])
        result[window] = report
        print(window, report["routes"], report["compatible"]["overall"], flush=True)
    result["mixed"] = mixed_check(model, table, all_rows)
    print("Mixed replay", result["mixed"], flush=True)
    (home / "results.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n",
                                       encoding="utf-8", newline="\n")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=cm.HOME)
    run(parser.parse_args().home)
