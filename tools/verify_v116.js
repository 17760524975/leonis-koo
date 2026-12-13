/* v0.116 专项验收：四巧板「摆得很乱也给过」+ 两首 BGM 的循环与起播
 * 用法：node tools/verify_v116.js
 *
 * 用户 12/9 四条：
 *   1. 四巧板第 21 关 摆放还很乱不能给通过
 *   2. 四巧板第 25 关 摆放也还没好 不能给通过
 *   3. 主页音乐和关卡音乐都需要保留原音乐时长，只需要把头尾衔接好就行
 *   4. 进入关卡从新开始播；退出关卡回主页/列表页，主页音乐也从新开始播（不接着上次）
 *
 * ①②的根因（不是猜的，用盘面位姿反解 + 逐闸门复算，见 tools/diag_mess.js）：
 *   判定把整盘按**面积质心**对到目标上，一块挪开 d 会让质心跟着走 w·d，
 *   于是这块在归一化坐标里只剩 (1-w)·d。两盘坏盘都是「几块一起朝同一方向散开」，
 *   质心跟着走、每块的量出来的距离被摊薄，主通路 homeTol 0.25 刚好放行；
 *   而「槽位松弛」那条路量的是**残差最小**的公共帧，散开的直径被折半（0.32/0.26u），
 *   0.35u 的半径也放行。于是轮廓断成两截的画面照样判过（松弛前 raw 15~17%）。
 *
 * 本版：① slotTolU 0.35 → 0.22；② 新增「单块漂移闸门」（judge.js drift 那段），
 *   配对成功且残差 > 0.22u 就判否 —— 主通路与松弛路共用同一个数，不再互相打架。
 */
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { createRequire } = require('module');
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

/* ---------- 与 core.js setupLevel 同口径造判定器 ---------- */
function ctxOf(k) {
  const S = SETS[k], DS = S.dataset, U = DS.unitScale, P = DS.pieces;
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
  f.driftTol = FREE.slotTolU;                    // v0.116：与松弛同一个半径
  f.altTiling = c.DS.pieceOrder.length >= FREE.altMinPieces;
  f.setPieces(lv.solution.map(st => G.toWorld(c.LOCAL[st.id], st)));
  return f;
}
function polysOf(c, pose) {
  return pose.map(st => G.toWorld(c.LOCAL[st.id], { x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped }));
}
function basePose(lv) {
  return lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle || 0, flipped: !!s.flipped }));
}
function rnd(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const c4 = ctxOf('tangram4');

/* ===================================================================== */
section('1. 用户截图那两盘（位姿是从截图上反解出来的，不是随便造的）');
/* 第 21 关：四块各偏 0.20 / 0.35 / 0.63 / 0.47u，整盘朝左下散开 */
const BAD21 = 'A:524.9:444.4:135:0;D:549.3:604.6:135:0;C:718.0:411.3:315:0;B:579.9:474.9:135:0';
/* 第 25 关：0.65 / 0.45 / 0.44 / 0.37u */
const BAD25 = 'A:561.7:575.5:45:0;D:387.6:536.3:135:1;C:511.7:649.3:45:1;B:383.2:652.9:135:0';
function parsePose(spec) {
  return spec.split(';').map(s => {
    const f = s.split(':');
    return { id: f[0], x: +f[1], y: +f[2], angle: +f[3], flipped: f[4] === '1' };
  });
}
[[21, BAD21], [25, BAD25]].forEach(([id, spec]) => {
  const lv = c4.S.levels.find(l => l.id === id);
  const r = mk(c4, lv).judgeFlex(polysOf(c4, parsePose(spec)), { relaxR: FREE.slotTolU * c4.U, tryRotate: false });
  check('四巧板第 ' + id + ' 关「摆得很乱」→ 判否', !r.ok,
    'ok=' + r.ok + ' code=' + r.code + ' drift=' + (r.drift == null ? '-' : r.drift.toFixed(3)) +
    ' diff=' + (r.diff * 100).toFixed(1) + '%');
  const st = mk(c4, lv).judgeFlex(polysOf(c4, basePose(lv)), { relaxR: FREE.slotTolU * c4.U, tryRotate: false });
  check('四巧板第 ' + id + ' 关标准解 → 仍判过', st.ok && !st.relaxed,
    'ok=' + st.ok + ' diff=' + (st.diff * 100).toFixed(2) + '%');
});

section('2. 判定口径：漂移闸门存在，且只用同一个半径');
const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
/* v0.131：0.22 → 0.12（用户 12/13 三条「小三角位置不对也判过」）。
 * 依据见 config.FREE.slotTolU 的注释与 tools/sweep_judge.js / sim_drop.js。 */
check('slotTolU = 0.12u（v0.131 由 0.22 再收一档）', FREE.slotTolU === 0.12, String(FREE.slotTolU));
check('judge 里有单块漂移闸门（_driftU + driftOk）',
  /_driftU/.test(judgeSrc) && /res\.driftOk/.test(judgeSrc));
check('core 把 driftTol 接成 FREE.slotTolU（两条路一个数）',
  /FJ\.driftTol\s*=\s*pick\('slotTolU'/.test(coreSrc));
check('松弛的兜底半径没比配置更松', !/relaxR == null \? 58\.5/.test(judgeSrc));
check('passDiff 仍是 0.03（没有借这次改动放宽主阈值）', FREE.passDiff === 0.03, String(FREE.passDiff));

section('3. 「几块一起挪」这一族：容差以内不误伤、容差以外一律判死');
{
  /* v0.116 的容差线就是 slotTolU = 0.22u（漂移闸门与松弛共用一个数）。
   * 所以这里不能写「0.22u 必须判否」—— 0.22u 正好踩线上，浮点一高一低都会越界，
   * 那一档天生是模糊的（实测 0.22u 判过 91%，轴方向 75~88%、斜方向 100%）。
   * 要验的是线两侧各走够远：
   *   ≤0.20u 是玩家手摆级误差 → 必须放过（历史最高优先级反馈是「拼好了不给过」）
   *   ≥0.24u 是肉眼可见的错位 → 必须判死（用户 12/9 的第 1/2 条）
   * 实测边界落得很干净：0.20u 100%，0.24u 起 0%（旧版 0.35u 半径时 0.30u 还是 100%）。 */
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
  const stat = { 0.10: [0, 0], 0.14: [0, 0], 0.20: [0, 0], 0.30: [0, 0] };
  c4.S.levels.forEach(lv => {
    const base = basePose(lv);
    [0.10, 0.14, 0.20, 0.30].forEach(d => {
      base.forEach((st, idx) => {
        DIRS.forEach(v => {
          const pose = base.map((o, k) => k === idx
            ? Object.assign({}, o, { x: o.x + v[0] * d * c4.U, y: o.y + v[1] * d * c4.U }) : o);
          const r = mk(c4, lv).judgeFlex(polysOf(c4, pose), { relaxR: FREE.slotTolU * c4.U, tryRotate: false });
          stat[d][1]++; if (r.ok) stat[d][0]++;
        });
      });
    });
  });
  const pct = d => 100 * stat[d][0] / stat[d][1];
  const fmt = d => pct(d).toFixed(1) + '%（' + stat[d][0] + '/' + stat[d][1] + '）';
  /* v0.131：容差线移到 0.12u 之后，这一节的档位与结论跟着挪 ——
   * 「0.15/0.20u 必须判过」是 v0.116 的口径（当时容差 0.22u），
   * 而用户 12/13 恰恰要求这两档判死（截图里的缝就是 0.15~0.2u）。 */
  check('单块偏 0.10u（容差内）判过率 ≥ 95%', pct(0.10) >= 95, fmt(0.10));
  check('单块偏 0.14u（刚过容差线）判过率 ≤ 2%', pct(0.14) <= 2, fmt(0.14));
  check('单块偏 0.20u（用户 12/13 截图那一档）判过率 ≤ 2%', pct(0.20) <= 2, fmt(0.20));
  check('单块偏 0.30u 判过率 ≤ 2%', pct(0.30) <= 2, fmt(0.30));
}

section('4. 真机链路（松手走 core.snapOnOverlap）下的手摆容错');
{
  /* 这一节才是玩家的真实体验：核心不是「每块都随手抖」，而是
   * 「抖完松手时，压上去 ≥65% 的板会被钉到槽位上」。所以这里按 core 的规则
   * 先吸一遍再判 —— 吸附后仍然散着的，才是玩家真会看到的「乱」。 */
  const NEED = CFG.SNAP.overlapFrac;
  const r = rnd(20261209);
  [0.10, 0.20, 0.30].forEach(j => {
    let ok = 0, n = 0;
    c4.S.levels.forEach(lv => {
      const base = basePose(lv);
      for (let t = 0; t < 3; t++) {
        const pieces = base.map(st => {
          const a = r() * Math.PI * 2, d = j * r() * c4.U;
          return { id: st.id, x: st.x + Math.cos(a) * d, y: st.y + Math.sin(a) * d, angle: st.angle, flipped: st.flipped };
        });
        const busy = {};
        const snapped = pieces.map(p => {
          const tgt = lv.solution.find(s => s.id === p.id);
          const frac = G.overlapArea(G.toWorld(c4.LOCAL[p.id], p), G.toWorld(c4.LOCAL[tgt.id], tgt)) /
            Math.abs(G.area(G.toWorld(c4.LOCAL[p.id], p)));
          if (frac >= NEED && !busy[tgt.id]) {
            busy[tgt.id] = 1;
            return { id: p.id, x: tgt.x, y: tgt.y, angle: tgt.angle, flipped: !!tgt.flipped };
          }
          return p;
        });
        const res = mk(c4, lv).judgeFlex(polysOf(c4, snapped), { relaxR: FREE.slotTolU * c4.U, tryRotate: false });
        n++; if (res.ok) ok++;
      }
    });
    const pct = 100 * ok / n;
    /* v0.131：真机手摆级是 ±0.10u（吸附之后剩下的量级）；±0.20u 属于「明显放歪」，
     * 吸附没钉住就该判否 —— 门槛跟着容差线一起挪。 */
    const need = j <= 0.10 ? 98 : 0;
    check('抖 ±' + j.toFixed(2) + 'u 松手后 ' + (j <= 0.1 ? '通过率 ≥ 98%' : '通过率（记录）'),
      pct >= need, pct.toFixed(1) + '%（' + ok + '/' + n + '）');
  });
}

/* ===================================================================== */
section('5. BGM：全曲保留 + 首尾相接（v0.116 第 3 条）');
const BGM = [
  { f: 'bgm_home.mp3', paths: ['miniprogram/assets/audio/bgm_home.mp3', 'preview/assets/audio/bgm_home.mp3'],
    min: 108, max: 120, name: '主页曲' },
  { f: 'bgm_lv.mp3', paths: ['miniprogram/audio-pkg/assets/audio/bgm_lv.mp3', 'preview/assets/audio/bgm_lv.mp3'],
    min: 180, max: 195, name: '关卡曲' }
];
(async function audioChecks() {
  const req2 = createRequire(path.join(ROOT, 'tools', 'audiokit', 'x.js'));
  const modPath = req2.resolve('mpg123-decoder');
  const { MPEGDecoder } = await import(pathToFileURL(modPath).href);

  for (const b of BGM) {
    const p0 = path.join(ROOT, b.paths[0]), p1 = path.join(ROOT, b.paths[1]);
    check(b.name + ' 两端都有且字节一致',
      fs.existsSync(p0) && fs.existsSync(p1) && fs.readFileSync(p0).equals(fs.readFileSync(p1)),
      fs.existsSync(p0) ? (fs.statSync(p0).size / 1024).toFixed(0) + 'KB' : 'missing');
    const d = new MPEGDecoder();
    await d.ready;
    const r = d.decode(new Uint8Array(fs.readFileSync(p0)));
    const ch = r.channelData[0] || r.channelData[1];
    const sr = r.sampleRate, T = r.samplesDecoded / sr;
    const win = (a, bb) => {
      a = Math.max(0, Math.round(a * sr)); bb = Math.min(ch.length, Math.round(bb * sr));
      let s = 0; for (let i = a; i < bb; i++) s += ch[i] * ch[i];
      return 20 * Math.log10(Math.sqrt(s / Math.max(1, bb - a)) + 1e-9);
    };
    check(b.name + ' 时长 ' + T.toFixed(1) + 's 落在 [' + b.min + ',' + b.max + ']（全曲保留）',
      T >= b.min && T <= b.max, T.toFixed(2) + 's');
    /* 循环点：末样本与首样本必须接得上（台阶不能比曲内相邻样本落差更大） */
    let maxStep = 0;
    for (let i = 1; i < ch.length; i++) { const dd = Math.abs(ch[i] - ch[i - 1]); if (dd > maxStep) maxStep = dd; }
    const seam = Math.abs(ch[0] - ch[ch.length - 1]);
    check(b.name + ' 循环点没有台阶', seam <= maxStep,
      '|末-首|=' + seam.toFixed(4) + ' ≤ 曲内最大落差 ' + maxStep.toFixed(4));
    /* 尾部不许塌成静音：末 0.2s 的能量不能比开头 0.2s 低 10dB */
    const tail = win(T - 0.2, T), head = win(0, 0.2);
    check(b.name + ' 尾部没有渐弱成静音（旧版每遍循环都会「断一下」）',
      tail > -45 && tail > head - 10,
      '尾 ' + tail.toFixed(1) + 'dB / 头 ' + head.toFixed(1) + 'dB');
    let silent = 0;
    const stepN = Math.round(0.02 * sr);
    for (let i = 0; i + stepN < ch.length; i += stepN) {
      let s = 0; for (let k = i; k < i + stepN; k++) s += ch[k] * ch[k];
      if (20 * Math.log10(Math.sqrt(s / stepN) + 1e-9) < -60) silent++;
    }
    check(b.name + ' 没有长静音段（-60dB 的 20ms 窗 ≤ 5 个）', silent <= 5, silent + ' 个');
  }

  section('6. BGM 起播：一律从头（v0.116 第 4 条）');
  const mini = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  const pv = fs.readFileSync(path.join(ROOT, 'preview/js/game.js'), 'utf8');
  const codeOnly = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  check('小程序：起播前 seek(0)、之后 play()',
    /function startCtx[\s\S]{0,420}?\.seek\(0\)[\s\S]{0,200}?\.play\(\)/.test(mini));
  check('小程序：没有续播记账（BGM_POS / rememberPos / resumePos / 心跳）',
    !/BGM_POS|function rememberPos|function resumePos|function posTick/.test(codeOnly(mini)));
  check('预览端：起播前 currentTime = 0',
    /function startEl[\s\S]{0,300}?currentTime = 0/.test(pv));
  check('预览端：没有续播记账', !/BGM_POS|function resumePos|function rememberPos/.test(codeOnly(pv)));
  /* 循环播放（loop=true）仍然开着 —— 「全曲循环」靠它，不能顺手关掉 */
  check('两端 BGM 仍是 loop = true（整首循环）',
    /\.loop = true/.test(mini) && /\.loop = true/.test(pv));

  section('7. 版本与文档');
  /* v0.117：本脚本验的是「v0.116 立的那几条口径还在」，不是「版本号永远停在 v0.116」。
   * 按数字比较 —— 与 verify_v110/v111 同一套写法。 */
  check('版本号 ≥ v0.116', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.116'),
    String(CFG.version));
  check('本版说明文档存在',
    fs.existsSync(path.join(ROOT, 'docs', 'v0.116-四巧乱摆判否与音乐首尾相接.md')));
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  check('README 有 v0.116 行', /v0\.116/.test(readme));

  console.log('\n' + (fail === 0 ? 'v0.116 验收全部通过' : `!! ${fail} 项未通过`));
  process.exit(fail === 0 ? 0 : 1);
})();
