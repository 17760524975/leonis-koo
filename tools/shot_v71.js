/* v0.71 验收截图：工具栏返回 / 未解锁锁态 / 主页切换只选中
 * 用法：node tools/shot_v71.js
 *
 * 注意：本机 Edge headless 有时静默不出图（exit 0 但没文件）。
 * 出不来就退回软件光栅器：node tools/shot_v71_soft.js && node tools/bmp2png.js，
 * 产物在 tools/out/v71/。两者验的是同一批画面。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'out');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const urlBase = 'file:///' + path.join(ROOT, 'tools', 'harness.html').replace(/\\/g, '/');

const SHOTS = [
  /* 1. 对局页工具栏：第 5 格现在是「返回」，刷新已下线 */
  { name: 'v71_play_toolbar',  q: 'screen=play&w=750&level=4' },
  { name: 'v71_play_toolbar_dark', q: 'screen=play&w=750&level=4&skin=dusk' },
  /* 2. 关卡页：未解锁只露锁 + 待解锁，已解锁才露图案 */
  { name: 'v71_levels_locked',   q: 'screen=levels&w=750&unlocked=3' },
  { name: 'v71_levels_unlocked', q: 'screen=levels&w=750&unlocked=99' },
  { name: 'v71_levels_locked_dark', q: 'screen=levels&w=750&unlocked=3&skin=dusk' },
  /* 3. 主页：切到七巧板只做选中，仍停在主页 */
  { name: 'v71_home_t4', q: 'screen=home&w=750&set=tangram4' },
  { name: 'v71_home_t7', q: 'screen=home&w=750&set=tangram7' }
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
const udd = path.join(os.tmpdir(), 'v71_edge_' + process.pid);
fs.mkdirSync(udd, { recursive: true });

let bad = 0;
const manifest = [];
for (const s of SHOTS) {
  const file = path.join(OUT, s.name + '.png');
  try { fs.unlinkSync(file); } catch (e) {}
  const args = [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--force-device-scale-factor=1',
    '--user-data-dir=' + udd,
    '--window-size=750,1624',
    '--virtual-time-budget=4200',
    '--screenshot=' + file,
    urlBase + '?' + s.q
  ];
  spawnSync(EDGE, args, { encoding: 'utf8', timeout: 60000 });
  const ok = fs.existsSync(file) && fs.statSync(file).size > 5000;
  if (!ok) bad++;
  const dim = pngSize(file);
  manifest.push({ name: s.name, ok, size: ok ? fs.statSync(file).size : 0, dim });
  console.log((ok ? 'OK  ' : 'FAIL') + '  ' + s.name + (dim ? '  ' + dim[0] + 'x' + dim[1] : ''));
}

fs.writeFileSync(path.join(OUT, 'v71_manifest.json'), JSON.stringify(manifest, null, 2));
console.log('\nSHOT_V71_DONE total=' + SHOTS.length + ' failed=' + bad);
process.exit(bad ? 1 : 0);
