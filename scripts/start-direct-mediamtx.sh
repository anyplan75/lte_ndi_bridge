#!/usr/bin/env bash
# Direct 모드 MediaMTX만 기동 (Electron UI 없이 포트 확인/시험용)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
pkill -f "$ROOT/vendor/darwin/bin/mediamtx" 2>/dev/null || true
sleep 0.3
exec "$ROOT/vendor/darwin/bin/mediamtx" "$ROOT/relay/mediamtx.direct.yml"
