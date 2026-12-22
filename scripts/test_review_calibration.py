"""Calibration, abstention and explanation tests without live or private records."""
import unittest

import numpy as np

from scripts import review_calibration as bench
from review_confidence import CALIBRATION_ID, MARGIN_FLOOR, evidence_quality, explain, scale


class CalibrationTest(unittest.TestCase):
    def test_temperature_preserves_order_shape_and_normalization(self):
        p = np.array([[.25] * 4, [1., 0, 0, 0], [.1, .2, .6, .1]])
        for t in (.5, .84, 1, 3):
            q = scale(p, t)
            np.testing.assert_allclose(q.sum(axis=1), 1)
            np.testing.assert_array_equal(q.argmax(axis=1), p.argmax(axis=1))
            np.testing.assert_allclose(q[2], scale(p[2], t))
        self.assertLess(scale(p[2], 2).max(), p[2].max())
        np.testing.assert_allclose(scale(p, 1), p)

    def test_invalid_inputs_fail_and_metrics_include_exact_one(self):
        for bad in ([0, 1], [.5] * 4, [-.1, .2, .8, .1], [np.nan] * 4):
            with self.assertRaises(ValueError):
                scale(bad, 1)
        for t in (0, 10, np.nan):
            with self.assertRaises(ValueError):
                scale(np.eye(4), t)
        self.assertEqual(bench.reliability(np.eye(4), np.arange(4))["ece10"], 0)
        self.assertEqual(bench.reliability(np.eye(4), np.arange(4)[::-1])["ece10"], 1)
        with self.assertRaises(ValueError):
            bench.temperature(np.eye(3, 4), np.arange(3))

    def test_fit_only_reduces_training_nll(self):
        y = np.tile(np.arange(4), 10)
        p = np.eye(4)[y] * .96 + .01
        p[:12] = np.roll(p[:12], 1, axis=1)
        t = bench.temperature(p, y)
        self.assertGreater(t, 1)
        self.assertLess(bench.nll(scale(p, t), y), bench.nll(p, y))


class ReasonTest(unittest.TestCase):
    def setUp(self):
        self.model = dict(id=CALIBRATION_ID, modelVersion="v", temperature=.84)
        self.p = np.array([.8, .1, .07, .03])
        self.raw = dict(predictedLevel="SAFE", confidence=.8, modelVersion="v",
                        classProbabilities=dict(zip(bench.LEVELS, self.p)), needsHumanReview=False)
        self.seen = dict(ft=self.p, tree=self.p, ensemble=self.p, truncated=False)

    def review(self, text="现场查看，冷藏柜运转正常"):
        return explain(self.raw, self.seen, self.model, text, bench.LEVELS)

    def test_agreement_and_disagreement_never_change_grade(self):
        clear = self.review()
        self.assertFalse(clear["needsHumanReview"])
        self.assertGreater(clear["reviewAdvice"]["calibratedConfidence"], .8)
        self.seen["tree"] = self.p[::-1]
        disputed = self.review()
        self.assertTrue(disputed["needsHumanReview"])
        self.assertEqual(["MODEL_DISAGREEMENT"], disputed["reviewReasons"])
        self.assertEqual("HIGH_HAZARD", disputed["reviewAdvice"]["treeLevel"])
        for key in ("confidence", "predictedLevel", "classProbabilities"):
            self.assertEqual(self.raw[key], disputed[key])
        self.assertFalse(self.raw["needsHumanReview"])

    def test_missing_weak_ambiguous_and_clipped_are_distinct(self):
        missing = dict(predictedLevel=None, confidence=None, needsHumanReview=True)
        self.assertEqual(explain(missing, {}, self.model, None, bench.LEVELS), missing)
        self.assertEqual("PRESENT", evidence_quality("未发现交叉污染"))
        self.assertIn("LIMITED_EVIDENCE", self.review("现场正常")["reviewReasons"])
        self.assertIn("LIMITED_EVIDENCE", self.review("现场检查" * 100 + "正常")["reviewReasons"])
        self.assertIn("UNCERTAIN_TEXT", self.review("疑似温控问题，待确认")["reviewReasons"])
        self.seen["truncated"] = True
        self.raw["reviewReasons"] = ["HIGH_ENTROPY"]
        self.assertEqual(["HIGH_ENTROPY", "TRUNCATED_TEXT"], self.review()["reviewReasons"])

    def test_margin_boundary_and_no_calibration_after_adjustment(self):
        for delta in (0., -.0001):
            p = np.array([.5, .5-MARGIN_FLOOR-delta, .1, .05+delta])
            self.seen["ensemble"] = p
            self.raw["classProbabilities"] = dict(zip(bench.LEVELS, p))
            self.assertEqual(delta < 0, "CLOSE_GRADES" in self.review()["reviewReasons"])
        self.raw["classProbabilities"] = dict(zip(bench.LEVELS, self.p[::-1]))
        changed = self.review()
        self.assertIn("SAFETY_ADJUSTMENT", changed["reviewReasons"])
        self.assertNotIn("calibratedConfidence", changed["reviewAdvice"])

    def test_model_drift_or_unavailable_branch_never_looks_like_agreement(self):
        self.model["temperature"] = None
        self.assertIn("CALIBRATION_UNAVAILABLE", self.review()["reviewReasons"])
        self.model["temperature"] = .84
        self.raw["modelVersion"] = "new"
        self.assertIn("CALIBRATION_UNAVAILABLE", self.review()["reviewReasons"])
        self.assertNotIn("calibratedConfidence", self.review()["reviewAdvice"])
        self.seen.pop("tree")
        self.assertEqual(["BRANCH_UNAVAILABLE"], self.review()["reviewReasons"])
        self.assertNotIn("treeLevel", self.review()["reviewAdvice"])

    def test_food_uses_its_own_temperature(self):
        self.seen["temperature"] = .91
        out = explain(self.raw, self.seen, None, [], bench.LEVELS)
        self.assertEqual(["INCOMPLETE_RECIPE"], out["reviewReasons"])
        self.assertEqual(.91, out["reviewAdvice"]["temperature"])
        self.assertNotIn("calibratedConfidence", out["reviewAdvice"])


if __name__ == "__main__":
    unittest.main()
