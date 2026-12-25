"""Optional local Chinese correction of low inspection grades.

The training target is priority among low predictions, a proxy for a missed
escalation. We cannot infer a four-level gold standard from inspection notices.
A supported correction always keeps the original grade for human review.
"""
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import re

import numpy as np
from scipy.sparse import hstack
from scipy.special import expit
from sklearn.feature_extraction.text import HashingVectorizer

from calibration import predict_conformal_decision
from inspection_chinese import direct_evidence
from inspection_context import assess
from inspection_native import normalize

VERSION = "cn-boundary-v1"
POLICY = "cn-exposure-v1"
LEVELS = ("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD")
TOPICS = ("DATE", "CONTACT", "SEPARATION", "SPOILAGE", "PESTS", "HYGIENE", "REUSE")
_CODES = {"CN_EXPIRED_FOOD": "DATE", "CN_RAW_READY": "SEPARATION", "CN_TABLEWARE": "HYGIENE",
          "CN_CONTACT": "CONTACT", "CN_SPOILAGE": "SPOILAGE", "CN_MATERIAL": "REUSE",
          "CN_EXPOSURE": "CONTACT"}
# Split contrasts first. A negated or corrected condition must not be carried
# into a new, explicitly observed event.
_BREAK = re.compile(r"[。!?！？;\n]|(?:但(?:是)?|然而|不过|复查时|复查发现|却又)|(?=仍(?:然)?发现)|,(?=(?:另有|另查见|另发现|发现|查见|看到))")
_DENIED = re.compile(
    r"未(?:曾)?(?:见|发现|检出|查见|查出|出现|存在|观察到)|没(?:有)?发现|不存在|并非|并未|"
    r"不得|禁止|防止|避免|严禁|杜绝|严防|假设|举例|如果|是否|培训|疑似|可能|要求|应当|"
    r"未证实|待核|不能确定|未确认|未能确认|未查实|不排除|已排除|未再|没有(?:任何)?(?:发现|出现)|"
    r"(?:上次|原先|此前|曾经|过去|历史上|之前|曾有|曾发现|上一轮|历史问题)"
)
_RESOLVED = re.compile(
    r"已(?:经|全部|立即|当场|被|予以|及时|单独|集中|按要求|完成|妥善){0,4}"
    r"(?:销毁|废弃|处置|退回|退货|封存|隔离|下架|丢弃|整改|改正|纠正|清除|移除|更换|清理|消除|分开|分区|修复|重新消毒)|"
    r"集中销毁|整改完毕|整改完成|复查合格|未(?:投入|用于|使用|加工|售出)|"
    r"尚未(?:加工|使用|销售)|未再使用|未流入|停止使用|退货区|待销毁|封存区|隔离区|专柜存放待退|"
    r"(?:当场|现场|立即|全部)(?:予以|进行|集中)?(?:销毁|封存|下架|清理|隔离|退货)"
)
_NO_MATERIAL = re.compile(r"未使用|不使用|没有使用|没有用|无非食品级|未接触|未装|未存放|不装|非食品级.{0,10}仅用于|均为食品级|不含|不再|非食品级.{0,8}(?:未|不)(?:再)?(?:使用|盛装|装盛|接触)")
_CONTAINER = re.compile(
    r"(?:食材|原料|食物|食品|调料|熟食|调味料).{0,21}(?:非食品级|不是食品级|非食用级|非食品用|工业用塑料)|"
    r"(?:非食品级|不是食品级|非食用级|非食品用|工业用塑料).{0,20}(?:盛装|存放|贮存|装有|装着|放着|装|接触).{0,6}(?:食物|食品|食材|调料|原料|熟食|凉菜)"
)
_PEST = re.compile(r"(?:出现|存在|有|可见|发现|看到|见到|查见|仍见|爬有|查出|检出).{0,7}?(?:鼠患|鼠粪|老鼠|活体?蟑螂|活鼠|活虫)|"
                   r"(?:老鼠|蟑螂|活虫|苍蝇)(?:正在|在[^,。]{1,10}|从.{1,5})?(?:爬行|爬过|活动|出没|爬到|爬上|叮爬)")
_NEG_PEST = re.compile(r"无(?:明显|任何)?(?:鼠|虫|活|老鼠|蟑)|没有|未有|不见|无(?:活体)?蟑螂|未出现|未发现|没有发现|无.{0,4}鼠患|无.{0,4}爬行|监测记录|防治记录")
_DECAY = re.compile(r"(?:食物|食品|食材|原料|肉类|蔬菜|水果|面粉|肉馅|土豆|调料|面包|熟食|肉制品).{0,13}(?:腐败|发霉|霉变|腐烂|长霉|变质|有霉斑)")
_NEG_DECAY = re.compile(r"未变质|未发霉|未霉变|没有|无.{0,3}(?:腐|霉|发霉|变质)|防腐|包装.{0,5}(?:霉|变质)")
_NEG_DATE = re.compile(r"(?:未|没有|不|无|即将|临近|尚未)(?:超过|过期|超期)|无过期|无超期|未过保质期|"
                       r"未使用过期|过期食品台账|过期食品记录|未超过保质期")
_FOOD_EXPIRY = re.compile(
    r"(?:肉制品|酱料|食用油|调味料|香辛料|香料|米醋|酱油|鸡粉|鲜露|豆筋|粉皮|面皮|"
    r"味精|香肠|奶酪|奶油|黄油|面包|饮料|小苏打|罐头|面粉|豆腐|淀粉)"
    r"[^,]{0,9},?(?:都|均|也|已|已经|均已)?(?:超过了?保质期|过了保质期|已过保质期|过期)"
)
_OTHER_ITEM = re.compile(r"临期|将过期|快过期|过期管理|(?:证|台账|标签|灭火器).{0,6}过期")
_VECT = HashingVectorizer(analyzer="char", ngram_range=(1, 3), n_features=4096,
                          alternate_sign=True, lowercase=False)
SIZE = _VECT.n_features + len(TOPICS) + 5


def observations(text):
    """Return bounded current observations. Ambiguity can still go to review."""
    active = set()
    sentences = [s for s in _BREAK.split(normalize(text).replace(" ", "")) if s]
    for idx, sentence in enumerate(sentences):
        if _DENIED.search(sentence) or _RESOLVED.search(sentence):
            continue
        # A correction may be recorded after a full stop. Defer ambiguous
        # cross-sentence links, still evaluating later new observations.
        if idx + 1 < len(sentences) and _RESOLVED.search(sentences[idx + 1]):
            continue
        codes = {_CODES[t] for t in direct_evidence(sentence) if t in _CODES}
        if _NEG_DATE.search(sentence) or _OTHER_ITEM.search(sentence):
            codes.discard("DATE")
        elif _FOOD_EXPIRY.search(sentence):
            codes.add("DATE")
        if _NO_MATERIAL.search(sentence):
            codes.difference_update(("CONTACT", "REUSE"))
        elif _CONTAINER.search(sentence):
            codes.add("CONTACT")
        if _PEST.search(sentence) and not _NEG_PEST.search(sentence):
            codes.add("PESTS")
        if _NEG_DECAY.search(sentence):
            codes.discard("SPOILAGE")
        elif _DECAY.search(sentence):
            codes.add("SPOILAGE")
        active.update(codes)
    return sorted(active)


def design(examples):
    # Only text and prior scores. No grade labels, business triage, identity,
    # publication source or inspection result are input features.
    extra = []
    texts = []
    for text, probs, tags in examples:
        texts.append(normalize(text))
        extra.append([float(k in tags) for k in TOPICS] +
                     [float(bool(tags)), *[float(probs[k]) for k in LEVELS]])
    return hstack([_VECT.transform(texts), np.asarray(extra)], format="csr")


def context_hint(text, tags):
    """Describe language in the note, never infer that a problem is closed."""
    text = normalize(text).replace(" ", "")
    if _RESOLVED.search(text):
        return "MIXED" if tags else "DISPOSITION"
    if re.search(r"未(?:发现|见|检出|出现|查见)|没有发现|不存在|已排除|未再", text) or _NEG_DATE.search(text):
        return "MIXED" if tags else "NEGATION"
    return None


@dataclass(frozen=True)
class Boundary:
    weights: np.ndarray
    bias: float
    slope: float
    offset: float
    digest: str

    def support(self, text, probs, tags):
        m = design([(text, probs, tags)])
        logit = (m @ self.weights)[0] + self.bias
        return round(float(expit(self.slope * logit + self.offset)), 6)


def configured_boundary(native):
    path, pin = os.getenv("FS_CN_BOUNDARY"), os.getenv("FS_CN_BOUNDARY_SHA256")
    if not path and not pin:
        return None
    if not path or not pin or native is None:
        raise ValueError("Chinese boundary requires pinned weights and the native evidence model")
    blob = Path(path).read_bytes()
    if sha256(blob).hexdigest() != pin:
        raise ValueError("Chinese boundary digest mismatch")
    with np.load(BytesIO(blob), allow_pickle=False) as a:
        if (str(a["version"].item()) != VERSION or str(a["native"].item()) != native.digest
                or str(a["topics"].item()) != ",".join(TOPICS)):
            raise ValueError("Incompatible Chinese model bundle")
        w, params = a["weights"], a["params"]
    if (w.shape != (SIZE,) or params.shape != (3,) or not params[1] > 0
            or any(t.dtype.kind != "f" or not np.isfinite(t).all() or np.abs(t).max() > 100 for t in (w, params))):
        raise ValueError("Invalid Chinese boundary parameters")
    w.flags.writeable = False
    return Boundary(w, *map(float, params), pin)


def correct(result, description, boundary):
    """Learned residual on low grades only, preserving every existing alert."""
    advice = result.get("reviewAdvice") or {}
    native = advice.get("chinese")
    if boundary is None or not native:
        return result
    scoped = assess(description, observations)
    if advice["truncated"] or advice["evidenceQuality"] != "PRESENT":
        # No claim about current exposure from incomplete or ambiguous text.
        if scoped:
            scoped = {"unresolved": sorted(set().union(*scoped.values()))}
    elif "TEXT_REVIEW" in result["reviewReasons"] and scoped.get("active"):
        scoped["unresolved"] = sorted(set(scoped.get("unresolved", []) + scoped.pop("active")))
    tags = scoped.get("active", [])
    hint = context_hint(description, tags)
    if scoped or hint:
        native = dict(native)
        if scoped:
            native["exposure"] = {"policy": POLICY, **scoped}
            if tags and len(scoped) > 1:
                hint = "MIXED"
        if hint:
            native["context"] = hint
        advice = {**advice, "chinese": native}
        result = {**result, "reviewAdvice": advice}
        # Never turn a model alert into clearance. Unverified disposal and
        # uncertainty about the destination of recovered food require review.
        if (tags or scoped.get("contained") or scoped.get("unresolved")
                or (scoped and result["predictedLevel"] not in LEVELS[:2])):
            reasons = list(dict.fromkeys([*result["reviewReasons"], "CN_EXPOSURE_REVIEW"]))
            result.update(reviewReasons=reasons, needsHumanReview=True)
    if (not tags or native["originalChinese"] or advice["adjusted"]
            or advice["truncated"] or advice["evidenceQuality"] != "PRESENT"
            or result["predictedLevel"] not in LEVELS[:2] or "TEXT_REVIEW" in result["reviewReasons"]
            or native["problem"] < .80 or native["priority"] < .35):
        return result
    probs = result["classProbabilities"]
    # Keep the training vocabulary frozen. The fact shown to the reviewer
    # distinguishes substitution from actual reuse.
    features = ["REUSE" if t == "MATERIAL" else t for t in tags]
    q = boundary.support(description, probs, features)
    if q < .5:
        return result
    # Equal-weight pool of the base and the residual expert. Only the latter
    # moves supported low mass to medium. Its weak-label estimate must not be
    # used as the confidence of a four-class model.
    p = np.asarray([probs[k] for k in LEVELS], dtype=float)
    p /= p.sum()
    # For strong support with a second, explicit observation use a full
    # residual vote. Never move more than half the low mass. No high vote
    # is created and ties keep the old grade.
    weight = 1.0 if q >= .90 else q
    delta = p[:2] * (weight / 2)
    p[:2] -= delta
    p[2] += delta.sum()
    if round(float(p[2]), 4) <= round(float(p[:2].max()), 4):
        return result
    thresholds = result["reviewThresholds"]
    cp = predict_conformal_decision(p, list(LEVELS), q_hat_per_class=[thresholds[k] for k in LEVELS],
                                    entropy_threshold=thresholds["entropy"])
    choices = list(dict.fromkeys([LEVELS[2], *cp["predictionSet"], *result["predictionSet"],
                                  result["predictedLevel"]]))
    reasons = list(dict.fromkeys(result["reviewReasons"] + cp["reviewReasons"] +
                                 ["CN_GRADE_CORRECTION", "MULTIPLE_GRADES"]))
    # The historical calibration applies to the unmodified model only.
    info = {k: v for k, v in advice.items() if k not in ("temperature", "calibrationId", "calibratedConfidence")}
    info.update(adjusted=True, chinese={**native, "correction": dict(
        version=VERSION, digest=boundary.digest, support=q, topics=tags)})
    score = result["riskScore"] + .70 * float(delta @ [54., 30.])
    return {**result, "reviewAdvice": info, "predictedLevel": LEVELS[2],
            "levelDescription": "中文现场证据与初判有分歧，暂列中风险，须人工核实。",
            "classProbabilities": {k: round(float(v), 4) for k, v in zip(LEVELS, p)},
            "confidence": round(float(p[2]), 4), "riskScore": round(min(100., score), 1),
            "criticalProbability": round(max(result["criticalProbability"], float(.7*p[2] + p[3])), 4),
            "uncertaintyEntropy": cp["uncertaintyEntropy"], "predictionSet": choices,
            "modelArchitecture": result["modelArchitecture"] + " + " + VERSION + " + " + POLICY,
            "needsHumanReview": True, "reviewReasons": reasons}
