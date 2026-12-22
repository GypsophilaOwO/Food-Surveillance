"""Phase-two tests. No network access, GPUs, user records or retained city texts required."""
from dataclasses import replace
import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd

from scripts.review_fusion import evidence as e, evaluate as ev, fit, policy as p, report, verify


def fixture():
    n = 12
    frame = pd.DataFrame(dict(city="CHICAGO", route="XGB_RAW", missing=[True]+[False]*(n-1),
                              event=[f"evt{i}" for i in range(n)], entity_id=[f"CHI_{1+i//2}.0" for i in range(n)],
                              day=["2025-01-01"]*5+["2025-01-03"]*4+["2025-01-05"]*3,
                              risk_level=[3, 3, 1, 1, 3, 1, 1, 3, 2, 0, 3, 1]))
    for k in ("raw_stack", "masked_stack", "masked_ft", "masked_compat"):
        q = np.full(n, .2)
        q[0] = np.nan
        q[2] = .75 if k.endswith("stack") else .1
        q[1] = .9 if k.endswith("compat") else .2
        for i, col in enumerate((q*0, 1-q, q*0, q)):
            frame[f"{k}_{i}"] = col
    evidence = np.zeros((n, 11))
    evidence[:, :8] = np.nan
    evidence[1] = [0, .9, 0, .1, 0, .05, 0, .95, 3, 900, 1010]
    rules = {k: p.Rule() for k in p.ROUTES}
    rules["XGB_RAW"] = p.Rule(.7, .1, .1, 2, 1)
    return frame, evidence, rules


class EvidenceTests(unittest.TestCase):
    def test_codes_preserved_before_clean_boundary(self):
        text = "7-42-090 A 7-42-090 " + "x"*891 + " extra evidence"
        clean, prefix = e.restore(text, True)
        self.assertIn("7-42-090", prefix)
        self.assertEqual(e.CODE.sub("", prefix), clean[:900])
        self.assertIn("evidence", clean[900:])
        self.assertEqual((text, text), e.restore(text, False))

    def test_full_coverage_checked_by_both_token_limits(self):
        text = "near the sink " * 147
        windows = list(e.segments(text, lambda s: [(i, i+1) for i in range(len(s))], len, 96, 83))
        self.assertEqual(windows[0][0], 0)
        self.assertEqual(windows[-1][1], len(text))
        for i, (a, b) in enumerate(windows):
            self.assertLessEqual(len(text[a:b].strip()), 83)
            if i:
                self.assertTrue(windows[i-1][0] < a <= windows[i-1][1])
        with self.assertRaises(ValueError):
            list(e.segments(text, lambda s: [], len, 0, 5))

    def test_cues_removed_before_cut_and_offsets_preserved(self):
        text = "x "*447 + "inspection result: Fail. More text."
        clean = e.redact(text)
        self.assertNotIn("Fail", clean)
        self.assertEqual(clean.index("More"), text.index("More"))

    def test_incomplete_or_invented_evidence_rejected(self):
        frame, evidence, _ = fixture()
        for index, col, value in [(1, 8, 0), (0, 3, .8), (0, 9, 3), (1, 4, .3), (1, 10, 800)]:
            invalid = evidence.copy()
            invalid[index, col] = value
            with self.subTest(field=col), self.assertRaises(ValueError):
                p.signals(frame, invalid)

    def test_no_excerpts_from_blind_or_comparison_records(self):
        with self.assertRaisesRegex(ValueError, "development"):
            report.examples(*fixture())


class PolicyTests(unittest.TestCase):
    def test_disagreement_and_real_full_document_can_rescue_an_undergrade(self):
        frame, evidence, rules = fixture()
        x = p.signals(frame, evidence)
        final, priority, disputed = p.predict(x, rules)
        self.assertEqual(p.grades(final)[1], 3)
        self.assertEqual(p.grades(p.predict(x, rules, prefix=True)[0])[1], 1)
        self.assertTrue(disputed[1])
        self.assertTrue(np.isnan(priority[0]))
        self.assertEqual(p.grades(final)[0], -1)
        np.testing.assert_allclose(final[~x.missing].sum(1), 1)
        plain = p.mix(x, replace(rules["XGB_RAW"], odds=1))[0]
        np.testing.assert_array_equal(final[~disputed], plain[~disputed])
        self.assertAlmostEqual(final[1, 3], 2*plain[1, 3]/(1+plain[1, 3]))

    def test_ft_reuse_cannot_create_a_second_specialist(self):
        frame, evidence, rules = fixture()
        frame["route"] = "FT_NYC"
        with self.assertRaisesRegex(ValueError, "duplicate"):
            p.signals(frame, evidence)
        for i in range(4):
            frame[f"masked_compat_{i}"] = frame[f"masked_ft_{i}"]
        evidence[1, :4] = np.nan
        x = p.signals(frame, evidence)
        np.testing.assert_equal(p.predict(x, rules)[0], x.stack)
        with self.assertRaises(ValueError):
            p.mix(x, rules["XGB_RAW"])
        with self.assertRaises(ValueError):
            p.Rule(.9, .4)

    def test_labels_and_identifiers_do_not_enter_fused_scores(self):
        frame, evidence, rules = fixture()
        first = p.predict(p.signals(frame, evidence), rules)
        second = p.predict(p.signals(frame.assign(risk_level=0, entity_id="x", event="y"), evidence), rules)
        for a, b in zip(first, second, strict=True):
            np.testing.assert_equal(a, b)

    def test_missing_unscored_even_when_all_evidence_is_absent(self):
        frame, evidence, rules = fixture()
        data = ev.evaluate(frame.iloc[:1], evidence[:1], rules, draws=4)[0]
        self.assertIsNone(data["comparison"]["fusion"]["classification"]["recall"])
        self.assertIsNone(data["paired"]["coverage"])
        self.assertEqual(data["comparison"]["fusion"]["monthly"]["missing_selected"], 1)

    def test_fit_constrained_by_false_highs_and_four_class_accuracy(self):
        frame, evidence, _ = fixture()
        _, stats = fit.tune_grade(p.signals(frame, evidence), frame.risk_level.to_numpy(), True)
        self.assertGreaterEqual(stats["chosen"]["correct"], stats["baseline"]["correct"])
        self.assertLessEqual(stats["chosen"]["false_high"], stats["false_high_limit"])
        with patch.object(e, "load", return_value=(frame, evidence)) as load, self.assertRaises(ValueError):
            fit.train({})
        load.assert_called_once_with("third", {})


class SchedulingTests(unittest.TestCase):
    def test_frozen_tables_are_aggregate_and_keep_calibration_separate(self):
        report_data, _ = verify.totals()
        self.assertEqual(report_data["retrospective"]["comparison"]["original"]["monthly"]["rows"], 5682)
        text = e.s.encoded(report_data).decode()
        for key in ("event", "entity_id", "raw", "day", "best", "violation_text", "examples"):
            self.assertNotIn('"' + key + '":', text)

    def test_date_preserving_swap_reorders_only_scored_arrivals(self):
        day = np.array(["a"]*4 + ["b"]*3)
        missing = np.array([True, False, False, False, False, False, False])
        value = np.array([np.nan, .1, .8, .9, .3, .2, .9])
        delay = np.array([1, -1, 3, -1, 0, -1, -1])
        blocks = [{"fifo": np.arange(7)}]
        chosen, after = ev.preserve_arrivals(blocks, day, value, missing, delay >= 0, delay)
        self.assertEqual(after.tolist(), [1, -1, -1, 3, -1, -1, 0])
        np.testing.assert_equal(chosen, after >= 0)

    def test_future_changes_cannot_change_earlier_bookings(self):
        frame, evidence, rules = fixture()
        full = ev.evaluate(frame, evidence, rules, 5)[1]
        for end in (5, 9):
            early = ev.evaluate(frame.iloc[:end], evidence[:end], rules, 5)[1]
            days = pd.to_datetime(frame.day[:end])
            remaining = (days.iloc[-1] - days).dt.days.to_numpy()
            for k, actual in early["waits"].items():
                original = full["waits"][k][:end]
                np.testing.assert_array_equal(actual, np.where(original > remaining, -1, original))

    def test_same_capacity_and_random_order_invariance(self):
        frame, evidence, rules = fixture()
        results, detail = ev.evaluate(frame, evidence, rules, 50)
        ix = np.random.default_rng(15).permutation(len(frame))
        other, _ = ev.evaluate(frame.iloc[ix].reset_index(drop=True), evidence[ix], rules, 50)
        self.assertEqual(results, other)
        for k, picked in detail["picks"].items():
            self.assertEqual(picked.sum(), 3)
            self.assertEqual(picked[0], detail["picks"]["fifo"][0])
        np.testing.assert_array_equal(np.sort(detail["waits"]["same_day"]), np.sort(detail["waits"]["original"]))
