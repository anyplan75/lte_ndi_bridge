/**
 * LTE-Cam-Sender ↔ LTE-NDI-Bridge 공유 QR JSON 스키마 (v1)
 * 센더 저장소의 lib/qr/connect_payload.dart 와 동일 필드.
 */
import type { AppSettings, LatencyMs, NetworkHints } from './types';
import { pickDirectHost, resolveRelayHost, srtStreamId } from './urls';

export const QR_SCHEMA_VERSION = 1 as const;
export const QR_APP_ID = 'lte-cam-sender' as const;

export type QrProtocol = 'srt' | 'rtmp';
export type QrMode = 'direct' | 'relay';

export interface LteConnectQrV1 {
  v: typeof QR_SCHEMA_VERSION;
  app: typeof QR_APP_ID;
  mode: QrMode;
  protocol: QrProtocol;
  /** 센더가 접속할 호스트 (선택된 LAN/Tailscale/DDNS) */
  host: string;
  port: number;
  /** SRT streamid 전체 (예: publish:liveu 또는 publish:live/demo/mobile:user:pass) */
  streamid?: string;
  /** RTMP 경로 (예: vidiu 또는 live/demo/vidiu) */
  path?: string;
  /** 편의용 완성 URL (있으면 센더가 우선 사용) */
  srtUrl?: string;
  rtmpUrl?: string;
  latencyMs: LatencyMs;
  recommendedBitrateKbps: number;
  /** Direct 시 선택 가능한 주소 목록 */
  hosts?: {
    lan?: string | null;
    tailscale?: string | null;
    custom?: string | null;
  };
  note?: string;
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

export function buildDirectConnectQr(opts: {
  settings: AppSettings;
  network: NetworkHints;
  hostChoice: QrHostChoice;
  customHost?: string;
  protocol: QrProtocol;
  recommendedBitrateKbps?: number;
}): LteConnectQrV1 {
  const { settings, network, hostChoice, protocol } = opts;
  let host = pickDirectHost(network, settings.directAdvertise);
  if (hostChoice === 'lan' && network.lanIp) host = network.lanIp;
  if (hostChoice === 'tailscale' && network.tailscaleIp) host = network.tailscaleIp;
  if (hostChoice === 'custom' && opts.customHost?.trim()) host = opts.customHost.trim();

  const latencyMs = settings.latencyMs;
  const bitrate = opts.recommendedBitrateKbps ?? 4000;

  if (protocol === 'srt') {
    const streamid = srtStreamId('publish', 'liveu');
    // mode=caller: iOS HaishinKit / 대부분 SRT 센더 호출 모드
    const srtUrl = `srt://${host}:8890?streamid=${streamid}&latency=${latencyMs}&mode=caller`;
    return {
      v: 1,
      app: QR_APP_ID,
      mode: 'direct',
      protocol: 'srt',
      host,
      port: 8890,
      streamid,
      path: 'liveu',
      srtUrl,
      latencyMs,
      recommendedBitrateKbps: bitrate,
      hosts: {
        lan: network.lanIp,
        tailscale: network.tailscaleIp,
        custom: opts.customHost?.trim() || null,
      },
      note:
        '같은 Wi‑Fi(브리지 LAN) 또는 Tailscale. QR 호스트가 172.31.x(Hyper-V)면 브리지를 재시작하거나 Tailscale/직접 입력으로 192.168.x를 고르세요. UDP 8890.',
    };
  }

  const path = 'vidiu';
  const rtmpUrl = `rtmp://${host}:1935/${path}`;
  return {
    v: 1,
    app: QR_APP_ID,
    mode: 'direct',
    protocol: 'rtmp',
    host,
    port: 1935,
    path,
    rtmpUrl,
    latencyMs,
    recommendedBitrateKbps: bitrate,
    hosts: {
      lan: network.lanIp,
      tailscale: network.tailscaleIp,
      custom: opts.customHost?.trim() || null,
    },
    note: '같은 망 또는 Tailscale이 필요합니다. 공유기 포트포워딩(TCP 1935)이 필요할 수 있습니다.',
  };
}

export function buildRelayConnectQr(opts: {
  settings: AppSettings;
  protocol: QrProtocol;
  channel: 'liveu' | 'vidiu' | 'mobile';
  recommendedBitrateKbps?: number;
}): LteConnectQrV1 {
  const { settings, protocol, channel } = opts;
  const { host, srtPort, rtmpPort } = resolveRelayHost(settings);
  const tenant = settings.tenantId.trim() || 'TENANT';
  const token = settings.token || 'TOKEN';
  const latencyMs = settings.latencyMs;
  const bitrate = opts.recommendedBitrateKbps ?? 3500;
  const pathName =
    channel === 'mobile' ? `live/${tenant}/mobile` : `live/${tenant}/${channel}`;

  if (protocol === 'srt') {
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
      note: 'LTE 현장 → Oracle 공개 IP. 테넌트·토큰이 QR에 포함됩니다.',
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
    note: 'LTE 현장 → Oracle 공개 IP. 테넌트·토큰이 QR에 포함됩니다.',
  };
}

export function qrToJson(payload: LteConnectQrV1): string {
  return JSON.stringify(payload);
}
