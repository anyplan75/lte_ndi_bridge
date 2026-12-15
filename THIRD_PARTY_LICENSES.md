# 제3자 라이선스 고지 (LTE-NDI-Bridge)

상업 배포 시 이 파일을 앱 번들·설치 자료에 포함합니다. 비밀 값은 적지 않습니다.

## npm (허용적)

| 패키지 | 라이선스 |
| --- | --- |
| electron | MIT |
| electron-store | MIT |
| electron-builder | MIT |
| qrcode | MIT |
| koffi | MIT |
| vite / typescript / tailwind 등 개발 도구 | MIT 등 |

`package-lock.json` 기준 직접 의존성에 GPL/AGPL 계열은 없습니다.

## vendor / 네이티브

| 구성 | 라이선스 | 재배포 주의 |
| --- | --- | --- |
| MediaMTX | MIT | 저작권·라이선스 문구 유지 |
| ffmpeg | LGPL 또는 GPL (빌드에 따름) | **GPL 코덱 포함 빌드는 앱 공개 의무 가능** → LGPL 공유 라이브러리 빌드 또는 시스템 ffmpeg 권장. 배포 전 사용 바이너리의 `LICENSE`/`COPYING` 확인 |
| libsrt / srt-live-transmit | MPL 등 | 해당 프로젝트 고지 포함 |
| NDI SDK / Processing.NDI.Lib | Vizrt 독점 | SDK 계약·재배포·상표 조건 준수. MAS/portable에 넣기 전 권리 확인 |

## 앱 자체

`package.json` → `"license": "UNLICENSED"`, `"private": true`.
