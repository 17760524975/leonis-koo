/* v0.95 验收截图：提示条上移 + 去掉「拼错不用减3秒」
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.95/
 * 用法：node tools/shot_v095.js
 *
 *  01 四巧板第 6 关「只差最后一块」—— 鼓励主条，位置在题目卡下方、拼图区上方
 *  02 四巧板第 6 关普通拼错     —— 只有一句理由，不带「-3s」，也没有右侧小条
 *  03 七巧板第 5 关普通拼错     —— 换一套数据集再验一次位置（7 块板、剪影更靠上）
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.95');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  {
    name: 'v095_01_tip_laststep_lv6',
    s: 'laststep&set=tangram4&lv=5', wait: 2200,
    note: '四巧板第 6 关 只差最后一块：鼓励主条画在盘面上部，右侧不再挂小条'
  },
  {
    name: 'v095_02_tip_fail_lv6',
    s: 'fail&set=tangram4&lv=5', wait: 2200,
    note: '四巧板第 6 关 普通拼错：只有一句理由，不带 -3s'
  },
  {
    name: 'v095_03_tip_fail_t7',
    s: 'fail&set=tangram7&lv=4&dx=420', wait: 2200,
    note: '七巧板第 5 关 普通拼错：同一位置在新数据集上也成立'
  }
];

function shoot(url, file, budget) {
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v095',
    '--window-size=776,1717', '--virtual-time-budget=' + budget,
    '--screenshot=' + file, url], { encoding: 'utf8', timeout: 120000 });
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

let bad = 0;
for (const sh of SHOTS) {
  const url = 'file:///' + SHOT_PAGE.replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  shoot(url, f, sh.wait);
  const ok = fs.existsSync(f);
  if (!ok) bad++;
  console.log((ok ? 'OK ' : 'XX ') + sh.name + '  ' + sh.note);
}
process.exit(bad ? 1 : 0);
