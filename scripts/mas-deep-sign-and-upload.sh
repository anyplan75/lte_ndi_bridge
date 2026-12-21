#!/usr/bin/env bash
# Electron MAS: 중첩 리소스·헬퍼까지 Mac App Distribution + 각 헬퍼 프로비저닝으로 재서명 후 업로드.
# 작업 루트: ~/Dev/NDI Bridge/lte_ndi_bridge
set -euo pipefail

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

unset CSC_NAME CSC_LINK CSC_KEY_PASSWORD || true

APP="${APP:-$ROOT/release/mas-arm64/LTE-NDI-Bridge.app}"
PROF_MAIN="$ROOT/build/mac_app_store.provisionprofile"
PROF_DIR="$ROOT/build/helper-profiles"
# MacBook 등: "3rd Party Mac Developer Application" 없으면 Apple Distribution 사용
if security find-identity -v -p codesigning 2>/dev/null | grep -q '3rd Party Mac Developer Application: JUN CHO'; then
  IDENT_APP="3rd Party Mac Developer Application: JUN CHO (ZJYZ656BL8)"
else
  IDENT_APP="Apple Distribution: JUN CHO (ZJYZ656BL8)"
fi
IDENT_INST="3rd Party Mac Developer Installer: JUN CHO (ZJYZ656BL8)"
TEAM="ZJYZ656BL8"
echo "IDENT_APP=$IDENT_APP"
BUNDLE="com.anyplan.lte-ndi-bridge"
PKG="$ROOT/release/LTE-NDI-Bridge-0.1.0-mas-arm64.pkg"
BUILD_VERSION="${BUILD_VERSION:-}"
if [[ -z "$BUILD_VERSION" ]]; then
  BUILD_VERSION=$(node -p "require('./package.json').build.buildVersion" 2>/dev/null || true)
fi
BUILD_VERSION="${BUILD_VERSION:-16}"

redact() {
  python3 -c 'import sys,re
t=sys.stdin.read()
t=re.sub(r"(apiKey\s+)\S+",r"\1[redacted]",t)
t=re.sub(r"(apiIssuer\s+)\S+",r"\1[redacted]",t)
t=re.sub(r"AuthKey_[A-Za-z0-9]+\.p8","AuthKey_[redacted].p8",t)
sys.stdout.write(t)'
}

if [[ ! -d "$APP" ]]; then
  echo "앱 없음: $APP — 먼저 npm run pack:mas 하세요." >&2
  exit 1
fi

make_ent() {
  local out="$1" app_id="$2" inherit="$3"
  if [[ "$inherit" == "1" ]]; then
    # 도우미: inherit + JIT만. 네트워크/앱그룹 재기재·disable-library-validation 금지.
    cat > "$out" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.application-identifier</key><string>${TEAM}.${app_id}</string>
  <key>com.apple.developer.team-identifier</key><string>${TEAM}</string>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.inherit</key><true/>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
</dict></plist>
EOF
  else
    # 메인: application-groups로 MachPortRendezvous 허용 (macOS 26 TF 즉시종료 방지)
    cat > "$out" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.application-identifier</key><string>${TEAM}.${app_id}</string>
  <key>com.apple.developer.team-identifier</key><string>${TEAM}</string>
  <key>com.apple.security.application-groups</key>
  <array><string>${TEAM}.${BUNDLE}</string></array>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.network.client</key><true/>
  <key>com.apple.security.network.server</key><true/>
  <key>com.apple.security.files.user-selected.read-write</key><true/>
</dict></plist>
EOF
  fi
}

ENT_APP=$(mktemp /tmp/mas-app.XXXXXX)
make_ent "$ENT_APP" "$BUNDLE" 0

sign_resource() {
  local f="$1"
  local base id
  base=$(basename "$f")
  id="${base%.*}"
  [[ -z "$id" || "$id" == "$base" ]] && id="resource"
  # generic resources: no runtime option
  if file "$f" 2>/dev/null | grep -q 'Mach-O'; then
    codesign --force --sign "$IDENT_APP" --timestamp --options runtime --identifier "$id" "$f" >/dev/null
  else
    codesign --force --sign "$IDENT_APP" --timestamp --identifier "$id" "$f" >/dev/null
  fi
}

echo "== Info.plist MinOS 12 / build $BUILD_VERSION / ElectronTeamID =="
/usr/libexec/PlistBuddy -c 'Set :LSMinimumSystemVersion 12.0' "$APP/Contents/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c 'Add :LSMinimumSystemVersion string 12.0' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${BUILD_VERSION}" "$APP/Contents/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string ${BUILD_VERSION}" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleShortVersionString 0.1.0' "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :ElectronTeamID ${TEAM}" "$APP/Contents/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :ElectronTeamID string ${TEAM}" "$APP/Contents/Info.plist"

echo "== Main provision =="
cp -f "$PROF_MAIN" "$APP/Contents/embedded.provisionprofile"

echo "== Sign nested resources (contested types + any already-signed blob) =="
# ITMS-90284: resources signed with wrong cert — resign with Mac App Distribution.
# Do NOT newly sign plain assets (js/json/png); only resign if already signed or contested type.
while IFS= read -r -d '' f; do
  [[ -f "$f" ]] || continue
  case "$f" in
    *.provisionprofile|*/Info.plist|*/PkgInfo) continue ;;
    */Contents/MacOS/*) continue ;;
  esac
  base=$(basename "$f")
  contested=0
  case "$base" in
    *.pak|*.nib|*.asar|*.dat|*.bin|*.icns|*.dylib|*.so|*.node|icudtl.dat|electron.icns|v8_context_snapshot*) contested=1 ;;
  esac
  already=0
  if codesign -d "$f" >/dev/null 2>&1; then already=1; fi
  if [[ "$contested" -eq 1 || "$already" -eq 1 ]]; then
    sign_resource "$f" || true
  fi
done < <(find "$APP" -type f -print0)

echo "== Vendor binaries (sandbox+inherit, NO application-identifier) =="
# 90296: sandbox 필수 / 90885: app-id 있으면 전용 프로비저닝 필요 → inherit만 사용
ENT_VENDOR=$(mktemp /tmp/mas-vendor.XXXXXX)
cat > "$ENT_VENDOR" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.inherit</key><true/>
</dict></plist>
EOF
if [[ -d "$APP/Contents/Resources/vendor" ]]; then
  while IFS= read -r -d '' f; do
    if file "$f" 2>/dev/null | grep -q 'Mach-O'; then
      codesign --force --sign "$IDENT_APP" --entitlements "$ENT_VENDOR" --timestamp --options runtime \
        --identifier "$(basename "$f")" "$f"
    fi
  done < <(find "$APP/Contents/Resources/vendor" -type f -print0)
fi
rm -f "$ENT_VENDOR"

echo "== Helper apps: embed profiles + sign =="
# bash 3.2 호환: case로 프로파일 경로 매핑 (associative array 금지)
helper_profile_for() {
  case "$1" in
    com.anyplan.lte-ndi-bridge.helper) echo "$PROF_DIR/com.anyplan.lte-ndi-bridge.helper.provisionprofile" ;;
    com.anyplan.lte-ndi-bridge.helper.Renderer) echo "$PROF_DIR/com.anyplan.lte-ndi-bridge.helper.Renderer.provisionprofile" ;;
    com.anyplan.lte-ndi-bridge.helper.GPU) echo "$PROF_DIR/com.anyplan.lte-ndi-bridge.helper.GPU.provisionprofile" ;;
    com.anyplan.lte-ndi-bridge.helper.Plugin) echo "$PROF_DIR/com.anyplan.lte-ndi-bridge.helper.Plugin.provisionprofile" ;;
    com.anyplan.lte-ndi-bridge.loginhelper) echo "$PROF_DIR/com.anyplan.lte-ndi-bridge.loginhelper.provisionprofile" ;;
    *) echo "" ;;
  esac
}

while IFS= read -r -d '' helper; do
  [[ "$helper" == "$APP" ]] && continue
  bid=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$helper/Contents/Info.plist" 2>/dev/null || true)
  echo "  helper: $bid"
  hp=$(helper_profile_for "$bid")
  if [[ -n "$hp" && -f "$hp" ]]; then
    cp -f "$hp" "$helper/Contents/embedded.provisionprofile"
  else
    echo "  WARN: no profile for $bid" >&2
  fi
  /usr/libexec/PlistBuddy -c 'Set :LSMinimumSystemVersion 12.0' "$helper/Contents/Info.plist" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c 'Add :LSMinimumSystemVersion string 12.0' "$helper/Contents/Info.plist" 2>/dev/null || true

  ENT_H=$(mktemp /tmp/mas-h.XXXXXX)
  make_ent "$ENT_H" "${bid:-$BUNDLE.helper}" 1
  codesign --force --sign "$IDENT_APP" --entitlements "$ENT_H" --timestamp --options runtime \
    --identifier "${bid:-helper}" "$helper"
  rm -f "$ENT_H"
done < <(find "$APP" -name '*.app' ! -path "$APP" -print0)

echo "== Frameworks =="
while IFS= read -r -d '' fw; do
  if [[ -d "$fw/Versions/A" ]]; then
    codesign --force --sign "$IDENT_APP" --timestamp --options runtime "$fw/Versions/A" 2>/dev/null || true
  fi
  codesign --force --sign "$IDENT_APP" --timestamp --options runtime "$fw"
done < <(find "$APP/Contents/Frameworks" -name '*.framework' -print0 2>/dev/null)

echo "== Main app =="
codesign --force --sign "$IDENT_APP" --entitlements "$ENT_APP" --timestamp --options runtime \
  --identifier "$BUNDLE" "$APP"

echo "== Verify contested files use Mac App Distribution =="
bad=0
for rel in \
  "Contents/Resources/app.asar" \
  "Contents/Resources/electron.icns" \
  "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/en.lproj/locale.pak" \
  "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/MainMenu.nib" \
  "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/icudtl.dat" \
  "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/v8_context_snapshot.arm64.bin" \
  "Contents/MacOS/LTE-NDI-Bridge"
 do
  f="$APP/$rel"
  [[ -e "$f" ]] || { echo "MISSING $rel" >&2; bad=1; continue; }
  # awk가 먼저 종료하면 codesign SIGPIPE(141) → pipefail로 스크립트가 죽음. 무시.
  auth=$(set +o pipefail; codesign -dv --verbose=2 "$f" 2>&1 | awk -F= '/^Authority=/{print $2; exit}') || true
  echo "  $auth  <=  $(basename "$f")"
  if [[ "$auth" != "$IDENT_APP" ]]; then
    echo "WRONG_CERT: $f -> $auth" >&2
    bad=1
  fi
done

# helpers must have embedded.provisionprofile
while IFS= read -r -d '' helper; do
  [[ "$helper" == "$APP" ]] && continue
  if [[ ! -f "$helper/Contents/embedded.provisionprofile" ]]; then
    echo "NO_PROFILE: $helper" >&2
    bad=1
  else
    echo "  OK profile $(basename "$helper")"
  fi
done < <(find "$APP" -name '*.app' -print0)

[[ "$bad" -eq 0 ]] || exit 2

codesign -vv --deep --strict "$APP" 2>&1 | tail -8

echo "== productbuild =="
KC=/tmp/lte-mas-sign.keychain-db
security delete-keychain "$KC" 2>/dev/null || true
security create-keychain -p 'lte-mas-temp' "$KC"
security set-keychain-settings -t 3600 -u "$KC"
security unlock-keychain -p 'lte-mas-temp' "$KC"
security import "$HOME/.certs-tmp-lte/mac_installer_ok.p12" -k "$KC" -P temp -A \
  -T /usr/bin/productbuild -T /usr/bin/productsign >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign:,productsign:,productbuild: -s -k 'lte-mas-temp' "$KC" >/dev/null
security list-keychains -d user -s "$KC" "$HOME/Library/Keychains/login.keychain-db"

rm -f "$PKG"
productbuild --component "$APP" /Applications --sign "$IDENT_INST" "$PKG"
ls -lh "$PKG"
mkdir -p "$ROOT/EXE/맥"
cp -f "$PKG" "$ROOT/EXE/맥/LTE-NDI-Bridge-맥-0.1.0-mas-빌드${BUILD_VERSION}.pkg"

echo "== altool upload =="
KEY_DIR="${HOME}/.appstoreconnect/private_keys"
META_FILE="$(find "$KEY_DIR" -maxdepth 1 -name '*.txt' -print -quit)"
eval "$(python3 - "$META_FILE" <<'PY'
import shlex, sys
from pathlib import Path
vals = {}
for line in Path(sys.argv[1]).read_text().splitlines():
    if "=" not in line or line.strip().startswith("#"):
        continue
    k, v = line.split("=", 1)
    vals[k.strip()] = v.strip().strip('"').strip("'")
print(f"ASC_KEY_ID={shlex.quote(vals['ASC_KEY_ID'])}")
print(f"ASC_ISSUER_ID={shlex.quote(vals['ASC_ISSUER_ID'])}")
PY
)"

set +e
out=$(xcrun altool --upload-app --type osx --file "$PKG" \
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID" 2>&1)
ec=$?
set -e
printf '%s\n' "$out" | redact
echo ALTOOL_EXIT:$ec

security list-keychains -d user -s "$HOME/Library/Keychains/login.keychain-db"
security delete-keychain "$KC" 2>/dev/null || true
rm -f "$ENT_APP"

if echo "$out" | grep -q 'UPLOAD SUCCEEDED'; then
  echo "UPLOAD_OK BUILD=$BUILD_VERSION"
  exit 0
fi
echo "UPLOAD_NOT_ACCEPTED" >&2
exit 1
