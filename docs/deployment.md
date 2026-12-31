# 网站部署与启停

[项目首页](../README.md) · [工程与验收](engineering-v2.5.md) · [访问检查](field-check-v2.3.md)

从 v2.5.3 或 [v2.6.0](release-v2.6.0.md) 升级至 [v2.6.1](release-v2.6.1.md) 时沿用原有数据库和设备记录，无需重跑安全升级脚本。启动脚本会按当前目录的版本检查并构建镜像。维护前先确认所选版本并验证备份。推理服务入口为 `inspection_api:app`，先检查 GPU 与新复核路由，再切换后端和前端。

## 使用平台

浏览器打开 [食安平台](https://web.gypsophilaowo.cn/food/)，进入「注册食安档案」。用户名 3 至 50 个字符，密码至少 10 个字符且不超过 72 个 UTF-8 字节。手机号可留空。看到注册成功后用同一密码登录。连续 5 次失败请等待 5 分钟再试。手机和电脑使用同一地址。请用虚构资料体验，避免填写真实身份、病史、联系方式和经营记录。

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

管理员在「变更与恢复」核对操作类型、操作人、对象、时间和可用的变更前后字段。岗位可恢复，门店状态、菜品状态及配方可撤销最近一次相应变更。记录已被修改时需刷新核对。站主可将账号强制下线，包括自己的会话。站内提醒覆盖站主登录失败、通行密钥验证或操作确认失败、登录锁定与停用账号登录尝试。标为已读会保留审计记录。

门店授权请求需要最新的 `accessVersion`。升级时同步切换前后端，出现版本冲突时刷新页面并重新查询账号。若无法访问 Redis，网站暂停核验会话并返回 503。退出时浏览器会先清除本机登录信息，若提示服务端未确认注销，请在网站恢复后核对账号状态。

## 站主登录与升级

公网只有一个站主账号。个人和店家继续使用原账号和密码，注册或绑定门店都不会获得站主权限。所有角色仅能访问本人的健康档案和个性化预警。

### 第一次绑定与登录

本机站主工具与公网网站分开安装。工具、授权文件和源码保存在站主的私人目录，不随项目仓库或容器分发。维护者须自行保管工具并独占站点主机、Windows 账户及 Docker 的管理权限。

1. 启动网站，在配置站点的 Windows 账户中从开始菜单打开「FoodSurveillance 站主设备」。也可在 `%LOCALAPPDATA%\FoodSurveillance\Owner` 内双击 `站主设备.cmd`。选「添加设备」，在系统窗口完成 Windows Hello。取消、失败或超时均无法发码，验证成功后保留工具窗口。
2. 点「打开网站登录页」，核对地址为 [本站登录页](https://web.gypsophilaowo.cn/food/login)。使用新版 Edge 或 Chrome，输入 `admin`，点「首次绑定或恢复设备」。
3. 在工具内点「复制一次性授权码」，在 45 秒内粘贴到本站，点「保存通行密钥」。选择仅保存在此 Windows 设备的凭据，或支持 PIN 和可发现凭据的 FIDO2 硬件安全密钥。授权码可以批准新凭据，勿分享、截图或保存到密码管理器。工具只在剪贴板内容未被替换时尝试清理本次复制。
4. 保持工具和原浏览器标签页开启。看到「2 / 2　确认网站绑定」后，在倒计时结束前点「确认绑定并登录」，用刚保存的密钥再次验证。进入工作台后再关工具。若取消了第二次系统验证，可在时间内点同一按钮重试。若网页提示无法确认提交结果，请先尝试正常登录。
5. 再次登录时，输入 `admin`，选择「使用通行密钥登录」。新登录替换旧会话。高风险操作需要再次验证。旧站主密码和动态码均已停用，旧版初始化文件不再挂载或读取。

关闭工具窗口会尝试撤销本次未完成的绑定。若程序意外退出或数据库断开，原授权仍可能有效。授权码仅限一次绑定，5 分钟内须完成验证。每次浏览器验证请求有效期为 2 分钟。超时或退出绑定流程后，重新绑定须从主机获取新授权码。生成新码会撤销前一个授权。若浏览器只提供同步凭据，请换用不支持同步的硬件安全密钥。验证绑定的是已登记的认证器，硬件密钥可随身携带到其他电脑使用。服务端不验证电脑序列号。

### 备用与丢失恢复

- 备用密钥也用「添加设备」。建议另存一把硬件安全密钥，并先测试它能独立登录。
- 设备丢失时，在同一主机的工具中选「丢失设备后恢复」，确认后用新设备完成上面的两次验证。只有新设备验证成功才会替换全部旧密钥并撤销旧会话。中途取消会保留原有设备。恢复后重新添加备用密钥。
- 添加和恢复均需要本次 Windows Hello 验证。工具通过本机 Docker 写入一次性授权摘要。网站没有发码接口。持有主机管理权或 Docker 控制权的人能够修改数据库，必须保护这两项权限。数据库备份不含设备私钥。恢复旧备份时须在开放访问前核对旧设备、撤销待绑定授权和会话，避免已撤销的设备重新生效。

### 升级已有公网库

新站点随镜像初始化。开发库无需添加公网表。旧站点保留原数据卷。早于 v2.5.1 的站点先备份并试恢复，按[数据库升级顺序](development.md#数据库升级与新装)补齐公网账号和安全表。v2.5.1 可直接执行以下步骤。

在升级前确认受保护账户下的独立站主工具、.NET 10 Desktop Runtime 和 Windows Hello 可用。请通过受保护的本机安装备份恢复工具，不要使用来源不明的脚本。在站点主机项目根目录使用 Windows PowerShell 5.1。准备本地 `mysql:8.4` 镜像和验收过的同版本站点镜像，启动原站点并安排维护时间。逐条运行，失败时停止并检查。

```powershell
powershell.exe -NoProfile -File .\deploy\Upgrade-Security.ps1
powershell.exe -NoProfile -File .\deploy\Manage.ps1 -Action Start -NoBrowser
powershell.exe -NoProfile -File .\deploy\Manage.ps1 -Action Check
& "$env:ProgramFiles\dotnet\dotnet.exe" "$env:LOCALAPPDATA\FoodSurveillance\Owner\OwnerDevice.dll" --check
```

[升级脚本](../deploy/Upgrade-Security.ps1)先制作加密备份，在无网络的独立 MySQL 中解密恢复并比对，再核对唯一站主及原有表，执行[两张设备表的建表语句](../src/main/resources/db/upgrade_public_passkeys.sql)。建表自动提交，可重复执行。首次启用后旧站主会话失效，须由站主本人完成首次绑定。检查命令不签发授权码。确认已有备份任务正常，新主机按下节启用。不要降级到旧认证方式。

### 加密备份和恢复核对

[任务安装脚本](../deploy/Enable-Backup.ps1)将备份脚本和 Docker 路径检查复制到仅允许当前用户和系统访问的个人目录。定时任务从该目录执行。维护者更新备份逻辑后应先核验项目来源，再重新运行安装脚本。任务以当前登录用户运行，注册时立即检查，之后每小时检查一次。数据库运行且最近 24 小时无成功自动备份时才执行。保留最近 14 份成功的自动备份，手工备份不会自动删除。停机或退出 Windows 的时间段不保证有备份。通过任务计划程序核对 `FoodSurveillance-Backup` 的结果和最新文件时间。

[备份脚本](../deploy/Backup.ps1)在 `%LOCALAPPDATA%\FoodSurveillance\backups\fs-visitor` 写入由 Windows DPAPI 当前用户保护的数据库备份。每次先解密，再导入无网络的临时 MySQL，核对表名、行数和按主键导出的行摘要。校验时只对追溯用量和审计分数的 JSON 数值去掉小数末尾多余的零。原始备份不变。用下列方式手动生成或复验，均不会把旧数据覆盖回站点。

```powershell
powershell.exe -NoProfile -File "$env:LOCALAPPDATA\FoodSurveillance\Owner\Backup.ps1"
powershell.exe -NoProfile -File "$env:LOCALAPPDATA\FoodSurveillance\Owner\Backup.ps1" -VerifyFile "<同一备份目录中的文件绝对路径>"
```

该备份仅覆盖本站 MySQL。当前 Windows 账户的解密能力、主机配置、上传卷和站主设备需要另外保护。Redis、凭据与上传文件不随数据库一起恢复。若要更换主机，先在原账户下验证可解密，并安排独立的安全迁移。实际回迁应先停止公网写入、另存当前库、在新卷完成验证并撤销旧会话，再决定是否切换。

## 中文巡检复核

网站启动脚本在本机查找 `%LOCALAPPDATA%\FoodSurveillance\review-v2.6.1`。仅在此目录存在时追加 [中文复核配置](../deploy/chinese-review.yml)，逐个只读挂载以下模型文件。未配置目录的部署使用原有巡检流程，无需创建空目录。

- `native.npz` 与 `boundary.npz` 来自同一次验收的配对权重，摘要固定在复核配置中。
- `config.json` 与 `pytorch_model.bin` 来自同一版 MiniLM 编码器。镜像已有 `tokenizer.json`，三项均须符合[编码器摘要](../dl_service/cn-encoder.sha256)。

更换文件前停止站点。目录存在但文件不完整、摘要不符或 GPU 试算失败时，推理服务不会就绪。恢复已核对的四份文件后再启动。需要暂时关闭中文增强时，停止站点，把整个专用目录另存为不同名称，再启动。不要移走站主工具、隧道配置和数据库卷。

本次升级未增加数据库表。管理脚本按版本检查镜像，主机上的模型、备份和研究回放不随源码包发布。回退程序时使用此前验收的源码与匹配镜像，保留现有数据卷。

## 主机日常操作

在已完成站点配置的 Windows 账户操作。主机需要联网、保持唤醒和登录，运行支持 NVIDIA GPU 的 Docker Desktop 与 Linux 容器。使用浏览器的其他人无需安装开发工具。

- 双击 [启动网站.cmd](../启动网站.cmd)。脚本启动 Docker，确认数据库、缓存、商品查询网关、GPU 推理、后端与前端就绪，再连接 Cloudflare 并打开网页。首次构建需要下载镜像和依赖。平时启动复用镜像和数据卷。
- 独立的 `catalog` 容器只向 Open Food Facts 查询有效条码，使用 HTTPS 和应用标识，不映射主机端口。外部商品库不可用时仍能[核对实物配料表](package-check.md)。从相同版本号的旧构建更新源码时，运行 `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\deploy\Manage.ps1 -Action Start -Rebuild` 重建镜像。
- 双击 [停止网站.cmd](../停止网站.cmd)。先停隧道，再停本项目的容器。已有账号、上传和业务数据保留。关机、断网、退出 Docker 或电脑休眠期间无法访问。关闭浏览器不会停服。
- [打开食安平台.url](../打开食安平台.url)只在浏览器打开网址，不改变服务状态。

### 访客看到 1033

[Cloudflare 1033](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1033/) 表示 Cloudflare 找不到可用的隧道连接。主机上其余六项服务可以同时正常运行。请在主机检查 `fs-visitor` 下的 `tunnel-1`，访客无需安装 Docker。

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
| `food.json` | 当前站点的隧道凭据，只读挂载给连接器 |
| `config.yml` | 对应的隧道 ID、凭据路径、健康检查和转发目标 |

新主机先按 [Cloudflare 本地管理隧道说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/)配置自己控制的主机名。入口仅匹配 `web.gypsophilaowo.cn`，目标 `http://frontend:80`，其余返回 404。容器内凭据路径为 `/etc/cloudflared/food.json`，就绪探针使用 `127.0.0.1:20241`。根路径临时跳转至 `/food/`，可为其他项目保留路径。个人主页和 www 单独托管。使用不同域名需同步修改代理、允许来源、启动链接和检查脚本。

## 排查

1. 启动失败先查看 Docker Desktop 中该项目各服务的状态。检查 [GPU 支持](https://docs.docker.com/desktop/features/gpu/)、[Compose 设备配置](https://docs.docker.com/compose/how-tos/gpu-support/)和[模型文件要求](development.md#环境与模型)。推理镜像使用 Linux x86-64 版 PyTorch，需要 CUDA。未检测到 GPU 时不会自动改用 CPU 模型。
2. 站点已启动但外网打不开时，检查连接器、DNS 和访问端网络。可用安装了 requests 的 Python 运行 `python -m scripts.check_deployment`，再加 `--direct` 比较忽略系统代理的结果。该检查只读，不提交账号或密码。
3. 登录后显示权限变化时请重新登录。若只能看到个人功能，先让管理员核对绑定信息。公网账号与开发环境的账号相互独立。禁止将设备授权码放进前端或聊天记录。
4. 恢复服务时保留原有配置和数据卷。不要用删除卷、重置数据库或重建默认账号的方式排错。
