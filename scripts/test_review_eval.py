"""Deterministic fixtures only. Never access a live service or a prospective source."""
from collections import Counter
from copy import deepcopy
from datetime import date
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd

from scripts.review_eval import blind, diagnosis as d, independent as ind, sources as s, verify


def example():
    frame = pd.DataFrame(dict(event=list("abcdefghij"), entity_id=[f"CHI_{i+1}.0" for i in range(10)],
                              day=pd.date_range("2026-01-01", periods=10).strftime("%Y-%m-%d"),
                              city="CHICAGO", facility_category="other", route="XGB_RAW",
                              risk_level=[3, 3, 3, 3, 0, 0, 0, 0, 0, 0], changed=False,
                              missing=[True] + [False]*9))
    for model in d.METHODS:
        p = np.array([np.nan, .90, .65, .10, .05, .04, .03, .02, .01, 0])
        if model != "stack":
            p[1:3] = [.03, .95]
        for variant in ("raw", "masked"):
            for i, column in enumerate([1-p, 0*p, 0*p, p]):
                frame[f"{variant}_{model}_{i}"] = column
    flags = dict(missing=frame.missing.to_numpy(), no_history=np.zeros(10, bool))
    return frame, flags


class DiagnosisTests(unittest.TestCase):
    def test_model_error_and_queue_error_are_distinct(self):
        df, flags = example()
        out, masks = d.evaluate(df, flags, 30)
        self.assertEqual(out["summary"]["missed"], 2)
        self.assertEqual(out["summary"]["missed_at_top"], 1)
        self.assertEqual(out["summary"]["missed_and_low"], 1)
        self.assertEqual(out["summary"]["reasons"], dict(no_evidence=0, other_queue=1, all_queues=1))
        self.assertEqual(out["summary"]["lost"], 1)
        self.assertEqual(out["summary"]["gained"], 1)
        self.assertTrue(masks["displaced"][1])
        self.assertEqual({v["missing_selected"] for v in out["queues"].values()}, {1})
        self.assertEqual(out, d.evaluate(df, flags, 30)[0])

    def test_only_score_order_enters_budget_and_duplicate_ft_is_removed(self):
        orders = dict(stack=np.array([0, 1]), ft=np.array([1, 0]), compat=np.array([1, 0]))
        self.assertEqual(d.rank(orders, True)[0], 0)
        self.assertEqual(d.rank(orders, False)[0], 1)
        df, flags = example()
        with self.assertRaises(ValueError):
            d.plan(df, {k: df.raw_ft_3.to_numpy() for k in d.METHODS},
                   flags["missing"], np.ones(10, bool))
        df["risk_level"] = 0
        out = d.evaluate(df, flags, 10)[0]
        self.assertIsNone(out["summary"]["coverage"])
        self.assertIsNone(out["bootstrap"]["interval"])
        self.assertEqual(ind.decision(out)["outcome"], "insufficient")

    def test_no_late_arrival_can_change_first_slot(self):
        values = {k: np.array([.1, .2, .3, .4, .5, .6]) for k in d.METHODS}
        dates = np.arange(6)
        schedule = d.daily([(np.arange(6), False)], dates, values, np.zeros(6, bool))
        for mask, waits in schedule.values():
            self.assertEqual(np.flatnonzero(mask).tolist(), [0, 5])
            self.assertEqual(waits, {0: 0, 5: 0})

    def test_independent_recount_detects_a_changed_rank(self):
        frame, flags = example()
        result = d.evaluate(frame, flags, 3)[0]
        rows = frame.astype(str).to_dict("records")
        verify.recount(rows, result)
        rows[3]["raw_stack_3"] = ".99"
        with self.assertRaises(ValueError):
            verify.recount(rows, result)

    def test_retrospective_report_and_lock_match_without_private_snapshots(self):
        verify.verify()
        report = s.c.load(verify.DOC / "history.json")
        for field in ("entity_id", "event", "violation_text", "dba", "raw", "scores", "answers"):
            self.assertNotIn('"' + field + '":', json.dumps(report))
        with self.assertRaises(ValueError):
            broken = report["windows"]["q1"]["summary"]
            broken["missed"] += 1
            verify.verify_counts(broken)

    def test_reject_bad_routes_missing_scores_and_duplicates(self):
        for col, i, value in [("route", 0, "FT_NYC"), ("raw_stack_0", 0, .9),
                              ("masked_ft_3", 5, -1.), ("risk_level", 1, 5), ("event", 0, "b")]:
            frame, flags = example()
            frame.loc[i, col] = value
            with self.subTest(col=col), self.assertRaises(ValueError):
                d.evaluate(frame, flags, 3)

    def test_quality_on_actual_projection_and_overlap(self):
        data = pd.DataFrame(dict(city="CHICAGO", facility_category="other", route="XGB_RAW",
                                 prev_inspections=[0, 1, 1, 0, 1], days_since_last=1,
                                 raw=["", "SINK  DIRTY", "sink dirty ", "a"*901, "SINK DIRTY. FAIL"]))
        data["violation_text"] = data.raw.str[:900]
        data.loc[0, "violation_text"] = s.c.EMPTY
        data.loc[2, "violation_text"] += " "
        scores = data.copy()
        scores["event"] = list("abcde")
        data.index = scores.event
        scores["changed"] = [False]*4 + [True]
        scores["missing"] = [True] + [False]*4
        flags, masked = d.quality(scores, data, s.models.texts)
        self.assertEqual({k: int(v.sum()) for k, v in flags.items()},
                         dict(missing=1, truncated=1, repeated=2, outcome_cue=1, no_history=2))
        self.assertNotIn("FAIL", masked.raw.iat[4])
        data.loc["b", "violation_text"] = "different"
        with self.assertRaisesRegex(ValueError, "projection"):
            d.quality(scores, data, s.models.texts)


class Fixture:
    """Mimic already downloaded city responses and their separate historical queries."""
    def __init__(self, root):
        self.raw = root / "raw"
        self.raw.mkdir()
        self.index = root / "manifest.json"
        self.files, self.used, self.rows = {}, set(), {}
        self.stamp = "2027-05-01T00:01:00+00:00"
        for i, month in enumerate(s.MONTHS):
            nyc = dict(camis="12345678", inspection_date=month+"-01", score="29",
                       violation_description="SINK DIRTY")
            chi = dict(license_="49", inspection_id=str(i+1), inspection_date=month+"-02",
                       violations="7-42-090 SINK DIRTY", results="Fail")
            self.rows["nyc_"+month+".json"] = [nyc, {**nyc, "score": "7"}, {**nyc, "camis": "87654321"}]
            self.rows["chi_"+month+".json"] = [chi, {**chi, "license_": "0", "inspection_id": str(i+10)}]
            self.rows.setdefault("nyc_0000.json", []).append(nyc.copy())
            self.rows.setdefault("chi_0000.json", []).append({**chi, "chars": "10"})

    def get(self, name, url, params):
        self.used.add(name)
        data = json.dumps(self.rows[name]).encode()
        (self.raw / name).write_bytes(data)
        self.files[name] = dict(fetched_utc=self.stamp, sha256=s.rc.fetch.digest(data))
        self.index.write_bytes(s.encoded(self.files))
        return data


class IndependentTests(unittest.TestCase):
    def test_sealed_before_capture_or_read(self):
        with patch.object(ind, "today", return_value=date(2027, 4, 30)), patch.object(s, "load_history") as loader:
            for capture in (True, False):
                with self.assertRaisesRegex(ValueError, "sealed"):
                    ind.run(capture=capture)
            loader.assert_not_called()
        s.check_window(date(2027, 5, 1))
        with self.assertRaises(ValueError):
            s.check_window(date(2027, 5, 1), s.MONTHS[::-1])

    def test_capture_is_subject_disjoint_and_history_strict(self):
        self.assertEqual(s.canonical("CHI_049.0"), "CHI_49")
        with TemporaryDirectory() as folder:
            f = Fixture(Path(folder))
            frame, table, meta = s.assemble(f, {"NYC_87654321"}, set())
            self.assertEqual((meta["rows"], meta["subjects"]), (6, 2))
            self.assertEqual(meta["flow"]["nyc"]["excluded"], 3)
            self.assertEqual(meta["flow"]["chi"]["invalid"], 3)
            self.assertEqual(frame.prev_inspections.tolist(), [0, 1, 2]*2)
            self.assertTrue(frame.risk_level.eq(3).all())
            self.assertTrue(table.index.equals(pd.Index(frame.event)))
            self.assertTrue(table.loc["CHI_1", "raw"].startswith("7-42-090"))
            self.assertNotIn("7-42-090", table.loc["CHI_1", "violation_text"])
            self.assertFalse(set(table) & {"native", "score", "risk_level", "critical", "event", "entity_id"})
            for subjects, known in [({"CHI_49"}, set()), ({"NYC_87654321"}, {"CHI_1"})]:
                with self.assertRaises(ValueError):
                    s.assemble(f, subjects, known)

    def test_wrong_month_changed_reference_or_early_cache_aborts(self):
        for variant in ("late", "reference", "empty", "extra", "premature", "duplicate"):
            with self.subTest(variant=variant), TemporaryDirectory() as folder:
                f = Fixture(Path(folder))
                if variant == "late":
                    f.rows["nyc_2027-01.json"][0]["inspection_date"] = "2027-02-01"
                if variant == "reference":
                    f.rows["chi_0000.json"][0]["results"] = "Pass"
                if variant == "empty":
                    f.rows["nyc_2027-02.json"] = []
                if variant == "extra":
                    f.files["unexpected"] = {}
                if variant == "premature":
                    f.stamp = "2027-04-30T23:59:59+00:00"
                if variant == "duplicate":
                    f.rows["chi_2027-01.json"] *= 2
                with self.assertRaises(ValueError):
                    s.assemble(f, {"NYC_87654321"}, set())

    def test_frozen_plan_cannot_be_overwritten_or_sealed_late(self):
        with TemporaryDirectory() as folder, patch.object(ind, "LOCK", Path(folder)/"plan.json"), \
                patch.object(s, "HOLDOUT", Path(folder)/"unseen"), patch.object(s, "protocol_lock", side_effect=dict):
            with patch.object(ind, "today", return_value=date(2027, 1, 1)), self.assertRaises(ValueError):
                ind.verify_plan({}, seal=True)
            with patch.object(ind, "today", return_value=date(2026, 12, 31)):
                digest = ind.verify_plan({"value": 1}, seal=True)
                with self.assertRaises(ValueError):
                    ind.verify_plan({"value": 2}, seal=True)
                with self.assertRaises(ValueError):
                    s.freeze(ind.LOCK, {"value": 2})
                self.assertEqual(digest, ind.verify_plan({"value": 1}))

    def test_end_to_end_locked_cohort_separate_from_evaluation(self):
        with TemporaryDirectory() as folder:
            home = Path(folder)
            f = Fixture(home)
            with patch.object(s, "HOLDOUT", home), patch.object(ind, "LOCK", home/"lock.json"), \
                    patch.object(ind, "today", return_value=s.OPEN), \
                    patch.object(s, "load_history", return_value=(None, None, ({"NYC_87654321"}, set(), {}))), \
                    patch.object(s.models, "verified_artifacts", return_value={}), \
                    patch.object(s.cm.branch, "frozen_model"), patch.object(s, "protocol_lock", return_value={"scoring": {}}), \
                    patch.object(s.rc.fetch, "Snapshot", return_value=f) as snapshot, \
                    patch.object(ind, "score", return_value={"decision": {"outcome": "insufficient"}}) as scoring:
                s.freeze(ind.LOCK, {"scoring": {}})
                with self.assertRaises(ValueError):
                    ind.run(capture=False)
                ind.run(capture=True)
                self.assertFalse(snapshot.call_args.kwargs["offline"])
                scoring.assert_not_called()
                ind.run(capture=False)
                self.assertTrue(snapshot.call_args.kwargs["offline"])
                self.assertTrue((home/"evaluation.json").exists())
                f.rows["chi_2027-03.json"][0]["violations"] += " CHANGED"
                with self.assertRaisesRegex(ValueError, "changed holdout"):
                    ind.run(capture=False)
                scoring.assert_called_once()

    def test_positive_interval_cannot_override_city_or_wait_harm(self):
        local = dict(selected=30, hits=20, max_wait=15, p95_wait=9)
        schedule = dict(**local, cities={k: local.copy() for k in ind.CITIES})
        result = dict(queues={k: dict(selected=30, highest=50, missing_selected=3) for k in ("stack", "candidate")},
                      daily={k: deepcopy(schedule) for k in ("stack", "candidate")},
                      bootstrap=dict(valid=2000, interval=[.001, .08]),
                      groups=dict(city={k: dict(highest=25, hits=20, candidate_hits=21) for k in ind.CITIES}))
        self.assertEqual(ind.decision(result)["outcome"], "further_study")
        result["groups"]["city"]["NYC"]["candidate_hits"] = 19
        result["daily"]["candidate"]["p95_wait"] = 10.1
        self.assertEqual(set(ind.decision(result)["reasons"]), {"overall_wait", "NYC_monthly"})
        result["groups"]["city"]["NYC"]["highest"] = 19
        self.assertEqual(ind.decision(result)["outcome"], "insufficient")


class BlindTests(unittest.TestCase):
    def setUp(self):
        frame, flags = example()
        masks = {k: np.arange(10) == i for i, k in enumerate((*d.CAUSES, "displaced"))}
        masks["common"] = np.arange(10) >= 4
        text = pd.DataFrame(dict(raw=["</script> phone 123456789 email@host.net"]*10))
        self.packet, self.key = blind.make_packet(frame, flags, text, masks, "seed")
        self.data = dict(batch=self.packet["batch"], reviews=[
            dict(id=card["id"], evidence="specific", issue="none", leak="uncertain") for card in self.packet["cards"]])

    def test_blind_page_excludes_keys_labels_and_active_html(self):
        self.assertEqual(Counter(k["group"] for k in self.key["answers"].values())["control"], 4)
        with TemporaryDirectory() as folder:
            blind.render(Path(folder), "blind", self.packet)
            html = (Path(folder)/"blind.html").read_text(encoding="utf-8")
            for bad in ("other_queue", "risk_level", "123456789", "email@host", "</script> phone"):
                self.assertNotIn(bad, html)
            self.assertIn(r"\u003c/script>", html)
        with TemporaryDirectory() as folder:
            root = Path(folder)
            s.freeze(root/"key.json", self.key)
            s.freeze(root/"export.json", self.data)
            self.assertEqual(blind.collect(root/"export.json", root)["overall"]["rows"], 8)

    def test_duplicate_partial_stale_and_invalid_answers_fail(self):
        rows = self.data["reviews"]
        for answers in (rows[1:], rows + rows[:1], [{**rows[0], "issue": "bad"}]+rows[1:],
                        [{**rows[0], "name": "private"}]+rows[1:]):
            with self.assertRaises(ValueError):
                blind.validate({**self.data, "reviews": answers}, self.key)
        with self.assertRaises(ValueError):
            blind.validate({**self.data, "batch": "another"}, self.key)
