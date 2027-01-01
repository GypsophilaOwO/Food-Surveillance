import math
import re
from functools import lru_cache

import numpy as np

from .anchors import ALL, COMMON, MAY, oldpeaks
from .assets import MODELS, read


def pattern(s):
    return re.compile(s, re.I)


ING = pattern(
    r"配[科料斜](?:表|单|清單|成分)?|配方[：:表]|[原材]料[：:表]|原材料|原料名|主要原料|成[份分][：:]|^成[分份]表?$|^(?:listof)?ingredients?|原材料名"
)
NUT = pattern(
    r"[营營菅][養养莽][標标成份表素资資信]|nutrition(?:al|facts|table|label|information|value)?|营养价值|成分含量表"
)
TERM = pattern(
    r"蛋白[質质]|脂肪(?!酸[甘钠鈉酯])|碳水|膳食[纤纖]|热量|熱量|能量|飽和脂肪|钠$|鈉$|胆固醇|膽固醇|糖[類类]|千焦|大卡|NRV|protein|carbohydra|saturatedfat|^fat|^sodium|energy|calories|per100|^sugars?$|^钙"
)
UNIT = pattern(
    r"(?:\d|一)[\.,]?\d*(?:%|％|千焦|毫克|克|kj|mg|kcal|g|ml)|每(?:份|一|100)|参考值|每日參考|%NRV|每[一\d]|per(?:100|serving)|\d[.,]\d+"
)
WARN = pattern(
    r"过敏|過敏|致敏|敏感(?:物|原|提示|者)|敏原|敏源|敏物|致[敬每](?:[原源物质]|.信[息思])|allerg|含[有有:].{0,13}(?:其制品|其製品|制品|製品|小麦|小麥|麸质|豆类|乳類)|contains[:：]?(?:milk|egg|soy|peanut|gluten|wheat|tree|nuts|fish|almond)|maycontain|含麩質|製造本產品的|同一.{0,11}(?:設備|设备|工厂|工廠|产线|產線)|生[產产]線.*(?:加工|處理)|本[品產产].{0,6}含.{0,14}(?:花生|坚果|牛奶|大豆|麸质|雞蛋|鱼类|麩質)|含有[乳蛋奶麥麦]"
)
SPEC = pattern(
    r"花生|乳制品|及其|豆类|牛奶|大豆|小[麥麦]|奶粉|麩質|麸质|坚果|堅果|鱼类|甲壳|芝麻|鸡蛋|蛋类|含乳|[乳蛋]製品|蛋類|gluten|milk|peanut|soy|nuts?|wheat|fish|eggs?"
)
BAD = pattern(
    r"保质|开封|生产日期|代理商|地址|净含量|储存|详情|保管|请参|以实物|^见|详见|见配料|参考本|每[日天]不超过|推荐食用|请勿|電話|电话|公司|有限公司|许可证|食用方法"
)


def token(t):
    n = bool(NUT.search(t))
    i = (
        bool(ING.search(t))
        and not n
        and not re.search("见配料|详见|參見|見配料|[^:：]营养", t)
    )
    a = bool(ALL.search(t))
    s = bool(SPEC.search(t))
    warn = (
        a
        or bool(WARN.search(t))
        or (
            bool(MAY.search(t))
            and (s or bool(re.search("设备|設備|生[产產]|產品|可能含有", t)))
            and not re.search("杂质|沉淀|结晶|骨刺|絮状|异物|可能含有果肉", t)
        )
    )
    if re.search("含有大量|每.*含有|富含|不含有|含有丰富|含量|含有益生菌", t) and not a:
        warn = False
    cnt = min(5, len(COMMON.findall(t)))
    term = bool(TERM.search(t))
    unit = bool(UNIT.search(t))
    comma = len(re.findall("、|，|,|;|；", t))
    ingr = i or cnt > 0 or comma >= 2
    table = (n or term or unit) and not (i or cnt >= 2 or comma >= 3 or a)
    return [
        int(i),
        int(n),
        int(a),
        int(warn),
        cnt,
        int(term),
        int(unit),
        min(comma, 5),
        int(s),
        int(BAD.search(t) is not None),
        int(ingr),
        int(table),
        int(bool(re.search("^[配原]|^ingredients", t, re.I))),
        int(bool(re.search("^[营營菅]|^nutrition", t, re.I))),
    ]


def features(rows, hm):
    pts = []
    meta = []
    seen = set()
    norm = (hm - hm.mean((1, 2), keepdims=True)) / (
        hm.std((1, 2), keepdims=True) + 0.0001
    )
    for b, s, c in rows:
        if not s or c < 0.49:
            continue
        poly = np.asarray(b)
        p = poly.mean(0)
        key = (s, round(p[0] * 72), round(p[1] * 72))
        if key in seen:
            continue
        seen.add(key)
        w, h = np.linalg.norm(poly[1] - poly[0]), np.linalg.norm(poly[3] - poly[0])
        tok = token(s)
        if not any(tok[:7]) and not tok[10] and len(s) < 2:
            continue
        pts.append(p)
        meta.append((tok, b, s, c, w, h))
    if not pts:
        return [], np.empty((0, 0))
    pts = np.array(pts)
    tks = np.array([r[0] for r in meta], dtype=float)
    out = []
    # Count distinct evidence nearby, not isolated additive words such as sodium.
    for i, (tok, b, s, c, w, h) in enumerate(meta):
        x, y = pts[i]
        d = np.abs(pts - pts[i])
        dx, dy = d[:, 0], d[:, 1]
        adjacent = (
            (dy < min(0.14, 0.025 + 0.13 * w + 1.8 * h))
            & (dx < min(0.41, 0.12 + 0.55 * w))
            & ((dy > 0.009) | (dx > 0.035))
        )
        close = (
            (dx < min(0.27, 0.14 + 0.25 * w))
            & (dy < min(0.22, 0.14 + 1.4 * h))
            & (dy > 0.011)
        )
        cnt = [
            min(6, float(z))
            for mask in [adjacent, close]
            for z in tks[mask][:, [0, 1, 3, 4, 5, 6, 8, 10, 11]].sum(0)
        ]
        gx, gy = np.clip((pts[i] * 28).astype(int), 0, 27)
        grid = norm[:, max(0, gy - 1) : gy + 2, max(0, gx - 1) : gx + 2]
        out.append(
            tok
            + cnt
            + [c, w, h, min(len(s), 65) / 65, x, y]
            + list(norm[:, gy, gx])
            + list(grid.max((1, 2)))
        )
    return meta, np.asarray(out, dtype=np.float32)


@lru_cache
def model():
    return [
        {k: np.asarray(v) for k, v in t.items()} for t in read(MODELS / "fields.json")
    ]


def predict(f):
    scores = np.zeros((len(f), 3))
    rows = np.arange(len(f))
    for t in model():
        ix = np.zeros(len(f), dtype=int)
        for _ in range(12):
            idx = t["f"][ix]
            ix = np.where(
                idx < 0,
                ix,
                np.where(f[rows, idx] <= t["t"][ix], t["l"][ix], t["r"][ix]),
            )
        scores += t["v"][ix]
    return scores / len(model())


def locate4(rows, heat):
    meta, x = features(rows, heat)
    prior = oldpeaks(heat)
    if not meta:
        return [None, None, None]
    preds = predict(x)
    pools = [[], [], []]
    for idx, (tok, b, s, c, w, h) in enumerate(meta):
        (
            ing,
            n,
            a,
            alert,
            common,
            term,
            unit,
            comma,
            spec,
            bad,
            ifood,
            table,
            head_i,
            head_n,
        ) = tok
        pi, pn, pa = preds[idx]
        zu = x[idx]
        cluster = min(4, max(zu[22], zu[31]))
        neigh_ing = min(3, max(zu[21], zu[30]))

        def add(j, rank, match=None):
            center = np.mean(b, axis=0)
            if match and len(s) > 18 and w > h:
                u = (match.start() + match.end()) / 2 / len(s)
                z = np.asarray(b)
                center = center + (np.clip(u, 0.22, 0.78) - 0.5) * (
                    (z[1] + z[2] - z[3] - z[0]) * 0.5
                )
            p = dict(
                x=round(float(center[0]), 5),
                y=round(float(center[1]), 5),
                origin="ocr",
                box=b,
            )
            pools[j].append((float(rank), p))

        if (
            not bad
            and not n
            and not a
            and not (term and unit and not ing)
            and not (alert and not ing)
        ):
            if ing or (ifood and pi > 0.19) or pi > 0.64:
                add(
                    0,
                    pi * 1.55
                    + ing * 0.95
                    + head_i * 0.22
                    + min(common, 3) * 0.092
                    + neigh_ing * 0.04
                    + c * 0.16
                    - 0.33 * pn,
                    ING.search(s) if ing else None,
                )
        if (
            table
            and not bad
            and not alert
            and not ing
            and not common
            and (n or (term and cluster >= 1) or pn > 0.64)
        ):
            add(
                1,
                pn * 1.65
                + 0.65 * n
                + 0.16 * head_n
                + 0.39 * term
                + 0.15 * unit
                + cluster * 0.095
                + c * 0.15
                - 0.35 * pi,
                NUT.search(s) if n else None,
            )
        if alert and not n and (a or not (ing and comma >= 2) or pa > 0.22):
            match = ALL.search(s) or WARN.search(s) or MAY.search(s)
            add(
                2,
                pa * 1.28
                + 1.1 * a
                + 0.28 * spec
                + 0.35 * c
                + 0.22 * bool(match and match.start() < 5)
                - 0.38 * ing,
                match,
            )
    result = []
    for j, pool in enumerate(pools):
        pool.sort(key=lambda z: -z[0])
        best = None
        if pool and pool[0][0] > [0.69, 1.05, 0.27][j]:
            best = pool[0][1]
        if best is None and j < 2:
            # A visual fallback must have local support or a distinctive peak.
            point = prior[j]
            x0, y0 = point["x"], point["y"]
            peak = (heat[j].max() - heat[j].mean()) / (heat[j].std() + 1e-4)
            supp = any(
                abs(np.mean(b, axis=0)[0] - x0) < 0.23
                and abs(np.mean(b, axis=0)[1] - y0) < 0.13
                and tok[10 + j]
                for tok, b, *_ in meta
            )
            sep = math.hypot(x0 - prior[1 - j]["x"], y0 - prior[1 - j]["y"])
            paired = 0.11 <= sep <= 0.42 and peak >= 2.35
            if supp or peak > 3.45 or paired:
                best = {**point, "origin": "visual"}
        if j == 1 and result[0] and best:
            p = result[0]
            if abs(best["x"] - p["x"]) < 0.034 and abs(best["y"] - p["y"]) < 0.018:
                if best["origin"] == "ocr" and p["origin"] == "visual":
                    result[0] = None
                else:
                    best = None
        result.append(best)
    return result
