/* v0.93 验收截图：最后一步 tips / 结算页木牌与连胜条 / 皇冠 / 卡侧圆钮
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.93/
 * 用法：node tools/shot_v093.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.93');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const SHOTS = [
  { name: 'v093_01_laststep', s: 'laststep&lv=2', wait: 3000, note: '只差最后一步：主条「加油，只差最后一步啦」+ 右侧 tips「拼错不用减3秒」' },
  { name: 'v093_02_result', s: 'result', wait: 2600, note: '结算页：木牌不再压连胜条、皇冠替代奖杯、分享暖色、卡侧圆钮放大' }
];

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

for (const sh of SHOTS) {
  const url = 'file:///' + path.join(ROOT, 'preview', '_shot.html').replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v093',
    '--window-size=776,1717', '--virtual-time-budget=' + sh.wait,
    '--screenshot=' + f, url], { encoding: 'utf8', timeout: 90000 });
  console.log((fs.existsSync(f) ? 'OK ' : 'XX ') + sh.name + '  ' + sh.note);
}
