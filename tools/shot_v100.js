/* v0.100 截图：① 第 1 关教学演示卡（中央拼法图 + 白色小手：拖 / 转 / 翻三个瞬间）
 *               ② 复活面板「每关仅此 1 次」与用尽后的置灰
 *               ③ 提示面板「免费一次」与用尽后的置灰
 * 走 preview/_shot.html（真浏览器、真素材、真字体）。输出 docs/shots/v0.100/
 * 用法：node tools/shot_v100.js [序号]
 *
 *  demoMs = 4200，所以 at=600 是拖动中（p≈0.14）、1700 是转正（p≈0.40）、
 *  2650 是翻面（p≈0.63）。at= 会让页面冻结时钟再手动拨 state.time，
 *  否则无头浏览器的虚拟时钟早把演示跑过好几轮了。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.100');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v100_01_tut4_drag', s: 'tut&set=tangram4&lv=0&at=600', wait: 2600,
    note: '四巧板第 1 关：中央拼法图 + 白手拖板（说明「按住板子，拖到虚线处」）' },
  { name: 'v100_02_tut4_rot', s: 'tut&set=tangram4&lv=0&at=1700', wait: 2600,
    note: '四巧板第 1 关：转正阶段（旋转箭头 + 「拖住小圆点」）' },
  { name: 'v100_03_tut4_flip', s: 'tut&set=tangram4&lv=0&at=2650', wait: 2600,
    note: '四巧板第 1 关：翻面阶段（双击涟漪 + 「双击板子，或点下方翻面按钮」）' },
  { name: 'v100_04_tut7_drag', s: 'tut&set=tangram7&lv=0&at=600', wait: 2600,
    note: '七巧板第 1 关：7 块的分块着色拼法图' },
  { name: 'v100_05_tut7_rot', s: 'tut&set=tangram7&lv=0&at=1700', wait: 2600,
    note: '七巧板第 1 关：T2 转正演示' },
  { name: 'v100_06_revive_ok', s: 'revive&used=0&coin=1000', wait: 2200,
    note: '复活面板：还有 1 次，「+1 心 · 继续本关 · 每关仅此 1 次」' },
  { name: 'v100_07_revive_used', s: 'revive&used=1&coin=1000', wait: 2200,
    note: '复活面板：1 次已用掉，两枚按钮置灰 + 只剩「重新挑战」' },
  { name: 'v100_08_hint_free', s: 'hint1&ad=0&coin=500', wait: 2200,
    note: '提示面板：还能看视频（「免费一次」+ 每关只能看 1 次）' },
  { name: 'v100_09_hint_used', s: 'hint1&ad=1&coin=500', wait: 2200,
    note: '提示面板：免费用掉后按钮置灰「本关免费机会已用完」' }
];

/* 每张独立 user-data-dir + 截前删旧图：同一目录连跑时首张会撞 profile 锁被吞，
 * 文件还是上一次的，肉眼看不出来（v0.95 踩过一次）。 */
function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v100s_' + idx,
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
