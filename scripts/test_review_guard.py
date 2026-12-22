"""Regression cases are synthetic and carry no real-world risk labels."""
import unittest

import numpy as np

from scripts.review_guard_eval import recover, summarize
from scripts.review_calibration import LEVELS
from review_confidence import CALIBRATION_ID, explain
from review_guard import assess, topics


class ReviewGuardTest(unittest.TestCase):
    p = np.array([.02, .86, .02, .10])

    def test_agreeing_models_can_have_a_strong_second_choice(self):
        for high in (.2199, .22, .32):
            ft = np.array([.01, .97-high, .02, high])
            facts, reasons = assess("检查记录", ft, self.p, self.p)
            self.assertEqual(facts["ftHigh"], high)
            self.assertEqual("BRANCH_HIGH_TAIL" in reasons, high >= .22)
            self.assertEqual(reasons, assess("", self.p, ft, self.p)[1])
        highest = self.p[::-1].copy()
        highest = highest[[0, 1, 3, 2]]
        self.assertEqual([], assess("温控异常，生熟混放", highest, highest, highest)[1])
        self.assertEqual([], assess("", highest, self.p, self.p)[1])

    def test_text_requires_distinct_observations_or_explicit_prohibition(self):
        self.assertEqual(["PESTS"], topics("发现鼠迹、鼠粪和活鼠"))
        self.assertEqual(["CONTAMINATION", "PESTS"], topics("发现生肉和熟食混放；现场有鼠迹"))
        self.assertEqual(["PESTS", "TEMPERATURE"], topics("Live roaches | Cold TCS food item held above"))
        self.assertEqual(["COMPOUND_EVIDENCE"], assess("温控异常，餐具未消毒", self.p, self.p, self.p)[1])
        self.assertEqual(["RESTRICTED_EVIDENCE"], assess("记录显示非法添加", self.p, self.p, self.p)[1])
        self.assertEqual([], assess("餐具未消毒", self.p, self.p, self.p)[1])

    def test_negation_scope_and_corrections(self):
        for text in ("未发现鼠迹、虫害和交叉污染", "无鼠迹及交叉污染，未发现非法添加", "未检出禁用物质",
                     "无温控异常，鼠迹未见", "预防交叉污染，虫害防治记录", "no live roaches; no evidence of rats"):
            self.assertEqual([], topics(text), text)
        self.assertEqual(["TEMPERATURE"], topics("未发现鼠迹但冷藏柜温度异常"))
        self.assertEqual(["PESTS"], topics("no cross-contamination, but live rats reported"))

    def test_on_site_only_original_score_and_existing_reasons_are_immutable(self):
        observation = dict(ft=np.array([.02, .65, .01, .32]), tree=self.p, ensemble=self.p,
                           truncated=False, temperature=1)
        saved = dict(predictedLevel="LOW_RISK", modelVersion="ref", reviewReasons=["TEXT_REVIEW"],
                     classProbabilities=dict(zip(LEVELS, self.p)), confidence=.86)
        result = explain(saved, observation, dict(id=CALIBRATION_ID, temperature=.85, modelVersion="ref"),
                         "冷链中断，生熟混放", LEVELS)
        self.assertEqual(["TEXT_REVIEW", "BRANCH_HIGH_TAIL", "COMPOUND_EVIDENCE"], result["reviewReasons"])
        self.assertEqual(["TEXT_REVIEW"], saved["reviewReasons"])
        self.assertEqual(saved["classProbabilities"], result["classProbabilities"])
        self.assertTrue(result["needsHumanReview"])
        self.assertNotIn("highRisk", explain(saved, observation, None, ["冷链中断，生熟混放"], LEVELS)["reviewAdvice"])

    def test_replay_does_not_count_old_deferrals_twice(self):
        common = dict(missed=True, wrong=True, predicted=2, branch=True, text=True, before=False)
        result = summarize([dict(common, existing=True, clipped=True), dict(common, existing=False, clipped=False)])
        self.assertEqual(2, result["before"]["combined"]["underestimates"])
        self.assertEqual(1, result["existing"]["base"]["underestimates"])
        self.assertEqual(2, result["existing"]["combined"]["underestimates"])
        with self.assertRaises(ValueError):
            recover(self.p[None], self.p[::-1][None], dict(alpha_ft=.9, ens_temperature=1))


if __name__ == "__main__":
    unittest.main()
