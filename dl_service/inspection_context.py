"""Scope inspection observations to the item and its latest explicit state.

Only the pinned Chinese review path uses these cues. They never certify that an
incident is closed, erase a model warning, or change stored inspection text.
"""
import re

from inspection_native import normalize

_SPLIT = re.compile(r"[,;。!?|]|(?:但是?|然而|不过|却|而(?=另))|(?=复查(?:时|中|发现|未|仍)|再次检查|另(?:有|见|发现|查见))")
_OLD = re.compile(r"上次|原先|此前|曾经?|过去|历史|之前|上一轮|首次检查|整改前")
_DENY = re.compile(r"未(?:曾)?(?:见|发现|检出|查见|查出|出现|存在|观察到)|没(?:有)?发现|不存在|并非|并未(?!分开|分区|隔开|整改|消毒)|"
                   r"未再|没有出现|已排除|不再|从未|未使用|未用于|未接触|未装|没有使用|"
                   r"(?:没有|无|未|不)(?:任何|明显|再)?(?:过期|超过|超期|变质|腐败|发霉|混放|鼠|活鼠|蟑螂|老鼠|活虫|生熟.{0,6}混放)")
_UNKNOWN = re.compile(r"疑似|是否|未能?确认|未证实|待核|不排除|可能|无法|尚不清楚|去向不明|无法确认|"
                      r"并非没有|不能确定|未查实|未(?:能)?(?:见|发现)(?:已|完成)?整改|声称|自称|"
                      r"未(?:见|发现)(?:未使用|没有使用|生熟.{0,6}(?:分开|分区|隔开))|"
                      r"(?:未见|未发现|没有|无)(?:餐具|餐饮具)?(?:清洗)?消毒(?:设施|记录|设备)")
_PREVENT = re.compile(r"禁止|不得|防止|避免|严禁|杜绝|严防|假设|举例|如果|培训|应当|要求不得")
_CLOSED = re.compile(
    r"已(?:经|全部|立即|当场|被|予以|及时|单独|集中|按要求|完成|妥善){0,4}"
    r"(?:销毁|废弃|处置|退回|退货|封存|隔离|下架|丢弃|整改|改正|纠正|清除|移除|更换|清理|消除|分开|分区|修复|重新消毒|停用)|"
    r"集中销毁|整改完毕|整改完成|整改后(?:分开|分区)存放|复查合格|停止使用|(?:当场|并立即)(?:予以)?(?:销毁|下架|清理|隔离)|现场下架")
_GENERIC_FIX = re.compile(r"^(?:现|目前|均|已|已经|全部|当场|立即)*(?:整改|改正|纠正)(?:完成|完毕)?$")
_PENDING = re.compile(r"^(?:复查时?|实际|仍然?|却|还|尚)?未(?:能|完全|全部|完成|按要求)?(?:清理|封存|整改|销毁|隔离|下架|分开|改正)")
_INCOMPLETE = re.compile(r"待(?:销毁|处理|退货|整改)|尚未|还未|未(?:能|完全|全部|完成|及时|按要求)?(?:清理|封存|整改|销毁|隔离|下架)|"
                         r"(?<!按)要求|责令|部分(?:已|封存|整改|退回|销毁|下架|处理)|计划|拟(?:封存|下架|整改)|整改中|整改不到位")
_CONTINUES = re.compile(r"仍|依旧|继续|再次发现|又发现|尚有|还有|还在使用|正在使用|正在销售|未整改|整改不到位")
_RESUME = re.compile(r"(?:仍|又|继续|再次)(?:在|将|把)?(?:使用|用|销售|加工|取出)(?:该批|此批|上述|其|该|这些)")
_MENTION = {
    "DATE": re.compile(r"过期|超过了?保质期|过了?保质期|超期"),
    "PESTS": re.compile(r"活体?蟑螂|活鼠|活虫|鼠粪|鼠患|老鼠|蟑螂"),
    "SEPARATION": re.compile(r"(?:未见|未发现|无|没有)混放|及混放|生熟|生肉.{0,8}熟肉"),
    "SPOILAGE": re.compile(r"发霉|霉变|霉斑|腐败|腐烂|变质|长霉"),
    "CONTACT": re.compile(r"非食品级|非食用级|非食品用|工业用塑料"),
    "HYGIENE": re.compile(r"餐具|碗筷|餐饮具|餐碗"),
}
_SEPARATION = re.compile(r"生(?:、|和|与)?熟.{0,10}(?:没(?:有)?|未|不)(?:按要求|有效)?(?:分开|隔开|区分|分区)|"
                         r"(?:没(?:有)?|未|不)(?:按要求|有效|做到|实行)?生熟分开|"
                         r"生(?:、|和|与)?熟(?:食品|食材|肉类|原料|食物|制品)?(?:仍|还|继续)?(?:放?在一起|混放)|"
                         r"生肉.{0,7}熟肉.{0,8}(?:共用|同一)(?:块|把)?(?:刀|砧板|菜板)")
_DIRTY = re.compile(r"(?:(?:未经?|没有)(?:过|进行|按要求)?(?:清洗)?消毒|消毒未落实).{0,10}(?:使用|供客|上桌)")
_NOT_DATE = re.compile(r"证|标签|台账|灭火器|记录|即将|快过期|临期|将过期")
_FOOD = re.compile(r"食材|食品|酱油|酸奶|牛奶|奶油|原料|调料|调味|食用油|酱料|熟食|面粉|肉类")
_PEST = re.compile(r"(?:发现|见|仍有|有|出现).{0,6}(?:活体?蟑螂|鼠粪|活鼠|鼠患|老鼠)")
_UNUSED = re.compile(r"(?:未|没有|不)(?:再|曾)?(?:使用|用于|售出|出售|加工|投入使用|销售|流入|供餐)")
# Link only customer leftovers / returned food to an actual food destination.
# A recycling ledger, "reusable" utensils and ordinary filtration have no origin.
_SOURCE = re.compile(
    r"(?:(?:顾客|客人|食客|消费者)(?:已经?|曾)?(?:吃(?:完)?火锅(?:用过|后)|用餐后(?:剩下|剩余)?|"
    r"吃剩|剩下|吃过|用过|用完|退回|使用过|食用过)(?:后剩余)?|"
    r"回收(?:来)?|吃剩|餐后剩余|废弃)(?:的)?(?:火锅|食用|餐饮废|餐饮|废|红汤|剩余)?"
    r"(?:油脂|红油|油汤|锅底|汤底|汤汁|底料|剩菜|饭菜|菜品|食物|食品|卤水|油(?!桶|烟|污|回收记录))")
_USE = re.compile(
    r"(?:再利用|重新|再次|二次|继续|用于|用来|作为原料)(?:用于|来|进行)?(?:加工|制作|生产)(?:食品|食物|菜品|餐食|锅底)|"
    r"(?:作为|用作|当作|用于)(?:食品原料|食品加工|餐饮加工|原料$)|"
    r"(?:重新|继续|重复|再次|又|再|二次|回锅)(?:作为|用于|用来|加热后|供|给|提供给|端给|直接){0,3}"
    r"(?:供餐|上桌|销售|出售|售卖|食用|入菜|烹饪|烹调|供应|炒菜|制作|锅底|火锅|顾客|客人|食客)|"
    r"(?:用于|用作|制成|作为|做|加入|掺入|兑入|加进|加到)(?:新的?|客人点的)?(?:锅底|汤底|烹饪|炒菜|火锅|菜品|食品|新锅)|"
    r"(?:供|给|卖给|端给|提供给)(?:其他|下一位)?(?:顾客|客人|食客)(?:食用|吃|$)|"
    r"(?:销售|出售|售卖|供餐|上桌|制售)|(?:锅底|汤底)给顾客食用")
_DISPOSE = re.compile(r"清运|回收(?:公司|企业)|废油处理|处理单位|机构处理|废弃油脂回收|无害化|垃圾桶|废油桶|"
                      r"制皂|制作肥皂|生物柴油|饲料厂|销毁|已(?:单独)?封存")
_WASTE_SALE = re.compile(r"(?:出售|售卖|销售|卖|转让)给.{0,10}(?:废油|回收|处理|工业|制皂)")
_COOK = re.compile(r"^(?:进行|来)?(?:烹饪|炒菜|做菜|烹调|制作锅底|熬制锅底)")
_NO_USE = re.compile(r"(?:没有|不|未|并非|不可|禁止|严禁|杜绝|避免|防止|不得|未发现|未见|是否|严防|不能|不再).{0,15}$")
_OTHER = re.compile(r"(?:新购|另购|新鲜|新买|全新|新开封|合格)(?:的)?(?:油|食材|食用油|原料|菜品)|(?:另一批|另外|别的|另有)")
_ORIGIN_RECORD = re.compile(r"^(?:回收)?(?:台账|记录|凭证|单据|协议|制度|合同)")
_CARRY = re.compile(r"^(?:该|上述|这批|这些|其|全部|均|现|已|当场|立即|复查|进行|未|尚未|仍|要求|责令|整改|后经|没有|并|待|计划|拟)")
_RETURN = re.compile(r"^(?:复查(?:时|后)?(?:发现)?|整改后)?(?:另一部分|其余部分|剩余部分|其余的?|另一半|部分|实际|仍|又|继续|再次|重新|该批|这批|将其|取出)")


def _return_to_food(tail):
    """A later part of the same batch can return to food despite a disposal claim."""
    parts = re.split(r"但是?|然而|却|而是|[,。](?=(?:另一部分|其余|剩余部分|另一半|部分仍|复查|整改后))", tail)
    for part in parts[1:]:
        if not _RETURN.match(part) or _SOURCE.search(part) or _UNKNOWN.search(part):
            continue
        use = _USE.search(part)
        if use and not (_DISPOSE.search(part) or _NO_USE.search(part[:use.start()]) or _PREVENT.search(part)):
            return True
    return False


def _reuse(text):
    """Track a short chain. Disposal or a new subject ends the link."""
    states = set()
    for match in _SOURCE.finditer(text):
        before = re.split(r"[,;。!?]|但是?|然而|却", text[:match.start()])[-1]
        tail = text[match.end():match.end()+90]
        if _ORIGIN_RECORD.match(tail) or before.endswith("可") or _PREVENT.search(before):
            continue
        # A second sentence must explicitly refer back, not merely describe
        # selling food elsewhere. Do not cross paragraphs or new subjects.
        tail = re.split(r"[;|!?]|。(?!(?:该桶|该批|上述|再将|过滤|沉淀|随后将|这些|复查|整改后))", tail)[0]
        tail = _OTHER.split(tail, maxsplit=1)[0]
        tail = re.split(r",(?=(?:餐厅|门店|该店|本店|店内|餐馆)(?:仍|照常|正常|继续))", tail)[0]
        if _return_to_food(tail):
            states.add("active")
        tail = re.split(r"但是?|然而|却|而是", tail, maxsplit=1)[0]
        if _UNKNOWN.search(before + tail) or _OLD.search(before) or _PREVENT.search(tail):
            states.add("unresolved")
        elif (_DENY.search(before) or _NO_USE.search(before)) and not before.endswith("未对"):
            states.add("denied")
        else:
            use = _USE.search(tail)
            waste = _DISPOSE.search(tail)
            if waste and (not use or waste.start() <= use.start() or _WASTE_SALE.search(tail)):
                states.add("unresolved" if _INCOMPLETE.search(tail[:waste.start()]) or
                           _NO_USE.search(tail[:waste.start()]) else "contained")
            elif _COOK.match(tail) and re.search(r"(?:用|使用|将|拿|把)$", before):
                states.add("active")
            elif use and not _NO_USE.search(tail[:use.start()]):
                states.add("active")
            elif _UNUSED.search(tail) or use:
                states.add("denied")
            else:
                states.add("unresolved")
    return states


def assess(description, extract):
    """Return topic sets by state, retaining separate objects of the same type.

    The frozen feature extractor remains unchanged for training/replay. Never
    cancel a finding because another item was cleared in the following clause.
    """
    text = normalize((description or "").replace("\n", "。")).replace(" ", "")
    states = {key: set() for key in ("active", "denied", "contained", "unresolved")}
    reuse = _reuse(text)
    for key in reuse:
        states[key].add("REUSE")
    pieces = [s for s in _SPLIT.split(text) if s]
    for i, s in enumerate(pieces):
        after = pieces[i+1] if i + 1 < len(pieces) else ""
        mentions = {k for k, rx in _MENTION.items() if rx.search(s)}
        if _NOT_DATE.search(s):
            mentions.discard("DATE")
        observed = set(extract(s))
        if reuse:
            observed.discard("REUSE")
        if _PREVENT.search(s):
            continue
        if _UNKNOWN.search(s):
            states["unresolved"].update(mentions | observed)
            continue
        if _DENY.search(s):
            states["denied"].update(mentions | observed)
            continue
        # An anaphoric disposition may clear the immediately preceding object.
        # A new product, area or explicit observation cannot do so implicitly.
        carry = (_CARRY.match(after) and not _FOOD.search(after.replace("食品级", ""))
                 and not any(rx.search(after) for rx in _MENTION.values())
                 and not re.search(r"另一|另有|其他|别的|(?:库房|厨房|车间|前厅|后厨|加工间)", after))
        if (_RESUME.search(after) and not _DENY.search(after) and not _UNKNOWN.search(after)
                and not _PREVENT.search(after) and len(mentions) == 1):
            states["active"].update(mentions)
        scope = s + ("," + after if carry else "")
        # A vague "rectified" followed by an expressly unfinished action
        # cannot establish containment. Specific measures may coexist
        # (e.g. sealed, pending destruction).
        if (carry and _GENERIC_FIX.fullmatch(after) and i + 2 < len(pieces)
                and _PENDING.match(pieces[i+2])):
            states["unresolved"].update(mentions | observed)
            continue
        if (carry and _PENDING.match(after) and _CLOSED.search(s) and not _INCOMPLETE.search(s)
                and not _CONTINUES.search(s) and not _RESUME.search(after)):
            states["unresolved"].update(mentions | observed)
            if re.search(r"已(?:单独|当场|经)?(?:隔离|封存|下架)", s):
                states["contained"].update(mentions | observed)
            continue
        if (_CLOSED.search(scope) and not _INCOMPLETE.search(scope)
                and not _CONTINUES.search(scope) and not _UNKNOWN.search(scope)):
            states["contained"].update(mentions | observed)
            continue
        if _OLD.search(s) or ((_UNUSED.search(scope) or _INCOMPLETE.search(scope)) and not _CONTINUES.search(scope)):
            states["unresolved"].update(mentions | observed)
            continue
        if _SEPARATION.search(s):
            observed.add("SEPARATION")
        if "HYGIENE" in mentions and _DIRTY.search(s):
            observed.add("HYGIENE")
        if _PEST.search(s) and not re.search(r"防治|监测记录|灭鼠记录", s):
            observed.add("PESTS")
        if ("DATE" in mentions and _FOOD.search(s) and _CONTINUES.search(scope)
                and not re.search(r"仍未|仍没|未使用|未过|临近|未超|避免|台账", s)):
            observed.add("DATE")
        states["active"].update(observed)
    # The model can detect relations spanning a comma (e.g. expiration
    # following a product list). Only supplement unambiguous scopes.
    if not any(states[k] for k in ("denied", "contained", "unresolved")) and not _SOURCE.search(text):
        states["active"].update(extract(text))
    # The old extractor used one code both for ingredient substitution and
    # returning leftovers to service. Do not ask for a waste ledger for the former.
    if not reuse and "REUSE" in states["active"]:
        states["active"].remove("REUSE")
        states["active"].add("MATERIAL")
    return {k: sorted(v) for k, v in states.items() if v}
