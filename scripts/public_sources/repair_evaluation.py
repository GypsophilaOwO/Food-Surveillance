"""Paired offline evaluation on locked cohorts. Writes only to the local run folder."""
import argparse
import json
import platform
from pathlib import Path

import numpy as np
import pandas as pd

from . import evaluate_inspections as ev, repair_cohort as rc, repair_model as branch
from .inspection_cohort import REFERENCE, DL, check, load, sha
from inspection_evidence import review_reason, missing_description


def paired(df):
    """The same cluster draws for the two predictions, stratified by city."""
    rng = np.random.default_rng(ev.SEED)
    draws = []
    for _, city in df.groupby("city"):
        site, ids = pd.factorize(city.entity_id, sort=True)
        cells = np.zeros((len(ids), 2, 16), dtype=np.int32)
        for i, key in enumerate(["baseline", "predicted"]):
            np.add.at(cells[:, i], (site, (4 * city.risk_level + city[key]).to_numpy(dtype=int)), 1)
        totals = []
        for k in range(0, ev.REPS, 64):
            ix = rng.integers(0, len(ids), size=(min(64, ev.REPS-k), len(ids)))
            totals.append(cells[ix].sum(1))
        draws.append(np.concatenate(totals).reshape(-1, 2, 4, 4))
    both = ev.values(sum(draws))
    point = ev.values(ev.matrix(df)) - ev.values(ev.matrix(df.assign(predicted=df.baseline)))
    return dict(order=["accuracy", "macro_f1", "highest_recall"], seed=ev.SEED, repetitions=ev.REPS,
                baseline_ci=ev.interval(both[:, 0]), candidate_ci=ev.interval(both[:, 1]),
                delta=point.tolist(), delta_ci=ev.interval(both[:, 1] - both[:, 0]))


def summarize(df, weights):
    d = ev.describe(df)
    cm = np.array(d["overall"]["confusion"])
    d["highest_precision"] = float(cm[3, 3]/cm[:, 3].sum()) if cm[:, 3].sum() else None
    d["highest_false_positives"] = int(cm[:3, 3].sum())
    d["old_mix_accuracy"] = float(sum(w*d["cities"][city]["accuracy"] for city, w in weights.items()))
    if "day" in df:
        d.update(native_chicago=ev.native_chicago(df),
                 months=ev.groups(df, df.day.str[:7]),
                 both_clear=ev.metrics(df[df.name_clear & ~df.seen_text & ~df.template]),
                 same_day=ev.metrics(df[df.same_day]),
                 long_chicago=ev.metrics(df[df.city.eq("CHICAGO") & df.full_text.str.len().gt(900)]))
    return d


def reconcile(df):
    """Local, post-evaluation work list only. Never replace a source result with a model output."""
    fields = ["source", "source_row", "day", "city", "native_result", "full_text",
              "predicted", "confidence", "review"]
    check(set(fields).issubset(df), "Requires a verified, untruncated source snapshot")
    check(df.city.isin(ev.CITIES).all() and df.day.ge("2024-01-01").all(), "Unsupported source")
    rows = df[fields].copy()
    missing = rows.pop("full_text").map(missing_description)
    # Official NYC scores are not Fail/Pass labels. Escalate a disagreement separately
    # from the prospectively defined referral conditions, after all metrics are computed.
    score = pd.to_numeric(rows.native_result.where(rows.city.eq("NYC")), errors="coerce")
    conflict = score.ge(28) & rows.predicted.lt(3)
    rows["score_disagreement"] = conflict
    rows["status"] = np.select([missing, rows.review.ne("") | conflict],
                               ["MISSING_DESCRIPTION", "REVIEW"], default="REFERENCE_ONLY")
    rows.loc[missing, ["predicted", "confidence"]] = np.nan
    rows["predicted"] = rows.predicted.astype("Int64")
    return rows


def evaluate_frame(key, df, model, lock, ft, enc, weights, home):
    df = df.copy()
    vec = enc.encode(df.violation_text.tolist()).astype("float16").astype("float32")
    check((np.linalg.norm(vec, axis=1) > .9).all(), "Missing embedding")
    df["baseline"], df["confidence"] = ft.predict(df, vec, confidence=True)
    base = df.assign(predicted=df.baseline)
    if key != "independent":
        reference = load(REFERENCE / "comparison.json")["old" if key == "original" else "new"]
        check(ev.matrix(base).tolist() == reference["overall"]["confusion"], "Could not reproduce prior scores")
    df["predicted"] = df.baseline
    chi = df.city.eq("CHICAGO")
    new = df[chi].copy()
    if "full_text" in df:
        new["violation_text"] = new.full_text
    pred, conf = branch.predict(model, lock, new)
    df.loc[chi, "predicted"] = pred
    df.loc[chi, "confidence"] = conf
    improved = df.predicted.eq(df.risk_level)
    original = df.baseline.eq(df.risk_level)
    result = dict(baseline=summarize(base, weights), candidate=summarize(df, weights),
                  pair=paired(df), chicago_pair=paired(df[chi]),
                  corrected=int((improved & ~original).sum()), regressed=int((original & ~improved).sum()))
    columns = ["city", "facility_category", "baseline", "predicted", "risk_level", "confidence"]
    if "full_text" in df:
        # Same model with input length capped; keep the same codes and features.
        limited = new.assign(violation_text=new.full_text.str.slice(0, 900))
        short = df.copy()
        short.loc[chi, "predicted"] = branch.predict(model, lock, limited)[0]
        result["capped_900"] = dict(overall=ev.metrics(short), chicago=ev.metrics(short[chi]))
        if key == "third":
            df["native_result"] = [rc.c.OUTCOMES[r.native] if r.city == "CHICAGO" else None
                                   for r in df.itertuples()]
        df["review"] = ["|".join(review_reason(t, p, lock["review_confidence"], outcome))
                        for t, p, outcome in zip(df.full_text, df.confidence, df.native_result)]
        missing = df.full_text.map(missing_description)
        low = df.confidence.lt(lock["review_confidence"])
        official = df.review.str.contains("SOURCE_")
        review = df.review.ne("")
        missed = df.risk_level.eq(3) & df.predicted.ne(3)
        check(review[missing | official].all(), "Bypassed mandatory review")
        result["review"] = dict(missing=int(missing.sum()), low=int(low.sum()),
                                missing_high=int((missing & df.risk_level.eq(3)).sum()),
                                missing_or_low=int((missing | low).sum()),
                                official_fail=int(df.review.str.contains("SOURCE_FAIL").sum()),
                                official_conditional=int(df.review.str.contains("SOURCE_CONDITIONAL").sum()),
                                combined=int(review.sum()), fraction=float(review.mean()),
                                by_city=df[review].city.value_counts().to_dict(),
                                downgraded_without_text_or_confidence_alert=int((missed & ~missing & ~low).sum()),
                                downgraded_without_any_alert=int((missed & ~review).sum()),
                                no_review=ev.metrics(df[~review]))
        columns.extend(["day", "native_result", "review", "name_clear", "seen_text", "template", "same_day"])
        if key == "independent":
            columns.extend(["source", "source_row", "critical"])
            # Keep the live referral list separate from the retrospective error audit.
            queue = df.loc[review, ["source", "source_row", "day", "city", "native_result", "review"]].copy()
            queue.to_csv(home / "review.csv", index=False, encoding="utf-8-sig", lineterminator="\n")
            errors = df.loc[~improved, columns].copy()
            errors["missed_without_review"] = missed & ~review
            errors.to_csv(home / "errors.csv", index=False, encoding="utf-8-sig", lineterminator="\n")
            reconcile(df).to_csv(home / "source_review.csv", index=False, encoding="utf-8-sig", lineterminator="\n")
    export = df[columns].copy()
    export.insert(0, "site_index", pd.factorize(df.entity_id, sort=True)[0]+1)
    export.to_csv(home / f"{key}.csv", index=False, lineterminator="\n")
    return result


def render(result, output):
    template = Path(__file__).with_name("repair_report.html").read_text(encoding="utf-8")
    data = json.dumps(result, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    output.write_text(template.replace("__SNAPSHOT__", data), encoding="utf-8", newline="\n")


def run(home):
    from semantic_encoder import BilingualSemanticEncoder
    import torch
    full, third, new, meta = rc.prepare(home)
    check(meta == load(rc.DOC / "cohort.json") == load(home / "cohort.json"), "Evaluation cohort changed")
    model, lock = branch.frozen_model(home)
    old = full[full.split.eq("test")].copy()
    weights = old.city.value_counts(normalize=True).to_dict()
    ft, enc = ev.Classifier(), BilingualSemanticEncoder()
    check(enc.loaded, "No MiniLM")
    if enc.backend == "onnx_int8_cpu":
        check(sha(DL / "artifacts/pretrained_minilm/onnx/model_quint8_avx2.onnx") ==
              "98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f", "ONNX mismatch")
    result = dict(version=lock["version"], model=meta["model"], cohort=meta["cohort_sha256"],
                  weights=weights, runtime=dict(python=platform.python_version(), torch=str(torch.__version__),
                                                encoder=enc.backend, numpy=np.__version__, pandas=pd.__version__,
                                                xgboost=branch.xgb.__version__))
    for key, frame in [("original", old), ("third", third), ("independent", new)]:
        d = evaluate_frame(key, frame, model, lock, ft, enc, weights, home)
        print(key, d["baseline"]["overall"]["accuracy"], d["candidate"]["overall"], flush=True)
        result[key] = d
    (home / "results.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    render(result, home / "inspection-v2.3.1.html")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=rc.HOME)
    run(parser.parse_args().home)
