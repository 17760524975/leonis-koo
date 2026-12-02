/* v0.90 验收截图：设置页改版（红叉 / 无云端文案 / 无改昵称）+ 核定价格 + 进主页授权浮层
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.90/
 * 用法：node tools/shot_v090.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.90');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const urlBase = 'file:///' + path.join(ROOT, 'preview', '_shot.html').replace(/\\/g, '/');

const W = 750, H = 1624, SCALE = 1;
const CHROME_W = 26, CHROME_H = 93;      // 视口 = 窗口 − 这两个值（实测常量）

const SHOTS = [
  { name: 'v090_01_settings',   s: 'settings',  wait: 900, note: '设置页：红色圆叉关闭 / 无云端存档文案 / 无改昵称 / 无授权按钮' },
  { name: 'v090_02_skinpiece',  s: 'skinpiece', wait: 900, note: '板件页：糖果/马卡龙/金属已删，只剩 6 套，除经典外 200 价签' },
  { name: 'v090_03_skinbg',     s: 'skinbg',    wait: 900, note: '背景页：暖木微光免费，其余 5 套 300 价签' },
  { name: 'v090_04_skinboard',  s: 'skinboard', wait: 900, note: '底图页：奶油漆面免费，其余 5 套 200 价签' },
  { name: 'v090_05_auth',       s: 'auth',      wait: 900, note: '进主页的微信授权浮层' },
  { name: 'v090_06_home',       s: 'home',      wait: 700, note: '主页（默认背景改为暖木微光）' }
];

function pngSize(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.slice(1, 4).toString() !== 'PNG') return null;
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  } catch (e) { return null; }
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

let bad = 0;
for (const s of SHOTS) {
  const file = path.join(OUT, s.name + '.png');
  const args = [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--force-device-scale-factor=' + SCALE,
    '--window-size=' + (W + CHROME_W) + ',' + (H + CHROME_H),
    '--virtual-time-budget=' + (s.wait + 3000),
    '--screenshot=' + file,
    urlBase + '?s=' + s.s
  ];
  const r = spawnSync(EDGE, args, { encoding: 'utf8', timeout: 60000 });
  const sz = pngSize(file);
  const ok = sz && Math.abs(sz[0] - W) <= 30 && Math.abs(sz[1] - H) <= 100;
  if (!ok) bad++;
  console.log((ok ? 'ok   ' : 'FAIL ') + s.name + '  ' + (sz ? sz.join('×') : 'no file') + '  ' + s.note);
}
console.log(bad ? '\n!! ' + bad + ' 张没截好' : '\n全部截图完成：' + OUT);
