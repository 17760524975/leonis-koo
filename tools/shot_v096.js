/* v0.96 验收截图：全游戏字体统一（方正清刻本悦宋简体）
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.96/
 * 用法：node tools/shot_v096.js
 *
 *  01 主页      —— logo（图片，不参与改字）＋标题/按钮/胶囊 全是一套字
 *  02 关卡墙    —— 列表正文、章节名、星星数
 *  03 对局中    —— HUD 计时数字（原 700 伪粗）、托盘/工具条
 *  04 结算页    —— 大号数字与中文混排
 *  05 排行榜    —— 表格型密集小字（16~24px 可读性最吃紧的一页）
 *
 * 注：字体文件未随包时画面会落到系统宋体（STSong / Songti SC / SimSun），
 *     字形仍是刻本路数 —— 这份截图用来确认「统一」这件事成立；
 *     真字体到位后重跑同一脚本即可对比。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.96');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  { name: 'v096_01_home', s: 'home', wait: 2600, note: '主页：logo 之外的字全部一套' },
  { name: 'v096_02_levels', s: 'levels', wait: 2600, note: '关卡墙：章节名 / 关卡名 / 星数' },
  { name: 'v096_03_play', s: 'play', wait: 2600, note: '对局：计时数字改单字重后的观感' },
  { name: 'v096_04_result', s: 'result', wait: 3200, note: '结算：大号数字与中文同族' },
  { name: 'v096_05_rank', s: 'rank', wait: 2600, note: '排行榜：小字可读性' }
];

/* v0.96：每张用独立的 user-data-dir，且截前先删旧图。
 * 实测同一目录连跑时首张会撞上 Edge 的 profile 锁 —— 截图请求被吞掉，
 * 文件还是上一次的，肉眼完全看不出来（v0.95 就踩过一次）。 */
function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v096_' + idx,
    '--window-size=776,1717', '--virtual-time-budget=' + budget,
    '--screenshot=' + file, url], { encoding: 'utf8', timeout: 120000 });
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

let bad = 0;
for (let i = 0; i < SHOTS.length; i++) {
  const sh = SHOTS[i];
  const url = 'file:///' + SHOT_PAGE.replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  shoot(url, f, sh.wait, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 20000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}

console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ ' + SHOTS.length + ' 张全部生成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
