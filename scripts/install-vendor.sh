#!/usr/bin/env bash
# vendor 바이너리 설치 (git에 올리지 않음)
# macOS: Homebrew 심볼릭 링크는 MAS/샌드박스에서 dyld Team ID로 깨지므로
#        정적 ffmpeg(martin-riedl)를 실제 파일로 넣는다.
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

echo "== ffmpeg (정적 바이너리) =="
install_static_ffmpeg_darwin() {
  local url build_id out
  # martin-riedl macOS arm64/amd64 정적 빌드 (시스템 프레임워크만 링크, Homebrew 없음)
  if [[ "$ARCH" == "arm64" ]]; then
    build_id="1756401489_8.0"
    url="https://ffmpeg.martin-riedl.de/download/macos/arm64/${build_id}/ffmpeg.zip"
  else
    build_id="1756401489_8.0"
    url="https://ffmpeg.martin-riedl.de/download/macos/amd64/${build_id}/ffmpeg.zip"
  fi
  out="$(mktemp -d)"
  echo "다운로드: $url"
  if ! curl -fsSL "$url" -o "$out/ffmpeg.zip"; then
    echo "경고: 정적 ffmpeg 다운로드 실패. 기존 vendor 유지 또는 brew 복사 시도."
    rm -rf "$out"
    return 1
  fi
  unzip -qo "$out/ffmpeg.zip" -d "$out"
  local ff
  ff="$(find "$out" -type f -name ffmpeg | head -1)"
  if [[ -z "$ff" || ! -x "$ff" ]]; then
    echo "경고: zip 안에 ffmpeg 없음"
    rm -rf "$out"
    return 1
  fi
  # Homebrew 의존이 남아 있으면 거부
  if otool -L "$ff" 2>/dev/null | grep -qi homebrew; then
    echo "경고: 받은 ffmpeg가 Homebrew에 의존합니다 — 설치 중단"
    rm -rf "$out"
    return 1
  fi
  rm -f "$BIN/ffmpeg"
  cp "$ff" "$BIN/ffmpeg"
  chmod +x "$BIN/ffmpeg"
  rm -rf "$out"
  echo "정적 ffmpeg 설치됨: $BIN/ffmpeg ($(du -h "$BIN/ffmpeg" | awk '{print $1}'))"
  return 0
}

if [[ "$PLAT" == "darwin" ]]; then
  if ! install_static_ffmpeg_darwin; then
    if [[ -x "$BIN/ffmpeg" ]] && ! otool -L "$BIN/ffmpeg" 2>/dev/null | grep -qi homebrew; then
      echo "기존 vendor 정적 ffmpeg 유지"
    else
      echo "경고: MAS용 정적 ffmpeg가 없습니다. brew ffmpeg를 복사하면 TestFlight에서 dyld로 실패합니다."
    fi
  fi
else
  # Linux: 있으면 유지, 없으면 PATH에서 복사
  if [[ ! -x "$BIN/ffmpeg" ]]; then
    if command -v ffmpeg >/dev/null 2>&1; then
      cp "$(command -v ffmpeg)" "$BIN/ffmpeg"
      chmod +x "$BIN/ffmpeg"
    else
      echo "경고: ffmpeg 없음"
    fi
  fi
fi

if [[ "$PLAT" == "darwin" ]]; then
  if [[ -x /opt/homebrew/bin/srt-live-transmit ]]; then
    # 선택: 정적 ffmpeg에 SRT가 있으면 불필요. 있으면 실제 파일로 복사(심볼릭 X).
    cp -f /opt/homebrew/bin/srt-live-transmit "$BIN/srt-live-transmit" 2>/dev/null || true
    chmod +x "$BIN/srt-live-transmit" 2>/dev/null || true
  elif [[ -x /usr/local/bin/srt-live-transmit ]]; then
    cp -f /usr/local/bin/srt-live-transmit "$BIN/srt-live-transmit" 2>/dev/null || true
  fi
fi

echo "== NDI 라이브러리 =="
if [[ -f /usr/local/lib/libndi.dylib ]]; then
  # 심볼릭 링크가 아니라 실제 파일을 넣어야 MAS 샌드박스에서 로드됨
  rm -f "$LIB/libndi.dylib"
  cp -f /usr/local/lib/libndi.dylib "$LIB/libndi.dylib"
  echo "libndi.dylib 복사됨 (NDI Tools/SDK)"
elif [[ -f "$LIB/libndi.dylib" ]]; then
  echo "기존 vendor libndi.dylib 유지"
else
  echo "경고: /usr/local/lib/libndi.dylib 없음. NDI SDK 설치 후 다시 실행하세요."
fi

echo "완료: $BIN"
ls -la "$BIN"
# 빠른 건강 검사
if [[ -x "$BIN/ffmpeg" ]]; then
  if "$BIN/ffmpeg" -hide_banner -version >/dev/null 2>&1; then
    echo "ffmpeg -version OK"
    "$BIN/ffmpeg" -hide_banner -protocols 2>&1 | tr ' ' '\n' | grep -E '^rtmp$' >/dev/null && echo "rtmp OK" || echo "경고: rtmp 프로토콜 없음"
  else
    echo "경고: ffmpeg 실행 실패 (dyld/권한 확인)"
  fi
fi
