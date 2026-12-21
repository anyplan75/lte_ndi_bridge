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
    return { host: DEFAULT_RELAY.host, srtPort: DEFAULT_RELAY.srtPort, rtmpPort: DEFAULT_RELAY.rtmpPort };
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
  const tenant = settings.tenantId.trim() || '_';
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

  const { host, srtPort, rtmpPort } = resolveRelayHost(settings);
  const tenant = settings.tenantId.trim();
  const pass = settings.token.trim();
  const pathName = relayPath(settings, conn);
  // 토큰 없으면 자리표시자 URL을 만들지 않음(Cam이 TENANT/TOKEN으로 오인 연결하지 않게)
  const credsOk = Boolean(tenant && pass);
  const publishUrl = !credsOk
    ? ''
    : conn.protocol === 'srt'
      ? `srt://${host}:${srtPort}?streamid=${encodeURIComponent(srtStreamId('publish', pathName, tenant, pass))}&latency=${latency}`
      : `rtmp://${host}:${rtmpPort}/${pathName}?user=${encodeURIComponent(tenant)}&pass=${encodeURIComponent(pass)}`;
  const readSrtUrl = !credsOk
    ? ''
    : `srt://${host}:${srtPort}?streamid=${encodeURIComponent(srtStreamId('read', pathName, tenant, pass))}&latency=${latency}`;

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
