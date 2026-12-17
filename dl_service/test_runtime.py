"""Local service scheduling and readiness checks. No weights or real images needed."""
import asyncio
import io
import threading
import unittest
from unittest.mock import patch
from fastapi import HTTPException, UploadFile
import app as service


class RuntimeTest(unittest.IsolatedAsyncioTestCase):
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
