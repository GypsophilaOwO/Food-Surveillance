# FoodSurveillance v2.4.1 独立演示手册

FoodSurveillance —— 食安智能溯源与 AI 预警平台

## 在另一台电脑上演示

准备一台 Windows x64 电脑，安装并完成 Docker Desktop 首次设置，使用 Linux 容器和带 `--wait` 的 Docker Compose。接收方无需安装 Java、Python、Node、MySQL 或 Redis。建议预留 12 GB 可用磁盘空间，给 Docker 分配至少 6 GB 内存。容量为建议值，尚未测定最低配置。

1. 把完整离线 ZIP 解压到可写目录。保留 `deploy`、`offline-images.tar`、`offline-images.sha256` 和 `offline-images.json`。不要在压缩包预览中运行。源码目录也支持以下入口，首次需要联网构建。
2. 双击 **Start.cmd**。若引擎未运行，脚本会尝试启动 Docker Desktop。等待检查完成，浏览器会打开 [本机平台](http://127.0.0.1:18080)。首次离线启动先检查镜像归档 SHA-256，载入五个镜像，再创建独立数据卷。
3. 在初始演示数据上双击 **Check-Offline.cmd**，确认输出 PASS 并保留同目录生成的报告。自检无需 Python，无法判断电脑是否物理断网。再选择“食安监管员”登录。进入“原料批次与供餐追溯”→“模拟账本”→“查看鸡蛋混批示例”。查 A 批共 25 枚、B 批共 28 枚。选择第 2 锅看两批原料，第 4 锅缺少凭证，单列为待核实。
4. 可按[五分钟面试演示](demo-v2.4.1.md)核对巡检原判和复核时间线，或进入“事件处置与召回”按[混批演练](incidents-v2.3.md)操作，再切换门店负责人或个人消费者体验不同视角。监管账号为 `admin`，门店账号为 `stall_wang`，个人账号为 `student_zhang`，演示密码均为 `123456`。供餐追溯的正式账本最初为空，消费者摘要只读取正式账本。
5. 双击 **Stop.cmd** 停止此目录启动的服务。再运行 Start.cmd 可继续使用，关闭浏览器本身不会停服。

**Start-Core.cmd** 启动四个服务，适合只演示登录、目录、规则检查和追溯。它与完整版共用该目录的数据，切换时可能需要重新登录。基础版不提供 AI 推理和 OCR。完整版在 AI 暂时不可用时仍可追溯，风险评估退回本地规则，结果需人工复核。顶部状态约每 30 秒刷新，单次判定以报告标注为准。

这是供本机演练的网页应用。所有演示账号均有公开口令，勿录入真实个人信息、经营票据或健康档案，勿直接用于公网或生产环境。

## 网络、启动与停止

- 本机浏览器访问 Nginx，网页和 `/api` 同源。只有 `127.0.0.1:18080` 映射到 Windows。Java、MySQL、Redis 和推理服务使用内部网络。网址中的 127.0.0.1 永远指访问者自己的电脑。
- 把离线包交给其他人后，对方在自己电脑启动、保留自己的数据，无需开发者电脑开机。GitHub Pages 个人主页和此系统独立运行。脚本不修改系统代理、DNS 或防火墙，不打包开发机的代理设置。若接收方的浏览器代理拦截本地地址，请检查其回环地址例外。
- 源码版初次构建需能下载镜像、Maven、npm、Python 依赖和模型。安装、首次初始化 Docker Desktop 可能需要联网。离线包已带运行镜像，启动时禁用构建和拉取。请只使用可信来源的包，可用 `certutil -hashfile FoodSurveillance-v2.4.1-Windows-x64.zip SHA256` 与提供方给出的摘要核对。
- 每份目录首次启动会创建 `.foodsurveillance/runtime-v241.env`，包含项目标识、随机数据库口令、JWT 密钥和内部调用令牌。请保留并妥善保管，不要提交、公开或随演示包分发。数据库、Redis 和上传文件保存在对应 Docker 卷。移动工作目录时保留本机配置，跨电脑仅复制该文件无法迁移数据。
- 需要重新演练时，先停止原目录的服务，再把原始 ZIP 解压到新目录。首次启动将分配不同的项目和空卷。保留旧目录可返回原记录。不要在已有业务库上重跑建库、演示导入或清卷命令。
- 同一个目录一次只运行一个启动或停止操作。重复双击时，第二个窗口会提示等待。锁由系统在进程结束时释放，保留 `.foodsurveillance/manage.lock` 即可。
- 离线包会核对所选服务的本地镜像 ID。若同名标签被其他构建替换，将校验归档后重新载入。Docker 镜像标签在同一引擎内共享，数据卷按目录分开。建议结束其他构建后再启动。
- 从 v2.2.x、v2.3.x 或 v2.4.0 体验新版时，用原目录的 Stop.cmd 停止旧演示，再解压到新目录。旧配置和数据卷保留。v2.4.1 脚本只管理新配置对应的容器。详见[第二台电脑断网清单](field-check-v2.3.md)。
- 如果使用 `Start.cmd -Port 18081` 临时换端口，双击 Check-Offline.cmd 会自动读取当前目录的前端绑定。自检会检查「批次追溯 → 场景与复核 → 查看新旧模型对照」。无需启动平台也可直接打开离线包内的 `frontend/public/inspection-compat-v2.3.1.html`。对照页仅使用汇总数，业务现场仍使用原推理服务。

从 PowerShell 运行的可选参数如下。

```powershell
.\Start.cmd -Port 18081 -NoBrowser
.\Check-Offline.cmd -Port 18081
.\Stop.cmd
.\Start-Core.cmd -NoBrowser
```

端口参数只对这次启动生效。固定端口可改本机配置中的 `FS_PORT`，取 1024 至 65535 之间的空闲 TCP 端口。源码改动后用 `.\Start.cmd -Rebuild` 重建。离线包的同一参数会重新校验与载入镜像。停止脚本保留容器和卷，不关闭 Docker Desktop。

## 从源码构建

推荐在 Windows 直接使用上面的启动脚本。手动运行 Compose 时使用独立的 `foodsurveillance-demo-v241` 项目和本地演示默认配置，**与启动脚本分属两个环境**，不要同时占用一个端口。若自定义配置，在首次启动前设置 `FS_ROOT_PASSWORD`、`FS_DB_PASSWORD`、`FS_JWT_SECRET` 和 `DL_INTERNAL_TOKEN` 为独立随机值，JWT 密钥至少 32 字节。已有卷需沿用原数据库口令。

```bash
# 两份配置均可单独校验
docker compose config --quiet
docker compose -f docker-compose.yml -f compose.ai.yml config --quiet

# 完整版
docker compose -f docker-compose.yml -f compose.ai.yml up -d --build --wait --wait-timeout 240
docker compose -f docker-compose.yml -f compose.ai.yml stop

# 基础版
docker compose up -d --build --wait --wait-timeout 240
docker compose stop
```

初始化只在空的 MySQL 数据目录中执行。先建表并导入参考库和追溯结构，再按 CLI 相同的校验和事务生成菜单、模拟巡检与 DEMO 追溯数据。追溯样本以首次建库的上海日期前一天作为最后一天。只有最后一步成功才写入就绪标记。v2.4.1 同时建好事件、召回和复核回执表。原开发数据库和旧版容器卷不会自动迁移。

从完整的 v2.4.0 开发库升级到 v2.4.1 无需执行 SQL。使用更早的开发库时，先备份并验证还原，再按照源码包 README 的「数据库升级与新装」补齐缺失的增量。已有 v2.1 或 v2.2 开发库需依次执行 upgrade_v2_3_0.sql 和 upgrade_v2_4_0.sql。已有完整 v2.3.x 的开发库只需执行 upgrade_v2_4_0.sql。核对新表就绪后再切换服务。源码包的 docs/inspection-evidence-v2.4.md 介绍回执和接口兼容要求。

### CPU 推理资源

使用项目的 [v2.0 模型包](https://github.com/GypsophilaOwO/Food-Surveillance/releases/download/v2.0.0/foodsurveillance-dl-models-v2.0.zip)，共 652,040,362 字节。原包 SHA-256 为 `aa247cf4d66b37f19fa6850c6b47c15f3ef9f9565fc16fe29dcf552a98cb8761`。

构建时优先使用已解压到 `dl_service/artifacts/` 的 13 项 CPU 运行文件。缺少文件时读取该目录下的 `foodsurveillance-dl-models-v2.0.zip`，没有压缩包才从 GitHub 下载。压缩包先核对整体摘要，再按 `dl_service/runtime-models.sha256` 核对每个运行文件。仅导入所需权重、MiniLM 分词器和量化 ONNX 文件，训练数据、缓存和 GPU 专用权重不进入运行镜像。快速启动无需重训。基础版跳过整个推理镜像。

## 自检和排查

- **启动失败**　先确认 Docker Desktop 使用本机 Linux 引擎。若系统阻止脚本执行，请按设备的组织策略处理，或从可信源码使用 Compose。脚本出错会保留窗口，记录失败阶段。端口冲突可按上文改端口。
- **查看启动日志**　在运行过启动脚本的目录中执行以下命令。只分享经过脱敏的错误摘要，勿发送本机配置文件。

```powershell
docker compose --env-file .foodsurveillance/runtime-v241.env -f docker-compose.yml -f compose.ai.yml ps -a
docker compose --env-file .foodsurveillance/runtime-v241.env -f docker-compose.yml -f compose.ai.yml logs --tail 50 mysql backend dl-service frontend
```

- **新装中途失败**　若数据库初始化没有通过，查看 mysql 日志，确认磁盘容量和演示资源。初始化失败的卷不会被自动覆盖。解决原因后，从原 ZIP 解压到新目录重新演练。
- **状态检查**　[主服务](http://127.0.0.1:18080/api/ready) 检查 26 张表的关键字段、两条账本锁记录和 Redis 响应。正常时返回 HTTP 200 和 UP，异常时返回 HTTP 503 和 NOT_READY。另看 [推理状态](http://127.0.0.1:18080/api/ml-inspection/dl-health)。UP 表示两类食品模型、巡检模型、语义编码、外部探针、XGBoost 与 OCR 就绪。DISABLED 表示基础版，DOWN 表示推理服务不可达，DEGRADED 表示有组件未就绪。管理员选择规则演练时会显示 RULE_FALLBACK。
- **可选回归**　在初始演示数据上用 Python 3.9+ 执行以下命令。此检查核对前端、API 版本和当前运行模式，使用内置演示账号，不新增业务记录。业务数据变化后行数断言可能不再适用。使用 `--label` 可附带清晰的模拟配料表 PNG 验证中文 OCR。

```bash
python scripts/check_deployment.py --port 18080 --mode ai
# 基础版改用 --mode core。单独停止推理服务后可用 --mode outage
```

### 重新制作离线包

仅在源码目录中，先用 `.\Start.cmd -Rebuild` 完成并验收最新完整版，再执行 `python scripts/export_offline.py`。输出目录为 `release/`。构建脚本只导出所需的五个 linux/amd64 镜像、启动文件、文档和验收脚本，不导出卷。若同名目录已存在，给脚本传一个新的输出目录名。打包后分享 ZIP 和外部 SHA-256 摘要，另行保留源码。对外分发前请核对项目、模型、数据及第三方资源各自的许可。
