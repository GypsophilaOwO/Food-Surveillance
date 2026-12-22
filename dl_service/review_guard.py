"""Additional on-site review signals. No labels, scores of prior cases or identifiers."""
import re
import unicodedata

POLICY = "inspection-guard-v1"
BRANCH_FLOOR = .22  # same tail threshold as the original ensemble

# Read the original observation, not the translated feature string or the model's
# suggestion. These are prompts to verify evidence, never a finding of fact.
_TOPICS = {
    "TEMPERATURE": r"(?:冷藏|冷冻|热藏|保温|温控|冷链)(?:柜|库|车)?(?:的?温度)?(?:异常|超标|超温|失效|中断|不达标|不合格|过高|过低)"
                   r"|常温(?:存放|放置|暴露)超时|\b(?:hot tcs food item not held|cold tcs food item held above|"
                   r"improper (?:hot|cold) holding|temperature abuse)\b",
    "CONTAMINATION": r"交叉污染|生熟(?:食品|食物|食材)?(?:混放|混用|未分开|不分)|"
                     r"生(?:肉|食)[^,，。;；|]{0,12}(?:即食|熟食)[^,，。;；|]{0,8}混放|"
                     r"\b(?:cross[- ]contaminat(?:ed|ion)|food is adulterated)\b",
    "PESTS": r"活(?:鼠|蟑螂)|鼠粪|鼠迹|鼠患|虫害|"
             r"\b(?:live (?:roaches|rats|mice)|evidence of (?:rats|mice)|rodent droppings|filth flies)\b",
    "SANITATION": r"(?:餐具|刀具|砧板|案板|接触面)(?:清洗)?(?:未消毒|消毒不彻底|未清洗)|"
                  r"(?<!non-)\bfood contact surface not properly washed\b|\bno hand washing facility\b",
    "SOURCE": r"来源不明|无进货凭证|无检疫证明|\b(?:unapproved or unknown source|unapproved source)\b",
    "CHEMICAL": r"农药残留超标|\btoxic chemical improperly used\b",
    "PROHIBITED": r"非法添加|(?<!未)检出禁用物质|\bfood containing a prohibited substance\b",
}
_PATTERNS = {name: re.compile(pattern) for name, pattern in _TOPICS.items()}
_BOUNDARY = re.compile(r"[。！？!?;；|，,\n.]|但|然而|\b(?:but|however)\b")
_NEGATIVE = re.compile(r"未(?:见|发现|检出|发生|观察到)|没有|不存在|排除|防止|避免|预防|无(?:明显|任何)?$|"
                       r"无.{1,24}[、和与及]$|\b(?:no(?: evidence of)?|not|without|avoid|prevent)\b")


def topics(description):
    text = unicodedata.normalize("NFKC", description or "").casefold()
    found = set()
    for part in _BOUNDARY.split(text):
        for name, pattern in _PATTERNS.items():
            for match in pattern.finditer(part):
                if not _NEGATIVE.search(part[max(0, match.start()-60):match.start()].rstrip()) and not re.match(
                        r"\s*(?:已排除|未发现|未检出|未见|不存在|阴性|防治|防控|预防|检测合格|not observed|not detected)", part[match.end():]):
                    found.add(name)
                    break
    return sorted(found)


def assess(description, ft, tree, ensemble):
    """Input distributions are in ascending grade order, before any safety adjustment."""
    ft_high, tree_high = (round(float(branch[3]), 4) for branch in (ft, tree))
    cues = topics(description)
    facts = dict(policy=POLICY, ftHigh=ft_high, treeHigh=tree_high, floor=BRANCH_FLOOR, topics=cues)
    reasons = []
    if int(ensemble.argmax()) != 3:
        if ft.argmax() == tree.argmax() and max(ft_high, tree_high) >= BRANCH_FLOOR:
            reasons.append("BRANCH_HIGH_TAIL")
        if "PROHIBITED" in cues:
            reasons.append("RESTRICTED_EVIDENCE")
        elif len(cues) >= 2:
            reasons.append("COMPOUND_EVIDENCE")
    return facts, reasons
