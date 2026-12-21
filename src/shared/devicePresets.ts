/**
 * 유니버설 브리지 기기 프리셋 — 카탈로그(회사→제품)의 얇은 호환 계층.
 */
import {
  DEVICE_PRODUCTS,
  getProduct,
  type BridgeDefaults,
  type CompanyId,
  type DeviceProduct,
  type DeviceTypeId,
  type StreamProtocol,
} from './deviceCatalog';

export type { DeviceTypeId, StreamProtocol };

export interface DevicePreset {
  id: DeviceTypeId;
  companyId: CompanyId;
  /** UI에 보이는 이름 */
  label: string;
  protocol: StreamProtocol;
  /** MediaMTX 경로 (Direct) / Relay 시 path 끝 세그먼트 */
  path: string;
  /** NDI 소스 이름 */
  ndiName: string;
  recommendedBitrateKbps: number;
  width: number;
  height: number;
  fps: number;
  latencyMs: number;
  /** Custom이면 프로토콜·경로·NDI를 사용자가 직접 설정 */
  editable: boolean;
}

function productToPreset(p: DeviceProduct): DevicePreset {
  const d: BridgeDefaults = p.bridgeDefaults;
  return {
    id: p.id,
    companyId: p.companyId,
    label: p.label,
    protocol: d.protocol,
    path: d.path,
    ndiName: d.ndiName,
    recommendedBitrateKbps: d.recommendedBitrateKbps,
    width: d.width,
    height: d.height,
    fps: d.fps,
    latencyMs: d.latencyMs,
    editable: p.editable,
  };
}

export const DEVICE_PRESETS: readonly DevicePreset[] = DEVICE_PRODUCTS.map(productToPreset);

export function getPreset(id: DeviceTypeId | string | undefined): DevicePreset {
  return productToPreset(getProduct(id));
}

export function sanitizePath(raw: string): string {
  return (
    raw
      .trim()
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^a-zA-Z0-9/_-]+/g, '-')
      .replace(/\/+/g, '/')
      .toLowerCase() || 'custom'
  );
}

let connSeq = 0;
export function newConnectionId(): string {
  connSeq += 1;
  return `conn_${Date.now().toString(36)}_${connSeq}`;
}

/** 브리지에 저장되는 연결 한 줄 */
export interface BridgeConnection {
  id: string;
  deviceType: DeviceTypeId;
  /** 목록·QR에 표시할 이름 (기본=프리셋 label) */
  label: string;
  protocol: StreamProtocol;
  path: string;
  ndiName: string;
  enabled: boolean;
  /** 세션 기본 비트레이트(kbps) — 연결 시 제품 기본값으로 채움 */
  recommendedBitrateKbps?: number;
  width?: number;
  height?: number;
  fps?: number;
}

export function connectionFromPreset(
  typeId: DeviceTypeId,
  overrides?: Partial<
    Pick<
      BridgeConnection,
      | 'label'
      | 'protocol'
      | 'path'
      | 'ndiName'
      | 'recommendedBitrateKbps'
      | 'width'
      | 'height'
      | 'fps'
    >
  >,
): BridgeConnection {
  const p = getPreset(typeId);
  return {
    id: newConnectionId(),
    deviceType: typeId,
    label: overrides?.label?.trim() || p.label,
    protocol: overrides?.protocol || p.protocol,
    path: sanitizePath(overrides?.path || p.path),
    ndiName: (overrides?.ndiName || p.ndiName).trim() || p.ndiName,
    enabled: true,
    recommendedBitrateKbps: overrides?.recommendedBitrateKbps ?? p.recommendedBitrateKbps,
    width: overrides?.width ?? p.width,
    height: overrides?.height ?? p.height,
    fps: overrides?.fps ?? p.fps,
  };
}

/** 기본 시드: Cam Sender Direct(iPhone RTMP)를 맨 앞 · LiveU/VidiU 유지 */
export function defaultConnections(legacy?: {
  ndiLiveu?: string;
  ndiVidiu?: string;
}): BridgeConnection[] {
  return [
    connectionFromPreset('iphone'),
    connectionFromPreset('liveu', { ndiName: legacy?.ndiLiveu || 'LIVEU-IN' }),
    connectionFromPreset('vidiu-go', { ndiName: legacy?.ndiVidiu || 'VIDIU-IN' }),
  ];
}

/** LTE-Cam-Sender 폰 제품 — 외부 Relay는 SRT(UDP 8890) 기본 */
export const PHONE_DEVICE_TYPES = new Set<DeviceTypeId>(['iphone', 'galaxy', 'android-phone']);

export function isPhoneDevice(deviceType: DeviceTypeId | string | undefined): boolean {
  return PHONE_DEVICE_TYPES.has((deviceType || 'custom') as DeviceTypeId);
}

/**
 * 외부 Relay 게시 프로토콜.
 * 폰 Cam cleartext RTMP는 셀룰러에서 opened→EOF → SRT만 사용.
 * Direct/LAN·하드웨어(VidiU 등) RTMP는 그대로.
 */
export function relayPublishProtocol(conn: BridgeConnection): StreamProtocol {
  if (isPhoneDevice(conn.deviceType)) return 'srt';
  return conn.protocol;
}

export function migrateConnections(
  raw: unknown,
  legacy?: { ndiLiveu?: string; ndiVidiu?: string },
): BridgeConnection[] {
  if (Array.isArray(raw) && raw.length > 0) {
    const out: BridgeConnection[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const deviceType = (o.deviceType as DeviceTypeId) || 'custom';
      const preset = getPreset(deviceType);
      const id = typeof o.id === 'string' && o.id ? o.id : newConnectionId();
      out.push({
        id,
        deviceType,
        label: typeof o.label === 'string' && o.label.trim() ? o.label.trim() : preset.label,
        protocol: o.protocol === 'rtmp' ? 'rtmp' : o.protocol === 'srt' ? 'srt' : preset.protocol,
        path: sanitizePath(typeof o.path === 'string' ? o.path : preset.path),
        ndiName:
          typeof o.ndiName === 'string' && o.ndiName.trim()
            ? o.ndiName.trim()
            : preset.ndiName,
        enabled: o.enabled !== false,
        recommendedBitrateKbps:
          typeof o.recommendedBitrateKbps === 'number'
            ? o.recommendedBitrateKbps
            : preset.recommendedBitrateKbps,
        width: typeof o.width === 'number' ? o.width : preset.width,
        height: typeof o.height === 'number' ? o.height : preset.height,
        fps: typeof o.fps === 'number' ? o.fps : preset.fps,
      });
    }
    if (out.length > 0) {
      // 기존 저장에 폰 연결이 없으면 iPhone RTMP를 앞에 넣어 Cam Direct QR이 바로 맞게 함
      const hasPhone = out.some((c) => PHONE_DEVICE_TYPES.has(c.deviceType));
      if (!hasPhone) {
        return [connectionFromPreset('iphone'), ...out];
      }
      return out;
    }
  }
  return defaultConnections(legacy);
}

export type { CompanyId, DeviceProduct, BridgeDefaults };
export {
  DEVICE_COMPANIES,
  DEVICE_PRODUCTS,
  getCompany,
  getProduct,
  productsForCompany,
  companyIdForDevice,
  formatSetupGuide,
} from './deviceCatalog';
