#!/usr/bin/env node
/** release/*-portable.exe → EXE/윈도우/ */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const ver = require(path.join(root, 'package.json')).version;
const src = path.join(root, 'release', `LTE-NDI-Bridge-${ver}-portable.exe`);
if (!fs.existsSync(src)) {
  console.error('portable exe 를 찾지 못했습니다:', src);
  process.exit(1);
}
const destDir = path.join(root, 'EXE', '윈도우');
const dest = path.join(destDir, `LTE-NDI-Bridge-윈도우-${ver}-portable.exe`);
fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(src, dest);
fs.writeFileSync(
  path.join(destDir, '빌드시각.txt'),
  new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }) + ' Asia/Seoul\n',
);
console.log('EXE 저장:', dest);
