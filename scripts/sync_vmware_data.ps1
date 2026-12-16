[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*$')]
    [string]$Target,
    [string]$IdentityFile,
    [ValidateRange(1, 65535)]
    [int]$Port = 22,
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_./-]*$')]
    [string]$TargetProject = 'aslung-local-server',
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
if (($TargetProject -split '/') -contains '..') { throw 'TargetProject must be relative to the SSH user home.' }

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE." }
}

$options = @('-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3')
if ($IdentityFile) {
    $key = (Resolve-Path -LiteralPath $IdentityFile).Path
    $options += @('-i', $key, '-o', 'IdentitiesOnly=yes')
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
Write-Host '[1/4] Checking the local WSL project and SSH target...'
$checkSource = $wsl + @('--cd', '/opt/aslung-local-test', '--exec', 'test', '-f', '.env.ubuntu')
Invoke-Checked -Program wsl.exe -Arguments $checkSource
$helper = Join-Path $PSScriptRoot 'sync_ubuntu_data.sh'
if (!(Test-Path -LiteralPath $helper -PathType Leaf)) { throw "Update local-server on Windows. Missing: $helper" }
$remoteCheck = 'grep -qi vmware /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name 2>/dev/null || { echo "Target is not a VMware VM." >&2; exit 1; }; '
$remoteCheck += "cd '$TargetProject' || { echo 'VM checkout not found: $TargetProject' >&2; exit 1; }; "
$remoteCheck += 'test -f scripts/sync_ubuntu_data.sh || { echo "Update the VM checkout: git pull --ff-only origin local-server" >&2; exit 1; }; '
$remoteCheck += 'test -f .env.ubuntu || { echo "Deploy the Ubuntu site before restoring data." >&2; exit 1; }'
Invoke-Checked -Program ssh.exe -Arguments ($ssh + @($Target, $remoteCheck))
if ($CheckOnly) {
    Write-Host 'Preflight passed. No snapshot, upload or restore was performed.'
    return
}

try {
    Write-Host '[2/4] Creating and verifying the local SQLite and Garmin backup...'
    New-Item -ItemType Directory -Path $localStage | Out-Null
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true, $false)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($rule)
    Set-Acl -LiteralPath $localStage -AclObject $acl

    $linuxScript = (Invoke-Checked -Program wsl.exe -Arguments ($wsl + @('--exec', 'wslpath', '-a', '-u', $helper)) | Out-String).Trim()
    $linuxArchive = (Invoke-Checked -Program wsl.exe -Arguments ($wsl + @('--exec', 'wslpath', '-a', '-u', $archive)) | Out-String).Trim()
    $execute = $wsl + @('--cd', '/opt/aslung-local-test', '--exec', 'bash', $linuxScript, 'snapshot', $linuxArchive)
    Invoke-Checked -Program wsl.exe -Arguments $execute
    if (!(Test-Path -LiteralPath $archive -PathType Leaf)) { throw 'The WSL backup archive was not created.' }

    Write-Host "[3/4] Uploading the verified backup to $Target..."
    Invoke-Checked -Program ssh.exe -Arguments ($ssh + @($Target, "umask 077 && mkdir -- '$stageName'"))
    $remoteCreated = $true
    Invoke-Checked -Program scp.exe -Arguments ($scp + @($archive, "${Target}:$remoteArchive"))

    Write-Host '[4/4] Backing up the VM, restoring the database and verifying Garmin...'
    $restore = "cd '$TargetProject' && sudo bash scripts/sync_ubuntu_data.sh restore `"`$HOME/$remoteArchive`""
    Invoke-Checked -Program ssh.exe -Arguments ($ssh + @('-t', $Target, $restore))
    Write-Host 'Migration completed successfully.'
} finally {
    if ($remoteCreated) {
        try {
            Invoke-Checked -Program ssh.exe -Arguments ($ssh + @($Target, "rm -f -- '$remoteArchive' && rmdir -- '$stageName'"))
        } catch {
            Write-Warning "Remote temporary archive cleanup failed: $remoteArchive"
        }
    }
    if (Test-Path -LiteralPath $archive -PathType Leaf) { Remove-Item -LiteralPath $archive }
    if ((Test-Path -LiteralPath $localStage -PathType Container) -and !(Get-ChildItem -LiteralPath $localStage -Force)) {
        Remove-Item -LiteralPath $localStage
    }
}
