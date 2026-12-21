# 数据、模型与性能评测

[项目首页](../README.md) · [文档导航](README.md) · [数据来源](data-provenance-v2.4.md) · [更新日志](../CHANGELOG.md)

食品分级、巡检记录分级和业务复核一致率回答不同的问题。下文保留原有测试数据与实验条件。不同数据集的百分比不能拼成一条模型进步曲线。

## 数据来源

三张离线清洗表共 380,099 条，训练、验证和测试分别有 304,089、37,752、38,258 条。审计建议按原用途保留 374,009 条、待复核 6,085 条、隔离 5 条。原始表和权重未因审计而改写。

| 数据集 | 行数 | 用途与限制 |
| --- | ---: | --- |
| 中餐与食材 `chinese_food_clean.csv` | 120,101 | 多源菜谱和食物成分资料。部分配料重量和营养字段为估算值，风险与过敏原标签由规则生成 |
| Open Food Facts `off_food_clean.csv` | 120,000 | 以销售地包含美国、英文比例和字段完整度筛选商品。采用规则风险标签，销售地不能推断原产地 |
| 公开餐饮巡检 `inspection_unified_clean.csv` | 139,998 | 纽约 70,076 条、芝加哥 69,922 条。使用当次检查描述进行事后分级，尚未验证国内门店的提前预警效果 |

[完整审计](data-audit-v2.3.1.md) · [离线审计看板](data-audit-v2.3.1.html) · [国内外公开数据源筛选](public-sources-v2.3.1/README.md)

在准备好[本地数据](development.md#环境与模型)后，可从根目录执行 `python -B -m scripts.audit_training_data`。模拟巡检、菜单、原料批次和供餐记录用于验证业务流程，单独保存在演示环境。工作台的人工一致率只覆盖进入复核且有可核验模型依据的工单，详见[统计口径](review-workbench-v2.5.md)。

## 复核排序实验

在 2026 年一季度新抽取的 1,031 次历史检查中，每城每月给 20% 的复核名额，向上取整共 209 条。按时间顺序选中 23 条参考等级 3 记录，按融合模型概率选中 82 条。分母为全部 115 条参考等级 3 记录，衡量的是有限名额能覆盖多少条。此项结果不能与下方四级分类准确率直接比较。

[实验协议、漏看样例与区间估计](review-priority-v2.5/README.md) · [切换复核预算](../frontend/public/review-priority-v2.5.html)

## 巡检分级对照

每格为**四级准确率 / 最高等级召回率**。每行比较同一批记录。FT 代表原 FT-Transformer 模型，兼容方案按来源选用不同处理路径。表中列出近期和历史两个独立集以及三个回放集。

| 样本 | 记录数 | 原 FT | 兼容方案 | 兼容方案最高级命中 |
| --- | ---: | ---: | ---: | ---: |
| 近期独立集，两城 | 1,682 | 90.25% / 79.35% | 92.39% / 82.60% | 280 / 339 |
| 历史独立集，芝加哥 | 1,407 | 94.17% / 82.53% | 94.17% / 82.53% | 274 / 332 |
| 旧测试集回放 | 14,247 | 90.15% / 75.64% | 90.15% / 75.64% | 2,189 / 2,894 |
| 第三阶段回放 | 4,415 | 85.93% / 69.22% | 94.00% / 92.00% | 816 / 887 |
| 第四阶段回放 | 1,562 | 88.41% / 74.92% | 90.91% / 81.96% | 268 / 327 |

近期独立集的最高等级仍有 59 条漏判。离线兼容实验保留原业务权重。下方的融合模型在旧测试集上的指标与单模型分开计算。

| 阶段 | 方法和完整结果 | 可下载后打开的静态看板 |
| --- | --- | --- |
| 三 | [未见主体上的首次复评](inspection-eval-v2.3.1/README.md) | [新旧样本对比](inspection-eval-v2.3.1/comparison.html) |
| 四 | [清洗修复与旧表回放](inspection-repair-v2.3.1/README.md) | [三轮对照](../frontend/public/inspection-v2.3.1.html) |
| 五 | [新旧样本兼容评测](inspection-compat-v2.3.1/README.md) | [五批对照](../frontend/public/inspection-compat-v2.3.1.html) |

## 历史模型基准

来自已有模型包的[中餐报告](../dl_service/artifacts/food_cn_metrics.json)、[包装食品报告](../dl_service/artifacts/food_us_metrics.json)和[巡检报告](../dl_service/artifacts/inspection_metrics.json)。前两项衡量与构造标签的一致程度，巡检任务衡量对公开检查记录的分级。

| 任务域 | 模型 | Accuracy | Macro-F1 | ROC-AUC |
| --- | --- | :---: | :---: | :---: |
| US OFF (12,000 测试样本) | RandomForest (US) | 0.9038 | 0.8962 | 0.9868 |
| US OFF (12,000 测试样本) | XGBoost (US) | 0.9453 | 0.9397 | 0.9956 |
| US OFF (12,000 测试样本) | PyTorch TabularTextMLP (US) | 0.9487 | 0.9415 | 0.9955 |
| US OFF (12,000 测试样本) | PyTorch TabularResNet (US) | 0.9525 | 0.9457 | 0.9960 |
| US OFF (12,000 测试样本) | MultimodalFTTransformer-US (PyTorch+MiniLM) | 0.9756 | 0.9720 | 0.9988 |
| US OFF (12,000 测试样本) | **FT-Transformer + XGBoost Stacking (US)** | **0.9757** | **0.9720** | **0.9989** |
| CN 中餐 (12,011 测试样本) | RandomForest (CN) | 0.9769 | 0.9528 | 0.9968 |
| CN 中餐 (12,011 测试样本) | XGBoost (CN) | 0.9653 | 0.8787 | 0.9980 |
| CN 中餐 (12,011 测试样本) | PyTorch TabularTextMLP (CN) | 0.9785 | 0.9586 | 0.9979 |
| CN 中餐 (12,011 测试样本) | PyTorch TabularResNet (CN) | 0.9810 | 0.9637 | 0.9983 |
| CN 中餐 (12,011 测试样本) | MultimodalFTTransformer-CN (PyTorch+MiniLM) | 0.9929 | 0.9881 | 0.9989 |
| CN 中餐 (12,011 测试样本) | **FT-Transformer + XGBoost Stacking (CN)** | **0.9932** | **0.9883** | **0.9992** |
| NYC + Chicago 巡检 (14,247 测试样本) | RandomForest (TF-IDF + History) | 0.9016 | 0.8679 | 0.9811 |
| NYC + Chicago 巡检 (14,247 测试样本) | PyTorch TabularTextMLP | 0.8954 | 0.8588 | 0.9798 |
| NYC + Chicago 巡检 (14,247 测试样本) | MultimodalFTTransformer (PyTorch+MiniLM) | 0.9015 | 0.8687 | 0.9831 |
| NYC + Chicago 巡检 (14,247 测试样本) | XGBoost (TF-IDF + History) | 0.9227 | 0.8965 | 0.9873 |
| NYC + Chicago 巡检 (14,247 测试样本) | **FT-Transformer + XGBoost Stacking (Inspection)** | **0.9238** | **0.8982** | **0.9884** |

### 辅助任务、外部样本与 OCR

| 任务 | 历史结果 |
| --- | --- |
| US 辅助任务 | NOVA 准确率 0.9788，八类致敏原 Macro-AUC 0.9966、Macro-F1 0.9435，ECE 0.00264，类条件保形覆盖率 0.9829 |
| CN 辅助任务 | NOVA 准确率 0.9785，八类致敏原 Macro-AUC 0.9994、Macro-F1 0.9826，ECE 0.00175，类条件保形覆盖率 0.9936 |
| SemEval 2025 Task 9 | 997 条，总风险召回率 95.69%，未声明致敏原 F1 为 0.8799 |
| Global Incidents | 1,050 条，风险捕获率 84.29% |
| FoodGuardBench | 650 条平衡样本，不安全样本检出率 90.86%，安全样本误报率 7.00% |
| 营养表 OCR | Token 准确率 0.9518，实体 F1 为 0.8544。Open Food Facts 包装图端到端命中 59/60，另有 6 组国内包装示例 |

[外部评测基线](../dl_service/artifacts/external_audit_baseline.json) · [外部评测明细](../dl_service/artifacts/external_audit_upgraded.json) · [OCR 字段明细](../dl_service/artifacts/ocr_kv_metrics.json)

### 跨城市迁移

目标城市按记录分出 5% 校准和 95% 评估。复现拆分后发现两组在芝加哥重合 518 个主体，在纽约重合 289 个主体。下表保留原实验结果，不能据此判断全新门店的泛化效果。巡检主实验的训练、验证、测试三组主体互不重合。

| 迁移方向 | 1) Zero-Shot Baseline (Acc / F1 / AUC) | 2) Quantile + Deep CORAL (0% 标签) | 3) Few-Shot Calibrated (5% 样本) |
| --- | :---: | :---: | :---: |
| NYC -> CHICAGO (n=14,250) | 0.4626 / 0.4171 / 0.7555 | 0.5319 / 0.4930 / 0.7733 | **0.8589 / 0.8207 / 0.9610** |
| CHICAGO -> NYC (n=14,250) | 0.2905 / 0.2814 / 0.5908 | 0.4517 / 0.3682 / 0.6448 | **0.7373 / 0.6800 / 0.9105** |

## 本地性能基准

下表保留此前在 Windows 开发机上的[压测脚本](../scripts/benchmark_suite.py)结果。环境为 Spring Boot 3、MySQL 9.4、Redis、FastAPI、RTX 4060 Laptop GPU，RapidOCR 使用 CPU。短时样本不能代表长期负载或 Docker CPU 版吞吐量。脚本包含登录和写请求，请只在独立演示环境使用。

| 压测项 | 并发/样本数 | QPS | Mean | P50 | P95 / P99 |
| --- | --- | :---: | :---: | :---: | :---: |
| FastAPI `/predict/dish` | c=8, n=40 | 155.2 | 49.17 ms | 44.46 ms | 79.41 / 90.31 ms |
| FastAPI `/predict/inspection` | c=8, n=40 | 256.3 | 30.12 ms | 30.15 ms | 38.11 / 47.16 ms |
| FastAPI `/predict/ocr-label` (CPU RapidOCR + PyTorch) | seq, n=5 | 0.6 | 1645.43 ms | 1622.32 ms | 1780.37 / 1780.37 ms |
| Backend `/dish/detail-list`（清除缓存后冷查） | seq, n=5 | - | 23.59 ms | min 8.45 ms | max 47.30 ms |
| Backend `/dish/detail-list`（Redis 命中缓存） | seq, n=20 | - | 24.65 ms | 29.36 ms | P95 31.82 ms |
| Backend `/dish/detail-page`（两段式物理分页） | c=8, n=40 | 402.2 | 18.62 ms | 10.89 ms | 52.12 / 52.57 ms |
| Backend `/cross-hazard/inspect-dish`（全链路 PyTorch AI 检测） | c=8, n=24 | 51.2 | 152.21 ms | 102.97 ms | 304.89 / 305.40 ms |

旧版的详细功能清单、专项测试与接口权限检查记录保存在[整理前的技术说明](https://github.com/GypsophilaOwO/Food-Surveillance/blob/35822c5dd9d4e24eb64192b42738be6d6f124e41/README.md)。当前测试步骤见[自动化验证](development.md#自动化验证)。
