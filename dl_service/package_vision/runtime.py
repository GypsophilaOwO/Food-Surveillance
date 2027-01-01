"""API boundary. Visual hypotheses never enter ingredient or health calculations."""

import io

import cv2
import numpy as np
from PIL import Image, ImageOps

from .assets import CL, verify_heads
from .capture import scale
from .encoder import TwoSignals
from .pipeline import Stable


def load():
    from ocr_analyzer import _PACKAGE_READER

    if _PACKAGE_READER is None:
        raise RuntimeError("Missing package OCR engine")
    verify_heads()
    model = Stable()
    model.net = TwoSignals()
    # Exercise all heads on the actual inference device at startup.
    tensors = model.net.extract([np.full((392, 392, 3), 128, dtype=np.uint8)])
    model.apply(
        *tensors,
        [[[], [], [], {"flags": [], "scores": {"glare": 0, "blur": 0}}, []]],
        [[]]
    )
    return model


def describe(output, has_recipe):
    new = output["new"]
    front = new["view"]["code"] == "front" and not has_recipe and not output.get("table_only")
    flags = output["quality"]["flags"]
    locations = output["locations"]
    markers = []

    def add(kind, p, source):
        if not p:
            return
        x, y = float(p["x"]), float(p["y"])
        if 0 <= x <= 1 and 0 <= y <= 1:
            markers.append(dict(kind=kind, x=round(x, 5), y=round(y, 5), source=source))

    for key, p in zip(("ingredients", "nutrition", "warning"), locations):
        # Front slogans and net weight breakdowns can resemble field headings.
        supported = key == "warning" or (key == "nutrition" and output.get("nutrition_panel"))
        if p and (not front or (supported and p["origin"] == "ocr")):
            add(key, p, p["origin"])
    if not locations[2] and not front:
        add("zoom", output.get("zoom"), "visual")
    # Keep the model index internal; it is not a probability of food safety.
    notes = {
        "blur": "擦净镜头，点按小字对焦，稳住手机再拍。",
        "dim": "移到明亮处，给包装侧面补光。",
        "glare": "关闭闪光灯，稍微转动包装避开亮斑。",
        "small": "照片较小，请靠近拍摄或选择原图。",
    }
    return dict(
        version="2.7.0",
        view="front" if front else "label",
        category=CL["food"][new["food"]["code"]] if front else None,
        review=bool(new["food"]["review"] or flags),
        markers=markers,
        guidance=[notes[k] for k in flags if k in notes],
    )


def analyze(model, contents, has_recipe):
    # Called only after the shared OCR decoder validated formats, size and pixel count.
    with Image.open(io.BytesIO(contents), formats=("JPEG", "PNG", "GIF")) as photo:
        im = cv2.cvtColor(
            np.asarray(ImageOps.exif_transpose(photo).convert("RGB")), cv2.COLOR_RGB2BGR
        )
    if max(im.shape[:2]) > 4096:
        im = scale(im, 4096)
    return describe(model.one(im), has_recipe)
