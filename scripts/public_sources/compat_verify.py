"""Recount from the archived rows and official source pointers without importing the fitted estimators."""
import json
from collections import Counter

import numpy as np
import pandas as pd
from sklearn.metrics import confusion_matrix, f1_score

from . import repair_cohort as rc
from .inspection_cohort import load, check, sha

HOME = rc.BASE / "inspection-compat-v2.3.1"
DOC = rc.c.ROOT / "docs/inspection-compat-v2.3.1"


def recount(df, field, reference):
    y, pred = df.risk_level, df[field]
    cm = confusion_matrix(y, pred, labels=range(4))
    check(cm.tolist() == reference["confusion"] and int(cm.sum()) == len(df) == reference["rows"], "Matrix")
    check(df.site_index.nunique() == reference["subjects"] and y.eq(pred).sum() == reference["correct"], "Counts")
    check(np.isclose(y.eq(pred).mean(), reference["accuracy"]) and np.isclose(
        f1_score(y, pred, labels=range(4), average="macro", zero_division=0), reference["macro_f1"]), "Score")
    check(cm[3, 3] == reference["highest_hits"] and cm[3].sum() == reference["highest_count"], "Highest")
    if cm[3].sum():
        check(np.isclose(cm[3, 3] / cm[3].sum(), reference["highest_recall"]), "Recall")
    else:
        check(reference["highest_recall"] is None, "Empty recall")
    return cm


def check_sources(home, window, rows, plan, result, excluded, events):
    review = pd.read_csv(home / f"{window}_review.csv", keep_default_na=False)
    errors = pd.read_csv(home / f"{window}_errors.csv")
    wanted = rows[rows.predicted.ne(rows.risk_level)].reset_index(drop=True)
    pd.testing.assert_frame_equal(wanted, errors, check_dtype=False)
    raw, seen, ids, missed = {}, set(), {}, Counter()
    for name, digest in plan["response_hashes"].items():
        file = home / window / "raw" / name
        check(sha(file) == digest, "Source fingerprint")
        if "-" in name:
            raw[name] = load(file)
    for r, decision in zip(rows.itertuples(), review.itertuples(), strict=True):
        check((r.source, r.source_row, r.day, r.native_result, r.route, r.city) ==
              (decision.source, decision.source_row, decision.day, decision.native_result,
               decision.route, decision.city), "Review linkage")
        hits = []
        for index in str(r.source_row).split("/"):
            n = int(index)
            check(n > 0 and (r.source, n) not in seen, "Repeated or invalid pointer")
            hits.append(raw[r.source][n - 1])
            seen.add((r.source, n))
        check(all(row["inspection_date"][:10] == r.day for row in hits), "Source date")
        reasons = []
        if r.city == "CHICAGO":
            check(len(hits) == 1 and r.source.startswith("chi_"), "Unexpected Chicago data")
            h = hits[0]
            site = "CHI_" + str(int(h["license_"])) + ".0"
            event = "CHI_" + h["inspection_id"]
            missing = not h.get("violations", "").strip()
            official = h["results"]
            level = {"Pass": int(not missing), "Fail": 3, "Pass w/ Conditions": 2}[official]
            check(official == r.native_result and r.critical == int(level >= 2), "Chicago outcome")
            expected = "FT_HISTORICAL" if r.day < "2024-01-01" else "XGB_RAW"
        else:
            check(r.city == "NYC" and r.source.startswith("nyc_") and
                  len({h["camis"] for h in hits}) == 1, "NYC grouping")
            site = "NYC_" + hits[0]["camis"]
            event = site + "_" + r.day
            missing = not any(h.get("violation_description", "").strip() for h in hits)
            score = max(float(h["score"]) for h in hits)
            critical = any(h.get("critical_flag") == "Critical" for h in hits)
            level = 3 if score >= 28 else 2 if score >= 21 else int(score >= 14 or critical)
            check(score == float(r.native_result) and r.critical == int(critical), "NYC outcome")
            expected = "FT_NYC"
        check(site not in excluded and event not in events, "Earlier source reused")
        events.add(event)
        check(ids.setdefault(site, r.site_index) == r.site_index, "Site split")
        check(r.route == expected and r.predicted == (r.direct if expected == "XGB_RAW" else r.baseline),
              "Incorrect routing")
        check(level == r.risk_level and missing == r.missing, "Incorrect reference label or missingness")
        if missing:
            reasons.append("MISSING_DESCRIPTION")
            check(decision.predicted == decision.confidence == "", "Missing evidence graded")
        else:
            check(int(decision.predicted) == r.predicted and np.isclose(float(decision.confidence), r.confidence),
                  "Overwritten prediction")
        if r.confidence < .78:
            reasons.append("LOW_CONFIDENCE")
        if level == 3 and r.predicted != 3:
            missed["missing" if missing else "low" if reasons else "official_only"] += 1
        if r.city == "CHICAGO" and level >= 2:
            reasons.append("SOURCE_FAIL" if level == 3 else "SOURCE_CONDITIONAL")
        if r.city == "NYC" and score >= 28 and r.predicted < 3:
            reasons.append("SOURCE_SCORE_CONFLICT")
        status = "MISSING_DESCRIPTION" if missing else "REVIEW" if reasons else "REFERENCE_ONLY"
        check(decision.status == status and decision.review == "|".join(reasons), "Incorrect review disposition")
    check(len(ids) == len(set(ids.values())) == plan["subjects"], "Site pooling")
    check(len(seen) == sum(s["retained"] for s in plan["flow"].values()), "Incomplete coverage")
    check(sum(missed.values()) == result["compatible"]["highest_fn"] and
          missed["official_only"] == result["review"]["missed_without_model_alert"], "Missing errors")
    check(review.review.ne("").sum() == result["review"]["combined"], "Review count")
    excluded.update(ids)
    return dict(raw_rows=len(seen), records=len(rows), subjects=len(ids), errors=len(errors), missed=dict(missed))


def verify(home=HOME):
    results, meta = load(home / "results.json"), load(home / "cohort.json")
    check(results == load(DOC / "results.json") and meta == load(DOC / "cohort.json"), "Aggregate changed")
    check(sha(home / "cohort.json") == results["cohort"] and sha(DOC / "policy.json") == results["policy"],
          "Input hash mismatch")
    check(load(home / "copy_check.json") == load(DOC / "copy_check.json"), "Repair copy drift")
    old, third, fourth, previous = rc.prepare(rc.HOME)
    check(previous == load(rc.DOC / "cohort.json"), "Previous inputs changed")
    development, _ = rc.development()
    excluded = set.union(*(set(f.entity_id) for f in (old, third, fourth, development)))
    events = set(third.event) | set(fourth.event) | set(development.event)
    audit = {}
    for key in ("original", "third", "fourth", "recent", "historical"):
        rows, result = pd.read_csv(home / f"{key}.csv"), results[key]
        for field, model in (("predicted", "compatible"), ("baseline", "ft"), ("direct", "direct")):
            summary = result[model]
            m = recount(rows, field, summary["overall"])
            check(summary["highest_fp"] == m[:3, 3].sum() and summary["highest_fn"] == m[3, :3].sum(),
                  "Highest errors")
            check(np.isclose(m[3, 3]/m[:, 3].sum(), summary["highest_precision"]), "Highest precision")
            for group, col in (("cities", "city"), ("facilities", "facility_category"), ("months", "day")):
                if col in rows:
                    values = rows[col].str[:7] if col == "day" else rows[col]
                    check(set(values) == set(summary[group]), "Unreported slice")
                    for label, part in rows.groupby(values):
                        recount(part, field, summary[group][label])
        recount(rows[rows.city.eq("CHICAGO")], "compact", result["compact_chicago"])
        if key in ("recent", "historical"):
            audit[key] = check_sources(home, key, rows, meta[key], result, excluded, events)
        else:
            previous = pd.read_csv(rc.HOME / ("independent.csv" if key == "fourth" else key + ".csv"))
            ref = previous.baseline if key == "original" else previous.predicted
            check(ref.equals(rows.predicted) and previous.baseline.equals(rows.baseline)
                  and previous.predicted.equals(rows.direct), "Replay drift")
    print(json.dumps(audit, indent=2))
    return audit


if __name__ == "__main__":
    verify()
