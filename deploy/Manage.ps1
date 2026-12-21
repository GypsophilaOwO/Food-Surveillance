[CmdletBinding()]
param(
    [ValidateSet('Start','Stop','Check')][string]$Action = 'Start',
    [switch]$NoBrowser,
    [switch]$Rebuild
)
$ErrorActionPreference = 'Stop'
$site = 'https://web.gypsophilaowo.cn/food/'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$env:FOOD_TUNNEL_DIR = Join-Path $env:LOCALAPPDATA 'FoodSurveillance\tunnel'
$settings = Join-Path $env:FOOD_TUNNEL_DIR 'public.env'
$adminFile = Join-Path $env:FOOD_TUNNEL_DIR 'site-admin.txt'
$stack = @('compose','--env-file',$settings,'-p','fs-visitor','-f','docker-compose.yml')
$lock = $null
$publishing = $false

function Invoke-SiteCompose {
    $arguments = $script:stack + $args
    & docker @arguments
    if ($LASTEXITCODE -ne 0) { throw '网站容器操作失败。请检查上方提示和 docs/deployment.md。' }
}

function Confirm-SiteTunnel([int]$WaitSeconds = 0) {
    $id = Invoke-SiteCompose --profile publish ps --all --quiet tunnel
    if (!$id) { throw '尚未创建公网隧道，请双击启动网站.cmd。' }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $warned = $false
    do {
        $status = docker inspect --format '{{.State.Status}}' $id
        if ($LASTEXITCODE -ne 0) { throw '无法读取隧道状态，请检查 Docker Desktop。' }
        if ($status -notin @('running','restarting','created')) {
            throw "公网隧道已停止（$status）。访客可能看到 1033，请双击启动网站.cmd。"
        }
        if ($status -eq 'running') {
            # The container may restart between inspection and the readiness probe.
            try {
                docker exec $id cloudflared tunnel --metrics 127.0.0.1:20241 ready *> $null
                if ($LASTEXITCODE -eq 0) { return }
            } catch { Write-Verbose '连接器尚未响应就绪探针。' }
        }
        if ($timer.Elapsed.TotalSeconds -ge $WaitSeconds) { break }
        if (!$warned -and $timer.Elapsed.TotalSeconds -ge 10) {
            Write-Warning '本机服务已就绪，正在等待 Cloudflare 连接。连接前访客可能看到 1033。'
            $warned = $true
        }
        Start-Sleep -Seconds 2
    } while ($true)
    throw 'Cloudflare 尚未连通，可能出现 1033。已保留后台重连，请检查网络、DNS 和出站 TCP 7844。要取消连接请双击停止网站.cmd。'
}

function Confirm-Engine {
    $body = Invoke-SiteCompose exec -T frontend wget -qO- http://127.0.0.1/food/api/ml-inspection/dl-health
    $state = ($body | ConvertFrom-Json).data
    if ($state.forceRuleFallback) {
        # Admin override may outlive a restart. Verify the actual accelerator independently.
        $raw = Invoke-SiteCompose exec -T dl-service python -c "import urllib.request as u; print(u.urlopen('http://127.0.0.1:8000/ready',timeout=5).read().decode())"
        $state = $raw | ConvertFrom-Json
        Write-Warning '管理员已手动启用规则模式，可在风控策略中恢复 AI 优先。'
    }
    if ($state.status -ne 'UP' -or !$state.cudaAvailable -or $state.device -notmatch '^cuda(:\d+)?$' -or
        !$state.cnFoodModelLoaded -or !$state.usFoodModelLoaded -or
        !$state.inspectionModelLoaded -or !$state.ocrLoaded) {
        throw 'GPU 或模型未就绪。请检查 NVIDIA 驱动、Docker GPU 支持、模型和规则开关。'
    }
    Write-Host ('服务端推理已就绪 · ' + $state.gpuName) -ForegroundColor Green
}

function Initialize-SitePassword {
    if (Test-Path -LiteralPath $script:adminFile -PathType Leaf) { return }
    $entropy = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($entropy) } finally { $random.Dispose() }
    $secret = [Convert]::ToBase64String($entropy).TrimEnd('=').Replace('/','_').Replace('+','-')
    # Create the file with the current operator's ACL before writing any bytes.
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = [Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    foreach ($sid in @($owner,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'))
    }
    $stream = [IO.FileStream]::new($script:adminFile, [IO.FileMode]::CreateNew,
        [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None, 4096,
        [IO.FileOptions]::None, $acl)
    try {
        $bytes = [Text.Encoding]::ASCII.GetBytes($secret)
        $stream.Write($bytes,0,$bytes.Length)
    } finally { $stream.Dispose() }
    Write-Host "管理员 admin 的专用密码仅保存在 $script:adminFile，请勿分享。"
}

try {
    Write-Host "FoodSurveillance v2.5.0  |  $site"
    foreach ($name in @('public.env','config.yml','food.json')) {
        if (!(Test-Path -LiteralPath (Join-Path $env:FOOD_TUNNEL_DIR $name) -PathType Leaf)) {
            throw "当前 Windows 账户缺少站点配置 $name。请切回配置网站的账户。其他用户直接访问 $site"
        }
    }
    $lock = [IO.File]::Open((Join-Path $env:FOOD_TUNNEL_DIR 'manage.lock'),'OpenOrCreate','Write','None')
    if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)) { throw '主机需要 Docker Desktop。' }
    $endpoint = docker context inspect --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -ne 0 -or $endpoint -notlike 'npipe:*' -or ($env:DOCKER_HOST -and $env:DOCKER_HOST -notlike 'npipe:*')) {
        throw '请切回本机 Docker Desktop 的 Linux 容器环境。'
    }
    if ($Action -eq 'Start') {
        docker desktop start --timeout 180
        if ($LASTEXITCODE -ne 0) { throw '请在本机打开 Docker Desktop 并检查 Linux 引擎。' }
    }
    $engine = docker info --format '{{.OSType}}'
    if ($LASTEXITCODE -ne 0 -or $engine -ne 'linux') { throw '本机 Docker Linux 引擎未运行。' }
    foreach ($key in @('FS_ROOT_PASSWORD','FS_DB_PASSWORD','FS_JWT_SECRET','DL_INTERNAL_TOKEN')) {
        [Environment]::SetEnvironmentVariable($key,$null,'Process')
    }
    if ($Action -eq 'Stop') {
        Invoke-SiteCompose --profile publish stop --timeout 10 tunnel
        Write-Host '公网连接已断开。'
        Invoke-SiteCompose stop --timeout 40
        Write-Host '已停止本站服务，账号、账本和上传数据保留。' -ForegroundColor Green
        return
    }

    if ($Action -eq 'Start') {
        Initialize-SitePassword
        if ((Get-Item -LiteralPath $adminFile).Length -lt 32) { throw '管理凭据不完整，暂不启动。' }
        Invoke-SiteCompose --profile publish config --quiet
        $images = Invoke-SiteCompose --profile publish config --images
        $needBuild = $Rebuild
        foreach ($image in $images) {
            docker image inspect $image --format '{{.Id}}' | Out-Null
            if ($LASTEXITCODE -ne 0) {
                if ($image -like 'foodsurveillance/*') { $needBuild = $true }
                else {
                    docker pull $image
                    if ($LASTEXITCODE -ne 0) { throw "下载镜像失败 $image" }
                }
            }
        }
        if ($needBuild) { Invoke-SiteCompose build }
        $publishing = $true
        $running = @(Invoke-SiteCompose --profile publish ps --status running --services)
        $changed = $false
        foreach ($service in @('frontend','backend','dl-service','mysql','redis')) {
            if ($service -notin $running) { continue }
            $id = Invoke-SiteCompose ps --quiet $service
            $tag = docker inspect --format '{{.Config.Image}}' $id
            # A previously published tag can still point to a valid image after a version change.
            if ($LASTEXITCODE -ne 0 -or $tag -notin $images) { $changed = $true; break }
            $active = docker inspect --format '{{.Image}}' $id
            $expected = docker image inspect --format '{{.Id}}' $tag
            if ($expected -ne $active) { $changed = $true; break }
        }
        if (($running -contains 'tunnel') -and ($needBuild -or $changed -or $running.Count -ne 6)) {
            Invoke-SiteCompose --profile publish stop --timeout 10 tunnel
        }
        Write-Host '正在启动数据服务、网站和 GPU 模型…'
        Invoke-SiteCompose up -d --no-build --pull never --wait --wait-timeout 240
    }
    Confirm-Engine
    if ($Action -eq 'Start') {
        Write-Host '正在连接 Cloudflare…'
        Invoke-SiteCompose --profile publish up -d --no-deps --no-build --pull never tunnel
        # The origin and GPU passed their checks. A slow network must not turn
        # the connector's own retries into a manual Docker stop.
        $publishing = $false
        Confirm-SiteTunnel -WaitSeconds 60
    } else {
        Confirm-SiteTunnel
    }
    Write-Host "网站与隧道已就绪 · $site" -ForegroundColor Green
    if ($Action -eq 'Start' -and !$NoBrowser) { Start-Process -FilePath $site }
} catch {
    if ($publishing) {
        try { Invoke-SiteCompose --profile publish stop --timeout 10 tunnel }
        catch { Write-Warning '无法确认隧道已停止。请检查 Docker Desktop 中的 fs-visitor。' }
    }
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    if ($null -ne $lock) { $lock.Dispose() }
}
