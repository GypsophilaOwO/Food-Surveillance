#!/usr/bin/env python3
"""校验并导入 v2.0.2 双域演示数据。默认仅离线校验，不连接 MySQL 或 Redis。

在独立空库执行 init.sql 及两个知识库初始化脚本后，使用 --apply-demo。
已有 v2.0 业务库只需执行结构迁移。此工具不提供清库或覆盖业务数据的选项。
"""
import argparse
import csv
from collections import Counter
from decimal import Decimal, InvalidOperation
import os
from pathlib import Path
import shutil
import subprocess
import sys

DEMO = Path(__file__).resolve().parents[1] / "scripts" / "demo"
# 固定列名，不允许将外部 CSV 表头作为 SQL 标识符。
FILES = {
    "stalls": ("canteen_stall", 14, "source_id,canteen_name,stall_name,hygiene_score,safety_grade,data_domain"),
    "ingredients": ("food_ingredient", 222, "source_id,name,category,hazard_level,purine_level,glycemic_index,common_allergen,allergen_code,clinical_tags,additive_e_number,description"),
    "dishes": ("food_dish", 240, "source_id,stall_id,dish_name,category,price,cooking_method,shelf_life_hours,storage_temp,data_domain,energy_kcal,protein_g,fat_g,sodium_mg,sugar_g"),
    "recipes": ("dish_ingredient_relation", 1475, "dish_id,ingredient_id,proportion,dosage_mg,is_raw"),
    "rules": ("cross_hazard_rule", 29, "rule_name,ingredient_a_id,ingredient_b_id,hazard_level,rule_category,toxicology_mechanism,symptoms,preventive_measure,source_standard"),
}
OPTIONAL = {"allergen_code", "clinical_tags", "additive_e_number", "description"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load_samples(folder=DEMO):
    data = {}
    for key, (_, expected, columns) in FILES.items():
        with (folder / f"{key}.csv").open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream, strict=True)
            require(reader.fieldnames == columns.split(","), f"{key} 表头不符合预期")
            rows = list(reader)
        require(len(rows) == expected, f"{key} 应有 {expected} 行，实际 {len(rows)} 行")
        for line, row in enumerate(rows, start=2):
            require(None not in row and all(
                v is not None and (v.strip() or k in OPTIONAL) for k, v in row.items()
            ), f"{key} 第 {line} 行缺少必填字段或列数不正确")
        data[key] = rows

    def index(key, name):
        rows = data[key]
        by_id = {r["source_id"]: r for r in rows}
        require(len(by_id) == len(rows) == len({r[name].casefold() for r in rows}),
                f"{key} 存在重复编号或名称")
        require(all(x.isascii() and x.isdecimal() and x[0] != "0" for x in by_id),
                f"{key} 存在非法编号")
        return by_id

    stalls = index("stalls", "stall_name")
    ingredients = index("ingredients", "name")
    dishes = index("dishes", "dish_name")
    require(Counter(d["data_domain"] for d in dishes.values()) == {"CN": 120, "US": 120},
            "中美域各需 120 道菜")
    for d in dishes.values():
        require(stalls.get(d["stall_id"], {}).get("data_domain") == d["data_domain"],
                f"档口与菜品域不符或档口不存在：{d['dish_name']}")
        for col in ("energy_kcal", "protein_g", "fat_g", "sodium_mg", "sugar_g"):
            value = Decimal(d[col])
            require(value.is_finite() and value >= 0, f"{d['dish_name']} 的 {col} 非法")
    pairs = {(r["dish_id"], r["ingredient_id"]) for r in data["recipes"]}
    require(len(pairs) == len(data["recipes"]) and {a for a, _ in pairs} == dishes.keys()
            and all(b in ingredients for _, b in pairs), "缺少配方、配方重复或引用不存在的菜品/成分")
    require(all(r["is_raw"] in ("0", "1") for r in data["recipes"]), "生鲜标记只能为 0 或 1")
    rules = {frozenset((r["ingredient_a_id"], r["ingredient_b_id"])) for r in data["rules"]}
    require(len(rules) == len(data["rules"]) and all(
        len(pair) == 2 and pair <= ingredients.keys() for pair in rules
    ), "交叉规则引用无效或重复")
    return data


def literal(value):
    # 十六进制字面量规避引号、反斜杠和客户端命令转义差异。
    if value == "":
        return "NULL"
    return "CONVERT(0x" + value.encode("utf-8").hex() + " USING utf8mb4)"


def sql_batch(data, apply):
    # 仅在当前连接的临时表中使用来源编号。所有 DDL 在事务前完成。
    lines = ["SET NAMES utf8mb4;", "SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION';",
             "CREATE TEMPORARY TABLE demo_guard (reason VARCHAR(128) PRIMARY KEY);"]
    for key, (table, _, fields) in FILES.items():
        lines.append(f"CREATE TEMPORARY TABLE demo_{key} LIKE {table};")
        values = ["(" + ",".join(literal(row[k]) for k in fields.split(",")) + ")" for row in data[key]]
        columns = fields.replace("source_id", "id")
        lines.append(f"INSERT INTO demo_{key} ({columns}) VALUES " + ",\n".join(values) + ";")

    lines.append("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;")
    if apply:
        lines.append("START TRANSACTION;")
        lines.append((DEMO / "seed.sql.in").read_text(encoding="utf-8"))
    else:
        lines.append("START TRANSACTION READ ONLY;")
    lines.append((DEMO / "map_rules.sql.in").read_text(encoding="utf-8"))
    if apply:
        lines.append((DEMO / "scenarios.sql.in").read_text(encoding="utf-8"))
    lines.append((DEMO / "verify.sql.in").read_text(encoding="utf-8"))
    lines.append("COMMIT;" if apply else "ROLLBACK;")
    return "\n".join(lines)


def mysql(cmd, sql):
    # 关闭自动重连与继续执行。首个错误即退出，连接关闭时 MySQL 会回滚未提交事务。
    proc = subprocess.run(cmd, input=sql, encoding="utf-8", capture_output=True, errors="replace")
    if proc.returncode:
        raise RuntimeError(proc.stderr.strip() or f"mysql 退出码 {proc.returncode}")
    return proc.stdout.strip()


def find_client():
    if shutil.which("mysql"):
        return "mysql"
    if os.name == "nt":
        root = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "MySQL"
        return next((str(p) for p in sorted(root.glob("MySQL Server */bin/mysql.exe"), reverse=True)), "mysql")
    return "mysql"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--apply-demo", action="store_true", help="仅向已初始化的空演示库写入")
    actions.add_argument("--check-db", action="store_true", help="仅核对完整演示库，不改业务表")
    parser.add_argument("--mysql-bin", default=find_client())
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=3306)
    parser.add_argument("--user", default="root", help="使用 MySQL 客户端配置或 MYSQL_PWD 提供口令")
    parser.add_argument("--database", default="food_surveillance_db")
    args = parser.parse_args()

    data = load_samples()
    sql = sql_batch(data, not args.check_db)
    print("演示数据校验通过：14 个档口、222 个成分、240 道菜、1475 条配方、29 条规则。")
    if not args.apply_demo and not args.check_db:
        print("离线预检结束。--apply-demo 将在新演示库内补齐样例，并生成 2400 条标记为 DEMO 的模拟巡检。")
        return

    cmd = [args.mysql_bin, "--batch", "--skip-column-names", "--skip-force", "--skip-reconnect",
           "--default-character-set=utf8mb4", "--connect-timeout=5",
           f"--host={args.host}", f"--port={args.port}", f"--user={args.user}", f"--database={args.database}"]
    if args.apply_demo and mysql(cmd, "SELECT EXISTS(SELECT 1 FROM hazard_inspection_log WHERE inspection_source='DEMO');") == "1":
        print("检测到演示记录，跳过写入，仅核对现有数据。")
        sql = sql_batch(data, False)
    print(mysql(cmd, sql))
    print("演示库对账通过。未连接或清空 Redis。")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, InvalidOperation, csv.Error, OSError, RuntimeError) as error:
        sys.exit(f"操作未完成：{error}")
