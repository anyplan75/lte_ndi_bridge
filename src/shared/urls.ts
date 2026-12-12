import type { AppSettings, LatencyMs, NetworkHints, PublishUrls } from './types';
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

export function buildUrls(settings: AppSettings, network: NetworkHints): PublishUrls {
  const latency = settings.latencyMs;
  if (settings.mode === 'direct') {
    const host = pickDirectHost(network, settings.directAdvertise);
    return {
      advertiseHost: host,
      liveuSrt: `srt://${host}:8890?streamid=${srtStreamId('publish', 'liveu')}&latency=${latency}&mode=caller`,
      vidiuRtmp: `rtmp://${host}:1935/vidiu`,
      readLiveuSrt: `srt://127.0.0.1:8890?streamid=${srtStreamId('read', 'liveu')}&latency=${latency}&mode=caller`,
      readVidiuSrt: `srt://127.0.0.1:8890?streamid=${srtStreamId('read', 'vidiu')}&latency=${latency}&mode=caller`,
    };
  }

  const { host, srtPort, rtmpPort } = resolveRelayHost(settings);
  const tenant = settings.tenantId.trim() || 'TENANT';
  const token = settings.token;
  const liveuPath = `live/${tenant}/liveu`;
  const vidiuPath = `live/${tenant}/vidiu`;
  const user = tenant;
  const pass = token || 'TOKEN';

  return {
    advertiseHost: host,
    liveuSrt: `srt://${host}:${srtPort}?streamid=${encodeURIComponent(srtStreamId('publish', liveuPath, user, pass))}&latency=${latency}`,
    vidiuRtmp: `rtmp://${host}:${rtmpPort}/${vidiuPath}?user=${encodeURIComponent(user)}&pass=${encodeURIComponent(pass)}`,
    readLiveuSrt: `srt://${host}:${srtPort}?streamid=${encodeURIComponent(srtStreamId('read', liveuPath, user, pass))}&latency=${latency}`,
    readVidiuSrt: `srt://${host}:${srtPort}?streamid=${encodeURIComponent(srtStreamId('read', vidiuPath, user, pass))}&latency=${latency}`,
  };
}

export function latencyLabel(ms: LatencyMs): string {
  return `${ms} ms`;
}
