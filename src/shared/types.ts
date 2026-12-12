/** 브리지 모드 */
export type BridgeMode = 'direct' | 'relay-default' | 'relay-custom';

export type LatencyMs = 250 | 500 | 1000;

export type ChannelId = 'liveu' | 'vidiu';

export type ChannelLed = 'idle' | 'streaming' | 'reconnecting' | 'auth_failed';

export interface ChannelStats {
  resolution: string;
  fps: number;
  bitrateKbps: number;
}

export interface ChannelState {
  id: ChannelId;
  led: ChannelLed;
  stats: ChannelStats;
  lastError?: string;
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
  /** NDI 출력 이름 */
  ndiLiveu: string;
  ndiVidiu: string;
  /** Direct 모드에서 복사 URL에 쓸 주소 우선순위 */
  directAdvertise: 'lan' | 'tailscale' | 'auto';
}

export interface PublishUrls {
  liveuSrt: string;
  vidiuRtmp: string;
  readLiveuSrt: string;
  readVidiuSrt: string;
  advertiseHost: string;
}

export interface BridgeSnapshot {
  settings: AppSettings;
  channels: Record<ChannelId, ChannelState>;
  network: NetworkHints;
  urls: PublishUrls;
  authBanner: string | null;
  localRelayRunning: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  /** 기본은 Direct QR 원클릭 페어링 */
  mode: 'direct',
  latencyMs: 500,
  running: false,
  tenantId: '',
  token: '',
  customHost: '',
  customSrtPort: 8890,
  customRtmpPort: 1935,
  ndiLiveu: 'LIVEU-IN',
  ndiVidiu: 'VIDIU-IN',
  directAdvertise: 'auto',
};

/** QR에 넣을 추가 설정(electron-store에 병합 가능) */
export interface QrUiSettings {
  qrHostChoice: 'lan' | 'tailscale' | 'custom';
  qrCustomHost: string;
  qrProtocol: 'srt' | 'rtmp';
  qrBitrateKbps: number;
}

/** 기본 구독 릴레이(오라클 공개 IP). 비밀 토큰은 여기 두지 않음. */
export const DEFAULT_RELAY = {
  host: '129.225.203.47',
  srtPort: 8890,
  rtmpPort: 1935,
  label: 'Oracle LTE Relay',
};
