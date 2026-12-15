# LTE-NDI Bridge — 에이전트 안내

LiveU·VidiU·YoloBox·Custom 등 인코더 신호를 Oracle/로컬 MediaMTX 릴레이를 거쳐 연결별 NDI로 바꾸는 Electron 앱입니다.

## 먼저 읽을 것

1. `전체구조안내서.md` — 모드·경로·포트·인증
2. `작업인계.md` — 지금 상태
3. `작업일지.md` 맨 위 2~3개

## 실행 (이 폴더에서)

```bash
npm install
bash scripts/install-vendor.sh
npm run start          # 빌드 후 Electron
npm run pack:mac       # macOS 디렉터리 빌드
npm run pack:win       # Windows portable 설정(크로스 빌드 가능 시)
```

## 전역 앱 보호 및 아키텍처 절대 규칙

1. **소스맵 금지(배포물):** `tsconfig`/`vite`에서 sourcemap off. `out/**/*.map`은 빌드 후 삭제·asar에 넣지 않음.
2. **비밀은 코드/QR에 넣지 않음:** 구독 토큰은 `electron-store` 암호화(OS safeStorage 열쇠). Relay QR에는 장기 토큰 대신 **단기 티켓**(`ticketId` + `redeemBaseUrl`).
3. **릴레이 호스트 하드코딩 금지:** `secrets/` · 사용자 캐시 · `LTE_NDI_RELAY_HOST` · 보호 API `GET /v1/relay/endpoints` 순. Direct는 오프라인 필수.
4. **보호 API:** 브리지가 LAN `:8787` 로컬 서버를 띄움. 클라우드 스텁은 `api/server.mjs` (`npm run api:protection`).
5. **OSS:** `NOTICE` + `THIRD_PARTY_LICENSES.md` 유지. ffmpeg/NDI 재배포 조건 확인 없이 vendor를 스토어에 올리지 않음.
6. **카탈로그:** 앱 번들 폴백 유지. 원격 `GET /v1/catalog/devices`는 캐시용(오프라인 OK).

## 꼭 지킬 것

- SSH 개인키·구독 토큰·비밀번호는 코드/git에 넣지 않습니다. `secrets/` 와 `.gitignore` 확인.
- Firebase/n8n 이름표가 생기면 `[LTE_NDI_Bridge]_` 말머리.
- Oracle SSH는 Tailscale(`instance-20260803-n8n` / `100.100.8.84`) + `opc` 사용자 우선.
- 앱 기본 Relay 공개 주소는 LTE 현장용 **공개 IP**(secrets/캐시/API). 관리 SSH만 Tailscale.
- `EXE/`·`vendor/**/bin` 대용량 바이너리·`node_modules`는 읽거나 커밋하지 않습니다.

## 작업 방식

- 브랜치: `cursor/<설명>-xxxx` / 끝나면 PR.
- 구조가 바뀌면 `전체구조안내서.md`·`작업인계.md`·`작업일지.md`를 같은 작업에서 갱신합니다.
