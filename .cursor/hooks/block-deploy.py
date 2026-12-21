#!/usr/bin/env python3
"""beforeShellExecution: block TestFlight / ASC / APK deploy commands until user says 배포해."""
import json, re, sys

DENY_RE = re.compile(
    r"""(?ix)
    testflight-upload
    | mas-deep-sign-and-upload
    | control-testflight-upload
    | ios-member-testflight-upload
    | mac-testflight-upload
    | ios-testflight-upload
    | mobile:ios:testflight
    | member:mobile:ios:testflight
    | pack:mas\b
    | electron-builder\s+[^\n]*\bmas\b
    | altool\s+[^\n]*--upload-app
    | xcrun\s+altool
    | notarytool\s+submit
    | \btransporter\b
    | fastlane\s+(beta|release|upload|deliver|pilot|supply)
    | assembleRelease
    | bundleRelease
    | bundletool\b
    | productbuild\b
    | xcodebuild\s+[^\n]*\barchive\b
    | xcodebuild\s+[^\n]*-exportArchive
    | flutter\s+build\s+(ipa|apk|appbundle)
    """
)

ALLOW_ENV = "CURSOR_ALLOW_DEPLOY"

def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        data = {}
    cmd = data.get("command") or data.get("command_line") or ""
    import os
    if os.environ.get(ALLOW_ENV) in ("1", "true", "YES", "yes"):
        print(json.dumps({"permission": "allow"}))
        return
    if DENY_RE.search(cmd):
        msg = "사용자 배포 승인 필요"
        print(json.dumps({
            "permission": "deny",
            "user_message": msg,
            "agent_message": msg + " — 「배포해」라고 명시한 뒤에만 TestFlight/ASC/APK 업로드·릴리즈 빌드를 실행하세요. (임시 허용: CURSOR_ALLOW_DEPLOY=1)",
        }, ensure_ascii=False))
        return
    print(json.dumps({"permission": "allow"}))

if __name__ == "__main__":
    main()
