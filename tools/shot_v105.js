/* v0.105 截图：三处用户反馈
 *   01 在线奖励面板（图标放大 + 底部「查找道具 ×N」已删）
 *   02 邀请有礼面板（奖励图标放大，进度条右移让位）
 *   03 分享卡 500×400（图案居中放大，不是整屏截图）
 *   04 主页（字体回到系统黑体）
 *   05 结算页（同字体，字重层次回来了）
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.105/
 * 窗口 520×932 @2x（要容得下 500×400 的分享卡）：776×1717 那档在「在线奖励」浮层上偶发把无头渲染器撑爆（exit 124），
 * 小一档就稳；分享卡是固定的 500×400 画布，与窗口无关。
 * 用法：node tools/shot_v105.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.105');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FF = 'D:/UseTool/yingdao/shadowbot-5.25.52/ffmpeg.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v105_01_online', s: 'online', wait: 3000,
    note: '在线奖励：图标放大、底部没有「灯泡 ×N」' },
  { name: 'v105_02_invite', s: 'invite', wait: 3000,
    note: '邀请有礼：奖励图标 42→54' },
  { name: 'v105_03_sharecard', s: 'sharecard&set=tangram7&lv=57&stars=3', wait: 4000,
    crop: '1000:800:0:0', note: '分享卡：图案居中、放大（500×400 的 2 倍图）' },
  { name: 'v105_04_home', s: 'home', wait: 2600, note: '主页：系统黑体' },
  { name: 'v105_05_result', s: 'result', wait: 3000, note: '结算页：同一套黑体' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v105s_' + idx + '_' + Date.now(),
    '--window-size=520,932', '--virtual-time-budget=' + budget,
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
  if (sh.crop && fs.existsSync(f)) {
    const tmp = path.join(OUT, '_' + sh.name + '.full.png');
    try { fs.renameSync(f, tmp); } catch (e) {}
    spawnSync(FF, ['-y', '-loglevel', 'error', '-i', tmp, '-vf', 'crop=' + sh.crop, f],
      { encoding: 'utf8', timeout: 60000 });
    try { fs.unlinkSync(tmp); } catch (e) {}
  }
  const ok = fs.existsSync(f) && fs.statSync(f).size > 8000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}
console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ 截图完成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
