"""可选浏览器联调。构建 Jar 与前端后执行 python -m scripts.test_trace_ui。
需要 TEST_MYSQL_BIN、bcrypt、本机 Chrome 和可由 Node 加载的 playwright。复用一次性数据库。
TEST_LIVE_MODELS=1 时在断开推理服务前额外建立一条现场模型工单。
单独验收包装食品时，先用 VITE_FOOD_PUBLIC=true 构建前端，再设置 TEST_PACKAGE_UI=1。
"""
import os
import json
import urllib.request
import secrets
import shutil
import subprocess
import time
import unittest
from xml.etree import ElementTree

from scripts.test_demo_import import DB, ROOT, MySQLTest, demo, ephemeral_port, trace_demo


@unittest.skipUnless(os.getenv("TEST_MYSQL_BIN"), "需要提供隔离 MySQL 程序目录")
class BrowserTest(MySQLTest):
    def check_database(self, client):
        import bcrypt
        for name in ('init.sql','upgrade_authoritative_knowledge_base.sql','upgrade_practical_enhancements.sql'):
            demo.mysql(client,(DB/name).read_text(encoding='utf8'))

        def query(sql):
            return demo.mysql([*client, '--database=food_surveillance_db'],sql)

        query((DB/'upgrade_v2_1_0.sql').read_text(encoding='utf8'))
        query((DB/'upgrade_v2_3_0.sql').read_text(encoding='utf8'))
        query(demo.sql_batch(demo.load_samples(),True))
        trace_demo.apply(query,trace_demo.plan())
        self.dish_id = int(query("SELECT id FROM food_dish WHERE stall_id=1 AND dish_name LIKE '番茄炒鸡蛋%' ORDER BY id LIMIT 1;").splitlines()[-1])
        self.passphrase = secrets.token_hex(16)
        encoded = bcrypt.hashpw(self.passphrase.encode(),bcrypt.gensalt()).decode()
        query(f"INSERT INTO sys_user(username,password,role,stall_id,real_name) VALUES "
              f"('trace_tester','{encoded}','ADMIN',NULL,'验收监管员'),"
              f"('trace_consumer','{encoded}','STUDENT',NULL,NULL),('trace_shop','{encoded}','STALL_STAFF',1,NULL),"
              f"('trace_other_shop','{encoded}','STALL_STAFF',2,NULL);")

    def reviewed_inspection(self, http_port, dl_port):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        headers = {"Content-Type": "application/json"}

        def api(path, body=None):
            data = None if body is None else json.dumps(body).encode()
            req = urllib.request.Request(f"http://127.0.0.1:{http_port}/api/{path}", data, headers)
            with opener.open(req, timeout=30) as res:
                obj = json.load(res)
                self.assertEqual(200, obj["code"])
                return obj["data"]

        with self.live_models(dl_port):
            login = api("auth/login", dict(username="trace_tester", password=self.passphrase))
            headers["Authorization"] = "Bearer " + login["token"]
            item = api("ml-inspection/create-from-evaluation", dict(
                stallId=1, dishId=self.dish_id, requestId="browser-temperature", needsHumanReview=True,
                evaluation=dict(stallId=1, dishName="番茄炒鸡蛋", facilityCategory="restaurant_general",
                                violationText="隔离演练，餐厅供餐温控异常，设备失灵，交接记录不完整")))
            ident = item["inspectionId"]
            path = f"ai-governance/inspections/{ident}/evidence"
            before = api(path)
            self.assertTrue(before["decision"]["modelVersion"].startswith("sha256:"),
                            (before["original"]["model"], before["decision"]["modelVersion"],
                             api("ml-inspection/dl-health")["status"]))
            self.assertEqual("REVIEW_REQUIRED", before["status"])
            facts = before["decision"]["reviewAdvice"]
            self.assertEqual("inspection-guard-v1", facts["highRisk"]["policy"])
            self.assertIn(facts["ftLevel"], before["decision"]["classProbabilities"])
            self.assertIn(facts["treeLevel"], before["decision"]["classProbabilities"])
            if facts["ftLevel"] != facts["treeLevel"]:
                self.assertIn("MODEL_DISAGREEMENT", before["decision"]["reviewReasons"])
        # No inference process is left when the reviewer acts or the browser opens.
        verdict = "ACCURATE" if before["original"]["level"] == "HIGH_HAZARD" else "FALSE_NEGATIVE"
        api("ai-governance/review-feedback", dict(inspectionId=ident, requestId="browser-review",
            expectedVersion=before["reviewVersion"], humanVerdict=verdict, correctedLevel="HIGH_HAZARD",
            reviewNote="隔离演练，已人工核对温控异常记录", syncWorkOrder=True))
        after = api(path)
        self.assertEqual(before["original"], after["original"])
        self.assertEqual(before["decision"]["reviewAdvice"], after["decision"]["reviewAdvice"])
        self.assertEqual("PENDING", after["status"])
        return str(ident)

    def run_java_tests(self, datadir, port, password):
        assert datadir.parent.name.startswith("food-demo-")
        http_port = ephemeral_port()
        version = ElementTree.parse(ROOT / 'pom.xml').findtext('{*}version')
        jar = ROOT / 'target' / f'FoodSurveillance-{version}.jar'
        self.assertTrue(jar.is_file())
        self.assertTrue((ROOT/'frontend/dist/index.html').is_file())
        env = dict(os.environ, SERVER_PORT=str(http_port), SERVER_ADDRESS='127.0.0.1',
                   SPRING_DATASOURCE_URL=f"jdbc:mysql://127.0.0.1:{port}/food_surveillance_db?serverTimezone=Asia/Shanghai",
                   SPRING_DATASOURCE_USERNAME="root", SPRING_DATASOURCE_PASSWORD=password,
                   SPRING_REDIS_HOST="127.0.0.1", SPRING_REDIS_PORT=str(ephemeral_port()),DL_ENABLED="false",
                   FILE_UPLOAD_PATH=str(datadir.parent/'uploads'))
        live = os.getenv("TEST_LIVE_MODELS") == "1"
        dl_port = ephemeral_port()
        package_ui = os.getenv("TEST_PACKAGE_UI") == "1"
        if live or package_ui:
            env.update(DL_ENABLED="true", DL_BASE_URL=f"http://127.0.0.1:{dl_port}")
        with (datadir.parent/'spring.log').open('wb') as log:
            app = subprocess.Popen([shutil.which('java'),'-jar',str(jar)],env=env,cwd=ROOT,
                                   stdout=log,stderr=subprocess.STDOUT,
                                   creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
            try:
                import socket
                for _ in range(90):
                    if app.poll() is not None:
                        self.fail("测试 Spring Boot 启动失败")
                    try:
                        with socket.create_connection(('127.0.0.1',http_port),timeout=1):
                            break
                    except OSError:
                        time.sleep(.5)
                else:
                    self.fail('本地服务启动超时')
                # Exercise springdoc's runtime model discovery on the isolated development server.
                local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with local.open(f"http://127.0.0.1:{http_port}/api/v3/api-docs", timeout=30) as response:
                    spec = json.load(response)
                self.assertEqual(version, spec["info"]["version"])
                self.assertIn("post", spec["paths"]["/auth/login"])
                self.assertIn("get", spec["paths"]["/ml-inspection/overview-stats"])
                browser_env = dict(os.environ, TRACE_HTTP_PORT=str(http_port),TRACE_UI_PASSWORD=self.passphrase)
                if package_ui:
                    with self.live_models(dl_port):
                        subprocess.run([shutil.which('node'), 'tests/package.browser.cjs'], cwd=ROOT/'frontend',
                                       env=browser_env, check=True, timeout=180)
                    return
                browser_env["TRACE_UI_INSPECTION"] = self.reviewed_inspection(http_port, dl_port) if live else ""
                subprocess.run([shutil.which('node'),'tests/trace.browser.cjs'],cwd=ROOT/'frontend',
                               env=browser_env,check=True,timeout=210)
            finally:
                if app.poll() is None:
                    app.terminate()
                    app.wait(timeout=20)


if __name__=='__main__':
    os.environ['TEST_JAVA_WORKFLOW']='1'
    unittest.main(defaultTest='BrowserTest')
