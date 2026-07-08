#!/usr/bin/env node
/* CSS/JS 캐시 버스팅 버전 스탬프.
 *
 * Auto-Scheduler/index.html 과 Race-Simulator/index.html 의 모든 `?v=...`
 * 쿼리를 현재 시각 기반 버전(vYYYYMMDDHHmm)으로 일괄 갱신한다.
 * GitHub Pages 가 자산을 10분(max-age=600) 캐시하므로, css/ 또는 js/ 를
 * 수정해 배포할 때는 반드시 이 스크립트를 실행한 뒤 커밋할 것.
 *
 * 사용법:  node scripts/bump_asset_version.js   (또는 npm run stamp)
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PAGES = [
  path.join(ROOT, 'Auto-Scheduler', 'index.html'),
  path.join(ROOT, 'Race-Simulator', 'index.html'),
];

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const version = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`;

for (const file of PAGES) {
  const before = fs.readFileSync(file, 'utf8');
  const after = before.replace(/\?v=[A-Za-z0-9]+/g, `?v=${version}`);
  if (before === after) {
    console.log(`unchanged: ${path.relative(ROOT, file)}`);
    continue;
  }
  fs.writeFileSync(file, after);
  console.log(`stamped ?v=${version}: ${path.relative(ROOT, file)}`);
}
