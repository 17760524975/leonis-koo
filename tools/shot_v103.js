/* v0.103 截图：同形板件互换后不再判死
 *   01 第 57 关「猪」题目卡（对照用：玩家拼的就是这张剪影）
 *   02 大三角 T1/T2 互换后 → 通关（结算）
 *   03 小三角 T4/T5 互换后 → 也通关（同形规则不是给某两块特调）
 * 走 preview/_shot.html（真浏览器、真素材、真字体）。输出 docs/shots/v0.103/
 * 用法：node tools/shot_v103.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.103');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

require(path.join(ROOT, 'js/levels.js'));
const SET = globalThis.TANGRAM_SETS.tangram7;
const LV = 57;
const lv = SET.levels.find(l => l.id === LV);
const byId = {};
lv.solution.forEach(s => { byId[s.id] = s; });

/* 把一对同形块互换坑位，其余不动 */
function poseSwap(a, b) {
  return lv.solution.map(s => {
    let slot = s;
    if (s.id === a) slot = byId[b];
    if (s.id === b) slot = byId[a];
    return s.id + ':' + slot.x.toFixed(2) + ':' + slot.y.toFixed(2) + ':' +
      slot.angle + ':' + (slot.flipped ? 1 : 0);
  }).join(';');
}

const SHOTS = [
  { name: 'v103_01_qcard57', s: 'qcard&set=tangram7&lv=' + LV, wait: 2400,
    note: '第 57 关「猪」题目卡（对照：玩家拼的就是这张）' },
  { name: 'v103_02_board_T1T2', s: 'pose&set=tangram7&lv=' + LV + '&p=' + encodeURIComponent(poseSwap('T1', 'T2')), wait: 5000,
    note: '盘面：大三角 T1/T2 互换坑位（蓝在左、橙在右，与题库解相反）' },
  { name: 'v103_03_win_T1T2', s: 'pose&set=tangram7&lv=' + LV + '&win=1&p=' + encodeURIComponent(poseSwap('T1', 'T2')), wait: 5000,
    note: '同一盘 → 判通关，进结算（diff=0.00）' },
  { name: 'v103_04_board_T4T5', s: 'pose&set=tangram7&lv=' + LV + '&p=' + encodeURIComponent(poseSwap('T4', 'T5')), wait: 5000,
    note: '盘面：小三角 T4/T5 互换坑位' },
  { name: 'v103_05_win_T4T5', s: 'pose&set=tangram7&lv=' + LV + '&win=1&p=' + encodeURIComponent(poseSwap('T4', 'T5')), wait: 5000,
    note: '同一盘 → 也判通关（同形规则通用，不是给某两块特调）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v103s_' + idx + '_' + Date.now(),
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
