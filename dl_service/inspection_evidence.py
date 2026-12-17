"""Evidence state is independent of model prediction and the original inspection result."""
import re
import unicodedata

LEGACY_EMPTY = "No violations recorded during routine inspection."
MISSING_TEXT = "[description unavailable]"
MISSING_NOTICE = "巡检描述缺失或仅含占位文字，无法自动定级。请核对原始记录并补充现场描述。"


def missing_description(text):
    raw = unicodedata.normalize("NFKC", str(text or "")).casefold()
    value = " ".join(raw.split()).strip(" .。!;,:")
    return (not re.search(r"[a-z0-9\u4e00-\u9fff]", value) or
            value in {LEGACY_EMPTY.casefold().rstrip("."), MISSING_TEXT, "unknown", "na", "n/a",
                      "none", "null", "nan", "无", "暂无", "未知", "无记录", "无描述", "待补充",
                      "未填写", "未提供", "缺失", "未记录", "描述缺失", "暂无记录", "暂无描述"})


def review_reason(text, confidence, floor, native_result=None):
    """One or more reasons, never a replacement label. Run only after scoring."""
    reasons = []
    if missing_description(text):
        reasons.append("MISSING_DESCRIPTION")
    if confidence is None or not floor <= confidence <= 1:
        reasons.append("LOW_CONFIDENCE")
    if native_result in {"Fail", "Pass w/ Conditions"}:
        reasons.append("SOURCE_FAIL" if native_result == "Fail" else "SOURCE_CONDITIONAL")
    return reasons
