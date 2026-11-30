/* v0.74 判决复现截图：用户截图里「拼好了却不判通关」的第 52 / 55 / 57 关
 * 用法：node tools/shot_v074.js && node tools/bmp2png.js
 *
 * 目的不是验判定数值（那是 audit_free_all.js 的活），而是把玩家视角摆出来：
 * 七块板按 lv.solution 摆到正确位置后，画面上的图形与卡片上的题目图案是不是同一个形，
 * 以及这一帧走完自动判定后有没有真的进结算 —— 截图 + 控制台一起看。
 *
 * 本机 Edge headless 会静默不出图（v0.73 记过），所以走 node-canvas 软光栅。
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
const G = require(path.join(ROOT, 'js/geom.js'));
let pendingFrame = null;
global.requestAnimationFrame = function (cb) { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }
function frames(n, ms) { for (let i = 0; i < n; i++) step(ms || 16); }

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

function shot(name) {
  writeBMP(path.join(ROOT, 'tools/out/' + name + '.bmp'), surface);
  console.log('  写出 tools/out/' + name + '.bmp');
}

/* 把第 idx 关的七块板按标准解摆好（和玩家真拼对时是同一份几何）。
 * 关键：piece 的 x/y/dAngle/dFlipped 与 lv.solution 里的 st 是同一套坐标口径
 * （piecePoly 就是 G.toWorld(LOCAL[id], {x,y,angle,flipped})），直接照抄即可。 */
function laySolution(idx) {
  const SETS = global.TANGRAM_SETS || global.SETS;
  const lv = SETS[S.setKey].levels[idx];
  lv.solution.forEach(function (st) {
    const p = S.pieces.find(function (q) { return q.id === st.id; });
    if (!p) return;
    p.x = st.x; p.y = st.y;
    p.dAngle = st.angle || 0;       // solution 的字段名是 angle / flipped，不是 rot / flip
    p.angle = p.dAngle;
    p.dFlipped = !!st.flipped;
    p.flipped = p.dFlipped;
    p.onBoard = true;
    p.rot = null; p.flip = null;
  });
  return lv;
}

const CASES = [
  { idx: 51, name: 'v074_lv52' },
  { idx: 54, name: 'v074_lv55' },
  { idx: 56, name: 'v074_lv57' }
];

D.useSet('tangram7');
S.page = 'play';
S.overlay = null;

CASES.forEach(function (c) {
  D.setupLevel(c.idx);
  S.page = 'play'; S.overlay = null; S.win = false; S.autoT = 0;
  S.running = true;   // 无头驱动没走 openLevel，running 得自己置上（autoJudge 的门闩）
  S.msg = ''; S.msgT = 0; S.lastTap = null; S.selId = null;
  frames(2);
  shot(c.name + '_start');       // 开局：板摊在纸上

  const lv = laySolution(c.idx);
  frames(2);
  shot(c.name + '_solved');      // 摆好：这一帧该是题目图案

  /* 走一次自动判定（跳过 600ms 静置），看是否结算 */
  const before = S.win;
  /* 直接问一次判定器：摆成标准解到底差多少 */
  const polys = S.pieces.map(function (q) { return D.piecePoly(q); });
  const rj = S.fjudge ? S.fjudge.judge(polys) : null;
  console.log('    judge: ' + (rj ? ('ok=' + rj.ok + ' diff=' + (rj.diff*100).toFixed(2) + '% code=' + rj.code + ' raw=' + (rj.rawDiff*100).toFixed(2) + '%') : 'no fjudge'));
  D.autoJudge();
  frames(140);   // 让通关动效跑完，落到结算页再截
  const r = D.runJudge ? null : null;
  console.log('  第 ' + lv.id + ' 关 ' + (lv.name || '') +
    '  摆好前 win=' + before + ' → 判定后 win=' + S.win +
    '  overlay=' + S.overlay + '  page=' + S.page);
  if (S.win) shot(c.name + '_win');
  console.log('    结算态：overlay=' + (S.overlay && S.overlay.kind) + ' stars=' + (S.win && S.win.stars));
});
console.log('完成');
`;

const full = head + '\n' + driver;
const tmp = path.join(__dirname, '_shot_v074_run.js');
fs.writeFileSync(tmp, full);
try {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [tmp], { stdio: 'inherit', cwd: ROOT });
  process.exitCode = r.status === null ? 1 : r.status;
} finally {
  try { fs.unlinkSync(tmp); } catch (e) {}
}
