import type { BridgeConnection } from './devicePresets';
import { relayPublishProtocol } from './devicePresets';
import type { AppSettings, ConnectionUrls, LatencyMs, NetworkHints, PublishUrls } from './types';
import { DEFAULT_RELAY } from './types';

export function pickDirectHost(network: NetworkHints, prefer: AppSettings['directAdvertise']): string {
  if (prefer === 'lan' && network.lanIp) return network.lanIp;
  if (prefer === 'tailscale' && network.tailscaleIp) return network.tailscaleIp;
  return network.lanIp || network.tailscaleIp || '127.0.0.1';
}

export function resolveRelayHost(settings: AppSettings): {
  host: string;
  readHost: string;
  srtPort: number;
  rtmpPort: number;
} {
  if (settings.mode === 'relay-custom') {
    const host = settings.customHost.trim() || '127.0.0.1';
    return {
      host,
      readHost: host,
      srtPort: settings.customSrtPort || 8890,
      rtmpPort: settings.customRtmpPort || 1935,
    };
  }
  if (settings.mode === 'relay-default') {
    const host = DEFAULT_RELAY.host;
    const readHost = DEFAULT_RELAY.readHost || host;
    return {
      host,
      readHost,
      srtPort: DEFAULT_RELAY.srtPort,
      rtmpPort: DEFAULT_RELAY.rtmpPort,
    };
  }
  return { host: '127.0.0.1', readHost: '127.0.0.1', srtPort: 8890, rtmpPort: 1935 };
}

/** MediaMTX SRT streamid: action:path:user:pass */
export function srtStreamId(
  action: 'publish' | 'read',
  path: string,
  user?: string,
  pass?: string,
): string {
  if (user && pass) return `${action}:${path}:${user}:${pass}`;
  return `${action}:${path}`;
}

function relayPath(settings: AppSettings, conn: BridgeConnection): string {
  const tenant = settings.tenantId.trim() || 'TENANT';
  return `live/${tenant}/${conn.path}`;
}

export function buildConnectionUrls(
  settings: AppSettings,
  network: NetworkHints,
  conn: BridgeConnection,
): ConnectionUrls {
  const latency = settings.latencyMs;

  if (settings.mode === 'direct') {
    const host = pickDirectHost(network, settings.directAdvertise);
    const publishUrl =
      conn.protocol === 'srt'
        ? `srt://${host}:8890?streamid=${srtStreamId('publish', conn.path)}&latency=${latency}&mode=caller`
        : `rtmp://${host}:1935/${conn.path}`;
    return {
      connectionId: conn.id,
      label: conn.label,
      protocol: conn.protocol,
      publishUrl,
      // Direct NDI 디코드: 프로토콜과 무관하게 로컬 RTMP 읽기(ffmpeg 단순화)
      localReadUrl: `rtmp://127.0.0.1:1935/${conn.path}`,
      readSrtUrl: `srt://127.0.0.1:8890?streamid=${srtStreamId('read', conn.path)}&latency=${latency}&mode=caller`,
    };
  }

  const { host, readHost, srtPort, rtmpPort } = resolveRelayHost(settings);
  const tenant = settings.tenantId.trim() || 'TENANT';
  const pass = settings.token || 'TOKEN';
  const pathName = relayPath(settings, conn);
  // 폰 Cam Relay 게시 = SRT(UDP 8890). VidiU 등 하드웨어는 연결 protocol 유지.
  const pubProto = relayPublishProtocol(conn);
  const publishUrl =
    pubProto === 'srt'
      ? // MediaMTX/libsrt는 streamid를 URL-decode하지 않음 → percent-encode 금지
        `srt://${host}:${srtPort}?streamid=${srtStreamId('publish', pathName, tenant, pass)}&latency=${latency}`
      : `rtmp://${host}:${rtmpPort}/${pathName}?user=${encodeURIComponent(tenant)}&pass=${encodeURIComponent(pass)}`;
  // Bridge 읽기: Tailscale RTMP(1935) 우선 — Cam이 SRT로 게시해도 MediaMTX path는 동일
  const readRtmpUrl = `rtmp://${readHost}:1935/${pathName}?user=${encodeURIComponent(tenant)}&pass=${encodeURIComponent(pass)}`;
  const readSrtUrl = `srt://${readHost}:${srtPort}?streamid=${srtStreamId('read', pathName, tenant, pass)}&latency=${latency}`;

  return {
    connectionId: conn.id,
    label: conn.label,
    protocol: pubProto,
    publishUrl,
    localReadUrl: readRtmpUrl,
    readSrtUrl,
  };
}

export function buildUrls(settings: AppSettings, network: NetworkHints): PublishUrls {
  const list = (settings.connections || []).filter((c) => c.enabled !== false);
  const connections = list.map((c) => buildConnectionUrls(settings, network, c));
  const firstSrt = connections.find((c) => c.protocol === 'srt') || connections[0];
  const firstRtmp = connections.find((c) => c.protocol === 'rtmp') || connections[0];
  const host =
    settings.mode === 'direct'
      ? pickDirectHost(network, settings.directAdvertise)
      : resolveRelayHost(settings).host;

  return {
    advertiseHost: host,
    connections,
    liveuSrt: firstSrt?.publishUrl || '',
    vidiuRtmp: firstRtmp?.publishUrl || '',
    readLiveuSrt: firstSrt?.readSrtUrl || firstSrt?.localReadUrl || '',
    readVidiuSrt: firstRtmp?.readSrtUrl || firstRtmp?.localReadUrl || '',
  };
}

export function latencyLabel(ms: LatencyMs): string {
  return `${ms} ms`;
}
