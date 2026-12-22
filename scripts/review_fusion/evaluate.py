"""Compare frozen alternatives on identical records, fixed slots and ordinal reference labels."""
from dataclasses import replace

import numpy as np
import pandas as pd

from . import evidence as e, fit
from .policy import BUDGET, KEYS, grades, predict, r, require, schedule, signals

BASE = "original"
FINAL = "fusion"


def methods(frame, x, rules):
    """Ablate each evidence source without fitting another rule."""
    original = frame[[f"raw_stack_{i}" for i in range(4)]].to_numpy(float)
    r.priorities(original, x.missing)
    expert_only = np.where((x.route == "XGB_RAW")[:, None], x.expert, x.stack)
    variants = {BASE: original, "masked": x.stack, "expert_only": expert_only}
    priorities = {k: p[:, 3].round(6) for k, p in variants.items()}
    for key, override in (("prefix", {}), ("full", {"passage": 0}),
                          ("no_dispute", {"odds": 1}), (FINAL, {})):
        config = {k: replace(rule, **override) for k, rule in rules.items()}
        variants[key], priorities[key], disputes = predict(x, config, prefix=key == "prefix")
    return variants, priorities, disputes


def preserve_arrivals(blocks, day, values, missing, original, waiting):
    """Fill each baseline slot with a waiting case from the very same city and arrival day.

    Each day's scores are known on arrival. At each later slot the next case in that
    fixed list is taken. No order statistics from future days enter that list.
    """
    selected, delay = original.copy(), waiting.copy()
    for block in blocks:
        fifo = block["fifo"]
        for group in np.split(fifo, np.flatnonzero(day[fifo][1:] != day[fifo][:-1])+1):
            movable = group[~missing[group]]
            order = movable[np.argsort(-values[movable], kind="stable")]
            count = original[movable].sum()
            selected[movable] = False
            selected[order[:count]] = True
            slots = np.sort(waiting[movable][waiting[movable] >= 0])
            delay[movable] = -1
            delay[order[:len(slots)]] = slots
    require(np.array_equal(np.sort(waiting), np.sort(delay)) and original.sum() == selected.sum(),
            "Arrival slots changed")
    return selected, delay


def classification(y, pred, base):
    usable = base >= 0
    require(np.array_equal(usable, pred >= 0), "Altered missing status")
    high, chosen, was = y == 3, pred == 3, base == 3
    positives = high & usable
    table = np.bincount((4*y[usable]+pred[usable]).astype(int), minlength=16).reshape(4, 4)
    return dict(scored=int(usable.sum()), scored_high=int(positives.sum()),
                under=int((positives & ~chosen).sum()), false_high=int((~high & chosen).sum()),
                rescued=int((high & chosen & ~was).sum()), newly_low=int((high & ~chosen & was).sum()),
                false_added=int((~high & chosen & ~was).sum()), false_removed=int((~high & ~chosen & was).sum()),
                recall=r.fraction((positives & chosen).sum(), positives.sum()),
                precision=r.fraction((high & chosen).sum(), chosen.sum()),
                accuracy=r.fraction((pred == y).sum(), usable.sum()), confusion=table.tolist())


def compare(y, missing, prediction, picks, waits):
    high = y == 3
    output = {}
    for name, pred in prediction.items():
        monthly = r.metrics(high, missing, picks[name], picks[BASE])
        monthly["low_outside"] = int((high & ~missing & (pred != 3) & ~picks[name]).sum())
        daily = r.metrics(high, missing, waits[name] >= 0, waits[BASE] >= 0)
        output[name] = dict(classification=classification(y, pred, prediction[BASE]), monthly=monthly,
                            daily=dict(**daily, **fit.wait_stats(waits[name])))
    return output


def paired(frame, blocks, prediction, draws):
    """Same subject weights, same slots for both strategies. Recompute integer budgets per draw."""
    sites, labels = pd.factorize(frame.entity_id, sort=True)
    pools = [np.unique(sites[ix]) for ix in frame.groupby("city", sort=True).indices.values()]
    require(min(sites) >= 0 and sum(map(len, pools)) == len(labels), "Subject crosses cities")
    high = frame.risk_level.eq(3).to_numpy()
    missing = frame.missing.to_numpy()
    before, after = (prediction[k] == 3 for k in (BASE, FINAL))
    shift = after.astype(int) - before.astype(int)
    strategies = [[{"fifo": b["fifo"], r.MAIN: b[method]} for b in blocks] for method in (BASE, FINAL)]
    rng = np.random.default_rng(r.SEED)
    samples = []
    for _ in range(draws):
        selected = np.concatenate([rng.choice(pool, len(pool)) for pool in pools])
        w = np.bincount(selected, minlength=len(labels))[sites]
        pos, neg = high & ~missing, ~high & ~missing
        if w[pos].sum() and w[neg].sum():
            a, b = (r.resampled_hits(order, high, missing, w, BUDGET)[1] for order in strategies)
            samples.append([w[pos] @ shift[pos] / w[pos].sum(), w[neg] @ shift[neg] / w[neg].sum(),
                            (b-a)/w[high].sum()])
    ranges = np.quantile(samples, [.025, .975], axis=0).T.round(8).tolist() if samples else [None]*3
    return dict(draws=draws, seed=r.SEED, valid=len(samples),
                recall=ranges[0], false_rate=ranges[1], coverage=ranges[2])


def check_baseline(report, old):
    c, a, d = (report[BASE][key] for key in ("classification", "monthly", "daily"))
    ref = old["summary"]
    require(c["under"] == ref["graded_low"] and c["false_high"] == old["classification"]["false_high"]
            and a["low_outside"] == ref["missed_and_low"]
            and all(a[k] == ref[k] for k in ("rows", "selected", "hits", "highest", "missed"))
            and d["hits"] == old["daily"]["stack"]["hits"] and d["p95"] == old["daily"]["stack"]["p95_wait"]
            and d["maximum"] == old["daily"]["stack"]["max_wait"], "Baseline drift")


def evaluate(frame, evidence, rules, draws=r.REPS):
    require(frame.risk_level.isin(range(4)).all() and frame.route.eq(np.where(
        frame.city.eq("NYC"), "FT_NYC", np.where(frame.day < "2024-01-01", "FT_HISTORICAL", "XGB_RAW"))).all()
        and frame.city.isin(("NYC", "CHICAGO")).all(), "Unexpected source or grade")
    x = signals(frame, evidence)
    matrices, priorities, disputes = methods(frame, x, rules)
    blocks, picks, waits = schedule(frame[KEYS], x.missing, priorities)
    pred = {name: grades(p) for name, p in matrices.items()}
    picks["same_day"], waits["same_day"] = preserve_arrivals(
        blocks, frame.day.to_numpy(), priorities[FINAL], x.missing, picks[BASE], waits[BASE])
    pred["same_day"] = pred[FINAL]
    y = frame.risk_level.to_numpy()
    report = compare(y, x.missing, pred, picks, waits)
    groups = {}
    for city, index in frame.groupby("city").indices.items():
        def local(values):
            return {k: values[k][index] for k in (BASE, FINAL, "same_day")}
        groups[city] = compare(y[index], x.missing[index], local(pred), local(picks), local(waits))
    flags = dict(disputed=disputes, prefix_cut=np.isfinite(evidence[:, 3]), reread=evidence[:, 8] > 0,
                 top_passage_past_900=evidence[:, 9] >= 900)
    breakdown = {k: dict(rows=int(mask.sum()), **{v: classification(y[mask], pred[v][mask], pred[BASE][mask])
                       for v in (BASE, FINAL)}) for k, mask in flags.items()}
    output = dict(comparison=report, cities=groups, signals=breakdown,
                  passages=int(evidence[:, 8].sum()), subjects=frame.entity_id.nunique(),
                  paired=paired(frame, blocks, pred, draws))
    return output, dict(pred=pred, scores=priorities, disputes=disputes, picks=picks, waits=waits)


def replay(manifest, rules, draws=r.REPS, emit=None):
    old = e.s.c.load(e.PHASE1)
    reports, seen, comparison = {}, set(), []
    for name in e.s.WINDOWS:
        frame, evidence = e.load(name, manifest)
        subjects = {e.s.canonical(v) for v in frame.entity_id}
        require(subjects.isdisjoint(seen), "Repeated subject across windows")
        seen.update(subjects)
        report, detail = evaluate(frame, evidence, rules, draws)
        check_baseline(report["comparison"], old["windows"][name])
        reports[name] = report
        if name != fit.DEV:
            comparison.append((frame.assign(city=name + "/" + frame.city), detail))
        if emit:
            emit(name, frame, evidence, detail)
    # Keep strata separate even for the same city in different historical snapshots.
    joined = pd.concat([data for data, _ in comparison], ignore_index=True)
    def combine(field):
        return {k: np.concatenate([d[field][k] for _, d in comparison]) for k in comparison[0][1][field]}
    prediction, missing = combine("pred"), joined.missing.to_numpy()
    blocks = r.queues(joined[KEYS], missing, combine("scores"))
    totals = compare(joined.risk_level.to_numpy(), missing, prediction, combine("picks"), combine("waits"))
    return dict(windows=reports, retrospective=dict(comparison=totals, subjects=joined.entity_id.nunique(),
                paired=paired(joined, blocks, prediction, draws)))
