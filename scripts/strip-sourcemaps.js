#!/usr/bin/env node
/** 빌드 산출물에서 *.map 제거 (asar에 실수로 들어가지 않게) */
const fs = require('fs');
const path = require('path');

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p);
    else if (name.endsWith('.map')) fs.unlinkSync(p);
  }
}

walk(path.join(__dirname, '..', 'out'));
console.log('sourcemaps stripped from out/');
