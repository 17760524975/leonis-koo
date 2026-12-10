/* v0.89 专项验收：判定补漏 + 切换不弹提示 + 字号收敛 + 清掉解释性小字
 * 用法：node tools/verify_v089.js
 *
 * 用户 12 月 2 日三条反馈：
 *   ① 换皮肤/底图后底部那行「底图：奶油漆面」之类的提示，全部删掉；
 *   ② 四巧板关卡「拼得明显不对也算通关」（附 10 秒录屏）；
 *   ③ 字体风格要统一，解释性的最小号文字都去掉。
 *
 * ②的根因不是阈值松，而是 v0.84 为「多解剪影」开的那条 inBounds 通路：
 * 只要每块都在剪影里就放行。把一块搬到邻块头上、自己的坑空着，并集确实有个洞，
 * 但 diff 用的是**带容差带**的对称差，3 格膨胀把小块的洞整条吃掉
 *（第 6 关实测：小三角偏 0.31u，裸对称差 5.4%，带容差后只剩 1.1%，照样过）。
 * 修法是按**目标块**逐块量洞（相对 + 绝对双阈值），见 judge.js holeTol / holeAbsTol。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CFG = require(path.join(ROOT, 'js/config.js'));
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { fail++; failures.push(name + (detail ? '  [' + detail + ']' : '')); console.log('  ✗ ' + name + (detail ? '  [' + detail + ']' : '')); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

const SETS = global.TANGRAM_SETS || global.SETS;
const FREE = CFG.FREE || {};
const LEVELS = [];
Object.keys(SETS).forEach(function (key) {
  const set = SETS[key], ds = set.dataset, UNIT = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * UNIT, v[1] * UNIT]; });
  });
  set.levels.forEach(function (lv) { LEVELS.push({ set: key, lv: lv, UNIT: UNIT, LOCAL: LOCAL }); });
});
function bandOf(it) {
  return FREE.bandU == null ? (FREE.bandCells || 2)
    : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
}
/* 与 core.js setupLevel 同一套注入 —— 参数从 config 读，测的就是线上口径 */
function mkJudge(it) {
  const polys = it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); });
  const fj = new J.FreeJudge();
  fj.pass = FREE.passDiff == null ? 0.03 : FREE.passDiff;
  fj.near = FREE.nearDiff == null ? 0.06 : FREE.nearDiff;
  fj.bandCells = bandOf(it);
  fj.rawCapDiff = FREE.rawCapDiff == null ? 0.25 : FREE.rawCapDiff;
  fj.homeTol = FREE.homeTol == null ? 0.40 : FREE.homeTol;
  fj.inTol = FREE.inTol == null ? 0.12 : FREE.inTol;
  fj.holeTol = FREE.holeTol == null ? 0.20 : FREE.holeTol;
  fj.holeAbsTol = FREE.holeAbsTol == null ? 0.018 : FREE.holeAbsTol;
  fj.unitPx = it.UNIT;            // v0.91：homeTol 按 1u 归一
  fj.setPieces(polys);
  return { fj: fj, polys: polys };
}
function shifted(it, idx, dx, dy) {
  return it.lv.solution.map(function (q, j) {
    return G.toWorld(it.LOCAL[q.id], j === idx
      ? { id: q.id, x: q.x + dx, y: q.y + dy, angle: q.angle, flipped: q.flipped }
      : q);
  });
}
const src = function (f) { return fs.readFileSync(path.join(ROOT, f), 'utf8'); };
const coreSrc = src('js/core.js');
const cfgSrc = src('js/config.js');
const judgeSrc = src('js/judge.js');

(async function main() {

  /* ================= A. 判定补漏 ================= */
  section('A1 配置里两个阈值都在，且没有退化成 1');
  check('FREE.holeTol = 0.20', FREE.holeTol === 0.20, String(FREE.holeTol));
  /* v0.101：0.018 → 0.015。v0.101 开通四巧板另一解通路后，「整块偏 0.35u」
   * 会被整幅质心对齐抵消掉一部分（0.35 → 0.204），从主通路漏过去；
   * 收紧这条绝对缺口把它们补回来（实测拦下率 89.9% → 91.3%，手摆误杀不变）。 */
  /* v0.102 又把它调到 0.021（题目卡白缝 + 手摆留白的折中），
   * 所以区间上限跟着放到 0.022 —— 本条守的是"别又回到 0.03 那种放水量级"。 */
  check('FREE.holeAbsTol 落在 0.012~0.022（v0.101 起 0.015，v0.102 起 0.021）',
    FREE.holeAbsTol >= 0.012 && FREE.holeAbsTol <= 0.022, String(FREE.holeAbsTol));
  check('core 里按 config 注入了这两个值',
    coreSrc.indexOf("FJ.holeTol = pick('holeTol'") >= 0 &&
    coreSrc.indexOf("FJ.holeAbsTol = pick('holeAbsTol'") >= 0);

  section('A2 用户录屏那一关（四巧板第 6 关）');
  const lv6 = LEVELS.filter(function (x) { return x.set === 'tangram4' && x.lv.id === 6; })[0];
  if (!lv6) { check('找到四巧板第 6 关', false); }
  else {
    const j6 = mkJudge(lv6);
    const r0 = j6.fj.judge(j6.polys);
    check('标准解仍然通过', r0.ok === true && r0.code === 'OK',
      'diff=' + (r0.diff * 100).toFixed(2) + '%');

    /* B 块 = 8.3% 的小三角。v0.88 之前把它沿 +y 推 40 世界单位（0.31u）照样判过：
     * diff 1.1%、home 0.40、越界 7% —— 三个指标都在线上，但画面上那一块明显凸在轮廓外。 */
    const bi = lv6.lv.solution.findIndex(function (s) { return s.id === 'B'; });
    const bad = j6.fj.judge(shifted(lv6, bi, 0, 40));
    check('小三角下移 0.31u 现在判不过', bad.ok === false,
      'diff=' + (bad.diff * 100).toFixed(2) + '% hole=' + (bad.pieceHole * 100).toFixed(1) + '%');
    check('失败理由点名到具体问题（不是「很接近」）',
      bad.code === 'PIECE_HOLE' || bad.code === 'PIECE_FAR', bad.code);
    check('失败文案有对应说法（PIECE_HOLE 分支）',
      coreSrc.indexOf("case 'PIECE_HOLE'") >= 0 &&
      coreSrc.indexOf('的位置还空着') >= 0);
    check('PIECE_HOLE 计入扣时（和别的真拼错一致）',
      /var hard = r\.code === 'PIECE_OUT' \|\| r\.code === 'PIECE_FAR' \|\| r\.code === 'PIECE_HOLE'/.test(coreSrc));

    const ok1 = j6.fj.judge(shifted(lv6, bi, 0, 12));
    check('小三角只偏 0.09u 仍算拼对（不误杀手抖）', ok1.ok === true,
      'hole=' + (ok1.pieceHole * 100).toFixed(1) + '%');
  }

  section('A3 103 关全量回归');
  let solOK = 0, handOK = 0, handN = 0;
  const caught = { 0.35: 0, 0.45: 0 }, caughtN = { 0.35: 0, 0.45: 0 };
  let seed = 20261202;
  function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
  LEVELS.forEach(function (it) {
    const jj = mkJudge(it);
    if (jj.fj.judge(jj.polys).ok) solOK++;
    /* 手摆 ±0.10u（纯位移）：每一关两次，取平均。
     * v0.94：把 ±4° 的随机旋转从「手摆」里摘出去了 —— 真机的角度是量化的
     *（点手柄/按钮 = 45°、环拖松手吸附 ringSnap = 45°），玩家摆不出 ±4°。
     * 留着它等于用一个现实中不存在的姿态给判定加约束，反倒把 shapeTol 顶住了
     * 不能收紧（用户 12/3 报的「绿块拧了几度也判过」就卡在这条余量上）。
     * 旋转那一族单独断言，见下面的「转 8° 必拦」。 */
    for (let t = 0; t < 2; t++) {
      const ps = it.lv.solution.map(function (st) {
        return G.toWorld(it.LOCAL[st.id], {
          id: st.id,
          x: st.x + (rnd() * 2 - 1) * 0.10 * it.UNIT,
          y: st.y + (rnd() * 2 - 1) * 0.10 * it.UNIT,
          angle: st.angle,
          flipped: st.flipped
        });
      });
      handN++;
      if (jj.fj.judge(ps).ok) handOK++;
    }
    /* 单块偏 0.35u / 0.45u：必须拦下 */
    [0.35, 0.45].forEach(function (amp) {
      it.lv.solution.forEach(function (st, i) {
        caughtN[amp]++;
        if (!jj.fj.judge(shifted(it, i, amp * it.UNIT, 0)).ok) caught[amp]++;
      });
    });
  });
  const solPct = solOK / LEVELS.length * 100;
  const handPct = handOK / handN * 100;
  const c35 = caught[0.35] / caughtN[0.35] * 100;
  const c45 = caught[0.45] / caughtN[0.45] * 100;
  check('103 关标准解 100% 通过', solPct >= 99.99, solPct.toFixed(1) + '%');
  check('手摆 ±0.10u（纯位移）通过率 100%', handPct >= 99.99, handPct.toFixed(1) + '%');
  /* v0.94：绿块只拧 8° 也必须拦下（原来 shapeTol 0.22 时 8° 会放过） */
  let spin8 = 0, spin8N = 0;
  LEVELS.forEach(function (it) {
    const jj2 = mkJudge(it);
    it.lv.solution.forEach(function (st, i) {
      const turned = G.toWorld(it.LOCAL[st.id], {
        x: st.x, y: st.y, angle: (st.angle || 0) + 8, flipped: st.flipped
      });
      const polys = it.lv.solution.map(function (q, k) {
        return k === i ? turned : G.toWorld(it.LOCAL[q.id], q);
      });
      spin8N++;
      if (!jj2.fj.judge(polys, { tryRotate: false }).ok) spin8++;
    });
  });
  check('单块只转 8° 也拦下（v0.94 收紧 shapeTol）', spin8 / spin8N >= 0.9,
    (100 * spin8 / spin8N).toFixed(1) + '%');
  /* v0.88 基线：0.35u 拦 14.4%、0.45u 拦 54.0% */
  check('单块偏 0.35u 拦下率 ≥ 35%（v0.88 是 14.4%）', c35 >= 35, c35.toFixed(1) + '%');
  check('单块偏 0.45u 拦下率 ≥ 70%（v0.88 是 54.0%）', c45 >= 70, c45.toFixed(1) + '%');

  /* ================= B. 切换不再弹提示 ================= */
  section('B 皮肤/底图切换不弹文字提示');
  ['applySkin', 'applyBgFx', 'applyPieceStyle', 'applyBoardBg', 'applySfxStyle'].forEach(function (fn) {
    const i = coreSrc.indexOf('function ' + fn + '(');
    let body = '';
    if (i >= 0) {
      const j = coreSrc.indexOf('\n    function ', i + 10);
      body = coreSrc.slice(i, j > 0 ? j : i + 900);
    }
    check(fn + ' 里没有 toast(', i >= 0 && body.indexOf('toast(') < 0);
  });
  check('不再有「皮肤：/背景：/板件：/底图：/音效：」这类拼接提示',
    !/toast\('(皮肤|背景|板件|底图|音效)：'/.test(coreSrc));
  check('切底图仍然给一声点击音（反馈不靠文字）',
    /env\.audio\.play\('sfx_tap'\);\s*\/\* v0\.89/.test(coreSrc) ||
    coreSrc.indexOf("env.audio.play('sfx_tap');") >= 0);

  /* ================= C. 字号收敛 ================= */
  section('C 字号');
  check('木牌标题默认 40', /size \|\| 40/.test(coreSrc));
  const plateCalls = coreSrc.match(/titlePlate\([^;]*?,\s*\d+\);/g) || [];
  const plateSizes = plateCalls.map(function (s) {
    const m = /,\s*(\d+)\);$/.exec(s.replace(/\s+/g, ' '));
    return m ? +m[1] : 0;
  }).filter(Boolean);
  check('所有 titlePlate 调用都传 40',
    plateSizes.length > 0 && plateSizes.every(function (v) { return v === 40; }),
    plateSizes.join('/'));
  /* 只扫真正的绘制/字号入口：text(..., N, COL/#) 与 drawButton 的 size: N */
  const sizeHits = [];
  ['15', '21', '23', '25'].forEach(function (v) {
    if (coreSrc.indexOf(', ' + v + ', COL') >= 0) sizeHits.push(+v);
    if (coreSrc.indexOf(', ' + v + ', state') >= 0) sizeHits.push(+v);
    if (coreSrc.indexOf(', ' + v + ", '") >= 0) sizeHits.push(+v);
    if (coreSrc.indexOf('size: ' + v + ',') >= 0) sizeHits.push(+v);
  });
  const banned = [15, 21, 23, 25].filter(function (v) { return sizeHits.indexOf(v) >= 0; });
  check('15 / 21 / 23 / 25 四个一次性字号已清掉', banned.length === 0,
    banned.length ? ('还在用: ' + banned.join('/')) : ('扫描 ' + sizeHits.length + ' 处'));

  /* ================= D. 解释性小字已删 ================= */
  section('D 解释性小字');
  const gone = [
    '只换拼图卡纸的材质，判定与关卡不变',
    '开启后可跨设备同步并与全服玩家比进度',
    '点工具栏的灯泡，可以看',
    '每日 0 点重新统计',
    '全服实时榜 · 数据来自云开发'
  ];
  gone.forEach(function (t) {
    check('已删：' + t, coreSrc.indexOf(t) < 0);
  });
  check('已删：启动页状态字不再上屏', coreSrc.indexOf('text(bt.label') < 0);
  check('保留功能性文案（价格 / 规则 / 状态）',
    coreSrc.indexOf('带价签的要花巧币解锁') >= 0 &&
    coreSrc.indexOf('通关一关即可上榜') >= 0 &&
    coreSrc.indexOf('邀请的好友需完成任意') >= 0);

  /* ================= E. 三端一致 ================= */
  section('E 三端产物');
  ['preview/js/core.js', 'miniprogram/js/core.js'].forEach(function (f) {
    const s = src(f);
    check(f + ' 含 holeTol 注入', s.indexOf("pick('holeTol'") >= 0);
    check(f + ' 含 PIECE_HOLE 文案', s.indexOf('的位置还空着') >= 0);
  });
  check('版本号 ≥ v0.89', /^v0\.(8[9]|[9-9]\d|\d{2,})$/.test(CFG.version), CFG.version);
  /* 产物是 strip 后的（删注释、折叠空白），不能整文比对；只核关键判据在不在 */
  ['preview/js/judge.js', 'miniprogram/js/judge.js'].forEach(function (f) {
    const s2 = src(f);
    check(f + ' 含 holeTol / holeAbsTol',
      s2.indexOf('holeAbsTol') >= 0 && s2.indexOf('this.holeTol') >= 0);
  });

  console.log('\n' + (fail ? '✗ 失败 ' + fail + ' 项：\n  ' + failures.join('\n  ') : '✓ 全部通过') +
    '\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
