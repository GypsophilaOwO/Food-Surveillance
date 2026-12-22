"""Recount confusion cells and primary queue outcomes independently of the fusion and scheduler code."""
from collections import defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/review-fusion-v2.6"
RAW = ROOT / "dl_service/data/raw"


def check(ok, what):
    if not ok:
        raise ValueError(what)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def totals():
    data, settings = read(DOC / "results.json"), read(DOC / "rules.json")
    evidence = settings["evidence"]
    check(data["kind"] == "historical_only" and data["development"] == settings["dev"] == "third"
          and digest(DOC / "rules.json") == data["rules"]
          and digest(Path(__file__).with_name("evaluate.py")) == data["evaluator"]
          and digest(Path(__file__).with_name("evidence.py")) == evidence["source"]
          and all(digest(Path(__file__).with_name(name)) == value for name, value in settings["source"].items())
          and digest(ROOT / "docs/review-evaluation-v2.6/history.json") == evidence["history"]
          and digest(ROOT / "docs/review-evaluation-v2.6/lock.json") == evidence["plan"], "Different method")
    check(set(data["windows"]) == set(evidence["arrays"]) == {"q1", "third", "recent", "historical", "fourth"},
          "Window set changed")
    for report in [*data["windows"].values(), data["retrospective"]]:
        comp = report["comparison"]
        base = comp["original"]
        for v in comp.values():
            c, ref = v["classification"], base["classification"]
            m = c["confusion"]
            check(sum(map(sum, m)) == c["scored"] and sum(m[3]) == c["scored_high"]
                  and sum(m[3][:3]) == c["under"] == ref["under"] - c["rescued"] + c["newly_low"]
                  and sum(row[3] for row in m[:3]) == c["false_high"]
                  == ref["false_high"] + c["false_added"] - c["false_removed"], "Classification mismatch")
            for mode in ("monthly", "daily"):
                k = v[mode]
                check(k["hits"] + k["missed"] == k["highest"]
                      and k["selected"] == base["monthly"]["selected"]
                      and k["hits"] == base[mode]["hits"] + k["gained"] - k["lost"], "Review count mismatch")
        for field in ("p95", "maximum", "missing_selected"):
            check(comp["same_day"]["daily"][field] == base["daily"][field], "Different waiting distribution")
    for key, combined in data["retrospective"]["comparison"].items():
        for category, field in (("classification", "under"), ("classification", "scored"),
                                ("classification", "false_high"), ("monthly", "hits"), ("daily", "hits")):
            check(combined[category][field] == sum(window["comparison"][key][category][field]
                  for name, window in data["windows"].items() if name != "third"), "Calibration included")
    return data, settings


def recount(name, settings, expected):
    import numpy as np
    csv_file = RAW / "review-priority-v2.5/probabilities" / (name + ".csv")
    array_file = RAW / "review-fusion-v2.6" / (name + ".npy")
    checks = settings["evidence"]
    check(digest(csv_file) == checks["scores"][name] and digest(array_file) == checks["arrays"][name],
          "Changed inputs")
    table = [[0]*4 for _ in range(4)]
    groups = defaultdict(list)
    with csv_file.open(encoding="utf-8", newline="") as stream:
        for row, extra in zip(csv.DictReader(stream), np.load(array_file, allow_pickle=False), strict=True):
            tie = sha256(("250:" + row["event"]).encode()).digest()
            true = int(row["risk_level"])
            score = None
            if row["missing"] == "False":
                rule = settings["rules"][row["route"]]
                def vector(k):
                    return [float(row["masked_" + k + "_" + str(i)]) for i in range(4)]
                a, b, c = map(vector, ("stack", "ft", "compat"))
                u, v = rule["specialist"], rule["ft"]
                prob = [(1-u-v)*x + v*y + u*z for x, y, z in zip(a, b, c)]
                if extra[8] and extra[4:8].argmax() == 3 and extra[7] > prob[3]:
                    prob = [(1-rule["passage"])*x + rule["passage"]*z for x, z in zip(prob, extra[4:8])]
                votes = {p.index(max(p)) == 3 for p in ([a, b, c] if u else [a, b])}
                if len(votes) > 1 and rule["odds"] > 1:
                    prob[3] *= rule["odds"]
                    prob = [v / sum(prob) for v in prob]
                table[true][prob.index(max(prob))] += 1
                score = round(float(a[3] + rule["rank"]*(prob[3]-a[3])), 6)
            groups[row["city"], row["day"][:7]].append((row["day"], tie, score, true))
    hits = slots = 0
    for group in groups.values():
        rows = sorted(group)
        ranked = iter(sorted((v for v in rows if v[2] is not None), key=lambda v: -v[2]))
        for item in rows[:(len(rows)+4)//5]:
            winner = item if item[2] is None else next(ranked)
            hits += int(winner[3] == 3)
            slots += 1
    check(expected["classification"]["confusion"] == table and expected["monthly"]["hits"] == hits
          and expected["monthly"]["selected"] == slots, "Independent result mismatch: " + name)
    print(name, "verified", hits, "hits in", slots, "slots")


if __name__ == "__main__":
    import sys
    check(sys.argv[1:] in ([], ["--scores"]), "Expected only --scores or no arguments")
    result, policy = totals()
    if "--scores" in sys.argv:
        for key, window in result["windows"].items():
            recount(key, policy, window["comparison"]["fusion"])
    print("Aggregate checks passed")
