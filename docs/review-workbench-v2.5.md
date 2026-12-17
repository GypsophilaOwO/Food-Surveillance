# v2.5.0 第一阶段 · 复核工作台

2026-12-18 · [版本计划](roadmap-v2.5.md) · [建档依据、版本和重试](inspection-evidence-v2.4.md)

开发源码已通过本阶段验收。稳定版安装包、应用版本号和数据库结构仍沿用 v2.4.1。请按 [README 的启动服务说明](../README.md#启动服务)同时运行更新后的 Java 后端与前端，在复核工作台标题旁确认「v2.5.0 预览」。直接打开原先归档的 Windows 包仍会看到旧界面。

## 用一张工单说明三种等级

1. 在隔离演练环境以监管员身份进入「档口巡检与隐患台账 → AI 存疑复核台」。新环境的 2,400 条预置巡检不进入复核队列。可用「发起抽检并建档」新建一张待人工核验的工单。普通低风险结果可能不进入队列。
2. 选「待人工核验 · 未扣分」，检查「证据详情」中的建档原判、触发原因和工单现状。只有监管员可以终审。本店工作人员能看本店证据，消费者无法打开内部证据。
3. 在本次隔离测试中，一张工单建档时为「低度关注」。第一次人工调为「安全正常」，界面按等级差推导出「原判偏高」。填写依据并同步后，工单状态转为「已复核豁免」。
4. 第二次选择「中度隐患」，取消同步并补录意见。时间线保留两次操作。建档原判仍为「低度关注」，最近人工等级为「中度隐患」，工单当前等级仍为「安全正常」。与原判的比较始终使用建档时的等级。
5. 如果保存后收不到响应，在同一个弹窗里原样重试。系统会锁定输入并保留原操作号。若收到版本冲突，请刷新后重新核对。关闭弹窗或重载页面后，先查时间线再决定是否发起新的复核。

以上等级是用于检验流程的演练设定，不能用来评价菜品的实际安全性或模型准确率。

## 演示时只共享脱敏文件

| 入口 | 展示范围 |
| --- | --- |
| 隐患排查台账 → 脱敏展示 | 当前页的来源类别、等级及状态 |
| AI 存疑复核台 → 本页脱敏展示 | 当前页的原判、最近结论、人工等级和工单状态 |
| 证据详情 → 脱敏时间线 | 单张工单的等级对照、各次结论、是否同步及状态变化。仅有旧版反馈时说明历史缺失 |

点击展示按钮可打开独立标签页，按 Ctrl + P 保存 PDF。下载图标可保存离线 HTML。文件只写入预先定义的译名、计数与展示序号，未知值显示为「未记录」或「待核实」。不包含登录信息、业务编号、姓名、门店、菜品、精确时间、健康资料、复核备注、现场描述、模型明细或追溯批号。文件没有脚本和外部资源，生成后不会同步更新。

原工作台、证据弹窗和常规「导出巡检报告 (PDF)」仍含业务信息。对外展示请单独共享脱敏标签页或下载文件。浏览器打印时可关闭页眉和页脚，避免显示本地文件路径。

## 为什么统计卡和列表总数有时不同

- 同一权限、分区、档口与关键词决定统计范围。商家所属档口取自登录身份。未绑定档口时队列为空。切换分区清空档口、关键词和页码，保留状态。小屏幕可展开「筛选」。
- 「尚未复核」按有无人工反馈判断。「待人工核验」按工单状态判断。高风险或低置信度工单也可能尚未复核，这两个数不能相加。
- 选中状态时，列表与总条数只看匹配工单。卡片保留同一范围内各状态的数量，可直接换选。每单只计最新一次人工反馈，完整历史在时间线中。
- 模型与人工复核一致率 = 有可核验模型依据且人工确认原判的工单数 ÷ 有可核验模型依据的已复核工单数。分母为零显示「暂无可比样本」。规则兜底、依据不足和待核验记录不进入分母。人工选单存在选择偏差，这个比例不能替代独立样本准确率或最高风险召回率。

## 工程入口

| 位置 | 职责 |
| --- | --- |
| [ReviewWorkbench](../frontend/src/pages/inspection/ReviewWorkbench.tsx) · [筛选](../frontend/src/pages/inspection/reviewFilters.ts) · [请求](../frontend/src/pages/inspection/useReviewQueue.ts) | 控制筛选和分页，丢弃迟到响应。账号、角色或所属档口变化时重建巡检工作区 |
| [统计卡](../frontend/src/pages/inspection/ReviewSummary.tsx) · [工单列表](../frontend/src/pages/inspection/ReviewQueue.tsx) | 呈现服务端统计、状态快捷入口、桌面表格和手机卡片 |
| [证据摘要](../frontend/src/pages/inspection/EvidenceSummary.tsx) · [终审表单](../frontend/src/pages/inspection/ReviewDecisionDialog.tsx) · [判断逻辑](../frontend/src/pages/inspection/reviewModel.ts) | 区分原判、最近意见和实际状态。原始等级无效、证据不完整或版本冲突时禁用定案 |
| [脱敏文档](../frontend/src/pages/inspection/redactedReport.ts) · [展示和下载](../frontend/src/pages/inspection/ReportActions.tsx) | 由许可字段重新构建静态文档，独立于内部页面 |
| [服务层](../src/main/java/com/campus/foodsurveillance/service/impl/AiGovernanceServiceImpl.java) · [查询](../src/main/resources/mapper/AiReviewFeedbackMapper.xml) | 两种队列共用访问范围和排序。分页统计与明细在同一只读事务中读取，按统计结果校正越界页码，省去分页插件重复计数 |

原有接口路径和操作号协议保持兼容。`GET /api/ai-governance/review-queue-page` 在 `data` 中新增 `summary`，保留 `records`、`total`、`page`、`size` 和 `pages`。`summary.scopeTotal` 是所有状态的总数，`summary.reviewRequiredCount` 是待人工核验数。旧后端缺少 `summary` 时前端提示缺少统计，不使用全站数据填充。见 [Postman 13.6](../postman/FoodSurveillance_API_Postman_Collection.json)。

## 本机验收记录

全部写入使用临时 MySQL 或独立 Compose 数据卷。浏览器测试的业务记录为隔离演练数据，模型联调使用已有权重。本阶段未重新训练模型、更新排序策略或接入商家数据。

| 检查 | 实测结果 |
| --- | --- |
| 前端 | 12 项 Node 测试、类型检查、Vite 生产构建及静态检查通过。覆盖 16 种原判与人工等级组合、空版本、旧反馈和脱敏输出 |
| 后端 | Java 166 项通过，无失败、错误或跳过，其中巡检 37 项。JAR 构建通过。导入与迁移测试 5 项通过，其中一项启动上述 Java 测试 |
| 数据与推理 | 数据审计、样本解析、离线评测和版本检查 58 项，运行时 6 项，科学模块 6 组及 FastAPI 与 PyTorch 推理测试通过 |
| Chrome | 两轮均通过。第一轮使用规则，第二轮先用真实模型建档再停止推理。检查误报改判、仅记意见、写入成功后丢失响应、原样重试与首次回执一致、另一标签旧版本收到 409、跨角色清除旧证据、分区切换、390 像素宽度和三种报告的 HTML 与 PDF 输出 |
| Docker | 用独立镜像标签、项目名与空卷启动五个服务。打包界面可访问新工作台。真实模型建档一单后，停止推理服务，浏览器成功完成终审。整组重启后再次比对，原判和建档依据未变，复核历史仍为一条，模型可比工单一单，待人工核验零单 |

针对翻页后建档的回归，测试只在首个台账响应中模拟多页总数。切到第二页、进入复核台、建档、刷新与读取证据均经过实际页面和隔离服务。统计与分页本身还通过了 [MySQL 实例测试](../src/test/java/com/campus/foodsurveillance/InspectionDatabaseTest.java)。完整浏览器用例见 [主流程](../frontend/tests/trace.browser.cjs) 和 [复核检查](../frontend/tests/review.browser.cjs)。

### 复现主要检查

准备 JDK 17、已缓存项目依赖的 Maven、MySQL 服务端及客户端、前端依赖、Python 依赖与本地模型包。浏览器联调还需 Chrome、bcrypt 和 Node 可加载的 Playwright。以下命令从项目根目录依次运行。按本机配置设置 MySQL 程序目录，测试会启动独立实例。

```powershell
$env:TEST_MYSQL_BIN = 'C:\Program Files\MySQL\MySQL Server 9.4\bin'
$env:TEST_JAVA_WORKFLOW = '1'
$env:TEST_LIVE_MODELS = '1'
python -m unittest scripts.test_demo_import
mvn -o -DskipTests package
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend test
$env:TEST_LIVE_MODELS = '0'
python -m scripts.test_trace_ui
$env:TEST_LIVE_MODELS = '1'
python -m scripts.test_trace_ui
```

浏览器测试每轮都会在 `target/trace-browser` 下生成工作台截图、报告 HTML 及 PDF。截图是内部操作画面。只将标注「脱敏展示」的文件用于对外演示。测试限于本机，不包含第二台物理机断网测试、商家试点或新模型效果验证。
