#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
NYC DOHMH + Chicago Food Inspections 联合巡检深度学习训练与跨城市泛化验证脚本
包含：
1. 联合测试集 4 模型横向对比: RandomForest / XGBoost / PyTorch MLP / PyTorch MultimodalFTTransformer
2. 跨城市域泛化实验:
   - Train on NYC -> Zero-shot Test on Chicago
   - Train on Chicago -> Zero-shot Test on NYC
"""

import json
import os
import time
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import Dataset, DataLoader
from scipy.stats import pearsonr, spearmanr
from sklearn.ensemble import RandomForestClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import accuracy_score, f1_score, roc_auc_score, confusion_matrix
from data_quality import grouped
from inspection_evidence import missing_description, MISSING_TEXT
from sklearn.preprocessing import StandardScaler, LabelEncoder
from scipy.sparse import hstack, csr_matrix
from xgboost import XGBClassifier

from calibration import (
    fit_and_benchmark_calibration,
    fit_conformal_prediction,
    softmax_np,
)
from dl_models import (
    SimpleFoodTokenizer,
    FocalCrossEntropyLoss,
    MultimodalFTTransformer,
    TabularTextMLP,
    TabularTextResNet,
    build_adamw_param_groups,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(BASE_DIR, "data", "inspection_unified_clean.csv")
ARTIFACTS_DIR = os.path.join(BASE_DIR, "artifacts")
os.makedirs(ARTIFACTS_DIR, exist_ok=True)

NUM_COLS = [
    "baseline_risk_tier", "prev_inspections", "prev_high_risk_count",
    "prev_avg_risk_score", "prev_critical_rate", "days_since_last",
]
CAT_COLS = ["city", "facility_category", "inspection_category"]
CLASS_NAMES = ["SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"]


class InspectionDataset(Dataset):
    def __init__(self, x_num, x_cat, input_ids, risk_y, score_y, crit_y):
        self.x_num = torch.tensor(x_num, dtype=torch.float32)
        self.x_cat = torch.tensor(x_cat, dtype=torch.long)
        self.input_ids = input_ids
        self.risk_y = torch.tensor(risk_y, dtype=torch.long)
        self.score_y = torch.tensor(score_y, dtype=torch.float32)
        self.crit_y = torch.tensor(crit_y, dtype=torch.float32)

    def __len__(self):
        return len(self.risk_y)

    def __getitem__(self, idx):
        return (
            self.x_num[idx], self.x_cat[idx], self.input_ids[idx],
            self.risk_y[idx], self.score_y[idx], self.crit_y[idx],
        )


def compute_metrics(y_true, y_pred, y_prob) -> dict:
    acc = float(accuracy_score(y_true, y_pred))
    macro_f1 = float(f1_score(y_true, y_pred, average="macro"))
    auc = float(roc_auc_score(y_true, y_prob, multi_class="ovr", average="macro"))
    cm = confusion_matrix(y_true, y_pred).tolist()
    return {"accuracy": round(acc, 4), "macro_f1": round(macro_f1, 4), "roc_auc": round(auc, 4), "confusion_matrix": cm}


def encode_categories(train_df, other_dfs, cols):
    encoders = {}
    tr_cols = []
    for c in cols:
        le = LabelEncoder()
        tr_cols.append(le.fit_transform(train_df[c].astype(str)))
        encoders[c] = le
    tr_mat = np.stack(tr_cols, axis=1)

    out_mats = []
    for df in other_dfs:
        cols_arr = []
        for c in cols:
            le = encoders[c]
            known = set(le.classes_)
            vals = [v if v in known else le.classes_[0] for v in df[c].astype(str)]
            cols_arr.append(le.transform(vals))
        out_mats.append(np.stack(cols_arr, axis=1))
    return encoders, tr_mat, out_mats


def deep_coral_loss(source: torch.Tensor, target: torch.Tensor) -> torch.Tensor:
    """Deep CORAL 二阶协方差矩阵对齐损失（Sun & Saenko, ECCV 2016）"""
    d = source.size(1)
    ns, nt = source.size(0), target.size(0)
    if ns < 2 or nt < 2:
        return torch.tensor(0.0, device=source.device)

    src_c = source - source.mean(dim=0, keepdim=True)
    tgt_c = target - target.mean(dim=0, keepdim=True)
    cs = (src_c.t() @ src_c) / float(ns - 1)
    ct = (tgt_c.t() @ tgt_c) / float(nt - 1)
    return torch.sum((cs - ct) ** 2) / (4.0 * d * d)


def quantile_align_features(src_raw: np.ndarray, tgt_fit_raw: np.ndarray, tgt_eval_raw: np.ndarray) -> tuple:
    """无监督分位数特征分布对齐：将目标城市特征按经验 CDF 分位数映射至源城市数值分布空间"""
    aligned_fit = np.zeros_like(tgt_fit_raw, dtype=np.float32)
    aligned_eval = np.zeros_like(tgt_eval_raw, dtype=np.float32)
    q_grid = np.linspace(0.0, 1.0, 201)
    for col_idx in range(src_raw.shape[1]):
        src_q = np.quantile(src_raw[:, col_idx], q_grid)
        tgt_q = np.quantile(tgt_fit_raw[:, col_idx], q_grid)
        # 确保单调递增便于线性插值
        tgt_ranks_fit = np.interp(tgt_fit_raw[:, col_idx], tgt_q, q_grid)
        tgt_ranks_eval = np.interp(tgt_eval_raw[:, col_idx], tgt_q, q_grid)
        aligned_fit[:, col_idx] = np.interp(tgt_ranks_fit, q_grid, src_q)
        aligned_eval[:, col_idx] = np.interp(tgt_ranks_eval, q_grid, src_q)
    return aligned_fit, aligned_eval


def _eval_model_probs(model: MultimodalFTTransformer, loader: DataLoader, device: torch.device) -> tuple:
    model.eval()
    probs, ys_true = [], []
    with torch.no_grad():
        for xn, xc, xid, yr, _, _ in loader:
            out = model(xn.to(device), xc.to(device), xid.to(device))
            probs.append(F.softmax(out["risk_logits"], dim=-1).cpu().numpy())
            ys_true.append(yr.numpy())
    prob_arr = np.concatenate(probs, axis=0)
    y_true = np.concatenate(ys_true)
    return prob_arr, y_true


from typing import Dict, Optional

class InspectionSemanticDataset(torch.utils.data.Dataset):
    """7-tuple Inspection Dataset including Pretrained Bilingual 384-d MiniLM Embeddings."""

    def __init__(self, x_num, x_cat, ids, sem_embs, y_risk, y_score, y_crit):
        self.x_num = torch.tensor(x_num, dtype=torch.float32)
        self.x_cat = torch.tensor(x_cat, dtype=torch.long)
        self.ids = ids.long() if torch.is_tensor(ids) else torch.tensor(ids, dtype=torch.long)
        self.sem = torch.tensor(sem_embs, dtype=torch.float32)
        self.y_risk = torch.tensor(y_risk, dtype=torch.long)
        self.y_score = torch.tensor(y_score, dtype=torch.float32)
        self.y_crit = torch.tensor(y_crit, dtype=torch.float32)

    def __len__(self):
        return len(self.y_risk)

    def __getitem__(self, idx):
        return (
            self.x_num[idx],
            self.x_cat[idx],
            self.ids[idx],
            self.sem[idx],
            self.y_risk[idx],
            self.y_score[idx],
            self.y_crit[idx],
        )


def _unpack_insp_batch(batch):
    if len(batch) == 7:
        return batch
    xn, xc, xid, yr, ys, yc = batch
    return xn, xc, xid, None, yr, ys, yc


def fit_inspection_stacking(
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
    from calibration import compute_calibration_metrics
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


def _eval_sem_probs(model: MultimodalFTTransformer, loader: DataLoader, device: torch.device):
    model.eval()
    probs, ys_true = [], []
    with torch.no_grad():
        for batch in loader:
            xn, xc, xid, xsem, yr, _, _ = _unpack_insp_batch(batch)
            sem_t = xsem.to(device) if xsem is not None else None
            out = model(xn.to(device), xc.to(device), xid.to(device), sem_emb=sem_t)
            probs.append(F.softmax(out["risk_logits"], dim=-1).cpu().numpy())
            ys_true.append(yr.numpy())
    return np.concatenate(probs, axis=0), np.concatenate(ys_true)


def run_cross_city_experiment(
    df: pd.DataFrame,
    train_city: str,
    test_city: str,
    device: torch.device,
    sem_lookup: Optional[Dict[str, np.ndarray]] = None,
) -> dict:
    """
    三阶段跨城市域迁移消融实验（按主体隔离约 5% 校准集与 95% 未见测试集，杜绝数据泄漏）：
      1. Zero-Shot Baseline: 直接在目标城市推理
      2. Quantile + Deep CORAL Aligned (无监督 0% 目标标签): 分位数尺度校准 + 隐层协方差对齐
      3. Few-Shot Calibrated (约 5% 目标主体校准): 在 5% 校准集微调后在余下 95% 未见样本评估
    """
    print(f"\n=== 跨城市迁移三阶段消融实验: Train({train_city}) -> Test({test_city}) ===")
    tr_all = df[df["city"] == train_city].reset_index(drop=True)
    te_sample = df[df["city"] == test_city].sample(
        n=min(15000, len(df[df["city"] == test_city])), random_state=42
    ).reset_index(drop=True)

    te_df, tgt_calib_df = grouped(te_sample, .05)
    sampled = tr_all.sample(n=min(40000, len(tr_all)), random_state=42)
    tr_df, va_df = grouped(sampled, .1)

    cross_cat_cols = ["facility_category", "inspection_category"]
    src_raw_tr = tr_df[NUM_COLS].values
    scaler = StandardScaler()
    x_num_tr = scaler.fit_transform(src_raw_tr)
    x_num_va = scaler.transform(va_df[NUM_COLS].values)
    x_num_te_zero = scaler.transform(te_df[NUM_COLS].values)

    # 无监督分位数对齐 + StandardScaler
    q_calib_raw, q_eval_raw = quantile_align_features(
        src_raw_tr, tgt_calib_df[NUM_COLS].values, te_df[NUM_COLS].values
    )
    x_num_tgt_calib_aligned = scaler.transform(q_calib_raw)
    x_num_te_aligned = scaler.transform(q_eval_raw)

    encs, x_cat_tr, [x_cat_va, x_cat_tgt_calib, x_cat_te] = encode_categories(
        tr_df, [va_df, tgt_calib_df, te_df], cross_cat_cols
    )
    tok = SimpleFoodTokenizer(max_vocab_size=10000, min_freq=3, max_len=96).fit(tr_df["violation_text"].tolist())
    ids_tr = tok.batch_encode(tr_df["violation_text"].tolist())
    ids_va = tok.batch_encode(va_df["violation_text"].tolist())
    ids_tgt_calib = tok.batch_encode(tgt_calib_df["violation_text"].tolist())
    ids_te = tok.batch_encode(te_df["violation_text"].tolist())

    use_sem = bool(sem_lookup)
    sem_dim = len(next(iter(sem_lookup.values()))) if use_sem else 0
    if use_sem:
        zero_vec = np.zeros(sem_dim, dtype=np.float32)
        def _lookup_sem(texts_list):
            return np.stack([sem_lookup.get(str(t or "").strip() or "food", zero_vec) for t in texts_list], axis=0)
        sem_tr_c = _lookup_sem(tr_df["violation_text"].tolist())
        sem_va_c = _lookup_sem(va_df["violation_text"].tolist())
        sem_tgt_calib_c = _lookup_sem(tgt_calib_df["violation_text"].tolist())
        sem_te_c = _lookup_sem(te_df["violation_text"].tolist())
        ds_tr = InspectionSemanticDataset(
            x_num_tr, x_cat_tr, ids_tr, sem_tr_c,
            tr_df["risk_level"].values, tr_df["risk_score_target"].values, (tr_df["risk_level"].values >= 2).astype(float),
        )
        ds_va = InspectionSemanticDataset(
            x_num_va, x_cat_va, ids_va, sem_va_c,
            va_df["risk_level"].values, va_df["risk_score_target"].values, (va_df["risk_level"].values >= 2).astype(float),
        )
        ds_te_zero = InspectionSemanticDataset(
            x_num_te_zero, x_cat_te, ids_te, sem_te_c,
            te_df["risk_level"].values, te_df["risk_score_target"].values, (te_df["risk_level"].values >= 2).astype(float),
        )
        ds_tgt_calib = InspectionSemanticDataset(
            x_num_tgt_calib_aligned, x_cat_tgt_calib, ids_tgt_calib, sem_tgt_calib_c,
            tgt_calib_df["risk_level"].values, tgt_calib_df["risk_score_target"].values, (tgt_calib_df["risk_level"].values >= 2).astype(float),
        )
        ds_te_aligned = InspectionSemanticDataset(
            x_num_te_aligned, x_cat_te, ids_te, sem_te_c,
            te_df["risk_level"].values, te_df["risk_score_target"].values, (te_df["risk_level"].values >= 2).astype(float),
        )
    else:
        ds_tr = InspectionDataset(
            x_num_tr, x_cat_tr, ids_tr,
            tr_df["risk_level"].values, tr_df["risk_score_target"].values, (tr_df["risk_level"].values >= 2).astype(float),
        )
        ds_va = InspectionDataset(
            x_num_va, x_cat_va, ids_va,
            va_df["risk_level"].values, va_df["risk_score_target"].values, (va_df["risk_level"].values >= 2).astype(float),
        )
        ds_te_zero = InspectionDataset(
            x_num_te_zero, x_cat_te, ids_te,
            te_df["risk_level"].values, te_df["risk_score_target"].values, (te_df["risk_level"].values >= 2).astype(float),
        )
        ds_tgt_calib = InspectionDataset(
            x_num_tgt_calib_aligned, x_cat_tgt_calib, ids_tgt_calib,
            tgt_calib_df["risk_level"].values, tgt_calib_df["risk_score_target"].values, (tgt_calib_df["risk_level"].values >= 2).astype(float),
        )
        ds_te_aligned = InspectionDataset(
            x_num_te_aligned, x_cat_te, ids_te,
            te_df["risk_level"].values, te_df["risk_score_target"].values, (te_df["risk_level"].values >= 2).astype(float),
        )

    dl_tr = DataLoader(ds_tr, batch_size=512, shuffle=True)
    dl_va = DataLoader(ds_va, batch_size=512, shuffle=False)
    dl_te_zero = DataLoader(ds_te_zero, batch_size=512, shuffle=False)
    dl_te_aligned = DataLoader(ds_te_aligned, batch_size=512, shuffle=False)
    dl_tgt_calib = DataLoader(ds_tgt_calib, batch_size=128, shuffle=True)

    model = MultimodalFTTransformer(
        num_features=len(NUM_COLS),
        cat_cardinalities=[len(encs[c].classes_) for c in cross_cat_cols],
        vocab_size=len(tok.vocab),
        d_model=96, n_heads=4, n_tab_layers=2, max_len=96,
        num_classes=4, has_critical_head=True, semantic_dim=sem_dim, dropout=0.2,
    ).to(device)
    counts = np.bincount(tr_df["risk_level"].values, minlength=4).clip(min=1).astype(float)
    cls_w = torch.tensor(counts.sum() / (4.0 * counts), dtype=torch.float32, device=device)
    loss_fn = FocalCrossEntropyLoss(weight=cls_w, gamma=1.5, label_smoothing=0.05).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=1.5e-3, weight_decay=2e-4)
    use_amp = device.type == "cuda"
    scaler_amp = torch.amp.GradScaler("cuda", enabled=use_amp)

    best_f1, best_st = -1.0, None
    for ep in range(1, 9):
        model.train()
        for batch in dl_tr:
            xn, xc, xid, xsem, yr, ys, yc = _unpack_insp_batch(batch)
            xn, xc, xid, yr, ys = xn.to(device), xc.to(device), xid.to(device), yr.to(device), ys.to(device)
            xsem_t = xsem.to(device) if xsem is not None else None
            opt.zero_grad()
            with torch.amp.autocast("cuda", enabled=use_amp):
                out = model(xn, xc, xid, sem_emb=xsem_t)
                loss = loss_fn(out["risk_logits"], yr) + 0.15 * F.smooth_l1_loss(out["score_pred"], ys) / 50.0
            scaler_amp.scale(loss).backward()
            scaler_amp.step(opt)
            scaler_amp.update()
        model.eval()
        vp, vt = [], []
        with torch.no_grad():
            for batch in dl_va:
                xn, xc, xid, xsem, yr, _, _ = _unpack_insp_batch(batch)
                xsem_t = xsem.to(device) if xsem is not None else None
                vp.append(model(xn.to(device), xc.to(device), xid.to(device), sem_emb=xsem_t)["risk_logits"].argmax(-1).cpu().numpy())
                vt.append(yr.numpy())
        vf1 = f1_score(np.concatenate(vt), np.concatenate(vp), average="macro")
        if vf1 > best_f1:
            best_f1 = vf1
            best_st = {k: v.cpu() for k, v in model.state_dict().items()}

    # Stage 1: Zero-Shot Baseline
    model.load_state_dict({k: v.to(device) for k, v in best_st.items()})
    p_zero, y_true = _eval_sem_probs(model, dl_te_zero, device)
    m_zero = compute_metrics(y_true, p_zero.argmax(axis=1), p_zero)
    print(f"  [1] Zero-Shot Baseline        -> Acc={m_zero['accuracy']:.4f}, Macro-F1={m_zero['macro_f1']:.4f}, AUC={m_zero['roc_auc']:.4f}")

    # Stage 2: Unsupervised Quantile + Deep CORAL Alignment (0% target labels used)
    coral_opt = torch.optim.AdamW(model.parameters(), lr=4e-4, weight_decay=2e-4)
    tgt_iter = iter(dl_tgt_calib)
    for _ in range(3):
        model.train()
        for step_idx, b_s in enumerate(dl_tr):
            if step_idx >= 30:
                break
            try:
                b_t = next(tgt_iter)
            except StopIteration:
                tgt_iter = iter(dl_tgt_calib)
                b_t = next(tgt_iter)

            xn_s, xc_s, xid_s, xsem_s, yr_s, ys_s, _ = _unpack_insp_batch(b_s)
            xn_t, xc_t, xid_t, xsem_t, _, _, _ = _unpack_insp_batch(b_t)
            xn_s, xc_s, xid_s, yr_s, ys_s = xn_s.to(device), xc_s.to(device), xid_s.to(device), yr_s.to(device), ys_s.to(device)
            xn_t, xc_t, xid_t = xn_t.to(device), xc_t.to(device), xid_t.to(device)
            sem_st = xsem_s.to(device) if xsem_s is not None else None
            sem_tt = xsem_t.to(device) if xsem_t is not None else None
            coral_opt.zero_grad()
            with torch.amp.autocast("cuda", enabled=use_amp):
                out_s = model(xn_s, xc_s, xid_s, sem_emb=sem_st)
                out_t = model(xn_t, xc_t, xid_t, sem_emb=sem_tt)
                l_sup = loss_fn(out_s["risk_logits"], yr_s) + 0.15 * F.smooth_l1_loss(out_s["score_pred"], ys_s) / 50.0
                l_coral = deep_coral_loss(out_s["fused_repr"], out_t["fused_repr"])
                loss = l_sup + 2.0 * l_coral
            scaler_amp.scale(loss).backward()
            scaler_amp.step(coral_opt)
            scaler_amp.update()

    p_aligned, _ = _eval_sem_probs(model, dl_te_aligned, device)
    m_aligned = compute_metrics(y_true, p_aligned.argmax(axis=1), p_aligned)
    print(f"  [2] Quantile+CORAL (0% labels)-> Acc={m_aligned['accuracy']:.4f}, Macro-F1={m_aligned['macro_f1']:.4f}, AUC={m_aligned['roc_auc']:.4f}")

    # Stage 3: Few-Shot Target Calibration (5% target labels only, evaluated on remaining 95%)
    tgt_counts = np.bincount(tgt_calib_df["risk_level"].values, minlength=4).clip(min=1).astype(float)
    tgt_w = torch.tensor(tgt_counts.sum() / (4.0 * tgt_counts), dtype=torch.float32, device=device)
    tgt_loss_fn = FocalCrossEntropyLoss(weight=tgt_w, gamma=1.5, label_smoothing=0.05).to(device)
    fs_opt = torch.optim.AdamW(model.parameters(), lr=6e-4, weight_decay=2e-4)
    for _ in range(12):
        model.train()
        for batch in dl_tgt_calib:
            xn_t, xc_t, xid_t, xsem_t, yr_t, ys_t, _ = _unpack_insp_batch(batch)
            xn_t, xc_t, xid_t, yr_t, ys_t = xn_t.to(device), xc_t.to(device), xid_t.to(device), yr_t.to(device), ys_t.to(device)
            sem_tt = xsem_t.to(device) if xsem_t is not None else None
            fs_opt.zero_grad()
            with torch.amp.autocast("cuda", enabled=use_amp):
                out_t = model(xn_t, xc_t, xid_t, sem_emb=sem_tt)
                loss = tgt_loss_fn(out_t["risk_logits"], yr_t) + 0.15 * F.smooth_l1_loss(out_t["score_pred"], ys_t) / 50.0
            scaler_amp.scale(loss).backward()
            scaler_amp.step(fs_opt)
            scaler_amp.update()

    p_few, _ = _eval_sem_probs(model, dl_te_aligned, device)
    m_few = compute_metrics(y_true, p_few.argmax(axis=1), p_few)
    print(f"  [3] Few-Shot Calibrated (5%)  -> Acc={m_few['accuracy']:.4f}, Macro-F1={m_few['macro_f1']:.4f}, AUC={m_few['roc_auc']:.4f}")

    return {
        "train_city": train_city,
        "test_city": test_city,
        "test_samples": int(len(y_true)),
        "calibration_samples": len(tgt_calib_df),
        "split_unit": "entity_id",
        "accuracy": m_zero["accuracy"],
        "macro_f1": m_zero["macro_f1"],
        "roc_auc": m_zero["roc_auc"],
        "confusion_matrix": m_zero["confusion_matrix"],
        "zero_shot": {
            "accuracy": m_zero["accuracy"],
            "macroF1": m_zero["macro_f1"],
            "rocAuc": m_zero["roc_auc"],
        },
        "quantile_coral_aligned": {
            "accuracy": m_aligned["accuracy"],
            "macroF1": m_aligned["macro_f1"],
            "rocAuc": m_aligned["roc_auc"],
        },
        "few_shot_calibrated": {
            "accuracy": m_few["accuracy"],
            "macroF1": m_few["macro_f1"],
            "rocAuc": m_few["roc_auc"],
        },
    }


def training_frame(df):
    if df.groupby("entity_id").split.nunique().max() != 1:
        raise ValueError("Historical split leaks subjects")
    df = df.copy()
    df["violation_text"] = df.violation_text.fillna("").map(
        lambda t: MISSING_TEXT if missing_description(t) else t)
    # Legacy rows are in chronological entity order. 0 marks another event on the same day.
    same = df.days_since_last.eq(0)
    if same.any():
        prior = NUM_COLS[1:]
        if (same & df.groupby("entity_id").cumcount().eq(0)).any():
            raise ValueError("No anchor for same-day history")
        df.loc[same, prior] = np.nan
        df[prior] = df.groupby("entity_id", sort=False)[prior].ffill()
    return df


def run():
    torch.manual_seed(42)
    np.random.seed(42)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"[InspectionModel] 使用计算设备: {device}")

    df = training_frame(pd.read_csv(DATA_PATH))
    train_df = df[df["split"] == "train"].reset_index(drop=True)
    raw_val_df = df[df["split"] == "val"].reset_index(drop=True)
    test_df = df[df["split"] == "test"].reset_index(drop=True)

    # 按主体隔离: val_temp (early stop + Temperature Scaling) 与 cal_cp (Split Conformal 分位数标定)
    val_df, cal_df = grouped(raw_val_df, .5)

    scaler = StandardScaler()
    x_num_tr = scaler.fit_transform(train_df[NUM_COLS].values)
    x_num_va = scaler.transform(val_df[NUM_COLS].values)
    x_num_cal = scaler.transform(cal_df[NUM_COLS].values)
    x_num_te = scaler.transform(test_df[NUM_COLS].values)

    cat_encoders, x_cat_tr, [x_cat_va, x_cat_cal, x_cat_te] = encode_categories(train_df, [val_df, cal_df, test_df], CAT_COLS)

    tokenizer = SimpleFoodTokenizer(max_vocab_size=14000, min_freq=3, max_len=112)
    tokenizer.fit(train_df["violation_text"].tolist())
    ids_tr = tokenizer.batch_encode(train_df["violation_text"].tolist())
    ids_va = tokenizer.batch_encode(val_df["violation_text"].tolist())
    ids_cal = tokenizer.batch_encode(cal_df["violation_text"].tolist())
    ids_te = tokenizer.batch_encode(test_df["violation_text"].tolist())

    import joblib
    from sklearn.decomposition import TruncatedSVD
    from semantic_encoder import EMBEDDING_DIM, encode_texts_with_cache, get_semantic_encoder

    n_tr, n_va, n_cal, n_te = len(train_df), len(val_df), len(cal_df), len(test_df)
    all_insp_texts = (
        train_df["violation_text"].tolist()
        + val_df["violation_text"].tolist()
        + cal_df["violation_text"].tolist()
        + test_df["violation_text"].tolist()
    )
    sem_cache_path = os.path.join(ARTIFACTS_DIR, "emb_inspection.npz")
    all_sem = encode_texts_with_cache(all_insp_texts, sem_cache_path, batch_size=None, show_progress=True)
    sem_tr = all_sem[:n_tr]
    sem_va = all_sem[n_tr : n_tr + n_va]
    sem_cal = all_sem[n_tr + n_va : n_tr + n_va + n_cal]
    sem_te = all_sem[n_tr + n_va + n_cal :]
    sem_dim = int(sem_tr.shape[1]) if sem_tr.shape[1] > 0 else EMBEDDING_DIM

    sem_lookup: Dict[str, np.ndarray] = {}
    for txt, vec in zip(all_insp_texts, all_sem):
        key = str(txt or "").strip() or "food"
        if key not in sem_lookup:
            sem_lookup[key] = vec

    y_tr = train_df["risk_level"].values
    y_va = val_df["risk_level"].values
    y_cal = cal_df["risk_level"].values
    y_te = test_df["risk_level"].values

    # ==================================================================
    # 1. 基线对比: RandomForest & XGBoost (TF-IDF + Historical Tabular + MiniLM 32D SVD)
    # ==================================================================
    print("\n--- [Baseline 1 & 2] RandomForest & XGBoost (TF-IDF + History + MiniLM 32D SVD) ---")
    sem_svd = TruncatedSVD(n_components=32, random_state=42)
    sem_svd_tr = sem_svd.fit_transform(sem_tr)
    sem_svd_va = sem_svd.transform(sem_va)
    sem_svd_cal = sem_svd.transform(sem_cal)
    sem_svd_te = sem_svd.transform(sem_te)

    tfidf = TfidfVectorizer(max_features=350, tokenizer=SimpleFoodTokenizer.tokenize, token_pattern=None, lowercase=False, sublinear_tf=True)
    tf_tr = tfidf.fit_transform(train_df["violation_text"])
    tf_va = tfidf.transform(val_df["violation_text"])
    tf_cal = tfidf.transform(cal_df["violation_text"])
    tf_te = tfidf.transform(test_df["violation_text"])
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
    rf_metrics["model_name"] = "RandomForest (TF-IDF + History)"
    rf_metrics["latency_ms"] = round(rf_lat, 4)
    print(f"RandomForest -> Acc: {rf_metrics['accuracy']:.4f}, Macro-F1: {rf_metrics['macro_f1']:.4f}, AUC: {rf_metrics['roc_auc']:.4f}")

    xgb = XGBClassifier(
        n_estimators=240, max_depth=6, learning_rate=0.1,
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
    xgb_metrics["model_name"] = "XGBoost (TF-IDF + History)"
    xgb_metrics["latency_ms"] = round(xgb_lat, 4)
    print(f"XGBoost (+MiniLM) -> Acc: {xgb_metrics['accuracy']:.4f}, Macro-F1: {xgb_metrics['macro_f1']:.4f}, AUC: {xgb_metrics['roc_auc']:.4f}")

    # ==================================================================
    # 2. DataLoaders (7-tuple 含 384D 预训练双语向量)
    # ==================================================================
    ds_tr = InspectionSemanticDataset(
        x_num_tr, x_cat_tr, ids_tr, sem_tr, y_tr,
        train_df["risk_score_target"].values, (y_tr >= 2).astype(float),
    )
    ds_va = InspectionSemanticDataset(
        x_num_va, x_cat_va, ids_va, sem_va, y_va,
        val_df["risk_score_target"].values, (y_va >= 2).astype(float),
    )
    ds_cal = InspectionSemanticDataset(
        x_num_cal, x_cat_cal, ids_cal, sem_cal, y_cal,
        cal_df["risk_score_target"].values, (y_cal >= 2).astype(float),
    )
    ds_te = InspectionSemanticDataset(
        x_num_te, x_cat_te, ids_te, sem_te, y_te,
        test_df["risk_score_target"].values, (y_te >= 2).astype(float),
    )
    dl_tr = DataLoader(ds_tr, batch_size=512, shuffle=True, pin_memory=True)
    dl_va = DataLoader(ds_va, batch_size=512, shuffle=False, pin_memory=True)
    dl_cal = DataLoader(ds_cal, batch_size=512, shuffle=False, pin_memory=True)
    dl_te = DataLoader(ds_te, batch_size=512, shuffle=False, pin_memory=True)

    # ==================================================================
    # 3. PyTorch Baseline: TabularTextMLP
    # ==================================================================
    print("\n--- [Baseline 3] PyTorch TabularTextMLP ---")
    cat_cards = [len(cat_encoders[c].classes_) for c in CAT_COLS]
    mlp = TabularTextMLP(
        num_features=len(NUM_COLS),
        cat_cardinalities=cat_cards,
        vocab_size=len(tokenizer.vocab),
        hidden_dim=192,
        num_classes=4,
    ).to(device)
    opt_mlp = torch.optim.AdamW(mlp.parameters(), lr=2e-3, weight_decay=1e-4)
    best_mlp_f1, best_mlp_state = -1.0, None
    for epoch in range(1, 13):
        mlp.train()
        for batch in dl_tr:
            xn, xc, xid, _, yr, _, _ = _unpack_insp_batch(batch)
            opt_mlp.zero_grad()
            loss = F.cross_entropy(mlp(xn.to(device), xc.to(device), xid.to(device)), yr.to(device))
            loss.backward()
            opt_mlp.step()
        mlp.eval()
        vp, vt = [], []
        with torch.no_grad():
            for batch in dl_va:
                xn, xc, xid, _, yr, _, _ = _unpack_insp_batch(batch)
                vp.append(mlp(xn.to(device), xc.to(device), xid.to(device)).argmax(-1).cpu().numpy())
                vt.append(yr.numpy())
        vf1 = f1_score(np.concatenate(vt), np.concatenate(vp), average="macro")
        if vf1 > best_mlp_f1:
            best_mlp_f1 = vf1
            best_mlp_state = {k: v.cpu() for k, v in mlp.state_dict().items()}

    mlp.load_state_dict({k: v.to(device) for k, v in best_mlp_state.items()})
    mlp.eval()
    t_inf = time.time()
    mlp_probs = []
    with torch.no_grad():
        for batch in dl_te:
            xn, xc, xid, _, _, _, _ = _unpack_insp_batch(batch)
            mlp_probs.append(F.softmax(mlp(xn.to(device), xc.to(device), xid.to(device)), dim=-1).cpu().numpy())
    mlp_lat = (time.time() - t_inf) / len(y_te) * 1000.0
    mlp_prob = np.concatenate(mlp_probs, axis=0)
    mlp_metrics = compute_metrics(y_te, mlp_prob.argmax(axis=1), mlp_prob)
    mlp_metrics["model_name"] = "PyTorch TabularTextMLP"
    mlp_metrics["latency_ms"] = round(mlp_lat, 4)
    print(f"PyTorch MLP  -> Acc: {mlp_metrics['accuracy']:.4f}, Macro-F1: {mlp_metrics['macro_f1']:.4f}, AUC: {mlp_metrics['roc_auc']:.4f}")

    # ==================================================================
    # 3b. PyTorch Strong Baseline: TabularTextResNet (Gorishniy 2021 Eq. 2)
    # ==================================================================
    print("\n--- [Baseline 4] PyTorch TabularTextResNet (Gorishniy Eq. 2) ---")
    resnet = TabularTextResNet(
        num_features=len(NUM_COLS), cat_cardinalities=cat_cards,
        vocab_size=len(tokenizer.vocab), d_main=192, d_hidden_factor=2.0, n_layers=3, num_classes=4,
    ).to(device)
    opt_res = torch.optim.AdamW(build_adamw_param_groups(resnet, lr=1.5e-3, weight_decay=1e-4))
    best_res_f1, best_res_state = -1.0, None
    for _ in range(1, 13):
        resnet.train()
        for batch in dl_tr:
            xn, xc, xid, _, yr, _, _ = _unpack_insp_batch(batch)
            opt_res.zero_grad()
            loss = F.cross_entropy(resnet(xn.to(device), xc.to(device), xid.to(device)), yr.to(device))
            loss.backward()
            opt_res.step()
        resnet.eval()
        vp, vt = [], []
        with torch.no_grad():
            for batch in dl_va:
                xn, xc, xid, _, yr, _, _ = _unpack_insp_batch(batch)
                vp.append(resnet(xn.to(device), xc.to(device), xid.to(device)).argmax(-1).cpu().numpy())
                vt.append(yr.numpy())
        vf1 = f1_score(np.concatenate(vt), np.concatenate(vp), average="macro")
        if vf1 > best_res_f1:
            best_res_f1 = vf1
            best_res_state = {k: v.cpu() for k, v in resnet.state_dict().items()}
    resnet.load_state_dict({k: v.to(device) for k, v in best_res_state.items()})
    resnet.eval()
    t_inf = time.time()
    res_probs = []
    with torch.no_grad():
        for batch in dl_te:
            xn, xc, xid, _, _, _, _ = _unpack_insp_batch(batch)
            res_probs.append(F.softmax(resnet(xn.to(device), xc.to(device), xid.to(device)), dim=-1).cpu().numpy())
    res_lat = (time.time() - t_inf) / len(y_te) * 1000.0
    res_prob = np.concatenate(res_probs, axis=0)
    resnet_metrics = compute_metrics(y_te, res_prob.argmax(axis=1), res_prob)
    resnet_metrics["model_name"] = "PyTorch TabularResNet"
    resnet_metrics["latency_ms"] = round(res_lat, 4)
    print(f"TabularResNet -> Acc: {resnet_metrics['accuracy']:.4f}, Macro-F1: {resnet_metrics['macro_f1']:.4f}, AUC: {resnet_metrics['roc_auc']:.4f}")

    # ==================================================================
    # 4. Flagship: MultimodalFTTransformer (+ MiniLM [SEM] Token)
    # ==================================================================
    print("\n--- [Flagship] PyTorch MultimodalFTTransformer (NYC + Chicago + MiniLM) ---")
    counts = np.bincount(y_tr, minlength=4).astype(float)
    cls_weights = torch.tensor(counts.sum() / (4.0 * counts), dtype=torch.float32, device=device)

    model = MultimodalFTTransformer(
        num_features=len(NUM_COLS),
        cat_cardinalities=cat_cards,
        vocab_size=len(tokenizer.vocab),
        d_model=128,
        n_heads=4,
        n_tab_layers=3,
        max_len=112,
        num_classes=4,
        num_aux_classes=0,
        num_multilabels=0,
        has_critical_head=True,
        decoupled_heads=False,
        semantic_dim=sem_dim,
        dropout=0.18,
    ).to(device)

    risk_loss_fn = FocalCrossEntropyLoss(weight=cls_weights, gamma=1.5, label_smoothing=0.04).to(device)
    epochs = 14
    optimizer = torch.optim.AdamW(build_adamw_param_groups(model, lr=1.5e-3, weight_decay=2e-4))
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=5e-5)
    use_amp = device.type == "cuda"
    amp_scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    history = []
    best_val_f1, best_state = -1.0, None
    for epoch in range(1, epochs + 1):
        model.train()
        total_loss = 0.0
        for batch in dl_tr:
            xn, xc, xid, xsem, yr, ys, yc = _unpack_insp_batch(batch)
            xn, xc, xid, xsem = xn.to(device, non_blocking=True), xc.to(device, non_blocking=True), xid.to(device, non_blocking=True), xsem.to(device, non_blocking=True)
            yr, ys, yc = yr.to(device, non_blocking=True), ys.to(device, non_blocking=True), yc.to(device, non_blocking=True)
            optimizer.zero_grad()
            with torch.amp.autocast("cuda", enabled=use_amp):
                out = model(xn, xc, xid, sem_emb=xsem)
                l_risk = risk_loss_fn(out["risk_logits"], yr)
                l_score = F.smooth_l1_loss(out["score_pred"], ys) / 50.0
                l_crit = F.binary_cross_entropy_with_logits(out["critical_logit"], yc)
                loss = l_risk + 0.20 * l_score + 0.35 * l_crit

            amp_scaler.scale(loss).backward()
            amp_scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            amp_scaler.step(optimizer)
            amp_scaler.update()
            total_loss += float(loss.item()) * len(yr)

        scheduler.step()
        train_loss = total_loss / len(ds_tr)

        model.eval()
        val_loss = 0.0
        vp, vt = [], []
        with torch.no_grad():
            for batch in dl_va:
                xn, xc, xid, xsem, yr, _, _ = _unpack_insp_batch(batch)
                xn, xc, xid, xsem, yr = xn.to(device), xc.to(device), xid.to(device), xsem.to(device), yr.to(device)
                with torch.amp.autocast("cuda", enabled=use_amp):
                    out = model(xn, xc, xid, sem_emb=xsem)
                    vl = risk_loss_fn(out["risk_logits"], yr)
                val_loss += float(vl.item()) * len(yr)
                vp.append(out["risk_logits"].argmax(-1).cpu().numpy())
                vt.append(yr.cpu().numpy())

        val_loss /= len(ds_va)
        vp_cat = np.concatenate(vp)
        vt_cat = np.concatenate(vt)
        val_acc = float(accuracy_score(vt_cat, vp_cat))
        val_f1 = float(f1_score(vt_cat, vp_cat, average="macro"))
        history.append({
            "epoch": epoch,
            "train_loss": round(train_loss, 4),
            "val_loss": round(val_loss, 4),
            "val_accuracy": round(val_acc, 4),
            "val_f1": round(val_f1, 4),
        })
        print(f"Epoch {epoch:02d}/{epochs} | train_loss={train_loss:.4f} | val_loss={val_loss:.4f} | val_acc={val_acc:.4f} | val_f1={val_f1:.4f}")

        if val_f1 > best_val_f1:
            best_val_f1 = val_f1
            best_state = {k: v.cpu() for k, v in model.state_dict().items()}

    model.load_state_dict({k: v.to(device) for k, v in best_state.items()})
    model.eval()

    def _collect_logits(loader: DataLoader, need_attn: bool = False):
        l_list, a_list, sa_list = [], [], []
        with torch.no_grad():
            for batch in loader:
                xn, xc, xid, xsem, _, _, _ = _unpack_insp_batch(batch)
                out = model(xn.to(device), xc.to(device), xid.to(device), sem_emb=xsem.to(device))
                l_list.append(out["risk_logits"].cpu().numpy())
                if need_attn:
                    a_list.append(out["feature_attn"].cpu().numpy())
                    if out.get("sem_attn") is not None:
                        sa_list.append(out["sem_attn"].cpu().numpy())
        return (
            np.concatenate(l_list, axis=0),
            (np.concatenate(a_list, axis=0) if a_list else None),
            (np.concatenate(sa_list, axis=0) if sa_list else None),
        )

    va_logits, _, _ = _collect_logits(dl_va, False)
    cal_logits, _, _ = _collect_logits(dl_cal, False)

    t_inf = time.time()
    te_logits, dl_attn, dl_sem_attn = _collect_logits(dl_te, True)
    dl_lat = (time.time() - t_inf) / len(y_te) * 1000.0

    # Guo (2017) Temperature Scaling + 15-bin Reliability Benchmark & Angelopoulos (2021) Split Conformal
    cal_bench = fit_and_benchmark_calibration(va_logits, y_va, te_logits, y_te)
    T_opt = cal_bench["optimalTemperature"]
    cal_probs_calibrated = softmax_np(cal_logits, T_opt)
    dl_prob = cal_bench["testCalibratedProbs"]

    va_acc_base = float(accuracy_score(y_va, va_logits.argmax(axis=1)))
    alpha_eff = 0.025 if va_acc_base >= 0.96 else 0.10
    conformal_res = fit_conformal_prediction(cal_probs_calibrated, y_cal, dl_prob, y_te, CLASS_NAMES, alpha=alpha_eff)

    dl_metrics = compute_metrics(y_te, dl_prob.argmax(axis=1), dl_prob)
    dl_metrics["model_name"] = "MultimodalFTTransformer (PyTorch)"
    dl_metrics["latency_ms"] = round(dl_lat, 4)

    # ------------------------------------------------------------------
    # XGBoost + FT-Transformer 强表格异构融合 (Heterogeneous Stacking)
    # ------------------------------------------------------------------
    stack_res = fit_inspection_stacking(
        va_ft_logits=va_logits,
        va_xgb_probs=xgb_va_prob,
        y_va=y_va,
        cal_ft_logits=cal_logits,
        cal_xgb_probs=xgb_cal_prob,
        te_ft_logits=te_logits,
        te_xgb_probs=xgb_prob,
        y_te=y_te,
        ft_temperature=T_opt,
    )
    ens_prob = stack_res["testEnsembleProbs"]
    ens_metrics = compute_metrics(y_te, ens_prob.argmax(axis=1), ens_prob)
    ens_conformal = fit_conformal_prediction(
        stack_res["calEnsembleProbs"], y_cal, ens_prob, y_te, CLASS_NAMES, alpha=alpha_eff
    )

    xgb.save_model(os.path.join(ARTIFACTS_DIR, "xgb_inspection.ubj"))
    joblib.dump({
        "tfidf": tfidf,
        "sem_svd": sem_svd,
        "alpha_ft": stack_res["alphaFt"],
        "xgb_temperature": stack_res["xgbTemperature"],
        "ens_temperature": stack_res["ensTemperature"],
        "ens_conformal_q_hat_marginal": float(ens_conformal["qHatMarginal"]),
        "ens_conformal_q_hat_per_class": [float(v) for v in ens_conformal["qHatPerClass"]],
    }, os.path.join(ARTIFACTS_DIR, "xgb_inspection_meta.joblib"))

    print(
        f"[Inspection] Heterogeneous Ensemble (alpha_ft={stack_res['alphaFt']}) "
        f"-> Acc={ens_metrics['accuracy']:.4f} (FT={dl_metrics['accuracy']:.4f}, XGB={xgb_metrics['accuracy']:.4f}) "
        f"| F1={ens_metrics['macro_f1']:.4f} | AUC={ens_metrics['roc_auc']:.4f} | ECE={stack_res['ensembleEce']:.5f}"
    )

    # Split test metrics by city
    nyc_mask = (test_df["city"].values == "NYC")
    chi_mask = (test_df["city"].values == "CHICAGO")
    nyc_split_metrics = compute_metrics(y_te[nyc_mask], dl_prob[nyc_mask].argmax(axis=1), dl_prob[nyc_mask])
    chi_split_metrics = compute_metrics(y_te[chi_mask], dl_prob[chi_mask].argmax(axis=1), dl_prob[chi_mask])

    mean_attn = dl_attn.mean(axis=0)
    attn_labels = NUM_COLS + CAT_COLS
    global_feature_attentions = {attn_labels[i]: round(float(mean_attn[i]), 4) for i in range(len(attn_labels))}
    global_feature_attentions = dict(sorted(global_feature_attentions.items(), key=lambda x: x[1], reverse=True))
    sem_token_attn_mean = round(float(dl_sem_attn.mean()), 4) if dl_sem_attn is not None else 0.0

    # Gorishniy (2021) Sec. 5.3 Attention vs Permutation Validation
    n_perm = min(2000, len(y_te))
    xn_p = torch.tensor(x_num_te[:n_perm], dtype=torch.float32, device=device)
    xc_p = torch.tensor(x_cat_te[:n_perm], dtype=torch.long, device=device)
    xid_p = ids_te[:n_perm].to(device)
    xsem_p = torch.tensor(sem_te[:n_perm], dtype=torch.float32, device=device)
    y_p = y_te[:n_perm]
    with torch.no_grad():
        base_acc_p = float(accuracy_score(y_p, model(xn_p, xc_p, xid_p, sem_emb=xsem_p)["risk_logits"].argmax(-1).cpu().numpy()))
    rng_p = np.random.default_rng(42)
    perm_drops = []
    for j in range(xn_p.size(1)):
        xn_m = xn_p.clone()
        xn_m[:, j] = xn_m[torch.tensor(rng_p.permutation(n_perm), device=device, dtype=torch.long), j]
        with torch.no_grad():
            acc_j = float(accuracy_score(y_p, model(xn_m, xc_p, xid_p, sem_emb=xsem_p)["risk_logits"].argmax(-1).cpu().numpy()))
        perm_drops.append(max(0.0, base_acc_p - acc_j))
    for cj in range(xc_p.size(1)):
        xc_m = xc_p.clone()
        xc_m[:, cj] = xc_m[torch.tensor(rng_p.permutation(n_perm), device=device, dtype=torch.long), cj]
        with torch.no_grad():
            acc_c = float(accuracy_score(y_p, model(xn_p, xc_m, xid_p, sem_emb=xsem_p)["risk_logits"].argmax(-1).cpu().numpy()))
        perm_drops.append(max(0.0, base_acc_p - acc_c))
    rho_insp, p_insp = spearmanr(mean_attn, np.asarray(perm_drops, dtype=float))
    pear_insp, _ = pearsonr(mean_attn, np.asarray(perm_drops, dtype=float))
    explainability_val = {
        "method": "Gorishniy (2021) Sec. 5.3 CLS Attention vs Permutation Test",
        "sampleCount": n_perm,
        "spearmanRho": round(float(0.0 if np.isnan(rho_insp) else rho_insp), 4),
        "spearmanPValue": round(float(1.0 if np.isnan(p_insp) else p_insp), 6),
        "pearsonR": round(float(0.0 if np.isnan(pear_insp) else pear_insp), 4),
    }

    print(f"\nMultimodalFTTransformer -> Unified Acc: {dl_metrics['accuracy']:.4f}, Macro-F1: {dl_metrics['macro_f1']:.4f}, AUC: {dl_metrics['roc_auc']:.4f} (semTokenAttn={sem_token_attn_mean})")
    print(f"Inspection Calibration  -> T*={T_opt:.3f} | ECE: {cal_bench['reliabilityDiagram']['eceBefore']} -> {cal_bench['reliabilityDiagram']['eceAfter']} | ClassCondCov={conformal_res['classConditionalEmpiricalCoverage']} | Spearman rho={explainability_val['spearmanRho']}")
    print(f"NYC Subset Test Acc: {nyc_split_metrics['accuracy']:.4f} | Chicago Subset Test Acc: {chi_split_metrics['accuracy']:.4f}")

    # ==================================================================
    # 5. 跨城市域泛化实验 (含 MiniLM 语义嵌入加持 Zero-Shot)
    # ==================================================================
    cross_nyc_to_chi = run_cross_city_experiment(df, "NYC", "CHICAGO", device, sem_lookup=sem_lookup)
    cross_chi_to_nyc = run_cross_city_experiment(df, "CHICAGO", "NYC", device, sem_lookup=sem_lookup)

    # Save Checkpoint & Artifacts
    ckpt_path = os.path.join(ARTIFACTS_DIR, "inspection_multimodal_ft.pt")
    torch.save({
        "data_contract": "grouped-v231",
        "model_state": best_state,
        "semantic_dim": sem_dim,
        "scaler_mean": scaler.mean_.tolist(),
        "scaler_scale": scaler.scale_.tolist(),
        "cat_encoders": {c: cat_encoders[c].classes_.tolist() for c in CAT_COLS},
        "tokenizer": tokenizer.to_dict(),
        "num_cols": NUM_COLS,
        "cat_cols": CAT_COLS,
        "class_names": CLASS_NAMES,
        "temperature": float(T_opt),
        "conformal_alpha": float(alpha_eff),
        "conformal_q_hat_marginal": float(conformal_res["qHatMarginal"]),
        "conformal_q_hat_per_class": [float(v) for v in conformal_res["qHatPerClass"]],
    }, ckpt_path)

    report = {
        "dataset_source": f"NYC DOHMH ({len(df[df['city']=='NYC']):,}) + Chicago Food Inspections ({len(df[df['city']=='CHICAGO']):,})",
        "train_samples": int(len(train_df)),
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
            "modelName": "FT-Transformer + XGBoost Stacking (Inspection)",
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
        "calibration": {
            "optimalTemperature": T_opt,
            "testBenchmark": cal_bench["testBenchmark"],
            "reliabilityDiagram": cal_bench["reliabilityDiagram"],
        },
        "conformal": conformal_res,
        "explainability_validation": explainability_val,
        "city_breakdown": {
            "NYC_test": nyc_split_metrics,
            "CHICAGO_test": chi_split_metrics,
        },
        "cross_city_generalization": {
            "NYC_to_CHICAGO": cross_nyc_to_chi,
            "CHICAGO_to_NYC": cross_chi_to_nyc,
        },
        "global_feature_attentions": global_feature_attentions,
        "training_history": history,
        "benchmarks": [rf_metrics, xgb_metrics, mlp_metrics, resnet_metrics, dl_metrics],
    }
    with open(os.path.join(ARTIFACTS_DIR, "inspection_metrics.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)

    print(f"[InspectionModel] 模型与跨城市评估报告已保存至 {ARTIFACTS_DIR}")


if __name__ == "__main__":
    run()
