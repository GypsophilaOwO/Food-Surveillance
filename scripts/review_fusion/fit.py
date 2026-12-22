"""Select small, interpretable decision rules on the development window only."""
from dataclasses import asdict, replace
from itertools import product
from pathlib import Path

import numpy as np

from . import evidence as e
from .policy import KEYS, Rule, grades, mix, require, schedule, signals

DEV = "third"


def stats(labels, scores):
    pred = grades(scores)
    usable = pred >= 0
    positive = labels == 3
    return dict(under=int((positive & usable & (pred != 3)).sum()),
                false_high=int((~positive & (pred == 3)).sum()),
                correct=int((usable & (labels == pred)).sum()),
                brier=round(float(np.mean((scores[usable, 3] - positive[usable])**2)), 8))


def tune_grade(x, labels, modern):
    base = stats(labels, x.stack)
    limit = base["false_high"] + int(((labels != 3) & ~x.missing).sum()) // 200
    allowed = []
    for expert, ft, tail, odds in product((0, .5, .7, .85) if modern else (0,),
                                         (0, .1, .25), (0, .1, .25), (1, 1.25, 1.5, 2)):
        if expert+ft > .91:
            continue
        rule = Rule(expert, ft, tail, odds)
        result = stats(labels, mix(x, rule)[0])
        if result["false_high"] <= limit and result["correct"] >= base["correct"]:
            key = (result["under"], result["false_high"], -result["correct"], result["brier"])
            allowed.append((key, rule, result))
    require(allowed, "No safe development rule")
    _, chosen, info = min(allowed, key=lambda item: item[0])
    if info["under"] >= base["under"]:
        chosen, info = Rule(), base
    return chosen, dict(baseline=base, chosen=info, false_high_limit=limit, eligible=len(allowed))


def wait_stats(waiting):
    days = waiting[waiting >= 0]
    return dict(p95=round(float(np.percentile(days, 95)), 2), maximum=int(days.max()))


def tune_rank(keys, x, labels, rule):
    high = labels == 3
    p, _ = mix(x, rule)
    options = (0., .25, .5, .75, 1.)
    priorities = {b: ((1-b)*x.stack[:, 3]+b*p[:, 3]).round(6) for b in options}
    _, picks, waits = schedule(keys, x.missing, priorities)
    rows = []
    for b in options:
        rows.append(dict(rank=b, hits=int((picks[b] & high).sum()), daily=int(((waits[b] >= 0) & high).sum()),
                         lost=int((picks[0] & high & ~picks[b]).sum()), **wait_stats(waits[b])))
    ref = rows[0]
    valid = [row for row in rows if row["p95"] <= ref["p95"]+1 and row["maximum"] <= ref["maximum"]+1
             and row["daily"] >= ref["daily"] and row["hits"] >= ref["hits"]]
    winner = max(valid, key=lambda m: (m["hits"], m["daily"], -m["lost"], -m["rank"]))
    return replace(rule, rank=winner["rank"]), rows


def train(manifest):
    frame, evidence = e.load(DEV, manifest)
    require(set(frame.route) == {"XGB_RAW", "FT_NYC"}, "Unexpected development snapshot")
    x = signals(frame, evidence)
    rules = {"FT_HISTORICAL": asdict(Rule())}
    tuning = {}
    for route in ("XGB_RAW", "FT_NYC"):
        keep = x.route == route
        local = x.subset(keep)
        df = frame.loc[keep].reset_index(drop=True)
        labels = df.risk_level.to_numpy()
        rule, calibration = tune_grade(local, labels, route == "XGB_RAW")
        rule, ranking = tune_rank(df[KEYS], local, labels, rule)
        rules[route] = asdict(rule)
        tuning[route] = dict(calibration=calibration, ranking=ranking)
    return dict(dev=DEV, dev_events=e.s.fingerprint(frame.event), rules=rules, tuning=tuning)


def frozen(*, create=False):
    manifest = e.s.c.load(e.HOME / "manifest.json")
    require(all(manifest[k] == v for k, v in e.signature().items()), "Source or model alignment changed")
    model = dict(evidence=manifest, source={name: e.s.c.sha(Path(__file__).with_name(name))
                                          for name in ("fit.py", "policy.py")}, **train(manifest))
    dest = e.DOC / "rules.json"
    if create:
        e.s.freeze(dest, model)
    require(e.s.c.load(dest) == model, "Do not refit against comparison windows")
    return manifest, {k: Rule(**v) for k, v in model["rules"].items()}
