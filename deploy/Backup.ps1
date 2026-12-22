[CmdletBinding()]
param(
    [switch]$Lab,
    [switch]$IfDue,
    [string]$VerifyFile
)

# Windows PowerShell 5.1. No plaintext SQL file, no credentials in arguments and no restore to the source.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$project = if ($Lab) { 'fs-qa252' } else { 'fs-visitor' }
$source = "$project-mysql-1"
$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "FoodSurveillance\backups\$project"
. (Join-Path $PSScriptRoot 'Docker-Local.ps1')
$dockerExe = Get-FoodLocalDocker
$endpoint = & $dockerExe context inspect --format '{{.Endpoints.docker.Host}}'
if ($LASTEXITCODE -ne 0 -or $endpoint -notlike 'npipe:*' -or ($env:DOCKER_HOST -and $env:DOCKER_HOST -notlike 'npipe:*')) {
    throw '只能备份本机 Docker 站点。'
}
if (!(Test-Path -LiteralPath $directory)) {
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $owner,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    [void][IO.Directory]::CreateDirectory($directory,$acl)
}
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$encoding = [Text.UTF8Encoding]::new($false,$true)
$dump = 'mysqldump --default-character-set=utf8mb4 --single-transaction --quick --hex-blob --skip-comments --order-by-primary --set-gtid-purged=OFF --no-tablespaces --skip-extended-insert --databases food_surveillance_db'
$lock = [IO.File]::Open((Join-Path $directory 'backup.lock'),'OpenOrCreate','Write','None')
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'

function Invoke-BinaryDocker([string]$Arguments, [byte[]]$Payload) {
    $p = [Diagnostics.Process]::new()
    $p.StartInfo.FileName = $dockerExe
    $p.StartInfo.Arguments = $Arguments
    $p.StartInfo.UseShellExecute = $false
    $p.StartInfo.CreateNoWindow = $true
    $p.StartInfo.RedirectStandardOutput = $true
    $p.StartInfo.RedirectStandardError = $true
    $p.StartInfo.RedirectStandardInput = $true
    $buffer = [IO.MemoryStream]::new()
    try {
        [void]$p.Start()
        $output = $p.StandardOutput.BaseStream.CopyToAsync($buffer)
        $errorText = $p.StandardError.ReadToEndAsync()
        if ($Payload) { $p.StandardInput.BaseStream.Write($Payload,0,$Payload.Length) }
        $p.StandardInput.Close()
        if (!$p.WaitForExit(240000)) { $p.Kill(); throw '数据库备份或恢复超时。' }
        $output.Wait()
        $errorText.Wait()
        if ($p.ExitCode -ne 0) { throw '数据库导出或隔离导入失败，未写入成功标记。' }
        return ,$buffer.ToArray()
    } finally { $p.Dispose(); $buffer.Dispose() }
}

function Get-DumpSummary([byte[]]$Bytes) {
    $text = $encoding.GetString($Bytes)
    $names = [regex]::Matches($text,'(?m)^CREATE TABLE [`][a-z_0-9]+[`]') | ForEach-Object { $_.Value.Split([char]96)[1] }
    if ($names.Count -lt 39 -or 'sys_user' -notin $names -or 'site_account_state' -notin $names) {
        throw '站点数据库不完整。'
    }
    $rows = [regex]::Matches($text,'(?m)^INSERT INTO .+$')
    if ($rows.Count -eq 0) { throw '备份缺少业务数据。' }
    $canonical = [Text.StringBuilder]::new()
    # Only MySQL-generated JSON DECIMAL values lose trailing zeroes on a textual round trip.
    # Require unescaped field names and numeric delimiters. Never round or rewrite the dump.
    $traceNumber = [regex]'(?<!\\)\\"(?:quantity|dosageMg)\\": -?[0-9]+\.[0-9]*?[1-9]0+(?=[,}])|(?<!\\)\\"(?:quantity|dosageMg)\\": -?[0-9]+\.00+(?=[,}])'
    $scoreNumber = [regex]'(?<!\\)\\"score\\": -?[0-9]+\.[0-9]*?[1-9]0+(?=[,}])|(?<!\\)\\"score\\": -?[0-9]+\.00+(?=[,}])'
    foreach ($row in $rows) {
        $line = $row.Value
        $numeric = $null
        if ($line.StartsWith('INSERT INTO '+[char]96+'trace_event'+[char]96) -or $line.StartsWith('INSERT INTO '+[char]96+'trace_run'+[char]96)) {
            $numeric = $traceNumber
        } elseif ($line.StartsWith('INSERT INTO '+[char]96+'site_admin_change'+[char]96)) {
            $numeric = $scoreNumber
        }
        if ($numeric) {
            $line = $numeric.Replace($line, [Text.RegularExpressions.MatchEvaluator]{
                param($m)
                $v = $m.Value.TrimEnd('0')
                if ($v.EndsWith('.')) { return $v + '0' }
                return $v
            })
        }
        [void]$canonical.AppendLine($line)
    }
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = [BitConverter]::ToString($hash.ComputeHash($encoding.GetBytes($canonical.ToString())))
        return [pscustomobject]@{ Tables = ($names -join ','); Count = $names.Count; Rows = $rows.Count; Digest = $digest }
    } finally { $hash.Dispose() }
}

function Test-Restore([byte[]]$Bytes) {
    $expected = Get-DumpSummary $Bytes
    $name = 'fs-restore-' + [Guid]::NewGuid().ToString('N')
    # The disposable instance has no network, host mounts, ports, persistent data or query logs.
    $id = & $dockerExe run --pull never --rm -d --name $name --network none --tmpfs /var/lib/mysql:rw,size=1g --log-driver none -e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:8.4 --skip-networking --skip-log-bin --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci
    if ($LASTEXITCODE -ne 0 -or $id -notmatch '^[a-f0-9]{64}$') { throw '无法启动隔离恢复实例。' }
    try {
        $ready = $false
        for ($i=0; $i -lt 90; $i++) {
            # Ignore the temporary server used by the MySQL entrypoint for initialization.
            & $dockerExe exec $id sh -c 'grep -q mysqld /proc/1/comm && mysqladmin -uroot ping --silent' > $null
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
            Start-Sleep -Seconds 1
        }
        if (!$ready) { throw '隔离恢复库未就绪。' }
        $null = Invoke-BinaryDocker "exec -i $id mysql -uroot --default-character-set=utf8mb4 --binary-mode" $Bytes
        $actual = Get-DumpSummary (Invoke-BinaryDocker "exec $id $dump -uroot")
        if ($expected.Tables -cne $actual.Tables -or $expected.Rows -ne $actual.Rows -or $expected.Digest -cne $actual.Digest) {
            throw '恢复后表名、记录数或全量行内容不一致。'
        }
        Write-Host ("恢复演练通过 · {0} 张表 · {1} 行 · 有序数据摘要一致" -f $actual.Count,$actual.Rows)
    } finally {
        & $dockerExe rm -f $id | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "请检查临时恢复容器 $name" }
    }
}

$pending = $null
try {
    if ($VerifyFile) {
        $path = (Get-Item -LiteralPath $VerifyFile -ErrorAction Stop).FullName
        if ([IO.Path]::GetDirectoryName($path) -ne $directory -or !($path.EndsWith('.fsbackup'))) { throw '请选择本站的受保护备份。' }
        Test-Restore ([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($path),$null,$scope))
        return
    }
    $files = @(Get-ChildItem -LiteralPath $directory -File -Filter 'auto-*.fsbackup' | Sort-Object LastWriteTimeUtc -Descending)
    if ($IfDue -and $files.Count -and $files[0].LastWriteTimeUtc -gt [DateTime]::UtcNow.AddHours(-24)) { return }
    $running = & $dockerExe ps --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=mysql' --filter 'health=healthy' --format '{{.Names}}'
    if ($LASTEXITCODE) { throw '无法检查数据库。' }
    if ($running -ne $source) {
        if ($IfDue) { return }
        throw '站点数据库未就绪。'
    }
    $bytes = Invoke-BinaryDocker ('exec ' + $source + ' sh -c "export MYSQL_PWD=$MYSQL_PASSWORD; exec ' + $dump + ' -u$MYSQL_USER"')
    $type = if ($IfDue) { 'auto' } else { 'manual' }
    $path = Join-Path $directory "$type-$stamp.fsbackup"
    $pending = "$path.pending"
    [IO.File]::WriteAllBytes($pending,[Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope))
    Test-Restore ([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($pending),$null,$scope))
    [IO.File]::Move($pending,$path)
    Write-Host "受保护备份已验证 · $path"
    if ($IfDue) {
        # Retain 14 successful daily copies. Never expire a manual backup.
        foreach ($file in ($files | Select-Object -Skip 13)) {
            if ($file.Name -match '^auto-\d{8}-\d{6}-\d{3}\.fsbackup$' -and $file.DirectoryName -eq $directory) {
                Remove-Item -LiteralPath $file.FullName
            }
        }
    }
} finally {
    $lock.Dispose()
    if ($pending -and (Test-Path -LiteralPath $pending -PathType Leaf)) {
        Remove-Item -LiteralPath $pending
    }
}
