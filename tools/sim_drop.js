/* 真机链路仿真：玩家把每块拖到「目标位置 + 手抖」，松手走真实吸附，再判定。
 * 用来回答「收紧 slotTolU 会不会误杀拼对的盘」——纯噪声模型（sweep_judge）做不到，
 * 因为它跳过了 snapPiece。
 * 用法：node tools/sim_drop.js [tangram4|tangram7] [sigma]
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js/config.js'));
const fs = require('fs');
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = { canvas: { width: 750, height: 1624, style: {} }, font: '', fillStyle: '', strokeStyle: '',
    lineWidth: 1, globalAlpha: 1, textAlign: 'left', textBaseline: 'middle',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText() {}, fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, rect() {}, clip() {}, drawImage() {}, save() {}, restore() {}, beginPath() {},
    closePath() {}, arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {}, translate() {}, rotate() {},
    scale() {}, setTransform() {}, clearRect() {}, ellipse() {} };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
const step = ms => { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const store = {};
const env = { ctx: makeCtx(), tutorial: false, size: () => ({ w: 375, h: 812 }), dpr: () => 2,
  safeInsets: () => ({ top: 20, bottom: 0 }), bindInput() {},
  storage: { get: k => (k === 'tangram_data_epoch' ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  privacy: { ensure(cb) { cb(); } }, cloud: { enabled: () => false }, friend: { available: () => false },
  ad: { rewarded(k, cb) { cb(true, ''); } } };
store[CFG.SAVE_KEY] = JSON.stringify({ starOf: {}, unlockedMax: 999, settings: { sfx: false, bgm: false }, coin: 999, energy: 999 });

const which = process.argv[2] || 'tangram4';
const sigma = parseFloat(process.argv[3] || '0.10');
const RELAX = parseFloat(process.argv[4] || String(CFG.FREE.slotTolU));
let seed = 424242;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

(async () => {
  const game = CORE(env);
  game.init(); step(16); await sleep(30); step(16);
  const S = game.state, D = game._debug;
  if (D.setKey !== which) { D.useSet(which); step(16); }
  const N = which === 'tangram4' ? 36 : 67;
  let n = 0, pass = 0, failCase = [];
  for (let lvIdx = 0; lvIdx < Math.min(N, D.LEVELS.length); lvIdx++) {
    for (let t = 0; t < 4; t++) {
      D.setupLevel(lvIdx, {});
      const lv = D.LEVELS[lvIdx];
      const U = D.dataset.unitScale;
      /* 玩家逐块放：目标位姿 + 噪声，然后松手走真实吸附 */
      const order = lv.solution.slice();
      for (let oi = 0; oi < order.length; oi++) {
        const st = order[oi];
        const p = S.pieces.find(q => q.id === st.id) || S.pieces[oi];
        p.x = st.x + (rnd() * 2 - 1) * sigma * U;
        p.y = st.y + (rnd() * 2 - 1) * sigma * U;
        p.angle = st.angle; p.dAngle = st.angle;
        p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
        p.onBoard = true;
        D.snapPiece(p, false);       // 松手吸附（真实链路）
      }
      /* 判定：走 core 的 judgeFlex 同一入口 */
      const polys = S.pieces.map(p => D.piecePoly(p));
      const r = S.fjudge.judgeFlex(polys, { relaxR: RELAX * U, tryRotate: true });
      n++;
      if (r.ok) pass++;
      else if (failCase.length < 8) {
        failCase.push(which + '#' + (lvIdx + 1) + ' diff=' + (r.diff * 100).toFixed(1) +
          '% raw=' + (r.rawDiff * 100).toFixed(1) + '% hole=' + (r.pieceHole || 0).toFixed(2) +
          ' drift=' + (r.drift == null ? '-' : r.drift.toFixed(2)) + ' code=' + r.code);
      }
    }
  }
  console.log('σ=' + sigma + 'u  relaxR=' + RELAX + 'u  ' + which + ' 拼对通过率 ' +
    (100 * pass / n).toFixed(2) + '%  (' + pass + '/' + n + ')');
  failCase.forEach(c => console.log('   !! ' + c));
  process.exit(0);
})();
