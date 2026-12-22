"""Independent tally of historical misses and displacement. Uses only Python's standard library."""
import argparse
from collections import defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/review-evaluation-v2.6"
PRIOR = ROOT / "docs/review-priority-v2.5/results.json"
SCORES = ROOT / "dl_service/data/raw/review-priority-v2.5/probabilities"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_counts(item):
    require(0 <= item["hits"] <= min(item["highest"], item["selected"]) <= item["rows"]
            and 0 <= item["candidate_hits"] <= item["highest"] <= item["rows"]
            and 0 <= item["lost"] <= item["hits"] and 0 <= item["gained"] <= item["candidate_hits"]
            and item["highest"] - item["hits"] == item["missed"] == sum(item["reasons"].values())
            and item["missed"] == item["reasons"]["no_evidence"] + item["missed_at_top"] + item["missed_and_low"]
            and item["hits"] + item["gained"] - item["lost"] == item["candidate_hits"],
            "Inconsistent selection or miss counts")
    coverage = round(item["hits"] / item["highest"], 8) if item["highest"] else None
    require(item["coverage"] == coverage, "Inconsistent coverage")


def verify_window(w, old):
    summary = w["summary"]
    verify_counts(summary)
    for groups in w["groups"].values():
        for group in groups.values():
            verify_counts(group)
        for field in ("rows", "highest", "selected", "hits", "missed", "gained", "lost", "candidate_hits"):
            require(sum(g[field] for g in groups.values()) == summary[field], "Group totals diverged")
    for flag in w["evidence"].values():
        verify_counts(flag)
    require(w["evidence"]["missing"]["missed"] == summary["reasons"]["no_evidence"], "Missing total")
    for method, queue in w["queues"].items():
        require(queue["selected"] == summary["selected"], "Unequal budget")
        if method != "candidate":
            prior = old["raw"]["20"][method if method == "fifo" else method + "_risk"]
            require(all(queue[k] == prior[k] for k in ("highest", "hits", "selected")), "Changed baseline")
    for method, daily in w["daily"].items():
        expected = summary["hits" if method == "stack" else "candidate_hits"]
        require(w["queues"][method]["hits"] == expected and daily["selected"] == summary["selected"],
                "Hit count or daily budget mismatch")
        for field in ("selected", "hits"):
            require(sum(r[field] for r in daily["cities"].values()) == daily[field], "City totals diverged")


def recount(rows, w):
    """Rebuild selections from dictionaries, without sharing model code or ranking functions."""
    groups = defaultdict(list)
    for row in rows:
        groups[row["city"], row["day"][:7]].append(row)
    winners = defaultdict(set)
    for group in groups.values():
        group.sort(key=lambda r: (r["day"], sha256(("250:" + r["event"]).encode()).digest(), r["event"]))
        free = [row for row in group if row["missing"] == "False"]
        order = {k: sorted(free, key=lambda r: -round(float(r["raw_" + k + "_3"]), 6))
                 for k in ("stack", "ft", "compat")}
        points = defaultdict(int)
        for name, ranked in order.items():
            if name != "compat" or group[0]["route"] == "XGB_RAW":
                for i, item in enumerate(ranked):
                    points[item["event"]] += i
        order["candidate"] = sorted(free, key=lambda r: points[r["event"]])
        for name, ranked in order.items():
            movable = iter(ranked)
            for row in group[:(len(group)+4)//5]:
                chosen = row if row["missing"] == "True" else next(movable)
                winners[name].add(chosen["event"])
    summary = w["summary"]
    high = {r["event"] for r in rows if r["risk_level"] == "3"}
    missing = {r["event"] for r in rows if r["missing"] == "True"}
    scored_high = high - missing
    low = {r["event"] for r in rows if r["event"] in scored_high and
           max(float(r[f"raw_stack_{i}"]) for i in range(3)) >= float(r["raw_stack_3"])}
    outside = high - winners["stack"]
    scorable = outside - missing
    found = winners["ft"] | winners["compat"]
    require(len(rows) == summary["rows"] and len(high) == summary["highest"]
            and len(low) == summary["graded_low"] and len(low & outside) == summary["missed_and_low"]
            and len(high & (winners["candidate"] - winners["stack"])) == summary["gained"]
            and len(high & (winners["stack"] - winners["candidate"])) == summary["lost"]
            and dict(no_evidence=len(outside & missing), other_queue=len(scorable & found),
                     all_queues=len(scorable - found)) == summary["reasons"], "Independent tally differs")
    for method, events in winners.items():
        q = w["queues"][method]
        require((len(events), len(events & high)) == (q["selected"], q["hits"]), "Selection mismatch")


def verify(*, scores=False):
    lock = DOC / "lock.json"
    plan = json.loads(lock.read_bytes())
    report = json.loads((DOC / "history.json").read_bytes())
    old = json.loads(PRIOR.read_bytes())
    require(sha256(lock.read_bytes()).hexdigest() == report["plan"] and report["kind"] == "retrospective"
            and plan["previous"] == sha256(PRIOR.read_bytes()).hexdigest()
            and plan["protocol"] == sha256((DOC / "protocol.md").read_bytes()).hexdigest()
            and plan["excluded"]["history"] == report["history"]
            and set(report["windows"]) == set(report["history"]) == set(old["windows"]),
            "Report does not match the locked experiment")
    for path, digest in plan["source"].items():
        file = (ROOT / path).resolve()
        require(file.is_relative_to(ROOT) and sha256(file.read_bytes().replace(b"\r\n", b"\n")).hexdigest() == digest,
                "Source changed: " + path)
    for name, w in report["windows"].items():
        verify_window(w, old["windows"][name])
        if scores:
            path = SCORES / (name + ".csv")
            require(sha256(path.read_bytes()).hexdigest() == old["scoring"]["tables"][name], "Score file changed")
            with path.open(encoding="utf-8", newline="") as handle:
                recount(list(csv.DictReader(handle)), w)
        print(name, "recounted" if scores else "totals verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scores", action="store_true", help="Independently recount private v2.5 score CSVs")
    verify(**vars(parser.parse_args()))
