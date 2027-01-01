"""Package evidence and the API boundary. No real photos or user data required."""

import io
import unittest
from unittest.mock import patch

from fastapi import HTTPException

import inspection_api as api
from package_vision import assets, runtime
from package_vision.evidence import nutrition_panel, product_name, reconcile, warning


def row(text, y=0.4, confidence=0.96):
    return ([[0.2, y], [0.8, y], [0.8, y + 0.02], [0.2, y + 0.02]], text, confidence)


class PackageEvidenceTest(unittest.TestCase):
    def test_product_identity_not_flavour_or_ingredients(self):
        for text, code in (("原味腌料", "C"), ("纯牛奶", "D"), ("牛奶味饼干", "S"),
                           ("全麦面包", "M"), ("玉米笋", "R")):
            with self.subTest(text=text):
                self.assertEqual(product_name([row(text)]), code)
        self.assertIsNone(product_name([row("配料表：牛奶"), row("巧克力味"), row("含有小麦")]))
        self.assertIsNone(product_name([row("牛奶"), row("蜂蜜")]))
        self.assertIsNone(product_name([row("纯牛奶", confidence=0.55)]))

    def test_conflict_never_silently_becomes_confident(self):
        raw = dict(code="C", score=0.97, support=0.9, consensus=0.95, review=False)
        value = reconcile(dict(code="S", score=0.66), raw, [row("辣椒酱")], [])
        self.assertEqual(value["code"], "C")
        self.assertTrue(value["review"])
        self.assertLess(value["score"], 0.78)

    def test_declaration_can_continue_below_a_heading(self):
        result = warning([row("致敏信息"), row("本品含有小麦、花生", 0.43)], None)
        self.assertAlmostEqual(result["y"], 0.44)
        for line in ("可能含有花生", "本品与大豆共用生产设备", "processessesame", "maycontainmilk"):
            with self.subTest(text=line):
                self.assertEqual(warning([row(line)], None)["origin"], "ocr")

    def test_unrelated_text_does_not_create_declaration(self):
        for line in ("营养成分表", "每100克含有牛奶", "不含花生", "配料表：牛奶", "致敬匠心"):
            with self.subTest(text=line):
                self.assertIsNone(warning([row(line)], None))
        self.assertIsNone(warning([row("过敏原", confidence=0.4)], None))

    def test_nutrition_table_beats_a_front_guess_but_repeated_slogans_do_not(self):
        self.assertFalse(nutrition_panel([row("营养成分表"), *[row("高蛋白质") for _ in range(5)]]))
        self.assertFalse(nutrition_panel([row("高蛋白质低脂肪低钠")]))
        self.assertTrue(nutrition_panel([row(t) for t in ("營養標示", "蛋白質", "脂肪", "鈉")]))
        obj = dict(new=dict(view=dict(code="front"), food=dict(code="C", review=True)),
                   quality=dict(flags=[]), locations=[None, dict(x=0.4, y=0.3, origin="ocr"), None])
        self.assertFalse(runtime.describe(obj, False)["markers"])
        obj["nutrition_panel"] = True
        self.assertEqual(runtime.describe(obj, False)["markers"][0]["kind"], "nutrition")
        obj["table_only"] = True
        self.assertIsNone(runtime.describe(obj, False)["category"])

    def test_zoom_is_not_a_warning_and_category_is_not_a_recipe(self):
        state = dict(new=dict(view=dict(code="front"), food=dict(code="D", review=True)),
                     quality=dict(flags=["dim", "blur"]), locations=[None, None, None],
                     zoom=dict(x=0.3, y=0.27))
        front = runtime.describe(state, False)
        self.assertEqual(front["markers"], [])
        self.assertEqual(front["category"], "饮品与乳饮")
        self.assertEqual(len(front["guidance"]), 2)
        state["locations"][0] = dict(x=0.5, y=0.3, origin="ocr")
        self.assertFalse(runtime.describe(state, False)["markers"])
        state["locations"][0] = None
        label = runtime.describe(state, True)
        self.assertIsNone(label["category"])
        self.assertEqual([p["kind"] for p in label["markers"]], ["zoom"])
        state["locations"] = [dict(x=1.7, y=0.2, origin="visual"), None,
                              dict(x=0.22, y=0.33, origin="ocr", box=[1])]
        self.assertEqual(runtime.describe(state, True)["markers"],
                         [dict(kind="warning", x=0.22, y=0.33, source="ocr")])

    def test_heads_match_manifest(self):
        assets.verify_heads()


class PackageRequestTest(unittest.TestCase):
    def test_no_recipe_produces_guidance_without_risk(self):
        for status, message in [(422, "未识别到可信配料表"), (400, "未能在图片中识别出清晰的文字")]:
            with self.subTest(status=status), patch.object(api.app.state, "package_vision", 1, create=True), \
                 patch.object(api, "_scan_label", side_effect=HTTPException(status, message)), \
                 patch.object(runtime, "analyze", return_value={"view": "front"}) as analyze:
                stream = io.BytesIO(b"image")
                stream.seek(2)
                result = api.review_photo(stream)
                analyze.assert_called_once_with(1, b"image", False)
                self.assertFalse(result["hasIngredientList"])
                self.assertFalse(result["detectedIngredients"])
                self.assertNotIn("mlPrediction", result)
                self.assertEqual(result["packageVision"]["view"], "front")

    def test_invalid_uploads_never_reach_vision(self):
        for status in (400, 413, 415, 500):
            with self.subTest(status=status), patch.object(api.app.state, "package_vision", 1, create=True), \
                 patch.object(api, "_scan_label", side_effect=HTTPException(status, "invalid")), \
                 patch.object(runtime, "analyze") as analyze:
                with self.assertRaises(HTTPException) as error:
                    api.review_photo(io.BytesIO())
                self.assertEqual(error.exception.status_code, status)
                analyze.assert_not_called()

    def test_legacy_without_vision_keeps_original_error(self):
        with patch.object(api.app.state, "package_vision", None, create=True), \
             patch.object(api, "_scan_label", side_effect=HTTPException(422, "no recipe")):
            with self.assertRaises(HTTPException):
                api.review_photo(io.BytesIO())


if __name__ == "__main__":
    unittest.main()
