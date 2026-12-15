#!/usr/bin/env node
/**
 * LTE-NDI 보호 API (클라우드/Oracle 배포용 스텁)
 * 환경변수:
 *   PORT, LTE_NDI_RELAY_HOST, LTE_NDI_RELAY_SRT_PORT, LTE_NDI_RELAY_RTMP_PORT
 *   LTE_NDI_TICKET_SECRET — 티켓 HMAC용(배포 시 필수)
 * 비밀 값은 로그에 찍지 않습니다.
 */
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const RELAY_HOST = process.env.LTE_NDI_RELAY_HOST || '';
const SRT_PORT = Number(process.env.LTE_NDI_RELAY_SRT_PORT || 8890);
const RTMP_PORT = Number(process.env.LTE_NDI_RELAY_RTMP_PORT || 1935);
const TICKET_SECRET = process.env.LTE_NDI_TICKET_SECRET || crypto.randomBytes(32).toString('hex');

/** @type {Map<string, object>} */
const tickets = new Map();

function json(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function loadBundledCatalog() {
  // 선택: api/catalog-snapshot.json 이 있으면 사용, 없으면 빈 배열
  const p = path.join(__dirname, 'catalog-snapshot.json');
  try {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    /* ignore */
  }
  return { version: 'empty', updatedAtMs: Date.now(), companies: [], products: [] };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && url.pathname === '/v1/health') {
    json(res, 200, { ok: true, service: 'lte-ndi-protection-cloud' });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/v1/relay/endpoints') {
    if (!RELAY_HOST) {
      json(res, 503, { error: 'LTE_NDI_RELAY_HOST unset' });
      return;
    }
    json(res, 200, {
      host: RELAY_HOST,
      srtPort: SRT_PORT,
      rtmpPort: RTMP_PORT,
      label: 'Configured relay',
      source: 'api',
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/v1/catalog/devices') {
    json(res, 200, loadBundledCatalog());
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v1/auth/session') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const tenantId = String(body.tenantId || '');
    const token = String(body.token || '');
    if (!tenantId || !token) {
      json(res, 400, { error: 'tenant_and_token_required' });
      return;
    }
    // 스텁: 실서비스에서는 MediaMTX/구독 DB 검증
    const sessionToken = crypto.createHmac('sha256', TICKET_SECRET).update(`${tenantId}:${Date.now()}`).digest('hex');
    json(res, 200, {
      sessionToken,
      expiresAtMs: Date.now() + 60 * 60 * 1000,
      tenantId,
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v1/qr/relay-ticket') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const tenantId = String(body.tenantId || '');
    const publishPass = String(body.publishPass || body.token || '');
    const pathName = String(body.path || '');
    const protocol = body.protocol === 'rtmp' ? 'rtmp' : 'srt';
    if (!RELAY_HOST || !tenantId || !publishPass || !pathName) {
      json(res, 400, { error: 'missing_fields' });
      return;
    }
    const ticketId = crypto.randomBytes(16).toString('hex');
    const expiresAtMs = Date.now() + 30 * 60 * 1000;
    tickets.set(ticketId, {
      tenantId,
      publishPass,
      path: pathName,
      protocol,
      host: RELAY_HOST,
      srtPort: SRT_PORT,
      rtmpPort: RTMP_PORT,
      latencyMs: Number(body.latencyMs || 500),
      expiresAtMs,
    });
    json(res, 200, {
      ticketId,
      expiresAtMs,
      redeemBaseUrl: `http://127.0.0.1:${PORT}`,
      host: RELAY_HOST,
      srtPort: SRT_PORT,
      rtmpPort: RTMP_PORT,
      path: pathName,
      protocol,
      latencyMs: Number(body.latencyMs || 500),
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v1/qr/redeem') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const ticketId = String(body.ticketId || '');
    const rec = tickets.get(ticketId);
    if (!rec || Date.now() > rec.expiresAtMs) {
      tickets.delete(ticketId);
      json(res, 404, { error: 'ticket_invalid_or_expired' });
      return;
    }
    tickets.delete(ticketId);
    if (rec.protocol === 'srt') {
      const streamid = `publish:${rec.path}:${rec.tenantId}:${rec.publishPass}`;
      json(res, 200, {
        streamid,
        path: rec.path,
        srtUrl: `srt://${rec.host}:${rec.srtPort}?streamid=${encodeURIComponent(streamid)}&latency=${rec.latencyMs}&mode=caller`,
        expiresAtMs: rec.expiresAtMs,
      });
      return;
    }
    json(res, 200, {
      path: rec.path,
      rtmpUrl: `rtmp://${rec.host}:${rec.rtmpPort}/${rec.path}?user=${encodeURIComponent(rec.tenantId)}&pass=${encodeURIComponent(rec.publishPass)}`,
      expiresAtMs: rec.expiresAtMs,
    });
    return;
  }
  json(res, 404, { error: 'not_found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[lte-ndi-protection] listening on :${PORT} (relay host configured: ${RELAY_HOST ? 'yes' : 'no'})`);
});
