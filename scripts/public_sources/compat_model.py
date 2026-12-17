"""Offline, source-bound dispatch for verified inspection archives. Never train here."""
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd

from . import evaluate_inspections as ev, repair_cohort as rc, repair_model as branch
from .inspection_cohort import DL, check, load, sha
from inspection_evidence import missing_description, review_reason

DOC = rc.c.ROOT / "docs/inspection-compat-v2.3.1"
HOME = rc.BASE / "inspection-compat-v2.3.1"
INPUTS = ev.CAT + ev.NUM + ["violation_text"]
KEYS = ["entity_id", "day", "event"]
FIRST_RAW, END = "2024-01-01", "2026-12-01"


def legacy(frame):
    """Keep the original CSV record number even if a caller later shuffles the batch."""
    check(frame.index.equals(pd.RangeIndex(len(frame))), "Expected the entire historical file in order")
    snapshot = rc.c.old_frame()
    check(frame[INPUTS + ["entity_id"]].equals(snapshot[INPUTS + ["entity_id"]]), "Modified legacy inputs")
    out = frame[INPUTS].copy()
    out.index = "CSV:" + (frame.index + 2).astype(str)
    out["route"] = "FT_ARCHIVE"
    out["raw"] = out.violation_text
    return out


def chicago_raw(frame, folder, hashes):
    """Recover text by event, never by fuzzy matching, text length or a caller's 'complete' flag."""
    found = {}
    for month, part in frame.groupby(frame.day.str[:7]):
        check(bool(re.fullmatch(r"\d{4}-\d\d", month)), "Invalid source month")
        name = f"chi_{month}.json"
        data = (folder / name).read_bytes()
        check(rc.fetch.digest(data) == hashes[name], "Unverified Chicago response")
        wanted = set(part.event)
        for row in json.loads(data):
            event = "CHI_" + row["inspection_id"]
            if event not in wanted:
                continue
            check(event not in found, "Ambiguous inspection ID")
            # Only source fields available to the classifier. Do not read the result.
            text = row.get("violations", "")
            projection = re.sub(r"\b\d+-\d+-\d+\b", "", text)[:900] if text.strip() else rc.c.EMPTY
            found[event] = (rc.site("chi", row), row["inspection_date"][:10],
                            rc.c.map_facility_category(row.get("facility_type")),
                            rc.c.map_inspection_type(row.get("inspection_type")),
                            {"Risk 1 (High)": 1., "Risk 3 (Low)": 3.}.get(row.get("risk"), 2.),
                            projection, text.strip())
    for r in frame.itertuples():
        check(r.event in found and found[r.event][:-1] == (
            r.entity_id, r.day, r.facility_category, r.inspection_category, r.baseline_risk_tier, r.violation_text),
            "Inconsistent source reference or cleaning projection")
    return [found[e][-1] for e in frame.event]


def official(locked, folder, hashes):
    """Consume a cohort after its hash check. Drop labels, outcomes, scores, full_text and cohort metadata."""
    df = locked[KEYS + INPUTS].copy()
    check(not df[KEYS].isna().any().any() and df.event.is_unique, "Missing/duplicate reference")
    dates = pd.to_datetime(df.day, format="%Y-%m-%d", errors="coerce")
    check(dates.dt.strftime("%Y-%m-%d").eq(df.day).all() and df.day.lt(END).all(), "Unsupported date")
    check(df.city.isin(ev.CITIES).all() and df.days_since_last.gt(0).all(), "Unsupported city/history")
    chi = df.city.eq("CHICAGO")
    nyc = df[~chi]
    check(nyc.entity_id.str.fullmatch(r"NYC_\d+").all() and
          nyc.event.eq(nyc.entity_id + "_" + nyc.day).all(), "Inconsistent NYC key")
    df["raw"] = df.violation_text
    if chi.any():
        df.loc[chi, "raw"] = chicago_raw(df[chi], folder, hashes)
    df["route"] = np.select([~chi, df.day.ge(FIRST_RAW)], ["FT_NYC", "XGB_RAW"], default="FT_HISTORICAL")
    return df.set_index("event")[INPUTS + ["route", "raw"]]


def catalog(archive, *sources):
    table = pd.concat([archive, *sources], verify_integrity=True)
    check(set(table.columns) == set(INPUTS + ["raw", "route"]), "Unexpected predictor fields")
    check(np.isfinite(table[ev.NUM].to_numpy()).all() and not table.isna().any().any(), "Missing inputs")
    return table


class Predictor:
    def __init__(self):
        from semantic_encoder import BilingualSemanticEncoder
        self.xgb, self.lock = branch.frozen_model(rc.HOME)
        self.ft, self.encoder = ev.Classifier(), BilingualSemanticEncoder()
        check(self.encoder.loaded, "Missing MiniLM")
        if self.encoder.backend == "onnx_int8_cpu":
            check(sha(DL / "artifacts/pretrained_minilm/onnx/model_quint8_avx2.onnx") ==
                  "98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f", "ONNX mismatch")

    def _ft(self, df):
        vec = self.encoder.encode(df.violation_text.tolist()).astype("float16").astype("float32")
        check((np.linalg.norm(vec, axis=1) > .9).all(), "Missing embedding")
        return self.ft.predict(df[INPUTS], vec, confidence=True)

    def _xgb(self, df, *, compact=False):
        check(df.city.eq("CHICAGO").all(), "Wrong city for Chicago branch")
        x = df[branch.FEATURES].copy()
        if not compact:
            x["violation_text"] = df.raw
        return branch.predict(self.xgb, self.lock, x)

    def _score(self, table, keys, *, controls=False):
        # Join once by immutable source key. Use positional indices for repeated and mixed requests.
        frame = table.reindex(keys).reset_index(drop=True)
        ok = frame.route.notna()
        modern = frame.route.eq("XGB_RAW")
        chi = frame.city.eq("CHICAGO")
        check((~modern | chi).all() and frame.route[ok].isin(
            ["FT_ARCHIVE", "FT_HISTORICAL", "FT_NYC", "XGB_RAW"]).all(), "Invalid routing")
        ft = ok if controls else ok & ~modern
        xgb = chi if controls else modern
        out = pd.DataFrame({"route": frame.route.fillna("UNVERIFIED"), "predicted": np.nan, "confidence": np.nan})
        if ft.any():
            out.loc[ft, ["predicted", "confidence"]] = np.column_stack(self._ft(frame[ft]))
        if controls:
            check(ok.all(), "Unverified record in evaluation")
            out["baseline"] = out["direct"] = out["compact"] = out.predicted.astype(int)
        if xgb.any():
            x = pd.DataFrame(np.column_stack(self._xgb(frame[xgb])), index=frame.index[xgb])
            out.loc[modern, ["predicted", "confidence"]] = x.loc[modern[xgb]].to_numpy()
            if controls:
                out.loc[chi, "direct"] = x[0].astype(int)
                out.loc[chi, "compact"] = self._xgb(frame[chi], compact=True)[0]
        check(out.predicted.notna().equals(ok) and out.confidence[ok].between(0, 1).all(), "Invalid output")
        out["missing"] = [missing_description(t) if known else False for t, known in zip(frame.raw, ok)]
        return out

    def compare(self, table, keys):
        """Research only, forced grades including missing descriptions, with both fixed controls."""
        out = self._score(table, keys, controls=True)
        out["predicted"] = out.predicted.astype(int)
        return out

    def predict(self, table, keys):
        """User-facing output, without forced grades for absent evidence or unknown keys."""
        return present(self._score(table, keys), self.lock["review_confidence"])


def present(scored, floor, native=None, cities=None):
    """Optional official outcomes can only raise review flags, never change a predicted grade."""
    out = scored[["route", "predicted", "confidence"]].copy()
    blocked = out.route.eq("UNVERIFIED")
    check((native is None) == (cities is None), "Incomplete review fields")
    if native is None:
        native, cities = [None] * len(out), [None] * len(out)
    reasons = []
    for r, result, city in zip(scored.itertuples(), native, cities, strict=True):
        if r.route == "UNVERIFIED":
            reasons.append("UNVERIFIED_SOURCE")
            continue
        flags = review_reason("" if r.missing else "present", r.confidence, floor,
                              result if city == "CHICAGO" else None)
        if city == "NYC" and result is not None and float(result) >= 28 and r.predicted < 3:
            flags.append("SOURCE_SCORE_CONFLICT")
        reasons.append("|".join(flags))
    out["review"] = reasons
    out["status"] = np.select([blocked, scored.missing, out.review.ne("")],
                              ["UNVERIFIED", "MISSING_DESCRIPTION", "REVIEW"], default="REFERENCE_ONLY")
    out.loc[blocked | scored.missing, ["predicted", "confidence"]] = np.nan
    out["predicted"] = out.predicted.astype("Int64")
    return out


def policy():
    return dict(version="2.3.1-compat.1", protocol=sha(DOC / "protocol.md"), router=sha(Path(__file__)),
                ft=sha(rc.c.MODEL), xgboost=sha(rc.HOME / "chicago.ubj"), branch_lock=sha(rc.DOC / "model.json"),
                encoder=sha(DL / "semantic_encoder.py"), classifier=sha(Path(ev.__file__)),
                evidence=sha(DL / "inspection_evidence.py"), first_raw=FIRST_RAW, end_exclusive=END)
