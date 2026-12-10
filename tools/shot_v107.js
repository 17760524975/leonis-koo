/* v0.107 截图：用户 12/4 第三次反馈
 *   01-03 排行榜三页签（全国 / 好友 / 本周）：奖牌图 + 圆角方头像 + 星图标 + 行高翻倍
 *   04-05 教学关：卡内小手换成用户给的 PNG、画布上小手同款
 * 用法：node tools/shot_v107.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.107');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v107_01_rank_nation', s: 'rank&mock=1&tab=0', note: '全国榜：奖牌图 / 圆角方头像 / 星图标 / 红盘关闭钮' },
  { name: 'v107_02_rank_friend', s: 'rank&mock=1&tab=1', note: '好友榜：同一套行样式' },
  { name: 'v107_03_rank_week', s: 'rank&mock=1&tab=2', note: '本周榜：连胜 / 本周关数副信息' },
  { name: 'v107_04_tut_hand', s: 'tut&set=tangram7&lv=0&at=100', note: '教学卡：用户给的卡通小手 PNG' },
  { name: 'v107_05_tut_hand_drag', s: 'tut&set=tangram7&lv=0&at=1600', note: '教学拖动帧：小手按住演示板' }
];

function shoot(url, file, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions', '--no-first-run',
    '--hide-scrollbars', '--force-device-scale-factor=2',
    '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v107_' + idx + '_' + Date.now(),
    '--window-size=414,896', '--virtual-time-budget=3000',
    '--screenshot=' + file, url], { encoding: 'utf8', timeout: 150000 });
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? parseInt(process.argv[2], 10) : null;
let bad = 0;
for (let i = 0; i < SHOTS.length; i++) {
  const sh = SHOTS[i];
  if (only != null && only !== i + 1) continue;
  const url = 'file:///' + PAGE.replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  shoot(url, f, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 8000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}
console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ 截图完成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
