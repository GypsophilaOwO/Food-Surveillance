# FoodSurveillance · 食安智能溯源与 AI 预警平台

面向高校食堂、连锁餐饮监管场景构建的全栈食品安全监测与个性化避雷系统，后端基于 **Spring Boot 3 + MyBatis-Plus + MySQL + Redis**，智能研判服务基于 **FastAPI + PyTorch (`MultimodalFTTransformer`) + RapidOCR (ONNX Runtime)**，前端基于 **React 19 + TypeScript + Tailwind CSS + ECharts**。

## 1. 核心功能与技术架构

- **个人健康档案与餐盘四级预警 (`RED / ORANGE / YELLOW / GREEN`)**：融合致敏原分类及同义词簇扩展（例如 `海鲜 -> 水产海鲜 / 海虾 / 基围虾 / 蟹 / 贝`）、慢病代谢指标（高尿酸痛风嘌呤、糖尿病 GI、乳糖/蚕豆病特质）、多菜品成分笛卡尔积相克检测与 PyTorch 风险评估，支持导出 A4 打印/PDF 个性化避雷报告。
- **包装配料表拍照 OCR 一键扫雷**：前端上传配料表图片（或生成中文示例图） -> Spring Boot 校验魔数与大小并调用 FastAPI -> 本地离线 `RapidOCR` 提取配料行 -> 解析食材、高关注食品添加剂与致敏原 -> 送入 PyTorch 多模态引擎输出四级风险、NOVA 加工等级与词元注意力解释。
- **三表/四表真分页联查与大库可扩展架构**：菜品全息溯源（`food_dish + canteen_stall + dish_ingredient_relation + food_ingredient`）、基础菜品检索（`GET /dish/page`）与巡检台账（`GET /ml-inspection/detail-page`）均基于 MyBatis-Plus `PaginationInnerInterceptor` 与复合索引实现物理分页；总览驾驶舱通过 SQL 聚合接口 `GET /ml-inspection/overview-stats` + Redis 60s 缓存直接汇总，支撑千级以上菜品/巡检流水毫秒级加载。
- **档口巡检智能定级与异步审计联动**：基于 NYC DOHMH 与 Chicago 餐饮巡检真实数据集训练跨城市巡检模型，高危巡检 (`HIGH_HAZARD`) 通过 Spring `@Async` 领域事件监听器 (`HighRiskInspectionEventListener`) 在独立线程池中去重生成 `URGENT` 预警通告，避免阻塞主请求链路；支持导出 A4 巡检整改报告。
- **全链路安全边界与优雅降级**：
  - `JwtInterceptor` + Redis 登出黑名单 (`jwt:blacklist:<sha256>`)，主动退出后 Token 即刻失效。
  - `@RequireRole` AOP 切面守护管理员 / 档口管理写接口，个人档案与预警流水接口内置 IDOR 资源归属校验 (`UserContext.isSelfOrAdmin`)。
  - `DlServiceClient` 采用 JDK `HttpClient` 连接池与 `Semaphore(32)` 并发舱壁限制；当 Python 服务不可用时平滑降级至本地 `ToxicologyRuleEngine`。

## 2. 真实数据集说明与模型评测结果

### 数据集覆盖边界（中美双域物理隔离 + 智能域路由）

- `dl_service/data/off_food_clean.csv`（120,000 条）：源自 Open Food Facts 全量归档中严格限定 `countries_en` 含 `United States` 且中英文文本纯净（`ascii_ratio >= 0.90`）的纯美方商品样本，独立训练美方专家权重 [`food_us_ft.pt`](dl_service/artifacts/food_us_ft.pt)，不受中餐与欧洲非英语样本干扰。
- `dl_service/data/chinese_food_clean.csv`（120,101 条）：由《中国食物成分表》标准食物营养数据（1,677 条）、食物血糖生成指数 GI（259 条）、Ta-da Recipes 以及下厨房大规模中餐菜谱融合构建，独立训练中方专家权重 [`food_cn_ft.pt`](dl_service/artifacts/food_cn_ft.pt)，并自动沉淀 1,601 条中英标准食材词条至 `dl_service/data/cn_en_auto_dict.json`。
- `dl_service/data/inspection_unified_clean.csv`（139,998 条）：源自美国纽约市卫生局 (NYC DOHMH, 70,076 条) 与芝加哥市政府 (Chicago Food Inspections, 69,922 条) 公开餐饮巡检记录。**客观边界**：上述开源中餐数据集不含中国市场监管（国抽）现场卫生违规文本，因此档口巡检模型仍由 NYC + Chicago 语料与 [`dl_service/bilingual_mapper.py`](dl_service/bilingual_mapper.py) 支撑。
- **MySQL 双域隔离演示库**：通过 `data_domain`（`CN` / `US`）字段与索引在库表和前端彻底隔离——**中方餐饮域 (`CN`)** 包含 8 家中式特色档口、120 道纯净中餐代表菜（每口 15 道）及 1,200 条巡检记录（人民币 `¥` 标价）；**美方原生域 (`US`)** 包含 6 家细分进口商超与冷链专柜、120 款来自 `off_food_clean.csv` 的纯 `United States` 原生商品记录（每柜 20 款）及 1,200 条进口专柜与冷链巡检记录（美元 `$` 标价）；运行时通过 FastAPI **Domain Router** 自动派发至 `US` 或 `CN` 独立模型推理。

### 双域隔离 + 多引擎基准评测（独立测试集实测）

| 任务域 | 模型 | Accuracy | Macro-F1 | ROC-AUC |
| --- | --- | :---: | :---: | :---: |
| 美方独立域 US OFF (12,000 测试样本) | RandomForest (US) | 0.9077 | 0.9011 | 0.9871 |
| 美方独立域 US OFF (12,000 测试样本) | PyTorch TabularTextMLP (US) | 0.9503 | 0.9433 | 0.9958 |
| 美方独立域 US OFF (12,000 测试样本) | XGBoost (US) | 0.9546 | 0.9514 | 0.9960 |
| 美方独立域 US OFF (12,000 测试样本) | **MultimodalFTTransformer-US** | **0.9785** | **0.9753** | **0.9989** |
| 中方独立域 CN 中餐 (12,011 测试样本) | RandomForest (CN) | 0.9838 | 0.9703 | 0.9970 |
| 中方独立域 CN 中餐 (12,011 测试样本) | PyTorch TabularTextMLP (CN) | 0.9855 | 0.9712 | 0.9983 |
| 中方独立域 CN 中餐 (12,011 测试样本) | **MultimodalFTTransformer-CN** | **0.9943** | **0.9905** | **0.9989** |
| 中方独立域 CN 中餐 (12,011 测试样本) | XGBoost (CN) | 0.9948 | 0.9911 | 0.9991 |
| NYC + Chicago 巡检 (14,247 测试样本) | RandomForest | 0.8931 | 0.8576 | 0.9786 |
| NYC + Chicago 巡检 (14,247 测试样本) | PyTorch TabularTextMLP | 0.8937 | 0.8565 | 0.9803 |
| NYC + Chicago 巡检 (14,247 测试样本) | **MultimodalFTTransformer** | **0.9034** | **0.8696** | **0.9837** |
| NYC + Chicago 巡检 (14,247 测试样本) | XGBoost | 0.9154 | 0.8863 | 0.9856 |

- 辅助多任务（双域独立实测）：**US 域** NOVA 准确率 **0.9772** / 8 类致敏原 Macro-AUC **0.9961**（Macro-F1 **0.9418**）；**CN 域** NOVA 准确率 **0.9458** / 8 类致敏原 Macro-AUC **0.9851**（Macro-F1 **0.8849**）。

### 跨城市域自适应消融实验（严格 95% 评估 / 5% 校准划分，无标签泄漏）

| 迁移方向 | 1) Zero-Shot Baseline (Acc / F1 / AUC) | 2) Quantile + Deep CORAL (0% 标签) | 3) Few-Shot Calibrated (5% 样本) |
| --- | :---: | :---: | :---: |
| NYC -> CHICAGO (n=14,250) | 0.3239 / 0.3213 / 0.7856 | 0.3212 / 0.2946 / 0.7729 | **0.8553 / 0.8142 / 0.9580** |
| CHICAGO -> NYC (n=14,250) | 0.2573 / 0.2401 / 0.6621 | 0.4802 / 0.4035 / 0.6709 | **0.7274 / 0.6716 / 0.9027** |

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

前置环境：**JDK 17**、**Maven 3.8+**、**Node.js 18+**、**Python 3.10+**、**MySQL 8+/9.x**（导入 `src/main/resources/db/init.sql` 与 `add_dual_domain.sql`）、**Redis**。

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
