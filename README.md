# FoodSurveillance · 食安智能溯源与 AI 预警平台

面向高校食堂、连锁餐饮监管及日常膳食避雷场景构建的全栈食品安全监测与个性化预警系统。后端基于 **Spring Boot 3 + MyBatis-Plus + MySQL + Redis**，智能研判服务基于 **FastAPI + PyTorch (`MultimodalFTTransformer`) + XGBoost + RapidOCR (ONNX Runtime)**，前端基于 **React 19 + TypeScript + Tailwind CSS + ECharts**。

## 1. 核心功能与技术架构

- **同账号多成员个人健康档案与餐盘四级预警 (`RED / ORANGE / YELLOW / GREEN`)**：
  - **多成员档案管理**：每个账号支持维护 **1 份本人主档案**（`user_health_profile`）及名下多份**家庭成员/关怀对象档案**（`user_health_member`，普通用户最多 10 份、管理员不限），支持一键新建、切换、编辑与删除，并内置空档案提交防误操作校验；管理员下拉框实时读取全站注册用户与建档/成员状态。
  - **过敏原 + ICD-10 慢病 + NMPA 临床药食三重碰撞**：
    - 支持 GB 7718-2025 八大类强制致敏原代码（`A01~A08`）与隐性载体提示，支持任意手打自定义过敏原（自动清洗口语前后缀如 `对芒果过敏 -> 芒果`，过滤 `无` 防止误报，并扩展芒果/猕猴桃/番茄/香菜/酒精/味精/亚硫酸盐等别名簇）；
    - 对接基于 ICD-10 与国家慢病防治指南的 7 大系统慢病目录（`common_diseases.json`），一键勾选高血压、糖尿病、痛风/高尿酸、高血脂、慢性肾病、肾结石、甲亢、胃溃疡、脂肪肝、哮喘、孕期/哺乳及遗传代谢特质；
    - 接入 **NMPA 64 条临床药物-食物相互作用规则**（覆盖 10 大临床系统 57 种高频药品），服药与餐盘食材冲突时自动按临床等级触发 `ORANGE_WARN`（如华法林×菠菜、头孢类×料酒/啤酒、他汀/地平×西柚）或 `YELLOW_CARE` 间隔服药提醒（如左氧氟沙星/左甲状腺素×牛奶），并附医学免责声明与历史流水落库。
  - **单餐定量营养与控钠/控糖估算**：基于全库 240 道菜品的真实参考营养值，按标准餐份实时汇总餐盘总热量、蛋白、脂肪、估算钠（含 GB 28050 2000mg NRV 占比）与估算糖（含 WHO 25g 上限占比），支持导出 A4 打印/PDF 个性化避雷报告。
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
- **微生物变质推演、档口动态评分与四态审批闭环**：
  - 基于 Baranyi-Roberts (1994/2017) + Rosso Gamma 预测微生物动力学模型，区分蛋白缓冲微酸热菜（如番茄炒鸡蛋 `pH 5.85`）与纯高酸酱汁，在 `0~12h × -5~45℃` 区间平滑推演菌落增殖与风险演变；词元注意力解释自动去重斜杠复合词并屏蔽噪声数字。
  - 基于 NYC DOHMH + Chicago 跨城市融合巡检模型，高危巡检 (`HIGH_HAZARD`) 通过 Spring `@Async` 领域事件监听器去重生成 `URGENT` 通告；整改工单严格执行 **`PENDING -> SUBMITTED -> RECTIFIED / REJECTED / DISMISSED`** 权责分离闭环，并**自动联动档口卫生评分与 A/B/C 评级**（高/中危待整改自动扣 `3.0/1.5` 分、复核销号回 `2.0/1.5` 分、复核驳回扣 `1.0` 分）。
  - 食安总览工作台实时联动高危风险配料排行、档口风险暴露排行、整改漏斗、AI 复核采纳率，以及**在售菜单临床/药食风险标签分布**与**各档口后厨 CCP 红线覆盖看板**；内置 `sys_ai_policy_config` 策略热治理、高温情景批量排雷与人机协同复核台。
- **全链路安全边界与双中间件优雅降级**：
  - 全库强制 `BCrypt` 强哈希密码校验 + Redis 登录连续失败限流防暴破 + `JwtInterceptor` 登出黑名单 (`jwt:blacklist:<sha256>`) + 环境变量化密钥 `${JWT_SECRET}` 与收敛 CORS 白名单。
  - `@RequireRole` AOP 切面守护管理员 / 档口管理写接口，独立 DTO 参数绑定防 Mass Assignment，个人主/成员档案与预警流水内置 IDOR 归属校验 (`UserContext.isSelfOrAdmin`)，档口写操作内置多租户归属校验 (`UserContext.canManageStall`)。
  - `DlServiceClient` 采用 JDK `HttpClient` 连接池、`Semaphore(32)` 并发舱壁与可选 `X-Internal-Token` 内网鉴权（Python 服务不可用时平滑降级至本地 `ToxicologyRuleEngine`）；`RedisUtil` 全方法内置异常捕获与数据库回源降级。

## 2. 真实数据集说明与模型评测结果

### 数据集覆盖边界（中美双域物理隔离 + 智能域路由）

- `dl_service/data/off_food_clean.csv`（120,000 条）：源自 Open Food Facts 全量归档中严格限定 `countries_en` 含 `United States` 且中英文文本纯净（`ascii_ratio >= 0.90`）的纯美方商品样本，独立训练美方专家权重 [`food_us_ft.pt`](dl_service/artifacts/food_us_ft.pt)，不受中餐与欧洲非英语样本干扰。
- `dl_service/data/chinese_food_clean.csv`（120,101 条）：由《中国食物成分表》标准食物营养数据（1,677 条）、食物血糖生成指数 GI（259 条）、Ta-da Recipes 以及下厨房大规模中餐菜谱融合构建，独立训练中方专家权重 [`food_cn_ft.pt`](dl_service/artifacts/food_cn_ft.pt)，并自动沉淀 1,601 条中英标准食材词条至 `dl_service/data/cn_en_auto_dict.json`。
- `dl_service/data/inspection_unified_clean.csv`（139,998 条）：源自美国纽约市卫生局 (NYC DOHMH, 70,076 条) 与芝加哥市政府 (Chicago Food Inspections, 69,922 条) 公开餐饮巡检记录。**客观边界与本土规范校准**：由于开源语料不含完整国抽原始现场流水，档口巡检底座由 NYC + Chicago 多模态模型支撑，并叠加基于《餐饮服务食品安全操作规范》与市监国抽高频不合格项的 ConText 否定保护规则库（覆盖留样不足 125g/未满 48h、生熟砧板混用、四季豆未烧熟煮透、玻璃/钢丝球异物、发霉馊味胀袋、复用餐饮具阴离子合成洗涤剂/大肠菌群超标、过氧化值/酸价超标）与 [`dl_service/bilingual_mapper.py`](dl_service/bilingual_mapper.py) 双语映射，9 项高校食堂与国抽专项用例（6 项高危 + 3 项合规/未检出对照）实测通过率 **`9/9 (100%)`**。
- **权威知识库外部数据源**（`dl_service/data/external/`）：融合 Open Food Facts Additives、EFSA OpenFoodTox 3.0 (Zenodo 19388272)、GB 2760-2024（FoodAudit-AG 校准图谱）、GB 7718-2025 强制致敏原标准、FDA Bad Bug Book / CFSA、ICD-10 慢病目录与 NMPA 药品说明书药食冲突库。
- **MySQL 双域隔离业务库**：通过 `data_domain`（`CN` / `US`）字段与索引在库表和前端彻底隔离——**中方餐饮域 (`CN`)** 包含 8 家中式特色档口、120 道校准中餐菜品及 1,200+ 条巡检记录（人民币 `¥` 标价）；**美方原生域 (`US`)** 包含 6 家细分进口商超与冷链专柜、120 款来自 `off_food_clean.csv` 的纯 `United States` 原生商品及 1,200 条进口专柜巡检记录（美元 `$` 标价）；运行时通过 FastAPI **Domain Router** 自动派发至 `US` 或 `CN` 独立模型推理。

### 双域隔离 + 异构 Stacking 多引擎基准评测（独立测试集实测）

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

### 跨城市域自适应消融实验（严格 95% 评估 / 5% 校准划分，无标签泄漏）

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

### 0. 下载并解压满血深度学习模型与运行数据包（从 GitHub 克隆/下载源码后必看）

为避免大体积二进制权重与清洗数据集超出 GitHub 单文件 `100 MB` 限制、保持源码仓库轻量，训练权重与数据集均在 `.gitignore` 中排除。如需本地或 Docker 一键启动完整“满血态”（含 PyTorch / XGBoost / MiniLM / OCR / ConText / ICD-10 目录 / 评测复现数据）：

1. 前往本仓库右侧 **Releases** 下载满血模型与数据包 **`foodsurveillance-dl-models-v2.0.zip`**（约 `621.8 MB`，包含 `307` 个文件，已对齐最新 v2.0 运行态）。
2. 将压缩包直接解压到**项目根目录**（`FoodSurveillance/`），解压后会自动就位以下全部运行与复现所需文件：
   - `dl_service/artifacts/*.pt`、`*.ubj`、`*.joblib`、`*.json`（中美双域 `MultimodalFTTransformer`、跨城市巡检融合模型、`XGBoost`、营养表布局标注器与非法添加探针）
   - `dl_service/artifacts/pretrained_minilm/`（`paraphrase-multilingual-MiniLM-L12-v2` 双语语义编码骨干，含 PyTorch 与 ONNX 权重）
   - `dl_service/data/external/gb2760_ref/` 全套 8 个参考文件（`gb2760_risk.csv`、`additive_synonyms.csv`、`gb2760_additives_clean.csv`、`gb2760_2024.sqlite`、`allergens.json`、`common_diseases.json`、`common_drugs.json`、`drug_food_conflicts.json`）及 `external_dataset_manifest.json`
   - 清洗训练/导入数据集与外置盲测/OCR 评测集（`off_food_clean.csv`、`chinese_food_clean.csv`、`inspection_unified_clean.csv`、`dl_service/data/external/audit/`、`ocr_kv/`、`ocr_ref/`）

### 方式 A：Docker Compose 一键编排

```bash
docker compose up --build
```

启动后访问前端页面 `http://localhost:5173`，后端 API 默认暴露在 `http://localhost:8088/api`（Swagger UI: `http://localhost:8088/api/swagger-ui.html`，配套全量 Postman 集合见 [`postman/FoodSurveillance_API_Postman_Collection.json`](postman/FoodSurveillance_API_Postman_Collection.json)），PyTorch 推理服务暴露在 `http://localhost:8000`（FastAPI Docs: `http://localhost:8000/docs`）。`docker-compose.yml` 首次初始化会自动导入基础库与权威添加剂/药食/CCP 防控知识库；如需导入全部 240 道 CN/US 双域校准菜品与 222 条成分，启动后执行下方 `ingest_dual_domain_data.py` 与后两份 SQL 即可。

### 方式 B：本地开发运行

前置环境：**JDK 17**、**Maven 3.8+**、**Node.js 18+**、**Python 3.10+**、**MySQL 8+/9.x**、**Redis**。

- **数据库初始化与增量迁移**（脚本位于 `src/main/resources/db/`，均幂等可重入）：
  1. 新库先导入 `init.sql` 建表与基础种子；
  2. 执行权威知识库与实用防控升级脚本：
     - `upgrade_authoritative_knowledge_base.sql`（309 添加剂 + 64 药食冲突 + 交叉规则）
     - `upgrade_practical_enhancements.sql`（26 条高危食材/致病菌/GB 7718 防控指南 + 10 大药品系统分类）
  3. *(可选，导入全量 240 道 CN/US 双域菜品与 222 成分特征库)* 先运行 `python dl_service/ingest_dual_domain_data.py`，再依次执行：
     - `upgrade_ingredient_library.sql`（222 条规范成分特征库 + 9 大分类 + 致敏代码/临床标签/E 编码）
     - `upgrade_p0_p2_comprehensive.sql`（240 道菜品营养与 1,475 条配方校准 + 29 条交叉规则 + 多成员档案表 + 多档口审批样本）
  *(若从早期版本升级，先依次补跑 `add_dual_domain.sql`、`add_p0_security_workflow.sql`、`add_ai_governance_workflow.sql`。)*

```bash
# 1. Python PyTorch + RapidOCR 微服务 (端口 8000)
cd dl_service
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000

# 2. Spring Boot 后端 (端口 8088，需使用 JDK 17)
mvn spring-boot:run

# 3. React 前端 (端口 5173)
cd frontend
npm install && npm run dev
```

### 自动化验证与复现压测

```bash
# 后端 56 项单元与 Spring Boot 集成测试 (需 JDK 17)
mvn test

# Python 预测微生物学 / ConText / 保形校准 / GB 28050 科学引擎回归测试
python dl_service/test_scientific_modules.py
cd dl_service && python test_service.py

# 前端 TypeScript 严格校验与生产构建
cd frontend && npm run build

# 接口性能基准压测
python scripts/benchmark_suite.py
```

### 内置演示账号（密码均为 `123456`）

| 账号 | 角色 | 说明 |
| --- | --- | --- |
| `admin` | `ADMIN` | 系统监管管理员（全域视图、四态复核结案、AI 策略热治理、不限成员档案额度） |
| `student_zhang` | `STUDENT` | 敏感受限人群（海鲜/花生/大豆/芒果过敏 + 高尿酸，名下含家庭成员「张爸爸」心血管用药档案） |
| `teacher_li` | `TEACHER` | 慢病忌口人群（高尿酸/痛风 + 轻度高血压） |
| `stall_wang` | `STALL_STAFF` | 第一餐饮美食品鉴区 · 川湘家常热炒档店长（绑定 1 号档口） |
| `stall_chen` | `STALL_STAFF` | 特色海鲜风味街 · 潮汕海鲜砂锅粥档店长（绑定 2 号档口） |
| `stall_lin` | `STALL_STAFF` | 健康营养轻食中心 · 轻食沙拉与风味工坊店长（绑定 3 号档口） |
