"""Polarity-aware features for the bilingual inspection input.

The tree sees only ASCII tokens. Keep the Chinese source on the neural path,
and describe observations in English without adding a risk grade or outcome.
"""
import re
import unicodedata

from inspection_chinese import direct_evidence

_ZH = re.compile(r"[\u3400-\u9fff]")
_BREAK = re.compile(r"[,;。!?\n|]+|(?<!\d)\.(?!\d)")
_PLACE = (r"(?:该店|店内|商家|餐厅|餐馆|门店|食堂)?"
          r"(?:后厨|厨房|前厅|后堂|加工区|食品加工区|加工场所|食品加工场所|"
          r"食品经营场所|经营场所|场所|操作间|加工操作间|后厨操作间|就餐区|就餐区域|就餐|库房|仓库|餐饮场所)?")
_ORDER = r"(?:干净|整洁|卫生|整齐|明亮|清爽|洁净|有序|规范){1,4}"
_OK = r"(?:正常使用|正常启用|正常运行|运行正常|正常运转|运转正常|正常|完整|完好|齐全|齐备|完善|规范|到位|有效使用)"
_SEP = r"(?:、|和|与|及)"
_WORKER = r"(?:后厨|店内|全体)?(?:从业人员|工作人员|员工|操作人员|人员)?"
_EQUIPMENT = r"(?:冷藏冷冻|冷柜|冰箱|冷藏|冷冻|消毒|清洗消毒|保洁)"
_RECORD = r"(?:进货查验|进货查验记录|各类台账|索证索票|台账|原料采购索证索票|食品采购索证索票|记录)"
_GOODS = r"(?:食品原料|食品|食材|原料|原材料|物料|调味品|调料|成品|半成品|原辅料|蔬菜|肉类)"
_STORE = r"(?:冰柜|冷柜|冷藏柜|冰箱|冷冻柜|仓库|库房|食品库|货架)"
_PPE = r"(?:工作衣帽|工作服|工衣|工帽|帽子|工作帽|帽|口罩|发网|手套|围裙)"
_ROOM = r"(?:后厨|厨房|操作间|操作台|经营场所|操作区|加工区|店内|就餐区|餐厅|堂食区|就餐场所|用餐区|加工间)"

# Positive features require a complete affirmative clause. Never declare a
# whole note clean just because it contains such a clause or a familiar word.
_POSITIVE = [
    ("sanitary premises", rf"{_PLACE}(?:场所环境卫生|环境卫生|卫生环境|环境|地面|台面|操作台面|加工区卫生|日常卫生|场所环境)?(?:{_ORDER})"),
    ("clean equipment in good repair",
     rf"{_PLACE}(?:餐具保洁设施|{_EQUIPMENT}(?:{_SEP}{_EQUIPMENT}){{0,2}}(?:设备|设施|柜)|设施设备|设备设施|设备|冰箱|冷柜)(?:清洗维护)?{_OK}"),
    ("clean equipment", rf"{_PLACE}{_EQUIPMENT}(?:设备|设施|柜)(?:干净|洁净|干净整洁)"),
    ("proper sanitation of food contact utensils",
     rf"(?:复用)?(?:餐饮器具|餐饮具|餐用具|餐具|碗筷|饮具)(?:{_SEP}(?:餐具|饮具))?"
     r"(?:(?:已|均已|均|按规定|按要求|已按规定|已按要求)?(?:清洗、?消毒|洗消|消毒)(?:流程)?"
     r"(?:规范|合格|到位|符合要求|彻底|完毕|完成)(?:并记录完整)?|(?:均)?已(?:按规定|按要求)?(?:清洗、?消毒|洗消|消毒))|"
     rf"(?:均)?已?按(?:规定|要求)对(?:餐碗|餐具|餐用具|餐饮具|碗筷)(?:{_SEP}(?:饮具|餐具|餐用具|筷子))?(?:进行)?(?:清洗、?消毒|洗消|消毒)"),
    ("food handler clothing in order",
     rf"{_WORKER}(?:统一着装|(?:穿戴|着装)(?:干净|整洁|整齐)?(?:规范|整齐|整洁)|"
     r"(?:统一|规范)?穿戴(?:整洁|干净|洁净)?(?:浅色)?工作衣帽)"),
    ("current certificates displayed",
     rf"{_WORKER}(?:健康证(?:明)?|证照|经营许可证|营业执照)(?:均|已|有|在|在醒目处)?(?:有效|齐全|公示|展示|上墙公示|在有效期内)"),
    ("records complete",
     rf"(?:{_RECORD})(?:{_SEP}{_RECORD})?(?:台账|记录|资料){{0,2}}(?:内容)?(?:完整齐全|完整|齐全|齐备|有登记|记录完整|按时填写保存整齐)"),
    ("pest proofing in good repair",
     rf"{_PLACE}(?:三防|防蝇防尘|防鼠防蝇防尘|防蝇帘|防鼠网|挡鼠板)(?:设施|措施)?(?:配备|落实)?{_OK}"),
    ("proper food storage",
     rf"{_PLACE}(?:冷柜内|柜内|冰箱内|冷藏柜|点菜柜)?(?:食品|食材|食品原料|原材料|商品|调料)"
     rf"(?:(?:储存|贮存|存放|摆放)(?:合规|规范|整齐|有序)|(?:分区|分类|分架|离墙|离地|、){{1,6}}(?:存放|摆放|放置)(?:整齐|有序|规范)?)"),
    ("sealed storage", rf"{_PLACE}(?:散装|开封的)?(?:食品|食材|原料|面粉|半成品)已(?:按要求)?密封(?:存放|保存|贮存)?"),
    ("raw and cooked food stored separately",
     r"(?:冷柜内|柜内|冰箱内|冷藏柜|点菜柜)?(?:食品储存)?生、?熟(?:食物|食品|食|食材|制品)?"
     r"(?:已|均)?(?:分开|分区|分离|分层)(?:存放|摆放|放置|存储|规范)?"),
    ("refrigeration in good condition",
     r"(?:冷藏|冷冻|冷藏冷冻)温度(?:符合要求|正常|合规|合格|达标)|(?:调料|调味品|食品|食材|原料|酱料)开封后已(?:按要求)?冷藏"),
    ("work areas separated",
     r"(?:清洗)?水池(?:分别|分开|分区)使用|(?:食材加工|操作间|食品加工|加工区|加工区域)(?:布局合理|分区|分区明确)|区域划分合理"),
    ("labels in place", r"(?:散装食品|食品原料|散装食品原材料|食品)(?:贴有标签|(?:标识标签|标签标识|标签)(?:张贴)?(?:规范|完整|齐全))"),
    ("orderly work area", rf"{_PLACE}(?:工具|物品|厨具|设备工具|桌椅|器具)(?:分类)?(?:摆放|堆放)(?:整齐有序|整齐|有序|规范|规整)"),
    ("dry floor", rf"{_PLACE}地面(?:未见|无)积水"),
    ("well ventilated", rf"{_PLACE}通风(?:良好|透亮|正常)"),
    ("signs displayed", r"(?:并)?(?:粘贴|张贴|有明显|有)标识|(?:标识|公示)(?:规范|清晰)"),
    ("health management in place", rf"{_WORKER}(?:健康管理|个人卫生管理)(?:规范|严格|到位)"),
    ("procedures in place", r"(?:食品安全)?管理制度(?:健全|完善|齐全)"),
    ("posted information", r"(?:证照|线上信息|信息|相关证照)(?:公示规范|公示齐全|公示清晰)"),
    ("orderly food preparation", rf"{_PLACE}(?:加工|食品加工)?(?:布局|分区|布局流程分区)(?:合理|明确|清晰)"),
    ("sanitary premises", rf"(?:{_ROOM}(?:及|和|与|、)?{_ROOM}?|整体|场所)(?:整体|的)?(?:环境|卫生|环境卫生|卫生状况)?(?:{_ORDER}|良好|保持整洁)"),
    ("proper sanitation of food contact utensils",
     r"(?:复用)?(?:餐具|餐饮具|餐用具|用具|餐具和饮具)(?:严格)?(?:按规定|按要求|按照要求|均已|已|规范)"
     r"(?:进行)?(?:清洗、?消毒|洗消|消毒)(?:、?保洁|并保洁)?"),
    ("proper food storage", rf"(?:{_STORE}[中内里]?|冷藏|冷冻)?{_GOODS}(?:和{_GOODS})?(?:均|全部|已|均已)?"
     r"(?:按类|分类|分区|分架|分层|分开|整齐|隔墙|离地|离墙|密封|覆膜|加盖|盖好|有盖|和|、){1,6}"
     r"(?:储存|放置|贮存|保存|存放|码放|摆放|摆置|上架)(?:整齐|有序|规范|到位)?"),
    ("raw and cooked items separated",
     r"(?:生熟|生、熟)(?:食品|食材|砧板|用具|工具|刀具|餐具|容器|案板)(?:分别|分区|分开|分类|分层)(?:放置|摆放|存放|存储|使用|管理)"),
    ("separate sinks", r"(?:洗手池|水池|清洗池)(?:与|和|、)(?:动植物性|动物性|植物性|食品|果蔬|肉类|餐具){0,2}(?:清洗池|水池|洗手池)(?:分开|分离)(?:使用)?"),
    ("food handlers wearing protective clothing",
     rf"(?:{_WORKER}|操作时|加工时|加工人员|后厨人员|员工工作时)(?:均|都|全程|规范|统一|按要求)?(?:穿戴好?|穿|戴|佩戴|戴好|戴着)"
     rf"{_PPE}(?:(?:、|及|和|与|并)?(?:戴|戴好|佩戴|穿)?{_PPE}){{0,4}}(?:加工|加工制作食品)?"),
    ("current health certificates", rf"{_WORKER}(?:均|都|全部)?(?:持有?|有)(?:有效的?)?健康证(?:明)?(?:上岗)?"),
    ("certificates displayed", r"(?:食品经营许可证|证照|许可证|营业执照|健康证|经营资质)(?:和健康证|、执照和健康证)?(?:已|按规定|规范|醒目|齐全并)?公示(?:齐全|规范)?"),
    ("records available", r"(?:食材|食品|原料)?(?:采购|进货)(?:(?:已|有|按要求)(?:索证索票|查验)|(?:索证索票|查验)(?:齐备|完整|齐全|到位|规范))"),
    ("clean equipment in good repair", r"(?:冷链设备|设备|冷库|冷藏设备|消毒设备|消毒柜|洗消设备|设施设备|餐具消毒柜)(?:均|已)?(?:运转|使用|运行|维护)(?:正常|良好|规范)"),
    ("covered waste bin", rf"{_PLACE}(?:厨余)?垃圾桶(?:已|均|全部)?(?:有盖|加盖|带盖|盖好)"),
    ("delivery container sealed", r"(?:使用|外卖使用|外卖餐品使用|外卖打包使用|落实|按规定使用)(?:食安|外卖|食品安全)封签|(?:食安|外卖|食品安全)封签(?:完整|完好|齐全|规范)"),
    ("orderly work area", rf"(?:{_ROOM})?(?:物品|桌椅|设备|器具|工具|厨具餐具|厨具|原料|食材)(?:码放|分类摆放|摆放|放置|排列|存放)(?:整齐|整洁|有序|规范|规整)"),
    ("proper clothing and handling", rf"{_WORKER}着装(?:及|和|与)操作规范"),
    ("food stored separately", r"(?:预处理|粗加工)?食材(?:分类|分开)?(?:分盆|分容器)盛放"),
]
_POSITIVE = [(term, re.compile(pattern)) for term, pattern in _POSITIVE]

_ENGLISH = {
    "CN_CONTACT": "food exposed to contamination during preparation",
    "CN_TABLEWARE": "Cleaning and sanitizing of tableware and utensils deficient.",
    "CN_RAW_READY": "raw and cooked food not separated during storage or preparation",
    "CN_STORAGE": "food not stored as required",
    "CN_PROTECTION": "food not protected during storage",
    "CN_EXPOSURE": "uncovered food exposed to source of contamination",
    "CN_EXPIRED_FOOD": "food past expiration date",
    "CN_SPOILAGE": "spoiled food",
    "CN_SOURCE": "food source or labeling information missing",
    "CN_MATERIAL": "food ingredients of questionable suitability or reuse",
    "CN_CREDENTIAL": "food handler without current health certificate",
    "CN_FACILITY": "deficient conditions in food premises",
}
_DOCUMENT_DATE = re.compile(
    r"(?:食品经营许可证|健康证(?:明)?|许可证|营业执照|备案卡|证件|资质|检验报告)(?:已|均已|已经)?(?:过期|超期)|"
    r"过期的?(?:食品经营许可证|健康证(?:明)?|许可证|营业执照|备案卡|证件|资质|检验报告)"
)
_OBSERVED = [
    (re.compile(r"垃圾桶(?:未|没有|没|无)(?:带|配|加)?盖|未配备带盖的?垃圾桶"), "garbage receptacle without cover"),
    (re.compile(r"(?:食品|食材|原料)(?:未离地|直接置于地面|直接放在地上)"), "food stored on floor"),
    (re.compile(r"(?:墙体|墙面|天花板)[上有]*霉[点斑]"), "mold on building surfaces"),
    (re.compile(r"门缝隙?过大|门[窗的]*缝隙过大"), "gap in door"),
    (re.compile(r"(?:物品|厨具|用具)(?:摆放|堆放)(?:杂乱|混乱)"), "disorderly storage of equipment"),
    (re.compile(r"(?:设备|设施)(?:没有|未)(?:定期|及时)?清洗"), "equipment not cleaned"),
]
_UNCONFIRMED = re.compile(r"未发现|未见|没有发现|禁止|不允许|已(?:经)?整改|已清理|应当|严禁|是否|并非|不得|如有")
_PREVENTION = re.compile(
    r"(?:提醒|要求|培训)?(?:严禁|禁止|不得|防止|避免|杜绝|严防|不允许)(?:员工|工作人员)?(?:使用|销售|存放)?"
    r"(?:生熟(?:食品|食材|食物)?混(?:放|用)|过期(?:食品|食物|食材|原料)|"
    r"未(?:清洗)?消毒的餐具|踩洗(?:蔬菜|食品|原料|食材))"
)
_PAST = re.compile(
    r"(?:已(?:全部|单独)?(?:隔离|下架|销毁|封存)的过期(?:食品|食材|原料)|"
    r"过期(?:食品|食材|原料)已(?:全部|单独)?(?:隔离|下架|销毁|封存))"
)
_DENIED = re.compile(
    r"(?:未见|未发现|没有发现)(?:未按(?:规定|要求)对(?:餐具|餐用具|餐饮具)(?:[和及、]饮具)?(?:进行)?|"
    r"(?:餐具|餐用具|餐饮具)未)(?:清洗)?消毒(?:的情况|的问题)?|"
    r"(?:食品|蔬菜|原料|食材)(?:未|没有)(?:发霉|腐败变质|霉变|变质)"
)


def _clauses(text):
    clean = unicodedata.normalize("NFKC", text or "")
    clean = re.sub(r'[“”" \t\u3000]', '', clean)
    return [s for s in _BREAK.split(clean) if s]


def _positive(clause):
    return next((name for name, pattern in _POSITIVE if pattern.fullmatch(clause)), None)


def _observations(text):
    for clause in _clauses(text):
        # An enumeration may join objects ("餐具、饮具") or complete facts.
        if "、" in clause and not _positive(clause):
            parts = clause.split("、")
            if all(_positive(p) for p in parts):
                yield from parts
                continue
        yield clause


def affirmative_features(text):
    """Only explicit observations, with no unknown fragments or advice."""
    if not _ZH.search(text or ""):
        return ()
    clauses = list(_observations(text))
    if not clauses or any(len(c) > 64 for c in clauses):
        return ()
    terms = tuple(dict.fromkeys(_positive(c) for c in clauses))
    if None in terms or not any(len(c) >= 4 and not re.fullmatch(_ORDER, c) for c in clauses):
        return ()
    return terms


def inspection_terms(evidence):
    """Return signed features and text for the existing keyword fallback."""
    if not _ZH.search(evidence or ""):
        return [], evidence, set()
    signals = set(direct_evidence(evidence))
    # Retain established features when they already describe that observation.
    if "生熟" in evidence or "混放" in evidence:
        signals.discard("CN_RAW_READY")
    if "过期" in evidence and not _DOCUMENT_DATE.search(evidence):
        signals.discard("CN_EXPIRED_FOOD")
    terms = []
    for signal in sorted(signals):
        if signal == "CN_CONTACT" and re.search("踩洗|踩踏|脚踩|脚踏|踩压", evidence):
            terms.append("Food contacted by feet during preparation.")
        elif signal == "CN_STORAGE" and re.search("冷藏|冷冻|存放温度", evidence):
            terms.append("food not held at required temperature")
        else:
            terms.append(_ENGLISH[signal])
    residual, positives = [], []
    for clause in _observations(evidence):
        positive = _positive(clause)
        if positive:
            positives.append(positive)
            continue
        if _PREVENTION.fullmatch(clause):
            terms.append("preventive instructions")
            continue
        if _PAST.fullmatch(clause):
            terms.append("expired items removed from use")
            continue
        if _DENIED.fullmatch(clause):
            terms.append("reported absence of defect")
            continue
        if not _UNCONFIRMED.search(clause):
            terms.extend(term for pattern, term in _OBSERVED if pattern.search(clause))
        if _DOCUMENT_DATE.search(clause):
            terms.append("document expiration date")
            clause = _DOCUMENT_DATE.sub("", clause)
        if "消毒" in clause and "CN_TABLEWARE" not in signals and re.search(
                r"消毒(?:设备|设施|柜|液|记录|台账|要求|制度)", clause):
            terms.append("sanitation equipment or records")
            clause = re.sub(r"消毒(?=设备|设施|柜|液|记录|台账|要求|制度)", "", clause)
        residual.append(clause)
    covered = {"消毒", "未消毒"} if "CN_TABLEWARE" in signals else set()
    # Do not turn partial coverage into a clean inspection. Preserve specific
    # affirmative observations when the dictionary would otherwise lose them.
    if not terms and not any(re.search(r"不|没|未|过期|超期|疑|异|缺|脱|污|差|混|脏|损|坏|故障|残留|鼠|蝇|虫|[0-9]", c) for c in residual):
        terms.extend(positives)
    return list(dict.fromkeys(terms)), "，".join(residual), covered
