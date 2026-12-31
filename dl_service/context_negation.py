#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食品标签与中英配料否定作用域引擎 (Bilingual Food ConText Negation Engine)
---------------------------------------------------------------------------
严格遵循 Harkema et al. (2009) ConText 算法设计范式:
  1. 触发词四级分类体系与优先匹配顺序:
     Pseudo-Negated (防误否) -> Pre-Negated (前向作用域) -> Post-Negated (左向回溯作用域) -> Possibility/Traces (痕量不确定)
  2. 从句终止词动态截断 (Termination Terms):
     遇到转折/补充从句词 ("但", "然而", "除外", "but", "except", "however") 时终止前序作用域，避免跨句误杀阳性成分。
  3. 输出三态断言 (PRESENT / MAY_CONTAIN / ABSENT_NEGATED) 及模型编码专用否定词元 (`neg_*` / `uncertain_*`)。

参考论文:
  Harkema, H., Dowling, J. N., Thornblade, T., & Chapman, W. W. (2009).
  ConText: An algorithm for determining negation, experiencer, and temporal status from clinical reports.
  Journal of Biomedical Informatics, 42(5), 839-851.
"""

import re
from typing import Any, Dict, List, Optional, Tuple


# ---------------------------------------------------------------------------
# 1. 四类 Harkema ConText 触发词库与从句终止词库（餐饮食品双语定制）
# ---------------------------------------------------------------------------
PSEUDO_TRIGGERS: Tuple[str, ...] = (
    "含或不含", "有无", "是否含有", "不排除可能", "不仅不含", "不止", "无明显变化", "无显著变化",
    "无需特别", "with or without", "whether or not", "no increase", "not only", "not exclude",
    "without prejudice",
)

PRE_NEG_TRIGGERS: Tuple[str, ...] = (
    "does not contain", "do not contain", "contains no", "free of", "free from",
    "no added", "without added", "without any", "without", "absent of", "excluded",
    "non-dairy", "non dairy", "not contain", "sans", "ne contient pas",
    "不含有", "不包含", "未包含", "均不含", "不含任何", "不含", "零添加", "0添加", "无添加", "未添加", "不添加",
    "未加入", "未含", "未检出", "未发现", "零检出", "已去除", "已剔除", "脱除", "去除", "忌用", "免除",
    "未见", "无致敏",
)

# 小粒度前缀 "无" / "no " / "zero " 仅当后接典型目标成分名且前不为词中字符（如 "无花果"、"无籽"）时启用
CONDITIONAL_NO_PREFIXES: Tuple[str, ...] = (
    "无蔗糖", "无糖", "无防腐剂", "无香精", "无色素", "无苯甲酸", "无亚硝酸", "无反式脂肪",
    "无花生", "无麸质", "无乳糖", "无牛奶", "无大豆", "无坚果", "无蛋", "无芝麻", "无海鲜",
    "无异物", "无变质", "无发霉", "无霉变", "无鼠迹", "无蟑螂", "无虫害", "无过期", "无腐败", "无违规", "无污染", "无残留",
    "no sugar", "no preservatives", "no artificial", "no peanuts", "no milk", "no gluten",
    "no foreign bodies", "no spoilage", "no rodents", "no pests", "no mold",
    "zero sugar", "zero trans fat",
)

POST_NEG_TRIGGERS: Tuple[str, ...] = (
    "is ruled out", "are not seen", "not detected", "not present", "excluded", "absent", "negative",
    "-free", "未检出", "未发现", "已剔除", "已去除", "不予添加", "零检出", "阴性",
)

UNCERTAIN_TRIGGERS: Tuple[str, ...] = (
    "may contain traces of", "may contain", "traces of", "trace amounts of", "peut contenir", "traces de",
    "manufactured in a facility", "shared equipment", "shared facility", "cross contact",
    "本产品可能含有", "本品可能含有", "可能含有", "微量", "痕量", "痕迹", "少量", "或含有", "或含",
    "产线共用", "同一生产线", "同一车间", "交叉接触",
)

TERMINATION_TERMS: Tuple[str, ...] = (
    "但是", "然而", "不过", "除外", "除了", "除此以外", "但含有", "但含", "但", "惟", "而是", "同时含有", "另含",
    "except for", "except", "excluding", "however", "nevertheless", "although", "whereas", "but", "yet", "mais",
)

CLAUSE_SPLIT_RE = re.compile(r"([,，。.;；!！?？\n()（）\[\]]+)")

# ---------------------------------------------------------------------------
# 2. 目标食安实体与标准规范名映射 (Canonical Entity Lexicon)
# ---------------------------------------------------------------------------
ENTITY_SPECS: List[Dict[str, object]] = [
    # 8 大致敏原
    {"canonical": "peanuts", "zh": "花生", "kind": "allergen", "allergen_group": "花生",
     "kws": ("花生碎", "花生酱", "花生油", "花生", "peanuts", "peanut", "arachide", "arachides",
             "cacahuète", "cacahuètes", "cacahuete", "cacahuetes")},
    {"canonical": "milk", "zh": "牛奶/乳制品", "kind": "allergen", "allergen_group": "牛奶/乳制品",
     "kws": ("鲜牛奶", "牛乳", "全脂乳", "脱脂乳", "乳制品", "乳粉", "乳蛋白", "乳固体", "稀奶油", "乳清", "酪蛋白", "牛奶", "奶粉", "奶酪", "黄油", "炼乳", "酸奶", "芝士", "dairy", "milk", "whey", "casein", "cream", "cheese", "lactose")},
    {"canonical": "gluten", "zh": "小麦/麸质", "kind": "allergen", "allergen_group": "小麦/麸质",
     "kws": ("高筋面粉", "小麦粉", "全麦", "小麦", "面粉", "大麦", "燕麦", "麸质", "麦芽", "gluten", "wheat", "flour", "barley")},
    {"canonical": "soybeans", "zh": "大豆制品", "kind": "allergen", "allergen_group": "大豆制品",
     "kws": ("大豆卵磷脂", "大豆磷脂", "豆制品", "豆瓣酱", "大豆", "黄豆", "豆腐", "豆干", "豆浆", "酱油", "生抽", "老抽", "soybeans", "soybean", "soy lecithin", "soy", "soja", "soya", "tofu")},
    {"canonical": "nuts", "zh": "坚果类", "kind": "allergen", "allergen_group": "坚果类",
     "kws": ("树坚果", "坚果", "核桃", "杏仁", "扁桃仁", "腰果", "榛子", "开心果", "松子", "巴旦木", "碧根果", "夏威夷果",
             "tree nuts", "tree nut", "nuts", "almond", "almonds", "walnut", "walnuts", "cashew", "cashews",
             "hazelnut", "hazelnuts", "pistachio", "pistachios", "pecan", "pecans", "macadamia", "macadamias")},
    {"canonical": "eggs", "zh": "蛋类", "kind": "allergen", "allergen_group": "蛋类",
     "kws": ("全蛋粉", "鸡蛋清", "蛋清", "蛋黄", "鸡蛋", "鸭蛋", "蛋液", "eggs", "egg")},
    {"canonical": "seafood", "zh": "海鲜/水产", "kind": "allergen", "allergen_group": "海鲜/水产",
     "kws": ("三文鱼", "基围虾", "水产", "海鲜", "海虾", "刺身", "生蚝", "牡蛎", "虾", "蟹", "鱼", "蛤", "贝", "鱿鱼", "鱼露", "蚝油", "shellfish", "crustaceans", "seafood", "shrimp", "salmon", "oyster", "fish")},
    {"canonical": "sesame", "zh": "芝麻", "kind": "allergen", "allergen_group": "芝麻",
     "kws": ("黑芝麻", "白芝麻", "芝麻酱", "芝麻", "麻油", "sesame")},

    # 高关注风险添加剂 (对齐 GB 2760-2024 风险库与同义词别名)
    {"canonical": "nitrite", "zh": "亚硝酸钠/盐", "kind": "high_additive",
     "kws": ("亚硝酸钠", "亚硝酸钾", "亚硝酸盐", "硝酸钠", "硝酸钾", "e250", "e251", "sodium nitrite", "nitrite", "nitrate")},
    {"canonical": "benzoate", "zh": "苯甲酸钠", "kind": "high_additive",
     "kws": ("苯甲酸钠", "苯甲酸", "e211", "sodium benzoate", "benzoate")},
    {"canonical": "sorbate", "zh": "山梨酸钾", "kind": "high_additive",
     "kws": ("山梨酸钾", "山梨酸", "e202", "potassium sorbate", "sorbate")},
    {"canonical": "dehydroacetate", "zh": "脱氢乙酸钠", "kind": "high_additive",
     "kws": ("脱氢乙酸钠", "dehydroacetate")},
    {"canonical": "sulfite", "zh": "焦亚硫酸钠/二氧化硫", "kind": "high_additive",
     "kws": ("焦亚硫酸钠", "亚硫酸钠", "二氧化硫", "e223", "e220", "sulfite", "metabisulfite")},
    {"canonical": "aspartame", "zh": "阿斯巴甜", "kind": "high_additive",
     "kws": ("阿斯巴甜", "e951", "aspartame")},
    {"canonical": "acesulfame", "zh": "安赛蜜/甜蜜素", "kind": "high_additive",
     "kws": ("安赛蜜", "甜蜜素", "糖精钠", "e950", "acesulfame", "saccharin", "cyclamate")},
    {"canonical": "artificial_color", "zh": "合成色素(日落黄/柠檬黄等)", "kind": "high_additive",
     "kws": ("日落黄", "柠檬黄", "诱惑红", "胭脂红", "亮蓝", "苋菜红", "赤藓红", "e110", "e102", "e129", "sunset yellow", "tartrazine")},
    {"canonical": "phosphate", "zh": "复合磷酸盐", "kind": "high_additive",
     "kws": ("三聚磷酸钠", "焦磷酸钠", "六偏磷酸钠", "磷酸", "e451", "e338")},
    {"canonical": "tbhq_bha", "zh": "抗氧化剂(TBHQ/BHA/BHT)", "kind": "high_additive",
     "kws": ("特丁基对苯二酚", "丁基羟基茴香醚", "二丁基羟基甲苯", "tbhq", "bha", "bht", "e319", "e320", "e321")},

    # 常规添加剂与宏观高负荷因子
    {"canonical": "msg", "zh": "谷氨酸钠(味精)", "kind": "general_additive",
     "kws": ("谷氨酸钠", "呈味核苷酸二钠", "酵母抽提物", "酵母提取物", "鸡精", "味精", "e621", "monosodium glutamate")},
    {"canonical": "preservatives", "zh": "防腐剂", "kind": "high_additive",
     "kws": ("防腐剂", "人工防腐剂", "丙酸钙", "丙酸钠", "preservatives", "preservative")},
    {"canonical": "sweeteners", "zh": "人工/代糖甜味剂", "kind": "general_additive",
     "kws": ("人工甜味剂", "甜味剂", "三氯蔗糖", "蔗糖素", "麦芽糖醇", "甜菊糖苷", "木糖醇", "赤藓糖醇", "artificial sweeteners", "sweetener")},
    {"canonical": "leavening", "zh": "膨松剂/碳酸氢钠", "kind": "general_additive",
     "kws": ("碳酸氢钠", "碳酸氢铵", "小苏打", "泡打粉", "膨松剂", "baking soda")},
    {"canonical": "flavorings", "zh": "食用香精", "kind": "general_additive",
     "kws": ("食品用香精", "食用香精", "香精", "artificial flavoring", "flavoring")},
    {"canonical": "thickeners", "zh": "增稠/乳化剂", "kind": "general_additive",
     "kws": ("卡拉胶", "黄原胶", "瓜尔豆胶", "海藻酸钠", "瓜尔胶", "果胶", "增稠剂", "乳化剂", "carrageenan", "xanthan")},
    {"canonical": "sucrose", "zh": "白砂糖/蔗糖", "kind": "sugar_flag",
     "kws": ("白砂糖", "高果糖浆", "果葡糖浆", "葡萄糖浆", "蔗糖", "sugar", "sucrose", "high fructose")},
    {"canonical": "trans_fat", "zh": "氢化植物油/植脂末", "kind": "fat_flag",
     "kws": ("氢化植物油", "植脂末", "起酥油", "反式脂肪", "hydrogenated vegetable oil", "trans fat")},
]

# 全局查重用别名索引：按关键词长度降序排序防止短词截胡长词
_SORTED_ALIASES: List[Tuple[str, Dict[str, object]]] = []
for _spec in ENTITY_SPECS:
    for _kw in _spec["kws"]:  # type: ignore[index]
        _SORTED_ALIASES.append((str(_kw).lower(), _spec))
_SORTED_ALIASES.sort(key=lambda pair: len(pair[0]), reverse=True)


def _find_all_positions(text_lower: str, term: str) -> List[Tuple[int, int]]:
    out: List[Tuple[int, int]] = []
    if not term:
        return out
    is_ascii = term.isascii() and any(ch.isalpha() for ch in term)
    start = 0
    while True:
        idx = text_lower.find(term, start)
        if idx < 0:
            break
        end = idx + len(term)
        # 对英文关键词约束词边界，避免例如 "fish" 误命中 "shellfish" 内部或 "oil" 误伤
        if is_ascii:
            left_ok = idx == 0 or not text_lower[idx - 1].isalnum()
            right_ok = end >= len(text_lower) or not text_lower[end].isalnum()
            if term.startswith("-"):
                left_ok = True
            if left_ok and right_ok:
                out.append((idx, end))
        else:
            # 保护经典假阴词 "无花果"、"无核"、"无籽" 等
            if not (term == "无" and text_lower[idx:end + 2] in ("无花果", "无核", "无籽", "无骨")):
                out.append((idx, end))
        start = idx + 1
    return out


def _mask_pseudo_spans(clause_lower: str) -> List[Tuple[int, int]]:
    spans: List[Tuple[int, int]] = []
    for p in PSEUDO_TRIGGERS:
        spans.extend(_find_all_positions(clause_lower, p))
    return spans


def _overlaps_any(pos: Tuple[int, int], spans: List[Tuple[int, int]]) -> bool:
    a, b = pos
    return any(not (b <= s or a >= e) for s, e in spans)


def _scan_clause_assertions(clause: str) -> List[Dict[str, object]]:
    """
    在单个从句内部按 Harkema (2009) 状态机定位终止词、四级触发词与实体作用域。
    支持同一从句内部 "不含 X，但含 Y" 或 "peanut-free but contains soy" 的精确作用域切分！
    """
    c_lower = clause.lower()
    pseudo_spans = _mask_pseudo_spans(c_lower)

    # 识别所有从句内终止词偏移点
    term_cuts: List[Tuple[int, int]] = []
    for t in sorted(TERMINATION_TERMS, key=len, reverse=True):
        for s, e in _find_all_positions(c_lower, t):
            if not _overlaps_any((s, e), pseudo_spans):
                term_cuts.append((s, e))

    # 切分成子段 (segment): 每次遇到终止词就重置否定与不确定状态
    cut_points = sorted({0, len(clause)} | {s for s, _ in term_cuts} | {e for _, e in term_cuts})
    events: List[Dict[str, object]] = []

    for i in range(len(cut_points) - 1):
        seg_start, seg_end = cut_points[i], cut_points[i + 1]
        seg_raw = clause[seg_start:seg_end]
        seg_lower = seg_raw.lower().strip()
        if not seg_lower or seg_lower in TERMINATION_TERMS:
            continue

        seg_pseudo = _mask_pseudo_spans(seg_lower)

        # 收集当前段内的触发词位置
        pre_neg_spans: List[Tuple[int, int, str]] = []
        for trig in sorted(PRE_NEG_TRIGGERS + CONDITIONAL_NO_PREFIXES, key=len, reverse=True):
            for s, e in _find_all_positions(seg_lower, trig):
                if not _overlaps_any((s, e), seg_pseudo) and not _overlaps_any((s, e), [(x, y) for x, y, _ in pre_neg_spans]):
                    pre_neg_spans.append((s, e, trig))

        post_neg_spans: List[Tuple[int, int, str]] = []
        for trig in sorted(POST_NEG_TRIGGERS, key=len, reverse=True):
            for s, e in _find_all_positions(seg_lower, trig):
                if not _overlaps_any((s, e), seg_pseudo):
                    post_neg_spans.append((s, e, trig))

        uncertain_spans: List[Tuple[int, int, str]] = []
        for trig in sorted(UNCERTAIN_TRIGGERS, key=len, reverse=True):
            for s, e in _find_all_positions(seg_lower, trig):
                if not _overlaps_any((s, e), seg_pseudo) and not _overlaps_any((s, e), [(x, y) for x, y, _ in pre_neg_spans]):
                    uncertain_spans.append((s, e, trig))

        # 若整段本身只是个终止词或空
        # 匹配当前段内的食安目标实体，按字符占有防止重叠重复匹配
        occupied: List[Tuple[int, int]] = []
        for kw, spec in _SORTED_ALIASES:
            for s, e in _find_all_positions(seg_lower, kw):
                if _overlaps_any((s, e), occupied):
                    continue
                occupied.append((s, e))

                # 判定断言状态 (Harkema Scope Rules):
                # 1) 伪否定词覆盖则保留 PRESENT (如 "含或不含花生" 仍需谨慎对待)
                # 2) Pre-neg: 触发词结尾在实体起始之前（或条件无字前缀恰好包住该词如 "无蔗糖" / "no sugar"）
                # 3) Post-neg: 触发词起始在实体结尾之后且紧密相邻 ("-free" / "未检出")
                # 4) Uncertain: 不确定触发词在实体之前 ("可能含有花生")
                status = "PRESENT"
                trigger_matched: Optional[str] = None

                # 注意在 "含有少量" 与 "不含" 并存场景中优先明确否定
                neg_hit = None
                for ts, te, ttext in pre_neg_spans:
                    if (te <= s and (s - te) <= 28) or (ts <= s and e <= te):
                        neg_hit = ttext
                        break
                if neg_hit is None:
                    for ts, te, ttext in post_neg_spans:
                        between = seg_lower[e:ts]
                        if ts >= e and (ts - e) <= 18 and "、" not in between:
                            neg_hit = ttext
                            break

                unc_hit = None
                for ts, te, ttext in uncertain_spans:
                    if te <= s and (s - te) <= 28:
                        unc_hit = ttext
                        break

                if neg_hit is not None:
                    status = "ABSENT_NEGATED"
                    trigger_matched = neg_hit
                elif unc_hit is not None:
                    status = "MAY_CONTAIN"
                    trigger_matched = unc_hit

                events.append({
                    "canonical": spec["canonical"],
                    "zh": spec["zh"],
                    "kind": spec["kind"],
                    "allergenGroup": spec.get("allergen_group"),
                    "isIllegal": bool(spec.get("is_illegal", False)),
                    "matchedText": seg_raw.strip()[s:e] if len(seg_raw.strip()) >= e else kw,
                    "status": status,
                    "trigger": trigger_matched,
                    "clauseSnippet": seg_raw.strip()[:48],
                })
    return events


def analyze_context_assertions(text: str) -> Dict[str, Any]:
    """
    对完整食品名称、配料表或 OCR 识别文本执行 ConText 作用域解析，返回结构化三态结论。
    当同一实体在文本不同位置既有 "不含X" 又有明确 "含X" 时，采取食安保守原则（PRESENT/MAY_CONTAIN 覆盖 ABSENT）。
    """
    if not text or not isinstance(text, str):
        return {
            "events": [],
            "presentAllergens": [],
            "mayContainAllergens": [],
            "negatedAllergens": [],
            "presentHighAdditives": [],
            "presentGeneralAdditives": [],
            "presentIllegalSubstances": [],
            "negatedAdditives": [],
            "negatedClaims": [],
            "hasSugarFlag": False,
            "hasFatFlag": False,
            "hasUncertainTraces": False,
            "contextTokens": [],
        }

    # 按标点符号拆分句段，保留每段独立 ConText 作用域
    raw_clauses = [c.strip() for c in CLAUSE_SPLIT_RE.split(text) if c.strip() and not CLAUSE_SPLIT_RE.fullmatch(c.strip())]
    # 特判：对于英文连字符如 "peanut-free, gluten-free"，确保 "-free" 跟着前词在同一子句内（上面正则不包含 "-"，故安全！）

    all_events: List[Dict[str, object]] = []
    for clause in raw_clauses:
        all_events.extend(_scan_clause_assertions(clause))

    # 实体状态聚合：若文本中既说"配料表含花生"又误写某处"不含"，以更高风险优先级 PRESENT > MAY_CONTAIN > ABSENT_NEGATED 合并
    priority = {"PRESENT": 3, "MAY_CONTAIN": 2, "ABSENT_NEGATED": 1}
    merged_by_canonical: Dict[str, Dict[str, object]] = {}
    for ev in all_events:
        canon = str(ev["canonical"])
        prev = merged_by_canonical.get(canon)
        if prev is None or priority[str(ev["status"])] > priority[str(prev["status"])]:
            merged_by_canonical[canon] = ev

    present_allergens: List[str] = []
    may_contain_allergens: List[str] = []
    negated_allergens: List[str] = []
    present_high_additives: List[str] = []
    present_general_additives: List[str] = []
    present_illegal_substances: List[str] = []
    negated_additives: List[str] = []
    negated_claims: List[str] = []
    context_tokens: List[str] = []
    has_sugar = False
    has_fat = False

    for canon, ev in merged_by_canonical.items():
        status = str(ev["status"])
        kind = str(ev["kind"])
        zh = str(ev["zh"])
        is_illegal = bool(ev.get("isIllegal", False))

        if status == "ABSENT_NEGATED":
            claim = str(ev["clauseSnippet"])
            if claim and claim not in negated_claims:
                negated_claims.append(claim)
            context_tokens.append(f"neg_{canon}")
            if kind == "allergen":
                grp = str(ev.get("allergenGroup") or zh)
                if grp not in negated_allergens:
                    negated_allergens.append(grp)
            elif kind in ("high_additive", "general_additive"):
                if zh not in negated_additives:
                    negated_additives.append(zh)
        elif status == "MAY_CONTAIN":
            context_tokens.append(f"uncertain_{canon}")
            context_tokens.append("may_contain_traces")
            if kind == "allergen":
                grp = str(ev.get("allergenGroup") or zh)
                if grp not in may_contain_allergens:
                    may_contain_allergens.append(grp)
            elif kind == "high_additive":
                if zh not in present_high_additives:
                    present_high_additives.append(zh)
                if zh not in present_general_additives:
                    present_general_additives.append(zh)
        else:  # PRESENT
            context_tokens.append(canon)
            if is_illegal and zh not in present_illegal_substances:
                present_illegal_substances.append(zh)
                context_tokens.append("illegal_hazard")
            if kind == "allergen":
                grp = str(ev.get("allergenGroup") or zh)
                if grp not in present_allergens:
                    present_allergens.append(grp)
            elif kind == "high_additive":
                if zh not in present_high_additives:
                    present_high_additives.append(zh)
                if zh not in present_general_additives:
                    present_general_additives.append(zh)
            elif kind == "general_additive":
                if zh not in present_general_additives:
                    present_general_additives.append(zh)
            elif kind == "sugar_flag":
                has_sugar = True
            elif kind == "fat_flag":
                has_fat = True

    return {
        "events": all_events,
        "presentAllergens": present_allergens,
        "mayContainAllergens": may_contain_allergens,
        "negatedAllergens": negated_allergens,
        "presentHighAdditives": present_high_additives,
        "presentGeneralAdditives": present_general_additives,
        "presentIllegalSubstances": present_illegal_substances,
        "negatedAdditives": negated_additives,
        "negatedClaims": negated_claims,
        "hasSugarFlag": has_sugar,
        "hasFatFlag": has_fat,
        "hasUncertainTraces": len(may_contain_allergens) > 0,
        "contextTokens": context_tokens,
    }


def _extend_context_with_gb2760_and_illegal_specs() -> None:
    """
    从外部清理后的 GB 2760-2024 风险库 (B/C 级) 及非法添加/生物化学污染词典自动扩充 ConText 词表，
    保持原有常用同义词 canonical/zh 不变，同时消除新版国标与外部召回词条的规则盲区。
    """
    import csv
    import os

    global _SORTED_ALIASES
    existing = {kw for kw, _ in _SORTED_ALIASES}
    added_specs: List[Dict[str, object]] = []

    def _add_spec(canon: str, zh: str, aliases: List[str], kind: str = "high_additive", is_illegal: bool = False) -> None:
        fresh = [a.lower().strip() for a in aliases if a and a.lower().strip() not in existing]
        if not fresh:
            return
        for a in fresh:
            existing.add(a)
        added_specs.append({
            "canonical": canon,
            "zh": zh,
            "kind": kind,
            "is_illegal": is_illegal,
            "aliases": fresh,
        })

    # 1. 明确双语非法添加与生物/化学高危污染物（纳入 ConText 否定保护）
    illegal_specs = [
        ("borax_illegal", "非法添加:硼砂/硼酸", ["硼砂", "硼酸", "borax", "boric acid"], True),
        ("rongalite_illegal", "非法添加:吊白块(甲醛次硫酸氢钠)", ["吊白块", "甲醛次硫酸氢钠", "rongalite"], True),
        ("sudan_red_illegal", "非法添加:苏丹红染料", ["苏丹红i", "苏丹红ii", "苏丹红", "sudan red", "sudan i"], True),
        ("industrial_gelatin_illegal", "非法掺假:工业明胶", ["工业明胶", "industrial gelatin"], True),
        ("melamine_illegal", "非法添加:三聚氰胺", ["三聚氰胺", "melamine"], True),
        ("clenbuterol_illegal", "非法添加:瘦肉精", ["瘦肉精", "莱克多巴胺", "克伦特罗", "clenbuterol"], True),
        ("industrial_sulfur_illegal", "非法熏蒸:工业硫磺", ["工业硫磺"], True),
        ("rhodamine_b_illegal", "非法染料:罗丹明B/玫瑰红B", ["罗丹明b", "玫瑰红b", "碱性橙ii", "工业染料", "rhodamine b"], True),
        ("aflatoxin_hazard", "高危霉菌毒素:黄曲霉毒素", ["黄曲霉毒素b1", "黄曲霉毒素", "黄曲霉素", "aflatoxin"], True),
        ("chloramphenicol_hazard", "禁用兽药:氯霉素/硝基呋喃", ["氯霉素", "硝基呋喃", "孔雀石绿", "chloramphenicol", "nitrofuran", "malachite green"], True),
        ("banned_pesticide_hazard", "高毒农残:毒死蜱/甲胺磷/环氧乙烷", ["毒死蜱", "甲胺磷", "氧乐果", "环氧乙烷", "chlorpyrifos", "ethylene oxide"], True),
        ("pathogen_salmonella_listeria", "致病菌污染:沙门氏菌/李斯特菌", ["沙门氏菌", "单增李斯特菌", "李斯特菌", "金黄色葡萄球菌", "salmonella", "listeria"], True),
        ("unauthorised_dye_hazard", "违规染色:非法合成色素", ["unauthorised colour", "artificial colourants", "synthetic dyes", "unapproved colour"], True),
        ("foreign_body_hazard", "物理异物污染:玻璃/金属/虫鼠异物", ["玻璃渣", "玻璃碎屑", "碎玻璃", "金属碎屑", "钢丝球碎丝", "钢丝球", "铁丝", "硬塑料片", "异物污染", "鼠粪", "老鼠", "活虫", "蟑螂", "苍蝇", "蛆虫", "glass fragments", "glass pieces", "metal fragments", "metal pieces", "plastic pieces", "plastic fragments", "foreign bodies", "foreign body", "rodent droppings", "dead insect"], True),
        ("spoilage_hazard", "感官腐败变质/过期污染", ["腐败变质", "发霉长毛", "发霉", "霉变", "发酸发臭", "馊味", "哈喇味", "酸败", "胀袋", "胖听", "过期变质", "使用过期原料", "回收食品", "地沟油", "spoilage, poor or insufficient controls", "poor or insufficient controls", "decomposed food", "putrid odor", "mouldy food", "moldy food", "unfit for human consumption", "rancid oil", "spoiled food"], True),
        ("samr_exceedance_hazard", "国抽/市监实测超标(洗涤剂/过氧化值/重金属/微生物)", ["阴离子合成洗涤剂", "洗涤剂残留超标", "过氧化值超标", "酸价超标", "大肠菌群超标", "菌落总数超标", "铜绿假单胞菌", "副溶血性弧菌", "亚硝酸盐超标", "铅超标", "镉超标", "重金属超标", "苯并芘超标", "黄曲霉毒素超标"], True),
        ("cn_canteen_critical", "高校食堂操作规范严重违规(留样/生熟混放/未烧熟/无证)", ["未按规定留样", "食品留样缺失", "未留样", "留样不足125g", "留样不足", "未留存48小时", "留样未满48小时", "四季豆未烧熟煮透", "扁豆未煮熟", "豆浆未煮沸", "生熟混放", "生熟砧板混用", "复用餐饮具未消毒", "健康证过期", "无证经营"], True),
        ("cn_canteen_medium", "食堂日常检查一般违规(台账/三防/温控/个人卫生)", ["索证索票缺失", "索证索票不全", "进货台账缺失", "三防设施破损", "三防设施不到位", "防蝇帘破损", "防鼠网缺失", "冷藏温度偏高", "热藏温度不足", "餐具消毒记录缺失", "未穿戴工作帽", "未佩戴口罩"], False),
    ]
    for canon, zh, aliases, is_ill in illegal_specs:
        _add_spec(canon, zh, aliases, kind="high_additive", is_illegal=is_ill)

    # 2. 动态加载 GB 2760-2024 全部 B/C 级风险添加剂 + 常见别名
    ext_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "external", "gb2760_ref")
    syn_by_std: Dict[str, List[str]] = {}
    syn_csv = os.path.join(ext_dir, "additive_synonyms.csv")
    if os.path.exists(syn_csv):
        with open(syn_csv, "r", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                std_n = str(row.get("standard_name") or "").strip()
                alias_n = str(row.get("alias") or "").strip()
                if std_n and alias_n and len(alias_n) >= 2:
                    syn_by_std.setdefault(std_n, []).append(alias_n)

    risk_csv = os.path.join(ext_dir, "gb2760_risk.csv")
    if os.path.exists(risk_csv):
        with open(risk_csv, "r", encoding="utf-8-sig") as f:
            for idx, row in enumerate(csv.DictReader(f)):
                rl = str(row.get("risk_level") or "").strip().upper()
                if rl not in ("B", "C"):
                    continue
                raw_cn = str(row.get("cn_name") or "").strip()
                clean_cn = re.sub(r"\([^)]*\)", "", raw_cn).strip()
                if not clean_cn or len(clean_cn) < 2:
                    continue
                aliases = [raw_cn, clean_cn] + syn_by_std.get(clean_cn, [])
                is_c = rl == "C"
                canon = f"gb2760_{rl.lower()}_{idx}"
                _add_spec(canon, clean_cn, aliases, kind="high_additive", is_illegal=is_c)

    if added_specs:
        pairs = list(_SORTED_ALIASES)
        for spec in added_specs:
            for alias in spec["aliases"]:
                pairs.append((str(alias).lower(), spec))
        pairs.sort(key=lambda item: len(item[0]), reverse=True)
        _SORTED_ALIASES = pairs


_extend_context_with_gb2760_and_illegal_specs()
