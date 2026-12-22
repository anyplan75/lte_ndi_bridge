#!/usr/bin/env node
/** release Windows portable/setup → EXE/윈도우/ */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const ver = pkg.version;
const build = pkg.build && pkg.build.buildVersion ? String(pkg.build.buildVersion) : '';
const suffix = build ? `-빌드${build}` : '';
const destDir = path.join(root, 'EXE', '윈도우');
fs.mkdirSync(destDir, { recursive: true });

function copyNamed(srcName, destName) {
  const src = path.join(root, 'release', srcName);
  if (!fs.existsSync(src)) return false;
  const dest = path.join(destDir, destName);
  fs.copyFileSync(src, dest);
  console.log('EXE 저장:', dest);
  return true;
}

const portableOk = copyNamed(
  `LTE-NDI-Bridge-${ver}-portable.exe`,
  `LTE-NDI-Bridge-윈도우-${ver}${suffix}-portable.exe`,
);
const setupOk = copyNamed(
  `LTE-NDI-Bridge-${ver}-setup.exe`,
  `LTE-NDI-Bridge-윈도우-${ver}${suffix}-setup.exe`,
);
if (!portableOk && !setupOk) {
  console.error('Windows 산출물을 찾지 못했습니다.');
  process.exit(1);
}
fs.writeFileSync(
  path.join(destDir, '빌드시각.txt'),
  new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }) + ' Asia/Seoul\n',
);
