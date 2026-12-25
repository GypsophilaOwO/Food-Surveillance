#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
中英双语食安词典映射器：
将中文菜品名称、地方美食、配料表、GB 2760 食品添加剂与现场巡检违规描述，
对齐到多模态深度学习模型英文词表空间，同时为 Token Attention 提供精准可读的中文解释标签。
"""

import json
import os
import re
from contextvars import ContextVar
from typing import Dict, List, Optional

_AUTO_DICT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "cn_en_auto_dict.json")
try:
    if os.path.exists(_AUTO_DICT_PATH):
        with open(_AUTO_DICT_PATH, "r", encoding="utf-8") as _f:
            _RAW_AUTO_DICT: Dict[str, str] = json.load(_f)
        # 按词长降序保留 >=2 字的官方食物成分中英映射
        AUTO_CN_EN_ITEMS = sorted(
            [(k, v) for k, v in _RAW_AUTO_DICT.items() if len(k) >= 2 and v],
            key=lambda x: len(x[0]),
            reverse=True,
        )
    else:
        AUTO_CN_EN_ITEMS = []
except Exception:
    AUTO_CN_EN_ITEMS = []

ZH_TO_EN_FOOD_DICT: Dict[str, str] = {
    # 基础食材、蔬菜、豆类、水果
    "菠菜": "spinach high oxalate",
    "豆腐": "tofu soybeans soy calcium",
    "豆干": "dried tofu soybeans soy calcium",
    "千张": "tofu sheet soybeans soy",
    "腐竹": "yuba bean curd soybeans",
    "大豆": "soybeans soy",
    "黄豆": "soybeans soy",
    "黑豆": "black soybeans soy",
    "毛豆": "edamame soybeans soy",
    "豆浆": "soy milk soybeans",
    "酱油": "soy sauce soybeans wheat",
    "生抽": "light soy sauce soybeans wheat",
    "老抽": "dark soy sauce soybeans wheat",
    "四季豆": "green beans string beans",
    "扁豆": "flat beans green beans",
    "油豆角": "green beans string beans",
    "蚕豆": "fava broad beans",
    "西红柿": "tomato",
    "番茄": "tomato",
    "土豆": "potato starch",
    "马铃薯": "potato starch",
    "木耳": "wood ear fungus mushroom",
    "香菇": "shiitake mushroom",
    "金针菇": "enoki mushroom",
    "莲藕": "lotus root",
    "白菜": "chinese cabbage",
    "生菜": "lettuce green salad fresh",
    "黄瓜": "cucumber fresh salad",
    "萝卜": "radish vegetable",
    "胡萝卜": "carrot vegetable",
    "茄子": "eggplant",
    "西蓝花": "broccoli vegetable",
    "花菜": "cauliflower vegetable",
    "紫菜": "seaweed laver",
    "海带": "kelp seaweed",
    "草莓": "strawberry fruit",
    "芒果": "mango fruit",
    "柠檬": "lemon citrus",
    "苹果": "apple fruit",

    # 水产海鲜与高致敏海产
    "海虾": "shrimp prawns crustaceans seafood",
    "基围虾": "shrimp prawns crustaceans seafood",
    "小龙虾": "crayfish crustaceans seafood",
    "虾仁": "shrimp prawns crustaceans seafood",
    "虾皮": "dried shrimp crustaceans seafood",
    "虾": "shrimp crustaceans seafood",
    "螃蟹": "crab crustaceans seafood",
    "蟹黄": "crab roe crustaceans seafood",
    "蟹": "crab crustaceans seafood",
    "三文鱼": "salmon raw fish seafood",
    "刺身": "sashimi raw seafood fish",
    "生蚝": "oyster molluscs shellfish seafood raw",
    "牡蛎": "oyster molluscs shellfish seafood",
    "扇贝": "scallop molluscs shellfish seafood",
    "蛤蜊": "clam molluscs shellfish seafood",
    "鱿鱼": "squid molluscs seafood",
    "八爪鱼": "octopus molluscs seafood",
    "贝": "molluscs shellfish seafood",
    "带鱼": "hairtail fish seafood",
    "鳕鱼": "cod fish seafood",
    "鲈鱼": "sea bass fish seafood",
    "草鱼": "fish freshwater seafood",
    "酸菜鱼": "fish pickled vegetable spicy",
    "烤鱼": "grilled fish spicy",
    "水煮鱼": "boiled fish chili oil",
    "鱼": "fish seafood",
    "生鲜": "raw fresh seafood",

    # 蛋奶、坚果、谷物致敏原
    "鲜牛奶": "fresh milk dairy",
    "纯牛奶": "whole milk dairy",
    "牛奶": "milk dairy",
    "全脂奶粉": "whole milk powder dairy",
    "脱脂奶粉": "skim milk powder dairy",
    "奶粉": "milk powder dairy",
    "稀奶油": "cream milk dairy",
    "植物奶油": "hydrogenated vegetable oil cream",
    "植脂末": "non dairy creamer hydrogenated vegetable oil",
    "奶油": "cream milk dairy",
    "黄油": "butter milk dairy",
    "奶酪": "cheese milk dairy",
    "芝士": "cheese milk dairy",
    "乳清蛋白": "whey protein milk dairy",
    "酪蛋白": "casein milk dairy",
    "酸奶": "yogurt milk dairy",
    "炼乳": "condensed milk sugar dairy",
    "鸡蛋": "eggs egg",
    "咸蛋": "salted egg eggs sodium",
    "蛋清": "egg white eggs",
    "蛋黄": "egg yolk eggs",
    "花生碎": "peanuts peanut crushed",
    "花生酱": "peanut butter peanuts",
    "花生油": "peanut oil peanuts",
    "花生": "peanuts peanut",
    "核桃": "walnuts tree nuts",
    "杏仁": "almonds tree nuts",
    "扁桃仁": "almonds tree nuts",
    "腰果": "cashews tree nuts",
    "榛子": "hazelnuts tree nuts",
    "开心果": "pistachio tree nuts",
    "松子": "pine nuts tree nuts",
    "夏威夷果": "macadamia tree nuts",
    "坚果": "tree nuts nuts",
    "白芝麻": "white sesame seeds sesame",
    "黑芝麻": "black sesame seeds sesame",
    "芝麻酱": "sesame paste sesame",
    "芝麻": "sesame seeds sesame",
    "小麦粉": "wheat flour gluten",
    "高筋面粉": "wheat flour gluten",
    "全麦粉": "whole wheat flour gluten",
    "小麦": "wheat flour gluten",
    "面粉": "wheat flour gluten",
    "大麦": "barley gluten",
    "燕麦": "oats gluten",
    "面条": "wheat noodles gluten",
    "面包": "wheat bread gluten",
    "麦芽": "barley malt gluten",
    "大米": "rice grain",
    "糯米": "glutinous rice grain",
    "玉米淀粉": "corn starch",
    "淀粉": "starch",

    # 肉禽蛋及腌腊加工肉制品
    "猪肝": "pork liver organ meat",
    "鸭肝": "duck liver organ meat",
    "动物内脏": "animal offal liver meat",
    "腌肉": "cured meat bacon sodium nitrite",
    "腊肉": "cured pork bacon sodium nitrite",
    "腊肠": "cured sausage pork sodium nitrite",
    "火腿肠": "ham sausage pork starch sodium nitrite",
    "火腿": "ham pork sodium nitrite",
    "香肠": "sausage pork sodium nitrite",
    "培根": "bacon pork sodium nitrite",
    "午餐肉": "luncheon meat pork sodium nitrite",
    "猪肉": "pork meat",
    "牛肉": "beef meat",
    "羊肉": "lamb mutton meat",
    "鸡肉": "chicken poultry",
    "鸡胸肉": "chicken breast poultry",
    "鸡翅": "chicken wings poultry",
    "鸭肉": "duck poultry",

    # 常见 GB 2760 食品添加剂与糖/油/盐
    "亚硝酸钠": "sodium nitrite e250 preservative",
    "亚硝酸盐": "sodium nitrite e250 preservative",
    "硝酸钠": "sodium nitrate e251 preservative",
    "山梨酸钾": "potassium sorbate e202 preservative",
    "山梨酸": "sorbic acid e200 preservative",
    "苯甲酸钠": "sodium benzoate e211 preservative",
    "苯甲酸": "benzoic acid e210 preservative",
    "脱氢乙酸钠": "sodium dehydroacetate preservative",
    "双乙酸钠": "sodium diacetate preservative",
    "焦亚硫酸钠": "sodium metabisulfite e223 sulfite",
    "二氧化硫": "sulfur dioxide e220 sulfite",
    "日落黄": "sunset yellow e110 artificial color",
    "柠檬黄": "tartrazine e102 artificial color",
    "诱惑红": "allura red e129 artificial color",
    "胭脂红": "ponceau e124 artificial color",
    "亮蓝": "brilliant blue e133 artificial color",
    "焦糖色": "caramel color e150",
    "阿斯巴甜": "aspartame e951 artificial sweetener",
    "安赛蜜": "acesulfame e950 artificial sweetener",
    "三氯蔗糖": "sucralose e955 artificial sweetener",
    "糖精钠": "saccharin e954 artificial sweetener",
    "甜蜜素": "cyclamate e952 artificial sweetener",
    "谷氨酸钠": "monosodium glutamate e621",
    "味精": "monosodium glutamate e621",
    "呈味核苷酸二钠": "disodium ribonucleotides e635 flavor enhancer",
    "肌苷酸": "disodium inosinate e631 flavor enhancer",
    "卡拉胶": "carrageenan e407 thickener",
    "黄原胶": "xanthan gum e415 thickener",
    "瓜尔胶": "guar gum e412 thickener",
    "羧甲基纤维素钠": "carboxymethyl cellulose e466",
    "果胶": "pectin e440",
    "三聚磷酸钠": "sodium tripolyphosphate e451",
    "焦磷酸钠": "sodium pyrophosphate e450",
    "六偏磷酸钠": "sodium hexametaphosphate e452",
    "磷酸": "phosphoric acid e338",
    "柠檬酸钠": "sodium citrate e331",
    "柠檬酸": "citric acid e330",
    "碳酸氢钠": "sodium bicarbonate e500",
    "碳酸钠": "sodium carbonate e500",
    "特丁基对苯二酚": "tbhq e319 antioxidant",
    "丁基羟基茴香醚": "bha e320 antioxidant",
    "二丁基羟基甲苯": "bht e321 antioxidant",
    "大豆磷脂": "soy lecithin e322 soybeans",
    "单双甘油脂肪酸酯": "mono and diglycerides e471 emulsifier",
    "食用香精": "artificial flavoring aroma",
    "食品用香精": "artificial flavoring aroma",
    "香精": "flavoring aroma",
    "高果糖浆": "high fructose corn syrup sugar",
    "果葡糖浆": "high fructose corn syrup sugar",
    "葡萄糖浆": "glucose syrup sugar",
    "麦芽糖浆": "maltose syrup sugar",
    "麦芽糊精": "maltodextrin",
    "白砂糖": "sugar sucrose",
    "蔗糖": "sugar sucrose",
    "红糖": "brown sugar",
    "氢化植物油": "hydrogenated vegetable oil trans fat",
    "起酥油": "shortening hydrogenated vegetable oil",
    "人造奶油": "margarine hydrogenated vegetable oil",
    "棕榈油": "palm oil vegetable oil fat",
    "植物油": "vegetable oil",
    "色拉油": "soybean vegetable oil",
    "猪油": "lard animal fat",
    "食盐": "salt sodium",
    "食用盐": "salt sodium",
    "碘盐": "iodized salt sodium",

    # 调味香辛料与常见中式菜肴/工艺
    "蚝油": "oyster sauce molluscs shellfish sodium",
    "豆瓣酱": "broad bean paste fermented soybeans sodium",
    "辣椒": "chili pepper spices",
    "花椒": "sichuan peppercorn spices",
    "胡椒": "black pepper spices",
    "大蒜": "garlic",
    "生姜": "ginger",
    "洋葱": "onion",
    "米醋": "rice vinegar acetic acid",
    "醋": "vinegar acetic acid",
    "料酒": "cooking wine alcohol",
    "宫保鸡丁": "kung pao chicken peanuts spices stir fried",
    "回锅肉": "twice cooked pork belly chili fermented bean paste",
    "红烧肉": "braised pork belly sugar soy sauce",
    "麻辣烫": "spicy hotpot chili oil broth",
    "麻辣香锅": "spicy stir fry hotpot oil sodium",
    "酸辣粉": "hot sour sweet potato noodles spices",
    "奶茶": "milk tea beverage sugar",
    "碳酸饮料": "carbonated beverage soda high fructose sugar",
    "可乐": "cola beverage high fructose phosphoric acid",
    "热炒": "stir fried cooked dish",
    "爆炒": "stir fried cooked dish",
    "凉拌": "cold raw salad",
    "慢炖": "slow stewed soup",
    "油炸": "deep fried",
    "蒸煮": "steamed boiled",
    "饮品": "beverage drink",
    "汤煲": "soup porridge",
}

ZH_TO_EN_INSPECTION_DICT: Dict[str, str] = {
    "温控": "cold holding temperature violation improper storage",
    "温度超标": "temperature control violation holding food",
    "温度异常": "temperature control violation holding food",
    "温度偏高": "temperature control violation holding food",
    "温度": "temperature",
    "超时": "time temperature abuse improper holding",
    "常温": "stored at room temperature improper cold holding",
    "冷藏": "refrigeration cold holding temperature",
    "冷冻": "freezer frozen storage temperature",
    "生鲜": "raw food seafood sashimi",
    "生熟": "raw ready to eat cross contamination",
    "交叉污染": "cross contamination food contact surface",
    "混放": "improper storage cross contamination",
    "未熟": "undercooked improper cooking temperature",
    "未彻底": "undercooked improper cooking temperature",
    "夹生": "undercooked improper cooking",
    "细菌": "bacterial contamination hazard",
    "变质": "spoiled adulterated food",
    "腐败": "decomposed adulterated food",
    "过期": "expired food product",
    "老鼠": "evidence of mice rodents vermin",
    "鼠迹": "evidence of mice rodents vermin",
    "蟑螂": "live roaches insects vermin",
    "苍蝇": "flies insects pest",
    "虫害": "vermin pests insects",
    "洗手": "handwashing sink not accessible",
    "消毒": "food contact surface not properly washed rinsed sanitized",
    "未消毒": "food contact surface not properly washed rinsed sanitized",
    "砧板": "cutting board food contact surface cross contamination",
    "清洁": "surface unclean food debris",
    "污垢": "unclean soiled surface debris",
    "台账": "record keeping verification violation",
    "合格": "no violations recorded during routine inspection",
    "安全": "no violations recorded during routine inspection",
    "复核安全": "no violations recorded during routine inspection",
    "无违规": "no violations recorded during routine inspection",
    "整改": "corrective action violation",
    "高危": "critical public health hazard priority violation",
    "超范围": "unapproved additive use violation adulterated food",
    "超限量": "excessive chemical residue violation priority",
    "超标": "exceeded safety limit contamination violation",
    "非法添加": "illegal adulteration banned substance priority violation",
    "工业明胶": "industrial gelatin illegal adulteration",
    "硼砂": "borax boric acid illegal adulterant banned additive",
    "吊白块": "rongalite formaldehyde sulfoxylate illegal bleach adulterant",
    "甲醛次硫酸氢钠": "rongalite formaldehyde sulfoxylate illegal bleach adulterant",
    "苏丹红": "sudan red unauthorised colour carcinogenic dye adulteration",
    "三聚氰胺": "melamine illegal chemical adulteration",
    "黄曲霉素": "aflatoxin mycotoxin contamination high hazard",
    "黄曲霉毒素": "aflatoxin mycotoxin contamination high hazard",
    "氯霉素": "chloramphenicol veterinary drug residue banned",
    "硝基呋喃": "nitrofuran veterinary medicinal residue banned",
    "毒死蜱": "chlorpyrifos pesticide residue violation",
    "农残": "pesticide residues chemical contamination",
    "兽残": "veterinary drug residues contamination",
    "沙门氏菌": "salmonella pathogen biological contamination",
    "李斯特菌": "listeria monocytogenes pathogen contamination",
    "菌落总数": "bacterial count spoilage contamination violation",
    "大肠菌群": "coliform pathogen hygiene violation",
    "重金属": "heavy metals lead cadmium arsenic contamination",
    "索证索票": "record keeping verification violation",
    "无证": "unlicensed food operation priority violation",
    "三无": "unlabeled expired adulterated product",
    "留样": "food sample retention 125g 48h compliance",
    "未按规定留样": "missing mandatory 48h food sample retention critical violation",
    "留样不足": "insufficient 125g food sample retention critical violation",
    "三防": "pest proofing screens door seals facility control",
    "防鼠网": "rodent proofing mesh screen facility control",
    "防蝇帘": "fly screen curtain pest proofing control",
    "阴离子合成洗涤剂": "anionic synthetic detergent chemical residue tableware contamination",
    "过氧化值": "peroxide value rancidity oil oxidation exceedance",
    "酸价": "acid value oil rancidity degradation exceedance",
    "玻璃碎屑": "glass fragments physical foreign body contamination critical hazard",
    "玻璃渣": "glass fragments physical foreign body contamination critical hazard",
    "钢丝球": "metal wire fragments physical foreign body contamination critical hazard",
    "金属碎屑": "metal fragments physical foreign body contamination critical hazard",
    "铁丝": "metal wire physical foreign body contamination critical hazard",
    "发霉": "moldy mouldy spoilage decomposed adulterated food",
    "霉变": "moldy mouldy spoilage mycotoxin decomposed food",
    "馊味": "sour spoiled decomposed food unfit for human consumption",
    "胀袋": "swollen bloated packaging spoilage gas bacterial contamination",
    "胖听": "swollen can packaging spoilage bacterial contamination",
    "健康证过期": "expired food handler health certificate violation",
    "未烧熟煮透": "undercooked improper internal cooking temperature critical hazard",
    "生熟砧板混用": "raw ready to eat cutting board cross contamination critical violation",
    "地沟油": "recycled waste cooking oil illegal adulteration critical hazard",
}

EN_TOKEN_ZH_HINTS: Dict[str, str] = {
    "shrimp": "海虾/甲壳类水产",
    "prawns": "虾类",
    "crustaceans": "甲壳类过敏原",
    "seafood": "水产海鲜",
    "fish": "鱼类水产",
    "salmon": "三文鱼",
    "sashimi": "生食刺身",
    "oyster": "生蚝/牡蛎",
    "shellfish": "贝类海鲜",
    "molluscs": "软体贝类",
    "raw": "生鲜未熟化",
    "fresh": "生鲜/新鲜",
    "salad": "凉拌沙拉",
    "green": "绿叶/豆角",
    "beans": "豆类",
    "peanuts": "花生致敏原",
    "peanut": "花生",
    "nuts": "坚果",
    "almonds": "杏仁坚果",
    "walnuts": "核桃坚果",
    "milk": "乳制品/牛奶",
    "dairy": "乳制品",
    "cream": "稀奶油/乳脂",
    "cheese": "奶酪",
    "whey": "乳清蛋白",
    "soybeans": "大豆制品",
    "soy": "大豆",
    "tofu": "豆腐/豆干",
    "wheat": "小麦/麸质",
    "flour": "面粉(麸质)",
    "gluten": "麸质过敏原",
    "eggs": "蛋类",
    "egg": "蛋类",
    "sesame": "芝麻",
    "nitrite": "亚硝酸盐",
    "nitrate": "硝酸盐",
    "sodium": "钠/食盐",
    "e250": "亚硝酸钠(E250)",
    "e110": "日落黄(E110)",
    "e102": "柠檬黄(E102)",
    "e129": "诱惑红(E129)",
    "e211": "苯甲酸钠(E211)",
    "e202": "山梨酸钾(E202)",
    "e223": "焦亚硫酸钠(E223)",
    "e330": "柠檬酸(E330)",
    "e338": "磷酸(E338)",
    "e407": "卡拉胶(E407)",
    "e451": "三聚磷酸钠(E451)",
    "e621": "谷氨酸钠/味精",
    "e950": "安赛蜜(E950)",
    "e951": "阿斯巴甜(E951)",
    "e955": "三氯蔗糖(E955)",
    "preservative": "防腐剂",
    "sweetener": "人工甜味剂",
    "artificial": "人工合成添加剂",
    "additives": "食品添加剂",
    "color": "食用色素",
    "thickener": "增稠稳定剂",
    "emulsifier": "乳化剂",
    "antioxidant": "抗氧化剂",
    "flavoring": "食用香精",
    "sugar": "糖/高糖负荷",
    "fructose": "果糖浆",
    "syrup": "糖浆",
    "hydrogenated": "氢化植物油(反式脂肪风险)",
    "palm": "棕榈油",
    "oil": "油脂",
    "salt": "食盐",
    "spinach": "菠菜(高草酸)",
    "temperature": "温控指标",
    "cold": "低温冷藏",
    "holding": "保温/存放",
    "storage": "储存条件",
    "room": "常温环境",
    "stored": "贮存放置",
    "flat": "扁豆类",
    "contamination": "交叉污染",
    "cross": "交叉风险",
    "violation": "违规条款",
    "violations": "违规记录",
    "critical": "关键高危项",
    "priority": "优先/高危违规",
    "sanitized": "消洗消毒",
    "unclean": "清洁度不达标",
    "roaches": "虫害(蟑螂)",
    "mice": "鼠害",
    "rodents": "鼠类虫害",
    "vermin": "病媒生物",
    "handwashing": "洗手设施",
    "adulterated": "变质/掺杂",
    "spoiled": "腐败变质",
    "undercooked": "未彻底熟透",
    "beverage": "饮品类别",
    "bacon": "腌制肉类",
    "pork": "猪肉/腌肉",
    "sausage": "香肠火腿",
    "meat": "肉类制品",
    "spicy": "辛辣调味",
    "food": "食品",
    "live": "活体害虫",
    "routine": "例行检查",
    "recorded": "记录",
    "inspection": "卫生巡检",
    "during": "检查过程",
    "no": "无",
    "salmonella": "沙门氏菌",
    "listeria": "李斯特菌",
    "aflatoxin": "黄曲霉毒素",
    "mycotoxin": "真菌毒素",
    "stir": "爆炒/热炒",
    "fried": "炒制/油炸",
    "fry": "炒制",
    "deep": "油炸工艺",
    "steamed": "蒸煮工艺",
    "boiled": "水煮工艺",
    "stewed": "慢炖工艺",
    "slow": "慢炖工艺",
    "braised": "红烧/卤制",
    "soup": "汤煲",
    "porridge": "粥品",
    "tomato": "西红柿",
    "tomatoes": "西红柿",
    "chicken": "鸡肉",
    "beef": "牛肉",
    "duck": "鸭肉",
    "lamb": "羊肉",
    "liver": "动物内脏",
    "chili": "辣椒",
    "pepper": "胡椒/辣椒",
    "garlic": "大蒜",
    "ginger": "生姜",
    "onion": "洋葱",
    "vinegar": "食醋",
    "sauce": "调味酱",
    "broth": "浓汤",
    "noodles": "面食",
    "rice": "大米",
    "water": "水",
    "tea": "茶饮",
    "cocoa": "可可",
    "chocolate": "巧克力",
    "butter": "黄油",
    "corn": "玉米",
    "potato": "土豆",
    "carrot": "胡萝卜",
    "mushroom": "菌菇",
    "pickled": "腌渍蔬菜",
    "fermented": "发酵制品",
    "cured": "腌腊制品",
    "ham": "火腿",
    "sucrose": "蔗糖",
    "glucose": "葡萄糖",
    "maltodextrin": "麦芽糊精",
    "citric": "柠檬酸",
    "acid": "酸度调节剂",
    "benzoate": "苯甲酸盐",
    "sorbate": "山梨酸盐",
    "lecithin": "卵磷脂",
    "starch": "淀粉",
    "yeast": "酵母",
    "spices": "香辛料",
    "hotpot": "火锅底料",
    "soda": "碳酸饮料",
    "cola": "可乐饮品",
    "pesticide": "农药残留",
    "pesticides": "农药残留",
    "chlorpyrifos": "毒死蜱",
    "chloramphenicol": "氯霉素",
    "nitrofuran": "硝基呋喃",
    "borax": "硼砂",
    "rongalite": "吊白块",
    "sudan": "苏丹红",
    "melamine": "三聚氰胺",
    "pathogen": "致病菌",
    "residue": "化学残留",
    "ethylene": "环氧乙烷",
    "illegal_hazard": "非法添加/高危污染物",
    "borax_illegal": "非法添加:硼砂/硼酸",
    "rongalite_illegal": "非法添加:吊白块",
    "sudan_red_illegal": "非法添加:苏丹红",
    "industrial_gelatin_illegal": "非法掺假:工业明胶",
    "aflatoxin_hazard": "高危霉菌毒素:黄曲霉毒素",
    "chloramphenicol_hazard": "禁用兽药:氯霉素/硝基呋喃",
    "banned_pesticide_hazard": "高毒农残:毒死蜱/环氧乙烷",
    "pathogen_salmonella_listeria": "致病菌:沙门氏菌/李斯特菌",
}


from context_negation import analyze_context_assertions


def translate_food_text(dish_name: str, category: str, ingredients: List[str], extra_text: str = "") -> str:
    """
    结合 Harkema (2009) ConText 否定作用域与双语词典映射:
    - 对被否定的成分/添加剂（如 "不含花生" / "零添加苯甲酸钠"）屏蔽误导性的阳性英文词，改为写入 neg_<entity>；
    - 对痕量提示（如 "可能含有大豆"）写入 uncertain_<entity>；
    - 同时保留完整双语原文，供双语 2-gram 分词器原生捕捉细粒度语义。
    """
    source = " ".join([dish_name or "", category or "", " ".join(ingredients or []), extra_text or ""])
    ctx = analyze_context_assertions(source)

    # 收集被否定的中文关键词集合，防止后续词典无脑子串命中把 "不含花生" 译成 "peanuts"
    negated_zh_markers = set()
    for ev in ctx["events"]:
        if ev["status"] == "ABSENT_NEGATED":
            negated_zh_markers.add(str(ev["matchedText"]).lower())
            negated_zh_markers.add(str(ev["zh"]).lower())

    matched_en: List[str] = list(ctx["contextTokens"])

    for zh, en in ZH_TO_EN_FOOD_DICT.items():
        if zh in source:
            zh_l = zh.lower()
            # 检查该关键词是否落在 ConText 否定集中且没有任何阳性同名触发
            is_only_negated = any(neg in zh_l or zh_l in neg for neg in negated_zh_markers) and not any(
                ev["status"] != "ABSENT_NEGATED" and zh_l in str(ev["matchedText"]).lower()
                for ev in ctx["events"]
            )
            if not is_only_negated:
                matched_en.append(en)

    # 补充《中国食物成分表》官方中英对照词条（跳过已被精选词典覆盖及被否定的词条，避免如 "鸡蛋->chicken, egg" 误译噪声）
    auto_hits = 0
    for zh, en in AUTO_CN_EN_ITEMS:
        if zh in ZH_TO_EN_FOOD_DICT:
            continue
        if zh in source:
            zh_l = zh.lower()
            is_only_negated = any(neg in zh_l or zh_l in neg for neg in negated_zh_markers)
            if is_only_negated:
                continue
            matched_en.append(en)
            auto_hits += 1
            if auto_hits >= 6:
                break

    parts: List[str] = []
    if matched_en:
        parts.append(" ".join(matched_en))
    parts.append(source)
    return " | ".join(p for p in parts if p.strip())


CLEAN_INSPECTION_TEXT = "No violations recorded during routine inspection."
_original_chinese = ContextVar("original_chinese", default=False)


def inspection_evidence(remark: str) -> tuple[str, bool]:
    """只消去有明确信息的合规片段。剩余的数值、事实和未知词必须交给模型或人工。"""
    from inspection_evidence import missing_description
    from inspection_features import affirmative_features
    if missing_description(remark):
        return "", True
    if affirmative_features(remark):
        # Keep the observations for both branches. No synthetic "no violations"
        # and no forced grade. Partial matches still go through evidence checks.
        return remark, False
    # 先剥离明确否定/阴性检测短语（如“未发现异物”、“无鼠迹”、“大肠菌群未检出”），防止词典子串误译为阳性违规
    negated_zh_span_re = re.compile(
        r"(?:未发现|未检出|未见|零检出|无|不含)\s*(?:任何)?"
        r"(?:(?:生熟)?交叉污染|生熟混放|设备故障|温控异常|温度超标|异物|变质|发霉|霉变|鼠迹|老鼠|蟑螂|虫害|苍蝇|过期|腐败|违规|污染|残留|阴离子合成洗涤剂|大肠菌群|菌落总数|过氧化值|酸价|重金属|致病菌|非法添加)"
        r"|\b(?:no(?: evidence of)?|without)\s+(?:cross[- ]contamination|contamination|mice|rodents|roaches|pests)\b"
        r"|(?:交叉污染|鼠迹|蟑螂|虫害)\s*(?:未检出|未发现|未见)"
        r"|(?:阴离子合成洗涤剂|大肠菌群|菌落总数|过氧化值|酸价|重金属|沙门氏菌|李斯特菌|黄曲霉毒素|氯霉素|异物)\s*(?:未检出|未发现|零检出|阴性|合格|符合(?:国家)?标准)",
        re.IGNORECASE,
    )
    compliant_cn_span_re = re.compile(
        r"(?:食品)?留样满\s*125\s*g|留存\s*48\s*小时|索证索票(?:台账)?齐全|进货台账齐全|台账齐全|"
        r"三防设施完好|防鼠网防蝇帘正常|明厨亮灶(?:运行规范|规范运行)|运行规范|冷藏温度(?:正常|[0-8](?:\.\d+)?\s*[℃°c])|"
        r"(?:(?:冷藏|冷冻|保温)(?:设备|温度|温控)?|温控)(?:运行|工作)?(?:正常|合格|达标)(?!率)|"
        r"检测合格|抽检合格|日常检查合格|检查合格|全部合规|无违规|无隐患|复核安全|未见异常|卫生良好|no violations(?: recorded during routine inspection)?",
        re.IGNORECASE,
    )

    # 共享一个否定词的枚举项，与后面的转折或新发现分开解析。
    negative_list = re.compile(
        r"((?:未见|未发现|未检出|无)(?:老鼠|鼠迹|蟑螂|虫害|苍蝇|交叉污染|异物|变质))"
        r"(?:(?:、|和|及|与)(?:老鼠|鼠迹|蟑螂|虫害|苍蝇|交叉污染|异物|变质))+"
    )
    neutral = re.compile(r"高校食堂|后厨|明厨亮灶|复用餐饮具|例行巡检|日常巡检|卫生|食堂|现场|均|且|及|和")
    facts = []
    saw_clean = False
    for clause in re.split(r"[,，。;；!！?？\n]+|(?<!\d)\.(?!\d)|(?:但是|但|然而|不过|却)|\b(?:but|except|however)\b",
                           (remark or "").strip(), flags=re.I):
        raw = clause.strip()
        if not raw:
            continue
        rest = negative_list.sub(" ", raw)
        rest = compliant_cn_span_re.sub(" ", negated_zh_span_re.sub(" ", rest))
        if rest != raw:
            saw_clean = True
            if not neutral.sub("", rest).strip(" \t、:："):
                continue
        facts.append(rest.strip())
    if saw_clean and not facts:
        return "", False
    # 一句中同时出现排除与其他事实，或存在未判明的异常时，不自动认定合规。
    evidence = "，".join(facts)
    unresolved = re.search(r"故障|停机|积水|未加盖|损坏|污渍|不当|不到位|不合格|不达标|异常|"
                           r"冷藏温度\s*[-+]?\d|malfunction|broken|out of order", evidence, re.I)
    return evidence, bool(saw_clean or unresolved or not evidence)


def translate_inspection_text(remark: str, dish_name: str = "", storage_temp: str = "") -> str:
    evidence, review = inspection_evidence(remark)
    if not evidence and not review:
        return CLEAN_INSPECTION_TEXT
    return translate_inspection_evidence(evidence, dish_name, storage_temp)


def translate_inspection_evidence(evidence: str, dish_name: str, storage_temp: str) -> str:
    from inspection_features import affirmative_features, inspection_terms
    source = " ".join([evidence, dish_name or "", storage_temp or ""]).strip()
    if _original_chinese.get() and evidence and not dish_name and not storage_temp:
        # Neutral task context, never insert a clean verdict. Keep all Chinese observations.
        return "routine food safety inspection evaluation " + source
    positive = affirmative_features(evidence)
    features, residual, covered = inspection_terms(evidence)
    if positive:
        features = ["Observed in compliance:", *positive]
    dict_lookup_src = " ".join([residual, dish_name or "", storage_temp or ""]).strip()
    ctx = analyze_context_assertions(dict_lookup_src)
    negated_zh_markers = set()
    for ev in ctx["events"]:
        if ev["status"] == "ABSENT_NEGATED":
            negated_zh_markers.add(str(ev["matchedText"]).lower())
            negated_zh_markers.add(str(ev["zh"]).lower())

    matched_en: List[str] = list(dict.fromkeys([*features, *ctx["contextTokens"]]))
    for zh, en in ZH_TO_EN_INSPECTION_DICT.items():
        if zh in covered or zh in ("合格", "安全", "复核安全", "无违规"):
            continue
        if zh in dict_lookup_src:
            zh_l = zh.lower()
            is_only_negated = any(neg in zh_l or zh_l in neg for neg in negated_zh_markers) and not any(
                ev["status"] != "ABSENT_NEGATED" and zh_l in str(ev["matchedText"]).lower()
                for ev in ctx["events"]
            )
            if not is_only_negated and en not in matched_en:
                matched_en.append(en)
    for zh, en in ZH_TO_EN_FOOD_DICT.items():
        if zh in residual:
            zh_l = zh.lower()
            is_only_negated = any(neg in zh_l or zh_l in neg for neg in negated_zh_markers) and not any(
                ev["status"] != "ABSENT_NEGATED" and zh_l in str(ev["matchedText"]).lower()
                for ev in ctx["events"]
            )
            if not is_only_negated and en not in matched_en:
                matched_en.append(en)
    if not matched_en and not any("a" <= ch.lower() <= "z" for ch in source):
        return "routine food safety inspection evaluation " + source
    return " ".join(matched_en) + " " + source


def map_off_category_from_zh(category_zh: str) -> str:
    c = (category_zh or "").lower()
    if any(k in c for k in ["乳制", "奶酪", "芝士", "dairy", "cheese"]):
        return "dairy"
    if any(k in c for k in ["酱", "调味", "sauce", "condiment", "spice"]):
        return "sauces_condiments"
    if any(k in c for k in ["饮", "茶", "奶", "汁", "可乐", "soda", "beverage", "drink"]):
        return "beverages"
    if any(k in c for k in ["凉拌", "沙拉", "蔬菜", "salad", "vegetable"]):
        return "fruits_vegetables"
    if any(k in c for k in ["肉", "鱼", "虾", "海鲜", "熟食", "肠", "腊", "meat", "seafood", "fish"]):
        return "meat_poultry_seafood"
    if any(k in c for k in ["面", "饭", "主食", "饼", "糕", "零食", "烘烤", "bakery", "noodle", "snack"]):
        return "bakery_grains"
    if any(k in c for k in ["热炒", "汤", "煲", "预制", "即食", "餐", "meal"]):
        return "prepared_meals"
    return "other"


def _resolve_token_zh_hint(tok: str) -> str:
    if tok.startswith("neg_"):
        base = tok[4:]
        zh_base = EN_TOKEN_ZH_HINTS.get(base, base)
        return f"否定豁免: 不含{zh_base}"
    if tok.startswith("uncertain_"):
        base = tok[10:]
        zh_base = EN_TOKEN_ZH_HINTS.get(base, base)
        return f"微量/产线共线提示: {zh_base}"
    if tok == "may_contain_traces":
        return "可能含微量交叉接触"
    return EN_TOKEN_ZH_HINTS.get(tok, tok)


_STOP_ATTENTION_TOKENS = {
    "<pad>", "<unk>", "dish", "food", "foods", "cooked", "product", "products",
    "prepared", "with", "and", "the", "for", "from", "that", "this", "are", "was",
    "not", "has", "have", "can", "may", "item", "style", "made", "based", "added",
    "containing", "contains", "other", "all", "one", "per", "less", "more", "than",
    "of", "in", "on", "to", "at", "by", "or", "as", "is", "be", "routine",
    "recorded", "during", "no", "evaluation", "stored", "room", "drink", "meal",
    "kitchen", "surface", "contact", "properly", "used", "using",
}

_CN_SYNONYM_GROUPS = [
    ("爆炒工艺", {"爆炒", "热炒", "stir", "fried", "fry"}),
    ("慢炖工艺", {"慢炖", "slow", "stewed"}),
    ("蒸煮工艺", {"蒸煮", "steamed", "boiled"}),
    ("凉拌/生食", {"凉拌", "salad", "cold"}),
    ("油炸工艺", {"油炸", "deep"}),
    ("汤煲/粥品", {"汤煲", "soup", "porridge"}),
    ("鸡蛋", {"鸡蛋", "egg", "eggs", "蛋类"}),
    ("西红柿", {"西红柿", "番茄", "tomato", "tomatoes"}),
    ("海虾", {"海虾", "基围虾", "shrimp", "prawns", "crustaceans"}),
    ("三文鱼", {"三文鱼", "三文鱼刺身", "salmon"}),
    ("水产海鲜", {"海鲜", "水产", "seafood", "fish", "shellfish", "molluscs"}),
    ("菠菜", {"菠菜", "spinach"}),
    ("豆腐/豆干", {"豆腐", "豆干", "tofu"}),
    ("大豆制品", {"大豆", "soy", "soybeans"}),
    ("四季豆", {"四季豆", "扁豆", "beans", "green", "flat"}),
    ("花生", {"花生", "花生碎", "peanut", "peanuts"}),
    ("牛奶/乳制品", {"鲜牛奶", "牛奶", "乳制品", "milk", "dairy"}),
    ("猪肉", {"猪肉", "pork"}),
    ("牛肉", {"牛肉", "beef"}),
    ("鸡肉", {"鸡肉", "chicken"}),
    ("动物内脏", {"猪肝", "动物内脏", "liver"}),
    ("腌腊肉类", {"火腿", "腊肠", "培根", "bacon", "ham", "sausage", "cured"}),
    ("亚硝酸钠", {"亚硝酸钠", "亚硝酸盐", "nitrite", "e250"}),
    ("苯甲酸钠", {"苯甲酸钠", "benzoate", "e211"}),
    ("山梨酸钾", {"山梨酸钾", "sorbate", "e202"}),
    ("日落黄", {"日落黄", "e110"}),
    ("食用油", {"植物油", "食用油", "大豆油", "oil"}),
    ("食盐/钠", {"食盐", "食用盐", "salt", "sodium"}),
    ("糖/果糖浆", {"白砂糖", "蔗糖", "果糖浆", "精制高果糖浆", "sugar", "fructose", "syrup", "sucrose"}),
]


def _has_cjk(text: str) -> bool:
    return any("\u4e00" <= ch <= "\u9fff" for ch in text)


def _is_noise_token(tok: str) -> bool:
    low = tok.strip().lower()
    if not low or len(low) <= 1 or low in _STOP_ATTENTION_TOKENS:
        return True
    # Filter pure numbers, decimals, temperatures (e.g. "60", "2-6", "100%")
    if re.fullmatch(r"[\d.,%°℃+\-<>~/:]+", low):
        return True
    return False


_KNOWN_ZH_TERMS: set = (
    set(ZH_TO_EN_FOOD_DICT.keys())
    | set(ZH_TO_EN_INSPECTION_DICT.keys())
    | {k for k, _ in AUTO_CN_EN_ITEMS}
    | {
        "保温", "热藏", "常温", "冷藏", "冷冻", "生鲜", "冷食", "热炒", "爆炒",
        "慢炖", "凉拌", "油炸", "蒸煮", "汤煲", "饮品", "肉沫", "猪肝", "豆干",
        "砂锅", "沙拉", "奶茶", "烤肠", "腌肉", "海鲜", "水产", "添加剂", "防腐剂",
        "色素", "甜味剂", "高糖", "高盐", "高钠", "高嘌呤", "致敏原", "过敏原",
    }
)


def format_token_attentions(
    tokens: List[str],
    weights: List[float],
    top_k: int = 8,
    candidate_terms: Optional[List[str]] = None,
) -> List[Dict[str, object]]:
    has_cjk_stream = any(_has_cjk(t) for t in tokens if t)
    token_set_lower = {str(t).strip().lower() for t in tokens if t}

    clean_candidates: List[str] = []
    if candidate_terms:
        for ct in candidate_terms:
            raw_s = str(ct or "").strip()
            for part in re.split(r"[/／]", raw_s):
                s = re.sub(r"[<>≤≥~]?\d+(?:\.\d+)?[℃°CcFf%]*", "", part).strip()
                s = re.sub(r"\([^)]*\)|（[^）]*）", "", s).strip()
                if s and len(s) >= 2 and _has_cjk(s) and s not in clean_candidates:
                    clean_candidates.append(s)

    # Build canonical lookup for CN deduplication (prefer exact Chinese token present in stream)
    syn_map: Dict[str, str] = {}
    if has_cjk_stream:
        for default_label, members in _CN_SYNONYM_GROUPS:
            chosen = default_label
            for m in members:
                if _has_cjk(m) and (m in clean_candidates or m.lower() in token_set_lower):
                    chosen = m
                    break
            for m in members:
                syn_map[m.lower()] = chosen

    agg: Dict[str, float] = {}
    hint_map: Dict[str, str] = {}

    for raw_tok, w in zip(tokens, weights):
        tok = str(raw_tok or "").strip()
        if "/" in tok and _has_cjk(tok):
            tok = tok.split("/", 1)[0].strip()
        if _is_noise_token(tok):
            continue
        low = tok.lower()

        if tok.startswith("neg_") or tok.startswith("uncertain_") or tok == "may_contain_traces":
            zh_label = _resolve_token_zh_hint(tok)
            disp_key = zh_label if has_cjk_stream else tok
            agg[disp_key] = agg.get(disp_key, 0.0) + float(w)
            hint_map[disp_key] = "" if has_cjk_stream else zh_label
            continue

        if has_cjk_stream:
            if low in syn_map:
                disp_key = syn_map[low]
                agg[disp_key] = agg.get(disp_key, 0.0) + float(w)
                hint_map.setdefault(disp_key, "")
            elif _has_cjk(tok):
                # Fold 2-char CJK tokenizer sub-fragments (e.g. "西红"/"红柿" -> "西红柿") into their full ingredient/term
                folded_target = None
                if len(tok) == 2:
                    for full in clean_candidates:
                        if len(full) > 2 and tok in full:
                            folded_target = syn_map.get(full.lower(), full)
                            break
                if folded_target:
                    agg[folded_target] = agg.get(folded_target, 0.0) + float(w)
                    hint_map.setdefault(folded_target, "")
                else:
                    agg[tok] = agg.get(tok, 0.0) + float(w)
                    hint_map.setdefault(tok, "")
            elif low in EN_TOKEN_ZH_HINTS:
                zh_label = EN_TOKEN_ZH_HINTS[low]
                agg[zh_label] = agg.get(zh_label, 0.0) + float(w)
                hint_map.setdefault(zh_label, "")
            elif re.fullmatch(r"e\d{3,4}[a-z]?", low):
                up = low.upper()
                agg[up] = agg.get(up, 0.0) + float(w)
                hint_map.setdefault(up, EN_TOKEN_ZH_HINTS.get(low, ""))
        else:
            agg[low] = agg.get(low, 0.0) + float(w)
            hint_map.setdefault(low, _resolve_token_zh_hint(low))

    if has_cjk_stream and agg:
        # Step 1: Absorb any remaining 2-char CJK substring into a longer CJK token already in agg
        longer_cjk = [k for k in agg.keys() if _has_cjk(k) and len(k) > 2]
        for sub in list(agg.keys()):
            if _has_cjk(sub) and len(sub) == 2:
                parent = next((p for p in longer_cjk if sub in p), None)
                if parent:
                    agg[parent] += agg.pop(sub)
                    hint_map.pop(sub, None)

        # Step 2: Drop broken cross-boundary CJK 2-gram fragments (e.g. "茄炒", "炒鸡" from "番茄炒鸡蛋")
        valid_terms = _KNOWN_ZH_TERMS | set(clean_candidates) | set(syn_map.values())
        cleaned_agg = {
            k: v for k, v in agg.items()
            if not (_has_cjk(k) and len(k) == 2 and k not in valid_terms)
        }
        if cleaned_agg:
            agg = cleaned_agg

    ranked = sorted(agg.items(), key=lambda x: x[1], reverse=True)[:top_k]
    total = sum(v for _, v in ranked) or 1.0
    result = []
    for tok, w in ranked:
        hint = hint_map.get(tok, "")
        if hint.lower() == tok.lower():
            hint = ""
        result.append({
            "token": tok,
            "zhHint": hint,
            "weight": round(w / total, 4),
        })
    return result
