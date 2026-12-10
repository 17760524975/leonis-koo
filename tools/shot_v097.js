/* v0.97 验收截图：① 通关红勾 + Yes 人声 ② 提示文案砍半 ③ 画布上不再有差异图
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.97/
 * 用法：node tools/shot_v097.js
 *
 *  01 四巧板第 6 关  红勾画完（勾落在作品包围盒中心）
 *  02 七巧板第 5 关  红勾画完（换数据集，作品更靠上，验勾跟着作品走）
 *  03 四巧板第 6 关  普通拼错：文案只剩「XXXX 不在这里」，画布上没有蓝/红印子
 *  04 七巧板第 5 关  同一支失败分支（7 块板那套）
 *  05 结算页         勾之后照常弹窗（回归：弹窗时序没被勾改坏）
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.97');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v097_01_check_lv6', s: 'win_check&set=tangram4&lv=5', wait: 2200,
    note: '四巧板第 6 关 红勾：白打底 + 红笔，压在作品中间' },
  { name: 'v097_02_check_t7', s: 'win_check&set=tangram7&lv=4', wait: 2200,
    note: '七巧板第 5 关 红勾：勾跟着作品包围盒走，不写死画布中心' },
  { name: 'v097_03_fail_lv6', s: 'fail&set=tangram4&lv=5', wait: 2200,
    note: '拼错：文案「小三角 不在这里」，画布上没有差异图印子' },
  { name: 'v097_04_fail_t7', s: 'fail&set=tangram7&lv=4&dx=420', wait: 2200,
    note: '七巧板同一支失败分支：同样只有一句话、没有印子' },
  { name: 'v097_05_result', s: 'result', wait: 2600,
    note: '结算页：勾之后照常弹窗（时序没被改坏）' }
];

/* 每张独立 user-data-dir + 截前删旧图：同一目录连跑时首张会撞 profile 锁被吞掉，
 * 文件还是上一次的，肉眼看不出来（v0.95 踩过一次）。 */
function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v097s_' + idx,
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
