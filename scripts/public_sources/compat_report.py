"""Build a self-contained comparison from aggregate scores. No row-level data in this file."""
import json
from pathlib import Path

from .compat_verify import DOC, HOME, check, load

REPORT = "inspection-compat-v2.3.1.html"


def render():
    result = load(DOC / "results.json")
    data = {}
    for window in ["recent", "historical", "original", "third", "fourth"]:
        d = result[window]
        view = {name: {k: stats for k, stats in d[name].items() if k in ["overall", "cities", "months"]}
                for name in ["ft", "direct", "compatible"]}
        view["intervals"] = {"all": d["pair_ft"]["delta_ci"], "CHICAGO": d["pair_chicago_ft"]["delta_ci"]}
        view["intervals"].update({month: value["delta_ci"] for month, value in d.get("pair_months", {}).items()})
        if window in ("recent", "historical"):
            view["review"] = {k: d["review"][k] for k in ["combined", "missing", "missed_without_model_alert"]}
        data[window] = view
    template = Path(__file__).with_name("compat_report.html").read_text(encoding="utf-8")
    check(template.count("__SNAPSHOT__") == 1, "No unique insertion point")
    raw = json.dumps(data, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    return template.replace("__SNAPSHOT__", raw)


if __name__ == "__main__":
    HOME.mkdir(exist_ok=True, parents=True)
    (HOME / REPORT).write_text(render(), encoding="utf-8", newline="\n")
    print(HOME / REPORT)
