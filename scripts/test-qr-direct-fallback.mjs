#!/usr/bin/env node
/** Relay 토큰 없을 때 Direct LAN QR로 폴백하는지 스모크 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// 빌드 산출물 우선, 없으면 tsx 경로 안내
let buildConnectQrForConnection;
try {
  ({ buildConnectQrForConnection } = await import('../out/shared/qrSchema.js'));
} catch {
  console.error('out/shared/qrSchema.js 없음 — npm run build:main 후 재실행');
  process.exit(1);
}

const conn = {
  id: 'c1',
  deviceType: 'iphone',
  label: 'iPhone',
  protocol: 'rtmp',
  path: 'iphone',
  ndiName: 'IPHONE-IN',
  enabled: true,
  recommendedBitrateKbps: 1800,
};
const network = { lanIp: '192.168.10.59', tailscaleIp: '100.64.193.121', publicIp: '129.225.203.47' };
const base = {
  mode: 'relay-default',
  latencyMs: 500,
  running: false,
  tenantId: '',
  token: '',
  customHost: '',
  customSrtPort: 8890,
  customRtmpPort: 1935,
  connections: [conn],
  directAdvertise: 'auto',
};

const fallback = buildConnectQrForConnection({ settings: base, network, connection: conn });
assert.equal(fallback.mode, 'direct');
assert.equal(fallback.host, '192.168.10.59');
assert.match(fallback.rtmpUrl || '', /rtmp:\/\/192\.168\.10\.59:1935\/iphone/);
assert.ok((fallback.note || '').includes('토큰 없음'));
assert.ok(!(fallback.rtmpUrl || '').includes('TENANT'));

const withTok = buildConnectQrForConnection({
  settings: { ...base, tenantId: 'demo', token: 'secret' },
  network,
  connection: conn,
});
assert.equal(withTok.mode, 'relay');
assert.equal(withTok.host, '129.225.203.47');
assert.ok(!(withTok.rtmpUrl || '').includes('TENANT'));
assert.equal(withTok.hosts?.lan, '192.168.10.59');

console.log('QR Direct fallback smoke OK');
