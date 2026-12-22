"""Only the local page contains redacted excerpts, exclusively from the development cohort."""
import json
from pathlib import Path

import numpy as np

from scripts.review_eval.blind import HIDDEN
from . import evidence as e, fit
from .policy import r, require


def examples(frame, evidence, detail):
    require(e.s.fingerprint(frame.event) == e.s.c.load(e.DOC/"rules.json")["dev_events"],
            "Examples may only use development records")
    high = frame.risk_level.to_numpy() == 3
    raw, prefix, whole, final = [detail["pred"][k] == 3 for k in ("original", "prefix", "full", "fusion")]
    long = np.isfinite(evidence[:, 3])
    groups = {
        "恢复全文后纠正": high & ~raw & ~prefix & whole & final,
        "分段补读后纠正": high & ~raw & ~whole & final,
        "仍然判低": high & ~raw & ~final,
        "新增判低": high & raw & ~final,
        "新增误报": ~high & ~raw & final,
        "消除误报": ~high & raw & ~final,
    }
    chosen = {}
    for label, mask in groups.items():
        eligible = sorted(np.flatnonzero(mask & long), key=lambda i: r.tie(frame.event.iat[i]))
        for i in eligible[:4]:
            chosen[frame.event.iat[i]] = (i, label)
    source = e.s.c.load(e.s.c.REFERENCE / "cohort.json")["month_hashes"]
    documents = {}
    for name, digest in source.items():
        if not name.startswith("chi_"):
            continue
        path = e.s.rc.OLD / "source/raw" / name
        require(e.s.c.sha(path) == digest, "Source document changed")
        for row in e.s.c.load(path):
            key = "CHI_" + row["inspection_id"]
            if key in chosen:
                require(key not in documents, "Duplicate document")
                clean, _ = e.restore(row["violations"].strip(), True)
                documents[key] = e.redact(clean)
    records = []
    for key, (i, label) in chosen.items():
        text = documents[key]
        n, a, b = map(int, evidence[i, 8:])
        require(len(text) > 900 and n and 0 <= a < b <= len(text), "Excerpt offset mismatch")
        # Preserve original offsets if identifiers were redacted in the middle of a segment.
        safe = HIDDEN.sub(lambda m: "·" * len(m[0]), text)
        records.append(dict(label=label, length=len(text), left=safe[770:900], right=safe[900:1200],
                            best=safe[a:b], start=a+1, end=b, additional=n, reference=int(frame.risk_level.iat[i]),
                            grades=[int(detail["pred"][k][i]) for k in ("original", "prefix", "full", "fusion")]))
    return records


def render(data, examples):
    here = Path(__file__).parent
    css = (here.parent / "review_eval/report.css").read_text(encoding="utf-8")
    page = (here / "dashboard.html").read_text(encoding="utf-8")
    body = dict(history={"all": data["retrospective"], **data["windows"]}, examples=examples)
    payload = json.dumps(body, allow_nan=False, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    require(page.count("{{DATA}}") == 1, "Invalid template")
    e.PRIVATE.mkdir(parents=True, exist_ok=True)
    (e.PRIVATE / "index.html").write_text(page.replace("{{STYLE}}", css).replace("{{DATA}}", payload),
                                          encoding="utf-8")
