import re

import numpy as np
import torch

from . import fields, food
from .anchors import choose
from .assets import CL, MODELS
from .capture import above_table, adjust, aim, boost, both, inspect_area, reread
from .encoder import TwoSignals, predict
from .evidence import nutrition_panel, product_name, reconcile, warning
from .food import cues, decode


def hint(q, view, loc, c):
    reason = {
        "dim": "光线偏暗，移到明亮处，从侧面补光",
        "blur": "文字可能模糊，擦净镜头，点按文字对焦并稳住手机",
        "glare": "可能有反光，关闭闪光灯，轻转包装避开亮斑",
        "small": "照片较小，请靠近并使用原图",
    }
    notes = [reason[x] for x in q["flags"]]
    if view == "front":
        if c["review"]:
            notes.append("品类存疑，请拍全品名和包装正面，核对食品类别")
        notes.append("再拍背面标签，单独核对配料与致敏提示")
    else:
        miss = [n for n, p in zip(["配料表", "营养表", "致敏提示"], loc) if p is None]
        if miss:
            notes.append(
                "未定位到" + "、".join(miss) + "，请对准相应文字近拍并人工核对"
            )
        if not notes:
            notes.append("请核对标记位置和包装上的完整文字")
    return notes


class Engine:
    def __init__(self):
        old = MODELS
        self.old = torch.load(
            old / "packaging-v1.pt", weights_only=True, map_location="cpu"
        )["heads"]
        self.v3 = torch.load(
            MODELS / "vision-v3.pt", weights_only=True, map_location="cpu"
        )["heads"]["food"]
        self.v4 = torch.load(
            MODELS / "food-v4.pt", weights_only=True, map_location="cpu"
        )

    def score(self, x, pad, heat, inputs):
        base = [a + b for a, b, e, q, u in inputs]
        full = [a + b + e + u for a, b, e, q, u in inputs]
        f = torch.as_tensor(x)
        feat = [f[0], torch.as_tensor(pad)]
        v = predict(feat, self.old["view"])
        pack = predict(feat, self.old["pack"])
        oldfood = decode(self.v3, f, torch.as_tensor(np.stack([cues(a) for a in base])))
        newfood = food.infer(self.v4, x, full)
        out = []
        for i, (a, b, e, q, u) in enumerate(inputs):

            def pred(t, val):
                return dict(
                    code=list(CL[t])[int(val[i].argmax())],
                    score=round(float(val[i].max()), 5),
                )

            view = pred("view", v)
            q = adjust(q)
            pk = pred("pack", pack)
            loc = fields.locate4(full[i], heat[i])
            before = choose(base[i], heat[i])
            c = newfood[i]
            out.append(
                dict(
                    old=dict(view=view, food=pred("food", oldfood), pack=pk),
                    new=dict(view=view, food=c, pack=pk),
                    prior=before,
                    locations=loc,
                    quality=q,
                    guide=hint(q, view["code"], loc, c),
                    extra_lines=len(e) + len(u),
                )
            )
        return out


def pixel(h, p):
    if p is None:
        return 0.0
    y, x = int(p["y"] * 28), int(p["x"] * 28)
    return float(h[max(y - 1, 0) : y + 2, max(x - 1, 0) : x + 2].max())


def rank(h, v, j):
    # Combine independently learned spatial cues without treating a location as proof of its content.
    norm = np.clip((h[j] - h[j].mean()) / (h[j].std() + 0.0001), -2, 3)
    overlap = v[1 - j]
    r = 0.69 * v[j] + 0.094 * norm - 0.19 * overlap
    x, y, _ = aim(r)
    return dict(x=x, y=y, origin="visual")


def revise(p, heat, focus, rows, more):
    a = p["old"]["food"]
    c = p["new"]["food"]
    q = p["quality"]
    flags = q["flags"]
    if q["scores"]["glare"] >= 0.54 and "glare" not in flags:
        flags.append("glare")
    # Resolve low-evidence disagreements by retaining the prior choice as a tentative candidate.
    if a["code"] != c["code"]:
        keep = (
            c["review"]
            or c["support"] < 0.55
            or (a["score"] > 0.89 and c["score"] < 0.94)
        )
        if keep:
            c.update(
                code=a["code"],
                score=round(float(0.65 * a["score"] + 0.35 * (1 - c["score"])), 5),
                review=True,
            )
        c["disagree"] = True
    if "blur" in flags and "dim" in flags and c["support"] < 0.65:
        c["review"] = True
    points = p["locations"]
    old = p["prior"]
    for j in (0, 1):
        pt = points[j]
        b = old[j]
        new = rank(heat, focus, j)
        if pt and pt["origin"] == "ocr":
            # Text beats layout unless both maps point to an adjacent, different field.
            if (
                pixel(focus[1 - j], pt) > 0.62
                and pixel(focus[j], pt) < 0.09
                and pixel(focus[j], new) > 0.68
            ):
                points[j] = new
            continue
        if b and b["origin"] == "ocr" and pixel(focus[1 - j], b) < 0.58:
            points[j] = b
            continue
        # Blur can erase all readable words. Preserve the independent visual fallback.
        if focus[j].max() > 0.43 and pixel(focus[j], new) > 0.28:
            points[j] = new
        elif b and ("blur" in flags or pixel(focus[j], b) > 0.09):
            points[j] = b
        elif b and not pt and pixel(focus[1 - j], b) > 0.65:
            points[j] = None
    if (
        all(points[:2])
        and abs(points[0]["x"] - points[1]["x"]) < 0.03
        and abs(points[0]["y"] - points[1]["y"]) < 0.024
    ):
        weaker = 1 if points[0]["origin"] == "ocr" else 0
        alt = rank(heat, focus, weaker)
        points[weaker] = (
            alt
            if abs(alt["y"] - points[1 - weaker]["y"]) > 0.05
            or abs(alt["x"] - points[1 - weaker]["x"]) > 0.12
            else None
        )
    # Never infer an allergy warning from shape. A weak map may suggest where to zoom, not a hit.
    if points[2] is None and old[2]:
        points[2] = old[2]
    if more:
        candidate = fields.locate4(more, heat)[2]
        if candidate and (
            not points[2]
            or pixel(focus[2], candidate) > pixel(focus[2], points[2]) + 0.15
        ):
            points[2] = candidate
    p["zoom"] = None
    if points[2] is None and focus[2].max() > 0.54:
        x, y, _ = aim(focus[2])
        p["zoom"] = {"x": x, "y": y}
    p["guide"] = hint(q, p["new"]["view"]["code"], points, c)
    return p


HEADER = re.compile(
    r"^(?:配(?:料|科|斜)(?:表|成分)?|主要成[分份]|(?:內|内)容物|成[分份]|(?:主要)?原(?:材)?料|ingredients?)[:：]?|(?:配料表|原料表|原材料名|主要成分|(?:內|内)容物)[:：]",
    re.I,
)
CONFLICT = re.compile(
    r"营养|營養|[参參詳详请請]?[见見](?:成[分份]|配料)|每[份日]|[成份]含量|营养|配料[来來源]|过敏|過敏|致敏|敏感|净重|^成[份分]含量|^成[份分]说明"
)
EXPLICIT = re.compile(
    r"過敏原|过敏原|过敏信息|過敏資訊|致敏物|致敏原|致敏信息|allergen|敏感物|含有[麩麸]質|生[产產][线線].{0,7}(?:加工|處理)|本[生產产].{0,6}(?:共用|同時|同时)加工",
    re.I,
)


def evidence(rows, refine):
    ing = []
    alert = []
    for box, s, c in rows:
        if c < 0.62 or len(s) < 2:
            continue
        match = HEADER.search(s)
        if match and not CONFLICT.search(s) and not re.match(r"成[份分][^:：]", s):
            kind = 0
        else:
            match = EXPLICIT.search(s)
            if not match:
                continue
            kind = 2
        b = np.asarray(box)
        xy = b.mean(0)
        v = (b[1] + b[2] - b[3] - b[0]) * 0.5
        if len(s) > 14 and abs(v[0]) > abs(v[1]):
            xy += v * (
                np.clip((match.start() + match.end()) * 0.5 / len(s), 0.23, 0.77) - 0.5
            )
        p = dict(
            x=round(float(xy[0]), 5), y=round(float(xy[1]), 5), origin="ocr", box=box
        )
        value = (
            c
            + 0.3 * pixel(refine[kind], p)
            + 0.10 * bool(re.search("[、，,：:]", s))
            + 0.06 * bool(len(s) > 4)
        )
        (ing if kind == 0 else alert).append((value, p))
    return [max(a, key=lambda t: t[0])[1] if a else None for a in [ing, alert]]


def decision(o, raw, hm, vis, refine, rows, extra):
    prior = o["old"]["food"]
    c = o["new"]["food"]
    q = o["quality"]
    pts = o["locations"]
    # A nutrition close-up can be visually similar to a text-heavy front.
    # Keep the category for a real product title printed alongside the table.
    if o["new"]["view"]["code"] == "front" and nutrition_panel(rows + extra):
        o["nutrition_panel"] = True
        o["table_only"] = not product_name(rows)
    c.update(reconcile(prior, raw, rows, q["flags"]))
    agree = not c["disagree"]
    mix = 0.43 * vis + 0.57 * refine
    ih, ah = evidence(rows + extra, mix)
    if ih is not None and (
        not pts[0]
        or pts[0]["origin"] == "visual"
        or (
            pixel(mix[0], ih) > pixel(mix[0], pts[0]) + 0.19
            and pixel(mix[1], ih) < 0.39
        )
    ):
        pts[0] = ih
    if ah and not pts[2]:
        pts[2] = ah
        o["zoom"] = None
    if (not pts[0] or pts[0]["origin"] == "visual") and mix[0].max() > 0.34:
        new = rank(hm, mix, 0)
        if pixel(mix[0], new) > 0.28 and (
            not pts[1]
            or abs(pts[1]["x"] - new["x"]) > 0.05
            or abs(pts[1]["y"] - new["y"]) > 0.04
        ):
            pts[0] = new
    pts[2] = warning(rows + extra, pts[2])
    if not pts[2] and mix[2].max() >= 0.48:
        x, y, _ = aim(mix[2])
        o["zoom"] = dict(x=x, y=y)
    if pts[2] is not None:
        o["zoom"] = None
    for j, p in enumerate(pts):
        if p:
            p["confirm"] = (
                p["origin"] != "ocr"
                or bool(set(q["flags"]) & {"blur", "dim", "glare"})
                or pixel(mix[j], p) < 0.28
            )
    o["guide"] = hint(q, o["new"]["view"]["code"], pts, c)
    if o["new"]["view"]["code"] == "label":
        if any(t and t["origin"] == "visual" for t in pts):
            o["guide"].append("视觉候选仅指向可能的区域，请放大核对原文")
        if o["zoom"]:
            o["guide"].append("虚线圈仅为建议放大的位置，未确认致敏提示")
    elif not agree:
        o["guide"].insert(0, "两种识别结果不一致，请以包装品名为准")
    return o


class Stable:
    def __init__(self):
        self.initial = Engine()
        self.net = None

    def apply(self, x, pad, h, focus, dense, jobs, crops):
        pred = self.initial.score(x, pad, h, jobs)
        out = []
        for i, p in enumerate(pred):
            raw = p["new"]["food"].copy()
            q = revise(p, h[i], focus[i], jobs[i], crops[i])
            a, b, e, _, u = jobs[i]
            out.append(
                decision(q, raw, h[i], focus[i], dense[i], a + b + e + u, crops[i])
            )
        return out

    def one(self, im):
        if self.net is None:
            self.net = TwoSignals()
        frames = both(im)
        frames.append(boost(im, frames[-1]))
        tensors = self.net.extract([im])
        alert = tensors[3][0][2]
        extra = inspect_area(im, alert) + reread(im, frames[3], alert)
        extra += above_table(im, frames[0] + frames[1] + frames[2] + frames[-1])
        return self.apply(*tensors, [frames], [extra])[0]
