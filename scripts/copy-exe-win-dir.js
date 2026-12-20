#!/usr/bin/env node
/** release/win-unpacked → EXE/윈도우/ 및 zip */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const ver = require(path.join(root, 'package.json')).version;
const buildVer = require(path.join(root, 'package.json')).build?.buildVersion || '';
const src = path.join(root, 'release', 'win-unpacked');
if (!fs.existsSync(src)) {
  console.error('win-unpacked 를 찾지 못했습니다:', src);
  process.exit(1);
}
const destDir = path.join(root, 'EXE', '윈도우');
const label = buildVer
  ? `LTE-NDI-Bridge-윈도우-${ver}-빌드${buildVer}-unpacked`
  : `LTE-NDI-Bridge-윈도우-${ver}-unpacked`;
const dest = path.join(destDir, label);
fs.mkdirSync(destDir, { recursive: true });
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true });

const zipPath = path.join(destDir, `${label}.zip`);
fs.rmSync(zipPath, { force: true });
const z = spawnSync('zip', ['-r', '-q', zipPath, label], { cwd: destDir, stdio: 'inherit' });
if (z.status !== 0) {
  console.error('zip 실패 — 폴더만 복사됨:', dest);
} else {
  console.log('EXE zip:', zipPath);
}

fs.writeFileSync(
  path.join(destDir, '빌드시각.txt'),
  new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }) + ' Asia/Seoul\n',
);
console.log('EXE 저장:', dest);
