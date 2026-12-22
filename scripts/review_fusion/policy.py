"""Label-free inference and review scheduling, separate from calibration and evaluation."""
from dataclasses import dataclass
from datetime import date

import numpy as np

from scripts.review_priority import ranking as r
from scripts.review_priority.ranking import require

ROUTES = ("XGB_RAW", "FT_NYC", "FT_HISTORICAL")
KEYS = ["event", "city", "day"]
BUDGET = 20


@dataclass(frozen=True)
class Rule:
    specialist: float = 0.
    ft: float = 0.
    passage: float = 0.
    odds: float = 1.
    rank: float = 0.

    def __post_init__(self):
        require(0 <= self.specialist <= 1 and 0 <= self.ft <= 1-self.specialist
                and 0 <= self.passage <= 1 and 1 <= self.odds <= 2 and 0 <= self.rank <= 1,
                "Invalid fusion rule")


@dataclass(frozen=True)
class Signals:
    route: np.ndarray
    missing: np.ndarray
    stack: np.ndarray
    ft: np.ndarray
    expert: np.ndarray
    prefix: np.ndarray
    passage: np.ndarray

    def subset(self, index):
        return Signals(*(v[index] for v in vars(self).values()))


def signals(frame, evidence):
    """No reference grades, IDs, dates or history flags in the fusion features."""
    route, missing = frame.route.to_numpy(), frame.missing.to_numpy()
    require(missing.dtype == bool and np.isin(route, ROUTES).all() and evidence.shape == (len(frame), 11),
            "Invalid scoring inputs")
    stack, ft, expert = (frame[[f"masked_{k}_{i}" for i in range(4)]].to_numpy(float)
                         for k in ("stack", "ft", "compat"))
    for matrix in (stack, ft, expert):
        r.priorities(matrix, missing)
    duplicate = route != "XGB_RAW"
    require(np.array_equal(ft[duplicate], expert[duplicate], equal_nan=True), "Invalid duplicate route")
    short, passage, offsets = evidence[:, :4], evidence[:, 4:8], evidence[:, 8:]
    no_cut = np.isnan(short[:, 3])
    r.priorities(short, no_cut)
    r.priorities(passage, offsets[:, 0] == 0)
    require(np.all(no_cut[missing | duplicate]) and np.isfinite(offsets).all()
            and (offsets >= 0).all() and (offsets % 1 == 0).all()
            and (offsets[missing] == 0).all() and (offsets[offsets[:, 0] == 0] == 0).all()
            and np.array_equal(offsets[:, 0] > 0, offsets[:, 2] > offsets[:, 1]), "Unexpected evidence")
    return Signals(route, missing, stack, ft, expert, np.where(no_cut[:, None], expert, short), passage)


def grades(matrix):
    return np.where(np.isnan(matrix[:, 3]), -1, matrix.argmax(axis=1))


def mix(x, rule, *, prefix=False):
    """The odds adjustment changes only a disputed high grade. A passage is not another vote."""
    require(not rule.specialist or (x.route == "XGB_RAW").all(), "Cannot reuse FT as a specialist")
    expert = x.prefix if prefix else x.expert
    fused = (1-rule.ft-rule.specialist)*x.stack + rule.ft*x.ft + rule.specialist*expert
    if rule.passage and not prefix:
        support = (grades(x.passage) == 3) & (x.passage[:, 3] > fused[:, 3])
        fused[support] += rule.passage * (x.passage[support] - fused[support])
    votes = [grades(x.stack) == 3, grades(x.ft) == 3]
    if rule.specialist:
        votes.append(grades(expert) == 3)
    disputed = np.any(votes, axis=0) & ~np.all(votes, axis=0)
    if rule.odds != 1:
        fused[disputed, 3] *= rule.odds
        fused[disputed] /= fused[disputed].sum(axis=1, keepdims=True)
    return fused, disputed


def predict(x, rules, *, prefix=False):
    require(set(rules) == set(ROUTES) and rules["FT_HISTORICAL"] == Rule(), "Missing or uncalibrated route")
    result = x.stack.copy()
    priority = x.stack[:, 3].copy()
    disputes = np.zeros(len(result), bool)
    for route, rule in rules.items():
        keep = x.route == route
        if not keep.any():
            continue
        result[keep], disputes[keep] = mix(x.subset(keep), rule, prefix=prefix)
        priority[keep] = (1-rule.rank)*priority[keep] + rule.rank*result[keep, 3]
    r.priorities(result, x.missing)
    return result, priority.round(6), disputes


def schedule(keys, missing, priorities):
    """One fixed monthly comparison plus a causal end-of-day replay of exactly the same capacity."""
    blocks = r.queues(keys, missing, priorities)
    picked = r.select(blocks, len(keys), BUDGET)
    days = keys.day.map(lambda v: date.fromisoformat(v).toordinal()).to_numpy()
    waits = {name: np.full(len(keys), -1, int) for name in priorities}
    for group in blocks:
        fifo = group["fifo"]
        for name, values in priorities.items():
            pending = np.empty(0, int)
            used = start = 0
            for end in np.r_[np.flatnonzero(np.diff(days[fifo])) + 1, len(fifo)]:
                pending = np.concatenate((pending, fifo[start:end]))
                start = end
                slots = r.capacity(int(end), BUDGET) - used
                if not slots:
                    continue
                valid = pending[~missing[pending]]
                order = pending.copy()
                order[~missing[pending]] = valid[np.argsort(-values[valid], kind="stable")]
                taken = order[:slots]
                waits[name][taken] = days[fifo[end-1]] - days[taken]
                pending = pending[~np.isin(pending, taken)]
                used += slots
    for name, waiting in waits.items():
        selected = picked[name]
        require((waiting >= 0).sum() == picked["fifo"].sum()
                and np.array_equal(selected[missing], picked["fifo"][missing]), "Changed review slots")
    return blocks, picked, waits
