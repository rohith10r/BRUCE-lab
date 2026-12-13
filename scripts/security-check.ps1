<#
.SYNOPSIS
    Bruce Lab — security regression check (PowerShell version for Windows)
.DESCRIPTION
    Runs npm test, checks for common security issues, validates config.
    Mirrors scripts/security-check.sh for cross-platform CI.
#>

$ErrorActionPreference = 'Stop'

$Pass = 0
$Fail = 0
$Warn = 0

function Check($name, $scriptBlock) {
    Write-Host "Checking $name... " -NoNewline
    try {
        $result = & $scriptBlock
        if ($result) {
            Write-Host "PASS" -ForegroundColor Green
            $script:Pass++
        } else {
            Write-Host "FAIL" -ForegroundColor Red
            $script:Fail++
        }
    } catch {
        Write-Host "FAIL ($($_.Exception.Message))" -ForegroundColor Red
        $script:Fail++
    }
}

function Warn($name, $scriptBlock) {
    Write-Host "Checking $name... " -NoNewline
    try {
        $result = & $scriptBlock
        if ($result) {
            Write-Host "PASS" -ForegroundColor Green
            $script:Pass++
        } else {
            Write-Host "WARN (non-fatal)" -ForegroundColor Yellow
            $script:Warn++
        }
    } catch {
        Write-Host "WARN (non-fatal)" -ForegroundColor Yellow
        $script:Warn++
    }
}

Write-Host "=== Bruce Lab Security Regression Check ==="
Write-Host ""

# 1. npm test (6 security tests)
Check "npm test (6 security tests)" { (npm test 2>&1) -match 'pass\s+6' }

# 2. No hardcoded secrets (basic)
Warn "No hardcoded API keys/secrets" {
    $matches = Get-ChildItem apps -Recurse -Include *.js,*.ts,*.jsx,*.tsx -ErrorAction SilentlyContinue |
        Select-String -Pattern '(api[_-]?key|secret|password|token)\s*[:=]\s*["'"'"'][a-zA-Z0-9_-]{10,}["'"'"']' -ErrorAction SilentlyContinue
    $matches.Count -eq 0
}

# 3. CORS origin allowlist (checks for allow.origins.has usage)
Check "CORS origin allowlist registered" {
    $content = Get-Content apps/server/src/index.js -Raw
    $content -match 'allow\.origins\.has'
}

# 4. Host/Origin hook
Check "Host/Origin onRequest hook" {
    $content = Get-Content apps/server/src/index.js -Raw
    $content -match 'app\.addHook\("onRequest"'
}

# 5. WebSocket origin check
Check "WebSocket origin validation" {
    $content = Get-Content apps/server/src/terminal.js -Raw
    $content -match 'isAllowedOrigin'
}

# 6. Terminal command scrubEnv
Check "Terminal scrubs env secrets" {
    $content = Get-Content apps/server/src/terminal.js -Raw
    $content -match 'scrubEnv'
}

# 7. Production compose binds to 127.0.0.1
Warn "Production compose binds to 127.0.0.1" {
    $content = Get-Content docker-compose.yml -Raw
    $content -match '127\.0\.0\.1'
}

# 8. No eval/Function
Warn "No eval/Function constructor" {
    $matches = Get-ChildItem apps -Recurse -Include *.js,*.ts -ErrorAction SilentlyContinue |
        Select-String -Pattern 'eval\(|new Function\(' -ErrorAction SilentlyContinue
    $matches.Count -eq 0
}

# 9. package-lock.json
Check "package-lock.json present" { Test-Path "package-lock.json" }

# 10. .gitignore
Check ".gitignore has .env" { (Get-Content .gitignore -Raw) -match '(?m)^\.env\s*$' }
Check ".gitignore has node_modules" { (Get-Content .gitignore -Raw) -match '(?m)^node_modules\s*/?$' }

Write-Host ""
Write-Host "=== Summary ==="
Write-Host "Passed: $Pass" -ForegroundColor Green
Write-Host "Failed: $Fail" -ForegroundColor Red
Write-Host "Warnings: $Warn" -ForegroundColor Yellow

if ($Fail -gt 0) {
    Write-Host "SECURITY CHECK FAILED" -ForegroundColor Red
    exit 1
}
Write-Host "ALL CHECKS PASSED" -ForegroundColor Green
exit 0
