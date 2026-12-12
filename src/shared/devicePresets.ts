/**
 * 유니버설 브리지 기기 프리셋.
 * 흔한 모델은 기본 프로토콜·경로·NDI 이름을 주고, Custom으로 어떤 브랜드/모델도 연결 가능.
 */
export type DeviceTypeId =
  | 'liveu'
  | 'liveu-plus'
  | 'vidiu-go'
  | 'yolobox-pro'
  | 'custom';

export type StreamProtocol = 'srt' | 'rtmp';

export interface DevicePreset {
  id: DeviceTypeId;
  /** UI에 보이는 이름 */
  label: string;
  protocol: StreamProtocol;
  /** MediaMTX 경로 (Direct) / Relay 시 path 끝 세그먼트 */
  path: string;
  /** NDI 소스 이름 */
  ndiName: string;
  recommendedBitrateKbps: number;
  /** Custom이면 프로토콜·경로·NDI를 사용자가 직접 설정 */
  editable: boolean;
}

export const DEVICE_PRESETS: readonly DevicePreset[] = [
  {
    id: 'liveu',
    label: 'LiveU',
    protocol: 'srt',
    path: 'liveu',
    ndiName: 'LIVEU-IN',
    recommendedBitrateKbps: 4000,
    editable: false,
  },
  {
    id: 'liveu-plus',
    label: 'LiveU Plus',
    protocol: 'srt',
    path: 'liveu-plus',
    ndiName: 'LIVEU-PLUS-IN',
    recommendedBitrateKbps: 6000,
    editable: false,
  },
  {
    id: 'vidiu-go',
    label: 'VidiU Go',
    protocol: 'rtmp',
    path: 'vidiu',
    ndiName: 'VIDIU-IN',
    recommendedBitrateKbps: 4000,
    editable: false,
  },
  {
    id: 'yolobox-pro',
    label: 'YoloBox Pro',
    protocol: 'rtmp',
    path: 'yolobox',
    ndiName: 'YOLOBOX-IN',
    recommendedBitrateKbps: 4500,
    editable: false,
  },
  {
    id: 'custom',
    label: 'Custom',
    protocol: 'srt',
    path: 'custom',
    ndiName: 'CUSTOM-IN',
    recommendedBitrateKbps: 4000,
    editable: true,
  },
] as const;

export function getPreset(id: DeviceTypeId): DevicePreset {
  return DEVICE_PRESETS.find((p) => p.id === id) ?? DEVICE_PRESETS[DEVICE_PRESETS.length - 1]!;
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
}

export function connectionFromPreset(
  typeId: DeviceTypeId,
  overrides?: Partial<Pick<BridgeConnection, 'label' | 'protocol' | 'path' | 'ndiName'>>,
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
  };
}

/** 구버전 ndiLiveu/ndiVidiu → 기본 2연결 시드 */
export function defaultConnections(legacy?: {
  ndiLiveu?: string;
  ndiVidiu?: string;
}): BridgeConnection[] {
  return [
    connectionFromPreset('liveu', { ndiName: legacy?.ndiLiveu || 'LIVEU-IN' }),
    connectionFromPreset('vidiu-go', { ndiName: legacy?.ndiVidiu || 'VIDIU-IN' }),
  ];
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
        protocol: o.protocol === 'rtmp' ? 'rtmp' : 'srt',
        path: sanitizePath(typeof o.path === 'string' ? o.path : preset.path),
        ndiName:
          typeof o.ndiName === 'string' && o.ndiName.trim()
            ? o.ndiName.trim()
            : preset.ndiName,
        enabled: o.enabled !== false,
      });
    }
    if (out.length > 0) return out;
  }
  return defaultConnections(legacy);
}
