/* v0.77 验收截图：真实素材 + 底图切换 + 标题木牌 + 启动页
 * 走 preview/_shot.html（真浏览器、真图片），不用 node 软光栅 —— 软光栅 env.images={}，
 * 这一版的核心改动（9 张位图素材、6 种底板材质）在它那里全是空白。
 * 用法：node tools/shot_v077.js   → docs/shots/v0.77/
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.77');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const urlBase = 'file:///' + path.join(ROOT, 'preview', '_shot.html').replace(/\\/g, '/');

/* 窗口按设计稿 750×1624、dpr=1 摆 —— 和 docs/shots 里历史图同一个口径。
 *
 * 坑（v0.76 误判成「启动页白边」的真凶）：headless=new 的 --window-size 是**窗口**尺寸，
 * 视口比它小一圈（本机实测 750×1624 窗口 → 724×1531 视口），而 --screenshot 截的是窗口，
 * 于是图右下会多出 26px / 93px 的窗口底。不是游戏没铺满。
 * 解法：窗口按 视口+chrome 补偿申请，截完再裁回 750×1624（chrome 偏移实测常量）。 */
const W = 750, H = 1624, SCALE = 1;
const CHROME_W = 26, CHROME_H = 93;      // 视口 = 窗口 − 这两个值，实测常量

const SHOTS = [
  { name: 'v077_00_boot',      s: 'boot',   wait: 1200, note: '启动加载页（木框 62%）' },
  { name: 'v077_01_home',      s: 'home',   wait: 700,  note: '主页（新房间图 + 展示体标题）' },
  { name: 'v077_02_levels',    s: 'levels', wait: 700,  note: '关卡页（挂画白墙）' },
  { name: 'v077_03_play_cream', s: 'play',  q: '&bg=cream', wait: 700, note: '对局页 · 奶油漆面（默认）' },
  { name: 'v077_04_play_felt',  s: 'play',  q: '&bg=felt',  wait: 700, note: '对局页 · 毛毡棉麻' },
  { name: 'v077_05_play_cork',  s: 'play',  q: '&bg=cork',  wait: 700, note: '对局页 · 软木' },
  { name: 'v077_06_play_oak',   s: 'play',  q: '&bg=oak',   wait: 700, note: '对局页 · 浅橡木' },
  { name: 'v077_07_play_wood',  s: 'play',  q: '&bg=wood',  wait: 700, note: '对局页 · 木桌面' },
  { name: 'v077_08_play_clay',  s: 'play',  q: '&bg=clay',  wait: 700, note: '对局页 · 亚光陶土' },
  { name: 'v077_09_result',    s: 'result', wait: 1400, note: '结算页（顶部木牌「拼好了！」）' },
  { name: 'v077_10_skinboard', s: 'skinboard', wait: 900, note: '皮肤 · 第 4 页签「底图」' },
  { name: 'v077_11_settings',  s: 'settings',  wait: 900, note: '设置页（标题木牌 + 音效项已收口）' }
];

function pngSize(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.slice(1, 4).toString() !== 'PNG') return null;
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  } catch (e) { return null; }
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
/* 不要传 --user-data-dir：带上它 Edge 会把视口再缩一圈（实测 750×1624 → 750×1577），
 * 画面底部就多出一条 #EFDDC2 的窗口底。不传时两次连跑都稳定在 750×1624。 */

let bad = 0;
const manifest = [];
for (const s of SHOTS) {
  const file = path.join(OUT, s.name + '.png');
  const args = [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--force-device-scale-factor=' + SCALE,
    '--window-size=' + (W + CHROME_W) + ',' + (H + CHROME_H),
    '--virtual-time-budget=' + (s.wait + 3000),
    '--screenshot=' + file,
    urlBase + '?s=' + s.s + (s.q || '')
  ];
  const r = spawnSync(EDGE, args, { encoding: 'utf8', timeout: 60000 });
  const ok = fs.existsSync(file) && fs.statSync(file).size > 5000;
  if (!ok) bad++;
  const dim = pngSize(file);
  const kb = fs.existsSync(file) ? (fs.statSync(file).size / 1024).toFixed(0) : '0';
  manifest.push({ name: s.name + '.png', note: s.note, png: dim ? dim.join('×') : '?', kb: +kb });
  console.log(`  [${ok ? 'OK' : 'XX'}] ${s.name}.png  PNG ${dim ? dim.join('×') : '?'}  ${kb} KB  ${s.note}` +
    (ok ? '' : '  ' + String(r.stderr || '').slice(0, 160)));
}
/* 裁掉窗口 chrome：截图是 776×1717，实际画面在左上 750×1624。
 * 顺手转 JPEG q92 —— 12 张 PNG 合计 7.2MB，进 git 太重；q92 只 1.4MB，
 * 纹理与文字都还看得清（这批是评审用图，不是游戏资产）。 */
const crop = spawnSync('python', ['-c', `
import sys, os
from PIL import Image
out, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
n = 0
for f in sorted(os.listdir(out)):
    if not f.endswith('.png'): continue
    p = os.path.join(out, f)
    im = Image.open(p).convert('RGB')
    if im.size != (w, h):
        im = im.crop((0, 0, min(w, im.width), min(h, im.height)))
    im.save(p[:-4] + '.jpg', 'JPEG', quality=92, optimize=True, progressive=True)
    os.remove(p)
    n += 1
print('裁回 %d×%d 并转 JPEG：%d 张' % (w, h, n))
`, OUT, String(W), String(H)], { encoding: 'utf8' });
process.stdout.write((crop.stdout || '') + (crop.stderr ? ('裁剪失败：' + crop.stderr.slice(0, 300)) : ''));

/* 清单在裁剪之后重写一次，文件名与体积以最终 JPEG 为准 */
manifest.forEach(function (m) {
  const jf = path.join(OUT, m.name.replace(/\.png$/, '.jpg'));
  m.name = path.basename(jf);
  m.kb = fs.existsSync(jf) ? Math.round(fs.statSync(jf).size / 1024) : 0;
  m.capture = m.png; delete m.png;      // 原始截图尺寸（含窗口 chrome）
  m.size = W + '×' + H;                 // 裁切后的成品尺寸
});
fs.writeFileSync(path.join(OUT, 'v077_shots.json'), JSON.stringify(manifest, null, 2));
console.log(`\n共 ${manifest.length} 张 → ${OUT}`);
console.log(bad === 0 ? '截图全部产出' : `!! ${bad} 张失败`);
process.exit(bad === 0 ? 0 : 1);
