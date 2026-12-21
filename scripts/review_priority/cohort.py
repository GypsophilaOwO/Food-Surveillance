"""Freeze source responses before inference. Only --fetch contacts the two municipal portals."""
import argparse

import pandas as pd

from scripts.public_sources import compat_cohort as cc, compat_model as cm, repair_cohort as rc
from scripts.public_sources.inspection_cohort import check, load, sha

c = rc.c
DOC = c.ROOT / "docs/review-priority-v2.5"
HOME = rc.BASE / "review-priority-v2.5"
PROTOCOL = "a0db9db892992971729b7b262000673986ceb408de4f6410f19fd12b3e93d075"
MONTHS = ["2026-01", "2026-02", "2026-03"]
REPLAYS = ("recent", "historical", "third", "fourth")


def fresh(cache, exclusions, prior_events):
    records, flow = [], {}
    for city in c.HISTORY:
        kept = []
        counts = dict(raw=0, invalid=0, retained=0, **dict.fromkeys(exclusions, 0))
        for _, data in rc.monthly(cache, city, MONTHS):
            counts["raw"] += len(data)
            for r in data:
                if not rc.eligible(city, r):
                    counts["invalid"] += 1
                    continue
                site = rc.site(city, r)
                reason = next((k for k, ids in exclusions.items() if site in ids), None)
                if reason:
                    counts[reason] += 1
                else:
                    kept.append(r)
        counts["retained"] = len(kept)
        check(counts["raw"] == counts["retained"] + counts["invalid"] +
              sum(counts[name] for name in exclusions), "Attrition mismatch")
        check({r["inspection_date"][:7] for r in kept} == set(MONTHS), "Empty city/month")
        history = c.history(cache, city, kept, until="2026-04-01")
        priors = c.prior_by_event(c.events(city, history, True))
        targets = c.events(city, kept)
        for row in targets:
            ref, previous = priors[row["event"]]
            check(all(row[k] == ref[k] for k in ("entity_id", "day", "risk_level", "score", "critical", "native")),
                  "Inspection revised between queries")
            records.append({**row, **previous})
        flow[city] = dict(**counts, events=len(targets), context_rows=len(history))
    check(cache.used == set(cache.files), "Unexpected input file")
    df = pd.DataFrame(records).sort_values(["city", "day", "event"]).reset_index(drop=True)
    check(df.event.is_unique and df.days_since_last.gt(0).all(), "Duplicate or non-prior history")
    check(df.risk_level.eq(3).any(), "No highest-level records")
    older = set.union(*exclusions.values())
    check(set(df.entity_id).isdisjoint(older) and set(df.event).isdisjoint(prior_events), "Reused entity/event")
    sources = {k: v["sha256"] for k, v in sorted(cache.files.items())}
    meta = dict(protocol=PROTOCOL, months=MONTHS, flow=flow, subjects=df.entity_id.nunique(), rows=len(df),
                subject_overlap=0, event_overlap=0, previous_window_overlap=0, source_sha256=sources,
                table_sha256=rc.fetch.digest(df.to_csv(index=False, lineterminator="\n").encode()))
    return df, cm.official(df, cache.raw, sources), meta


def prepare(*, download=False, replay_only=False):
    check(sha(DOC / "protocol.md") == PROTOCOL, "Protocol changed")
    frames, table, _ = cc.inputs()
    frames = {name: frames[name] for name in REPLAYS}
    if replay_only:
        return frames, table, {"protocol": PROTOCOL, "mode": "replay_only"}
    dev, hashes = rc.development()
    check(hashes == load(rc.DOC / "model.json")["source_hashes"], "Development inputs changed")
    groups = {"old": set(c.old_frame().entity_id), "development": set(dev.entity_id)}
    groups.update({k: set(v.entity_id) for k, v in frames.items()})
    prior = [dev, *frames.values()]
    prior_months = set().union(*(set(v.day.str[:7]) for v in prior))
    check(prior_months.isdisjoint(MONTHS), "Previously evaluated month")
    prior_events = set().union(*(set(v.event) for v in prior))
    data, new, meta = fresh(rc.fetch.Snapshot(HOME / "q1", offline=not download), groups, prior_events)
    meta.update(legacy=sha(cm.DOC / "cohort.json"), policy=sha(cm.DOC / "policy.json"))
    if (DOC / "cohort.json").is_file():
        check(meta == load(DOC / "cohort.json"), "Archived cohort differs")
    if download:
        cc.freeze(HOME / "cohort.json", meta)
    check(meta == load(HOME / "cohort.json"), "Unfrozen Q1 data")
    return {"q1": data, **frames}, cm.catalog(table, new), meta


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    _, _, info = prepare(download=args.fetch)
    print(info["rows"], info["subjects"], info["flow"])
