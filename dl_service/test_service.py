#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端到端验证 PyTorch FastAPI 推理服务（加载真实训练权重并在 GPU/CPU 上完成 HTTP 推理测试）
"""

import io
import json
import os
import threading
import time
import urllib.request
import urllib.error
import uuid
from concurrent.futures import ThreadPoolExecutor
import uvicorn
from PIL import Image, ImageDraw, ImageFont

from inspection_api import app, registry
from ocr_analyzer import parse_label_lines

local_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def post_json(url: str, data: dict) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(data, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with local_http.open(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_json(url: str) -> dict:
    with local_http.open(url, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def post_multipart_image(url: str, filename: str, img_bytes: bytes) -> dict:
    boundary = f"----FoodSurvBoundary{uuid.uuid4().hex}"
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        f"Content-Type: image/png\r\n\r\n"
    ).encode("utf-8") + img_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with local_http.open(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def build_synthetic_label_png(include_ingredients: bool = True, shared_line: bool = False) -> bytes:
    img = Image.new("RGB", (920, 260), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    font = None
    for candidate in (
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/simsun.ttc",
    ):
        if os.path.exists(candidate):
            font = ImageFont.truetype(candidate, 28)
            break
    if font is None:
        font = ImageFont.load_default()
    draw.text((28, 32), "食品名称：海鲜风味即食脆饼", fill=(20, 20, 20), font=font)
    if shared_line:
        draw.text((28, 86), "配料：燕麦、蜂蜜、白砂糖", fill=(20, 20, 20), font=font)
        draw.text((28, 140), "本品与花生共用生产线。", fill=(20, 20, 20), font=font)
    elif include_ingredients:
        draw.text((28, 86), "配料：小麦粉、鲜牛奶、花生碎、白砂糖", fill=(20, 20, 20), font=font)
        draw.text((28, 140), "食品添加剂：亚硝酸钠、日落黄、苯甲酸钠", fill=(20, 20, 20), font=font)
    else:
        draw.text((28, 86), "净含量：100克", fill=(20, 20, 20), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def main():
    config = uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning")
    server = uvicorn.Server(config)
    with config.bind_socket() as sock:
        base = f"http://127.0.0.1:{sock.getsockname()[1]}"
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(300):
                if server.started:
                    return exercise(base)
                if not thread.is_alive():
                    raise RuntimeError("推理测试实例启动失败")
                time.sleep(0.2)
            raise TimeoutError("推理测试实例未及时就绪")
        finally:
            server.should_exit = True
            thread.join(10)


def exercise_review(base):
    # Keep comparison on the exact same warmed models. Do not store any requests.
    def check(pair):
        path, payload = pair
        original = post_json(base + "/predict/" + path, payload)
        scored = post_json(base + "/predict/" + path + "/review", payload)
        for key in ("confidence", "classProbabilities", "predictionSet", "riskScore",
                    "modelVersion", "uncertaintyEntropy", "predictedLevel"):
            assert original.get(key) == scored.get(key), key
        if not scored.get("predictedLevel"):
            assert scored["needsHumanReview"] and scored.get("reviewAdvice") is None
            return None
        assert set(original["reviewReasons"]) <= set(scored["reviewReasons"])
        facts = scored["reviewAdvice"]
        assert (facts["ftLevel"] != facts["treeLevel"]) == ("MODEL_DISAGREEMENT" in scored["reviewReasons"])
        assert bool(scored["reviewReasons"]) == scored["needsHumanReview"]
        if path == "dish":
            assert "highRisk" not in facts
            assert facts["calibrationId"] == "food-ensemble-v1"
            assert "calibratedConfidence" not in facts
        elif facts["adjusted"]:
            assert "SAFETY_ADJUSTMENT" in scored["reviewReasons"] and "calibratedConfidence" not in facts
        else:
            assert facts["calibrationId"] == "stack-nyc-v1" and facts["ensembleConfidence"] == scored["confidence"]
        if path == "inspection":
            risk = facts["highRisk"]
            direct = "CN_DIRECT_EVIDENCE" in scored["reviewReasons"]
            extended = set(risk["topics"]) & {"CN_CONTACT", "CN_PROTECTION", "CN_SPOILAGE", "CN_SOURCE",
                                               "CN_CREDENTIAL", "CN_FACILITY", "CN_MATERIAL"}
            assert risk["policy"] == ("inspection-guard-v3" if extended else "inspection-guard-v2" if direct else "inspection-guard-v1")
            assert risk["floor"] == .22
            assert direct == any(t.startswith("CN_") for t in risk["topics"])
            assert all(0 <= risk[k] <= 1 for k in ("ftHigh", "treeHigh"))
        return facts, scored["reviewReasons"], scored["predictedLevel"]

    inputs = [("inspection", {"violationText": text}) for text in
              ("未知", "正常", "冷藏柜温度待核实，未见记录", "生肉和即食食品混放，冷藏温度为15度",
               "发现非法添加苏丹红", "improper washing of hands " * 80)]
    inputs += [("dish", {"ingredients": ["番茄", "鸡蛋"], "dataDomain": domain,
                         "storageHours": 20, "envTemp": 30}) for domain in ("CN", "US")]
    reference = list(map(check, inputs))
    assert "LIMITED_EVIDENCE" in reference[1][1] and "UNCERTAIN_TEXT" in reference[2][1]
    assert "TRUNCATED_TEXT" in reference[5][1]
    compound, reasons, served = check(("inspection", {"violationText": "现场发现鼠迹，生熟混放"}))
    low = all(level in ("SAFE", "LOW_RISK") for level in (compound["ensembleLevel"], served))
    assert compound["highRisk"]["topics"] == (["CN_RAW_READY"] if low else []) + ["CONTAMINATION", "PESTS"]
    assert ("CN_DIRECT_EVIDENCE" in reasons) == low
    assert ("COMPOUND_EVIDENCE" in reasons) == (compound["ensembleLevel"] != "HIGH_HAZARD")
    assert any("MODEL_DISAGREEMENT" in pair[1] for pair in reference if pair)
    for text, topic in (("工人用脚踩洗蔬菜", "CN_CONTACT"), ("未按规定对餐具和饮具进行清洗消毒", "CN_TABLEWARE"),
                        ("顾客吃剩的饭菜回锅后再次上桌", "CN_MATERIAL"), ("洗碗机已损坏", "CN_FACILITY")):
        advice, why, grade = check(("inspection", {"violationText": text}))
        if grade in ("SAFE", "LOW_RISK") and advice["ensembleLevel"] in ("SAFE", "LOW_RISK"):
            assert "CN_DIRECT_EVIDENCE" in why and topic in advice["highRisk"]["topics"]
    label = build_synthetic_label_png()
    def review_label():
        return post_multipart_image(base + "/predict/ocr-label/review", "label.png", label)["mlPrediction"]["reviewAdvice"]

    ocr = review_label()
    assert ocr["calibrationId"] == "food-ensemble-v1"
    with ThreadPoolExecutor(max_workers=4) as pool:
        label_result = pool.submit(review_label)
        assert list(pool.map(check, inputs * 2)) == reference * 2
        assert label_result.result() == ocr
    print("[PASS] Parallel review explanations, legacy parity and separate model scopes")


def exercise(base):
    exercise_review(base)
    health = get_json(base + "/health")
    assert get_json(base + "/ready")["status"] == "UP"
    print("[HEALTH]", json.dumps(health, ensure_ascii=False))
    assert health["status"] == "UP"
    assert health["foodModelLoaded"] is True
    assert health.get("usFoodModelLoaded") is True
    assert health.get("cnFoodModelLoaded") is True
    assert health["inspectionModelLoaded"] is True

    # 1. 高糖+花生+鲜奶饮品 (测试多标签过敏原识别 + 风险定级 + 注意力)
    milk_tea = post_json(base + "/predict/dish", {
        "dishName": "香浓花生碎鲜奶茶",
        "category": "饮品",
        "ingredients": ["花生碎", "鲜牛奶", "精制高果糖浆"],
        "ingredientCount": 3,
        "additivesCount": 1,
        "additiveStackIndex": 0.85,
        "crossRuleHits": 0,
        "maxCrossSeverity": 0,
        "containsRaw": False,
        "glycemicLoad": 70.0,
    })
    print("\n[DISH - 奶茶]", json.dumps(milk_tea, ensure_ascii=False))
    assert milk_tea["predictedAllergens"]["花生"] > 0.5 or milk_tea["predictedAllergens"]["牛奶/乳制品"] > 0.5
    assert len(milk_tea["featureAttentions"]) > 0
    assert len(milk_tea["tokenAttentions"]) > 0

    peanuts = post_json(base + "/predict/dish", {"dataDomain": "US", "ingredients": ["peanuts"]})
    assert "花生" in peanuts["predictedAllergens"]
    if not registry.food_us_bundle["ckpt"].get("independent_nut_labels"):
        assert "坚果类" not in peanuts["predictedAllergens"]
        assert peanuts["needsHumanReview"] and "树坚果声明不明" in peanuts["levelDescription"]
    both = post_json(base + "/predict/dish", {"dataDomain": "US", "ingredients": ["peanuts", "walnuts"]})
    assert {"花生", "坚果类"} <= both["predictedAllergens"].keys()

    # 2. 海鲜+亚硝酸盐高危组合
    seafood_hazard = post_json(base + "/predict/dish", {
        "dishName": "海鲜基围虾砂锅粥 + 腌肉",
        "category": "汤煲",
        "ingredients": ["海虾", "亚硝酸钠", "大米"],
        "ingredientCount": 3,
        "additivesCount": 1,
        "additiveStackIndex": 1.2,
        "crossRuleHits": 1,
        "maxCrossSeverity": 3,
        "containsRaw": False,
        "stallHygieneScore": 86.0,
        "stallViolationCount": 1,
    })
    print("\n[DISH - 海鲜亚硝酸盐]", json.dumps(seafood_hazard, ensure_ascii=False))
    assert seafood_hazard["predictedLevel"] in ("MEDIUM_RISK", "HIGH_HAZARD")

    # 2a-bis. 生腌水产 + 否定添加剂 ("零添加苯甲酸钠") 回归防护: 化学名词中的"酸"字不能误降 pH 归零弧菌生长
    marinated_shrimp = post_json(base + "/predict/dish", {
        "dishName": "生腌呛虾拼盘",
        "category": "海鲜水产",
        "ingredients": ["生虾", "蒜蓉", "不含花生", "零添加苯甲酸钠"],
        "containsRaw": True,
        "storageHours": 6.0,
        "envTemp": 28.0,
        "dataDomain": "CN",
    })
    assert marinated_shrimp["negatedClaims"] == ["不含花生", "零添加苯甲酸钠"], f"Clause leaked: {marinated_shrimp['negatedClaims']}"
    assert marinated_shrimp["microbialKinetics"]["matrixPh"] > 5.0
    assert marinated_shrimp["microbialKinetics"]["deltaLogCfu"] > 1.5
    assert marinated_shrimp["predictedLevel"] in ("MEDIUM_RISK", "HIGH_HAZARD")

    # 2b. 中餐本土菜肴双语推理（西湖牛肉羹 - 来自中国食物成分表/菜谱联合训练域）
    cn_dish = post_json(base + "/predict/dish", {
        "dishName": "西湖牛肉羹",
        "category": "汤煲",
        "ingredients": ["牛肉", "鸡蛋清", "香菇", "香菜"],
        "ingredientCount": 4,
        "additivesCount": 0,
        "additiveStackIndex": 0.0,
        "crossRuleHits": 0,
        "maxCrossSeverity": 0,
        "containsRaw": False,
        "glycemicLoad": 12.0,
        "dataDomain": "CN",
    })
    print("\n[DISH - 中餐西湖牛肉羹 (CN Router)]", json.dumps(cn_dish, ensure_ascii=False))
    assert cn_dish.get("routedDomain") == "CN"
    assert cn_dish["predictedAllergens"]["蛋类"] > 0.5 or len(cn_dish["tokenAttentions"]) > 0
    assert cn_dish["predictedLevel"] in ("SAFE", "LOW_RISK", "MEDIUM_RISK")

    # 2c. 美方 Open Food Facts 原生商品独立域路由校验
    us_food = post_json(base + "/predict/dish", {
        "dishName": "Aufschnitt's beef jerky bbq",
        "category": "熟食肉禽",
        "ingredients": ["牛肉", "亚硝酸钠", "白砂糖", "异抗坏血酸钠(E316)"],
        "ingredientCount": 8,
        "additivesCount": 2,
        "additiveStackIndex": 1.6,
        "crossRuleHits": 1,
        "maxCrossSeverity": 1,
        "containsRaw": False,
        "sodium100g": 1.34,
        "sugars100g": 21.4,
        "extraText": "OFF-NOVA3 bacon nitrite sodium erythorbate e316",
        "dataDomain": "US",
    })
    print("\n[DISH - 美方 OFF (US Router)]", json.dumps(us_food, ensure_ascii=False))
    assert us_food.get("routedDomain") == "US"
    assert us_food["predictedLevel"] in ("MEDIUM_RISK", "HIGH_HAZARD")

    # 3. 档口巡检高危文本 vs 合格文本
    insp_bad = post_json(base + "/predict/inspection", {
        "dishName": "泰式生鲜三文鱼轻食沙拉",
        "storageTemp": "常温",
        "facilityCategory": "school_canteen_institution",
        "inspectionCategory": "routine_cycle",
        "baselineRiskTier": 1.0,
        "prevInspections": 4.0,
        "prevHighRiskCount": 2.0,
        "prevAvgRiskScore": 65.0,
        "prevCriticalRate": 0.5,
        "daysSinceLast": 30.0,
        "violationText": "生鲜三文鱼室温存放超时，温控未达标，发现生熟交叉污染与蟑螂虫害迹象",
    })
    print("\n[INSP - 高危档口]", json.dumps(insp_bad, ensure_ascii=False))
    assert insp_bad["predictedLevel"] in ("MEDIUM_RISK", "HIGH_HAZARD")
    assert insp_bad["criticalProbability"] > 0.5

    insp_good = post_json(base + "/predict/inspection", {
        "dishName": "番茄炒鸡蛋",
        "storageTemp": None,
        "facilityCategory": "school_canteen_institution",
        "inspectionCategory": "routine_cycle",
        "baselineRiskTier": 2.0,
        "prevInspections": 5.0,
        "prevHighRiskCount": 0.0,
        "prevAvgRiskScore": 10.0,
        "prevCriticalRate": 0.0,
        "daysSinceLast": 120.0,
        "violationText": "无违规，卫生复核安全",
    })
    print("\n[INSP - 合规档口]", json.dumps(insp_good, ensure_ascii=False))
    assert insp_good["predictedLevel"] in ("SAFE", "LOW_RISK")
    for prediction in (cn_dish, us_food, insp_bad, insp_good):
        version = prediction["modelVersion"]
        assert version.startswith("sha256:") and len(version) == 71
        assert bool(prediction["reviewReasons"]) == prediction["needsHumanReview"]
        assert prediction["reviewThresholds"]["entropy"] == 0.48
        assert prediction["reviewThresholds"]["highRiskTail"] == 0.22
    assert len({p["modelVersion"] for p in (cn_dish, us_food, insp_bad)}) == 3
    assert insp_bad["modelVersion"] == insp_good["modelVersion"]

    # 各业态均走实际 HTTP 推理。这里只校验接口一致性，分组模型指标由离线脚本单独复评。
    for facility in ("restaurant_general", "restaurant_asian", "restaurant_latin_italian",
                     "fast_food_deli", "grocery_market", "cafe_bakery_drinks", "other"):
        result = post_json(base + "/predict/inspection", {
            "facilityCategory": facility, "violationText": "现场检查记录待核实",
        })
        assert 0 <= result["riskScore"] <= 100
        assert result["predictedLevel"] in ("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD")
    print("[PASS] 7 non-campus inspection categories")

    # 固定其他字段，对比肯定、否定和同一备注中独立的违规事实。
    def inspect_text(text):
        return post_json(base + "/predict/inspection", {"violationText": text})

    positive = inspect_text("存在交叉污染")
    print("[INSPECTION] 存在交叉污染", positive["predictedLevel"], positive["riskScore"])
    for text in ["未发现交叉污染", "未发现鼠迹，无交叉污染，冷藏合格", "冷藏温控合格", "No cross contamination"]:
        clean = inspect_text(text)
        print("[INSPECTION]", text, clean["predictedLevel"], clean["riskScore"])
        assert clean["predictedLevel"] in ("SAFE", "LOW_RISK")
        assert clean["riskScore"] < positive["riskScore"]
    assert positive["predictedLevel"] in ("MEDIUM_RISK", "HIGH_HAZARD")
    assert inspect_text("无交叉污染，但发现蟑螂")["predictedLevel"] in ("MEDIUM_RISK", "HIGH_HAZARD")
    for missing in ["", "  ", "暂无描述", "No violations recorded during routine inspection."]:
        held = inspect_text(missing)
        assert held["needsHumanReview"] and held["evidenceStatus"] == "MISSING_DESCRIPTION"
        assert held["predictedLevel"] is None and held["riskScore"] is None
    for text, reference in [
        ("未发现交叉污染，但冷藏设备故障", "冷藏设备故障"),
        ("无违规，冷藏温度12℃", "冷藏温度12℃"),
        ("无违规，发现交叉污染", "发现交叉污染"),
        ("检查合格，但库房有积水", "库房有积水"),
        ("No violations except mice", "mice"),
    ]:
        mixed = inspect_text(text)
        standalone = inspect_text(reference)
        print("[MIXED]", text, mixed["predictedLevel"], mixed["riskScore"], mixed["needsHumanReview"])
        assert mixed["needsHumanReview"] is True
        assert mixed["riskScore"] == standalone["riskScore"], text
    assert inspect_text("未发现鼠迹和交叉污染")["predictedLevel"] in ("SAFE", "LOW_RISK")

    # 4. 包装配料表图片 RapidOCR 识图 + PyTorch 多模态评估 + 提示语清洗校验
    parsed_demo = parse_label_lines([
        "风味香辣烤肠（包装示例）",
        "配料表：猪肉，鸡肉，水，食用淀粉，大豆分离蛋白，",
        "白砂糖，食用盐，亚硝酸钠，山梨酸钾，卡拉胶，",
        "日落黄，三聚磷酸钠，食用香精。",
        "致敏物质提示：本产品含有大豆制品，可能含有花生与牛奶成分。",
    ])
    assert "致敏物质提示" not in parsed_demo["detectedIngredients"]
    assert "本产品含有大豆制品" not in parsed_demo["detectedIngredients"]
    assert "大豆制品" in parsed_demo["detectedIngredients"]
    assert "花生" not in parsed_demo["detectedIngredients"]
    assert "牛奶" not in parsed_demo["detectedIngredients"]
    assert set(parsed_demo["mayContainAllergens"]) == {"花生", "牛奶/乳制品"}
    assert parsed_demo["mayContainClaims"] == ["可能含有花生与牛奶成分"]

    label_png = build_synthetic_label_png()
    ocr_res = post_multipart_image(base + "/predict/ocr-label", "demo_label.png", label_png)
    print("\n[OCR LABEL]", json.dumps(ocr_res, ensure_ascii=False))
    assert len(ocr_res["ocrLines"]) >= 1
    assert ocr_res["hasIngredientList"] is True
    trace = post_multipart_image(base + "/predict/ocr-label", "shared.png", build_synthetic_label_png(shared_line=True))
    assert "花生" in trace["mayContainAllergens"] and "花生" not in trace["matchedAllergenHints"], trace["ocrLines"]
    assert not any("花生" in ingredient for ingredient in trace["detectedIngredients"])
    print("[OCR SHARED]", trace["detectedIngredients"], trace["mayContainClaims"])
    try:
        post_multipart_image(base + "/predict/ocr-label", "missing.png", build_synthetic_label_png(False))
        raise AssertionError("只有品名和净含量不能生成检测报告")
    except urllib.error.HTTPError as error:
        assert error.code == 422 and "补拍" in json.load(error)["detail"]
    assert any("亚硝酸" in a or "苯甲酸" in a or "日落黄" in a for a in ocr_res["highConcernAdditives"])
    assert ocr_res["mlPrediction"]["predictedLevel"] in ("LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD")

    # 4b. ConText 否定作用域专项验证（确保 "不含花生 / 零添加苯甲酸钠" 零误报且正确切分终止词 "但含大豆卵磷脂"）
    parsed_neg = parse_label_lines([
        "纯牛奶饮品",
        "配料：鲜牛奶、白砂糖、不含花生、零添加苯甲酸钠，但含有大豆卵磷脂",
    ])
    assert "花生" not in parsed_neg["matchedAllergenHints"]
    assert "花生" in parsed_neg.get("negatedAllergens", [])
    assert "苯甲酸钠" not in parsed_neg["highConcernAdditives"]
    assert "大豆制品" in parsed_neg["matchedAllergenHints"]

    # 4c. Baranyi 1994/2017 & Rosso 动力学曲线及保形预测字段校验
    assert "microbialKinetics" in seafood_hazard and len(seafood_hazard["microbialKinetics"].get("growthCurve", [])) >= 12
    assert isinstance(seafood_hazard.get("predictionSet"), list) and len(seafood_hazard["predictionSet"]) >= 1
    assert "calibrationTemperature" in seafood_hazard and "uncertaintyEntropy" in seafood_hazard

    metrics = get_json(base + "/metrics")
    print("\n[METRICS SUMMARY] benchmarks:", len(metrics["benchmarkComparisons"]), "history:", len(metrics["trainingHistory"]))
    assert len(metrics["benchmarkComparisons"]) == 10
    assert len(metrics["trainingHistory"]) == 16
    assert "US" in metrics.get("domainModels", {}) and "CN" in metrics.get("domainModels", {})
    assert metrics["domainModels"]["CN"]["accuracy"] > 0.90
    assert metrics["domainModels"]["US"]["accuracy"] > 0.88
    assert "calibration" in metrics and "conformal" in metrics and "negationStressTest" in metrics
    assert "zeroShot" in metrics["crossCityGeneralization"]["NYC_to_CHICAGO"]
    assert "quantileCoralAligned" in metrics["crossCityGeneralization"]["NYC_to_CHICAGO"]
    assert "fewShotCalibrated" in metrics["crossCityGeneralization"]["NYC_to_CHICAGO"]

    print("\nALL PYTORCH FASTAPI TESTS PASSED!")


if __name__ == "__main__":
    main()
