/* v0.83 验收：关卡页换纯墙（网格上移）+ 对局页卡纸顶部渐隐
 *
 * 用户给的两句话就是这两条断言的来源：
 *   ① 「关卡页的背景图片用这张，我用了图片顶部的相框…关卡的位置挪上去」
 *      → 新图没有画框，v0.81 那套「网格让开画框」的逻辑必须整段拆掉；
 *        20 关回到 5 行，且要正好停在木墙裙上方（压上去就回到"框从卡片缝里钻出来"）
 *   ② 「对局页…把画布顶上做些过渡的虚化，不然过度很硬」（截图指的是卡纸顶边）
 *      → 卡纸顶部渐隐：底图按条带 alpha 重画，越靠顶越透
 *
 * 分三层验：资产（尺寸/体积/内容）、版式（跑真实 render 取视口）、渐隐（条带几何与 alpha）。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const IMG = path.join(ROOT, 'assets', 'img');
const FF = process.env.FFMPEG || 'C:/Users/MicGu/.workbuddy/binaries/ffmpeg/bin/ffmpeg.exe';
const FFPROBE = FF.replace(/ffmpeg\.exe$/i, 'ffprobe.exe');

const CFG = require(path.join(ROOT, 'js/config.js'));
require(path.join(ROOT, 'js/levels.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { fail++; failures.push(name + (detail ? '  [' + detail + ']' : '')); console.log('  ✗ ' + name + (detail ? '  [' + detail + ']' : '')); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function probe(file) {
  const out = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=width,height',
    '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  const [w, h] = out.trim().split(/\s+/).map(Number);
  return { w, h };
}

/* 解码成 RGB 裸数据（缓存到 tools/out，同一张图只解一次） */
const rawCache = {};
function rawRGB(file) {
  if (rawCache[file]) return rawCache[file];
  const { w, h } = probe(file);
  const tmp = path.join(ROOT, 'tools/out/.v083.raw');
  execFileSync(FF, ['-y', '-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', tmp]);
  const data = fs.readFileSync(tmp);
  fs.unlinkSync(tmp);
  if (data.length !== w * h * 3) throw new Error('raw 尺寸对不上：' + file);
  return (rawCache[file] = { w, h, data });
}

/* 画框（棕色描边）包围盒，换算到 750 设计坐标 */
function frameBox(file) {
  const { w, h, data } = rawRGB(file);
  const brown = (i) => data[i] > 100 && data[i] < 225 && data[i] - data[i + 2] > 55;
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  const yLimit = Math.floor(h * 0.55);
  for (let y = 0; y < yLimit; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (brown(i)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  const sc = Math.max(CFG.DESIGN.w / w, CFG.DESIGN.h / h);
  const dx = (CFG.DESIGN.w - w * sc) / 2, dy = (CFG.DESIGN.h - h * sc) / 2;
  if (y1 < 0) return { top: -1, bottom: -1, left: -1, right: -1 };
  return {
    top: Math.round(y0 * sc + dy), bottom: Math.round(y1 * sc + dy),
    left: Math.round(x0 * sc + dx), right: Math.round(x1 * sc + dx)
  };
}

/* 木墙裙顶沿：一行里 70% 的像素转成"木色"就算墙裙开始 */
function skirtY(file) {
  const { w, h, data } = rawRGB(file);
  const at = (x, y) => (y * w + x) * 3;
  for (let y = Math.floor(h * 0.6); y < h; y++) {
    let n = 0, tot = 0;
    for (let x = 20; x < w - 20; x += 6) {
      const i = at(x, y), r = data[i], g = data[i + 1], b = data[i + 2];
      tot++;
      if (r > 170 && g > 110 && g < 200 && b < 145 && r - b > 52) n++;
    }
    if (n > tot * 0.7) return Math.round(y / h * CFG.DESIGN.h);
  }
  return -1;
}

/* ---------- 记录型 ctx：记 drawImage（5/9 参数）、globalAlpha、文字顺序 ---------- */
function mkRecCtx() {
  const calls = [];
  let fillStyle = '#000';
  const grad = { addColorStop() {} };
  const ctx = {
    canvas: { width: 750, height: 1624 },
    get fillStyle() { return fillStyle; }, set fillStyle(v) { fillStyle = v; },
    strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', lineCap: 'butt',
    globalAlpha: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
    shadowColor: '', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
    globalCompositeOperation: 'source-over',
    createLinearGradient: () => { calls.push({ op: 'lin' }); return grad; },
    createRadialGradient: (x0, y0, r0, x1, y1, r1) => { calls.push({ op: 'radial', r1 }); return grad; },
    createPattern: () => null,
    drawImage(img, a, b, c, d, e, f, g, h) {
      const base = { op: 'drawImage', tag: img && img._tag, alpha: ctx.globalAlpha };
      if (h !== undefined) calls.push(Object.assign(base, { sx: a, sy: b, sw: c, sh: d, dx: e, dy: f, dw: g, dh: h }));
      else calls.push(Object.assign(base, { dx: a, dy: b, dw: c, dh: d }));
    },
    fillRect(x, y, w, h) { calls.push({ op: 'fillRect', x, y, w, h, fill: fillStyle }); },
    fillText(s, x, y) { calls.push({ op: 'text', s: String(s), x, y }); },
    strokeText() {},
    save() {}, restore() {},
    translate() {}, scale() {}, rotate() {}, setTransform() {}, clip() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    rect() {}, bezierCurveTo() {}, quadraticCurveTo() {}, ellipse() {},
    fill() {}, stroke() {}, setLineDash() {},
    measureText: (s) => ({ width: String(s).length * 12 }),
    createImageData: () => ({}), putImageData() {}, getImageData: () => ({ data: [] }),
    drawFocusIfNeeded() {}, isPointInPath: () => false
  };
  return { ctx, calls };
}

function fakeImg(tag, w, h) { return { _tag: tag, width: w, height: h, src: tag }; }

function mkEnv(images) {
  const store = {};
  return {
    size: () => ({ w: 375, h: 812 }),
    dpr: () => 2,
    safeInsets: () => ({ top: 0, bottom: 0 }),
    storage: { get: (k) => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    bindInput: () => {},
    audio: { play() {}, setEnabled() {}, unlock() {}, setScene() {}, bgmInfo: () => ({}), bgmPlay() {}, bgmSetScene() {} },
    vibrate() {}, images: images || {}, onHide() {}, onShow() {},
    cloud: {
      load(cb) { setTimeout(() => cb({ msg: 'no-cloud' }), 0); },
      save(p, cb) { setTimeout(() => cb(null, {}), 0); },
      rank(t, cb) { setTimeout(() => cb(null, { list: [], me: null }), 0); }
    },
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
}

const ALL_IMG = (lv, pw) => ({
  level_wall: fakeImg('level_wall', lv.w, lv.h),
  play_wall: fakeImg('play_wall', pw.w, pw.h),
  home_bg: fakeImg('home_bg', 1536, 2720),
  logo: fakeImg('logo', 1000, 589),
  boot_bg: fakeImg('boot_bg', 1536, 2720),
  board_cream: fakeImg('board_cream', 600, 600)
});

async function renderPage(images, page, prep) {
  const rec = mkRecCtx();
  const env = mkEnv(images);
  env.ctx = rec.ctx;
  const g = CORE(env);
  g.init();
  await delay(20);
  g.state.save.unlockedMax = 999;
  if (prep) prep(g);
  g.state.page = page;
  rec.calls.length = 0;
  let err = null;
  try { g._debug.render(); } catch (e) { err = e; }
  return { g, rec, err };
}

async function main() {
  console.log('v0.83 验收：关卡页纯墙 + 对局页卡纸顶部渐隐');
  console.log('版本 ' + CFG.version);

  const lvF = path.join(IMG, 'level_wall.jpg');
  const pwF = path.join(IMG, 'play_wall.jpg');

  /* ================= ① 资产 ================= */
  section('① 资产：两张新底图的规格');
  check('level_wall.jpg 存在', fs.existsSync(lvF));
  check('play_wall.jpg 存在', fs.existsSync(pwF));
  const lv = probe(lvF), pw = probe(pwF);
  check('level_wall 920 宽（构建期已缩到位，运行期只缩不放）', lv.w === 920, lv.w + '×' + lv.h);
  check('level_wall 与源图同比例（1536×2752，不拉伸）',
    Math.abs(lv.w / lv.h - 1536 / 2752) < 0.004, (lv.w / lv.h).toFixed(4));
  check('play_wall 保持 2x（1536 宽）', pw.w === 1536 && pw.h === 2752, pw.w + '×' + pw.h);
  const lvKB = fs.statSync(lvF).size / 1024, pwKB = fs.statSync(pwF).size / 1024;
  check('level_wall 体积 ≤ 60KB（纯墙，JPEG 很好压）', lvKB <= 60, lvKB.toFixed(0) + 'KB');
  check('play_wall 体积 ≤ 200KB', pwKB <= 200, pwKB.toFixed(0) + 'KB');
  check('两张合计比 v0.81 的旧图更小（≤ 400KB）', lvKB + pwKB <= 400,
    (lvKB + pwKB).toFixed(0) + 'KB');

  /* ================= ② 图内容 ================= */
  section('② 图内容：关卡图无画框、对局图有挂画，墙裙对齐');
  const fl = frameBox(lvF), fp = frameBox(pwF);
  check('关卡图上半屏一个画框都没有（用户把相框去掉了）', fl.bottom < 0, JSON.stringify(fl));
  check('对局图顶部有挂画', fp.top >= 0 && fp.bottom > 0, 'y ' + fp.top + '..' + fp.bottom);
  check('挂画底沿落在卡纸顶（216）之后、设计高 1/5 之前',
    fp.bottom > CFG.LAYOUT.BOARD.y && fp.bottom < CFG.DESIGN.h / 5, 'bottom=' + fp.bottom);
  const skL = skirtY(lvF), skP = skirtY(pwF);
  check('关卡图有木墙裙', skL > 1000, '设计 y=' + skL);
  /* 两张是分别出图的两张源图，墙裙天生差 15px（1279 vs 1294）—— 只占屏高 0.9%，
   * 切页时肉眼看不出来。这里只兜住「不许差出一整个卡片缝」的量级。 */
  check('两张图的墙裙位置接近（≤24px，切页不跳视线）', Math.abs(skL - skP) <= 24,
    skL + ' vs ' + skP);

  /* ================= ③ 关卡页版式 ================= */
  section('③ 关卡页：20 关一屏，底边停在墙裙上方');
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  check('v0.81 的 WALL_ART（画框几何）已删除', !CFG.WALL_ART, JSON.stringify(CFG.WALL_ART));
  check('renderLevels 不再引用 frameBottom', !/frameBottom/.test(coreSrc));
  check('卡片高 185 / 间隙 16', /chh = 185, gx = 16, gy2 = 16/.test(coreSrc));

  const lvRun = await renderPage(ALL_IMG(lv, pw), 'levels');
  check('关卡页渲染不崩', !lvRun.err, lvRun.err && lvRun.err.message);
  check('20 关一屏放得下（lvView 为 null = 不需要滚动）', !lvRun.g.state.lvView,
    lvRun.g.state.lvView ? 'y=' + lvRun.g.state.lvView.y : 'null');
  /* py = safeTop + 96 + ph/2；viewTop = py + ph/2 + 26（ph = 64） */
  const viewTop = CFG.SAFE.top + 96 + 32 + 32 + 26;
  const gridBottom = viewTop + 5 * 185 + 4 * 16;
  check('网格顶在顶栏下方（safeTop+186）', viewTop === 274, 'viewTop=' + viewTop);
  check('5 行网格底边 ≤ 墙裙顶 - 8（不压木墙裙）', gridBottom <= skL - 8,
    '底=' + gridBottom + ' 墙裙=' + skL);
  const wallL = lvRun.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'level_wall');
  check('关卡页只画一次背景（没有额外的糊图/切片）', wallL.length === 1, 'n=' + wallL.length);
  check('关卡页不再有整屏白纱/光斑',
    lvRun.rec.calls.filter(c => c.op === 'radial' && c.r1 > 250).length === 0 &&
    lvRun.rec.calls.filter(c => c.op === 'fillRect' && c.w >= CFG.DESIGN.w - 1 &&
      typeof c.fill === 'string' && /rgba\(255,\s*255,\s*255/.test(c.fill)).length === 0);

  /* ================= ④ 对局页卡纸渐隐 ================= */
  section('④ 对局页：卡纸顶部渐隐（底图按条带透出来）');
  check('CARD_FADE.h 已配置且 ≥ 挂画露出的高度', CFG.CARD_FADE && CFG.CARD_FADE.h >= (fp.bottom - CFG.LAYOUT.BOARD.y),
    'h=' + (CFG.CARD_FADE && CFG.CARD_FADE.h) + ' 露出=' + (fp.bottom - CFG.LAYOUT.BOARD.y));

  const pRun = await renderPage(ALL_IMG(lv, pw), 'play', (g) => g._debug.setupLevel(0));
  check('对局页渲染不崩', !pRun.err, pRun.err && pRun.err.message);
  const wallP = pRun.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'play_wall');
  check('第一笔是整屏 cover 铺底', wallP.length > 0 && wallP[0].dw >= CFG.DESIGN.w - 1 &&
    wallP[0].dh >= CFG.DESIGN.h - 1, wallP.length ? wallP[0].dw.toFixed(0) + '×' + wallP[0].dh.toFixed(0) : 'none');
  const strips = wallP.slice(1);
  const B = CFG.LAYOUT.BOARD, FH = CFG.CARD_FADE.h;
  check('条带数量 = 14 条里的可见部分（13 条，最末一条 alpha < 0.02 被跳过）',
    strips.length === 13, 'n=' + strips.length);
  if (strips.length) {
    check('条带从卡纸顶 B.y 起', Math.abs(strips[0].dy - B.y) < 0.51, 'dy=' + strips[0].dy.toFixed(1));
    const lastStrip = strips[strips.length - 1];
    /* 最末一条 alpha 会掉到 0.02 以下被跳过，所以允许差一条带高 */
    check('条带覆盖到渐隐带底部（允许少最后一条）',
      (lastStrip.dy + lastStrip.dh) - B.y >= FH - FH / 14 - 2,
      ((lastStrip.dy + lastStrip.dh) - B.y).toFixed(1) + ' vs ' + FH);
    check('条带宽度 = 卡纸宽', strips.every(c => Math.abs(c.dw - B.size) < 1.01),
      strips[0].dw.toFixed(1) + ' vs ' + B.size);
    check('alpha 从上到下单调递减', strips.every((c, i) => i === 0 || c.alpha < strips[i - 1].alpha),
      strips.map(c => c.alpha.toFixed(2)).join(' '));
    check('最顶那条几乎全透（alpha ≥ 0.85）', strips[0].alpha >= 0.85, strips[0].alpha.toFixed(3));
    check('最底那条基本不画（alpha ≤ 0.15）', lastStrip.alpha <= 0.15, lastStrip.alpha.toFixed(3));
    /* 顶栏（倒计时/巧币）在卡纸之前就画了，所以不能拿"第一个文字"比；
     * 拿卡纸里的关卡标题「第 N 关 · …」比 —— 渐隐必须排在它前面。 */
    const firstStripIdx = pRun.rec.calls.indexOf(strips[0]);
    const titleIdx = pRun.rec.calls.findIndex(c => c.op === 'text' && /^第 \d+ 关/.test(c.s));
    check('渐隐画在卡纸内容之前（关号/图案保持实心）',
      titleIdx > firstStripIdx,
      'strip@' + firstStripIdx + ' title@' + titleIdx);
  }

  /* 深色皮肤 / 素材缺失：两处都必须退回实心卡纸，不许画出「半透明纸」 */
  const darkRun = await renderPage(ALL_IMG(lv, pw), 'play', (g) => {
    g._debug.setupLevel(0);
    g.state.darkUi = true;
  });
  check('深色皮肤不画渐隐条带',
    darkRun.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'play_wall').length === 0,
    'n=' + darkRun.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'play_wall').length);

  const noImgRun = await renderPage({
    home_bg: fakeImg('home_bg', 1536, 2720),
    board_cream: fakeImg('board_cream', 600, 600)
  }, 'play', (g) => g._debug.setupLevel(0));
  check('没有底图时对局页不崩', !noImgRun.err, noImgRun.err && noImgRun.err.message);
  check('没有底图时也没有条带（bgGeom 为 null 直接跳过）',
    noImgRun.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'play_wall').length === 0,
    'n=' + noImgRun.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'play_wall').length);

  /* ================= ⑤ 版本与体积 ================= */
  section('⑤ 版本 / 主包体积');
  /* 只锁「不低于 v0.83」。这张脚本守的是墙图与卡纸渐隐，与具体版本号无关；
   * 写死版本号会让每次升版都假红一次（v0.84 就撞上了）。 */
  const verNum = require('./vercmp');   // v0.100 起不能 +String(v).slice(1)
  check('版本 ≥ v0.83', verNum(CFG.version) >= verNum('v0.83'), CFG.version);
  const sync = execFileSync('node', [path.join(ROOT, 'tools/sync.js'), '--check'], { encoding: 'utf8' });
  check('sync --check 一致（js/ 与两个包没跑偏）', /一致|全部一致|OK/.test(sync) || sync.trim() === '',
    sync.trim().split('\n').pop());
  /* 主包：miniprogram 下除了分包 audio-pkg 与云函数之外的一切 */
  let bytes = 0;
  (function walk(dir) {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f), st = fs.statSync(p);
      if (st.isDirectory()) {
        if (f === 'audio-pkg' || f === 'cloudfunctions' || f === 'node_modules') continue;
        walk(p);
      } else bytes += st.size;
    }
  })(path.join(ROOT, 'miniprogram'));
  const mb = bytes / 1024 / 1024;
  check('主包 < 4MB（小游戏硬限制）', mb < 4, mb.toFixed(2) + 'MB');

  console.log('\n==== v0.83 验收：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 项未通过 ====');
  if (fail) {
    console.log('\n未通过：');
    failures.forEach(f => console.log('- ' + f));
    process.exit(1);
  }
  /* 显式退出：core.init() 留下的主循环定时器在无头环境里没有 rAF 可取消，
   * 不主动退进程会一直挂着（表现为"全绿但 exit 124/被 kill） */
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
