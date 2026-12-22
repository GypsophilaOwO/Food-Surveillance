"""Fixed-capacity review diagnostics. Outcomes are used only after constructing the queues."""
from datetime import date
import unicodedata

import numpy as np
import pandas as pd

from scripts.review_priority import ranking as prior
from scripts.review_priority.ranking import fraction, require

BUDGET = 20
METHODS = ("stack", "ft", "compat")
CAUSES = ("no_evidence", "other_queue", "all_queues")
FIELDS = ["event", "city", "day"]
FACILITIES = ("school_canteen_institution", "cafe_bakery_drinks", "grocery_market",
              "fast_food_deli", "restaurant_general", "restaurant_asian", "restaurant_latin_italian", "other")


def quality(scores, inputs, mask_texts):
    """Match evidence to the exact projection scored. Repetition and cues are flags, not verdicts."""
    require(inputs.index.is_unique and set(scores.event) <= set(inputs.index), "Unmatched evidence")
    data = inputs.loc[scores.event].reset_index(drop=True)
    require(all(data[k].map(lambda s: isinstance(s, str)).all() for k in ("raw", "violation_text")), "Bad text")
    for key in ("city", "route", "facility_category"):
        require(data[key].eq(scores[key]).all(), "Evidence key mismatch: " + key)
    masked, missing, cues = mask_texts(data)
    require(np.array_equal(missing, scores.missing) and np.array_equal(cues, scores.changed),
            "Evidence masks do not match scores")
    chicago = data.city.eq("CHICAGO")
    cleaned = data.raw.where(~chicago, data.raw.str.replace(r"\b\d+-\d+-\d+\b", "", regex=True))
    projected = cleaned.where(~chicago, cleaned.str.slice(0, 900))
    # chicago_raw verifies the projection against the untrimmed official response, then
    # strips the full-text branch. 2017 responses sometimes contain trailing spaces.
    match = projected.eq(data.violation_text) | (
        chicago & projected.str.rstrip().eq(data.violation_text.str.rstrip()))
    require((missing | match).all(), "Text projection drift")
    normalized = data.violation_text.map(lambda s: " ".join(unicodedata.normalize("NFKC", s).casefold().split()))
    repeated = pd.DataFrame(dict(city=data.city, text=normalized)).duplicated(keep=False).to_numpy()
    history = data.prev_inspections
    require(history.notna().all() and history.ge(0).all() and (history % 1 == 0).all()
            and data.days_since_last.gt(0).all(), "Invalid historical context")
    flags = dict(missing=missing, truncated=(chicago & cleaned.str.len().gt(900)).to_numpy(),
                 repeated=repeated & ~missing, outcome_cue=cues, no_history=history.eq(0).to_numpy())
    return flags, masked


def rank(orders, duplicate_ft):
    """Combine ranks of scorable rows. No target, ID, outcome or metadata enters the sum."""
    keys = ("stack", "ft") if duplicate_ft else METHODS
    positions = sum(np.argsort(orders[name], kind="stable") for name in keys)
    return np.argsort(positions, kind="stable")


def select(block, values, missing, duplicate_ft, k):
    movable = block[~missing[block]]
    orders = {name: np.argsort(-score[movable], kind="stable") for name, score in values.items()}
    orders["candidate"] = rank(orders, duplicate_ft)
    picked = {"fifo": block[:k]}
    for name, order in orders.items():
        queue = block.copy()
        queue[~missing[block]] = movable[order]
        picked[name] = queue[:k]
    return picked


def plan(keys, scores, missing, duplicate):
    """Reserve unscored positions. Each quota belongs to a single city/month."""
    require(set(scores) == set(METHODS), "Unexpected ranking inputs")
    groups = prior.queues(keys, missing, scores)
    masks = {name: np.zeros(len(keys), bool) for name in ("fifo", *METHODS, "candidate")}
    blocks = []
    for group in groups:
        block = group["fifo"]
        require(np.all(duplicate[block] == duplicate[block[0]]), "Mixed routes in one city/month")
        replay_ft = bool(duplicate[block[0]])
        k = prior.capacity(len(block), BUDGET)
        for name, selected in select(block, scores, missing, replay_ft, k).items():
            masks[name][selected] = True
            if name != "candidate":
                require(np.array_equal(group[name][:k], selected), "Frozen queue mismatch")
        blocks.append((block, replay_ft))
    return masks, blocks


def daily(blocks, dates, scores, missing):
    """A separate simulation. Only arrivals through each evening are visible."""
    output = {}
    for method in ("stack", "candidate"):
        waits = {}
        for block, duplicate in blocks:
            pending = np.empty(0, dtype=int)
            booked = 0
            for end in np.flatnonzero(np.r_[np.diff(dates[block]) != 0, True]) + 1:
                through = dates[block[end-1]]
                today = block[:end][dates[block[:end]] == through]
                pending = np.concatenate((pending, today))
                total = prior.capacity(int(end), BUDGET)
                if total == booked:
                    continue
                taken = select(pending, scores, missing, duplicate, total - booked)[method]
                for i in taken:
                    waits[i] = int(through - dates[i])
                pending = pending[~np.isin(pending, taken)]
                booked = total
        mask = np.zeros(len(missing), bool)
        mask[list(waits)] = True
        output[method] = (mask, waits)
    return output


def paired(blocks, frame, high, missing, scores, draws):
    """Resample subjects together within each city. Recompute candidate ranks on every draw."""
    sites, unique = pd.factorize(frame.entity_id, sort=True)
    pools = [np.unique(sites[ix]) for ix in frame.groupby("city", sort=True).indices.values()]
    require(sum(map(len, pools)) == len(unique) and min(sites) >= 0, "Subject crosses cities")
    rng = np.random.default_rng(prior.SEED)
    samples = []
    for _ in range(draws):
        sampled = np.concatenate([rng.choice(p, len(p)) for p in pools])
        weights = np.bincount(sampled, minlength=len(unique))[sites]
        denom = weights[high].sum()
        if denom:
            delta = 0
            for block, duplicate in blocks:
                repeated = np.repeat(block, weights[block])
                k = prior.capacity(len(repeated), BUDGET)
                chosen = select(repeated, scores, missing, duplicate, k)
                delta += int(high[chosen["candidate"]].sum()) - int(high[chosen["stack"]].sum())
            samples.append(delta / denom)
    return dict(draws=draws, seed=prior.SEED, valid=len(samples),
                interval=np.quantile(samples, [.025, .975]).round(8).tolist() if samples else None)


def evaluate(frame, flags, draws=prior.REPS):
    """Only aggregate counts leave this function's report. Masks stay in local process memory."""
    df = frame.reset_index(drop=True)
    require(len(df) and df.event.is_unique and df.entity_id.notna().all()
            and df.city.isin(["NYC", "CHICAGO"]).all() and df.risk_level.isin(range(4)).all()
            and df.facility_category.isin(FACILITIES).all(), "Invalid sample")
    require(df.missing.dtype == df.changed.dtype == bool and all(
        x.dtype == bool and x.shape == (len(df),) for x in flags.values())
        and np.array_equal(flags["missing"], df.missing), "Bad flag alignment")
    missing = df.missing.to_numpy()
    require((df.route == np.where(df.city == "NYC", "FT_NYC",
             np.where(df.day < "2024-01-01", "FT_HISTORICAL", "XGB_RAW"))).all(), "Unknown model route")
    duplicate = df.route.ne("XGB_RAW").to_numpy()
    selections, grades = {}, {}
    for variant in ("raw", "masked"):
        values = {}
        for model in METHODS:
            matrix = df[[f"{variant}_{model}_{i}" for i in range(4)]].to_numpy(float)
            values[model] = prior.priorities(matrix, missing)["risk"]
            if model == "ft":
                ft = matrix
            if model == "compat":
                require(np.array_equal(matrix[duplicate], ft[duplicate], equal_nan=True), "FT route changed")
            if model == "stack":
                grades[variant] = np.where(missing, -1, np.argmax(matrix, axis=1))
        selections[variant], blocks = plan(df[FIELDS], values, missing, duplicate)
        if variant == "raw":
            raw = values
    picks = selections["raw"]
    baseline, candidate = picks["stack"], picks["candidate"]
    dates = df.day.map(lambda value: date.fromisoformat(value).toordinal()).to_numpy()
    schedule = daily(blocks, dates, raw, missing)
    high = df.risk_level.eq(3).to_numpy()
    missed = high & ~baseline
    disputed = picks["ft"] | picks["compat"]
    causes = dict(no_evidence=missed & missing, other_queue=missed & ~missing & disputed,
                  all_queues=missed & ~missing & ~disputed)
    require(np.array_equal(sum(x.astype(int) for x in causes.values()), missed), "Non-exclusive misses")
    lower = high & ~missing & (grades["raw"] < 3)

    def detail(mask):
        count = lambda q: int(np.count_nonzero(mask & q))
        n, top = int(mask.sum()), count(high)
        hit = count(baseline & high)
        return dict(rows=n, highest=top, selected=count(baseline), hits=hit, missed=top-hit,
                    coverage=fraction(hit, top), unscored_high=count(high & missing),
                    graded_low=count(lower), missed_and_low=count(missed & lower),
                    missed_at_top=count(missed & (grades["raw"] == 3)),
                    candidate_hits=count(candidate & high), gained=count(candidate & ~baseline & high),
                    lost=count(baseline & ~candidate & high),
                    reasons={key: count(q) for key, q in causes.items()})

    all_rows = np.ones(len(df), bool)
    details = detail(all_rows)
    classes = dict(scored=int((~missing).sum()), high_scored=int((high & ~missing).sum()),
                   high_predicted=int((grades["raw"] == 3).sum()),
                   false_high=int((~high & (grades["raw"] == 3)).sum()),
                   high_recall=fraction((high & (grades["raw"] == 3)).sum(), (high & ~missing).sum()))
    groups = {field: {str(k): detail(labels.eq(k).to_numpy()) for k in sorted(labels.unique())}
              for field, labels in (("city", df.city), ("month", df.day.str[:7]),
                                    ("facility", df.facility_category), ("route", df.route))}
    evidence = {key: detail(mask) for key, mask in flags.items()}
    evidence["missing_with_history"] = detail(missing & ~flags["no_history"])
    result = dict(summary=details, subjects=int(df.entity_id.nunique()), classification=classes,
                  evidence=evidence, groups=groups,
                  queues={m: prior.metrics(high, missing, q, baseline) for m, q in picks.items()},
                  masking=dict(grade_changes=int((grades["raw"] != grades["masked"]).sum())),
                  bootstrap=paired(blocks, df, high, missing, raw, draws), daily={})
    for name in ("stack", "candidate"):
        alt, initial = selections["masked"][name], picks[name]
        result["masking"][name] = dict(swaps=int((alt & ~initial).sum()),
                                      **prior.metrics(high, missing, alt, initial))
        taken, waits = schedule[name]
        require(taken.sum() == baseline.sum(), "Daily work budget changed")
        def waiting(indices):
            days = [waits[i] for i in indices if taken[i]]
            return dict(selected=len(days), hits=int(high[indices][taken[indices]].sum()),
                        max_wait=max(days), p95_wait=round(float(np.percentile(days, 95)), 2))
        result["daily"][name] = {
            **prior.metrics(high, missing, taken, schedule["stack"][0]),
            **waiting(np.arange(len(df))),
            "cities": {city: waiting(ix) for city, ix in df.groupby("city").indices.items()}}
    return result, {**causes, "displaced": high & baseline & ~candidate,
                    "common": baseline & candidate}
