/* v0.108 专项验收：用户 12/4 第四次反馈的四条
 *
 *   ① 四巧板最后一关（第 36 关 T 字型）拼好了不给过 —— 只认题库那一种拼法
 *   ② 排行榜里「自己的排名」没有奖牌图标（行内 + 底部常驻卡）
 *   ③ 四巧板第 6 关拼法和题目不对应也判过
 *   ④ 图纸没拼好就提示「只差最后一步」
 *
 * ①的根因与修法：
 *   第 36 关的合法拼法只有两种（tools/_alt36.js 对 96 个三角做精确覆盖穷举得到）：
 *   题库解，和它的**整盘镜像**。T 字型左右对称，镜像盘严丝合缝、四块互不重叠，
 *   但镜像后大梯形 A 质心只挪 0.067u、朝向却变了 → 被「原地转身」闸门
 *   （ownDist ≤ inPlaceTol 且 pieceShape > shapeTol）判死。
 *   单块转身与整盘镜像的干净区别是**几块朝向不对**：前者只有那一块，
 *   后者必然多块同时不符 → 新增 FREE.spinBadMax = 1 把两者分开。
 *
 * 用法：node tools/verify_v108.js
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
const cfgSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');
const odSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/openDataContext/index.js'), 'utf8');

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
function mk(it, over) {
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
  f.spinBadMax = FREE.spinBadMax;
  f.unitPx = it.UNIT;
  f.altMinPieces = FREE.altMinPieces;
  f.altTiling = it.DS.pieceOrder.length >= FREE.altMinPieces;
  if (over) Object.keys(over).forEach(function (k) { f[k] = over[k]; });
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

/* 第 36 关的另一种拼法（= 题库解的整盘镜像），由 tools/_alt36.js 穷举得到 */
const ALT36 = [
  { id: 'A', x: 504.33, y: 595.33, angle: 90, flipped: false },
  { id: 'B', x: 651.67, y: 326.67, angle: 270, flipped: false },
  { id: 'C', x: 375.42, y: 294.17, angle: 0, flipped: false },
  { id: 'D', x: 518.96, y: 332.08, angle: 180, flipped: true }
];

/* ================================================================
 * A. 配置与实现
 * ================================================================ */
section('A. 配置与实现');
check('版本号 ≥ v0.108', VC(CFG.version) >= VC('v0.108'), CFG.version);
check('新增 rawAltCap = 0.13（另一解通路的裸对称差上限）', FREE.rawAltCap === 0.13, String(FREE.rawAltCap));
check('tileMinFrac 0.95 → 0.92（第 36 关合法另一解实测 0.938）', FREE.tileMinFrac === 0.92, String(FREE.tileMinFrac));
check('inTolAltAbs 0.13 → 0.08（0.13 能装下第 6 关那张错拼）', FREE.inTolAltAbs === 0.08, String(FREE.inTolAltAbs));
check('inPlaceTol 0.12 → 0.08', FREE.inPlaceTol === 0.08, String(FREE.inPlaceTol));
check('新增 spinBadMax = 1（只有一块朝向不对才算原地转身）', FREE.spinBadMax === 1, String(FREE.spinBadMax));

check('judge 里算了 ownDist（按指派槽位，而不是最大重叠目标）', /res\.ownDist\[i\] = Math\.hypot/.test(judgeSrc));
check('judge 里算了 shapeBadN 并用它闸住原地转身',
  /res\.shapeBadN = shapeBadN/.test(judgeSrc) && /if \(shapeBadN <= spinBadMax\)/.test(judgeSrc));
check('inBounds 里仍是 inPlaceSpin < 0（闸门还在，只是判据变了）',
  /inPlaceSpin < 0[^;]*;/.test(judgeSrc));
check('core 注入了 rawAltCap 与 spinBadMax',
  /FJ\.rawAltCap = pick\('rawAltCap'/.test(coreSrc) &&
  /FJ\.spinBadMax = pick\('spinBadMax'/.test(coreSrc));

/* ================================================================
 * B. 第 36 关：另一种合法拼法必须过
 * ================================================================ */
section('B. 四巧板第 36 关（T 字型）· 另一种拼法');
const it36 = ITEMS.filter(function (x) { return x.set === 'tangram4' && x.lv.id === 36; })[0];
check('第 36 关存在，且是四巧板最后一关', !!it36 && it36.DS.pieceOrder.length === 4,
  it36 ? '板数 ' + it36.DS.pieceOrder.length : '');

/* 先自证这一盘在几何上是合法解：四块互不重叠、并集正好铺满轮廓 */
(function () {
  const ps = polys(it36, ALT36);
  const T = it36.lv.outline;
  let sum = 0, i, j;
  for (i = 0; i < ps.length; i++) sum += G.area(ps[i]);
  const ov = [];
  for (i = 0; i < ps.length; i++) for (j = i + 1; j < ps.length; j++) ov.push(G.overlapArea(ps[i], ps[j]));
  const maxOv = Math.max.apply(null, ov);
  const inside = ps.every(function (p) { return G.pieceInside(p, T, 2); });
  check('这一盘四块面积和 = 轮廓面积（铺满，不多不少）',
    Math.abs(sum - G.area(T)) < 1, (sum / G.area(T) * 100).toFixed(2) + '%');
  check('这一盘四块互不重叠', maxOv < G.area(T) * 0.002,
    'max overlap ' + maxOv.toFixed(2) + ' px²（轮廓' + G.area(T).toFixed(0) + ' px²）');
  check('这一盘四块都在轮廓内（整块包含）', inside);
  /* 与题库解的差异：至少两块不在题库朝向上 */
  const poseStd = stdPose(it36);
  let diffN = 0;
  ALT36.forEach(function (a) {
    const s = poseStd.filter(function (x) { return x.id === a.id; })[0];
    if (!s || s.angle !== a.angle || !!s.flipped !== !!a.flipped) diffN++;
  });
  check('与题库解不同（不是同一盘）', diffN >= 2, diffN + '/4 块朝向不同');
})();

(function () {
  const r = mk(it36).judge(polys(it36, ALT36));
  check('另一种拼法现在必须通过（v0.107 判「小三角 不在这里」）', r.ok === true,
    'ok=' + r.ok + ' code=' + r.code + ' raw=' + (r.rawDiff * 100).toFixed(2) + '%' +
    ' outAbs=' + ((r.outAbs || 0) * 100).toFixed(1) + '%');
  check('它走的是「另一解」通路（不是靠逐块归位蒙过）', r.inBounds === true,
    'homeMax=' + (r.homeMax == null ? '-' : r.homeMax.toFixed(3)));
  check('判定看出的「朝向不对的块数」> spinBadMax（正是这一条区分整盘镜像）',
    r.shapeBadN > FREE.spinBadMax, 'shapeBadN=' + r.shapeBadN + ' / spinBadMax=' + FREE.spinBadMax);
  /* 反过来验：把 spinBadMax 调到 0（= 单块也不许转身）不该影响这一盘，
   * 而把它调回「整盘都算转身」的极端（9）就会复现旧 bug —— 证明修改点确实在这里 */
  const r9 = mk(it36, { spinBadMax: 9 }).judge(polys(it36, ALT36));
  check('把 spinBadMax 调大（= 旧口径）会退回判错 —— 复现了用户那条 bug', r9.ok === false,
    'ok=' + r9.ok + ' code=' + r9.code + ' spin=' + r9.inPlaceSpin);
})();

(function () {
  let pass = 0;
  for (let s = 1; s <= 6; s++) {
    const r = mk(it36).judge(polys(it36, jitter(ALT36, it36.UNIT, 0.10, s * 131)));
    if (r.ok) pass++;
  }
  check('另一解 + 手摆 ±0.10u：6/6 通过', pass === 6, pass + '/6');
  const std = mk(it36).judge(polys(it36, stdPose(it36)));
  check('题库标准解仍然通过', std.ok === true, 'code=' + std.code);
})();

/* ================================================================
 * C. 「原地转身」一族仍然一条不漏
 * ================================================================ */
section('C. 原地转身仍然全拦（不能被 B 的放宽带回去）');
(function () {
  let n = 0, passed = 0, minRaw = 9;
  ITEMS.forEach(function (it) {
    const base = stdPose(it);
    base.forEach(function (st) {
      const p0 = polys(it, [st])[0], a0 = G.area(p0);
      [90, 180, 270].forEach(function (d) {
        const q = Object.assign({}, st, { angle: (st.angle + d) % 360 });
        /* 转了跟没转一样（正方形/对称块）不算错法，跳过 */
        if (G.overlapArea(p0, polys(it, [q])[0]) > a0 - 1) return;
        const pose = base.map(function (o) { return o.id === st.id ? q : o; });
        const r = mk(it).judge(polys(it, pose));
        n++;
        if (r.ok) { passed++; if (passed <= 3) console.log('    !! 仍判过 ' + it.set + '#' + it.lv.id + ' ' + st.id + ' ' + d + '°'); }
        if (r.rawDiff < minRaw) minRaw = r.rawDiff;
      });
    });
  });
  check('全库逐块原地转 90/180/270° 一条不漏', passed === 0, passed + '/' + n + ' 漏网（裸差下界 ' + (minRaw * 100).toFixed(1) + '%）');
})();

/* ================================================================
 * D. 第 6 关那一族错拼仍然拦
 * ================================================================ */
section('D. 拼歪了 / 拼错了仍然拦');
(function () {
  /* 合法另一解里把一块外推 0.25u：整幅越界必然超 0.08 → 拦 */
  const bad = ALT36.map(function (st) {
    return st.id === 'B' ? Object.assign({}, st, { x: st.x + 0.25 * it36.UNIT }) : st;
  });
  const r = mk(it36).judge(polys(it36, bad));
  check('另一解里把一块外推 0.25u → 拦下', r.ok === false,
    'code=' + r.code + ' outAbs=' + ((r.outAbs || 0) * 100).toFixed(1) + '%');
  /* 整盘镜像再整体转 90°：镜像仍然是另一幅图 → 必须拦。
   * v0.110：**纯旋转不再拦**（用户 12/5 图一：七巧板第 5 关长方形整幅转 45° 判死）。
   * 板件角度量化到 45°，整幅旋转是同一个解，所以这里改成验「镜像照拦、旋转放行」。
   * 注意 ALT36 本身就是题库解的整盘镜像，再转 90° 仍是镜像 → 仍要拦。 */
  const rot = ALT36.map(function (st) {
    const c = [500, 500], a = 90 * Math.PI / 180;
    const dx = st.x - c[0], dy = st.y - c[1];
    return Object.assign({}, st, {
      x: c[0] + dx * Math.cos(a) - dy * Math.sin(a),
      y: c[1] + dx * Math.sin(a) + dy * Math.cos(a),
      angle: (st.angle + 90) % 360
    });
  });
  const r2 = mk(it36).judge(polys(it36, rot));
  /* v0.110：这一盘本来就被 v0.108 认定为「合法另一解」（T 左右对称 → 整盘镜像
   * 也严丝合缝），再把一个合法解整体转 90° 仍是同一副图，所以现在**该判过**。
   * 拦「错拼」的活儿交给下一条：块级错误不许被整幅旋转洗白。 */
  check('整盘镜像再转 90° → 也判过（合法解旋转仍是同一个解）', r2.ok === true,
    'code=' + r2.code + ' rot=' + r2.rot);

  /* 旋转不能洗白块级错误：标准解里把一块推 0.45u，再整幅转 45° → 仍要拦 */
  const bad2 = stdPose(it36).map(function (st, i) {
    return i === 0 ? Object.assign({}, st, { x: st.x + 0.45 * it36.UNIT }) : st;
  }).map(function (st) {
    const a = 45 * Math.PI / 180, c = [500, 500];
    const dx = st.x - c[0], dy = st.y - c[1];
    return Object.assign({}, st, {
      x: c[0] + dx * Math.cos(a) - dy * Math.sin(a),
      y: c[1] + dx * Math.sin(a) + dy * Math.cos(a),
      angle: (st.angle + 45) % 360
    });
  });
  const r3 = mk(it36).judge(polys(it36, bad2));
  check('一块偏 0.45u 再整幅转 45° → 仍拦（旋转不洗白块级错误）', r3.ok === false,
    'code=' + r3.code + ' rot=' + r3.rot);
  /* 题库解整盘转 45/90/135 → 必须判过（v0.110 的核心改动） */
  [45, 90, 135, 180].forEach(function (d) {
    const rp = stdPose(it36).map(function (st) {
      const a = d * Math.PI / 180, c = [500, 500];
      const dx = st.x - c[0], dy = st.y - c[1];
      return Object.assign({}, st, {
        x: c[0] + dx * Math.cos(a) - dy * Math.sin(a),
        y: c[1] + dx * Math.sin(a) + dy * Math.cos(a),
        angle: (st.angle + d) % 360
      });
    });
    const rr = mk(it36).judge(polys(it36, rp));
    check('标准解整盘转 ' + d + '° → 判过（同一副图，只是转了）', rr.ok === true,
      'code=' + rr.code + ' rot=' + rr.rot);
  });
})();

/* ================================================================
 * E. 排行榜：自己进前三也要奖牌
 * ================================================================ */
section('E. 排行榜自己的名次也用奖牌');
const coreNoCmt = coreSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
check('主域 rankRow：前三名不再因高亮退回数字',
  /if \(idx < 3\) \{\s*\n\s*var mi = env\.images && env\.images\['ic_medal'/.test(coreNoCmt) &&
  !/idx < 3 && !highlight/.test(coreNoCmt));
check('主域常驻卡 renderMyRankCard：名次 1~3 画奖牌，其余仍是圆盘数字',
  /var medal = \(rk >= 1 && rk <= 3\) \? \(env\.images && env\.images\['ic_medal' \+ rk\]\) : null/.test(coreSrc) &&
  /if \(medal\) \{/.test(coreSrc));
check('开放数据域好友榜：i < 3 就画奖牌（与主域同步）',
  /if \(i < 3\) \{\s*\n\s*var mi = ART\['ic_medal'/.test(odSrc.replace(/\/\*[\s\S]*?\*\//g, '')) &&
  !/i < 3 && !hl/.test(odSrc.replace(/\/\*[\s\S]*?\*\//g, '')));
check('三处用的是同一组素材名 ic_medal1/2/3',
  /'ic_medal' \+ \(idx \+ 1\)/.test(coreSrc) && /'ic_medal1', 'ic_medal2', 'ic_medal3'/.test(odSrc));

/* ================================================================
 * F. 「只差最后一步」整条取消
 * ================================================================ */
section('F. 「只差最后一步」提示整条取消');
check('core 里不再引用 lastStepTip（文案彻底不出现）', !/lastStepTip/.test(coreSrc));
check('autoJudge 的「还有板在散放区」分支保持静默', /if \(isLastStep\(r\)\) state\.homeRun = true;\s*\n\s*return;/.test(coreSrc));
check('失败分支只报真实原因（failText → flashMsg，空文案静默）',
  /var failWord = failText\(r\);\s*\n\s*if \(failWord\) flashMsg\(failWord \+/.test(coreSrc));
check('isLastStep 仍保留（存档/统计还读），但只置状态不出文案',
  /function isLastStep\(r\)/.test(coreSrc) &&
  (coreSrc.match(/isLastStep\(r\)/g) || []).length >= 3);
check('config 里 lastStepTip 注明「不再展示」', /lastStepTip/.test(cfgSrc) && /不再/.test(cfgSrc.split('lastStepTip')[0].slice(-400)));

/* ================================================================
 * G. 结算成品图不再被描边/投影切碎
 * ================================================================ */
section('G. 结算成品图（drawSolved）');
check('去掉逐块 10px 投影', !/shadow\(10, 3/.test(coreSrc));
check('描边从 2.5px 白线改成 1px 深色细边',
  /ctx\.lineWidth = 1;\s*\n\s*ctx\.strokeStyle = pc\.stroke \|\| 'rgba\(80,52,24,0\.28\)'/.test(coreSrc));

/* ================================================================
 * H. 三端一致
 * ================================================================ */
section('H. 三端一致');
(function () {
  let bad = [];
  ['js/judge.js', 'js/config.js', 'js/core.js'].forEach(function (rel) {
    const a = fs.readFileSync(path.join(ROOT, 'preview', rel), 'utf8');
    const b = fs.readFileSync(path.join(ROOT, 'miniprogram', rel), 'utf8');
    if (a !== b) bad.push(rel + ' ' + a.length + ' vs ' + b.length);
  });
  check('两包产物字节一致（preview ↔ miniprogram）', bad.length === 0, bad.join(' '));
  check('preview/js/judge.js 也带 spinBadMax', /spinBadMax/.test(fs.readFileSync(path.join(ROOT, 'preview/js/judge.js'), 'utf8')));
})();

console.log('\n==== v0.108 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
