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
npm run pack:win       # Windows portable → EXE/윈도우
npm run pack:win-setup # Windows 설치 파일(NSIS) → EXE/윈도우
```

## 꼭 지킬 것

- SSH 개인키·구독 토큰·비밀번호는 코드/git에 넣지 않습니다. `secrets/` 와 `.gitignore` 확인.
- 사용자는 아이디·비밀번호만 입력합니다. 테넌트 토큰은 로그인 서버·앱이 관리합니다.
- Firebase/n8n 이름표가 생기면 `[LTE_NDI_Bridge]_` 말머리.
- Oracle SSH는 Tailscale(`instance-20260803-n8n` / `100.100.8.84`) + `opc` 사용자 우선.
- 앱 기본 Relay 공개 주소는 LTE 현장용 **공개 IP**. 관리 SSH만 Tailscale.
- `EXE/`·`vendor/**/bin` 대용량 바이너리·`node_modules`는 읽거나 커밋하지 않습니다.

## 작업 방식

- 브랜치: `cursor/<설명>-xxxx` / 끝나면 PR.
- 구조가 바뀌면 `전체구조안내서.md`·`작업인계.md`·`작업일지.md`를 같은 작업에서 갱신합니다.
