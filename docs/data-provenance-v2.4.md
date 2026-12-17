# 本机开发库的 37 张表，哪些记录能作证据

2026-12-17 · FoodSurveillance v2.4.0 开发期 · [离线数据审计](data-audit-v2.3.1.md) · [巡检与事件联动](inspection-evidence-v2.4.md)

**本机没有可核实的商家真实供餐批次。** 这次只读核对了已有开发库 `food_surveillance_db`。表数表示系统支持哪些业务，记录能否证明真实经营活动，要看采集来源、原始凭证和授权。以下只列汇总，不导出账号、个人档案、健康记录或内部意见。

| 用途 | 表及行数 | 核对结果和使用边界 |
| --- | --- | --- |
| 追溯账本，7 张 | `trace_supplier` 20、`trace_material` 87、`trace_lot` 528、`trace_receipt` 1,524、`trace_run` 2,020、`trace_usage` 11,570、`trace_event` 3,546 | 共 19,295 行，全部标记为 DEMO，FIELD 为 0。包含多类实体、关联和操作流水，不能合计为样本量。 |
| 餐饮目录，4 张 | `canteen_stall` 14、`food_dish` 240、`food_ingredient` 222、`dish_ingredient_relation` 1,475 | 所有名称或关联键均与项目演示目录匹配。可验证检索和配方流程，无法证明实际门店、配方用量或投料。 |
| 知识与规则，4 张 | `cross_hazard_rule` 29、`drug_food_conflict` 64、`food_additive_standard` 309、`food_hazard_control_guide` 26 | 共 428 行，来源或参考字段都有内容。29 个规则名称也能在演示文件中找到。仅核对是否填写，未逐条向原始发布机构核验内容、适用条件和版本。 |
| 巡检与人工复核，6 张 | `hazard_inspection_log` 2,407、`ai_review_feedback` 5、`inspection_accounting` 0、`inspection_request_receipt` 0、`inspection_review_history` 0、`inspection_review_receipt` 0 | 巡检全部缺显式来源、请求号和原始证据。2,403 行匹配旧版演示模板，4 行来源未明。5 条反馈都关联模板匹配记录。没有可核实的现场复核评测集。 |
| 事件与召回，9 张 | `incident_gate` 2，`incident`、`incident_lot`、`incident_scope`、`incident_scope_item`、`incident_event`、`recall_task`、`recall_receipt`、`incident_notice` 各 0 | 两条为 DEMO 和 FIELD 并发控制标记。事件、任务、公告及回执均为空。 |
| 账号、配置与使用记录，7 张 | `sys_user` 6、`job_position` 1、`sys_ai_policy_config` 1、`user_health_profile` 2、`user_health_member` 2、`personal_warning_log` 63、`early_warning_bulletin` 2 | 只核对数量。可能包含初始化数据或实际使用痕迹，无法由行数核实身份、个人情况或事件真伪。不得当作训练标签。 |

## 如何复核

- 对每张表执行精确行数统计。追溯表再按 `source` 分组。当前 2,020 锅模拟记录分布在社会餐厅 256、外卖快餐 252、社区助餐 252、企业团餐 252、中央厨房 252、商超 252、校园餐饮 504。共 56 锅标记投料不完整。某组批次的候选锅次只在选定批次的范围里计算。
- 按[巡检映射中的 demoRow 条件](../src/main/resources/mapper/HazardInspectionLogMapper.xml)核对旧模板，按巡检编号连接反馈。匹配是旧数据识别线索。未匹配的 4 行保留未知，不补造来源，也不推断为实地采集。
- 将[项目演示目录](../scripts/demo)与开发库按门店和档口名称、档口编号和菜名、原料名称、菜品与原料编号、规则名称分别比较，保留重复次数。匹配只针对这些键，不代表整行数据相同或已验证原始出处。
- 参考字段只查非空，分别为两张规则或指南表的 `source_standard`、冲突提示表的 `source_reference` 和添加剂表的 `data_sources`。

## 与模型、作品演示的关系

另外的 **380,099 行**来自三张离线清洗表，分别有中餐与食材 120,101 行、Open Food Facts 120,000 行、纽约和芝加哥巡检 139,998 行。其任务、标签和验证方法不同，含规则派生或估算字段。详见[第一阶段全量审计](data-audit-v2.3.1.md)和[五批巡检评测](inspection-compat-v2.3.1/README.md)。本机业务演练未用于训练或测算准确率。

面试中可以介绍“使用公开数据进行离线评测，用隔离模拟账本验证巡检、追溯与处置流程，尚未开展真实门店试点”。即使在隔离测试环境里操作 FIELD 分支，也只能证明该代码路径通过测试。以后接入实际门店时，应保留原始凭证、采集时间、门店授权和独立复核结论，再单独验证本地表现。
