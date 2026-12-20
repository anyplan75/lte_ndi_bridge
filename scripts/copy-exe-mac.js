#!/usr/bin/env node
/** release/mac-arm64|mac/*.app → EXE/맥/LTE-NDI-Bridge-맥-<ver>.app
 *  fs.cpSync 는 코드서명을 깨서 헬퍼(ICU)가 죽습니다. ditto 로 복사합니다.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const ver = require(path.join(root, 'package.json')).version;
const candidates = [
  path.join(root, 'release', 'mac-arm64', 'LTE-NDI-Bridge.app'),
  path.join(root, 'release', 'mac', 'LTE-NDI-Bridge.app'),
];
const src = candidates.find((p) => fs.existsSync(p));
if (!src) {
  console.error('Mac .app 을 찾지 못했습니다. pack:mac 을 먼저 실행하세요.');
  process.exit(1);
}
const destDir = path.join(root, 'EXE', '맥');
const dest = path.join(destDir, `LTE-NDI-Bridge-맥-${ver}.app`);
fs.mkdirSync(destDir, { recursive: true });
fs.rmSync(dest, { recursive: true, force: true });
execFileSync('ditto', [src, dest], { stdio: 'inherit' });
fs.writeFileSync(
  path.join(destDir, '빌드시각.txt'),
  new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }) + ' Asia/Seoul\n',
);
console.log('EXE 저장:', dest);
