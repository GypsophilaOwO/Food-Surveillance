"""Local service scheduling and readiness checks. No weights or real images needed."""
import asyncio
import io
import threading
import unittest
from unittest.mock import Mock, patch
from fastapi import HTTPException, UploadFile
from PIL import Image
import app as service
import ocr_analyzer
from pydantic import ValidationError


class RuntimeTest(unittest.IsolatedAsyncioTestCase):
    def test_ingredient_view_takes_priority_over_more_nutrition_fields(self):
        raw = io.BytesIO()
        Image.new("RGB", (720, 210)).save(raw, format="PNG")
        ingredient = ([[[0, 0], [230, 0], [230, 28], [0, 28]], "配料表：生牛乳", .95],)
        numbers = ([[[0, 0], [230, 0], [230, 28], [0, 28]], "营养成分表", .95],)
        for order in ((ingredient, numbers), (numbers, ingredient)):
            fields = [{"fieldsMatched": [] if x == ingredient else ["sodium100g"]} for x in order]
            with patch.object(ocr_analyzer, "_OCR_ENGINE", side_effect=[(x, None) for x in order]), \
                    patch.object(ocr_analyzer, "extract_nutrition_kv_from_boxes", side_effect=fields), \
                    patch.object(ocr_analyzer, "detect_needs_rotation", return_value=None):
                result = ocr_analyzer.extract_ocr_with_layout(raw.getvalue())
            self.assertEqual(result["lines"], ["配料表：生牛乳"])
            self.assertEqual(result["nutritionKv"]["fieldsMatched"], [])

    def test_ocr_enforces_image_contract_before_decoding(self):
        engine = Mock()
        with patch.object(ocr_analyzer, "_OCR_ENGINE", engine):
            for size, fmt, reason in [((8193, 1), "PNG", "分辨率"), ((1, 1), "BMP", "JPG/PNG/GIF")]:
                raw = io.BytesIO()
                Image.new("RGB", size).save(raw, format=fmt)
                with self.assertRaisesRegex(ValueError, reason):
                    ocr_analyzer.extract_ocr_with_layout(raw.getvalue())
            with patch.object(ocr_analyzer.Image, "open") as opened:
                source = opened.return_value.__enter__.return_value
                source.size = (5000, 5001)
                with self.assertRaisesRegex(ValueError, "分辨率"):
                    ocr_analyzer.extract_ocr_with_layout(b"header")
                source.convert.assert_not_called()
            engine.assert_not_called()

    def test_missing_reports_do_not_invent_scores_or_borrow_another_domain(self):
        cn = {"domain_code": "CN", "flagship_model": {"accuracy": 0.0}}
        with patch.multiple(service.registry, food_us_metrics={}, food_cn_metrics=cn,
                            food_metrics=cn, insp_metrics={}):
            result = service.get_metrics()
            self.assertIsNone(result["accuracy"])
            self.assertIsNone(result["macroF1"])
            self.assertIsNone(result["rocAuc"])
            self.assertIsNone(result["inspectionBaselineAccuracy"])
            self.assertNotIn("US", result["domainModels"])
            self.assertEqual(0.0, result["domainModels"]["CN"]["accuracy"])
            self.assertIsNone(result["domainModels"]["CN"]["testSamples"])

    def test_invalid_inputs_do_not_enter_either_model(self):
        for kind, wrong in (
            (service.DishPredictRequest, [{"storageHours": -1}, {"envTemp": "NaN"},
                                         {"stallHygieneScore": 101}, {"dataDomain": "invalid"}]),
            (service.InspectionPredictRequest, [{"prevAvgRiskScore": float("inf")}, {"prevCriticalRate": 1.1},
                                               {"daysSinceLast": -1}, {"baselineRiskTier": 4}]),
        ):
            for fields in wrong:
                with self.subTest(fields=fields), self.assertRaises(ValidationError):
                    kind(**fields)

    def test_zero_values_and_automatic_routing_survive_validation(self):
        cold = service.DishPredictRequest(dataDomain=" us ", envTemp=-5, storageHours=0)
        self.assertEqual((cold.dataDomain, cold.envTemp, cold.storageHours), ("US", -5, 0))
        self.assertIsNone(service.DishPredictRequest(dataDomain=" ").dataDomain)
        inspection = service.InspectionPredictRequest(prevInspections=0, prevCriticalRate=0, daysSinceLast=0)
        self.assertEqual((inspection.prevInspections, inspection.prevCriticalRate, inspection.daysSinceLast), (0, 0, 0))

    async def test_warm_inspection_before_readiness_and_report_failure(self):
        with patch.object(service.registry, "load_all"), patch.object(service.registry, "insp_bundle", {"xgb": None}), \
                patch.object(service, "_infer_inspection_internal") as infer:
            async with service.lifespan(service.app):
                infer.assert_called_once()
                self.assertTrue(infer.call_args.args[0].violationText)
                self.assertTrue(service.health()["inspectionModelLoaded"])
            infer.side_effect = RuntimeError("model unavailable")
            with self.assertLogs(service.__name__, level="ERROR"):
                async with service.lifespan(service.app):
                    self.assertFalse(service.health()["inspectionModelLoaded"])
                    self.assertEqual(service.ready().status_code, 503)

    async def test_ocr_yields_to_health_and_serializes_the_shared_engine(self):
        entered = asyncio.Event()
        loop = asyncio.get_running_loop()
        release = threading.Event()
        calls = []

        def read_image(data):
            calls.append(data)
            loop.call_soon_threadsafe(entered.set)
            release.wait(3)
            return {"lines": []}

        async def scan(data):
            with self.assertRaises(HTTPException) as exc:
                await service.predict_ocr_label(UploadFile(file=io.BytesIO(data)))
            self.assertEqual(exc.exception.status_code, 400)

        with patch.object(service.registry, "load_all"), patch.object(service, "extract_ocr_with_layout", read_image):
            async with service.lifespan(service.app):
                first = asyncio.create_task(scan(b"first"))
                second = None
                try:
                    await asyncio.wait_for(entered.wait(), timeout=5)
                    self.assertFalse(first.done(), "OCR blocked the event loop")
                    second = asyncio.create_task(scan(b"second"))
                    await asyncio.sleep(0.05)
                    self.assertEqual(calls, [b"first"])
                    self.assertEqual(service.ready().status_code, 503)
                finally:
                    release.set()
                    await first
                    if second is not None:
                        await second
                self.assertEqual(calls, [b"first", b"second"])

    async def test_upload_limits_are_checked_before_inference(self):
        with patch.object(service.registry, "load_all"), patch.object(service, "extract_ocr_with_layout") as read:
            async with service.lifespan(service.app):
                for data, code in ((b"", 400), (b"x" * (service.MAX_OCR_IMAGE_BYTES + 1), 413)):
                    with self.assertRaises(HTTPException) as exc:
                        await service.predict_ocr_label(UploadFile(file=io.BytesIO(data)))
                    self.assertEqual(exc.exception.status_code, code)
                read.assert_not_called()


if __name__ == "__main__":
    unittest.main()
