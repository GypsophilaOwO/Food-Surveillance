import re

import numpy as np

ING = re.compile(
    r"配料(?:[表单清單]|成[份分])?|配[方科][表：:]|配[料科]表|主要[配原]料|原材料[名表：:]|原[料材][表：:]|成[份分][表：:]|材料[：:]|原料及|ingredients?[:：]?",
    re.I,
)
COMMON = re.compile(
    r"小[麦麥]粉|白砂糖|食用[盐鹽]|食品添加[劑剂]|食用香精|麦芽糖浆|植物油|大豆油|食用香料|乳化[剂劑]|食用葡萄糖|玉米淀粉|柠檬酸|檸檬酸|[棕椰]榈油|食[盐鹽]|葡萄糖浆|[生鲜]牛乳|全脂乳粉|麦芽糊精|麥芽糊精|香辛料|膨松剂|碳酸氢钠|[酵酿]母|蔗糖|砂糖|大豆[磷卵]脂|糖浆|麵粉|葵花籽油|精煉|脂肪酸甘油酯"
)
NUT = re.compile(
    r"营养[标表成信素参]|營養[成標表素資參]|[营營][養养]([成表素]|[标標]示)|nutrition(?:facts|information|label)",
    re.I,
)
NTERM = re.compile(
    r"蛋白[質质]|脂肪|碳水化合物|膳食[纤纖][維维]|鈉|钠|热量|熱量|能量|膽固醇|糖[類类]|千焦|大卡|NRV|sodium|carbohydra|saturatedfat|protein|energy|calories",
    re.I,
)
ALL = re.compile(
    r"过敏[原源]|致敏[原物源]|[過过]敏[性物體体質质者人提訊]|[過过]敏[原源]|易敏[物原]|过敏|過敏|致敏|allerg(?:en|y|ies)",
    re.I,
)
MAY = re.compile(
    r"可能[還还也亦]*含[有]?|同一.{0,9}(?:[產产线線厂廠]|設備|设备)|共[用线線].{0,9}(?:[產产线線]|設備|设备)|[生製]产线.{0,6}[还也]|maycontain|processedinafacility|[含有含].{0,14}(?:其制品|其製品|及制品|及製品)|本[品產产].{0,6}含.{0,16}(?:花生|麩質|麸质|大豆|牛乳|牛奶|蛋类|坚果|堅果)",
    re.I,
)


def proposer(rows, heat):
    candidates = [[], [], []]
    norm = (heat - heat.mean((1, 2), keepdims=True)) / (
        heat.std((1, 2), keepdims=True) + 0.001
    )
    count = sum(bool(NTERM.search(t)) for _, t, c in rows)
    for box, text, c in rows:
        if c < 0.54:
            continue
        p = np.array(box)

        def add(j, weight, match=None):
            # Center of a line, nudged towards a matched heading in unusually long lines.
            a = 0.5
            if match and len(text) > 16:
                a = np.clip((match.start() + match.end()) * 0.5 / len(text), 0.23, 0.77)
            pt = p.mean(0) + (a - 0.5) * ((p[1] + p[2] - p[0] - p[3]) * 0.5)
            if abs((p[1] - p[0])[0]) + abs((p[1] - p[0])[1]) < np.linalg.norm(
                p[3] - p[0]
            ):
                pt = p.mean(0)
            ix, iy = (pt * 28).astype(int).clip(0, 27)
            score = weight + 0.34 * c + 0.16 * float(np.clip(norm[j, iy, ix], -2, 2))
            candidates[j].append(
                (
                    score,
                    dict(x=round(float(pt[0]), 5), y=round(float(pt[1]), 5), box=box),
                )
            )

        d = ING.search(text)
        f = COMMON.findall(text)
        if d and not re.search(
            "请参|参见|詳見|详见|以.*为准|見包裝|见包装|无添加|詳情", text
        ):
            add(0, 3.7 + min(0.72, len(f) * 0.22), d)
        elif len(f) >= 2 and not (ALL.search(text) or MAY.search(text)):
            add(0, 1.5 + min(0.8, len(f) * 0.18))
        if NUT.search(text) and not re.search(
            "摄入量|参考值|参考摄入|素参考|攝取", text
        ):
            add(1, 3.0)
        if (
            NTERM.search(text)
            and count >= 2
            and not re.search(
                "配料|低脂肪|反式脂肪酸含量为|蛋白质含量|含蛋白质|过敏", text
            )
        ):
            add(
                1,
                (
                    3.32
                    if re.search("蛋白[质質]|碳水|脂肪|能量|protein", text, re.I)
                    else 2.4
                )
                + 0.18 * bool(re.search("[0-9]", text)),
            )
        h = ALL.search(text)
        l = MAY.search(text)
        if h:
            add(2, 4.5, h)
        elif l and not (d or re.search("沉淀|杂质|结晶|含有少量沉|骨刺|异物", text)):
            add(2, 3.0, l)
    return [
        max(group, key=lambda p: p[0])[1] if group else None for group in candidates
    ]


def oldpeaks(heat):
    points = []
    for arr in heat:
        j = int(arr.argmax())
        iy, ix = divmod(j, 28)
        points.append(dict(x=(ix + 0.5) / 28, y=(iy + 0.5) / 28))
    return points


def choose(rows, heat):
    # Filter heading collision and distinguish units and ingredients from nutrient headings.
    usable = []
    alert = []
    ingredients = []
    for box, s, c in rows:
        if c < 0.55:
            continue
        t = re.sub("(?i)(disodium|monosodium|sodium[a-z]{3,})", " ", s)
        t = re.sub("(?i)([营營菅][养養莽]成[分份]表|[营營][養养]成[份分])", "营养表", t)
        if re.search(
            "(?i)过敏|過敏|敏原|敏源|敏物|敏感提示|致敏|含有.{0,14}(?:制品|製品)|[含本]品.*含有|allerg|contains[:：]?(?:milk|egg|soy|wheat|fish|peanut|tree|gluten)|maycontain|contains.{0,12}(?:soy|milk|egg|wheat|gluten)",
            t,
        ):
            alert.append([box, t, c])
        if not re.search("营养|營養|营美|含量|每日|维生素含量|参考值", t):
            if re.search(
                "(?i)原材料|配料|[原材]料[:：表]|配方[:：表]|配科|成[分份][:：]|^ingredients?|^成[份分]$",
                t,
            ) and not re.search("见配料|详见|依照|參見|见外|见本|參照|包装上", t):
                ingredients.append([box, t, c])
        usable.append([box, t, c])
    chosen = proposer(usable, heat)
    prior = oldpeaks(heat)
    for i, group in enumerate([ingredients, [], alert]):
        if group and (chosen[i] is None or i == 0):

            def rank(r):
                return (
                    r[2]
                    + min(0.15, len(r[1]) * 0.006)
                    + 0.12
                    * bool(re.search("^配料|^成[份分][:：]|^过敏|^致敏|^過敏", r[1]))
                )

            b, s, c = max(group, key=rank)
            pt = np.mean(b, axis=0)
            chosen[i] = dict(x=float(pt[0]), y=float(pt[1]), box=b)
        if chosen[i] is not None:
            chosen[i]["origin"] = "ocr"
        elif i != 2:
            chosen[i] = {**prior[i], "origin": "visual"}
    # No fallback for warnings without wording.
    return chosen
