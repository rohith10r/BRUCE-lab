<#
.SYNOPSIS
    CTF Hub — security regression check (PowerShell version for Windows)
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
        if (& $scriptBlock) {
            Write-Host "PASS" -ForegroundColor Green
            $Pass++
        } else {
            Write-Host "FAIL" -ForegroundColor Red
            $Fail++
        }
    } catch {
        Write-Host "FAIL ($($_.Exception.Message))" -ForegroundColor Red
        $Fail++
    }
}

function Warn($name, $scriptBlock) {
    Write-Host "Checking $name... " -NoNewline
    try {
        if (& $scriptBlock) {
            Write-Host "PASS" -ForegroundColor Green
            $Pass++
        } else {
            Write-Host "WARN (non-fatal)" -ForegroundColor Yellow
            $Warn++
        }
    } catch {
        Write-Host "WARN (non-fatal)" -ForegroundColor Yellow
        $Warn++
    }
}

Write-Host "=== CTF Hub Security Regression Check ==="
Write-Host ""

# 1. npm test (6 security tests)
Check "npm test (6 security tests)" { (npm test 2>&1 | Select-String "pass\s+6").Length -gt 0 }

# 2. No hardcoded secrets (basic)
Warn "No hardcoded API keys/secrets" {
    $matches = Get-ChildItem apps -Recurse -Include *.js,*.ts,*.jsx,*.tsx |
        Select-String -Pattern '(api[_-]?key|secret|password|token)\s*[:=]\s*["'"'"'][a-zA-Z0-9_-]{10,}["'"'"']'
    $matches.Count -eq 0
}

# 3. CORS origin allowlist
Check "CORS origin allowlist registered" {
    (Get-Content apps/server/src/index.js) -match 'origin.*allow.*buildAllowlist'
}

# 4. Host/Origin hook
Check "Host/Origin onRequest hook" {
    (Get-Content apps/server/src/index.js) -match 'app\.addHook\("onRequest"'
}

# 5. WebSocket origin check
Check "WebSocket origin validation" {
    (Get-Content apps/server/src/terminal.js) -match 'isAllowedOrigin'
}

# 6. Terminal command scrubEnv
Check "Terminal scrubs env secrets" {
    (Get-Content apps/server/src/terminal.js) -match 'scrubEnv'
}

# 7. Production compose binds to 127.0.0.1
Warn "Production compose binds to 127.0.0.1" {
    (Get-Content docker-compose.yml) -match '127\.0\.0\.1'
}

# 8. No eval/Function
Warn "No eval/Function constructor" {
    $matches = Get-ChildItem apps -Recurse -Include *.js,*.ts | Select-String -Pattern 'eval\(|new Function\('
    $matches.Count -eq 0
}

# 9. package-lock.json
Check "package-lock.json present" { Test-Path "package-lock.json" }

# 10. .gitignore
Check ".gitignore has .env" { (Get-Content .gitignore) -match '^\.env$' }
Check ".gitignore has node_modules" { (Get-Content .gitignore) -match '^node_modules' }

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