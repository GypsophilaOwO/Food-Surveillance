"""Synthetic minimal pairs. The local evaluation uses separate frozen government records."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "dl_service"))
from inspection_chinese import defer_low_prediction, direct_evidence
from inspection_features import affirmative_features
from bilingual_mapper import inspection_evidence, translate_inspection_text


def tree_text(text):
    return " ".join(token for token in translate_inspection_text(text).split() if token.isascii())


class ChineseInspectionTest(unittest.TestCase):
    def test_ingredient_role_and_waste_handling(self):
        for text in ("顾客吃剩的饭菜回锅后再次上桌", "废弃食用油经过滤后用于制作菜品",
                     "用工业级盐腌制食品", "菜单标注的牛肉实际原料为鸭肉",
                     "顾客点购的石斑鱼实为鲈鱼", "餐后剩余的卤汁留存，次日重新用于供餐"):
            with self.subTest(text=text):
                self.assertIn("CN_MATERIAL", direct_evidence(text))
                self.assertIn("ingredients", tree_text(text))
        for text in ("废弃食用油交给回收公司", "废弃油脂不得再次食用", "未发现回收食用油用于烹调",
                     "食用油回收台账已更新，店里重新供餐", "顾客点购的石斑鱼实为石斑鱼",
                     "回收食品已隔离，食堂重新供餐", "禁止用工业级盐腌制食品", "使用回收纸箱装杂物"):
            self.assertNotIn("CN_MATERIAL", direct_evidence(text), text)

    def test_equipment_not_a_cleaning_finding(self):
        for unit in ("洗碗机已损坏", "冷藏柜无法运行", "消毒柜未正常启用", "防鼠网破损"):
            self.assertEqual(["CN_FACILITY"], direct_evidence(unit))
            self.assertNotIn("not properly washed", tree_text(unit))
        for unit in ("消毒柜故障已排除", "洗碗机未发现故障", "进行冷库停机演练",
                     "消毒柜未及时运行记录检查", "复查发现冷藏柜故障，已更换"):
            self.assertFalse(direct_evidence(unit), unit)
        self.assertEqual(["CN_EXPIRED_FOOD"], direct_evidence("操作台存放着超期的黄油"))
        for text in ("黄油临近保质期", "咖啡店营业执照超期", "蛋糕店超期未提交台账"):
            self.assertFalse(direct_evidence(text), text)

    def test_complete_and_mixed_affirmations(self):
        for text in ("生熟刀具分开使用，厨房垃圾桶有盖", "冷柜内食材加盖存放，员工持有效健康证",
                     "厨房及操作间干净，洗消设备运行正常", "采购有索证索票，外卖封签完好"):
            self.assertTrue(affirmative_features(text), text)
            self.assertNotIn("cross contamination", tree_text(text))
            self.assertNotIn("verification violation", tree_text(text))
            mixed = text + "，洗碗机损坏"
            self.assertFalse(affirmative_features(mixed))
            self.assertIn("CN_FACILITY", direct_evidence(mixed))
        self.assertFalse(affirmative_features("封签"))
        self.assertFalse(affirmative_features("原料进货查验"))

    def test_washing_scope_and_order(self):
        for bad, good in [
            ("未按规定对餐具、饮具进行清洗消毒", "已按规定对餐具、饮具进行清洗消毒"),
            ("未按要求对餐具和饮具进行清洗消毒", "按要求对餐具和饮具进行清洗消毒"),
            ("餐具消毒不到位", "餐具消毒到位"),
            ("餐饮器具洗消不彻底", "餐饮器具洗消规范"),
        ]:
            with self.subTest(text=bad):
                self.assertIn("CN_TABLEWARE", direct_evidence(bad))
                self.assertIn("deficient", tree_text(bad))
                self.assertIn("proper sanitation", tree_text(good))
                self.assertNotIn("not properly", tree_text(good))
                self.assertFalse(direct_evidence(good))
        for statement in ["未发现未按规定对餐具、饮具进行清洗消毒", "未按要求对餐具进行消毒记录检查",
                          "餐具使用前未消毒的记录", "已按规定对餐具进行清洗消毒", "严禁使用未消毒的餐具"]:
            self.assertNotIn("CN_TABLEWARE", direct_evidence(statement))

    def test_food_contact_has_an_object(self):
        for text in ("员工穿胶靴直接踩洗蔬菜", "员工用脚搅拌食品", "使用垃圾桶浸泡粉条", "操作人员徒手抓取熟食"):
            self.assertIn("CN_CONTACT", direct_evidence(text))
            self.assertNotIn("routine food safety inspection", tree_text(text))
        for text in ("穿雨鞋清洗地板", "未发现员工踩洗原料", "禁止直接踩踏食材", "踩踏食品包装箱",
                     "已整改：使用垃圾桶盛装食物", "员工抓取熟食时佩戴手套", "清理垃圾桶后洗手"):
            self.assertNotIn("CN_CONTACT", direct_evidence(text))

    def test_observation_specific_terms(self):
        for text, code in [("食品冷冻设施温度未达到冷冻食品贮存标准", "CN_STORAGE"),
                           ("半成品未使用保鲜膜防护", "CN_PROTECTION"), ("牛奶已变质", "CN_SPOILAGE"),
                           ("厨房墙面有明显霉斑", "CN_FACILITY"), ("员工未取得有效健康证明", "CN_CREDENTIAL"),
                           ("加工的食品原料无标签标识", "CN_SOURCE")]:
            with self.subTest(text=text):
                self.assertIn(code, direct_evidence(text))
                self.assertNotIn("routine food safety inspection", tree_text(text))
        for text in ("未发现蔬菜霉变", "无明显霉斑", "半成品已密封存放", "员工持有效健康证明",
                     "未发现食品来源不明", "已清理后厨，未见明显污渍"):
            self.assertFalse(direct_evidence(text))
        self.assertNotIn("expired food", tree_text("过期的食品经营许可证"))
        self.assertNotIn("expired food", tree_text("禁止使用过期食品"))
        self.assertIn("removed from use", tree_text("过期食品已隔离"))
        self.assertIn("deficient", tree_text("餐具使用前未消毒"))

    def test_affirmations_are_scoped_to_the_whole_observation(self):
        target = "厨房干净整洁，台账齐全，餐具洗消规范。"
        self.assertTrue(affirmative_features(target))
        self.assertFalse(inspection_evidence(target)[1])
        self.assertIn("records complete", tree_text(target))
        self.assertIn(target, translate_inspection_text(target))
        self.assertIn("高温", translate_inspection_text(target, "烤肉", "高温"))
        for tail in ("另有过期原料", "但发生交叉污染", "可能存在异常", "发现鼠迹", "情况不明", "12℃",
                     "餐具消毒未完成", "设备运行不正常", "应当使用冷柜", "仍需复查", "储存区有霉斑"):
            self.assertFalse(affirmative_features(target + tail))
            self.assertNotIn("Observed in compliance", tree_text(target + tail))
        self.assertIn("CN_EXPIRED_FOOD", direct_evidence(target + "另有过期原料"))
        self.assertIn("mice", tree_text(target + "发现鼠迹"))
        self.assertNotIn("not properly washed", tree_text(target + "发现鼠迹"))
        self.assertFalse(affirmative_features("正常"))
        self.assertEqual("evidence of mice", tree_text("evidence of mice"))

    def test_asserted_pairs(self):
        examples = {
            "CN_RAW_READY": ("砧板、菜刀没有生熟分开", "生 熟 食 物 放 在 一 起",
                             "冷藏室里生食和熟食混存", "冰箱里未分开生熟", "生肉汁液滴到即食食品",
                             "没有发现鼠迹，但是生熟刀具混用", "生、熟食品没有分区存放", "生熟食混放",
                             "用刀切完生肉后未经清洗又切熟食", "未将生熟食品分开存放"),
            "CN_EXPIRED_FOOD": ("调料已过保质期", "有过了保质期的食品", "货架发现过期的面包",
                                "有几种食品，均已超过包装标示的保质期", "未见过期食品，但牛奶已经过期",
                                "健康证尚未过期，后厨食材超过保质期", "食用油已过期，仍在使用"),
            "CN_TABLEWARE": ("保洁柜中碗碟表面还有油迹", "餐饮具使用前没消毒", "洗净后餐具仍有食物残留",
                             "餐具已清洗后仍有油污", "对碗筷、饮具未进行清洗和消毒",
                             "餐饮具未经消毒直接使用", "餐（饮）具未进行清洗、消毒"),
            "CN_STORAGE": ("已拆封的调味料未按照贮存条件贮存", "酸奶标签注明需冷藏，现场常温存放",
                           "食材未按包装标注的储存条件进行储存", "酱料开封后未冷藏",
                           "一瓶开盖使用的蚝油，未按标签贮存条件存放"),
            "CN_EXPOSURE": ("食物没有盖，直接堆在地上", "即食食品未加盖，附近有敞口垃圾桶",
                            "食品裸放，冷柜结霜，食材直接放在地上"),
        }
        for code, texts in examples.items():
            for text in texts:
                with self.subTest(text=text):
                    self.assertEqual([code], direct_evidence(text))

    def test_scope_exclusions(self):
        for text in (None, "", "no expired food", "健康证过期，原料在保质期内", "食品经营许可证过期",
                     "调料没有过期", "未发现原料超过保质期", "饮料尚未超过保质期", "酸奶即将过期",
                     "检查是否有过期原料", "无任何过期食品", "过期食品已单独隔离", "发现过期饮料，已下架",
                     "食品保质期不清晰", "禁止存放过期食品", "提醒避免生熟混放", "未见生熟食物混放",
                     "生熟食品分开存放", "严格防止生熟食品混放", "没有生熟混放", "生熟未分开的问题已整改",
                     "未发现生熟未分开", "生熟标识不清", "生熟刀具未混用", "生肉与熟食同柜分层密封",
                     "食品销售备案卡过期", "食品检验报告过期", "过期的食品经营许可证",
                     "未发现调味料未按标签要求冷藏", "蚝油已开盖使用", "调料开封后需冷藏",
                     "酱料开封后按要求冷藏", "未开封的牛奶标签注明开封后需冷藏，现场常温存放",
                     "调料未按规定储存条件记录温度", "餐饮具未进行清洗消毒记录",
                     "使用过的碗筷尚未清洗，放在回收区", "未发现餐具未经消毒直接使用",
                     "消毒柜没开启", "待清洗的餐具有油污", "消毒后餐具无油污", "提醒餐具使用前必须消毒",
                     "食品没有遮盖", "垃圾桶没盖", "食品未裸露，垃圾桶无盖", "原料密封放在地上",
                     "食品未加盖，空纸箱放在地面", "无盖垃圾桶已更换，食品未加盖", "食品未加盖。另一家店有敞口垃圾桶"):
            with self.subTest(text=text):
                self.assertEqual([], direct_evidence(text))

    def test_high_confidence_does_not_veto_or_rescore(self):
        risk = dict(policy="inspection-guard-v1", topics=["CONTAMINATION"], ftHigh=.002, treeHigh=.001)
        original = dict(predictedLevel="SAFE", confidence=.996, riskScore=3.2, needsHumanReview=False,
                        reviewReasons=[], reviewAdvice=dict(ensembleLevel="SAFE", highRisk=risk))
        text = "生熟食品混放，另有过期食材"
        result = defer_low_prediction(original, text)
        self.assertEqual(["CN_DIRECT_EVIDENCE"], result["reviewReasons"])
        self.assertTrue(result["needsHumanReview"])
        self.assertEqual(["CN_EXPIRED_FOOD", "CN_RAW_READY", "CONTAMINATION"],
                         result["reviewAdvice"]["highRisk"]["topics"])
        self.assertEqual(["CONTAMINATION"], risk["topics"])
        for key in ("confidence", "riskScore", "predictedLevel"):
            self.assertEqual(original[key], result[key])
        self.assertEqual(result, defer_low_prediction(result, text))
        self.assertIs(original, defer_low_prediction(original, "未发现生熟混放"))
        adjusted = dict(original, predictedLevel="HIGH_HAZARD")
        self.assertIs(adjusted, defer_low_prediction(adjusted, text))
        previous = dict(original, reviewReasons=["TEXT_REVIEW"])
        self.assertEqual(["TEXT_REVIEW", "CN_DIRECT_EVIDENCE"], defer_low_prediction(previous, text)["reviewReasons"])
        for advice in (None, {}, dict(ensembleLevel="HIGH_HAZARD", highRisk=risk),
                       dict(ensembleLevel="MEDIUM_RISK", highRisk=risk)):
            other = dict(original, reviewAdvice=advice)
            self.assertIs(other, defer_low_prediction(other, text))
