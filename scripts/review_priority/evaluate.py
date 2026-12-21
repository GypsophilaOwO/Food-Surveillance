"""Recompute fixed-budget results from SHA-256 verified, private score tables."""
import argparse
import json
from pathlib import Path

import pandas as pd

from .cohort import HOME, DOC, PROTOCOL, REPLAYS, check, load, sha, cm
from .ranking import BUDGETS, MAIN, evaluate


def run(replay_only=False):
    root = HOME / ("replay" if replay_only else "probabilities")
    meta = load(root / "models.json")
    check(meta["protocol"] == sha(DOC / "protocol.md") == PROTOCOL, "Wrong protocol")
    check(meta["compat"] == load(cm.DOC / "policy.json"), "Unexpected branch")
    expected = load(cm.DOC / "results.json")
    names = REPLAYS if replay_only else ("q1", *REPLAYS)
    check(set(meta["tables"]) == set(names), "Wrong windows")
    cohort = load(DOC / "cohort.json")
    if not replay_only:
        check(cohort == load(HOME / "cohort.json"), "Snapshot mismatch")
    results = {}
    for key in names:
        path = root / (key + ".csv")
        check(meta["tables"][key] == sha(path), "Score table drift")
        frame = pd.read_csv(path, float_precision="round_trip")
        if key == "q1":
            check(len(frame) == cohort["rows"] and frame.entity_id.nunique() == cohort["subjects"], "Q1 counts")
        else:
            prior = expected[key]["compatible"]["overall"]
            check(len(frame) == prior["rows"] and frame.risk_level.eq(3).sum() == prior["highest_count"],
                  "Replay counts")
        result = evaluate(frame)
        main = result["raw"]["20"]
        print(key, result["rows"], result["highest"], main["fifo"]["hits"], main[MAIN]["hits"],
              main[MAIN]["selected"], result["bootstrap"]["intervals"]["delta"], flush=True)
        results[key] = result
    files = ["cohort.py", "models.py", "ranking.py", "evaluate.py"]
    output = dict(protocol=PROTOCOL, cohort=None if replay_only else sha(DOC / "cohort.json"),
                  source={file: sha(Path(__file__).with_name(file)) for file in files},
                  scoring=meta, budgets=BUDGETS, primary="recent" if replay_only else "q1", windows=results)
    (root / "results.json").write_text(json.dumps(output, indent=2, allow_nan=False) + "\n",
                                        encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--replay-only", action="store_true")
    run(**vars(parser.parse_args()))
