# FoodSurveillance 文档

[项目首页](../README.md) · [更新日志](../CHANGELOG.md) · [开发计划](roadmap-v2.5.md)

| 我想做什么 | 从这里开始 |
| --- | --- |
| 访问网站 | [在线平台](https://web.gypsophilaowo.cn/food/) · [主机与隧道管理](deployment.md) |
| 查看 v2.7.0 视觉识别 | [版本说明](release-v2.7.0.md) · [指标、来源与限制](quality-v2.7.0.md) |
| 试用包装食品核对 | [本地验证结果与手机实物测试清单](package-check.md) |
| 演示追溯与召回 | [七组模拟事件、真实公开案例与正式账本](trace-rehearsal-v2.5.md) |
| 对比不同复核顺序 | [固定名额下的排序实验](review-priority-v2.5/README.md) · [离线看板](../frontend/public/review-priority-v2.5.html) |
| 定位漏判和证据不足 | [v2.6.0 第一阶段诊断与盲审](review-evaluation-v2.6/README.md) · [独立评测预案](review-evaluation-v2.6/protocol.md) |
| 比较减少判低的方法 | [v2.6.0 第二阶段分歧融合、补读和复核排序](review-fusion-v2.6/README.md) |
| 解释模型分歧和复核原因 | [v2.6.0 第三阶段置信度校准、复核依据与回放](review-calibration-v2.6/README.md) |
| 核对高风险判低与人工改判 | [v2.6.0 第四阶段漏判回放、抽查与反馈学习](review-feedback-v2.6/README.md) |
| 核查中文高置信度漏提醒 | [v2.6.1 第一阶段独立盲测（未通过）](chinese-inspection-v2.6.1.md) |
| 比较中文原意、英文特征和复核量 | [v2.6.1 第二阶段两轮盲测与措辞复查（未通过）](chinese-inspection-v2.6.1-phase2.md) |
| 核查中文分流和概率校准 | [v2.6.1 第三阶段独立盲测（通过本地验收，仍有高置信度判低）](chinese-inspection-v2.6.1-phase3.md) |
| 查看中文巡检纠偏和剩余判低案例 | [v2.6.1 第四阶段独立盲测（通过本地验收，保留人工复核）](chinese-inspection-v2.6.1-phase4.md) |
| 核查回收物去向、否定和整改 | [第五阶段对照实验](chinese-inspection-v2.6.1-phase5.md) · [质量验收](quality-v2.6.1.md) · [v2.6.1 稳定版说明](release-v2.6.1.md) |
| 从源码开发 | [环境配置](development.md#环境与模型) · [数据库升级与新装](development.md#数据库升级与新装) · [启动服务](development.md#启动服务) · [自动化验证](development.md#自动化验证) |
| 查阅上一版本 v2.6.0 | [版本说明](release-v2.6.0.md) · [验收记录](quality-v2.6.0.md) · [v2.5.3 依赖升级](release-v2.5.3.md) |
| 核查数据与模型 | [v2.4 基础库的 37 张表](data-provenance-v2.4.md) · [公网账号、审计与站主安全表](deployment.md#账号与审计) · [离线数据审计](data-audit-v2.3.1.md) · [模型与性能评测](evaluation.md) |
| 检查版本质量 | [v2.5.2 验收](quality-v2.5.2.md) · [通行密钥](release-v2.5.2.md) · [v2.5.1 验收](quality-v2.5.1.md) · [安全升级](release-v2.5.1.md) · [第四阶段架构及验收](engineering-v2.5.md) · [模型说明](model-card-v2.5.md) · [v2.5.0 验收](quality-v2.5.0.md) · [v2.5.0 说明](release-v2.5.0.md) · [复核工作台验收](review-workbench-v2.5.md) · [公网验收清单](field-check-v2.3.md) |

## 功能与代码入口

监管员和门店负责人可见全部八个板块。个人用户可见其中六个，通过菜品档案查询餐次原料和公开公告。门店负责人只能处理本店业务，人工终审由监管员执行。

| 页面 | 主要操作 | 相关实现或说明 |
| --- | --- | --- |
| [食安总览工作台](../frontend/src/pages/dashboard/OverviewPage.tsx) | 按数据分区查看风险分布、整改进度和模型评测 | [统计服务](../src/main/java/com/campus/foodsurveillance/service/impl/AiGovernanceServiceImpl.java) |
| [个人健康与点餐预警](../frontend/src/pages/warning/PersonalWarningPage.tsx) | 切换家庭成员，按实际份量核对成分、过敏原和营养估算 | [餐盘接口](../src/main/java/com/campus/foodsurveillance/controller/PersonalWarningController.java) |
| [菜品成分溯源档案](../frontend/src/pages/surveillance/DishTraceabilityPage.tsx) | 搜索菜品、查看配方、核对餐次，支持 OCR 草稿和 CSV 导入 | [菜品接口](../src/main/java/com/campus/foodsurveillance/controller/DishController.java) |
| [原料批次与供餐追溯](../frontend/src/pages/trace/TracePage.tsx) | 从批次查供餐，从锅次查实际投料 | [验收、退货与投料](trace-v2.1.md) |
| [事件处置与召回](../frontend/src/pages/incidents/IncidentsPage.tsx) | 预览影响范围、派发任务、收取凭证、审核公告和结案 | [事件操作与权限](incidents-v2.3.md) |
| [智能食安检测](../frontend/src/pages/surveillance/CrossHazardPlaygroundPage.tsx) | 调整存放时长和环境温度，查看预警和触发依据 | [检测接口](../src/main/java/com/campus/foodsurveillance/controller/CrossHazardController.java) |
| [档口巡检与隐患台账](../frontend/src/pages/inspection/StallInspectionPage.tsx) | 单菜巡检、批量排查、现场研判、人工复核和整改 | [证据时间线](inspection-evidence-v2.4.md) · [复核工作台](review-workbench-v2.5.md) |
| [基础档案与风控策略](../frontend/src/pages/management/OperationsManagementPage.tsx) | 维护成分、门店与审核策略，管理公网账号并查看运行状态 | [策略接口](../src/main/java/com/campus/foodsurveillance/controller/AiGovernanceController.java) · [账号与审计](deployment.md#账号与审计) |

## 从一条预警查到处置结果

1. **查原判**　打开「档口巡检与隐患台账 → 证据详情」。查看原始输入、当时的模型和策略、触发复核的原因。离线规则只给参考分，未记录置信度时保留空值。
2. **查决定**　对照建档原判、最近人工意见与工单生效等级。选择「仅记录意见」时，最新意见可能和工单等级不同。待人工核验的工单需要先完成同步核验。详见[复核接口和重试](inspection-evidence-v2.4.md#复核接口和重试)。
3. **查去向**　符合条件的现场工单经人工核对同店、同菜、同日供餐凭据后，才能关联锅次。用实际投料记录确认批次，缺凭据的餐次列为待核实。[从现场巡检追到供餐和处置](inspection-evidence-v2.4.md#从现场巡检追到供餐和处置)
4. **查处置**　监管员复核影响范围后手动立案。门店按任务回传证据，监管员可以退回补证或结案。模型预警不会自动触发召回。[模拟账本演练](incidents-v2.3.md)

## 服务和接口

[React 页面](../frontend/src/pages)在公网通过 `/food/api` 访问 [Spring Boot 控制器](../src/main/java/com/campus/foodsurveillance/controller)。Java 负责身份和门店权限、业务事务、MySQL 持久化与 Redis 缓存，并调用 [FastAPI 推理服务](../dl_service/app.py)执行检测和 OCR。数据库结构见 [SQL 目录](../src/main/resources/db)。

- [Postman 接口集合](../postman/FoodSurveillance_API_Postman_Collection.json)包含登录、检测、复核、追溯及事件操作。调用写接口请使用隔离演示环境。
- 单菜、现场与批量建档返回 `inspectionId`、`inspectionStatus` 和 `deduplicated`。批量任务按菜品分别提交，用 `failedWorkOrders` 和 `workOrderError` 定位失败项。
- `POST /ml-inspection/create-from-evaluation` 根据完整 `evaluation` 在服务端重新判断。现场描述和可识别的在售菜品是建档依据，尚未关联菜品时可先预览。
- `POST /warning/evaluate` 可传 `portionGrams` 指定份量。注意 `reviewReasons` 与 `historySaved`，营养字段缺失时不按零累计。
- OCR 结果区分明确成分、共线或可能含有的声明、否定声明。`hasIngredientList` 为假时重新拍摄，识别草稿经核对后再入库。

## 文档维护

每次更新在根目录 [CHANGELOG.md](../CHANGELOG.md) 的「开发中」补充用户能感知的变化、兼容要求和验证入口。版本验收后将同一条目移入「已完成版本」，写明日期和可核查的源码或报告。首页只维护当前状态、快速体验和导航。计划中的功能写入路线图，实验明细保留在对应报告中。
