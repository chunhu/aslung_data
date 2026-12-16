[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*$')]
    [string]$Target,
    [string]$IdentityFile,
    [ValidateRange(1, 65535)]
    [int]$Port = 22,
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_./-]*$')]
    [string]$TargetProject = 'aslung-local-server'
)

$ErrorActionPreference = 'Stop'
if (($TargetProject -split '/') -contains '..') { throw 'TargetProject must be relative to the SSH user home.' }

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE." }
}

$options = @()
if ($IdentityFile) {
    $key = (Resolve-Path -LiteralPath $IdentityFile).Path
    $options = @('-i', $key, '-o', 'IdentitiesOnly=yes')
}
$ssh = @('-p', "$Port") + $options
$scp = @('-P', "$Port") + $options
$wsl = @('--distribution', 'aslung-ubuntu-test', '--user', 'root')
$id = [guid]::NewGuid().ToString('N')
$stageName = "aslung-transfer-$id"
$remoteArchive = "$stageName/sqlite-garmin.tar.gz"
$localStage = Join-Path ([IO.Path]::GetTempPath()) $stageName
$archive = Join-Path $localStage 'sqlite-garmin.tar.gz'
$remoteCreated = $false

# Check VMware and the Ubuntu deployment before creating an upload directory.
$remoteCheck = 'grep -qi vmware /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name 2>/dev/null'
$remoteCheck += " && test -f '$TargetProject/.env.ubuntu' && test -f '$TargetProject/scripts/sync_ubuntu_data.sh'"
$remoteCheck += " || { echo 'Use the VMware Ubuntu VM with local-server updated and deployed.' >&2; exit 1; }"
Invoke-Checked -Program ssh.exe -Arguments ($ssh + @($Target, $remoteCheck))

try {
    New-Item -ItemType Directory -Path $localStage | Out-Null
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true, $false)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($rule)
    Set-Acl -LiteralPath $localStage -AclObject $acl

    $helper = Join-Path $PSScriptRoot 'sync_ubuntu_data.sh'
    $linuxScript = (Invoke-Checked -Program wsl.exe -Arguments ($wsl + @('--exec', 'wslpath', '-a', '-u', $helper)) | Out-String).Trim()
    $linuxArchive = (Invoke-Checked -Program wsl.exe -Arguments ($wsl + @('--exec', 'wslpath', '-a', '-u', $archive)) | Out-String).Trim()
    $execute = $wsl + @('--cd', '/opt/aslung-local-test', '--exec', 'bash', $linuxScript, 'snapshot', $linuxArchive)
    Invoke-Checked -Program wsl.exe -Arguments $execute
    if (!(Test-Path -LiteralPath $archive -PathType Leaf)) { throw 'The WSL backup archive was not created.' }

    Invoke-Checked -Program ssh.exe -Arguments ($ssh + @($Target, "umask 077 && mkdir -- '$stageName'"))
    $remoteCreated = $true
    Invoke-Checked -Program scp.exe -Arguments ($scp + @($archive, "${Target}:$remoteArchive"))

    $restore = "cd '$TargetProject' && sudo bash scripts/sync_ubuntu_data.sh restore `"`$HOME/$remoteArchive`""
    Invoke-Checked -Program ssh.exe -Arguments ($ssh + @('-t', $Target, $restore))
} finally {
    if ($remoteCreated) {
        & ssh.exe @ssh $Target "rm -f -- '$remoteArchive' && rmdir -- '$stageName'"
        if ($LASTEXITCODE -ne 0) { Write-Warning "Remote temporary archive cleanup failed: $remoteArchive" }
    }
    if (Test-Path -LiteralPath $archive -PathType Leaf) { Remove-Item -LiteralPath $archive }
    if ((Test-Path -LiteralPath $localStage -PathType Container) -and !(Get-ChildItem -LiteralPath $localStage -Force)) {
        Remove-Item -LiteralPath $localStage
    }
}
