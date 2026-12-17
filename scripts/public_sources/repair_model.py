"""Train the Chicago branch on disjoint pre-evaluation data. Never read the blind snapshot here."""
import argparse
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb
from scipy.optimize import minimize_scalar
from scipy.special import softmax

from . import repair_cohort as rc
from .inspection_cohort import EMPTY, check, sha, load, DL, MODEL, DATA
from data_quality import grouped

FEATURES = ["violation_text", "inspection_category", "facility_category", "baseline_risk_tier"]
CATEGORIES = {
    "inspection_category": ["re_inspection", "complaint", "license_pre_open", "routine_cycle", "other"],
    "facility_category": ["school_canteen_institution", "cafe_bakery_drinks", "grocery_market",
                          "fast_food_deli", "restaurant_general", "other"],
}
# An allowlist, not free-text vocabulary. Do not learn names, dates, IDs, or result strings.
ITEM = re.compile(r"(?:^|\|)\s*(\d{1,2})\.\s")
TERMS = [re.compile(term) for term in (
    r"\bpriority\b", r"priorit\w*\W+foundation", r"foundation", r"\bcore\b",
    r"\bpriority\b(?!\W+foundation)", r"violation", r"citation", r"\bissued\b",
    r"no citation|not issued", r"corrected", r"not corrected|not been corrected",
    r"corrected (?:during|on)|\bcdi\b", r"on site|on-site|onsite", r"during inspection",
    r"at (?:the )?time of", r"previous", r"repeated|repeat violation",
    r"discard", r"restored|replaced|repaired|provided|removed|eliminated|cleaned",
    r"unable|cannot|not able", r"inadequate|improper", r"must", r"instructed",
    r"mice|rodent|droppings|roach", r"\blive\b", r"infestation", r"no hot water",
    r"\bhot water\b", r"hand wash|handwash", r"temperature", r"manager", r"certifi",
    r"plumbing", r"sanitize", r"sewage", r"no proof", r"no evidence", r"no access",
    r"no person|no certified", r"no running water", r"person in charge",
    r"not maintained", r"equipment", r"contamination", r"not working", r"repair",
    r"no food", r"washroom", r"no soap", r"\bno\b", r"food handler", r"allergen",
    r"7-38-", r"7-42-", r"7-40-", r"comments:",
)]


def features(frame):
    """Same transformation at training, replay and prediction. No use of labels or context."""
    check(list(frame.columns) == FEATURES, "Unexpected feature columns")
    out = []
    for text, kind, facility, tier in frame.itertuples(index=False, name=None):
        text = "" if text == EMPTY else text.lower().strip()
        codes = [int(code) for code in ITEM.findall(text)]
        flags = [int(kind == key) for key in CATEGORIES["inspection_category"]]
        flags += [int(facility == key) for key in CATEGORIES["facility_category"]]
        counts = np.bincount(codes, minlength=100)[1:65]
        out.append([tier, int(bool(text)), text.count("|"), len(codes), *flags, *counts,
                    *(len(term.findall(text)) for term in TERMS)])
    x = np.array(out, dtype=np.float32)
    check(np.isfinite(x).all(), "Nonfinite feature")
    return x


def decide(logits, boost):
    scores = logits.copy()
    scores[:, 3] += boost
    return scores.argmax(axis=1)


def select_boost(logits, labels):
    # Permit at most half a percentage point of validation accuracy to favor highest-grade recall.
    sweep = []
    for b in np.arange(0, 1.01, .1):
        p = decide(logits, b)
        sweep.append(dict(boost=round(float(b), 2), accuracy=float((p == labels).mean()),
                          recall=float((p[labels == 3] == 3).mean())))
    floor = max(s["accuracy"] for s in sweep) - .005
    pick = max((s for s in sweep if s["accuracy"] >= floor),
               key=lambda s: (s["recall"], s["accuracy"], -s["boost"]))
    return pick, sweep


def train(home):
    dev, hashes = rc.development(home)
    train, rest = grouped(dev, .2)
    tune, cal = grouped(rest, .5)
    check(set(tune.entity_id).isdisjoint(cal.entity_id), "Calibration overlap")
    data = {}
    for key, df in [("train", train), ("tune", tune), ("calibrate", cal)]:
        check(set(df.risk_level) == set(range(4)), "Incomplete class support")
        data[key] = dict(events=len(df), sites=df.entity_id.nunique(),
                         event_sha256=rc.fetch.digest("\n".join(sorted(df.event)).encode()))
    print("Training Chicago model", data, flush=True)
    model = xgb.XGBClassifier(n_estimators=260, max_depth=5, learning_rate=.075, min_child_weight=4,
                              reg_lambda=2, subsample=.9, colsample_bytree=.85, n_jobs=6,
                              objective="multi:softprob", tree_method="hist", eval_metric="mlogloss",
                              random_state=231, early_stopping_rounds=30)
    x, v, k = [features(df[FEATURES]) for df in (train, tune, cal)]
    model.fit(x, train.risk_level, eval_set=[(v, tune.risk_level)], verbose=False)
    pick, sweep = select_boost(model.predict(v, output_margin=True), tune.risk_level.to_numpy())
    logits = model.predict(k, output_margin=True).astype(float)

    def loss(t):
        p = softmax(logits / t, axis=1)
        return -np.log(p[np.arange(len(cal)), cal.risk_level.to_numpy()].clip(1e-12)).mean()

    opt = minimize_scalar(loss, bounds=(.15, 5.), method="bounded")
    check(opt.success, "Temperature fitting failed")
    path = home / "chicago.ubj"
    model.save_model(path)
    lock = dict(version="2.3.1-repair.1", protocol=sha(rc.DOC / "protocol.md"),
                training_code=sha(Path(__file__)), feature_columns=FEATURES,
                xgboost=xgb.__version__, source_hashes=hashes, splits=data, subject_overlap=0,
                model_sha256=sha(path), original_model=sha(MODEL), original_csv=sha(DATA),
                best_iteration=model.best_iteration, validation_choice=pick, sweep=sweep,
                temperature=opt.x, review_confidence=.78, calibration_nll=[float(loss(1)), float(opt.fun)])
    (home / "model.json").write_text(json.dumps(lock, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(pick, "temperature", opt.x, "round", model.best_iteration, flush=True)
    return lock


def frozen_model(home):
    lock = load(rc.DOC / "model.json")
    check(lock == load(home / "model.json") and sha(home / "chicago.ubj") == lock["model_sha256"]
          and sha(Path(__file__)) == lock["training_code"] and sha(rc.DOC / "protocol.md") == lock["protocol"]
          and sha(MODEL) == lock["original_model"] and sha(DATA) == lock["original_csv"], "Model lock mismatch")
    model = xgb.XGBClassifier(n_jobs=6)
    model.load_model(home / "chicago.ubj")
    return model, lock


def predict(model, lock, frame):
    logits = model.predict(features(frame[FEATURES]), output_margin=True)
    p = softmax(logits / lock["temperature"], axis=1)
    labels = decide(logits, lock["validation_choice"]["boost"])
    return labels, p[np.arange(len(p)), labels]


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--home", type=Path, default=rc.HOME)
    ap.add_argument("--fetch", action="store_true")
    args = ap.parse_args()
    if args.fetch:
        rc.development(args.home, download=True)
    train(args.home)
