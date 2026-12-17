"""Stage 4: separate official development and blind evaluation snapshots (explicit fetch only)."""
import argparse
import json
import re
from pathlib import Path

import pandas as pd

from . import fetch, inspection_cohort as c
from .inspection_cohort import check, load, norm, sha

BASE = c.DL / "data/raw"
OLD = BASE / "inspection-eval-v2.3.1"
HOME = BASE / "inspection-repair-v2.3.1"
DOC = c.ROOT / "docs/inspection-repair-v2.3.1"
DEV = [f"{y}-{m:02}" for y in (2024, 2025) for m in range(1, 13) if f"{y}-{m:02}" not in fetch.MONTHS]
BLIND = ["2026-06", "2026-08", "2026-10"]


def monthly(cache, key, months):
    url, select, order = fetch.CITIES[key]
    for month in months:
        end = (pd.Period(month, freq="M") + 1).strftime("%Y-%m")
        where = f"inspection_date >= '{month}-01T00:00:00' AND inspection_date < '{end}-01T00:00:00'"
        query = {"$select": select, "$where": where, "$order": order, "$limit": 50000}
        name = f"{key}_{month}.json"
        rows = json.loads(cache.get(name, url, params=query))
        check(0 < len(rows) < query["$limit"], f"Empty or truncated month {name}")
        check(all(r["inspection_date"].startswith(month) for r in rows), "Month mismatch")
        yield name, rows


def eligible(key, r):
    if key == "nyc":
        return r.get("camis", "").isdigit() and bool(r.get("score"))
    return (r.get("license_", "").isdigit() and int(r["license_"]) > 0 and
            r.get("results") in c.OUTCOMES)


def site(key, r):
    return "NYC_" + r["camis"] if key == "nyc" else f"CHI_{int(r['license_'])}.0"


def development(home=HOME, *, download=False):
    # Only these previously sampled subjects and the prior CSV are visible at training time.
    old, third, _ = c.frozen(OLD / "source", OLD, c.REFERENCE / "cohort.json")
    excluded = set(old.entity_id[old.split.ne("train")]) | set(third.entity_id)
    cache = fetch.Snapshot(home / "development", offline=not download)
    rows = []
    for name, raw in monthly(cache, "chi", DEV):
        for n, r in enumerate(raw, 1):
            if eligible("chi", r) and site("chi", r) not in excluded:
                e = c.chicago_event(r)
                e.update(violation_text=r.get("violations", "").strip(), source=name,
                         source_row=n, native_result=r["results"])
                rows.append(e)
    dev = pd.DataFrame(rows).sort_values(["entity_id", "day", "event"]).reset_index(drop=True)
    check(dev.event.is_unique and set(dev.entity_id).isdisjoint(excluded), "Development leakage")
    check(cache.used == set(cache.files), "Unexpected development file")
    return dev, {k: cache.files[k]["sha256"] for k in sorted(cache.files)}


def full_text(key, r):
    return r.get("violations", "").strip() if key == "chi" else r.get("violation_description", "").strip()


def prior_names(old, dev, third, cache):
    names = {(r.city, norm(r.dba)) for r in old[["city", "dba"]].drop_duplicates().itertuples()
             if isinstance(r.dba, str) and norm(r.dba) not in ("", "unknown")}
    previous = fetch.Snapshot(OLD / "context", offline=True)
    for key in c.HISTORY:
        rows = c.candidates(old, key, OLD / "source")
        for record in c.events(key, c.history(previous, key, rows), True):
            if record["event"] in third and record["name"]:
                names.add((record["city"], record["name"]))
    # Development files deliberately contained no business names. This projection is for overlap checks only.
    todo = set(dev.event)
    for year in (2024, 2025):
        params = {"$select": "inspection_id,dba_name",
                  "$where": f"inspection_date >= '{year}-01-01T00:00:00' AND inspection_date < '{year+1}-01-01T00:00:00'",
                  "$limit": 50000, "$order": "inspection_id"}
        items = json.loads(cache.get(f"names_{year}.json", fetch.CITIES["chi"][0], params=params))
        check(0 < len(items) < 50000, "Truncated name index")
        for r in items:
            event = "CHI_" + r["inspection_id"]
            if event in todo:
                todo.remove(event)
                if r.get("dba_name"):
                    names.add(("CHICAGO", norm(r["dba_name"])))
    check(not todo, "Incomplete development name index")
    return names


def full_third(frame):
    raw = {}
    for month in fetch.MONTHS:
        for r in load(OLD / "source/raw" / f"chi_{month}.json"):
            raw["CHI_" + r["inspection_id"]] = full_text("chi", r)
    out = frame.copy()
    out["full_text"] = [raw[row.event] if row.city == "CHICAGO" else row.violation_text
                        for row in out.itertuples()]
    return out


def prepare(home, *, download=False):
    from .repair_model import frozen_model
    _, lock = frozen_model(home)
    dev, hashes = development(home)
    check(hashes == lock["source_hashes"], "Development data changed")
    old, third, _ = c.frozen(OLD / "source", OLD, c.REFERENCE / "cohort.json")
    third = full_third(third)
    cache = fetch.Snapshot(home / "evaluation", offline=not download)
    names = prior_names(old, dev, set(third.event), cache)
    seen = {(d.city, norm(d.violation_text)) for d in old.itertuples()}
    seen.update((r.city, norm(r.violation_text)) for r in third.itertuples())
    seen.update(("CHICAGO", norm(re.sub(r"\b\d+-\d+-\d+\b", "", t)[:900])) for t in dev.violation_text)
    known = [set(df.entity_id) for df in (old, third, dev)]
    exclusions = set.union(*known)
    records, flow = [], {}
    for key in c.HISTORY:
        rows, pointers = [], {}
        stats = dict(raw=0, eligible=0, old=0, third=0, development=0, retained=0)
        for name, data in monthly(cache, key, BLIND):
            stats["raw"] += len(data)
            for n, raw in enumerate(data, 1):
                if not eligible(key, raw):
                    continue
                stats["eligible"] += 1
                entity = site(key, raw)
                if entity in exclusions:
                    reason = next(s for s, ids in zip(["old", "third", "development"], known) if entity in ids)
                    stats[reason] += 1
                    continue
                rows.append(raw)
                stats["retained"] += 1
                event = ("CHI_" + raw["inspection_id"] if key == "chi"
                         else entity + "_" + raw["inspection_date"][:10])
                pointers.setdefault(event, []).append((name, n, raw))
        context = c.history(cache, key, rows, until="2026-11-01")
        priors = c.prior_by_event(c.events(key, context, True))
        targets = c.events(key, rows)
        check(len(pointers) == len(targets) > 0, "Nonunique events")
        for target in targets:
            event, city = target["event"], target["city"]
            ref, prior = priors[event]
            check(all(ref[field] == target[field] for field in
                      ("entity_id", "day", "risk_level", "score", "critical", "native")), "Event drift")
            hits = pointers[event]
            raw = hits[0][2]
            text = full_text(key, raw) if key == "chi" else target["violation_text"]
            native_result = raw["results"] if key == "chi" else max(float(r["score"]) for _, _, r in hits)
            records.append(dict(**target, **prior, full_text=text, source=hits[0][0],
                                source_row="/".join(str(n) for _, n, _ in hits), native_result=native_result,
                                name_clear=bool(ref["name"]) and (city, ref["name"]) not in names,
                                seen_text=(city, norm(target["violation_text"])) in seen,
                                template=target["violation_text"] == c.EMPTY))
        flow[key] = dict(**stats, events=len(targets), history_rows=len(context), history_events=len(priors))
    df = pd.DataFrame(records).sort_values(["entity_id", "day", "event"]).reset_index(drop=True)
    df["name_clear"] = df.name_clear.groupby(df.entity_id).transform("all")
    check(df.event.is_unique and df.days_since_last.gt(0).all(), "Duplicate event or same-day leakage")
    check(set(df.event).isdisjoint(set(third.event) | set(dev.event)), "Event overlap")
    check(set(df.entity_id).isdisjoint(exclusions), "Subject overlap")
    check(cache.used == set(cache.files), "Unexpected evaluation files")
    # Compatibility with the original Windows JSON locks, including on an LF checkout.
    def windows_hash(path):
        return fetch.digest(path.read_text(encoding="utf-8").replace("\n", "\r\n").encode("utf-8"))

    meta = dict(rows=len(df), subjects=df.entity_id.nunique(), flow=flow, subject_overlap=0,
                previous_cohort=windows_hash(c.REFERENCE / "cohort.json"), model=windows_hash(DOC / "model.json"),
                response_hashes={k: v["sha256"] for k, v in sorted(cache.files.items())},
                cohort_sha256=fetch.digest(df.to_csv(index=False, lineterminator="\n").encode()))
    return old, third, df, meta


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--home", type=Path, default=HOME)
    args = parser.parse_args()
    _, _, _, meta = prepare(args.home, download=args.fetch)
    path = args.home / "cohort.json"
    if path.exists():
        check(meta == load(path), "Cohort already locked with other inputs")
    else:
        path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(meta["rows"], meta["subjects"], meta["flow"])
