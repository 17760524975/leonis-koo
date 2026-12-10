/* 文字样式盘点：把所有页面的每一次 fillText 抓下来，按「字号 / 字重 / 字族 / 描边」归类。
 *
 * 为什么不用 grep 数 `text(...)` 调用：字号有大量动态值（fsz、size、b.size），
 * 静态扫源码只会得到一张不准的表。这里直接跑引擎，记录真正上屏的那一笔。
 *
 * 用法：node tools/audit_text.js [--json]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'render.js'), 'utf8');
const MARK = '/* ---------------- 驱动核心跑出几个画面 ---------------- */';
const head = src.split(MARK)[0];
if (head === src) { console.log('render.js 结构变了，找不到驱动分隔标记'); process.exit(1); }

const driver = `
require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
let pendingFrame = null;
global.requestAnimationFrame = function (cb) { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }
function frames(n) { for (let i = 0; i < n; i++) step(16); }

const W = 750, H = 1624;
const surface = makeSurface(W, H);
const ctx = makeCtx(surface);
const store = {};
const env = {
  ctx,
  size: () => ({ w: W, h: H }),
  dpr: () => 1,
  safeInsets: () => ({ top: 40, bottom: 0 }),
  bindInput(fn) { env._input = fn; },
  storage: { get: k => (k in store ? store[k] : null), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
};
const game = CORE(env);
game.init();
const S = game.state, D = game._debug;
ctx.canvas = { width: W, height: H, style: {} };

/* 软光栅的 ctx 没有 ellipse（邀请弹窗的徽章要用），补一个空实现 */
if (!ctx.ellipse) ctx.ellipse = function () {};

/* ---------- 记录层 ---------- */
const hits = [];
let CUR = '?';
let lastStroke = null;
const rawFill = ctx.fillText.bind(ctx);
const rawStroke = ctx.strokeText ? ctx.strokeText.bind(ctx) : null;
ctx.fillText = function (txt, x, y) {
  const f = String(ctx.font || '');
  const m = /^(\\d{2,3})\\s+(\\d{2,3})px\\s+([\\s\\S]+)$/.exec(f) || /^(\\d{2,3})px\\s+([\\s\\S]+)$/.exec(f);
  let weight = '400', size = 0, fam = f;
  if (m && m.length === 4) { weight = m[1]; size = +m[2]; fam = m[3]; }
  else if (m) { size = +m[1]; fam = m[2]; }
  /* v0.96：全游戏一套字体后，这里不再区分「展示体 / 正文体」，
   * 改判「本体字体是否真的可用」—— 族名对 **且** 字体文件真的随包，
   * 两个条件缺一都算回退（只看族名会骗人：配置文件里写着 QingKeBY 也能搜到，
   * 但文件不在时浏览器/小游戏根本没这个字面，实际画的是系统宋体）。 */
  /* v0.105：字体改回系统黑体后「不随包」才是正常态 —— 没有配置自定义字体时，
   * 只要族名命中的是 config 里那条系统栈，就算"用对了"，不算回退。 */
  const custom = typeof __FONT_FAM !== 'undefined' && !!__FONT_FAM;
  const disp = custom
    ? ((typeof __FONT_OK !== 'undefined' && __FONT_OK) && fam.indexOf(__FONT_FAM) >= 0)
    : (typeof __FONT_STACK !== 'undefined' && fam.indexOf(__FONT_STACK) >= 0);
  const outlined = !!(lastStroke && lastStroke.txt === String(txt) &&
    Math.abs(lastStroke.x - x) < 0.01 && Math.abs(lastStroke.y - y) < 0.01);
  hits.push({
    screen: CUR, txt: String(txt).slice(0, 26), size: size, weight: weight,
    fam: disp ? 'story' : 'fallback', color: String(ctx.fillStyle),
    align: ctx.textAlign || 'left', outlined: outlined, x: Math.round(x), y: Math.round(y)
  });
  return rawFill(txt, x, y);
};
if (rawStroke) ctx.strokeText = function (txt, x, y) {
  lastStroke = { txt: String(txt), x: x, y: y };
  return rawStroke(txt, x, y);
};

function shot(label, fn) {
  CUR = label;
  try { fn(); } catch (e) { hits.push({ screen: label, txt: '<ERR> ' + e.message, size: 0, weight: '', fam: '', color: '', align: '', outlined: false, x: 0, y: 0 }); }
}

/* ---------- 跑遍所有页面 ---------- */
shot('boot', function () { S.page = 'boot'; S.boot.p = 0.6; S.boot.view = 0.6; S.boot.t = 500; frames(3); });

D.useSet('tangram4');
S.save.unlockedMax = 6;
shot('home', function () { S.page = 'home'; S.overlay = null; frames(30); });

shot('levels', function () { S.page = 'levels'; S.overlay = null; S.lvPage = 0; frames(20); });

shot('play-4', function () { D.setupLevel(2); S.page = 'play'; S.overlay = null; S.running = true; frames(20); });
shot('play-7', function () { D.useSet('tangram7'); D.setupLevel(4); S.page = 'play'; S.overlay = null; S.running = true; frames(20); });

shot('hint', function () { S.overlay = 'hint'; frames(6); S.overlay = null; });
shot('qhint', function () { S.overlay = 'qhint'; frames(6); S.overlay = null; });

shot('settings', function () { S.overlay = 'settings'; frames(6); S.overlay = null; });
shot('rank', function () { S.overlay = 'rank'; frames(6); S.overlay = null; });
shot('online', function () { S.overlay = 'online'; frames(6); S.overlay = null; });
shot('invite', function () { S.overlay = 'invite'; frames(6); S.overlay = null; });
shot('energy', function () { S.overlay = 'energy'; frames(6); S.overlay = null; });
shot('buy', function () { S.overlay = 'buy'; frames(6); S.overlay = null; });

[0, 1, 2].forEach(function (t) {
  shot('skin-tab' + t, function () {
    S.overlay = 'skin'; S.skinTab = t; frames(6);
  });
});
S.overlay = null;

shot('result', function () {
  D.useSet('tangram4'); D.setupLevel(0); S.page = 'play'; S.overlay = null;
  D.win(); S.win.t = 1200; frames(3);
  S.overlay = 'result'; S.resT = 2000; S.starShown = 3; frames(6);
  S.overlay = null;
});
shot('fail', function () { S.overlay = 'fail'; frames(6); S.overlay = null; });

global.__hits = hits;
console.log('<!--JSON-->');
console.log(JSON.stringify(hits));
`;

/* v0.96：字体文件是否真的随包 —— 注入给上面的 fillText hook 用。
 * 不注入的话「族名写的是 QingKeBY」会让报告虚报成已用真字体。 */
const CONFIG_FOR_AUDIT = require(path.join(ROOT, 'js', 'config.js'));
const FONT_FILE_REL = (CONFIG_FOR_AUDIT.FONT && CONFIG_FOR_AUDIT.FONT.file) || '';
const FONT_FILE_OK = !!FONT_FILE_REL && fs.existsSync(path.join(ROOT, FONT_FILE_REL));

const tmp = path.join(__dirname, '_audit_text_run.js');
/* 族名也从配置取 —— 别在检查器里写死字体名，换一次字体就要改一次判定。 */
const FONT_FAM_NAME = (CONFIG_FOR_AUDIT.FONT && CONFIG_FOR_AUDIT.FONT.family) || '';
fs.writeFileSync(tmp,
  'var __FONT_OK = ' + (FONT_FILE_OK ? 'true' : 'false') + ';\n' +
  'var __FONT_FAM = ' + JSON.stringify(FONT_FAM_NAME) + ';\n' +
  'var __FONT_STACK = ' + JSON.stringify((CONFIG_FOR_AUDIT.FONT && CONFIG_FOR_AUDIT.FONT.body) || '') + ';\n' +
  head + '\n' + driver);
let out = '';
try {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [tmp], { encoding: 'utf8', cwd: ROOT, maxBuffer: 1 << 28 });
  out = (r.stdout || '') + (r.stderr ? '\n[stderr] ' + r.stderr : '');
} finally {
  try { fs.unlinkSync(tmp); } catch (e) {}
}

const i = out.indexOf('<!--JSON-->');
if (i < 0) { console.log('引擎没跑起来：\n' + out.slice(0, 2000)); process.exit(1); }
const hits = JSON.parse(out.slice(i + 11).trim().split('\n')[0]);

/* ---------- 归类 ---------- */
const errs = hits.filter(h => h.txt.indexOf('<ERR>') === 0);
const real = hits.filter(h => h.txt.indexOf('<ERR>') !== 0 && h.size > 0);

const groups = new Map();
for (const h of real) {
  const key = [h.fam, h.weight, h.size, h.outlined ? 'outline' : 'plain'].join('|');
  if (!groups.has(key)) {
    groups.set(key, { fam: h.fam, weight: h.weight, size: h.size, outlined: h.outlined,
      n: 0, screens: new Set(), texts: [], colors: new Set() });
  }
  const g = groups.get(key);
  g.n++;
  g.screens.add(h.screen);
  g.colors.add(h.color);
  if (g.texts.length < 6 && g.texts.indexOf(h.txt) < 0) g.texts.push(h.txt);
}

const rows = [...groups.values()].sort((a, b) =>
  (a.fam === b.fam ? 0 : a.fam === 'story' ? -1 : 1) || (b.size - a.size) || (a.weight - b.weight));

if (process.argv.indexOf('--json') >= 0) {
  console.log(JSON.stringify(rows.map(r => ({ ...r, screens: [...r.screens], colors: [...r.colors] })), null, 2));
  process.exit(0);
}

console.log('\n== 采集：' + real.length + ' 次上屏文字，' + rows.length + ' 种样式组合 ==');
if (errs.length) {
  console.log('\n!! 以下画面渲染报错（未采到）：');
  errs.forEach(e => console.log('   ' + e.screen + '  ' + e.txt));
}
console.log('');
const pad = (s, n) => { s = String(s); let w = 0; for (const c of s) w += c.codePointAt(0) > 0x2e7f ? 2 : 1; return s + ' '.repeat(Math.max(0, n - w)); };
console.log(pad('字族', 9) + pad('字重', 6) + pad('字号', 6) + pad('描边', 7) + pad('次数', 6) + pad('出现页面', 40) + '样例');
console.log('-'.repeat(120));
for (const r of rows) {
  console.log(pad(r.fam === 'story' ? (FONT_FAM_NAME ? '故事体' : '系统黑体') : '回退', 9) +
    pad(r.weight, 6) + pad(r.size + 'px', 6) +
    pad(r.outlined ? '有' : '-', 7) + pad(r.n, 6) +
    pad([...r.screens].join(','), 40) +
    r.texts.slice(0, 4).join(' / '));
}

const sizes = [...new Set(real.map(h => h.size))].sort((a, b) => a - b);
console.log('\\n字号全集（' + sizes.length + ' 档）：' + sizes.join(' / '));
const weights = [...new Set(real.map(h => h.weight))].sort();
console.log('字重全集（' + weights.length + ' 档）：' + weights.join(' / '));
const fams = [...new Set(real.map(h => h.fam))];
console.log('字族（' + fams.length + ' 种）：' + fams.join(' / '));
console.log('描边文字：' + real.filter(h => h.outlined).length + ' 次 / 其余 ' + real.filter(h => !h.outlined).length + ' 次');
console.log('字体文件：' + (FONT_FILE_OK
  ? '已随包 ' + FONT_FILE_REL + '（' + (fs.statSync(path.join(ROOT, FONT_FILE_REL)).size / 1024).toFixed(0) + ' KB）'
  : (FONT_FAM_NAME
    ? '**缺失** ' + (FONT_FILE_REL || '(未配置)') + ' —— 当前画面落在系统回退栈上'
    : '未随包（v0.105 起改用系统黑体，属预期）')));
if (FONT_FAM_NAME && !FONT_FILE_OK) {
  console.log('  ↳ 把字体文件放到该路径后重跑本脚本，字族会从「回退」变成「故事体」。');
}
