# Windows PowerShell 5.1 / PowerShell 7. Only the local Linux Docker engine is supported.
[CmdletBinding()]
param(
    [ValidateSet('Start','Stop')][string]$Action = 'Start',
    [switch]$Core,
    [switch]$NoBrowser,
    [switch]$Rebuild,
    [ValidateRange(1024,65535)][int]$Port
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $root
$state = Join-Path $root '.foodsurveillance'
$config = Join-Path $state 'runtime-v241.env'

function Invoke-FoodDocker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker 操作失败，退出码 $LASTEXITCODE。请查看上方错误。" }
}

function Test-FoodEngine {
    $ErrorActionPreference = 'Continue'
    $kind = docker version --format '{{.Server.Os}}' 2>$null
    if ($LASTEXITCODE -ne 0) { return $false }
    if ($kind -ne 'linux') { throw '请在 Docker Desktop 切换到 Linux 容器。' }
    return $true
}

function New-FoodSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

function Get-FoodArchiveDigest([string]$Path) {
    # Windows PowerShell can inherit a PSModulePath without the Get-FileHash module.
    $stream = [IO.File]::OpenRead($Path)
    try {
        $sha = [Security.Cryptography.SHA256]::Create()
        try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
        finally { $sha.Dispose() }
    } finally { $stream.Dispose() }
}

function Initialize-FoodSettings {
    [IO.Directory]::CreateDirectory($state) | Out-Null
    if (!(Test-Path -LiteralPath $config)) {
        # Each new folder owns its volumes. Never rotate an existing database password on restart.
        $id = [Guid]::NewGuid().ToString('N').Substring(0,12)
        $lines = @(
            "COMPOSE_PROJECT_NAME=fsdemo-$id"
            'FS_PORT=18080'
            "FS_DB_PASSWORD=$(New-FoodSecret)"
            "FS_ROOT_PASSWORD=$(New-FoodSecret)"
            "FS_JWT_SECRET=$(New-FoodSecret)"
            "DL_INTERNAL_TOKEN=$(New-FoodSecret)"
        )
        $stream = [IO.File]::Open($config, 'CreateNew', 'Write', 'None')
        try {
            $content = [Text.Encoding]::ASCII.GetBytes(($lines -join [Environment]::NewLine))
            $stream.Write($content, 0, $content.Length)
        } finally { $stream.Dispose() }
    }
    $values = ConvertFrom-StringData (Get-Content -LiteralPath $config -Raw)
    if ($values.COMPOSE_PROJECT_NAME -notmatch '^fsdemo-[0-9a-f]{12}$' -or
        $values.FS_PORT -notmatch '^\d{4,5}$' -or [int]$values.FS_PORT -lt 1024 -or [int]$values.FS_PORT -gt 65535) {
        throw '请检查 .foodsurveillance\runtime-v241.env 的项目标识和端口。'
    }
    foreach ($key in 'FS_DB_PASSWORD','FS_ROOT_PASSWORD','FS_JWT_SECRET','DL_INTERNAL_TOKEN') {
        if ($values[$key] -notmatch '^[0-9a-f]{64}$') { throw "本机配置 $key 缺失或损坏，请恢复原配置。" }
        [Environment]::SetEnvironmentVariable($key, $values[$key], 'Process')
    }
    $env:FS_PORT = if ($Port) { "$Port" } else { $values.FS_PORT }
    return $values.COMPOSE_PROJECT_NAME
}

function Get-FoodResponse([string]$Url) {
    $request = [Net.HttpWebRequest]::Create($Url)
    $request.Proxy = $null
    $request.AllowAutoRedirect = $false
    $request.Timeout = 5000
    $request.ReadWriteTimeout = 5000
    $response = $request.GetResponse()
    try {
        $reader = New-Object IO.StreamReader($response.GetResponseStream())
        try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
    } finally { $response.Dispose() }
}

function Wait-FoodReady([string]$Url) {
    # The frontend can stay healthy while Compose replaces the backend. Probe from Windows
    # until the proxy resolves the replacement. Never replay a mutating request.
    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
        try {
            if ((Get-FoodResponse "$Url/api/ready").Trim() -ne 'UP') { throw '主服务尚未就绪。' }
            $health = (Get-FoodResponse "$Url/api/ml-inspection/dl-health" | ConvertFrom-Json).data
            if ($health.status -eq 'RULE_FALLBACK' -or ($Core -and $health.status -eq 'DISABLED') -or
                (!$Core -and $health.status -eq 'UP')) { return $health }
            throw "引擎状态 $($health.status)"
        } catch {
            $lastError = $_.Exception.Message
            if ($watch.Elapsed.TotalSeconds -ge 40) { break }
            Write-Host '正在等待本机网页连接新版服务…'
            Start-Sleep -Seconds 2
        }
    } while ($watch.Elapsed.TotalSeconds -lt 40)
    throw "本机就绪检查超时，请使用 Check-Offline.cmd 复查。$lastError"
}

function Test-FoodImages([string[]]$Names, $Manifest) {
    $actual = @(Invoke-FoodDocker image inspect --format '{{.Id}}' @Names)
    if ($actual.Count -ne $Names.Count) { return $false }
    for ($i = 0; $i -lt $Names.Count; $i++) {
        if ($actual[$i] -ne $Manifest.PSObject.Properties[$Names[$i]].Value) { return $false }
    }
    return $true
}

$lock = $null
try {
    Write-Host 'FoodSurveillance  v2.4.1   |   食安溯源与预警 · 本机演示'
    if (!(Test-Path -LiteralPath $config) -and
        ((Test-Path -LiteralPath (Join-Path $state 'runtime.env')) -or
         (Test-Path -LiteralPath (Join-Path $state 'runtime-v230.env')) -or
         (Test-Path -LiteralPath (Join-Path $state 'runtime-v240.env')) -or
         (Test-Path -LiteralPath (Join-Path $state 'runtime-v231.env')))) {
        Write-Warning '检测到旧版演示配置。v2.4.1 独立启动和停止，保留旧数据。请用旧版脚本或 Docker Desktop 停止原演示。'
    }
    if ($Action -eq 'Stop' -and !(Test-Path -LiteralPath $state)) {
        Write-Host '此目录还没有启动记录。'
        exit 0
    }
    [IO.Directory]::CreateDirectory($state) | Out-Null
    try {
        $lock = [IO.File]::Open((Join-Path $state 'manage.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw '此目录正在启动或停止，或无法写入运行目录。请等待当前操作结束后再试。'
    }
    if ($Action -eq 'Stop' -and !(Test-Path -LiteralPath $config)) {
        Write-Host '此目录还没有启动记录。'
        exit 0
    }
    if (!(Get-Command docker -ErrorAction SilentlyContinue)) {
        throw '请先安装并打开 Docker Desktop，启用 Linux 容器。'
    }
    $context = Invoke-FoodDocker context show
    if ($context -notin 'default','desktop-linux' -or ($env:DOCKER_HOST -and $env:DOCKER_HOST -notlike 'npipe:*')) {
        throw '当前不是本机 Docker Desktop 上下文。请切回本机再试。'
    }
    if (!(Test-FoodEngine)) {
        if ($Action -eq 'Stop') { throw 'Docker 未运行或无法连接，未操作任何容器。' }
        Write-Host '正在启动 Docker Desktop。如果首次运行，请先完成 Docker Desktop 的初始化。'
        Invoke-FoodDocker desktop start --timeout 180
        if (!(Test-FoodEngine)) { throw '请打开 Docker Desktop，等待引擎就绪后重试。' }
    }
    $project = Initialize-FoodSettings
    # The stopped AI service belongs to the same folder when switching to core mode.
    $env:COMPOSE_REMOVE_ORPHANS = '0'
    $env:COMPOSE_IGNORE_ORPHANS = '1'
    $base = @('compose','--env-file',$config,'-p',$project,'-f','docker-compose.yml')
    $full = $base + @('-f','compose.ai.yml')
    Write-Host "独立环境 $project"
    if ($Action -eq 'Stop') {
        Invoke-FoodDocker @full stop --timeout 40
        Write-Host '已停止当前演示。数据库、上传文件和其他项目均保留。'
        exit 0
    }
    $compose = $base
    $edition = 'core'
    if (!$Core) { $compose = $full; $edition = 'ai' }
    Invoke-FoodDocker @compose config --quiet
    $url = "http://127.0.0.1:$env:FS_PORT"
    $owned = @(Invoke-FoodDocker ps --filter "label=com.docker.compose.project=$project" --filter "publish=$env:FS_PORT" -q)
    if (!$owned.Count -and [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains [int]$env:FS_PORT) {
        throw "端口 $env:FS_PORT 已占用。可用 Start.cmd -Port 18081，或修改 .foodsurveillance\runtime-v241.env 中的 FS_PORT。"
    }

    $images = @(Invoke-FoodDocker @compose config --images)
    $local = @(Invoke-FoodDocker image ls --format '{{.Repository}}:{{.Tag}}')
    $missing = @($images | Where-Object { $_ -notin $local })
    $archive = Join-Path $root 'offline-images.tar'
    $digestFile = Join-Path $root 'offline-images.sha256'
    $manifestFile = Join-Path $root 'offline-images.json'
    if ((Test-Path -LiteralPath $archive) -or (Test-Path -LiteralPath $digestFile) -or !(Test-Path -LiteralPath 'pom.xml')) {
        if (!(Test-Path -LiteralPath $archive) -or !(Test-Path -LiteralPath $digestFile) -or !(Test-Path -LiteralPath $manifestFile)) {
            throw '离线镜像或校验文件缺失。请完整解压发行包，保留目录结构。'
        }
        $manifest = Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json
        $digest = (Get-Content -LiteralPath $digestFile -Raw).Trim()
        $marker = Join-Path $state 'loaded.sha256'
        if ($Rebuild -or $missing.Count -or !(Test-Path -LiteralPath $marker) -or
            (Get-Content -LiteralPath $marker -Raw).Trim() -ne $digest -or !(Test-FoodImages $images $manifest)) {
            Write-Host '正在校验并载入离线镜像，无需联网下载。'
            if ((Get-FoodArchiveDigest $archive) -ne $digest) {
                throw '离线镜像校验失败，请重新复制完整离线包。'
            }
            Invoke-FoodDocker image load --input $archive
            if (!(Test-FoodImages $images $manifest)) { throw '载入后的镜像与本版清单不一致。请核对离线包和 Docker 环境。' }
            Set-Content -LiteralPath $marker -Value $digest -Encoding ASCII
        }
    } else {
        $marker = Join-Path $state "built-$edition-2.4.1"
        if ($Rebuild -or $missing.Count -or !(Test-Path -LiteralPath $marker)) {
            Write-Host '正在构建。首次运行需要网络和一些时间，请勿关闭此窗口。'
            if ('redis:7-alpine' -in $missing) { Invoke-FoodDocker pull redis:7-alpine }
            Invoke-FoodDocker @compose build
            Set-Content -LiteralPath $marker -Value '2.4.1' -Encoding ASCII
            if (!$Core) {
                Set-Content -LiteralPath (Join-Path $state 'built-core-2.4.1') -Value '2.4.1' -Encoding ASCII
            }
        }
    }
    if ($Core) { Invoke-FoodDocker @full stop dl-service }
    Write-Host '正在等待数据库、缓存、服务与网页就绪。首次启动会创建独立演示数据。'
    Invoke-FoodDocker @compose up -d --no-build --pull never --wait --wait-timeout 240
    $engine = Wait-FoodReady $url
    if ($Core -and $engine.status -eq 'DISABLED') {
        Write-Host '基础版已就绪。使用本地规则，未启用 AI 和图片识别。'
    } elseif ($engine.status -eq 'RULE_FALLBACK') {
        Write-Warning '管理员已启用规则模式，当前风险评估使用本地规则。'
    } elseif (!$Core -and $engine.status -eq 'UP' -and $engine.cnFoodModelLoaded -and $engine.usFoodModelLoaded -and
              $engine.inspectionModelLoaded -and $engine.semanticEncoderLoaded -and $engine.hazardDetectorLoaded -and
              $engine.xgbLoaded -and $engine.ocrLoaded) {
        Write-Host '完整版已就绪。中餐、进口食品、巡检模型及图片识别均已加载。'
    } else { throw "引擎状态异常 $($engine.status)。可用 Start-Core.cmd 启动基础版。" }
    Write-Host "浏览器入口 $url"
    if (!$NoBrowser) {
        try { Start-Process -FilePath $url } catch { Write-Warning "请在浏览器打开 $url" }
    }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    if ($Action -eq 'Start') { Write-Host '未清空数据。排查方法见 docs/deployment.md。' }
    exit 1
} finally {
    if ($lock) { $lock.Dispose() }
}
