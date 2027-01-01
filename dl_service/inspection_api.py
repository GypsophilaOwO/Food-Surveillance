"""Serving entry point. The original app and scoring path remain reproducible for frozen studies."""
from contextlib import asynccontextmanager, contextmanager, ExitStack
from contextvars import ContextVar
import json
import os
from pathlib import Path

import numpy as np
from anyio import to_thread
from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from ocr_analyzer import parse_label_lines

from app import (CLASS_NAMES, DishPredictRequest, InspectionPredictRequest, app, predict_dish,
                 predict_inspection, _scan_label, health, registry, MAX_OCR_IMAGE_BYTES)
from package_vision import assets, runtime
from calibration import softmax_np
from inspection_chinese import defer_low_prediction
from inspection_native import annotate, configured_head, prefer_original_chinese, verify_encoder
from inspection_boundary import configured_boundary, correct
from bilingual_mapper import _original_chinese, inspection_evidence
from review_confidence import explain

# Keep the original scorer in app.py byte-identical to the independent study lock.
app.version = "2.7.0"

# Only the synchronous worker handling a review request has a collector. Never store
# user input or request data on the shared classifier or install per-request hooks.
_inspection = ContextVar("inspection_observation", default=None)
_food = ContextVar("food_observation", default=None)
_calibration = json.loads(Path(__file__).with_name("review-calibration.json").read_text("utf-8"))
_native = configured_head()
_boundary = configured_boundary(_native)


class ObservedTokenizer:
    def __init__(self, tokenizer, collector):
        self.tokenizer = tokenizer
        self.collector = collector

    def encode(self, text):
        observation = self.collector.get()
        if observation is not None:
            observation["truncated"] = len(self.tokenizer.tokenize(text)) > self.tokenizer.max_len
        return self.tokenizer.encode(text)


class ObservedFT:
    def __init__(self, model, temperature, collector):
        self.model = model
        self.temperature = temperature
        self.collector = collector

    def __call__(self, *args, **kwargs):
        output = self.model(*args, **kwargs)
        observation = self.collector.get()
        if observation is not None:
            logits = output["risk_logits"].detach().cpu().numpy()
            observation["ft"] = softmax_np(logits, self.temperature)[0]
        return output


class ObservedTree:
    def __init__(self, tree, meta, collector):
        self.tree = tree
        self.meta = meta
        self.collector = collector

    def predict_proba(self, matrix):
        output = self.tree.predict_proba(matrix)
        observation = self.collector.get()
        if observation is not None:
            # Mirror only the scalar fusion math of _fuse_with_xgb_stack. The model
            # executes once. Compare to the actual response after the safety floor.
            logits = np.log(np.clip(output, 1e-6, 1.0))
            tree = softmax_np(logits, float(self.meta.get("xgb_temperature", 1.0)))[0]
            observation["tree"] = tree
            if "ft" in observation:
                alpha = float(self.meta.get("alpha_ft", 1.0))
                mix = np.clip(alpha * observation["ft"] + (1 - alpha) * tree, 1e-7, 1.0)
                observation["temperature"] = max(.05, float(self.meta.get("ens_temperature", 1.0)))
                observation["ensemble"] = softmax_np(np.log(mix), observation["temperature"])
        return output


@contextmanager
def observe_bundle(bundle, collector):
    if bundle is None:
        yield
        return
    original = {name: bundle.get(name) for name in ("tokenizer", "model", "xgb")}
    try:
        bundle["tokenizer"] = ObservedTokenizer(original["tokenizer"], collector)
        bundle["model"] = ObservedFT(original["model"], float(bundle["ckpt"].get("temperature", 1.0)), collector)
        if original["xgb"] is not None and bundle.get("xgb_meta") is not None:
            bundle["xgb"] = ObservedTree(original["xgb"], bundle["xgb_meta"], collector)
        yield
    finally:
        bundle.update(original)


@asynccontextmanager
async def observe_branches(_app):
    _app.state.package_vision = None
    if os.getenv("DL_PACKAGE_VISION") == "required" or assets.W.is_file():
        _app.state.package_vision = runtime.load()
    if _native is not None:
        # Fail before readiness even when the main classifier itself is on CUDA.
        verify_encoder(registry.semantic_encoder)
        _native.predict("中文巡检启动检查", registry.semantic_encoder)
    # A dish can call inspection internally. Separate scopes prevent its auxiliary
    # vote from replacing the food branch. OCR copies the context to its worker.
    with ExitStack() as stack:
        stack.enter_context(observe_bundle(registry.insp_bundle, _inspection))
        for bundle in (registry.food_cn_bundle, registry.food_us_bundle):
            stack.enter_context(observe_bundle(bundle, _food))
        yield


@contextmanager
def capture(collector):
    observation = {}
    token = collector.set(observation)
    try:
        yield observation
    finally:
        collector.reset(token)


router = APIRouter(lifespan=observe_branches)


def _score_review(req):
    with capture(_inspection) as observation:
        result = predict_inspection(req)
        scored = explain(result, observation, _calibration, req.violationText, CLASS_NAMES)
        return defer_low_prediction(scored, req.violationText)


@router.post("/predict/inspection/review")
def predict_review(req: InspectionPredictRequest):
    scored = _score_review(req)
    if _native is None or not scored.get("reviewAdvice", {}).get("highRisk"):
        return scored
    signal = _native.predict(req.violationText, registry.semantic_encoder)
    original = False
    if (not req.dishName and not req.storageTemp
            and prefer_original_chinese(signal, req.violationText, scored)):
        evidence, uncertain = inspection_evidence(req.violationText)
        if evidence and not uncertain:
            token = _original_chinese.set(True)
            try:
                scored = _score_review(req)
                original = True
            finally:
                _original_chinese.reset(token)
    return correct(annotate(scored, signal, original), req.violationText, _boundary)


@router.post("/predict/dish/review")
def review_dish(req: DishPredictRequest):
    with capture(_food) as observation:
        return explain(predict_dish(req), observation, None, req.ingredients, CLASS_NAMES)


@router.get("/health/complete")
def complete_health():
    return {**health(), "packageVisionLoaded": getattr(app.state, "package_vision", None) is not None}


def review_photo(stream):
    # Keep the original scoring path locked. Only the two known no-recipe
    # outcomes can be turned into guidance. All upload validation still applies.
    vision = app.state.package_vision
    try:
        result = _scan_label(stream)
    except HTTPException as exc:
        unreadable = exc.status_code == 400 and str(exc.detail).startswith("未能在图片中识别")
        if vision is None or not (unreadable or exc.status_code == 422):
            raise
        result = {"hasIngredientList": False, "detectedIngredients": [], "ocrLines": [], "extractedText": ""}
    if vision is not None:
        stream.seek(0)
        result["packageVision"] = runtime.analyze(
            vision, stream.read(MAX_OCR_IMAGE_BYTES + 1), result["hasIngredientList"])
    return result


@router.post("/predict/ocr-label/review")
async def review_label(file: UploadFile = File(...)):
    with capture(_food) as observation:
        result = await to_thread.run_sync(review_photo, file.file, limiter=app.state.ocr_limiter)
        if not result["hasIngredientList"]:
            return result
        result["mlPrediction"] = explain(result["mlPrediction"], observation, None,
                                         result["detectedIngredients"], CLASS_NAMES)
        return result


class LabelText(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


def _review_label_text(text: str) -> dict:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines or len(lines) > 80:
        raise HTTPException(422, "请填写完整配料表，最多 80 行")
    parsed = parse_label_lines(lines)
    if not parsed["hasIngredientList"]:
        raise HTTPException(422, "请保留配料表标题并填写完整配料，只有品名或营养表无法核对")
    # Keep the same public evidence fields as the image route. In particular, never
    # expose estimated model inputs as nutrition numbers printed on the package.
    result = {key: parsed[key] for key in (
        "ocrLines", "extractedText", "hasIngredientList", "detectedIngredients",
        "highConcernAdditives", "matchedAllergenHints", "negatedClaims", "negatedAllergens",
        "negatedAdditives", "mayContainAllergens", "mayContainClaims",
        "presentIllegalSubstances", "extractedNutrition",
    )}
    with capture(_food) as observation:
        prediction = predict_dish(DishPredictRequest(**parsed["predictPayload"]))
        result["mlPrediction"] = explain(prediction, observation, None,
                                         result["detectedIngredients"], CLASS_NAMES)
    return result


@router.post("/predict/label-text/review")
async def review_label_text(req: LabelText):
    return await to_thread.run_sync(_review_label_text, req.text, limiter=app.state.ocr_limiter)


app.include_router(router)
