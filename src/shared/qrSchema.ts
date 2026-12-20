/**
 * LTE-Cam-Sender ↔ LTE-NDI-Bridge 공유 QR JSON 스키마 (v1 + 선택 필드)
 * deviceType / deviceLabel / ndiName 은 v1 호환 확장(구 센더는 무시).
 */
import type { BridgeConnection, DeviceTypeId, StreamProtocol } from './devicePresets';
import { getPreset } from './devicePresets';
import type { AppSettings, LatencyMs, NetworkHints } from './types';
import { pickDirectHost, resolveRelayHost, srtStreamId } from './urls';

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

function resolveQrHost(
  settings: AppSettings,
  network: NetworkHints,
  hostChoice: QrHostChoice,
  customHost?: string,
): string {
  let host = pickDirectHost(network, settings.directAdvertise);
  if (hostChoice === 'lan' && network.lanIp) host = network.lanIp;
  if (hostChoice === 'tailscale' && network.tailscaleIp) host = network.tailscaleIp;
  if (hostChoice === 'custom' && customHost?.trim()) host = customHost.trim();
  return host;
}

function hostsBlock(
  network: NetworkHints,
  customHost?: string,
): NonNullable<LteConnectQrV1['hosts']> {
  return {
    lan: network.lanIp,
    tailscale: network.tailscaleIp,
    custom: customHost?.trim() || null,
  };
}

export function buildConnectQrForConnection(opts: {
  settings: AppSettings;
  network: NetworkHints;
  connection: BridgeConnection;
  hostChoice?: QrHostChoice;
  customHost?: string;
  recommendedBitrateKbps?: number;
}): LteConnectQrV1 {
  const { settings, network, connection: conn } = opts;
  const preset = getPreset(conn.deviceType);
  const bitrate =
    opts.recommendedBitrateKbps ??
    conn.recommendedBitrateKbps ??
    preset.recommendedBitrateKbps;
  const latencyMs = settings.latencyMs;

  // Relay인데 토큰 없으면 TENANT/TOKEN 자리표시자 QR 금지 → Direct LAN QR (현장 기본)
  if (settings.mode !== 'direct' && !relayCredentialsReady(settings)) {
    const direct = buildConnectQrForConnection({
      ...opts,
      settings: { ...settings, mode: 'direct' },
    });
    return {
      ...direct,
      note: `${conn.label} · Relay 토큰 없음 → Direct LAN QR. 같은 Wi‑Fi에서 스캔하세요.`,
    };
  }

  if (settings.mode === 'direct') {
    const host = resolveQrHost(settings, network, opts.hostChoice || 'lan', opts.customHost);
    if (conn.protocol === 'srt') {
      const streamid = srtStreamId('publish', conn.path);
      const srtUrl = `srt://${host}:8890?streamid=${streamid}&latency=${latencyMs}&mode=caller`;
      return {
        v: 1,
        app: QR_APP_ID,
        mode: 'direct',
        protocol: 'srt',
        host,
        port: 8890,
        streamid,
        path: conn.path,
        srtUrl,
        latencyMs,
        recommendedBitrateKbps: bitrate,
        hosts: hostsBlock(network, opts.customHost),
        deviceType: conn.deviceType,
        deviceLabel: conn.label,
        ndiName: conn.ndiName,
        connectionId: conn.id,
        note: `${conn.label} · SRT Direct. 같은 Wi‑Fi 또는 Tailscale. UDP 8890.`,
      };
    }
    const rtmpUrl = `rtmp://${host}:1935/${conn.path}`;
    return {
      v: 1,
      app: QR_APP_ID,
      mode: 'direct',
      protocol: 'rtmp',
      host,
      port: 1935,
      path: conn.path,
      rtmpUrl,
      latencyMs,
      recommendedBitrateKbps: bitrate,
      hosts: hostsBlock(network, opts.customHost),
      deviceType: conn.deviceType,
      deviceLabel: conn.label,
      ndiName: conn.ndiName,
      connectionId: conn.id,
      note: `${conn.label} · RTMP Direct. 같은 망/Tailscale. TCP 1935.`,
    };
  }

  // Relay (유효 토큰만)
  const { host, srtPort, rtmpPort } = resolveRelayHost(settings);
  const tenant = settings.tenantId.trim();
  const token = settings.token.trim();
  const pathName = `live/${tenant}/${conn.path}`;
  const hosts = hostsBlock(network, opts.customHost);

  if (conn.protocol === 'srt') {
    const streamid = srtStreamId('publish', pathName, tenant, token);
    const srtUrl = `srt://${host}:${srtPort}?streamid=${encodeURIComponent(streamid)}&latency=${latencyMs}`;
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
      hosts,
      deviceType: conn.deviceType,
      deviceLabel: conn.label,
      ndiName: conn.ndiName,
      connectionId: conn.id,
      note: `${conn.label} · Relay SRT. 테넌트·토큰이 QR에 포함됩니다.`,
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
    hosts,
    deviceType: conn.deviceType,
    deviceLabel: conn.label,
    ndiName: conn.ndiName,
    connectionId: conn.id,
    note: `${conn.label} · Relay RTMP. 테넌트·토큰이 QR에 포함됩니다.`,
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
