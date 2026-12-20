#!/usr/bin/env bash
# Direct 모드 MediaMTX만 기동 (Electron UI 없이 포트 확인/시험용)
# Bridge는 :9997 API로 path ready를 본다. Homebrew mediamtx(api:false)가
# :1935 를 점유 중이면 이 스크립트 전에: brew services stop mediamtx
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if lsof -nP -iTCP:1935 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "경고: :1935 이미 LISTEN 중. brew MediaMTX면: brew services stop mediamtx" >&2
fi
pkill -f "$ROOT/vendor/darwin/bin/mediamtx" 2>/dev/null || true
sleep 0.3
exec "$ROOT/vendor/darwin/bin/mediamtx" "$ROOT/relay/mediamtx.direct.yml"
