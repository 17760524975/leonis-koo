/* v0.99 截图：① 第 1 关教学第一版（手势 + 玩法三步引导，四巧 / 七巧各两张）
 *               ② 10 倍奖励的金币翻倍动画（数字滚动 + 9 枚金币）
 * 走 preview/_shot.html（真浏览器、真素材、真字体）。输出 docs/shots/v0.99/
 * 用法：node tools/shot_v099.js [序号]
 *
 *  01 四巧板第 1 关·第 1 步「看题」   手指滑向题目形状
 *  02 四巧板第 1 关·第 2 步「上手」   手指把板拖上纸面
 *  03 七巧板第 1 关·第 1 步「看题」
 *  04 七巧板第 1 关·第 2 步「上手」
 *  05 结算页翻倍瞬间（mulFx.t=0）     数字还是原奖励 N
 *  06 结算页翻倍中途（mulFx.t=260）   数字滚到中间值 + 金币撒开
 *  07 结算页翻倍完成（mulFx.t=520）   数字停在 10N + ×10 角标弹入
 *
 * at=850 是手势动画的定格帧：demoMs=1900 时 p=0.45，手指刚好走到目标、
 * 按压涟漪最大（见 core.js drawTutHand 的 press 曲线）。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.99');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v099_01_tut4_look', s: 'tut&set=tangram4&lv=0&at=850', wait: 2400,
    note: '四巧板第 1 关·看题：手指滑向题目形状，顶部第 1/3 步 + 步骤圆点' },
  { name: 'v099_02_tut4_drag', s: 'tut&set=tangram4&lv=0&pose=onepiece&at=850', wait: 2400,
    note: '四巧板第 1 关·上手：已拖上一块板，指令切到「粘住」，第 2/3 步' },
  { name: 'v099_03_tut7_look', s: 'tut&set=tangram7&lv=0&at=850', wait: 2400,
    note: '七巧板第 1 关·看题：7 块板版本，同一套三步引导' },
  { name: 'v099_04_tut7_drag', s: 'tut&set=tangram7&lv=0&pose=onepiece&at=850', wait: 2400,
    note: '七巧板第 1 关·上手：拖动演示 + 第 2/3 步' },
  { name: 'v099_05_result_mul_0', s: 'result_mul&at=0', wait: 2400,
    note: '翻倍瞬间：奖励数字还是原值 N' },
  { name: 'v099_06_result_mul_260', s: 'result_mul&at=260', wait: 2400,
    note: '翻倍中途：数字滚动中，9 枚金币向上撒开' },
  { name: 'v099_07_result_mul_520', s: 'result_mul&at=520', wait: 2400,
    note: '翻倍完成：数字停在 10N，×10 角标弹入' }
];

/* 每张独立 user-data-dir + 截前删旧图：同一目录连跑时首张会撞 profile 锁被吞，
 * 文件还是上一次的，肉眼看不出来（v0.95 踩过一次）。 */
function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v099s_' + idx,
    '--window-size=776,1717', '--virtual-time-budget=' + budget,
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
  const ok = fs.existsSync(f) && fs.statSync(f).size > 20000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}
console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ 截图完成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
