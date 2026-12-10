/* v0.81 验收：关卡页 / 对局页换墙面背景
 *
 * 这一版改的是「背景图 + 一处版式」，所以断言分三层：
 *   ① 资产：两张墙图存在、尺寸/体积、两端副本齐全、画框位置一致
 *   ② 绘制：跑真实的 render()，用记录型 ctx 断言「关卡页铺的是空画框图、
 *            对局页铺的是作品墙」、没有色罩/薄纱/放大（用户要求「清晰不虚化」）
 *   ③ 版式：关卡网格必须从画框下沿开始 —— 背景是 3 列 × 2 行画框、
 *            网格是 4 列 × N 行，两套格子永远对不齐，硬叠就是画框边从卡片缝里钻出来
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const IMG = path.join(ROOT, 'assets', 'img');
const FF = process.env.FFMPEG || 'C:/Users/MicGu/.workbuddy/binaries/ffmpeg/bin/ffmpeg.exe';
const FFPROBE = FF.replace(/ffmpeg\.exe$/i, 'ffprobe.exe');

const CFG = require(path.join(ROOT, 'js/config.js'));
/* 顺序不能反：core.js 在定义时就 buildSet(DEFAULT_SET)，要拿 levels.js 挂到
 * 全局 TANGRAM_SETS 上才找得到数据集 */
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

/* 扫描一张墙图上「画框棕色描边」的包围盒（设计坐标下的 750 宽换算），
 * 用来断言两张图的画框位置一致 —— 关卡页 ↔ 对局页切换时画面才不会跳。 */
function frameBox(file) {
  const { w, h } = probe(file);
  const raw = path.join(ROOT, 'tools/out/.v081.raw');
  if (!fs.existsSync(path.dirname(raw))) fs.mkdirSync(path.dirname(raw), { recursive: true });
  execFileSync(FF, ['-y', '-loglevel', 'error', '-i', file, '-f', 'rawvideo',
    '-pix_fmt', 'rgb24', raw]);
  const b = fs.readFileSync(raw);
  fs.unlinkSync(raw);
  if (b.length !== w * h * 3) throw new Error('raw 尺寸对不上');
  const brown = (i) => b[i] > 100 && b[i] < 225 && b[i] - b[i + 2] > 55;
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  /* 只看上半屏：木墙裙也是棕色，会把包围盒拉到底 */
  const yLimit = Math.floor(h * 0.55);
  for (let y = 0; y < yLimit; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (brown(i)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  /* 换算到 750 设计坐标（与 drawBg 的 cover 口径一致，DH 取 C.DESIGN.h） */
  const sc = Math.max(CFG.DESIGN.w / w, CFG.DESIGN.h / h);
  const dx = (CFG.DESIGN.w - w * sc) / 2, dy = (CFG.DESIGN.h - h * sc) / 2;
  return {
    top: Math.round(y0 * sc + dy), bottom: Math.round(y1 * sc + dy),
    left: Math.round(x0 * sc + dx), right: Math.round(x1 * sc + dx)
  };
}

/* ---------- 记录型 ctx：只记「画了什么」，不求画得对 ---------- */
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
    createLinearGradient: (x0, y0, x1, y1) => { calls.push({ op: 'lin', x0, y0, x1, y1 }); return grad; },
    createRadialGradient: (x0, y0, r0, x1, y1, r1) => { calls.push({ op: 'radial', x1, y1, r1 }); return grad; },
    createPattern: () => null,
    /* v0.83：要同时认 5 参数（整屏铺底）与 9 参数（卡纸顶部渐隐的条带切片） */
    drawImage(img, a, b, c, d, e, f, g, h) {
      if (h !== undefined) {
        calls.push({ op: 'drawImage', tag: img && img._tag,
          sx: a, sy: b, sw: c, sh: d, dx: e, dy: f, dw: g, dh: h });
      } else {
        calls.push({ op: 'drawImage', tag: img && img._tag, dx: a, dy: b, dw: c, dh: d });
      }
    },
    fillRect(x, y, w, h) { calls.push({ op: 'fillRect', x, y, w, h, fill: fillStyle }); },
    fillText(s, x, y) { calls.push({ op: 'text', s: String(s), x, y }); },
    strokeText(s, x, y) { calls.push({ op: 'strokeText', s: String(s), x, y }); },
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
    /* bottom 给 100：让关卡页视口比 5 行内容矮一截，canScroll 才会成立，
     * state.lvView 才会被填上（那是这一版判断网格起点最直接的出口） */
    safeInsets: () => ({ top: 0, bottom: 100 }),
    storage: {
      get: (k) => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)),
      set: (k, v) => { store[k] = v; }
    },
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

async function main() {
  console.log('v0.81 验收：关卡页 / 对局页墙面背景');
  console.log('版本 ' + CFG.version);

  /* ================= ① 资产 ================= */
  section('① 资产存在与规格');
  const lvF = path.join(IMG, 'level_wall.jpg');
  const pwF = path.join(IMG, 'play_wall.jpg');
  check('level_wall.jpg 存在', fs.existsSync(lvF));
  check('play_wall.jpg 存在', fs.existsSync(pwF));

  const lv = probe(lvF), pw = probe(pwF);
  /* 关卡图 768 宽，铺 750 设计宽不放大；构建期已放大到 920（细长屏 cover 需要），
   * 所以运行期只会缩不会放 —— 这正是「清晰」的前提 */
  check('level_wall 是 920 宽（构建期放大到位，运行期只缩不放）', lv.w === 920, lv.w + '×' + lv.h);
  /* v0.83 换图：源图从 768×1360 换成 1536×2752，比例不再是 9:16 */
  check('level_wall 比例与源图一致（1536×2752，不拉伸）',
    Math.abs(lv.w / lv.h - 1536 / 2752) < 0.004, (lv.w / lv.h).toFixed(4));
  check('play_wall 保持 2x（1536 宽，运行期只缩）', pw.w === 1536 && pw.h === 2752, pw.w + '×' + pw.h);

  const lvKB = fs.statSync(lvF).size / 1024, pwKB = fs.statSync(pwF).size / 1024;
  check('level_wall 体积 ≤ 160KB', lvKB <= 160, lvKB.toFixed(0) + 'KB');
  check('play_wall 体积 ≤ 260KB', pwKB <= 260, pwKB.toFixed(0) + 'KB');

  /* v0.83 换了图：关卡页是**纯墙**（用户自己把顶部相框去掉了），对局页顶部三幅挂画。
   * 断言的语义从「两图画框必须重合」改成「关卡图必须一个画框都没有」—— 那正是
   * 网格能顶到顶栏下方的物理前提；对局图则必须有画，且都在顶部一小条里。 */
  const fl = frameBox(lvF), fp = frameBox(pwF);
  check('关卡页底图没有任何画框（纯墙）', fl.bottom < 0, 'bottom=' + fl.bottom);
  check('对局页底图顶部有挂画', fp.bottom > 0 && fp.top >= 0,
    'y ' + fp.top + '..' + fp.bottom);
  check('挂画全落在屏高上部 1/5 以内（不压卡纸主体）', fp.bottom < CFG.DESIGN.h / 5,
    'bottom=' + fp.bottom + ' < ' + Math.round(CFG.DESIGN.h / 5));
  console.log('    画框区：level ' + JSON.stringify(fl) + '  play ' + JSON.stringify(fp));

  section('② 素材清单与两端副本');
  check('ART.files.level_wall 指向 .jpg', /level_wall\.jpg$/.test(CFG.ART.files.level_wall || ''),
    String(CFG.ART.files.level_wall));
  check('ART.files.play_wall 新增并指向 .jpg', /play_wall\.jpg$/.test(CFG.ART.files.play_wall || ''),
    String(CFG.ART.files.play_wall));
  /* 加载器是遍历 ART.files 的，key 在就一定被预载 —— 不用另开白名单 */
  const gameSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  const prevSrc = fs.readFileSync(path.join(ROOT, 'preview/js/game.js'), 'utf8');
  check('小游戏端遍历 ART.files 预载（新 key 自动生效）', /Object\.keys\(CONFIG\.ART\.files\)/.test(gameSrc));
  /* v0.117：预览端的加载器改成分阶段（木盒/主界面/卡纸/预热），枚举写法从
   * `for (var k in ...)` 变成先 `for (k in ...) all.push(k)` 再按规则切段 ——
   * 语义没变：ART.files 里的 key 一个都不会漏（verify_v117 里跑真函数断言了 27/27）。 */
  check('预览端遍历 ART.files 预载', /for \(k in C\.ART\.files\) all\.push\(k\)/.test(prevSrc));
  for (const dir of ['miniprogram/assets/img', 'preview/assets/img']) {
    const d = path.join(ROOT, dir);
    check(dir + ' 有 level_wall.jpg', fs.existsSync(path.join(d, 'level_wall.jpg')));
    check(dir + ' 有 play_wall.jpg', fs.existsSync(path.join(d, 'play_wall.jpg')));
  }

  /* ================= ③ 绘制：关卡页 ================= */
  section('③ 关卡页：铺空画框墙，且没有任何「糊图」层');
  const recL = mkRecCtx();
  const envL = mkEnv({
    level_wall: fakeImg('level_wall', lv.w, lv.h),
    play_wall: fakeImg('play_wall', pw.w, pw.h),
    home_bg: fakeImg('home_bg', 1536, 2720),
    logo: fakeImg('logo', 1000, 589),
    boot_bg: fakeImg('boot_bg', 1536, 2720),
    board_cream: fakeImg('board_cream', 600, 600)
  });
  envL.ctx = recL.ctx;
  const gL = CORE(envL);
  gL.init();
  await delay(20);
  gL.state.page = 'levels';
  gL.state.save.unlockedMax = 99;
  recL.calls.length = 0;
  let errL = null;
  try { gL._debug.render(); } catch (e) { errL = e; }
  check('关卡页渲染不崩', !errL, errL && errL.message);

  const wallL = recL.calls.filter(c => c.op === 'drawImage' && c.tag === 'level_wall');
  const homeInL = recL.calls.filter(c => c.op === 'drawImage' && c.tag === 'home_bg');
  check('关卡页画的是 level_wall（空画框墙）', wallL.length === 1, 'n=' + wallL.length);
  check('关卡页不再画主页房间图', homeInL.length === 0, 'n=' + homeInL.length);

  /* 用户原话：「背景图要清晰不需要虚化」—— 三样东西必须全没有 */
  const veil = recL.calls.filter(c => c.op === 'fillRect' &&
    typeof c.fill === 'string' && /rgba\(255,\s*248,\s*236,\s*0?\.26\)/.test(c.fill));
  check('没有 26% 奶油薄纱（旧版压对比那层已拆）', veil.length === 0, 'n=' + veil.length);
  const wash = recL.calls.filter(c => c.op === 'fillRect' && c.w >= CFG.DESIGN.w - 1 &&
    typeof c.fill === 'string' && /rgba\(255,\s*255,\s*255/.test(c.fill));
  check('没有整屏白色薄纱（扫光/色罩）', wash.length === 0, 'n=' + wash.length);
  check('没有大幅柔光斑（半径 > 250 的径向渐变 = 0）',
    recL.calls.filter(c => c.op === 'radial' && c.r1 > 250).length === 0);

  if (wallL.length === 1) {
    const w0 = wallL[0];
    const sc = w0.dw / lv.w;
    check('背景按 ≤1.02 倍铺（不放大，线条不糊）', sc <= 1.02, 'sc=' + sc.toFixed(4));
    const cover = Math.max(CFG.DESIGN.w / lv.w, CFG.DESIGN.h / lv.h);
    check('确实铺满（cover 口径，不留边）', Math.abs(sc - cover) < 0.002,
      'sc=' + sc.toFixed(4) + ' cover=' + cover.toFixed(4));
    check('水平居中（左右对称裁切）',
      Math.abs((w0.dx + w0.dw / 2) - CFG.DESIGN.w / 2) < 1,
      'centerX=' + (w0.dx + w0.dw / 2).toFixed(1));
  }

  /* ================= ④ 版式：网格顶到上沿 ================= */
  section('④ 关卡网格：顶到上沿，20 关一屏且不压木墙裙');
  /* v0.83：新图没有画框，v0.81 那套「按 bgGeom 现算画框底、网格从框下开始」的逻辑
   * 已经删掉。断言反过来：不许再有 frameBottom 这条依赖。 */
  check('config 里的 WALL_ART（画框几何）已随换图删除', !CFG.WALL_ART,
    JSON.stringify(CFG.WALL_ART));
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  check('renderLevels 不再引用 frameBottom', !/frameBottom/.test(coreSrc));
  check('drawBg 只在墙面路径回填 bgGeom', /state\.bgGeom = \(wall && !img\)/.test(coreSrc));

  const lvView = gL.state.lvView;
  /* 20 关 = 5 行 × 190 + 4 × 16 = 1014，从顶栏下方 274 起到 1288；
   * 木墙裙顶沿在设计坐标 1291（实测 1310/1648 图高）—— 正好停在它上面。 */
  check('20 关一屏放得下（不需要滚动 → lvView 为 null）', !lvView,
    lvView ? 'y=' + lvView.y + ' h=' + lvView.h : 'null');
  check('卡片高度收到 185（原 196 会压墙裙 40px）', /chh = 185/.test(coreSrc));
  const rows = 5, chhV = 185, gy2V = 16;
  const top20 = CFG.SAFE.top + 96 + 64 + 26;      // py + ph/2 + 26（ph=64）
  const bottom20 = top20 + rows * chhV + (rows - 1) * gy2V;
  const skirtY = Math.round(1310 / 1648 * CFG.DESIGN.h);
  check('5 行网格的底边停在木墙裙上沿之上', bottom20 <= skirtY,
    '底=' + bottom20 + ' 墙裙=' + skirtY);
  check('还留了一点呼吸（不紧贴墙裙）', skirtY - bottom20 >= 8,
    '间距=' + (skirtY - bottom20));

  /* ================= ⑤ 对局页 ================= */
  section('⑤ 对局页：铺作品陈列墙');
  const recP = mkRecCtx();
  const envP = mkEnv({
    level_wall: fakeImg('level_wall', lv.w, lv.h),
    play_wall: fakeImg('play_wall', pw.w, pw.h),
    board_cream: fakeImg('board_cream', 600, 600)
  });
  envP.ctx = recP.ctx;
  const gP = CORE(envP);
  gP.init();
  await delay(20);
  let errP = null;
  try {
    gP._debug.setupLevel(0);
    gP.state.page = 'play';
    recP.calls.length = 0;
    gP._debug.render();
  } catch (e) { errP = e; }
  check('对局页渲染不崩', !errP, errP && errP.message);
  const wallP = recP.calls.filter(c => c.op === 'drawImage' && c.tag === 'play_wall');
  /* v0.83：play_wall 不再只画一次 —— 卡纸顶部渐隐要把底图按条带重画 13~14 次。
   * 所以断言从「恰好 1 次」改成「第一次必须整屏 cover 铺底，后面全是窄条带」。 */
  check('对局页铺的是 play_wall（有作品的墙）', wallP.length >= 1, 'n=' + wallP.length);
  if (wallP.length) {
    const first = wallP[0];
    check('第一次是整屏 cover 铺底', first.dw >= CFG.DESIGN.w - 1 && first.dh >= CFG.DESIGN.h - 1,
      first.dw.toFixed(0) + '×' + first.dh.toFixed(0));
    const strips = wallP.slice(1);
    check('其余都是卡纸顶部渐隐的窄条带（高 ≤ 10px）',
      strips.every(c => c.dh <= 10), 'h=' + strips.map(c => Math.round(c.dh)).join(','));
  }
  /* 老版对局页 drawBg(false) 走纯渐变：一条 linearGradient + 全屏 fillRect，没有任何 drawImage。
   * 现在必须有图 —— 这条同时钉住「不能再退回渐变」 */
  check('对局页背景不再是纯渐变', wallP.length > 0);

  /* ================= ⑥ 兜底 ================= */
  section('⑥ 素材缺失不许崩');
  const recF = mkRecCtx();
  const envF = mkEnv({ board_cream: fakeImg('board_cream', 600, 600) });
  envF.ctx = recF.ctx;
  const gF = CORE(envF);
  gF.init();
  await delay(20);
  gF.state.page = 'levels';
  recF.calls.length = 0;
  let errF = null;
  try { gF._debug.render(); } catch (e) { errF = e; }
  check('没有墙图时关卡页不崩（回落到渐变）', !errF, errF && errF.message);
  check('兜底时也没有画墙图', recF.calls.filter(c => c.op === 'drawImage' &&
    /_wall$/.test(c.tag || '')).length === 0);

  /* ================= ⑦ 体积 ================= */
  section('⑦ 主包体积（排除分包 / 云函数）');
  const SKIP = ['cloudfunctions', 'node_modules', 'audio-pkg', '.git', '.cloudbase'];
  function sizeOf(dir) {
    let b = 0;
    (function walk(p) {
      for (const f of fs.readdirSync(p, { withFileTypes: true })) {
        if (f.isDirectory() && SKIP.indexOf(f.name) >= 0) continue;
        const q = path.join(p, f.name);
        if (f.isDirectory()) walk(q); else b += fs.statSync(q).size;
      }
    })(dir);
    return b;
  }
  const mainB = sizeOf(path.join(ROOT, 'miniprogram'));
  check('主包 < 4MB', mainB < 4 * 1024 * 1024, (mainB / 1048576).toFixed(2) + 'MB');
  /* v0.108：3.2 → 3.4MB（奖牌三图 185KB 入包，主包 3.30MB，4MB 硬限制留 0.7MB）。 */
  check('主包 < 3.4MB（4MB 的 85%）',
    mainB < 3.4 * 1048576, (mainB / 1048576).toFixed(2) + 'MB');

  /* ================= 结论 ================= */
  console.log('\n==== v0.81 验收：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 项未通过 ====');
  if (fail) {
    console.log('\n未通过：\n- ' + failures.join('\n- '));
    process.exit(1);
  }
  /* 显式退出：init() 之后 core 里还留着主循环的定时器（真机由 rAF 驱动，
   * 无头环境下没有 rAF 可以取消），不主动退进程会一直挂着 —— 批量回归时
   * 表现为「结果全绿但 exit 124」。 */
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
