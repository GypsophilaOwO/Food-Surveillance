import re

import cv2
import numpy as np

from .assets import MODELS, read


def scale(im, L):
    h, w = im.shape[:2]
    s = L / max(h, w)
    return cv2.resize(
        im,
        (max(8, round(w * s)), max(8, round(h * s))),
        interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR,
    )


def features(im):
    a = scale(im, 560)
    h, w = a.shape[:2]
    pix = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
    f = []
    for img in [pix, pix[h // 6 : h - h // 6, w // 6 : w - w // 6]]:
        g = img.astype("float32")
        f.extend(np.percentile(img, [5, 25, 50, 75, 90, 95, 98, 99.5]) / 255)
        f.extend(
            [
                g.std() / 100.0,
                (g <= 55).mean(),
                (g > 210).mean(),
                (g > 245).mean(),
                (g >= 253).mean(),
            ]
        )
        lo = cv2.GaussianBlur(g, (0, 0), 1.3)
        edge = cv2.magnitude(cv2.Sobel(g, -1, 1, 0), cv2.Sobel(g, -1, 0, 1))
        lap = np.abs(cv2.Laplacian(g, -1))
        diff = np.abs(g - lo)
        for ar in (lap, edge, diff):
            f.extend([ar.mean(), ar.std(), *np.percentile(ar, [90, 98, 99.8])])
        f.extend(
            [
                lap.mean() / (0.1 + edge.mean()),
                diff.mean() / (0.1 + edge.mean()),
                lap.std() / (1 + edge.std()),
            ]
        )
        win = cv2.blur(lap, (21, 21)) / (1 + cv2.blur(edge, (21, 21)))
        f.extend(np.percentile(win, [5, 30, 60, 90]))
    v = cv2.cvtColor(a, cv2.COLOR_BGR2HSV)[:, :, 1]
    f.extend([v.mean() / 255, (v <= 25).mean(), (v <= 8).mean()])
    gm = cv2.resize(pix, (84, 84), interpolation=cv2.INTER_AREA).astype(np.float32)
    sat = cv2.resize(v, (84, 84), interpolation=cv2.INTER_AREA).astype(np.float32)
    for th in [185, 215, 240]:
        hot = (gm > th) & (sat < 70)
        f.extend(
            [
                hot.mean(),
                hot.std(),
                np.max(np.mean(hot, axis=1)),
                np.max(np.mean(hot, axis=0)),
            ]
        )
        ring = gm - cv2.blur(gm, (31, 31))
        peak = np.maximum(ring, 0) * hot
        f.extend([np.max(peak), peak.mean(), np.mean(peak > 22)])
    for rad in [9, 21]:
        intensity = cv2.blur(gm, (rad, rad))
        local = cv2.blur(np.abs(gm - cv2.blur(gm, (5, 5))), (rad, rad))
        f.extend(
            [
                np.max(intensity),
                np.std(intensity),
                np.mean((intensity > 191) & (local < 3.5)),
                np.max(intensity - 1.5 * local),
            ]
        )
    return np.array(f, dtype=np.float32)


_model = None


def detect(im):
    global _model
    if _model is None:
        _model = read(MODELS / "capture.json")
    f = features(im)
    scores = {}
    flags = []
    for k, model in _model.items():
        vs = []
        for tree in model["trees"]:
            i = 0
            while tree["i"][i] >= 0:
                i = tree["l"][i] if f[tree["i"][i]] <= tree["t"][i] else tree["r"][i]
            vs.append(tree["v"][i])
        scores[k] = round(float(np.mean(vs)), 4)
        if scores[k] >= model["t"]:
            flags.append(k)
    if min(im.shape[:2]) < 370:
        flags.append("small")
    return dict(scores=scores, flags=flags)


def enhance(im, q):
    # Operates on the current pixels only. No generator or reconstruction.
    a = scale(im, min(1850, max(im.shape[:2])))
    if "dim" in q["flags"]:
        g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
        hi = max(65, float(np.percentile(g, 98)))
        table = (
            (np.minimum(1, np.arange(256) / hi) ** 0.92 * 235)
            .clip(0, 255)
            .astype(np.uint8)
        )
        a = cv2.LUT(a, table)
    if "glare" in q["flags"]:
        g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
        gray = cv2.resize(g, (100, 100), interpolation=cv2.INTER_AREA)
        surf = cv2.resize(cv2.GaussianBlur(gray, (0, 0), 6), (g.shape[1], g.shape[0]))
        a = cv2.cvtColor(
            cv2.divide(g, surf.clip(60, 255), scale=162), cv2.COLOR_GRAY2BGR
        )
    if "blur" in q["flags"] or "dim" in q["flags"]:
        a = cv2.bilateralFilter(a, 5, 13, 4)
        a = cv2.addWeighted(a, 2.4, cv2.GaussianBlur(a, (0, 0), 2), -1.4, 0)
    return a


def ocr(im, threshold=0.5):
    h, w = im.shape[:2]
    from ocr_analyzer import _PACKAGE_READER

    rr, _ = _PACKAGE_READER(im, box_thresh=threshold)
    a = []
    for pts, s, c in rr or []:
        if float(c) < 0.46:
            continue
        t = re.sub(r"\s", "", s)
        if not t:
            continue
        p = np.array(pts, dtype=float) / [w, h]
        a.append([p.clip(0, 1).round(5).tolist(), t, round(float(c), 4)])
    return a


def read_frame(im):
    h, w = im.shape[:2]
    rows = ocr(im)

    def quality(r):
        return sum(
            min(
                18,
                len(re.findall(r"[\u4e00-\u9fff]", t))
                + 0.25 * len(re.findall("[a-zA-Z]", t)),
            )
            * c
            * c
            for _, t, c in r
        )

    # Re-read sideways or text-poor inputs, choose the better reading independently of the reference.
    vertical = sum(
        1
        for p, t, c in rows
        if abs(p[2][1] - p[0][1]) * h > abs(p[2][0] - p[0][0]) * w * 1.3
    )
    if quality(rows) < 5 or vertical >= max(2, len(rows) * 0.27):
        alt = ocr(cv2.rotate(im, cv2.ROTATE_90_CLOCKWISE))
        if quality(alt) > quality(rows):
            for b in alt:
                b[0] = [[y, round(1.0 - x, 5)] for x, y in b[0]]
            rows = alt
    return rows


def detail(im):
    h, w = im.shape[:2]
    z = min(2.0, 1740 / max(h, w))
    im = cv2.resize(im, (round(w * z), round(h * z)), interpolation=cv2.INTER_CUBIC)
    lab = cv2.cvtColor(im, cv2.COLOR_BGR2LAB)
    lab[:, :, 0] = cv2.createCLAHE(2.3, (8, 8)).apply(lab[:, :, 0])
    im = cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)
    # Overlapping 1000-pixel tiles improve the small print; coordinates in the original frame.
    h, w = im.shape[:2]
    rows = []
    for top in sorted(set([0, max(0, h - 1024)])) if h > 1184 else [0]:
        for left in sorted(set([0, max(0, w - 1024)])) if w > 1184 else [0]:
            patch = im[
                top : top + 1024 if h > 1184 else h,
                left : left + 1024 if w > 1184 else w,
            ]
            for b, t, c in ocr(patch):
                if c < 0.61:
                    continue
                pts = (np.array(b) * [patch.shape[1], patch.shape[0]] + [left, top]) / [
                    w,
                    h,
                ]
                rows.append([pts.round(5).tolist(), t, c])
    return rows


def rescue(im, quality):
    if not set(quality["flags"]) & {"dim", "blur", "glare", "small"}:
        return []
    a = enhance(im, quality)
    if "blur" in quality["flags"]:
        # Regularized sharpening of low-frequency luma. Reject low confidence OCR downstream.
        g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
        g = cv2.copyMakeBorder(g, 12, 12, 12, 12, cv2.BORDER_REFLECT)
        h, w = g.shape
        fy = np.fft.fftfreq(h).astype("float32")[:, None]
        fx = np.fft.rfftfreq(w).astype("float32")[None, :]
        ker = np.exp(-2 * np.pi**2 * 1.65**2 * (fy**2 + fx**2))
        weight = ker * 1.018 / (ker**2 + 0.018)
        y = (
            np.fft.irfft2(np.fft.rfft2(g) * weight, s=g.shape)
            .clip(0, 255)
            .astype("uint8")[12:-12, 12:-12]
        )
        a = cv2.cvtColor(y, cv2.COLOR_GRAY2BGR)
    rows = read_frame(a)
    if len(rows) < 65 and (max(a.shape[:2]) <= 1200 or "blur" in quality["flags"]):
        # Re-read an enlarged frame using an independent local contrast view.
        b = scale(a, min(1536, max(1160, int(1.5 * max(a.shape[:2])))))
        rows += detail(b)
    return rows


def both(im):
    q = detect(im)
    return [read_frame(im), detail(im), rescue(im, q), q]


def adjust(q):
    # Calibrated on the previous development images only: dark noise suppresses blur scores.
    flags = list(q["flags"])
    s = q["scores"]
    if "dim" in flags and "blur" not in flags and s["blur"] >= 0.235:
        flags.append("blur")
    return dict(flags=flags, scores=s)


def boost(im, q):
    flags = adjust(q)["flags"]
    if "blur" in flags and "blur" not in q["flags"]:
        # One more OCR view when dim noise would hide blur.
        a = enhance(im, q)
        g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
        pad = 15
        g = cv2.copyMakeBorder(g, pad, pad, pad, pad, cv2.BORDER_REFLECT)
        h, w = g.shape
        fy = np.fft.fftfreq(h).astype("float32")[:, None]
        fx = np.fft.rfftfreq(w).astype("float32")[None, :]
        k = np.exp(-2 * np.pi**2 * 1.75**2 * (fy**2 + fx**2))
        y = (
            np.fft.irfft2(np.fft.rfft2(g) * k * 1.021 / (k * k + 0.021), s=g.shape)
            .clip(0, 255)
            .astype("uint8")[pad:-pad, pad:-pad]
        )
        return read_frame(cv2.cvtColor(y, cv2.COLOR_GRAY2BGR))
    return []


marker = re.compile(
    r"過敏|过敏|致敏|[過过致]敛|敏原|敏源|allerg|可能含|可能有.{0,10}製品|同一.{0,8}(?:线|設備|设备|廠|厂|線)|本[产品產].{0,5}含有.{0,13}(?:乳|大豆|小麦|麵|牛奶|豆类)|maycontain|contains(?:milk|soy|wheat|gluten|nuts)",
    re.I,
)


def aim(heat):
    ix = np.argmax(heat)
    y, x = divmod(int(ix), 28)
    return ((x + 0.5) / 28, (y + 0.5) / 28, float(heat.max()))


def inspect_area(im, p):
    x, y, val = aim(p)
    if val < 0.23:
        return []
    h, w = im.shape[:2]
    left = max(0, int((x - 0.36) * w))
    top = max(0, int((y - 0.13) * h))
    right = min(w, int((x + 0.36) * w))
    bottom = min(h, int((y + 0.13) * h))
    if right - left < 50 or bottom - top < 25:
        return []
    roi = im[top:bottom, left:right]
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    lo, hi = np.percentile(gray, [2, 98])
    if hi - lo < 10:
        return []
    z = np.clip((gray.astype("float32") - lo) * 220 / (hi - lo) + 16, 0, 255).astype(
        np.uint8
    )
    z = cv2.GaussianBlur(z, (3, 3), 0.57)
    z = cv2.addWeighted(z, 2.1, cv2.GaussianBlur(z, (0, 0), 2.65), -1.1, 0)
    z = scale(z, min(1300, max(z.shape[:2]) * 3))
    rows = ocr(cv2.cvtColor(z, cv2.COLOR_GRAY2BGR))
    seen = []
    for b, t, c in rows:
        if c < 0.62 or not marker.search(t):
            continue
        pts = (np.array(b) * [right - left, bottom - top] + [left, top]) / [w, h]
        seen.append([pts.round(5).tolist(), t, c])
    return seen


def reread(im, q, hint):
    x, y, v = aim(hint)
    if v < 0.34 or "blur" not in adjust(q)["flags"]:
        return []
    oh, ow = im.shape[:2]
    if max(oh, ow) > 2250:
        return []
    l, r = max(0, int(ow * (x - 0.40))), min(ow, int(ow * (x + 0.40)))
    t, b = max(0, int(oh * (y - 0.14))), min(oh, int(oh * (y + 0.14)))
    g = cv2.cvtColor(im[t:b, l:r], cv2.COLOR_BGR2GRAY)
    if min(g.shape) < 34:
        return []
    # Regularized local inverse with first-difference penalty. Dark/noisy and defocused images
    # need different penalties. Do not present recovered strings as transcripts.
    g = cv2.copyMakeBorder(g, 24, 24, 24, 24, cv2.BORDER_REFLECT).astype(np.float32)
    a, b0 = g.shape
    H, W = cv2.getOptimalDFTSize(a), cv2.getOptimalDFTSize(b0)
    freq = (
        np.fft.fftfreq(H).astype("float32")[:, None] ** 2
        + np.fft.rfftfreq(W).astype("float32")[None, :] ** 2
    )
    noisy = "dim" in q["flags"]
    k = np.exp(-2 * np.pi**2 * (2.05 if noisy else 1.8) ** 2 * freq)
    coeff = k / (k * k + freq * (0.34 if noisy else 0.004) + 1e-5)
    rev = np.fft.irfft2(np.fft.rfft2(g, s=(H, W)) * coeff, s=(H, W))[:a, :b0][
        24:-24, 24:-24
    ].astype("float32")
    local = rev - cv2.GaussianBlur(rev, (0, 0), 7)
    noise = np.sqrt(cv2.blur(local**2, (31, 31)) + 28)
    view = np.uint8(np.clip(137 + 58 * local / noise, 0, 255))
    view = scale(view, min(1500, max(view.shape) * 3))
    out = []
    for poly, text, conf in ocr(cv2.cvtColor(view, cv2.COLOR_GRAY2BGR)):
        if conf < 0.72 or not marker.search(text):
            continue
        pts = (np.asarray(poly) * [r - l, b - t] + [l, t]) / [ow, oh]
        out.append([pts.round(5).tolist(), text, conf])
    return out


def above_table(im, rows):
    # A long single-line declaration above a nutrition panel often falls on
    # the overlap between label tiles. Read this band from the original pixels.
    headings = [
        (c, np.mean(box, axis=0))
        for box, t, c in rows
        if c > 0.68 and re.match(r"^(?:营养成分|營養標示|nutritionfacts)", t, re.I)
    ]
    if not headings:
        return []
    _, (x, y) = max(headings, key=lambda p: p[0])
    h, w = im.shape[:2]
    top, bottom = max(0, int((y - 0.12) * h)), min(h, int((y + 0.035) * h))
    left, right = max(0, int((x - 0.38) * w)), min(w, int((x + 0.53) * w))
    if bottom - top < 50 or right - left < 150:
        return []
    roi = im[top:bottom, left:right]
    gray = cv2.cvtColor(scale(roi, 1152), cv2.COLOR_BGR2GRAY)
    flat = cv2.divide(gray, cv2.GaussianBlur(gray, (0, 0), 7), scale=205)
    out = []
    for poly, text, c in ocr(cv2.cvtColor(flat, cv2.COLOR_GRAY2BGR), threshold=0.32):
        if c < 0.66 or not marker.search(text):
            continue
        pts = (np.array(poly) * [right - left, bottom - top] + [left, top]) / [w, h]
        out.append([pts.round(5).tolist(), text, c])
    return out
