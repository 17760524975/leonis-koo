/* v0.120 截图：星图标恒金 / 本周榜上榜口径
 * 用法：node tools/shot_v119.js [序号]
 *
 * 全部走 preview/_shot.html 的 ranktier 场景：把一张 20 条的榜单塞进按页签存的
 * rankCache，再由 core 自己渲染 —— 截到的就是真机同一条绘制路径（数字颜色、裁剪、
 * 滚动条都是 core 画的，不是另画一张示意图）。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.120');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SHOT = path.join(ROOT, 'preview', '_shot.html');

function fileUrl(p) { return 'file:///' + p.replace(/\\/g, '/'); }

const SHOTS = [
  { name: 'v120_01_rank_gold_star', url: fileUrl(SHOT) + '?s=ranktier&tab=0&scroll=0',
    wait: 2800,
    note: '全国榜首屏：星图标全是同一枚金星，只有数字分四档（250/150/80/20）' },
  { name: 'v120_02_weekly_hint', url: fileUrl(SHOT) + '?s=ranktier&tab=2&scroll=0',
    wait: 3200,
    note: '本周榜首屏：常驻卡写清上榜口径 + 「周一 00:00 重置」' },
  { name: 'v120_03_weekly_scrolled', url: fileUrl(SHOT) + '?s=ranktier&tab=2&scroll=980',
    wait: 3200,
    note: '本周榜滑到中段（三榜都能滑，这版没退化）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const prof = path.join(require('os').tmpdir(), 'edgeshot_v120_' + idx);
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--no-sandbox',
      '--disable-extensions',
      '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
      '--user-data-dir=' + prof,
      '--window-size=776,1717', '--virtual-time-budget=' + budget,
      '--disable-features=Translate', '--screenshot=' + file, url],
      { encoding: 'utf8', timeout: 90000 });
    if (fs.existsSync(file) && fs.statSync(file).size > 30000) return;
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
  const f = path.join(OUT, sh.name + '.png');
  console.log('[' + (i + 1) + '/' + SHOTS.length + '] ' + sh.name);
  shoot(sh.url, f, sh.wait, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 30000;
  if (!ok) { bad++; console.log('  ! 失败或文件过小'); }
  else console.log('  ok ' + (fs.statSync(f).size / 1024).toFixed(0) + ' KB  ' + sh.note);
}
console.log(bad ? ('\n有 ' + bad + ' 张没出来') : '\n全部完成 → ' + OUT);
process.exit(bad ? 1 : 0);
