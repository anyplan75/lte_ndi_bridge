# 맥 배포 — Mac App Store / TestFlight vs 직접 배포

## 한 줄 요약

- **LTE-NDI-Bridge는 Electron 데스크톱 앱**입니다. **iOS TestFlight에는 올리지 않습니다.**
- **Mac TestFlight**는 **Mac App Store(ASC Mac) 빌드**가 있어야 합니다.
- 현장용으로 지금 쓰는 것은 `EXE/맥/*.app` · `EXE/윈도우/*-portable.exe` (직접 배포).

## 번들 ID

- `com.anyplan.lte-ndi-bridge` (Developer 등록됨, ASC 리소스 `58C66Y2N6W`)
- ASC **앱 레코드 생성은 API 키로 불가**(403 CREATE). App Store Connect 웹에서 앱을 만들어야 함.

## electron-builder 스크립트

```bash
npm run pack:mac      # 직접용 dir .app → EXE/맥
npm run pack:win      # Windows portable → EXE/윈도우
npm run pack:win-setup # Windows 설치 파일(NSIS) → EXE/윈도우
npm run pack:mas      # Mac App Store 타깃 (인증서·프로비저닝·ASC 앱 필요)
npm run pack:mac-dmg  # Developer ID + 공증용 dmg (Developer ID Application 필요)
```

## 현재 맥미니 블로커 (2026-12-12)

| 항목 | 상태 |
| --- | --- |
| ASC Mac 앱 레코드 | 없음 — API CREATE 403, 웹에서 수동 생성 필요 |
| 3rd Party Mac Developer Application | 있음 (MAS 앱 서명용) |
| 3rd Party Mac Developer Installer | **없음** — MAS `.pkg` 업로드에 필요 |
| Developer ID Application | **없음** — Gatekeeper 공증 직접 배포 불가 |
| Provisioning Profile (Mac App Store) | 없음 |
| vendor `ffmpeg` / `srt-live-transmit` | **Homebrew 심볼릭 링크** — MAS 패키지에 포함 불가·샌드박스에서 외부 경로 실행 거부 |
| `libndi.dylib` | **/usr/local 심볼릭 링크** — 동일 |
| App Sandbox | MediaMTX 포트 바인딩·자식 프로세스(ffmpeg/mediamtx)·NDI 라이브러리 로드와 **근본 충돌 가능** |

## MAS를 가려면 필요한 작업

1. Apple Developer에서 **Mac Installer Distribution** 인증서 발급·키체인 설치  
2. ASC 웹에서 앱「LTE NDI Bridge」생성 (`com.anyplan.lte-ndi-bridge`, macOS)  
3. Mac App Store 프로비저닝 프로필 발급 → `build/`에 두고 `package.json`에 경로 지정  
4. `vendor/darwin`에 **실제 바이너리 복사본** 넣기(심볼릭 링크 제거), NDI SDK 라이선스·재배포 조건 확인  
5. 샌드박스에서 자식 프로세스/NDI가 심사 통과하는지 검증 — 안 되면 Direct/Relay 아키텍처를 **앱 외부 헬퍼** 또는 **비-MAS 직접 배포만**으로 유지

## 직접 배포 (지금 가능)

```bash
cd ~/Dev/lte_ndi_bridge
npm run pack:mac && npm run pack:win
# 산출물
# EXE/맥/LTE-NDI-Bridge-맥-0.1.app
# EXE/윈도우/LTE-NDI-Bridge-윈도우-0.1-portable.exe
```

공증(`.dmg` + notarytool)은 **Developer ID Application** 인증서가 생긴 뒤에 `pack:mac-dmg`으로 진행합니다.

## Windows portable (Direct MediaMTX)

1. Mac에서 `bash`로 win32 MediaMTX를 받은 뒤 `npm run pack:win` (electron-builder `win.extraResources` → `vendor/win32`).
2. 산출물: `EXE/윈도우/LTE-NDI-Bridge-윈도우-0.1.0-portable.exe` (빌드5+는 mediamtx 포함).
3. Windows PC에서 새 EXE 실행. Cam Sender QR 호스트는 **그 Windows LAN IP**.
