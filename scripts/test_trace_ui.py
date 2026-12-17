"""可选浏览器联调。构建 Jar 与前端后执行 python -m scripts.test_trace_ui。
需要 TEST_MYSQL_BIN、bcrypt、本机 Chrome 和可由 Node 加载的 playwright。复用一次性数据库。
"""
import os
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
        self.passphrase = secrets.token_hex(16)
        encoded = bcrypt.hashpw(self.passphrase.encode(),bcrypt.gensalt()).decode()
        query(f"INSERT INTO sys_user(username,password,role,stall_id) VALUES ('trace_tester','{encoded}','ADMIN',NULL),"
              f"('trace_consumer','{encoded}','STUDENT',NULL),('trace_shop','{encoded}','STALL_STAFF',1);")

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
                browser_env = dict(os.environ, TRACE_HTTP_PORT=str(http_port),TRACE_UI_PASSWORD=self.passphrase)
                subprocess.run([shutil.which('node'),'tests/trace.browser.cjs'],cwd=ROOT/'frontend',
                               env=browser_env,check=True,timeout=210)
            finally:
                if app.poll() is None:
                    app.terminate()
                    app.wait(timeout=20)


if __name__=='__main__':
    os.environ['TEST_JAVA_WORKFLOW']='1'
    unittest.main(defaultTest='BrowserTest')
