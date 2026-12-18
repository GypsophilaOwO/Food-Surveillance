# 更新日志

[项目首页](README.md) · [文档导航](docs/README.md) · [数据库升级路径](docs/development.md#数据库升级与新装) · [后续计划](docs/roadmap-v2.5.md)

按版本倒序记录已经实现的变化。日期来自验收记录或源码提交。早期多个版本共用一次提交，单独列出各自的功能和迁移脚本。

## 开发中

### v2.5.0 第二阶段 · 追溯与召回演练

2026-12-18 · [演练步骤与验收](docs/trace-rehearsal-v2.5.md)

- **新增**　七组模拟处置覆盖混批核查、跨店签收、退回补证、复核、结案和撤销。另提供三份可离线阅读的真实公开案例，附原文和资料边界。
- **改进**　从供应商查批次，在流向图中按门店核对收货、实际投料和待查锅次。批次与关联事件可双向跳转。正式账本无记录时给出首笔验收指引。
- **兼容**　沿用现有 37 张表。仅监管员可确认写入模拟账本，重复执行保留处置进度，不导入正式数据，不发布公告。

### v2.5.0 第一阶段 · 智能复核工作台

2026-12-18 · [阶段验收](docs/review-workbench-v2.5.md) · [源码](https://github.com/GypsophilaOwO/Food-Surveillance/commit/35822c5dd9d4e24eb64192b42738be6d6f124e41)

- **新增**　按分区、档口、关键词和复核状态筛选工单。台账、复核列表和时间线可生成脱敏 HTML，支持打印为 PDF。
- **改进**　并列展示建档原判、最近人工等级和工单生效等级。统计和列表使用同一查询范围，每单只统计最新意见。
- **修复**　切换角色时清除旧证据，网络中断后可核对首次回执，解决翻页后建档未刷新队列的问题。
- **兼容**　沿用 v2.4.1 的表结构和模型权重。应用版本号仍为 v2.4.1，工作台显示「v2.5.0 预览」。

## 已完成版本

### v2.4.1 · 工程可靠性与评测可信度

2026-12-18 · [验收记录](docs/quality-v2.4.1.md) · [源码快照](https://github.com/GypsophilaOwO/Food-Surveillance/tree/b3b60ca3a84d2606d681efbf58ebbb8dc9b25012)

- **改进**　按分区展示历史评测。人工复核一致率区分模型、规则和依据不足的记录，没有可比样本时显示空态。
- **修复**　加强健康档案权限、OCR 草稿校验和模型输入输出检查。就绪检查覆盖 37 张表。
- **兼容**　完整的 v2.4.0 开发库无需执行新脚本。

### v2.4.0 · 巡检证据与人工复核时间线

2026-12-17 · [接口与操作](docs/inspection-evidence-v2.4.md) · [验收记录](docs/quality-v2.4.0.md) · [源码快照](https://github.com/GypsophilaOwO/Food-Surveillance/tree/eb61abafef7f5d287b638dd8dbc152bebc69e77c)

- **新增**　保留建档时的输入、模型版本、策略和历次人工判断。核对供餐凭据后，可从现场巡检追到锅次、实际投料和事件处置。
- **修复**　同一操作重复提交时返回首次回执，旧版本提交返回冲突，避免覆盖他人结论。
- **升级**　[增加复核回执表](src/main/resources/db/upgrade_v2_4_0.sql)。新版终审接口要求操作号和复核版本。

### v2.3.1 · 数据审计与巡检模型复评

2026-12-17 · [验收记录](docs/quality-v2.3.1.md) · [源码快照](https://github.com/GypsophilaOwO/Food-Surveillance/tree/6349809f89c9cfa4a13a0c27e9d6ee1d7a5a7df0)

- **数据**　[审计 380,099 条清洗记录](docs/data-audit-v2.3.1.md)，[抽样筛选国内外公开来源](docs/public-sources-v2.3.1/README.md)，区分食品规则标签、公开巡检结果和模拟业务数据。
- **评测**　完成[未见主体复评](docs/inspection-eval-v2.3.1/README.md)、[清洗修复对照](docs/inspection-repair-v2.3.1/README.md)和[新旧模型兼容实验](docs/inspection-compat-v2.3.1/README.md)。兼容方案用于离线比较，保留原应用权重。
- **修复**　现场描述缺失时提示核查，食品模型对旧标签中的花生与树坚果歧义增加复核提示。

### v2.3.0 · 食品安全事件处置与召回

2026-12-17 · [演练与接口](docs/incidents-v2.3.md) · [验收记录](docs/quality-v2.3.0.md)

- **新增**　按批次预览影响范围，区分已确认和待核实的锅次。支持人工立案、暂停派发、门店清点、补证、复核结案和解除限制。
- **权限**　门店仅处理本店任务。消费者只能看到与相应餐次关联并经审核发布的公告。
- **升级**　[新增事件、任务与公告等 9 张表](src/main/resources/db/upgrade_v2_3_0.sql)，保留已有库存与手动暂停状态。

### v2.2.1 · 独立部署与业务稳定性

2026-12-17 · [审查与回归](docs/quality-v2.2.1.md)

- **修复**　同一验收单的相同退货凭证只扣减一次。修改供餐时间时保留投料并重新核对批次。旧请求不再干扰新登录会话。
- **改进**　OCR 任务在后台串行使用识别器。启动和停止操作互斥，离线包核对镜像清单，服务自检覆盖数据库和 Redis。

### v2.2.0 · 独立部署

2026-12-16 · [首次部署验收](docs/acceptance-v2.2.0.md) · [部署手册](docs/deployment.md)

- **新增**　Docker Compose 独立环境、Windows 一键启动与停止、基础规则版及带推理服务的完整版，支持打包后在本机离线演示。

### v2.1.0 · 原料批次与供餐追溯

2026-12-16 · [操作指南](docs/trace-v2.1.md) · [源码快照](https://github.com/GypsophilaOwO/Food-Surveillance/tree/3f06bebfd5cbc4efb96985d64972933111961b83)

- **新增**　登记供应商、验收、调拨、退货和投料。支持 CSV 验收、按批次查去向、按锅次查原料及消费者按餐次查询。
- **数据**　分开存放正式账本和模拟账本，增加[分业态离线评测](dl_service/evaluate_inspection_facilities.py)。
- **升级**　[新增 7 张追溯表](src/main/resources/db/upgrade_v2_1_0.sql)。演练数据按需单独导入。

### v2.0.2 · 巡检与检测稳定性

- **修复**　巡检文本按分句处理，OCR 区分配料、共线声明和否定声明。切换分区后丢弃旧检测结果，拖动温度和时长时保留当前报告。
- **改进**　区分原始预测和工单实际等级，按实际扣分记录核对回补。默认统计排除演示巡检。
- **升级**　[新增请求回执、扣分与报告快照、复核历史](src/main/resources/db/upgrade_v2_0_2.sql)。旧工单缺失的扣分依据保留为空。

### v2.0.1 · 系统可靠性

- **改进**　巡检建档记录请求键、输入摘要、来源和证据，增加重复请求检查。扩展个人预警中的过敏原记录容量。
- **升级**　依次执行[预警字段迁移](src/main/resources/db/upgrade_v2_0_1.sql)和[巡检表迁移](src/main/resources/db/upgrade_inspection_v201.sql)。

### v2.0.0 · 双域检测与模型包

2026-12-11 · [源码标签](https://github.com/GypsophilaOwO/Food-Surveillance/tree/v2.0.0) · [模型与数据下载](https://github.com/GypsophilaOwO/Food-Surveillance/releases/tag/v2.0.0)

- **功能**　支持中餐与进口包装食品检测、个人健康预警、菜品成分查询、现场巡检和风控策略。支持 OCR 配料识别和 CSV 批量导菜。
- **交付**　模型与数据包独立发布，历史成绩和适用范围见[评测说明](docs/evaluation.md)。

更早的开发过程可查阅 [Git 提交记录](https://github.com/GypsophilaOwO/Food-Surveillance/commits/v2.0.0/)。
