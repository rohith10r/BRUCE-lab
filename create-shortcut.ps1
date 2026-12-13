<#
.SYNOPSIS
    Creates the "CTF Hub" desktop shortcut (and Start Menu entry) that runs start-ctf-hub.ps1.
#>
param()

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$launcher = Join-Path $root 'start-ctf-hub.ps1'

if (-not (Test-Path $launcher)) {
    Write-Error "start-ctf-hub.ps1 not found at $launcher"
    exit 1
}

$desktop = [Environment]::GetFolderPath('Desktop')
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'CTF Hub'

$WshShell = New-Object -ComObject WScript.Shell

function New-CtfShortcut($path, $description) {
    $sc = $WshShell.CreateShortcut($path)
    # Run launcher hidden-ish: normal window so any errors are visible on failure
    $sc.TargetPath = 'powershell.exe'
    $sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$launcher`""
    $sc.WorkingDirectory = $root
    $sc.Description = $description
    # PowerShell icon
    $sc.IconLocation = 'powershell.exe,0'
    $sc.WindowStyle = 1  # normal
    $sc.Save()
    Write-Host "Created: $path" -ForegroundColor Green
}

# Desktop shortcut
$desktopLnk = Join-Path $desktop 'CTF Hub.lnk'
New-CtfShortcut $desktopLnk 'Start CTF Hub (API + web) and open the browser'

# Start Menu shortcut
if (-not (Test-Path $startMenu)) {
    New-Item -ItemType Directory -Path $startMenu -Force | Out-Null
}
$menuLnk = Join-Path $startMenu 'CTF Hub.lnk'
New-CtfShortcut $menuLnk 'Start CTF Hub (API + web) and open the browser'

Write-Host ""
Write-Host "Done. Double-click 'CTF Hub' on your Desktop (or Start Menu) to launch." -ForegroundColor Cyan
