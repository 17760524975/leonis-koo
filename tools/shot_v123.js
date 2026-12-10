/* v0.123 截图：三榜同一套行版式 + 本周榜真的列出来
 * 用法：node tools/shot_v123.js [序号]
 *
 * 全部走 preview/_shot.html 的 rank123 场景：把数据钉进 core 的 rankData，
 * 由 core 自己渲染（数字分档、星图标、奖牌、裁剪、滚动条都是真绘制路径）。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.123');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SHOT = path.join(ROOT, 'preview', '_shot.html');
const fileUrl = (p) => 'file:///' + p.replace(/\\/g, '/');

const SHOTS = [
  { name: 'v123_01_national', url: fileUrl(SHOT) + '?s=rank123&tab=0',
    wait: 2800, note: '全国榜：奖牌 / 金星 / 数字四档 / 行版式基准' },
  { name: 'v123_02_weekly', url: fileUrl(SHOT) + '?s=rank123&tab=2',
    wait: 3000, note: '本周榜：同一套行；副标题写「本周 N 关 · 连胜 M」' },
  { name: 'v123_03_weekly_me', url: fileUrl(SHOT) + '?s=rank123&tab=2&me=2',
    wait: 3000, note: '本周榜自己上榜（第 2 行）：金边高亮 + 奖牌 + 名次仍按复合条件' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const prof = path.join(require('os').tmpdir(), 'edgeshot_v123_' + idx);
  for (let a = 0; a < 3; a++) {
    const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--no-sandbox',
      '--disable-extensions', '--no-first-run', '--hide-scrollbars',
      '--force-device-scale-factor=2', '--user-data-dir=' + prof,
      '--window-size=776,1717', '--virtual-time-budget=' + budget,
      '--disable-features=Translate', '--screenshot=' + file, url],
      { encoding: 'utf8', timeout: 90000 });
    if (fs.existsSync(file) && fs.statSync(file).size > 30000) return;
    if (r.error) console.log('  ! 第 ' + (a + 1) + ' 次 ' + (r.error.message || '').slice(0, 80));
  }
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? parseInt(process.argv[2], 10) : null;
let bad = 0;
for (let i = 0; i < SHOTS.length; i++) {
  if (only != null && only !== i + 1) continue;
  const sh = SHOTS[i], f = path.join(OUT, sh.name + '.png');
  console.log('[' + (i + 1) + '/' + SHOTS.length + '] ' + sh.name);
  shoot(sh.url, f, sh.wait, i);
  if (fs.existsSync(f) && fs.statSync(f).size > 30000) {
    console.log('  ok ' + (fs.statSync(f).size / 1024).toFixed(0) + ' KB  ' + sh.note);
  } else { bad++; console.log('  ! 失败或文件过小'); }
}
process.exit(bad ? 1 : 0);
