"""Independent recount from private CSVs, without loading a model or using the ranking functions."""
from collections import defaultdict
import csv
from hashlib import sha256
import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/review-priority-v2.5"
HOME = ROOT / "dl_service/data/raw/review-priority-v2.5"


def check(ok, label):
    if not ok:
        raise ValueError(label)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def verify_q1(rows, plan):
    native = {}
    for name, expected in plan["source_sha256"].items():
        file = HOME / "q1/raw" / name
        check(digest(file) == expected, "Official response changed")
        if "_2026-" not in name:
            continue
        for row in json.loads(file.read_bytes()):
            day = row["inspection_date"][:10]
            if name.startswith("nyc") and row.get("score"):
                entity = "NYC_" + row["camis"]
                key = entity + "_" + day
                high = float(row["score"]) >= 28 or (key in native and native[key][2])
                native[key] = (entity, day, high)
            elif name.startswith("chi") and row.get("license_", "").isdigit():
                key = "CHI_" + row["inspection_id"]
                check(key not in native, "Duplicate Chicago event")
                native[key] = ("CHI_" + str(int(row["license_"])) + ".0", day, row["results"] == "Fail")
    check(len(rows) == plan["rows"] and len({r["entity_id"] for r in rows}) == plan["subjects"], "Q1 counts")
    for row in rows:
        check(native[row["event"]] == (row["entity_id"], row["day"], row["risk_level"] == "3"),
              "Reference label inconsistent with public source")


def order(block, version, method):
    if method == "fifo":
        return block
    model, metric = method.split("_")

    def score(i):
        p = [float(block[i][f"{version}_{model}_{k}"]) for k in range(4)]
        return round(p[3] if metric == "risk" else -sum(x * math.log(x) for x in p if x > 0), 6)

    movable = [i for i, r in enumerate(block) if r["missing"] == "False"]
    ranked = sorted(movable, key=score, reverse=True)
    output = list(block)
    for i, j in zip(movable, ranked, strict=True):
        output[i] = block[j]
    return output


def recount(rows, result):
    blocks = defaultdict(list)
    for row in rows:
        blocks[row["city"], row["day"][:7]].append(row)
    for block in blocks.values():
        block.sort(key=lambda r: (r["day"], sha256(("250:" + r["event"]).encode()).digest(), r["event"]))
    high = {r["event"] for r in rows if r["risk_level"] == "3"}
    check(len(high) == result["highest"], "Denominator mismatch")
    for variant in ("raw", "masked"):
        for method in result[variant]["20"]:
            ranked = [order(block, variant, method) for block in blocks.values()]
            for b in (5, 10, 20, 30, 50):
                keys = {r["event"] for block in ranked for r in block[:math.ceil(len(block) * b / 100)]}
                fifo = {r["event"] for block in blocks.values() for r in block[:math.ceil(len(block) * b / 100)]}
                stats = result[variant][str(b)][method]
                check((stats["selected"], stats["hits"], stats["missed"], stats["gained"], stats["lost"]) ==
                      (len(keys), len(keys & high), len(high - keys), len(high & (keys - fifo)), len(high & (fifo - keys))),
                      "Selection mismatch: " + variant + method + str(b))
    return blocks


def repeat_ci(blocks):
    """Materialize individual bootstrap copies for the primary comparison as a cross-check."""
    by_city = defaultdict(set)
    for (city, _), block in blocks.items():
        by_city[city].update(r["entity_id"] for r in block)
    groups = [sorted(by_city[k]) for k in sorted(by_city)]
    rng = np.random.default_rng(250)
    pairs = []
    for block in blocks.values():
        def convert(seq):
            lookup = {k: i for i, k in enumerate(sorted(set.union(*by_city.values())))}
            return [(lookup[r["entity_id"]], r["missing"] == "True", int(r["risk_level"] == "3")) for r in seq]
        pairs.append((convert(block), convert(order(block, "raw", "stack_risk"))))
    numbers = {k: i for i, k in enumerate(sorted(set.union(*by_city.values())))}
    pools = [[numbers[k] for k in group] for group in groups]
    deltas = []
    for _ in range(2000):
        draws = [rng.choice(pool, len(pool)) for pool in pools]
        counts = np.bincount(np.concatenate(draws), minlength=len(numbers)).tolist()
        base = risk = total = 0
        for chronological, ranked in pairs:
            fifo = [r for r in chronological for _ in range(counts[r[0]])]
            priority = iter(hit for site, missing, hit in ranked if not missing for _ in range(counts[site]))
            total += sum(row[2] for row in fifo)
            for _, fixed, hit in fifo[:math.ceil(len(fifo) / 5)]:
                base += hit
                risk += hit if fixed else next(priority)
        if total:
            deltas.append((risk - base) / total)
    return np.percentile(deltas, [2.5, 97.5]).round(8).tolist() if deltas else None


def verify():
    report = json.loads((DOC / "results.json").read_bytes())
    check(report["protocol"] == digest(DOC / "protocol.md") and report["cohort"] == digest(DOC / "cohort.json"),
          "Changed protocol/cohort")
    plan = json.loads((DOC / "cohort.json").read_bytes())
    for file, fingerprint in report["source"].items():
        check(digest(Path(__file__).with_name(file)) == fingerprint, "Changed source " + file)
    seen, subjects = set(), set()
    for name, result in report["windows"].items():
        path = HOME / "probabilities" / (name + ".csv")
        check(digest(path) == report["scoring"]["tables"][name], "Score mismatch")
        with path.open(encoding="utf-8", newline="") as fh:
            rows = list(csv.DictReader(fh))
        events = {r["event"] for r in rows}
        ids = {r["entity_id"] for r in rows}
        check(len(events) == len(rows) and not events & seen and not ids & subjects, "Reused event or subject")
        seen.update(events)
        subjects.update(ids)
        blocks = recount(rows, result)
        if name == "q1":
            verify_q1(rows, plan)
            check(repeat_ci(blocks) == result["bootstrap"]["intervals"]["delta"], "Bootstrap mismatch")
        print(name, len(rows), "verified")
    print(len(seen), "events and", len(subjects), "subjects across five disjoint windows")


if __name__ == "__main__":
    verify()
