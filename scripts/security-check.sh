#!/usr/bin/env bash
# Bruce Lab — security regression check (Bash version for CI / Linux)
# Runs: npm test, checks for common security issues, validates config

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

REPO_ROOT="/mnt/c/Users/ROHITH/bruce-lab"
cd "$REPO_ROOT"

PASS=0
FAIL=0
WARN=0

check() {
  local name="$1"
  local cmd="$2"
  echo -n "Checking $name... "
  if eval "$cmd" >/dev/null 2>&1; then
    echo -e "${GREEN}PASS${NC}"
    PASS=$((PASS+1))
  else
    echo -e "${RED}FAIL${NC}"
    FAIL=$((FAIL+1))
  fi
}

warn() {
  local name="$1"
  local cmd="$2"
  echo -n "Checking $name... "
  if eval "$cmd" >/dev/null 2>&1; then
    echo -e "${GREEN}PASS${NC}"
    PASS=$((PASS+1))
  else
    echo -e "${YELLOW}WARN${NC} (non-fatal)"
    WARN=$((WARN+1))
  fi
}

echo "=== Bruce Lab Security Regression Check ==="
echo ""

# 1. Unit tests pass
check "npm test (6 security tests)" "npm test 2>&1 | grep -q 'pass\s\+6'"

# 2. No hardcoded secrets in source (basic grep)
warn "No hardcoded API keys/secrets" '! grep -rE "(api[_-]?key|secret|password|token)\s*[:=]\s*[\"'"'"'][a-zA-Z0-9_-]{10,}[\"'"'"']" apps/ --include="*.js" --include="*.ts" --include="*.jsx" --include="*.tsx"'

# 3. CORS origin allowlist in use
check "CORS origin allowlist registered" 'grep -q "allow\.origins\.has" apps/server/src/index.js'

# 4. Host/Origin hook on all requests
check "Host/Origin onRequest hook" 'grep -q "app.addHook.*onRequest" apps/server/src/index.js'

# 5. WebSocket origin check
check "WebSocket origin validation" 'grep -q "isAllowedOrigin" apps/server/src/terminal.js'

# 6. Terminal command scrubEnv
check "Terminal scrubs env secrets" 'grep -q "scrubEnv" apps/server/src/terminal.js'

# 7. Docker binds to 127.0.0.1 (not 0.0.0.0 in prod compose)
warn "Production compose binds to 127.0.0.1" 'grep -q "127.0.0.1" docker-compose.yml'

# 8. No eval/Function in source (basic)
warn "No eval/Function constructor" '! grep -rE "eval\(|new Function\(" apps/ --include="*.js" --include="*.ts"'

# 9. Package-lock.json exists
check "package-lock.json present" 'test -f package-lock.json'

# 10. .gitignore excludes .env and node_modules
check ".gitignore has .env" 'grep -qP "(?m)^\.env\s*$" .gitignore'
check ".gitignore has node_modules" 'grep -qP "(?m)^node_modules\s*/?$" .gitignore'

echo ""
echo "=== Summary ==="
echo -e "${GREEN}Passed:${NC} $PASS"
echo -e "${RED}Failed:${NC} $FAIL"
echo -e "${YELLOW}Warnings:${NC} $WARN"

if [ $FAIL -gt 0 ]; then
  echo -e "${RED}SECURITY CHECK FAILED${NC}"
  exit 1
fi
echo -e "${GREEN}ALL CHECKS PASSED${NC}"
exit 0
