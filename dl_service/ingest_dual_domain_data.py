#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
构建中美双域（CN / US）物理隔离且数据体量均衡的标准 MySQL 业务库：
1. Schema 迁移：为 canteen_stall / food_dish 添加 data_domain ('CN' | 'US') 与复合索引
2. 中方餐饮域 (data_domain = 'CN')：
   - 8 家中式风味档口（ID 1..8），按档口配额均衡入库 120 道代表中餐菜品（每口 15 道，保留 ID 1..8 核心示范菜）
   - 1,200 条中餐档口智能巡检流水
3. 美方进口/预包装食品域 (data_domain = 'US')：
   - 6 家细分进口商超与冷链专柜（ID 9..14）
   - 从 dl_service/data/off_food_clean.csv 按专柜与风险等级双维配额抽取 120 款纯原生商品（每柜 20 款，保留真实英文商品名与配料解析关联）
   - 1,200 条进口专柜与冷链巡检监管流水
4. 完成后自动清理本地 Redis 缓存，防止前端/API 命中旧数据

用法:
  python dl_service/ingest_dual_domain_data.py --password root --cn-dishes 120 --us-dishes 120 --cn-inspections 1200 --us-inspections 1200
"""

import argparse
import csv
import io
import os
import random
import re
import socket
import tempfile
import zipfile
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple

from ingest_chinese_cuisine import (
    BASE_INGREDIENTS,
    DEFAULT_MYSQL_BIN,
    DOWNLOADS_DIR,
    EXTRA_STALLS,
    infer_dish_meta,
    load_gi_map,
    match_standard_ingredient,
    parse_ingredient_list,
    query_mysql_tsv,
    run_mysql_file,
    sql_str,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
OFF_CSV_PATH = os.path.join(BASE_DIR, "data", "off_food_clean.csv")
MIGRATION_SQL_PATH = os.path.join(PROJECT_ROOT, "src", "main", "resources", "db", "add_dual_domain.sql")

US_STALLS = [
    (9, "进口食品严选商超", "进口烘焙谷物与麦片专柜", "Liam Miller", "13900000012", 92.50, "A", 1, "US"),
    (10, "进口生鲜冷链馆", "进口低温熟食与轻食冷柜", "Emma Davis", "13900000013", 86.50, "B", 1, "US"),
    (11, "进口食品严选商超", "进口风味零食与糕点专柜", "Noah Wilson", "13900000014", 94.00, "A", 1, "US"),
    (12, "进口食品严选商超", "进口精品饮品与冲调专柜", "Olivia Brown", "13900000015", 95.50, "A", 1, "US"),
    (13, "进口食品严选商超", "西式调味酱料与佐料专柜", "Ethan Clark", "13900000016", 91.00, "B", 1, "US"),
    (14, "进口生鲜冷链馆", "进口冷链乳品与芝士冷柜", "Sophia Lee", "13900000017", 93.00, "A", 1, "US"),
]

US_CATEGORY_TO_STALL = {
    "面点主食": (9, "常温", 72),
    "熟食肉禽": (10, "低温冷藏2-6℃", 24),
    "预制即食": (10, "低温冷藏2-6℃", 24),
    "烘烤零食": (11, "常温", 90),
    "饮品": (12, "常温", 60),
    "酱料调味": (13, "常温", 90),
    "乳制品": (14, "低温冷藏2-6℃", 14),
}

# 补充美方 Open Food Facts 商品常用添加剂与基底原料特征（保持全中文/英文可读性）
US_EXTRA_INGREDIENTS = [
    ("异抗坏血酸钠(E316)", "食品添加剂", 1, "LOW", "LOW", 0, "欧美熟肉制品常见护色抗氧化剂 (Sodium erythorbate)，过量会加重代谢钠负荷"),
    ("大豆卵磷脂(E322)", "豆制品", 0, "LOW", "LOW", 1, "欧美巧克力、威化与烘焙食品常用乳化剂，含微量大豆蛋白致敏风险"),
    ("食用明胶/动物胶质", "肉禽蛋类", 0, "LOW", "LOW", 0, "常用于欧美糖果、肉冻及乳制品增稠，来源通常为猪牛皮骨胶原"),
    ("大麦麦芽/燕麦麸质", "坚果谷物", 0, "LOW", "MEDIUM", 1, "麦片与谷物棒常用原料，含麸质及谷物蛋白，乳糜泻与麸质过敏者慎用"),
    ("氢化植物油/棕榈油", "食品添加剂", 2, "LOW", "LOW", 0, "欧美快餐烘焙及零食常用饱和/氢化油脂，高反式脂肪与心血管隐患指数偏高"),
    ("玉米糖浆/麦芽糊精", "食品添加剂", 1, "LOW", "HIGH", 0, "典型北美工业高果糖甜味与膨化辅料，升高血糖负荷与胰岛素抵抗风险"),
    ("苹果干/果脯干", "原料蔬菜", 0, "LOW", "MEDIUM", 0, "欧美早餐麦片棒常用冻干/浓缩水果干，糖分浓缩但富含膳食纤维"),
]

OFF_CATEGORY_ZH = {
    "meat_poultry_seafood": "熟食肉禽",
    "dairy": "乳制品",
    "snacks_sweets": "烘烤零食",
    "beverages": "饮品",
    "bakery_grains": "面点主食",
    "sauces_condiments": "酱料调味",
    "prepared_meals": "预制即食",
    "fruits_vegetables": "烘烤零食",
    "plant_protein_nuts": "烘烤零食",
    "other": "预制即食",
}


def is_clean_chinese_dish_name(name: str) -> bool:
    if not name or len(name) < 2 or len(name) > 12:
        return False
    bad_patterns = [
        r"[！!？?【】\[\]()（）~～—\-/、\d]",
        r"(新吃法|教程|学起来|于谦|孔老师|做法|怎么|如何|家常快手|懒人版|好吃|下饭|入味|秘制家常|大厨|一倒|出锅|宝宝辅食|圣诞|年夜)",
    ]
    for pat in bad_patterns:
        if re.search(pat, name):
            return False
    # 至少包含 2 个汉字，排除纯英文或杂字符
    cjk = re.findall(r"[\u4e00-\u9fff]", name)
    return len(cjk) >= 2 and len(cjk) == len(name)


def parse_off_ingredients(row: dict, ing_name_to_id: Dict[str, int]) -> List[str]:
    text = (row.get("text") or "").lower()
    picked: List[str] = []

    rules = [
        (lambda: int(float(row.get("allergen_peanuts", 0) or 0)) == 1 or "peanut" in text, "花生碎"),
        (lambda: int(float(row.get("allergen_milk", 0) or 0)) == 1 or any(k in text for k in ("milk", "whey", "dairy", "cream", "cheese", "butter")), "鲜牛奶"),
        (lambda: int(float(row.get("allergen_eggs", 0) or 0)) == 1 or "egg" in text, "鸡蛋"),
        (lambda: int(float(row.get("allergen_seafood", 0) or 0)) == 1 or any(k in text for k in ("salmon", "tuna", "fish", "shrimp", "crab", "prawn")), "海鱼(带鱼/黄鱼)" if "shrimp" not in text else "海虾"),
        (lambda: int(float(row.get("allergen_gluten", 0) or 0)) == 1 or any(k in text for k in ("wheat", "gluten", "flour", "barley", "oats")), "大麦麦芽/燕麦麸质" if ("oat" in text or "barley" in text) else "小麦面粉"),
        (lambda: int(float(row.get("allergen_nuts", 0) or 0)) == 1 or any(k in text for k in ("almond", "walnut", "cashew", "hazelnut", "pecan")), "核桃仁"),
        (lambda: int(float(row.get("allergen_soybeans", 0) or 0)) == 1 or "lecithin" in text or "soy" in text, "大豆卵磷脂(E322)" if "lecithin" in text else "豆腐"),
        (lambda: int(float(row.get("allergen_sesame", 0) or 0)) == 1 or "sesame" in text, "黑芝麻/白芝麻"),
        (lambda: any(k in text for k in ("nitrite", "e250", "e251", "cured", "bacon", "jerky")), "亚硝酸钠"),
        (lambda: any(k in text for k in ("erythorbate", "e316")), "异抗坏血酸钠(E316)"),
        (lambda: any(k in text for k in ("benzoate", "e211")), "苯甲酸钠"),
        (lambda: any(k in text for k in ("sorbate", "e202")), "山梨酸钾"),
        (lambda: any(k in text for k in ("yellow", "e110", "e102", "e129", "caramel", "e150")), "日落黄(色素)"),
        (lambda: any(k in text for k in ("fructose", "corn syrup", "maltodextrin")), "玉米糖浆/麦芽糊精"),
        (lambda: "sugar" in text or float(row.get("sugars_100g", 0) or 0) >= 12.0, "白砂糖"),
        (lambda: any(k in text for k in ("palm oil", "canola", "shortening", "hydrogenated")), "氢化植物油/棕榈油"),
        (lambda: "beef" in text, "牛肉"),
        (lambda: "pork" in text or "ham" in text or "sausage" in text, "猪肉"),
        (lambda: "chicken" in text or "turkey" in text, "鸡肉"),
        (lambda: "salt" in text or "sodium" in text or float(row.get("sodium_100g", 0) or 0) >= 0.45, "食用盐"),
        (lambda: "citric" in text or "e330" in text, "柠檬酸"),
        (lambda: "aspartame" in text or "sucralose" in text or "acesulfame" in text, "阿斯巴甜"),
        (lambda: "raisin" in text or "apple" in text or "berry" in text, "苹果干/果脯干"),
    ]

    for cond_fn, ing_name in rules:
        if ing_name in ing_name_to_id and ing_name not in picked:
            try:
                if cond_fn():
                    picked.append(ing_name)
            except Exception:
                pass
        if len(picked) >= 6:
            break

    # 兜底确保至少关联 2 项规范特征以便四表联查和推理展示
    fallbacks = ["大麦麦芽/燕麦麸质", "白砂糖", "食用盐", "玉米糖浆/麦芽糊精"]
    for fb in fallbacks:
        if len(picked) >= 2:
            break
        if fb in ing_name_to_id and fb not in picked:
            picked.append(fb)
    return picked[:6]


def load_clean_off_products(target_count: int = 120) -> List[dict]:
    if not os.path.exists(OFF_CSV_PATH):
        raise FileNotFoundError(f"Missing {OFF_CSV_PATH}")

    us_stall_ids = [row[0] for row in US_STALLS]
    buckets: Dict[int, Dict[int, List[dict]]] = {
        sid: {0: [], 1: [], 2: [], 3: []} for sid in us_stall_ids
    }
    seen_names = set()
    with open(OFF_CSV_PATH, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            name = " ".join(str(row.get("product_name", "")).split()).strip()
            if not name or len(name) < 6 or len(name) > 52:
                continue
            if not name.isascii():
                continue
            if re.search(r"[{}\[\]|<>]|http|\.com|^\d+$", name.lower()):
                continue
            key = name.lower()
            if key in seen_names:
                continue
            try:
                rl = int(float(row.get("risk_level", 1) or 1))
                ing_c = int(float(row.get("ingredient_count", 0) or 0))
            except Exception:
                continue
            if rl not in (0, 1, 2, 3) or ing_c < 3:
                continue
            cat_zh = OFF_CATEGORY_ZH.get(row.get("category_group", "other"), "预制即食")
            sid = US_CATEGORY_TO_STALL.get(cat_zh, (9, "常温", 72))[0]
            if sid not in buckets:
                continue
            # 优先保留 split == test 里的样本，真实检验跨系统闭环
            if row.get("split") != "test" and len(buckets[sid][rl]) > 300:
                continue
            seen_names.add(key)
            buckets[sid][rl].append(row)

    # 按 6 个进口专柜等额配额 + 专柜内风险等级分层抽样（每柜 20 款）
    base_q, rem_q = divmod(target_count, len(us_stall_ids))
    selected: List[dict] = []
    for idx_s, sid in enumerate(us_stall_ids):
        stall_quota = base_q + (1 if idx_s < rem_q else 0)
        rl_quotas = {
            0: int(stall_quota * 0.25),
            1: int(stall_quota * 0.30),
            2: int(stall_quota * 0.25),
        }
        rl_quotas[3] = stall_quota - sum(rl_quotas.values())
        picked_stall: List[dict] = []
        leftover_pool: List[dict] = []
        for rl in (0, 1, 2, 3):
            pool = buckets[sid][rl]
            random.shuffle(pool)
            take = min(rl_quotas[rl], len(pool))
            picked_stall.extend(pool[:take])
            leftover_pool.extend(pool[take:])
        if len(picked_stall) < stall_quota and leftover_pool:
            random.shuffle(leftover_pool)
            need = stall_quota - len(picked_stall)
            picked_stall.extend(leftover_pool[:need])
        selected.extend(picked_stall)

    random.shuffle(selected)
    return selected[:target_count]


def flush_redis_caches(host: str = "127.0.0.1", port: int = 6379):
    """Best-effort RESP ping & delete known cache prefixes on Redis"""
    keys_to_del = [
        "stall:list",
        "dish:list:all",
        "dish:details:default",
        "inspection:overview:stats",
    ]
    for sid in range(1, 16):
        keys_to_del.append(f"dish:list:stall:{sid}")
    try:
        with socket.create_connection((host, port), timeout=1.5) as s:
            for k in keys_to_del:
                cmd = f"*2\r\n$3\r\nDEL\r\n${len(k)}\r\n{k}\r\n".encode("utf-8")
                s.sendall(cmd)
            # Clear wildcard domain caches safely via FLUSHDB only if local dev redis
            s.sendall(b"*1\r\n$7\r\nFLUSHDB\r\n")
            s.recv(512)
        print("[Redis] 本地缓存已刷新清空")
    except Exception as e:
        print(f"[Redis] 跳过缓存清理 (不影响数据库写入): {e}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mysql-bin", default=DEFAULT_MYSQL_BIN)
    parser.add_argument("--host", default="localhost")
    parser.add_argument("--port", type=int, default=3306)
    parser.add_argument("--user", default="root")
    parser.add_argument("--password", default="root")
    parser.add_argument("--cn-dishes", type=int, default=120)
    parser.add_argument("--us-dishes", type=int, default=120)
    parser.add_argument("--cn-inspections", type=int, default=1200)
    parser.add_argument("--us-inspections", type=int, default=1200)
    args = parser.parse_args()

    random.seed(20261129)

    # 1. Run idempotent schema migration (add data_domain + indexes)
    if os.path.exists(MIGRATION_SQL_PATH):
        run_mysql_file(args.mysql_bin, args.user, args.password, args.host, args.port, MIGRATION_SQL_PATH)

    tada_zip = os.path.join(DOWNLOADS_DIR, "Ta-da-recipe-dataset-main.zip")
    comp_zip = os.path.join(DOWNLOADS_DIR, "china-food-composition-data-main.zip")
    gi_map = load_gi_map(comp_zip)

    # 2. Reset non-core dishes & inspection logs cleanly so dual domains are 100% pure & non-mixed
    sql1: List[str] = [
        "SET NAMES utf8mb4;\nUSE food_surveillance_db;\n",
        "DELETE FROM hazard_inspection_log;\n",
        "DELETE FROM dish_ingredient_relation WHERE dish_id > 8;\n",
        "DELETE FROM food_dish WHERE id > 8;\n",
        "UPDATE canteen_stall SET data_domain='CN' WHERE id <= 8;\n",
        "UPDATE food_dish SET data_domain='CN' WHERE id <= 8;\n",
    ]
    for sid, cname, sname, mgr, phone, score, grade, status in EXTRA_STALLS:
        sql1.append(
            f"INSERT INTO canteen_stall (id, canteen_name, stall_name, manager_name, contact_phone, hygiene_score, safety_grade, status, data_domain) "
            f"VALUES ({sid}, {sql_str(cname)}, {sql_str(sname)}, {sql_str(mgr)}, {sql_str(phone)}, {score}, {sql_str(grade)}, {status}, 'CN') "
            f"ON DUPLICATE KEY UPDATE canteen_name=VALUES(canteen_name), stall_name=VALUES(stall_name), safety_grade=VALUES(safety_grade), data_domain='CN';\n"
        )
    for sid, cname, sname, mgr, phone, score, grade, status, dom in US_STALLS:
        sql1.append(
            f"INSERT INTO canteen_stall (id, canteen_name, stall_name, manager_name, contact_phone, hygiene_score, safety_grade, status, data_domain) "
            f"VALUES ({sid}, {sql_str(cname)}, {sql_str(sname)}, {sql_str(mgr)}, {sql_str(phone)}, {score}, {sql_str(grade)}, {status}, {sql_str(dom)}) "
            f"ON DUPLICATE KEY UPDATE canteen_name=VALUES(canteen_name), stall_name=VALUES(stall_name), hygiene_score=VALUES(hygiene_score), safety_grade=VALUES(safety_grade), data_domain={sql_str(dom)};\n"
        )

    existing_ing_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, name FROM food_ingredient;")
    existing_ing_names = {r[1] for r in existing_ing_rows if len(r) >= 2}

    for name, cat, haz, purine, gi, allerg, desc in BASE_INGREDIENTS + US_EXTRA_INGREDIENTS:
        if name in existing_ing_names:
            continue
        gi_val = gi_map.get(name, gi)
        sql1.append(
            f"INSERT INTO food_ingredient (name, category, hazard_level, purine_level, glycemic_index, common_allergen, description) "
            f"VALUES ({sql_str(name)}, {sql_str(cat)}, {haz}, {sql_str(purine)}, {sql_str(gi_val)}, {allerg}, {sql_str(desc)});\n"
        )
        existing_ing_names.add(name)

    with tempfile.NamedTemporaryFile("w", suffix=".sql", encoding="utf-8", delete=False) as tf:
        tf.write("".join(sql1))
        p1 = tf.name
    try:
        run_mysql_file(args.mysql_bin, args.user, args.password, args.host, args.port, p1)
    finally:
        os.remove(p1)

    ing_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, name FROM food_ingredient;")
    ing_name_to_id: Dict[str, int] = {r[1]: int(r[0]) for r in ing_rows if len(r) >= 2}

    core_cn_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, stall_id, dish_name FROM food_dish WHERE data_domain='CN';")
    cn_names = {r[2] for r in core_cn_rows if len(r) >= 3}
    cn_stall_counts: Dict[int, int] = {sid: 0 for sid in range(1, 9)}
    for r in core_cn_rows:
        if len(r) >= 3:
            sid_existing = int(r[1])
            if sid_existing in cn_stall_counts:
                cn_stall_counts[sid_existing] += 1

    base_cn_q, rem_cn_q = divmod(args.cn_dishes, 8)
    cn_stall_quotas: Dict[int, int] = {
        sid: base_cn_q + (1 if sid <= rem_cn_q else 0) for sid in range(1, 9)
    }

    # 3. Populate CLEAN CN dishes balanced across all 8 stalls (15 per stall = 120)
    sql2: List[str] = ["SET NAMES utf8mb4;\nUSE food_surveillance_db;\n"]
    curated_cn = [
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

    cn_records: List[Tuple[str, int, str, str, int, str, float, List[str]]] = []
    for dname, sid, cat, price, craft, shelf, temp, ings in curated_cn:
        if dname not in cn_names and cn_stall_counts.get(sid, 0) < cn_stall_quotas.get(sid, 15):
            cn_records.append((dname, sid, cat, craft, shelf, temp, price, ings))
            cn_names.add(dname)
            cn_stall_counts[sid] = cn_stall_counts.get(sid, 0) + 1

    cn_candidates: Dict[int, List[Tuple[str, int, str, str, int, str, float, List[str]]]] = {
        sid: [] for sid in range(1, 9)
    }
    pool_limit = {sid: max(45, cn_stall_quotas[sid] * 3) for sid in range(1, 9)}

    with zipfile.ZipFile(tada_zip) as z:
        for csv_name, col_dish, col_craft, col_main, col_aux in [
            ("Ta-da-recipe-dataset-main/demo-recipe.csv", "名字", "工艺", "主料", "辅料"),
            ("Ta-da-recipe-dataset-main/Knowledge Graph Data/dishes.csv", "菜名", "工艺", "主料", "辅料"),
        ]:
            raw_text = z.read(csv_name).decode("gb18030", errors="replace")
            reader = csv.DictReader(io.StringIO(raw_text))
            for row in reader:
                if all(len(cn_candidates[s]) >= pool_limit[s] for s in range(1, 9)):
                    break
                dname = str(row.get(col_dish, "")).strip()
                if not is_clean_chinese_dish_name(dname) or dname in cn_names:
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
                if sid == 4 and any(m in mapped_ings for m in ["猪肉", "火腿/腊肠"]):
                    sid = 1
                cn_names.add(dname)
                if len(cn_candidates[sid]) < pool_limit[sid]:
                    cn_candidates[sid].append((dname, sid, cat, clean_craft, shelf, temp, price, mapped_ings[:6]))

    leftover_cn: List[Tuple[str, int, str, str, int, str, float, List[str]]] = []
    for sid in range(1, 9):
        pool = cn_candidates[sid]
        random.shuffle(pool)
        need = max(0, cn_stall_quotas[sid] - cn_stall_counts[sid])
        cn_records.extend(pool[:need])
        cn_stall_counts[sid] += min(need, len(pool))
        leftover_cn.extend(pool[need:])

    total_cn_now = sum(cn_stall_counts.values())
    if total_cn_now < args.cn_dishes and leftover_cn:
        random.shuffle(leftover_cn)
        cn_records.extend(leftover_cn[: args.cn_dishes - total_cn_now])

    for dname, sid, cat, clean_craft, shelf, temp, price, mapped_ings in cn_records:
        sql2.append(
            f"INSERT INTO food_dish (stall_id, dish_name, category, price, cooking_method, shelf_life_hours, storage_temp, status, data_domain, create_time) "
            f"VALUES ({sid}, {sql_str(dname)}, {sql_str(cat)}, {price:.2f}, {sql_str(clean_craft)}, {shelf}, {sql_str(temp)}, 1, 'CN', NOW());\n"
        )
        for idx, ing_name in enumerate(mapped_ings):
            ing_id = ing_name_to_id.get(ing_name)
            if not ing_id:
                continue
            prop = "主料(55%)" if idx == 0 else ("辅料(25%)" if idx == 1 else "调味搭配")
            dosage = 150.0 if idx == 0 else (80.0 if idx == 1 else 25.0)
            is_raw = 1 if ("刺身" in ing_name or (cat == "凉拌菜" and ing_name in ("黄瓜", "海虾", "贝类(扇贝/蛤蜊)"))) else 0
            sql2.append(
                f"INSERT INTO dish_ingredient_relation (dish_id, ingredient_id, proportion, dosage_mg, is_raw) "
                f"SELECT d.id, {ing_id}, {sql_str(prop)}, {dosage}, {is_raw} FROM food_dish d WHERE d.dish_name = {sql_str(dname)} AND d.data_domain='CN' LIMIT 1;\n"
            )

    # 4. Populate pure native Open Food Facts US dishes (data_domain = 'US', stalls 9 & 10)
    us_products = load_clean_off_products(target_count=args.us_dishes)
    for row in us_products:
        pname = " ".join(str(row["product_name"]).split()).strip()
        cat_grp = row.get("category_group", "other")
        cat_zh = OFF_CATEGORY_ZH.get(cat_grp, "预制即食")
        nova = int(float(row.get("nova_label", 2) or 2)) + 1
        nutri = str(row.get("nutriscore_grade", "c") or "c").upper()
        cooking = f"预包装食品 · 营养评级 {nutri}（NOVA-{nova} 加工度）"
        sid, temp, shelf = US_CATEGORY_TO_STALL.get(cat_zh, (9, "常温", 72))
        price = round(random.choice([1.49, 1.99, 2.29, 2.49, 2.99, 3.49, 3.99, 4.49, 4.99, 5.49, 5.99, 6.49, 6.99, 7.99, 8.99]), 2)
        mapped_us_ings = parse_off_ingredients(row, ing_name_to_id)
        is_raw_row = 1 if ("raw " in str(row.get("text", "")).lower() or "salmon" in str(row.get("text", "")).lower()) else 0

        sql2.append(
            f"INSERT INTO food_dish (stall_id, dish_name, category, price, cooking_method, shelf_life_hours, storage_temp, status, data_domain, create_time) "
            f"VALUES ({sid}, {sql_str(pname)}, {sql_str(cat_zh)}, {price:.2f}, {sql_str(cooking)}, {shelf}, {sql_str(temp)}, 1, 'US', NOW());\n"
        )
        for idx, ing_name in enumerate(mapped_us_ings):
            ing_id = ing_name_to_id.get(ing_name)
            if not ing_id:
                continue
            prop = "OFF主配料" if idx == 0 else ("OFF次配料" if idx == 1 else "OFF添加/成分")
            dosage = 120.0 if idx == 0 else (60.0 if idx == 1 else 20.0)
            ing_raw = 1 if (is_raw_row == 1 and idx == 0) else 0
            sql2.append(
                f"INSERT INTO dish_ingredient_relation (dish_id, ingredient_id, proportion, dosage_mg, is_raw) "
                f"SELECT d.id, {ing_id}, {sql_str(prop)}, {dosage}, {ing_raw} FROM food_dish d WHERE d.dish_name = {sql_str(pname)} AND d.data_domain='US' LIMIT 1;\n"
            )

    with tempfile.NamedTemporaryFile("w", suffix=".sql", encoding="utf-8", delete=False) as tf:
        tf.write("".join(sql2))
        p2 = tf.name
    try:
        run_mysql_file(args.mysql_bin, args.user, args.password, args.host, args.port, p2)
    finally:
        os.remove(p2)

    # 5. Generate strictly separated CN (1,200) and US (300) inspection logs
    cn_dish_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, stall_id, dish_name FROM food_dish WHERE data_domain='CN' ORDER BY id;")
    us_dish_rows = query_mysql_tsv(args.mysql_bin, args.user, args.password, args.host, args.port, "SELECT id, stall_id, dish_name FROM food_dish WHERE data_domain='US' ORDER BY id;")

    sql3: List[str] = ["SET NAMES utf8mb4;\nUSE food_surveillance_db;\n"]
    now = datetime.now().replace(microsecond=0)
    levels = ["SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"]

    for i in range(args.cn_inspections):
        d = cn_dish_rows[i % len(cn_dish_rows)]
        did, sid, dname = int(d[0]), int(d[1]), d[2]
        lvl = random.choices(levels, weights=[0.64, 0.23, 0.09, 0.04], k=1)[0]
        if lvl == "SAFE":
            sc, cf, st = round(random.uniform(6, 22), 2), round(random.uniform(0.85, 0.99), 3), "DISMISSED"
            rm = f"[CN中餐巡检] 复核通过：【{dname}】明厨亮灶与索证索票合格"
        elif lvl == "LOW_RISK":
            sc, cf, st = round(random.uniform(25, 46), 2), round(random.uniform(0.70, 0.92), 3), random.choice(["DISMISSED", "RECTIFIED"])
            rm = f"[CN中餐巡检] 轻度糖盐/致敏提示：【{dname}】已按要求补充餐牌标注"
        elif lvl == "MEDIUM_RISK":
            sc, cf, st = round(random.uniform(50, 72), 2), round(random.uniform(0.74, 0.94), 3), "PENDING" if i >= args.cn_inspections - 18 else "RECTIFIED"
            rm = f"[CN中餐巡检] 温控与生熟提示：【{dname}】{'待校准保温槽温度并复检' if st == 'PENDING' else '已完成保温校准及留样复检'}"
        else:
            sc, cf, st = round(random.uniform(76, 96), 2), round(random.uniform(0.82, 0.98), 3), "PENDING" if i >= args.cn_inspections - 14 else "RECTIFIED"
            rm = f"[CN中餐巡检] 高危拦截预警：【{dname}】{'疑似配伍/超期存储隐患，待档口立即整改' if st == 'PENDING' else '已下架清退问题批次并通过复核'}"
        ts = (now - timedelta(hours=int(((args.cn_inspections - i) / max(1, args.cn_inspections)) * 90 * 24) + random.randint(0, 6))).strftime("%Y-%m-%d %H:%M:%S")
        sql3.append(
            f"INSERT INTO hazard_inspection_log (dish_id, stall_id, composite_risk_score, ml_predicted_level, ml_confidence, inspection_status, rectification_remark, create_time) "
            f"VALUES ({did}, {sid}, {sc}, {sql_str(lvl)}, {cf}, {sql_str(st)}, {sql_str(rm)}, {sql_str(ts)});\n"
        )

    for i in range(args.us_inspections):
        d = us_dish_rows[i % len(us_dish_rows)]
        did, sid, dname = int(d[0]), int(d[1]), d[2]
        lvl = random.choices(levels, weights=[0.58, 0.26, 0.11, 0.05], k=1)[0]
        if lvl == "SAFE":
            sc, cf, st = round(random.uniform(8, 24), 2), round(random.uniform(0.84, 0.99), 3), "DISMISSED"
            rm = f"[进口专柜例检] 例行核查通过：【{dname}】营养标签、保质期与外包装密封完好"
        elif lvl == "LOW_RISK":
            sc, cf, st = round(random.uniform(26, 48), 2), round(random.uniform(0.70, 0.92), 3), random.choice(["DISMISSED", "RECTIFIED"])
            rm = f"[进口专柜提示] 糖盐与致敏成分提醒：【{dname}】已完善货架中文敏原提示签"
        elif lvl == "MEDIUM_RISK":
            sc, cf, st = round(random.uniform(52, 74), 2), round(random.uniform(0.75, 0.95), 3), "PENDING" if i >= args.us_inspections - 12 else "RECTIFIED"
            rm = f"[进口冷链与加工核查] 【{dname}】{'冷链温控与高加工配料复核中，待处理' if st == 'PENDING' else '已完成冷柜温控校准与标签整改'}"
        else:
            sc, cf, st = round(random.uniform(78, 97), 2), round(random.uniform(0.83, 0.98), 3), "PENDING" if i >= args.us_inspections - 10 else "RECTIFIED"
            rm = f"[进口食安高危拦截] 【{dname}】{'存在高钠/高危添加剂/致敏原风险，暂停售卖待复检' if st == 'PENDING' else '已下架隔离风险批次并完成抽检复核'}"
        ts = (now - timedelta(hours=int(((args.us_inspections - i) / max(1, args.us_inspections)) * 90 * 24) + random.randint(0, 6))).strftime("%Y-%m-%d %H:%M:%S")
        sql3.append(
            f"INSERT INTO hazard_inspection_log (dish_id, stall_id, composite_risk_score, ml_predicted_level, ml_confidence, inspection_status, rectification_remark, create_time) "
            f"VALUES ({did}, {sid}, {sc}, {sql_str(lvl)}, {cf}, {sql_str(st)}, {sql_str(rm)}, {sql_str(ts)});\n"
        )

    with tempfile.NamedTemporaryFile("w", suffix=".sql", encoding="utf-8", delete=False) as tf:
        tf.write("".join(sql3))
        p3 = tf.name
    try:
        run_mysql_file(args.mysql_bin, args.user, args.password, args.host, args.port, p3)
    finally:
        os.remove(p3)

    flush_redis_caches()

    counts = query_mysql_tsv(
        args.mysql_bin, args.user, args.password, args.host, args.port,
        "SELECT CONCAT('stalls_', data_domain), COUNT(*) FROM canteen_stall GROUP BY data_domain "
        "UNION ALL SELECT CONCAT('dishes_', data_domain), COUNT(*) FROM food_dish GROUP BY data_domain "
        "UNION ALL SELECT CONCAT('insp_', s.data_domain), COUNT(*) FROM hazard_inspection_log h JOIN canteen_stall s ON h.stall_id=s.id GROUP BY s.data_domain;"
    )
    print("=== Dual-Domain MySQL Summary ===")
    for row in counts:
        print(f"  {row[0]}: {row[1]}")


if __name__ == "__main__":
    main()
