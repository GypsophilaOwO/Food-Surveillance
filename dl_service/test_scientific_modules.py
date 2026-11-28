#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
科研机理与可信算法模块综合单元测试:
1. 预测微生物学物理动力学 (Baranyi & Roberts 1994 + Baranyi 2017 B-line + Rosso CTMI Gamma)
2. ConText 否定作用域与三态断言状态机 (Harkema 2009)
3. Temperature Scaling + Class-Conditional APS Conformal + Multi-Label CRC (Guo 2017 + Angelopoulos 2021)
"""

import numpy as np

from microbiology_kinetics import (
    PATHOGEN_PROFILES,
    baranyi2017_bcereus_mu_opt_temp,
    baranyi_dynamic_ode_growth,
    baranyi_isothermal_growth,
    compute_secondary_mu_max,
    evaluate_microbial_risk,
    rosso_cpm_temperature,
)
from context_negation import analyze_context_assertions
from calibration import (
    compute_calibration_metrics,
    fit_allergen_conformal_risk_control,
    fit_and_benchmark_calibration,
    fit_conformal_prediction,
    predict_conformal_decision,
    softmax_np,
)


def test_predictive_microbiology():
    # 1. 基数边界验证: T <= T_min 或 T >= T_max -> mu_max = 0
    vp = PATHOGEN_PROFILES["vibrio_parahaemolyticus"]
    assert rosso_cpm_temperature(-5.0, vp.T_min, vp.T_opt, vp.T_max) == 0.0
    assert rosso_cpm_temperature(5.0, vp.T_min, vp.T_opt, vp.T_max) == 0.0
    assert abs(rosso_cpm_temperature(vp.T_opt, vp.T_min, vp.T_opt, vp.T_max) - 1.0) < 1e-6
    assert rosso_cpm_temperature(45.0, vp.T_min, vp.T_opt, vp.T_max) == 0.0

    # 2. Baranyi 2017 B. cereus B-line 曲线单调区间检验 (10C < 22C < 37C, 60C灭活)
    mu_10 = baranyi2017_bcereus_mu_opt_temp(10.0)
    mu_22 = baranyi2017_bcereus_mu_opt_temp(22.0)
    mu_37 = baranyi2017_bcereus_mu_opt_temp(37.0)
    mu_60 = baranyi2017_bcereus_mu_opt_temp(60.0)
    assert 0.0 < mu_10 < mu_22 < mu_37
    assert mu_60 == 0.0

    # 3. 动态 ODE Eq. (7a-7c) 在恒温条件下的解必须吻合闭合解 Eq. (4b-5b)
    bc = PATHOGEN_PROFILES["bacillus_cereus_mixed"]
    mu_30 = compute_secondary_mu_max(30.0, bc, 6.6, 0.99)
    d_closed = baranyi_isothermal_growth(5.0, mu_30, bc.h0, bc.log_n0, bc.log_nmax)
    d_ode = baranyi_dynamic_ode_growth(lambda _t: 30.0, 5.0, bc, 6.6, 0.99)
    assert abs(d_closed - d_ode) < 0.02, f"ODE mismatch: closed={d_closed}, ode={d_ode}"

    # 4. 温度/时长端到端评估: 生鲜 4C安全 vs 30C4h高危，且低 aw 干饼室温几乎不繁殖
    cold = evaluate_microbial_risk("meat_poultry_seafood", True, 2.0, 4.0, "刺身")
    warm = evaluate_microbial_risk("meat_poultry_seafood", True, 4.0, 30.0, "刺身")
    dry = evaluate_microbial_risk("snacks_sweets", False, 4.0, 25.0, "苏打饼干", "wheat")
    assert cold["deltaLogCfu"] == 0.0
    assert warm["deltaLogCfu"] > 1.5 and warm["dangerZoneFlag"] is True
    assert dry["deltaLogCfu"] == 0.0 and len(warm["growthCurve"]) >= 12

    # 5. 回归验证: "苯甲酸钠"/"山梨酸钾"等化学添加剂名称中的"酸"字绝不能误降 pH 抑制生鲜海鲜副溶血性弧菌生长
    marinated_shrimp = evaluate_microbial_risk(
        "meat_poultry_seafood", True, 6.0, 28.0, "", "生腌呛虾拼盘，海鲜水产，生虾，蒜蓉"
    )
    assert marinated_shrimp["matrixPh"] > 5.0, f"Chemical substring wrongly dropped pH: {marinated_shrimp}"
    assert marinated_shrimp["muMaxPerHour"] > 0.5 and marinated_shrimp["deltaLogCfu"] > 1.5
    print("[PASS] Predictive Microbiology (Baranyi 1994 ODE + 2017 B-line + Rosso Gamma)")


def test_context_negation_engine():
    # 1. Pre-Negation + Termination ("不含花生，但含大豆卵磷脂与鸡蛋")
    res1 = analyze_context_assertions("配料：鲜牛奶、白砂糖、不含花生、零添加苯甲酸钠，但含有大豆卵磷脂")
    assert "花生" not in res1["presentAllergens"], f"False positive peanut: {res1}"
    assert "花生" in res1["negatedAllergens"]
    assert "牛奶/乳制品" in res1["presentAllergens"]
    assert "大豆制品" in res1["presentAllergens"]
    assert "苯甲酸钠" in res1["negatedAdditives"]
    assert len(res1["presentHighAdditives"]) == 0

    # 2. Post-Negation ("peanut-free, 亚硝酸盐未检出, 苯甲酸钠-free")
    res2 = analyze_context_assertions("Ingredients: wheat flour, peanut-free, benzoate not detected, 亚硝酸钠未检出")
    assert "花生" in res2["negatedAllergens"] and "花生" not in res2["presentAllergens"]
    assert "小麦/麸质" in res2["presentAllergens"]
    assert len(res2["presentHighAdditives"]) == 0

    # 3. Uncertain / Traces ("可能含有微量坚果和芝麻")
    res3 = analyze_context_assertions("配料：燕麦。本品可能含有微量核桃坚果与芝麻")
    assert "坚果类" in res3["mayContainAllergens"]
    assert "芝麻" in res3["mayContainAllergens"]
    assert res3["hasUncertainTraces"] is True

    # 4. Pseudo-Trigger + 无核/无花果保护 ("含或不含鸡蛋需标注；配料含无花果与牛奶")
    res4 = analyze_context_assertions("提示：含或不含鸡蛋需在标签注明；配料：无花果、牛奶")
    assert "蛋类" in res4["presentAllergens"], f"Pseudo-trigger wrongly negated eggs: {res4}"
    assert "牛奶/乳制品" in res4["presentAllergens"], f"'无花果' accidentally triggered negation: {res4}"

    # 5. 双语转折切分 ("free of milk, except traces of soy")
    res5 = analyze_context_assertions("Ingredients: rice, free of milk, except traces of soy")
    assert "牛奶/乳制品" in res5["negatedAllergens"] and "牛奶/乳制品" not in res5["presentAllergens"]
    assert "大豆制品" in res5["mayContainAllergens"]

    # 6. 逗号隔离列表顺序无关性: "不含花生" 位于 "生虾" 之前时不能跨项否定 "生虾"
    res6 = analyze_context_assertions("生腌呛虾拼盘，海鲜水产，不含花生，零添加苯甲酸钠，生虾，蒜蓉")
    assert "海鲜/水产" in res6["presentAllergens"], f"Comma clause isolation leaked negation: {res6}"
    assert "花生" in res6["negatedAllergens"] and "花生" not in res6["presentAllergens"]
    assert "苯甲酸钠" in res6["negatedAdditives"]
    assert res6["negatedClaims"] == ["不含花生", "零添加苯甲酸钠"], f"Unexpected claims: {res6['negatedClaims']}"
    print("[PASS] Harkema ConText Negation & Scope Termination (Pre/Post/Pseudo/Uncertain)")


def test_calibration_and_conformal():
    rng = np.random.default_rng(42)
    n_val, n_cal, n_te, k = 1200, 1200, 1200, 4

    def make_overconfident_data(n):
        base_logits = rng.normal(0.0, 0.85, size=(n, k))
        y = rng.choice(k, size=n, p=[0.4, 0.3, 0.2, 0.1])
        true_logits = base_logits.copy()
        true_logits[np.arange(n), y] += 3.85
        y_obs = np.array([rng.choice(k, p=softmax_np(true_logits[i:i+1], 1.0)[0]) for i in range(n)])
        overconfident_logits = true_logits * 2.4
        return overconfident_logits, y_obs

    v_logits, v_y = make_overconfident_data(n_val)
    c_logits, c_y = make_overconfident_data(n_cal)
    t_logits, t_y = make_overconfident_data(n_te)

    bench = fit_and_benchmark_calibration(v_logits, v_y, t_logits, t_y)
    rd = bench["reliabilityDiagram"]
    assert bench["optimalTemperature"] > 1.5, f"Expected T*>1.5 for overconfident logits, got {bench['optimalTemperature']}"
    assert rd["eceAfter"] < rd["eceBefore"], f"Expected ECE decrease: {rd['eceBefore']} -> {rd['eceAfter']}"
    assert rd["nllAfter"] < rd["nllBefore"]

    c_probs = softmax_np(c_logits, bench["optimalTemperature"])
    t_probs = bench["testCalibratedProbs"]
    classes = ["SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"]
    cp_precise = fit_conformal_prediction(c_probs, c_y, t_probs, t_y, classes, alpha=0.025)
    assert cp_precise["targetCoverage"] == 0.975, f"Expected exact 0.975, got {cp_precise['targetCoverage']}"
    cp = fit_conformal_prediction(c_probs, c_y, t_probs, t_y, classes, alpha=0.05)
    assert cp["classConditionalEmpiricalCoverage"] >= 0.93
    assert cp["highHazardCoverage"] >= 0.90
    assert len(cp["alphaSweep"]) == 4

    # Single sample Conformal decision test
    ambiguous = predict_conformal_decision(np.array([0.05, 0.44, 0.43, 0.08]), classes, cp["qHatPerClass"])
    confident = predict_conformal_decision(np.array([0.97, 0.02, 0.01, 0.00]), classes, cp["qHatPerClass"])
    assert ambiguous["needsHumanReview"] is True and ambiguous["setSize"] >= 2
    assert confident["needsHumanReview"] is False and confident["setSize"] == 1
    assert cp["avgSetSize"] <= 1.85 and cp["apsClassConditionalCoverage"] >= 0.92

    # Multi-label Allergen CRC test
    y_all_c = (rng.uniform(size=(n_cal, 8)) < 0.22).astype(float)
    p_all_c = np.clip(y_all_c * rng.uniform(0.35, 0.98, size=(n_cal, 8)) + (1 - y_all_c) * rng.uniform(0.01, 0.35, size=(n_cal, 8)), 0.01, 0.99)
    y_all_t = (rng.uniform(size=(n_te, 8)) < 0.22).astype(float)
    p_all_t = np.clip(y_all_t * rng.uniform(0.35, 0.98, size=(n_te, 8)) + (1 - y_all_t) * rng.uniform(0.01, 0.35, size=(n_te, 8)), 0.01, 0.99)
    crc = fit_allergen_conformal_risk_control(p_all_c, y_all_c, p_all_t, y_all_t, alpha_fnr=0.10)
    assert crc["testEmpiricalFnr"] <= 0.12
    print(f"[PASS] Guo Calibration (T*={bench['optimalTemperature']}, ECE {rd['eceBefore']}->{rd['eceAfter']}) & Angelopoulos CP/CRC (CCov={cp['classConditionalEmpiricalCoverage']}, HighCov={cp['highHazardCoverage']}, AllergenFNR={crc['testEmpiricalFnr']})")


from dl_models import MultimodalFTTransformer, SimpleFoodTokenizer, TabularTextResNet, build_adamw_param_groups
from ocr_analyzer import parse_label_lines
from bilingual_mapper import format_token_attentions, translate_food_text


def test_dl_models_and_ocr_integration():
    import torch

    # 1. OCR parse_label_lines with Harkema ConText negation & termination
    parsed = parse_label_lines([
        "食品名称：纯牛奶",
        "配料：鲜牛奶、白砂糖、不含花生、零添加苯甲酸钠，但含有大豆卵磷脂",
    ])
    assert "花生" not in parsed["matchedAllergenHints"]
    assert "苯甲酸钠" not in parsed["highConcernAdditives"]
    assert "花生" in parsed["negatedAllergens"]
    assert "牛奶/乳制品" in parsed["matchedAllergenHints"]
    assert "大豆制品" in parsed["matchedAllergenHints"]
    assert len(parsed["negatedClaims"]) >= 1

    # 2. Bilingual translator suppresses positive peanut/benzoate tokens when negated
    en_text = translate_food_text("纯牛奶", "乳制品", ["鲜牛奶", "不含花生", "零添加苯甲酸钠"])
    assert "neg_peanuts" in en_text and "peanuts" not in en_text.replace("neg_peanuts", "")
    assert "neg_benzoate" in en_text

    # 3. Bilingual tokenizer handles Chinese 2-grams + neg_* tokens
    tok = SimpleFoodTokenizer(max_vocab_size=500, min_freq=1, max_len=24).fit([
        en_text,
        "鸡肉 宫保鸡丁 花生 neg_peanuts milk",
    ])
    ids, tokens = tok.encode(en_text)
    assert "neg_peanuts" in tokens
    assert any("\u4e00" <= ch <= "\u9fff" for t in tokens for ch in t)
    attns = format_token_attentions(["neg_peanuts", "milk", "<pad>"], [0.4, 0.6, 0.0])
    assert any("否定豁免" in str(a["zhHint"]) for a in attns)

    # 4. Forward shape & optimizer grouping checks for TabularTextResNet and MultimodalFTTransformer
    xn = torch.randn(4, 12)
    xc = torch.tensor([[0], [1], [0], [2]], dtype=torch.long)
    xid = torch.tensor([ids, ids, ids, ids], dtype=torch.long)

    resnet = TabularTextResNet(num_features=12, cat_cardinalities=[4], vocab_size=len(tok.vocab))
    res_logits = resnet(xn, xc, xid)
    assert res_logits.shape == (4, 4)

    ft = MultimodalFTTransformer(
        num_features=12, cat_cardinalities=[4], vocab_size=len(tok.vocab),
        num_aux_classes=4, num_multilabels=8, decoupled_heads=True,
    )
    out = ft(xn, xc, xid)
    assert out["risk_logits"].shape == (4, 4)
    assert out["aux_logits"].shape == (4, 4)
    assert out["multilabel_logits"].shape == (4, 8)
    groups = build_adamw_param_groups(ft, lr=1e-3, weight_decay=2e-4)
    assert len(groups) == 2 and groups[1]["weight_decay"] == 0.0
    print("[PASS] Bilingual Tokenizer + OCR ConText Integration + TabularResNet + Decoupled FT-Transformer")


if __name__ == "__main__":
    test_predictive_microbiology()
    test_context_negation_engine()
    test_calibration_and_conformal()
    test_dl_models_and_ocr_integration()
    print("\nALL SCIENTIFIC ENGINE TESTS PASSED!")
