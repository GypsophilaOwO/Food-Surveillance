# -*- coding: utf-8 -*-
"""
系统补强食品成分与添加剂特征库 (food_ingredient) ETL 脚本：
1. 扩展 food_ingredient 三个实战风控字段：
   - allergen_code (GB 7718-2025 八大类致敏原代码 A01~A08)
   - clinical_tags (临床与代谢风控标签：高钠/高钾/含维生素K/含酒精/含咖啡因/高草酸/CYP3A4抑制/天然毒素/组胺风险/冷链高危等)
   - additive_e_number (关联 food_additive_standard 的国际 E 编码)
2. 保留全部既有 60 条成分主键 ID (1..72) 不破坏菜品配方外键与交叉规则外键，清洗错分分类
   （拆出「调味品与油脂」「水果与饮品」两大类），并补齐其致敏原代码与临床风控标签。
3. 补齐 ~100 条高频中餐/果饮/水产/坚果/调味品/NMPA 药食冲突/天然毒素与致病菌核心食材。
4. 从权威表 food_additive_standard 自动抽取 ~60 种高频合规 GB 2760 & EFSA 食品添加剂写入成分库，
   实现成分特征库与 309 条国标毒理库、64 条药食冲突库、26 条高危防控库的四库贯通。
"""

import glob
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# 仅用于研究旧版固定主键的校准逻辑。禁止覆盖已发布的迁移和样例。
OUT_SQL = ROOT / "target" / "legacy-preview" / "upgrade_ingredient_library.sql.preview"


def sql_str(val):
    if val is None or val == "":
        return "NULL"
    s = str(val).replace("\\", "\\\\").replace("'", "''").replace("\r", " ").replace("\n", " ").strip()
    return f"'{s}'"


def find_mysql_exe():
    candidates = glob.glob(r"C:\Program Files\MySQL\**\mysql.exe", recursive=True)
    if candidates:
        return candidates[0]
    return "mysql"


def load_additive_standards_from_mysql():
    """读取 food_additive_standard 表，确保与权威添加剂库 100% 一致"""
    mysql = find_mysql_exe()
    query = (
        "SELECT cn_name, IFNULL(en_name,''), IFNULL(e_number,''), IFNULL(functional_class,''), "
        "IFNULL(risk_level,'A'), IFNULL(efsa_overexposure,'unknown'), IFNULL(efsa_adi,''), "
        "IFNULL(gb2760_max_summary,''), IFNULL(health_warnings,'') "
        "FROM food_additive_standard "
        "WHERE functional_class NOT LIKE '%非法%' "
        "ORDER BY id;"
    )
    proc = subprocess.run(
        [mysql, "-u", "root", "-proot", "--default-character-set=utf8mb4", "-N", "-B", "food_surveillance_db", "-e", query],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    rows = {}
    for line in proc.stdout.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) < 9:
            continue
        cn_name = parts[0].strip()
        rows[cn_name] = {
            "cn_name": cn_name,
            "en_name": parts[1].strip(),
            "e_number": parts[2].strip(),
            "functional_class": parts[3].strip(),
            "risk_level": parts[4].strip(),
            "efsa_overexposure": parts[5].strip(),
            "efsa_adi": parts[6].strip(),
            "gb2760_max_summary": parts[7].strip(),
            "health_warnings": parts[8].strip(),
        }
    return rows


# 1. 既有 60 条记录 (id 1..72) 的分类清洗与临床标签/致敏原代码补全
# 格式: id: (new_category_or_None, allergen_code, clinical_tags, additive_e_number)
EXISTING_UPDATES = {
    1:  (None, None, "高草酸,含维生素K,高钾", None),                       # 菠菜
    2:  (None, "A06", "中嘌呤", None),                                    # 豆腐
    3:  (None, "A02", "高嘌呤,水产高敏", None),                             # 海虾
    4:  (None, None, "高钠,亚硝胺前体,限值严控", "E250"),                     # 亚硝酸钠
    5:  (None, None, "天然毒素,须彻底煮透", None),                           # 四季豆(扁豆)
    6:  (None, "A05", "高脂,强致敏原", None),                               # 花生碎
    7:  (None, "A07", "高钙螯合药物,含乳糖", None),                          # 鲜牛奶
    8:  (None, None, "人工合成色素,儿童注意力警示", "E110"),                   # 日落黄(色素)
    9:  (None, None, "高嘌呤,高胆固醇,高维生素A", None),                      # 动物内脏(猪肝)
    10: (None, None, "高糖,高果糖升尿酸", None),                             # 精制高果糖浆
    11: (None, "A04", "冷链高危,生食寄生虫风险,高嘌呤", None),                 # 三文鱼刺身
    12: (None, None, "高钾", None),                                       # 西红柿
    13: (None, None, "防腐剂叠加关注", "E202"),                              # 山梨酸钾
    22: (None, None, "防腐剂叠加关注,遇维C生成苯风险", "E211"),                # 苯甲酸钠
    25: (None, None, "酸度调节剂", "E330"),                                 # 柠檬酸
    27: (None, None, "苯丙酮尿症禁忌,人工甜味剂", "E951"),                    # 阿斯巴甜
    29: (None, "A03", "高胆固醇,沙门氏菌关注", None),                         # 鸡蛋
    30: (None, "A01", "含麸质,高GI", None),                                 # 小麦面粉
    31: (None, None, "高GI,室温防蜡样芽孢杆菌", None),                       # 大米
    32: (None, None, "中嘌呤,高脂", None),                                  # 猪肉
    33: (None, None, "中嘌呤", None),                                      # 牛肉
    34: (None, None, "中嘌呤,高饱和脂肪", None),                             # 羊肉
    35: (None, None, "中嘌呤,生熟防弯曲菌", None),                           # 鸡肉
    36: (None, None, "中嘌呤,高脂", None),                                  # 鸭肉
    37: (None, "A04", "高嘌呤,防华支睾吸虫", None),                          # 淡水鱼肉
    38: (None, "A04", "高嘌呤,组胺风险", None),                             # 海鱼(带鱼/黄鱼)
    39: (None, None, "诺如/弧菌高危,高嘌呤", None),                          # 贝类(扇贝/蛤蜊)
    40: ("调味品与油脂", None, "辛香刺激", None),                            # 大蒜/葱姜
    41: ("调味品与油脂", None, "辛辣刺激,胃溃疡慎食", None),                  # 辣椒
    42: ("调味品与油脂", None, "天然香辛料", None),                          # 花椒/八角
    43: ("调味品与油脂", None, "高钠,高血压严控", None),                     # 食用盐
    44: ("调味品与油脂", "A06", "高钠,隐性麸质/大豆", None),                 # 酱油/生抽
    45: ("调味品与油脂", None, "高脂", None),                               # 大豆油/食用油
    46: ("调味品与油脂", None, "高糖,高GI", None),                          # 白砂糖
    47: ("调味品与油脂", None, "高糖,婴儿肉毒禁忌", None),                   # 蜂蜜
    48: (None, None, "高钾,高GI,发芽含龙葵碱", None),                        # 土豆
    49: (None, None, "常规蔬菜", None),                                     # 胡萝卜
    50: (None, None, "含维生素K,高钾", None),                               # 青菜/白菜
    51: (None, None, "低钠低嘌呤", None),                                   # 冬瓜
    52: (None, None, "中GI,粘液致敏关注", None),                             # 山药
    53: (None, None, "中嘌呤,高钾", None),                                  # 香菇
    54: (None, None, "米酵菌酸风险,禁久泡", None),                           # 黑木耳
    55: (None, None, "常规根茎", None),                                     # 莲藕
    56: (None, None, "低嘌呤低GI", None),                                   # 白萝卜
    57: (None, None, "冷链生食高危", None),                                 # 黄瓜
    58: (None, None, "种子致敏原,高脂", None),                               # 黑芝麻/白芝麻
    59: (None, "A08", "树坚果强致敏原,防黄曲霉毒素", None),                   # 核桃仁
    60: (None, "A07", "高饱和脂肪,高脂,含乳糖", None),                       # 黄油/稀奶油
    61: (None, "A07", "高钠,高钙螯合药物,含酪胺", None),                     # 奶酪/芝士
    62: (None, None, "高钠,高脂,亚硝酸盐关注", None),                        # 火腿/腊肠
    63: (None, None, "高钠,亚硝酸盐关注,含酪胺", None),                      # 泡菜/酸菜
    64: ("调味品与油脂", None, "高钠,高嘌呤", None),                         # 浓汤复合调味料
    65: (None, None, "着色剂关注", "E150d"),                                # 辣椒红/焦糖色
    66: (None, None, "高钠,护色抗氧化剂", "E316"),                           # 异抗坏血酸钠(E316)
    67: (None, "A06", "隐性大豆乳化剂", "E322"),                             # 大豆卵磷脂(E322)
    68: (None, None, "动物源增稠剂", None),                                 # 食用明胶/动物胶质
    69: (None, "A01", "含麸质", None),                                      # 大麦麦芽/燕麦麸质
    70: ("调味品与油脂", None, "高饱和脂肪,反式脂肪风险,高脂", None),         # 氢化植物油/棕榈油
    71: (None, None, "高糖,高GI", None),                                    # 玉米糖浆/麦芽糊精
    72: ("水果与饮品", None, "高糖,浓缩果糖", None),                         # 苹果干/果脯干
}

# 2. 精选真实高频餐饮、药食冲突、高危毒素/致病菌与致敏原成分 (100 条)
# (name, category, hazard_level, purine, gi, common_allergen, allergen_code, clinical_tags, e_number, description)
CURATED_NEW_INGREDIENTS = [
    # --- 原料蔬菜 (22) ---
    ("西兰花", "原料蔬菜", 0, "LOW", "LOW", 0, None, "含维生素K,高钾", None,
     "十字花科深绿蔬菜，富含维生素K与钾，服用华法林期间应保持每日摄入量稳定"),
    ("羽衣甘蓝/芥蓝", "原料蔬菜", 0, "LOW", "LOW", 0, None, "含维生素K,高钾", None,
     "维生素K含量极高的深绿叶菜，可显著拮抗华法林抗凝效果，需平稳限量食用"),
    ("芹菜", "原料蔬菜", 0, "LOW", "LOW", 0, None, "高钾,高钠蔬菜", None,
     "富含钾及植物纤维的茎叶蔬菜，光敏性体质及高钾血症人群需留意"),
    ("青椒/彩椒", "原料蔬菜", 0, "LOW", "LOW", 0, None, "富含维生素C", None,
     "常见中餐配菜，富含维生素C，低嘌呤低升糖，适宜日常均衡膳食"),
    ("茄子", "原料蔬菜", 0, "LOW", "LOW", 0, None, "吸油高脂风险", None,
     "低嘌呤低GI蔬菜，但海绵结构极易吸油，红烧或油炸工艺会显著抬高脂肪负荷"),
    ("洋葱", "原料蔬菜", 0, "LOW", "LOW", 0, None, "低嘌呤低GI", None,
     "富含槲皮素与硫化物，有助抗氧化，但生食对胃黏膜及肠易激人群有一定刺激"),
    ("黄豆芽/绿豆芽", "原料蔬菜", 1, "MEDIUM", "LOW", 0, None, "生食致病菌高危,中嘌呤", None,
     "高湿发芽蔬菜易携带沙门氏菌与大肠埃希氏菌，餐饮加工必须彻底焯熟严禁生食"),
    ("红薯/番薯", "原料蔬菜", 0, "LOW", "MEDIUM", 0, None, "高钾,中GI", None,
     "优质薯类主食替代品，富含钾与膳食纤维，发黑斑病红薯含甘薯酮毒素严禁食用"),
    ("甜玉米", "原料蔬菜", 0, "LOW", "MEDIUM", 0, None, "中GI,霉变防黄曲霉", None,
     "谷蔬兼用品类，玉米储存受潮易滋生黄曲霉毒素与伏马菌素，应严控仓储湿度"),
    ("南瓜", "原料蔬菜", 0, "LOW", "MEDIUM", 0, None, "高钾,中GI", None,
     "富含β-胡萝卜素与钾离子，老南瓜升糖负荷中等，糖尿病患者建议计入主食换算"),
    ("苦瓜", "原料蔬菜", 0, "LOW", "LOW", 0, None, "低GI低嘌呤", None,
     "低能量低升糖蔬菜，适宜血糖与尿酸管理人群日常搭配"),
    ("秋葵", "原料蔬菜", 0, "LOW", "LOW", 0, None, "高草酸", None,
     "富含水溶性膳食纤维与粘液蛋白，含一定草酸，草酸钙结石患者建议沸水焯烫后食用"),
    ("竹笋/春笋", "原料蔬菜", 1, "LOW", "LOW", 0, None, "高草酸,天然毒素", None,
     "鲜竹笋含较高草酸及微量氰苷，烹饪前必须切薄片沸水焯煮去涩除毒"),
    ("鲜黄花菜", "原料蔬菜", 2, "LOW", "LOW", 0, None, "天然毒素,须彻底煮透", None,
     "鲜黄花菜含类秋水仙碱毒性成分，严禁生炒快烹，必须去蕊焯水浸泡煮透或改用干制品"),
    ("银耳/白木耳", "原料蔬菜", 2, "LOW", "LOW", 0, None, "米酵菌酸风险,禁久泡", None,
     "干银耳与变质鲜银耳泡发超4小时易滋生椰毒假单胞菌产生致命米酵菌酸，须现泡现煮"),
    ("金针菇/杏鲍菇", "原料蔬菜", 0, "MEDIUM", "LOW", 0, None, "中嘌呤,冷链生食高危", None,
     "常见食用菌，金针菇冷链包装曾多次检出单核细胞增生李斯特菌，务必彻底加热煮熟"),
    ("海带/紫菜", "原料蔬菜", 1, "MEDIUM", "LOW", 0, None, "高碘,高钾,中嘌呤", None,
     "藻类富含碘与钾，甲亢患者需严格限碘，痛风及高钾人群控制汤汁摄入"),
    ("魔芋", "原料蔬菜", 0, "LOW", "LOW", 0, None, "低GI低嘌呤", None,
     "富含葡甘聚糖，极低能量与升糖负荷，生魔芋有毒必须使用合规精粉成品"),
    ("韭菜/蒜苔", "原料蔬菜", 0, "LOW", "LOW", 0, None, "农残重点抽检", None,
     "高频风味蔬菜，历史上属于腐霉利等农药残留重点抽检品类，须严格农残快检与清洗"),
    ("生菜/油麦菜", "原料蔬菜", 1, "LOW", "LOW", 0, None, "冷链生食高危,含维生素K", None,
     "常用于沙拉及轻食生拌，易污染致病性大肠杆菌与李斯特菌，须专用消毒池清洗控温"),
    ("毛豆/青豆", "原料蔬菜", 0, "MEDIUM", "LOW", 1, "A06", "中嘌呤,大豆致敏原", None,
     "鲜食大豆荚果，属 GB 7718 大豆类致敏原(A06)，嘌呤中等，痛风缓解期可适量"),
    ("豆角/豇豆", "原料蔬菜", 2, "LOW", "LOW", 0, None, "天然毒素,须彻底煮透", None,
     "豆科鲜荚含皂苷与植物血凝素，大锅翻炒易受热不均，须沸水焯透并焖煮至无豆腥味"),

    # --- 水果与饮品 (18) ---
    ("西柚/葡萄柚", "水果与饮品", 2, "LOW", "LOW", 0, None, "CYP3A4强抑制,药食高危", None,
     "含呋喃香豆素强效抑制肠道CYP3A4酶，可使他汀类、地平类降压药及免疫抑制剂血药浓度倍增"),
    ("香蕉", "水果与饮品", 0, "LOW", "MEDIUM", 0, None, "高钾,高糖", None,
     "典型高钾水果，服用普利/沙坦类降压药或螺内酯等保钾利尿剂及肾功能不全者慎大量食用"),
    ("橙子/柑橘", "水果与饮品", 0, "LOW", "LOW", 0, None, "高钾,富含维生素C", None,
     "富含维C与钾离子，部分苦橙/柚类杂交品种同样具一定CYP3A4代谢干扰风险"),
    ("芒果", "水果与饮品", 1, "LOW", "MEDIUM", 1, None, "常见水果致敏原,高糖", None,
     "漆树科热带水果，果皮及果肉含漆酚类致敏蛋白，易诱发口周皮炎或速发型过敏"),
    ("猕猴桃", "水果与饮品", 1, "LOW", "LOW", 1, None, "高钾,水果致敏原", None,
     "含猕猴桃碱(Actinidin)常见水果致敏原，且钾含量较高，过敏及高钾人群慎选"),
    ("草莓", "水果与饮品", 0, "LOW", "LOW", 0, None, "冷链生食高危", None,
     "低升糖浆果，表皮娇嫩易残留诺如病毒及农残，鲜食及烘焙装饰前必须流水充分洗净"),
    ("苹果", "水果与饮品", 0, "LOW", "LOW", 0, None, "低GI低嘌呤", None,
     "低升糖温和水果，去核食用（苹果籽含微量苦杏仁苷）安全度高"),
    ("柠檬/青柠", "水果与饮品", 0, "LOW", "LOW", 0, None, "富含维生素C", None,
     "高有机酸与维C柑橘类水果，常规调饮安全，但酸性环境切勿与苯甲酸钠长期高温共处"),
    ("西瓜", "水果与饮品", 0, "LOW", "HIGH", 0, None, "高GI,冷链防切块变质", None,
     "升糖指数高(GI≈72)，鲜切西瓜常温极易滋生致病菌，切配后须4℃以下冷藏并于2小时内食用"),
    ("葡萄/提子", "水果与饮品", 0, "LOW", "MEDIUM", 0, None, "高糖", None,
     "含较高葡萄糖与果糖，糖尿病及控糖人群建议控制单次摄入量"),
    ("咖啡/浓缩咖啡", "水果与饮品", 1, "LOW", "LOW", 0, None, "含咖啡因,失眠与心悸关注", None,
     "含咖啡因，与茶碱类、喹诺酮类抗菌药(左氧氟沙星/环丙沙星)合用可加剧神经兴奋与心悸"),
    ("浓茶/绿茶", "水果与饮品", 0, "LOW", "LOW", 0, None, "含咖啡因,含鞣酸,含维生素K", None,
     "含鞣酸及咖啡因，易与铁剂沉淀影响吸收，大量浓绿茶亦含维生素K可干扰华法林"),
    ("奶茶/植脂末饮品", "水果与饮品", 1, "LOW", "HIGH", 1, "A07", "含咖啡因,高糖,高脂,高钙螯合药物", None,
     "多含乳蛋白/植脂末、添加糖与茶碱，兼具高糖、反式脂肪关注及与喹诺酮/左甲状腺素螯合风险"),
    ("啤酒", "水果与饮品", 2, "HIGH", "HIGH", 1, "A01", "含酒精,高嘌呤,双硫仑禁忌", None,
     "含乙醇及大量鸟苷嘌呤，痛风急性期严禁饮用；与头孢类、甲硝唑合用可致致命双硫仑样反应"),
    ("白酒/黄酒", "水果与饮品", 2, "LOW", "LOW", 0, None, "含酒精,双硫仑禁忌,肝毒性协同", None,
     "酒精饮品与头孢菌素、甲硝唑、镇静安眠药及对乙酰氨基酚合用具有严重临床禁忌"),
    ("红酒/果酒", "水果与饮品", 2, "LOW", "MEDIUM", 0, None, "含酒精,含酪胺,双硫仑禁忌", None,
     "含乙醇、亚硫酸盐及酪胺，除双硫仑禁忌外，与单胺氧化酶抑制剂/异烟肼合用可致高血压危象"),
    ("碳酸饮料/可乐", "水果与饮品", 1, "LOW", "HIGH", 0, None, "高糖,高磷,含咖啡因", None,
     "典型高游离糖与磷酸盐饮品，过量摄入促进尿酸生成并加重血糖与钙磷代谢负担"),
    ("椰奶/椰浆", "水果与饮品", 0, "LOW", "LOW", 0, None, "高饱和脂肪,高脂", None,
     "植物基饮品无乳糖，但饱和脂肪酸含量高，血脂异常及心血管风险人群宜控量"),

    # --- 肉禽蛋类 (12) ---
    ("牛腩/肥牛", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, None, "高饱和脂肪,高脂,中嘌呤", None,
     "脂肪含量较高的红肉部位，高脂饮食可能显著改变部分口服降脂/抗真菌药吸收曲线"),
    ("五花肉/猪蹄", "肉禽蛋类", 1, "MEDIUM", "LOW", 0, None, "高脂,高饱和脂肪,高胆固醇", None,
     "高饱和脂肪与高能量肉类，高血脂、冠心病及胆囊疾病人群应限制频率与份量"),
    ("鸡翅/鸡腿", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, None, "中嘌呤,生熟防弯曲菌", None,
     "禽肉带皮部位脂肪偏高，生禽肉表面空肠弯曲菌与沙门氏菌检出率高，须中心烧透至≥74℃"),
    ("鹅肉", "肉禽蛋类", 0, "HIGH", "LOW", 0, None, "高嘌呤,高脂", None,
     "嘌呤及脂肪含量高于普通鸡胸肉，高尿酸血症与痛风发作期建议回避"),
    ("动物血/鸭血", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, None, "高铁,中嘌呤", None,
     "富含血红素铁的动物血制品，补铁效率高但须采购正规检疫产品并彻底煮沸杀菌"),
    ("猪肚/肥肠", "肉禽蛋类", 1, "HIGH", "LOW", 0, None, "高胆固醇,高嘌呤,高脂", None,
     "畜禽副产品内脏类，胆固醇与嘌呤负荷显著高于瘦肉，痛风与高血脂人群慎食"),
    ("培根/午餐肉", "肉禽蛋类", 2, "MEDIUM", "LOW", 0, None, "高钠,高脂,亚硝酸盐关注", None,
     "高度加工肉制品(NOVA-4)，通常含亚硝酸钠、磷酸盐及高钠盐，忌与高胺海鲜同烹"),
    ("鸭蛋", "肉禽蛋类", 0, "LOW", "LOW", 1, "A03", "蛋类致敏原,高胆固醇", None,
     "常见蛋类致敏原(A03)，须彻底加热煮熟防范沙门氏菌污染"),
    ("皮蛋/松花蛋", "肉禽蛋类", 1, "LOW", "LOW", 1, "A03", "高钠,蛋类致敏原,重金属关注", None,
     "碱渍再制蛋，钠含量显著升高，须选用国标无铅工艺合格产品，蛋过敏及高血压人群慎食"),
    ("咸鸭蛋", "肉禽蛋类", 1, "LOW", "LOW", 1, "A03", "高钠,高胆固醇,蛋类致敏原", None,
     "高盐腌制蛋制品，单枚钠含量常超每日推荐量一半，高血压与肾病患者严控"),
    ("鹌鹑蛋", "肉禽蛋类", 0, "LOW", "LOW", 1, "A03", "蛋类致敏原,高胆固醇", None,
     "属 GB 7718 蛋类致敏原(A03)，对鸡蛋过敏者存在高度交叉致敏风险"),
    ("肉松/肉脯", "肉禽蛋类", 1, "MEDIUM", "MEDIUM", 0, None, "高钠,高糖", None,
     "深加工脱水肉零食，普遍添加较多食盐、白砂糖及酱油，注意钠与隐性大豆/麸质风险"),

    # --- 水产海鲜 (11) ---
    ("螃蟹/梭子蟹", "水产海鲜", 2, "HIGH", "LOW", 1, "A02", "甲壳致敏原,高嘌呤,高胆固醇,弧菌高危", None,
     "GB 7718 甲壳纲强致敏原(A02)，蟹黄胆固醇与嘌呤极高；死蟹极易产组胺及副溶血弧菌严禁食用"),
    ("小龙虾", "水产海鲜", 1, "HIGH", "LOW", 1, "A02", "甲壳致敏原,高嘌呤,须彻底煮透", None,
     "甲壳纲水产(A02)，高嘌呤且存在肺吸虫及横纹肌溶解偶发报告，须活体洗净彻底烧熟"),
    ("虾皮/海米", "水产海鲜", 1, "HIGH", "LOW", 1, "A02", "高钠,高嘌呤,甲壳致敏原,亚硝胺关注", None,
     "浓缩干制甲壳类(A02)，钠与嘌呤极高且易受潮产生挥发性胺类，高血压与痛风者严控"),
    ("鲭鱼/青花鱼", "水产海鲜", 2, "HIGH", "LOW", 1, "A04", "组胺风险,高嘌呤,冷链高危", None,
     "典型青皮红肉高组氨酸鱼类(A04)，常温暴露极易被细菌脱羧生成耐热组胺引发类过敏中毒"),
    ("金枪鱼", "水产海鲜", 2, "HIGH", "LOW", 1, "A04", "组胺风险,重金属汞关注,高嘌呤", None,
     "大型远洋青皮鱼类(A04)，冷链断链易生成组胺且大型捕食鱼存在甲基汞富集风险，孕妇限食"),
    ("秋刀鱼", "水产海鲜", 2, "HIGH", "LOW", 1, "A04", "组胺风险,高嘌呤,冷链高危", None,
     "高组氨酸海洋鱼类(A04)，须全程≤4℃冷链保存，不新鲜鱼体即使高温烤熟组胺亦无法破坏"),
    ("鳕鱼/龙利鱼", "水产海鲜", 0, "MEDIUM", "LOW", 1, "A04", "鱼类致敏原", None,
     "白肉低脂海鱼(A04)，优质蛋白来源，注意核查进货凭证防范廉价油鱼(含蜡酯致腹泻)冒充"),
    ("鱿鱼/章鱼", "水产海鲜", 1, "HIGH", "LOW", 1, None, "高嘌呤,高胆固醇,软体致敏", None,
     "头足类软体水产，嘌呤与胆固醇含量高，部分海鲜过敏及痛风高尿酸患者应回避"),
    ("牡蛎/生蚝", "水产海鲜", 2, "HIGH", "LOW", 1, None, "诺如/弧菌高危,高嘌呤,软体致敏", None,
     "滤食性双壳贝类，生食存在极高诺如病毒与创伤弧菌感染风险，肝病及免疫低下人群严禁生吃"),
    ("鳗鱼/黄鳝", "水产海鲜", 1, "MEDIUM", "LOW", 1, "A04", "高脂,组胺风险", None,
     "鱼类致敏原(A04)，死鳝鱼体内组氨酸迅速转化为组胺，餐饮加工必须活杀现烹"),
    ("干贝/瑶柱", "水产海鲜", 1, "HIGH", "LOW", 1, None, "高嘌呤,高钠", None,
     "干制扇贝闭壳肌，嘌呤含量极高(>350mg/100g)，痛风与高尿酸人群煲汤严禁添加"),

    # --- 坚果谷物 (12) ---
    ("湿米粉/河粉", "坚果谷物", 2, "LOW", "HIGH", 0, None, "米酵菌酸风险,冷链高危,高GI", None,
     "散装湿淀粉制品在高温潮湿环境下极易污染椰毒假单胞菌产生致命耐热米酵菌酸，须冷藏当日用完"),
    ("糙米/全麦", "坚果谷物", 0, "LOW", "MEDIUM", 1, "A01", "含麸质,高钾", None,
     "全谷物保留麸皮富含膳食纤维与钾，全麦含小麦麸质(A01)，乳糜泻及麸质不耐受者慎选"),
    ("糯米/年糕", "坚果谷物", 0, "LOW", "HIGH", 0, None, "高GI", None,
     "支链淀粉占比极高，消化后血糖上升极快(GI>85)且黏滞不易消化，糖尿病及消化弱者控量"),
    ("粉丝/红薯粉", "坚果谷物", 0, "LOW", "HIGH", 0, None, "高GI,明矾铝残留关注", None,
     "纯淀粉条类高升糖主食，选购须查验合格证明防范违规超标使用含铝膨松剂(硫酸铝钾)"),
    ("意面/通心粉", "坚果谷物", 0, "LOW", "MEDIUM", 1, "A01", "含麸质", None,
     "硬粒小麦制品属含麸质谷物(A01)，升糖指数中等低于精白面条"),
    ("玉米淀粉/马铃薯淀粉", "坚果谷物", 0, "LOW", "HIGH", 0, None, "高GI", None,
     "勾芡与烘焙常用精制淀粉，无麸质但升糖负荷高，糖尿病患者注意浓芡汁摄入"),
    ("巴旦木/扁桃仁", "坚果谷物", 1, "LOW", "LOW", 1, "A08", "树坚果强致敏原,高脂", None,
     "GB 7718 树坚果类强致敏原(A08)，甜杏仁可安全食用，切勿误食未脱毒苦杏仁(含苦杏仁苷)"),
    ("腰果", "坚果谷物", 1, "LOW", "LOW", 1, "A08", "树坚果强致敏原,高脂", None,
     "漆树科树坚果强致敏原(A08)，儿童坚果过敏中重症比例较高，须严格防交叉污染"),
    ("开心果", "坚果谷物", 1, "LOW", "LOW", 1, "A08", "树坚果强致敏原,高钾,防黄曲霉毒素", None,
     "树坚果类致敏原(A08)，且与腰果存在高交叉致敏性，储存受潮易滋生黄曲霉毒素"),
    ("松子/榛子", "坚果谷物", 1, "LOW", "LOW", 1, "A08", "树坚果强致敏原,高脂", None,
     "高油脂树坚果(A08)，坚果过敏人群严禁食用，开封久置易油脂氧化酸败"),
    ("白果/银杏", "坚果谷物", 2, "LOW", "LOW", 0, None, "天然毒素,儿童严禁多食", None,
     "含银杏酸、氢氰酸前体及4'-甲氧基吡哆醇神经毒素，严禁生食，必须去芯煮透且成人每次≤10粒"),
    ("红豆/绿豆/鹰嘴豆", "坚果谷物", 0, "MEDIUM", "LOW", 0, None, "中嘌呤,高钾", None,
     "低GI杂豆类，钾及植物蛋白含量丰富，高钾血症及痛风急性期注意控制份量"),

    # --- 豆制品 (5) ---
    ("豆浆", "豆制品", 1, "MEDIUM", "LOW", 1, "A06", "大豆致敏原,天然毒素,须彻底煮透", None,
     "生豆浆含皂苷与胰蛋白酶抑制剂，加热至80℃易假沸，必须真沸腾持续煮沸≥5~10分钟防中毒"),
    ("腐竹/油豆皮", "豆制品", 0, "MEDIUM", "LOW", 1, "A06", "大豆致敏原,高脂,中嘌呤", None,
     "浓缩大豆蛋白制品(A06)，脂肪与嘌呤均高于嫩豆腐，采购严防非法吊白块漂白"),
    ("豆干/千张", "豆制品", 0, "MEDIUM", "LOW", 1, "A06", "大豆致敏原,高钠", None,
     "卤制浓缩豆制品(A06)，钠盐含量较高且常温易腐败变质，须冷藏避光存放"),
    ("油豆腐/豆腐泡", "豆制品", 0, "MEDIUM", "LOW", 1, "A06", "大豆致敏原,高脂", None,
     "油炸豆制品(A06)，油脂含量显著升高，血脂异常及控重人群限量"),
    ("纳豆/味噌", "豆制品", 1, "MEDIUM", "LOW", 1, "A06", "大豆致敏原,含维生素K,高钠,含酪胺", None,
     "发酵大豆制品(A06)，纳豆含极高维生素K2强拮抗华法林，且发酵产酪胺忌与单胺氧化酶抑制剂同用"),

    # --- 乳制品 (5) ---
    ("酸奶/发酵乳", "乳制品", 0, "LOW", "LOW", 1, "A07", "高钙螯合药物,冷链高危,乳蛋白致敏", None,
     "发酵乳制品(A07)，虽乳糖部分降解但仍含乳蛋白及高钙离子，服左氧氟沙星/左甲状腺素须间隔2小时"),
    ("炼乳", "乳制品", 1, "LOW", "HIGH", 1, "A07", "高糖,乳蛋白致敏,含乳糖", None,
     "浓缩加糖乳制品(A07)，游离糖极高，糖尿病及乳蛋白过敏人群慎用"),
    ("全脂奶粉", "乳制品", 0, "LOW", "LOW", 1, "A07", "高钙螯合药物,乳蛋白致敏,含乳糖", None,
     "烘焙与饮品高频隐性乳制品载体(A07)，冲调后须严防阪崎克罗诺杆菌及常温久置变质"),
    ("淡奶油/淡奶", "乳制品", 1, "LOW", "LOW", 1, "A07", "高脂,高饱和脂肪,乳蛋白致敏", None,
     "高乳脂烘焙及港式茶饮原料(A07)，饱和脂肪与热量偏高，心血管及乳过敏人群注意"),
    ("冰淇淋/雪糕", "乳制品", 1, "LOW", "HIGH", 1, "A07", "高糖,冷链高危,乳蛋白致敏", None,
     "冷冻乳制品(A07)，融化后二次冷冻极易滋生李斯特菌与金黄色葡萄球菌，严禁化冻复冻"),

    # --- 调味品与油脂 (14) ---
    ("料酒/黄酒调味", "调味品与油脂", 1, "LOW", "LOW", 0, None, "含酒精,双硫仑禁忌,高钠", None,
     "含乙醇(通常10%~15%)及食盐，若未充分挥发残留酒精可与头孢菌素/甲硝唑发生双硫仑样反应"),
    ("蚝油", "调味品与油脂", 1, "MEDIUM", "LOW", 1, None, "高钠,隐性贝类/麸质", None,
     "牡蛎熬制复合调味品，高钠且含贝类蛋白、小麦淀粉与谷氨酸钠，开封后必须冷藏防发霉变质"),
    ("陈醋/米醋", "调味品与油脂", 0, "LOW", "LOW", 0, None, "酸性调味,部分含谷物麸质", None,
     "传统酿造食醋，低脂低糖低嘌呤，有助减盐控血糖；纯小麦酿造醋需留意极端麸质过敏者"),
    ("豆瓣酱/辣椒酱", "调味品与油脂", 1, "LOW", "LOW", 1, "A06", "高钠,大豆致敏原,隐性麸质", None,
     "川湘菜核心发酵酱料，钠含量极高且多含蚕豆/大豆(A06)及小麦粉(A01)，蚕豆病(G6PD)者忌蚕豆瓣"),
    ("芝麻酱/麻酱", "调味品与油脂", 1, "LOW", "LOW", 1, None, "种子致敏原,高脂,防黄曲霉毒素", None,
     "火锅拌面高频酱料，含强芝麻致敏原及高油脂，且易掺入花生酱引发隐性花生过敏风险"),
    ("花生酱", "调味品与油脂", 1, "LOW", "LOW", 1, "A05", "花生强致敏原,高脂,防黄曲霉毒素", None,
     "GB 7718 花生强致敏原(A05)典型隐性载体，常见于拌面、沙茶酱与烘焙夹心，严防误食"),
    ("番茄酱/沙司", "调味品与油脂", 0, "LOW", "MEDIUM", 0, None, "高糖,高钠", None,
     "番茄浓缩调味酱，常添加较多白砂糖与食盐，控糖及控钠人群需留意配料表排位"),
    ("沙拉酱/蛋黄酱", "调味品与油脂", 1, "LOW", "LOW", 1, "A03", "蛋类致敏原,高脂,冷链高危", None,
     "以植物油和蛋黄乳化制成，属蛋类致敏原(A03)隐性载体且高脂，自制生蛋黄酱具沙门氏菌高风险"),
    ("黑胡椒/白胡椒", "调味品与油脂", 0, "LOW", "LOW", 0, None, "辛香刺激", None,
     "常见天然香辛料，低钠低糖，胡椒碱对部分胃食管反流患者有轻度刺激"),
    ("咖喱粉/咖喱块", "调味品与油脂", 1, "LOW", "LOW", 0, None, "高脂,高钠,隐性麸质", None,
     "复合香辛调味块，常含棕榈油、小麦粉及食盐，心血管及麸质过敏者注意核对成分表"),
    ("鸡精/鲜味剂", "调味品与油脂", 1, "HIGH", "LOW", 0, None, "高钠,高嘌呤", None,
     "含谷氨酸钠、5'-呈味核苷酸二钠及食盐，钠含量高且核苷酸代谢产尿酸，痛风与高血压者减量"),
    ("猪油/牛油", "调味品与油脂", 1, "LOW", "LOW", 0, None, "高饱和脂肪,高脂,高胆固醇", None,
     "动物油脂饱和脂肪酸与胆固醇占比高，高血脂、动脉粥样硬化及冠心病人群应严格限量"),
    ("橄榄油/菜籽油", "调味品与油脂", 0, "LOW", "LOW", 0, None, "高脂", None,
     "富含单不饱和脂肪酸的优质植物油，仍属高能量油脂，每日总烹调油建议控制在25~30g"),
    ("鱼露/虾酱", "调味品与油脂", 1, "HIGH", "LOW", 1, "A04", "高钠,高嘌呤,组胺风险,鱼类致敏原", None,
     "鱼虾发酵调味液，兼具鱼类/甲壳致敏原、极高钠盐、高嘌呤及发酵组胺/酪胺风险"),
]

# 3. 从 food_additive_standard 权威库自动抽取高频合规食品添加剂 (优先覆盖实际餐饮/包装食品最高频的 58 种)
SELECTED_ADDITIVE_NAMES = [
    # 护色/防腐/漂白与亚硫酸盐
    "亚硝酸钾", "硝酸钠", "硝酸钾", "二氧化硫", "焦亚硫酸钠", "亚硫酸钠",
    "山梨酸", "苯甲酸", "脱氢乙酸钠", "丙酸钙", "丙酸钠", "对羟基苯甲酸乙酯",
    "乳酸链球菌素", "纳他霉素",
    # 合成与天然着色剂
    "柠檬黄", "胭脂红", "诱惑红", "亮蓝", "苋菜红", "靛蓝", "赤藓红",
    "二氧化钛", "β-胡萝卜素", "姜黄素", "红曲红", "焦糖色",
    # 甜味剂与糖醇
    "安赛蜜", "甜蜜素", "三氯蔗糖", "糖精钠", "甜菊糖苷", "赤藓糖醇",
    "木糖醇", "山梨糖醇", "麦芽糖醇", "纽甜",
    # 磷酸盐/水分保持剂/膨松剂
    "磷酸", "三聚磷酸钠", "焦磷酸钠", "六偏磷酸钠", "磷酸氢二钾",
    "碳酸氢钠", "硫酸铝钾", "葡萄糖酸-δ-内酯",
    # 增味剂/酸度调节剂/抗氧化剂
    "谷氨酸钠", "5'-呈味核苷酸二钠", "特丁基对苯二酚", "丁基羟基茴香醚",
    "二丁基羟基甲苯", "没食子酸丙酯", "抗坏血酸", "抗坏血酸钠",
    "乳酸", "苹果酸", "富马酸",
    # 增稠剂/乳化剂/稳定剂
    "卡拉胶", "黄原胶", "瓜尔胶", "果胶", "羧甲基纤维素钠",
    "单,双甘油脂肪酸酯", "单双甘油脂肪酸酯", "羟丙基二淀粉磷酸酯", "硬脂酰乳酸钠,硬脂酰乳酸钙",
]


def build_additive_entry(name, rec):
    risk = rec["risk_level"]
    overexp = rec["efsa_overexposure"]
    func = rec["functional_class"] or "食品添加剂"
    e_num = rec["e_number"] or None
    adi = rec["efsa_adi"]
    max_sum = rec["gb2760_max_summary"]
    warnings = rec["health_warnings"]

    if risk == "C":
        hazard_level = 3
    elif risk == "B" or overexp == "high":
        hazard_level = 2
    elif overexp == "moderate":
        hazard_level = 1
    else:
        hazard_level = 1 if any(k in func for k in ("防腐", "着色", "甜味", "漂白", "护色", "膨松")) else 0

    tags = []
    if risk == "C":
        tags.append("国标高危严控")
    if overexp == "high":
        tags.append("EFSA高过暴露")
    elif overexp == "moderate":
        tags.append("EFSA中等过暴露")
    if "防腐" in func:
        tags.append("防腐剂叠加关注")
    if "着色" in func:
        tags.append("着色剂关注")
    if "甜味" in func:
        tags.append("代糖甜味剂")
    if "亚硫酸" in name or "二氧化硫" in name:
        tags.append("哮喘/亚硫酸盐敏感")
    if "磷酸" in name:
        tags.append("高磷负荷")
    if "钠" in name:
        tags.append("含钠添加剂")
    if "铝" in name:
        tags.append("铝蓄积风险")
    if "谷氨酸钠" in name or "核苷酸" in name:
        tags.append("高钠")
    purine = "HIGH" if "核苷酸" in name else "LOW"

    desc_parts = [f"[{func}]"]
    if e_num:
        desc_parts.append(f"国际编码 {e_num}")
    if adi:
        desc_parts.append(f"EFSA基准: {adi}")
    if max_sum:
        short_max = max_sum[:120] + ("…" if len(max_sum) > 120 else "")
        desc_parts.append(f"GB 2760参考: {short_max}")
    if warnings:
        desc_parts.append(f"提示: {warnings[:80]}")
    desc = "；".join(desc_parts)[:480]

    display_name = f"{name}({e_num})" if (e_num and e_num not in name) else name
    return (
        display_name,
        "食品添加剂",
        hazard_level,
        purine,
        "LOW",
        0,
        None,
        ",".join(dict.fromkeys(tags))[:190] or func,
        e_num,
        desc,
    )


def main():
    add_map = load_additive_standards_from_mysql()
    print(f"[ETL] Loaded {len(add_map)} permitted additives from food_additive_standard.")

    # 匹配选定高频添加剂（排除已存在于 1..72 的 亚硝酸钠/日落黄/山梨酸钾/苯甲酸钠/柠檬酸/阿斯巴甜/异抗坏血酸钠/大豆卵磷脂）
    already_in_existing = {"亚硝酸钠", "日落黄", "山梨酸钾", "苯甲酸钠", "柠檬酸", "阿斯巴甜", "异抗坏血酸钠", "大豆卵磷脂"}
    additive_entries = []
    seen_add = set()
    for target in SELECTED_ADDITIVE_NAMES:
        if target in already_in_existing or target in seen_add:
            continue
        rec = add_map.get(target)
        if not rec:
            # 尝试前缀/包含模糊匹配
            for k, v in add_map.items():
                if target in k and k not in already_in_existing and k not in seen_add:
                    rec = v
                    break
        if rec and rec["cn_name"] not in seen_add and rec["cn_name"] not in already_in_existing:
            seen_add.add(rec["cn_name"])
            additive_entries.append(build_additive_entry(rec["cn_name"], rec))

    # 如果还有空余，补充一批高关注 B 级且带 E 编码的合规添加剂直到满 60 条
    if len(additive_entries) < 60:
        for k, rec in add_map.items():
            if len(additive_entries) >= 60:
                break
            if k in seen_add or k in already_in_existing:
                continue
            if not rec["e_number"]:
                continue
            if rec["risk_level"] in ("C", "B") or rec["efsa_overexposure"] in ("high", "moderate"):
                seen_add.add(k)
                additive_entries.append(build_additive_entry(k, rec))

    print(f"[ETL] Selected {len(CURATED_NEW_INGREDIENTS)} curated food ingredients + {len(additive_entries)} GB 2760/EFSA additives.")

    lines = [
        "-- =============================================================================",
        "-- FoodSurveillance 食品成分与添加剂特征库系统补强脚本 (幂等可重入)",
        "-- 1. 扩展 food_ingredient 表字段：allergen_code / clinical_tags / additive_e_number",
        "-- 2. 清洗既有 60 条成分分类 (拆出「调味品与油脂」「水果与饮品」) 并补齐特征标签",
        f"-- 3. 补齐 {len(CURATED_NEW_INGREDIENTS)} 条真实高频食材/药食/毒素/致敏原成分 + {len(additive_entries)} 条权威 GB 2760/EFSA 添加剂",
        "-- =============================================================================",
        "USE food_surveillance_db;",
        "SET NAMES utf8mb4;",
        "",
        "-- 1. 幂等扩展 food_ingredient 特征字段",
        "SET @col_ac := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_ingredient' AND COLUMN_NAME = 'allergen_code');",
        "SET @sql_ac := IF(@col_ac = 0, 'ALTER TABLE food_ingredient ADD COLUMN allergen_code VARCHAR(16) NULL COMMENT ''GB 7718-2025 强制致敏原代码(A01~A08)'' AFTER common_allergen', 'SELECT 1');",
        "PREPARE stmt FROM @sql_ac; EXECUTE stmt; DEALLOCATE PREPARE stmt;",
        "",
        "SET @col_ct := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_ingredient' AND COLUMN_NAME = 'clinical_tags');",
        "SET @sql_ct := IF(@col_ct = 0, 'ALTER TABLE food_ingredient ADD COLUMN clinical_tags VARCHAR(200) NULL COMMENT ''临床与代谢风控标签(逗号分隔)'' AFTER allergen_code', 'SELECT 1');",
        "PREPARE stmt FROM @sql_ct; EXECUTE stmt; DEALLOCATE PREPARE stmt;",
        "",
        "SET @col_en := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_ingredient' AND COLUMN_NAME = 'additive_e_number');",
        "SET @sql_en := IF(@col_en = 0, 'ALTER TABLE food_ingredient ADD COLUMN additive_e_number VARCHAR(32) NULL COMMENT ''关联国标/国际添加剂E编码'' AFTER clinical_tags', 'SELECT 1');",
        "PREPARE stmt FROM @sql_en; EXECUTE stmt; DEALLOCATE PREPARE stmt;",
        "",
        "-- 2. 清洗既有 60 条记录分类并补齐致敏原代码、临床风控标签与 E 编码（不改动任何既有 ID）",
    ]

    for ing_id, (new_cat, a_code, c_tags, e_num) in sorted(EXISTING_UPDATES.items()):
        set_clauses = []
        if new_cat:
            set_clauses.append(f"category = {sql_str(new_cat)}")
        set_clauses.append(f"allergen_code = {sql_str(a_code)}")
        set_clauses.append(f"clinical_tags = {sql_str(c_tags)}")
        set_clauses.append(f"additive_e_number = {sql_str(e_num)}")
        lines.append(f"UPDATE food_ingredient SET {', '.join(set_clauses)} WHERE id = {ing_id};")

    lines.append("")
    lines.append("-- 3. 幂等写入精选真实高频食材、药食冲突载体、高危毒素/致病菌食材与 GB 2760/EFSA 添加剂")

    all_new = CURATED_NEW_INGREDIENTS + additive_entries
    seen_names = set()
    inserted_count = 0
    for item in all_new:
        name, cat, h_lvl, purine, gi, allergen, a_code, c_tags, e_num, desc = item
        if name in seen_names:
            continue
        seen_names.add(name)
        inserted_count += 1
        lines.append(
            "INSERT INTO food_ingredient "
            "(name, category, hazard_level, purine_level, glycemic_index, common_allergen, allergen_code, clinical_tags, additive_e_number, description) "
            f"SELECT {sql_str(name)}, {sql_str(cat)}, {int(h_lvl)}, {sql_str(purine)}, {sql_str(gi)}, {int(allergen)}, "
            f"{sql_str(a_code)}, {sql_str(c_tags)}, {sql_str(e_num)}, {sql_str(desc)} "
            f"FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM food_ingredient WHERE name = {sql_str(name)});"
        )

    lines.append("")
    OUT_SQL.parent.mkdir(parents=True, exist_ok=True)
    OUT_SQL.write_text("\n".join(lines), encoding="utf-8")
    print(f"[ETL] Wrote {OUT_SQL} ({OUT_SQL.stat().st_size / 1024:.1f} KB, {inserted_count} new unique ingredients).")


if __name__ == "__main__":
    main()
