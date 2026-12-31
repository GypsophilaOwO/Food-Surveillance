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

    # 6. 回归验证: 番茄炒鸡蛋受鸡蛋蛋白缓冲(pH≈5.85)，4C/12h与25C/1.5h保持安全，35C/6h必须检出高温腐败风险
    egg_cold = evaluate_microbial_risk("prepared_meals", False, 12.0, 4.0, "爆炒", "番茄炒鸡蛋，西红柿，鸡蛋")
    egg_fresh = evaluate_microbial_risk("prepared_meals", False, 1.5, 25.0, "爆炒", "番茄炒鸡蛋，西红柿，鸡蛋")
    egg_hot = evaluate_microbial_risk("prepared_meals", False, 6.0, 35.0, "爆炒", "番茄炒鸡蛋，西红柿，鸡蛋")
    tomato_sauce = evaluate_microbial_risk("sauces_condiments", False, 6.0, 35.0, "", "纯番茄酱，西红柿")
    assert egg_cold["matrixPh"] >= 5.7 and egg_cold["deltaLogCfu"] < 0.05
    assert egg_fresh["deltaLogCfu"] < 0.15 and egg_fresh["dangerZoneFlag"] is False
    assert egg_hot["deltaLogCfu"] > 2.0 and egg_hot["dangerZoneFlag"] is True
    assert tomato_sauce["matrixPh"] <= 4.7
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


def test_gb28050_and_cn_canteen_calibration():
    from bilingual_mapper import translate_inspection_text
    from ocr_kv_extractor import extract_nutrition_kv_from_boxes

    # 1. GB 28050 每份(30g)折算每100g + 单字“钠”漏检按 mg 恢复
    serving_boxes = [
        ([[20, 10], [220, 10], [220, 36], [20, 36]], "营养成分表", 0.99),
        ([[20, 50], [100, 50], [100, 74], [20, 74]], "项目", 0.99),
        ([[240, 50], [380, 50], [380, 74], [240, 74]], "每份(30g)", 0.99),
        ([[460, 50], [540, 50], [540, 74], [460, 74]], "NRV%", 0.99),
        ([[20, 90], [120, 90], [120, 114], [20, 114]], "能  量", 0.99),
        ([[240, 90], [350, 90], [350, 114], [240, 114]], "660千焦", 0.99),
        ([[20, 130], [140, 130], [140, 154], [20, 154]], "蛋 白 质", 0.99),
        ([[240, 130], [330, 130], [330, 154], [240, 154]], "1.8克", 0.99),
        ([[20, 170], [120, 170], [120, 194], [20, 194]], "脂  肪", 0.99),
        ([[240, 170], [330, 170], [330, 194], [240, 194]], "9.6克", 0.99),
        ([[20, 210], [160, 210], [160, 234], [20, 234]], "碳 水 化 合 物", 0.99),
        ([[240, 210], [340, 210], [340, 234], [240, 234]], "16.2克", 0.99),
        ([[240, 250], [350, 250], [350, 274], [240, 274]], "180毫克", 0.99),
        ([[460, 250], [520, 250], [520, 274], [460, 274]], "9%", 0.99),
    ]
    kv_serv = extract_nutrition_kv_from_boxes(serving_boxes, img_width=640, img_height=320)
    assert kv_serv["nutritionBasis"] == "每份(30g)折算每100g", f"Unexpected basis: {kv_serv}"
    assert abs(kv_serv["proteins100g"] - 6.0) < 0.2
    assert abs(kv_serv["fat100g"] - 32.0) < 0.2
    assert abs(kv_serv["carbohydrates100g"] - 54.0) < 0.2
    assert abs(kv_serv["sodium100g"] - 0.6) < 0.02

    # 2. GB 28050 双列（每100g | 每份25g）优先选择每100g列
    dual_boxes = [
        ([[20, 10], [200, 10], [200, 36], [20, 36]], "营养成分表", 0.99),
        ([[20, 50], [100, 50], [100, 74], [20, 74]], "项目", 0.99),
        ([[220, 50], [320, 50], [320, 74], [220, 74]], "每100g", 0.99),
        ([[380, 50], [490, 50], [490, 74], [380, 74]], "每份(25g)", 0.99),
        ([[540, 50], [610, 50], [610, 74], [540, 74]], "NRV%", 0.99),
        ([[20, 90], [120, 90], [120, 114], [20, 114]], "蛋白质", 0.99),
        ([[220, 90], [300, 90], [300, 114], [220, 114]], "8.0g", 0.99),
        ([[380, 90], [450, 90], [450, 114], [380, 114]], "2.0g", 0.99),
        ([[20, 130], [120, 130], [120, 154], [20, 154]], "脂肪", 0.99),
        ([[220, 130], [300, 130], [300, 154], [220, 154]], "16.0g", 0.99),
        ([[380, 130], [450, 130], [450, 154], [380, 154]], "4.0g", 0.99),
    ]
    kv_dual = extract_nutrition_kv_from_boxes(dual_boxes, img_width=640, img_height=200)
    assert kv_dual["proteins100g"] == 8.0 and kv_dual["fat100g"] == 16.0, f"Dual column failed: {kv_dual}"

    # 3. 高校食堂规范与国抽违规 ConText 识别 + 阴性/合规零误报
    for bad_txt in [
        "高校食堂未按规定留样，留样不足125g且未留存48小时",
        "米饭中发现玻璃碎屑和钢丝球碎丝",
        "食材发霉长毛、胀袋并散发馊味",
        "复用餐饮具检出阴离子合成洗涤剂超标",
        "煎炸油过氧化值超标且酸价超标",
        "后厨生熟砧板混用，四季豆未烧熟煮透",
    ]:
        c = analyze_context_assertions(bad_txt)
        assert c["presentIllegalSubstances"], f"Expected illegal/high violation for: {bad_txt}"

    for clean_txt in [
        "高校食堂日常检查合格，食品留样满125g留存48小时，索证索票台账齐全",
        "后厨明厨亮灶运行规范，冷藏温度4℃，未发现异物，无变质无鼠迹无虫害",
        "复用餐饮具检测合格，未检出阴离子合成洗涤剂，大肠菌群未检出",
    ]:
        c = analyze_context_assertions(clean_txt)
        assert not c["presentIllegalSubstances"], f"False positive illegal on clean text: {clean_txt} -> {c}"
        en = translate_inspection_text(clean_txt, "食堂例行抽检", "")
        assert en == "No violations recorded during routine inspection.", f"Expected clean translation, got: {en}"
    print("[PASS] GB 28050 Per-Serving/Dual-Column/Sodium Recovery + CN Canteen & SAMR ConText")


def test_label_assertion_boundaries():
    # Export stickers can lose accents during OCR. Keep the observed text on screen.
    line = "Ingredients : Huile de soja, navet assaisonne, piment, cacahuete."
    exported = parse_label_lines([line], nutrition_kv={})
    assert exported["extractedText"] == line and exported["hasIngredientList"]
    assert set(exported["matchedAllergenHints"]) == {"花生", "大豆制品"}
    for claim in ("Peut contenir des cacahuètes", "Traces d’arachides"):
        trace = parse_label_lines(["Ingrédients : eau, sans soja.", claim], nutrition_kv={})
        assert trace["detectedIngredients"] == ["eau"]
        assert trace["mayContainAllergens"] == ["花生"] and not trace["matchedAllergenHints"]
        assert trace["negatedAllergens"] == ["大豆制品"]
    denied = parse_label_lines(["Ingrédients : sucre. Ne contient pas d'arachides."], nutrition_kv={})
    assert denied["negatedAllergens"] == ["花生"] and denied["detectedIngredients"] == ["sucre"]
    for name in ("生牛乳", "脱脂乳粉", "乳清蛋白", "酪蛋白酸钠", "无乳糖牛奶", "零乳糖纯牛奶"):
        text = "配料表：" + name + "。"
        data = parse_label_lines([text], nutrition_kv={})
        assert data["hasIngredientList"] and data["extractedText"] == text
        assert data["matchedAllergenHints"] == ["牛奶/乳制品"], name
    without_egg = parse_label_lines(["配料：黄豆、大豆蛋白、小麦粉、乳化剂、芝麻。不含鸡蛋。"], nutrition_kv={})
    assert set(without_egg["matchedAllergenHints"]) == {"大豆制品", "小麦/麸质", "芝麻"}
    assert without_egg["negatedAllergens"] == ["蛋类"]
    after_table = parse_label_lines(["配料：水、白砂糖", "营养成分表", "蛋白质 6g", "致敏原信息：含乳、蛋，可能含有花生。"], nutrition_kv={})
    assert after_table["detectedIngredients"] == ["水", "白砂糖"]
    assert set(after_table["matchedAllergenHints"]) == {"牛奶/乳制品", "蛋类"}
    assert after_table["mayContainAllergens"] == ["花生"]
    assert "sugars100g" not in after_table["extractedNutrition"]
    traces = parse_label_lines(["配料表：水、盐。可能含乳、蛋。"], nutrition_kv={})
    assert not traces["matchedAllergenHints"]
    assert set(traces["mayContainAllergens"]) == {"牛奶/乳制品", "蛋类"}
    for lines in [
        ["配料：燕麦、蜂蜜。可能含有花生。"],
        ["配料：燕麦、蜂蜜。与花生共用生产线。"],
        ["配料：燕麦、蜂蜜。微量花生。"],
        ["配料：燕麦、蜂蜜。生产设备同时加工花生和牛奶。"],
        ["配料表：燕麦、蜂蜜", "本品与花生、牛奶共用生产线。"],
        ["配料：燕麦、蜂蜜。共线加工花生。"],
        ["配料：燕麦、蜂蜜。可能含有", "花生、牛奶。"],
        ["配料：燕麦、蜂蜜。不含花生。生产线也加工花生。"],
        ["Ingredients: oats, water. May contain peanuts, milk."],
    ]:
        data = parse_label_lines(lines, nutrition_kv={})
        assert data["hasIngredientList"]
        assert "花生" in data["mayContainAllergens"]
        assert data["mayContainClaims"] and "花生" not in data["matchedAllergenHints"]
        assert not any("花生" in term or "peanut" in term.lower() for term in data["detectedIngredients"])
        assert data["predictPayload"]["hasTraces"] == 1
    explicit = parse_label_lines(["配料：花生、蜂蜜。可能含有花生和牛奶。"], nutrition_kv={})
    assert "花生" in explicit["detectedIngredients"] and "花生" in explicit["matchedAllergenHints"]
    assert "花生" not in explicit["mayContainAllergens"]
    negated = parse_label_lines(["配料：鲜牛奶、白砂糖、不含花生。"], nutrition_kv={})
    assert negated["detectedIngredients"] == ["鲜牛奶", "白砂糖"]
    for label in ["食品名称：燕麦饼干\n净含量：100克", "营养成分表\n每100克\n蛋白质 8g\n钠 100mg",
                  "净含量：100克", "配料表：\n营养成分表\n每100克", "产品名称：纯净水\n保质期：12个月",
                  "Ingredients: May contain peanuts.", "配料：与花生共用生产线。",
                  "配料表：详见外包装", "配料表：暂无", "配料表说明：请参考实物"]:
        empty = parse_label_lines(label.splitlines(), nutrition_kv={})
        assert not empty["hasIngredientList"] and not empty["detectedIngredients"], label
    annotated = parse_label_lines(["配料：燕麦、蜂蜜。与花生共用生产线。"], nutrition_kv={})
    assert annotated["mayContainClaims"] == ["与花生共用生产线"]
    assert annotated["detectedIngredients"] == ["燕麦", "蜂蜜"]
    assert "花生" not in str(annotated["predictPayload"])
    print("[PASS] OCR declared, shared-line, negated and mixed ingredients")


if __name__ == "__main__":
    test_predictive_microbiology()
    test_context_negation_engine()
    test_calibration_and_conformal()
    test_dl_models_and_ocr_integration()
    test_gb28050_and_cn_canteen_calibration()
    test_label_assertion_boundaries()
    print("\nALL SCIENTIFIC ENGINE TESTS PASSED!")
