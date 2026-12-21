#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
PyTorch 多模态深度学习推理微服务 (FastAPI + CUDA/CPU · 8 篇论文重构升级版)
---------------------------------------------------------------------------
核心能力:
1. CN/US 双域物理隔离 MultimodalFTTransformer（含 Quantile/StandardScaler 无缝自适应与多任务解耦）
2. Harkema et al. (2009) ConText 否定作用域解析（精准识别 PRESENT / MAY_CONTAIN / ABSENT_NEGATED，零花生/添加剂否定误报）
3. Baranyi & Roberts (1994) + Baranyi et al. (2017) B-line + Rosso Gamma 预测微生物学引擎（输出 CFU 增长动力学与生长曲线）
4. Guo et al. (2017) Temperature Scaling 概率校准 + Angelopoulos & Bates (2021) 类条件保形预测 & 过敏原 CRC 风险控制
"""

import hashlib
import json
import logging
import os
from contextlib import asynccontextmanager
from typing import Any, BinaryIO, Dict, List, Optional

from anyio import CapacityLimiter, to_thread
import joblib
import numpy as np
from scipy.sparse import csr_matrix, hstack
from scipy.special import ndtri
import torch
import torch.nn.functional as F
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from xgboost import XGBClassifier

from bilingual_mapper import (
    format_token_attentions,
    map_off_category_from_zh,
    translate_food_text,
    inspection_evidence,
    translate_inspection_evidence,
    CLEAN_INSPECTION_TEXT,
)
from calibration import predict_conformal_decision, softmax_np
from context_negation import analyze_context_assertions
from inspection_evidence import MISSING_NOTICE, MISSING_TEXT, missing_description
from dl_models import MultimodalFTTransformer, SimpleFoodTokenizer
from hazard_auditor import ExternalHazardDetector
from microbiology_kinetics import evaluate_microbial_risk
from ocr_analyzer import _OCR_ENGINE, extract_ocr_lines, extract_ocr_with_layout, parse_label_lines
from ocr_kv_extractor import load_layout_tagger
from semantic_encoder import EMBEDDING_DIM, get_semantic_encoder

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ARTIFACTS_DIR = os.path.join(BASE_DIR, "artifacts")

CLASS_NAMES = ["SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"]
CLASS_DESC = {
    "SAFE": "在本次输入的信息中未识别到明显风险，请以实际配方和现场核查为准。",
    "LOW_RISK": "【低度关注】存在轻度加工配料或常规储存提醒，建议敏感人群留意配料说明",
    "MEDIUM_RISK": "【中度隐患】存在较高的成分交叉、添加剂负荷或存放变质风险，建议谨慎搭配或及时核查",
    "HIGH_HAZARD": "【高危预警】检出高风险毒理冲突、变质滋菌隐患或严重食安问题，建议避免食用并及时处置",
}

ALLERGEN_ZH = {
    "milk": "牛奶/乳制品",
    "gluten": "小麦/麸质",
    "soybeans": "大豆制品",
    "nuts": "坚果类",
    "peanuts": "花生",
    "eggs": "蛋类",
    "seafood": "水产海鲜",
    "sesame": "芝麻",
}

FEATURE_ZH = {
    "ingredient_count": "原料种类数",
    "additives_n": "添加剂数量",
    "high_concern_additives": "高关注添加剂数",
    "additive_stack_index": "添加剂叠加指数",
    "has_traces": "交叉污染痕迹",
    "cross_rule_hits": "交叉规则命中数",
    "energy_kcal_100g": "热量密度(kcal)",
    "fat_100g": "脂肪含量",
    "saturated_fat_100g": "饱和脂肪",
    "sugars_100g": "游离糖负荷",
    "proteins_100g": "蛋白质含量",
    "sodium_100g": "钠/盐含量",
    "category_group": "食品品类特征",
    "baseline_risk_tier": "档口基础风险级",
    "prev_inspections": "历史巡检次数",
    "prev_high_risk_count": "历史高危/违规次数",
    "prev_avg_risk_score": "历史平均风险分",
    "prev_critical_rate": "历史关键违规率",
    "days_since_last": "距上次巡检天数",
    "city": "监管域基准",
    "facility_category": "档口业态类别",
    "inspection_category": "巡检业务类型",
}


def _model_version(checkpoint: str, stack: str, has_stack: bool) -> str:
    """One content digest per loaded classifier bundle, computed only at startup."""
    paths = [checkpoint]
    if has_stack:
        paths.extend(os.path.join(ARTIFACTS_DIR, stack + suffix) for suffix in (".ubj", "_meta.joblib"))
    version = hashlib.sha256()
    for path in paths:
        artifact = hashlib.sha256()
        with open(path, "rb") as stream:
            for part in iter(lambda: stream.read(1024 * 1024), b""):
                artifact.update(part)
        version.update(artifact.digest())
    return "sha256:" + version.hexdigest()


class ModelRegistry:
    def __init__(self):
        if os.getenv("DL_REQUIRE_CUDA") == "1" and not torch.cuda.is_available():
            raise RuntimeError("GPU inference requires CUDA. Check the NVIDIA driver and Docker GPU access.")
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.food_us_bundle = None
        self.food_cn_bundle = None
        self.insp_bundle = None
        self.semantic_encoder = None
        self.hazard_detector = None
        self.food_us_metrics = {}
        self.food_cn_metrics = {}
        self.food_metrics = {}
        self.insp_metrics = {}
        self.ocr_kv_metrics = {}
        self.ocr_ready = False

    def _load_xgb_stack(self, ubj_name: str, meta_name: str):
        ubj_path = os.path.join(ARTIFACTS_DIR, ubj_name)
        meta_path = os.path.join(ARTIFACTS_DIR, meta_name)
        if not (os.path.exists(ubj_path) and os.path.exists(meta_path)):
            return None, None
        clf = XGBClassifier()
        clf.load_model(ubj_path)
        meta = joblib.load(meta_path)
        return clf, meta

    def _load_food_bundle(self, ckpt_path: str, domain_tag: str = "us"):
        if not os.path.exists(ckpt_path):
            return None
        ckpt = torch.load(ckpt_path, map_location=self.device, weights_only=False)
        tok = SimpleFoodTokenizer.from_dict(ckpt["tokenizer"])
        sem_dim = int(ckpt.get("semantic_dim", 0))
        model = MultimodalFTTransformer(
            num_features=len(ckpt["num_cols"]),
            cat_cardinalities=[len(ckpt["cat_classes"])],
            vocab_size=len(tok.vocab),
            d_model=128, n_heads=4, n_tab_layers=3, max_len=tok.max_len,
            num_classes=4, num_aux_classes=4,
            num_multilabels=len(ckpt["allergen_cols"]),
            has_critical_head=False,
            decoupled_heads=bool(ckpt.get("decoupled_heads", False)),
            semantic_dim=sem_dim,
            dropout=0.0,
        ).to(self.device)
        model.load_state_dict(ckpt["model_state"])
        model.eval()
        xgb_clf, xgb_meta = self._load_xgb_stack(
            f"xgb_food_{domain_tag}.ubj",
            f"xgb_food_{domain_tag}_meta.joblib",
        )
        return {
            "version": _model_version(ckpt_path, f"xgb_food_{domain_tag}", xgb_clf is not None),
            "ckpt": ckpt,
            "tokenizer": tok,
            "model": model,
            "semantic_dim": sem_dim,
            "xgb": xgb_clf,
            "xgb_meta": xgb_meta,
        }

    def load_all(self):
        self.semantic_encoder = get_semantic_encoder()
        self.hazard_detector = ExternalHazardDetector()
        self.ocr_ready = _OCR_ENGINE is not None and load_layout_tagger() is not None

        us_ckpt = os.path.join(ARTIFACTS_DIR, "food_us_ft.pt")
        self.food_us_bundle = self._load_food_bundle(us_ckpt, "us")
        self.food_cn_bundle = self._load_food_bundle(os.path.join(ARTIFACTS_DIR, "food_cn_ft.pt"), "cn")

        insp_ckpt_path = os.path.join(ARTIFACTS_DIR, "inspection_multimodal_ft.pt")
        if os.path.exists(insp_ckpt_path):
            ckpt = torch.load(insp_ckpt_path, map_location=self.device, weights_only=False)
            tok = SimpleFoodTokenizer.from_dict(ckpt["tokenizer"])
            cat_cards = [len(ckpt["cat_encoders"][c]) for c in ckpt["cat_cols"]]
            sem_dim = int(ckpt.get("semantic_dim", 0))
            model = MultimodalFTTransformer(
                num_features=len(ckpt["num_cols"]),
                cat_cardinalities=cat_cards,
                vocab_size=len(tok.vocab),
                d_model=128, n_heads=4, n_tab_layers=3, max_len=tok.max_len,
                num_classes=4, num_aux_classes=0, num_multilabels=0,
                has_critical_head=True, decoupled_heads=False,
                semantic_dim=sem_dim, dropout=0.0,
            ).to(self.device)
            model.load_state_dict(ckpt["model_state"])
            model.eval()
            xgb_clf, xgb_meta = self._load_xgb_stack(
                "xgb_inspection.ubj",
                "xgb_inspection_meta.joblib",
            )
            self.insp_bundle = {
                "version": _model_version(insp_ckpt_path, "xgb_inspection", xgb_clf is not None),
                "ckpt": ckpt,
                "tokenizer": tok,
                "model": model,
                "semantic_dim": sem_dim,
                "xgb": xgb_clf,
                "xgb_meta": xgb_meta,
            }

        for attr, fname in [
            ("food_metrics", "food_metrics.json"),
            ("food_us_metrics", "food_us_metrics.json"),
            ("food_cn_metrics", "food_cn_metrics.json"),
            ("insp_metrics", "inspection_metrics.json"),
            ("ocr_kv_metrics", "ocr_kv_metrics.json"),
        ]:
            fpath = os.path.join(ARTIFACTS_DIR, fname)
            if os.path.exists(fpath):
                with open(fpath, "r", encoding="utf-8") as f:
                    setattr(self, attr, json.load(f))


registry = ModelRegistry()


@asynccontextmanager
async def lifespan(app: FastAPI):
    registry.load_all()
    # Exercise the same worker pool as the sync route before serving /ready. No inspection is saved.
    if registry.insp_bundle is not None:
        try:
            await to_thread.run_sync(_infer_inspection_internal, InspectionPredictRequest(
                facilityCategory="restaurant_general", violationText="启动预热，核对温控记录"))
        except Exception:
            logging.getLogger(__name__).exception("巡检模型预热失败，保留其他推理服务并标记巡检不可用")
            registry.insp_bundle = None
    # RapidOCR is shared. Queue scans outside the default pool used by /health and /predict.
    app.state.ocr_limiter = CapacityLimiter(1)
    yield


app = FastAPI(
    title="FoodSurveillance · AI 推理服务",
    description="基于 8 篇科学/顶刊文献重构的双域多模态食安推理、微生物动力学、ConText 否定识别与保形校准服务",
    version="2.5.0-rc.1",
    lifespan=lifespan,
)

MAX_OCR_IMAGE_BYTES = 5 * 1024 * 1024
DL_INTERNAL_TOKEN = os.environ.get("DL_INTERNAL_TOKEN", "").strip()


@app.middleware("http")
async def verify_internal_token(request: Request, call_next):
    if DL_INTERNAL_TOKEN and request.url.path.startswith("/predict/"):
        provided = (request.headers.get("X-Internal-Token") or "").strip()
        if provided != DL_INTERNAL_TOKEN:
            return JSONResponse(status_code=403, content={"detail": "未授权的内部推理调用"})
    return await call_next(request)


class InferenceRequest(BaseModel):
    # Non-finite features are not missing data. Reject them before feature building.
    model_config = ConfigDict(allow_inf_nan=False)


class DishPredictRequest(InferenceRequest):
    dishName: Optional[str] = ""
    category: Optional[str] = ""
    ingredients: Optional[List[str]] = []
    ingredientCount: Optional[int] = Field(default=3, ge=0)
    additivesCount: Optional[int] = Field(default=0, ge=0)
    highConcernAdditives: Optional[int] = None
    additiveStackIndex: Optional[float] = 0.0
    hasTraces: Optional[int] = None
    crossRuleHits: Optional[int] = Field(default=0, ge=0)
    maxCrossSeverity: Optional[int] = 0
    containsRaw: Optional[bool] = False
    storageHours: Optional[float] = Field(default=1.5, ge=0)
    envTemp: Optional[float] = 25.0
    stallHygieneScore: Optional[float] = Field(default=95.0, ge=0, le=100)
    facilityCategory: Optional[str] = "other"
    stallViolationCount: Optional[int] = Field(default=0, ge=0)
    userAllergenMatch: Optional[int] = 0
    userChronicConflict: Optional[int] = 0
    purineLoad: Optional[float] = 20.0
    glycemicLoad: Optional[float] = 30.0
    energyKcal100g: Optional[float] = None
    fat100g: Optional[float] = None
    saturatedFat100g: Optional[float] = None
    sugars100g: Optional[float] = None
    proteins100g: Optional[float] = None
    sodium100g: Optional[float] = None
    extraText: Optional[str] = ""
    dataDomain: Optional[str] = None

    @field_validator("dataDomain")
    @classmethod
    def validate_domain(cls, value: Optional[str]) -> Optional[str]:
        domain = (value or "").strip().upper()
        if domain and domain not in {"CN", "US"}:
            raise ValueError("Unknown food domain")
        return domain or None


class InspectionPredictRequest(InferenceRequest):
    dishName: Optional[str] = ""
    storageTemp: Optional[str] = ""
    facilityCategory: Optional[str] = "other"
    inspectionCategory: Optional[str] = "routine_cycle"
    baselineRiskTier: Optional[float] = Field(default=2.0, ge=1, le=3)
    prevInspections: Optional[float] = Field(default=2.0, ge=0)
    prevHighRiskCount: Optional[float] = Field(default=0.0, ge=0)
    prevAvgRiskScore: Optional[float] = Field(default=20.0, ge=0, le=100)
    prevCriticalRate: Optional[float] = Field(default=0.0, ge=0, le=1)
    daysSinceLast: Optional[float] = Field(default=90.0, ge=0)
    violationText: Optional[str] = ""


def _scale_num_from_ckpt(raw_vals: List[float], ckpt: dict) -> torch.Tensor:
    arr = np.array(raw_vals, dtype=np.float32)
    if ckpt.get("scaler_type") == "quantile" and "quantile_quantiles" in ckpt and "quantile_references" in ckpt:
        quantiles = np.asarray(ckpt["quantile_quantiles"], dtype=np.float64)
        refs = np.asarray(ckpt["quantile_references"], dtype=np.float64)
        out = np.zeros_like(arr, dtype=np.float32)
        for j in range(len(arr)):
            u = np.interp(float(arr[j]), quantiles[:, j], refs)
            out[j] = float(ndtri(np.clip(u, 1e-6, 1.0 - 1e-6)))
        normed = np.clip(out, -6.0, 6.0)
        return torch.tensor(normed, dtype=torch.float32).unsqueeze(0)

    m = np.array(ckpt["scaler_mean"], dtype=np.float32)
    raw_s = np.array(ckpt["scaler_scale"], dtype=np.float32)
    s = np.where(raw_s == 0, 1.0, raw_s)
    normed = (arr - m) / s
    return torch.tensor(normed, dtype=torch.float32).unsqueeze(0)


def _encode_semantic_vec(text_str: str, sem_dim: int) -> Optional[np.ndarray]:
    if sem_dim <= 0:
        return None
    if registry.semantic_encoder is not None and registry.semantic_encoder.loaded:
        return registry.semantic_encoder.encode_single(text_str)
    return np.zeros(sem_dim, dtype=np.float32)


def _fuse_with_xgb_stack(
    bundle: dict,
    ft_logits_np: np.ndarray,
    ft_temp: float,
    x_num_np: np.ndarray,
    x_cat_np: np.ndarray,
    text_str: str,
    sem_vec: Optional[np.ndarray],
):
    raw_probs = softmax_np(ft_logits_np, 1.0)[0]
    ft_probs = softmax_np(ft_logits_np, ft_temp)[0]
    ckpt = bundle["ckpt"]
    xgb_clf = bundle.get("xgb")
    xgb_meta = bundle.get("xgb_meta")
    q_per_class = ckpt.get("conformal_q_hat_per_class")
    q_marginal = float(ckpt.get("conformal_q_hat_marginal", 0.25))

    if xgb_clf is None or xgb_meta is None or sem_vec is None:
        return ft_probs, raw_probs, 1.0, q_per_class, q_marginal

    tfidf = xgb_meta["tfidf"]
    sem_svd = xgb_meta["sem_svd"]
    alpha_ft = float(xgb_meta.get("alpha_ft", 1.0))
    t_xgb = max(0.05, float(xgb_meta.get("xgb_temperature", 1.0)))
    t_ens = max(0.05, float(xgb_meta.get("ens_temperature", 1.0)))

    tf_mat = tfidf.transform([text_str])
    svd_mat = sem_svd.transform(sem_vec.reshape(1, -1))
    X_sp = hstack([csr_matrix(x_num_np), csr_matrix(x_cat_np), tf_mat, csr_matrix(svd_mat)]).tocsr()
    xgb_prob = xgb_clf.predict_proba(X_sp)[0]
    xgb_logits = np.log(np.clip(xgb_prob, 1e-6, 1.0))[None, :]
    xgb_cal_p = softmax_np(xgb_logits, t_xgb)[0]

    blended = np.clip(alpha_ft * ft_probs + (1.0 - alpha_ft) * xgb_cal_p, 1e-7, 1.0)
    ens_logits = np.log(blended)[None, :]
    ens_probs = softmax_np(ens_logits, t_ens)[0]
    ens_q_per_class = xgb_meta.get("ens_conformal_q_hat_per_class") or q_per_class
    ens_q_marginal = float(xgb_meta.get("ens_conformal_q_hat_marginal", q_marginal))
    return ens_probs, raw_probs, alpha_ft, ens_q_per_class, ens_q_marginal


def _eval_external_hazard(raw_text: str, sem_vec: Optional[np.ndarray]) -> dict:
    if registry.hazard_detector is not None and registry.hazard_detector.loaded:
        return registry.hazard_detector.inspect_text(raw_text, precomputed_emb=sem_vec)
    return {
        "externalHazardProb": 0.0,
        "flagged": False,
        "hazardCategory": "safe",
        "hazardCategoryZh": "常规安全食品/合格记录",
    }


ACUTE_HIGH_EXTERNAL_CATEGORIES = {
    "illegal_additive",
    "biological",
    "chemical",
    "foreign bodies",
    "organoleptic aspects",
}


def _apply_external_safety_floor(
    probs: np.ndarray,
    illegal_list: List[str],
    ext_res: dict,
    prob_threshold: float = 0.72,
):
    def _exp_risk(p: np.ndarray) -> float:
        return float(p[0] * 12.0 + p[1] * 36.0 + p[2] * 66.0 + p[3] * 94.0)

    out_p = probs.copy()
    if illegal_list:
        floor_c = np.array([0.005, 0.015, 0.10, 0.88], dtype=float)
        if _exp_risk(floor_c) > _exp_risk(out_p):
            out_p = 0.15 * out_p + 0.85 * floor_c
        return out_p / out_p.sum()

    ext_prob = float(ext_res.get("externalHazardProb", 0.0))
    ext_cat = str(ext_res.get("hazardCategory") or "")
    if ext_res.get("flagged") and ext_prob >= prob_threshold:
        if ext_cat in ACUTE_HIGH_EXTERNAL_CATEGORIES and ext_prob >= 0.84:
            floor_ext = np.array([0.01, 0.04, 0.25, 0.70], dtype=float)
        elif ext_prob >= 0.86:
            floor_ext = np.array([0.02, 0.10, 0.58, 0.30], dtype=float)
        else:
            floor_ext = np.array([0.05, 0.22, 0.60, 0.13], dtype=float)
        if _exp_risk(floor_ext) > _exp_risk(out_p):
            out_p = 0.20 * out_p + 0.80 * floor_ext
        return out_p / out_p.sum()
    return out_p


def _infer_inspection_internal(req: InspectionPredictRequest) -> dict:
    if missing_description(req.violationText):
        return {"predictedLevel": None, "confidence": None, "riskScore": None,
                "levelDescription": MISSING_NOTICE, "needsHumanReview": True,
                "evidenceStatus": "MISSING_DESCRIPTION", "predictionSet": [],
                "classProbabilities": {}}
    if registry.insp_bundle is None:
        return {}
    bundle = registry.insp_bundle
    ckpt = bundle["ckpt"]
    tok = bundle["tokenizer"]
    model = bundle["model"]

    x_num = _scale_num_from_ckpt([
        req.baselineRiskTier if req.baselineRiskTier is not None else 2.0,
        req.prevInspections if req.prevInspections is not None else 2.0,
        req.prevHighRiskCount if req.prevHighRiskCount is not None else 0.0,
        req.prevAvgRiskScore if req.prevAvgRiskScore is not None else 20.0,
        req.prevCriticalRate if req.prevCriticalRate is not None else 0.0,
        req.daysSinceLast if req.daysSinceLast is not None else 90.0,
    ], ckpt).to(registry.device)

    cat_enc = ckpt["cat_encoders"]
    city_idx = cat_enc["city"].index("NYC") if "NYC" in cat_enc["city"] else 0
    fac_val = req.facilityCategory or "other"
    if fac_val not in cat_enc["facility_category"]:
        fac_val = "other"
    insp_val = req.inspectionCategory or "routine_cycle"
    fac_idx = cat_enc["facility_category"].index(fac_val) if fac_val in cat_enc["facility_category"] else 0
    insp_idx = cat_enc["inspection_category"].index(insp_val) if insp_val in cat_enc["inspection_category"] else 0
    x_cat = torch.tensor([[city_idx, fac_idx, insp_idx]], dtype=torch.long, device=registry.device)

    evidence, requires_review = inspection_evidence(req.violationText or "")
    raw_insp_text = " ".join([evidence, req.dishName or "", req.storageTemp or ""]).strip()
    ctx = analyze_context_assertions(raw_insp_text)
    illegal_list = list(ctx.get("presentIllegalSubstances", []))
    text_en = (CLEAN_INSPECTION_TEXT if not evidence and not requires_review
               else translate_inspection_evidence(evidence, req.dishName, req.storageTemp))
    ids, tokens = tok.encode(text_en)
    input_ids = torch.tensor([ids], dtype=torch.long, device=registry.device)

    sem_dim = int(bundle.get("semantic_dim", 0))
    sem_vec_model = _encode_semantic_vec(text_en, sem_dim)
    sem_t = (
        torch.tensor(sem_vec_model, dtype=torch.float32, device=registry.device).unsqueeze(0)
        if sem_vec_model is not None
        else None
    )

    temp = max(0.05, float(ckpt.get("temperature", 1.0)))
    with torch.no_grad():
        out = model(x_num, x_cat, input_ids, sem_emb=sem_t)
        logits_np = out["risk_logits"].cpu().numpy()
        score_pred = float(out["score_pred"][0].cpu().item())
        crit_prob = float(torch.sigmoid(out["critical_logit"][0]).cpu().item())
        feat_attn = out["feature_attn"][0].cpu().numpy()
        tok_attn = out["token_attn"][0].cpu().numpy()

    ascii_text = " ".join(ch for ch in text_en.split() if ch.isascii()) or MISSING_TEXT
    probs, raw_probs, alpha_ft, q_per_class, q_marginal = _fuse_with_xgb_stack(
        bundle,
        logits_np,
        temp,
        x_num.cpu().numpy(),
        x_cat.cpu().numpy(),
        # 对在纯英文巡检语料上训练的 XGBoost TF-IDF/SVD 流传入清洗后的纯英文归一化描述，防止中英混杂字符偏移
        ascii_text,
        sem_vec_model if text_en.isascii() else _encode_semantic_vec(ascii_text, sem_dim),
    )
    ext_res = _eval_external_hazard(raw_insp_text, None)
    # 若 ConText 与双语映射器已核验该巡检备注为纯粹的合规/未检出复核句且无任何阳性非法或高危项，
    # 屏蔽词袋探针对“未检出XXX”字符 n-gram 的假阳性兜底
    is_verified_clean_cn = (
        text_en == CLEAN_INSPECTION_TEXT
        and not illegal_list
        and not ctx.get("presentHighAdditives")
    )
    if is_verified_clean_cn:
        ext_res = {
            "externalHazardProb": 0.0,
            "flagged": False,
            "hazardCategory": "safe",
            "hazardCategoryZh": "常规安全食品/合格记录",
        }
    probs = _apply_external_safety_floor(probs, illegal_list, ext_res, prob_threshold=0.72)

    best_idx = int(np.argmax(probs))
    expected_score = float(probs[0] * 12.0 + probs[1] * 36.0 + probs[2] * 66.0 + probs[3] * 94.0)
    calibrated_score = 0.70 * expected_score + 0.30 * score_pred
    if illegal_list:
        calibrated_score = max(calibrated_score, 86.0)
    elif ext_res.get("flagged") and float(ext_res.get("externalHazardProb", 0.0)) >= 0.84 and str(ext_res.get("hazardCategory") or "") in ACUTE_HIGH_EXTERNAL_CATEGORIES:
        calibrated_score = max(calibrated_score, 80.0)
    elif ext_res.get("flagged") and float(ext_res.get("externalHazardProb", 0.0)) >= 0.72:
        calibrated_score = max(calibrated_score, 62.0)
    calibrated_crit = max(crit_prob, float(probs[2] * 0.7 + probs[3]))

    cp_dec = predict_conformal_decision(
        probs,
        CLASS_NAMES,
        q_hat_per_class=q_per_class,
        q_hat_marginal=q_marginal,
    )

    attn_keys = ckpt["num_cols"] + ckpt["cat_cols"]
    raw_feat_attn = {
        attn_keys[i]: float(feat_attn[i])
        for i in range(len(attn_keys))
        if attn_keys[i] != "city"
    }
    attn_total = sum(raw_feat_attn.values()) or 1.0
    feat_attn_map = {
        FEATURE_ZH.get(k, k): round(v / attn_total, 4)
        for k, v in raw_feat_attn.items()
    }
    feat_attn_map = dict(sorted(feat_attn_map.items(), key=lambda x: x[1], reverse=True))

    return {
        "predictedLevel": CLASS_NAMES[best_idx],
        "levelDescription": ("描述中存在需要核实的内容，请核对原文后人工定级。"
                             if requires_review else CLASS_DESC[CLASS_NAMES[best_idx]]),
        "confidence": round(float(probs[best_idx]), 4),
        "rawConfidence": round(float(raw_probs[best_idx]), 4),
        "calibrationTemperature": round(temp, 4),
        "uncertaintyEntropy": cp_dec["uncertaintyEntropy"],
        "predictionSet": cp_dec["predictionSet"],
        "needsHumanReview": bool(cp_dec["needsHumanReview"] or requires_review),
        "modelVersion": bundle.get("version"),
        "reviewReasons": cp_dec["reviewReasons"] + (["TEXT_REVIEW"] if requires_review else []),
        "reviewThresholds": cp_dec["reviewThresholds"],
        "riskScore": round(min(100.0, max(0.0, calibrated_score)), 1),
        "criticalProbability": round(min(1.0, max(0.0, calibrated_crit)), 4),
        "classProbabilities": {CLASS_NAMES[i]: round(float(probs[i]), 4) for i in range(4)},
        "featureAttentions": feat_attn_map,
        "tokenAttentions": format_token_attentions(
            tokens,
            tok_attn.tolist(),
            top_k=8,
            candidate_terms=[req.dishName or "", req.storageTemp or ""],
        ),
        "negatedClaims": list(ctx.get("negatedClaims", [])),
        "externalHazardProb": ext_res["externalHazardProb"],
        "externalHazardCategory": ext_res["hazardCategory"],
        "externalHazardCategoryZh": ext_res["hazardCategoryZh"],
        "ensembleAlphaFt": alpha_ft,
        "semanticEncoderUsed": bool(registry.semantic_encoder and registry.semantic_encoder.loaded),
        "modelArchitecture": (
            f"FT-Transformer + XGBoost Stacking (Inspection · α={alpha_ft:.2f})"
            if bundle.get("xgb") is not None
            else "MultimodalFTTransformer-Inspection (PyTorch + Cross-Attention)"
        ),
    }


@app.get("/health")
def health():
    bundles = (registry.food_cn_bundle, registry.food_us_bundle, registry.insp_bundle)
    components = {
        "cnFoodModelLoaded": registry.food_cn_bundle is not None,
        "usFoodModelLoaded": registry.food_us_bundle is not None,
        "inspectionModelLoaded": registry.insp_bundle is not None,
        "semanticEncoderLoaded": bool(registry.semantic_encoder and registry.semantic_encoder.loaded),
        "hazardDetectorLoaded": bool(registry.hazard_detector and registry.hazard_detector.loaded),
        "xgbLoaded": all(b is not None and b["xgb"] is not None and b["xgb_meta"] is not None for b in bundles),
        "ocrLoaded": registry.ocr_ready,
    }
    return {
        "status": "UP" if all(components.values()) else "DEGRADED",
        "device": str(registry.device),
        "cudaAvailable": torch.cuda.is_available(),
        "gpuName": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU",
        "foodModelLoaded": registry.food_us_bundle is not None or registry.food_cn_bundle is not None,
        **components,
    }


@app.get("/ready")
def ready():
    state = health()
    return JSONResponse(status_code=200 if state["status"] == "UP" else 503, content=state)


def _resolve_dish_domain(req: DishPredictRequest):
    explicit = (req.dataDomain or "").strip().upper()
    if explicit in ("CN", "US"):
        domain = explicit
    else:
        combined = " ".join([
            req.dishName or "",
            req.category or "",
            " ".join(req.ingredients or []),
            req.extraText or "",
        ])
        if "off-" in combined.lower() or "nutri-" in combined.lower():
            domain = "US"
        else:
            cjk_cnt = sum(1 for ch in combined if "\u4e00" <= ch <= "\u9fff")
            ascii_cnt = sum(1 for ch in combined if ch.isascii() and ch.isalpha())
            domain = "CN" if (cjk_cnt >= 2 and cjk_cnt * 2 >= ascii_cnt or cjk_cnt >= 4) else "US"

    # 缺少对应域的模型时由调用方明确降级，避免静默切换到另一个域。
    return domain, registry.food_cn_bundle if domain == "CN" else registry.food_us_bundle


def _infer_dish_internal(req: DishPredictRequest) -> dict:
    routed_domain, bundle = _resolve_dish_domain(req)
    if bundle is None:
        raise HTTPException(status_code=503, detail="Food model not loaded")

    ckpt = bundle["ckpt"]
    tok = bundle["tokenizer"]
    model = bundle["model"]

    ingredients = req.ingredients or []
    ing_count = req.ingredientCount if req.ingredientCount is not None else max(1, len(ingredients))
    add_count = req.additivesCount if req.additivesCount is not None else 0
    add_stack = req.additiveStackIndex if req.additiveStackIndex is not None else 0.0
    cross_hits = req.crossRuleHits if req.crossRuleHits is not None else 0
    max_sev = req.maxCrossSeverity if req.maxCrossSeverity is not None else 0
    contains_raw = bool(req.containsRaw) if req.containsRaw is not None else False
    storage_hours = req.storageHours if req.storageHours is not None else 1.5
    env_temp = req.envTemp if req.envTemp is not None else 25.0
    hygiene = req.stallHygieneScore if req.stallHygieneScore is not None else 95.0
    viol_count = req.stallViolationCount if req.stallViolationCount is not None else 0
    allergen_match = req.userAllergenMatch if req.userAllergenMatch is not None else 0
    purine = req.purineLoad if req.purineLoad is not None else 20.0
    glycemic = req.glycemicLoad if req.glycemicLoad is not None else 30.0

    cat_group = map_off_category_from_zh(req.category or "")
    source_parts = [
        str(p).strip()
        for p in [req.dishName or "", req.category or "", *ingredients, req.extraText or ""]
        if p is not None and str(p).strip()
    ]
    source_blob = "，".join(source_parts)
    ing_blob = source_blob.lower()

    # Harkema (2009) ConText 否定作用域判定（逗号隔断每个配料/宣称，防跨项误否定）
    ctx = analyze_context_assertions(source_blob)
    negated_claims: List[str] = list(ctx["negatedClaims"])
    kinetics_blob = source_blob
    for nc in negated_claims:
        if nc:
            kinetics_blob = kinetics_blob.replace(nc, "")
    kinetics_ing_blob = kinetics_blob.lower()
    has_traces = req.hasTraces if req.hasTraces is not None else (
        1 if (ctx["hasUncertainTraces"] or cross_hits > 0 or contains_raw) else 0
    )

    high_concern_kw = ("亚硝酸", "日落黄", "苯甲酸", "柠檬黄", "阿斯巴甜", "氢化植物油", "溴酸", "糖精", "浓汤复合", "nitrite", "benzoate")
    if req.highConcernAdditives is not None:
        high_add = req.highConcernAdditives
    elif ctx["presentHighAdditives"] or ctx["negatedAdditives"]:
        high_add = len(ctx["presentHighAdditives"])
    else:
        high_add = sum(1 for ing in ingredients if any(k in ing.lower() for k in high_concern_kw))

    cat_defaults = {
        "dairy": (310.0, 25.0, 14.0, 2.0, 18.0, 0.45) if any(k in ing_blob for k in ("奶酪", "芝士", "黄油", "奶油", "cheese", "butter", "cream", "brie")) else (52.0, 1.8, 1.0, 4.8, 3.5, 0.05),
        "fruits_vegetables": (42.0, 1.2, 0.2, 3.5, 2.0, 0.12),
        "beverages": (22.0, 0.1, 0.0, 1.2, 0.5, 0.03) if any(k in ing_blob for k in ("无糖", "无蔗糖", "茶", "tea", "water", "咖啡", "coffee")) else (48.0, 1.2, 0.6, 8.2, 1.5, 0.04),
        "sauces_condiments": (35.0, 0.3, 0.0, 4.2, 1.5, 0.12) if any(k in ing_blob for k in ("passata", "番茄", "tomato")) else ((115.0, 3.5, 0.6, 5.5, 3.0, 0.82) if any(k in ing_blob for k in ("酱油", "豆瓣", "辣酱", "蚝油", "咸")) else (85.0, 2.5, 0.4, 4.5, 2.0, 0.32)),
        "meat_poultry_seafood": (210.0, 13.0, 4.5, 1.8, 17.0, 0.92) if any(k in ing_blob for k in ("腊", "火腿", "香肠", "卤", "bacon", "sausage", "ham", "surimi")) else (135.0, 5.5, 1.6, 0.8, 18.5, 0.22),
        "snacks_sweets": (395.0, 15.0, 6.5, 28.0, 4.5, 0.28) if any(k in ing_blob for k in ("糖", "巧克力", "糕", "饼", "酥", "candy", "chocolate", "cookie", "cake")) else (260.0, 6.5, 1.8, 12.0, 6.5, 0.16),
        "bakery_grains": (210.0, 4.0, 1.0, 3.5, 7.5, 0.26),
        "plant_protein_nuts": (185.0, 8.5, 1.4, 2.5, 13.0, 0.18),
    }
    def_kcal, def_fat, def_sat, def_sugar, def_prot, def_na = cat_defaults.get(
        cat_group, (115.0, 5.2, 1.4, 2.4, 7.5, 0.28)
    )
    if glycemic > 50.0:
        def_sugar = max(def_sugar, min(40.0, glycemic * 0.28))
    if ctx["hasSugarFlag"]:
        def_sugar = max(def_sugar, 16.5)
        def_kcal = max(def_kcal, 180.0)
    if any(k in ing_blob for k in ("腊", "火腿", "咸鱼", "泡菜", "榨菜", "bacon", "cured")):
        def_na = max(def_na, 1.15)
    elif high_add > 0:
        def_na = max(def_na, min(1.1, def_na + 0.15 * high_add))
    if purine > 45.0:
        def_prot = max(def_prot, 14.0)

    est_sugars = req.sugars100g if req.sugars100g is not None else def_sugar
    est_sodium = req.sodium100g if req.sodium100g is not None else def_na
    est_kcal = req.energyKcal100g if req.energyKcal100g is not None else def_kcal
    est_fat = req.fat100g if req.fat100g is not None else def_fat
    est_sat_fat = req.saturatedFat100g if req.saturatedFat100g is not None else def_sat
    est_protein = req.proteins100g if req.proteins100g is not None else def_prot

    x_num = _scale_num_from_ckpt([
        float(max(1, ing_count)),
        float(add_count),
        float(high_add),
        float(add_stack),
        float(has_traces),
        float(cross_hits),
        float(est_kcal),
        float(est_fat),
        float(est_sat_fat),
        float(est_sugars),
        float(est_protein),
        float(est_sodium),
    ], ckpt).to(registry.device)

    cat_classes = ckpt["cat_classes"]
    cat_idx = cat_classes.index(cat_group) if cat_group in cat_classes else 0
    x_cat = torch.tensor([[cat_idx]], dtype=torch.long, device=registry.device)

    text_en = translate_food_text(req.dishName or "", req.category or "", ingredients, req.extraText or "")
    ids, tokens = tok.encode(text_en)
    input_ids = torch.tensor([ids], dtype=torch.long, device=registry.device)

    sem_dim = int(bundle.get("semantic_dim", 0))
    sem_vec_model = _encode_semantic_vec(text_en, sem_dim)
    sem_t = (
        torch.tensor(sem_vec_model, dtype=torch.float32, device=registry.device).unsqueeze(0)
        if sem_vec_model is not None
        else None
    )

    temp = max(0.05, float(ckpt.get("temperature", 1.0)))
    with torch.no_grad():
        out = model(x_num, x_cat, input_ids, sem_emb=sem_t)
        logits_np = out["risk_logits"].cpu().numpy()
        nova_probs = F.softmax(out["aux_logits"], dim=-1)[0].cpu().numpy()
        allergen_probs = torch.sigmoid(out["multilabel_logits"][0]).cpu().numpy()
        score_pred = float(out["score_pred"][0].cpu().item())
        feat_attn = out["feature_attn"][0].cpu().numpy()
        tok_attn = out["token_attn"][0].cpu().numpy()

    food_probs, raw_probs, alpha_ft, q_per_class, q_marginal = _fuse_with_xgb_stack(
        bundle, logits_np, temp, x_num.cpu().numpy(), x_cat.cpu().numpy(), text_en, sem_vec_model
    )
    illegal_list = list(ctx.get("presentIllegalSubstances", []))
    ext_res = _eval_external_hazard(source_blob, None)

    # ------------------------------------------------------------------
    # Baranyi 1994 + Baranyi 2017 B-line + Rosso Gamma 预测微生物动力学引擎
    # ------------------------------------------------------------------
    kin = evaluate_microbial_risk(
        cat_group=cat_group,
        contains_raw=contains_raw,
        storage_hours=storage_hours,
        env_temp=env_temp,
        extra_text=req.extraText or "",
        ing_blob=kinetics_ing_blob,
        sodium_100g=float(est_sodium),
        sugars_100g=float(est_sugars),
    )
    bio_intensity = float(kin["riskIntensity"])
    spoilage_probs = np.asarray(kin["spoilageProbabilities"], dtype=float)
    kin_public = {k: v for k, v in kin.items() if k != "spoilageProbabilities"}

    violation_hints = []
    if kin["dangerZoneFlag"]:
        if contains_raw:
            violation_hints.append("raw food cold holding temperature violation")
        else:
            violation_hints.append("time temperature abuse improper storage")
    if viol_count >= 2:
        violation_hints.append("prior hygiene violation cross contamination")

    def _expected_risk(p: np.ndarray) -> float:
        return float(p[0] * 12.0 + p[1] * 36.0 + p[2] * 66.0 + p[3] * 94.0)

    merged_probs = food_probs.copy()
    if violation_hints:
        insp_res = _infer_inspection_internal(InspectionPredictRequest(
            dishName=req.dishName or "",
            facilityCategory=req.facilityCategory or "other",
            prevAvgRiskScore=max(5.0, 100.0 - hygiene),
            prevHighRiskCount=float(viol_count),
            prevCriticalRate=min(1.0, viol_count * 0.25),
            violationText=" ".join(violation_hints),
        ))
        if insp_res:
            insp_p = np.array([insp_res["classProbabilities"][c] for c in CLASS_NAMES])
            if _expected_risk(insp_p) > _expected_risk(merged_probs):
                merged_probs = 0.65 * merged_probs + 0.35 * insp_p

    # 物理单调安全向上融合约束：仅当 Baranyi/Rosso 腐败概率显著高于静息风险时托底抬升
    if bio_intensity > 0.02 and _expected_risk(spoilage_probs) > _expected_risk(merged_probs):
        blend_alpha = min(0.95, 0.30 + 0.65 * bio_intensity)
        merged_probs = (1.0 - blend_alpha) * merged_probs + blend_alpha * spoilage_probs

    # 毒理相克 / 过敏原强安全兜底校准
    if allergen_match > 0 or max_sev >= 4:
        sev_floor = np.array([0.01, 0.02, 0.12, 0.85]) * (1.0 - 0.85 * bio_intensity) + np.array([0.00, 0.01, 0.03, 0.96]) * (0.85 * bio_intensity)
        if _expected_risk(sev_floor) > _expected_risk(merged_probs):
            merged_probs = 0.25 * merged_probs + 0.75 * sev_floor
    elif max_sev == 3:
        sev3_floor = np.array([0.02, 0.06, 0.26, 0.66])
        if _expected_risk(sev3_floor) > _expected_risk(merged_probs):
            merged_probs = 0.40 * merged_probs + 0.60 * sev3_floor
    elif cross_hits >= 1 and np.argmax(merged_probs) == 0:
        cross_floor = np.array([0.18, 0.62, 0.18, 0.02])
        if _expected_risk(cross_floor) > _expected_risk(merged_probs):
            merged_probs = cross_floor

    merged_probs = _apply_external_safety_floor(merged_probs, illegal_list, ext_res, prob_threshold=0.72)
    merged_probs = merged_probs / merged_probs.sum()
    best_idx = int(np.argmax(merged_probs))

    prob_score = float(
        merged_probs[0] * 12.0 + merged_probs[1] * 36.0 + merged_probs[2] * 66.0 + merged_probs[3] * 94.0
    )
    blended_score = 0.65 * prob_score + 0.35 * score_pred
    # 当动态微生物增殖、交叉毒理冲突或过敏原风险把综合概率显著抬升时，禁止静态配方回归头把高危分下拉至错位区间
    if bio_intensity > 0.05 or max_sev >= 3 or allergen_match > 0 or violation_hints:
        final_score = max(blended_score, prob_score)
    else:
        final_score = blended_score
    if illegal_list:
        final_score = max(final_score, 86.0)
    elif ext_res.get("flagged") and float(ext_res.get("externalHazardProb", 0.0)) >= 0.84 and str(ext_res.get("hazardCategory") or "") in ACUTE_HIGH_EXTERNAL_CATEGORIES:
        final_score = max(final_score, 80.0)
    elif ext_res.get("flagged") and float(ext_res.get("externalHazardProb", 0.0)) >= 0.72:
        final_score = max(final_score, 62.0)

    # ------------------------------------------------------------------
    # Angelopoulos & Bates (2021) Split Class-Conditional 保形决策集 + CRC
    # ------------------------------------------------------------------
    cp_dec = predict_conformal_decision(
        merged_probs,
        CLASS_NAMES,
        q_hat_per_class=q_per_class,
        q_hat_marginal=q_marginal,
    )
    allergen_crc_cutoff = float(ckpt.get("allergen_crc_cutoff", 0.5))

    attn_keys = ckpt["num_cols"] + ckpt["cat_cols"]
    feat_attn_map = {
        FEATURE_ZH.get(attn_keys[i], attn_keys[i]): round(float(feat_attn[i]), 4)
        for i in range(len(attn_keys))
    }
    feat_attn_map = dict(sorted(feat_attn_map.items(), key=lambda x: x[1], reverse=True)[:8])

    allergen_cols = ckpt["allergen_cols"]
    negated_all_zh = set(ctx["negatedAllergens"]) - set(ctx["presentAllergens"]) - set(ctx["mayContainAllergens"])
    allergen_map = {}
    for i in range(len(allergen_cols)):
        zh_name = ALLERGEN_ZH.get(allergen_cols[i], allergen_cols[i])
        prob_val = float(allergen_probs[i])
        # ConText 明确否定的过敏原 (如 "不含花生") 按声明进行风险压降，不再产生高概率误报
        if zh_name in negated_all_zh or (zh_name == "水产海鲜" and "海鲜/水产" in negated_all_zh):
            prob_val = min(prob_val, 0.02)
        allergen_map[zh_name] = round(prob_val, 4)
    allergen_map = dict(sorted(allergen_map.items(), key=lambda x: x[1], reverse=True))
    # The historical OFF head was trained with nuts matching peanuts. Withhold that
    # particular output if unsupported, without asserting absence or lowering the risk score.
    declared = set(ctx["presentAllergens"]) | set(ctx["mayContainAllergens"])
    uncertain_nuts = (routed_domain == "US" and "花生" in declared and "坚果类" not in declared
                      and "坚果类" not in negated_all_zh and not ckpt.get("independent_nut_labels"))
    if uncertain_nuts:
        allergen_map.pop("坚果类", None)

    return {
        "predictedLevel": CLASS_NAMES[best_idx],
        "levelDescription": (CLASS_DESC[CLASS_NAMES[best_idx]] +
                             (" 花生与树坚果需分别核对，当前树坚果声明不明。" if uncertain_nuts else "")),
        "confidence": round(float(merged_probs[best_idx]), 4),
        "rawConfidence": round(float(raw_probs[best_idx]), 4),
        "calibrationTemperature": round(temp, 4),
        "uncertaintyEntropy": cp_dec["uncertaintyEntropy"],
        "predictionSet": cp_dec["predictionSet"],
        "needsHumanReview": bool(cp_dec["needsHumanReview"] or uncertain_nuts),
        "modelVersion": bundle.get("version"),
        "reviewReasons": cp_dec["reviewReasons"] + (["NUT_DECLARATION"] if uncertain_nuts else []),
        "reviewThresholds": cp_dec["reviewThresholds"],
        "allergenCrcCutoff": round(allergen_crc_cutoff, 4),
        "riskScore": round(min(100.0, max(0.0, final_score)), 1),
        "classProbabilities": {CLASS_NAMES[i]: round(float(merged_probs[i]), 4) for i in range(4)},
        "featureAttentions": feat_attn_map,
        "tokenAttentions": format_token_attentions(
            tokens,
            tok_attn.tolist(),
            top_k=8,
            candidate_terms=[req.category or "", *ingredients, *(str(req.extraText or "").split())],
        ),
        "predictedAllergens": allergen_map,
        "novaProcessingLevel": int(np.argmax(nova_probs)) + 1,
        "routedDomain": routed_domain,
        "negatedClaims": negated_claims,
        "microbialKinetics": kin_public,
        "externalHazardProb": ext_res["externalHazardProb"],
        "externalHazardCategory": ext_res["hazardCategory"],
        "externalHazardCategoryZh": ext_res["hazardCategoryZh"],
        "ensembleAlphaFt": alpha_ft,
        "semanticEncoderUsed": bool(registry.semantic_encoder and registry.semantic_encoder.loaded),
        "modelArchitecture": (
            f"FT-Transformer+MiniLM-CN + XGBoost (α={alpha_ft:.2f})"
            if routed_domain == "CN"
            else f"FT-Transformer+MiniLM-US + XGBoost (α={alpha_ft:.2f})"
        ),
    }


@app.post("/predict/dish")
def predict_dish(req: DishPredictRequest):
    return _infer_dish_internal(req)


@app.post("/predict/ocr-label")
async def predict_ocr_label(file: UploadFile = File(...)):
    return await to_thread.run_sync(_scan_label, file.file, limiter=app.state.ocr_limiter)


def _scan_label(stream: BinaryIO) -> dict:
    image_bytes = stream.read(MAX_OCR_IMAGE_BYTES + 1)
    if not image_bytes:
        raise HTTPException(status_code=400, detail="上传图片内容为空")
    if len(image_bytes) > MAX_OCR_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="上传图片体积超过 5MB 上限，请压缩后重试")
    try:
        ocr_layout = extract_ocr_with_layout(image_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    lines = ocr_layout.get("lines") or []
    if not lines:
        raise HTTPException(status_code=400, detail="未能在图片中识别出清晰的中文或英文配料文字，请上传更清晰的配料表图片")
    parsed = parse_label_lines(lines, nutrition_kv=ocr_layout.get("nutritionKv"))
    if not parsed["hasIngredientList"]:
        raise HTTPException(status_code=422, detail="未识别到可信配料表，请补拍包含配料标题和完整配料的区域")
    pred_req = DishPredictRequest(**parsed["predictPayload"])
    ml_prediction = _infer_dish_internal(pred_req)
    return {
        "ocrLines": parsed["ocrLines"],
        "hasIngredientList": True,
        "extractedText": parsed["extractedText"],
        "detectedIngredients": parsed["detectedIngredients"],
        "highConcernAdditives": parsed["highConcernAdditives"],
        "matchedAllergenHints": parsed["matchedAllergenHints"],
        "negatedClaims": parsed.get("negatedClaims", []),
        "negatedAllergens": parsed.get("negatedAllergens", []),
        "negatedAdditives": parsed.get("negatedAdditives", []),
        "mayContainAllergens": parsed.get("mayContainAllergens", []),
        "mayContainClaims": parsed.get("mayContainClaims", []),
        "presentIllegalSubstances": parsed.get("presentIllegalSubstances", []),
        "extractedNutrition": parsed.get("extractedNutrition"),
        "mlPrediction": ml_prediction,
    }


@app.post("/predict/inspection")
def predict_inspection(req: InspectionPredictRequest):
    if registry.insp_bundle is None:
        raise HTTPException(status_code=503, detail="Inspection model not loaded")
    return _infer_inspection_internal(req)


def _format_domain_metrics_payload(raw_m: dict, domain_label: str) -> dict:
    if not raw_m:
        return {}
    fl = raw_m.get("flagship_model", {})
    hist = [
        {
            "epoch": h["epoch"],
            "trainLoss": h["train_loss"],
            "valLoss": h["val_loss"],
            "valAccuracy": h["val_accuracy"],
            "valF1": h["val_f1"],
        }
        for h in raw_m.get("training_history", [])
    ]
    bms = [
        {
            "modelName": item.get("model_name"),
            "datasetDomain": domain_label,
            "accuracy": item.get("accuracy"),
            "macroF1": item.get("macro_f1"),
            "rocAuc": item.get("roc_auc"),
            "latencyMs": item.get("latency_ms"),
        }
        for item in raw_m.get("benchmarks", [])
    ]
    feat_zh = {
        FEATURE_ZH.get(k, k): v
        for k, v in raw_m.get("global_feature_attentions", {}).items()
    }
    exp_raw = raw_m.get("explainability_validation")
    exp_out = None
    if isinstance(exp_raw, dict):
        exp_out = dict(exp_raw)
        if isinstance(exp_raw.get("permutationImportances"), dict):
            exp_out["permutationImportances"] = {
                FEATURE_ZH.get(k, k): v for k, v in exp_raw["permutationImportances"].items()
            }

    return {
        "domainCode": raw_m.get("domain_code", ""),
        "modelName": fl.get("model_name", "MultimodalFTTransformer (PyTorch)"),
        "datasetSource": raw_m.get("dataset_source", domain_label),
        "trainSamples": raw_m.get("train_samples", 0),
        "valSamples": raw_m.get("val_samples", 0),
        "testSamples": raw_m.get("test_samples"),
        "accuracy": fl.get("accuracy"),
        "macroF1": fl.get("macro_f1"),
        "rocAuc": fl.get("roc_auc"),
        "confusionMatrix": fl.get("confusion_matrix", []),
        "trainingHistory": hist,
        "benchmarkComparisons": bms,
        "featureImportances": feat_zh,
        "auxTasks": raw_m.get("aux_tasks", {}),
        "calibration": raw_m.get("calibration"),
        "conformal": raw_m.get("conformal"),
        "allergenCrc": raw_m.get("allergen_crc"),
        "explainabilityValidation": exp_out,
        "semevalHierarchical": raw_m.get("semeval_hierarchical"),
        "negationStressTest": raw_m.get("negation_stress_test"),
        "ablationStudies": raw_m.get("ablation_studies"),
        "semanticEncoder": raw_m.get("semantic_encoder"),
        "ensembleFusion": raw_m.get("ensemble_fusion"),
    }


def _load_json_if_exists(fname: str) -> Optional[dict]:
    p = os.path.join(ARTIFACTS_DIR, fname)
    if not os.path.exists(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


@app.get("/metrics")
def get_metrics():
    combined = registry.food_metrics or {}
    domains = combined.get("domain_models") or {}
    us_raw = registry.food_us_metrics or domains.get("US") or (
        combined if combined.get("domain_code") == "US" else {})
    cn_raw = registry.food_cn_metrics or domains.get("CN") or {}
    if us_raw.get("domain_code", "US") != "US":
        us_raw = {}
    if cn_raw.get("domain_code", "CN") != "CN":
        cn_raw = {}
    food_m = registry.food_metrics or us_raw
    insp_m = registry.insp_metrics

    us_payload = _format_domain_metrics_payload(us_raw, "Open Food Facts (美方独立域)")
    cn_payload = _format_domain_metrics_payload(cn_raw, "中国食物成分与菜谱 (中方独立域)")

    benchmarks = list(us_payload.get("benchmarkComparisons", []))
    for item in insp_m.get("benchmarks", []):
        benchmarks.append({
            "modelName": item.get("model_name"),
            "datasetDomain": "NYC + Chicago (餐饮巡检)",
            "accuracy": item.get("accuracy"),
            "macroF1": item.get("macro_f1"),
            "rocAuc": item.get("roc_auc"),
            "latencyMs": item.get("latency_ms"),
        })

    cross_city = {}
    for k, v in insp_m.get("cross_city_generalization", {}).items():
        cross_city[k] = {
            "trainCity": v.get("train_city"),
            "testCity": v.get("test_city"),
            "accuracy": v.get("accuracy"),
            "macroF1": v.get("macro_f1"),
            "rocAuc": v.get("roc_auc"),
            "testSamples": v.get("test_samples"),
            "zeroShot": v.get("zero_shot"),
            "quantileCoralAligned": v.get("quantile_coral_aligned"),
            "fewShotCalibrated": v.get("few_shot_calibrated"),
        }

    domain_models = {}
    if us_payload:
        domain_models["US"] = us_payload
    if cn_payload:
        domain_models["CN"] = cn_payload

    ext_base = _load_json_if_exists("external_audit_baseline.json")
    ext_upg = _load_json_if_exists("external_audit_upgraded.json")
    ext_audit = {"baseline": ext_base, "upgraded": ext_upg} if (ext_base or ext_upg) else None
    ocr_kv_m = _load_json_if_exists("ocr_kv_metrics.json") or registry.ocr_kv_metrics

    return {
        "modelName": "MultimodalFTTransformer + MiniLM + XGBoost Stacking (CN+US+Inspection)",
        "version": "4.0.0-PretrainedStacking",
        "framework": f"PyTorch {torch.__version__} + MiniLM + XGBoost + FastAPI ({torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU'})",
        "accuracy": us_payload.get("accuracy"),
        "macroF1": us_payload.get("macroF1"),
        "rocAuc": us_payload.get("rocAuc"),
        "nEstimators": 3,
        "datasetSource": f"{food_m.get('dataset_source', '')} | {insp_m.get('dataset_source', '')}".strip(" |"),
        "featureImportances": us_payload.get("featureImportances", {}),
        "confusionMatrix": us_payload.get("confusionMatrix", []),
        "trainingHistory": us_payload.get("trainingHistory", []),
        "benchmarkComparisons": benchmarks,
        "auxTasks": us_payload.get("auxTasks", {}),
        "crossCityGeneralization": cross_city,
        "domainBreakdown": food_m.get("domain_breakdown", {}),
        "domainModels": domain_models,
        "calibration": us_payload.get("calibration"),
        "conformal": us_payload.get("conformal"),
        "allergenCrc": us_payload.get("allergenCrc"),
        "explainabilityValidation": us_payload.get("explainabilityValidation"),
        "semevalHierarchical": us_payload.get("semevalHierarchical"),
        "negationStressTest": us_payload.get("negationStressTest"),
        "ablationStudies": us_payload.get("ablationStudies"),
        "inspectionCalibration": insp_m.get("calibration"),
        "inspectionConformal": insp_m.get("conformal"),
        "semanticEncoder": us_payload.get("semanticEncoder"),
        "ensembleFusion": us_payload.get("ensembleFusion"),
        "inspectionBaselineAccuracy": (insp_m.get("flagship_model") or {}).get("accuracy"),
        "inspectionTestSamples": insp_m.get("test_samples"),
        "inspectionEnsembleFusion": insp_m.get("ensemble_fusion"),
        "ocrKvMetrics": ocr_kv_m or None,
        "externalAudit": ext_audit,
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
