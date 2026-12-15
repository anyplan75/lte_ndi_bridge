/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 */
import type { CompanyId } from './deviceCatalog';
import type { BridgeConnection, DeviceTypeId, StreamProtocol } from './devicePresets';
import { defaultConnections } from './devicePresets';

/** 브리지 모드 */
export type BridgeMode = 'direct' | 'relay-default' | 'relay-custom';

export type LatencyMs = 250 | 500 | 1000;

/** @deprecated 고정 2채널 — BridgeConnection.id 사용 */
export type ChannelId = string;

export type ChannelLed = 'idle' | 'streaming' | 'reconnecting' | 'auth_failed';

export interface ChannelStats {
  resolution: string;
  fps: number;
  bitrateKbps: number;
}

export interface ChannelState {
  id: string;
  led: ChannelLed;
  stats: ChannelStats;
  lastError?: string;
  /** UI용 */
  label?: string;
  deviceType?: DeviceTypeId;
  protocol?: StreamProtocol;
  path?: string;
  ndiName?: string;
}

export interface NetworkHints {
  lanIp: string | null;
  tailscaleIp: string | null;
  publicIp: string | null;
}

export interface AppSettings {
  mode: BridgeMode;
  latencyMs: LatencyMs;
  running: boolean;
  /** Relay 구독 테넌트(스트림 키 사용자명) */
  tenantId: string;
  /** Relay 구독 토큰(비밀번호) — 로컬 저장만 */
  token: string;
  /** 전용 서버 */
  customHost: string;
  customSrtPort: number;
  customRtmpPort: number;
  /**
   * 유니버설 연결 목록 (제한 없음).
   * LiveU / LiveU Plus / VidiU Go / YoloBox Pro / Custom …
   */
  connections: BridgeConnection[];
  /** @deprecated connections로 이전. 마이그레이션용으로만 읽음 */
  ndiLiveu?: string;
  /** @deprecated */
  ndiVidiu?: string;
  /** Direct 모드에서 복사 URL에 쓸 주소 우선순위 */
  directAdvertise: 'lan' | 'tailscale' | 'auto';
  /** QR/UI에서 선택된 연결 id */
  selectedConnectionId?: string;
  /** 연결 추가 UI: 마지막 선택 회사 */
  lastCompanyId?: CompanyId;
  /** 연결 추가 UI: 마지막 선택 제품(deviceType) */
  lastDeviceTypeId?: DeviceTypeId;
  /**
   * 보호 API 베이스 URL (예: https://api.example.com).
   * 비어 있으면 브리지가 띄운 로컬 보호 API(티켓 교환)를 씁니다.
   */
  apiBaseUrl?: string;
  /** 원격/캐시에서 받은 기본 릴레이 호스트 (코드 하드코딩 대체) */
  cachedRelayHost?: string;
  cachedRelaySrtPort?: number;
  cachedRelayRtmpPort?: number;
}

/** 연결별 게시·읽기 URL */
export interface ConnectionUrls {
  connectionId: string;
  label: string;
  protocol: StreamProtocol;
  publishUrl: string;
  /** Direct 로컬 디코드용 (RTMP 우선) */
  localReadUrl: string;
  /** Relay SRT read (있을 때) */
  readSrtUrl?: string;
}

export interface PublishUrls {
  advertiseHost: string;
  /** 연결별 URL */
  connections: ConnectionUrls[];
  /** 하위 호환: 첫 SRT / 첫 RTMP */
  liveuSrt: string;
  vidiuRtmp: string;
  readLiveuSrt: string;
  readVidiuSrt: string;
}

export interface BridgeSnapshot {
  settings: AppSettings;
  channels: Record<string, ChannelState>;
  network: NetworkHints;
  urls: PublishUrls;
  authBanner: string | null;
  localRelayRunning: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  mode: 'direct',
  latencyMs: 500,
  running: false,
  tenantId: '',
  token: '',
  customHost: '',
  customSrtPort: 8890,
  customRtmpPort: 1935,
  connections: defaultConnections(),
  directAdvertise: 'auto',
  lastCompanyId: 'apple',
  lastDeviceTypeId: 'iphone',
};

/** QR에 넣을 추가 설정(electron-store에 병합 가능) */
export interface QrUiSettings {
  qrHostChoice: 'lan' | 'tailscale' | 'custom';
  qrCustomHost: string;
  qrProtocol: 'srt' | 'rtmp';
  qrBitrateKbps: number;
}

/**
 * 기본 구독 릴레이 플레이스홀더.
 * 실제 호스트는 secrets / 캐시 / 보호 API / 환경변수로만 채웁니다(코드에 공개 IP 하드코딩 금지).
 */
export const DEFAULT_RELAY = {
  host: '',
  srtPort: 8890,
  rtmpPort: 1935,
  label: 'Oracle LTE Relay',
};

export type { BridgeConnection, DeviceTypeId, StreamProtocol };
