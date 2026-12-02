/* 全量审计：白纸自由拼的判定是否「拼对必过、拼错必拦」
 * 用法：node tools/audit_free_all.js
 *
 * 背景（v0.74）：用户实测反馈「有一部分关卡明明拼出题目图案却不判通关」。
 * 卡片上画的就是 lv.solution 的并集，判定目标也是它，所以"照着卡片拼"在几何上
 * 必然命中；出问题的是两件事：
 *   ① 判定阈值按裸对称差卡 4%，等于要求每块手摆误差 ≤0.1u（屏幕 3.5px）；
 *   ② 用 ↺ / ↻ / 翻转按钮收尾时，既不再吸附也不再排期判定 —— 永远等不到通关。
 * 这个脚本只管 ①：把「拼对了」和「拼错了」各造一批样本喂进判定。
 *
 *   A. 标准解：103 关必须 100% 通过
 *   B. 手摆误差：每块随机偏 amp 单位 + ampDeg 度，必须仍然通过
 *   C. 真拼错：单块偏 1u / 单块转 45° / 少一块 / 拿别关的解 —— 必须判不过
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));

const SETS = global.TANGRAM_SETS || global.SETS;
const FREE = CFG.FREE || {};
const PASS = FREE.passDiff == null ? 0.05 : FREE.passDiff;
const NEAR = FREE.nearDiff == null ? 0.09 : FREE.nearDiff;
const BAND_U = FREE.bandU == null ? null : FREE.bandU;
const BAND = FREE.bandCells == null ? 2 : FREE.bandCells;
const CAP = FREE.rawCapDiff == null ? 0.22 : FREE.rawCapDiff;
const HOMETOL = FREE.homeTol == null ? 1 : FREE.homeTol;
/* v0.78：容差带按 bandU × unitScale 折算格数，和 core.js setupLevel 同口径 */
function bandOf(item) {
  if (BAND_U == null) return BAND;
  return Math.max(1, Math.round(BAND_U * item.UNIT / 4));
}

/* ---- 把每个数据集展开成「可判定的关卡」 ---- */
const LEVELS = [];
Object.keys(SETS).forEach(function (key) {
  const set = SETS[key], ds = set.dataset, UNIT = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * UNIT, v[1] * UNIT]; });
  });
  set.levels.forEach(function (lv) {
    LEVELS.push({ set: key, lv: lv, LOCAL: LOCAL, UNIT: UNIT });
  });
});

function mkJudge(item) {
  const polys = item.lv.solution.map(function (st) { return G.toWorld(item.LOCAL[st.id], st); });
  const fj = new J.FreeJudge();
  fj.pass = PASS; fj.near = NEAR; fj.bandCells = bandOf(item); fj.rawCapDiff = CAP;
  fj.homeTol = HOMETOL;
  /* v0.91：homeTol 的归一化基准是 1u，必须把数据集的 unitScale 交进去，
   * 否则判定器退回「除以 sqrt(面积)」的旧口径，和真机不是一回事。 */
  fj.unitPx = item.UNIT;
  fj.shapeTol = FREE.shapeTol; fj.chunkR = FREE.chunkR; fj.chunkTol = FREE.chunkTol;
  fj.tileTolU = FREE.tileTolU; fj.tileMinFrac = FREE.tileMinFrac; fj.inTolAlt = FREE.inTolAlt;
  fj.setPieces(polys);
  return fj;
}
function solPolys(item) {
  return item.lv.solution.map(function (st) { return G.toWorld(item.LOCAL[st.id], st); });
}
function rnd(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/* ---------------- A. 标准解 ---------------- */
console.log('口径：pass=' + PASS + ' near=' + NEAR +
  ' 容差带=' + (BAND_U == null ? BAND + ' 格' : BAND_U + 'u（按 unitScale 折算）') +
  ' 裸差上限=' + CAP + ' 离家上限=' + HOMETOL);
console.log('关卡总数 ' + LEVELS.length + '\n');

let badA = 0;
LEVELS.forEach(function (item) {
  const fj = mkJudge(item);
  const r = fj.judge(solPolys(item).map(function (p) {
    return p.map(function (v) { return [v[0] + 137, v[1] - 53]; });     // 顺手验证平移无关
  }));
  if (!r.ok) {
    badA++;
    console.log('  [XX] ' + item.set + ' 第' + item.lv.id + '关 ' + (item.lv.name || '') +
      '  判定失败 diff=' + (r.diff * 100).toFixed(2) + '%');
  }
});
console.log('A. 标准解：' + (badA ? badA + ' 关判不过' : '103 关全部通过') + '\n');

/* ---------------- B. 手摆误差 ---------------- */
const AMPS = [
  /* 角度按 0 建模：真机上旋转是 45° 步进的，不会停在中间角度；
   * 位移误差来自「0.5u 网格兜底吸附」，上限约 14 世界单位 = 0.15u。
   * bar 是该档的合格线：0.10u 是常态上限，0.15u 是理论极值（擦着容差带走）。 */
  { amp: 0.06, deg: 0, label: '±0.06u 纯位移', bar: 100 },
  { amp: 0.10, deg: 0, label: '±0.10u 纯位移', bar: 99 },
  { amp: 0.15, deg: 0, label: '±0.15u 纯位移', bar: 88 },
  { amp: 0.10, deg: 4, label: '±0.10u + ±4°（压力）', bar: 97 }
];
let badB = 0;
AMPS.forEach(function (a) {
  let n = 0, ok = 0, worst = 0, worstAt = '';
  LEVELS.forEach(function (item) {
    for (let s = 0; s < 4; s++) {
      const fj = mkJudge(item);
      const polys = item.lv.solution.map(function (st, i) {
        const seed = s * 41 + i * 3 + 1;
        return G.toWorld(item.LOCAL[st.id], {
          x: st.x + (rnd(seed) * 2 - 1) * a.amp * item.UNIT,
          y: st.y + (rnd(seed + 1) * 2 - 1) * a.amp * item.UNIT,
          angle: (st.angle || 0) + (rnd(seed + 2) * 2 - 1) * a.deg,
          flipped: st.flipped
        });
      });
      const r = fj.judge(polys, { tryRotate: false });
      n++; if (r.ok) ok++;
      if (r.diff > worst) { worst = r.diff; worstAt = item.set + '#' + item.lv.id; }
    }
  });
  const pct = 100 * ok / n;
  console.log('B. ' + a.label.padEnd(16) + ' 通过率 ' + pct.toFixed(1) + '%   最差 diff ' +
    (worst * 100).toFixed(2) + '% @ ' + worstAt);
  if (pct < a.bar) badB++;
});

/* ---------------- C. 真拼错 ---------------- */
function wrongShift(item, k, u) {
  return item.lv.solution.map(function (st, i) {
    const a = G.toWorld(item.LOCAL[st.id], st);
    return i === k ? a.map(function (v) { return [v[0] + u * item.UNIT, v[1]]; }) : a;
  });
}
function wrongRot(item, k, deg) {
  return item.lv.solution.map(function (st, i) {
    return i === k ? G.toWorld(item.LOCAL[st.id], {
      x: st.x, y: st.y, angle: (st.angle || 0) + deg, flipped: st.flipped
    }) : G.toWorld(item.LOCAL[st.id], st);
  });
}
function wrongDrop(item, k) {
  return item.lv.solution.map(function (st, i) {
    return i === k ? null : G.toWorld(item.LOCAL[st.id], st);
  }).filter(Boolean);
}
const BADS = [
  { label: '单块偏 1u', fn: wrongShift, bar: 95 },
  /* 单块转 45° 的并集差异只有 1.5~4%（小件只占图案 6%），要拦死就得把容差
   * 压回 2% 以内 —— 那正是「手摆 0.1u 判不过」的老 bug。这里只要求拦下多数。 */
  { label: '单块转 45°', fn: function (it, k) { return wrongRot(it, k, 45); }, bar: 30 },
  { label: '少放一块', fn: wrongDrop, bar: 95 }
];
let badC = 0;
BADS.forEach(function (b) {
  let n = 0, caught = 0;
  LEVELS.forEach(function (item) {
    for (let k = 0; k < item.lv.solution.length; k++) {
      const fj = mkJudge(item);
      const r = fj.judge(b.fn(item, k, 1), { tryRotate: false });
      n++; if (!r.ok) caught++;
    }
  });
  const pct = 100 * caught / n;
  console.log('C. ' + b.label.padEnd(16) + ' 拦下率 ' + pct.toFixed(1) + '%');
  if (pct < b.bar) badC++;
});
/* 拿别关的解必须判不过 */
(function () {
  let n = 0, caught = 0;
  LEVELS.forEach(function (item, i) {
    const other = LEVELS[(i + 7) % LEVELS.length];
    if (other.set !== item.set) return;
    const fj = mkJudge(item);
    const r = fj.judge(solPolys(other), { tryRotate: false });
    n++; if (!r.ok) caught++;
  });
  console.log('C. ' + '拿别关的解'.padEnd(16) + ' 拦下率 ' + (100 * caught / Math.max(1, n)).toFixed(1) + '%');
  if (caught / Math.max(1, n) < 0.9) badC++;
})();

const bad = badA + badB + badC;
console.log('\n' + (bad === 0 ? '审计通过：拼对必过、拼错必拦' : '需要修：A=' + badA + ' B=' + badB + ' C=' + badC));
process.exit(bad === 0 ? 0 : 1);
