"""Build two new disjoint official samples. Only --fetch can contact the two public APIs."""
import argparse
import json
import re
from pathlib import Path

import pandas as pd

from . import compat_model as cm, repair_cohort as rc
from .inspection_cohort import check, load, sha

c, fetch = rc.c, rc.fetch
WINDOWS = {
    "recent": (["2026-05", "2026-07", "2026-09", "2026-11"], ["nyc", "chi"], cm.END),
    "historical": (["2017-03", "2017-07", "2017-11"], ["chi"], "2017-12-01"),
}


def freeze(path, value):
    if path.exists():
        check(load(path) == value, f"Lock changed: {path}")
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n", encoding="utf-8", newline="\n")


def previous():
    old, third, fourth, meta = rc.prepare(rc.HOME)
    check(meta == load(rc.DOC / "cohort.json"), "Fourth cohort changed")
    dev, digests = rc.development()
    check(digests == load(rc.DOC / "model.json")["source_hashes"], "Changed development sample")
    cache = fetch.Snapshot(rc.HOME / "evaluation", offline=True)
    names = rc.prior_names(old, dev, set(third.event), cache)
    fourth_ids = set(fourth.entity_id)
    for key in c.HISTORY:
        rows = [r for _, raw in rc.monthly(cache, key, rc.BLIND) for r in raw
                if rc.eligible(key, r) and rc.site(key, r) in fourth_ids]
        context = c.events(key, c.history(cache, key, rows, until="2026-11-01"), True)
        events = set(fourth.event)
        names.update((r["city"], r["name"]) for r in context if r["event"] in events and r["name"])
    seen = {(d.city, c.norm(d.violation_text)) for df in (old, third, fourth) for d in df.itertuples()}
    seen.update(("CHICAGO", c.norm(re.sub(r"\b\d+-\d+-\d+\b", "", t)[:900])) for t in dev.violation_text)
    excluded = {k: set(f.entity_id) for k, f in [
        ("old", old), ("third", third), ("development", dev), ("fourth", fourth)]}
    prior_keys = set(third.event) | set(dev.event) | set(fourth.event)
    return old, third, fourth, excluded, prior_keys, names, seen


def sample(cache, window, excluded, prior_keys, names, seen):
    months, keys, until = WINDOWS[window]
    records, flow, new_names = [], {}, set()
    for key in keys:
        stats = dict(raw=0, eligible=0, retained=0, **dict.fromkeys(excluded, 0))
        rows, pointers = [], {}
        for name, data in rc.monthly(cache, key, months):
            stats["raw"] += len(data)
            for n, r in enumerate(data, 1):
                if not rc.eligible(key, r):
                    continue
                stats["eligible"] += 1
                entity = rc.site(key, r)
                reason = next((k for k, ids in excluded.items() if entity in ids), None)
                if reason:
                    stats[reason] += 1
                    continue
                event = ("CHI_" + r["inspection_id"] if key == "chi"
                         else entity + "_" + r["inspection_date"][:10])
                pointers.setdefault(event, []).append((name, n, r))
                rows.append(r)
                stats["retained"] += 1
        ctx = c.history(cache, key, rows, until=until)
        prior = c.prior_by_event(c.events(key, ctx, True))
        targets = c.events(key, rows)
        check(len(pointers) == len(targets) > 0, "Event keys not unique")
        check(stats["retained"] + sum(stats[k] for k in excluded) == stats["eligible"], "Attrition mismatch")
        for target in targets:
            event, city = target["event"], target["city"]
            ref, before = prior[event]
            check(all(ref[f] == target[f] for f in
                      ("entity_id", "day", "risk_level", "score", "critical", "native")), "Revised inspection")
            hits = pointers[event]
            name, _, first = hits[0]
            check(all(file == name for file, _, _ in hits), "Cross-month event")
            text = target["violation_text"]
            native = first["results"] if key == "chi" else max(float(r["score"]) for _, _, r in hits)
            if ref["name"]:
                new_names.add((city, ref["name"]))
            records.append(dict(**target, **before, full_text=rc.full_text(key, first) if key == "chi" else text,
                                source=name, source_row="/".join(str(n) for _, n, _ in hits), native_result=native,
                                name_clear=bool(ref["name"]) and (city, ref["name"]) not in names,
                                seen_text=(city, c.norm(text)) in seen, template=text == c.EMPTY))
        flow[key] = dict(**stats, events=len(targets), history_rows=len(ctx), history_events=len(prior))
    df = pd.DataFrame(records).sort_values(["entity_id", "day", "event"]).reset_index(drop=True)
    df["name_clear"] = df.name_clear.groupby(df.entity_id).transform("all")
    check(df.event.is_unique and df.days_since_last.gt(0).all(), "Duplicate or non-prior history")
    check(set(df.event).isdisjoint(prior_keys), "Event reused")
    check(all(set(df.entity_id).isdisjoint(ids) for ids in excluded.values()), "Site reused")
    check(cache.used == set(cache.files), "Unexpected input files")
    check(not set(months).intersection(fetch.MONTHS + rc.BLIND + rc.DEV), "Reused month")
    meta = dict(months=months, rows=len(df), subjects=df.entity_id.nunique(), flow=flow, subject_overlap=0,
                earlier_event_overlap=0, response_hashes={k: v["sha256"] for k, v in sorted(cache.files.items())},
                cohort_sha256=fetch.digest(df.to_csv(index=False, lineterminator="\n").encode()))
    names.update(new_names)
    seen.update((r.city, c.norm(r.violation_text)) for r in df.itertuples())
    prior_keys.update(df.event)
    excluded[window] = set(df.entity_id)
    return df, meta


def prepare(home=cm.HOME, *, download=False):
    policy = cm.policy()
    check(policy == load(cm.DOC / "policy.json"), "Unfrozen routing logic")
    freeze(home / "policy.json", policy)
    old, third, fourth, excluded, events, names, seen = previous()
    cohorts = {"original": old[old.split.eq("test")].copy(), "third": third, "fourth": fourth}
    meta = dict(version=policy["version"], policy=sha(cm.DOC / "policy.json"), assembly=sha(Path(__file__)),
                previous_cohorts=[sha(d / "cohort.json") for d in [c.REFERENCE, rc.DOC]])
    for window in WINDOWS:
        cache = fetch.Snapshot(home / window, offline=not download)
        df, summary = sample(cache, window, excluded, events, names, seen)
        meta[window] = summary
        cohorts[window] = df
        print(window, summary["rows"], summary["subjects"], summary["flow"], flush=True)
    return old, cohorts, meta


def inputs(home=cm.HOME):
    old, frames, meta = prepare(home)
    check(meta == load(home / "cohort.json") == load(cm.DOC / "cohort.json"), "New samples changed")
    sources = {"third": (rc.OLD / "source/raw", load(c.REFERENCE / "cohort.json")["month_hashes"]),
               "fourth": (rc.HOME / "evaluation/raw", load(rc.DOC / "cohort.json")["response_hashes"])}
    sources.update({w: (home / w / "raw", meta[w]["response_hashes"]) for w in WINDOWS})
    archive = cm.legacy(old)
    frames["original"]["event"] = archive.index[old.split.eq("test")]
    tables = []
    for name, args in sources.items():
        table = cm.official(frames[name], *args)
        check(table.raw.tolist() == frames[name].full_text.tolist(), "Raw lookup mismatch")
        tables.append(table)
    return frames, cm.catalog(archive, *tables), meta


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=cm.HOME)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    _, _, info = prepare(args.home, download=args.fetch)
    freeze(args.home / "cohort.json", info)
