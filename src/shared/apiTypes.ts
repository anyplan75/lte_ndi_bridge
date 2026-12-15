/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 * 보호 API (/v1/…) 요청·응답 타입. 비밀 값은 타입에만 두고 문서에 적지 않습니다.
 */

export interface RelayEndpointInfo {
  host: string;
  srtPort: number;
  rtmpPort: number;
  label?: string;
  source: 'api' | 'cache' | 'secrets' | 'fallback';
}

export interface AuthSessionResponse {
  sessionToken: string;
  expiresAtMs: number;
  tenantId: string;
}

export interface PublishCredentials {
  tenantId: string;
  /** MediaMTX publish 비밀번호(단기 또는 세션) */
  publishPass: string;
  expiresAtMs: number;
  pathPrefix: string;
}

export interface RelayTicket {
  ticketId: string;
  expiresAtMs: number;
  /** Cam이 자격 증명 받을 주소 (브리지 LAN API 또는 클라우드) */
  redeemBaseUrl: string;
  host: string;
  srtPort: number;
  rtmpPort: number;
  path: string;
  protocol: 'srt' | 'rtmp';
  latencyMs: number;
}

export interface RedeemTicketResponse {
  srtUrl?: string;
  rtmpUrl?: string;
  streamid?: string;
  path?: string;
  expiresAtMs: number;
}

export interface CatalogDevicesResponse {
  version: string;
  updatedAtMs: number;
  companies: unknown[];
  products: unknown[];
}

export const PROTECTION_API_DEFAULT_PORT = 8787;
