<p align="center">
  <img src="frontend/public/favicon.svg" width="76" height="76" alt="">
</p>

<h1 align="center">FoodSurveillance</h1>

<p align="center"><strong>食安智能溯源与 AI 预警平台</strong></p>

<p align="center">
  <a href="https://web.gypsophilaowo.cn/food/">在线平台</a> ·
  <a href="https://gypsophilaowo.cn/">个人作品集</a> ·
  <a href="docs/README.md">项目文档</a> ·
  <a href="CHANGELOG.md"><strong>更新日志</strong></a>
</p>

**一批原料出了问题，哪些餐次用过它？** FoodSurveillance 将进货验收、实际投料和供餐记录关联起来。巡检出现预警后，监管员可以核对建档依据、查看历次人工复核，再决定是否立案、派发任务和跟进召回。

适用于社会餐厅、外卖快餐、社区助餐、企业团餐、中央厨房、商超及校园食堂。网站由项目维护者的电脑提供服务，开放时间取决于主机和网络。

**[稳定版 v2.7.0 · 中文包装识别](https://github.com/GypsophilaOwO/Food-Surveillance/releases/tag/v2.7.0)**　[拍照试用](docs/package-check.md) · [版本说明](docs/release-v2.7.0.md) · [实测与限制](docs/quality-v2.7.0.md)

**包装背面的小字在哪里？** 登录后打开「发现 → 扫条码 · 查配料」，直接拍包装背面，点编号放大配料表、营养表和疑似致敏提示。画面过暗、模糊或反光时，按提示补拍。请核对完整标签，照片上没有标记也可能有遗漏。

[从 v2.6.1 升级](docs/deployment.md#v270-包装识别)　·　[系统架构](docs/engineering-v2.5.md)　·　[高风险复核评测](docs/review-feedback-v2.6/README.md)

**“回收后交给废油处理单位”和“回收后加入新锅继续供餐”有什么区别？** 中文巡检复核会标出去向、否定表述和整改范围，保留模型初评和人工核查。查看[语境对照和剩余误判](docs/chinese-inspection-v2.6.1-phase5.md)。

## 在线使用

打开 [食安平台](https://web.gypsophilaowo.cn/food/)，选择「注册食安档案」。只需填写用户名和密码。注册成功后，请将弹窗中的个人恢复码保存到密码管理器，点击「已保存，返回登录」，再用刚设置的密码登录。电脑和手机使用同一网址。AI 推理在服务器的 GPU 上运行。

个人账号可以使用菜品检测、个人预警和模拟追溯。店家须由管理员绑定门店，公网管理权限仅限站主，登录需[已绑定的通行密钥](docs/deployment.md#站主登录与升级)。请使用虚构的体验资料，避免上传真实健康信息、证照和商业数据。已有演练记录不代表真实门店情况。

**个人恢复码只显示一次。** 错过弹窗或已有账号还没领过码，可以登录后点右上角头像 →「密码与恢复码」→「个人恢复码」，验证当前密码后重新生成。忘记密码时，点[登录页](https://web.gypsophilaowo.cn/food/login)的「忘记密码？」。没有恢复码时，请联系站主[核实身份后协助找回](docs/deployment.md#个人和店家密码)。请勿提供密码或把恢复码发给他人。

站点维护和启停见[部署手册](docs/deployment.md)。开发环境与公网账号、数据库相互独立。

## 登录后从哪里开始

当前主分支和在线平台按账号角色显示首页。用新注册的个人账号，可以先搜「番茄炒鸡蛋」，打开食品卡片查看配料、营养和过敏原，再按餐次查原料。

| 角色 | 首页 | 可以做什么 |
| --- | --- | --- |
| 消费者、教职工 | 食品发现 | 搜索食品、[拍条码查商品并核对实物配料](docs/package-check.md)、查看家庭点餐提示、[按餐次查原料](docs/trace-v2.1.md) |
| 餐饮经营者 | 本店经营看板 | 核对在售菜品、处理本店整改、[追溯供餐与投料](docs/incidents-v2.3.md) |
| 管理员 | 食品安全监管中心 | 全屏查看全站风险和整改进度，打开巡检台账或[复核工作台](docs/review-workbench-v2.5.md) |

手机上可通过底部导航切换食品库、饮食档案和智能检测。「更多」里保留巡检、追溯等入口。管理员可以在大屏切换正式和模拟巡检，模拟记录不计入正式台账。

## 技术与验证

- **应用**　React、TypeScript、Java 17、Spring Boot 4、MyBatis-Plus、MySQL、Redis。[功能与代码入口](docs/README.md#功能与代码入口) · [本地开发与测试](docs/development.md)
- **推理**　FastAPI、PyTorch、XGBoost、RapidOCR。模型不可用时使用规则提示，待人工核验的工单暂不扣分。[巡检证据与复核](docs/inspection-evidence-v2.4.md)
- **数据**　公开巡检记录用于事后分级评测，预置业务数据用于流程演练。尚未在真实门店验证预警效果。[数据来源](docs/data-provenance-v2.4.md) · [模型评测](docs/evaluation.md)
