/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 * 기본 릴레이 호스트 — 코드 하드코딩 대신 secrets/캐시/원격 API 순으로 읽습니다.
 */
import fs from 'fs';
import path from 'path';
import type { RelayEndpointInfo } from '../shared/apiTypes';
import { app } from 'electron';

const CACHE_NAME = 'relay-endpoints-cache.json';

export interface CachedRelay {
  host: string;
  srtPort: number;
  rtmpPort: number;
  label?: string;
  fetchedAtMs: number;
}

function cachePath(): string {
  return path.join(app.getPath('userData'), CACHE_NAME);
}

export function loadCachedRelay(): CachedRelay | null {
  try {
    const raw = fs.readFileSync(cachePath(), 'utf8');
    const j = JSON.parse(raw) as CachedRelay;
    if (j?.host) return j;
  } catch {
    /* 없음 */
  }
  return null;
}

export function saveCachedRelay(info: Omit<CachedRelay, 'fetchedAtMs'>): void {
  try {
    const data: CachedRelay = { ...info, fetchedAtMs: Date.now() };
    fs.writeFileSync(cachePath(), JSON.stringify(data, null, 2), { mode: 0o600 });
  } catch {
    /* ignore */
  }
}

/** secrets/oracle-relay.json (git 제외)에서 publicIp 등 */
export function loadSecretsRelay(appRoot: string): CachedRelay | null {
  try {
    const p = path.join(appRoot, 'secrets', 'oracle-relay.json');
    if (!fs.existsSync(p)) return null;
    const j = JSON.parse(fs.readFileSync(p, 'utf8')) as {
      publicIp?: string;
      srtPort?: number;
      rtmpPort?: number;
    };
    if (!j.publicIp) return null;
    return {
      host: j.publicIp,
      srtPort: j.srtPort || 8890,
      rtmpPort: j.rtmpPort || 1935,
      label: 'Oracle LTE Relay (secrets)',
      fetchedAtMs: Date.now(),
    };
  } catch {
    return null;
  }
}

export async function fetchRemoteRelayEndpoints(apiBase: string): Promise<CachedRelay | null> {
  const base = apiBase.replace(/\/$/, '');
  if (!base) return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`${base}/v1/relay/endpoints`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const j = (await res.json()) as { host?: string; srtPort?: number; rtmpPort?: number; label?: string };
    if (!j.host) return null;
    const cached: CachedRelay = {
      host: j.host,
      srtPort: j.srtPort || 8890,
      rtmpPort: j.rtmpPort || 1935,
      label: j.label,
      fetchedAtMs: Date.now(),
    };
    saveCachedRelay(cached);
    return cached;
  } catch {
    return null;
  }
}

export function resolveRelayEndpointInfo(opts: {
  appRoot: string;
  apiBaseUrl?: string;
  customHost?: string;
  customSrtPort?: number;
  customRtmpPort?: number;
  mode: string;
}): RelayEndpointInfo {
  if (opts.mode === 'relay-custom' && opts.customHost?.trim()) {
    return {
      host: opts.customHost.trim(),
      srtPort: opts.customSrtPort || 8890,
      rtmpPort: opts.customRtmpPort || 1935,
      label: 'Custom relay',
      source: 'fallback',
    };
  }
  const cached = loadCachedRelay();
  if (cached?.host) {
    return {
      host: cached.host,
      srtPort: cached.srtPort,
      rtmpPort: cached.rtmpPort,
      label: cached.label,
      source: 'cache',
    };
  }
  const secrets = loadSecretsRelay(opts.appRoot);
  if (secrets?.host) {
    return {
      host: secrets.host,
      srtPort: secrets.srtPort,
      rtmpPort: secrets.rtmpPort,
      label: secrets.label,
      source: 'secrets',
    };
  }
  // 최후: 환경변수 (코드에 공개 IP 하드코딩하지 않음)
  const envHost = process.env.LTE_NDI_RELAY_HOST?.trim();
  if (envHost) {
    return {
      host: envHost,
      srtPort: Number(process.env.LTE_NDI_RELAY_SRT_PORT || 8890),
      rtmpPort: Number(process.env.LTE_NDI_RELAY_RTMP_PORT || 1935),
      label: 'Env relay',
      source: 'fallback',
    };
  }
  return {
    host: '',
    srtPort: 8890,
    rtmpPort: 1935,
    label: 'Relay host unset',
    source: 'fallback',
  };
}
