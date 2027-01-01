"""Offline evaluation of the results actually sent to a package photo client.

Arguments are a JSONL reference manifest and an ID-keyed JSON object. Each
reference has a unique id, sha256 and either a food code or boxes (lists of
normalized xyxy boxes for ingredients, nutrition and warnings respectively).
Each result contains code, vision (= API data.packageVision) and optional ms.
Never match by array position or filter out failures. Print only aggregates.
"""

import argparse
import json
import math
from collections import Counter
from pathlib import Path

MODEL = Path(__file__).resolve().parents[1] / "dl_service/package_vision/models"
CATEGORIES = json.loads((MODEL / "classes.json").read_text("utf8"))["food"]
FIELDS = ("ingredients", "nutrition", "warning")


def inside(point, boxes, pad=1/56):
    if not point:
        return False
    x, y = point["x"], point["y"]
    if not (0 <= x <= 1 and 0 <= y <= 1):
        raise ValueError("Marker outside the image")
    return any(left-pad <= x <= right+pad and top-pad <= y <= bottom+pad
               for left, top, right, bottom in boxes)


def report(refs, results):
    ids = {r["id"] for r in refs}
    if not ids or len(ids) != len(refs) or len({r["sha256"] for r in refs}) != len(refs):
        raise ValueError("Empty or repeated reference")
    if set(results) - ids:
        raise ValueError("Unexpected result")
    overall = Counter(total=len(refs), received=0, missing=0, front=0, labeled=0, correct=0)
    markers = {k: Counter(positive=0, hit=0, outside=0, unannotated=0, extra=0) for k in FIELDS}
    durations = []
    for r in refs:
        result = results.get(r["id"]) or {}
        vision = (result.get("vision") if result.get("code") == 200 else None) or {}
        overall["received" if vision else "missing"] += 1
        if "ms" in result:
            durations.append(result["ms"])
        if "food" in r:
            overall["front"] += 1
            name = vision.get("category") if vision.get("view") == "front" else None
            overall["labeled"] += bool(name)
            overall["correct"] += name == CATEGORIES[r["food"]]
            continue
        points = {p["kind"]: p for p in vision.get("markers", [])}
        for kind, boxes in zip(FIELDS, r["boxes"], strict=True):
            count = markers[kind]
            if not boxes:
                count["unannotated"] += 1
                count["extra"] += kind in points
                continue
            count["positive"] += 1
            match = inside(points.get(kind), boxes)
            count["hit"] += match
            count["outside"] += kind in points and not match
            if kind == "warning" and not match and inside(points.get("zoom"), boxes):
                count["zoomOnly"] += 1
    if durations:
        durations.sort()
        for p in (50, 95, 100):
            overall[f"p{p}ms"] = durations[math.ceil(len(durations) * p / 100) - 1]
    return {"overall": dict(overall), "markers": {k: dict(v) for k, v in markers.items()}}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("references", type=Path)
    cli.add_argument("results", type=Path)
    args = cli.parse_args()
    rows = [json.loads(line) for line in args.references.read_text("utf8").splitlines() if line.strip()]
    print(json.dumps(report(rows, json.loads(args.results.read_text("utf8"))), indent=2))
