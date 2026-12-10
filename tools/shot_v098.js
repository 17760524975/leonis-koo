/* v0.98 验收截图：① 通关瞬间画布上已经没有红勾（只剩板件收缩 + 花瓣）
 *                 ② 结算面板照常弹出（时序、音效都没被这刀切坏）
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.98/
 * 用法：node tools/shot_v098.js [序号]
 *
 *  01 四巧板第 6 关  定格在 win.t=400ms（v0.97 时这是「红勾正画到一半」的时刻）
 *  02 四巧板第 6 关  定格在 win.t=690ms（v0.97 时这是「勾刚好画完」的时刻）
 *  03 七巧板第 5 关  换数据集同样没有勾（排除「只是这一关数据的问题」）
 *  04 结算页         勾去掉之后弹窗时序与版式不变
 *
 * 为什么用 400 / 690 这两个数字：它们是 v0.97 验过勾的两个关键帧（起笔后 / 收笔后）。
 * 在同样的时刻截不到任何红线，才叫「真的去掉了」，而不是「换了个时间截不到」。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.98');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v098_01_win_t400', s: 'win_check&set=tangram4&lv=5&at=400', wait: 2200,
    note: '四巧板第 6 关 t=400ms：v0.97 此刻勾正画一半，现在画面干净' },
  { name: 'v098_02_win_t690', s: 'win_check&set=tangram4&lv=5&at=690', wait: 2200,
    note: '四巧板第 6 关 t=690ms：v0.97 此刻勾刚画完，现在没有勾' },
  { name: 'v098_03_win_t7', s: 'win_check&set=tangram7&lv=4&at=690', wait: 2200,
    note: '七巧板第 5 关：换数据集也没有勾（不是某一关的数据问题）' },
  { name: 'v098_04_result', s: 'result', wait: 2600,
    note: '结算页：面板照常弹，版式与星星数量都没变' }
];

/* 每张独立 user-data-dir + 截前删旧图：同一目录连跑时首张会撞 profile 锁被吞，
 * 文件还是上一次的，肉眼看不出来（v0.95 踩过一次）。 */
function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v098s_' + idx,
    '--window-size=776,1717', '--virtual-time-budget=' + budget,
    '--screenshot=' + file, url], { encoding: 'utf8', timeout: 150000 });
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
  const ok = fs.existsSync(f) && fs.statSync(f).size > 20000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}

console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ 截图完成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
