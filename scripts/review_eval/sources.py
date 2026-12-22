"""Strict source binding for retrospective analysis and an independently locked cohort."""
from collections import Counter
from datetime import date, datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re

import numpy as np
import pandas as pd

from scripts.review_priority import cohort as history, models, verify
from scripts.review_priority.ranking import require
from .diagnosis import evaluate, quality

c, rc, cm = history.c, history.rc, history.cm
DOC = c.ROOT / "docs/review-evaluation-v2.6"
PRIVATE = c.ROOT / "private-notes/review-evaluation-v2.6"
HOLDOUT = rc.BASE / "review-evaluation-v2.6"
WINDOWS = ("q1", *history.REPLAYS)
MONTHS = ("2027-01", "2027-02", "2027-03")
OPEN = date(2027, 5, 1)
ARCHIVE = history.DOC / "results.json"


def encoded(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()


def freeze(path, obj):
    """Never silently replace an existing manifest, even on a rerun."""
    data = encoded(obj)
    path.parent.mkdir(exist_ok=True, parents=True)
    try:
        with path.open("xb") as stream:
            stream.write(data)
    except FileExistsError:
        require(c.load(path) == obj, f"Frozen {path.name} differs")


def canonical(site):
    match = re.fullmatch(r"(NYC|CHI)_(\d+)(?:\.0)?", str(site))
    require(match is not None and int(match[2]) > 0, "Invalid public subject")
    return f"{match[1]}_{int(match[2])}"


def fingerprint(keys):
    return sha256("\n".join(sorted(keys)).encode()).hexdigest()


def exclusions(frames):
    old = c.old_frame()
    dev, hashes = rc.development()
    require(hashes == c.load(rc.DOC / "model.json")["source_hashes"], "Development source drift")
    people = {canonical(s) for s in old.entity_id}
    people.update(canonical(s) for s in dev.entity_id)
    events = set(dev.event)
    start = MONTHS[0] + "-01"
    require(max(dev.day) < start, "Dated development overlaps the reserved window")
    counts = {"undated_archive_rows": len(old), "dated_development_rows": len(dev),
              "latest_development_day": max(dev.day), "history": {}}
    for name in WINDOWS:
        frame = frames[name]
        subjects = {canonical(s) for s in frame.entity_id}
        keys = set(frame.event)
        require(max(frame.day) < start, "Historical data overlaps the reserved window")
        require(len(keys) == len(frame) and people.isdisjoint(subjects) and events.isdisjoint(keys),
                f"Repeated history event or subject: {name}")
        counts["history"][name] = dict(rows=len(keys), subjects=len(subjects),
                                        first=min(frame.day), last=max(frame.day))
        people.update(subjects)
        events.update(keys)
    counts.update(excluded_subjects=len(people), excluded_events=len(events),
                  subjects_sha256=fingerprint(people), events_sha256=fingerprint(events))
    return people, events, counts


def load_history():
    verify.verify()
    previous = c.load(ARCHIVE)
    require(previous["scoring"]["compat"] == cm.policy(), "Prior scoring policy drift")
    frames, catalog, _ = history.prepare()
    return frames, catalog, exclusions(frames)


def checked_rows(name, frame, catalog):
    path = history.HOME / "probabilities" / (name + ".csv")
    frozen = c.load(ARCHIVE)
    require(c.sha(path) == frozen["scoring"]["tables"][name], "Unverified historical scores")
    scores = pd.read_csv(path, float_precision="round_trip")
    require(scores.event.is_unique and len(frame) == len(scores) and frame.event.is_unique
            and set(scores.event) == set(frame.event), "Unmatched snapshot")
    actual = frame.set_index("event").loc[scores.event].reset_index(drop=True)
    for col in ("city", "facility_category", "day", "entity_id", "risk_level"):
        require(scores[col].eq(actual[col]).all(), "Mismatched reference: " + col)
    flags, masked = quality(scores, catalog, models.texts)
    return scores, flags, masked


def historical(frames, catalog, draws, emit=None):
    windows = {}
    for name in WINDOWS:
        scores, flags, masked = checked_rows(name, frames[name], catalog)
        result, misses = evaluate(scores, flags, draws)
        expected = c.load(ARCHIVE)["windows"][name]
        for model in ("stack", "ft", "compat", "fifo"):
            row = expected["raw"]["20"][model if model == "fifo" else model + "_risk"]
            require(all(row[k] == result["queues"][model][k] for k in ("selected", "hits", "missed")),
                    "Historical baseline drift")
        windows[name] = result
        if name == "q1" and emit:
            emit(scores, flags, masked, misses)
        print(name, result["summary"]["missed"], "outside quota", flush=True)
    return windows


def protocol_lock(excluded):
    """Freeze the method before the first observation. Normalize line endings on source files."""
    here = Path(__file__).parent
    source = [here / file for file in ("diagnosis.py", "sources.py", "independent.py", "blind.py")]
    source.extend(c.ROOT / "scripts" / folder / filename
                  for folder, filenames in (
                      ("review_priority", ("models.py", "cohort.py", "ranking.py", "verify.py")),
                      ("public_sources", ("inspection_cohort.py", "repair_cohort.py", "compat_cohort.py", "compat_model.py",
                                          "repair_model.py", "fetch.py", "evaluate_inspections.py")))
                  for filename in filenames)
    source.extend(c.DL / name for name in ("inspection_evidence.py", "semantic_encoder.py",
                                           "prepare_datasets.py", "calibration.py", "dl_models.py", "app.py"))
    return dict(version="2.6.0-phase1", protocol=c.sha(DOC / "protocol.md"),
                months=list(MONTHS), not_before=OPEN.isoformat(), previous=c.sha(ARCHIVE),
                compat=c.sha(rc.DOC / "model.json"), features=list(cm.INPUTS) + ["raw", "route"],
                excluded=excluded, scoring=c.load(ARCHIVE)["scoring"]["model_sha256"],
                source={p.relative_to(c.ROOT).as_posix():
                        sha256(p.read_bytes().replace(b"\r\n", b"\n")).hexdigest() for p in source})


def check_window(today, months=MONTHS):
    require(tuple(months) == MONTHS and today >= OPEN, f"Holdout sealed until {OPEN} UTC")


def validate_dates(records, month):
    require(0 < len(records) < 50000 and all(
        r["inspection_date"][:7] == month and date.fromisoformat(r["inspection_date"][:10]).isoformat()
        == r["inspection_date"][:10] for r in records), "Empty, truncated or unexpected month")


def assemble(cache, people, known_events):
    """No links to online accounts. Capture only the two municipal sources under the frozen plan."""
    rows, flow = [], {}
    for city in ("nyc", "chi"):
        kept = []
        counts = Counter()
        for month, (_, records) in zip(MONTHS, rc.monthly(cache, city, MONTHS), strict=True):
            validate_dates(records, month)
            counts["raw"] += len(records)
            for r in records:
                if not rc.eligible(city, r):
                    counts["invalid"] += 1
                elif canonical(rc.site(city, r)) in people:
                    counts["excluded"] += 1
                else:
                    kept.append(r)
            require(any(r["inspection_date"][:7] == month for r in kept), "Empty city/month after exclusion")
        require(counts["raw"] == len(kept) + counts["excluded"] + counts["invalid"], "Attrition mismatch")
        if city == "nyc":
            require(all(np.isfinite(float(r["score"])) and float(r["score"]) >= 0 for r in kept),
                    "Invalid public reference score")
        targets = c.events(city, kept)
        context = c.history(cache, city, kept, until="2027-04-01")
        require(all(r["inspection_date"][:10] < "2027-04-01" for r in context), "Unexpected future context")
        if city == "nyc":
            require(all(np.isfinite(float(r["score"])) and float(r["score"]) >= 0
                        for r in context if r.get("score")), "Invalid public history score")
        history_rows = c.events(city, context, True)
        before = c.prior_by_event(history_rows)
        require({r["event"] for r in targets} ==
                {r["event"] for r in history_rows if r["day"][:7] in MONTHS},
                "Inspection set does not match public history")
        for row in targets:
            require(row["event"] not in known_events and canonical(row["entity_id"]) not in people,
                    "Holdout overlap")
            ref, past = before[row["event"]]
            require(all(row[k] == ref[k] for k in ("entity_id", "day", "risk_level", "score", "critical", "native")),
                    "Public references disagree")
            rows.append({**row, **past})
        flow[city] = dict(raw=counts["raw"], invalid=counts["invalid"], excluded=counts["excluded"],
                          retained=len(kept), events=len(targets), context=len(context))
    require(cache.used == set(cache.files), "Unplanned source file")
    stamps = [datetime.fromisoformat(m["fetched_utc"]) for m in cache.files.values()]
    require(stamps and all(t.tzinfo is not None and t.astimezone(timezone.utc).date() >= OPEN
                           for t in stamps), "Premature observation")
    frame = pd.DataFrame(rows).sort_values(["city", "day", "event"]).reset_index(drop=True)
    require(frame.event.is_unique and frame.days_since_last.gt(0).all(), "Duplicate event or invalid history")
    require(frame.entity_id.map(canonical).nunique() == frame.entity_id.nunique(), "Subject alias collision")
    files = {key: m["sha256"] for key, m in sorted(cache.files.items())}
    # v2.3.1's archived dispatch stops in 2026. Bind each new Chicago text to the new response.
    source = frame[cm.INPUTS].copy()
    chicago = frame.city.eq("CHICAGO")
    source["raw"] = source.violation_text
    source.loc[chicago, "raw"] = cm.chicago_raw(frame[chicago], cache.raw, files)
    source["route"] = np.where(chicago, "XGB_RAW", "FT_NYC")
    source.index = frame.event
    table = cm.catalog(source)
    manifest = dict(flow=flow, responses=files, manifest=c.sha(cache.index),
                    rows=len(frame), subjects=frame.entity_id.nunique(),
                    table=sha256(frame.to_csv(index=False, lineterminator="\n").encode()).hexdigest())
    return frame, table, manifest
