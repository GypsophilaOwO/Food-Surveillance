"""Two steps: freeze an unseen cohort, then score the exact same responses without network."""
from datetime import date, datetime, timezone
from hashlib import sha256
import platform

from . import sources as s
from .diagnosis import evaluate, prior, quality, require

LOCK = s.DOC / "lock.json"
CITIES = ("NYC", "CHICAGO")


def today():
    return datetime.now(timezone.utc).date()


def verify_plan(counts, *, seal=False):
    plan = s.protocol_lock(counts)
    if seal and not LOCK.exists():
        require(today() < date.fromisoformat(s.MONTHS[0] + "-01"), "Cannot preregister an observed window")
        require(not s.HOLDOUT.exists(), "Holdout already present")
        s.freeze(LOCK, plan)
    require(LOCK.exists() and s.c.load(LOCK) == plan, "Missing or changed independent evaluation lock")
    return s.c.sha(LOCK)


def decision(result):
    """Predeclared gates for further study only. A small group cannot establish non-regression."""
    base, candidate = (result["queues"][kind] for kind in ("stack", "candidate"))
    daily_a, daily_b = (result["daily"][kind] for kind in ("stack", "candidate"))
    boot = result["bootstrap"]
    reasons, insufficient = [], []
    if boot["valid"] != prior.REPS or boot["interval"] is None:
        insufficient.append("bootstrap")
    elif boot["interval"][0] <= 0:
        reasons.append("coverage_interval")
    if len({row["selected"] for row in (base, candidate, daily_a, daily_b)}) != 1:
        reasons.append("budget")
    if candidate["missing_selected"] != base["missing_selected"]:
        reasons.append("unscored_slots")
    for group in ("overall", *CITIES):
        if group == "overall":
            a, b, top = daily_a, daily_b, base["highest"]
        else:
            stats = result["groups"]["city"].get(group)
            if not stats or stats["highest"] < 20:
                insufficient.append(group)
                continue
            top = stats["highest"]
            if 100 * (stats["candidate_hits"] - stats["hits"]) < -2 * top:
                reasons.append(group + "_monthly")
            a, b = daily_a["cities"][group], daily_b["cities"][group]
        if 100 * (b["hits"] - a["hits"]) < -2 * top:
            reasons.append(group + "_daily")
        if b["p95_wait"] > a["p95_wait"] + 1 or b["max_wait"] > a["max_wait"] + 1:
            reasons.append(group + "_wait")
    outcome = "insufficient" if insufficient else "hold" if reasons else "further_study"
    return dict(outcome=outcome, insufficient=insufficient, reasons=reasons)


def score(frame, catalog):
    """Reuse fixed estimators. Keep labels outside predict() and preserve v2.5 score precision."""
    import io
    import torch

    scorer = s.models.Scorer()
    params = dict(model_sha256=scorer.manifest, alpha=scorer.meta["alpha_ft"],
                  xgb_temperature=scorer.meta["xgb_temperature"], temperature=scorer.meta["ens_temperature"],
                  ft_temperature=scorer.model.ft.temperature, encoder=scorer.model.encoder.backend,
                  torch=str(torch.__version__), python=platform.python_version(),
                  xgboost=s.cm.branch.xgb.__version__, numpy=s.np.__version__, pandas=s.pd.__version__)
    locked = s.c.load(s.ARCHIVE)["scoring"]
    require(all(value == locked[key] for key, value in params.items()), "Scoring environment drift")
    predictions = scorer.score(frame, catalog)
    csv = predictions.to_csv(index=False, lineterminator="\n", float_format="%.10g").encode()
    scores = s.pd.read_csv(io.BytesIO(csv), float_precision="round_trip")
    flags, _ = quality(scores, catalog, s.models.texts)
    result, _ = evaluate(scores, flags)
    return dict(score_sha256=sha256(csv).hexdigest(), scoring=params, result=result, decision=decision(result))


def run(*, capture):
    # Fail before opening caches or creating a network session. No date override in the CLI.
    s.check_window(today())
    _, _, (people, previous, counts) = s.load_history()
    plan = verify_plan(counts)
    require(s.models.verified_artifacts() == s.c.load(LOCK)["scoring"], "Unexpected model weights")
    s.cm.branch.frozen_model(s.rc.HOME)
    path = s.HOLDOUT / "cohort.json"
    if not capture:
        require(path.is_file(), "Capture and freeze the cohort first")
    cache = s.rc.fetch.Snapshot(s.HOLDOUT / "sources", offline=not capture or path.exists())
    frame, catalog, manifest = s.assemble(cache, people, previous)
    cohort = dict(plan=plan, **manifest)
    if capture:
        s.freeze(path, cohort)
        print("Frozen cohort", manifest["rows"], "events", manifest["subjects"], "subjects")
        return
    require(s.c.load(path) == cohort, "Unfrozen or changed holdout")
    result = score(frame, catalog)
    s.freeze(s.HOLDOUT / "evaluation.json", dict(plan=plan, cohort=s.c.sha(path), **result))
    print(result["decision"])
