# FoodSurveillance —— 食安智能溯源与 AI 预警平台

面向消费者、餐饮经营者和食品安全监管人员，覆盖社会餐厅、外卖快餐、社区助餐、企业团餐、中央厨房、商超及校园食堂。按原料批次追踪供餐记录，结合成分规则、模型预警与人工复核处理风险。

**开发进度 · v2.5.0 智能复核与 AI 决策优化**

[第一阶段 · 复核工作台与工程重构](docs/review-workbench-v2.5.md)已在源码中实现。更新并启动前后端后，打开「档口巡检与隐患台账 → AI 存疑复核台」。可按档口与状态筛选，核对建档原判、人工意见和当前工单等级，导出供演示的脱敏快照。现有 v2.4.1 数据库无需迁移。离线排序实验见[后续计划](docs/roadmap-v2.5.md)。

**稳定版 · v2.4.1 工程可靠性与评测可信度**

本版聚焦个人作品、求职面试和竞赛复现。总览按分区呈现历史评测，复核一致率显示可比样本数并区分模型、规则和依据不足的记录。同步加固健康档案权限、OCR 草稿、模型输入输出校验与启动自检。沿用 v2.4.0 的数据库结构和已有权重，完整的 v2.4.0 开发库无需执行新脚本。

[上一版巡检证据与复核验收](docs/quality-v2.4.0.md) · [后续方向](docs/roadmap-v2.5.md)

从「档口巡检与隐患台账 → 证据详情」查看原始输入、模型版本、策略和历次人工结论。监管员核实现场巡检与供餐凭据后，可以从锅次查到实际投料的批次，预览影响范围，人工立案并跟进门店回执和结案。

[五分钟演示](docs/demo-v2.4.1.md) · [独立部署](docs/deployment.md) · [操作与接口](docs/inspection-evidence-v2.4.md) · [验收与归档](docs/quality-v2.4.1.md) · [开发库 37 张表的数据来源](docs/data-provenance-v2.4.md)

**[Windows 快速体验](#windows-快速体验)** 需要 Docker Desktop。预置巡检和追溯记录供演练，正式追溯账本初始为空。联网启动不会自动接入商家。模型评测使用各自的数据集，与业务演练分开统计。

**从 v2.3.1 升级开发库**时先备份并验证还原，再执行 [upgrade_v2_4_0.sql](src/main/resources/db/upgrade_v2_4_0.sql) 并同步更新前后端和推理服务。新建库已在 `init.sql` 中包含回执表。旧客户端缺少操作号和版本时无法提交复核，详见[复核接口和重试](docs/inspection-evidence-v2.4.md#复核接口和重试)。

## v2.3.1 · 数据质量与巡检分级复评

[历史验收与归档](docs/quality-v2.3.1.md) · [v2.4.0 实施路线](docs/roadmap-v2.4.md)

**v2.3.1 数据质量与巡检复评**已完成第五阶段。新增公开巡检离线兼容入口，保留原应用权重、历史数据与业务库。现场巡检增加了缺失描述核查，食品模型对花生与树坚果的旧标签歧义增加复核提示。

- 第一阶段对 380,099 条清洗记录进行[全量审计](docs/data-audit-v2.3.1.md)。[离线看板](docs/data-audit-v2.3.1.html)可下载后在浏览器打开。
- 第二阶段完成[国内外公开数据抽样与接入筛选](docs/public-sources-v2.3.1/README.md)，列出可复查的数据来源、旧表重合情况和适用范围。
- 第三阶段对[未见主体的巡检记录进行复评](docs/inspection-eval-v2.3.1/README.md)。旧测试集准确率复现为 **90.15%**，新样本为 **85.93%**，最高等级召回为 **69.22%**。[离线对比看板](docs/inspection-eval-v2.3.1/comparison.html)可切换城市查看混淆矩阵。
- 第四阶段完成[清洗修复与独立评测](docs/inspection-repair-v2.3.1/README.md)。在 1,562 条新公开巡检记录上，原模型与候选方案准确率分别为 **88.41% 和 90.91%**，最高等级召回分别为 **74.92% 和 81.96%**。直接套用新分支会使旧表退步，详见[三轮对照页](frontend/public/inspection-v2.3.1.html)。
- 第五阶段完成[新旧模型兼容与独立复评](docs/inspection-compat-v2.3.1/README.md)。原测试集逐条预测保持不变。1,682 条近期独立检查中，准确率 **90.25% → 92.39%**，最高等级召回 **79.35% → 82.60%**。另一组 1,407 条历史检查保留原模型的 **94.17%** 准确率和 **82.53%** 最高等级召回。可在「批次追溯 → 场景与复核」打开[五批离线对照页](frontend/public/inspection-compat-v2.3.1.html)。成绩仅限美国公开检查完成后的记录分级。

## Windows 快速体验

安装并启动 Docker Desktop，使用 Linux 容器。在 Windows x64 电脑上打开项目目录或完整解压离线包。

| 入口 | 功能 |
| --- | --- |
| [Start.cmd](Start.cmd) | 启动完整版，包含 CPU 推理及 OCR。服务就绪后自动打开浏览器。 |
| [Check-Offline.cmd](Check-Offline.cmd) | 在初始演示数据上自检三种角色、影响范围与三路推理，生成本机报告。 |
| [Start-Core.cmd](Start-Core.cmd) | 启动基础版，使用本地规则，支持原料、投料与供餐追溯。 |
| [Stop.cmd](Stop.cmd) | 停止此目录启动的服务，保留数据库与上传文件。 |

浏览器打开 [本机平台](http://127.0.0.1:18080)，选择“食安监管员”登录，打开“原料批次与供餐追溯”→“模拟账本”→“查看鸡蛋混批示例”。首次初始化自动导入 240 道菜、2,400 条模拟巡检、528 个批次和 2,020 锅模拟供餐。正式追溯账本为空。

这里的 `18080` 是本机网页端口，Docker 把访问转给前端容器的 `80` 端口。每台电脑打开自己的 `127.0.0.1`，无需调整系统代理端口，也无需开发者电脑保持开机。

源码首次构建需要联网。离线包带五个运行镜像，不依赖开发者电脑、代理或开发环境。每份目录使用独立的本机配置与数据卷。**演示账号仅供本机体验，请勿接入真实业务数据或直接开放到公网。** 详见[部署、验收与离线打包手册](docs/deployment.md)。

## v2.3.0 事件处置与召回

在“事件处置与召回”选择“模拟账本”→“新建事件”→“查找鸡蛋混批示例”，选 A、B 两批。初始数据应显示确认 3 锅、待核实 1 锅，已投料 53 枚，账面结余 95 枚，已退货 5 枚。可继续演练暂停派发、门店清点、退回补证、复核结案及逐批解除限制。

- 监管员保存范围快照。台账有变化时需重新核实，保留历史任务、回执和依据。事件限制与手动暂停独立。
- 门店只处理本店任务，模拟账本支持监管员代演。正式餐次仅展示人工审核发布且有关联的公告。系统不推断已售份数、不对外发送通知。
- 详见[演练与接口](docs/incidents-v2.3.md)、[第二台电脑断网及门店试点清单](docs/field-check-v2.3.md)与[v2.3.0 验收记录](docs/quality-v2.3.0.md)。

**已使用 v2.1 或 v2.2 的开发库须先备份并验证，再执行 [upgrade_v2_3_0.sql](src/main/resources/db/upgrade_v2_3_0.sql)。** 新版 Windows 演示包使用独立卷，自动建表。旧版演示请保留原目录，勿覆盖解压。

## v2.2.1 主要变化

1. 同一张验收单的相同退货凭证只能扣减一次。分次退货请使用不同凭证号。历史库存保持原样。
2. 巡检选菜、搜索、追溯和草稿校验只采纳当前条件的结果。修改供餐时间会保留投料，时间不符的批次必须重新核对。切换账号时，过期请求不会退出新账号。
3. 图片识别移到后台线程，独占共享识别器。监测面板和管理页共用引擎状态。数据库缺少关键结构或 Redis 不可用时，主服务会报告未就绪。
4. Windows 同目录启动和停止按次互斥，离线包核对镜像清单，部署自检核对前后端版本。

参阅 [v2.2.1 审查与回归记录](docs/quality-v2.2.1.md)、[事件处置设计草案](docs/roadmap-v2.3.md) 和 [v2.2.0 首次独立部署记录](docs/acceptance-v2.2.0.md)。

## v2.1.0 原料批次与供餐追溯

登录监管或门店账号，打开「原料批次与供餐追溯」。正式账本支持供应商、手工和 CSV 验收、调拨、退货、投料登记、补证、批次暂停与恢复。按批号查去向，按锅次查原料来源。个人消费者在「菜品成分溯源档案」按餐次查原料。

已有 v2.0.2 库先备份并验证，再执行 [upgrade_v2_1_0.sql](src/main/resources/db/upgrade_v2_1_0.sql)。模拟数据另行生成。参阅[使用、接口与真实数据接入指南](docs/trace-v2.1.md)。

「场景与复核」覆盖社会餐厅、外卖快餐、社区助餐、企业团餐、中央厨房、商超熟食和校园餐饮。正式现场复核、模拟演练、历史模型测试分开统计。本版沿用原权重，新增[分业态离线复评](dl_service/evaluate_inspection_facilities.py)。

## v2.0.2 稳定性修复

**已有 v2.0.1 库备份并验证后执行 [upgrade_v2_0_2.sql](src/main/resources/db/upgrade_v2_0_2.sql)。** 从 v2.0 升级请按「数据库升级与新装」的顺序操作。沿用 v2.0 模型权重，Python、Java 和前端需同步更新。

1. 巡检描述分句处理，保留否定语句后的其他事实、数值与异常。存在冲突或未判明的信息时提示人工核验。
2. 重新定案按工单的当前状态与人工等级处理。每次定案追加到 `inspection_review_history`，原始模型分数和当前等级分开显示。选择仅保存反馈时不改变工单，待人工核验的记录必须同步处理。
3. `inspection_request_receipt` 为新建和复用记录的请求分别保存对应关系。`inspection_accounting` 保存单菜和批量的首次报告，重试沿用原报告。`effectiveLevel` 表示当前生效的等级。
4. OCR 将“与某原料共用生产线”等声明从配料中分离。未定位到配料区或没有有效配料项时要求补拍，不生成可导入的报告。识图服务会返回 `hasIngredientList`，请先更新 Python 服务。
5. 单菜分区、列表、详情和报告需一致才允许建档或导出。旧请求失效，时长和温度在松手后触发重算。
6. 每张新工单分开记录风险实扣和驳回实扣。误报豁免按该单剩余实扣回补，正常销号最多回补 2 分。旧工单无实扣凭证的部分需另行核对。
7. 默认台账、画像、待办、排行、复核、评分和通告排除演示记录。可在巡检台账筛选 `DEMO` 单独查看。旧数据只在来源、请求编号和证据均为空并且备注与旧脚本模板匹配时按演示处理，不改写原表，不按 ID 段推断。

| 场景 | 当前行为 |
| --- | --- |
| 单菜、现场和批量建档 | 成功后返回 `inspectionId`、`inspectionStatus` 和 `deduplicated`。建档、评分、通告在同一数据库事务中完成，提交后失效缓存。批量任务按菜品分别提交，检查 `failedWorkOrders` 及每行 `workOrderError` 后重试失败项。 |
| 重试与风险升级 | 同一账号在同一入口重试同一菜品时沿用原 `requestId`。新检查使用新编号。单菜与批量在 5 分钟内共享相同证据的判重，批量未结单持续去重。现场描述独立判重。烹饪工艺、配方、命中规则或风险结果有变化时独立留档。 |
| 现场研判 | `POST /ml-inspection/create-from-evaluation` 接收完整 `evaluation`，服务端重新判定。要提供现场描述和在售菜品 ID 或唯一准确菜名。没有关联菜品时可先预览。 |
| 人工核验 | 模型存疑、低置信度、离线规则或现场复算结果与预览不一致时，建档进入 `REVIEW_REQUIRED`，暂不扣分或通告。监管人员在「档口巡检 → AI 存疑复核台」选择待人工核验，核对原始证据和实际等级，填写依据并同步工单。 |
| 个人餐盘 | `POST /warning/evaluate` 可传 `portionGrams`，例如 `{"1":150,"2":50.5}`。返回配方覆盖数量、`reviewReasons`、`historySaved`。缺少档案、配方或部分菜品时保留已有风险提示，不给出绿色结论。 |
| OCR | `matchedAllergenHints` 仅列明确识别的致敏原。共线原文、可能含有、明确否定分别返回 `mayContainClaims`、`mayContainAllergens`、`negatedClaims`。建菜草稿将共线声明单独展示，需核对后保存。 |

离线规则只给参考分，不提供模型置信度。报告中空的置信度或营养值表示未知。旧台账新增留痕字段为空，系统不会根据旧编号猜测其来源。

后端基于 **Spring Boot 3 + MyBatis-Plus + MySQL + Redis**，智能研判服务基于 **FastAPI + PyTorch (`MultimodalFTTransformer`) + XGBoost + RapidOCR (ONNX Runtime)**，前端基于 **React 19 + TypeScript + Tailwind CSS + ECharts**。

## 1. 核心功能与技术架构

- **同账号多成员个人健康档案与餐盘四级预警 (`RED / ORANGE / YELLOW / GREEN`)**：
  - **多成员档案管理**：每个账号支持维护 **1 份本人主档案**（`user_health_profile`）及名下多份**家庭成员/关怀对象档案**（`user_health_member`，普通用户最多 10 份、管理员不限），支持一键新建、切换、编辑与删除，并内置空档案提交防误操作校验；管理员下拉框实时读取全站注册用户与建档/成员状态。
  - **过敏原 + ICD-10 慢病 + NMPA 临床药食三重碰撞**：
    - 支持 GB 7718-2025 八大类强制致敏原代码（`A01~A08`）与隐性载体提示，支持任意手打自定义过敏原（自动清洗口语前后缀如 `对芒果过敏 -> 芒果`，过滤 `无` 防止误报，并扩展芒果/猕猴桃/番茄/香菜/酒精/味精/亚硫酸盐等别名簇）；
    - 对接基于 ICD-10 与国家慢病防治指南的 7 大系统慢病目录（`common_diseases.json`），一键勾选高血压、糖尿病、痛风/高尿酸、高血脂、慢性肾病、肾结石、甲亢、胃溃疡、脂肪肝、哮喘、孕期/哺乳及遗传代谢特质；
    - 接入 **NMPA 64 条临床药物-食物相互作用规则**（覆盖 10 大临床系统 57 种高频药品），服药与餐盘食材冲突时自动按临床等级触发 `ORANGE_WARN`（如华法林×菠菜、头孢类×料酒/啤酒、他汀/地平×西柚）或 `YELLOW_CARE` 间隔服药提醒（如左氧氟沙星/左甲状腺素×牛奶），并附医学免责声明与历史流水落库。
  - **单餐营养估算**按每 100 g 的档案值换算。预包装食品默认 100 g，现烹菜品默认 200 g，用户可逐项填写 0.1 至 9999.9 g。某项营养数据缺失时，该项总量显示未知，仍保留已知部分达到平台提醒值的提示。总糖与游离糖分开理解，接口已取消 `sugarWhoPercent`。支持 A4 打印和 PDF 导出。
- **多维权威食安毒理与法规知识库（共 428 条）**：
  - **成分交叉毒理与法规规则（29 条）**：全部锚定 GB 2760-2024、EFSA（2019/2023）、EU (EC) 1333/2008、FDA 与 WS/T 560-2017，覆盖亚硝胺生成、磷酸盐同功能叠加限量、脱氢乙酸钠 2025 烘焙禁令、偶氮色素×苯甲酸钠法定警示、苯甲酸钠×维C/柠檬脱羧生苯、亚硫酸盐叠加与啤酒×海鲜/内脏急性痛风禁忌。
  - **高危食材天然毒素、致病菌后厨 CCP 与 GB 7718 致敏防控库（26 条）**：覆盖 8 条 GB 7718-2025 强制致敏原隐性载体 + 18 条单品天然毒素/致病菌/生物胺后厨关键控制点（四季豆植物血凝素、湿米粉/黑木耳米酵菌酸、生鲜副溶血弧菌、冷链李斯特菌、隔夜米面蜡样芽孢杆菌、青皮鱼组胺等），并在**单菜智能检测**与**菜品溯源档案**中自动匹配推送控制红线。
  - **GB 2760 & EFSA 添加剂毒理限量库（309 种）**：融合 GB 2760-2024、Open Food Facts 与 EFSA OpenFoodTox 3.0，收录 A/B/C 风险分级、国际 E 编码、CNS/CAS 编码、EFSA ADI 基准值与高过暴露标注。
  - **NMPA 临床药食相互作用库（64 条）**：覆盖 10 大临床系统，支持知识库检索及点餐/OCR 实时联动。
- **222 条规范成分特征库、240 道全息配方溯源与智能建菜入库**：
  - `food_ingredient` 扩充至 **222 条**（划分 9 大规范分类：`原料蔬菜`、`水果与饮品`、`肉禽蛋类`、`水产海鲜`、`坚果谷物`、`豆制品`、`乳制品`、`调味品与油脂`、`食品添加剂`），包含 50 条 GB 7718 致敏代码、70 种关联 E 编码合规添加剂及 100% 覆盖的临床风控标签，支持 `GET /api/ingredient/page` 多维分页检索。
  - `food_dish` 全部 240 道菜品（CN 120 + US 120）完成营养字段补齐与 **1,475 条**精准配方校准；菜品全息溯源（`GET /dish/detail-page`）、基础菜品检索（`GET /dish/page`）与巡检台账（`GET /ml-inspection/detail-page`）均采用 MyBatis-Plus 物理分页并支持按 `clinicalTag` / `ingredientId` 精准下钻与前端输入页码直接跳转。
  - **多通道建菜与防瞎填质量门禁**：支持**OCR 配料表识图对齐成分库一键建菜**（`POST /dish/match-ingredients`）、**CSV 批量导菜模板与预览/提交**（`GET /dish/import-template`、`POST /dish/import-csv/preview`、`POST /dish/import-csv/commit`，自动兼容 UTF-8 / GBK），统一经由 `DishQualityValidator` 执行防乱码/防敷衍/红线配伍一致性/5 项定量营养估算校验；商户提交菜品落入待监管审核（`status=2`），管理员审核后批准上架（`2->1`）。
- **零硬编码全站智能检索与悬浮展字交互**：
  - 基于 `pinyin4j` 动态全汉字转拼音 + 有序跳字子序列 + 多词交集 + 通用食安词根/方言同义词簇（`search/food_synonyms.json`）+ 中英标准食材词典（`cn_en_auto_dict.json`），全面接入菜品、成分、巡检、4 大知识库与 `GET /api/search/suggest` 实时联想（输入俗称、方言、跳字、全拼、首字母或 `E-250` 即可秒级召回，未来新增菜品/成分零改动生效）。
  - 全站 `Input` 与 `Select` 原语支持悬浮丝滑展字（Hover Marquee）与路由跳转自动回顶；食安总览工作台支持全部标签/TOP 风险因子/档口暴露与后厨 CCP 红线的参数化精准下钻引导。
- **包装配料表拍照 OCR 一键避雷**：
  - 前端上传配料表图片（或生成中文示例图） -> Spring Boot 校验文件头魔数（JPEG/PNG/GIF）、分辨率上限与 5MB 体积并调用 FastAPI -> 本地离线 `RapidOCR` 执行 **90°/270° 双向横拍矫正**与低对比度自适应拉伸复扫，结合 **GB 28050（每 100g / 每 100mL / 每份自动折算 / 双列表头择优 / 缺字 NRV 校验）** 与坐标布局标注抽取结构化营养表 -> 融入 `ConText` 否定状态机排除“不含/零添加”误报 -> 后端自动**反查 309 种国标/EFSA 添加剂限量详情 + 匹配 26 条防控指南 + 联动当前登录用户健康档案**输出“我能不能吃”一键结论。
- **档口动态评分与巡检审批**
  - 基于 Baranyi-Roberts (1994/2017) + Rosso Gamma 预测微生物动力学模型，区分蛋白缓冲微酸热菜（如番茄炒鸡蛋 `pH 5.85`）与纯高酸酱汁，在 `0~12h × -5~45℃` 区间平滑推演菌落增殖与风险演变；词元注意力解释自动去重斜杠复合词并屏蔽噪声数字。
  - **`REVIEW_REQUIRED`** 表示等待人工核验。确认中高危后转 `PENDING`，低风险及无明显风险记录转 `DISMISSED`。商户提交整改为 `SUBMITTED`，管理员可销号 `RECTIFIED`、驳回 `REJECTED` 或豁免 `DISMISSED`。高危和中危工单分别扣 3.0、1.5 分，销号分别回 2.0、1.5 分，驳回扣 1.0 分。通告以巡检编号关联，销号或豁免时同步解除相应的新通告。
  - 食安总览工作台实时联动高危风险配料排行、档口风险暴露排行、整改漏斗、AI 复核采纳率，以及**在售菜单临床/药食风险标签分布**与**各档口后厨 CCP 红线覆盖看板**；内置 `sys_ai_policy_config` 策略热治理、高温情景批量排雷与人机协同复核台。
- **全链路安全边界与双中间件优雅降级**：
  - 全库强制 `BCrypt` 强哈希密码校验 + Redis 登录连续失败限流防暴破 + `JwtInterceptor` 登出黑名单 (`jwt:blacklist:<sha256>`) + 环境变量化密钥 `${JWT_SECRET}` 与收敛 CORS 白名单。
  - `@RequireRole` AOP 切面守护管理员 / 档口管理写接口，独立 DTO 参数绑定防 Mass Assignment，个人主/成员档案与预警流水内置 IDOR 归属校验 (`UserContext.isSelfOrAdmin`)，档口写操作内置多租户归属校验 (`UserContext.canManageStall`)。
  - `DlServiceClient` 采用 JDK `HttpClient` 连接池、`Semaphore(32)` 并发舱壁与可选 `X-Internal-Token` 内网鉴权（Python 服务不可用时平滑降级至本地 `ToxicologyRuleEngine`）；`RedisUtil` 全方法内置异常捕获与数据库回源降级。

## 2. 数据来源与历史模型评测

### 数据集覆盖与使用边界

三张表共 380,099 条，其中训练 304,089 条、验证 37,752 条、测试 38,258 条。按[审计结果](docs/data-audit-v2.3.1.md)建议在原用途下保留 374,009 条、复核 6,085 条、隔离 5 条。原分区、数据和权重未改动。可用 `python -B scripts/audit_training_data.py` 在本地复跑。

第三阶段在芝加哥与纽约选取旧表未见的 2,605 和 906 个主体标识，共 4,415 条记录。固定主模型后，检查后四级分级准确率为 85.93%，按旧测试集城市占比加权为 87.67%。原始结果为未通过但缺少描述的 21 条记录都被模型判为等级 0，需要优先核查缺失文本的处理。国内抽检、商品声明与召回公告继续按任务分开使用。详见[筛选报告](docs/public-sources-v2.3.1/README.md)与[新旧对照结果](docs/inspection-eval-v2.3.1/README.md)。

- `dl_service/data/off_food_clean.csv`（120,000 条）来自 Open Food Facts。按销售国家包含美国、英文字符比例及字段完整性筛选，按风险标签配额取样。销售地不能推断产地。对应模型为 [`food_us_ft.pt`](dl_service/artifacts/food_us_ft.pt)。
- `dl_service/data/chinese_food_clean.csv`（120,101 条）由食物成分资料与下厨房、Ta-da 等多源菜谱加工。部分营养字段按配料、重量或默认值估算，风险与过敏原标签由规则构建。对应模型为 [`food_cn_ft.pt`](dl_service/artifacts/food_cn_ft.pt)。
- `dl_service/data/inspection_unified_clean.csv`（139,998 条）来自纽约（70,076 条）和芝加哥（69,922 条）公开餐饮巡检记录。模型使用当次检查描述，适用于记录分级。国内场景另有[双语映射与规则](dl_service/bilingual_mapper.py)，原有 9 项专项用例仅作功能回归。国内现场泛化与提前预警能力仍待独立验证。
- **权威知识库外部数据源**（`dl_service/data/external/`）：融合 Open Food Facts Additives、EFSA OpenFoodTox 3.0 (Zenodo 19388272)、GB 2760-2024（FoodAudit-AG 校准图谱）、GB 7718-2025 强制致敏原标准、FDA Bad Bug Book / CFSA、ICD-10 慢病目录与 NMPA 药品说明书药食冲突库。
- **MySQL 演示业务库**按 `data_domain` 区分中餐与进口商品场景。预置菜单与模拟巡检、原料批次、供餐记录用于演示业务流程，不计入上述三份清洗表，也不作为模型效果证据。

### 双域模型与异构 Stacking 历史测试结果

以下为已有模型包的离线评测。中美食品数据按营养、配料等规则生成风险标签，巡检使用纽约和芝加哥数据。本次更新没有重训模型，实际食堂的误报、漏报和改判率需用本地复核记录另行评估。

| 任务域 | 模型 | Accuracy | Macro-F1 | ROC-AUC |
| --- | --- | :---: | :---: | :---: |
| 美方独立域 US OFF (12,000 测试样本) | RandomForest (US) | 0.9038 | 0.8962 | 0.9868 |
| 美方独立域 US OFF (12,000 测试样本) | XGBoost (US) | 0.9453 | 0.9397 | 0.9956 |
| 美方独立域 US OFF (12,000 测试样本) | PyTorch TabularTextMLP (US) | 0.9487 | 0.9415 | 0.9955 |
| 美方独立域 US OFF (12,000 测试样本) | PyTorch TabularResNet (US) | 0.9525 | 0.9457 | 0.9960 |
| 美方独立域 US OFF (12,000 测试样本) | MultimodalFTTransformer-US (PyTorch+MiniLM) | 0.9756 | 0.9720 | 0.9988 |
| 美方独立域 US OFF (12,000 测试样本) | **FT-Transformer + XGBoost Stacking (US)** | **0.9757** | **0.9720** | **0.9989** |
| 中方独立域 CN 中餐 (12,011 测试样本) | RandomForest (CN) | 0.9769 | 0.9528 | 0.9968 |
| 中方独立域 CN 中餐 (12,011 测试样本) | XGBoost (CN) | 0.9653 | 0.8787 | 0.9980 |
| 中方独立域 CN 中餐 (12,011 测试样本) | PyTorch TabularTextMLP (CN) | 0.9785 | 0.9586 | 0.9979 |
| 中方独立域 CN 中餐 (12,011 测试样本) | PyTorch TabularResNet (CN) | 0.9810 | 0.9637 | 0.9983 |
| 中方独立域 CN 中餐 (12,011 测试样本) | MultimodalFTTransformer-CN (PyTorch+MiniLM) | 0.9929 | 0.9881 | 0.9989 |
| 中方独立域 CN 中餐 (12,011 测试样本) | **FT-Transformer + XGBoost Stacking (CN)** | **0.9932** | **0.9883** | **0.9992** |
| NYC + Chicago 巡检 (14,247 测试样本) | RandomForest (TF-IDF + History) | 0.9016 | 0.8679 | 0.9811 |
| NYC + Chicago 巡检 (14,247 测试样本) | PyTorch TabularTextMLP | 0.8954 | 0.8588 | 0.9798 |
| NYC + Chicago 巡检 (14,247 测试样本) | MultimodalFTTransformer (PyTorch+MiniLM) | 0.9015 | 0.8687 | 0.9831 |
| NYC + Chicago 巡检 (14,247 测试样本) | XGBoost (TF-IDF + History) | 0.9227 | 0.8965 | 0.9873 |
| NYC + Chicago 巡检 (14,247 测试样本) | **FT-Transformer + XGBoost Stacking (Inspection)** | **0.9238** | **0.8982** | **0.9884** |

- 辅助多任务与可信校准（双域独立实测）：**US 域** NOVA 准确率 **0.9788** / 8 类致敏原 Macro-AUC **0.9966**（Macro-F1 **0.9435**）、ECE **0.00264**、类条件保形覆盖率 **0.9829**；**CN 域** NOVA 准确率 **0.9785** / 8 类致敏原 Macro-AUC **0.9994**（Macro-F1 **0.9826**）、ECE **0.00175**、类条件保形覆盖率 **0.9936**。
- 外部真实风险盲测跃升（[external_audit_upgraded.json](dl_service/artifacts/external_audit_upgraded.json)）：**SemEval-2025 Task 9**（997 条）总风险召回率由基线 `0.90%` 提升至 **`95.69%`**（中高危召回 `95.49%`，物理异物 `foreign bodies` 高危直出率由 `0.0%` 提升至 **`90.09%`**，感官腐败 `organoleptic aspects` 召回 `100%` / 高危率 `80.0%`，未声明致敏原 F1 `0.8799`）；**Global Incidents (RASFF/FOODAKAI)**（1,050 条）双引擎捕获率由 `14.38%` 提升至 **`84.29%`**（致病菌/兽药残留/非法染色/`spoilage` 腐败失控均达 **`100%`**）；**GB 2760-2024** B/C 级风险添加剂覆盖率由 `56.96%` 提升至 **`100%`**（`79/79`），硼砂/吊白块/苏丹红/亚硝酸钠/氯霉素/毒死蜱等 8 类恶性非法添加与高毒污染物全部精准定级 **`HIGH_HAZARD`**；**FoodGuardBench**（650 条平衡集）不安全检出率由 `1.43%` 提升至 **`90.86%`**（安全样本误报率 `7.00%`，分数区分度 `21.68`）。
- 包装营养表 OCR KV 抽取与国内 GB 28050 专项评测（[ocr_kv_metrics.json](dl_service/artifacts/ocr_kv_metrics.json)）：坐标布局序列标注器 Token 准确率 **`0.9518`**、实体 F1 **`0.8544`**（Recall `0.9596`），5% 容差内准确率：脂肪 `92.49%`、热量 `91.76%`、钠 `85.38%`；60 张真实 OpenFoodFacts 包装图端到端命中 **`59/60`**；**GB 28050 六类国内典型包装端到端压测**实测通过 **`6/6`（30/30 核心营养字段 5% 容差内准确率 `100%`）**。

### 跨城市域自适应消融实验（历史按行划分）

目标城市按记录分出 5% 校准和 95% 评估。复现拆分后发现两组在芝加哥重合 518 个主体，在纽约重合 289 个主体。下表保留原实验结果，不能据此判断全新门店的泛化效果。巡检主实验的训练、验证、测试三组主体互不重合。

| 迁移方向 | 1) Zero-Shot Baseline (Acc / F1 / AUC) | 2) Quantile + Deep CORAL (0% 标签) | 3) Few-Shot Calibrated (5% 样本) |
| --- | :---: | :---: | :---: |
| NYC -> CHICAGO (n=14,250) | 0.4626 / 0.4171 / 0.7555 | 0.5319 / 0.4930 / 0.7733 | **0.8589 / 0.8207 / 0.9610** |
| CHICAGO -> NYC (n=14,250) | 0.2905 / 0.2814 / 0.5908 | 0.4517 / 0.3682 / 0.6448 | **0.7373 / 0.6800 / 0.9105** |

## 3. 本地实测性能基准（`scripts/benchmark_suite.py` 实测输出）

在本机开发环境（Spring Boot 3 + MySQL 9.4 + Redis + FastAPI on RTX 4060 Laptop GPU + RapidOCR CPU）直接压测：

| 压测项 | 并发/样本数 | QPS | Mean | P50 | P95 / P99 |
| --- | --- | :---: | :---: | :---: | :---: |
| FastAPI `/predict/dish` | c=8, n=40 | 155.2 | 49.17 ms | 44.46 ms | 79.41 / 90.31 ms |
| FastAPI `/predict/inspection` | c=8, n=40 | 256.3 | 30.12 ms | 30.15 ms | 38.11 / 47.16 ms |
| FastAPI `/predict/ocr-label` (CPU RapidOCR + PyTorch) | seq, n=5 | 0.6 | 1645.43 ms | 1622.32 ms | 1780.37 / 1780.37 ms |
| Backend `/dish/detail-list`（清除缓存后冷查） | seq, n=5 | - | 23.59 ms | min 8.45 ms | max 47.30 ms |
| Backend `/dish/detail-list`（Redis 命中缓存） | seq, n=20 | - | 24.65 ms | 29.36 ms | P95 31.82 ms |
| Backend `/dish/detail-page`（两段式物理分页） | c=8, n=40 | 402.2 | 18.62 ms | 10.89 ms | 52.12 / 52.57 ms |
| Backend `/cross-hazard/inspect-dish`（全链路 PyTorch AI 检测） | c=8, n=24 | 51.2 | 152.21 ms | 102.97 ms | 304.89 / 305.40 ms |

- 实测安全探针结果：未登录访问 `/health-profile/{id}` -> HTTP `401`；学生跨账号访问他人档案或成员档案 -> `code=403`；学生调用 `/stall/1/status` -> `code=403`；普通账号新建超过 10 份成员档案 -> `code=400`；调用 `/auth/logout` 后再用同一 JWT 访问 `/auth/info` -> HTTP `401`。

## 4. 快速启动指南

### 方式 A · Docker 独立演示

Windows 直接使用本文开头的入口。手动运行 Compose 时请在源码根目录执行以下命令。选用一种启动方式，每种方式各自管理独立数据。

```bash
# 完整版，首次构建自动准备并校验模型
docker compose -f docker-compose.yml -f compose.ai.yml up -d --build --wait --wait-timeout 240
docker compose -f docker-compose.yml -f compose.ai.yml stop

# 基础版，无需模型
docker compose up -d --build --wait --wait-timeout 240
docker compose stop
```

独立演示只映射 [网页](http://127.0.0.1:18080) 端口，Java、数据库、Redis、推理服务均在内部网络。[Swagger](http://127.0.0.1:18080/api/swagger-ui.html) 和 [Postman](postman/FoodSurveillance_API_Postman_Collection.json) 使用同源 `/api`，Postman 的 `baseUrl` 请改成 `http://127.0.0.1:18080/api`。第一次启动请等数据库完成模拟数据校验。

### 方式 B · 本地开发运行

本地开发使用 **JDK 17**、**Maven 3.8+**、**Node.js 20.19+ 或 22.12+**、**Python 3.10+**、**MySQL 8+/9.x** 和 **Redis**。

#### 开发与离线评测使用的模型和数据

大体积训练权重与数据集独立发布。以下步骤供本机 Python 开发或复现实验使用，Docker 部署可跳过。

1. 下载 [v2.0 模型与数据包](https://github.com/GypsophilaOwO/Food-Surveillance/releases/download/v2.0.0/foodsurveillance-dl-models-v2.0.zip)，按[部署手册](docs/deployment.md)校验 SHA-256。v2.4.1 业务服务沿用该版权重。
2. 将压缩包直接解压到**项目根目录**（`FoodSurveillance/`），解压后会自动就位以下全部运行与复现所需文件：
   - `dl_service/artifacts/*.pt`、`*.ubj`、`*.joblib`、`*.json`（中美双域 `MultimodalFTTransformer`、跨城市巡检融合模型、`XGBoost`、营养表布局标注器与非法添加探针）
   - `dl_service/artifacts/pretrained_minilm/`（`paraphrase-multilingual-MiniLM-L12-v2` 双语语义编码骨干，含 PyTorch 与 ONNX 权重）
   - `dl_service/data/external/gb2760_ref/` 全套 8 个参考文件（`gb2760_risk.csv`、`additive_synonyms.csv`、`gb2760_additives_clean.csv`、`gb2760_2024.sqlite`、`allergens.json`、`common_diseases.json`、`common_drugs.json`、`drug_food_conflicts.json`）及 `external_dataset_manifest.json`
   - 清洗训练/导入数据集与外置盲测/OCR 评测集（`off_food_clean.csv`、`chinese_food_clean.csv`、`inspection_unified_clean.csv`、`dl_service/data/external/audit/`、`ocr_kv/`、`ocr_ref/`）

#### 数据库升级与新装

**已有数据库**先暂停写入并备份，验证能够还原。核对连接指向目标实例的 `food_surveillance_db`。从 v2.1 或 v2.2 升级执行第 5 步，从 v2.0.2 执行第 4、5 步，从 v2.0.1 执行第 3 至 5 步，从 v2.0 依次执行五步。脚本可重复执行，MySQL 会自动提交结构变更。

1. [upgrade_v2_0_1.sql](src/main/resources/db/upgrade_v2_0_1.sql) 将过敏原记录列从短文本扩为 `TEXT`。
2. [upgrade_inspection_v201.sql](src/main/resources/db/upgrade_inspection_v201.sql) 为巡检表增加请求键、输入摘要、来源、证据和唯一索引。
3. [upgrade_v2_0_2.sql](src/main/resources/db/upgrade_v2_0_2.sql) 新建请求回执、实际扣分与报告快照、复核历史三张辅助表。已存在的台账不补写历史数值。
4. [upgrade_v2_1_0.sql](src/main/resources/db/upgrade_v2_1_0.sql) 在当前选中的目标库新增 7 张 `trace_*` 表。请同步更新 Java、前端和 Python 服务。
5. [upgrade_v2_3_0.sql](src/main/resources/db/upgrade_v2_3_0.sql) 新增 9 张事件、范围、任务、回执与公告相关表，初始化两条账本锁记录。保留旧库存和手动暂停。已有生效事件限制时，旧版应用无法识别这些限制，勿直接退回旧版恢复写入。
6. [upgrade_v2_4_0.sql](src/main/resources/db/upgrade_v2_4_0.sql) 添加人工复核回执表，保留同一操作的首次结果。不会补写旧单证据或导入模拟记录。

更新后核对原有行数及结构，再启动新版服务并核对 `/api/ready` 返回 UP。遇到问题可先回退应用代码并保留兼容的新增列，恢复备份前需核对升级后新增记录。**已有业务库不要重新执行初始化或知识库重建脚本**，其中包含重建参考数据的操作。更早版本需先按实际缺少的表结构迁到 v2.0。

**新建独立演示库**按顺序执行 `src/main/resources/db/` 内的 `init.sql`、`upgrade_authoritative_knowledge_base.sql`、`upgrade_practical_enhancements.sql`、`upgrade_v2_1_0.sql`、`upgrade_v2_3_0.sql`。Docker 首次初始化已完成此步骤。需要完整演示数据时，在项目根目录运行下方命令，连接参数可通过 `--host`、`--port`、`--user`、`--mysql-bin` 和 MySQL 客户端配置提供。

```bash
# 离线预检，不连接数据库
python dl_service/ingest_dual_domain_data.py
# 仅向刚初始化的独立演示库写入，已有业务时拒绝重置
python dl_service/ingest_dual_domain_data.py --apply-demo
# 核验完整演示库，不写业务表
python dl_service/ingest_dual_domain_data.py --check-db
# 以下两步只涉及追溯演练。第二条命令需要对应的演示菜单与原料档案
python -m scripts.trace_demo
python -m scripts.trace_demo --apply-demo
```

演示包在 [scripts/demo](scripts/demo)，按菜名、数据域、档口、成分名称映射实际主键，核验 14 个档口、240 道菜、222 个成分、1,475 条配方、29 条规则和 2,400 条标记为 `DEMO` 的模拟巡检。校验失败回滚整批写入。导入工具不会清空 Redis。旧的两份配方校准 SQL 仅保留结构兼容逻辑。

#### 启动服务

```bash
# 1. Python PyTorch + RapidOCR 微服务 (端口 8000)
cd dl_service
pip install -r requirements.txt
uvicorn app:app --host 127.0.0.1 --port 8000

# 2. Spring Boot 后端 (端口 8088，需使用 JDK 17)
mvn spring-boot:run

# 3. React 前端 (端口 5173)
cd frontend
npm ci && npm run dev
```

### 自动化验证与复现压测

```bash
# JDK 17，快速运行无需连接本机业务数据库的测试
mvn "-Dtest=!LoginTest,!JwtUtilTest,!InspectionDatabaseTest" test

# 离线检查演示数据包
python -m unittest scripts.test_demo_import

# Python 预测微生物学 / ConText / 保形校准 / GB 28050 科学引擎回归测试
python dl_service/test_scientific_modules.py
python dl_service/test_service.py

# 前端交互回归、TypeScript 严格校验与生产构建
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run lint

# 接口性能基准压测
python scripts/benchmark_suite.py
```

若已安装 MySQL 服务端、客户端、JDK 17 并准备好 Maven 本地依赖，在 PowerShell 中可用以下命令运行含真实事务、并发、写入失败回滚和迁移重跑的完整测试。测试使用独立临时数据库，JDBC 仅绑定本机回环，关闭后清理临时实例。

```powershell
$env:TEST_MYSQL_BIN = 'C:\Program Files\MySQL\MySQL Server 9.4\bin'
$env:TEST_JAVA_WORKFLOW = '1'
# 如需真实模型联调，先安装 dl_service/requirements.txt 并解压模型包
$env:TEST_LIVE_MODELS = '1'
python -m unittest -v scripts.test_demo_import
```

前端交互测试使用 jsdom，覆盖响应乱序、列表失败、拖动、取消及重试。真实模型联调启动临时 FastAPI，检查现场研判、报告重放和 OCR 图片。仅在隔离测试实例中模拟数据库写入异常，日志中的模拟失败须结合最终断言和测试汇总判断。

### 内置演示账号（密码均为 `123456`）

| 账号 | 角色 | 说明 |
| --- | --- | --- |
| `admin` | `ADMIN` | 系统监管管理员（全域视图、四态复核结案、AI 策略热治理、不限成员档案额度） |
| `student_zhang` | `STUDENT` | 敏感受限人群（海鲜/花生/大豆/芒果过敏 + 高尿酸，名下含家庭成员「张爸爸」心血管用药档案） |
| `teacher_li` | `TEACHER` | 慢病忌口人群（高尿酸/痛风 + 轻度高血压） |
| `stall_wang` | `STALL_STAFF` | 第一餐饮美食品鉴区 · 川湘家常热炒档店长（绑定 1 号档口） |
| `stall_chen` | `STALL_STAFF` | 特色海鲜风味街 · 潮汕海鲜砂锅粥档店长（绑定 2 号档口） |
| `stall_lin` | `STALL_STAFF` | 健康营养轻食中心 · 轻食沙拉与风味工坊店长（绑定 3 号档口） |
