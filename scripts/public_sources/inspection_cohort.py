"""Build the v2.3.1 inspection cohort before inference, without touching production data.

Only --fetch-history requests public context. All data and predictions stay under target/.
"""
import argparse
import collections
import hashlib
import json
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

from . import fetch

ROOT = Path(__file__).resolve().parents[2]
DL = ROOT / "dl_service"
sys.path.insert(0, str(DL))
from prepare_datasets import map_facility_category, map_inspection_type

DATA = DL / "data/inspection_unified_clean.csv"
MODEL = DL / "artifacts/inspection_multimodal_ft.pt"

OUT = ROOT / "target/inspection-eval-v2.3.1"
STAGE2 = ROOT / "docs/public-sources-v2.3.1"
REFERENCE = ROOT / "docs/inspection-eval-v2.3.1"
EMPTY = "No violations recorded during routine inspection."
OUTCOMES = ("Pass", "Pass w/ Conditions", "Fail")
CHUNK = 170
HISTORY = {
    "nyc": ("camis", "camis,inspection_date,inspection_type,dba,score,critical_flag",
            "camis,inspection_date,inspection_type,score,critical_flag"),
    "chi": ("license_", "inspection_id,license_,inspection_date,dba_name,results,length(trim(violations)) as chars",
            "license_,inspection_date,inspection_id"),
}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def norm(s):
    return " ".join(unicodedata.normalize("NFKC", s or "").casefold().split())


def old_frame():
    source = load(STAGE2 / "screen.json")
    baseline = load(ROOT / "frontend/src/pages/trace/inspection-baseline.json")
    check(sha(DATA) == source["input_sha256"][DATA.name] == baseline["dataSha256"], "Baseline CSV changed")
    check(sha(MODEL) == baseline["modelSha256"], "Frozen checkpoint changed")
    frame = pd.read_csv(DATA)
    check(frame.groupby("entity_id").split.nunique().max() == 1, "Historical entity leakage")
    return frame


def candidates(old, city, source):
    # Always reuse the exact six month responses screened in stage 2, never live replacements.
    manifest = load(STAGE2 / "manifest.json")
    ids = set(old.entity_id)
    records = []
    for month in fetch.MONTHS:
        name = f"{city}_{month}.json"
        rows = json.loads(fetch.verified(source, name, manifest[name]))
        for r in rows:
            field = HISTORY[city][0]
            number = r.get(field, "")
            if city == "chi":
                if r["results"] not in OUTCOMES or not number.isdigit() or int(number) <= 0:
                    continue
                subject = f"CHI_{int(number)}.0"
            else:
                if not number or not r.get("score"):
                    continue
                subject = "NYC_" + number
            if subject not in ids:
                check(number.isdigit() and r["inspection_date"].startswith(month), "Invalid public key/date")
                records.append(r)
    return records


def history(cache, city, rows, *, until="2026-05-01"):
    # The only query keys are public license/CAMIS numbers from the city's own public responses.
    field, select, order = HISTORY[city]
    subjects = sorted({r[field] for r in rows})
    result = []
    for start in range(0, len(subjects), CHUNK):
        group = subjects[start:start + CHUNK]
        check(all(x.isdigit() for x in group), "Unexpected public key")
        ids = ",".join("'" + x + "'" if city == "nyc" else x for x in group)
        where = (f"{field} in ({ids}) AND inspection_date < '{until}T00:00:00' "
                 "AND inspection_date > '1900-01-01T00:00:00'")
        params = {"$select": select, "$where": where, "$order": order, "$limit": 50000}
        block = json.loads(cache.get(f"{city}_{start:04}.json", fetch.CITIES[city][0], params=params))
        check(0 < len(block) < 50000, "Empty or potentially truncated history")
        check({r[field] for r in block} == set(group), "Incomplete history subject coverage")
        result.extend(block)
    return result


def fetch_context(source, out, old):
    context = fetch.Snapshot(out / "context")
    for city in HISTORY:
        rows = candidates(old, city, source)
        before = history(context, city, rows)
        print(f"{city}: {len(before):,} context rows", flush=True)


def chicago_event(r, context=False):
    result = r["results"]
    check(result in OUTCOMES, "Unexpected result")
    has_text = int(r.get("chars") or 0) > 0 if context else bool(r.get("violations", "").strip())
    label = {"Fail": 3, "Pass w/ Conditions": 2, "Pass": int(has_text)}[result]
    event = dict(entity_id=f"CHI_{int(r['license_'])}.0", city="CHICAGO",
                 event="CHI_" + r["inspection_id"], day=r["inspection_date"][:10],
                 risk_level=label, score=(10, 32, 65, 90)[label], critical=int(label >= 2),
                 native=OUTCOMES.index(result))
    if context:
        event["name"] = norm(r.get("dba_name"))
    else:
        event.update(facility_category=map_facility_category(r.get("facility_type")),
                     inspection_category=map_inspection_type(r.get("inspection_type")),
                     baseline_risk_tier={"Risk 1 (High)": 1., "Risk 3 (Low)": 3.}.get(r.get("risk"), 2.),
                     violation_text=re.sub(r"\b\d+-\d+-\d+\b", "", r["violations"])[:900] if has_text else EMPTY)
    return event


def nyc_event(rows, context=False):
    first = rows[0]
    score = max(float(r["score"]) for r in rows)
    critical = int(any(r.get("critical_flag") == "Critical" for r in rows))
    level = 3 if score >= 28 else 2 if score >= 21 else int(score >= 14 or critical)
    day = first["inspection_date"][:10]
    entity = "NYC_" + first["camis"]
    event = dict(entity_id=entity, city="NYC", event=entity + "_" + day, day=day,
                 risk_level=level, score=round(min(100., max(0., score * 2)), 2),
                 critical=critical, native=2 if score >= 28 else int(score >= 14))
    if context:
        event["name"] = norm(first.get("dba"))
    else:
        desc = [r.get("violation_description", "").strip() for r in rows]
        event.update(facility_category=map_facility_category(first.get("cuisine_description")),
                     inspection_category=map_inspection_type(first.get("inspection_type")),
                     baseline_risk_tier=2., violation_text=" | ".join(dict.fromkeys(filter(bool, desc))) or EMPTY)
    return event


def events(city, rows, context=False):
    if city == "chi":
        return [chicago_event(r, context) for r in rows if r["results"] in OUTCOMES]
    grouped = collections.defaultdict(list)
    for r in rows:
        if r.get("score"):
            grouped[(r["camis"], r["inspection_date"][:10])].append(r)
    return [nyc_event(g, context) for g in grouped.values()]


def prior_by_event(context):
    """Every inspection on day D sees only events from dates strictly before D."""
    groups = collections.defaultdict(lambda: collections.defaultdict(list))
    for r in context:
        groups[r["entity_id"]][r["day"]].append(r)
    history = {}
    for days in groups.values():
        count = high = points = critical = 0
        last = None
        for key in sorted(days):
            day = date.fromisoformat(key)
            prior = dict(prev_inspections=count, prev_high_risk_count=high,
                         prev_avg_risk_score=float(np.round(points / count, 2)) if count else 20.,
                         prev_critical_rate=float(np.round(critical / count, 4)) if count else 0.,
                         days_since_last=min(1095, (day-last).days) if last else 180,
                         same_day=len(days[key]) > 1)
            for row in days[key]:
                check(row["event"] not in history, "Duplicate inspection key")
                history[row["event"]] = (row, prior)
                count += 1
                high += row["risk_level"] >= 2
                points += row["score"]
                critical += row["critical"]
            last = day
    return history



def prepare(source, out, old):
    cache = fetch.Snapshot(out / "context", offline=True)
    base = load(STAGE2 / "screen.json")
    facts, keys, output = {}, {}, []
    old_names = {(r.city, norm(r.dba)) for r in old[["city", "dba"]].drop_duplicates().itertuples()
                 if isinstance(r.dba, str) and norm(r.dba) not in ("", "unknown")}
    old_text = {(r.city, norm(r.violation_text)) for r in old[["city", "violation_text"]].drop_duplicates().itertuples()}
    for key, name in (("nyc", "nyc"), ("chi", "chicago")):
        rows = candidates(old, key, source)
        target = events(key, rows)
        context = history(cache, key, rows)
        prior = prior_by_event(events(key, context, True))
        check(len(set(r["event"] for r in target)) == len(target) == base[name]["overlap_rows"]["unseen"],
              f"Cohort size changed: {key}")
        check(len({r["entity_id"] for r in target}) == base[name]["unseen_subjects"], "Site count changed")
        facts[key] = dict(rows=len(context), usable_events=len(prior),
                          first_day=min(r["inspection_date"][:10] for r in context),
                          last_day=max(r["inspection_date"][:10] for r in context))
        for target_event in target:
            ref, before = prior[target_event["event"]]
            # Fail on any revised label or event linkage. Retain the frozen month text, never overwrite it.
            for field in ("entity_id", "day", "risk_level", "score", "critical", "native"):
                check(ref[field] == target_event[field], f"Event drift in {key}: {field}")
            city = target_event["city"]
            text = target_event["violation_text"]
            output.append(dict(**target_event, **before, name_known=bool(ref["name"]),
                               seen_name=(city, ref["name"]) in old_names,
                               template=text == EMPTY, seen_text=(city, norm(text)) in old_text))
    frame = pd.DataFrame(output).sort_values(["entity_id", "day", "event"]).reset_index(drop=True)
    check(not frame.entity_id.isin(old.entity_id).any(), "Subject overlaps original data")
    check(frame.days_since_last.gt(0).all(), "Non-prior history")
    check(frame.event.is_unique, "Duplicate event")
    # Flag whole subjects when a known name appeared on any of their sampled inspection days.
    frame["name_clear"] = (frame.name_known & ~frame.seen_name).groupby(frame.entity_id).transform("all")
    frame = frame.drop(columns=["score", "critical"])
    for key in ("nyc", "chi"):
        for month in fetch.MONTHS:
            fname = f"{key}_{month}.json"
            keys[fname] = sha(source / "raw" / fname)
    check(cache.used == set(cache.files), "Unexpected history files")
    return frame, dict(version="2.3.1-eval.1", original_csv_sha256=sha(DATA), checkpoint_sha256=sha(MODEL),
                       encoder_sha256={name: sha(DL / "artifacts" / name) for name in [
                           "pretrained_minilm/pytorch_model.bin", "pretrained_minilm/config.json",
                           "pretrained_minilm/tokenizer.json", "emb_inspection.npz"]},
                       baseline_report_sha256=sha(DL / "artifacts/inspection_metrics.json"),
                       month_hashes=keys, context=facts,
                       context_hashes={k: cache.files[k]["sha256"] for k in sorted(cache.files)},
                       sites=int(frame.entity_id.nunique()), rows=len(frame),
                       cohort_sha256=fetch.digest(frame.to_csv(index=False, lineterminator="\n").encode("utf-8")))


def frozen(source, out, lock):
    old = old_frame()
    frame, info = prepare(source, out, old)
    check(info == load(lock), "Evaluation inputs differ from the locked cohort. Check the source versions.")
    return old, frame, info


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=fetch.DEFAULT)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--fetch-history", action="store_true", help="Fetch the public history for eligible IDs")
    args = parser.parse_args()
    old = old_frame()
    if args.fetch_history:
        fetch_context(args.source, args.out, old)
    frame, info = prepare(args.source, args.out, old)
    lock = args.out / "cohort.json"
    if lock.exists():
        check(info == load(lock), "Local cohort lock changed. Use a new output directory.")
    else:
        lock.write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Locked {len(frame)} records across {info['sites']} public IDs. {lock}")


if __name__ == "__main__":
    main()
