# Deployment tools use a trusted Docker Desktop install, never a PATH lookup or a remote context.
function Get-FoodLocalDocker {
    # A node.exe launched by PowerShell 7 can pass its module search path to Windows PowerShell 5.1.
    Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -Scope Local -ErrorAction Stop
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $paths = @(
        (Join-Path $local 'Programs\DockerDesktop\resources\bin\docker.exe'),
        (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Docker\Docker\resources\bin\docker.exe')
    )
    foreach ($candidate in $paths) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            $sig = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $candidate
            if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(?:^|, )O=Docker Inc(?:,|$)') {
                throw 'Docker Desktop 签名检查未通过。'
            }
            return $candidate
        }
    }
    throw '未找到受信任的 Docker Desktop。'
}
