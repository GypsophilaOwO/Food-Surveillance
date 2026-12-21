"""Render a static, network-free dashboard with aggregate fields only."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/review-priority-v2.5"
PAGE = ROOT / "frontend/public/review-priority-v2.5.html"
GROUP_KEY = re.compile(r"(?:[a-zA-Z_]{1,42}|\d{4}-\d{2})")
WINDOWS = ("q1", "recent", "historical", "third", "fourth")
FIELDS = ("selected", "hits", "missed", "coverage", "precision", "gained", "lost",
          "delta", "missing_selected", "missing_missed_high")
METHODS = ("fifo", "ft_risk", "ft_entropy", "stack_risk", "stack_entropy", "compat_risk", "compat_entropy")


def project(data):
    def number(value):
        if value is not None and type(value) not in (int, float):
            raise ValueError("Expected numeric aggregate")
        return value

    def key(value):
        if not GROUP_KEY.fullmatch(value):
            raise ValueError("Unexpected group")
        return value

    def counts(row, fields):
        return {field: number(row[field]) for field in fields}

    out = counts(data, ("rows", "highest", "missing", "text_changed"))
    for version in ("raw", "masked"):
        out[version] = {k: {name: counts(data[version][k][name], FIELDS) for name in METHODS}
                        for k in ("5", "10", "20", "30", "50")}
    interval = data["bootstrap"]["intervals"]["delta"]
    out["bootstrap"] = {"intervals": {"delta": None if interval is None else list(map(number, interval))}}
    out["groups"] = {category: {
        key(k): {name: counts(stats[name], ("rows", "highest", "hits", "missed")) for name in ("fifo", "stack_risk")}
        for k, stats in data["groups"][category].items()} for category in ("city", "month", "facility")}
    out["examples"] = [{**{k: key(example[k]) for k in ("reason", "facility", "city")}, "p3": number(example["p3"])}
                       for example in data["examples"]]
    return out


def render():
    windows = json.loads((DOC / "results.json").read_bytes())["windows"]
    payload = {name: project(windows[name]) for name in WINDOWS}
    template = Path(__file__).with_name("dashboard.html").read_text(encoding="utf-8")
    return template.replace("__SNAPSHOT__", json.dumps(payload, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    PAGE.write_text(render(), encoding="utf-8", newline="\n")
