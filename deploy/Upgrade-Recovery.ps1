[CmdletBinding()]
param([switch]$Lab)
$ErrorActionPreference = 'Stop'
$project = if ($Lab) { 'fs-qa252' } else { 'fs-visitor' }
$source = "$project-mysql-1"
$root = Split-Path -Parent $PSScriptRoot
$encoding = [Text.UTF8Encoding]::new($false,$true)
$script = Join-Path $root 'src\main\resources\db\upgrade_public_recovery.sql'
$ddl = [IO.File]::ReadAllText($script, $encoding)
$statements = @((($ddl -replace '(?m)^--.*$','') -split ';') | Where-Object { $_.Trim() })
if ($statements.Count -ne 1 -or !$statements[0].TrimStart().StartsWith('CREATE TABLE IF NOT EXISTS site_password_recovery (')) {
    throw 'Expected a single additive recovery table migration.'
}

. (Join-Path $PSScriptRoot 'Docker-Local.ps1')
$dockerExe = Get-FoodLocalDocker
function Get-RecoveryDatabase {
    $ids = @(& $dockerExe ps --no-trunc --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=mysql' --filter 'health=healthy' --format '{{.ID}} {{.Names}}')
    if ($LASTEXITCODE -or $ids.Count -ne 1 -or $ids[0] -notmatch "^([0-9a-f]{64}) $source$") {
        throw 'Expected exactly one healthy site MySQL container.'
    }
    return $Matches[1]
}
$dbId = Get-RecoveryDatabase
function Invoke-RecoverySql([string]$Query) {
    $OutputEncoding = $encoding
    $result = $Query | & $dockerExe exec -i $dbId sh -c 'export MYSQL_PWD=$MYSQL_PASSWORD; exec mysql --default-character-set=utf8mb4 -N -B -ufs_public food_surveillance_db'
    if ($LASTEXITCODE -ne 0) { throw 'Recovery migration failed. Keep the verified backup.' }
    return $result
}

# Backup.ps1 restricts the engine to this computer and requires a matching isolated restore.
& (Join-Path $PSScriptRoot 'Backup.ps1') -Lab:$Lab
if ((Get-RecoveryDatabase) -ne $dbId) { throw 'MySQL changed while backing up.' }
$ready = Invoke-RecoverySql @"
SELECT IF((SELECT COUNT(*) FROM sys_user WHERE role='ADMIN')=1
 AND (SELECT COUNT(*) FROM sys_user WHERE id=1 AND username='admin' AND role='ADMIN')=1
 AND (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN
 ('site_account_state','site_auth_event','site_admin_change','site_owner_binding','site_owner_device'))=5,1,0);
"@
if ($ready -ne '1') { throw 'A passkey-enabled site with a single owner is required.' }
Invoke-RecoverySql $ddl
$valid = Invoke-RecoverySql @"
SELECT user_id, purpose, code_hash, access_version, created_at, expires_at FROM site_password_recovery LIMIT 0;
SELECT IF((SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) FROM information_schema.statistics
 WHERE table_schema=DATABASE() AND table_name='site_password_recovery' AND index_name='PRIMARY')='user_id,purpose'
 AND (SELECT COUNT(*) FROM information_schema.key_column_usage WHERE table_schema=DATABASE()
 AND table_name='site_password_recovery' AND referenced_table_name='sys_user' AND referenced_column_name='id')=1
 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
 AND table_name='site_password_recovery' AND column_name='code_hash' AND column_type='char(64)')=1,1,0);
"@
if ($valid -ne '1') { throw 'Unexpected recovery table structure.' }
Write-Host "Recovery table verified for $project."
