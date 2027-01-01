#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食品包装 / 配料表离线 OCR 识别、营养成分表空间 KV 抽取与 ConText 否定作用域解析器
---------------------------------------------------------------------------
Step 2 升级特性:
1. 使用纯本地开源 RapidOCR (ONNX Runtime CPU) 提取图片中英文配料文字与四点坐标框 (`dt_boxes`)；
2. 全面接入 `ocr_kv_extractor.py` 营养成分表空间坐标行对齐 + 训练于 3,083 条 OFF 布局标注数据的
   BiGRU KV 抽取器（支持 GB 28050 中文“项目 / 每100g / NRV%”与英文/欧洲多列排版及横拍自动旋转），
   以真实抽取出的能量(kcal)、脂肪、糖、蛋白质与钠含量取代过去粗糙的两档启发式猜测；
3. 接入 Harkema et al. (2009) ConText 状态机 + GB 2760-2024 添加剂风险/别名词库 (`context_negation.py`),
   区分阳性成分 (PRESENT)、痕量不确定 (MAY_CONTAIN) 与否定豁免 (ABSENT_NEGATED)。
"""

import io
import re
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter, ImageOps, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 25_000_000

from context_negation import analyze_context_assertions
from ocr_kv_extractor import (
    detect_needs_rotation,
    extract_nutrition_kv_from_boxes,
)

try:
    from rapidocr_onnxruntime import RapidOCR
    import rapidocr_onnxruntime.utils as _rapid_utils
    from onnxruntime import SessionOptions

    # RapidOCR 1.2.3 has no thread argument. Scope this factory to construction
    # before serving requests, so each crop does not fan out to every CPU.
    def _ocr_options():
        options = SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        return options

    _original_factory = _rapid_utils.SessionOptions
    try:
        _rapid_utils.SessionOptions = _ocr_options
        _OCR_ENGINE = RapidOCR()
        _PACKAGE_READER = RapidOCR(det_model_path=None, det_limit_side_len=1024, det_limit_type="max")
    finally:
        _rapid_utils.SessionOptions = _original_factory
    _OCR_ERROR = None
except Exception as exc:  # pragma: no cover
    _OCR_ENGINE = None
    _OCR_ERROR = str(exc)

CROSS_PAIR_CANONICAL_RULES: List[tuple] = [
    ({"nitrite"}, {"seafood"}, 3),
    ({"sucrose"}, {"phosphate", "benzoate", "sorbate"}, 2),
    ({"sulfite"}, {"seafood"}, 2),
]

_NUTRITION_KV_PUBLIC_KEYS = (
    "energyKcal100g",
    "energyKj100g",
    "proteins100g",
    "fat100g",
    "saturatedFat100g",
    "transFat100g",
    "carbohydrates100g",
    "sugars100g",
    "fiber100g",
    "sodium100g",
    "sodiumMg100g",
    "salt100g",
    "nutritionBasis",
    "servingSizeRaw",
    "parseMethod",
    "fieldsMatched",
)

_OCR_ANCHOR_RE = re.compile(
    r"(?:配料|成分|营养成分|能量|热量|蛋白|脂肪|碳水|钠|ingredients?|nutrition|energy|protein|fat|sodium|kcal|kj)",
    re.IGNORECASE,
)


def _score_ocr_boxes(raw_boxes: List[Any]) -> float:
    if not raw_boxes:
        return 0.0
    total_chars = 0
    anchor_hits = 0
    conf_sum = 0.0
    valid_n = 0
    for item in raw_boxes:
        if len(item) < 2 or not isinstance(item[1], str):
            continue
        t = item[1].strip()
        if not t:
            continue
        valid_n += 1
        total_chars += len(t)
        if _OCR_ANCHOR_RE.search(t):
            anchor_hits += 1
        if len(item) >= 3:
            try:
                conf_sum += float(item[2])
            except Exception:
                conf_sum += 0.7
    avg_conf = conf_sum / max(1, valid_n)
    return anchor_hits * 28.0 + min(total_chars, 600) * 0.4 + valid_n * 2.5 + avg_conf * 10.0


def _has_recipe(boxes: List[Any]) -> bool:
    # Prefer a view with a readable ingredient section to one that only has
    # more nutrition numbers. Never splice words from conflicting OCR passes.
    text = "\n".join(item[1] for item in boxes if len(item) > 1 and isinstance(item[1], str))
    return bool(re.search(r"[a-zA-Z\u4e00-\u9fff]", _ingredient_section(text)))


def _enhance_image_for_ocr(image: Image.Image) -> Image.Image:
    """对低对比度、反光、微暗或小尺寸包装图执行自适应拉伸 + 轻锐化增强。"""
    img = image
    min_side = min(img.width, img.height)
    max_side = max(img.width, img.height)
    if min_side < 700 and max_side * 1.5 <= 2400:
        img = img.resize((int(img.width * 1.5), int(img.height * 1.5)), Image.Resampling.LANCZOS)
    img = ImageOps.autocontrast(img, cutoff=1)
    img = ImageEnhance.Contrast(img).enhance(1.35)
    img = img.filter(ImageFilter.UnsharpMask(radius=1.6, percent=170, threshold=2))
    return img


def extract_ocr_with_layout(image_bytes: bytes) -> Dict[str, Any]:
    if _OCR_ENGINE is None:
        raise RuntimeError(f"RapidOCR 初始化失败: {_OCR_ERROR}")

    try:
        # Keep the same format and pixel limits as FileStorageService, before decoding.
        with Image.open(io.BytesIO(image_bytes), formats=("JPEG", "PNG", "GIF")) as source:
            width, height = source.size
            if max(width, height) > 8192 or width * height > 25_000_000:
                raise ValueError("图片分辨率超过安全上限，请压缩后重新上传")
            if min(width, height) < 32 or max(width, height) > min(width, height) * 9:
                raise ValueError("请拍摄完整包装或标签，避免过窄的裁切")
            image = ImageOps.exif_transpose(source).convert("RGB")
    except Image.DecompressionBombError as exc:
        raise ValueError("图片分辨率超过安全上限，请压缩后重新上传") from exc
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError("无法解析图片文件，请上传合法的 JPG/PNG/GIF 图像") from exc
    result, _ = _OCR_ENGINE(np.array(image))
    raw_boxes = result or []
    nutrition_kv = extract_nutrition_kv_from_boxes(
        raw_boxes, img_width=image.width, img_height=image.height
    )
    rot = detect_needs_rotation(raw_boxes)
    best_rank = (
        _has_recipe(raw_boxes),
        len(nutrition_kv.get("fieldsMatched", [])),
        1 if rot is None else 0,
        _score_ocr_boxes(raw_boxes),
    )

    # 若检测到整图横拍（左倾或右倾），双向校验 270° / 90° 旋转并以“有效营养字段数 -> 横排方向 -> OCR置信分”择优
    if rot == 90:
        orig_img = image
        for transpose_op in (Image.Transpose.ROTATE_270, Image.Transpose.ROTATE_90):
            img_rot = orig_img.transpose(transpose_op)
            res_rot, _ = _OCR_ENGINE(np.array(img_rot))
            cand_boxes = res_rot or []
            cand_kv = extract_nutrition_kv_from_boxes(
                cand_boxes, img_width=img_rot.width, img_height=img_rot.height
            )
            cand_rank = (
                _has_recipe(cand_boxes),
                len(cand_kv.get("fieldsMatched", [])),
                1 if detect_needs_rotation(cand_boxes) is None else 0,
                _score_ocr_boxes(cand_boxes),
            )
            if cand_rank > best_rank:
                image, raw_boxes, nutrition_kv, best_rank = img_rot, cand_boxes, cand_kv, cand_rank

    # 若原图识别行数偏少、未检出营养字段，或营养表字段不完整（<5项，如小字“脂肪”/单字“钠”漏检），执行自适应增强复扫
    matched_n = len(nutrition_kv.get("fieldsMatched", []))
    if not best_rank[0] or len(raw_boxes) < 4 or matched_n < 5:
        # For large photos with no readable header, use a different scale in
        # the existing retry. Keep the upload and inference budgets unchanged.
        retry = image
        if not best_rank[0] and max(image.size) > 1400:
            retry = image.copy()
            retry.thumbnail((1100, 1100), Image.Resampling.LANCZOS)
        enh_img = _enhance_image_for_ocr(retry)
        res_enh, _ = _OCR_ENGINE(np.array(enh_img))
        enh_boxes = res_enh or []
        enh_kv = extract_nutrition_kv_from_boxes(
            enh_boxes, img_width=enh_img.width, img_height=enh_img.height
        )
        enh_matched_n = len(enh_kv.get("fieldsMatched", []))
        if (_has_recipe(enh_boxes), enh_matched_n, _score_ocr_boxes(enh_boxes)) > (
            best_rank[0], matched_n, best_rank[-1] * 1.08
        ):
            image, raw_boxes, nutrition_kv = enh_img, enh_boxes, enh_kv

    lines: List[str] = []
    for item in raw_boxes:
        if len(item) >= 2 and isinstance(item[1], str) and item[1].strip():
            lines.append(item[1].strip())

    return {
        "lines": lines,
        "rawBoxes": raw_boxes,
        "nutritionKv": nutrition_kv,
    }


def extract_ocr_lines(image_bytes: bytes) -> List[str]:
    return extract_ocr_with_layout(image_bytes)["lines"]


# 先限定配料区，防止把品名、包装参数、营养表标题等当成配料。
# Net-content breakdowns such as “面饼＋配料” and front-of-pack slogans
# are not recipes. Keep searching for a later, actual ingredient heading.
_INGREDIENT_HEADER = re.compile(
    r"(?:(?<![+＋])配\s*料(?![ \t]*(?:表|清单)?[ \t]*(?:豁免|说明|只有|仅有|仅含|只含|仅用|仅需|如图|更简单|更干净|[）)\]】+＋]))"
    r"(?:表|清单)?|主要原料|原料表|(?<!营养)成分\s*[:：]|"
    r"\bingr[eé]dients?\b)\s*[:：]?\s*", re.I,
)
_END_SECTION = re.compile(
    r"营养成分表?|nutrition\s*facts|valeurs\s*nutritionnelles|净含量|保质期|贮存条件|储存条件|"
    r"(?:产品|食品)\s*(?:种类|类型|类别|分类|名称|标准(?:代号|号))|"
    r"生产日期|生产地址|生产厂商|生产许可证|生产商|制造商|委托方|产地[:：]|"
    r"(?:^|\n)\s*(?:每\s*100\s*(?:g|克|ml|毫升)|能量\s*[\d:：])",
    re.I,
)
# 先匹配“与 X 共用”形式，避免只截取尾部的“共用生产线”，遗留 X 为确定配料。
_TRACE_CLAIM = re.compile(
    r"(?:(?:本产品|本品|该产品)?(?:与|和|跟)[^。；;！!?.:：]{1,80}?"
    r"(?:共用|共线|使用同一|同线)(?:生产线|产线|设备|车间|生产|加工)?|"
    r"(?:本品|本产品)?(?:可能含有?|或含有?|含有?微量|微量|痕量|少量|"
    r"(?:生产线|产线|生产设备|设备|车间)(?:也|还|同时|亦)(?:加工|生产|处理)|"
    r"同一生产线|同一车间|产线共用|共用生产线|共线加工|交叉接触)|"
    r"may contain|traces of|trace amounts of|shared equipment|shared facility|"
    r"\bpeut\s+contenir\b|\btraces\s+(?:de\b|d['’])|"
    r"(?:made|manufactured|processed) (?:on|in) (?:a |the )?(?:facility|equipment|shared))"
    r".*?(?=[。；;！!?.]|但含|另含|(?:本品|本产品)含有|(?:营养成分表?|配料表?|ingr[eé]dients?|nutrition facts|contains|contient)\s*[:：]|$)",
    re.I | re.S,
)


def _ingredient_section(text: str) -> str:
    header = _INGREDIENT_HEADER.search(text)
    if not header:
        return ""
    section = _END_SECTION.split(text[header.end():], maxsplit=1)[0].strip()
    # A neighbouring address column may wrap into the ingredient block in OCR
    # reading order. Drop only a standalone street number, not a recipe line.
    section = re.sub(r"(?m)^[ \t]*[\u4e00-\u9fff]{1,18}(?:街|路|巷|大道|弄)[ \t]*\d+号[ \t]*$",
                     "", section).strip()
    if re.match(r"(?:详?见(?:包装|瓶|袋|背|外|标签|下|配料)|参见|未提供|不详|未知|缺失|暂无|无数据|待补|豁免|省略)", section):
        return ""
    return section


def _label_assertions(text: str) -> Dict[str, Any]:
    # 包装常将过敏原简写为“乳、蛋”。只展开独立项，避免把乳化剂、豆乳或植物蛋白当成乳和蛋。
    expanded = re.sub(
        r"(^|[，,、；;：:\s（(]|含有|含|以及|和|及)([乳蛋])(?=制品|及其|[，,、；;。.\s）)和及]|$)",
        lambda m: m[1] + ("牛奶" if m[2] == "乳" else "鸡蛋"), text,
    )
    return analyze_context_assertions(expanded)


def _separate_lactose_claim(text: str) -> str:
    # “无乳糖牛奶”仍明确含乳。只在紧接乳制品原料时隔开乳糖声明，保留原文供人工核对。
    return re.sub(
        r"(?:无|零|0|不含|未添加|不添加)\s*乳糖\s*(?=(?:全脂|脱脂|低脂|鲜|生|纯)?(?:牛奶|牛乳|乳粉|奶粉|酸奶))",
        "，", text,
    )


def parse_label_lines(
    lines: List[str],
    nutrition_kv: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    full_text = "\n".join(lines).strip()

    # 若未传空间布局抽取值，则退化为文本行级 KV 兜底抽取（兼容单元测试直接传 lines）
    if nutrition_kv is None:
        pseudo_boxes = [
            ([[0, idx * 40], [800, idx * 40], [800, idx * 40 + 32], [0, idx * 40 + 32]], ln, 0.95)
            for idx, ln in enumerate(lines)
            if str(ln).strip()
        ]
        nutrition_kv = extract_nutrition_kv_from_boxes(pseudo_boxes, img_width=1000, img_height=max(100, len(lines) * 45))

    # 1. Harkema (2009) ConText 四态否定作用域解析 (PRESENT / MAY_CONTAIN / ABSENT_NEGATED)
    # 将“可能含有”整段从配方中分离，避免切词或跨行后丢掉修饰词。
    trace_claims = list(dict.fromkeys(m.group().strip(" \n，,") for m in _TRACE_CLAIM.finditer(full_text)))
    declared_text = _separate_lactose_claim(_TRACE_CLAIM.sub("，", _ingredient_section(full_text)))
    # A separate allergen declaration can follow the nutrition table. It contributes
    # evidence, never an ingredient list on its own or ingredients for staff import.
    additional = [
        m.group() for m in re.finditer(
            r"(?:致敏(?:物质|原)|过敏原)(?:信息|提示|声明)?\s*[:：]?\s*[^\n。；;]+|"
            r"(?:本产品|本品)含有?[^\n。；;]+|(?:^|\n)\s*(?:contains|contient)\s*:[^\n.]+",
            full_text, re.I,
        ) if m.group() not in declared_text
    ]
    ctx = _label_assertions("\n".join([declared_text, *(_TRACE_CLAIM.sub("，", t) for t in additional)]))
    negated_claims: List[str] = list(ctx["negatedClaims"])
    present_high: List[str] = list(ctx["presentHighAdditives"])
    present_general: List[str] = list(ctx["presentGeneralAdditives"])
    present_allergens: List[str] = list(ctx["presentAllergens"])
    may_contain_allergens: List[str] = list(ctx["mayContainAllergens"])

    for claim in trace_claims:
        for event in _label_assertions(_separate_lactose_claim(claim))["events"]:
            group = event.get("allergenGroup")
            if group and event["status"] != "ABSENT_NEGATED" and group not in present_allergens and group not in may_contain_allergens:
                may_contain_allergens.append(group)

    # 2. 结构化原料列表切分，剥离尾部营养成分表正文以免 "蛋白质：6.5g" 等指标混入配料实体
    ingredient_segment = declared_text
    # 不要删除整条否定证据。例如“鲜牛奶、白砂糖、不含花生”仍有两种明确配料。
    ingredient_segment = re.sub(
        r"(?:不含|未添加|无添加|零添加|0添加|不添加|free\s+of|without|\bsans\b|\bne contient pas\b)\s*"
        r"[^，,。.;；\n]*?(?=但含|另含|\bmais\b|\bbut\b|[，,。.;；\n]|$)", "，", ingredient_segment, flags=re.I,
    )
    ingredient_segment = re.sub(
        r"(?:食品添加剂|营养强化剂|致敏原信息?|致敏物质提示?|过敏原提示?|本产品(?:可能)?含有|本品(?:可能)?含有|可能含有|含有少量)\s*[:：]?",
        "，",
        ingredient_segment,
        flags=re.IGNORECASE,
    )
    raw_tokens = [
        tok.strip()
        for tok in re.split(r"[,，、;；。·/\n()（）\[\]:：]+|(?<!\d)\.(?!\d)", ingredient_segment)
        if tok.strip() and len(tok.strip()) >= 1
    ]

    noise_labels = {
        "配料", "配料表", "食品添加剂", "营养强化剂", "致敏物质提示", "致敏原信息",
        "致敏原提示", "过敏原提示", "营养成分表", "每100g", "每100克", "每100ml",
    }
    neg_marker_re = re.compile(r"(?:不含|零添加|0添加|无添加|未添加|不添加|未检出|已去除|free\s+of|without|not\s+detected|-free\b)", re.IGNORECASE)
    seen_tokens = set()
    detected_ingredients: List[str] = []
    for raw_tok in raw_tokens:
        if neg_marker_re.search(raw_tok) or (raw_tok.startswith("无") and any(raw_tok in x for x in negated_claims)):
            continue
        cleaned_tok = re.sub(r"^(?:以及|还有|或|但含有|但含|且含|另含|含有|含|有)", "", raw_tok).strip()
        cleaned_tok = re.sub(r"(?:成分|等)$", "", cleaned_tok).strip()
        if not cleaned_tok or cleaned_tok in noise_labels or len(cleaned_tok) > 24:
            continue
        if not re.search(r"[a-zA-Z\u4e00-\u9fff]", cleaned_tok) or re.fullmatch(
                r"(?:每)?[\d.]+\s*(?:毫升|克|千克|mg|g|ml|kg|kcal|kj|%)|食品名称|产品名称|本品|本产品", cleaned_tok, re.I):
            continue
        sub_parts = [p.strip() for p in re.split(r"[与及和]", cleaned_tok) if p.strip()] if len(cleaned_tok) <= 10 else [cleaned_tok]
        for tok in sub_parts:
            if tok and tok not in noise_labels and tok not in seen_tokens:
                seen_tokens.add(tok)
                detected_ingredients.append(tok)

    # 3. 仅对 PRESENT 阳性实体判定成分交叉冲突
    present_canons = {
        str(ev["canonical"])
        for ev in ctx["events"]
        if ev["status"] == "PRESENT"
    }
    lower_text = ingredient_segment.lower()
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

    # 4. 优先使用真实抽出的营养成分表数值，缺失字段再平稳回退语义启发式估值
    sugar_flag = bool(ctx["hasSugarFlag"])
    sodium_flag = any(k in lower_text for k in ["食盐", "食用盐", "酱油", "钠", "味精", "谷氨酸钠"]) and not re.search(r"(?:不含|无|零)\s*钠", lower_text)
    fat_flag = bool(ctx["hasFatFlag"]) or (any(k in lower_text for k in ["棕榈油", "猪油", "稀奶油"]) and not re.search(r"(?:不含|无|脱脂)\s*油", lower_text))

    ext_sugars = nutrition_kv.get("sugars100g")
    if ext_sugars is None and "carbohydrates100g" in nutrition_kv and sugar_flag:
        # 若中文标签未单列糖，但明确添加了蔗糖/白砂糖且碳水较高，给出稳健比例参考
        ext_sugars = round(min(60.0, float(nutrition_kv["carbohydrates100g"]) * 0.45), 2)

    sugars_val = float(ext_sugars) if ext_sugars is not None else (26.0 if sugar_flag else 4.5)
    sodium_val = float(nutrition_kv["sodium100g"]) if nutrition_kv.get("sodium100g") is not None else (1.6 if sodium_flag else 0.35)
    fat_val = float(nutrition_kv["fat100g"]) if nutrition_kv.get("fat100g") is not None else (18.0 if fat_flag else 5.0)
    sat_fat_val = float(nutrition_kv["saturatedFat100g"]) if nutrition_kv.get("saturatedFat100g") is not None else None
    prot_val = float(nutrition_kv["proteins100g"]) if nutrition_kv.get("proteins100g") is not None else None
    kcal_val = float(nutrition_kv["energyKcal100g"]) if nutrition_kv.get("energyKcal100g") is not None else (320.0 if (sugar_flag or fat_flag) else 150.0)

    extracted_nutrition_public = {
        k: nutrition_kv[k]
        for k in _NUTRITION_KV_PUBLIC_KEYS
        if k in nutrition_kv and nutrition_kv[k] is not None
    }

    inferred_category = "饮品" if any(k in lower_text for k in ["水", "乳", "饮料", "可乐", "茶", "果汁"]) else "预制食品"

    return {
        "ocrLines": lines,
        "extractedText": full_text,
        "hasIngredientList": bool(detected_ingredients),
        "detectedIngredients": detected_ingredients,
        "highConcernAdditives": present_high,
        "matchedAllergenHints": present_allergens,
        "mayContainClaims": trace_claims,
        "negatedClaims": negated_claims,
        "negatedAllergens": ctx["negatedAllergens"],
        "negatedAdditives": ctx["negatedAdditives"],
        "mayContainAllergens": may_contain_allergens,
        "presentIllegalSubstances": ctx["presentIllegalSubstances"],
        "contextTokens": ctx["contextTokens"],
        "extractedNutrition": extracted_nutrition_public,
        "predictPayload": {
            "dishName": "包装食品配料识别",
            "category": inferred_category,
            "ingredients": detected_ingredients[:24],
            "ingredientCount": max(1, len(detected_ingredients)),
            "additivesCount": len(present_general),
            "highConcernAdditives": len(present_high),
            "additiveStackIndex": round(len(present_general) * 0.85 + len(present_high) * 0.7, 2),
            "hasTraces": int(bool(trace_claims or may_contain_allergens)),
            "crossRuleHits": cross_hits,
            "maxCrossSeverity": max_cross_severity,
            "containsRaw": any(k in lower_text for k in ["生鲜", "刺身", "生食", "未熟"]) and "非生食" not in lower_text,
            "sugars100g": sugars_val,
            "sodium100g": sodium_val,
            "fat100g": fat_val,
            "saturatedFat100g": sat_fat_val,
            "proteins100g": prot_val,
            "energyKcal100g": kcal_val,
            "extraText": declared_text[:450],
        },
    }
