#!/usr/bin/env bash
# vendor 바이너리 설치 (git에 올리지 않음)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OS="$(uname -s)"
ARCH="$(uname -m)"

if [[ "$OS" == "Darwin" ]]; then
  PLAT=darwin
  MTX_ARCH="darwin_arm64"
  [[ "$ARCH" == "x86_64" ]] && MTX_ARCH="darwin_amd64"
elif [[ "$OS" == "Linux" ]]; then
  PLAT=linux
  MTX_ARCH="linux_arm64"
  [[ "$ARCH" == "x86_64" ]] && MTX_ARCH="linux_amd64"
else
  echo "이 스크립트는 macOS/Linux용입니다. Windows는 scripts/install-vendor.ps1 을 쓰세요."
  exit 1
fi

BIN="$ROOT/vendor/$PLAT/bin"
LIB="$ROOT/vendor/$PLAT/lib"
mkdir -p "$BIN" "$LIB"

echo "== MediaMTX =="
MTX_VER="v1.22.1"
MTX_URL="https://github.com/bluenviron/mediamtx/releases/download/${MTX_VER}/mediamtx_${MTX_VER}_${MTX_ARCH}.tar.gz"
TMP="$(mktemp -d)"
curl -fsSL "$MTX_URL" -o "$TMP/mediamtx.tgz"
tar -xzf "$TMP/mediamtx.tgz" -C "$TMP"
cp "$TMP/mediamtx" "$BIN/mediamtx"
chmod +x "$BIN/mediamtx"
rm -rf "$TMP"

echo "== ffmpeg / srt-live-transmit =="
if [[ -x /opt/homebrew/bin/ffmpeg ]]; then
  ln -sfn /opt/homebrew/bin/ffmpeg "$BIN/ffmpeg"
elif [[ -x /usr/local/bin/ffmpeg ]]; then
  ln -sfn /usr/local/bin/ffmpeg "$BIN/ffmpeg"
elif [[ -x "$BIN/ffmpeg" ]]; then
  echo "기존 vendor ffmpeg 유지"
else
  echo "경고: ffmpeg를 찾지 못했습니다. brew install ffmpeg 또는 정적 빌드를 vendor/$PLAT/bin/ffmpeg 에 두세요 (SRT 권장)."
fi

if [[ -x /opt/homebrew/bin/srt-live-transmit ]]; then
  ln -sfn /opt/homebrew/bin/srt-live-transmit "$BIN/srt-live-transmit"
elif [[ -x /usr/local/bin/srt-live-transmit ]]; then
  ln -sfn /usr/local/bin/srt-live-transmit "$BIN/srt-live-transmit"
else
  echo "경고: srt-live-transmit 없음. brew install srt 권장 (ffmpeg에 SRT가 없을 때 사용)."
fi

echo "== NDI 라이브러리 =="
if [[ -f /usr/local/lib/libndi.dylib ]]; then
  ln -sfn /usr/local/lib/libndi.dylib "$LIB/libndi.dylib"
  echo "libndi.dylib 연결됨 (NDI Tools/SDK)"
else
  echo "경고: /usr/local/lib/libndi.dylib 없음. NDI SDK 설치 후 다시 실행하세요."
fi

echo "완료: $BIN"
ls -la "$BIN"
