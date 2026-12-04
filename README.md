# FoodSurveillance · 食安智能溯源与 AI 预警平台

面向高校食堂、连锁餐饮监管场景构建的全栈食品安全监测与个性化避雷系统，后端基于 **Spring Boot 3 + MyBatis-Plus + MySQL + Redis**，智能研判服务基于 **FastAPI + PyTorch (`MultimodalFTTransformer`) + RapidOCR (ONNX Runtime)**，前端基于 **React 19 + TypeScript + Tailwind CSS + ECharts**。

## 1. 核心功能与技术架构

- **个人健康档案与餐盘四级预警 (`RED / ORANGE / YELLOW / GREEN`)**：融合致敏原分类及同义词簇扩展（例如 `海鲜 -> 水产海鲜 / 海虾 / 基围虾 / 蟹 / 贝`）、慢病代谢指标（高尿酸痛风嘌呤、糖尿病 GI、乳糖/蚕豆病特质）、多菜品成分笛卡尔积相克检测与 PyTorch 风险评估，支持导出 A4 打印/PDF 个性化避雷报告。
- **包装配料表拍照 OCR 一键扫雷**：前端上传配料表图片（或生成中文示例图） -> Spring Boot 校验文件头魔数（JPEG/PNG/GIF）、分辨率上限与 5MB 体积并调用 FastAPI -> 本地离线 `RapidOCR` 执行 **90°/270° 双向横拍矫正**与低对比度自适应拉伸复扫，提取配料行与四点坐标框 -> 结合 **GB 28050（每 100g / 每 100mL / 每份自动折算 / 双列表头择优 / 两端对齐空格归一化 / 缺字 NRV 校验）** 解析器与 `BiGRU` 坐标布局标注器抽取结构化营养成分表 -> 融入 `ConText` 否定状态机与 `GB 2760-2024` 词库送入 PyTorch + XGBoost 多模态引擎输出四级风险、NOVA 加工等级与词元注意力解释。
- **三表/四表真分页联查与大库可扩展架构**：菜品全息溯源（`food_dish + canteen_stall + dish_ingredient_relation + food_ingredient`）、基础菜品检索（`GET /dish/page`）与巡检台账（`GET /ml-inspection/detail-page`）均基于 MyBatis-Plus `PaginationInnerInterceptor` 与复合索引实现物理分页；总览驾驶舱通过 SQL 聚合接口 `GET /ml-inspection/overview-stats` + Redis 60s 缓存直接汇总，支撑千级以上菜品/巡检流水毫秒级加载。
- **档口巡检智能定级、多租户隔离与四态审批闭环**：基于 NYC DOHMH 与 Chicago 餐饮巡检真实数据集训练跨城市异构融合巡检模型，高危巡检 (`HIGH_HAZARD`) 通过 Spring `@Async` 领域事件监听器 (`HighRiskInspectionEventListener`) 在独立线程池中去重生成 `URGENT` 预警通告；`STALL_STAFF` 账号通过 `sys_user.stall_id` 与 JWT Claims 实现商户级数据隔离，整改工单严格执行 **`PENDING（待整改） -> SUBMITTED（商户提交待复核） -> RECTIFIED / REJECTED / DISMISSED（仅 ADMIN 监管复核结案）`** 权责分离状态机；支持导出 A4 巡检整改报告。
- **AI 风控策略热治理、情景批量排雷与人机协同复核闭环**：内置 `sys_ai_policy_config` 动态风控策略中心，支持管理员在 `CAMPUS_STRICT`（校园严管）/ `BALANCED`（标准均衡）/ `RELAXED_PILOT`（宽松试运行）三档预设与自定义阈值间热切换，并支持一键切换本地确定性毒理规则兜底 (`forceRuleFallback`)；档口巡检集成**高温/冷链断链情景批量排雷**（Baranyi-Roberts 微生物动力学 + 双域 AI 扫描在售菜品并自动派单）与 **Human-in-the-Loop 存疑复核台**（`ai_review_feedback` 持久化记录 `ACCURATE / FALSE_POSITIVE / FALSE_NEGATIVE` 人工裁定）；食安总览工作台实时联动高危食材暴露排行、档口隐患积压排行、整改漏斗、AI 采纳率及按需调阅的《引擎精度与国标盲测报告》。
- **全链路安全边界与双中间件优雅降级**：
  - 全库强制 `BCrypt` 强哈希密码校验 + Redis 登录连续失败限流防暴破 + `JwtInterceptor` 登出黑名单 (`jwt:blacklist:<sha256>`) + 环境变量化密钥 `${JWT_SECRET}` 与收敛 CORS 白名单。
  - `@RequireRole` AOP 切面守护管理员 / 档口管理写接口，独立 DTO 参数绑定防 Mass Assignment，个人档案与预警流水内置 IDOR 归属校验 (`UserContext.isSelfOrAdmin`)，档口写操作内置租户归属校验 (`UserContext.canManageStall`)。
  - **双中间件容错降级**：`DlServiceClient` 采用 JDK `HttpClient` 连接池、`Semaphore(32)` 并发舱壁与可选 `X-Internal-Token` 内网鉴权（Python 服务不可用时平滑降级至本地 `ToxicologyRuleEngine`）；`RedisUtil` 全方法内置异常捕获与数据库回源降级，Redis 闪断不拖垮核心业务。

## 2. 真实数据集说明与模型评测结果

### 数据集覆盖边界（中美双域物理隔离 + 智能域路由）

- `dl_service/data/off_food_clean.csv`（120,000 条）：源自 Open Food Facts 全量归档中严格限定 `countries_en` 含 `United States` 且中英文文本纯净（`ascii_ratio >= 0.90`）的纯美方商品样本，独立训练美方专家权重 [`food_us_ft.pt`](dl_service/artifacts/food_us_ft.pt)，不受中餐与欧洲非英语样本干扰。
- `dl_service/data/chinese_food_clean.csv`（120,101 条）：由《中国食物成分表》标准食物营养数据（1,677 条）、食物血糖生成指数 GI（259 条）、Ta-da Recipes 以及下厨房大规模中餐菜谱融合构建，独立训练中方专家权重 [`food_cn_ft.pt`](dl_service/artifacts/food_cn_ft.pt)，并自动沉淀 1,601 条中英标准食材词条至 `dl_service/data/cn_en_auto_dict.json`。
- `dl_service/data/inspection_unified_clean.csv`（139,998 条）：源自美国纽约市卫生局 (NYC DOHMH, 70,076 条) 与芝加哥市政府 (Chicago Food Inspections, 69,922 条) 公开餐饮巡检记录。**客观边界与本土规范校准**：由于开源语料不含完整国抽原始现场流水，档口巡检底座由 NYC + Chicago 多模态模型支撑，并叠加基于《餐饮服务食品安全操作规范》与市监国抽高频不合格项的 ConText 否定保护规则库（覆盖留样不足 125g/未满 48h、生熟砧板混用、四季豆未烧熟煮透、玻璃/钢丝球异物、发霉馊味胀袋、复用餐饮具阴离子合成洗涤剂/大肠菌群超标、过氧化值/酸价超标）与 [`dl_service/bilingual_mapper.py`](dl_service/bilingual_mapper.py) 双语映射，9 项高校食堂与国抽专项用例（6 项高危 + 3 项合规/未检出对照）实测通过率 **`9/9 (100%)`**。
- **MySQL 双域隔离演示库**：通过 `data_domain`（`CN` / `US`）字段与索引在库表和前端彻底隔离——**中方餐饮域 (`CN`)** 包含 8 家中式特色档口、120 道纯净中餐代表菜（每口 15 道）及 1,200 条巡检记录（人民币 `¥` 标价）；**美方原生域 (`US`)** 包含 6 家细分进口商超与冷链专柜、120 款来自 `off_food_clean.csv` 的纯 `United States` 原生商品记录（每柜 20 款）及 1,200 条进口专柜与冷链巡检记录（美元 `$` 标价）；运行时通过 FastAPI **Domain Router** 自动派发至 `US` 或 `CN` 独立模型推理。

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
- 包装营养表 OCR KV 抽取与国内 GB 28050 专项评测（[ocr_kv_metrics.json](dl_service/artifacts/ocr_kv_metrics.json)）：BiGRU 坐标布局序列标注器 Token 准确率 **`0.9518`**、实体 F1 **`0.8544`**（Recall `0.9596`），5% 容差内准确率：脂肪 `92.49%`、热量 `91.76%`、钠 `85.38%`；60 张真实 OpenFoodFacts 包装图端到端命中 **`59/60`**；**GB 28050 六类国内典型包装端到端压测**（每 100g / 每 100mL 零糖 / 每份 30g 自动折算每 100g / 双列 `每100g | 每份` 择优 / 横拍 90° 双向旋转矫正 / 微暗低对比两端对齐空格）实测通过 **`6/6`（30/30 核心营养字段 5% 容差内准确率 `100%`）**。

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

- 实测安全探针结果：未登录访问 `/health-profile/{id}` -> HTTP `401`；学生跨账号访问他人档案 -> `code=403`；学生调用 `/stall/1/status` -> `code=403`；调用 `/auth/logout` 后再用同一 JWT 访问 `/auth/info` -> HTTP `401`（`当前登录凭证已注销，请重新登录`）。

## 4. 快速启动指南

### 0. 下载并解压深度学习模型权重包（从 GitHub 克隆/下载源码后必看）

为避免大体积二进制权重超出 GitHub 单文件 `100 MB` 限制、保持源码仓库轻量，训练权重与数据集均在 `.gitignore` 中排除（源码仓约 `700 KB`）。如需运行完整的 PyTorch / XGBoost / MiniLM / OCR AI 研判功能：

1. 前往本仓库右侧 **Releases** 下载模型包 **`foodsurveillance-dl-models-v1.0.zip`**。
2. 将压缩包直接解压到**项目根目录**（`FoodSurveillance/`），解压后会自动就位以下运行期所需文件（无需下载数百 MB 的训练期向量缓存 `emb_*.npz` 与训练 CSV）：
   - `dl_service/artifacts/*.pt`、`*.ubj`、`*.joblib`（中美双域 `MultimodalFTTransformer`、跨城市巡检融合模型、`XGBoost`、营养表布局标注 `BiGRU` 与非法添加探针）
   - `dl_service/artifacts/pretrained_minilm/`（`paraphrase-multilingual-MiniLM-L12-v2` 双语语义编码骨干）
   - `dl_service/data/external/gb2760_ref/`（`gb2760_risk.csv`、`additive_synonyms.csv` 国标 B/C 级风险添加剂参考表）

### 方式 A：Docker Compose 一键编排

```bash
docker compose up --build
```

启动后访问前端页面 `http://localhost:5173`，后端 API 默认暴露在 `http://localhost:8088/api`，PyTorch 推理服务暴露在 `http://localhost:8000`。

### 方式 B：本地开发运行

前置环境：**JDK 17**、**Maven 3.8+**、**Node.js 18+**、**Python 3.10+**、**MySQL 8+/9.x**（新库导入 `src/main/resources/db/init.sql`，旧库升级可依次执行 `add_dual_domain.sql`、`add_p0_security_workflow.sql` 与 `add_ai_governance_workflow.sql`）、**Redis**。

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
mvn test
cd dl_service && python test_service.py
python scripts/benchmark_suite.py
```

内置演示账号（密码均为 `123456`）：`admin`（监管管理员）、`student_zhang`（海鲜/花生过敏学生）、`teacher_li`（高尿酸教师）、`stall_wang`（档口店长）。
