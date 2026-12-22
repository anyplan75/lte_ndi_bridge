#!/usr/bin/env node
/**
 * LTE-NDI Bridge 로그인 서버.
 * 아이디·비밀번호를 확인하고, 성공하면 테넌트·토큰을 앱에만 돌려줍니다.
 * 계정 파일(비밀번호 해시·토큰)은 secrets/ 에만 둡니다. 값을 로그에 찍지 않습니다.
 */
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.LTE_BRIDGE_LOGIN_PORT || 3210);
const HOST = process.env.LTE_BRIDGE_LOGIN_HOST || '127.0.0.1';
const ACCOUNTS_FILE =
  process.env.LTE_BRIDGE_LOGIN_ACCOUNTS || path.join(ROOT, 'secrets', 'login-accounts.json');

const hits = new Map();

function json(res, status, body) {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(raw),
  });
  res.end(raw);
}

function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return xf || req.socket.remoteAddress || 'unknown';
}

function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 60_000;
  const max = 12;
  const cur = hits.get(ip) || [];
  const next = cur.filter((t) => now - t < windowMs);
  next.push(now);
  hits.set(ip, next);
  return next.length > max;
}

function loadAccounts() {
  const raw = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
  const list = Array.isArray(raw?.accounts) ? raw.accounts : [];
  return list.filter((a) => a && a.id && a.salt && a.hash && a.tenantId && a.token);
}

function hashPassword(password, saltHex) {
  const salt = Buffer.from(saltHex, 'hex');
  return crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
}

function safeEqualHex(a, b) {
  try {
    const ba = Buffer.from(String(a), 'hex');
    const bb = Buffer.from(String(b), 'hex');
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 8192) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function pathnameOf(req) {
  try {
    return new URL(req.url || '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '/';
  }
}

const server = http.createServer(async (req, res) => {
  const pathname = pathnameOf(req);
  const isHealth = req.method === 'GET' && (pathname === '/health' || pathname === '/lte-ndi-bridge/health');
  const isLogin = req.method === 'POST' && (pathname === '/login' || pathname === '/lte-ndi-bridge/login');

  if (isHealth) {
    json(res, 200, { ok: true, service: 'lte-ndi-bridge-login' });
    return;
  }

  if (!isLogin) {
    json(res, 404, { ok: false, error: 'not_found' });
    return;
  }

  const ip = clientIp(req);
  if (rateLimited(ip)) {
    json(res, 429, { ok: false, error: '잠시 후 다시 시도하세요.' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    json(res, 400, { ok: false, error: '요청을 읽지 못했습니다.' });
    return;
  }

  const id = String(payload?.id || '').trim();
  const password = String(payload?.password || '');
  if (!id || !password) {
    json(res, 400, { ok: false, error: '아이디와 비밀번호를 입력하세요.' });
    return;
  }

  let accounts;
  try {
    accounts = loadAccounts();
  } catch {
    json(res, 500, { ok: false, error: '로그인 서버 설정이 없습니다.' });
    return;
  }

  const account = accounts.find((a) => String(a.id) === id);
  const dummySalt = '00'.repeat(16);
  const salt = account ? String(account.salt) : dummySalt;
  const hash = hashPassword(password, salt);
  const matched = Boolean(account) && safeEqualHex(hash, account.hash);
  if (!matched) {
    json(res, 401, { ok: false, error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
    return;
  }

  json(res, 200, {
    ok: true,
    tenantId: String(account.tenantId),
    token: String(account.token),
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[lte-ndi-bridge-login] http://${HOST}:${PORT} health=/health login=/login`);
});
