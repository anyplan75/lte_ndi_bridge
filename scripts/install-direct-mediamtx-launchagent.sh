#!/usr/bin/env bash
# Mac TestFlight(MAS)는 샌드박스 때문에 vendor MediaMTX spawn 이 막힐 수 있음.
# LocalRelay는 TCP 1935 이 이미 열려 있으면 외부 프로세스를 채택함.
# 이 스크립트는 로그인 시 Direct MediaMTX 를 자동 기동하는 LaunchAgent 를 설치합니다.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$ROOT/vendor/darwin/bin/mediamtx"
CFG="$ROOT/relay/mediamtx.direct.yml"
LABEL="com.anyplan.lte-ndi-bridge.mediamtx-direct"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG="$HOME/Library/Logs/lte-ndi-bridge-mediamtx-direct.log"

if [[ ! -x "$BIN" ]]; then
  echo "MediaMTX 바이너리가 없습니다: $BIN" >&2
  echo "먼저 scripts/install-vendor.sh 를 실행하세요." >&2
  exit 1
fi
if [[ ! -f "$CFG" ]]; then
  echo "Direct 설정이 없습니다: $CFG" >&2
  exit 1
fi

mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"

# 기존 로드 해제 후 재설치
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl unload "$PLIST" 2>/dev/null || true

cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${BIN}</string>
    <string>${CFG}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG}</string>
  <key>StandardErrorPath</key>
  <string>${LOG}</string>
  <key>WorkingDirectory</key>
  <string>${ROOT}</string>
</dict>
</plist>
EOF

launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load "$PLIST"
sleep 0.5
if lsof -nP -iTCP:1935 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "OK: MediaMTX Direct LISTEN :1935 (LaunchAgent ${LABEL})"
  echo "로그: ${LOG}"
else
  echo "경고: 1935 가 아직 안 열렸습니다. 로그를 확인하세요: ${LOG}" >&2
  exit 1
fi
