/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 */
import type { BridgeConnection } from './devicePresets';
import type { AppSettings, ConnectionUrls, LatencyMs, NetworkHints, PublishUrls } from './types';
import { DEFAULT_RELAY } from './types';

export function pickDirectHost(network: NetworkHints, prefer: AppSettings['directAdvertise']): string {
  if (prefer === 'lan' && network.lanIp) return network.lanIp;
  if (prefer === 'tailscale' && network.tailscaleIp) return network.tailscaleIp;
  return network.lanIp || network.tailscaleIp || '127.0.0.1';
}

export function resolveRelayHost(settings: AppSettings): { host: string; srtPort: number; rtmpPort: number } {
  if (settings.mode === 'relay-custom') {
    return {
      host: settings.customHost.trim() || '127.0.0.1',
      srtPort: settings.customSrtPort || 8890,
      rtmpPort: settings.customRtmpPort || 1935,
    };
  }
  if (settings.mode === 'relay-default') {
    const host = (settings.cachedRelayHost || DEFAULT_RELAY.host || '').trim();
    return {
      host: host || '127.0.0.1',
      srtPort: settings.cachedRelaySrtPort || DEFAULT_RELAY.srtPort,
      rtmpPort: settings.cachedRelayRtmpPort || DEFAULT_RELAY.rtmpPort,
    };
  }
  return { host: '127.0.0.1', srtPort: 8890, rtmpPort: 1935 };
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
      localReadUrl: `rtmp://127.0.0.1:1935/${conn.path}`,
      readSrtUrl: `srt://127.0.0.1:8890?streamid=${srtStreamId('read', conn.path)}&latency=${latency}&mode=caller`,
    };
  }

  const { host, srtPort, rtmpPort } = resolveRelayHost(settings);
  const tenant = settings.tenantId.trim() || 'TENANT';
  const pass = settings.token || 'TOKEN';
  const pathName = relayPath(settings, conn);
  // 브리지 내부 NDI 읽기용 — 로컬 암호화 저장소의 토큰 사용(QR에는 넣지 않음)
  const publishUrl =
    conn.protocol === 'srt'
      ? `srt://${host}:${srtPort}?streamid=${encodeURIComponent(srtStreamId('publish', pathName, tenant, pass))}&latency=${latency}`
      : `rtmp://${host}:${rtmpPort}/${pathName}?user=${encodeURIComponent(tenant)}&pass=${encodeURIComponent(pass)}`;
  const readSrtUrl = `srt://${host}:${srtPort}?streamid=${encodeURIComponent(srtStreamId('read', pathName, tenant, pass))}&latency=${latency}`;

  return {
    connectionId: conn.id,
    label: conn.label,
    protocol: conn.protocol,
    publishUrl,
    localReadUrl: readSrtUrl,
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
