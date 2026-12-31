# 本地开发与测试

[项目首页](../README.md) · [文档导航](README.md) · [更新日志](../CHANGELOG.md) · [Docker 与 Windows 部署](deployment.md)

日常访问使用[在线平台](../README.md#在线使用)。主机启停见[网站部署](deployment.md#主机日常操作)。下面的步骤用于单独运行和调试源码中的各个服务。

## 环境与模型

准备 JDK 17、Maven 3.8+、Node.js 20.19+ 或 22.12+、Python 3.11（归档脚本要求 3.11 或更高版本）、MySQL 8.x 或 9.x 和 Redis。建议在独立的 Python 环境中安装依赖。

v2.6.0 沿用 Spring Boot 4.2.1。开发、持续集成及部署统一使用 Java 17。将 IDE 的项目 SDK 和 Maven 运行器设为 JDK 17，核对项目终端的 `java -version` 和 `mvn -v` 输出。验证范围见[验收记录](quality-v2.6.0.md)。

| 服务 | 默认地址 | 配置入口 |
| --- | --- | --- |
| React 前端 | [localhost:5173](http://localhost:5173) | [Vite](../frontend/vite.config.ts) 将 `/api` 转发至 Java |
| Spring Boot | [localhost:8088/api](http://localhost:8088/api/ready) | [application.yml](../src/main/resources/application.yml) |
| FastAPI | [localhost:8000](http://localhost:8000/ready) | [应用入口](../dl_service/app.py) |
| 数据与缓存 | MySQL 3306，Redis 6379 | Java 服务从环境变量读取连接信息 |

Java 服务使用 `SPRING_DATASOURCE_URL`、`SPRING_DATASOURCE_USERNAME`、`SPRING_DATASOURCE_PASSWORD` 和 `SPRING_REDIS_HOST`、`SPRING_REDIS_PORT`、`SPRING_REDIS_PASSWORD`。使用单独的 `JWT_SECRET`。如启用内部调用令牌，两端配置相同的 `DL_INTERNAL_TOKEN`。本机凭据请放在 IDE 或进程环境中。

在本机运行推理或复现实验时，下载 [v2.0 模型与数据包](https://github.com/GypsophilaOwO/Food-Surveillance/releases/download/v2.0.0/foodsurveillance-dl-models-v2.0.zip)，按[运行资源清单](../dl_service/runtime-models.sha256)逐个核对 SHA-256。先解压到空目录，再按压缩包中的目录结构把缺少的资源放回项目，保留现有源码和评测报告。

- `dl_service/artifacts/` 存放食品、巡检、OCR 模型与 `pretrained_minilm/` 双语编码器。
- `dl_service/data/` 存放三张清洗表，`external/` 下有知识库参考文件及外部评测资料。
- [运行资源清单](../dl_service/runtime-models.sha256)列出部署时校验的模型文件。只调试业务流程时，可在 Java 进程中设置 `DL_ENABLED=false` 使用规则模式，跳过模型服务。

## 数据库升级与新装

### 已有开发库

**先暂停写入、备份并验证还原。** 核对目标实例和 `food_surveillance_db`，确认当前已执行的迁移。MySQL 会自动提交结构变更。已有业务库不要重跑初始化、知识库重建或演示导入脚本。

下表针对开发库。公网实例另需第 7 至 9 步，已有账号表的 v2.5.0 从第 8 步开始，v2.5.1 从第 9 步开始。以下顺序适用于结构完整的起始版本。部分升级过的库需要先比对实际表和字段，再补齐缺项。

| 当前数据库版本 | 开发库升级至 v2.5.2，v2.6.0 沿用该结构 |
| --- | --- |
| v2.4.0、v2.4.1、v2.5.0 或 v2.5.1 | 无新增 SQL |
| v2.3.0 或 v2.3.1 | 第 6 步 |
| v2.1.x 或 v2.2.x | 第 5、6 步 |
| v2.0.2 | 第 4 至 6 步 |
| v2.0.1 | 第 3 至 6 步 |
| v2.0.0 | 第 1 至 6 步 |

1. [upgrade_v2_0_1.sql](../src/main/resources/db/upgrade_v2_0_1.sql) 扩展预警日志中的过敏原字段。
2. [upgrade_inspection_v201.sql](../src/main/resources/db/upgrade_inspection_v201.sql) 增加巡检请求键、输入摘要、来源、证据和唯一索引。
3. [upgrade_v2_0_2.sql](../src/main/resources/db/upgrade_v2_0_2.sql) 增加建档回执、扣分与报告快照、复核历史。
4. [upgrade_v2_1_0.sql](../src/main/resources/db/upgrade_v2_1_0.sql) 在当前选中的库增加 7 张追溯表。
5. [upgrade_v2_3_0.sql](../src/main/resources/db/upgrade_v2_3_0.sql) 增加 9 张事件及召回表和两条账本锁记录。已有生效事件限制时，勿直接退回无法识别限制的旧版应用写入。
6. [upgrade_v2_4_0.sql](../src/main/resources/db/upgrade_v2_4_0.sql) 增加 `inspection_review_receipt`，保留首次终审回执，不补写旧工单证据。
7. 仅公网实例需要 [upgrade_public_accounts.sql](../src/main/resources/db/upgrade_public_accounts.sql)。先完成[公网库备份验证](deployment.md#站主登录与升级)。
8. 已有公网账号表后，备份并验证，执行 [upgrade_public_security.sql](../src/main/resources/db/upgrade_public_security.sql) 添加站主验证、变更历史和岗位归档表。
9. 站点具备 v2.5.1 的五张公网表后，使用[升级脚本](../deploy/Upgrade-Security.ps1)验证备份、添加设备授权与公钥表。按[部署说明](deployment.md#站主登录与升级)切换服务、检查备份任务并由站主绑定设备。
10. 主分支的公网密码服务需要 [upgrade_public_recovery.sql](../src/main/resources/db/upgrade_public_recovery.sql)。升级已有通行密钥站点时，按[部署说明](deployment.md#升级密码服务)先运行带备份校验的脚本，再切换新服务。

升级后核对原表行数与新结构，同步更新前端、Java 和推理服务，确认 `/api/ready` 返回 `UP`。如需恢复备份，先核对升级后新增的记录。旧客户端缺少操作号和版本时无法终审，见[复核接口和重试](inspection-evidence-v2.4.md#复核接口和重试)。

### 新建独立演示库

使用空实例，按 [Docker 初始化顺序](../deploy/mysql/Dockerfile)运行以下脚本。当前 `init.sql` 已含复核回执表。

1. [init.sql](../src/main/resources/db/init.sql)
2. [upgrade_authoritative_knowledge_base.sql](../src/main/resources/db/upgrade_authoritative_knowledge_base.sql)
3. [upgrade_practical_enhancements.sql](../src/main/resources/db/upgrade_practical_enhancements.sql)
4. [upgrade_v2_1_0.sql](../src/main/resources/db/upgrade_v2_1_0.sql)
5. [upgrade_v2_3_0.sql](../src/main/resources/db/upgrade_v2_3_0.sql)
6. 公网配置的全新实例按顺序执行 [upgrade_public_accounts.sql](../src/main/resources/db/upgrade_public_accounts.sql)、[upgrade_public_security.sql](../src/main/resources/db/upgrade_public_security.sql)、[upgrade_public_passkeys.sql](../src/main/resources/db/upgrade_public_passkeys.sql) 和 [upgrade_public_recovery.sql](../src/main/resources/db/upgrade_public_recovery.sql)。

需要演示记录时，在项目根目录执行下列命令。按本机设置指定 `--host`、`--port`、`--user` 和 `--mysql-bin`，用 MySQL 客户端配置传入凭据。

```bash
# 预检演示包，导入菜单与预置巡检，然后核查结果
python dl_service/ingest_dual_domain_data.py
python dl_service/ingest_dual_domain_data.py --apply-demo
python dl_service/ingest_dual_domain_data.py --check-db

# 预检后将追溯演练数据写入 DEMO 账本
python -m scripts.trace_demo
python -m scripts.trace_demo --apply-demo
```

[菜单演示包](../scripts/demo)包含 14 个档口、240 道菜、222 个成分、1,475 条配方关联、29 条规则和 2,400 条模拟巡检。追溯演练使用 528 个批次和 2,020 锅供餐记录。正式追溯账本初始为空。

## 启动服务

先启动 MySQL 和 Redis。下面三段命令分别在三个终端执行，每个终端从项目根目录开始。

**Python 推理与 OCR**

```bash
cd dl_service
python -m pip install -r requirements.txt
python -m uvicorn inspection_api:app --host 127.0.0.1 --port 8000
```

**Java 业务服务**

```bash
mvn spring-boot:run
```

**React 前端**

```bash
cd frontend
npm ci
npm run dev
```

[Postman 集合](../postman/FoodSurveillance_API_Postman_Collection.json)用于独立开发库，默认开发地址为 `http://localhost:8088/api`。公网使用 `/food/api/`，关闭 Swagger，使用单独的注册账号。

### 内置演示账号

仅供隔离的源码开发环境使用，公网不接受这些演示凭据。开发初始密码为 `123456`。请勿将演示配置直接开放到公网。

| 账号 | 角色 | 体验内容 |
| --- | --- | --- |
| `admin` | `ADMIN` | 跨店核查、人工终审、策略管理和事件处置 |
| `student_zhang`、`teacher_li` | `STUDENT`、`TEACHER` | 个人及家庭健康档案、点餐预警和餐次查询 |
| `stall_wang`、`stall_chen`、`stall_lin` | `STALL_STAFF` | 分别绑定 1、2、3 号档口，处理本店业务 |

## 自动化验证

在根目录执行。前端测试需要先安装依赖，推理测试还需要本机模型资源。

```bash
python -m unittest scripts.test_release scripts.test_demo_import
npm --prefix frontend test
npm --prefix frontend run lint
npm --prefix frontend run build
python dl_service/test_scientific_modules.py
python dl_service/test_service.py
```

以下 PowerShell 命令启动一次性 MySQL 实例并运行 Maven 测试，需 JDK 17、已缓存的 Maven 依赖和 MySQL 服务端及客户端。按实际位置调整程序目录。若缺少模型包，取消 `TEST_LIVE_MODELS` 设置后仅运行不依赖真实模型的部分。

```powershell
$env:TEST_MYSQL_BIN = 'C:\Program Files\MySQL\MySQL Server 9.4\bin'
$env:TEST_JAVA_WORKFLOW = '1'
$env:TEST_LIVE_MODELS = '1'
python -m unittest -v scripts.test_demo_import
```

浏览器联调需要 Chrome、Playwright 和 bcrypt，详见[复核工作台测试步骤](review-workbench-v2.5.md#复现主要检查)。[性能基准脚本](../scripts/benchmark_suite.py)会登录账号并发起写请求，只在独立演示环境中运行。历史结果见[本地性能基准](evaluation.md#本地性能基准)。
