# FoodSurveillance v2.4.0 · 最终验收与本地归档

2026-12-17 · [独立部署](deployment.md) · [巡检证据与接口](inspection-evidence-v2.4.md) · [数据来源](data-provenance-v2.4.md)

**本版通过本机独立演示验收。** 已验证一条现场巡检从原判、人工复核、供餐凭据、实际投料到事件处置与结案的流程。初次打包发现后端重启后代理短暂使用旧地址，修复后重新构建镜像、打包、解压并验收。只使用本轮重新打包的文件。开发库未参与写入测试。

## 验收中修了什么

| 情形 | 本版行为与检查 |
| --- | --- |
| 切换档口时历史指标晚到或加载失败 | 清除前一档口的菜品、存储条件和现场描述，忽略过期响应。历史指标读取失败时不能发起研判，支持重试。浏览器故意延迟旧请求，检查选中档口保持不变。 |
| 健康档案切换与读取失败 | 切换账号或档案目标时销毁旧表单。主档或成员列表读取失败时显示重试，避免把缺失响应当作新档案。 |
| 识别结果、路由和筛选条件 | 识别草稿在档口目录就绪后带入建菜弹窗，消费后清除。同步知识库、菜品和管理页的地址参数，抑制迟到的查询结果。 |
| 后端地址变更后登录卡住 | 第一份包中后端已就绪，首次登录仍等到测试端 35 秒超时。Nginx 日志出现旧地址。将容器地址缓存从 10 秒缩至 1 秒，解析与建连分别限 2 秒，保留 60 秒响应读取时间。重新打包后预先访问代理，再停推理、重启后端并确认地址改变。首次登录、证据回读和原请求重放共计约 548 毫秒，仅为本机一次观察。 |
| 演示数据被当作门店实绩 | 登录页与侧栏标明本机演示，台账区分演示、业务来源与未核实历史。演示巡检单独查看。FIELD 是业务录入路径，演练写入 FIELD 也不能证明是实际经营记录。 |

## 回归结果

| 检查 | 实际结果 |
| --- | --- |
| Java 17、独立 MySQL 9.4 与导入脚本 | 158 项 Java 测试通过，无失败、错误或跳过。导入和迁移套件 5 项通过，其中一项驱动上述 Java 测试。后端打包成功。 |
| 前端 | TypeScript、Vite、7 项 Node 测试通过。Oxlint 原有 14 条警告清零。覆盖快速拖动时长与温度、松手、取消、键盘、跨域切换和错误重试。 |
| 浏览器 | 两次独立 Chrome 回归通过，分别采用本地模型建档后停推理、全程禁用推理。覆盖三角色、七类业态、桌面和 390 像素宽度、历史证据、两轮复核、回执丢失重放、旧版本冲突、供餐关联、混批去重、图片回执、结案、公告和 CSV。 |
| Python | 数据与发布检查 58 项、推理运行时 3 项、科学模块 6 组通过。FastAPI 模型及图片识别联调通过。 |
| Windows 成品 | 校验 ZIP、镜像归档与随包脚本后，解压到空目录。通过 Start.cmd、Check-Offline.cmd、Start-Core.cmd 和 Stop.cmd，用独立端口 28144 验证自动识别端口。三路推理及图片识别可用。服务状态依次为 UP、DOWN、DISABLED、UP。每次回读原证据、首次回执与复核次数一致。 |
| 成品演示 | Chrome 拦截非本机 HTTP 和 HTTPS 请求，在基础版完成建档、同步与不同步两次复核、模拟混批预览、五批对照页核对。该路径请求的外部域名为 0。确认使用 3 锅，待核实 1 锅，合计投料 53 枚，账面结余 95 枚。 |

**评测口径不变。** 独立目录中用既有权重复跑[五批评测](inspection-compat-v2.3.1/README.md)。23,313 条记录的路由与可见分级相对归档无变化，混合回放中 2,912 条因描述缺失隐藏等级。原测试集 14,247 条准确率 90.15%，近期独立集 1,682 条准确率 92.39%、最高等级召回 82.60%，仍有 59 条漏判和 32 条误报。不同样本集不能直接相减作为提升幅度，详见[逐批结果](quality-v2.4-phase3.md#五批巡检离线回放)。此处衡量美国公开检查记录的事后分级。没有用模拟经营记录训练或重新计算分数。

## 归档与复查

- `release/FoodSurveillance-v2.4.0-Windows-x64.zip` 用于本机演示。大小 1,151,579,382 字节。SHA-256 为 `c556c5a9bbe2113bfd851dedf2d315161626d7153ff14533dc64dcd8b54376ff`。
- `release/archive-v2.4.0/FoodSurveillance-v2.4.0-source.zip` 保存当前工作区的源码、脚本、测试与文档。清单中的 base_commit 记录基础提交，快照还包含工作区的修改和新文件。
- `release/archive-v2.4.0/FoodSurveillance-v2.4.0-research-local.zip` 仅供本地复现。包含模型、清洗表、语义向量缓存、公开响应和分批评测快照，含原始来源字段。原始资料仅在本地留存。
- 每个 ZIP 旁有校验值。归档目录中的 manifest.json 汇总三份文件。源码包和研究包解压到同一空目录后，共用 FoodSurveillance-v2.4.0 根目录。研究环境依赖自备，第二阶段缓存位于 target 下，清理构建目录前先保留快照。

开发机按[回归入口](inspection-evidence-v2.4.md#回归入口)准备 MySQL、JDK、前端与浏览器依赖。在原 Git 工作区中使用 [export_offline.py](../scripts/export_offline.py) 和 [archive_version.py](../scripts/archive_version.py) 生成新归档。以下命令用于解压后离线核对已有快照。

```powershell
python -B -m unittest scripts.test_release
python -B -m scripts.audit_training_data --output target/acceptance-replay
python -B -m scripts.public_sources.screen --check-reference
python -B -m scripts.public_sources.repair_verify
python -B -m scripts.public_sources.compat_verify
```

## 尚未验证

本轮在同一台 Windows 物理机完成。浏览器限制外部访问和停用推理服务不能代替另一台电脑拔网线冷启动。第二台电脑须先完成 Docker Desktop 初始化，按[断网与试点清单](field-check-v2.3.md)实测。尚未用授权商家台账核实实际覆盖率，也未验证长期高并发或生产部署。
