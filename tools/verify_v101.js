/* v0.101 专项验收：四巧板「另一种合法拼法」不再被判死
 *
 * 用户 12/4 录屏：四巧板第 2 关，把绿块（C）和蓝三角（B）左右互换 ——
 * 四块铺满同一轮廓、互不重叠、缝隙严丝合缝 —— 却被判「小三角 不在这里」，
 * 只能照着题库解的摆位重摆一遍才过。
 *
 * 根因：v0.94 为堵「绿块被拧着放也判过」，把四巧板的「另一解」通路整条关了
 *（FREE.altMinPieces = 5，4 块的四巧板因此 altTiling = false）。
 * 而真正堵住那类错法的是同一批改的 shapeTol 0.22→0.12 与 inPlaceSpin 闸门。
 *
 * 本版：
 *   ① FREE.altMinPieces 5 → 4（四巧板重新走另一解通路）；
 *   ② 越界门槛从「逐块相对面积」改成「整幅占比」（outAbs / inTolAltAbs）——
 *      小块占整幅 8%，同一份手摆误差在小块上被放大 2.2 倍，原来会把合法解拖死；
 *   ③ 新增 45° 网格闸（gridDev）—— 另一解通路只接受角度量化过的摆放，
 *      堵「拧几度再轻推」这类躲过 inPlaceSpin 的错法；
 *   ④ tileTolU 0.18 → 0.22（另一解的斜接缝更多，需要一点余量）；
 *   ⑤ holeAbsTol 0.018 → 0.015（补「整块偏 0.35u」被质心对齐抵消后漏掉的一档）。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const VC = require(path.join(ROOT, 'tools/vercmp.js'));

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = globalThis.TANGRAM_SETS;

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');

/* ================================================================
 * 判定器装配（与 core.js 的注入口径逐项对齐）
 * ================================================================ */
const ITEMS = [];
Object.keys(SETS).forEach(function (k) {
  const s = SETS[k], ds = s.dataset, U = ds.unitScale, LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
  });
  s.levels.forEach(function (lv) {
    ITEMS.push({ set: k, lv: lv, LOCAL: LOCAL, UNIT: U, DS: ds });
  });
});
function mk(it) {
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells
    : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.inPlaceTol = FREE.inPlaceTol;
  f.unitPx = it.UNIT;
  f.altMinPieces = FREE.altMinPieces;
  f.altTiling = it.DS.pieceOrder.length >= FREE.altMinPieces;
  f.setPieces(it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); }));
  return f;
}
function stdPose(it) {
  return it.lv.solution.map(function (st) {
    return { id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped };
  });
}
function polys(it, pose) {
  return pose.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); });
}
function jitter(pose, U, frac, seed) {
  let s = seed;
  const rnd = function () { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 - 0.5; };
  return pose.map(function (st) {
    return Object.assign({}, st, { x: st.x + rnd() * 2 * frac * U, y: st.y + rnd() * 2 * frac * U });
  });
}

/* ================================================================
 * A. 配置与实现
 * ================================================================ */
section('A. 配置与实现');
check('版本号 ≥ v0.101', VC(CFG.version) >= VC('v0.101'), CFG.version);
check('altMinPieces 回到 4（四巧板也走另一解通路）', FREE.altMinPieces === 4,
  String(FREE.altMinPieces));
check('v0.108：整幅越界门槛收到 0.08（0.13 会放过第 6 关那张错拼）',
  FREE.inTolAltAbs === 0.08, String(FREE.inTolAltAbs));
check('新增网格闸 gridTolDeg = 1.5', FREE.gridTolDeg === 1.5, String(FREE.gridTolDeg));
check('tileTolU 放宽到 0.22', FREE.tileTolU === 0.22, String(FREE.tileTolU));
/* v0.102：0.015 → 0.021（0.30u 手摆的 1.98% 空洞要放过，0.35u 的 2.3% 仍拦） */
check('holeAbsTol = 0.021', FREE.holeAbsTol === 0.021, String(FREE.holeAbsTol));

check('judge 里有 _gridDev', /prototype\._gridDev = function/.test(judgeSrc));
check('judge 里有 outAbsSum（整幅越界）', /this\.outAbsSum = this\.targTotal/.test(judgeSrc));
check('inBounds 用 outAbs 而不是逐块 outMax',
  (function () {
    const e = (judgeSrc.match(/var inBounds = ([\s\S]{0,400}?);\r?\n/) || ['', ''])[1];
    return /res\.outAbs <= inTolAltAbs/.test(e) && !/outMax <=/.test(e);
  })());
check('inBounds 带网格闸', /var inBounds = this\.altTiling !== false &&[\s\S]{0,200}?gridOk/.test(judgeSrc));
check('core 注入了 inTolAltAbs 与 gridTolDeg',
  /FJ\.inTolAltAbs = pick\('inTolAltAbs'/.test(coreSrc) &&
  /FJ\.gridTolDeg = pick\('gridTolDeg'/.test(coreSrc));

/* ================================================================
 * B. 用户那一盘：四巧板第 2 关，绿块与蓝三角互换
 * ================================================================ */
section('B. 用户那一盘（四巧板第 2 关 · 绿/蓝互换）');
const it2 = ITEMS.filter(function (x) { return x.set === 'tangram4' && x.lv.id === 2; })[0];
check('第 2 关存在', !!it2, it2 && (it2.lv.name || 'id=2'));
check('这一关是四巧板，且已走另一解通路', it2 && mk(it2).altTiling === true);

const std2 = stdPose(it2);
/* 录屏里的摆法：绿块 C 到左边、蓝三角 B 到右边（角度也按实测坐标） */
const alt2 = std2.map(function (s) {
  const o = Object.assign({}, s);
  if (s.id === 'B') { o.x = 619.2; o.y = 586.7; o.angle = 270; o.flipped = false; }
  if (s.id === 'C') { o.x = 537.9; o.y = 554.2; o.angle = 0; o.flipped = false; }
  return o;
});
const rStd = mk(it2).judge(polys(it2, std2), { tryRotate: false });
const rAlt = mk(it2).judge(polys(it2, alt2), { tryRotate: false });
check('标准解仍然通过', rStd.ok === true);
check('绿/蓝互换（用户那一盘）现在必须通过', rAlt.ok === true,
  'diff=' + (rAlt.diff * 100).toFixed(2) + '% outAbs=' + (rAlt.outAbs * 100).toFixed(1) +
  '% tile=' + rAlt.tile.min.toFixed(2) + ' inBounds=' + rAlt.inBounds);
check('互换解不是靠放宽逐块归位蒙过的（homeMax 仍超 homeTol）',
  rAlt.homeMax > FREE.homeTol,
  'homeMax=' + rAlt.homeMax.toFixed(3) + ' homeTol=' + FREE.homeTol);
check('互换解走的是「另一解」通路',
  rAlt.inBounds === true && rAlt.tile.min >= FREE.tileMinFrac,
  'tile=' + rAlt.tile.min.toFixed(3));
check('互换解网格偏离为 0（角度都是量化值）', rAlt.gridDev < 0.001,
  rAlt.gridDev.toFixed(4) + '°');

/* 手摆鲁棒性 */
let p10 = 0, p15 = 0;
for (let k = 0; k < 40; k++) {
  if (mk(it2).judge(polys(it2, jitter(alt2, it2.UNIT, 0.10, 500 + k)), { tryRotate: false }).ok) p10++;
  if (mk(it2).judge(polys(it2, jitter(alt2, it2.UNIT, 0.15, 600 + k)), { tryRotate: false }).ok) p15++;
}
check('互换解 + 手摆 ±0.10u：40/40 通过（v0.100 只有 30/40）', p10 === 40, p10 + '/40');
/* ±0.15u 是理论压力值（两块板各自反向偏 0.15u = 缝 0.3u）。真机上板与板会吸附，
 * 角也量化到 45°，实际远小于这个量级；这里只要求「绝大多数能过」，不钉 100%。 */
check('互换解 + 手摆 ±0.15u（压力值）：≥ 80% 通过', p15 >= 32, p15 + '/40');

/* 同一关还存在的其它合法解（穷举得到），都要能过 */
const alts2 = [
  { B: { x: 619.2, y: 586.7, angle: 0, flipped: true }, C: { x: 537.9, y: 554.2, angle: 0, flipped: false } },
  { B: { x: 510.8, y: 543.3, angle: 90, flipped: false }, C: { x: 592.1, y: 575.8, angle: 180, flipped: false } },
  { B: { x: 619.2, y: 543.3, angle: 270, flipped: true }, C: { x: 537.9, y: 575.8, angle: 180, flipped: true } }
];
let altPass = 0;
alts2.forEach(function (m) {
  const p = std2.map(function (s) {
    if (!m[s.id]) return Object.assign({}, s);
    return Object.assign({}, s, m[s.id]);
  });
  if (mk(it2).judge(polys(it2, p), { tryRotate: false }).ok) altPass++;
});
check('同关另外 3 种合法铺法也全过', altPass === 3, altPass + '/3');

/* ================================================================
 * C. 不许因此放松：错拼仍然全拦
 * ================================================================ */
section('C. 错拼仍然一条不漏');
const ANGLES = [8, 10, 20, 45, 90, 180, 270];
['tangram4', 'tangram7'].forEach(function (setKey) {
  const list = ITEMS.filter(function (x) { return x.set === setKey; });
  let n = 0, blocked = 0, leaked = [];
  list.forEach(function (it) {
    const base = stdPose(it);
    base.forEach(function (st) {
      ANGLES.forEach(function (da) {
        const p = base.map(function (s) {
          if (s.id !== st.id) return Object.assign({}, s);
          return Object.assign({}, s, { angle: ((s.angle + da) % 360 + 360) % 360 });
        });
        n++;
        if (!mk(it).judge(polys(it, p), { tryRotate: false }).ok) blocked++;
        else if (leaked.length < 4) leaked.push(it.lv.id + ':' + st.id + '+' + da);
      });
    });
  });
  /* 七巧板一直有 8% 的既有放过率（与 v0.100 持平，见 exp_audit 对比），
   * 四巧板是本版新开通路的那一套，必须一条不漏。 */
  if (setKey === 'tangram4') {
    check('四巧板全 51 关 × 每块 × 7 个角度：全部拦下', blocked === n,
      blocked + '/' + n + (leaked.length ? ' 漏：' + leaked.join(' ') : ''));
  } else {
    check('七巧板错拼拦截率不低于既有水平（≥ 91%）', blocked / n >= 0.91,
      blocked + '/' + n + ' = ' + (blocked / n * 100).toFixed(1) + '%');
  }
});

/* 「拧几度再轻推」—— v0.94 那盘绿块，现在由网格闸拦。
 * 角度取 6°/8°/10°：2°~4° 的残差还在 shapeTol=0.12 以内（约 0.05~0.09），
 * 走主通路时本来就不拦 —— 属于既有灵敏度，且真机角度量化到 45°，拧 2° 出不来。 */
{
  const it6 = ITEMS.filter(function (x) { return x.set === 'tangram4' && x.lv.id === 6; })[0];
  const base6 = stdPose(it6);
  let n = 0, blocked = 0, leaked = [];
  [6, 8, 10].forEach(function (da) {
    [[0.05, 0], [0.10, 0], [0.15, 0], [0.15, -0.12], [0.2, 0]].forEach(function (d) {
      ['A', 'B', 'C', 'D'].forEach(function (id) {
        const p = base6.map(function (s) {
          if (s.id !== id) return Object.assign({}, s);
          return Object.assign({}, s, {
            angle: ((s.angle + da) % 360 + 360) % 360,
            x: s.x + d[0] * it6.UNIT, y: s.y + d[1] * it6.UNIT
          });
        });
        n++;
        if (!mk(it6).judge(polys(it6, p), { tryRotate: false }).ok) blocked++;
        else if (leaked.length < 4) leaked.push(id + '+' + da + '°/推' + d[0]);
      });
    });
  });
  check('第 6 关「拧 6~10° 再轻推 0.05~0.20u」全拦', blocked === n,
    blocked + '/' + n + (leaked.length ? ' 漏：' + leaked.join(' ') : ''));
}

/* 单块搬走 / 叠到邻块上 */
{
  let n = 0, blocked = 0;
  ITEMS.forEach(function (it) {
    const base = stdPose(it);
    base.forEach(function (st) {
      [[0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35], [0.5, 0.5]].forEach(function (d) {
        const p = base.map(function (s) {
          if (s.id !== st.id) return Object.assign({}, s);
          return Object.assign({}, s, { x: s.x + d[0] * it.UNIT, y: s.y + d[1] * it.UNIT });
        });
        n++;
        if (!mk(it).judge(polys(it, p), { tryRotate: false }).ok) blocked++;
      });
    });
  });
  check('单块偏 0.35~0.5u 的拦下率 ≥ 90%', blocked / n >= 0.90,
    blocked + '/' + n + ' = ' + (blocked / n * 100).toFixed(1) + '%');
}

/* ================================================================
 * D. 全库回归：拼对了必须过
 * ================================================================ */
section('D. 全库回归');
let stdOk = 0, jitOk = 0, jitN = 0;
ITEMS.forEach(function (it) {
  const base = stdPose(it);
  if (mk(it).judge(polys(it, base), { tryRotate: false }).ok) stdOk++;
  for (let k = 0; k < 6; k++) {
    jitN++;
    if (mk(it).judge(polys(it, jitter(base, it.UNIT, 0.10, 4000 + k + it.lv.id * 17)), { tryRotate: false }).ok) jitOk++;
  }
});
check(ITEMS.length + ' 关标准解全部通过', stdOk === ITEMS.length, stdOk + '/' + ITEMS.length);
check('全库 ±0.10u 手摆通过率 ≥ 99%', jitOk / jitN >= 0.99,
  jitOk + '/' + jitN + ' = ' + (jitOk / jitN * 100).toFixed(2) + '%');

/* ================================================================
 * E. 三端一致
 * ================================================================ */
section('E. 三端一致');
/* sync 会剥注释、做瘦身，产物与 js/ 源码本来就不是同一份文本；
 * 这里只要求两个包互相一致（同一次 sync 出来，字节必须相同）。 */
['js/judge.js', 'js/config.js', 'js/core.js'].forEach(function (rel) {
  const a = fs.readFileSync(path.join(ROOT, 'preview', rel), 'utf8');
  const b = fs.readFileSync(path.join(ROOT, 'miniprogram', rel), 'utf8');
  check(rel + ' 两包字节一致', a === b && a.length > 1000, a.length + ' 字节');
});

console.log('\n==== v0.101 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
