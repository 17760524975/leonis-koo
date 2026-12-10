/* v0.110 截图：用户 12/5 五条反馈的现场
 *   01 排行榜常驻卡：自己第 1 名（奖牌 1 是最宽的一枚）→ 奖牌与头像之间要留出空隙
 *   02 教学第一关：顶栏指令条的小手 = ic_hand.png（不再是那坨五指朝上的金色手掌）
 *   03 同一关：玩家点选另一块（T5）→ 画布上的小手跟着选中的块走
 *   04 对照：没有选中 → 小手仍按教学建议的那块
 *   05 七巧板第 5 关（长方形）按题库解整幅转 45° → 判过并进结算（改动点 1）
 *   06 四巧板第 6 关：一块偏 0.45u（错拼）→ 不再放过（改动点 4）
 * 用法：node tools/shot_v110.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.110');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_shot.html');

/* 七巧板第 5 关：题库解整幅绕 (500,500) 转 45°（用户 12/5 图一那一盘的位姿反解结果） */
const LV5_SPIN45 = 'T1:340.0:404.0:90:0;T2:468.0:404.0:270:0;T3:660.0:532.0:270:0;' +
  'S:500.0:596.0:0:0;T4:564.0:500.0:90:0;T5:596.0:724.0:0:0;P:644.0:644.0:0:0';
/* 四巧板第 6 关：题库解里 A 块沿 x 推 0.45u（= 轮廓上一道看得见的缺口） */
const LV6_BAD = 'A:653.8:430.7:0:0;D:407.9:519.0:270:1;B:283.3:391.7:0:0;C:554.2:570.4:270:1';

const SHOTS = [
  { name: 'v110_01_mycard_medal', s: 'rank&mock=1&tab=0&me=1', wait: 3200,
    note: '常驻「我的名次」第 1 名：奖牌右缘与头像左缘留 6px（改动点 5）' },
  { name: 'v110_02_tut_topbar_hand', s: 'tut&set=tangram7&lv=0&sel=2&at=1200', wait: 4200,
    note: '教学第 1 关顶栏：小手换成 ic_hand.png（改动点 2）' },
  { name: 'v110_03_hand_follows_sel', s: 'tut&set=tangram7&lv=0&place=1&selid=T5&at=1200', wait: 4200,
    note: '玩家点选 T5 → 画布上的小手挪到 T5 上（改动点 3）' },
  { name: 'v110_04_hand_default', s: 'tut&set=tangram7&lv=0&sel=2&at=1200', wait: 4200,
    note: '对照：没选中时小手仍按教学建议的那块' },
  { name: 'v110_05_lv5_spin45', s: 'pose&set=tangram7&lv=5&win=1&p=' + LV5_SPIN45, wait: 9000,
    note: '长方形整幅转 45° → 判过进结算（改动点 1）' },
  { name: 'v110_06_lv6_bad', s: 'pose&set=tangram4&lv=6&p=' + LV6_BAD, wait: 3200,
    note: '四巧第 6 关错拼（一块偏 0.45u）→ 判死（改动点 4）' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  /* v0.110 踩坑：每次换一个全新的 user-data-dir，Edge 冷启动 + 建 profile 要几秒，
   * 连着拍几张时第二次就可能 ETIMEDOUT。改成同一张图固定复用一个 profile，
   * 并且最多试 3 次。 */
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions',
      '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
      '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v110_fixed_' + idx,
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
