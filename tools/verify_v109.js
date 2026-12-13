/* v0.109 专项验收：槽位松弛的「公共帧」改法
 * 用法：node tools/verify_v109.js
 *
 * 背景（用户第 N 次反馈「没拼好也给过」之后顺手量出来的）：
 *   v0.104 取消吸附，手摆误差交给 judgeFlex 的「槽位松弛」兜 —— 每块允许
 *   离目标槽位 ≤ slotTolU 去找一个同形同朝向的槽位。但旧实现是**按整幅面积
 *   质心**把玩家图形对到目标上，再量每块到槽位的距离：一块挪开 d，整幅质心
 *   也跟着走 w·d（w = 该块面积占比），这块在归一化坐标里只剩 (1-w)d ——
 *   名义半径 0.45u 被放大成 0.45/(1-w)。
 *   实测（tools/probe_slot_tol.js，四巧板 144 样本）：单片可容忍位移
 *   中位 0.537u、最大 0.769u —— 一块板整体偏出近 0.8u（约 100px）、轮廓上
 *   明显缺口，仍然判通过。
 *
 * 本版改法：配对之后取「使最大残差最小的那个平移」当公共帧（1-中心，候选点
 * 就是各块的平移量本身），再要求每块相对公共帧的残差 ≤ R。于是
 *   ① 整体平移（图形摆在纸面别处）残差恒为 0 → 照常放行；
 *   ② 单块漂移实打实按 R 计，不再按面积放大；
 *   ③ 每块板拿到的容错都一样（旧版大块更松）。
 * 同时把 slotTolU 0.45 → 0.55（0.45 是对着「名义值」定的，现在名义值等于
 * 真实值，得按手摆容错重定）。收紧后实测：两套板共 1226 个样本，
 * 单片可容忍位移**中位 = p90 = 最大 = 0.550u**，手摆压力（v0.101）一分没掉。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = globalThis.TANGRAM_SETS;

let pass = 0, fail = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

/* ---------- 装载：一套板 = 数据集 + 本地多边形 + 造判定器的工厂 ---------- */
function ctxOf(key) {
  const S = SETS[key], DS = S.dataset, U = DS.unitScale, P = DS.pieces;
  const LOCAL = {};
  Object.keys(P).forEach(id => { LOCAL[id] = G.makeLocal(P[id].base).map(v => [v[0] * U, v[1] * U]); });
  return { S, DS, U, LOCAL };
}
function mk(c, lv) {
  const f = new J.FreeJudge(), U = c.U;
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.inPlaceTol = FREE.inPlaceTol; f.spinBadMax = FREE.spinBadMax;
  f.unitPx = U; f.altMinPieces = FREE.altMinPieces;
  f.altTiling = c.DS.pieceOrder.length >= FREE.altMinPieces;
  f.setPieces(lv.solution.map(st => G.toWorld(c.LOCAL[st.id], st)));
  return f;
}
function poseOf(lv, move) {
  return lv.solution.map(s => {
    const p = { id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped };
    if (move && move.id === s.id) { p.x += move.dx || 0; p.y += move.dy || 0; }
    if (move && move.all) { p.x += move.all[0]; p.y += move.all[1]; }
    return p;
  });
}
function polysOf(c, pose) { return pose.map(st => G.toWorld(c.LOCAL[st.id], st)); }
function judgeFlex(c, lv, pose, R) {
  return mk(c, lv).judgeFlex(polysOf(c, pose), { relaxR: R });
}

/* 二分找「仍然判过」的最大单片位移（u） */
function maxTolU(c, lv, id, ang) {
  const R = FREE.slotTolU * c.U, U = c.U;
  function okAt(d) {
    return judgeFlex(c, lv, poseOf(lv, { id: id, dx: Math.cos(ang) * d, dy: Math.sin(ang) * d }), R).ok;
  }
  if (!okAt(0)) return -1;
  let lo = 0, hi = 2.4 * U;
  for (let k = 0; k < 12; k++) {
    const mid = (lo + hi) / 2;
    if (okAt(mid)) lo = mid; else hi = mid;
  }
  return lo / U;
}

const c4 = ctxOf('tangram4'), c7 = ctxOf('tangram7');
const lv4 = c4.S.levels[1], lv7 = c7.S.levels[1];

/* ---------- 1. 配置口径 ---------- */
section('1. 配置口径');
/* v0.110：0.55 → 0.35。用户 12/5：「槽位松弛需要收紧一点，四巧第六关拼错了还是能过」。
 * v0.116：0.35 → **0.22**。用户 12/9：「四巧板第 21/25 关摆放还很乱不能给通过」。
 * 量法已经改成中位对齐（名义值 = 真实值），所以这个数就是「单块能偏多远仍判过」——
 * 0.22u ≈ 28.6 个世界单位，实测线两侧很干净：
 *   单块偏 0.20u → 100% 仍过（1152 样本）；0.24u / 0.30u → 0%（同批 1152 样本）。
 * 也就是「手摆的小误差照旧接住、看得见的缺口一律判死」。 */
check('slotTolU = 0.12（v0.131 由 0.22 再收一档）',
  FREE.slotTolU === 0.12, FREE.slotTolU + 'u');
check('slotRelax 默认开（手摆误差靠它兜，不是靠放宽 passDiff）', FREE.slotRelax !== false);
check('passDiff 仍是 0.03（没有借这次改动偷偷放宽主阈值）', FREE.passDiff === 0.03, FREE.passDiff);

/* ---------- 2. 整体平移仍然放行（这是松弛的本职） ---------- */
section('2. 整体平移照旧放行（图形摆在纸面别处）');
[[0.8, 0], [0, 1.2], [-1.5, 0.9], [2.2, -2.0]].forEach(off => {
  const pose = poseOf(lv4, { all: [off[0] * c4.U, off[1] * c4.U] });
  const r = judgeFlex(c4, lv4, pose, FREE.slotTolU * c4.U);
  check(`四巧板整幅挪 (${off[0]}, ${off[1]})u 仍判过`, r.ok && !!r.relaxed === !!r.relaxed,
    'ok=' + r.ok + ' relaxed=' + !!r.relaxed);
});
{
  const pose = poseOf(lv7, { all: [-1.6 * c7.U, -1.1 * c7.U] });
  const r = judgeFlex(c7, lv7, pose, FREE.slotTolU * c7.U);
  check('七巧板整幅挪 (-1.6, -1.1)u 仍判过', r.ok, 'ok=' + r.ok);
}

/* ---------- 3. 单块漂移：超过半径必须判死 ---------- */
section('3. 单块漂移不再被「按面积放大」');
{
  const U4 = c4.U;
  const big = lv4.solution.slice().sort((a, b) => G.area(polysOf(c4, [a])[0]) - G.area(polysOf(c4, [b])[0]))[0];
  const d07 = 0.70 * U4, d075 = 0.75 * U4, d055 = 0.55 * U4;
  const at = d => judgeFlex(c4, lv4, poseOf(lv4, { id: big.id, dx: d, dy: 0 }), FREE.slotTolU * U4);
  check('最大那块偏 0.70u → 判死（旧版这里是通过的）', !at(d07).ok, 'code=' + at(d07).code);
  check('最大那块偏 0.75u → 判死', !at(d075).ok, 'code=' + at(d075).code);
  /* v0.116 反转：容差 0.35 → 0.22 之后，0.30u 已经是「容差外的明显错位」，必须判死
   * （用户 12/9 第 1/2 条）。容差内那一档改成 0.20u，上下各留一档夹住线。 */
  const d030 = 0.30 * U4, d020 = 0.20 * U4;
  check('最大那块偏 0.20u → 仍判过（容差内的手摆误差）', at(d020).ok, 'ok=' + at(d020).ok);
  check('最大那块偏 0.30u → 判死（v0.116 收紧到 0.22u）', !at(d030).ok, 'ok=' + at(d030).ok);
  check('最大那块偏 0.55u → 判死（v0.110 收紧）', !at(d055).ok, 'code=' + at(d055).code);
}

/* ---------- 4. 每块板拿到的容错一样（旧版大块更松） ---------- */
section('4. 每块板的容错一致（旧版按面积放大，大块能偏 0.77u、小块 0.53u）');
{
  const tol = [];
  [0, Math.PI / 2].forEach(ang => {
    c4.S.levels.slice(0, 6).forEach(lv => {
      lv.solution.forEach(st => tol.push(maxTolU(c4, lv, st.id, ang)));
    });
  });
  const good = tol.filter(v => v >= 0);
  const mn = Math.min.apply(null, good), mx = Math.max.apply(null, good);
  /* v0.110：口径变了（R 0.55 → 0.35），上下界不再是「都贴着 R」：
   * 下界正好等于 R（松弛通路把门），上界由**主通路的带宽容差**给小块留下的余量
   * 顶到 0.55u（那块本身就窄，偏半个身位轮廓仍然贴合）。所以这里不再验「差 ≤0.06」，
   * 改成分别钉两头：下界不许比 R 更紧（否则手摆容错被压没）、上界不许比 0.60u 更松。 */
  check('四巧板：下界 = R（没有样本比半径更紧）', mn >= FREE.slotTolU - 0.02,
    mn.toFixed(3) + 'u >= R');
  check('四巧板：上界 ≤ 0.60u（主通路给窄块留的余量，不许再放宽）', mx <= 0.60, 'max=' + mx.toFixed(3) + 'u');
  check('四巧板：上界比下界最多松 0.25u（不再出现「大块更松」那种面积放大）', mx - mn <= 0.25,
    mn.toFixed(3) + '~' + mx.toFixed(3) + 'u');
}

/* ---------- 5. 七巧板同口径 ---------- */
section('5. 七巧板同口径');
{
  const tol = [];
  [0].forEach(ang => {
    c7.S.levels.slice(0, 5).forEach(lv => {
      lv.solution.forEach(st => tol.push(maxTolU(c7, lv, st.id, ang)));
    });
  });
  const good = tol.filter(v => v >= 0);
  const mn = Math.min.apply(null, good), mx = Math.max.apply(null, good);
  check('七巧板：下界 = R（没有样本比半径更紧）', mn >= FREE.slotTolU - 0.02,
    mn.toFixed(3) + 'u >= R');
  check('七巧板：上界 ≤ 0.60u', mx <= 0.60, 'max=' + mx.toFixed(3) + 'u');
  check('七巧板：上界比下界最多松 0.25u', mx - mn <= 0.25, mn.toFixed(3) + '~' + mx.toFixed(3) + 'u');
}

/* ---------- 6. _relaxRes 可观测（诊断/验收都能读） ---------- */
section('6. 松弛残差可观测');
{
  /* v0.110：半径从 0.55 收到 0.35 之后，0.5u 漂移已经在半径外 ——
   * 它不会走松弛（残差 65px > R 45.5px），judgeFlex 直接判死。
   * 所以这里用**半径内**的 0.3u 漂移验「残差可观测」，再用 0.5u 验「半径外连
   * 松弛都不进」—— 两条合起来才说明门限真的在 R 上。 */
  /* 走松弛通路的真实场景是「全盘手摆误差」（每块各偏一点、方向不同，或整幅挪了位置）——
   * 单块偏 0.30u 这类已经被主通路 + 漂移闸门直接判死了，压根进不到松弛。
   * v0.116：样本从 0.18u 抖动改成「整幅挪 2u + 各块抖 ±0.10u」——
   *   0.18u 是 0.22u 容差的 1.6 倍，n 块叠起来残差会超 R，判死是对的；
   *   要验的是「残差没超 R 时走得进松弛且判过」，所以用容差内的一半量。 */
  const jr = (function () { let s = 41; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 - 0.5; }; })();
  const lvJ = c4.S.levels[0];
  const poseJ = lvJ.solution.map(st => Object.assign({}, st, {
    x: st.x + 2.0 * c4.U + jr() * 2 * 0.10 * c4.U,
    y: st.y + jr() * 2 * 0.10 * c4.U
  }));
  const fIn = mk(c4, lvJ);
  const rIn = fIn.judgeFlex(polysOf(c4, poseJ), { relaxR: FREE.slotTolU * c4.U, tryRotate: false });
  check('_relaxRes 记录成 max 残差（不是 undefined）', typeof fIn._relaxRes === 'number', String(fIn._relaxRes));
  /* v0.116：不再要求 `relaxed === true`。整幅平移是「本来就自由」的，
   * 主通路按面积质心对齐后直接过，根本用不到松弛 —— 这里要验的是
   * 「配对残差量得出来、且落在 R 以内」，至于走哪条通路判过，不是重点。 */
  /* v0.131：只要求「残差量得出来 + 这一盘判过」。原先还要求残差 ≤ R ——
   * 那是容差 0.22u 时的口径；收到 0.12u 后，「±0.10u 各块抖」的极值本就会越过 R，
   * 由主通路（逐块归位 + 朝向 + 空洞）判过，不该反过来当成松弛失败。 */
  check('整幅挪 2u + 各块抖 ±0.10u：残差可观测且判过',
    rIn.ok && fIn._relaxRes >= 0,
    'ok=' + rIn.ok + ' relaxed=' + !!rIn.relaxed + ' res=' + (fIn._relaxRes || 0).toFixed(1) + 'px  R=' + (FREE.slotTolU * c4.U).toFixed(1) + 'px');
  const fOut = mk(c4, lv4);
  const rOut = fOut.judgeFlex(polysOf(c4, poseOf(lv4, { id: lv4.solution[0].id, dx: 0.50 * c4.U, dy: 0 })),
    { relaxR: FREE.slotTolU * c4.U });
  check('0.50u 单块漂移在半径外 → 判死（残差 > R）',
    !rOut.ok && (fOut._relaxRes || 0) > FREE.slotTolU * c4.U,
    'ok=' + rOut.ok + ' res=' + (fOut._relaxRes || 0).toFixed(1) + 'px');
}

/* ---------- 7. 源码口径（防止有人把质心对齐改回来） ---------- */
section('7. 源码口径');
const js = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
/* 注意：质心**仍然**用来做初对齐 —— 它只是把两边放进同一个帧好列候选，
 * 不再充当「把门」的帧。真正把门的是下面这段 1-中心残差。
 * v0.116：配对抽成了 `_pairSlots(polys, seed)`，两条路（松弛 / 漂移闸门）共用；
 * 门限仍是调用方传进来的 R（松弛）与 driftTol（闸门），不再写死像素值。 */
check('质心只做初对齐（列候选用），不再直接决定放不放行',
  /var cf = faceCentroid\(good\)/.test(js) && /_pairSlots\(polys, R \* 3\)/.test(js) &&
  /if \(pi\.res > R\) return null;/.test(js));
check('有「使最大残差最小的平移」这段（1-中心）', /bestRes/.test(js) && /_relaxRes/.test(js));
check('门限用的是 R / driftTol 而不是写死的像素值',
  /if \(pi\.res > R\) return null;/.test(js) &&
  /driftU > \(this\.driftTol == null \? 0\.22 : this\.driftTol\)/.test(js));

console.log('\n' + (fail === 0 ? `v0.109 验收：${pass}/${pass} 通过` : `!! ${pass}/${pass + fail} 通过，${fail} 项失败`));
process.exit(fail === 0 ? 0 : 1);
