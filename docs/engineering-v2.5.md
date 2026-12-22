# v2.5 工程交付

v2.5.3 的[回归记录](quality-v2.5.3.md)覆盖 Spring Boot 4、Redis 缓存兼容、独立数据库、真实推理及浏览器流程。开发、持续集成和部署统一使用 Java 17。

v2.5.2 的[设备绑定验收](quality-v2.5.2.md)覆盖通行密钥、敏感操作确认及本机恢复。当前公网库共 44 张表，保留 [v2.5.1](quality-v2.5.1.md) 的操作留痕、回退和备份。下文保留 v2.5.0 的工程基线。

[项目首页](../README.md) · [部署手册](deployment.md) · [模型说明](model-card-v2.5.md) · [访问检查](field-check-v2.3.md)

**v2.5.0** 使用统一的在线账号入口。沿用 v2.4.1 的训练权重和人工核验规则，公网库增加两张[账号与审计表](deployment.md#账号与审计)。应用由一台 Windows 主机运行，主机可用性和上行网络直接影响访问。正式版结果见 [v2.5.0 验收](quality-v2.5.0.md)。

## 请求路径

```mermaid
flowchart TB
    Browser["电脑或手机"] -->|"HTTPS /food/"| Edge["Cloudflare"]
    Tunnel["cloudflared"] -->|"主机出站连接"| Edge
    Tunnel --> Front["Nginx 和 React"]
    Front -->|"/food/api/ 转发为 /api/"| Java["Spring Boot"]
    subgraph Private["Docker 内部网络"]
        Java --> DB[("独立 MySQL")]
        Java --> Cache[("Redis")]
        Java --> Py["FastAPI 推理服务"]
        Py --> Models["CUDA 模型、XGBoost 与 OCR"]
    end
    Java --> Storage[("上传卷")]
```

`web.gypsophilaowo.cn` 的根路径暂时跳到 `/food/`。Nginx 仅把项目路径下的 API 转发给后端。前端静态资源由内容哈希标记，HTML 和 API 响应不缓存。个人站、GitHub Pages、开发库和本机代理独立于这条访问路径。

## 身份和业务边界

- [入口与登录](../frontend/src/context/AuthProvider.tsx)使用账号和 JWT。公开实例仅放行登录注册、就绪检查和登录页所需的概览信息。管理员使用主机独立凭据，预置示例账号不可用于公网登录。
- [门店授权](../src/main/java/com/campus/foodsurveillance/controller/MerchantAccessController.java)按注册用户名核对账号，设置或解除单店绑定。提交时锁定账号并比对上一次绑定和权限版本。并发操作以冲突返回，禁止自选管理员权限。
- [账号检查](../src/main/java/com/campus/foodsurveillance/interceptor/PublicAccountInterceptor.java)在验证令牌后核对当前角色和门店。身份变更后旧凭证失效。普通账号只能对模拟追溯与事件发起只读查询，店家仍受门店范围约束。
- [模拟事件](../src/main/java/com/campus/foodsurveillance/config/PublicSiteCatalog.java)在独立库内初始化。预置业务记录来自演练，公开通报保留原文链接。用户自行填写的内容保存在网站的数据库，不能据此认定为真实经营记录。
- [图片处理](../src/main/java/com/campus/foodsurveillance/service/FileStorageService.java)区分即时配料识别与业务上传。前者不在平台相册留档，后者入卷，预览时需要身份凭据。体验站只适合非敏感的示例素材。

- [账号审计](../src/main/java/com/campus/foodsurveillance/service/SiteAccounts.java)与注册、权限变更在同一事务提交。登录与授权变更按账号加锁，权限版本递增，恢复账号或重新绑定原门店也不会恢复旧凭证。审计表仅记录事件类型、时间和关联标识。管理员接口按页查询，并从当前档案关联显示账号与门店名。

## 启停和异常

[启动脚本](../deploy/Manage.ps1)核对 GPU 和各模型状态，应用就绪后才启动隧道。停止时先关闭隧道，再停止网站的五项服务，保留持久卷。数据库、缓存、推理服务、前端和 API 都没有宿主端口映射。

[推理服务](../dl_service/app.py)在 CUDA 上加载中餐、进口食品、现场巡检的 PyTorch 模型。XGBoost、量化语义编码、OCR 及应用逻辑仍有 CPU 工作。运行中如服务中断，业务按原设计明确标注规则提示。规则分不计作模型置信度。管理员手动启用规则时单独提示。

## 验收记录

下表记录第四阶段候选版的检查结果。第五阶段重新运行的测试与范围见[正式版验收](quality-v2.5.0.md)。

| 范围 | 已检查内容 |
| --- | --- |
| 工程 | 174 项 Java 测试、5 项导入测试、9 项发布检查、前端静态检查、12 项前端测试与生产构建 |
| 隔离站点 | 注册、登录、登出、八个模块、390 和 1440 像素宽度、模拟批次、事件详情刷新 |
| 权限 | 管理员绑定和解除、店家本店操作、跨店拒绝、修改后旧令牌失效、登录后图片预览 |
| [账号与审计专项](../frontend/tests/site-admin.browser.cjs) | 个人与店家权限隔离、保护内置账号、停用和恢复、冲突请求、门店变更、主动退出、事件顺序和分页、列表加载失败与重试 |
| 推理 | 三个 PyTorch 模型参数位于 CUDA。中餐和进口食品请求均返回实际模型架构 |
| 公网 | 根路径跳转、登录和注册页面、GPU 就绪、两个历史样本看板、新管理页构建产物与匿名访问拒绝。检查脚本不传递账号和密码 |

公网检查使用 [HTTPS 验证脚本](../scripts/check_deployment.py)和[浏览器测试](../frontend/tests/public.browser.cjs)。创建账号和修改权限的测试只使用临时隔离库。主机本地的直连测试出现过超时，不能据此承诺跨地区的时延、连续可用性或真实商家试点效果。

账号和安全专项仅在一次性隔离站点运行。Compose 项目名为 `fs-qa252`，使用独立数据库、缓存与卷，不启动隧道。将前端仅映射到 `127.0.0.1:19252`，后端 `FOOD_PASSKEY_ORIGIN` 和允许来源设为 `http://localhost:19252`。测试进程设置 `FS_QA_PORT=19252`。在全新演示库按顺序用 Node 运行 `frontend/tests/` 下的 `public.browser.cjs`、`site-admin.browser.cjs`、`security.browser.cjs`、`passkey.browser.cjs` 和 `owner-binding.browser.cjs`。后面四项会使用临时认证器及专用于隔离环境的 `qa-permit.ps1`，修改隔离账号和记录。严禁复制公网配置或挂接公网卷。

### 弱网回归

浏览器收到 HTML 后即可绘制启动画面。等待 8 秒可手动重载。概览、知识库、公告、引擎状态和会话核验这五种查询遇到短暂网络错误时最多重试一次。登录、注册和推理请求均不自动重发。

安装 Chrome 和 Playwright 后，在项目根目录用 PowerShell 运行[弱网测试](../frontend/tests/public-network.browser.cjs)。测试拦截所有网页请求，使用本地构建和模拟响应，覆盖资源加载失败、切换账号和窄屏表单。

```powershell
$env:VITE_FOOD_PUBLIC = 'true'
npm.cmd --prefix frontend run build
node frontend/tests/public-network.browser.cjs
```
