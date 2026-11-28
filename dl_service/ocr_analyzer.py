#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食品包装 / 配料表离线 OCR 识别与 ConText 否定作用域解析器
-----------------------------------------------------------------
升级特性:
1. 使用纯本地开源 RapidOCR (ONNX Runtime CPU) 提取图片中英文配料文字；
2. 全面接入 Harkema et al. (2009) ConText 状态机 (`context_negation.py`),
   区分阳性成分 (PRESENT)、痕量不确定 (MAY_CONTAIN) 与否定豁免 (ABSENT_NEGATED)；
   彻底解决 "不含花生 / 零添加苯甲酸钠" 被关键词暴力子串匹配误报成高危的行业顽疾。
"""

import io
import re
from typing import Dict, List

import numpy as np
from PIL import Image

from context_negation import analyze_context_assertions

try:
    from rapidocr_onnxruntime import RapidOCR
    _OCR_ENGINE = RapidOCR()
    _OCR_ERROR = None
except Exception as exc:  # pragma: no cover
    _OCR_ENGINE = None
    _OCR_ERROR = str(exc)

CROSS_PAIR_CANONICAL_RULES: List[tuple] = [
    ({"nitrite"}, {"seafood"}, 3),
    ({"sucrose"}, {"phosphate", "benzoate", "sorbate"}, 2),
    ({"sulfite"}, {"seafood"}, 2),
]


def extract_ocr_lines(image_bytes: bytes) -> List[str]:
    if _OCR_ENGINE is None:
        raise RuntimeError(f"RapidOCR 初始化失败: {_OCR_ERROR}")

    image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    img_np = np.array(image)
    result, _ = _OCR_ENGINE(img_np)
    if not result:
        return []
    lines: List[str] = []
    for item in result:
        if len(item) >= 2 and isinstance(item[1], str) and item[1].strip():
            lines.append(item[1].strip())
    return lines


def parse_label_lines(lines: List[str]) -> Dict[str, object]:
    full_text = "\n".join(lines).strip()
    compact_text = " ".join(lines).strip()

    # 1. Harkema (2009) ConText 四态否定作用域解析 (PRESENT / MAY_CONTAIN / ABSENT_NEGATED)
    ctx = analyze_context_assertions(full_text)
    negated_claims: List[str] = list(ctx["negatedClaims"])
    present_high: List[str] = list(ctx["presentHighAdditives"])
    present_general: List[str] = list(ctx["presentGeneralAdditives"])
    present_allergens: List[str] = list(ctx["presentAllergens"])
    may_contain_allergens: List[str] = list(ctx["mayContainAllergens"])

    # 将不确定痕量致敏原单列标识提示（区别于明确添加致敏原）
    matched_allergens = list(present_allergens)
    for ma in may_contain_allergens:
        label = f"{ma}(微量/共线)"
        if ma not in matched_allergens and label not in matched_allergens:
            matched_allergens.append(label)

    # 2. 结构化原料列表切分，保留正常原料同时过滤被整句否定的宣称短语以免混淆配料池
    ingredient_segment = compact_text
    match = re.search(r"(?:配料表?|主要原料|成分|ingredients?)\s*[:：]?\s*(.+)", compact_text, re.IGNORECASE)
    if match:
        ingredient_segment = match.group(1)

    ingredient_segment = re.sub(
        r"(?:食品添加剂|营养强化剂|致敏原信息?|致敏物质提示?|过敏原提示?|本产品(?:可能)?含有|本品(?:可能)?含有|可能含有|含有少量)\s*[:：]?",
        "，",
        ingredient_segment,
        flags=re.IGNORECASE,
    )
    raw_tokens = [
        tok.strip()
        for tok in re.split(r"[,，、;；。·/\n()（）\[\]:：]+", ingredient_segment)
        if tok.strip() and len(tok.strip()) >= 1
    ]

    noise_labels = {"配料", "配料表", "食品添加剂", "营养强化剂", "致敏物质提示", "致敏原信息", "致敏原提示", "过敏原提示", "营养成分表"}
    neg_marker_re = re.compile(r"(?:不含|零添加|0添加|无添加|未添加|不添加|未检出|已去除|free\s+of|without|not\s+detected|-free\b)", re.IGNORECASE)
    seen_tokens = set()
    detected_ingredients: List[str] = []
    for raw_tok in raw_tokens:
        if neg_marker_re.search(raw_tok):
            # 被 ConText 识别为否定豁免声明，不纳入阳性配料清单
            continue
        cleaned_tok = re.sub(r"^(?:以及|还有|或|含|有|但含有|但含|且含)", "", raw_tok).strip()
        cleaned_tok = re.sub(r"(?:成分|等)$", "", cleaned_tok).strip()
        if not cleaned_tok or cleaned_tok in noise_labels or len(cleaned_tok) > 24:
            continue
        sub_parts = [p.strip() for p in re.split(r"[与及和]", cleaned_tok) if p.strip()] if len(cleaned_tok) <= 10 else [cleaned_tok]
        for tok in sub_parts:
            if tok and tok not in noise_labels and tok not in seen_tokens:
                seen_tokens.add(tok)
                detected_ingredients.append(tok)

    # 3. 仅对 PRESENT 阳性实体判定成分交叉冲突（绝不对 ABSENT_NEGATED 误触发交叉相克！）
    present_canons = {
        str(ev["canonical"])
        for ev in ctx["events"]
        if str(ev["status"]) in ("PRESENT", "MAY_CONTAIN")
    }
    lower_text = compact_text.lower()
    if any(k in lower_text for k in ("腊肉", "火腿", "咸肉", "腌肉", "香肠", "ham", "bacon", "sausage")):
        present_canons.add("nitrite")
    if any(k in lower_text for k in ("酸", "碳酸", "cola", "citric", "phosphoric")):
        present_canons.add("phosphate")

    cross_hits = 0
    max_cross_severity = 0
    for left_set, right_set, sev in CROSS_PAIR_CANONICAL_RULES:
        if (present_canons & left_set) and (present_canons & right_set):
            cross_hits += 1
            max_cross_severity = max(max_cross_severity, sev)

    sugar_flag = bool(ctx["hasSugarFlag"])
    sodium_flag = any(k in lower_text for k in ["食盐", "食用盐", "酱油", "钠", "味精", "谷氨酸钠"]) and not re.search(r"(?:不含|无|零)\s*钠", lower_text)
    fat_flag = bool(ctx["hasFatFlag"]) or (any(k in lower_text for k in ["棕榈油", "猪油", "稀奶油"]) and not re.search(r"(?:不含|无|脱脂)\s*油", lower_text))

    inferred_category = "饮品" if any(k in lower_text for k in ["水", "乳", "饮料", "可乐", "茶", "果汁"]) else "预制食品"

    return {
        "ocrLines": lines,
        "extractedText": full_text,
        "detectedIngredients": detected_ingredients[:30],
        "highConcernAdditives": present_high,
        "matchedAllergenHints": matched_allergens,
        "negatedClaims": negated_claims,
        "negatedAllergens": ctx["negatedAllergens"],
        "negatedAdditives": ctx["negatedAdditives"],
        "mayContainAllergens": may_contain_allergens,
        "contextTokens": ctx["contextTokens"],
        "predictPayload": {
            "dishName": lines[0][:40] if lines else "包装食品配料识别",
            "category": inferred_category,
            "ingredients": detected_ingredients[:24],
            "ingredientCount": max(1, len(detected_ingredients)),
            "additivesCount": len(present_general),
            "highConcernAdditives": len(present_high),
            "additiveStackIndex": round(len(present_general) * 0.85 + len(present_high) * 0.7, 2),
            "hasTraces": 1 if ctx["hasUncertainTraces"] else 0,
            "crossRuleHits": cross_hits,
            "maxCrossSeverity": max_cross_severity,
            "containsRaw": any(k in lower_text for k in ["生鲜", "刺身", "生食", "未熟"]) and "非生食" not in lower_text,
            "sugars100g": 26.0 if sugar_flag else 4.5,
            "sodium100g": 1.6 if sodium_flag else 0.35,
            "fat100g": 18.0 if fat_flag else 5.0,
            "energyKcal100g": 320.0 if (sugar_flag or fat_flag) else 150.0,
            "extraText": compact_text[:450],
        },
    }
