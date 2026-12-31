"""离线运行 python -m unittest scripts.test_demo_import。

另设 TEST_MYSQL_BIN 为本地 MySQL bin 目录，可在一次性离线实例中验证全流程。
不连接运行中的 MySQL。Windows 使用唯一共享内存名称，Unix 使用临时套接字。
另设 TEST_JAVA_WORKFLOW=1 可为 JDBC 开启临时回环端口，并用 JDK 17 运行 Maven 测试。
再设 TEST_LIVE_MODELS=1 将临时启动本地推理服务，验证 Java 到 Python 的 HTTP 契约与图片识别。
"""
import os
from contextlib import contextmanager
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
import urllib.request
import json
from unittest.mock import patch
import uuid

from dl_service import ingest_dual_domain_data as demo
from scripts import trace_demo

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "src/main/resources/db"


def ephemeral_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class DemoPackageTest(unittest.TestCase):
    def test_trace_plan(self):
        data = trace_demo.plan()
        self.assertEqual(len(data["run"]), 2020)
        self.assertEqual({row[3] for row in data["run"]}, set(trace_demo.SCENES))
        # 固定混批演练的对账基线，实际投料、缺凭证锅次和剩余库存分开计算。
        a, b = "D21-EGG-A-S1", "D21-EGG-B-S1"
        usage = [(pot, ticket, qty) for pot, ticket, qty in data["usage"] if ticket in (a, b)]
        self.assertCountEqual(usage, [
            ("D21-EGG-1", a, 20), ("D21-EGG-2", a, 5),
            ("D21-EGG-2", b, 10), ("D21-EGG-3", b, 18),
        ])
        used = {key: sum(n for _, ticket, n in usage if ticket == key) for key in (a, b)}
        self.assertEqual(used, {a: 25, b: 28})
        self.assertEqual(len({pot for pot, _, _ in usage}), 3)
        pending = {row[0] for row in data["run"] if row[0].startswith("D21-EGG-") and not row[-1]}
        self.assertEqual(pending, {"D21-EGG-4"})
        balance = {ticket: (qty, returned, qty - returned - used[ticket])
                   for _, ticket, _, _, accepted, qty, returned in data["receipt"] if accepted and ticket in used}
        self.assertEqual(balance, {a: (75, 0, 50), b: (78, 5, 45)})
        lots = {row[0]: row for row in data["lot"]}
        self.assertEqual(lots["D21-EGG-A"][3], lots["D21-EGG-C"][3])
        self.assertNotEqual(lots["D21-EGG-A"][1], lots["D21-EGG-C"][1])

    def test_offline_preview(self):
        with patch.object(sys, "argv", ["ingest"]), patch.object(demo, "mysql") as mysql:
            demo.main()
            mysql.assert_not_called()

    def test_missing_reference_fails_before_connect(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)
            for src in demo.DEMO.glob("*.csv"):
                shutil.copy(src, path)
            recipes = path / "recipes.csv"
            lines = recipes.read_text(encoding="utf-8").splitlines()
            lines[1] = "invalid," + lines[1].split(",", 1)[1]
            recipes.write_text("\n".join(lines), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "配方"):
                demo.load_samples(path)

    def test_old_ddl_does_not_replace_live_data(self):
        for name in ["upgrade_ingredient_library.sql", "upgrade_p0_p2_comprehensive.sql",
                     "upgrade_v2_0_1.sql", "upgrade_inspection_v201.sql", "upgrade_v2_0_2.sql", "upgrade_v2_4_0.sql"]:
            self.assertNotRegex((DB / name).read_text(encoding="utf-8"),
                                r"(?im)^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|REPLACE|DROP)\b")


@unittest.skipUnless(os.getenv("TEST_MYSQL_BIN"), "未启用临时 MySQL 实例")
class MySQLTest(unittest.TestCase):
    def test_import_and_rollback(self):
        bindir = Path(os.environ["TEST_MYSQL_BIN"]).resolve(strict=True)
        with TemporaryDirectory(prefix="food-demo-") as tempdir:
            tmp = Path(tempdir).resolve()
            if os.name == "nt":
                channel = "--shared-memory-base-name=FoodDemo" + uuid.uuid4().hex
                server_transport, protocol = "--shared-memory", "MEMORY"
            else:
                channel = "--socket=" + str(tmp / "demo.sock")
                server_transport, protocol = "--skip-name-resolve", "SOCKET"
            server = [str(bindir / "mysqld"), "--no-defaults", "--basedir=" + str(bindir.parent),
                      "--datadir=" + str(tmp / "data"), "--skip-networking", "--mysqlx=OFF",
                      "--secure-file-priv=NULL", "--pid-file=" + str(tmp / "demo.pid"), "--skip-log-bin",
                      server_transport, channel]
            client = [str(bindir / "mysql"), "--no-defaults", "--protocol=" + protocol, channel, "-uroot",
                      "--default-character-set=utf8mb4", "--batch", "--skip-force", "--skip-reconnect",
                      "--skip-column-names", "--skip-password"]
            flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            subprocess.run(server + ["--initialize-insecure"], check=True, timeout=60, creationflags=flags)
            java_test = os.getenv("TEST_JAVA_WORKFLOW") == "1"
            if java_test:
                # 只给一次性实例开放本机 JDBC，在接受连接前设置随机临时口令。
                port = ephemeral_port()
                password = uuid.uuid4().hex
                init = tmp / "local-init.sql"
                init.write_text(f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{password}';\n", encoding="ascii")
                config = tmp / "client.cnf"
                config.write_text(f"[client]\npassword={password}\n", encoding="ascii")
                server.remove("--skip-networking")
                server.extend(["--bind-address=127.0.0.1", f"--port={port}", f"--init-file={init}"])
                client.remove("--skip-password")
                client[1] = f"--defaults-file={config}"
            proc = subprocess.Popen(server, creationflags=flags)
            try:
                for _ in range(60):
                    if proc.poll() is not None:
                        self.fail("启动隔离实例失败")
                    try:
                        actual = demo.mysql(client, "SELECT @@datadir;")
                    except RuntimeError:
                        time.sleep(0.5)
                        continue
                    self.assertEqual(Path(actual).resolve(), tmp / "data")
                    break
                else:
                    self.fail("隔离实例启动超时")
                self.check_database(client)
                if java_test:
                    self.run_java_tests(tmp / "data", port, password)
            finally:
                if proc.poll() is None:
                    try:
                        demo.mysql(client, "SHUTDOWN;")
                        proc.wait(timeout=30)
                    finally:
                        if proc.poll() is None:
                            proc.terminate()
                            proc.wait(timeout=10)

    def run_java_tests(self, datadir, port, password):
        env = os.environ.copy()
        env.update(
            FOOD_TEST_MYSQL_DIR=str(datadir),
            SPRING_DATASOURCE_URL=f"jdbc:mysql://127.0.0.1:{port}/food_surveillance_db?serverTimezone=Asia/Shanghai",
            SPRING_DATASOURCE_USERNAME="root", SPRING_DATASOURCE_PASSWORD=password,
            SPRING_REDIS_HOST="127.0.0.1", SPRING_REDIS_PORT=str(ephemeral_port()),
            DL_ENABLED="false",
        )
        mvn = shutil.which("mvn.cmd" if os.name == "nt" else "mvn")
        self.assertIsNotNone(mvn, "未找到 Maven")
        command = [mvn, "-o", "test"]
        if os.getenv("TEST_LIVE_MODELS") != "1":
            subprocess.run(command, cwd=ROOT, env=env, check=True, timeout=240)
            return

        dl_port = ephemeral_port()
        endpoint = f"http://127.0.0.1:{dl_port}"
        env.update(DL_ENABLED="true", DL_BASE_URL=endpoint, FILE_UPLOAD_PATH=str(datadir.parent / "uploads"))
        with self.live_models(dl_port):
            subprocess.run(command, cwd=ROOT, env=env, check=True, timeout=300)

    @contextmanager
    def live_models(self, dl_port):
        endpoint = f"http://127.0.0.1:{dl_port}"
        proc = subprocess.Popen(
            [sys.executable, "-B", "-m", "uvicorn", "inspection_api:app", "--host", "127.0.0.1", "--port", str(dl_port)],
            cwd=ROOT / "dl_service", creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(120):
                if proc.poll() is not None:
                    self.fail("测试推理服务启动失败")
                try:
                    with opener.open(endpoint + "/health", timeout=2) as response:
                        health = json.load(response)
                    self.assertTrue(all(health.get(k) for k in
                                        ("cnFoodModelLoaded", "usFoodModelLoaded", "inspectionModelLoaded")))
                    break
                except OSError:
                    time.sleep(0.5)
            else:
                self.fail("测试推理服务启动超时")
            yield
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=20)

    def check_database(self, client):
        for file in ("init.sql", "upgrade_authoritative_knowledge_base.sql", "upgrade_practical_enhancements.sql"):
            demo.mysql(client, (DB / file).read_text(encoding="utf-8"))
        cmd = [*client, "--database=food_surveillance_db"]

        def query(sql):
            return demo.mysql(cmd, sql)

        query("DROP TABLE inspection_request_receipt, inspection_accounting, inspection_review_history, inspection_review_receipt;")
        query("ALTER TABLE personal_warning_log MODIFY matched_allergens VARCHAR(255);")
        query("ALTER TABLE hazard_inspection_log DROP INDEX uk_insp_request, DROP COLUMN request_key, "
              "DROP COLUMN input_hash, DROP COLUMN inspection_source, DROP COLUMN inspection_evidence;")
        query("INSERT INTO hazard_inspection_log (dish_id,stall_id,rectification_remark) VALUES (1,1,'legacy-row');")
        for _ in range(2):
            for file in ("upgrade_v2_0_1.sql", "upgrade_inspection_v201.sql", "upgrade_v2_0_2.sql",
                         "upgrade_v2_1_0.sql", "upgrade_v2_3_0.sql", "upgrade_v2_4_0.sql",
                         "upgrade_public_accounts.sql", "upgrade_public_recovery.sql"):
                query((DB / file).read_text(encoding="utf-8"))
        self.assertEqual(query("SELECT COUNT(*) FROM incident_gate; SELECT COUNT(*) FROM incident;"), "2\n0")
        for table in ("inspection_request_receipt", "inspection_accounting", "inspection_review_history", "inspection_review_receipt"):
            self.assertEqual(query(f"SELECT COUNT(*) FROM {table};"), "0")
        self.assertEqual(query("SELECT DATA_TYPE FROM information_schema.columns WHERE table_schema=DATABASE() "
                               "AND table_name='personal_warning_log' AND column_name='matched_allergens';"), "text")
        self.assertEqual(query("SELECT rectification_remark FROM hazard_inspection_log WHERE request_key IS NULL;"), "legacy-row")
        query("DELETE FROM hazard_inspection_log WHERE rectification_remark='legacy-row';")
        # 自增偏移模拟数据库迁移后的真实场景。
        query("ALTER TABLE food_dish AUTO_INCREMENT=3000; ALTER TABLE canteen_stall AUTO_INCREMENT=100; "
              "ALTER TABLE food_ingredient AUTO_INCREMENT=2000;")
        data = demo.load_samples()
        sql = demo.sql_batch(data, True)
        # 后置核验故障必须让整批数据回滚。
        with self.assertRaisesRegex(RuntimeError, "reconciliation failed"):
            query(sql.replace("= 1475", "= 9999"))
        self.assertEqual(query("SELECT COUNT(*) FROM food_dish; SELECT COUNT(*) FROM dish_ingredient_relation;"),
                         "7\n11")
        query(sql)
        for _ in range(2):
            query(demo.sql_batch(data, False))
        self.assertEqual(query("SELECT COUNT(*) FROM hazard_inspection_log WHERE inspection_source='DEMO';"), "2400")
        self.assertEqual(query("SELECT COUNT(*) FROM food_dish WHERE id>=3000;"), "233")
        self.assertEqual(query("SELECT COUNT(*) FROM food_ingredient WHERE id>=2000;"), "210")
        self.assertEqual(query("SELECT COUNT(*) FROM dish_ingredient_relation r JOIN food_ingredient i "
                               "ON r.ingredient_id=i.id JOIN food_dish d ON d.id=r.dish_id "
                               "WHERE d.dish_name='兰州传统牛肉拉面' AND i.name='小麦面粉';"), "1")
        query("INSERT INTO hazard_inspection_log (dish_id,stall_id,inspection_source) VALUES (1,1,'FIELD');")
        with self.assertRaisesRegex(RuntimeError, "Not a fresh"):
            query(sql)
        self.assertEqual(query("SELECT COUNT(*) FROM hazard_inspection_log;"), "2401")
        query("UPDATE dish_ingredient_relation SET is_raw=1-is_raw ORDER BY id LIMIT 1;")
        with self.assertRaisesRegex(RuntimeError, "reconciliation failed"):
            query(demo.sql_batch(data, False))
        query("UPDATE dish_ingredient_relation SET is_raw=1-is_raw ORDER BY id LIMIT 1;")
        query(demo.sql_batch(data, False))
        sample = trace_demo.plan()
        with self.assertRaisesRegex(RuntimeError, "Reconcile usage"):
            query(trace_demo.sql_batch(sample).replace("=11570", "=11571"))
        self.assertEqual(query("SELECT COUNT(*) FROM trace_lot;"), "0")
        results = trace_demo.apply(query, sample)
        self.assertEqual(results, trace_demo.apply(query, sample))
        self.assertEqual(results.split()[:6], ["20","87","528","1524","2020","11570"])
        self.assertEqual(query("SELECT COUNT(*) FROM trace_run WHERE source='FIELD';"), "0")


if __name__ == "__main__":
    unittest.main()
