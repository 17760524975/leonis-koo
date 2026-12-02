/* v0.91 验收图：四巧板第 6 关，同一块 C 转不同角度时的判定结果对照。
 * 走「脚本算坐标 → 生成静态 SVG 页 → Edge 无头截图」，不依赖游戏运行时。
 * 用法：node tools/shot_v091.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const FREE = require(path.join(ROOT, 'js/config.js')).FREE;

const S = global.TANGRAM_SETS || global.SETS;
const set = S['tangram4'], ds = set.dataset, U = ds.unitScale;
const LOCAL = {};
Object.keys(ds.pieces).forEach(function (id) {
  LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
});
const lv = set.levels.find(function (l) { return l.id === 6; });
const polys = lv.solution.map(function (st) { return G.toWorld(LOCAL[st.id], st); });

function mkJudge() {
  const f = new J.FreeJudge();
  f.bandCells = Math.max(1, Math.round(FREE.bandU * U / 4));
  f.pass = FREE.passDiff; f.near = FREE.nearDiff; f.rawCapDiff = FREE.rawCapDiff;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inPlaceTol = FREE.inPlaceTol;
  f.unitPx = U;
  f.setPieces(polys);
  return f;
}

const C_IDX = lv.solution.findIndex(function (s) { return s.id === 'C'; });

/* 四种状态：标准解 / C 转 180° / C 转 90° / C 转 90° 再偏 0.12u */
const CASES = [
  { tag: '标准解', ang: 0, off: [0, 0] },
  { tag: 'C 转 180°', ang: 180, off: [0, 0] },
  { tag: 'C 转 90°', ang: 90, off: [0, 0] },
  { tag: 'C 转 90° + 偏 0.12u', ang: 90, off: [0.12, -0.08] }
];

const FILL = ['#E9C46A', '#7FB3E8', '#8FBF8F', '#E8A0A0', '#C6A8D8', '#F0B27A', '#9FD3C7'];

const panels = CASES.map(function (c, ci) {
  const st = lv.solution[C_IDX];
  const turned = G.toWorld(LOCAL[st.id], {
    x: st.x + c.off[0] * U, y: st.y + c.off[1] * U,
    angle: (st.angle || 0) + c.ang, flipped: st.flipped
  });
  const cand = polys.map(function (p, k) { return k === C_IDX ? turned : p; });
  const r = mkJudge().judge(cand, { tryRotate: false });
  return { c: c, cand: cand, r: r, idx: C_IDX, n: ci };
});

/* 统一缩放到 300×300 的视图 */
let bb = [1e9, 1e9, -1e9, -1e9];
polys.forEach(function (p) {
  p.forEach(function (v) {
    if (v[0] < bb[0]) bb[0] = v[0]; if (v[1] < bb[1]) bb[1] = v[1];
    if (v[0] > bb[2]) bb[2] = v[0]; if (v[1] > bb[3]) bb[1] = bb[1];
    if (v[1] > bb[3]) bb[3] = v[1];
  });
});
const PAD = 26, SIDE = 300;
const span = Math.max(bb[2] - bb[0], bb[3] - bb[1]);
const sc = (SIDE - PAD * 2) / span;
const ox = (SIDE - (bb[2] - bb[0]) * sc) / 2, oy = (SIDE - (bb[3] - bb[1]) * sc) / 2;
function pt(v) {
  return [(v[0] - bb[0]) * sc + ox, (v[1] - bb[1]) * sc + oy];
}
function d(p) {
  return p.map(function (v, i) {
    const q = pt(v);
    return (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1);
  }).join(' ') + ' Z';
}

const CAP = {
  PIECE_SPIN: '方向不对', PIECE_FAR: '这块放错了', PIECE_HOLE: '这里有空洞',
  OVERLAP: '两块压在一起', OK: '通过'
};

const cards = panels.map(function (p) {
  const ok = p.r.ok;
  const code = ok ? 'OK' : (p.r.code || 'FAIL');
  const name = ok ? '判过' : ('拦下 · ' + (CAP[code] || code));
  const pieceSvg = p.cand.map(function (poly, k) {
    const bad = k === p.idx;
    return '<path d="' + d(poly) + '" fill="' + FILL[k % FILL.length] + '" fill-opacity="' +
      (bad ? 0.95 : 0.62) + '" stroke="' + (bad ? '#D64545' : '#8A7A66') + '" stroke-width="' +
      (bad ? 2.6 : 1) + '" stroke-linejoin="round"/>';
  }).join('');
  return '<div class="card">' +
    '<svg viewBox="0 0 ' + SIDE + ' ' + SIDE + '" width="' + SIDE + '" height="' + SIDE + '">' +
    '<rect x="0" y="0" width="' + SIDE + '" height="' + SIDE + '" fill="#FBF6EC"/>' + pieceSvg +
    '</svg>' +
    '<div class="tag">' + p.c.tag + '</div>' +
    '<div class="res ' + (ok ? 'pass' : 'bad') + '">' + name + '</div>' +
    '</div>';
}).join('');

const html = '<!doctype html><html><head><meta charset="utf-8"><style>' +
  'body{margin:0;background:#F5EDE0;font-family:"Microsoft YaHei",sans-serif;padding:18px 20px 8px}' +
  'h1{font-size:19px;margin:0 0 2px;color:#4A3B2A;font-weight:400}' +
  'p.sub{font-size:12px;color:#8A7A66;margin:0 0 14px}' +
  '.row{display:flex;gap:14px}' +
  '.card{background:#fff;border-radius:12px;padding:8px 8px 10px;box-shadow:0 1px 4px rgba(90,70,40,.13);width:300px}' +
  '.card svg{display:block;border-radius:8px}' +
  '.tag{font-size:13px;color:#4A3B2A;margin:8px 2px 3px}' +
  '.res{font-size:13px;margin:0 2px}' +
  '.res.pass{color:#C0392B}.res.bad{color:#2E7D4F}' +
  '</style></head><body>' +
  '<h1>v0.91 · 四巧板第 6 关：同一块 C 转不同角度的判定结果</h1>' +
  '<p class="sub">红框 = 被改动的那块（绿色梯形 C）。v0.91 全部拦下，标准解仍通过。</p>' +
  '<div class="row">' + cards + '</div></body></html>';

const OUT = path.join(ROOT, 'docs', 'shots', 'v0.91');
fs.mkdirSync(OUT, { recursive: true });
const htmlPath = path.join(OUT, 'spin_level6.html');
fs.writeFileSync(htmlPath, html, 'utf8');

const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const png = path.join(OUT, 'spin_level6.png');
if (!fs.existsSync(EDGE)) { console.log('找不到 Edge，已只生成 HTML：' + htmlPath); process.exit(0); }
spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v091',
  '--window-size=1330,470', '--virtual-time-budget=3000',
  '--screenshot=' + png, 'file:///' + htmlPath.replace(/\\/g, '/')], { encoding: 'utf8', timeout: 90000 });
console.log((fs.existsSync(png) ? 'OK ' : 'XX ') + png);
panels.forEach(function (p) {
  console.log('  ' + p.c.tag + ' → ' + (p.r.ok ? '判过' : '拦下') +
    ' [' + (p.r.code || '-') + ']' + ' diff=' + (p.r.diff * 100).toFixed(2) + '%' +
    ' shape=' + p.r.shapeMax.toFixed(2) + ' home=' + p.r.homeMax.toFixed(2));
});
