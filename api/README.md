# LTE-NDI 보호 API

Relay 구독 검증·단기 QR 티켓·릴레이 호스트·기기 카탈로그용 작은 HTTP 서버입니다.

## 실행

```bash
export LTE_NDI_RELAY_HOST='(공개 릴레이 IP)'
export LTE_NDI_TICKET_SECRET='(긴 임의 문자열)'
npm run api:protection
# 또는: node api/server.mjs
```

기본 포트 `8787`. `PORT`로 바꿀 수 있습니다.

## 엔드포인트

| 방법 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/v1/health` | 상태 |
| GET | `/v1/relay/endpoints` | 기본 릴레이 호스트 |
| GET | `/v1/catalog/devices` | `catalog-snapshot.json` 있으면 반환 |
| POST | `/v1/auth/session` | 구독 세션(스텁) |
| POST | `/v1/qr/relay-ticket` | 단기 티켓 발급 |
| POST | `/v1/qr/redeem` | 티켓 → 송출 URL |

Direct(현장 LAN) 모드는 이 서버 없이 동작합니다.

## 카탈로그 스냅샷

선택 파일 `api/catalog-snapshot.json` — 브리지 `DEVICE_COMPANIES`/`DEVICE_PRODUCTS`를 주기적으로보내어 둡니다. 없으면 빈 목록 + 앱 번들 폴백.
