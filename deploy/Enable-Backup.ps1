[CmdletBinding()]
param([switch]$Lab)
$ErrorActionPreference = 'Stop'
$current = [Security.Principal.WindowsIdentity]::GetCurrent()
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$base = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'FoodSurveillance'
$folder = if ($Lab) { 'QA-Backup-252' } else { 'Owner' }
$dest = Join-Path $base $folder
if (!(Test-Path -LiteralPath $base -PathType Container) -or
    ((Get-Item -LiteralPath $base).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw '请先在此 Windows 账户中配置站点。'
}
if (!(Test-Path -LiteralPath $dest)) {
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $acl.SetOwner($current.User)
    foreach ($sid in @($current.User,$system)) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    }
    [void][IO.Directory]::CreateDirectory($dest,$acl)
}
function Assert-PrivatePath([string]$Path) {
    $acl = Get-Acl -LiteralPath $Path
    if (((Get-Item -LiteralPath $Path).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($Path -eq $dest -and (!$acl.AreAccessRulesProtected -or
         !$current.User.Equals($acl.GetOwner([Security.Principal.SecurityIdentifier]))))) {
        throw '备份任务目录未受保护，已停止。'
    }
    foreach ($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin @($current.User.Value,$system.Value)) {
            throw '备份任务路径向其他账户授权，已停止。'
        }
    }
}
Assert-PrivatePath $dest
$scriptPath = Join-Path $dest 'Backup.ps1'
$name = if ($Lab) { 'FoodSurveillance-Backup-QA252' } else { 'FoodSurveillance-Backup' }
$who = $current.Name
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "' + $scriptPath + '" -IfDue'
if ($Lab) { $arguments += ' -Lab' }
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument $arguments -WorkingDirectory $dest
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddHours(1) -RepetitionInterval (New-TimeSpan -Hours 1)
$principal = New-ScheduledTaskPrincipal -UserId $who -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
$task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
$old = $arguments.Replace($scriptPath,(Join-Path $PSScriptRoot 'Backup.ps1'))
if ($task -and ($task.Description -ne 'FoodSurveillance verified database backups' -or
    @($task.Actions).Count -ne 1 -or $task.Actions[0].Arguments -notin @($arguments,$old) -or
    $task.Principal.UserId -notin @($who,$current.User.Value,$who.Split('\')[-1]))) {
    throw '存在同名的其他计划任务，未覆盖。'
}
foreach ($file in @('Docker-Local.ps1','Backup.ps1')) {
    $target = Join-Path $dest $file
    $source = Join-Path $PSScriptRoot $file
    if (Test-Path -LiteralPath $target) { Assert-PrivatePath $target }
    if ($source -ne $target) {
        [IO.File]::WriteAllBytes($target,[IO.File]::ReadAllBytes($source))
    }
    Assert-PrivatePath $target
    if ((Get-FileHash -LiteralPath $target).Hash -ne (Get-FileHash -LiteralPath $source).Hash) {
        throw '备份脚本复制校验失败。'
    }
}
if ($task) {
    Set-ScheduledTask -TaskName $name -Action $action | Out-Null
} else {
    Register-ScheduledTask -TaskName $name -Description 'FoodSurveillance verified database backups' -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
}
Start-ScheduledTask -TaskName $name
Write-Host "已启动 $name，将在当前用户登录时每小时检查是否需要进行每日备份。"
