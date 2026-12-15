#!/usr/bin/env node
/** Direct/Relay QR JSON 스키마 스모크 (Node) */
import assert from 'node:assert/strict';

const sampleDirect = {
  v: 1,
  app: 'lte-cam-sender',
  mode: 'direct',
  protocol: 'srt',
  host: '192.168.1.10',
  port: 8890,
  streamid: 'publish:liveu',
  path: 'liveu',
  srtUrl: 'srt://192.168.1.10:8890?streamid=publish:liveu&latency=500',
  latencyMs: 500,
  recommendedBitrateKbps: 4000,
};

function parse(raw) {
  const j = JSON.parse(raw);
  if (j.v !== 1 || j.app !== 'lte-cam-sender') return null;
  if (!j.host || !j.port || !j.protocol || !j.mode) return null;
  return j;
}

const p = parse(JSON.stringify(sampleDirect));
assert.ok(p);
assert.equal(p.mode, 'direct');
assert.equal(p.port, 8890);
assert.match(p.srtUrl, /^srt:\/\//);
console.log('QR schema smoke OK');
