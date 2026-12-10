/* v0.82 验收：加载页顶部换成真实设计的 logo
 *
 * 背景：加载页设计图（boot_v080.png）把旧品牌「七巧板 / 拼图游戏 / 用七块图形·拼出无限创意」
 * 烘死在墙面上。改名「方寸巧拼」之后，那坨像素是死图 —— 必须从墙面里抹掉，
 * 再由运行期用 logo.png 画回去。所以这一版验收分三段：
 *   ① 素材：旧品牌真的没了（没有深棕字、没有彩色块）、墙面是连续平滑的；
 *      同时窗杆/窗帘这些「不该动的东西」必须完好；
 *   ② 运行时：加载页画的确实是 logo.png，尺寸按配置、水平居中、不压窗杆；
 *   ③ 兜底与接线：logo 缺失不崩、槽位配置在图像范围内、三端同源。
 *
 * 关键手法：直接解码 boot_bg.jpg 的像素做断言，再用记录型 ctx 跑真实 render()。
 *
 * 用法：node tools/verify_v082.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FFMPEG = process.env.FFMPEG || 'C:/Users/MicGu/.workbuddy/binaries/ffmpeg/bin/ffmpeg.exe';
const FFPROBE = FFMPEG.replace(/ffmpeg\.exe$/i, 'ffprobe.exe');
const CFG = require(path.join(ROOT, 'js/config.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
require(path.join(ROOT, 'js/levels.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
const delay = (ms) => new Promise(r => setTimeout(r, ms));

const IMG = path.join(ROOT, 'assets', 'img');

function mkRecCtx() {
  const calls = [];
  const grad = { addColorStop() {} };
  const ctx = {
    canvas: { width: 750, height: 1624, style: {} },
    globalAlpha: 1, font: '16px sans-serif', textAlign: 'left', textBaseline: 'alphabetic',
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', lineCap: 'butt',
    shadowBlur: 0, shadowColor: 'transparent', shadowOffsetX: 0, shadowOffsetY: 0,
    globalCompositeOperation: 'source-over',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    drawImage(img, dx, dy, dw, dh) { calls.push({ op: 'drawImage', tag: img && img._tag, dx, dy, dw, dh }); },
    fillRect(x, y, w, h) { calls.push({ op: 'fillRect', x, y, w, h, fill: ctx.fillStyle }); },
    fillText(s, x, y) { calls.push({ op: 'text', s: String(s), x, y, size: ctx.font, align: ctx.textAlign }); },
    save() { calls.push({ op: 'save' }); }, restore() { calls.push({ op: 'restore' }); },
    translate() {}, scale() {}, rotate() {}, setTransform() {}, clip() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    rect() {}, bezierCurveTo() {}, quadraticCurveTo() {}, fill() {}, stroke() {},
    setLineDash() {}, strokeText() {},
    createImageData: () => ({}), putImageData() {}, getImageData: () => ({ data: [] }),
    drawFocusIfNeeded() {}, isPointInPath: () => false
  };
  return { ctx, calls };
}

function fakeImg(tag, w, h) { return { _tag: tag, width: w, height: h, src: tag }; }

function mkEnv(images) {
  const store = {};
  return {
    ctx: mkRecCtx().ctx,
    size: () => ({ w: 375, h: 812 }),
    dpr: () => 2,
    safeInsets: () => ({ top: 0, bottom: 0 }),
    storage: { get: (k) => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    bindInput: () => {},
    audio: {
      play() {}, setEnabled() {}, unlock() {},
      setScene() {}, bgmInfo: () => ({}), bgmPlay() {}, bgmSetScene() {}
    },
    vibrate() {},
    images: images || {},
    onHide() {}, onShow() {},
    cloud: {
      load(cb) { setTimeout(() => cb({ msg: 'no-cloud' }), 0); },
      save(p, cb) { setTimeout(() => cb(null, {}), 0); },
      rank(t, cb) { setTimeout(() => cb(null, { list: [], me: null }), 0); }
    },
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
}

function probe(file) {
  const out = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=width,height',
    '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  const [w, h] = out.trim().split(/\s+/).map(Number);
  return { w, h };
}

async function main() {
  console.log('v0.82 验收：加载页 logo 换成设计稿');
  console.log('版本 ' + CFG.version);

  const BA = CFG.BOOT_ART;
  const LO = BA && BA.logo;

  /* ================= ① 配置 ================= */
  section('① 配置');
  check('BOOT_ART.logo 存在', !!(LO && LO.w && LO.cy));
  check('logo 宽在图像范围内', LO.w > 0 && LO.w <= BA.src.w, LO && String(LO.w));
  check('logo 中心在图像上半部（顶部品牌位）', LO.cy > 0 && LO.cy < BA.src.h * 0.3,
    LO && LO.cy + '/' + BA.src.h);

  const logoF = path.join(IMG, 'logo.png');
  const bootF = path.join(IMG, 'boot_bg.jpg');
  const lk = probe(logoF), bk = probe(bootF);

  /* logo 底边不许压窗杆：窗杆在原图 y≈710 起（x 300..440 那一段）
   * 用图像像素判断，换机型也不会错。 */
  const logoBottom = LO.cy + (LO.w * lk.h / lk.w) / 2;
  check('logo 底边在窗杆之上（≤ 706）', logoBottom <= 706, logoBottom.toFixed(0));

  /* ================= ② 素材：旧品牌真的没了 ================= */
  section('② 素材：旧品牌已从墙面抹净');
  const raw = path.join(ROOT, 'tools/out/.verify_boot82.rgb');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', bootF, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
  const rgb = fs.readFileSync(raw);
  const BW = bk.w;
  const at = (x, y) => { const i = (y * BW + x) * 3; return [rgb[i], rgb[i + 1], rgb[i + 2]]; };
  const lum = (c) => c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
  const sat = (c) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);

  /* 旧品牌区（实测内容 bbox x 290..1310 / y 160..708），躲开左侧窗杆 x<460 */
  let darkPx = 0, vividPx = 0, area = 0;
  for (let y = 160; y <= 700; y += 2) {
    for (let x = 470; x <= 1310; x += 2) {
      const c = at(x, y); area++;
      if (lum(c) < 165) darkPx++;               // 深棕字的亮度在 70~120
      if (sat(c) > 95) vividPx++;               // 彩色件（红/黄/蓝/绿）饱和度 130+
    }
  }
  check('旧品牌区没有深棕字（暗像素 = 0）', darkPx === 0, darkPx + '/' + area);
  check('旧品牌区没有彩色件（高饱和像素 = 0）', vividPx === 0, vividPx + '/' + area);

  /* 墙面连续性。判据不能写成「一行内颜色极差小」——这面墙是窗口射入的暖光，
   * 同一行从 x=320 到 x=672 本来就有 25 级渐变（未擦除的 y=780 行同样如此）。
   * 真正该验的是三件事：
   *   ① 填出来的色和「同一间屋子的真实墙面」一致（拿擦除区 vs 擦除区下方 130px 的墙）；
   *   ② 边界没有台阶（跨过上下边界 12px 的色差）；
   *   ③ 没有补齐时常见的「竖条纹」（相邻 20px 的突变）。 */
  function avgRow(y, x0, x1) {
    const s = [0, 0, 0]; let n = 0;
    for (let x = x0; x <= x1; x += 2) { const c = at(x, y); s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; n++; }
    return s.map(v => v / n);
  }
  const a650 = avgRow(650, 500, 1300), a790 = avgRow(790, 500, 1300);
  const dReal = Math.max(...[0, 1, 2].map(k => Math.abs(a650[k] - a790[k])));
  check('填出来的墙面与真实墙面同色（平均差 ≤ 6）', dReal <= 6,
    'Δ=' + dReal.toFixed(1) + ' ' + a650.map(v => v.toFixed(0)).join(',') +
    ' vs ' + a790.map(v => v.toFixed(0)).join(','));

  let edgeMax = 0, edgeAt = '';
  for (const y of [756, 764]) {          // 下边界 762 两侧
    for (let x = 500; x <= 1300; x += 20) {
      const a = at(x, 762 - 6), b = at(x, 762 + 6);
      const d = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
      if (d > edgeMax) { edgeMax = d; edgeAt = 'y=' + y + ' x=' + x; }
    }
  }
  check('擦除区下沿没有台阶（跨边界 12px 色差 ≤ 6）', edgeMax <= 6, edgeMax + ' @' + edgeAt + '（' + edgeAt + '）');

  let leftMax = 0;
  for (const y of [140, 200, 260, 320]) {   // 窗帘还没垂下来的高度，左沿外是纯墙
    const a = at(262, y), b = at(274, y);
    leftMax = Math.max(leftMax, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
  }
  check('擦除区左沿没有台阶（跨边界 12px 色差 ≤ 8）', leftMax <= 8, String(leftMax));

  /* 相邻 20px 的突变 = 补齐留下的竖条纹 */
  function maxStep(y, x0, x1) {
    let m = 0;
    for (let x = x0; x + 20 <= x1; x += 4) {
      const a = at(x, y), b = at(x + 20, y);
      m = Math.max(m, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
    }
    return m;
  }
  const st400 = maxStep(400, 300, 1300), st650 = maxStep(650, 500, 1300);
  check('y=400 没有竖条纹（相邻 20px 突变 ≤ 7）', st400 <= 7, String(st400));
  check('y=650 没有竖条纹（相邻 20px 突变 ≤ 7）', st650 <= 7, String(st650));

  /* 窗杆/窗帘必须完好：窗杆是木色（lum 120~200、饱和 60+），擦成墙面就说明擦过头了 */
  let woodPx = 0;
  for (let y = 720; y <= 760; y += 2) {
    for (let x = 300; x <= 430; x += 2) {
      const c = at(x, y);
      if (lum(c) > 110 && lum(c) < 205 && sat(c) > 55) woodPx++;
    }
  }
  check('窗杆还在（木色像素 > 200）', woodPx > 200, woodPx + ' 个');
  /* 窗帘：x 250..270 一带应仍是布色（不是被抹平的墙） */
  const cur = at(262, 640);
  check('窗帘/墙的交界没被切掉（x=262 仍是布色，蓝通道 < 200）', cur[2] < 200, cur.join(','));
  fs.unlinkSync(raw);

  /* ================= ③ 运行时：加载页画 logo ================= */
  section('③ 运行时：加载页画出 logo');
  const rec = mkRecCtx();
  const env = mkEnv({
    boot_bg: fakeImg('boot_bg', bk.w, bk.h),
    home_bg: fakeImg('home_bg', 1536, 2720),
    logo: fakeImg('logo', lk.w, lk.h),
    level_wall: fakeImg('level_wall', 920, 1629),
    board_cream: fakeImg('board_cream', 600, 600)
  });
  env.ctx = rec.ctx;
  const g = CORE(env);
  g.init();
  await delay(20);
  const S = g.state, D = g._debug;

  S.page = 'boot';
  S.boot = { p: 0.5, view: 0.5, label: '正在加载资源…', t: 300, real: 300, ended: false };
  rec.calls.length = 0;
  D.render();

  const bgCall = rec.calls.find(c => c.op === 'drawImage' && c.tag === 'boot_bg');
  const logoCall = rec.calls.find(c => c.op === 'drawImage' && c.tag === 'logo');
  check('加载页画了 boot_bg', !!bgCall);
  check('加载页画了 logo.png', !!logoCall);

  if (bgCall && logoCall) {
    const kx = bgCall.dw / BA.src.w, ky = bgCall.dh / BA.src.h;
    check('logo 显示宽度 = 配置宽 × cover 比例',
      Math.abs(logoCall.dw - LO.w * kx) < 1.5,
      logoCall.dw.toFixed(1) + ' vs ' + (LO.w * kx).toFixed(1));
    check('logo 保持原图比例（不拉伸）',
      Math.abs(logoCall.dw / logoCall.dh - lk.w / lk.h) < 0.02,
      (logoCall.dw / logoCall.dh).toFixed(4) + ' vs ' + (lk.w / lk.h).toFixed(4));
    check('logo 水平居中于画面',
      Math.abs(logoCall.dx + logoCall.dw / 2 - CFG.DESIGN.w / 2) < 1.5,
      (logoCall.dx + logoCall.dw / 2).toFixed(1));
    check('logo 垂直中心落在配置位',
      Math.abs(logoCall.dy + logoCall.dh / 2 - (bgCall.dy + LO.cy * ky)) < 1.5,
      (logoCall.dy + logoCall.dh / 2).toFixed(1));
    check('logo 顶没跑出屏幕（≥ 0）', logoCall.dy >= -1, logoCall.dy.toFixed(1));
    /* 画布上 logo 底边 vs 窗杆顶：窗杆原图 y=710 → 画布 y = bgCall.dy + 710*ky */
    const rodY = bgCall.dy + 710 * ky;
    check('logo 底边在窗杆上方（画布坐标）', logoCall.dy + logoCall.dh <= rodY + 2,
      (logoCall.dy + logoCall.dh).toFixed(0) + ' vs 窗杆 ' + rodY.toFixed(0));
  }

  /* logo 画在进度条之前（顺序错了会被进度条盖住，虽然位置不重叠，但语义要清楚） */
  const iBg = rec.calls.findIndex(c => c.op === 'drawImage' && c.tag === 'boot_bg');
  const iLogo = rec.calls.findIndex(c => c.op === 'drawImage' && c.tag === 'logo');
  const iBar = rec.calls.findIndex(c => c.op === 'fillRect');
  check('绘制顺序：背景 → logo → 进度', iBg >= 0 && iLogo > iBg && (iBar < 0 || iBar > iLogo),
    [iBg, iLogo, iBar].join(','));

  /* ================= ④ 矮屏 / 超宽屏不裁字 ================= */
  section('④ 极端屏幕：logo 不被裁');
  const rec2 = mkRecCtx();
  const env2 = mkEnv({
    boot_bg: fakeImg('boot_bg', bk.w, bk.h),
    logo: fakeImg('logo', lk.w, lk.h),
    board_cream: fakeImg('board_cream', 600, 600)
  });
  env2.ctx = rec2.ctx;
  env2.size = () => ({ w: 375, h: 500 });      // 极宽（≈4:3 的 iPad 竖屏）
  const g2 = CORE(env2);
  g2.init();
  await delay(20);
  g2.state.page = 'boot';
  g2.state.boot = { p: 1, view: 1, label: '', t: 400, real: 400, ended: true };
  rec2.calls.length = 0;
  let err = null;
  try { g2._debug.render(); } catch (e) { err = e; }
  check('超宽屏加载页不崩', !err, err && err.message);
  const lc2 = rec2.calls.find(c => c.op === 'drawImage' && c.tag === 'logo');
  check('超宽屏上 logo 顶被夹回可见区（dy ≥ 5）', !!lc2 && lc2.dy >= 5,
    lc2 ? lc2.dy.toFixed(1) : 'n/a');

  /* ================= ⑤ 兜底 ================= */
  section('⑤ 兜底：logo 缺失');
  const rec3 = mkRecCtx();
  const env3 = mkEnv({
    boot_bg: fakeImg('boot_bg', bk.w, bk.h),
    board_cream: fakeImg('board_cream', 600, 600)
  });
  env3.ctx = rec3.ctx;
  const g3 = CORE(env3);
  g3.init();
  await delay(20);
  g3.state.page = 'boot';
  g3.state.boot = { p: 1, view: 1, label: '', t: 400, real: 400, ended: true };
  rec3.calls.length = 0;
  err = null;
  try { g3._debug.render(); } catch (e) { err = e; }
  check('没有 logo 时加载页不崩（墙面留空）', !err, err && err.message);
  check('没有 logo 时进度百分比照画', rec3.calls.some(c => c.op === 'text' && /%$/.test(c.s)));

  /* ================= ⑥ 三端同源 ================= */
  section('⑥ 三端同源');
  const PACK = require(path.join(ROOT, 'tools/lib/pack.js'));
  ['config.js', 'core.js'].forEach(f => {
    const src = PACK.strip(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'));
    const a = PACK.strip(fs.readFileSync(path.join(ROOT, 'preview/js', f), 'utf8'));
    const b = PACK.strip(fs.readFileSync(path.join(ROOT, 'miniprogram/js', f), 'utf8'));
    check(f + ' 三端语义一致', src === a && src === b);
  });
  for (const rel of ['miniprogram/assets/img', 'preview/assets/img']) {
    const dir = path.join(ROOT, rel);
    check(rel + ' 有 boot_bg.jpg / logo.png',
      fs.existsSync(path.join(dir, 'boot_bg.jpg')) && fs.existsSync(path.join(dir, 'logo.png')));
    const dk = probe(path.join(dir, 'boot_bg.jpg'));
    check(rel + ' 的 boot_bg 是新构建的（同尺寸）', dk.w === bk.w && dk.h === bk.h,
      dk.w + '×' + dk.h);
  }

  console.log('\n==== v0.82 验收：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 项未通过 ====');
  if (fail) { console.log('\n未通过：\n- ' + failures.join('\n- ')); process.exit(1); }
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
