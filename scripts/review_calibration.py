"""v2.6.0 phase three. Fit using third only, then replay hashed historical scores."""
import argparse
from hashlib import sha256

import joblib
import numpy as np
from scipy.optimize import minimize_scalar

from scripts.review_fusion import evidence as e, fit, policy
from scripts.review_priority.ranking import require
from calibration import predict_conformal_decision
from review_confidence import CALIBRATION_ID, MARGIN_FLOOR, scale

DOC = e.s.c.ROOT / "docs/review-calibration-v2.6"
RUNTIME = e.s.c.DL / "review-calibration.json"
LEVELS = ["SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"]
FLOOR = .78


def nll(p, labels):
    return float(-np.log(np.maximum(p[np.arange(len(labels)), labels], 1e-12)).mean())


def temperature(p, labels, classes=(0, 1, 2, 3)):
    require(len(p) == len(labels) and len(p) > 0 and set(labels) == set(classes), "Missing calibration class")
    result = minimize_scalar(lambda t: nll(scale(p, t), labels), bounds=(.5, 3), method="bounded")
    require(result.success, "Temperature fit failed")
    return round(float(result.x), 6)


def reliability(p, labels):
    confidence = p.max(axis=1)
    correct = p.argmax(axis=1) == labels
    bins = np.minimum((10 * confidence).astype(int), 9)
    ece = sum(abs((confidence[bins == i] - correct[bins == i]).sum()) for i in range(10)) / len(p)
    brier = ((p - np.eye(4)[labels]) ** 2).sum(axis=1).mean()
    return {k: round(float(v), 6) for k, v in dict(meanConfidence=confidence.mean(),
            accuracy=correct.mean(), ece10=ece, nll=nll(p, labels), brier=brier).items()}


def assess(p, labels, t):
    scaled = scale(p, t)
    require(np.array_equal(p.argmax(axis=1), scaled.argmax(axis=1)), "Calibration changed a grade")
    return dict(n=len(labels), temperature=t, before=reliability(p, labels), after=reliability(scaled, labels))


def deferrals(stack, ft, labels, t, meta):
    # Historical files retained calibrated FT and the stack (before rule overrides).
    # Undo only the final temperature and blend to recover the other branch's vote.
    alpha = float(meta["alpha_ft"])
    require(0 < alpha < 1, "Both branches are required")
    blend = scale(stack, 1 / float(meta["ens_temperature"]))
    tree = (blend - alpha * ft) / (1 - alpha)
    require(tree.min() >= -1e-5 and tree.max() <= 1 + 1e-5, "Inconsistent historical blend")
    require((np.diff(np.sort(tree)[:, -2:], axis=1) > 1e-5).all(), "Ambiguous reconstructed vote")
    disagree = tree.argmax(axis=1) != ft.argmax(axis=1)
    close = (np.sort(stack)[:, -1] - np.sort(stack)[:, -2]).round(4) < MARGIN_FLOOR
    previous = np.array([predict_conformal_decision(p, LEVELS, meta["ens_conformal_q_hat_per_class"])
                         ["needsHumanReview"] for p in stack]) | (stack.max(axis=1).round(4) < FLOOR)
    required = previous | disagree | close | (scale(stack, t).max(axis=1).round(4) < FLOOR)
    error = stack.argmax(axis=1) != labels
    missed = error & (labels == 3)
    def row(mask):
        return dict(reviews=int(mask.sum()), interceptedErrors=int((mask & error).sum()),
                    interceptedUnderestimates=int((mask & missed).sum()),
                    additionalCorrect=int((mask & ~previous & ~error).sum()))
    return dict(floor=FLOOR, minimumMargin=MARGIN_FLOOR, disagreement=int(disagree.sum()),
                errors=int(error.sum()), underestimates=int(missed.sum()), before=row(previous), after=row(required))


def run(create=False):
    manifest, rules = fit.frozen()
    dev, evidence = e.load(fit.DEV, manifest)
    x = policy.signals(dev, evidence)
    fused, _, _ = policy.predict(x, rules)
    temps, training = {}, {}
    for route in ("FT_NYC", "XGB_RAW"):
        keep = (x.route == route) & ~x.missing
        labels = dev.risk_level.to_numpy()[keep]
        # Chicago's public reference scheme never labels grade zero.
        temps[route] = temperature(fused[keep], labels, (0, 1, 2, 3) if route == "FT_NYC" else (1, 2, 3))
        training[route] = assess(fused[keep], labels, temps[route])
    # Only the NYC route has the same score path as the serving stack.
    require(np.array_equal(fused[x.route == "FT_NYC"], x.stack[x.route == "FT_NYC"], equal_nan=True),
            "Different NYC model, do not export")
    hashes = e.s.c.load(e.s.ARCHIVE)["scoring"]["model_sha256"]
    files = ("inspection_multimodal_ft.pt", "xgb_inspection.ubj", "xgb_inspection_meta.joblib")
    digest = sha256(b"".join(bytes.fromhex(hashes[name]) for name in files)).hexdigest()
    artifact = dict(id=CALIBRATION_ID, modelVersion="sha256:" + digest, temperature=temps["FT_NYC"],
                    source=e.s.c.sha(e.DOC / "rules.json"), window=fit.DEV, route="FT_NYC", n=training["FT_NYC"]["n"])
    if create:
        e.s.freeze(RUNTIME, artifact)
    require(e.s.c.load(RUNTIME) == artifact, "Serving calibration changed")
    path = e.s.c.DL / "artifacts" / files[-1]
    require(e.s.c.sha(path) == hashes[files[-1]], "Unverified stack metadata")
    meta = joblib.load(path)
    windows = [w for w in e.s.WINDOWS if w != fit.DEV]
    prior = set(dev.entity_id)
    records = []
    missing = 0
    for name in windows:
        frame, rows = e.load(name, manifest)
        require(prior.isdisjoint(frame.entity_id), "Overlapping calibration subjects")
        prior.update(frame.entity_id)
        x = policy.signals(frame, rows)
        fused, _, _ = policy.predict(x, rules)
        i = ~x.missing
        missing += int(x.missing.sum())
        records.append((x.route[i], frame.risk_level.to_numpy()[i], fused[i], x.ft[i]))
    routes, labels, scores, ft = (np.concatenate(col) for col in zip(*records))
    groups = {r: assess(scores[routes == r], labels[routes == r], temps.get(r, 1.0))
              for r in sorted(set(routes))}
    i = routes == "FT_NYC"
    result = dict(kind="retrospective", calibration=e.s.c.sha(RUNTIME), windows=windows,
                  training=training, ungraded=missing, comparison=groups,
                  nycDeferral=deferrals(scores[i], ft[i], labels[i], temps["FT_NYC"], meta))
    target = DOC / "results.json"
    if create:
        e.s.freeze(target, result)
    require(e.s.c.load(target) == result, "Historical results changed")
    print("Verified", len(labels), "scored and", missing, "ungraded,", result["nycDeferral"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--create", action="store_true", help="Create absent files, never overwrite existing files")
    run(**vars(parser.parse_args()))
