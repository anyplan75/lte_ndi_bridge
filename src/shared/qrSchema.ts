/**
 * LTE-Cam-Sender ↔ LTE-NDI-Bridge 공유 QR JSON 스키마 (v1 + 선택 필드)
 * deviceType / deviceLabel / ndiName 은 v1 호환 확장(구 센더는 무시).
 */
import type { BridgeConnection, DeviceTypeId, StreamProtocol } from './devicePresets';
import { getPreset, relayPublishProtocol } from './devicePresets';
import type { AppSettings, LatencyMs, NetworkHints } from './types';
import { DEFAULT_RELAY, LAN_UNSUPPORTED_KO } from './types';
import { resolveRelayHost, srtStreamId } from './urls';

export const QR_SCHEMA_VERSION = 1 as const;
export const QR_APP_ID = 'lte-cam-sender' as const;

export type QrProtocol = StreamProtocol;
export type QrMode = 'direct' | 'relay';

export interface LteConnectQrV1 {
  v: typeof QR_SCHEMA_VERSION;
  app: typeof QR_APP_ID;
  mode: QrMode;
  protocol: QrProtocol;
  host: string;
  port: number;
  streamid?: string;
  path?: string;
  srtUrl?: string;
  rtmpUrl?: string;
  latencyMs: LatencyMs;
  recommendedBitrateKbps: number;
  hosts?: {
    lan?: string | null;
    tailscale?: string | null;
    custom?: string | null;
  };
  note?: string;
  /** 유니버설 기기 확장 */
  deviceType?: DeviceTypeId;
  deviceLabel?: string;
  ndiName?: string;
  connectionId?: string;
}

export type QrHostChoice = 'lan' | 'tailscale' | 'custom';

/** Relay QR/시작에 쓸 테넌트·토큰이 채워졌는지 */
export function relayCredentialsReady(settings: AppSettings): boolean {
  return Boolean(settings.tenantId.trim() && settings.token.trim());
}

export function parseConnectQr(raw: string): LteConnectQrV1 | null {
  try {
    const j = JSON.parse(raw) as Partial<LteConnectQrV1>;
    if (j.v !== 1 || j.app !== QR_APP_ID) return null;
    if (!j.host || !j.port || !j.protocol || !j.mode) return null;
    return j as LteConnectQrV1;
  } catch {
    return null;
  }
}

export function buildConnectQrForConnection(opts: {
  settings: AppSettings;
  network: NetworkHints;
  connection: BridgeConnection;
  hostChoice?: QrHostChoice;
  customHost?: string;
  recommendedBitrateKbps?: number;
}): LteConnectQrV1 {
  const { settings, connection: conn } = opts;
  const preset = getPreset(conn.deviceType);
  const bitrate =
    opts.recommendedBitrateKbps ??
    conn.recommendedBitrateKbps ??
    preset.recommendedBitrateKbps;
  const latencyMs = settings.latencyMs;

  // Direct/LAN QR 금지 — 항상 외부 Relay 호스트. 토큰 없으면 사설 LAN 폴백 없이 안내만.
  const relaySettings: AppSettings =
    settings.mode === 'direct' ? { ...settings, mode: 'relay-default' } : settings;
  const lanBlockedNote = settings.mode === 'direct' ? ` ${LAN_UNSUPPORTED_KO}` : '';

  // 폰 Cam: 외부 Relay QR은 항상 SRT(UDP 8890). VidiU 등만 RTMP 유지.
  const pubProto = relayPublishProtocol(conn);

  if (!relayCredentialsReady(relaySettings)) {
    const { host, srtPort, rtmpPort } = resolveRelayHost(relaySettings);
    const relayHost = host && host !== '127.0.0.1' ? host : DEFAULT_RELAY.host;
    const note = `${conn.label} · 서버 설정에서 아이디·비밀번호로 로그인하세요. 사설 LAN QR은 만들지 않습니다.${lanBlockedNote || ` (${LAN_UNSUPPORTED_KO})`}`;
    if (pubProto === 'srt') {
      return {
        v: 1,
        app: QR_APP_ID,
        mode: 'relay',
        protocol: 'srt',
        host: relayHost,
        port: srtPort,
        path: `live/_/${conn.path}`,
        latencyMs,
        recommendedBitrateKbps: bitrate,
        deviceType: conn.deviceType,
        deviceLabel: conn.label,
        ndiName: conn.ndiName,
        connectionId: conn.id,
        note,
      };
    }
    return {
      v: 1,
      app: QR_APP_ID,
      mode: 'relay',
      protocol: 'rtmp',
      host: relayHost,
      port: rtmpPort,
      path: `live/_/${conn.path}`,
      latencyMs,
      recommendedBitrateKbps: bitrate,
      deviceType: conn.deviceType,
      deviceLabel: conn.label,
      ndiName: conn.ndiName,
      connectionId: conn.id,
      note,
    };
  }

  // Relay (유효 토큰만) — hosts.lan 미포함(Cam Direct 폴백 차단)
  const { host, srtPort, rtmpPort } = resolveRelayHost(relaySettings);
  const tenant = relaySettings.tenantId.trim();
  const token = relaySettings.token.trim();
  const pathName = `live/${tenant}/${conn.path}`;
  const noteSuffix = lanBlockedNote ? ` ·${lanBlockedNote}` : '';

  if (pubProto === 'srt') {
    const streamid = srtStreamId('publish', pathName, tenant, token);
    // MediaMTX/libsrt는 streamid를 URL-decode하지 않음 → percent-encode 금지
    const srtUrl = `srt://${host}:${srtPort}?streamid=${streamid}&latency=${latencyMs}`;
    return {
      v: 1,
      app: QR_APP_ID,
      mode: 'relay',
      protocol: 'srt',
      host,
      port: srtPort,
      streamid,
      path: pathName,
      srtUrl,
      latencyMs,
      recommendedBitrateKbps: bitrate,
      deviceType: conn.deviceType,
      deviceLabel: conn.label,
      ndiName: conn.ndiName,
      connectionId: conn.id,
      note: `${conn.label} · 외부 Relay SRT(UDP ${srtPort}) · ${host}${noteSuffix}`,
    };
  }

  const rtmpUrl = `rtmp://${host}:${rtmpPort}/${pathName}?user=${encodeURIComponent(tenant)}&pass=${encodeURIComponent(token)}`;
  return {
    v: 1,
    app: QR_APP_ID,
    mode: 'relay',
    protocol: 'rtmp',
    host,
    port: rtmpPort,
    path: pathName,
    rtmpUrl,
    latencyMs,
    recommendedBitrateKbps: bitrate,
    deviceType: conn.deviceType,
    deviceLabel: conn.label,
    ndiName: conn.ndiName,
    connectionId: conn.id,
    note: `${conn.label} · 외부 Relay RTMP · ${host}${noteSuffix}`,
  };
}

/** @deprecated — buildConnectQrForConnection 사용 */
export function buildDirectConnectQr(opts: {
  settings: AppSettings;
  network: NetworkHints;
  hostChoice: QrHostChoice;
  customHost?: string;
  protocol: QrProtocol;
  recommendedBitrateKbps?: number;
}): LteConnectQrV1 {
  const conn =
    opts.settings.connections.find((c) => c.protocol === opts.protocol && c.enabled) ||
    opts.settings.connections[0] ||
    ({
      id: 'legacy',
      deviceType: opts.protocol === 'srt' ? 'liveu' : 'vidiu-go',
      label: opts.protocol === 'srt' ? 'LiveU' : 'VidiU Go',
      protocol: opts.protocol,
      path: opts.protocol === 'srt' ? 'liveu' : 'vidiu',
      ndiName: opts.protocol === 'srt' ? 'LIVEU-IN' : 'VIDIU-IN',
      enabled: true,
    } as BridgeConnection);
  return buildConnectQrForConnection({
    settings: opts.settings,
    network: opts.network,
    connection: { ...conn, protocol: opts.protocol },
    hostChoice: opts.hostChoice,
    customHost: opts.customHost,
    recommendedBitrateKbps: opts.recommendedBitrateKbps,
  });
}

/** @deprecated */
export function buildRelayConnectQr(opts: {
  settings: AppSettings;
  protocol: QrProtocol;
  channel: string;
  recommendedBitrateKbps?: number;
}): LteConnectQrV1 {
  const conn =
    opts.settings.connections.find((c) => c.protocol === opts.protocol && c.enabled) ||
    opts.settings.connections[0];
  if (!conn) {
    return buildDirectConnectQr({
      settings: { ...opts.settings, mode: 'relay-default' },
      network: { lanIp: null, tailscaleIp: null, publicIp: null },
      hostChoice: 'lan',
      protocol: opts.protocol,
      recommendedBitrateKbps: opts.recommendedBitrateKbps,
    });
  }
  return buildConnectQrForConnection({
    settings: opts.settings,
    network: { lanIp: null, tailscaleIp: null, publicIp: null },
    connection: conn,
    recommendedBitrateKbps: opts.recommendedBitrateKbps,
  });
}

export function qrToJson(payload: LteConnectQrV1): string {
  return JSON.stringify(payload);
}
