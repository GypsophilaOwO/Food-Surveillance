"""Verify the archived samples, individual source pointers, labels, matrices and review decisions offline."""
import json

import numpy as np
import pandas as pd
from sklearn.metrics import confusion_matrix, f1_score

from . import repair_cohort as rc
from .inspection_cohort import check, load, sha


def verify(home=rc.HOME):
    result = load(home / "results.json")
    check(result == load(rc.DOC / "results.json"), "Aggregate drift")
    for k in ["original", "third", "independent"]:
        rows = pd.read_csv(home / f"{k}.csv")
        for col, branch in [("baseline", "baseline"), ("predicted", "candidate")]:
            summary = result[k][branch]
            for group in ["overall", "cities", "facilities", "months"]:
                if group not in summary:
                    continue
                chunks = {"total": summary["overall"]} if group == "overall" else summary[group]
                for label, expected in chunks.items():
                    frame = rows
                    if group == "cities":
                        frame = rows[rows.city.eq(label)]
                    if group == "facilities":
                        frame = rows[rows.facility_category.eq(label)]
                    if group == "months":
                        frame = rows[rows.day.str.startswith(label)]
                    actual, pred = frame.risk_level, frame[col]
                    cm = confusion_matrix(actual, pred, labels=range(4))
                    check(cm.tolist() == expected["confusion"], "Confusion matrix mismatch")
                    check(len(frame) == expected["rows"] and frame.site_index.nunique() == expected["subjects"],
                          "Denominator mismatch")
                    check(np.isclose(actual.eq(pred).mean(), expected["accuracy"]), "Accuracy mismatch")
                    check(np.isclose(f1_score(actual, pred, labels=range(4), average="macro", zero_division=0),
                                     expected["macro_f1"]), "Macro F1 mismatch")
                    if cm[3].sum():
                        check(np.isclose(cm[3, 3]/cm[3].sum(), expected["highest_recall"]), "Recall mismatch")

    df = pd.read_csv(home / "independent.csv", keep_default_na=False)
    evidence = pd.read_csv(home / "source_review.csv", keep_default_na=False)
    review = pd.read_csv(home / "review.csv")
    errors = pd.read_csv(home / "errors.csv")
    check(len(evidence) == len(df) and len(errors) == df.predicted.ne(df.risk_level).sum(), "Audit count")
    check(not df.duplicated(["source", "source_row"]).any(), "Repeated pointer")
    check(len(review) == df.review.ne("").sum() and
          set(zip(review.source, review.source_row)) == set(zip(df.source[df.review.ne("")],
                                                               df.source_row[df.review.ne("")])), "Queue mismatch")
    raw, used, subjects, counts = {}, set(), {}, dict(missing=0, missing_fail=0, score_checks=0, added=0)
    for key in ["nyc", "chi"]:
        for month in rc.BLIND:
            name = f"{key}_{month}.json"
            path = home / "evaluation/raw" / name
            check(sha(path) == load(rc.DOC / "cohort.json")["response_hashes"][name], "Changed raw response")
            raw[name] = load(path)
    for r, view in zip(df.itertuples(), evidence.itertuples()):
        check((r.source, r.source_row) == (view.source, view.source_row), "Reordered source review")
        ns = [int(i) for i in str(r.source_row).split("/")]
        check(all(i > 0 and (r.source, i) not in used for i in ns), "Invalid source pointer")
        used.update((r.source, i) for i in ns)
        hits = [raw[r.source][i-1] for i in ns]
        check(all(h["inspection_date"][:10] == r.day for h in hits), "Date drift")
        if r.city == "CHICAGO":
            h = hits[0]
            key = "CHI_" + h["license_"]
            missing = not h.get("violations", "").strip()
            actual = {"Pass": 0 if missing else 1, "Pass w/ Conditions": 2, "Fail": 3}[h["results"]]
            check(len(hits) == 1 and r.native_result == h["results"], "Overwritten Chicago result")
            if actual >= 2:
                check("SOURCE_" in r.review, "Missed public outcome")
            if actual == 3 and missing:
                counts["missing_fail"] += 1
        else:
            check(len({h["camis"] for h in hits}) == 1, "Cross-site NYC aggregation")
            key = "NYC_" + hits[0]["camis"]
            missing = not any(h.get("violation_description", "").strip() for h in hits)
            score = max(float(h["score"]) for h in hits)
            crit = any(h.get("critical_flag") == "Critical" for h in hits)
            actual = 3 if score >= 28 else 2 if score >= 21 else int(crit or score >= 14)
            check(float(r.native_result) == score and r.critical == int(crit), "Overwritten NYC inputs")
            if score >= 28 and r.predicted < 3:
                check(view.score_disagreement and view.status != "REFERENCE_ONLY", "Unmarked score mismatch")
                counts["score_checks"] += 1
                counts["added"] += not r.review
        check(actual == r.risk_level and r.template == missing, "Source mapping mismatch")
        check(subjects.setdefault(key, r.site_index) == r.site_index, "Split subject")
        if missing:
            counts["missing"] += 1
            check("MISSING_DESCRIPTION" in r.review and view.predicted == view.confidence == "",
                  "Published a missing-description grade")
    check(len(subjects) == len(set(subjects.values())) == df.site_index.nunique(), "Identity pooling")
    check(len(used) == sum(d["retained"] for d in load(rc.DOC / "cohort.json")["flow"].values()),
          "Unverified source records")
    check((home / "inspection-v2.3.1.html").read_bytes() ==
          (rc.c.ROOT / "frontend/public/inspection-v2.3.1.html").read_bytes(), "Dashboard drift")
    summary = dict(source_rows=len(used), events=len(df), subjects=len(subjects), errors=len(errors),
                   referrals=len(review), post_hoc_review=int(evidence.status.ne("REFERENCE_ONLY").sum()), **counts)
    print(json.dumps(summary))
    return summary


if __name__ == "__main__":
    verify()
