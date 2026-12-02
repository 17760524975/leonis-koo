/* v0.89 验收截图：真实素材 + 底图切换 + 标题木牌 + 启动页
 * 走 preview/_shot.html（真浏览器、真图片），不用 node 软光栅 —— 软光栅 env.images={}，
 * 这一版的核心改动（9 张位图素材、6 种底板材质）在它那里全是空白。
 * 用法：node tools/shot_v089.js   → docs/shots/v0.89/
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.89');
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
  { name: 'v089_00_boot',    s: 'boot',      wait: 1200, note: '启动页（状态字已删，只剩进度与百分比）' },
  { name: 'v089_01_home',    s: 'home',      wait: 700,  note: '主页' },
  { name: 'v089_02_levels',  s: 'levels',    wait: 700,  note: '关卡页（木牌 40）' },
  { name: 'v089_03_play',    s: 'play',      wait: 700,  note: '对局页' },
  { name: 'v089_04_hint',    s: 'hint',      wait: 700,  note: '提示面板（底部说明已删）' },
  { name: 'v089_05_result',  s: 'result',    wait: 1400, note: '结算页（木牌 40 / 奖励行 22）' },
  { name: 'v089_06_skinbg',  s: 'skinbg',    wait: 900,  note: '皮肤 · 背景页签' },
  { name: 'v089_07_skinpiece', s: 'skinpiece', wait: 900, note: '皮肤 · 板件页签' },
  { name: 'v089_08_skinboard', s: 'skinboard', wait: 900, note: '皮肤 · 底图页签（底部说明已删）' },
  { name: 'v089_09_settings', s: 'settings', wait: 900,  note: '设置页' },
  { name: 'v089_10_rank',    s: 'rank',      wait: 900,  note: '排行榜（底部数据来源说明已删）' },
  { name: 'v089_11_online',  s: 'online',    wait: 900,  note: '在线奖励（「每日 0 点」后缀已删）' },
  { name: 'v089_12_invite',  s: 'invite',    wait: 900,  note: '邀请页' }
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
fs.writeFileSync(path.join(OUT, 'v089_shots.json'), JSON.stringify(manifest, null, 2));
console.log(`\n共 ${manifest.length} 张 → ${OUT}`);
console.log(bad === 0 ? '截图全部产出' : `!! ${bad} 张失败`);
process.exit(bad === 0 ? 0 : 1);
