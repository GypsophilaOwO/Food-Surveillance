"""Bind Chinese inspection observations to model features and review topics.

The evidence layer never sets a grade, probability or confidence threshold.
Only bounded topic codes are included in review advice.
"""
import re
import unicodedata

POLICY = "inspection-guard-v2"
RELATION_POLICY = "inspection-guard-v3"
REASON = "CN_DIRECT_EVIDENCE"
NEW_TOPICS = frozenset({"CN_CONTACT", "CN_PROTECTION", "CN_SPOILAGE", "CN_SOURCE",
                       "CN_CREDENTIAL", "CN_FACILITY", "CN_MATERIAL"})

_SENTENCE = re.compile(r"[。！？!?;；|\n]|(?<!\d)\.|\.(?!\d)|然而|但是?|不过|实际发现|仍发现")
_EXCLUDE = re.compile(
    r"未(?:曾)?(?:发现|见|查见|查出|检出|出现|存在)|没(?:有)?发现|不存在|无此|"
    r"没有(?:任何|出现|发生|查到)?$|无(?:任何|明显)?$|排除|杜绝|严禁|不得|禁止|避免|防止|预防|"
    r"应当|必须|(?<!按)要求|提醒|培训|是否|有无|比如|例如|如发现|假设|关于|此前|上次|原有|"
    r"未查实|不能确定|未能确认|未有|并非|并未|不允许|严防|不应|不准|"
    r"未再|未发生|无需|疑似|可能|若|假如|勿|不曾|(?:无|未|没|不)(?:直接|再次|进行)?$"
)
_CLEARED = re.compile(r"(?:现已|均已|已|完成)(?:及时|全部|经|经全部|单独)?"
                      r"(?:改正|整改|纠正|隔离|下架|销毁|清理|退货|移除|封存|处置|分开|分区|更换|重新清洗)(?!后仍)")
_DENIED_AFTER = re.compile(r"(?:的?(?:情况|现象|问题))?(?:已排除|未发现|不存在|未见|为零|的?防范|的?培训)")

# Bind the food and its state within a clause. A licence date or a date that
# cannot be read does not establish that the food has expired.
_FOOD = (r"食品|食物|食材|原料|调味[品料]?|调料|配料|添加剂|酱油|生抽|食用油|蚝油|酱料|沙拉酱|"
         r"乳制品|奶制品|牛奶|酸奶|面包|肉类?|鱼片|虾仁|凉菜|熟食|半成品|成品|蔬菜|糕点|饮料|蛋糕|面团|水果|"
         r"粉条|面粉|米粉|面条|豆制品|豆皮|豆腐|土豆|小苏打|膨松剂|预拌粉|泡椒|酸菜|咸菜|榨菜|腌菜|大米|水产品")
_FOOD_DATE = re.compile(rf"{_FOOD}|酵母|淀粉|乳酪|奶油|牛乳|饼干|甜品|馅料|糕点|蛋挞|果酱|"
                        r"果汁|糖浆|面筋|乳粉|火腿|香肠|黄油|咖啡|冰淇淋|调味粉|饮品|酱汁|香料|奶茶")
_EXPIRED = r"(?:超过了?|已?过了?|超)(?:外?包装(?:上)?(?:标示|标注|标明)?的?)?保质期(?:限)?|过期|超期(?!限|间)"
_DATE = re.compile(_EXPIRED)
_NOT_EXPIRED = re.compile(r"(?:未曾?|没有?|不|即将|将要|快要?|临近|临|将|没有任何|无)$")
_OTHER_DATE = re.compile(r"证件?|执照|许可|资质|灭火器|药品|消毒剂|消毒液|试剂|体检|票据|合同|备案|登记卡|卡片|记录|台账|报告|批文|凭据")

_RAW = r"生(?:肉|鲜肉|食(?:品|物)?|制品|料|鸡肉|猪肉|鱼|菜类)"
_READY = r"(?:熟(?:食(?:品|物)?|肉|制品|料)|即食(?:食品|食物)?|凉菜|直接入口(?:的)?食品)"
_PAIR = rf"(?:生(?:、|和|与)?熟|{_RAW}(?:、|和|与|跟|及|同)?{_READY}|{_READY}(?:、|和|与|跟|及|同){_RAW})"
_OBJECT = r"(?:(?:食品|制品|食物|食材|食|品|原料|荤素|及荤素|的|用|刀具|砧板|案板|菜板|容器|工具|用具|存放|摆放|加工|切配)){0,3}"
_MIXED = r"混(?:放|用|存|装|在一起|杂|合存放)|共用|同放|(?:放|放置|存放|堆放|摆放|存储)在?一起|未(?:严格|有效|按要求)?分(?:开|区|隔|离|层|类)|没(?:有)?分(?:开|区|隔|离|层|类)|不分(?:开|区|隔|离|层|类)?"
_CROSS = re.compile(
    rf"{_PAIR}{_OBJECT}(?:之间|均|被|存在)?(?:{_MIXED})|"
    rf"(?:未|没有|没|不)(?:做到|实行|按要求|将|把)?{_PAIR}{_OBJECT}分(?:开|区|隔|离|层|类)|"
    rf"(?:未|没有|没|不)分(?:开|清)?{_PAIR}|{_RAW}(?:与|和|及|同){_READY}(?:共用|使用同一)|"
    rf"{_RAW}(?:的)?(?:汁液|血水|肉汁)(?:直接)?滴(?:落)?(?:在|到|入){_READY}|"
    rf"切(?:过|完)?{_RAW}后(?:未经|未|没有)(?:清洗|清洁|消毒)(?:消毒)?(?:又|继续|直接|就)切{_READY}"
)

_CLEAN = r"保洁柜|消毒柜|洁净区|已消毒|消毒后|清洗后|洗净后|待用|供顾客使用|已洗净"
_WARE = r"(?:餐[（(]?饮[）)]?具|餐饮器具|餐用具|餐具|饮具|餐碗|碗碟|碗筷|碗|筷子|盘子|杯子|勺子)"
_WARE_LIST = rf"{_WARE}(?:(?:、|和|与|及){_WARE}){{0,4}}"
_DIRTY = re.compile(rf"{_WARE}.{{0,9}}?(?:油脂|油迹|油污|油渍|油垢|污渍|残渣|食物残留|霉斑)")
_MISSING = r"(?:未|没有|没)(?:经|进行|经过|按规定|按要求)?"
_BOTH = r"(?:清洗(?:、|和|及|与|并)?消毒|洗消)"
_NO_LOG = r"(?![的 ]?(?:台账|记录|情况|培训|登记|制度|设施|设备|流程图|公示|检查|效果|证明))"
_UNWASHED = re.compile(
    rf"{_WARE}(?:使用前|供餐前){_MISSING}(?:{_BOTH}|清洗|消毒){_NO_LOG}|"
    rf"{_WARE_LIST}(?:使用前|用后)?{_MISSING}(?:进行|规范|有效|及时)?{_BOTH}{_NO_LOG}|"
    rf"{_MISSING}(?:及时|定期|逐一|规范)?对(?:复用|使用的|已使用的|待用的)?{_WARE_LIST}"
    rf"(?:等)?(?:进行|实施|作)?(?:有效|规范|严格)?(?:{_BOTH}|消毒){_NO_LOG}|"
    rf"{_WARE_LIST}(?:的)?(?:{_BOTH}|消毒)(?:不到位|不彻底|不规范|不符合要求)|"
    rf"{_WARE}{_MISSING}(?:清洗|消毒)(?:就|便|即|直接|仍|后直接)?(?:使用|供客|摆台|投入使用)|"
    rf"{_MISSING}(?:{_BOTH}|清洗|消毒)的?{_WARE}(?:直接|仍)?(?:使用|供客|摆台|投入使用)"
)

# The action must have food as its object. Washing boots or stepping on a
# kitchen floor is not evidence that footwear came into contact with food.
_DIRECT_CONTACT = re.compile(
    rf"(?:踩洗|踩踏|脚踩|脚踏|踩压|用脚(?:直接)?(?:清洗|搅拌|揉搓))"
    rf"(?:正在加工的|待加工的|清洗中的|盆中(?:的)?|缸中(?:的)?)?(?:{_FOOD})(?!包装|袋|箱|车|厂)|"
    rf"(?:{_FOOD})(?:被|遭)(?:员工|工人|操作人员)?(?:穿[着戴]?(?:雨鞋|胶靴|鞋子))?(?:直接)?(?:踩洗|踩踏|脚踩)|"
    rf"(?:用|使用|采用)(?:可回收|无机|塑料|厨余|分类|废旧){{0,3}}(?:垃圾桶|废物桶|废弃物容器)(?:直接)?(?:清洗|浸泡|盛装|装盛|存放)(?:{_FOOD})|"
    rf"(?:徒手|赤手)(?:直接)?(?:抓取|接触|分装|分拣)(?:{_READY})"
)
_UNPROTECTED = re.compile(
    rf"(?:{_FOOD})(?:原料)?(?:存放时|贮存时)?(?:未|没有|未按要求)(?:使用|采用|用)?"
    r"(?:保鲜膜|食品级收纳盒|食品级容器|防尘罩)(?:等)?(?:进行)?(?:防护|覆盖|密封|封盖|存放)|"
    r"(?:散装食品|散装原料|半成品|即食食品|直接入口食品)(?:原料)?(?:未|没有)(?:密封|加盖|遮盖)(?:存放|保存|贮存|防护)?"
)
_SPOILED = re.compile(
    rf"(?:{_FOOD})(?:表面|内部|已经|已|有|出现|发生|明显|存在|均有|部分){{0,3}}(?:霉变|发霉|腐败变质|腐烂|变质|长霉)|"
    rf"(?:使用|存放|销售|发现|检出)(?:了)?(?:发霉|变质|霉变|腐败变质|腐烂)的?(?:{_FOOD})"
)
_UNTRACEABLE = re.compile(
    rf"(?:{_FOOD})(?:的|包装袋|外包装|包装){{0,2}}(?:来源不明|无(?:任何)?标签(?:标识)?|"
    r"(?:无|未标注)(?:(?:产品种类|贮存条件|生产厂家信息|生产厂名|品名|厂址)、){0,6}生产日期[、和及]保质期)|"
    rf"(?:来源不明|无合法来源|未经检疫|无检疫证明|无标签标识)的?(?:冷冻|冷藏|散装)?(?:{_FOOD}|野生|野鸽|野鸡|猪肉|牛肉|羊肉)|"
    r"(?:未|未能|无法|不能|没有)(?:现场|当场)?(?:提供|查验|索取)[^,。;]{0,14}(?:供货商资质|供货方资质|进货票据|检疫证明)|"
    r"(?:未|没有)建立进货查验记录制度|"
    r"(?:牛|羊|禽|猪|鸡|鸭|畜禽|冷冻)?肉(?:类|制品)?(?:原料)?(?:未经|没有经过|未进行)(?:动物)?检疫"
)
_MATERIAL = re.compile(
    r"(?:加工|制作|生产|腌制|烹调|烹饪)(?:食品|菜品|熟食|肉制品|卤味)(?:时|过程中)?(?:使用|添加|掺入)(?:了)?"
    r"(?:非食用|非食品|工业用|工业级|饲料级)|"
    r"(?:用|使用|拿|将|把)(?:非食用|非食品|工业用|工业级|饲料级)(?:原料|原材料|物质|盐|添加剂|色素|油脂|香精)"
    r"(?:作为|用于|直接)?(?:加工|烹调|制售|制作|腌制|生产|调味|食用)|"
    r"(?:顾客|客人|食客|消费者)(?:购买|点|食用|吃)(?:到|了)?的?.{1,12}?(?:其实|实际|实为|实系)(?:上)?(?:是|为|系)?"
    r"[^,。;]{0,16}(?:观赏植物|非食用|工业|有毒|野生|不可食用)|"
    r"(?:原料|肉类|肉品|肉制品|食材)(?:实际|实为|为|来自|系)(?:是)?(?:病死|死因不明|未经检疫|非食用)|"
    r"(?:客人|顾客|食客|消费者|菜单|外卖平台|店内)(?:所)?(?:点|点选|点购|吃|食用|标注|标明|购买|标示)的"
    r"(?P<declared>[\u3400-\u9fff]{1,8}?)(?:实际是|实为|实系|实际为|实际原料为)"
    r"(?:[\u3400-\u9fff]{1,9}的)?(?!(?P=declared)(?:$|[、,]))[\u3400-\u9fff]{2,8}(?=$|[、,])"
)
# A waste collection record alone is not evidence of reuse. Require a food
# object, a description of its past use and a return to service, in that order.
_RECOVERED = re.compile(
    r"(?:(?:顾客|客人|食客|消费者|宾客|客人们)(?:已|曾)?(?:吃剩|食用过?|吃过|用过|使用过?)(?:后)?"
    r"(?:剩余|剩下|剩|回收)?(?:的)?|回收(?:使用|来的|的|废弃)?|废弃的?|吃剩的|餐后剩余的)"
    r"(?:火锅|餐桌上|食用|餐饮|煎炸|烹饪)?(?:油脂|油(?!烟|桶|污)|红油|锅底|底料|剩菜|饭菜|食品|汤底|汤汁|菜品|卤汁|卤水)"
)
_RETURN_TO_SERVICE = re.compile(
    r"(?:重新|继续|重复|再次|又|再|二次|回锅)(?:作为|用来|用于|用作|进行|加工|制成|拿来|拿去|将其|直接|出售给|销售给|端给|提供给|供){0,4}"
    r"(?:顾客|客人|消费者|食客|供应|供餐|食用|销售|出售|售卖|上桌|制作|提供|餐饮加工|锅底|底料|火锅|入菜)|"
    r"(?:用于|用作|作为|制作|加工成|熬成|制成)(?:新|新的)?(?:锅底|火锅|底料|汤底|凉菜|菜品|食品|卤味)|"
    r"(?:提供给|供)(?:其他|下[一个]位?)?(?:顾客|客人|消费者|食客)(?:食用|点餐)"
)
_WASTE_EXCLUSION = re.compile(r"回收(?:记录|凭证|单据|台账|协议)|废油桶|清运|垃圾处理|交给|回收公司|无害化|饲料厂|生物柴油|"
                              r"禁止|不得|防止|未再|不会|未用|不能|没有|并非|不可|不再|而非|是否|未发现|不提供|不用于|未提供|未重新")
_CREDENTIAL = re.compile(
    r"(?:员工|操作人员|厨师|从业人员|工作人员)(?:均|还|尚|未按要求)?(?:未|没有|未能)(?:取得|持有|办理|提供)有效的?健康证(?:明)?|"
    r"(?:员工|操作人员|厨师|从业人员|工作人员)(?:的)?健康证(?:明)?(?:已|均已)?(?:过期|超期)"
)
_FACILITY = re.compile(
    r"(?:天花板|墙面|墙体|操作台|加工台|灶台)(?:上|表面)?(?:有|出现|可见|存在)(?:大面积|明显|多处)?(?:霉点|霉斑|油污|污渍)|"
    r"(?:后厨|厨房|操作间|操作台|加工区|经营场所|经营环境|环境卫生|卫生环境)(?:环境|卫生|场所)?(?:脏乱|不整洁|较差|差)|"
    r"(?:未|没有)(?:按要求)?(?:配备|安装|设置|设立)(?:三防设施|挡鼠板|防鼠设施|防蝇设施)|"
    r"(?:三防|防蝇防尘|防鼠防蝇)(?:设施|措施)(?:配备)?(?:不全|不到位|缺失|损坏)|"
    r"(?:消毒柜|洗碗机|冷藏柜|冷冻柜|冷库|保温柜|灭蝇灯|挡鼠板|防鼠网|防蝇帘|洗手设施)"
    r"(?:已|出现|发生|存在|运转|设备|一直)?(?:损坏|故障|失灵|破损|停机|无法(?:使用|运行|启用)|"
    r"(?:未|没有|没)(?:能|正常|按时|及时|按要求)(?:运转|启动|运行|启用|通电|使用|开启|摆放|放置|放好))"
    r"(?!记录|登记|情况|指示|说明|提示|演练|测试|排查|预案|率)"
)

# Match a stated departure from a storage condition, or the labelled condition
# together with the observed state. An opened package alone is not a deviation.
_STORAGE = re.compile(
    r"(?:未|没有)按(?:照)?(?:规定的?)?(?:储存|贮存|存放)温度(?:进行)?(?:贮存|储存|存放)|"
    r"(?:冷冻|冷藏)(?:设施|设备)?温度未达到(?:冷冻|冷藏)?食品(?:贮存|存放|储存)标准|"
    r"(?:未|没有|没|不)(?:按照?|依照)(?:外?包装|产品|标签|说明书|标识|标明|标示|标注|注明|规定|要求|的){0,5}"
    r"(?:(?:贮存|储存|保存|存放)(?:条件|要求)(?:进行)?(?:贮存|储存|保存|存放)?|冷藏|冷冻|低温保存)(?!登记|记录|检查|填写)|"
    r"(?:开封|启封|开盖|开启|打开|拆封)后(?:仍|却)?(?:未|没有|没)(?:按要求|及时)?(?:冷藏|冷冻)"
)
_LABEL_COLD = re.compile(r"(?:标签|包装|标(?:明|示|注)|需|应|须|要求).{0,13}冷(?:藏|冻)")
_AMBIENT = re.compile(r"(?:实际|现场|却|仍|一直)?(?:常温|室温)(?:下)?(?:贮存|储存|保存|存放|摆放|放置)|"
                      r"(?:放置|摆放|存放|贮存|储存)(?:于|在)(?:常温|室温)")
_OPEN = re.compile(rf"(?:{_FOOD}).{{0,9}}?(?:(?:没有|无|未|没)(?:加盖|盖|遮盖|覆盖|覆膜|密封|防护)|裸(?:露|放)|敞口)")
_CONTACT = re.compile(rf"(?:^|{_FOOD}|容器|食品袋|托盘)(?:直接|就地)?(?:放置|存放|摆放|堆放|放|堆)(?:于|在)?地(?:上|面)|"
                      r"(?:未加盖|未覆盖|无盖|裸露|裸放)(?:直接)?(?:放置|存放|放)(?:于|在)?地(?:上|面)|"
                      r"(?:敞口|未盖|无盖|没有盖|未加盖)垃圾桶|垃圾桶(?:未盖|无盖|敞口)|"
                      r"(?:污水|冷凝水|积水)(?:滴落|滴水|滴入)|苍蝇(?:叮爬|落在|停留)")


def _asserted(text, match, next_clause):
    before, after = text[:match.start()], text[match.end():]
    return not (_EXCLUDE.search(before) or _DENIED_AFTER.match(after)
                or _CLEARED.search(before) or _CLEARED.search(after) or _CLEARED.match(next_clause))


def _expired(text, previous, following):
    for date in _DATE.finditer(text):
        before, after = text[:date.start()], text[date.end():]
        if not _asserted(text, date, following) or _NOT_EXPIRED.search(before):
            continue
        if (_OTHER_DATE.search(before[-10:]) or _OTHER_DATE.search(after[:10]) or before.endswith("标签")
                or re.match(r"(?:未检|未审|未办|未申|未报|未改|报告|备案|未取|未提交)", after)):
            continue
        if _FOOD_DATE.search(before[-20:]) or _FOOD_DATE.search(after[:18]) or (
                re.fullmatch(r"(?:均|都|且)?(?:已|已于|已经)?", before)
                and _FOOD_DATE.search(previous) and not _OTHER_DATE.search(previous)):
            return True
    return False


def _storage(previous, text, following):
    pair = previous + "," + text
    if not re.search(_FOOD, pair) or re.search(r"无需冷藏|不得常温|禁止常温", pair):
        return False
    if re.search(_FOOD, text) or re.match(r"(?:均|却|仍|且)?(?:未|没有|没|不)(?:按|依照)", text):
        if any(_asserted(text, m, following) for m in _STORAGE.finditer(text)):
            return True
    if (_LABEL_COLD.search(previous) and not _EXCLUDE.search(previous.replace("要求", ""))
            and not re.search(r"未开封|未启封|未开盖", pair)):
        return any(_asserted(text, m, following) for m in _AMBIENT.finditer(text))
    return False


def direct_evidence(description):
    """Keep negations local and join uncovered food to nearby exposure only."""
    found = set()
    normalized = unicodedata.normalize("NFKC", description or "")
    for sentence in _SENTENCE.split(re.sub(r"[^\S\n]+", "", normalized)):
        clauses = ["", *sentence.split(","), ""]
        for match in _RECOVERED.finditer(sentence):
            before = sentence[:match.start()].rsplit(",", 1)[-1]
            tail = sentence[match.end():match.end()+50]
            use = _RETURN_TO_SERVICE.search(tail)
            if (use and not _EXCLUDE.search(before) and not _WASTE_EXCLUSION.search(before + tail[:use.end()])
                    and not _CLEARED.search(sentence)):
                found.add("CN_MATERIAL")
                break
        open_at = contact_at = -3
        for i in range(1, len(clauses) - 1):
            previous, text, following = clauses[i-1:i+2]

            def observed(pattern):
                return any(_asserted(text, m, following) for m in pattern.finditer(text))

            if _expired(text, previous, following):
                found.add("CN_EXPIRED_FOOD")
            if _storage(previous, text, following):
                found.add("CN_STORAGE")
            if observed(_CROSS):
                found.add("CN_RAW_READY")
            if observed(_DIRECT_CONTACT):
                found.add("CN_CONTACT")
            if observed(_UNPROTECTED):
                found.add("CN_PROTECTION")
            if observed(_SPOILED):
                found.add("CN_SPOILAGE")
            if observed(_UNTRACEABLE):
                found.add("CN_SOURCE")
            if observed(_MATERIAL):
                found.add("CN_MATERIAL")
            if observed(_CREDENTIAL):
                found.add("CN_CREDENTIAL")
            if observed(_FACILITY) and not re.search(r"已加盖|已盖好|已清洁|已清除", text):
                found.add("CN_FACILITY")
            if observed(_UNWASHED) or (re.search(_CLEAN + r"|表面(?:有|可见)?(?:污渍|油渍|残渣)明显", text)
                                       and not re.search(r"待洗|待清洗|回收区", text) and observed(_DIRTY)
                                       and not re.search(r"无|未见|没有|未发现|不含|已去除", text)):
                found.add("CN_TABLEWARE")
            if observed(_OPEN) and not re.search(r"并非|并未|条件下|不得|(?:未|没有|无)裸|禁止", text):
                open_at = i
            if observed(_CONTACT):
                contact_at = i
            if min(open_at, contact_at) >= i - 2:
                found.add("CN_EXPOSURE")
    if "CN_EXPOSURE" in found:
        # A specific exposure already includes the missing protective barrier.
        found.discard("CN_PROTECTION")
    return sorted(found)


def defer_low_prediction(scored, description):
    """Don't divert already elevated grades or invent missing branch facts."""
    advice = scored.get("reviewAdvice") or {}
    risk = advice.get("highRisk")
    low = ("SAFE", "LOW_RISK")
    if not risk or advice.get("ensembleLevel") not in low or scored.get("predictedLevel") not in low:
        return scored
    signals = direct_evidence(description)
    if not signals:
        return scored
    policy = RELATION_POLICY if any(code in NEW_TOPICS for code in signals) else POLICY
    risk = {**risk, "policy": policy, "topics": sorted(set(risk["topics"]).union(signals))}
    reasons = list(dict.fromkeys([*scored.get("reviewReasons", []), REASON]))
    return {**scored, "reviewAdvice": {**advice, "highRisk": risk},
            "reviewReasons": reasons, "needsHumanReview": True}
