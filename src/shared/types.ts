import type { CompanyId } from './deviceCatalog';
import type { BridgeConnection, DeviceTypeId, StreamProtocol } from './devicePresets';
import { defaultConnections } from './devicePresets';

/** 브리지 모드 */
export type BridgeMode = 'direct' | 'relay-default' | 'relay-custom';

export type LatencyMs = 120 | 250 | 500 | 1000;

/** Bridge NDI·미리보기 출력 방향. 시작 전에 고름 */
export type OutputLock = 'landscape' | 'portrait';

/** 스마트인터컴 소속 — 기존 앱 게스트 입장과 같은 선택지 */
export type IntercomAffiliation =
  | 'video'
  | 'audio'
  | 'lighting'
  | 'floor'
  | 'crew-video'
  | 'crew-audio'
  | 'crew-lighting'
  | 'crew-floor';

/** @deprecated 고정 2채널 — BridgeConnection.id 사용 */
export type ChannelId = string;

export type ChannelLed = 'idle' | 'streaming' | 'reconnecting' | 'auth_failed';

export interface ChannelStats {
  resolution: string;
  fps: number;
  bitrateKbps: number;
  /** 대략적인 화면 지연(ms). SRT 설정 + 파이프라인 추정 */
  delayMs?: number;
}

export interface ChannelState {
  id: string;
  led: ChannelLed;
  stats: ChannelStats;
  lastError?: string;
  /** 카드 프리뷰 JPEG data URL (디코드 프레임) */
  previewJpeg?: string;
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
  /** 로그인 아이디(화면에 보임). 기본 Relay에서는 서버가 테넌트와 맞춤 */
  loginId: string;
  /** Relay 구독 테넌트(스트림 키 사용자명) — 로그인 후 서버가 채움 */
  tenantId: string;
  /** Relay 구독 토큰 — 로그인 후 앱이 보관. 화면·코드에 적지 않음 */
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
  /** NDI·미리보기 가로/세로 고정 */
  outputLock: OutputLock;
  /** 스마트인터컴 플로팅 켜기 */
  intercomEnabled: boolean;
  /** 인터컴 닉네임(이름) */
  intercomNickname: string;
  /** 인터컴 전화번호 — 기기 electron-store에만 저장 */
  intercomPhone: string;
  /**
   * 인터컴 로그인 비밀번호 — 기기 electron-store에만 저장. 코드·git에 넣지 않음.
   */
  intercomPassword: string;
  /** 인터컴 소속 */
  intercomAffiliation: IntercomAffiliation;
  /**
   * 초대 비밀번호 — 기기 electron-store에만 저장. 코드·git에 넣지 않음.
   */
  intercomInviteSecret: string;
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

export interface IntercomFloatMessage {
  nickname: string;
  text: string;
  at: number;
}

export interface BridgeSnapshot {
  settings: AppSettings;
  channels: Record<string, ChannelState>;
  network: NetworkHints;
  urls: PublishUrls;
  authBanner: string | null;
  localRelayRunning: boolean;
  /** 대략 지연(헤더 표시) */
  estimatedDelayMs: number;
  intercomStatus: string;
  intercomMessage: IntercomFloatMessage | null;
  /** 같은 비밀번호 방이 여러 개일 때 고를 목록 */
  intercomRoomChoices: Array<{ roomId: string }>;
}

export const DEFAULT_SETTINGS: AppSettings = {
  /** 제품은 외부 LTE/5G Relay 전용. LAN Direct는 기본값에서 제외 */
  mode: 'relay-default',
  latencyMs: 250,
  running: false,
  loginId: '',
  tenantId: '',
  token: '',
  customHost: '',
  customSrtPort: 8890,
  customRtmpPort: 1935,
  connections: defaultConnections(),
  directAdvertise: 'auto',
  lastCompanyId: 'apple',
  lastDeviceTypeId: 'iphone',
  outputLock: 'landscape',
  intercomEnabled: false,
  intercomNickname: '',
  intercomPhone: '',
  intercomPassword: '',
  intercomAffiliation: 'crew-video',
  intercomInviteSecret: '',
};

/**
 * 내부망(LAN/같은 Wi‑Fi) Direct는 지원·권장하지 않음.
 * 같은 망이면 NDI를 쓰고, Bridge/Cam은 외부 LTE·5G·외부망 전용.
 */
export const LAN_UNSUPPORTED_KO =
  '내부망(같은 Wi‑Fi/LAN)은 지원·권장하지 않습니다. 같은 망이면 NDI를 쓰세요. Bridge/Cam은 외부 LTE·5G·외부 네트워크 전용입니다.';

/** QR에 넣을 추가 설정(electron-store에 병합 가능) */
export interface QrUiSettings {
  qrHostChoice: 'lan' | 'tailscale' | 'custom';
  qrCustomHost: string;
  qrProtocol: 'srt' | 'rtmp';
  qrBitrateKbps: number;
}

/**
 * 기본 구독 릴레이(오라클).
 * - host/srtPort: 폰 Cam 공개 게시 = SRT UDP 8890 (셀룰러 cleartext RTMP EOF 회피)
 * - rtmpPort: 하드웨어(VidiU 등)용 공개 RTMP(5678→1935). Cam QR에는 쓰지 않음
 * - readHost: Bridge가 Tailscale로 읽기(게시 프로토콜과 무관, MediaMTX path 공유)
 * 비밀 토큰은 여기 두지 않음.
 */
export const DEFAULT_RELAY = {
  host: '129.225.203.47',
  /** Bridge 읽기 전용(Tailscale). 없으면 host 사용 */
  readHost: '100.100.8.84',
  srtPort: 8890,
  /** 공개 RTMP(하드웨어). OCI Security List에 1935 열리면 1935로 되돌림 */
  rtmpPort: 5678,
  label: 'Oracle LTE Relay',
  /**
   * 아이디·비밀번호 로그인 주소(비밀 아님).
   * 성공하면 서버가 테넌트·토큰을 앱에만 넘김.
   */
  loginUrl: 'https://juns-macmini.tail894959.ts.net:8443',
};

export type { BridgeConnection, DeviceTypeId, StreamProtocol };
