# 网站部署与启停

[项目首页](../README.md) · [工程与验收](engineering-v2.5.md) · [访问检查](field-check-v2.3.md)

## 使用平台

浏览器打开 [食安平台](https://web.gypsophilaowo.cn/food/)，进入「注册食安档案」，设置用户名和密码，再登录。手机和电脑使用同一地址。请用虚构资料体验，避免填写真实身份、病史、联系方式和经营记录。

| 身份 | 权限 |
| --- | --- |
| 个人 | 检测、点餐预警、维护本人档案、查看模拟追溯与事件 |
| 店家 | 个人功能和绑定门店的业务操作，例如验收、供餐、整改与回执 |
| 管理员 | 监管复核、事件处置、账号绑定、全局档案和策略管理 |

新注册账号默认为个人。管理员在「基础档案与风控策略 → 档口档案 → 管理店家账号」输入完整用户名，核对后选择门店。更换或解除绑定后，用户重新登录。店家不能自行选择权限或处理其他门店的任务。

## 账号与审计

管理员登录后进入「基础档案与风控策略 → [账号与审计](https://web.gypsophilaowo.cn/food/management?tab=site)」。公开注册的个人账号和已绑定的店家可停用、恢复或调整门店。停用保留业务记录。权限变更后，各设备从下一次认证请求起需重新登录。管理员账号受保护，内置示例账号不计入账号总数。

- 「查看记录」按被操作账号筛选。审计包含注册成功、应用验证的登录结果、主动退出和权限变更。未匹配的账号与触发登录锁定的请求不保存输入的用户名。网关拦截、表单校验失败、关闭浏览器和令牌自然过期不产生登录或退出事件。
- 近 5 分钟活跃按启用账号去重。登录和认证请求都会计入，活跃时间最多每 30 秒更新一次，退出后仍可能短时计入。概况在页面可见时每 30 秒更新，列表和记录可用「刷新全部」重查。统计按北京时间展示，首次记录前无历史数据。
- 就绪检查使用当前浏览器到网站的往返时间，有 Cloudflare 响应标记时才显示 Cloudflare。页面同时展示 MySQL 查询、Redis 连接、GPU 模型就绪情况和后端进程运行时长。整站失联时请在主机上检查隧道。

新装公网库随镜像初始化。已有公网库须在更新后端前备份 MySQL 并在独立实例试恢复，核对原表结构、行数和内容，再对该库执行 [upgrade_public_accounts.sql](../src/main/resources/db/upgrade_public_accounts.sql)。脚本只新增 `site_account_state` 和 `site_auth_event`，支持重复执行。核对原表和就绪检查，保留备份。不要将已有数据卷当空库初始化，也不要让旧后端绕过已生效的停用限制。普通开发库无需本脚本。

门店授权请求需要最新的 `accessVersion`。升级时同步切换前后端，出现版本冲突时刷新页面并重新查询账号。若无法访问 Redis，网站暂停核验会话并返回 503。退出时浏览器会先清除本机登录信息，若提示服务端未确认注销，请在网站恢复后核对账号状态。

## 主机日常操作

在已完成站点配置的 Windows 账户操作。主机需要联网、保持唤醒和登录，运行支持 NVIDIA GPU 的 Docker Desktop 与 Linux 容器。使用浏览器的其他人无需安装开发工具。

- 双击 [启动网站.cmd](../启动网站.cmd)。脚本启动 Docker，确认数据库、缓存、GPU 推理、后端与前端就绪，再连接 Cloudflare 并打开网页。首次构建需要下载镜像和依赖。平时启动复用镜像和数据卷。
- 双击 [停止网站.cmd](../停止网站.cmd)。先停隧道，再停本项目的容器。已有账号、上传和业务数据保留。关机、断网、退出 Docker 或电脑休眠期间无法访问。关闭浏览器不会停服。
- [打开食安平台.url](../打开食安平台.url)只在浏览器打开网址，不改变服务状态。

### 访客看到 1033

[Cloudflare 1033](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1033/) 表示 Cloudflare 找不到可用的隧道连接。主机上其余五项服务可以同时正常运行。请在主机检查 `fs-visitor` 下的 `tunnel-1`，访客无需安装 Docker。

- 如果已经停服或刚重启 Docker Desktop，请双击 [启动网站.cmd](../启动网站.cmd)。等待提示网站与隧道已就绪，再从其他设备打开 [公网入口](https://web.gypsophilaowo.cn/)。
- 启动时，应用和 GPU 检查通过后，脚本最多等待隧道就绪 60 秒。超时会给出提示，连接器继续在后台尝试。手动运行 [停止网站.cmd](../停止网站.cmd) 会取消连接。主机断网、休眠或关机时无法对外服务。
- 若连接器日志出现 `Could not lookup srv records`，检查主机网络、DNS 和出站 TCP 7844。连接器单独使用 `223.5.5.5` 和 `119.29.29.29` 查询 Cloudflare 的 SRV 记录，Docker 内部仍按服务名访问前端。若所在网络限制外部 DNS，请换用该网络允许且能解析 `_v2-origintunneld._tcp.argotunnel.com` 的解析器。修改 Compose 后重新运行启动脚本。

### 主机检查

```powershell
# 在项目根目录核对引擎和隧道状态
powershell.exe -NoProfile -File .\deploy\Manage.ps1 -Action Check

# 仅在更新源码后重新构建
.\启动网站.cmd -Rebuild -NoBrowser
```

## 主机迁移和恢复

站点使用独立的 Compose 项目 `fs-visitor`。此历史项目名用于保留卷，站点现已要求登录。项目不映射宿主端口。切勿指向个人开发库或把数据库、推理服务和容器管理接口暴露到公网。

本机配置位于 `%LOCALAPPDATA%\FoodSurveillance\tunnel`，不随源码分发。迁移前先停服，安全备份此目录、MySQL 数据库和上传卷并验证可恢复性。同一份站点数据只能使用匹配的配置。不要把凭据、数据库备份或完整日志提交到仓库。

| 文件 | 用途 |
| --- | --- |
| `public.env` | 独立随机生成的 `FS_DB_PASSWORD`、`FS_ROOT_PASSWORD`、`DL_INTERNAL_TOKEN` 和 `FS_JWT_SECRET`，每项至少 32 个随机字节，使用十六进制编码 |
| `site-admin.txt` | 首次启动生成的 admin 专用密码，只有维护者可使用。重启保留。公网库停用预置的其他示例账号 |
| `food.json` | 当前站点的隧道凭据，只读挂载给连接器 |
| `config.yml` | 对应的隧道 ID、凭据路径、健康检查和转发目标 |

新主机先按 [Cloudflare 本地管理隧道说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/)配置自己控制的主机名。入口仅匹配 `web.gypsophilaowo.cn`，目标 `http://frontend:80`，其余返回 404。容器内凭据路径为 `/etc/cloudflared/food.json`，就绪探针使用 `127.0.0.1:20241`。根路径临时跳转至 `/food/`，可为其他项目保留路径。个人主页和 www 单独托管。使用不同域名需同步修改代理、允许来源、启动链接和检查脚本。

## 排查

1. 启动失败先查看 Docker Desktop 中该项目各服务的状态。检查 [GPU 支持](https://docs.docker.com/desktop/features/gpu/)、[Compose 设备配置](https://docs.docker.com/compose/how-tos/gpu-support/)和[模型文件要求](development.md#环境与模型)。推理镜像使用 Linux x86-64 版 PyTorch，需要 CUDA。未检测到 GPU 时不会自动改用 CPU 模型。
2. 站点已启动但外网打不开时，检查连接器、DNS 和访问端网络。可用安装了 requests 的 Python 运行 `python -m scripts.check_deployment`，再加 `--direct` 比较忽略系统代理的结果。该检查只读，不提交账号或密码。
3. 登录后显示权限变化时请重新登录。若只能看到个人功能，先让管理员核对绑定信息。公网账号与开发环境的账号相互独立。禁止将管理密码放进前端或聊天记录。
4. 恢复服务时保留原有配置和数据卷。不要用删除卷、重置数据库或重建默认账号的方式排错。
