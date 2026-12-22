#!/bin/bash
# 맥미니에서 Bridge 로그인 서버를 켭니다. 계정 파일은 secrets/ 에만 있습니다.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [[ ! -f secrets/login-accounts.json ]]; then
  echo "secrets/login-accounts.json 이 없습니다. 계정 파일을 먼저 만드세요."
  exit 1
fi
exec node server/login-server.mjs
