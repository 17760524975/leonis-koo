/* v0.108 截图：用户 12/4 四条反馈的现场
 *   01 排行榜：把示例榜第 2 名标成「我」→ 行内该画银牌，不能退回数字 2
 *   02 同一盘的常驻「我的名次」卡：也必须是银牌，不能是金色圆盘 + 数字 2
 *   03 对照（没人自称「我」）：常驻卡第 8 名仍是圆盘数字 → 改动没有一刀切
 *   04 四巧板第 36 关（最后一关）按「另一种合法拼法」摆好 → 直接过
 *   05 四巧板第 2 关只留一块在散放区 → 盘面上不再出现「只差最后一步」提示条
 * 用法：node tools/shot_v108.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.108');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_shot.html');

/* 第 36 关的另一种合法拼法：tools/_alt36.js 对 96 个三角做精确覆盖搜出来的唯一另一解
 *（题库解的整盘镜像；T 字型左右对称，所以镜像盘同样严丝合缝、四块互不重叠） */
const ALT = 'A:504.33:595.33:90:0;B:651.67:326.67:270:0;C:375.42:294.17:0:0;D:518.96:332.08:180:1';

const SHOTS = [
  { name: 'v108_01_rank_me2', s: 'rank&mock=1&tab=0&me=2', wait: 3000,
    note: '全国榜：自己进第 2 名 → 行内银牌 + 高亮' },
  { name: 'v108_02_rank_friend_me2', s: 'rank&mock=1&tab=1&me=2', wait: 3000,
    note: '好友榜（开放数据域同一套逻辑）：自己进第 2 名也是银牌' },
  { name: 'v108_03_mycard_num', s: 'rank&mock=1&tab=0', wait: 3000,
    note: '对照：榜外第 8 名 → 常驻卡仍是金色圆盘数字' },
  /* 第 36 关（T 字型）的另一种拼法 = 题库解的整盘镜像（tools/_alt36.js 穷举出来的唯一另一解） */
  { name: 'v108_04_lv36_alt', s: 'pose&set=tangram4&lv=36&win=1&p=' + ALT, wait: 9000,
    note: '四巧板最后一关按另一种拼法摆好 → 判定放行并进结算（改动点 1）' },
  { name: 'v108_05_no_laststep', s: 'laststep&set=tangram4&lv=1', wait: 2600,
    note: '第 2 关只差一块：不再弹「只差最后一步」提示（改动点 4）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  /* 无头 Edge 偶发超时（同一台机上连开多个 profile 时尤其明显）：重试一次再判死 */
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions',
      '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
      '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v108_' + idx + '_' + attempt + '_' + Date.now(),
      '--window-size=776,1717', '--virtual-time-budget=' + budget,
      '--disable-features=Translate', '--screenshot=' + file, url],
      { encoding: 'utf8', timeout: 120000 });
    if (fs.existsSync(file) && fs.statSync(file).size > 40000) return;
    if (r.error) console.log('  ! 第 ' + (attempt + 1) + ' 次 ' + (r.error.message || '').slice(0, 80));
  }
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const only = process.argv[2] ? parseInt(process.argv[2], 10) : null;
let bad = 0;
for (let i = 0; i < SHOTS.length; i++) {
  const sh = SHOTS[i];
  if (only != null && only !== i + 1) continue;
  const url = 'file:///' + PAGE.replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  console.log('[' + (i + 1) + '/' + SHOTS.length + '] ' + sh.name);
  shoot(url, f, sh.wait, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 40000;
  if (!ok) { bad++; console.log('  ! 失败或文件过小'); }
  else console.log('  ok ' + (fs.statSync(f).size / 1024).toFixed(0) + ' KB  ' + sh.note);
}
console.log(bad ? ('\n有 ' + bad + ' 张没出来') : '\n全部完成 → ' + OUT);
process.exit(bad ? 1 : 0);
