/* v0.117 截图：设置页第三行「震动」的版式，以及加载页（进度条样式没动，只验不塌）
 * 用法：node tools/shot_v117.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.117');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v117_01_settings_three_rows', s: 'settings', wait: 2600,
    note: '设置页：音效 / 音乐 / 震动 三行，卡片 700，底部圆叉不压第三行' },
  { name: 'v117_02_boot_page', s: 'boot', wait: 2600,
    note: '加载页版式（进度条与百分比位置没动）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions',
      '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
      '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v117_' + idx,
      '--window-size=776,1717', '--virtual-time-budget=' + budget,
      '--disable-features=Translate', '--screenshot=' + file, url],
      { encoding: 'utf8', timeout: 120000 });
    if (fs.existsSync(file) && fs.statSync(file).size > 40000) return;
    if (r.error) console.log('  ! 第 ' + (attempt + 1) + ' 次 ' + (r.error.message || '').slice(0, 80));
  }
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
  console.log('[' + (i + 1) + '/' + SHOTS.length + '] ' + sh.name);
  shoot(url, f, sh.wait, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 40000;
  if (!ok) { bad++; console.log('  ! 失败或文件过小'); }
  else console.log('  ok ' + (fs.statSync(f).size / 1024).toFixed(0) + ' KB  ' + sh.note);
}
console.log(bad ? ('\n有 ' + bad + ' 张没出来') : '\n全部完成 → ' + OUT);
process.exit(bad ? 1 : 0);
