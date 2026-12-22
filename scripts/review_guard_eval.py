"""Reproduce the 15 residual cases and measure extra review load. No refitting."""
import argparse
from collections import Counter
from pathlib import Path

import joblib
import numpy as np

from scripts import review_calibration as c
from scripts.review_fusion import evidence as e, fit, policy
from scripts.review_priority.ranking import require
from calibration import predict_conformal_decision
from dl_models import SimpleFoodTokenizer
from review_confidence import explain, scale
import review_guard as guard

s = e.s
DOC = s.c.ROOT / "docs/review-feedback-v2.6"
PRIVATE = s.c.ROOT / "private-notes/review-feedback-v2.6"
NEW = {"BRANCH_HIGH_TAIL", "COMPOUND_EVIDENCE", "RESTRICTED_EVIDENCE"}


def recover(stack, ft, meta):
    alpha = float(meta["alpha_ft"])
    require(0 < alpha < 1, "Expected two branches")
    blend = scale(stack, 1 / float(meta["ens_temperature"]))
    tree = (blend - alpha * ft) / (1 - alpha)
    require(tree.min() >= -1e-5 and tree.max() <= 1 + 1e-5
            and (np.diff(np.sort(tree)[:, -2:], axis=1) > 1e-5).all(), "Unreliable reconstructed vote")
    return tree.clip(0, 1)


def replay(text, p, ft, tree, meta, calibration, limit):
    """Only data available at prediction time. Never include the source outcome or entity."""
    base = predict_conformal_decision(p, c.LEVELS, meta["ens_conformal_q_hat_per_class"])
    level = int(p.argmax())
    clipped = len(SimpleFoodTokenizer.tokenize(text)) > limit
    result = dict(**base, modelVersion=calibration["modelVersion"], predictedLevel=c.LEVELS[level],
                  classProbabilities=dict(zip(c.LEVELS, p.round(4))))
    observation = dict(ensemble=p, ft=ft, tree=tree, truncated=clipped)
    decision = explain(result, observation, calibration, text, c.LEVELS)
    facts = decision["reviewAdvice"]
    low = min(round(float(p.max()), 4), facts["calibratedConfidence"]) < c.FLOOR
    reasons = set(decision["reviewReasons"])
    before = low or bool(reasons - NEW - {"TRUNCATED_TEXT", "UNCERTAIN_TEXT", "LIMITED_EVIDENCE"})
    existing = low or bool(reasons - NEW)
    return dict(predicted=level, before=before, existing=existing, clipped=clipped,
                branch="BRANCH_HIGH_TAIL" in reasons, text=bool(reasons & (NEW - {"BRANCH_HIGH_TAIL"})),
                confidence=round(float(p.max()), 4), **facts["highRisk"])


def summarize(rows):
    def count(selected):
        return dict(reviews=len(selected), errors=sum(r["wrong"] for r in selected),
                    underestimates=sum(r["missed"] for r in selected))

    left = [r for r in rows if r["missed"] and not r["before"]]
    result = dict(n=len(rows), missed=sum(r["missed"] for r in rows),
                  residual=dict(Counter(c.LEVELS[r["predicted"]] for r in left)),
                  clipped=sum(r["clipped"] for r in left))
    for baseline in ("before", "existing"):
        def select(branch, text):
            return count([r for r in rows if r[baseline] or branch and r["branch"] or text and r["text"]])
        result[baseline] = dict(base=select(False, False), withBranch=select(True, False),
                                withText=select(False, True), combined=select(True, True))
    return result


def local_table(rows):
    lines = ["# 高风险判低逐条检查", "", "仅限本地。序号仅用于本次复盘。概率为各分支给最高档的支持度。",
             "一季度不展示文本线索，避免影响盲审。截断列按历史输入复算。", "",
             "|序号|窗口|原判|置信度|FT|XGBoost|截断|文本线索|新增信号|",
             "|---|---|---|---|---|---|---|---|---|"]
    names = {"TEMPERATURE": "温控", "CONTAMINATION": "污染", "PESTS": "虫鼠",
             "SANITATION": "清洁", "SOURCE": "来源", "CHEMICAL": "化学品", "PROHIBITED": "禁用物质"}
    for i, r in enumerate(rows, 1):
        tags = "、".join(names[k] for k in r["topics"]) if r["window"] != "q1" else "盲审保留"
        signals = "、".join(k for k, yes in (("分支", r["branch"]), ("原文", r["text"])) if yes)
        lines.append(f"|{i}|{r['window']}|{r['predicted']}|{r['confidence']:.2%}|{r['ftHigh']:.2%}|"
                     f"{r['treeHigh']:.2%}|{'是' if r['clipped'] else '否'}|{tags or '—'}|{signals or '未覆盖'}|")
    PRIVATE.mkdir(parents=True, exist_ok=True)
    (PRIVATE / "cases.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def run(create=False):
    manifest, rules = fit.frozen()
    calibration = s.c.load(c.RUNTIME)
    previous = s.c.load(c.DOC / "results.json")
    require(s.c.sha(c.RUNTIME) == previous["calibration"], "Changed serving calibration")
    file = s.c.DL / "artifacts/xgb_inspection_meta.joblib"
    require(s.c.sha(file) == s.c.load(s.ARCHIVE)["scoring"]["model_sha256"][file.name], "Changed model")
    meta = joblib.load(file)
    frames, catalog, (_, _, counts) = s.load_history()
    e.independent.verify_plan(counts)
    comparison, by_window = [], {}
    for name in s.WINDOWS:
        scores, _, masked = s.checked_rows(name, frames[name], catalog)
        frame, evidence = e.load(name, manifest)
        x = policy.signals(frame, evidence)
        keep = (x.route == "FT_NYC") & ~x.missing
        if not keep.any():
            continue
        require(scores.event.equals(frame.event), "Misaligned events")
        p = policy.predict(x, rules)[0][keep]
        require(np.array_equal(p, x.stack[keep]), "NYC path changed")
        ft = x.ft[keep]
        tree = recover(p, ft, meta)
        records = [replay(t, row, a, b, meta, calibration, manifest["ft_limit"])
                   for t, row, a, b in zip(masked.violation_text[keep], p, ft, tree, strict=True)]
        for row, label in zip(records, scores.risk_level[keep], strict=True):
            wrong = row["predicted"] != label
            row.update(window=name, wrong=wrong, missed=wrong and label == 3)
        by_window[name] = summarize(records)
        if name != fit.DEV:
            comparison.extend(records)
    result = summarize(comparison)
    old = previous["nycDeferral"]["after"]
    require(result["n"] == previous["comparison"]["FT_NYC"]["n"]
            and result["before"]["base"] == dict(reviews=old["reviews"], errors=old["interceptedErrors"],
                                                 underestimates=old["interceptedUnderestimates"]),
            "The previous review population did not reproduce")
    residual = [r for r in comparison if r["missed"] and not r["before"]]
    require(len(residual) == 15, "Unexpected case count")
    output = dict(policy=guard.POLICY, floor=guard.BRANCH_FLOOR, comparison=result, windows=by_window,
                  development=fit.DEV, phase3=s.c.sha(c.DOC / "results.json"),
                  source={p.name: s.c.sha(p) for p in (Path(__file__), Path(guard.__file__),
                                                       s.c.DL / "review_confidence.py")})
    target = DOC / "results.json"
    if create:
        s.freeze(target, output)
    require(s.c.load(target) == output, "Changed review replay")
    local_table(residual)
    print(result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--create", action="store_true", help="Write only if absent")
    run(**vars(parser.parse_args()))
