<#
.SYNOPSIS
    Bruce Lab launcher - starts API (4781) + web (5173) and opens the browser.
.DESCRIPTION
    Native mode: the app terminal spawns your real WSL Kali (wsl.exe -d kali-linux).
    Safe to re-run: kills anything already listening on 4781/5173 first.
#>
param([switch]$NoBrowser)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverDir = Join-Path $root 'apps\server'
$webDir = Join-Path $root 'apps\web'

Write-Host "Bruce Lab launcher" -ForegroundColor Cyan
Write-Host "Root: $root"

# --- free ports ---
Write-Host "Cleaning up processes on ports 4781, 5173..." -ForegroundColor Yellow
foreach ($port in 4781, 5173) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique |
        ForEach-Object {
            try { Stop-Process -Id $_ -Force -ErrorAction Stop; Write-Host "  killed PID $_ on :$port" } catch {}
        }
}
Start-Sleep -Seconds 1

# --- start API server (separate console window) ---
Write-Host "Starting API server (port 4781)..." -ForegroundColor Green
Start-Process -FilePath 'cmd.exe' `
    -ArgumentList '/k', "cd /d `"$serverDir`" && node src/index.js" `
    -WorkingDirectory $serverDir -WindowStyle Normal

# --- start web (Vite, separate console window) ---
Write-Host "Starting web UI (port 5173)..." -ForegroundColor Green
Start-Process -FilePath 'cmd.exe' `
    -ArgumentList '/k', "cd /d `"$webDir`" && npx vite --port 5173 --host 127.0.0.1" `
    -WorkingDirectory $webDir -WindowStyle Normal

# --- wait for health (fail fast: connection refused is immediate) ---
Write-Host "Waiting for API health..." -ForegroundColor Yellow
$ok = $false
for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $r = Invoke-WebRequest -Uri 'http://127.0.0.1:4781/api/health' -UseBasicParsing -TimeoutSec 1
        if ($r.StatusCode -eq 200) { $ok = $true; break }
    } catch {}
}
if ($ok) {
    Write-Host "API healthy." -ForegroundColor Green
} else {
    Write-Host "API did not become healthy in 20s - check the API window." -ForegroundColor Red
}

# --- wait for web then open browser ---
if (-not $NoBrowser) {
    Write-Host "Waiting for web UI..." -ForegroundColor Yellow
    $webOk = $false
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5173/' -UseBasicParsing -TimeoutSec 1
            if ($r.StatusCode -eq 200) { $webOk = $true; break }
        } catch {}
    }
    if ($webOk) {
        Start-Process 'http://localhost:5173'
        Write-Host "Opened http://localhost:5173" -ForegroundColor Cyan
    } else {
        Write-Host "Web UI not up yet - open http://localhost:5173 manually." -ForegroundColor Red
    }
}

Write-Host ""
Write-Host "Two console windows hold the servers - keep them open." -ForegroundColor Gray
Write-Host "Close them to stop Bruce Lab." -ForegroundColor Gray

