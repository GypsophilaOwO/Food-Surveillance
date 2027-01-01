"""Reconcile class names and warning text. Never use these cues to populate ingredients."""

import re

import numpy as np

# Prefer a terminal product name to ingredients, branding or flavour descriptors.
# No database lookup, GTIN, filename or brand names participate.
NAMES = {
    "C": r"糖[浆漿]|蜂蜜|[山花]蜜|[腌醃]料|[蘸拌卤滷]料|[醬酱]油|[调調]味[料粉汁]|香醋|米醋|[海岩食][盐鹽]|[番茄辣椒蒜沙茶麻][酱醬]|syrup|marinade|(?:rock|sea)salt|honey|vinegar|vinagre|seasoning|soysauce",
    "M": r"[壓压][缩縮]干粮|干粮|乾糧|油[條条]|[面麵]包|吐司|饅頭|馒头|麦片|燕麥片|[拌拉汤湯]面|速食[面麵]|[水蒸][餃饺]|noodles?|doughsticks?|oatmeal|bread",
    "S": r"薄脆|薯[角片条條]|[果蔬]脆|[鸡雞]筋|糖果|[奶软硬]糖|巧克力|曲奇|[饼餅][干乾]|山楂[条條片糕]?|[蛋鳳凤][捲卷]|[雪米]糕|冰淇淋|蛋糕|蛋挞|[果布]冻|potato(?:wedges|chips)|eggrolls?|biscuits?|crackers?|icecream|cookies?|wafers?|crisps?",
    "R": r"[速冷][冻凍](?:水果|蔬菜|果蔬)|莓果|[莓蔬果]粉|[玉粟]米[筍笋]|[泡榨酸]菜|吞拿[鱼魚]餐?|[鲔鮪][鱼魚]|罐[头頭]|[鸡雞]胸肉|tuna(?:&mayonnaise)?|babycorn|berrypowder|pickles?|frozen(?:fruit|berries|vegetables)",
    "D": r"[酸牛]奶|牛乳|[豆椰]奶|豆[浆漿]|[飲饮][品料]|果汁|[汽泉]水|[米啤]酒|[仙凉涼]草蜜|yog[h]?urt|milk|juice|beverage|mineralwater|ricewine",
}
SUFFIX = {
    k: re.compile("(?:" + v + r")(?:[（(][^()（）]{1,12}[）)])?$", re.I)
    for k, v in NAMES.items()
}
IGNORE = re.compile(
    r"配料|配方|原料|成[份分]|含有|添加|使用|生产|生產|製造|公司|过敏|過敏|[營营][養养]|供[应應]|参考|地址|可[搭配]|建议|不含|每份|[、，,]|ingredients?|contains?|flavou?r$",
    re.I,
)


def product_name(rows):
    from collections import Counter

    seen = Counter(text for _, text, c in rows if c >= 0.58)
    votes = {}
    for polygon, text, confidence in rows:
        if (
            (confidence < 0.72 and (confidence < 0.58 or seen[text] < 2))
            or len(text) > 31
            or IGNORE.search(text)
        ):
            continue
        title = text.strip(" ·*。.:：!！®()-")
        for code, expression in SUFFIX.items():
            if not expression.search(title):
                continue
            box = np.asarray(polygon)
            size = float(
                np.linalg.norm(box[1] - box[0]) * np.linalg.norm(box[3] - box[0])
            )
            weight = (
                confidence
                * min(1.0, 0.65 + 3.5 * np.sqrt(size))
                * min(1.0, 16 / len(title))
            )
            votes[code] = max(votes.get(code, 0), weight)
    if not votes:
        return None
    best = max(votes, key=votes.get)
    if votes[best] < 0.56 or any(
        score > votes[best] - 0.15 for k, score in votes.items() if k != best
    ):
        return None
    return best


def nutrition_panel(rows):
    """A full heading plus multiple distinct nutrients can overturn a front-view guess."""
    text = " ".join(t.lower() for _, t, c in rows if c >= 0.62)
    if not re.search(r"[营營][养養](?:成[份分]表|[标標]示)|nutrition(?:facts|information)", text):
        return False
    # Repeated readings of the same line do not count as extra evidence.
    nutrients = (r"蛋白[质質]|protein", r"脂肪|fat", r"碳水化合物|carbohydrate",
                 r"能量|[热熱]量|calories|energy", r"钠|鈉|sodium")
    return sum(bool(re.search(item, text)) for item in nutrients) >= 3


def reconcile(prior, raw, rows, flags):
    name = product_name(rows)
    agree = prior["code"] == raw["code"]
    value = min(
        prior["score"],
        0.60 * prior["score"] + 0.40 * (raw["score"] if agree else 1.0 - raw["score"]),
    )
    code = prior["code"]
    # Only change a strong prior on independent agreement. Keep conflicts tentative.
    if name and (value < 0.85 or raw["code"] == name):
        code = name
    elif (
        not agree
        and raw["support"] >= 0.78
        and raw["consensus"] >= 0.75
        and raw["score"] > 0.88
        and prior["score"] < 0.7
    ):
        code = raw["code"]
    conflict = not agree or bool(name and name != prior["code"])
    weak = not name and (
        raw["support"] < 0.5
        or raw["consensus"] < 0.5
        or any(re.search("jelly|果冻|果凍|草蜜", t, re.I) for _, t, _ in rows)
    )
    if conflict or weak or "blur" in flags:
        value = min(value, 0.77 if conflict or weak else 0.88)
    return dict(
        code=code,
        score=round(value, 5),
        review=bool(conflict or raw["review"] or value < 0.78),
        disagree=conflict,
    )


HEADER = re.compile(r"致敏|[过過]敏|敏[原源]|allerg(?:en|y|ies)", re.I)
DECLARATION = re.compile(
    r"(?:本[品产產].{0,4}|可能|^[：:*]*)含[有:]?.{0,10}(?:牛奶|奶[類类]|大豆|花生|[乳蛋][類类制製]|小[麦麥]|芝麻|[坚堅]果|[麸麩][質质]|其[製制]品)"
    r"|(?:maycontain|contains?|process(?:es|ing|ed))[:：]?(?:sesame|wheat|soy|nuts?|peanuts?|milk|fish|eggs?|gluten|shellfish|almonds?)",
    re.I,
)
CROSS = re.compile(
    r"(?:同一|共用|[生製][产產]线|[產产]線|亦生[产產]).{0,12}(?:加工|[處处]理|含|[设設][备備])|processedinafacility",
    re.I,
)
NEGATIVE = re.compile(r"不含|未含|无添加|[营營][养養]|每100|^配料|doesnotcontain", re.I)


def warning(rows, previous):
    # A cut-off list of ingredients alone is not a warning. Prefer the actual
    # declaration to a standalone heading if adjacent lines were read separately.
    heads = []
    body = []
    for box, t, c in rows:
        if c < 0.62 or len(t) < 2:
            continue
        start = HEADER.search(t)
        claim = DECLARATION.search(t) or CROSS.search(t)
        if NEGATIVE.search(t) and not start:
            continue
        x, y = np.mean(box, axis=0)
        pt = dict(x=float(x), y=float(y), origin="ocr", box=box)
        if start:
            heads.append((c + 0.25 * bool(claim), pt))
        if claim:
            body.append((c, pt))
        # A corrupted heading still needs a containment verb and product suffix.
        if re.search(r"^致.{1,4}[息思][:：].{0,10}含有.{1,8}[製制]品", t):
            body.append((c, pt))
    if heads:
        score, p = max(heads, key=lambda t: t[0])
        if score <= 1.0:
            near = [
                (c, b)
                for c, b in body
                if 0 < b["y"] - p["y"] < 0.055 and abs(b["x"] - p["x"]) < 0.43
            ]
            if near:
                return max(near, key=lambda t: t[0])[1]
        if previous is None:
            return p
    if body and not heads:
        explicit = [
            (c, p)
            for c, p in body
            if c > 0.8
            and any(
                b == p["box"] and re.search("process(?:es|ed)|maycontain", s, re.I)
                for b, s, _ in rows
            )
        ]
        if explicit:
            return max(explicit, key=lambda t: t[0])[1]
    if previous is None and body:
        return max(body, key=lambda t: t[0])[1]
    return previous
