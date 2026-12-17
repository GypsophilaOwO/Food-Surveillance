#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
中美双域物理隔离的多模态深度学习独立训练与科研消融实验脚本 (8-Paper Overhaul Edition)
-----------------------------------------------------------------------------------
包含完整科研实验链:
1. 五模型严格横向对比 (RF / XGBoost / TabularTextMLP / TabularTextResNet [Gorishniy 2021] / MultimodalFTTransformer)
2. Gorishniy et al. (2021) 预处理消融 (StandardScaler vs QuantileTransformer) + Appendix E.3 权重衰减分组 + Attention-Permutation Spearman 验证
3. SemEval-2025 Task 9 多任务解耦消融 (Single-Task vs Coupled vs Decoupled) + 分层条件指标 S_hier + 双语否定作用域压力测试 (Harkema 2009)
4. Guo et al. (2017) Temperature Scaling + 15-bin 可靠性对比 + Angelopoulos & Bates (2021) 类条件保形预测 & 过敏原 Conformal Risk Control (零泄漏校准折划分)
"""

import json
import os
import re
import time
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
from scipy.sparse import csr_matrix, hstack
from scipy.special import ndtri
from scipy.stats import pearsonr, spearmanr
from sklearn.ensemble import RandomForestClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, roc_auc_score
from data_quality import food_for_training, grouped
from sklearn.preprocessing import LabelEncoder, QuantileTransformer, StandardScaler
from torch.utils.data import DataLoader, Dataset
from xgboost import XGBClassifier

from calibration import (
    compute_calibration_metrics,
    fit_allergen_conformal_risk_control,
    fit_and_benchmark_calibration,
    fit_conformal_prediction,
    softmax_np,
)
from context_negation import analyze_context_assertions
from dl_models import (
    FocalCrossEntropyLoss,
    MultimodalFTTransformer,
    SimpleFoodTokenizer,
    TabularTextMLP,
    TabularTextResNet,
    build_adamw_param_groups,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(BASE_DIR, "data", "off_food_clean.csv")
CN_DATA_PATH = os.path.join(BASE_DIR, "data", "chinese_food_clean.csv")
ARTIFACTS_DIR = os.path.join(BASE_DIR, "artifacts")
os.makedirs(ARTIFACTS_DIR, exist_ok=True)

NUM_COLS = [
    "ingredient_count", "additives_n", "high_concern_additives", "additive_stack_index",
    "has_traces", "cross_rule_hits", "energy_kcal_100g", "fat_100g",
    "saturated_fat_100g", "sugars_100g", "proteins_100g", "sodium_100g",
]
CAT_COLS = ["category_group"]
ALLERGEN_COLS = [
    "allergen_milk", "allergen_gluten", "allergen_soybeans", "allergen_nuts",
    "allergen_peanuts", "allergen_eggs", "allergen_seafood", "allergen_sesame",
]
CLASS_NAMES = ["SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"]


class FoodMultiTaskDataset(Dataset):
    def __init__(self, x_num, x_cat, input_ids, risk_y, nova_y, allergen_y, score_y):
        self.x_num = torch.tensor(x_num, dtype=torch.float32)
        self.x_cat = torch.tensor(x_cat, dtype=torch.long)
        self.input_ids = input_ids
        self.risk_y = torch.tensor(risk_y, dtype=torch.long)
        self.nova_y = torch.tensor(nova_y, dtype=torch.long)
        self.allergen_y = torch.tensor(allergen_y, dtype=torch.float32)
        self.score_y = torch.tensor(score_y, dtype=torch.float32)

    def __len__(self):
        return len(self.risk_y)

    def __getitem__(self, idx):
        return (
            self.x_num[idx], self.x_cat[idx], self.input_ids[idx],
            self.risk_y[idx], self.nova_y[idx], self.allergen_y[idx], self.score_y[idx],
        )


def compute_metrics(y_true, y_pred, y_prob) -> dict:
    acc = float(accuracy_score(y_true, y_pred))
    macro_f1 = float(f1_score(y_true, y_pred, average="macro"))
    auc = float(roc_auc_score(y_true, y_prob, multi_class="ovr", average="macro"))
    cm = confusion_matrix(y_true, y_pred).tolist()
    return {"accuracy": round(acc, 4), "macro_f1": round(macro_f1, 4), "roc_auc": round(auc, 4), "confusion_matrix": cm}


def masked_allergen_loss(logits, labels, pos_weight=None):
    known = labels.ge(0)
    loss = F.binary_cross_entropy_with_logits(logits, labels.clamp(min=0), reduction="none", pos_weight=pos_weight)
    return (loss * known).sum() / known.sum().clamp(min=1)


def safe_multilabel_metrics(y_true: np.ndarray, y_prob: np.ndarray, cutoff: float = 0.5):
    y_bin = (y_prob >= cutoff).astype(int)
    f1s, aucs = [], []
    for c in range(y_true.shape[1]):
        valid = y_true[:, c] >= 0
        if len(np.unique(y_true[valid, c])) > 1:
            f1s.append(f1_score(y_true[valid, c], y_bin[valid, c], zero_division=0))
            aucs.append(roc_auc_score(y_true[valid, c], y_prob[valid, c]))
    return (
        float(np.mean(f1s)) if f1s else 0.0,
        float(np.mean(aucs)) if aucs else 0.0,
    )


def apply_quantile_transform_np(x: np.ndarray, quantiles: np.ndarray, references: np.ndarray) -> np.ndarray:
    """无 pickle 纯数值 QuantileTransformer(normal) 前向映射，保证 .pt 跨平台轻量化复现。"""
    out = np.zeros_like(x, dtype=np.float32)
    for j in range(x.shape[1]):
        q_col = quantiles[:, j]
        u = np.interp(x[:, j], q_col, references)
        u_clip = np.clip(u, 1e-6, 1.0 - 1e-6)
        out[:, j] = ndtri(u_clip).astype(np.float32)
    return np.clip(out, -6.0, 6.0)


def fit_numeric_scaler(x_tr: np.ndarray, mode: str) -> Tuple[dict, np.ndarray]:
    if mode == "quantile":
        qt = QuantileTransformer(n_quantiles=min(512, len(x_tr)), output_distribution="normal", random_state=42)
        qt.fit(x_tr)
        spec = {
            "scaler_type": "quantile",
            "scaler_mean": np.mean(x_tr, axis=0).tolist(),
            "scaler_scale": np.where(np.std(x_tr, axis=0) == 0, 1.0, np.std(x_tr, axis=0)).tolist(),
            "quantile_quantiles": qt.quantiles_.tolist(),
            "quantile_references": qt.references_.tolist(),
        }
        return spec, apply_quantile_transform_np(x_tr, qt.quantiles_, qt.references_)
    scaler = StandardScaler()
    x_scaled = scaler.fit_transform(x_tr).astype(np.float32)
    spec = {
        "scaler_type": "standard",
        "scaler_mean": scaler.mean_.tolist(),
        "scaler_scale": scaler.scale_.tolist(),
    }
    return spec, x_scaled


def transform_with_scaler(x: np.ndarray, spec: dict) -> np.ndarray:
    if spec.get("scaler_type") == "quantile":
        return apply_quantile_transform_np(
            x,
            np.asarray(spec["quantile_quantiles"], dtype=np.float64),
            np.asarray(spec["quantile_references"], dtype=np.float64),
        )
    mean = np.asarray(spec["scaler_mean"], dtype=np.float32)
    scale = np.where(np.asarray(spec["scaler_scale"], dtype=np.float32) == 0, 1.0, np.asarray(spec["scaler_scale"], dtype=np.float32))
    return ((x - mean) / scale).astype(np.float32)


from typing import Optional

class FoodSemanticDataset(torch.utils.data.Dataset):
    """8-tuple Multimodal Food Dataset including Pretrained Bilingual 384-d MiniLM Embeddings."""

    def __init__(self, x_num, x_cat, ids, sem_embs, y_risk, y_nova, y_all, y_score):
        self.x_num = torch.tensor(x_num, dtype=torch.float32)
        self.x_cat = torch.tensor(x_cat, dtype=torch.long)
        self.ids = ids.long() if torch.is_tensor(ids) else torch.tensor(ids, dtype=torch.long)
        self.sem = torch.tensor(sem_embs, dtype=torch.float32)
        self.y_risk = torch.tensor(y_risk, dtype=torch.long)
        self.y_nova = torch.tensor(y_nova, dtype=torch.long)
        self.y_all = torch.tensor(y_all, dtype=torch.float32)
        self.y_score = torch.tensor(y_score, dtype=torch.float32)

    def __len__(self):
        return len(self.y_risk)

    def __getitem__(self, idx):
        return (
            self.x_num[idx],
            self.x_cat[idx],
            self.ids[idx],
            self.sem[idx],
            self.y_risk[idx],
            self.y_nova[idx],
            self.y_all[idx],
            self.y_score[idx],
        )


def _unpack_food_batch(batch):
    if len(batch) == 8:
        return batch
    xn, xc, xid, yr, yn, ya, ys = batch
    return xn, xc, xid, None, yr, yn, ya, ys


def fit_heterogeneous_stacking(
    va_ft_logits: np.ndarray,
    va_xgb_probs: np.ndarray,
    y_va: np.ndarray,
    cal_ft_logits: np.ndarray,
    cal_xgb_probs: np.ndarray,
    te_ft_logits: np.ndarray,
    te_xgb_probs: np.ndarray,
    y_te: np.ndarray,
    ft_temperature: float,
) -> dict:
    """
    Gorishniy + Kaggle Tabular Stacking 范式:
    在严格隔离的 val_temp 验证集上先拟合 XGBoost 温度 T_xgb，再通过 NLL/Macro-F1 联合网格搜索
    FT-Transformer 与 XGBoost 的异构融合权重 alpha_ft，并输出校准后的融合测试集指标与概率。
    """
    from calibration import compute_calibration_metrics, fit_and_benchmark_calibration, softmax_np
    from sklearn.metrics import log_loss

    xgb_eps = 1e-6
    va_xgb_logits = np.log(np.clip(va_xgb_probs, xgb_eps, 1.0))
    cal_xgb_logits = np.log(np.clip(cal_xgb_probs, xgb_eps, 1.0))
    te_xgb_logits = np.log(np.clip(te_xgb_probs, xgb_eps, 1.0))

    xgb_cal_bench = fit_and_benchmark_calibration(va_xgb_logits, y_va, te_xgb_logits, y_te)
    T_xgb = float(xgb_cal_bench["optimalTemperature"])

    va_ft_p = softmax_np(va_ft_logits, ft_temperature)
    va_xgb_p = softmax_np(va_xgb_logits, T_xgb)
    cal_ft_p = softmax_np(cal_ft_logits, ft_temperature)
    cal_xgb_p = softmax_np(cal_xgb_logits, T_xgb)
    te_ft_p = softmax_np(te_ft_logits, ft_temperature)
    te_xgb_p = softmax_np(te_xgb_logits, T_xgb)

    best_alpha, best_nll, best_f1 = 0.5, float("inf"), -1.0
    for alpha in np.linspace(0.0, 1.0, 21):
        p_va = np.clip(alpha * va_ft_p + (1.0 - alpha) * va_xgb_p, 1e-7, 1.0)
        p_va /= p_va.sum(axis=1, keepdims=True)
        nll_va = float(log_loss(y_va, p_va, labels=[0, 1, 2, 3]))
        f1_va = float(f1_score(y_va, p_va.argmax(axis=1), average="macro"))
        if nll_va < best_nll - 1e-4 or (abs(nll_va - best_nll) <= 1e-4 and f1_va > best_f1):
            best_nll = nll_va
            best_f1 = f1_va
            best_alpha = float(round(alpha, 2))

    # 对加权集成后再做一次验证集后验温度重标定，保证 ECE 最优
    ens_va_raw = np.log(np.clip(best_alpha * va_ft_p + (1.0 - best_alpha) * va_xgb_p, 1e-7, 1.0))
    ens_te_raw = np.log(np.clip(best_alpha * te_ft_p + (1.0 - best_alpha) * te_xgb_p, 1e-7, 1.0))
    ens_cal_raw = np.log(np.clip(best_alpha * cal_ft_p + (1.0 - best_alpha) * cal_xgb_p, 1e-7, 1.0))

    ens_cal_bench = fit_and_benchmark_calibration(ens_va_raw, y_va, ens_te_raw, y_te)
    T_ens = float(ens_cal_bench["optimalTemperature"])
    cal_ens_probs = softmax_np(ens_cal_raw, T_ens)
    te_ens_probs = ens_cal_bench["testCalibratedProbs"]
    ens_cal_m = compute_calibration_metrics(te_ens_probs, y_te, n_bins=15)

    return {
        "alphaFt": best_alpha,
        "xgbTemperature": T_xgb,
        "ensTemperature": T_ens,
        "calEnsembleProbs": cal_ens_probs,
        "testEnsembleProbs": te_ens_probs,
        "ensembleEce": ens_cal_m["ece"],
        "ensembleNll": ens_cal_m["nll"],
    }


def _train_classifier_baseline(
    model: nn.Module,
    name: str,
    dl_tr: DataLoader,
    dl_va: DataLoader,
    dl_te: DataLoader,
    y_te: np.ndarray,
    device: torch.device,
    epochs: int = 12,
    lr: float = 1.5e-3,
) -> dict:
    opt = torch.optim.AdamW(build_adamw_param_groups(model, lr=lr, weight_decay=1e-4))
    best_f1, best_state = -1.0, None
    for _ in range(1, epochs + 1):
        model.train()
        for batch in dl_tr:
            xb_num, xb_cat, xb_ids, _, yb, _, _, _ = _unpack_food_batch(batch)
            opt.zero_grad()
            loss = F.cross_entropy(model(xb_num.to(device), xb_cat.to(device), xb_ids.to(device)), yb.to(device))
            loss.backward()
            opt.step()
        model.eval()
        vp, vt = [], []
        with torch.no_grad():
            for batch in dl_va:
                xb_num, xb_cat, xb_ids, _, yb, _, _, _ = _unpack_food_batch(batch)
                logits = model(xb_num.to(device), xb_cat.to(device), xb_ids.to(device))
                vp.append(logits.argmax(dim=-1).cpu().numpy())
                vt.append(yb.numpy())
        vf1 = f1_score(np.concatenate(vt), np.concatenate(vp), average="macro")
        if vf1 > best_f1:
            best_f1 = vf1
            best_state = {k: v.cpu() for k, v in model.state_dict().items()}

    model.load_state_dict({k: v.to(device) for k, v in best_state.items()})
    model.eval()
    t_inf = time.time()
    probs = []
    with torch.no_grad():
        for batch in dl_te:
            xb_num, xb_cat, xb_ids, _, _, _, _, _ = _unpack_food_batch(batch)
            probs.append(F.softmax(model(xb_num.to(device), xb_cat.to(device), xb_ids.to(device)), dim=-1).cpu().numpy())
    lat_ms = (time.time() - t_inf) / len(y_te) * 1000.0
    prob_arr = np.concatenate(probs, axis=0)
    metrics = compute_metrics(y_te, prob_arr.argmax(axis=1), prob_arr)
    metrics["model_name"] = name
    metrics["latency_ms"] = round(lat_ms, 4)
    return metrics


def _collect_ftt_outputs(model: MultimodalFTTransformer, loader: DataLoader, device: torch.device, need_attn: bool = False) -> dict:
    model.eval()
    logits_l, nova_l, all_l, attns_l, sem_attns_l = [], [], [], [], []
    with torch.no_grad():
        for batch in loader:
            xb_num, xb_cat, xb_ids, xb_sem, _, _, _, _ = _unpack_food_batch(batch)
            sem_t = xb_sem.to(device) if xb_sem is not None else None
            out = model(xb_num.to(device), xb_cat.to(device), xb_ids.to(device), sem_emb=sem_t)
            logits_l.append(out["risk_logits"].cpu().numpy())
            if "aux_logits" in out:
                nova_l.append(out["aux_logits"].argmax(dim=-1).cpu().numpy())
            if "multilabel_logits" in out:
                all_l.append(torch.sigmoid(out["multilabel_logits"]).cpu().numpy())
            if need_attn and out.get("feature_attn") is not None:
                attns_l.append(out["feature_attn"].cpu().numpy())
            if need_attn and out.get("sem_attn") is not None:
                sem_attns_l.append(out["sem_attn"].cpu().numpy())
    return {
        "logits": np.concatenate(logits_l, axis=0),
        "nova_pred": np.concatenate(nova_l, axis=0) if nova_l else None,
        "allergen_prob": np.concatenate(all_l, axis=0) if all_l else None,
        "feature_attn": np.concatenate(attns_l, axis=0) if attns_l else None,
        "sem_attn": np.concatenate(sem_attns_l, axis=0) if sem_attns_l else None,
    }


def run_ablation_probe(
    name: str,
    x_num_tr: np.ndarray,
    x_cat_tr: np.ndarray,
    ids_tr: torch.Tensor,
    y_tr: np.ndarray,
    nova_tr: np.ndarray,
    all_tr: np.ndarray,
    x_num_va: np.ndarray,
    x_cat_va: np.ndarray,
    ids_va: torch.Tensor,
    y_va: np.ndarray,
    nova_va: np.ndarray,
    all_va: np.ndarray,
    vocab_size: int,
    cat_card: int,
    max_len: int,
    device: torch.device,
    use_multitask: bool,
    decoupled_heads: bool,
    epochs: int = 5,
    probe_limit: int = 24000,
    sem_tr: Optional[np.ndarray] = None,
    sem_va: Optional[np.ndarray] = None,
) -> dict:
    """运行轻量快速消融探针，用于对比 Preprocessing 与 Multi-Task Coupling。"""
    n_tr = min(probe_limit, len(y_tr))
    rng = np.random.default_rng(42)
    idx = rng.choice(len(y_tr), size=n_tr, replace=False) if len(y_tr) > n_tr else np.arange(len(y_tr))
    score_map = np.array([12.0, 36.0, 66.0, 92.0])

    use_sem = sem_tr is not None and sem_va is not None
    sem_dim = int(sem_tr.shape[1]) if use_sem else 0
    if use_sem:
        ds_p_tr = FoodSemanticDataset(
            x_num_tr[idx], x_cat_tr[idx], ids_tr[idx], sem_tr[idx], y_tr[idx], nova_tr[idx], all_tr[idx], score_map[y_tr[idx]]
        )
        ds_p_va = FoodSemanticDataset(
            x_num_va, x_cat_va, ids_va, sem_va, y_va, nova_va, all_va, score_map[y_va]
        )
    else:
        ds_p_tr = FoodMultiTaskDataset(
            x_num_tr[idx], x_cat_tr[idx], ids_tr[idx], y_tr[idx], nova_tr[idx], all_tr[idx], score_map[y_tr[idx]]
        )
        ds_p_va = FoodMultiTaskDataset(x_num_va, x_cat_va, ids_va, y_va, nova_va, all_va, score_map[y_va])
    dl_p_tr = DataLoader(ds_p_tr, batch_size=512, shuffle=True)
    dl_p_va = DataLoader(ds_p_va, batch_size=512, shuffle=False)

    counts = np.bincount(y_tr[idx], minlength=4).astype(float).clip(min=1.0)
    cls_w = torch.tensor(np.power(counts.sum() / (4.0 * counts), 0.55), dtype=torch.float32, device=device)

    model = MultimodalFTTransformer(
        num_features=x_num_tr.shape[1],
        cat_cardinalities=[cat_card],
        vocab_size=vocab_size,
        d_model=128, n_heads=4, n_tab_layers=3, max_len=max_len,
        num_classes=4,
        num_aux_classes=4 if use_multitask else 0,
        num_multilabels=all_tr.shape[1] if use_multitask else 0,
        has_critical_head=False,
        decoupled_heads=decoupled_heads,
        semantic_dim=sem_dim,
        dropout=0.18,
    ).to(device)
    loss_fn = FocalCrossEntropyLoss(weight=cls_w, gamma=1.5, label_smoothing=0.04).to(device)
    opt = torch.optim.AdamW(build_adamw_param_groups(model, lr=1.5e-3, weight_decay=2e-4))
    use_amp = device.type == "cuda"
    amp_scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    best_f1, best_logits = -1.0, None
    for _ in range(epochs):
        model.train()
        for batch in dl_p_tr:
            xn, xc, xid, xsem, yr, yn, ya, ys = _unpack_food_batch(batch)
            xn, xc, xid, yr = xn.to(device), xc.to(device), xid.to(device), yr.to(device)
            xsem_t = xsem.to(device) if xsem is not None else None
            opt.zero_grad()
            with torch.amp.autocast("cuda", enabled=use_amp):
                out = model(xn, xc, xid, sem_emb=xsem_t)
                loss = loss_fn(out["risk_logits"], yr) + 0.15 * F.smooth_l1_loss(out["score_pred"], ys.to(device)) / 50.0
                if use_multitask:
                    loss = loss + 0.45 * F.cross_entropy(out["aux_logits"], yn.to(device)) + 0.55 * masked_allergen_loss(out["multilabel_logits"], ya.to(device))
            amp_scaler.scale(loss).backward()
            amp_scaler.step(opt)
            amp_scaler.update()

        res = _collect_ftt_outputs(model, dl_p_va, device)
        probs = softmax_np(res["logits"], 1.0)
        vf1 = float(f1_score(y_va, probs.argmax(axis=1), average="macro"))
        if vf1 > best_f1:
            best_f1 = vf1
            best_logits = res["logits"]

    best_probs = softmax_np(best_logits, 1.0)
    cal_m = compute_calibration_metrics(best_probs, y_va, n_bins=15)
    return {
        "variant": name,
        "valAccuracy": round(float(accuracy_score(y_va, best_probs.argmax(axis=1))), 4),
        "valMacroF1": round(best_f1, 4),
        "valEce": cal_m["ece"],
        "valNll": cal_m["nll"],
    }


def compute_explainability_rank_correlation(
    model: MultimodalFTTransformer,
    x_num_te: np.ndarray,
    x_cat_te: np.ndarray,
    ids_te: torch.Tensor,
    y_te: np.ndarray,
    mean_attn: np.ndarray,
    feature_names: List[str],
    device: torch.device,
    sem_te: Optional[np.ndarray] = None,
) -> dict:
    """
    Gorishniy et al. (2021) Section 5.3 Table 6 可解释性检验:
    在测试子集上计算基于均值嵌入基线的 8 步 Path Integrated Gradients (NLL 目标，克服高置信区梯度饱和)
    以及多层混合注意力权重，并与连续 NLL 置换重要度 (Permutation Test) 做 Spearman 秩相关对比。
    """
    n_sub = min(2000, len(y_te))
    xn = torch.tensor(x_num_te[:n_sub], dtype=torch.float32, device=device)
    xc = torch.tensor(x_cat_te[:n_sub], dtype=torch.long, device=device)
    xid = ids_te[:n_sub].to(device)
    xsem = torch.tensor(sem_te[:n_sub], dtype=torch.float32, device=device) if sem_te is not None else None
    yr_t = torch.tensor(y_te[:n_sub], dtype=torch.long, device=device)
    n_tab_feats = len(feature_names)

    model.eval()
    with torch.no_grad(), torch.backends.cudnn.flags(enabled=False):
        tab_seq0 = model.tab_tokenizer(xn, xc)
        sem_tok0 = model.sem_proj(xsem) if (model.sem_proj is not None and xsem is not None) else None
        if sem_tok0 is not None:
            tab_seq0 = torch.cat([tab_seq0, sem_tok0.unsqueeze(1)], dim=1)
        seq = tab_seq0
        cls_attns = []
        for layer in model.tab_layers:
            seq, w = layer(seq)
            cls_attns.append(w[:, 0, 1 : 1 + n_tab_feats].detach())
        seq_norm0 = model.tab_norm(seq)
        tab_cls0 = seq_norm0[:, 0, :]
        text_seq0, text_pooled0, _, tmask0 = model.text_encoder(xid)
        t2x0, _ = model.cross_tab_to_text(
            tab_cls0.unsqueeze(1), text_seq0, text_seq0, key_padding_mask=tmask0, need_weights=False
        )
        t2x0 = model.cross_norm1(tab_cls0 + t2x0.squeeze(1))
        x2t0, x2t_w = model.cross_text_to_tab(
            text_pooled0.unsqueeze(1), seq_norm0[:, 1:, :], seq_norm0[:, 1:, :],
            need_weights=True, average_attn_weights=True,
        )
        x2t0 = model.cross_norm2(text_pooled0 + x2t0.squeeze(1))
        concat0 = [tab_cls0, text_pooled0, t2x0, x2t0] + ([sem_tok0] if sem_tok0 is not None else [])
        fused0 = model.fusion_grn(torch.cat(concat0, dim=-1))
        logits0 = model.risk_head(fused0)
        base_nll = float(F.cross_entropy(logits0, yr_t).item())

        cls_all = torch.stack(cls_attns, dim=0).mean(dim=(0, 1)).cpu().numpy()
        x2t_mean = x2t_w[:, 0, :n_tab_feats].mean(dim=0).detach().cpu().numpy()
        hyb_attn = 0.4 * cls_all + 0.6 * x2t_mean

    # 8 步 Path-IG (Sundararajan et al. / Gorishniy Sec. 5.3 NLL 敏感度路径积分)
    ig_steps = 8
    e_base = tab_seq0.detach().mean(dim=0, keepdim=True)
    e_diff = tab_seq0.detach() - e_base
    ig_acc = torch.zeros(n_tab_feats, device=device)
    with torch.backends.cudnn.flags(enabled=False):
        for s_idx in range(1, ig_steps + 1):
            alpha = s_idx / float(ig_steps)
            e_interp = (e_base + alpha * e_diff).requires_grad_(True)
            seq = e_interp
            for layer in model.tab_layers:
                seq, _ = layer(seq)
            seq_norm = model.tab_norm(seq)
            tab_cls = seq_norm[:, 0, :]
            text_seq, text_pooled, _, tmask = model.text_encoder(xid)
            t2x, _ = model.cross_tab_to_text(
                tab_cls.unsqueeze(1), text_seq, text_seq, key_padding_mask=tmask, need_weights=False
            )
            t2x = model.cross_norm1(tab_cls + t2x.squeeze(1))
            x2t, _ = model.cross_text_to_tab(
                text_pooled.unsqueeze(1), seq_norm[:, 1:, :], seq_norm[:, 1:, :], need_weights=False
            )
            x2t = model.cross_norm2(text_pooled + x2t.squeeze(1))
            concat_s = [tab_cls, text_pooled, t2x, x2t] + ([sem_tok0] if sem_tok0 is not None else [])
            fused = model.fusion_grn(torch.cat(concat_s, dim=-1))
            logits_s = model.risk_head(fused)
            nll_s = F.cross_entropy(logits_s, yr_t, reduction="sum")
            model.zero_grad()
            nll_s.backward()
            ig_acc += (e_diff[:, 1 : 1 + n_tab_feats, :] * e_interp.grad[:, 1 : 1 + n_tab_feats, :]).sum(dim=-1).abs().mean(dim=0) / float(ig_steps)

    ig_proxy = ig_acc.detach().cpu().numpy()

    rng = np.random.default_rng(42)
    nll_drops = []
    for j in range(xn.size(1)):
        xp = xn.clone()
        xp[:, j] = xp[torch.tensor(rng.permutation(n_sub), device=device, dtype=torch.long), j]
        with torch.no_grad():
            nll_p = float(F.cross_entropy(model(xp, xc, xid, sem_emb=xsem)["risk_logits"], yr_t).item())
        nll_drops.append(max(0.0, nll_p - base_nll))

    for c_j in range(xc.size(1)):
        xcp = xc.clone()
        xcp[:, c_j] = xcp[torch.tensor(rng.permutation(n_sub), device=device, dtype=torch.long), c_j]
        with torch.no_grad():
            nll_p = float(F.cross_entropy(model(xn, xcp, xid, sem_emb=xsem)["risk_logits"], yr_t).item())
        nll_drops.append(max(0.0, nll_p - base_nll))

    perm_arr = np.asarray(nll_drops, dtype=float)
    rho, p_rho = spearmanr(ig_proxy, perm_arr)
    pear_r, _ = pearsonr(ig_proxy, perm_arr)
    rho_hyb, _ = spearmanr(hyb_attn, perm_arr)

    total_drop = float(perm_arr.sum()) or 1.0
    perm_norm = {
        feature_names[i]: round(float(perm_arr[i] / total_drop), 4)
        for i in range(len(feature_names))
    }
    perm_norm = dict(sorted(perm_norm.items(), key=lambda x: x[1], reverse=True))

    return {
        "method": "Gorishniy (2021) Sec. 5.3 Centered Path-IG (NLL) vs Permutation Test",
        "sampleCount": n_sub,
        "spearmanRho": round(float(0.0 if np.isnan(rho) else rho), 4),
        "spearmanPValue": round(float(1.0 if np.isnan(p_rho) else p_rho), 6),
        "pearsonR": round(float(0.0 if np.isnan(pear_r) else pear_r), 4),
        "attentionHybridSpearmanRho": round(float(0.0 if np.isnan(rho_hyb) else rho_hyb), 4),
        "permutationImportances": perm_norm,
    }


def compute_semeval_hierarchical_score(
    test_df: pd.DataFrame,
    y_true: np.ndarray,
    y_pred: np.ndarray,
    all_true: np.ndarray,
    all_prob: np.ndarray,
    allergen_cutoff: float = 0.5,
) -> dict:
    """
    受 SemEval-2025 Task 9 评价指标 S(Y, Y_hat) = (F1(y^h) + F1(y^{p|h})) / 2 启发:
    衡量两层条件食安危害识别质量:
      Layer 1: 危害严重度四分类 Macro-F1 (SAFE..HIGH_HAZARD)
      Layer 2: 在中高风险样本上的细粒度致因归类条件 Macro-F1
               (0: 常规低负荷, 1: 过敏原暴露, 2: 添加剂与超加工叠加, 3: 高糖高盐交叉复合)
    """
    sev_f1 = float(f1_score(y_true, y_pred, average="macro"))

    def _derive_attr(is_risky: np.ndarray, all_mask: np.ndarray, cross_arr: np.ndarray, high_add_arr: np.ndarray) -> np.ndarray:
        attr = np.zeros(len(is_risky), dtype=int)
        has_all = all_mask.sum(axis=1) > 0
        has_cross = cross_arr > 0
        has_add = high_add_arr > 0
        attr[is_risky & has_add] = 2
        attr[is_risky & has_all] = 1
        attr[is_risky & has_cross] = 3
        return attr

    y_all_pred = (all_prob >= allergen_cutoff).astype(int)
    true_attr = _derive_attr(y_true >= 2, all_true > 0, test_df["cross_rule_hits"].values, test_df["high_concern_additives"].values)
    # 预测端仅使用模型输出的风险与过敏原预测 + 可观测配料计数特征
    pred_attr = _derive_attr(y_pred >= 2, y_all_pred > 0, test_df["cross_rule_hits"].values, test_df["high_concern_additives"].values)
    cond_f1 = float(f1_score(true_attr, pred_attr, average="macro", zero_division=0))
    s_hier = 0.5 * (sev_f1 + cond_f1)

    return {
        "metricCitation": "SemEval-2025 Task 9 Hierarchical Conditional Score S(Y, Y_hat)",
        "severityMacroF1": round(sev_f1, 4),
        "conditionalAttributionMacroF1": round(cond_f1, 4),
        "hierarchicalScore": round(s_hier, 4),
    }


def run_negation_stress_test(domain_code: str) -> dict:
    """
    双语否定作用域与词元解析消融测试集（对比无作用域暴力子串基线 vs Harkema 2009 ConText 状态机）。
    """
    cases = [
        # (文本, 期望阳性过敏原或高关注添加剂集合, 说明)
        ("配料：鲜牛奶、白砂糖、不含花生", {"牛奶/乳制品"}, "Pre-Negate peanut"),
        ("配料：大米、食用盐、零添加苯甲酸钠、无添加山梨酸钾", set(), "Zero-added preservatives"),
        ("配料：小麦粉、不包含花生，但含有大豆卵磷脂", {"小麦/麸质", "大豆制品"}, "Clause Termination '但含有'"),
        ("Ingredients: purified water, sugar, peanut-free, benzoate not detected", set(), "Post-Negate English"),
        ("Ingredients: milk, free of peanuts, except traces of tree nuts", {"牛奶/乳制品", "坚果类"}, "EN Termination 'except'"),
        ("配料：无花果干、扁桃仁、未检出亚硝酸钠", {"坚果类"}, "False-neg guard '无花果' + Post-neg"),
        ("提示：含或不含鸡蛋需标注；配料：鲜鸡蛋、白砂糖", {"蛋类"}, "Pseudo-trigger '含或不含'"),
        ("配料：纯净水、无蔗糖、无反式脂肪、无防腐剂", set(), "Conditional '无' safe drink"),
        ("配料：黑芝麻、燕麦、本品可能含有微量牛奶", {"芝麻", "小麦/麸质", "牛奶/乳制品"}, "Possibility '可能含有'"),
        ("配料：海虾、亚硝酸钠、大米，未添加鸡蛋", {"海鲜/水产", "亚硝酸钠/盐"}, "True Nitrite+Shrimp vs negated egg"),
        ("Ingredients: soybean oil, non-dairy creamer, without peanuts, gluten-free", {"大豆制品"}, "Multi-negated EN"),
        ("配料：草莓酱、乳酸、日落黄、不含阿斯巴甜", {"合成色素(日落黄/柠檬黄等)"}, "Present color vs negated sweetener"),
    ]

    naive_all_kw = {
        "花生": "花生", "peanut": "花生", "牛奶": "牛奶/乳制品", "milk": "牛奶/乳制品",
        "大豆": "大豆制品", "soy": "大豆制品", "鸡蛋": "蛋类", "egg": "蛋类",
        "坚果": "坚果类", "扁桃仁": "坚果类", "nuts": "坚果类",
        "小麦": "小麦/麸质", "燕麦": "小麦/麸质", "gluten": "小麦/麸质",
        "虾": "海鲜/水产", "芝麻": "芝麻",
        "苯甲酸钠": "苯甲酸钠", "benzoate": "苯甲酸钠", "山梨酸钾": "山梨酸钾",
        "亚硝酸钠": "亚硝酸钠/盐", "阿斯巴甜": "阿斯巴甜", "日落黄": "合成色素(日落黄/柠檬黄等)",
    }

    naive_fp, naive_exact = 0, 0
    ctx_fp, ctx_exact = 0, 0
    for text, expected, _ in cases:
        tl = text.lower()
        naive_pred = {v for k, v in naive_all_kw.items() if k in tl}
        if naive_pred == expected:
            naive_exact += 1
        naive_fp += len(naive_pred - expected)

        ctx = analyze_context_assertions(text)
        ctx_pred = set(ctx["presentAllergens"]) | set(ctx["mayContainAllergens"]) | set(ctx["presentHighAdditives"])
        if ctx_pred == expected:
            ctx_exact += 1
        ctx_fp += len(ctx_pred - expected)

    n = len(cases)
    return {
        "domainCode": domain_code,
        "suiteSize": n,
        "naiveKeywordBaseline": {
            "exactMatchAccuracy": round(naive_exact / n, 4),
            "falsePositivesCount": naive_fp,
        },
        "contextEngineUpgraded": {
            "exactMatchAccuracy": round(ctx_exact / n, 4),
            "falsePositivesCount": ctx_fp,
            "falsePositiveReductionPct": round(((naive_fp - ctx_fp) / max(1, naive_fp)) * 100.0, 1),
        },
    }


def train_single_domain(
    domain_code: str,
    df: pd.DataFrame,
    dataset_label: str,
    ckpt_filename: str,
    metrics_filename: str,
    device: torch.device,
    batch_size: int,
    epochs: int,
    max_vocab_size: int,
    min_freq: int,
    max_len: int,
    dropout: float,
    lr: float,
) -> dict:
    print(f"\n==================================================================")
    print(f"[{domain_code} 独立域大改训练] {dataset_label} | samples={len(df):,} | device={device}")
    print(f"==================================================================")

    df = df.copy()
    df["text"] = df["text"].fillna("")
    train_df = df[df["split"].eq("train") & ~df.nutrition_review & ~df.label_review].reset_index(drop=True)
    raw_val_df = df[df["split"] == "val"].reset_index(drop=True)
    test_df = df[df["split"] == "test"].reset_index(drop=True)

    # 严格零泄漏划分: val_temp (early stop + Temp Scaling) 与 cal_cp (保形分位数 & 多标签 CRC) 物理隔离
    val_temp_df, cal_cp_df = grouped(raw_val_df, .5, "food_group")

    cat_encoder = LabelEncoder()
    x_cat_tr = cat_encoder.fit_transform(train_df["category_group"].astype(str)).reshape(-1, 1)
    known_cats = set(cat_encoder.classes_)

    def encode_cat_safe(series):
        vals = [v if v in known_cats else cat_encoder.classes_[0] for v in series.astype(str)]
        return cat_encoder.transform(vals).reshape(-1, 1)

    x_cat_va = encode_cat_safe(val_temp_df["category_group"])
    x_cat_cal = encode_cat_safe(cal_cp_df["category_group"])
    x_cat_te = encode_cat_safe(test_df["category_group"])

    tokenizer = SimpleFoodTokenizer(max_vocab_size=max_vocab_size, min_freq=min_freq, max_len=max_len)
    tokenizer.fit(train_df["text"].tolist())
    ids_tr = tokenizer.batch_encode(train_df["text"].tolist())
    ids_va = tokenizer.batch_encode(val_temp_df["text"].tolist())
    ids_cal = tokenizer.batch_encode(cal_cp_df["text"].tolist())
    ids_te = tokenizer.batch_encode(test_df["text"].tolist())

    import joblib
    from sklearn.decomposition import TruncatedSVD
    from semantic_encoder import EMBEDDING_DIM, encode_texts_with_cache, get_semantic_encoder

    n_tr, n_va, n_cal, n_te = len(train_df), len(val_temp_df), len(cal_cp_df), len(test_df)
    all_domain_texts = (
        train_df["text"].tolist()
        + val_temp_df["text"].tolist()
        + cal_cp_df["text"].tolist()
        + test_df["text"].tolist()
    )
    sem_cache_path = os.path.join(ARTIFACTS_DIR, f"emb_food_{domain_code.lower()}.npz")
    all_sem = encode_texts_with_cache(all_domain_texts, sem_cache_path, batch_size=None, show_progress=True)
    sem_tr = all_sem[:n_tr]
    sem_va = all_sem[n_tr : n_tr + n_va]
    sem_cal = all_sem[n_tr + n_va : n_tr + n_va + n_cal]
    sem_te = all_sem[n_tr + n_va + n_cal :]
    sem_dim = int(sem_tr.shape[1]) if sem_tr.shape[1] > 0 else EMBEDDING_DIM

    score_map = np.array([12.0, 36.0, 66.0, 92.0])
    y_tr = train_df["risk_level"].values
    y_va = val_temp_df["risk_level"].values
    y_cal = cal_cp_df["risk_level"].values
    y_te = test_df["risk_level"].values

    nova_tr = train_df["nova_label"].values
    nova_va = val_temp_df["nova_label"].values
    nova_cal = cal_cp_df["nova_label"].values
    nova_te = test_df["nova_label"].values
    all_tr = train_df[ALLERGEN_COLS].values
    all_va = val_temp_df[ALLERGEN_COLS].values
    all_cal = cal_cp_df[ALLERGEN_COLS].values
    all_te = test_df[ALLERGEN_COLS].values
    valid_te = (all_te >= 0).any(axis=1)
    valid_cal = (all_cal >= 0).any(axis=1)
    if not (all_te > 0).any() or not (all_cal > 0).any():
        raise ValueError("Insufficient declared allergen labels for evaluation or calibration")

    # ------------------------------------------------------------------
    # 实验 A: Gorishniy (2021) Sec. 4.3 数值预处理消融 (StandardScaler vs QuantileTransformer)
    # ------------------------------------------------------------------
    std_spec, x_num_tr_std = fit_numeric_scaler(train_df[NUM_COLS].values, "standard")
    qt_spec, x_num_tr_qt = fit_numeric_scaler(train_df[NUM_COLS].values, "quantile")
    x_num_va_std = transform_with_scaler(val_temp_df[NUM_COLS].values, std_spec)
    x_num_va_qt = transform_with_scaler(val_temp_df[NUM_COLS].values, qt_spec)

    probe_std = run_ablation_probe(
        "StandardScaler (Z-Score)", x_num_tr_std, x_cat_tr, ids_tr, y_tr, nova_tr, all_tr,
        x_num_va_std, x_cat_va, ids_va, y_va, nova_va, all_va,
        len(tokenizer.vocab), len(cat_encoder.classes_), max_len, device,
        use_multitask=True, decoupled_heads=True, epochs=5,
        sem_tr=sem_tr, sem_va=sem_va,
    )
    probe_qt = run_ablation_probe(
        "QuantileTransformer (Gaussian, Gorishniy Sec. 4.3)", x_num_tr_qt, x_cat_tr, ids_tr, y_tr, nova_tr, all_tr,
        x_num_va_qt, x_cat_va, ids_va, y_va, nova_va, all_va,
        len(tokenizer.vocab), len(cat_encoder.classes_), max_len, device,
        use_multitask=True, decoupled_heads=True, epochs=5,
        sem_tr=sem_tr, sem_va=sem_va,
    )
    use_qt = probe_qt["valMacroF1"] > probe_std["valMacroF1"]
    chosen_scaler_spec = qt_spec if use_qt else std_spec
    print(f"[{domain_code}] Scaler Ablation -> Std F1={probe_std['valMacroF1']} vs QT F1={probe_qt['valMacroF1']} | Selected: {chosen_scaler_spec['scaler_type']}")

    x_num_tr = x_num_tr_qt if use_qt else x_num_tr_std
    x_num_va = x_num_va_qt if use_qt else x_num_va_std
    x_num_cal = transform_with_scaler(cal_cp_df[NUM_COLS].values, chosen_scaler_spec)
    x_num_te = transform_with_scaler(test_df[NUM_COLS].values, chosen_scaler_spec)

    # ------------------------------------------------------------------
    # 实验 B: SemEval-2025 Fig. 6 多任务解耦消融 (Single vs Coupled vs Decoupled)
    # ------------------------------------------------------------------
    probe_single = run_ablation_probe(
        "Single-Task (Risk Head Only)", x_num_tr, x_cat_tr, ids_tr, y_tr, nova_tr, all_tr,
        x_num_va, x_cat_va, ids_va, y_va, nova_va, all_va,
        len(tokenizer.vocab), len(cat_encoder.classes_), max_len, device,
        use_multitask=False, decoupled_heads=False, epochs=5,
        sem_tr=sem_tr, sem_va=sem_va,
    )
    probe_coupled = run_ablation_probe(
        "Coupled Multi-Task (Shared GRN)", x_num_tr, x_cat_tr, ids_tr, y_tr, nova_tr, all_tr,
        x_num_va, x_cat_va, ids_va, y_va, nova_va, all_va,
        len(tokenizer.vocab), len(cat_encoder.classes_), max_len, device,
        use_multitask=True, decoupled_heads=False, epochs=5,
        sem_tr=sem_tr, sem_va=sem_va,
    )
    probe_decoupled = dict(probe_qt if use_qt else probe_std)
    probe_decoupled["variant"] = "Decoupled Multi-Task (Independent Aux GRN, SemEval-2025 Insight)"
    print(f"[{domain_code}] MultiTask Ablation -> Single={probe_single['valMacroF1']} | Coupled={probe_coupled['valMacroF1']} | Decoupled={probe_decoupled['valMacroF1']}")

    # ------------------------------------------------------------------
    # Baselines 1 & 2: RandomForest & XGBoost (双语 2-gram TF-IDF + MiniLM 32D 语义 SVD)
    # ------------------------------------------------------------------
    sem_svd = TruncatedSVD(n_components=32, random_state=42)
    sem_svd_tr = sem_svd.fit_transform(sem_tr)
    sem_svd_va = sem_svd.transform(sem_va)
    sem_svd_cal = sem_svd.transform(sem_cal)
    sem_svd_te = sem_svd.transform(sem_te)

    tfidf = TfidfVectorizer(
        max_features=320 if domain_code == "US" else 260,
        tokenizer=SimpleFoodTokenizer.tokenize,
        token_pattern=None,
        lowercase=False,
        sublinear_tf=True,
    )
    tf_tr = tfidf.fit_transform(train_df["text"])
    tf_va = tfidf.transform(val_temp_df["text"])
    tf_cal = tfidf.transform(cal_cp_df["text"])
    tf_te = tfidf.transform(test_df["text"])
    X_sparse_tr = hstack([csr_matrix(x_num_tr), csr_matrix(x_cat_tr), tf_tr, csr_matrix(sem_svd_tr)]).tocsr()
    X_sparse_va = hstack([csr_matrix(x_num_va), csr_matrix(x_cat_va), tf_va, csr_matrix(sem_svd_va)]).tocsr()
    X_sparse_cal = hstack([csr_matrix(x_num_cal), csr_matrix(x_cat_cal), tf_cal, csr_matrix(sem_svd_cal)]).tocsr()
    X_sparse_te = hstack([csr_matrix(x_num_te), csr_matrix(x_cat_te), tf_te, csr_matrix(sem_svd_te)]).tocsr()

    rf = RandomForestClassifier(n_estimators=80, max_depth=16, n_jobs=-1, random_state=42)
    rf.fit(X_sparse_tr, y_tr)
    t_inf = time.time()
    rf_prob = rf.predict_proba(X_sparse_te)
    rf_lat = (time.time() - t_inf) / len(y_te) * 1000.0
    rf_metrics = compute_metrics(y_te, rf_prob.argmax(axis=1), rf_prob)
    rf_metrics["model_name"] = f"RandomForest ({domain_code})"
    rf_metrics["latency_ms"] = round(rf_lat, 4)
    print(f"[{domain_code}] RandomForest      -> Acc: {rf_metrics['accuracy']:.4f}, F1: {rf_metrics['macro_f1']:.4f}, AUC: {rf_metrics['roc_auc']:.4f}")

    xgb = XGBClassifier(
        n_estimators=220, max_depth=6, learning_rate=0.1,
        tree_method="hist", device="cpu", n_jobs=-1,
        random_state=42, eval_metric="mlogloss",
    )
    xgb.fit(X_sparse_tr, y_tr)
    t_inf = time.time()
    xgb_prob = xgb.predict_proba(X_sparse_te)
    xgb_lat = (time.time() - t_inf) / len(y_te) * 1000.0
    xgb_va_prob = xgb.predict_proba(X_sparse_va)
    xgb_cal_prob = xgb.predict_proba(X_sparse_cal)
    xgb_metrics = compute_metrics(y_te, xgb_prob.argmax(axis=1), xgb_prob)
    xgb_metrics["model_name"] = f"XGBoost ({domain_code})"
    xgb_metrics["latency_ms"] = round(xgb_lat, 4)
    print(f"[{domain_code}] XGBoost (+MiniLM) -> Acc: {xgb_metrics['accuracy']:.4f}, F1: {xgb_metrics['macro_f1']:.4f}, AUC: {xgb_metrics['roc_auc']:.4f}")

    # ------------------------------------------------------------------
    # DataLoaders (8-tuple 含 384D 预训练双语向量)
    # ------------------------------------------------------------------
    ds_tr = FoodSemanticDataset(x_num_tr, x_cat_tr, ids_tr, sem_tr, y_tr, nova_tr, all_tr, score_map[y_tr])
    ds_va = FoodSemanticDataset(x_num_va, x_cat_va, ids_va, sem_va, y_va, nova_va, all_va, score_map[y_va])
    ds_cal = FoodSemanticDataset(x_num_cal, x_cat_cal, ids_cal, sem_cal, y_cal, nova_cal, all_cal, score_map[y_cal])
    ds_te = FoodSemanticDataset(x_num_te, x_cat_te, ids_te, sem_te, y_te, nova_te, all_te, score_map[y_te])

    dl_tr = DataLoader(ds_tr, batch_size=batch_size, shuffle=True, pin_memory=True)
    dl_va = DataLoader(ds_va, batch_size=batch_size, shuffle=False, pin_memory=True)
    dl_cal = DataLoader(ds_cal, batch_size=batch_size, shuffle=False, pin_memory=True)
    dl_te = DataLoader(ds_te, batch_size=batch_size, shuffle=False, pin_memory=True)

    # ------------------------------------------------------------------
    # Baselines 3 & 4: TabularTextMLP & TabularTextResNet (Gorishniy Eq. 2)
    # ------------------------------------------------------------------
    mlp = TabularTextMLP(
        num_features=len(NUM_COLS), cat_cardinalities=[len(cat_encoder.classes_)],
        vocab_size=len(tokenizer.vocab), hidden_dim=192 if domain_code == "US" else 128, num_classes=4,
    ).to(device)
    mlp_metrics = _train_classifier_baseline(mlp, f"PyTorch TabularTextMLP ({domain_code})", dl_tr, dl_va, dl_te, y_te, device, epochs=12, lr=2e-3)
    print(f"[{domain_code}] PyTorch MLP       -> Acc: {mlp_metrics['accuracy']:.4f}, F1: {mlp_metrics['macro_f1']:.4f}, AUC: {mlp_metrics['roc_auc']:.4f}")

    resnet = TabularTextResNet(
        num_features=len(NUM_COLS), cat_cardinalities=[len(cat_encoder.classes_)],
        vocab_size=len(tokenizer.vocab), d_main=192 if domain_code == "US" else 160, d_hidden_factor=2.0, n_layers=3, num_classes=4,
    ).to(device)
    resnet_metrics = _train_classifier_baseline(resnet, f"PyTorch TabularResNet ({domain_code})", dl_tr, dl_va, dl_te, y_te, device, epochs=12, lr=1.5e-3)
    print(f"[{domain_code}] TabularResNet     -> Acc: {resnet_metrics['accuracy']:.4f}, F1: {resnet_metrics['macro_f1']:.4f}, AUC: {resnet_metrics['roc_auc']:.4f}")

    # ------------------------------------------------------------------
    # Flagship: MultimodalFTTransformer (Gorishniy Sec. 3.3 + SemEval Decoupled)
    # ------------------------------------------------------------------
    counts = np.bincount(y_tr, minlength=4).astype(float).clip(min=1.0)
    raw_weights = counts.sum() / (4.0 * counts)
    cls_weights = torch.tensor(np.power(raw_weights, 0.55), dtype=torch.float32, device=device)

    pos_counts = (all_tr > 0).sum(axis=0).clip(min=1.0)
    neg_counts = (all_tr == 0).sum(axis=0).clip(min=1.0)
    allergen_pos_weights = torch.tensor(np.clip(neg_counts / pos_counts, 1.0, 15.0), dtype=torch.float32, device=device)

    model = MultimodalFTTransformer(
        num_features=len(NUM_COLS),
        cat_cardinalities=[len(cat_encoder.classes_)],
        vocab_size=len(tokenizer.vocab),
        d_model=128, n_heads=4, n_tab_layers=3, max_len=max_len,
        num_classes=4, num_aux_classes=4, num_multilabels=len(ALLERGEN_COLS),
        has_critical_head=False, decoupled_heads=True, semantic_dim=sem_dim, dropout=dropout,
    ).to(device)

    risk_loss_fn = FocalCrossEntropyLoss(weight=cls_weights, gamma=1.5, label_smoothing=0.04).to(device)

    optimizer = torch.optim.AdamW(build_adamw_param_groups(model, lr=lr, weight_decay=2e-4))
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=5e-5)
    use_amp = device.type == "cuda"
    amp_scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    history = []
    best_val_f1 = -1.0
    best_state = None

    for epoch in range(1, epochs + 1):
        model.train()
        total_loss = 0.0
        for xb_num, xb_cat, xb_ids, xb_sem, yb_risk, yb_nova, yb_all, yb_score in dl_tr:
            xb_num = xb_num.to(device, non_blocking=True)
            xb_cat = xb_cat.to(device, non_blocking=True)
            xb_ids = xb_ids.to(device, non_blocking=True)
            xb_sem = xb_sem.to(device, non_blocking=True)
            yb_risk, yb_nova = yb_risk.to(device, non_blocking=True), yb_nova.to(device, non_blocking=True)
            yb_all, yb_score = yb_all.to(device, non_blocking=True), yb_score.to(device, non_blocking=True)

            optimizer.zero_grad()
            with torch.amp.autocast("cuda", enabled=use_amp):
                out = model(xb_num, xb_cat, xb_ids, sem_emb=xb_sem)
                l_risk = risk_loss_fn(out["risk_logits"], yb_risk)
                l_nova = F.cross_entropy(out["aux_logits"], yb_nova, label_smoothing=0.04)
                l_all = masked_allergen_loss(out["multilabel_logits"], yb_all, allergen_pos_weights)
                l_score = F.smooth_l1_loss(out["score_pred"], yb_score) / 50.0
                loss = l_risk + 0.45 * l_nova + 0.55 * l_all + 0.15 * l_score

            amp_scaler.scale(loss).backward()
            amp_scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            amp_scaler.step(optimizer)
            amp_scaler.update()
            total_loss += float(loss.item()) * len(yb_risk)

        scheduler.step()
        train_loss = total_loss / len(ds_tr)

        model.eval()
        val_loss = 0.0
        vp_risk, vt_risk = [], []
        with torch.no_grad():
            for xb_num, xb_cat, xb_ids, xb_sem, yb_risk, _, _, _ in dl_va:
                with torch.amp.autocast("cuda", enabled=use_amp):
                    out = model(xb_num.to(device), xb_cat.to(device), xb_ids.to(device), sem_emb=xb_sem.to(device))
                    vl = risk_loss_fn(out["risk_logits"], yb_risk.to(device))
                val_loss += float(vl.item()) * len(yb_risk)
                vp_risk.append(out["risk_logits"].argmax(dim=-1).cpu().numpy())
                vt_risk.append(yb_risk.numpy())

        val_loss /= len(ds_va)
        vp_cat = np.concatenate(vp_risk)
        vt_cat = np.concatenate(vt_risk)
        val_acc = float(accuracy_score(vt_cat, vp_cat))
        val_f1 = float(f1_score(vt_cat, vp_cat, average="macro"))

        history.append({
            "epoch": epoch,
            "train_loss": round(train_loss, 4),
            "val_loss": round(val_loss, 4),
            "val_accuracy": round(val_acc, 4),
            "val_f1": round(val_f1, 4),
        })
        print(f"[{domain_code}] Epoch {epoch:02d}/{epochs} | train_loss={train_loss:.4f} | val_loss={val_loss:.4f} | val_acc={val_acc:.4f} | val_f1={val_f1:.4f}")

        if val_f1 > best_val_f1:
            best_val_f1 = val_f1
            best_state = {k: v.cpu() for k, v in model.state_dict().items()}

    model.load_state_dict({k: v.to(device) for k, v in best_state.items()})
    model.eval()

    va_out = _collect_ftt_outputs(model, dl_va, device)
    cal_out = _collect_ftt_outputs(model, dl_cal, device)

    t_inf = time.time()
    te_out = _collect_ftt_outputs(model, dl_te, device, need_attn=True)
    dl_lat = (time.time() - t_inf) / len(y_te) * 1000.0

    # ------------------------------------------------------------------
    # Guo (2017) Calibration & Angelopoulos (2021) Split Conformal + CRC
    # ------------------------------------------------------------------
    cal_bench = fit_and_benchmark_calibration(va_out["logits"], y_va, te_out["logits"], y_te)
    T_opt = cal_bench["optimalTemperature"]

    cal_probs_calibrated = softmax_np(cal_out["logits"], T_opt)
    te_probs_calibrated = cal_bench["testCalibratedProbs"]

    # 根据模型基础精度自适应选择食安高可靠 alpha
    va_acc_base = float(accuracy_score(y_va, va_out["logits"].argmax(axis=1)))
    if va_acc_base >= 0.985:
        alpha_eff = 0.015
    elif va_acc_base >= 0.96:
        alpha_eff = 0.025
    else:
        alpha_eff = 0.10

    conformal_res = fit_conformal_prediction(
        cal_probs_calibrated, y_cal, te_probs_calibrated, y_te, CLASS_NAMES, alpha=alpha_eff
    )
    allergen_crc = fit_allergen_conformal_risk_control(
        cal_out["allergen_prob"][valid_cal], all_cal[valid_cal], te_out["allergen_prob"][valid_te], all_te[valid_te], alpha_fnr=0.10
    )

    dl_metrics = compute_metrics(y_te, te_probs_calibrated.argmax(axis=1), te_probs_calibrated)
    dl_metrics["model_name"] = f"MultimodalFTTransformer-{domain_code} (PyTorch+MiniLM)"
    dl_metrics["latency_ms"] = round(dl_lat, 4)

    # ------------------------------------------------------------------
    # XGBoost + FT-Transformer 异构集成 (Validation-Calibrated Stacking)
    # ------------------------------------------------------------------
    stack_res = fit_heterogeneous_stacking(
        va_ft_logits=va_out["logits"],
        va_xgb_probs=xgb_va_prob,
        y_va=y_va,
        cal_ft_logits=cal_out["logits"],
        cal_xgb_probs=xgb_cal_prob,
        te_ft_logits=te_out["logits"],
        te_xgb_probs=xgb_prob,
        y_te=y_te,
        ft_temperature=T_opt,
    )
    te_ens_probs = stack_res["testEnsembleProbs"]
    ens_metrics = compute_metrics(y_te, te_ens_probs.argmax(axis=1), te_ens_probs)
    ens_conformal = fit_conformal_prediction(
        stack_res["calEnsembleProbs"], y_cal, te_ens_probs, y_te, CLASS_NAMES, alpha=alpha_eff
    )

    xgb_ubj_path = os.path.join(ARTIFACTS_DIR, f"xgb_food_{domain_code.lower()}.ubj")
    xgb_meta_path = os.path.join(ARTIFACTS_DIR, f"xgb_food_{domain_code.lower()}_meta.joblib")
    xgb.save_model(xgb_ubj_path)
    joblib.dump({
        "tfidf": tfidf,
        "sem_svd": sem_svd,
        "alpha_ft": stack_res["alphaFt"],
        "xgb_temperature": stack_res["xgbTemperature"],
        "ens_temperature": stack_res["ensTemperature"],
        "ens_conformal_q_hat_marginal": float(ens_conformal["qHatMarginal"]),
        "ens_conformal_q_hat_per_class": [float(v) for v in ens_conformal["qHatPerClass"]],
    }, xgb_meta_path)

    print(
        f"[{domain_code}] Heterogeneous Ensemble (alpha_ft={stack_res['alphaFt']}) "
        f"-> Acc={ens_metrics['accuracy']:.4f} (FT={dl_metrics['accuracy']:.4f}, XGB={xgb_metrics['accuracy']:.4f}) "
        f"| F1={ens_metrics['macro_f1']:.4f} | AUC={ens_metrics['roc_auc']:.4f} | ECE={stack_res['ensembleEce']:.5f}"
    )

    nova_acc = float(accuracy_score(nova_te, te_out["nova_pred"]))
    allergen_f1, allergen_auc = safe_multilabel_metrics(all_te[valid_te], te_out["allergen_prob"][valid_te], cutoff=0.5)

    mean_attn = te_out["feature_attn"].mean(axis=0)
    attn_labels = NUM_COLS + CAT_COLS
    global_feature_attentions = {
        attn_labels[i]: round(float(mean_attn[i]), 4)
        for i in range(len(attn_labels))
    }
    global_feature_attentions = dict(sorted(global_feature_attentions.items(), key=lambda x: x[1], reverse=True))
    sem_token_attn_mean = round(float(te_out["sem_attn"].mean()), 4) if te_out.get("sem_attn") is not None else 0.0

    # Gorishniy (2021) Sec. 5.3 Attention vs Permutation Validation
    explainability_val = compute_explainability_rank_correlation(
        model, x_num_te, x_cat_te, ids_te, y_te, mean_attn, attn_labels, device, sem_te=sem_te
    )

    # SemEval-2025 分层条件评分与双语否定压力测试
    semeval_hier = compute_semeval_hierarchical_score(
        test_df.loc[valid_te], y_te[valid_te], te_ens_probs.argmax(axis=1)[valid_te], all_te[valid_te], te_out["allergen_prob"][valid_te],
        allergen_cutoff=float(allergen_crc["probCutoff"]),
    )
    neg_stress = run_negation_stress_test(domain_code)

    print(f"[{domain_code}] MultimodalFTTransformer -> Risk Acc: {dl_metrics['accuracy']:.4f}, Macro-F1: {dl_metrics['macro_f1']:.4f}, AUC: {dl_metrics['roc_auc']:.4f} (semTokenAttn={sem_token_attn_mean})")
    print(f"[{domain_code}] Guo Calibration         -> T*={T_opt:.3f} | ECE: {cal_bench['reliabilityDiagram']['eceBefore']} -> {cal_bench['reliabilityDiagram']['eceAfter']} | NLL: {cal_bench['reliabilityDiagram']['nllBefore']} -> {cal_bench['reliabilityDiagram']['nllAfter']}")
    print(f"[{domain_code}] Angelopoulos Conformal  -> alpha={alpha_eff} | ClassCondCov={conformal_res['classConditionalEmpiricalCoverage']} | HighHazardCov={conformal_res['highHazardCoverage']} | AvgSet={conformal_res['avgSetSize']} | AllergenCRC Recall={allergen_crc['testAllergenRecall']}")
    print(f"[{domain_code}] Explainability Check    -> Spearman rho={explainability_val['spearmanRho']} | S_hier={semeval_hier['hierarchicalScore']} | NegationExact {neg_stress['naiveKeywordBaseline']['exactMatchAccuracy']}->{neg_stress['contextEngineUpgraded']['exactMatchAccuracy']}")

    ckpt_payload = {
        "domain_code": domain_code,
        "decoupled_heads": True,
        "semantic_dim": sem_dim,
        "model_state": best_state,
        **chosen_scaler_spec,
        "cat_classes": cat_encoder.classes_.tolist(),
        "tokenizer": tokenizer.to_dict(),
        "num_cols": NUM_COLS,
        "cat_cols": CAT_COLS,
        "allergen_cols": [c.replace("allergen_", "") for c in ALLERGEN_COLS],
        "independent_nut_labels": domain_code == "CN" or "declaration_known" in df,
        "class_names": CLASS_NAMES,
        "temperature": float(T_opt),
        "conformal_alpha": float(alpha_eff),
        "conformal_q_hat_marginal": float(conformal_res["qHatMarginal"]),
        "conformal_q_hat_per_class": [float(v) for v in conformal_res["qHatPerClass"]],
        "allergen_crc_cutoff": float(allergen_crc["probCutoff"]),
    }
    ckpt_path = os.path.join(ARTIFACTS_DIR, ckpt_filename)
    torch.save(ckpt_payload, ckpt_path)

    report = {
        "domain_code": domain_code,
        "dataset_source": dataset_label,
        "train_samples": int(len(train_df)),
        "val_temp_samples": int(len(val_temp_df)),
        "cal_conformal_samples": int(len(cal_cp_df)),
        "val_samples": int(len(raw_val_df)),
        "test_samples": int(len(test_df)),
        "flagship_model": dl_metrics,
        "semantic_encoder": {
            "backbone": "paraphrase-multilingual-MiniLM-L12-v2",
            "backend": get_semantic_encoder().backend,
            "embeddingDim": sem_dim,
            "meanClsToSemanticAttnWeight": sem_token_attn_mean,
            "xgbSvdComponents": 32,
        },
        "ensemble_fusion": {
            "modelName": f"FT-Transformer + XGBoost Stacking ({domain_code})",
            "alphaFt": stack_res["alphaFt"],
            "alphaXgb": round(1.0 - stack_res["alphaFt"], 2),
            "xgbTemperature": stack_res["xgbTemperature"],
            "ensTemperature": stack_res["ensTemperature"],
            "accuracy": ens_metrics["accuracy"],
            "macroF1": ens_metrics["macro_f1"],
            "rocAuc": ens_metrics["roc_auc"],
            "ece": stack_res["ensembleEce"],
            "nll": stack_res["ensembleNll"],
            "conformalClassCondCov": ens_conformal["classConditionalEmpiricalCoverage"],
            "conformalAvgSetSize": ens_conformal["avgSetSize"],
            "gainVsFtAcc": round(ens_metrics["accuracy"] - dl_metrics["accuracy"], 4),
            "gainVsXgbAcc": round(ens_metrics["accuracy"] - xgb_metrics["accuracy"], 4),
        },
        "aux_tasks": {
            "nova_processing_accuracy": round(nova_acc, 4),
            "allergen_multilabel_macro_f1": round(allergen_f1, 4),
            "allergen_multilabel_macro_auc": round(allergen_auc, 4),
            "allergen_crc_recall_at_10pct_fnr": allergen_crc["testAllergenRecall"],
            "allergen_crc_prob_cutoff": allergen_crc["probCutoff"],
        },
        "calibration": {
            "optimalTemperature": T_opt,
            "testBenchmark": cal_bench["testBenchmark"],
            "reliabilityDiagram": cal_bench["reliabilityDiagram"],
        },
        "conformal": conformal_res,
        "allergen_crc": allergen_crc,
        "allergen_evaluation_rows": int(valid_te.sum()),
        "allergen_evaluation_known_per_label": dict(zip(ALLERGEN_COLS, (all_te >= 0).sum(axis=0).tolist())),
        "allergen_calibration_rows": int(valid_cal.sum()),
        "explainability_validation": explainability_val,
        "semeval_hierarchical": semeval_hier,
        "negation_stress_test": neg_stress,
        "ablation_studies": {
            "preprocessingComparison": [probe_std, probe_qt],
            "multitaskComparison": [probe_single, probe_coupled, probe_decoupled],
        },
        "global_feature_attentions": global_feature_attentions,
        "training_history": history,
        "benchmarks": [rf_metrics, xgb_metrics, mlp_metrics, resnet_metrics, dl_metrics],
    }
    with open(os.path.join(ARTIFACTS_DIR, metrics_filename), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    return report


def run(cn_only: bool = False, us_only: bool = False):
    torch.manual_seed(42)
    np.random.seed(42)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"[DualDomainFoodModel] 使用计算设备: {device} (cn_only={cn_only}, us_only={us_only})")

    us_metrics_path = os.path.join(ARTIFACTS_DIR, "food_us_metrics.json")
    if cn_only and os.path.exists(us_metrics_path):
        with open(us_metrics_path, "r", encoding="utf-8") as f:
            us_report = json.load(f)
        print(f"[DualDomainFoodModel] 复用已收敛的美方 US 模型指标: Acc={us_report['flagship_model']['accuracy']}")
    else:
        df_off = food_for_training(DATA_PATH)
        us_report = train_single_domain(
            domain_code="US",
            df=df_off,
            dataset_label=f"Open Food Facts 美国销售商品域 (United States · {len(df_off):,} 条)",
            ckpt_filename="food_us_ft.pt",
            metrics_filename="food_us_metrics.json",
            device=device,
            batch_size=512,
            epochs=16,
            max_vocab_size=14000,
            min_freq=3,
            max_len=96,
            dropout=0.18,
            lr=1.5e-3,
        )

    cn_report = None
    cn_metrics_path = os.path.join(ARTIFACTS_DIR, "food_cn_metrics.json")
    if us_only and os.path.exists(cn_metrics_path):
        with open(cn_metrics_path, "r", encoding="utf-8") as f:
            cn_report = json.load(f)
        print(f"[DualDomainFoodModel] 复用已收敛的中方 CN 模型指标: Acc={cn_report['flagship_model']['accuracy']}")
    elif os.path.exists(CN_DATA_PATH):
        df_cn = food_for_training(CN_DATA_PATH)
        cn_report = train_single_domain(
            domain_code="CN",
            df=df_cn,
            dataset_label=f"中国食物成分表第6版 + 下厨房大规模中餐食谱独立域 ({len(df_cn):,} 条)",
            ckpt_filename="food_cn_ft.pt",
            metrics_filename="food_cn_metrics.json",
            device=device,
            batch_size=512 if len(df_cn) >= 20000 else 128,
            epochs=16,
            max_vocab_size=14000 if len(df_cn) >= 20000 else 6000,
            min_freq=3 if len(df_cn) >= 20000 else 2,
            max_len=96,
            dropout=0.18,
            lr=1.5e-3,
        )

    domain_breakdown = {
        "OFF_US_independent": {
            "samples": us_report["test_samples"],
            "accuracy": us_report["flagship_model"]["accuracy"],
            "macroF1": us_report["flagship_model"]["macro_f1"],
            "rocAuc": us_report["flagship_model"]["roc_auc"],
        }
    }
    domain_models = {"US": us_report}
    dataset_source = us_report["dataset_source"]
    if cn_report:
        domain_models["CN"] = cn_report
        domain_breakdown["CN_Cuisine_independent"] = {
            "samples": cn_report["test_samples"],
            "accuracy": cn_report["flagship_model"]["accuracy"],
            "macroF1": cn_report["flagship_model"]["macro_f1"],
            "rocAuc": cn_report["flagship_model"]["roc_auc"],
        }
        dataset_source = f"{us_report['dataset_source']} | {cn_report['dataset_source']}（双域隔离独立训练 + 自动路由器）"

    summary_report = dict(us_report)
    summary_report["dataset_source"] = dataset_source
    summary_report["domain_breakdown"] = domain_breakdown
    summary_report["domain_models"] = domain_models
    with open(os.path.join(ARTIFACTS_DIR, "food_metrics.json"), "w", encoding="utf-8") as f:
        json.dump(summary_report, f, ensure_ascii=False, indent=2)

    print(f"\n[DualDomainFoodModel] 8 篇论文驱动的双域重训与消融报告已保存至 {ARTIFACTS_DIR}")


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("--cn-only", action="store_true", help="Only retrain CN domain model and keep existing US checkpoint")
    p.add_argument("--us-only", action="store_true", help="Only retrain US domain model and keep existing CN checkpoint")
    a = p.parse_args()
    run(cn_only=a.cn_only, us_only=a.us_only)
