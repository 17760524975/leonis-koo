/* v0.92 验收截图：结算弹窗新版式 + 顶部散落特效
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.92/
 * 用法：node tools/shot_v092.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.92');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const SHOTS = [
  { name: 'v092_01_result_first', s: 'result', wait: 2200, note: '首通结算页（奖励行图标+数字、悬浮图标、下一关 -2）' },
  { name: 'v092_02_result_mid', s: 'result_mid', wait: 1400, note: '面板刚出：彩带/花瓣/蝴蝶正从顶部下落，图案无发光' },
  { name: 'v092_03_result_nogain', s: 'result_again', wait: 2400, note: '重玩无奖励：灰色巧币 + +0' }
];

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

for (const sh of SHOTS) {
  const url = 'file:///' + path.join(ROOT, 'preview', '_shot.html').replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v092',
    '--window-size=776,1717', '--virtual-time-budget=' + sh.wait,
    '--screenshot=' + f, url], { encoding: 'utf8', timeout: 90000 });
  console.log((fs.existsSync(f) ? 'OK ' : 'XX ') + sh.name + '  ' + sh.note);
}
