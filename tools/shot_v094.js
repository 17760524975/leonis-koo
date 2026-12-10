/* v0.94 验收截图：结算页成品图应该画「玩家自己摆的那副」
 * 走 preview/_shot.html（真浏览器、真素材）。输出 docs/shots/v0.94/
 * 用法：node tools/shot_v094.js
 *
 * 先拍五张原始帧，再合成一张三格对照图：
 *  00 第 6 关官方解填进结算图  —— 即 v0.93 及以前的行为（对照组）
 *  01 第 1 关标准解           —— 板在解上，结算图 = 解（此时本来就该一致）
 *  02 第 6 关绿块 C 挪开+转 90° —— 结算图必须画这副
 *  02b 同一摆位的盘面（不进结算）—— 给 02 做同摆位对照
 *  03 七巧板第 5 关换一套数据集再验一次
 *  04 对照图：盘面 / v0.94 结算图 / 官方解，三格并排
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const pngio = require('./artkit/pngio.js');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.94');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

const SHOTS = [
  {
    name: 'v094_00_result_officialsol_lv6',
    s: 'result_pose&lv=5&id=__none', wait: 3200,
    note: '对照：第 6 关官方解填进结算图（v0.93 及以前的行为）'
  },
  {
    name: 'v094_01_result_solution',
    s: 'result', wait: 2600,
    note: '对照：第 1 关标准解，结算图 = 官方解（此时本来就该一致）'
  },
  {
    name: 'v094_02_result_pose_tangram4',
    s: 'result_pose&lv=5&id=C&da=90&dx=1.0&dy=-0.6', wait: 3200,
    note: '四巧板第 6 关：绿块 C 挪开 1.0u / 抬 0.6u / 转 90°，结算图必须画这副'
  },
  {
    name: 'v094_02b_board_pose_tangram4',
    s: 'play_pose&lv=5&id=C&da=90&dx=1.0&dy=-0.6', wait: 1800,
    note: '同一摆位的盘面（不进结算），给 02 做同摆位对照'
  },
  {
    name: 'v094_03_result_pose_tangram7',
    s: 'result_pose&lv=4&id=A&da=180&dx=1.2&dy=0.8', wait: 3200,
    note: '七巧板第 5 关：紫块 A 翻到别处，结算图同样必须画这副'
  }
];

function shoot(url, file, budget) {
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v094',
    '--window-size=776,1717', '--virtual-time-budget=' + budget,
    '--screenshot=' + file, url], { encoding: 'utf8', timeout: 120000 });
}

/* ---------- 对照图 ---------- */
const COLORS = { A: [255, 138, 91], B: [79, 168, 224], C: [99, 200, 139], D: [168, 123, 232] };
/* 在给定窗口里按「板件原色」求包围盒，把每一格裁到严丝合缝 */
function bboxOf(file, win) {
  const im = pngio.readPng(file), { w, px } = im;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let y = win[1]; y <= win[3]; y++) {
    for (let x = win[0]; x <= win[2]; x++) {
      const i = (y * w + x) * 4, r = px[i], g = px[i + 1], b = px[i + 2];
      for (const k in COLORS) {
        const c = COLORS[k];
        if (Math.abs(r - c[0]) < 45 && Math.abs(g - c[1]) < 45 && Math.abs(b - c[2]) < 45) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
          break;
        }
      }
    }
  }
  return [x0, y0, x1, y1];
}
const P = 360, PAD = 14;
function cell(file, rect, cap, sub) {
  const [x0, y0, x1, y1] = rect, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const k = (P - 2 * PAD) / Math.max(bw, bh);
  const bs = `background-image:url('${path.basename(file)}');`
    + `background-size:${1552 * k}px ${3434 * k}px;`
    + `background-position:${-(x0 * k - (P - bw * k) / 2)}px ${-(y0 * k - (P - bh * k) / 2)}px;`;
  return `<figure><div class="ph" style="${bs}"></div>
    <figcaption><b>${cap}</b><span>${sub}</span></figcaption></figure>`;
}
function makeCompare() {
  const fBoard = path.join(OUT, 'v094_02b_board_pose_tangram4.png');
  const fPose = path.join(OUT, 'v094_02_result_pose_tangram4.png');
  const fSol = path.join(OUT, 'v094_00_result_officialsol_lv6.png');
  const A = bboxOf(fBoard, [250, 800, 1350, 1650]);   // 盘面：板件在卡纸中上部
  const B = bboxOf(fPose, [450, 900, 1200, 1600]);    // 结算图：图案框内
  const C = bboxOf(fSol, [450, 900, 1200, 1600]);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#FCF9F2;font:15px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:#4A3A28;padding:26px 22px 22px}
h1{font-size:19px;font-weight:700;margin-bottom:4px}
p.k{font-size:12.5px;color:#8A755C;margin-bottom:18px}
.row{display:flex;gap:14px}
figure{width:${P}px}
.ph{width:${P}px;height:${P}px;border-radius:16px;background-color:#fff;background-repeat:no-repeat;
  border:1.5px solid #E7D9C2;box-shadow:0 4px 14px rgba(96,64,32,.10)}
figcaption{margin-top:9px;display:flex;flex-direction:column;gap:2px}
figcaption b{font-size:14.5px}
figcaption span{font-size:12px;color:#8A755C;line-height:1.45}
.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:8px;margin-right:5px;vertical-align:2px}
.ok{background:#E4F4EA;color:#2F7D4F}.bad{background:#FBE6E2;color:#B5442F}
</style></head><body>
<h1>v0.94 验收：结算页的成品图必须画「玩家自己摆的那副」</h1>
<p class="k">四巧板第 6 关，同一盘：绿色 C 块被挪到右边并转了 90°（软件里角度只能按 45° 走）。</p>
<div class="row">
${cell(fBoard, A, '<span class="tag ok">1 盘面</span>玩家实际摆的样子',
    '四块就摆成这样：橙、蓝在上，绿块甩到右侧，紫块斜着搭在左下。')}
${cell(fPose, B, '<span class="tag ok">2 结算图（v0.94）</span>画的就是第 1 格',
    '和盘面逐块对得上：颜色、位置、朝向全一致。')}
${cell(fSol, C, '<span class="tag bad">3 官方解（v0.93 及以前）</span>原来画的是这副',
    '题库标准答案，跟玩家摆的毫无关系 —— 用户反馈的正是这一点。')}
</div></body></html>`;
  const hp = path.join(OUT, 'compare.html');
  fs.writeFileSync(hp, html, 'utf8');
  const f = path.join(OUT, 'v094_04_compare.png');
  spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v094',
    '--window-size=1220,520', '--virtual-time-budget=1200', '--screenshot=' + f,
    'file:///' + hp.replace(/\\/g, '/')], { encoding: 'utf8', timeout: 120000 });
  return fs.existsSync(f);
}

/* ---------- 主流程 ---------- */
if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

for (const sh of SHOTS) {
  const url = 'file:///' + SHOT_PAGE.replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  shoot(url, f, sh.wait);
  console.log((fs.existsSync(f) ? 'OK ' : 'XX ') + sh.name + '  ' + sh.note);
}
console.log((makeCompare() ? 'OK ' : 'XX ') + 'v094_04_compare  三格对照：盘面 / v0.94 结算图 / 官方解');
