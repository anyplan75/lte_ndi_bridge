#!/usr/bin/env bash
# Electron MAS 앱을 프로비저닝에 있는 Mac App Distribution 인증서로
# 중첩 리소스(.pak/.nib/.asar)·헬퍼·프레임워크까지 깊게 재서명 후 pkg 업로드.
set -euo pipefail

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# iOS Apple Distribution 이 잡히지 않도록 환경 정리
unset CSC_NAME CSC_LINK CSC_KEY_PASSWORD || true

APP="${APP:-$ROOT/release/mas-arm64/LTE-NDI-Bridge.app}"
PROF="$ROOT/build/mac_app_store.provisionprofile"
IDENT_APP="3rd Party Mac Developer Application: JUN CHO (ZJYZ656BL8)"
IDENT_INST="3rd Party Mac Developer Installer: JUN CHO (ZJYZ656BL8)"
TEAM="ZJYZ656BL8"
BUNDLE="com.anyplan.lte-ndi-bridge"
PKG="$ROOT/release/LTE-NDI-Bridge-0.1.0-mas-arm64.pkg"
BUILD_VERSION="${BUILD_VERSION:-2}"

redact() {
  python3 -c 'import sys,re
t=sys.stdin.read()
t=re.sub(r"(apiKey\s+)\S+",r"\1[redacted]",t)
t=re.sub(r"(apiIssuer\s+)\S+",r"\1[redacted]",t)
t=re.sub(r"AuthKey_[A-Za-z0-9]+\.p8","AuthKey_[redacted].p8",t)
sys.stdout.write(t)'
}

if [[ ! -d "$APP" ]]; then
  echo "앱이 없습니다. 먼저 electron-builder --mac mas 로 패키징하세요." >&2
  exit 1
fi

# entitlements
ENT_APP=$(mktemp /tmp/mas-app-XXXX.plist)
ENT_INH=$(mktemp /tmp/mas-inh-XXXX.plist)
cat > "$ENT_APP" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.application-identifier</key><string>${TEAM}.${BUNDLE}</string>
  <key>com.apple.developer.team-identifier</key><string>${TEAM}</string>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
  <key>com.apple.security.network.client</key><true/>
  <key>com.apple.security.network.server</key><true/>
  <key>com.apple.security.files.user-selected.read-write</key><true/>
</dict></plist>
EOF
cat > "$ENT_INH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.inherit</key><true/>
</dict></plist>
EOF

sign_file() {
  local f="$1"
  local ent="${2:-}"
  local id="${3:-}"
  local args=(--force --sign "$IDENT_APP" --timestamp)
  [[ -n "$ent" ]] && args+=(--entitlements "$ent")
  [[ -n "$id" ]] && args+=(--identifier "$id")
  # resources/generic: no --options runtime required; binaries: add runtime
  if file "$f" 2>/dev/null | grep -q 'Mach-O'; then
    args+=(--options runtime)
  fi
  codesign "${args[@]}" "$f" >/dev/null
}

echo "== Min OS 12.0 =="
/usr/libexec/PlistBuddy -c 'Set :LSMinimumSystemVersion 12.0' "$APP/Contents/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c 'Add :LSMinimumSystemVersion string 12.0' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${BUILD_VERSION}" "$APP/Contents/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string ${BUILD_VERSION}" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleShortVersionString 0.1.0' "$APP/Contents/Info.plist" 2>/dev/null || true

echo "== Embed provision =="
cp -f "$PROF" "$APP/Contents/embedded.provisionprofile"

echo "== Sign nested resource files (pak/nib/asar/bin/dylib) with Mac App Distribution =="
# Innermost resources first
while IFS= read -r -d '' f; do
  base=$(basename "$f")
  id="${base%.*}"
  [[ -z "$id" ]] && id="resource"
  sign_file "$f" "" "$id" || true
done < <(find "$APP" \( -name '*.pak' -o -name '*.nib' -o -name '*.asar' -o -name '*.dylib' -o -name '*.so' -o -name '*.node' \) -type f -print0)

# Vendor executables
while IFS= read -r -d '' f; do
  sign_file "$f" "$ENT_APP" "$(basename "$f")"
done < <(find "$APP/Contents/Resources/vendor" -type f -perm +111 -print0 2>/dev/null)

echo "== Sign helper apps =="
while IFS= read -r -d '' helper; do
  if [[ -f "$helper/Contents/Info.plist" ]]; then
    /usr/libexec/PlistBuddy -c 'Set :LSMinimumSystemVersion 12.0' "$helper/Contents/Info.plist" 2>/dev/null \
      || /usr/libexec/PlistBuddy -c 'Add :LSMinimumSystemVersion string 12.0' "$helper/Contents/Info.plist" 2>/dev/null || true
  fi
  # helpers get inherit entitlements
  codesign --force --sign "$IDENT_APP" --entitlements "$ENT_INH" --timestamp --options runtime "$helper"
done < <(find "$APP" -name '*.app' ! -path "$APP" -print0)

echo "== Sign frameworks (Versions/A then framework) =="
while IFS= read -r -d '' fw; do
  if [[ -d "$fw/Versions/A" ]]; then
    codesign --force --sign "$IDENT_APP" --entitlements "$ENT_INH" --timestamp --options runtime "$fw/Versions/A" 2>/dev/null || true
  fi
  codesign --force --sign "$IDENT_APP" --entitlements "$ENT_INH" --timestamp --options runtime "$fw"
done < <(find "$APP/Contents/Frameworks" -name '*.framework' -print0 2>/dev/null)

echo "== Sign main app =="
codesign --force --sign "$IDENT_APP" --entitlements "$ENT_APP" --timestamp --options runtime \
  --identifier "$BUNDLE" "$APP"

echo "== Verify authorities (must be 3rd Party Mac Developer Application) =="
bad=0
for f in \
  "$APP/Contents/Resources/app.asar" \
  "$APP/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/en.lproj/locale.pak" \
  "$APP/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/MainMenu.nib" \
  "$APP/Contents/MacOS/LTE-NDI-Bridge"
 do
  auth=$(codesign -dv --verbose=2 "$f" 2>&1 | awk -F= '/^Authority=/{print $2; exit}')
  echo "  $auth  <=  $(basename "$f")"
  if [[ "$auth" != "3rd Party Mac Developer Application: JUN CHO (ZJYZ656BL8)" ]]; then
    echo "WRONG_CERT: $f -> $auth" >&2
    bad=1
  fi
done
[[ "$bad" -eq 0 ]] || exit 2

codesign -vv --deep --strict "$APP" 2>&1 | tail -5

echo "== productbuild via temp keychain =="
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
rm -f "$ENT_APP" "$ENT_INH"

if echo "$out" | grep -q 'UPLOAD SUCCEEDED'; then
  echo "UPLOAD_OK"
  exit 0
fi
echo "UPLOAD_NOT_ACCEPTED" >&2
exit 1
