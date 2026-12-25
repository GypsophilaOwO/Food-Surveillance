"""Evidence scoping, conservative correction, and local bundle isolation."""
from hashlib import sha256
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "dl_service"))
from inspection_boundary import (LEVELS, SIZE, TOPICS, VERSION, configured_boundary, correct,
                                 design, observations)
from inspection_context import assess


def low():
    return dict(predictedLevel="LOW_RISK", confidence=.85, riskScore=39, criticalProbability=.12,
                modelArchitecture="old", predictionSet=["LOW_RISK"], classProbabilities=dict(zip(LEVELS, [.04, .85, .10, .01])),
                reviewThresholds=dict(entropy=.48, **dict.fromkeys(LEVELS, .6)),
                reviewReasons=["CN_SEMANTIC_EVIDENCE"], needsHumanReview=True,
                reviewAdvice=dict(ensembleLevel="LOW_RISK", ensembleConfidence=.85, adjusted=False,
                                  evidenceQuality="PRESENT", truncated=False, calibrationId="stack-nyc-v1",
                                  temperature=.84, calibratedConfidence=.91,
                                  chinese=dict(problem=.94, priority=.73, originalChinese=False)))


def expert(q):
    return SimpleNamespace(support=lambda *args: q, digest="a"*64)


class BoundaryTests(unittest.TestCase):
    def test_paired_observations(self):
        for tag, active, control in [
            ("DATE", "货架上的食用油过期", "食用油未过期"),
            ("DATE", "三包香辛料均超过保质期", "货架上未发现过期香辛料"),
            ("CONTACT", "食材使用非食品级袋盛装", "未使用非食品级袋盛装食材"),
            ("CONTACT", "非食品级盆内放着食品", "非食品级盆仅用于存放清洗剂"),
            ("SEPARATION", "柜内生熟混放", "严禁生熟混放"),
            ("PESTS", "定期灭虫，仍发现活体蟑螂", "消杀后未见活体蟑螂"),
            ("PESTS", "防鼠设施破损，食堂出现鼠患", "防治鼠患，未发现老鼠活动"),
            ("HYGIENE", "餐具使用前未消毒", "未发现餐具使用前未消毒"),
            ("SPOILAGE", "发现食材变质", "未发现食材变质")]:
            with self.subTest(active=active):
                self.assertIn(tag, observations(active))
                self.assertFalse(observations(control))

    def test_resolved_and_recurrent(self):
        for s in ["过期调味料已全部下架", "生熟混放。已当场整改", "过期食品已封存",
                  "发现调味料过期。现场下架。", "上次发现霉变食品", "过期食品，尚未售出",
                  "疑似生熟混放", "员工健康证到期，食品均在保质期内", "临期香肠快过期"]:
            self.assertFalse(observations(s), s)
        self.assertEqual(["SEPARATION"], observations("上次发现过期食品已下架，但复查时仍有生熟混放。"))
        self.assertEqual(["SPOILAGE"], observations("未发现过期食品，另发现食品变质。"))
        self.assertEqual(["PESTS"], observations("此前发生鼠患，已整改。复查时仍发现活鼠。"))

    def test_optional_isolation(self):
        # Patching process-wide environ can lose unrelated empty values on Windows.
        env = {}
        with patch("inspection_boundary.os") as isolated:
            isolated.getenv.side_effect = env.get
            self.assertIsNone(configured_boundary(None))
            env["FS_CN_BOUNDARY"] = "missing"
            with self.assertRaises(ValueError):
                configured_boundary(None)
        self.assertEqual((1, SIZE), design([("食品过期", low()["classProbabilities"], ["DATE"])]).shape)

    def test_pinned_artifacts(self):
        native = SimpleNamespace(digest="1"*64)
        with tempfile.TemporaryDirectory() as temp:
            p = Path(temp) / "boundary.npz"
            np.savez(p, weights=np.zeros(SIZE), params=np.array([0., 1., 0.]), version=VERSION,
                     native=native.digest, topics=",".join(TOPICS))
            env = {"FS_CN_BOUNDARY": str(p), "FS_CN_BOUNDARY_SHA256": "wrong"}
            with patch("inspection_boundary.os") as isolated:
                isolated.getenv.side_effect = env.get
                with self.assertRaises(ValueError):
                    configured_boundary(native)
                env["FS_CN_BOUNDARY_SHA256"] = sha256(p.read_bytes()).hexdigest()
                with self.assertRaises(ValueError):
                    configured_boundary(SimpleNamespace(digest="bad"))
                self.assertEqual(.5, configured_boundary(native).support("", low()["classProbabilities"], []))

    def test_correction_contract(self):
        s = low()
        t = correct(s, "鸡粉超过了保质期", expert(.96))
        self.assertEqual(low(), s)
        self.assertEqual("MEDIUM_RISK", t["predictedLevel"])
        self.assertEqual("LOW_RISK", t["reviewAdvice"]["ensembleLevel"])
        self.assertTrue(t["needsHumanReview"])
        self.assertNotIn("calibratedConfidence", t["reviewAdvice"])
        self.assertEqual(["MEDIUM_RISK","LOW_RISK"], t["predictionSet"])
        self.assertEqual(t["confidence"], max(t["classProbabilities"].values()))
        self.assertAlmostEqual(1, sum(t["classProbabilities"].values()), places=3)
        self.assertEqual(.01, t["classProbabilities"]["HIGH_HAZARD"])
        self.assertGreater(t["riskScore"], s["riskScore"])
        self.assertIn("CN_GRADE_CORRECTION", t["reviewReasons"])
        self.assertTrue(set(s["reviewReasons"]) <= set(t["reviewReasons"]))
        self.assertEqual(["DATE"], t["reviewAdvice"]["chinese"]["correction"]["topics"])

    def unchanged_grade(self, initial, result):
        # The new context may add a review request but cannot change a vote,
        # a calibrated value, a grade or an existing reason on these paths.
        copy = {**result, "reviewAdvice": dict(result["reviewAdvice"])}
        n = copy["reviewAdvice"]["chinese"].copy()
        n.pop("exposure", None)
        copy["reviewAdvice"]["chinese"] = n
        copy["reviewReasons"] = [r for r in result["reviewReasons"] if r != "CN_EXPOSURE_REVIEW"]
        self.assertEqual(initial, copy)

    def test_never_override_protection_or_weak_evidence(self):
        for scope, field, val in [("root","predictedLevel","HIGH_HAZARD"), ("root","predictedLevel","MEDIUM_RISK"),
                                  ("root","reviewReasons",["TEXT_REVIEW"]), ("advice","truncated", True),
                                  ("advice","adjusted",True), ("advice","evidenceQuality","UNCERTAIN"),
                                  ("native","problem",.79), ("native","priority",.34),
                                  ("native","originalChinese",True)]:
            s = low()
            a = s["reviewAdvice"]
            {"root":s,"advice":a,"native":a["chinese"]}[scope][field] = val
            self.unchanged_grade(s, correct(s, "食材变质", expert(1)))
        s = low()
        for model in (None, expert(.1), expert(.52)):
            self.unchanged_grade(s, correct(s, "食品过期", model))
        for text, hint in [("食品过期后已销毁", "DISPOSITION"), ("未见生熟混放", "NEGATION"),
                           ("已整改，但现场仍发现活鼠", "MIXED")]:
            result = correct(s, text, expert(1))
            self.assertEqual(hint, result["reviewAdvice"]["chinese"]["context"])
            if hint != "MIXED":
                self.assertEqual(s["predictedLevel"], result["predictedLevel"])
                self.assertTrue(set(s["reviewReasons"]) <= set(result["reviewReasons"]))
                self.assertNotIn("correction", result["reviewAdvice"]["chinese"])
        self.assertEqual(low(), s)
        self.assertEqual({}, correct({}, "", expert(1)))

    def test_destination_not_collection_or_filtration(self):
        for text in ("回收油出售给废油处理单位", "回收的锅底统一清运，另购食用油制作火锅",
                     "顾客吃剩的菜品未再次上桌", "没有发现回收油重新上桌", "未经核实是否用回收油炒菜",
                     "员工从未使用回收油烹饪", "禁止将回收油加入菜品出售", "回收油台账齐全，门店正常供餐",
                     "餐具经消毒后再次使用", "顾客用过的红油已被收集过滤。餐厅照常供餐。"):
            self.assertNotIn("REUSE", assess(text, observations).get("active", []), text)
        for text in ("使用回收油烹饪菜肴", "顾客用完的锅底滤出红油，加进新锅里卖给客人。",
                     "客人吃完火锅后的底料经沉淀后加进火锅中。", "食客用餐后剩余的菜品被重新上桌。",
                     "客人吃剩的汤底回收沉淀。过滤后将红油掺入新的锅底。",
                     "食客用过的火锅油一部分交给回收公司，另一部分加入新锅底"):
            self.assertIn("REUSE", assess(text, observations).get("active", []), text)
        self.assertEqual({"unresolved":["REUSE"]}, assess("回收红油去向不明", observations))
        self.assertEqual({"active":["MATERIAL"]}, assess("使用工业级原料制作食品", observations))

    def test_local_negation_and_missing_safeguards(self):
        for text in ("未发现生熟混放", "冰柜内无生熟食品混放现象", "生熟食材没有混放",
                     "调料均未过期", "禁止使用过期原料", "未发现餐具未消毒"):
            self.assertFalse(assess(text, observations).get("active"), text)
        for text, tag in (("生熟食材没有隔开", "SEPARATION"), ("餐具未经消毒就供客使用","HYGIENE"),
                          ("冰柜内生、熟食材没分开", "SEPARATION"), ("发现生熟食品放在一起", "SEPARATION"),
                          ("柜内未见过期原料，后厨发现鼠粪","PESTS"), ("未见鼠粪但仍有过期食品","DATE")):
            self.assertIn(tag, assess(text, observations).get("active", []), text)
        self.assertEqual({"unresolved":["HYGIENE"]}, assess("未见餐具消毒记录", observations))

    def test_reuse_mixed_disposition_and_unobserved_protection(self):
        for text in ("顾客用过的汤底未清运，而是再次供餐。", "回收油已交清运公司，但部分仍加入新锅底。"):
            self.assertIn("REUSE", assess(text, observations)["active"])
        for text in ("回收油交清运公司，但另一批新购食用油继续用于炒菜。", "回收油已清运，后厨禁止再次供餐。",
                     "回收油已清运，但仍未发现回收油被用于炒菜。"):
            self.assertNotIn("active", assess(text, observations))
        self.assertEqual({"unresolved": ["SEPARATION"]}, assess("未见生熟食材分开存放", observations))
        self.assertEqual({"active": ["SEPARATION"]}, assess("生熟食品并未分开", observations))
        self.assertEqual({"active": ["DATE"], "denied": ["DATE"]},
                         assess("厨房未使用过期奶油但酱油过期并未整改", observations))

    def test_disposal_scope_and_recheck(self):
        for text, key in (("发现过期奶油，已要求更换。","unresolved"), ("上次发现鼠患","unresolved"),
                          ("发现过期奶油，已当场销毁。","contained"), ("过期奶油已单独封存","contained")):
            state = assess(text, observations)
            self.assertIn(key, state, text)
            self.assertNotIn("active", state, text)
        for text in ("上次发现过期奶油已下架，复查时仍有过期奶油", "过期食用油仍在使用，奶油已封存。",
                     "过期食品已封存。复查时仍在使用该批食品。", "发现过期食品，但未整改。"):
            self.assertIn("DATE", assess(text, observations).get("active", []), text)

    def test_reuse_production_destination_and_reinspection(self):
        for text in ("使用回收食品作为原料", "回收油重新用于加工食品", "回收的食物再利用制作食品",
                     "回收油已封存，复查仍用于烹饪", "回收的底料已清运。复查发现部分仍重新上桌。"):
            self.assertIn("REUSE", assess(text, observations).get("active", []), text)
        for text in ("回收食品作为原料制作肥皂", "回收的油仅用于制皂，门店正常供餐",
                     "餐饮废油已回收处理，复查未发现回收油用于炒菜",
                     "未发现使用回收食品作为原料", "回收餐饮废油未用于食品加工，门店正常销售食品"):
            self.assertNotIn("REUSE", assess(text, observations).get("active", []), text)
        self.assertEqual({"unresolved": ["REUSE"]}, assess("回收的火锅底料经过滤后再次使用", observations))

    def test_follow_up_cannot_certify_incomplete_measures(self):
        self.assertEqual({"unresolved": ["DATE"]}, assess("后厨发现过期奶油，已整改，但仍未销毁", observations))
        self.assertEqual({"contained": ["DATE"], "unresolved": ["DATE"]}, assess("过期奶油已封存，仍未销毁", observations))
        self.assertEqual({"contained": ["SEPARATION"]}, assess("整改前生熟混放，整改后分开存放", observations))
        self.assertEqual({"active": ["SEPARATION"]}, assess("食品原料未按要求生熟分开", observations))

    def test_strong_support_without_confident_automatic_disposition(self):
        s = low()
        s["classProbabilities"] = dict(zip(LEVELS, [.001, .995, .003, .001]))
        s["confidence"] = s["reviewAdvice"]["ensembleConfidence"] = .995
        t = correct(s, "使用回收油炒菜", expert(.97))
        self.assertEqual("MEDIUM_RISK", t["predictedLevel"])
        self.assertEqual(.501, t["confidence"])
        self.assertTrue(t["needsHumanReview"])
        self.assertIn("CN_EXPOSURE_REVIEW", t["reviewReasons"])
        self.assertEqual("LOW_RISK", correct(s, "使用回收油炒菜", expert(.89))["predictedLevel"])
        s["classProbabilities"] = dict(zip(LEVELS, [0,1,0,0]))
        self.assertEqual("LOW_RISK", correct(s, "使用回收油炒菜", expert(1))["predictedLevel"])
        for field in ("truncated", "evidenceQuality"):
            s = low()
            s["reviewAdvice"][field] = True if field=="truncated" else "LIMITED"
            advice = correct(s, "使用回收油炒菜", expert(1))["reviewAdvice"]["chinese"]
            self.assertNotIn("active", advice["exposure"])
            self.assertNotIn("correction", advice)


if __name__ == "__main__":
    unittest.main()
