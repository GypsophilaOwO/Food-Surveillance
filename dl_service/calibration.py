#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
模型可信概率校准与双重保形不确定性量化引擎 (Calibration + Split Conformal Prediction & CRC)
-----------------------------------------------------------------------------------------------
核心同行评审文献依据:
1. Guo, C., Pleiss, G., Sun, Y., & Weinberger, K. Q. (2017). On Calibration of Modern Neural Networks.
   ICML 2017. (ECE Eq. 3, MCE Eq. 5, Temperature Scaling Eq. 9, Reliability Diagrams Fig. 1 & 4).
2. Angelopoulos, A. N., & Bates, S. (2021). A Gentle Introduction to Conformal Prediction and
   Distribution-Free Uncertainty Quantification. arXiv:2107.07511.
   (Section 1 LAC Score & Theorem 1; Section 2.1 Randomized APS Eq. 3; Section 3.1 Adaptivity;
    Section 4.2 Class-Conditional Coverage Eq. 9; Section 4.3 Multi-Label Conformal Risk Control Eq. 11).
"""

import math
from typing import Dict, List, Optional

import numpy as np
from scipy.optimize import minimize_scalar
from sklearn.isotonic import IsotonicRegression


def softmax_np(logits: np.ndarray, temperature: float = 1.0) -> np.ndarray:
    t = max(0.05, float(temperature))
    scaled = logits / t
    scaled = scaled - np.max(scaled, axis=-1, keepdims=True)
    exp = np.exp(scaled)
    return exp / np.sum(exp, axis=-1, keepdims=True)


def compute_nll(probs: np.ndarray, labels: np.ndarray) -> float:
    p_clip = np.clip(probs, 1e-7, 1.0)
    idx = np.arange(len(labels))
    return float(-np.mean(np.log(p_clip[idx, labels])))


def compute_brier(probs: np.ndarray, labels: np.ndarray) -> float:
    n_classes = probs.shape[1]
    one_hot = np.eye(n_classes, dtype=float)[labels]
    return float(np.mean(np.sum((probs - one_hot) ** 2, axis=1)))


def compute_calibration_metrics(
    probs: np.ndarray,
    labels: np.ndarray,
    n_bins: int = 15,
) -> Dict[str, object]:
    """
    按 Guo et al. (2017) Eq. (3) 与 (5) 计算 ECE (M=15), MCE, NLL, Brier 与 15-bin 可靠性图表数据。
    """
    confidences = np.max(probs, axis=1)
    preds = np.argmax(probs, axis=1)
    accuracies = (preds == labels).astype(float)

    n = len(labels)
    bin_edges = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    mce = 0.0
    bins_out: List[Dict[str, object]] = []

    for m in range(n_bins):
        lo, hi = float(bin_edges[m]), float(bin_edges[m + 1])
        if m == 0:
            in_bin = (confidences >= lo) & (confidences <= hi)
        else:
            in_bin = (confidences > lo) & (confidences <= hi)
        cnt = int(np.sum(in_bin))
        if cnt > 0:
            avg_conf = float(np.mean(confidences[in_bin]))
            avg_acc = float(np.mean(accuracies[in_bin]))
            gap = abs(avg_acc - avg_conf)
            ece += (cnt / max(1, n)) * gap
            mce = max(mce, gap)
        else:
            avg_conf = round((lo + hi) * 0.5, 4)
            avg_acc = None
            gap = 0.0
        bins_out.append({
            "binIndex": m + 1,
            "binLower": round(lo, 3),
            "binUpper": round(hi, 3),
            "count": cnt,
            "avgConfidence": round(avg_conf, 4),
            "avgAccuracy": round(avg_acc, 4) if avg_acc is not None else None,
            "gap": round(gap, 4),
        })

    return {
        "accuracy": round(float(np.mean(accuracies)), 4),
        "avgConfidence": round(float(np.mean(confidences)), 4),
        "ece": round(float(ece), 5),
        "mce": round(float(mce), 5),
        "nll": round(compute_nll(probs, labels), 5),
        "brier": round(compute_brier(probs, labels), 5),
        "bins": bins_out,
    }


def fit_temperature(val_logits: np.ndarray, val_labels: np.ndarray) -> float:
    """
    Guo et al. (2017) Section 4.2 Eq. (9): 在独立验证集 logits 上最小化 NLL 求标量温度 T*.
    """
    res = minimize_scalar(
        lambda t: compute_nll(softmax_np(val_logits, temperature=t), val_labels),
        bounds=(0.25, 6.0),
        method="bounded",
    )
    return float(res.x)


def _fit_histogram_binning_probs(
    val_probs: np.ndarray, val_labels: np.ndarray, eval_probs: np.ndarray, n_bins: int = 15
) -> np.ndarray:
    k_cls = val_probs.shape[1]
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    cal_eval = np.zeros_like(eval_probs, dtype=float)
    for c in range(k_cls):
        y_bin = (val_labels == c).astype(float)
        p_val_c = val_probs[:, c]
        p_ev_c = eval_probs[:, c]
        prior = float(np.mean(y_bin))
        for m in range(n_bins):
            lo, hi = edges[m], edges[m + 1]
            v_mask = (p_val_c >= lo) & (p_val_c <= hi) if m == 0 else (p_val_c > lo) & (p_val_c <= hi)
            e_mask = (p_ev_c >= lo) & (p_ev_c <= hi) if m == 0 else (p_ev_c > lo) & (p_ev_c <= hi)
            theta_m = float(np.mean(y_bin[v_mask])) if np.any(v_mask) else prior
            cal_eval[e_mask, c] = max(1e-6, theta_m)
    row_sums = np.clip(cal_eval.sum(axis=1, keepdims=True), 1e-8, None)
    return cal_eval / row_sums


def _fit_isotonic_probs(
    val_probs: np.ndarray, val_labels: np.ndarray, eval_probs: np.ndarray
) -> np.ndarray:
    k_cls = val_probs.shape[1]
    cal_eval = np.zeros_like(eval_probs, dtype=float)
    for c in range(k_cls):
        iso = IsotonicRegression(y_min=1e-6, y_max=1.0, out_of_bounds="clip")
        iso.fit(val_probs[:, c], (val_labels == c).astype(float))
        cal_eval[:, c] = iso.predict(eval_probs[:, c])
    row_sums = np.clip(cal_eval.sum(axis=1, keepdims=True), 1e-8, None)
    return cal_eval / row_sums


def fit_and_benchmark_calibration(
    val_logits: np.ndarray,
    val_labels: np.ndarray,
    test_logits: np.ndarray,
    test_labels: np.ndarray,
) -> Dict[str, object]:
    """
    在 val 上拟合四种校准方案，并在未见 test 上横向比较 Accuracy / ECE / MCE / NLL / Brier，
    同时返回 Temperature Scaling 校准前后的 15-bin 可靠性曲线数据。
    """
    T_opt = fit_temperature(val_logits, val_labels)
    val_probs_raw = softmax_np(val_logits, 1.0)
    test_probs_raw = softmax_np(test_logits, 1.0)
    test_probs_temp = softmax_np(test_logits, T_opt)
    test_probs_hb = _fit_histogram_binning_probs(val_probs_raw, val_labels, test_probs_raw, n_bins=15)
    test_probs_iso = _fit_isotonic_probs(val_probs_raw, val_labels, test_probs_raw)

    m_raw = compute_calibration_metrics(test_probs_raw, test_labels, n_bins=15)
    m_hb = compute_calibration_metrics(test_probs_hb, test_labels, n_bins=15)
    m_iso = compute_calibration_metrics(test_probs_iso, test_labels, n_bins=15)
    m_temp = compute_calibration_metrics(test_probs_temp, test_labels, n_bins=15)

    def _row(name: str, m: dict) -> dict:
        return {
            "method": name,
            "accuracy": m["accuracy"],
            "ece": m["ece"],
            "mce": m["mce"],
            "nll": m["nll"],
            "brier": m["brier"],
        }

    return {
        "optimalTemperature": round(T_opt, 4),
        "testBenchmark": [
            _row("Uncalibrated (Raw Softmax)", m_raw),
            _row("Histogram Binning (15-bin)", m_hb),
            _row("Isotonic Regression", m_iso),
            _row(f"Temperature Scaling (T*={T_opt:.3f})", m_temp),
        ],
        "reliabilityDiagram": {
            "beforeBins": m_raw["bins"],
            "afterBins": m_temp["bins"],
            "eceBefore": m_raw["ece"],
            "eceAfter": m_temp["ece"],
            "mceBefore": m_raw["mce"],
            "mceAfter": m_temp["mce"],
            "nllBefore": m_raw["nll"],
            "nllAfter": m_temp["nll"],
            "brierBefore": m_raw["brier"],
            "brierAfter": m_temp["brier"],
        },
        "testCalibratedProbs": test_probs_temp,
    }


def _finite_sample_quantile(scores: np.ndarray, alpha: float) -> float:
    n = len(scores)
    if n == 0:
        return 1.0
    q_level = min(1.0, math.ceil((n + 1) * (1.0 - alpha)) / float(n))
    return float(np.quantile(scores, q_level, method="higher"))


def _compute_randomized_aps_scores(probs: np.ndarray, u: np.ndarray) -> np.ndarray:
    """
    Angelopoulos & Bates (2021) Sec. 2.1 & Romano et al. (2020) 随机平滑 APS 非一致性分数:
      s(x, y, u) = sum_{j < rank(y)} p_{pi_j}(x) + u * p_{pi_{rank(y)}}(x)
    避免离散高置信度模型产生 q_hat -> 1.0 的集合膨胀现象，严格保持有限样本可交换覆盖定理。
    """
    pi = np.argsort(-probs, axis=1, kind="mergesort")
    sorted_p = np.take_along_axis(probs, pi, axis=1)
    cum_incl = np.cumsum(sorted_p, axis=1)
    cum_prev = cum_incl - sorted_p
    smoothed_sorted = cum_prev + u.reshape(-1, 1) * sorted_p
    inv_pi = np.argsort(pi, axis=1, kind="mergesort")
    return np.take_along_axis(smoothed_sorted, inv_pi, axis=1)


def fit_conformal_prediction(
    cal_probs: np.ndarray,
    cal_labels: np.ndarray,
    test_probs: np.ndarray,
    test_labels: np.ndarray,
    class_names: List[str],
    alpha: float = 0.10,
    seed: int = 42,
) -> Dict[str, object]:
    """
    在独立校准集拟合 Split Conformal 预测器 (Angelopoulos & Bates 2021):
      - 主生产引擎: Class-Conditional LAC (Sec. 1 + Sec. 4.2 Eq. 9, s(x, y) = 1 - p_y)
        具有确定性推理、最小平均集合大小(Bayes 风险最优)与每类 >= 1 - alpha 有限样本覆盖保证；
      - 对比消融基准: Marginal LAC 与 Randomized APS (Sec. 2.1 Eq. 3 & Sec. 3.1 Adaptivity 比较)。
    """
    k_cls = cal_probs.shape[1]
    n_cal, n_te = len(cal_labels), len(test_labels)
    top1_te = np.argmax(test_probs, axis=1)

    # ---- Method A: LAC (Least Ambiguous Classifier, s(x, y) = 1 - p_y) ----
    cal_lac_scores = 1.0 - cal_probs[np.arange(n_cal), cal_labels]
    q_lac_marg = _finite_sample_quantile(cal_lac_scores, alpha)
    q_lac_per_class: List[float] = []
    for c in range(k_cls):
        c_scores = cal_lac_scores[cal_labels == c]
        q_c = _finite_sample_quantile(c_scores, alpha) if len(c_scores) >= 15 else q_lac_marg
        q_lac_per_class.append(round(q_c, 6))

    test_lac_mat = 1.0 - test_probs
    cc_lac_mask = test_lac_mat <= np.array(q_lac_per_class).reshape(1, -1)
    cc_lac_mask[np.arange(n_te), top1_te] = True
    marg_lac_mask = test_lac_mat <= q_lac_marg
    marg_lac_mask[np.arange(n_te), top1_te] = True

    cc_covered = cc_lac_mask[np.arange(n_te), test_labels]
    marg_covered = marg_lac_mask[np.arange(n_te), test_labels]
    cc_sizes = cc_lac_mask.sum(axis=1)

    # ---- Method B: Randomized APS (Sec. 2.1 Adaptivity 对比参考) ----
    rng = np.random.default_rng(seed)
    u_cal = rng.uniform(0.0, 1.0, size=n_cal)
    u_te = rng.uniform(0.0, 1.0, size=n_te)
    cal_aps_mat = _compute_randomized_aps_scores(cal_probs, u_cal)
    cal_aps_true = cal_aps_mat[np.arange(n_cal), cal_labels]
    q_aps_marg = _finite_sample_quantile(cal_aps_true, alpha)
    q_aps_per_class: List[float] = []
    for c in range(k_cls):
        c_scores = cal_aps_true[cal_labels == c]
        q_c = _finite_sample_quantile(c_scores, alpha) if len(c_scores) >= 15 else q_aps_marg
        q_aps_per_class.append(round(q_c, 6))
    test_aps_mat = _compute_randomized_aps_scores(test_probs, u_te)
    aps_cc_mask = test_aps_mat <= np.array(q_aps_per_class).reshape(1, -1)
    aps_cc_mask[np.arange(n_te), top1_te] = True
    aps_covered = aps_cc_mask[np.arange(n_te), test_labels]
    aps_sizes = aps_cc_mask.sum(axis=1)

    size_hist = {
        str(sz): int(np.sum(cc_sizes == sz))
        for sz in range(1, k_cls + 1)
    }

    per_class_cov = {}
    for c, cname in enumerate(class_names):
        c_mask = test_labels == c
        if np.any(c_mask):
            per_class_cov[cname] = {
                "marginalCov": round(float(np.mean(marg_covered[c_mask])), 4),
                "classConditionalCov": round(float(np.mean(cc_covered[c_mask])), 4),
                "apsClassConditionalCov": round(float(np.mean(aps_covered[c_mask])), 4),
                "avgSetSize": round(float(np.mean(cc_sizes[c_mask])), 3),
                "support": int(np.sum(c_mask)),
            }

    alpha_sweep: List[Dict[str, object]] = []
    for a in (0.10, 0.05, 0.02, 0.01):
        qs = [
            _finite_sample_quantile(cal_lac_scores[cal_labels == c], a)
            if np.sum(cal_labels == c) >= 15
            else _finite_sample_quantile(cal_lac_scores, a)
            for c in range(k_cls)
        ]
        m = test_lac_mat <= np.array(qs).reshape(1, -1)
        m[np.arange(n_te), top1_te] = True
        cov = float(np.mean(m[np.arange(n_te), test_labels]))
        sz = m.sum(axis=1)
        alpha_sweep.append({
            "alpha": a,
            "targetCoverage": round(1.0 - a, 4),
            "empiricalCoverage": round(cov, 4),
            "avgSetSize": round(float(np.mean(sz)), 3),
            "deferralRate": round(float(np.mean(sz > 1)), 4),
        })

    return {
        "targetCoverage": round(1.0 - alpha, 4),
        "alpha": alpha,
        "scoreMethod": "Class-Conditional LAC (Primary, Sec. 1 & 4.2) + Randomized APS Benchmark (Sec. 2.1)",
        "qHatMarginal": round(q_lac_marg, 6),
        "qHatPerClass": q_lac_per_class,
        "qHatApsMarginal": round(q_aps_marg, 6),
        "qHatApsPerClass": q_aps_per_class,
        "marginalEmpiricalCoverage": round(float(np.mean(marg_covered)), 4),
        "classConditionalEmpiricalCoverage": round(float(np.mean(cc_covered)), 4),
        "apsClassConditionalCoverage": round(float(np.mean(aps_covered)), 4),
        "highHazardCoverage": per_class_cov.get(class_names[-1], {}).get("classConditionalCov"),
        "avgSetSize": round(float(np.mean(cc_sizes)), 3),
        "apsAvgSetSize": round(float(np.mean(aps_sizes)), 3),
        "deferralRate": round(float(np.mean(cc_sizes > 1)), 4),
        "setSizeHistogram": size_hist,
        "perClassCoverage": per_class_cov,
        "alphaSweep": alpha_sweep,
    }


def fit_allergen_conformal_risk_control(
    cal_allergen_probs: np.ndarray,
    cal_allergen_targets: np.ndarray,
    test_allergen_probs: np.ndarray,
    test_allergen_targets: np.ndarray,
    alpha_fnr: float = 0.10,
) -> Dict[str, object]:
    """
    Angelopoulos & Bates (2021) Sec. 4.3 Eq. (11) Conformal Risk Control (多标签过敏原假阴性率控制):
      寻找最优阈值 lambda_hat，使 C_lambda(x) = {k : p_k >= 1 - lambda} 的期望漏报率 E[FNR] <= alpha_fnr。
    """
    # -1 denotes an unknown target. Only recorded positive labels enter the FNR.
    cal_known = cal_allergen_targets >= 0
    test_known = test_allergen_targets >= 0
    cal_allergen_targets = (cal_allergen_targets > 0).astype(float)
    test_allergen_targets = (test_allergen_targets > 0).astype(float)
    pos_mask_cal = cal_allergen_targets.sum(axis=1) > 0
    if not np.any(pos_mask_cal):
        return {
            "targetFnr": alpha_fnr,
            "probCutoff": 0.5,
            "calEmpiricalFnr": 0.0,
            "testEmpiricalFnr": 0.0,
            "testAllergenRecall": 1.0,
            "testAvgPredictedAllergens": 0.0,
        }

    p_cal = cal_allergen_probs[pos_mask_cal]
    y_cal = cal_allergen_targets[pos_mask_cal]
    n = len(p_cal)
    y_cnt = y_cal.sum(axis=1).astype(float)

    best_lam = 0.90
    best_r = 0.0
    for lam in np.linspace(0.05, 0.96, 183):
        cutoff = 1.0 - float(lam)
        pred_set = (p_cal >= cutoff).astype(float)
        tp = np.sum(pred_set * y_cal, axis=1)
        fnr_vec = 1.0 - tp / y_cnt
        r_hat = float(np.mean(fnr_vec))
        upper_bound = (n / float(n + 1)) * r_hat + (1.0 / float(n + 1))
        best_lam = float(lam)
        best_r = r_hat
        if upper_bound <= alpha_fnr:
            break

    prob_cutoff = max(0.05, min(0.95, 1.0 - best_lam))

    pos_mask_te = test_allergen_targets.sum(axis=1) > 0
    if np.any(pos_mask_te):
        p_te = test_allergen_probs[pos_mask_te]
        y_te = test_allergen_targets[pos_mask_te]
        pred_te = (p_te >= prob_cutoff).astype(float)
        fnr_te = float(np.mean(1.0 - np.sum(pred_te * y_te, axis=1) / y_te.sum(axis=1)))
        avg_labels = float(np.mean((pred_te * test_known[pos_mask_te]).sum(axis=1)))
    else:
        fnr_te = 0.0
        avg_labels = 0.0

    return {
        "targetFnr": alpha_fnr,
        "calKnownLabels": int(cal_known.sum()),
        "testKnownLabels": int(test_known.sum()),
        "lambdaHat": round(best_lam, 4),
        "probCutoff": round(prob_cutoff, 4),
        "calEmpiricalFnr": round(best_r, 4),
        "testEmpiricalFnr": round(fnr_te, 4),
        "testAllergenRecall": round(1.0 - fnr_te, 4),
        "testAvgPredictedAllergens": round(avg_labels, 3),
    }


def predict_conformal_decision(
    probs: np.ndarray,
    class_names: List[str],
    q_hat_per_class: Optional[List[float]] = None,
    q_hat_marginal: float = 0.25,
    entropy_threshold: float = 0.48,
) -> Dict[str, object]:
    """
    确定性 Split Class-Conditional LAC 保形决策集合生成 + CICLe 不确定性人工复核开关。
    """
    probs = np.asarray(probs, dtype=float)
    probs = probs / max(1e-9, float(probs.sum()))
    k_cls = len(class_names)

    p_safe = np.clip(probs, 1e-9, 1.0)
    norm_entropy = float(-np.sum(p_safe * np.log(p_safe)) / math.log(max(2, k_cls)))

    thresholds = (
        np.array(q_hat_per_class, dtype=float)
        if (q_hat_per_class and len(q_hat_per_class) == k_cls)
        else np.full(k_cls, q_hat_marginal)
    )
    order = np.argsort(-probs, kind="mergesort")
    best_idx = int(order[0])

    selected_indices: List[int] = []
    for idx in order:
        lac_score = 1.0 - float(probs[idx])
        if lac_score <= float(thresholds[idx]) or int(idx) == best_idx:
            selected_indices.append(int(idx))

    prediction_set = [class_names[i] for i in selected_indices]
    tail_threshold = 0.22
    reasons = []
    if len(prediction_set) > 1:
        reasons.append("MULTIPLE_GRADES")
    if norm_entropy >= entropy_threshold:
        reasons.append("HIGH_ENTROPY")
    if k_cls >= 4 and best_idx < 3 and probs[3] >= tail_threshold:
        reasons.append("HIGH_RISK_TAIL")

    return {
        "predictionSet": prediction_set,
        "uncertaintyEntropy": round(norm_entropy, 4),
        "needsHumanReview": bool(reasons),
        "reviewReasons": reasons,
        "reviewThresholds": {"entropy": float(entropy_threshold), "highRiskTail": tail_threshold,
                             **dict(zip(class_names, thresholds.tolist()))},
        "setSize": len(prediction_set),
    }
