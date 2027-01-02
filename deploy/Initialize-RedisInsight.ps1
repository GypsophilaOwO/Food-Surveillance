# One-time native Redis provisioning for the Windows site owner. No daemon.
[CmdletBinding()]
param([string]$Directory = (Join-Path $env:LOCALAPPDATA 'FoodSurveillance\redis-native'))

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$Directory = [IO.Path]::GetFullPath($Directory)
$homeDir = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'FoodSurveillance'))
if ([IO.Path]::GetDirectoryName($Directory) -ne $homeDir -or !(Test-Path -LiteralPath $homeDir -PathType Container)) {
    throw 'Use a private directory under LocalAppData\FoodSurveillance.'
}
if (Test-Path -LiteralPath $Directory) { throw 'Refusing to replace existing Redis credentials.' }
$ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$trusted = @($ownerSid, 'S-1-5-18', 'S-1-5-32-544')
$newDir = New-Item -Path $Directory -ItemType Directory
$access = Get-Acl -LiteralPath $newDir.FullName
foreach ($rule in $access.Access) {
    if ($rule.AccessControlType -eq 'Allow' -and
        $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $trusted) {
        throw 'The site directory is shared. No credentials have been written.'
    }
}
function New-RedisSecret {
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 32
        $random.GetBytes($bytes)
        return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    } finally { $random.Dispose() }
}
function Get-RedisDigest([string]$Value) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        return [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($Value))).Replace('-', '').ToLowerInvariant()
    } finally { $sha.Dispose() }
}
function Write-RedisFile([string]$Name, [string]$Value) {
    $path = Join-Path $Directory $Name
    $stream = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
    try {
        $bytes = [Text.Encoding]::ASCII.GetBytes($Value)
        $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
}
$app = New-RedisSecret
$view = New-RedisSecret
$probe = New-RedisSecret
$instance = [Guid]::NewGuid().ToString('N').Substring(0, 12)
$appUser = "app_$instance"
$viewerUser = "viewer_$instance"
$probeUser = "probe_$instance"
# Keep client setup and key metadata separate from permission to read values.
$client = '+ping +echo +hello +select +client|setname +client|setinfo +client|id +client|getname +client|info'
$appOps = '+get +getdel +set +setex +psetex +del +exists +incr +incrby +ttl +pttl +expire +pexpire +eval +evalsha +script|load'
$meta = '+info +command +dbsize +time +lastsave +role +scan +type +ttl +pttl +expiretime +pexpiretime +exists +memory|usage +memory|stats +object|encoding +object|idletime +object|freq +object|refcount +acl|whoami +module|list +cluster|info +cluster|nodes +cluster|slots'
$cache = '~ai:* ~inspection:* ~bulletin:* ~stall:* ~dish:* ~ingredient:* ~knowledge:* ~job-position:*'
$reads = '+get +mget +getrange +strlen +hget +hgetall +hmget +hlen +hscan +hkeys +hvals +llen +lindex +lrange +sscan +smembers +scard +zrange +zrevrange +zcard +zscore +zscan +xlen +xrange +xrevrange'
$rules = @(
    'user default reset off'
    "user $probeUser reset on #$(Get-RedisDigest $probe) +ping"
    "user $appUser reset on #$(Get-RedisDigest $app) ~* $client $appOps"
    "user $viewerUser reset on #$(Get-RedisDigest $view) ~* $client $meta ($cache $reads)"
)
$protected = [Security.Cryptography.ProtectedData]::Protect(
    [Text.Encoding]::ASCII.GetBytes($view), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
Write-RedisFile 'insight.dpapi' ([Convert]::ToBase64String($protected))
Write-RedisFile 'probe.key' $probe
Write-RedisFile 'redis-app.properties' ("spring.data.redis.username=$appUser" + [char]10 + "spring.data.redis.password=$app" + [char]10)
Write-RedisFile 'users.acl' (($rules -join [char]10) + [char]10)
Write-Host 'Redis files created. No ports or running services changed.'
