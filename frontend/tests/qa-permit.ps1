# Disposable local browser fixtures only. This helper never targets the live site.
[CmdletBinding()]
param([switch]$Recover)
$ErrorActionPreference = 'Stop'
if ($env:FS_QA_PORT -ne '19252') { throw '仅限隔离站点。' }
$project = 'fs-qa252'
. (Join-Path $PSScriptRoot '..\..\deploy\Docker-Local.ps1')
$dockerExe = Get-FoodLocalDocker
$endpoint = & $dockerExe context inspect --format '{{.Endpoints.docker.Host}}'
if ($LASTEXITCODE -or $endpoint -notlike 'npipe:*' -or ($env:DOCKER_HOST -and $env:DOCKER_HOST -notlike 'npipe:*')) {
    throw '仅限本机 Docker Desktop。'
}
$volume = & $dockerExe inspect fs-qa252-mysql-1 --format '{{range .Mounts}}{{.Name}}{{end}}'
if ($LASTEXITCODE -or $volume -ne 'fs-qa252_mysql_data') { throw '请使用独立的隔离库卷。' }
$origin = & $dockerExe exec fs-qa252-backend-1 printenv FOOD_PASSKEY_ORIGIN
if ($LASTEXITCODE -or $origin -ne 'http://localhost:19252') { throw '仅限隔离站点。' }
$source = "$project-mysql-1"
function Get-LocalContainer([string]$Service) {
    $id = @(docker ps --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$Service" --filter 'health=healthy' --format '{{.Names}}')
    if ($LASTEXITCODE -or $id.Count -ne 1 -or $id[0] -ne "$project-$Service-1") {
        throw '请先启动网站并确认数据服务就绪。'
    }
}
function Invoke-DeviceSql([string]$Query) {
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    $result = $Query | & $dockerExe exec -i $source sh -c 'export MYSQL_PWD=$MYSQL_PASSWORD; exec mysql -B -N -ufs_public food_surveillance_db'
    if ($LASTEXITCODE) { throw '无法更新本机设备授权。请先确认公网库升级已完成。' }
    return $result
}
Get-LocalContainer 'mysql'
Get-LocalContainer 'backend'
$count = Invoke-DeviceSql @"
SELECT (SELECT COUNT(*) FROM site_owner_device WHERE user_id=1)
FROM site_owner_binding b JOIN sys_user u ON u.id=b.user_id
WHERE u.id=1 AND u.username='admin' AND u.role='ADMIN' AND u.password='!'
  AND (SELECT COUNT(*) FROM sys_user WHERE role='ADMIN')=1;
"@
if ($count -notmatch '^\d+$') { throw '请确认唯一站主与通行密钥配置。' }
function New-TestPermit([bool]$Replace) {
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = [byte[]]::new(16)
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $code = [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($code))).Replace('-','').ToLowerInvariant()
    } finally { $sha.Dispose() }
    $mode = [int]$Replace
    # Only a digest goes to the database over stdin. No grant in process arguments, URL or log.
    $changed = Invoke-DeviceSql @"
UPDATE site_owner_binding SET generation=generation+1,permit_hash='$digest',
       valid_until=CURRENT_TIMESTAMP+INTERVAL 5 MINUTE,replace_all=$mode WHERE user_id=1;
SELECT ROW_COUNT();
"@
    if ($changed -ne '1') { throw '未生成设备授权。' }
    return $code
}
New-TestPermit $Recover.IsPresent
