<p align="center">
  <img src="frontend/public/favicon.svg" width="76" height="76" alt="">
</p>

<h1 align="center">FoodSurveillance</h1>

<p align="center"><strong>食安智能溯源与 AI 预警平台</strong></p>

<p align="center">
  <a href="https://gypsophilaowo.cn/#projects">批次追溯演示</a> ·
  <a href="https://gypsophilaowo.cn/review.html">脱敏复核样例</a> ·
  <a href="docs/README.md">项目文档</a> ·
  <a href="CHANGELOG.md"><strong>更新日志</strong></a>
</p>

**一批原料出了问题，哪些餐次用过它？** FoodSurveillance 将进货验收、实际投料和供餐记录关联起来。巡检出现预警后，监管员可以核对建档依据、查看历次人工复核，再决定是否立案、派发任务和跟进召回。

适用于社会餐厅、外卖快餐、社区助餐、企业团餐、中央厨房、商超及校园食堂。上方两个链接可直接体验模拟案例，完整平台在本机运行。

**稳定版** [v2.4.1](https://github.com/GypsophilaOwO/Food-Surveillance/tree/b3b60ca3a84d2606d681efbf58ebbb8dc9b25012)　·　**当前源码** [v2.5.0 第二阶段 · 追溯与召回演练](docs/trace-rehearsal-v2.5.md)　·　[开发计划](docs/roadmap-v2.5.md)

## Windows 快速体验

1. 安装并启动 Docker Desktop，选择 Linux 容器。下载并解压源码，首次构建需要联网。
2. 在项目根目录双击 [Start.cmd](Start.cmd) 启动完整版。只体验追溯与处置流程时，可用 [Start-Core.cmd](Start-Core.cmd) 启动规则版。
3. 打开[本机平台](http://127.0.0.1:18080)，选择「食安监管员」，进入「原料批次与供餐追溯 → 模拟账本 → 查看鸡蛋混批示例」。
4. 用 [Stop.cmd](Stop.cmd) 停止服务并保留数据。离线打包、环境自检和手动启动见[部署手册](docs/deployment.md)。

> 演示数据与正式账本分开保存。演示账号仅供本机使用。已有开发库请先查阅[数据库升级与新装](docs/development.md#数据库升级与新装)。

## 五分钟看懂业务流程

| 角色 | 可以做什么 | 试一试 |
| --- | --- | --- |
| 个人消费者 | 识别包装配料，根据个人或家庭档案查看点餐提示 | [按餐次查原料](docs/trace-v2.1.md) |
| 餐饮经营者 | 登记原料批次、供餐和投料，处理本店整改任务 | [核对混批与缺失凭据](docs/incidents-v2.3.md) |
| 食品安全监管员 | 对照 AI 原判、人工意见与工单现状，核查影响范围并跟进结案 | [演示步骤](docs/demo-v2.4.1.md) |

## 技术与验证

- **应用**　React、TypeScript、Spring Boot、MyBatis-Plus、MySQL、Redis。[功能与代码入口](docs/README.md#功能与代码入口) · [本地开发与测试](docs/development.md)
- **推理**　FastAPI、PyTorch、XGBoost、RapidOCR。模型不可用时使用规则提示，待人工核验的工单暂不扣分。[巡检证据与复核](docs/inspection-evidence-v2.4.md)
- **数据**　公开巡检记录用于事后分级评测，预置业务数据用于流程演练。尚未在真实门店验证预警效果。[数据来源](docs/data-provenance-v2.4.md) · [模型评测](docs/evaluation.md) · [稳定版验收](docs/quality-v2.4.1.md)
