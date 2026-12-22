"""Inspection-only second calibration. Never replace the original decision distribution."""
import re
import unicodedata

import numpy as np
from inspection_evidence import missing_description
from review_guard import assess as high_risk_signals

MARGIN_FLOOR = .15
CALIBRATION_ID = "stack-nyc-v1"


def scale(probabilities, temperature):
    p = np.asarray(probabilities, dtype=float)
    if (p.ndim not in (1, 2) or p.shape[-1] != 4 or not np.isfinite(p).all()
            or (p < 0).any() or (p > 1).any()
            or not np.allclose(p.sum(axis=-1), 1, atol=1e-5, rtol=0)
            or not .5 <= temperature <= 3):
        raise ValueError("Invalid calibration inputs")
    weights = p ** (1 / temperature)
    return weights / weights.sum(axis=-1, keepdims=True)


def evidence_quality(text):
    """Only an explicit gap is evidence of uncertainty. No inference of compliance."""
    value = unicodedata.normalize("NFKC", text or "").strip().casefold()
    if re.search(r"疑似|可能|好像|似乎|不确定|未确认|待核[查实验]|待确认|无法判断|无法确认|"
                 r"未(?:测量|核实|检查|检测)|未见记录|记录(?:缺失|不全|不完整)|"
                 r"\b(?:possibly|uncertain|unclear|pending verification|not (?:checked|verified|recorded))\b", value):
        return "UNCERTAIN"
    compact = re.sub(r"[\W_]+", "", value)
    if (len(compact) < 4 or not re.search(r"[a-z一-鿿]", compact)
            or re.fullmatch(r"(?:现场|卫生|情况|一切|基本|看起来|总体|检查|巡检)*"
                            r"(?:正常|良好|合格|尚可|没问题|无异常|无问题|有问题|未见异常|无明显异常|"
                            r"ok|normal|fine|allgood|test|测试|例行检查|日常巡检)", compact)):
        return "LIMITED"
    return "PRESENT"


def explain(result, observation, calibration, evidence, levels):
    """Attach bounded facts and additional deferral reasons. Keep every existing reason."""
    if not result.get("predictedLevel"):
        return result
    reasons = list(result.get("reviewReasons", []))
    food = calibration is None
    if food:
        quality = "LIMITED" if not evidence or any(missing_description(item) for item in evidence) else "PRESENT"
        if quality == "LIMITED":
            reasons.append("INCOMPLETE_RECIPE")
    else:
        quality = evidence_quality(evidence)
        if quality != "PRESENT":
            reasons.append("LIMITED_EVIDENCE" if quality == "LIMITED" else "UNCERTAIN_TEXT")
    if observation.get("truncated"):
        reasons.append("TRUNCATED_TEXT")
    ft, tree = observation.get("ft"), observation.get("tree")
    advice = dict(evidenceQuality=quality, truncated=observation.get("truncated"))
    for name, branch in (("ft", ft), ("tree", tree)):
        if branch is not None:
            advice[name + "Level"] = levels[int(branch.argmax())]
            advice[name + "Confidence"] = round(float(branch.max()), 4)
    if ft is None or tree is None or "truncated" not in observation:
        reasons.append("BRANCH_UNAVAILABLE")
    else:
        if advice["ftLevel"] != advice["treeLevel"]:
            reasons.append("MODEL_DISAGREEMENT")
        model = observation["ensemble"]
        top = int(model.argmax())
        margin = round(float(model[top] - np.partition(model, -2)[-2]), 4)
        served = [result["classProbabilities"][level] for level in levels]
        changed = not np.allclose(model, served, rtol=0, atol=.000051)
        advice.update(ensembleLevel=levels[top], ensembleConfidence=round(float(model[top]), 4),
                      margin=margin, marginFloor=MARGIN_FLOOR, adjusted=changed)
        if not food:
            advice["highRisk"], signals = high_risk_signals(evidence, ft, tree, model)
            reasons.extend(signals)
        if margin < MARGIN_FLOOR:
            reasons.append("CLOSE_GRADES")
        if food:
            # Each food bundle already fitted its own ensemble temperature. Recipe,
            # allergen and storage adjustments remain separate from that confidence.
            advice.update(calibrationId="food-ensemble-v1", temperature=observation["temperature"])
        elif changed:
            reasons.append("SAFETY_ADJUSTMENT")
        elif (calibration.get("id") == CALIBRATION_ID and calibration.get("modelVersion")
              and type(calibration.get("temperature")) in (int, float) and .5 <= calibration["temperature"] <= 3
              and result.get("modelVersion") == calibration["modelVersion"]):
            temperature = calibration["temperature"]
            calibrated = scale(model, temperature)
            advice.update(calibrationId=CALIBRATION_ID, temperature=temperature,
                          calibratedConfidence=round(float(calibrated[top]), 4))
        else:
            reasons.append("CALIBRATION_UNAVAILABLE")
    return {**result, "reviewAdvice": advice, "reviewReasons": list(dict.fromkeys(reasons)),
            "needsHumanReview": bool(result.get("needsHumanReview") or reasons)}
