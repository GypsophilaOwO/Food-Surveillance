"""Fixed-capacity ranking. Queue construction never receives a reference grade."""
from hashlib import sha256

import numpy as np
import pandas as pd
from scipy.special import xlogy

BUDGETS = (5, 10, 20, 30, 50)
MAIN = "stack_risk"
MODELS = ("ft", "stack", "compat")
SEED = 250
REPS = 2000


def require(ok, message):
    if not ok:
        raise ValueError(message)


def fraction(a, b):
    return round(int(a) / int(b), 8) if b else None


def tie(key):
    return sha256(f"{SEED}:{key}".encode()).hexdigest()


def priorities(probs, missing):
    p = np.asarray(probs, dtype=float)
    require(p.shape == (len(missing), 4), "Four-class matrix required")
    require(np.isnan(p[missing]).all(), "Do not score missing evidence")
    valid = p[~missing]
    require(np.isfinite(valid).all() and ((valid >= 0) & (valid <= 1)).all() and
            np.allclose(valid.sum(axis=1), 1, atol=1e-5, rtol=0), "Invalid model probabilities")
    return {"risk": p[:, 3].round(6), "entropy": (-xlogy(p, p).sum(axis=1)).round(6)}


def queues(keys, missing, values):
    """Each position is local to a city/month. Unscored rows keep their original time slots."""
    require(list(keys.columns) == ["event", "city", "day"], "Only queue keys are allowed")
    require(keys.index.equals(pd.RangeIndex(len(keys))) and len(keys) > 0 and keys.notna().all().all()
            and keys.event.is_unique, "Missing, duplicate or misaligned event")
    require(pd.to_datetime(keys.day, format="%Y-%m-%d").dt.strftime("%Y-%m-%d").eq(keys.day).all(),
            "Invalid date")
    require(missing.dtype == bool and missing.shape == (len(keys),), "Invalid missing flag")
    for score in values.values():
        require(score.shape == missing.shape and np.isfinite(score[~missing]).all(), "Unusable priority")
    ordered = keys.assign(tie=keys.event.map(tie), month=keys.day.str[:7]).sort_values(["day", "tie", "event"])
    blocks = []
    for _, group in ordered.groupby(["city", "month"], sort=True):
        fifo = group.index.to_numpy()
        available = fifo[~missing[fifo]]
        orders = {"fifo": fifo}
        for name, score in values.items():
            order = fifo.copy()
            order[~missing[fifo]] = available[np.argsort(-score[available], kind="stable")]
            orders[name] = order
        blocks.append(orders)
    return blocks


def capacity(size, budget):
    require(0 < budget <= 100 and isinstance(budget, int), "Invalid percent")
    return (size * budget + 99) // 100


def select(blocks, size, budget):
    selection = {name: np.zeros(size, dtype=bool) for name in blocks[0]}
    total = 0
    for block in blocks:
        k = capacity(len(block["fifo"]), budget)
        total += k
        for name, order in block.items():
            selection[name][order[:k]] = True
    require(all(mask.sum() == total for mask in selection.values()), "Overlapping blocks or unequal budget")
    return selection


def metrics(high, missing, selected, baseline):
    total = int(high.sum())
    hits = int((selected & high).sum())
    count = int(selected.sum())
    gained = int((selected & ~baseline & high).sum())
    lost = int((~selected & baseline & high).sum())
    return dict(rows=len(high), highest=total, selected=count, hits=hits, missed=total - hits,
                coverage=fraction(hits, total), precision=fraction(hits, count),
                gained=gained, lost=lost, delta=fraction(gained - lost, total),
                missing=int(missing.sum()), missing_selected=int((missing & selected).sum()),
                missing_missed_high=int((missing & high & ~selected).sum()))


def resampled_hits(blocks, high, missing, weights, budget):
    """Equivalent to expanding repeated sites, sorting, then reserving missing slots anew."""
    fifo_hits = risk_hits = 0
    for block in blocks:
        order = block["fifo"]
        sampled = np.repeat(order, weights[order])
        k = capacity(len(sampled), budget)
        selected = sampled[:k]
        fifo_hits += int(high[selected].sum())
        fixed = selected[missing[selected]]
        ranked = block[MAIN]
        valid = ranked[~missing[ranked]]
        picked = np.repeat(valid, weights[valid])[:k-len(fixed)]
        risk_hits += int(high[fixed].sum()) + int(high[picked].sum())
    return fifo_hits, risk_hits


def bootstrap(df, blocks, high, missing, reps=REPS):
    rng = np.random.default_rng(SEED)
    sites, unique = pd.factorize(df.entity_id, sort=True)
    cities = [np.unique(sites[i]) for i in df.groupby("city", sort=True).indices.values()]
    require(sum(map(len, cities)) == len(unique) and (sites >= 0).all(), "Subject in two strata")
    samples = []
    for _ in range(reps):
        drawn = np.concatenate([rng.choice(pool, size=len(pool), replace=True) for pool in cities])
        weights = np.bincount(drawn, minlength=len(unique))[sites]
        denom = int(weights[high].sum())
        if denom:
            fifo, risk = resampled_hits(blocks, high, missing, weights, 20)
            samples.append([fifo / denom, risk / denom, (risk - fifo) / denom])
    intervals = {}
    for i, name in enumerate(("fifo", MAIN, "delta")):
        intervals[name] = (np.quantile(np.asarray(samples)[:, i], [.025, .975]).round(8).tolist()
                           if samples else None)
    return dict(seed=SEED, draws=reps, valid=len(samples), intervals=intervals)


def evaluate(frame, reps=REPS):
    df = frame.reset_index(drop=True)
    require(df.risk_level.isin(range(4)).all() and df.missing.dtype == bool and df.changed.dtype == bool,
            "Invalid outcomes or flags")
    require(df[["facility_category", "entity_id"]].notna().all().all(), "Incomplete strata")
    high = df.risk_level.eq(3).to_numpy()
    missing = df.missing.to_numpy()
    report = dict(rows=len(df), subjects=df.entity_id.nunique(), highest=int(high.sum()),
                  missing=int(missing.sum()), missing_highest=int(high[missing].sum()),
                  text_changed=int(df.changed.sum()), rescored=int((df.changed & ~missing).sum()))
    for variant in ("raw", "masked"):
        values = {}
        for model in MODELS:
            scores = df[[f"{variant}_{model}_{i}" for i in range(4)]].to_numpy()
            for metric, v in priorities(scores, missing).items():
                values[model + "_" + metric] = v
        blocks = queues(df[["event", "city", "day"]], missing, values)
        curve = {}
        for budget in BUDGETS:
            flags = select(blocks, len(df), budget)
            curve[str(budget)] = {method: metrics(high, missing, mask, flags["fifo"])
                                  for method, mask in flags.items()}
            if budget == 20:
                fifo, main = flags["fifo"], flags[MAIN]
        report[variant] = curve
        if variant == "masked":
            report["selection_swaps"] = int((main & ~original).sum())
            report["mask_gain"] = int((main & ~original & high).sum())
            report["mask_loss"] = int((~main & original & high).sum())
            continue
        original = main.copy()
        report["bootstrap"] = bootstrap(df, blocks, high, missing, reps)
        report["groups"] = {}
        for column, labels in (("city", df.city), ("month", df.day.str[:7]),
                               ("facility", df.facility_category)):
            groups = {}
            for key, idx in df.groupby(labels).indices.items():
                groups[key] = {name: metrics(high[idx], missing[idx], mask[idx], fifo[idx])
                               for name, mask in (("fifo", fifo), (MAIN, main))}
            report["groups"][column] = groups
        # Publish anonymous category-level counterexamples, never text, identifiers, dates or licenses.
        failures = []
        for reason, valid in (("lost", fifo & ~main & high), ("missing", missing & ~main & high),
                              ("below_budget", ~missing & ~fifo & ~main & high)):
            idx = np.flatnonzero(valid)
            if idx.size:
                i = min(idx, key=lambda j: tie(df.event.iloc[j]))
                failures.append(dict(reason=reason, city=df.city.iloc[i], facility=df.facility_category.iloc[i],
                                     p3=None if missing[i] else round(float(values[MAIN][i]), 4)))
        report["examples"] = failures
    return report
