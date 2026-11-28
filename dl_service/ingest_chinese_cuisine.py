#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从用户本地下载的中方权威公开数据集读取真实中餐菜谱、食材与国标 GI/营养特征，
结构化写入 MySQL (food_surveillance_db)：
1. 补充第 4/5 号空档口及新增风味档口（共 8 家档口）
2. 补充鸡蛋/面粉/肉类/香辛料/GB2760添加剂等基础原料，并修复已有示范菜缺漏配料
3. 从 Ta-da-recipe-dataset-main.zip (demo-recipe.csv / dishes.csv) 抽取清洗 ~150 道真实中餐代表菜及主辅料关联
4. 结合 china-food-composition-data-main.zip 营养/GI 规则，补充 1,500 条跨时段拟真档口巡检台账流水

用法:
  python dl_service/ingest_chinese_cuisine.py --password root --target-dishes 150 --target-inspections 1500
"""

import argparse
import ast
import csv
import io
import json
import os
import random
import re
import subprocess
import tempfile
import zipfile
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple


DOWNLOADS_DIR = os.path.expanduser("~/Downloads")
DEFAULT_MYSQL_BIN = r"C:\Program Files\MySQL\MySQL Server 9.4\bin\mysql.exe"

# 新增档口（保留 1~5 原档口名，扩展 6~8）
EXTRA_STALLS = [
    (5, "中心美食餐饮街", "江南水乡瓦罐煨汤坊", "徐师傅", "13900000008", 97.50, "A", 1),
    (6, "广州风味餐饮街", "粤式烧腊与海鲜茶档", "何师傅", "13900000009", 95.50, "A", 1),
    (7, "北方面食风味厅", "齐鲁东北炖炒风味档", "赵师傅", "13900000010", 91.00, "B", 1),
    (8, "甜品饮品与烘焙坊", "现烤甜点与鲜果茶档", "周师傅", "13900000011", 93.50, "A", 1),
]

# 基础原料库扩展: (name, category, hazard_level, purine_level, glycemic_index, common_allergen, description)
BASE_INGREDIENTS = [
    ("鸡蛋", "肉禽蛋类", 0, "LOW", "LOW", 1, "优质动物蛋白来源；八大常见致敏原之一（卵清蛋白），炒制需中心熟透"),
    ("小麦面粉", "坚果谷物", 0, "LOW", "HIGH", 1, "富含麦谷蛋白（麸质），面食制品主料；乳糜泻及麸质过敏人群需避食"),
    ("大米", "坚果谷物", 0, "LOW", "HIGH", 0, "日常碳水主食基底，高升糖指数精制谷物，控糖人群应控制单餐摄入"),
    ("猪肉", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, "常见畜肉原料，中嘌呤含量；加工/腌制肉制品需严控亚硝酸盐添加限量"),
    ("牛肉", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, "高蛋白红肉，富含血红素铁，中嘌呤含量；炖煮前应充分排酸冷鲜保存"),
    ("羊肉", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, "温补类红肉原料，清真风味主料，注意冷链与膻味天然香辛料规范使用"),
    ("鸡肉", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, "常见禽肉原料，中嘌呤；须注意生鸡肉案板与熟食严格分开防范沙门氏菌"),
    ("鸭肉", "肉禽蛋类", 0, "MEDIUM", "LOW", 0, "油脂含量较高的禽肉原料，老鸭煨汤嘌呤溶出较多，高尿酸人群少喝浓汤"),
    ("淡水鱼肉", "水产海鲜", 1, "HIGH", "LOW", 1, "含鱼类小清蛋白致敏原及较高嘌呤，生鲜期短需低温保鲜"),
    ("海鱼(带鱼/黄鱼)", "水产海鲜", 1, "HIGH", "LOW", 1, "海产鱼类，强水产致敏原且富含组胺前体与高嘌呤"),
    ("贝类(扇贝/蛤蜊)", "水产海鲜", 2, "HIGH", "LOW", 1, "高嘌呤与高水产致敏原双高原料，易富集海洋微生物需彻底高温蒸煮"),
    ("大蒜/葱姜", "原料蔬菜", 0, "LOW", "LOW", 0, "传统中餐调味辛香料，富含大蒜素，常规烹饪安全无禁忌"),
    ("辣椒", "原料蔬菜", 0, "LOW", "LOW", 0, "含辣椒素辛香料，过量辛辣易刺激消化道黏膜"),
    ("花椒/八角", "原料蔬菜", 0, "LOW", "LOW", 0, "川湘卤煮常用天然香料，需防黄樟素等微量天然成分过量"),
    ("食用盐", "食品添加剂", 1, "LOW", "LOW", 0, "高钠基础调味料，过量摄入升高高血压与心血管代谢风险"),
    ("酱油/生抽", "豆制品", 0, "LOW", "LOW", 1, "大豆小麦发酵酿造调味品，含大豆及微量小麦蛋白致敏原与高钠负荷"),
    ("大豆油/食用油", "原料蔬菜", 0, "LOW", "LOW", 0, "精炼植物油脂，高温反复煎炸易产生极性组分与反式脂肪酸"),
    ("白砂糖", "食品添加剂", 1, "LOW", "HIGH", 0, "精制游离糖，高 GI 快速升糖；糖尿病与控重人群需严格限量"),
    ("蜂蜜", "食品添加剂", 0, "LOW", "HIGH", 0, "天然高果糖/葡萄糖甜味剂，升糖负荷高；1岁以下婴儿禁食"),
    ("土豆", "原料蔬菜", 0, "LOW", "HIGH", 0, "高淀粉薯类，油炸易生丙烯酰胺，发芽青皮土豆含龙葵素剧毒"),
    ("胡萝卜", "原料蔬菜", 0, "LOW", "LOW", 0, "富含β-胡萝卜素与膳食纤维，常规炖炒安全营养"),
    ("青菜/白菜", "原料蔬菜", 0, "LOW", "LOW", 0, "低热量叶菜，含微量硝酸盐，隔夜久放室温易转化为亚硝酸盐"),
    ("冬瓜", "原料蔬菜", 0, "LOW", "LOW", 0, "低能量低嘌呤利水瓜菜，适宜痛风及三高人群清炖"),
    ("山药", "原料蔬菜", 0, "LOW", "MEDIUM", 0, "药食同源根茎类，含粘液蛋白，生山药皮可能刺激皮肤微痒"),
    ("香菇", "原料蔬菜", 0, "MEDIUM", "LOW", 0, "菌菇干货食材，嘌呤处于中偏高水平，鲜美提味但痛风发作期慎食"),
    ("黑木耳", "原料蔬菜", 0, "LOW", "LOW", 0, "干木耳泡发禁止室温过夜（防范米酵菌酸致命毒素污染），须现泡现烹"),
    ("莲藕", "原料蔬菜", 0, "LOW", "LOW", 0, "脆嫩根茎类，含淀粉与多酚，焯水去涩后炖炒均宜"),
    ("白萝卜", "原料蔬菜", 0, "LOW", "LOW", 0, "低能量、低 GI、低嘌呤蔬菜，适宜搭配肉汤解腻降风险"),
    ("黄瓜", "原料蔬菜", 0, "LOW", "LOW", 0, "常用于生吃凉拌，须严格清洗消毒防农残与生熟交叉污染"),
    ("黑芝麻/白芝麻", "坚果谷物", 0, "LOW", "LOW", 1, "常见种子类致敏原，富含不饱和脂肪酸与钙质"),
    ("核桃仁", "坚果谷物", 0, "LOW", "LOW", 1, "树坚果类强致敏原之一，存储受潮易滋生黄曲霉毒素"),
    ("黄油/稀奶油", "乳制品", 1, "LOW", "LOW", 1, "高饱和脂肪乳制品，含牛奶蛋白与乳糖，心血管与乳糖不耐受人群受限"),
    ("奶酪/芝士", "乳制品", 0, "LOW", "LOW", 1, "浓缩乳制品，高蛋白高钠含乳蛋白致敏原"),
    ("火腿/腊肠", "肉禽蛋类", 2, "MEDIUM", "LOW", 0, "加工腌腊肉制品，常含亚硝酸钠护色防腐剂且钠含量偏高，忌与海鲜同食"),
    ("泡菜/酸菜", "原料蔬菜", 2, "LOW", "LOW", 0, "腌渍发酵蔬菜，亚硝酸盐高峰期（第4-8天）切勿售卖"),
    ("浓汤复合调味料", "食品添加剂", 2, "HIGH", "LOW", 0, "含高钠谷氨酸钠与呈味核苷酸二钠，嘌呤及钠盐负荷显著偏高"),
    ("辣椒红/焦糖色", "食品添加剂", 1, "LOW", "LOW", 0, "食品工业着色剂，过量用于掩盖食材不新鲜感官属于违规行为"),
]

# 菜谱原料金词映射规则（按顺序优先命中长词，映射至上方标准食材库）
SYNONYM_TO_INGREDIENT: List[Tuple[str, str]] = [
    ("基围虾", "海虾"), ("对虾", "海虾"), ("大虾", "海虾"), ("虾仁", "海虾"), ("鲜虾", "海虾"), ("虾", "海虾"),
    ("三文鱼", "三文鱼刺身"), ("带鱼", "海鱼(带鱼/黄鱼)"), ("黄鱼", "海鱼(带鱼/黄鱼)"), ("多宝鱼", "海鱼(带鱼/黄鱼)"),
    ("鲈鱼", "淡水鱼肉"), ("草鱼", "淡水鱼肉"), ("鲫鱼", "淡水鱼肉"), ("黑鱼", "淡水鱼肉"), ("鱼", "淡水鱼肉"),
    ("扇贝", "贝类(扇贝/蛤蜊)"), ("蛤蜊", "贝类(扇贝/蛤蜊)"), ("花甲", "贝类(扇贝/蛤蜊)"), ("生蚝", "贝类(扇贝/蛤蜊)"),
    ("猪肝", "动物内脏(猪肝)"), ("猪腰", "动物内脏(猪肝)"), ("鸭血", "动物内脏(猪肝)"), ("肥肠", "动物内脏(猪肝)"),
    ("腊肉", "火腿/腊肠"), ("腊肠", "火腿/腊肠"), ("香肠", "火腿/腊肠"), ("培根", "火腿/腊肠"), ("火腿", "火腿/腊肠"),
    ("五花肉", "猪肉"), ("猪蹄", "猪肉"), ("排骨", "猪肉"), ("里脊", "猪肉"), ("肉末", "猪肉"), ("瘦肉", "猪肉"), ("猪肉", "猪肉"),
    ("牛腩", "牛肉"), ("肥牛", "牛肉"), ("牛柳", "牛肉"), ("牛肉", "牛肉"),
    ("羊排", "羊肉"), ("羊腿", "羊肉"), ("羊肉", "羊肉"),
    ("鸡胸", "鸡肉"), ("鸡腿", "鸡肉"), ("鸡翅", "鸡肉"), ("仔鸡", "鸡肉"), ("鸡", "鸡肉"),
    ("老鸭", "鸭肉"), ("鸭肉", "鸭肉"), ("鸭", "鸭肉"),
    ("鸡蛋", "鸡蛋"), ("鸭蛋", "鸡蛋"), ("蛋黄", "鸡蛋"), ("蛋清", "鸡蛋"), ("全蛋", "鸡蛋"),
    ("内酯豆腐", "豆腐"), ("老豆腐", "豆腐"), ("豆干", "豆腐"), ("千张", "豆腐"), ("豆腐", "豆腐"),
    ("菠菜", "菠菜"), ("四季豆", "四季豆(扁豆)"), ("扁豆", "四季豆(扁豆)"),
    ("西红柿", "西红柿"), ("番茄酱", "西红柿"), ("番茄", "西红柿"),
    ("土豆", "土豆"), ("马铃薯", "土豆"), ("胡萝卜", "胡萝卜"), ("白萝卜", "白萝卜"), ("萝卜", "白萝卜"),
    ("冬瓜", "冬瓜"), ("山药", "山药"), ("莲藕", "莲藕"), ("藕", "莲藕"), ("黄瓜", "黄瓜"),
    ("白菜", "青菜/白菜"), ("青菜", "青菜/白菜"), ("娃娃菜", "青菜/白菜"), ("生菜", "青菜/白菜"), ("油菜", "青菜/白菜"),
    ("香菇", "香菇"), ("平菇", "香菇"), ("金针菇", "香菇"), ("木耳", "黑木耳"), ("银耳", "黑木耳"),
    ("酸菜", "泡菜/酸菜"), ("泡菜", "泡菜/酸菜"), ("雪菜", "泡菜/酸菜"),
    ("花生碎", "花生碎"), ("花生米", "花生碎"), ("花生酱", "花生碎"), ("花生", "花生碎"),
    ("黑芝麻", "黑芝麻/白芝麻"), ("白芝麻", "黑芝麻/白芝麻"), ("芝麻", "黑芝麻/白芝麻"), ("核桃", "核桃仁"),
    ("鲜牛奶", "鲜牛奶"), ("纯牛奶", "鲜牛奶"), ("牛奶", "鲜牛奶"), ("炼乳", "鲜牛奶"),
    ("淡奶油", "黄油/稀奶油"), ("稀奶油", "黄油/稀奶油"), ("黄油", "黄油/稀奶油"), ("奶酪", "奶酪/芝士"), ("芝士", "奶酪/芝士"),
    ("高筋面粉", "小麦面粉"), ("面粉", "小麦面粉"), ("面条", "小麦面粉"), ("淀粉", "小麦面粉"),
    ("糯米", "大米"), ("大米", "大米"), ("米饭", "大米"),
    ("白砂糖", "白砂糖"), ("冰糖", "白砂糖"), ("红糖", "白砂糖"), ("白糖", "白砂糖"), ("蔗糖", "白砂糖"),
    ("蜂蜜", "蜂蜜"), ("果糖", "精制高果糖浆"),
    ("酱油", "酱油/生抽"), ("生抽", "酱油/生抽"), ("老抽", "酱油/生抽"), ("蒸鱼豉油", "酱油/生抽"), ("蚝油", "酱油/生抽"),
    ("食用油", "大豆油/食用油"), ("植物油", "大豆油/食用油"), ("菜籽油", "大豆油/食用油"), ("豆油", "大豆油/食用油"),
    ("食用盐", "食用盐"), ("食盐", "食用盐"), ("盐", "食用盐"),
    ("花椒", "花椒/八角"), ("八角", "花椒/八角"), ("桂皮", "花椒/八角"),
    ("小米辣", "辣椒"), ("干辣椒", "辣椒"), ("青椒", "辣椒"), ("辣椒", "辣椒"),
    ("大蒜", "大蒜/葱姜"), ("生姜", "大蒜/葱姜"), ("小葱", "大蒜/葱姜"), ("香葱", "大蒜/葱姜"), ("蒜", "大蒜/葱姜"), ("姜", "大蒜/葱姜"), ("葱", "大蒜/葱姜"),
    ("鸡精", "浓汤复合调味料"), ("浓汤宝", "浓汤复合调味料"), ("味精", "浓汤复合调味料"),
]


def sql_str(v: Optional[str]) -> str:
    if v is None:
        return "NULL"
    escaped = str(v).replace("\\", "\\\\").replace("'", "''")
    return f"'{escaped}'"


def load_gi_map(comp_zip_path: str) -> Dict[str, str]:
    gi_map: Dict[str, str] = {}
    if not os.path.exists(comp_zip_path):
        return gi_map
    with zipfile.ZipFile(comp_zip_path) as z:
        gi_raw = json.loads(z.read("china-food-composition-data-main/json_gi_of_foods/glycemic_index_of_foods.json").decode("utf-8"))
        for grp in gi_raw:
            for item in grp.get("list", []):
                name = str(item.get("foodName", "")).strip()
                try:
                    gi_val = float(item.get("GI", 0))
                except Exception:
                    continue
                level = "HIGH" if gi_val >= 70 else ("MEDIUM" if gi_val >= 55 else "LOW")
                gi_map[name] = level
    return gi_map


def parse_ingredient_list(raw_str: str) -> List[str]:
    if not raw_str:
        return []
    try:
        items = ast.literal_eval(raw_str)
        if not isinstance(items, list):
            items = [raw_str]
    except Exception:
        items = re.split(r"[,，、;；]+", raw_str)
    res: List[str] = []
    for item in items:
        s = re.sub(r"\s*[\d.]+.*$", "", str(item)).strip()
        s = re.sub(r"\s+(适量|少许|半根|半个|几根|几个|克|毫升|碗|条|块|片|瓣).*$", "", s).strip()
        if s:
            res.append(s)
    return res


def match_standard_ingredient(raw_name: str) -> Optional[str]:
    for pat, std_name in SYNONYM_TO_INGREDIENT:
        if pat in raw_name:
            return std_name
    return None


def infer_dish_meta(name: str, craft: str, matched_ings: List[str]) -> Tuple[int, str, str, int, str, float]:
    # category
    if any(k in craft for k in ["汤", "煮", "炖", "煨", "煲"]) or any(k in name for k in ["汤", "羹", "粥", "煲"]):
        category = "汤煲"
    elif any(k in craft for k in ["拌", "腌", "卤"]) or any(k in name for k in ["凉拌", "沙拉", "白切", "口水鸡"]):
        category = "凉拌菜"
    elif any(k in name for k in ["面", "饭", "饼", "包", "饺", "粥", "糕", "塔", "蛋糕", "披萨"]):
        category = "面点主食"
    elif any(k in name for k in ["茶", "奶", "饮", "露", "豆浆", "果汁"]):
        category = "饮品"
    else:
        category = "热炒"

    has_pork = any(x in matched_ings for x in ["猪肉", "火腿/腊肠"])
    # stall assignment (1..8, strictly preserving halal constraint on stall 4)
    if not has_pork and any(k in name for k in ["羊", "牛", "清真", "拉面", "饼"]):
        stall_id = 4
    elif category == "饮品" or any(k in name for k in ["甜", "奶", "蛋糕", "蛋挞", "饼干", "果", "糖水"]):
        stall_id = 8
    elif any(k in name for k in ["虾", "蟹", "贝", "鱼", "粥"]) and not has_pork:
        stall_id = 2 if random.random() < 0.5 else 6
    elif category == "汤煲" or any(k in name for k in ["西湖", "排骨汤", "冬瓜", "山药", "莲藕", "老鸭"]):
        stall_id = 5
    elif any(k in name for k in ["叉烧", "烧鹅", "白切", "广式", "粤", "腊肠"]) or "蒸" in craft:
        stall_id = 6
    elif any(k in name for k in ["炖", "东北", "鲁", "地三鲜", "红烧", "焖"]) or craft in ("炖", "焖", "烧"):
        stall_id = 7
    elif category == "凉拌菜":
        stall_id = 3
    else:
        stall_id = 1

    # cooking_method & storage_temp & shelf_life
    cooking = craft.strip() if craft and craft.strip() else "炒"
    if len(cooking) > 8:
        cooking = cooking[:8]
    if category in ("凉拌菜", "饮品"):
        storage_temp = "低温冷藏2-6℃"
        shelf = 2
    elif category == "面点主食":
        storage_temp = "常温"
        shelf = 4
    else:
        storage_temp = "保温>60℃"
        shelf = 4

    base_price = 18.0 if any(k in matched_ings for k in ["海虾", "海鱼(带鱼/黄鱼)", "贝类(扇贝/蛤蜊)", "牛肉", "羊肉"]) else (
        9.0 if category in ("饮品", "面点主食") else 13.5
    )
    price = round(base_price + random.choice([-2.0, -1.0, 0.0, 1.5, 3.0]), 2)
    return stall_id, category, cooking, shelf, storage_temp, max(5.0, price)


def run_mysql_file(mysql_bin: str, user: str, password: str, host: str, port: int, sql_path: str):
    cmd = [
        mysql_bin,
        f"-h{host}",
        f"-P{port}",
        f"-u{user}",
        f"-p{password}",
        "--default-character-set=utf8mb4",
        "food_surveillance_db",
    ]
    with open(sql_path, "rb") as f:
        proc = subprocess.run(cmd, stdin=f, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(f"MySQL execute failed: {proc.stderr.decode('utf-8', errors='replace')}")


def query_mysql_tsv(mysql_bin: str, user: str, password: str, host: str, port: int, sql: str) -> List[List[str]]:
    cmd = [
        mysql_bin,
        f"-h{host}",
        f"-P{port}",
        f"-u{user}",
        f"-p{password}",
        "--default-character-set=utf8mb4",
        "-N",
        "-B",
        "food_surveillance_db",
        "-e",
        sql,
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode("utf-8", errors="replace"))
    lines = proc.stdout.decode("utf-8", errors="replace").splitlines()
    return [line.split("\t") for line in lines if line.strip()]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mysql-bin", default=DEFAULT_MYSQL_BIN)
    parser.add_argument("--host", default="localhost")
    parser.add_argument("--port", type=int, default=3306)
    parser.add_argument("--user", default="root")
    parser.add_argument("--password", default="root")
    parser.add_argument("--target-dishes", type=int, default=150)
    parser.add_argument("--target-inspections", type=int, default=1500)
    parser.add_argument("--reset", action="store_true", help="Clean previously imported dishes (>8) & logs (>7) before ingesting")
    args = parser.parse_args()

    random.seed(20261128)
    tada_zip = os.path.join(DOWNLOADS_DIR, "Ta-da-recipe-dataset-main.zip")
    comp_zip = os.path.join(DOWNLOADS_DIR, "china-food-composition-data-main.zip")

    if not os.path.exists(tada_zip) or not os.path.exists(comp_zip):
        raise FileNotFoundError("Missing Ta-da-recipe-dataset-main.zip or china-food-composition-data-main.zip in Downloads")

    gi_map = load_gi_map(comp_zip)

    # 1. Stalls + Ingredients bootstrap SQL
    sql_parts: List[str] = ["SET NAMES utf8mb4;\nUSE food_surveillance_db;\n"]

    if args.reset:
        sql_parts.append("DELETE FROM hazard_inspection_log WHERE id > 7;\n")
        sql_parts.append("DELETE FROM dish_ingredient_relation WHERE dish_id > 8;\n")
        sql_parts.append("DELETE FROM food_dish WHERE id > 8;\n")

    for sid, cname, sname, mgr, phone, score, grade, status in EXTRA_STALLS:
        sql_parts.append(
            f"INSERT INTO canteen_stall (id, canteen_name, stall_name, manager_name, contact_phone, hygiene_score, safety_grade, status) "
            f"VALUES ({sid}, {sql_str(cname)}, {sql_str(sname)}, {sql_str(mgr)}, {sql_str(phone)}, {score}, {sql_str(grade)}, {status}) "
            f"ON DUPLICATE KEY UPDATE canteen_name=VALUES(canteen_name), stall_name=VALUES(stall_name), safety_grade=VALUES(safety_grade);\n"
        )

    existing_ing_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, name FROM food_ingredient;")
    existing_ing_names = {r[1] for r in existing_ing_rows if len(r) >= 2}

    for name, cat, haz, purine, gi, allerg, desc in BASE_INGREDIENTS:
        if name in existing_ing_names:
            continue
        gi_val = gi_map.get(name, gi)
        sql_parts.append(
            f"INSERT INTO food_ingredient (name, category, hazard_level, purine_level, glycemic_index, common_allergen, description) "
            f"VALUES ({sql_str(name)}, {sql_str(cat)}, {haz}, {sql_str(purine)}, {sql_str(gi_val)}, {allerg}, {sql_str(desc)});\n"
        )

    with tempfile.NamedTemporaryFile("w", suffix=".sql", encoding="utf-8", delete=False) as tf:
        tf.write("".join(sql_parts))
        phase1_sql = tf.name
    try:
        run_mysql_file(args.mysql_bin, args.user, args.password, args.host, args.port, phase1_sql)
    finally:
        os.remove(phase1_sql)

    # Refresh ingredient id map
    ing_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, name FROM food_ingredient;")
    ing_name_to_id: Dict[str, int] = {r[1]: int(r[0]) for r in ing_rows if len(r) >= 2}

    existing_dish_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, stall_id, dish_name FROM food_dish ORDER BY id;")
    existing_dish_names = {r[2] for r in existing_dish_rows if len(r) >= 3}

    # 2. Fix known recipe gaps on Dish 1 (番茄炒鸡蛋) & Dish 4 (干煸四季豆肉沫), plus curated stall dishes utilizing additives
    phase2_sql: List[str] = ["SET NAMES utf8mb4;\nUSE food_surveillance_db;\n"]

    # Ensure 鸡蛋 in 番茄炒鸡蛋 (dish 1)
    egg_id = ing_name_to_id.get("鸡蛋")
    pork_id = ing_name_to_id.get("猪肉")
    if egg_id:
        phase2_sql.append(
            f"INSERT INTO dish_ingredient_relation (dish_id, ingredient_id, proportion, dosage_mg, is_raw) "
            f"SELECT 1, {egg_id}, '主料(40%)', 120.0, 0 FROM DUAL "
            f"WHERE NOT EXISTS (SELECT 1 FROM dish_ingredient_relation WHERE dish_id=1 AND ingredient_id={egg_id});\n"
        )
    if pork_id:
        phase2_sql.append(
            f"INSERT INTO dish_ingredient_relation (dish_id, ingredient_id, proportion, dosage_mg, is_raw) "
            f"SELECT 4, {pork_id}, '辅料肉沫(25%)', 80.0, 0 FROM DUAL "
            f"WHERE NOT EXISTS (SELECT 1 FROM dish_ingredient_relation WHERE dish_id=4 AND ingredient_id={pork_id});\n"
        )

    # Curated real demo dishes that make stalls 4,5,6,7,8 and previously unused additives active
    curated_dishes = [
        ("兰州传统牛肉拉面", 4, "面点主食", 14.0, "煮", 2, "保温>60℃", ["小麦面粉", "牛肉", "白萝卜", "大蒜/葱姜", "食用盐"]),
        ("清真手抓炖羊肉", 4, "热炒", 28.0, "炖", 4, "保温>60℃", ["羊肉", "胡萝卜", "大蒜/葱姜", "花椒/八角", "食用盐"]),
        ("西湖传统牛肉羹", 5, "汤煲", 15.0, "煮", 3, "保温>60℃", ["牛肉", "豆腐", "鸡蛋", "香菇", "食用盐"]),
        ("莲藕山药排骨瓦罐汤", 5, "汤煲", 16.0, "煨", 4, "保温>60℃", ["猪肉", "莲藕", "山药", "大蒜/葱姜", "食用盐"]),
        ("广式腊味煲仔饭", 6, "面点主食", 19.0, "焖", 3, "保温>60℃", ["大米", "火腿/腊肠", "青菜/白菜", "酱油/生抽", "亚硝酸钠"]),
        ("蒜蓉蒸扇贝粉丝", 6, "热炒", 24.0, "蒸", 2, "保温>60℃", ["贝类(扇贝/蛤蜊)", "大蒜/葱姜", "酱油/生抽", "辣椒"]),
        ("冰镇杨枝甘露果饮", 8, "饮品", 12.0, "冷调", 2, "低温冷藏2-6℃", ["鲜牛奶", "白砂糖", "日落黄(色素)", "山梨酸钾", "柠檬酸"]),
        ("无蔗糖气泡柠檬茶", 8, "饮品", 8.0, "冷调", 2, "低温冷藏2-6℃", ["柠檬酸", "阿斯巴甜", "苯甲酸钠"]),
        ("黑芝麻核桃全麦吐司", 8, "面点主食", 11.0, "烘焙", 6, "常温", ["小麦面粉", "黑芝麻/白芝麻", "核桃仁", "黄油/稀奶油", "鸡蛋"]),
        ("东北酸菜白肉血肠炖", 7, "汤煲", 18.0, "炖", 4, "保温>60℃", ["猪肉", "泡菜/酸菜", "动物内脏(猪肝)", "花椒/八角", "浓汤复合调味料"]),
    ]

    candidate_records: List[Tuple[str, int, str, str, int, str, float, List[str]]] = []
    for dname, sid, cat, price, craft, shelf, temp, ings in curated_dishes:
        if dname not in existing_dish_names:
            candidate_records.append((dname, sid, cat, craft, shelf, temp, price, ings))
            existing_dish_names.add(dname)

    # Read authentic Chinese recipes from Ta-da-recipe-dataset-main.zip
    with zipfile.ZipFile(tada_zip) as z:
        for csv_name, col_dish, col_craft, col_main, col_aux in [
            ("Ta-da-recipe-dataset-main/demo-recipe.csv", "名字", "工艺", "主料", "辅料"),
            ("Ta-da-recipe-dataset-main/Knowledge Graph Data/dishes.csv", "菜名", "工艺", "主料", "辅料"),
        ]:
            raw_text = z.read(csv_name).decode("gb18030", errors="replace")
            reader = csv.DictReader(io.StringIO(raw_text))
            for row in reader:
                if len(existing_dish_names) >= args.target_dishes:
                    break
                dname = str(row.get(col_dish, "")).strip()
                if not dname or len(dname) > 20 or len(dname) < 2 or dname in existing_dish_names:
                    continue
                if re.search(r"[？?]", dname):
                    continue
                craft = str(row.get(col_craft, "")).strip()
                raw_ings = parse_ingredient_list(row.get(col_main, "")) + parse_ingredient_list(row.get(col_aux, ""))
                mapped_ings: List[str] = []
                for ri in raw_ings:
                    std = match_standard_ingredient(ri)
                    if std and std in ing_name_to_id and std not in mapped_ings:
                        mapped_ings.append(std)
                if len(mapped_ings) < 2:
                    continue

                sid, cat, clean_craft, shelf, temp, price = infer_dish_meta(dname, craft, mapped_ings)
                # Preserve strict halal for stall 4
                if sid == 4 and any(m in mapped_ings for m in ["猪肉", "火腿/腊肠"]):
                    sid = 1
                candidate_records.append((dname, sid, cat, clean_craft, shelf, temp, price, mapped_ings[:6]))
                existing_dish_names.add(dname)

    for dname, sid, cat, clean_craft, shelf, temp, price, mapped_ings in candidate_records:
        phase2_sql.append(
            f"INSERT INTO food_dish (stall_id, dish_name, category, price, cooking_method, shelf_life_hours, storage_temp, status, create_time) "
            f"VALUES ({sid}, {sql_str(dname)}, {sql_str(cat)}, {price:.2f}, {sql_str(clean_craft)}, {shelf}, {sql_str(temp)}, 1, NOW());\n"
        )
        for idx, ing_name in enumerate(mapped_ings):
            ing_id = ing_name_to_id.get(ing_name)
            if not ing_id:
                continue
            prop = "主料(55%)" if idx == 0 else ("辅料(25%)" if idx == 1 else "调味搭配")
            dosage = 150.0 if idx == 0 else (80.0 if idx == 1 else 25.0)
            is_raw = 1 if ("刺身" in ing_name or (cat == "凉拌菜" and ing_name in ("黄瓜", "海虾", "贝类(扇贝/蛤蜊)"))) else 0
            phase2_sql.append(
                f"INSERT INTO dish_ingredient_relation (dish_id, ingredient_id, proportion, dosage_mg, is_raw) "
                f"SELECT d.id, {ing_id}, {sql_str(prop)}, {dosage}, {is_raw} FROM food_dish d WHERE d.dish_name = {sql_str(dname)} LIMIT 1;\n"
            )

    with tempfile.NamedTemporaryFile("w", suffix=".sql", encoding="utf-8", delete=False) as tf:
        tf.write("".join(phase2_sql))
        phase2_path = tf.name
    try:
        run_mysql_file(args.mysql_bin, args.user, args.password, args.host, args.port, phase2_path)
    finally:
        os.remove(phase2_path)

    # 3. Generate realistic historical hazard_inspection_log up to target_inspections
    all_dishes = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, stall_id, dish_name FROM food_dish ORDER BY id;")
    cur_insp_cnt = int(query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT COUNT(*) FROM hazard_inspection_log;")[0][0])

    needed_logs = max(0, args.target_inspections - cur_insp_cnt)
    phase3_sql: List[str] = ["SET NAMES utf8mb4;\nUSE food_surveillance_db;\n"]
    now = datetime.now().replace(microsecond=0)

    level_choices = ["SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"]
    level_weights = [0.46, 0.28, 0.16, 0.10]

    for i in range(needed_logs):
        d_row = all_dishes[i % len(all_dishes)]
        dish_id = int(d_row[0])
        stall_id = int(d_row[1])
        dish_name = d_row[2]

        lvl = random.choices(level_choices, weights=level_weights, k=1)[0]
        if lvl == "SAFE":
            score = round(random.uniform(6.0, 23.0), 2)
            conf = round(random.uniform(0.84, 0.99), 3)
            status = "DISMISSED"
            remark = f"例行复核正常：菜品【{dish_name}】明厨亮灶与索证索票合规"
        elif lvl == "LOW_RISK":
            score = round(random.uniform(25.0, 48.0), 2)
            conf = round(random.uniform(0.68, 0.92), 3)
            status = random.choice(["DISMISSED", "RECTIFIED"])
            remark = f"轻度加工/调味钠糖提示：【{dish_name}】已按建议贴标规范出餐"
        elif lvl == "MEDIUM_RISK":
            score = round(random.uniform(50.0, 72.0), 2)
            conf = round(random.uniform(0.72, 0.94), 3)
            status = "PENDING" if i > needed_logs - 25 else "RECTIFIED"
            remark = f"温控/焯水合规提醒：【{dish_name}】{'需限期校准保温档位并复查' if status == 'PENDING' else '已完成保温温度校准与留样复检'}"
        else:
            score = round(random.uniform(76.0, 96.5), 2)
            conf = round(random.uniform(0.80, 0.98), 3)
            status = "PENDING" if i > needed_logs - 20 else "RECTIFIED"
            remark = f"AI巡检高危预警：【{dish_name}】{'存在原料配伍/温控超时风险，等待档口整改' if status == 'PENDING' else '已完成下架清退、原料隔离与复核通过'}"

        hours_ago = int(((needed_logs - i) / max(1, needed_logs)) * 90 * 24) + random.randint(0, 6)
        ts = (now - timedelta(hours=hours_ago)).strftime("%Y-%m-%d %H:%M:%S")
        phase3_sql.append(
            f"INSERT INTO hazard_inspection_log (dish_id, stall_id, composite_risk_score, ml_predicted_level, ml_confidence, inspection_status, rectification_remark, create_time) "
            f"VALUES ({dish_id}, {stall_id}, {score}, {sql_str(lvl)}, {conf}, {sql_str(status)}, {sql_str(remark)}, {sql_str(ts)});\n"
        )

    if needed_logs > 0:
        with tempfile.NamedTemporaryFile("w", suffix=".sql", encoding="utf-8", delete=False) as tf:
            tf.write("".join(phase3_sql))
            phase3_path = tf.name
        try:
            run_mysql_file(args.mysql_bin, args.user, args.password, args.host, args.port, phase3_path)
        finally:
            os.remove(phase3_path)

    counts = query_mysql_tsv(
        args.mysql_bin, args.user, args.password, args.host, args.port,
        "SELECT 'canteen_stall', COUNT(*) FROM canteen_stall "
        "UNION ALL SELECT 'food_ingredient', COUNT(*) FROM food_ingredient "
        "UNION ALL SELECT 'food_dish', COUNT(*) FROM food_dish "
        "UNION ALL SELECT 'dish_ingredient_relation', COUNT(*) FROM dish_ingredient_relation "
        "UNION ALL SELECT 'hazard_inspection_log', COUNT(*) FROM hazard_inspection_log;"
    )
    print("=== MySQL Chinese Cuisine Ingestion Summary ===")
    for row in counts:
        print(f"  {row[0]}: {row[1]}")


if __name__ == "__main__":
    main()
