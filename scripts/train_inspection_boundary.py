"""Fit a low-grade escalation model on the pre-CN-07 development data only."""
from collections import Counter
from hashlib import sha256
from argparse import ArgumentParser
from pathlib import Path
import json
import sys

import numpy as np
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "dl_service"))
from inspection_boundary import VERSION, TOPICS, LEVELS, design, observations

# Extra paired observations isolate assertion scope. These are training
# illustrations only. Both sides receive identical neutral low-grade features.
PAIRS = [
    ("未发现活蟑螂", "灶台可见活蟑螂"),
    ("备餐区没有老鼠活动", "备餐区看到老鼠活动"),
    ("已组织消杀，未见鼠粪", "已组织消杀，但台面仍见鼠粪"),
    ("食品原料用食品级周转箱盛装", "非食品级塑料箱盛装食品原料"),
    ("装食材的盒子已更换为食品级", "装食材的盒子为非食品级材质"),
    ("工业用塑料桶只存清洗剂", "工业用塑料桶用于存放熟食"),
    ("过期食品已封存", "过期食品仍在货架上销售"),
    ("调料未超过保质期", "调料已超过保质期"),
    ("发现过期原料后已退货", "发现过期原料后仍在加工食品"),
    ("上次发现生熟混放，已分开", "冷藏柜生熟混放"),
    ("未发现食品变质", "发现食品变质"),
    ("餐具使用前均消毒", "餐具使用前未消毒"),
]


def load(folder):
    archive = folder / "CN-07"
    hashes = json.loads((archive / "result-lock.json").read_text("utf8"))["files"]

    def checked(name):
        p = archive / name
        want = hashes[p.relative_to(ROOT).as_posix()]
        if sha256(p.read_bytes()).hexdigest() != want:
            raise ValueError("Development input changed")
        return p.read_text("utf8")

    meta = json.loads(checked("paired-model/training.json"))
    split = meta["split"]
    fit = set(split["fit"]["ids"])
    held = set(split["calibration"]["ids"])
    if fit & held:
        raise ValueError("Overlap")
    grades = {r["id"]: r["output"] for r in map(json.loads, checked("regression/base.jsonl").splitlines())}
    rows = list(map(json.loads, checked("regression/audit.jsonl").splitlines()))
    if len(rows) != len(grades) or {r["id"] for r in rows} != set(grades) or set(grades) != fit | held:
        raise ValueError("Inconsistent development rows")
    for row in rows:
        if row["batch"] not in ("CN-02", "CN-03", "CN-04", "CN-05", "CN-06"):
            raise ValueError("Only older Chinese development batches are allowed")
    return meta["weights"], [(r["text"], grades[r["id"]]["classProbabilities"], r["priority"], r["id"] in held)
                              for r in rows if grades[r["id"]]["predictedLevel"] in LEVELS[:2]]


def train(history, output):
    native, rows = load(history)
    counts = {name: dict(Counter(r[2] for r in rows if r[3] == held))
              for name, held in (("fit", False), ("calibration", True))}
    for control, positive in PAIRS:
        for sentence, label in ((control, "D"), (positive, "A")):
            if any(sentence == r[0] for r in rows):
                raise ValueError("Duplicate training illustration")
            rows.append((sentence, dict(zip(LEVELS, [.1, .8, .08, .02])), label, False))
    x = design([(s, p, observations(s)) for s, p, _, _ in rows])
    y = np.array([r[2] == "A" for r in rows])
    hold = np.array([r[3] for r in rows])
    if min(np.bincount(y[hold].astype(int), minlength=2)) < 8:
        raise ValueError("Insufficient calibration data")
    model = LogisticRegression(C=2., max_iter=500, tol=1e-9).fit(x[~hold], y[~hold])
    logits = model.decision_function(x[hold])
    scale = LogisticRegression(C=.5, max_iter=300, tol=1e-9).fit(logits[:, None], y[hold])
    params = np.array([model.intercept_[0], scale.coef_[0, 0], scale.intercept_[0]])
    if params[1] <= 0:
        raise ValueError("Invalid calibration")
    output.mkdir(exist_ok=False, parents=True)
    path = output / "boundary.npz"
    with path.open("xb") as f:
        np.savez_compressed(f, version=VERSION, topics=",".join(TOPICS), native=native,
                            weights=model.coef_[0], params=params)
    info = dict(version=VERSION, weights=sha256(path.read_bytes()).hexdigest(), counts=counts, native=native,
                calibration=params[1:].tolist(), synthetic=len(PAIRS)*2,
                definition="P(A | old grade SAFE or LOW_RISK), weak labels, CN-02 to CN-06")
    (output / "training.json").write_text(json.dumps(info, indent=2), encoding="utf8")
    print(info)


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--history", type=Path, default=ROOT / "private-notes/cn-eval-v2.6x")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    with threadpool_limits(limits=1):
        train(args.history.resolve(), args.output)
