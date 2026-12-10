/* v0.116：把「很乱却判过」的那一瓶拍出来（四巧板 21 / 25）
 * 用法：node tools/shot_mess.js
 * 产出：docs/shots/v0.116/mess_21.png、mess_25.png（盘面：win 关掉，只看板）
 * 同时把 _shot.html 写进 title 的判定结论打出来。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.116');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'mess_21', lv: 21,
    p: 'A:524.9:444.4:135:0;D:549.3:604.6:135:0;C:718.0:411.3:315:0;B:579.9:474.9:135:0' },
  { name: 'mess_25', lv: 25,
    p: 'A:561.7:575.5:45:0;D:387.6:536.3:135:1;C:511.7:649.3:45:1;B:383.2:652.9:135:0' }
];
if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

for (let i = 0; i < SHOTS.length; i++) {
  const sh = SHOTS[i];
  const url = 'file:///' + PAGE.replace(/\\/g, '/') +
    '?s=pose&set=tangram4&lv=' + sh.lv + '&p=' + sh.p;
  const f = path.join(OUT, sh.name + '.png');
  try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (e) {}
  const dom = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions',
    '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
    '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v116_mess_' + i,
    '--window-size=776,1717', '--virtual-time-budget=2600',
    '--disable-features=Translate', '--dump-dom', url],
    { encoding: 'utf8', timeout: 120000 });
  const t = /<title>([^<]*)<\/title>/.exec((dom.stdout || '') + '');
  console.log('[' + (i + 1) + '/' + SHOTS.length + '] 第 ' + sh.lv + ' 关 ' + (t ? t[1] : '（读不到 title）'));
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions',
    '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
    '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v116_mess_' + i,
    '--window-size=776,1717', '--virtual-time-budget=2600',
    '--disable-features=Translate', '--screenshot=' + f, url],
    { encoding: 'utf8', timeout: 120000 });
  console.log(fs.existsSync(f) && fs.statSync(f).size > 40000
    ? '  ok ' + (fs.statSync(f).size / 1024).toFixed(0) + 'KB  ' + path.relative(ROOT, f)
    : '  ! 截图失败');
}
