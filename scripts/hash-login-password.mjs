#!/usr/bin/env node
/** 로그인 비밀번호 해시만 만듦. 평문·토큰을 출력하지 않음. */
import crypto from 'crypto';
import fs from 'fs';

const password = process.env.LTE_BRIDGE_LOGIN_PASSWORD || '';
if (!password) {
  console.error('환경변수 LTE_BRIDGE_LOGIN_PASSWORD 가 필요합니다.');
  process.exit(1);
}
const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 32, { N: 16384, r: 8, p: 1 }).toString('hex');
const out = process.env.LTE_BRIDGE_HASH_OUT;
const payload = JSON.stringify({ salt, hash });
if (out) {
  fs.writeFileSync(out, payload, { mode: 0o600 });
} else {
  process.stdout.write(payload + '\n');
}
