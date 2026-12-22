[CmdletBinding()]
param([switch]$Lab)
$ErrorActionPreference = 'Stop'
$source = if ($Lab) { 'fs-qa252-mysql-1' } else { 'fs-visitor-mysql-1' }
$root = Split-Path -Parent $PSScriptRoot
$script = Join-Path $root 'src\main\resources\db\upgrade_public_passkeys.sql'
$encoding = [Text.UTF8Encoding]::new($false,$true)
$ddl = [IO.File]::ReadAllText($script,$encoding)
$statements = @((($ddl -replace '(?m)^--.*$','') -split ';') | Where-Object {$_.Trim()})
$tables = @('site_owner_binding','site_owner_device')
if ($statements.Count -ne $tables.Count) { throw '升级脚本不符合 2.5.2 范围。' }
for ($n=0; $n -lt $tables.Count; $n++) {
    if (!($statements[$n].TrimStart().StartsWith("CREATE TABLE IF NOT EXISTS $($tables[$n]) ("))) {
        throw '脚本只能新增两张站点安全表。'
    }
}
$backup = Join-Path $PSScriptRoot 'Backup.ps1'
& $backup -Lab:$Lab
# Backup.ps1 refuses remote engines. Check the project and account again before applying additive DDL.
$project = if ($Lab) { 'fs-qa252' } else { 'fs-visitor' }
. (Join-Path $PSScriptRoot 'Docker-Local.ps1')
$dockerExe = Get-FoodLocalDocker
$id = & $dockerExe ps --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=mysql' --filter 'health=healthy' --format '{{.Names}}'
if ($LASTEXITCODE -or $id -ne $source) { throw '站点项目或数据库状态有误。' }
function Invoke-LocalMigration([string]$Query) {
    $OutputEncoding = $encoding
    $result = $Query | & $dockerExe exec -i $source sh -c 'export MYSQL_PWD=$MYSQL_PASSWORD; exec mysql --default-character-set=utf8mb4 -N -B -ufs_public food_surveillance_db'
    if ($LASTEXITCODE -ne 0) { throw '数据库升级未完成。请保留备份并检查两张表。' }
    return $result
}
$guard = Invoke-LocalMigration @"
SELECT IF((SELECT COUNT(*) FROM sys_user WHERE role='ADMIN')=1
 AND (SELECT COUNT(*) FROM sys_user WHERE id=1 AND username='admin' AND role='ADMIN')=1
 AND (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('site_account_state','site_auth_event','site_owner_factor','site_admin_change','site_archived_job'))=5,1,0);
"@
if ($guard -ne '1') { throw '需要 v2.5.1 站点库和唯一的站主账号。' }
Invoke-LocalMigration $ddl
Invoke-LocalMigration @"
SELECT user_id,user_handle,generation,permit_hash,valid_until,replace_all FROM site_owner_binding LIMIT 0;
SELECT user_id,credential_id,public_key,sign_count,created_at,last_used_at FROM site_owner_device LIMIT 0;
"@
Write-Host '安全表和字段已核验。'
