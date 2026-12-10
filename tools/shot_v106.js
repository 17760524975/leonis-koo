/* v0.106 截图：用户 12/4 第二轮五条反馈
 *   01 教学初始帧：眼睛图标 + 三个圆点 + 拼法示意卡常驻 + 卡内小手
 *   02 教学拖动帧：小手按住演示板件
 *   03 圆点切到第 3 步：时钟图标 + 第 3 颗亮
 *   04 题目放大浮层（第 60 关「托盘」）：块缝已盖掉
 *   05 第 1 关教学：下方板件上的小手指真实那块
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.106/
 * 用法：node tools/shot_v106.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.106');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v106_01_tut_start', s: 'tut&set=tangram7&lv=0&at=100', wait: 2600,
    note: '教学首帧：提示条眼睛图标 + 三个圆点 + 示意卡常驻' },
  { name: 'v106_02_tut_drag', s: 'tut&set=tangram7&lv=0&at=1600', wait: 2600,
    note: '拖动演示：卡内小手按住演示板件' },
  { name: 'v106_03_tut_dot3', s: 'tut&set=tangram7&lv=0&at=1600&steps=4&sel=3', wait: 2600,
    note: '点第 3 颗圆点：图标换时钟、第 3 颗亮、卡片缩小靠边' },
  { name: 'v106_04_qhint60', s: 'qhint&set=tangram7&lv=60', wait: 2600,
    note: '第 60 关「托盘」题目放大：块缝已盖掉' },
  { name: 'v106_05_tut_board', s: 'tut&set=tangram7&lv=0&at=100', wait: 2600,
    note: '下方板件上另有一只小手，指真实要拖的那块' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions', '--no-first-run',
    '--hide-scrollbars', '--force-device-scale-factor=2',
    '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v106_' + idx + '_' + Date.now(),
    '--window-size=414,896', '--virtual-time-budget=' + budget,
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
  /* 05 与 01 同场景，只裁下方板件区做特写 */
  shoot(url, path.join(OUT, '_raw.png'), sh.wait, i);
  if (fs.existsSync(path.join(OUT, '_raw.png'))) {
    if (sh.name === 'v106_05_tut_board') {
      spawnSync('D:/UseTool/yingdao/shadowbot-5.25.52/ffmpeg.exe', ['-y', '-loglevel', 'error',
        '-i', path.join(OUT, '_raw.png'), '-vf', 'crop=828:480:0:960', f], { timeout: 60000 });
    } else {
      fs.renameSync(path.join(OUT, '_raw.png'), f);
    }
  }
  try { fs.unlinkSync(path.join(OUT, '_raw.png')); } catch (e) {}
  const ok = fs.existsSync(f) && fs.statSync(f).size > 8000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}
console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ 截图完成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
