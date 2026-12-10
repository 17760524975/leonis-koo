/* v0.118 截图：分享卡（四巧 / 七巧各一张）+ 分享卡落地（真走链接）
 * 用法：node tools/shot_v118.js [序号]
 *
 * 第 3、4 张走的是**产品路径**：直接开 preview/index.html 并在地址栏带上
 * 分享卡里的参数（?lv=44&s=tangram7），让 game.js 自己解析、core 自己开这一关。
 * 截到的画面就是好友点开分享卡看到的那一屏。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.118');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT = path.join(ROOT, 'preview', '_shot.html');
const APP = path.join(ROOT, 'preview', 'index.html');

function fileUrl(p) { return 'file:///' + p.replace(/\\/g, '/'); }

const SHOTS = [
  { name: 'v118_01_card_tangram4', url: fileUrl(SHOT) + '?s=sharecard&set=tangram4&lv=12&stars=3',
    wait: 3000,
    note: '通关卡：四巧板第 12 关 —— 标签必须是「四巧板 · 第 12 关」，底部「点开就拼这一关」' },
  { name: 'v118_02_card_tangram7', url: fileUrl(SHOT) + '?s=sharecard&set=tangram7&lv=57&stars=2',
    wait: 3000,
    note: '通关卡：七巧板第 57 关（原来唯一正确的那种，确认没被改坏）' },
  { name: 'v118_03_landing_tangram7', url: fileUrl(APP) + '?lv=44&s=tangram7',
    wait: 6000,
    note: '点开分享卡的落地：直接第 44 关（走 game.js 解析 → core.openSharedLevel）' },
  { name: 'v118_04_landing_tangram4', url: fileUrl(APP) + '?lv=8&s=tangram4',
    wait: 6000,
    note: '落地的另一套：四巧板第 8 关（数据集随 s 一起切）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const prof = path.join(require('os').tmpdir(), 'edgeshot_v118_' + idx);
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
