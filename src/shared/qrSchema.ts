/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 * LTE-Cam-Sender ↔ LTE-NDI-Bridge 공유 QR JSON 스키마 (v1 + 티켓·기기 확장)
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
  deviceType?: DeviceTypeId;
  deviceLabel?: string;
  ndiName?: string;
  connectionId?: string;
  /** Relay: 장기 토큰 대신 단기 티켓 (GO LIVE 시 redeem) */
  ticketId?: string;
  redeemBaseUrl?: string;
  ticketExpiresAtMs?: number;
}

export type QrHostChoice = 'lan' | 'tailscale' | 'custom';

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

export function buildConnectQrForConnection(opts: {
  settings: AppSettings;
  network: NetworkHints;
  connection: BridgeConnection;
  hostChoice?: QrHostChoice;
  customHost?: string;
  recommendedBitrateKbps?: number;
  /** Relay 티켓(없으면 레거시 경고 모드 — 토큰을 QR에 넣지 않고 안내만) */
  relayTicket?: {
    ticketId: string;
    redeemBaseUrl: string;
    expiresAtMs: number;
  };
}): LteConnectQrV1 {
  const { settings, network, connection: conn } = opts;
  const preset = getPreset(conn.deviceType);
  const bitrate =
    opts.recommendedBitrateKbps ??
    conn.recommendedBitrateKbps ??
    preset.recommendedBitrateKbps;
  const latencyMs = settings.latencyMs;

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
        hosts: {
          lan: network.lanIp,
          tailscale: network.tailscaleIp,
          custom: opts.customHost?.trim() || null,
        },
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
      hosts: {
        lan: network.lanIp,
        tailscale: network.tailscaleIp,
        custom: opts.customHost?.trim() || null,
      },
      deviceType: conn.deviceType,
      deviceLabel: conn.label,
      ndiName: conn.ndiName,
      connectionId: conn.id,
      note: `${conn.label} · RTMP Direct. 같은 망/Tailscale. TCP 1935.`,
    };
  }

  // Relay — 장기 토큰을 QR/URL에 넣지 않음. 티켓으로 교환.
  const { host, srtPort, rtmpPort } = resolveRelayHost(settings);
  const tenant = settings.tenantId.trim() || 'TENANT';
  const pathName = `live/${tenant}/${conn.path}`;
  const ticket = opts.relayTicket;

  if (conn.protocol === 'srt') {
    return {
      v: 1,
      app: QR_APP_ID,
      mode: 'relay',
      protocol: 'srt',
      host,
      port: srtPort,
      path: pathName,
      latencyMs,
      recommendedBitrateKbps: bitrate,
      deviceType: conn.deviceType,
      deviceLabel: conn.label,
      ndiName: conn.ndiName,
      connectionId: conn.id,
      ticketId: ticket?.ticketId,
      redeemBaseUrl: ticket?.redeemBaseUrl,
      ticketExpiresAtMs: ticket?.expiresAtMs,
      note: ticket
        ? `${conn.label} · Relay SRT(티켓). GO LIVE 시 자격 증명 교환. 토큰은 QR에 없음.`
        : `${conn.label} · Relay SRT. 티켓 발급 실패 — 브리지 보호 API를 켜고 다시 생성하세요.`,
    };
  }

  return {
    v: 1,
    app: QR_APP_ID,
    mode: 'relay',
    protocol: 'rtmp',
    host,
    port: rtmpPort,
    path: pathName,
    latencyMs,
    recommendedBitrateKbps: bitrate,
    deviceType: conn.deviceType,
    deviceLabel: conn.label,
    ndiName: conn.ndiName,
    connectionId: conn.id,
    ticketId: ticket?.ticketId,
    redeemBaseUrl: ticket?.redeemBaseUrl,
    ticketExpiresAtMs: ticket?.expiresAtMs,
    note: ticket
      ? `${conn.label} · Relay RTMP(티켓). GO LIVE 시 자격 증명 교환. 토큰은 QR에 없음.`
      : `${conn.label} · Relay RTMP. 티켓 발급 실패 — 브리지 보호 API를 켜고 다시 생성하세요.`,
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
