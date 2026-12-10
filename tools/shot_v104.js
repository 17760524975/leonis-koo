/* v0.104 截图：吸附取消 + 判定按「槽位分配」容忍手摆
 *   01 第 57 关「猪」题目卡（对照）
 *   02 用户那一盘：四块同形板互换 + 0.3u 手摆，盘面原样
 *   03 同一盘 → 通关结算
 *   04 第 5 关「长方形」（另一解通路）同样带 0.3u 手摆 → 通关
 * 走 preview/_shot.html（真浏览器、真素材、真字体）。输出 docs/shots/v0.104/
 * 用法：node tools/shot_v104.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.104');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

require(path.join(ROOT, 'js/levels.js'));
const SET = globalThis.TANGRAM_SETS.tangram7;
const GAME_U = 130;

let seed = 99;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

/* 位姿串：solution + 可选同形互换 + 可选手摆抖动（单位 u） */
function pose(lvId, swapPairs, jitterU) {
  const lv = SET.levels.find(l => l.id === lvId);
  const byId = {};
  lv.solution.forEach(s => { byId[s.id] = s; });
  return lv.solution.map(s => {
    const slot = swapPairs && swapPairs[s.id] ? byId[swapPairs[s.id]] : s;
    let x = slot.x, y = slot.y;
    if (jitterU) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * jitterU * GAME_U;
      x += Math.cos(a) * d; y += Math.sin(a) * d;
    }
    return s.id + ':' + x.toFixed(2) + ':' + y.toFixed(2) + ':' + slot.angle + ':' + (slot.flipped ? 1 : 0);
  }).join(';');
}

const PAIR4 = { T1: 'T2', T2: 'T1', T4: 'T5', T5: 'T4' };

const SHOTS = [
  { name: 'v104_01_qcard57', s: 'qcard&set=tangram7&lv=57', wait: 2400,
    note: '第 57 关「猪」题目卡（对照）' },
  { name: 'v104_02_board57', s: 'pose&set=tangram7&lv=57&p=' + encodeURIComponent(pose(57, PAIR4, 0.3)), wait: 5000,
    note: '用户那一盘：四块同形板互换 + 0.3u 手摆（蓝在左、橙在右）' },
  { name: 'v104_03_win57', s: 'pose&set=tangram7&lv=57&win=1&p=' + encodeURIComponent(pose(57, PAIR4, 0.3)), wait: 5000,
    note: '同一盘 → 判通关（吸附已取消，误差全靠手摆）' },
  { name: 'v104_04_win05', s: 'pose&set=tangram7&lv=5&win=1&p=' + encodeURIComponent(pose(5, null, 0.3)), wait: 5000,
    note: '第 5 关「长方形」带 0.3u 手摆 → 也通关（另一解通路没被打回）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v104s_' + idx + '_' + Date.now(),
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
  shoot(url, f, sh.wait, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 20000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}
console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ 截图完成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
