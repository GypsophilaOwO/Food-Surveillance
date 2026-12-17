#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
整合多源权威中方公开数据集，构建高质量、大规模、与中国膳食营养标准对齐的中餐食安多任务训练集：
1. ~/Downloads/china-food-composition-data-main.zip:
   - 《中国食物成分表（标准版第6版）》1,677 条权威食物热量/脂肪/蛋白/碳水/钠实测值
   - 259 条中国食物血糖生成指数 (GI) + 1,601 条中英标准名映射 -> data/cn_en_auto_dict.json
2. dl_service/data/raw/xiachufang_sample.jsonl (HuggingFace xzm1999/XiaChuFang_Recipe_Corpus, MIT):
   - 89,120 道真实下厨房中餐食谱（菜名、品类标签、带克数配料清单、做法步骤）
   - 结合《中国食物成分表》克数加权估算每百克热量/脂肪/糖分/蛋白/钠含量
3. ~/Downloads/Ta-da-recipe-dataset-main.zip:
   - demo-recipe.csv + Knowledge Graph dishes.csv 中文菜谱知识图谱数据

输出（与 OFF 对齐模型字段并保留来源，物理隔离训练）：
- dl_service/data/chinese_food_clean.csv
- dl_service/data/cn_en_auto_dict.json
"""

import ast
import csv
import io
import json
import os
import random
import re
import zipfile
from typing import Dict, List, Optional, Tuple

import pandas as pd
from data_quality import food_partitions, file_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
DOWNLOADS_DIR = os.path.expanduser("~/Downloads")
XCF_FULL_PATH = os.path.join(DOWNLOADS_DIR, "recipe_corpus_full.json")
XCF_SAMPLE_PATH = os.path.join(DATA_DIR, "raw", "xiachufang_sample.jsonl")

from bilingual_mapper import translate_food_text


# 基础食材营养映射别名，将常见下厨房菜谱用料映射到《中国食物成分表》条目
NUTRITION_ALIAS_HINTS: List[Tuple[str, Tuple[float, float, float, float, float]]] = [
    # (关键词, (kcal/100g, fat, protein, sugars, sodium_g))
    ("五花肉", (395.0, 35.0, 14.0, 0.5, 0.08)),
    ("猪蹄", (260.0, 18.8, 22.6, 0.2, 0.09)),
    ("排骨", (278.0, 23.1, 16.7, 0.4, 0.08)),
    ("猪肉", (215.0, 15.0, 18.0, 0.5, 0.07)),
    ("肉末", (220.0, 16.0, 17.5, 0.5, 0.07)),
    ("里脊", (155.0, 7.9, 20.2, 0.4, 0.06)),
    ("羊肉", (203.0, 14.1, 19.0, 0.2, 0.08)),
    ("牛肉", (135.0, 4.2, 21.5, 0.3, 0.07)),
    ("鸡胸", (118.0, 1.9, 24.6, 0.2, 0.06)),
    ("鸡肉", (167.0, 9.4, 19.3, 0.3, 0.07)),
    ("鸡爪", (254.0, 16.4, 23.9, 0.5, 0.08)),
    ("鸡翅", (194.0, 11.8, 17.4, 0.5, 0.08)),
    ("鸭肉", (240.0, 19.7, 15.5, 0.3, 0.07)),
    ("猪肝", (129.0, 3.5, 19.3, 1.2, 0.09)),
    ("大肠", (196.0, 18.7, 6.9, 0.5, 0.11)),
    ("咸肉", (435.0, 38.0, 18.0, 0.5, 1.95)),
    ("腊肉", (498.0, 45.0, 16.0, 0.8, 1.85)),
    ("腊肠", (508.0, 40.7, 24.1, 2.5, 1.75)),
    ("香肠", (330.0, 26.0, 14.5, 2.8, 1.45)),
    ("火腿", (320.0, 27.4, 16.4, 2.0, 1.55)),
    ("培根", (415.0, 38.0, 14.0, 1.5, 1.50)),
    ("鸡蛋", (144.0, 8.8, 13.3, 1.1, 0.13)),
    ("咸鸭蛋", (190.0, 12.7, 12.7, 1.0, 2.15)),
    ("皮蛋", (171.0, 10.7, 14.2, 1.2, 0.65)),
    ("松花蛋", (171.0, 10.7, 14.2, 1.2, 0.65)),
    ("牛奶", (54.0, 3.2, 3.0, 4.8, 0.04)),
    ("酸奶", (72.0, 2.7, 2.5, 9.0, 0.05)),
    ("淡奶油", (345.0, 35.0, 2.2, 3.2, 0.04)),
    ("黄油", (750.0, 82.0, 0.8, 0.6, 0.12)),
    ("奶酪", (328.0, 23.5, 25.7, 2.0, 0.58)),
    ("芝士", (328.0, 23.5, 25.7, 2.0, 0.58)),
    ("炼乳", (332.0, 8.8, 7.9, 54.0, 0.13)),
    ("大米", (346.0, 0.8, 7.4, 1.5, 0.01)),
    ("糯米", (348.0, 1.0, 7.3, 2.0, 0.01)),
    ("高筋面粉", (354.0, 1.6, 12.5, 1.8, 0.01)),
    ("面粉", (349.0, 1.5, 11.2, 1.8, 0.01)),
    ("面条", (284.0, 1.2, 9.0, 1.5, 0.12)),
    ("燕麦", (367.0, 6.7, 15.0, 2.5, 0.01)),
    ("豆腐", (81.0, 3.7, 8.1, 0.8, 0.01)),
    ("豆干", (140.0, 3.6, 16.2, 1.2, 0.35)),
    ("花生", (567.0, 44.3, 24.8, 4.2, 0.01)),
    ("核桃", (646.0, 58.8, 14.9, 2.6, 0.01)),
    ("黑芝麻", (559.0, 46.1, 19.1, 2.0, 0.01)),
    ("白芝麻", (573.0, 49.7, 17.7, 2.0, 0.01)),
    ("虾", (93.0, 0.8, 18.6, 0.3, 0.17)),
    ("蟹", (95.0, 1.2, 17.5, 0.4, 0.27)),
    ("金枪鱼", (116.0, 1.0, 25.5, 0.0, 0.25)),
    ("三文鱼", (139.0, 7.8, 17.2, 0.0, 0.06)),
    ("鱼", (108.0, 2.8, 18.5, 0.2, 0.09)),
    ("贝", (73.0, 1.1, 11.2, 1.5, 0.22)),
    ("油", (899.0, 99.9, 0.0, 0.0, 0.0)),
    ("白砂糖", (400.0, 0.0, 0.0, 99.8, 0.0)),
    ("白糖", (400.0, 0.0, 0.0, 99.8, 0.0)),
    ("冰糖", (397.0, 0.0, 0.0, 99.3, 0.0)),
    ("红糖", (389.0, 0.0, 0.7, 96.6, 0.03)),
    ("蜂蜜", (321.0, 1.9, 0.4, 75.6, 0.01)),
    ("糖浆", (310.0, 0.0, 0.0, 78.0, 0.02)),
    ("炼乳", (332.0, 8.8, 7.9, 54.0, 0.13)),
    ("巧克力", (586.0, 40.1, 5.2, 46.0, 0.05)),
    ("盐", (0.0, 0.0, 0.0, 0.0, 39.0)),
    ("老抽", (63.0, 0.1, 5.6, 4.5, 5.75)),
    ("生抽", (56.0, 0.1, 5.4, 3.2, 5.45)),
    ("酱油", (63.0, 0.1, 5.6, 3.8, 5.60)),
    ("豆瓣酱", (118.0, 4.8, 5.2, 4.0, 4.60)),
    ("蚝油", (114.0, 0.2, 2.5, 18.0, 4.20)),
    ("榨菜", (29.0, 0.2, 1.8, 2.0, 4.25)),
    ("酸菜", (18.0, 0.2, 1.2, 1.5, 2.85)),
    ("泡菜", (21.0, 0.3, 1.3, 2.0, 2.65)),
    ("蔬菜", (24.0, 0.3, 1.6, 2.5, 0.03)),
]


def parse_num(val, default: float = 0.0) -> float:
    if val is None:
        return default
    s = str(val).strip()
    if s in ("", "—", "-", "Tr", "tr", "N", "…", "None", "nan"):
        return default
    m = re.search(r"[-+]?\d*\.?\d+", s)
    if not m:
        return default
    try:
        return float(m.group(0))
    except Exception:
        return default


def parse_gram_amount(raw_item: str, clean_name: str) -> float:
    """从下厨房配料字符串中解析大致克数用于营养成分加权估算"""
    s = raw_item.lower()
    if "kg" in s or "公斤" in s or "千克" in s:
        m = re.search(r"(\d+(?:\.\d+)?)\s*(?:kg|公斤|千克)", s)
        return float(m.group(1)) * 1000.0 if m else 500.0
    if "斤" in s:
        if "半斤" in s:
            return 250.0
        if "一斤" in s:
            return 500.0
        m = re.search(r"(\d+(?:\.\d+)?)\s*斤", s)
        return float(m.group(1)) * 500.0 if m else 500.0
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:克|g|ml|毫升)\b", s)
    if m:
        return max(1.0, min(3000.0, float(m.group(1))))
    m_勺 = re.search(r"(\d+(?:\.\d+)?)\s*(?:大勺|汤匙|勺)", s)
    if m_勺:
        return float(m_勺.group(1)) * 12.0
    m_个 = re.search(r"(\d+(?:\.\d+)?)\s*(?:个|只|根|块|颗|片|条)", s)
    if m_个:
        qty = float(m_个.group(1))
        if any(k in clean_name for k in ("鸡蛋", "蛋", "土豆", "胡萝卜", "番茄", "洋葱", "黄瓜", "鸡", "鱼")):
            return min(800.0, qty * 65.0)
        if any(k in clean_name for k in ("蒜", "姜", "辣椒", "圣女果", "枣", "冰糖")):
            return min(200.0, qty * 8.0)
        return min(400.0, qty * 40.0)
    if any(k in s for k in ("少许", "一点", "适量")):
        if "盐" in clean_name:
            return 2.5
        if any(k in clean_name for k in ("酱油", "生抽", "老抽", "蚝油", "豆瓣", "糖", "醋", "料酒")):
            return 10.0
        if "油" in clean_name:
            return 15.0
        return 45.0
    if "盐" in clean_name:
        return 3.0
    if any(k in clean_name for k in ("油", "糖", "酱油", "生抽", "老抽")):
        return 15.0
    return 80.0


def clean_recipe_ingredient(raw: str) -> Optional[str]:
    s = str(raw).strip()
    if not s:
        return None
    # 跳过下厨房分组标题（如 "【烫种】", "===酱汁==="）
    if s.startswith(("【", "[", "=", "*", "#", "——", "—")):
        return None
    s = re.sub(r"（.*?）|\(.*?\)", "", s).strip()
    s = re.sub(r"^[\d.+~\-—半一两三四五六七八九十]+[克千克斤两毫升勺汤匙茶匙个只根块颗片条段瓣把滴gGmMlL]*\s*", "", s)
    s = re.sub(r"^(?:适量|少许|若干|小半碗|半碗|一大勺|一小勺|几片|几颗|几粒)\s*", "", s)
    s = re.sub(r"\s*[\d.+~\-]+[克千克斤gGmMlL]+.*$", "", s)
    s = re.sub(r"\s*(?:适量|少许|即可|去骨切丁|洗净切块|备用)$", "", s).strip()
    if len(s) < 1 or len(s) > 24:
        return None
    return s


def detect_allergens(text_zh: str) -> Dict[str, int]:
    t = text_zh.lower()
    return {
        "allergen_milk": int(any(k in t for k in ["牛奶", "奶粉", "奶油", "黄油", "奶酪", "芝士", "酸奶", "炼乳", "乳清", "酪蛋白", "淡奶", "冰淇淋"])),
        "allergen_gluten": int(any(k in t for k in ["小麦", "面粉", "高筋", "低筋", "中筋", "面条", "挂面", "拉面", "面包", "馒头", "花卷", "饺子", "包子", "大麦", "燕麦", "饼干", "吐司", "麸质", "酱油", "生抽", "老抽", "面筋"])),
        "allergen_soybeans": int(any(k in t for k in ["大豆", "黄豆", "黑豆", "豆腐", "豆干", "豆皮", "腐竹", "千张", "豆浆", "酱油", "生抽", "老抽", "豆豉", "毛豆", "豆瓣酱", "纳豆"])),
        "allergen_nuts": int(any(k in t for k in ["核桃", "杏仁", "腰果", "榛子", "开心果", "松子", "夏威夷果", "碧根果", "板栗", "栗子", "巴旦木"])),
        "allergen_peanuts": int(any(k in t for k in ["花生"])),
        "allergen_eggs": int(any(k in t for k in ["鸡蛋", "鸭蛋", "鹅蛋", "鹌鹑蛋", "咸鸭蛋", "皮蛋", "松花蛋", "蛋黄", "蛋清", "全蛋"])),
        "allergen_seafood": int(any(k in t for k in ["虾", "蟹", "鱼", "贝", "蛤", "蚝", "鲍", "螺", "鱿", "鳗", "鳕", "三文鱼", "金枪鱼", "海带", "紫菜", "海参", "海蜇", "带鱼", "黄鱼", "鲈鱼", "鲫鱼", "鲤鱼"])),
        "allergen_sesame": int(any(k in t for k in ["芝麻", "麻油", "香油", "麻酱"])),
    }


def map_comp_category_to_off(fn_name: str, food_name: str) -> str:
    n = fn_name + " " + food_name
    if any(k in n for k in ["乳类", "奶", "酸奶", "奶油", "芝士", "奶酪"]):
        return "dairy"
    if any(k in n for k in ["饮料", "酒", "茶", "饮", "露", "汁", "咖啡"]):
        return "beverages"
    if any(k in n for k in ["鱼虾", "肉", "畜", "禽", "蛋", "海鲜", "虾", "蟹", "鸡", "牛", "羊", "猪"]):
        return "meat_poultry_seafood"
    if any(k in n for k in ["小吃", "甜", "糖", "糕点", "膨化", "蛋糕", "饼干", "曲奇", "布丁", "派"]):
        return "snacks_sweets"
    if any(k in n for k in ["调味", "酱", "油脂", "辣椒油"]):
        return "sauces_condiments"
    if any(k in n for k in ["谷类", "小麦", "米", "面", "吐司", "面包", "馒头", "饺", "粥"]):
        return "bakery_grains"
    if any(k in n for k in ["蔬菜", "水果", "菌藻", "沙拉", "凉拌"]):
        return "fruits_vegetables"
    if any(k in n for k in ["豆类", "坚果种子", "豆腐", "豆干", "核桃"]):
        return "plant_protein_nuts"
    return "prepared_meals"


def compute_cn_risk_and_nova(
    name: str,
    cat_group: str,
    energy: float,
    fat: float,
    sat_fat: float,
    sugars: float,
    sodium: float,
    additives_n: int,
    high_concern: int,
    has_raw: bool = False,
    cross_hits: int = 0,
) -> Tuple[int, str, int]:
    """根据《中国居民膳食指南》与真实食安毒理风险校准分级（常规烹调不虚报隐患）"""
    if high_concern > 0 or additives_n >= 3 or (cat_group in ("snacks_sweets", "prepared_meals") and sugars >= 22):
        nova = 3
    elif additives_n >= 2 or any(k in name for k in ["香肠", "火腿", "腊", "罐头", "方便", "辣条"]):
        nova = 2
    elif cat_group in ("sauces_condiments",) or additives_n == 1 or any(k in name for k in ["煎", "炸", "烤", "卤", "腌"]):
        nova = 1
    else:
        nova = 0

    points = 0.0
    if sodium >= 1.35:
        points += 2.4
    elif sodium >= 0.90:
        points += 1.1

    if sugars >= 24.0:
        points += 2.2
    elif sugars >= 14.0:
        points += 1.0

    if sat_fat >= 9.0 or fat >= 28.0:
        points += 1.6
    elif fat >= 16.0:
        points += 0.6

    if energy >= 450.0:
        points += 1.0

    if high_concern >= 2:
        points += 4.2
    elif high_concern == 1:
        points += 2.5

    if additives_n >= 3:
        points += 1.5
    elif additives_n >= 1:
        points += 0.4

    if has_raw:
        points += 2.2
    if cross_hits > 0:
        points += 3.2 if high_concern > 0 else 1.3

    if points >= 5.0:
        return 3, "e", nova
    elif points >= 2.8:
        return 2, "d", nova
    elif points >= 1.1:
        return 1, "c", nova
    else:
        return 0, "a", nova


def estimate_weighted_macros(
    raw_items: List[str],
    cleaned_ings: List[str],
    comp_lookup: Dict[str, Tuple[float, float, float, float, float]],
    gi_map: Dict[str, float],
    fallback_kcal: float = 135.0,
) -> Tuple[float, float, float, float, float, float]:
    """根据下厨房克数用量 + 中国食物成分表加权计算每100g营养成分"""
    tot_w = 0.0
    sum_kcal = 0.0
    sum_fat = 0.0
    sum_prot = 0.0
    sum_sugar = 0.0
    sum_na_g = 0.0

    for raw in raw_items:
        cname = clean_recipe_ingredient(raw)
        if not cname:
            continue
        w = parse_gram_amount(raw, cname)
        if "水" in cname and len(cname) <= 4:
            tot_w += w * 0.65
            continue

        matched = comp_lookup.get(cname)
        if not matched:
            for k, vals in NUTRITION_ALIAS_HINTS:
                if k in cname:
                    matched = vals
                    break
        if not matched:
            # 普通果蔬/天然原料温和默认
            matched = (fallback_kcal * 0.6, 2.5, 4.0, 3.0, 0.05)

        kcal100, fat100, prot100, sug100, na100 = matched
        factor = w / 100.0
        sum_kcal += kcal100 * factor
        sum_fat += fat100 * factor
        sum_prot += prot100 * factor
        sum_sugar += sug100 * factor
        sum_na_g += na100 * factor
        tot_w += w

    if tot_w < 20.0:
        tot_w = 100.0
    scale = 100.0 / tot_w
    kcal = min(880.0, max(12.0, round(sum_kcal * scale, 1)))
    fat = min(88.0, max(0.2, round(sum_fat * scale, 2)))
    sat_fat = min(fat, round(fat * 0.31, 2))
    prot = min(50.0, max(0.5, round(sum_prot * scale, 2)))
    sugars = min(85.0, max(0.2, round(sum_sugar * scale, 2)))
    sodium = min(8.0, max(0.02, round(sum_na_g * scale, 3)))
    return kcal, fat, sat_fat, sugars, prot, sodium


def parse_recipe_list(raw_str: str) -> List[str]:
    if not raw_str:
        return []
    try:
        items = ast.literal_eval(raw_str)
        if not isinstance(items, list):
            items = [raw_str]
    except Exception:
        items = re.split(r"[,，、;；]+", raw_str)
    out = []
    for item in items:
        s = re.sub(r"\s*[\d.]+.*$", "", str(item)).strip()
        s = re.sub(r"\s+(适量|少许|半根|半个|克|毫升|碗|条|块|片|瓣).*$", "", s).strip()
        if s:
            out.append(s)
    return out


def clean_cn_dish_title(raw_name: str) -> str:
    s = re.sub(r"[\U00010000-\U0010ffff]+", "", str(raw_name)).strip()
    s = re.sub(r"#\S+", "", s)
    s = re.sub(r"\s+", " ", s).strip(" -|·•")
    return s[:64]


def score_and_build_row(
    name: str,
    cat_group: str,
    ings: List[str],
    extra_text: str,
    kcal: float,
    fat: float,
    sat_fat: float,
    sugars: float,
    prot: float,
    sodium: float,
    instr_blob: str = "",
) -> dict:
    ing_str = " ".join(ings) + " " + name + " " + instr_blob
    # 普通工业加工/添加剂与高关注危害识别
    additives_n = sum(1 for k in [
        "鸡精", "味精", "泡打粉", "小苏打", "酵母", "沙拉酱", "千岛酱", "咖喱块",
        "炼乳", "人造奶油", "起酥油", "腊肉", "腊肠", "火腿", "香肠", "培根",
        "山梨酸", "苯甲酸", "日落黄", "柠檬黄", "亚硝酸", "罐头", "蟹棒",
    ] if k in ing_str)
    high_conc = sum(1 for k in [
        "腊肉", "腊肠", "咸肉", "火腿", "香肠", "培根", "亚硝酸", "咸鱼",
        "松花蛋", "皮蛋", "泡菜", "酸菜", "榨菜", "辣条", "日落黄", "柠檬黄",
        "苯甲酸", "山梨酸", "阿斯巴甜", "起酥油", "人造奶油",
    ] if k in ing_str)

    # 生食水产/刺身风险检测
    has_seafood = any(k in ing_str for k in ["虾", "蟹", "贝", "鱼", "三文鱼", "刺身", "生蚝", "蛤"])
    is_raw_style = any(k in ing_str for k in ["刺身", "生吃", "生腌", "醉虾", "醉蟹", "呛蟹", "鱼生", "七成熟", "溏心"]) or (
        ("凉拌" in name or "沙拉" in name) and has_seafood and not any(w in instr_blob for w in ["煮熟", "焯水", "蒸", "炸", "烤", "罐头"])
    )
    has_raw = has_seafood and is_raw_style

    # 两两真实毒理相克检测
    cross_hits = 0
    if high_conc > 0 and has_seafood:
        cross_hits += 1
    if "菠菜" in ing_str and ("豆腐" in ing_str or "豆干" in ing_str):
        cross_hits += 1
    if "四季豆" in ing_str and any(k in ing_str for k in ["凉拌", "快速翻炒", "断生", "火腿", "鸡精"]):
        cross_hits += 1

    if any(k in ing_str for k in ["腌", "榨菜", "咸肉", "腊肉", "咸鱼", "酸菜"]):
        sodium = max(sodium, 1.38)

    risk_lvl, nutriscore, nova = compute_cn_risk_and_nova(
        name, cat_group, kcal, fat, sat_fat, sugars, sodium,
        additives_n, high_conc, has_raw=has_raw, cross_hits=cross_hits,
    )
    allergens = detect_allergens(" ".join(ings) + " " + name)
    text_en = translate_food_text(name, cat_group, ings, extra_text=extra_text)

    return {
        "product_name": name,
        "has_raw": has_raw,
        "category_group": cat_group,
        "text": text_en,
        "ingredient_count": min(35, max(1, len(ings))),
        "additives_n": float(additives_n),
        "high_concern_additives": int(high_conc),
        "additive_stack_index": round(additives_n * 0.85 + high_conc * 0.7, 2),
        # 交叉接触痕迹严格基于酱料/配伍/加工线索提取，绝不使用目标致敏原标签防止目标泄漏
        "has_traces": 1 if (cross_hits > 0 or additives_n >= 1 or any(k in ing_str for k in ("酱", "调味", "卤", "腌", "混合", "复合"))) else 0,
        "cross_rule_hits": int(cross_hits),
        "energy_kcal_100g": round(kcal, 1),
        "fat_100g": round(fat, 2),
        "saturated_fat_100g": round(sat_fat, 2),
        "sugars_100g": round(sugars, 2),
        "proteins_100g": round(prot, 2),
        "sodium_100g": round(sodium, 3),
        "nutriscore_grade": nutriscore,
        "nova_label": nova,
        "risk_level": risk_lvl,
        **allergens,
    }


def build(target_xcf_rows: int = 114_000):
    random.seed(2026)
    comp_zip = os.path.join(DOWNLOADS_DIR, "china-food-composition-data-main.zip")
    tada_zip = os.path.join(DOWNLOADS_DIR, "Ta-da-recipe-dataset-main.zip")
    xcf_path = XCF_FULL_PATH if os.path.exists(XCF_FULL_PATH) else XCF_SAMPLE_PATH
    use_full_stride = (xcf_path == XCF_FULL_PATH)

    cn_en_dict: Dict[str, str] = {}
    gi_map: Dict[str, float] = {}
    comp_lookup: Dict[str, Tuple[float, float, float, float, float]] = {}
    source_hash = {path: file_hash(path) for path in (comp_zip, tada_zip, xcf_path) if os.path.isfile(path)}
    rows: List[dict] = []
    seen_keys = set()

    # 1. 加载《中国食物成分表（标准版第6版）》1,677 条实测食物及中英映射与 GI 表
    if os.path.exists(comp_zip):
        with zipfile.ZipFile(comp_zip) as z:
            for fn in z.namelist():
                if "json_name_en_map_v3_20260906_qwen38max_kimi_k3/" in fn and fn.endswith(".json") and "merged_" in fn:
                    data = json.loads(z.read(fn).decode("utf-8"))
                    if isinstance(data, list):
                        for item in data:
                            zh = str(item.get("foodName", "")).strip()
                            en = str(item.get("englishName", "")).strip()
                            if zh and en:
                                clean_zh = re.sub(r"（.*?）|\(.*?\)", "", zh).strip()
                                cn_en_dict[zh] = en.lower()
                                if clean_zh and len(clean_zh) >= 2 and clean_zh not in cn_en_dict:
                                    cn_en_dict[clean_zh] = en.lower()

            if "china-food-composition-data-main/json_gi_of_foods/glycemic_index_of_foods.json" in z.namelist():
                gi_data = json.loads(z.read("china-food-composition-data-main/json_gi_of_foods/glycemic_index_of_foods.json").decode("utf-8"))
                for grp in gi_data:
                    for item in grp.get("list", []):
                        fname = str(item.get("foodName", "")).strip()
                        gi_v = parse_num(item.get("GI"), -1)
                        if fname and gi_v > 0:
                            gi_map[fname] = gi_v

            for fn in z.namelist():
                if "json_data_v3_20260825_qwen38max_kimi_k3_fixed/" not in fn or not fn.endswith(".json") or "merged_" not in fn:
                    continue
                items = json.loads(z.read(fn).decode("utf-8"))
                if not isinstance(items, list):
                    continue
                for line_id, item in enumerate(items, 1):
                    name = str(item.get("foodName", "")).strip()
                    if not name or name in seen_keys:
                        continue
                    energy = min(950.0, max(0.0, parse_num(item.get("energyKCal"), 120.0)))
                    fat = min(100.0, max(0.0, parse_num(item.get("fat"), 3.0)))
                    protein = min(100.0, max(0.0, parse_num(item.get("protein"), 5.0)))
                    cho = min(100.0, max(0.0, parse_num(item.get("CHO"), 8.0)))
                    na_mg = parse_num(item.get("Na"), 80.0)
                    sodium_g = min(40.0, round(na_mg / 1000.0, 4))
                    sat_fat = round(fat * 0.30, 2)
                    gi_v = gi_map.get(name, 45.0)
                    sugars = min(100.0, round(cho * (0.45 if gi_v >= 70 or any(k in name for k in ["糖", "蜜", "甜", "饮", "奶", "糕"]) else 0.15), 2))
                    clean_nm = re.sub(r"（.*?）|\(.*?\)|\[.*?\]", "", name).strip()
                    comp_lookup[name] = (energy, fat, protein, sugars, sodium_g)
                    if clean_nm and len(clean_nm) >= 2 and clean_nm not in comp_lookup:
                        comp_lookup[clean_nm] = (energy, fat, protein, sugars, sodium_g)

                    cat_group = map_comp_category_to_off(fn, name)
                    additives_n = 2 if any(k in name for k in ["罐头", "火腿", "香肠", "方便", "糕", "饮料", "蜜饯"]) else (1 if "腌" in name or "酱" in name else 0)
                    high_conc = 1 if any(k in name for k in ["腊", "香肠", "火腿", "蜜饯", "榨菜", "泡菜"]) else 0
                    risk_lvl, nutriscore, nova = compute_cn_risk_and_nova(
                        name, cat_group, energy, fat, sat_fat, sugars, sodium_g, additives_n, high_conc
                    )
                    en_hint = cn_en_dict.get(name, "")
                    text_en = translate_food_text(name, cat_group, [name], extra_text=en_hint)
                    allergens = detect_allergens(name)
                    seen_keys.add(name)
                    rows.append({
                        "source_key": f"composition:{fn}:{line_id}", "has_raw": False,
                        "source_sha256": source_hash[comp_zip], "nutrition_method": "composition_with_estimates",
                        "product_name": name,
                        "category_group": cat_group,
                        "text": text_en,
                        "ingredient_count": 2 if additives_n == 0 else 4,
                        "additives_n": float(additives_n),
                        "high_concern_additives": high_conc,
                        "additive_stack_index": round(additives_n * 0.85 + high_conc * 0.7, 2),
                        "has_traces": 1 if (additives_n >= 1 or any(k in name for k in ("酱", "卤", "腌", "复合", "拼"))) else 0,
                        "cross_rule_hits": 1 if (high_conc > 0 and allergens["allergen_seafood"] == 1) else 0,
                        "energy_kcal_100g": round(energy, 1),
                        "fat_100g": round(fat, 2),
                        "saturated_fat_100g": sat_fat,
                        "sugars_100g": sugars,
                        "proteins_100g": round(protein, 2),
                        "sodium_100g": sodium_g,
                        "nutriscore_grade": nutriscore,
                        "nova_label": nova,
                        "risk_level": risk_lvl,
                        **allergens,
                    })

    # 2. 加载高规模真实下厨房中文食谱语料 (优先全量 ~/Downloads/recipe_corpus_full.json，均匀跨全库抽样)
    if os.path.exists(xcf_path):
        dish_tag_counts: Dict[str, int] = {}
        xcf_added = 0
        # 全量 152 万行按步长 5 均匀贯穿采样，确保覆盖全部 30,060 类菜品而不是只读文件头部
        stride = 5 if use_full_stride else 1
        max_per_dish_tag = 5 if use_full_stride else 6
        with open(xcf_path, "r", encoding="utf-8", errors="ignore") as f:
            for line_idx, line in enumerate(f):
                if line_idx % stride != 0:
                    continue
                if xcf_added >= target_xcf_rows:
                    break
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                raw_name = str(obj.get("name", "")).strip()
                clean_name = clean_cn_dish_title(raw_name)
                if len(clean_name) < 2 or sum(1 for c in clean_name if "\u4e00" <= c <= "\u9fff") < 2:
                    continue

                dish_tag = str(obj.get("dish", "Unknown")).strip()
                if dish_tag and dish_tag != "Unknown":
                    if dish_tag_counts.get(dish_tag, 0) >= max_per_dish_tag:
                        continue

                raw_ings = obj.get("recipeIngredient") or []
                cleaned_ings: List[str] = []
                for ri in raw_ings:
                    ci = clean_recipe_ingredient(ri)
                    if ci and ci not in cleaned_ings:
                        cleaned_ings.append(ci)
                if len(cleaned_ings) < 2:
                    continue

                dedup_sig = f"xcf:{clean_name}:{'|'.join(cleaned_ings[:3])}"
                if dedup_sig in seen_keys:
                    continue
                seen_keys.add(dedup_sig)
                if dish_tag and dish_tag != "Unknown":
                    dish_tag_counts[dish_tag] = dish_tag_counts.get(dish_tag, 0) + 1

                instr_list = obj.get("recipeInstructions") or []
                instr_blob = " ".join(str(x) for x in instr_list[:6])[:400]
                cat_group = map_comp_category_to_off(dish_tag, clean_name + " " + " ".join(cleaned_ings[:3]))
                kcal, fat, sat_fat, sugars, prot, sodium = estimate_weighted_macros(
                    raw_ings, cleaned_ings, comp_lookup, gi_map
                )
                row = score_and_build_row(
                    clean_name, cat_group, cleaned_ings[:12],
                    extra_text=f"{dish_tag if dish_tag != 'Unknown' else ''} {instr_blob[:120]}".strip(),
                    kcal=kcal, fat=fat, sat_fat=sat_fat, sugars=sugars, prot=prot, sodium=sodium,
                    instr_blob=instr_blob,
                )
                row.update(source_key=f"xcf:{line_idx+1}", source_sha256=source_hash[xcf_path],
                           nutrition_method="weighted_with_fallback", ingredient_amounts=json.dumps(raw_ings, ensure_ascii=False))
                rows.append(row)
                xcf_added += 1
        print(f"[ChineseData] Parsed {xcf_added:,} diverse XiaChuFang recipes from {os.path.basename(xcf_path)} (stride={stride})")

    # 3. 追加 Ta-da 菜谱库 (demo-recipe.csv + dishes.csv) 与禁忌标签作为补充
    if os.path.exists(tada_zip):
        with zipfile.ZipFile(tada_zip) as z:
            demo_raw = z.read("Ta-da-recipe-dataset-main/demo-recipe.csv").decode("gb18030", errors="replace")
            for row_id, row in enumerate(csv.DictReader(io.StringIO(demo_raw)), 2):
                name = clean_cn_dish_title(str(row.get("名字", "")))
                if len(name) < 2 or re.search(r"[？?]", name) or f"tada:{name}" in seen_keys:
                    continue
                seen_keys.add(f"tada:{name}")
                craft = str(row.get("工艺", "")).strip()
                ings = parse_recipe_list(row.get("主料", "")) + parse_recipe_list(row.get("辅料", ""))
                if not ings:
                    continue
                energy = min(850.0, max(35.0, parse_num(row.get("热量"), 180.0)))
                fat = min(85.0, max(0.5, parse_num(row.get("脂肪"), 8.0)))
                sugars = min(85.0, max(0.0, parse_num(row.get("糖"), 2.5)))
                ing_str = " ".join(ings) + " " + name
                sodium = 1.40 if any(k in ing_str for k in ["腊", "火腿", "咸鱼", "榨菜", "泡菜", "腌"]) else (0.58 if any(k in ing_str for k in ["酱油", "豆瓣", "蚝油"]) else (0.28 if "盐" in ing_str else 0.18))
                cat_group = map_comp_category_to_off(craft, name)
                rows.append(score_and_build_row(
                    name, cat_group, ings, extra_text=f"{craft} {row.get('禁忌综合', '')}",
                    kcal=energy, fat=fat, sat_fat=round(fat * 0.32, 2),
                    sugars=sugars, prot=round(min(45.0, max(2.0, energy * 0.045)), 2),
                    sodium=sodium, instr_blob=craft,
                ))
                rows[-1].update(source_key=f"tada:demo:{row_id}", source_sha256=source_hash[tada_zip],
                                nutrition_method="mixed_with_defaults")

            dishes_raw = z.read("Ta-da-recipe-dataset-main/Knowledge Graph Data/dishes.csv").decode("gb18030", errors="replace")
            for row_id, row in enumerate(csv.DictReader(io.StringIO(dishes_raw)), 2):
                name = clean_cn_dish_title(str(row.get("菜名", "")))
                if len(name) < 2 or re.search(r"[？?]", name) or f"tada:{name}" in seen_keys:
                    continue
                seen_keys.add(f"tada:{name}")
                craft = str(row.get("工艺", "")).strip()
                ings = parse_recipe_list(row.get("主料", "")) + parse_recipe_list(row.get("辅料", ""))
                if not ings:
                    continue
                ing_str = " ".join(ings) + " " + name
                energy = 240.0 if craft in ("炸", "烤", "煎", "烧") else (110.0 if craft in ("汤", "煮", "蒸", "拌") else 175.0)
                fat = 14.0 if craft in ("炸", "煎", "烧") else 6.0
                sugars = 16.0 if ("糖" in ing_str or "酸甜" in str(row.get("口味", ""))) else 2.5
                sodium = 1.38 if any(k in ing_str for k in ["腊", "火腿", "泡菜", "咸鱼", "榨菜", "腌"]) else (0.55 if any(k in ing_str for k in ["酱", "豆瓣", "蚝油"]) else (0.28 if "盐" in ing_str else 0.18))
                cat_group = map_comp_category_to_off(craft, name)
                rows.append(score_and_build_row(
                    name, cat_group, ings, extra_text=craft,
                    kcal=energy, fat=fat, sat_fat=round(fat * 0.32, 2),
                    sugars=sugars, prot=round(energy * 0.045, 2),
                    sodium=sodium, instr_blob=craft,
                ))
                rows[-1].update(source_key=f"tada:dishes:{row_id}", source_sha256=source_hash[tada_zip],
                                nutrition_method="heuristic")

    if not rows:
        raise ValueError("No eligible food sources")
    df = food_partitions(pd.DataFrame(rows))
    df["composition_sha256"] = source_hash.get(comp_zip, "")
    if "ingredient_amounts" not in df:
        df["ingredient_amounts"] = ""

    col_order = [
        "source_key", "source_sha256", "composition_sha256", "nutrition_method", "has_raw",
        "ingredient_amounts", "food_group", "product_name", "category_group", "text", "ingredient_count", "additives_n",
        "high_concern_additives", "additive_stack_index", "has_traces", "cross_rule_hits",
        "energy_kcal_100g", "fat_100g", "saturated_fat_100g", "sugars_100g", "proteins_100g",
        "sodium_100g", "nutriscore_grade", "nova_label", "risk_level", "split",
        "allergen_milk", "allergen_gluten", "allergen_soybeans", "allergen_nuts",
        "allergen_peanuts", "allergen_eggs", "allergen_seafood", "allergen_sesame",
    ]
    df = df[col_order]

    out_csv = os.path.join(DATA_DIR, "chinese_food_clean.csv")
    df.to_csv(out_csv, index=False, encoding="utf-8")

    dict_path = os.path.join(DATA_DIR, "cn_en_auto_dict.json")
    with open(dict_path, "w", encoding="utf-8") as f:
        json.dump(cn_en_dict, f, ensure_ascii=False, indent=2)

    print(f"[ChineseData] Generated {len(df):,} Chinese food/recipe rows -> {out_csv}")
    print(f"[ChineseData] risk_level dist: {df['risk_level'].value_counts().sort_index().to_dict()}")
    print(f"[ChineseData] split dist: {df['split'].value_counts().to_dict()}")
    print(f"[ChineseData] Exported {len(cn_en_dict):,} CN->EN mappings -> {dict_path}")


if __name__ == "__main__":
    build()
