/* v0.101 截图：四巧板第 2 关「绿块 / 蓝三角互换」这一盘
 *   ① 摆盘面：四块铺满同一轮廓，与题库解不同但几何合法
 *   ② 结算页：同一盘直接判「拼好了」
 *   ③ 对照：题库标准解摆盘面（说明两者轮廓一致）
 * 走 preview/_shot.html（真浏览器、真素材、真字体）。输出 docs/shots/v0.101/
 * 用法：node tools/shot_v101.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.101');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v101_01_swap_board', s: 'swap&lv=1&win=0', wait: 2400,
    note: '四巧板第 2 关：绿块与蓝三角互换（用户录屏那一盘），盘面不报错' },
  { name: 'v101_02_swap_win', s: 'swap&lv=1&win=1', wait: 7000,
    note: '同一盘直接进结算：拼好了 —— 这是 v0.100 过不去的那一盘' },
  { name: 'v101_03_std_board', s: 'play_pose&lv=1&id=__none&da=0&dx=0&dy=0', wait: 2400,
    note: '对照：题库标准解摆盘面（轮廓与上一张完全重合，只是内部分割不同）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v101s_' + idx,
    '--window-size=776,1717', '--virtual-time-budget=' + budget,
    '--screenshot=' + file, url], { encoding: 'utf8', timeout: 150000 });
  if (r.error) console.log('  ! ' + (r.error.message || '').slice(0, 120));
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const only = process.argv[2] ? parseInt(process.argv[2], 10) : null;
let bad = 0;
for (let i = 0; i < SHOTS.length; i++) {
  const sh = SHOTS[i];
  if (only != null && only !== i + 1) continue;
  const url = 'file:///' + SHOT_PAGE.replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  console.log('[' + (i + 1) + '/' + SHOTS.length + '] ' + sh.name);
  shoot(url, f, sh.wait, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 40000;
  if (!ok) { bad++; console.log('  ! 失败或文件过小'); }
  else console.log('  ok ' + (fs.statSync(f).size / 1024).toFixed(0) + ' KB  ' + sh.note);
}
console.log(bad ? ('\n有 ' + bad + ' 张没出来') : '\n全部完成 → ' + OUT);
