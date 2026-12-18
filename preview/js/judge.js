(function (root, factory) {
var G = root.TANGRAM_GEOM;
if (!G && typeof require !== 'undefined') G = require('./geom.js');
var J = factory(G);
root.TANGRAM_JUDGE = J;
if (typeof module !== 'undefined' && module.exports) module.exports = J;
})(typeof window !== 'undefined' ? window : globalThis, function (G) {
'use strict';
var BOARD = 1000;
var CELLS = 250;
var SUB = 4;
var CELL = BOARD / CELLS;
var SUBP = BOARD / (CELLS * SUB);
function rasterize(poly, cellCnt, cellBits, pieceBit, mode) {
var n = poly.length;
var SUBROWS = CELLS * SUB;
for (var j = 0; j < SUBROWS; j++) {
var y = (j + 0.5) * SUBP;
var xs = [];
for (var i = 0; i < n; i++) {
var p = poly[i], q = poly[(i + 1) % n];
if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) {
var t = (y - p[1]) / (q[1] - p[1]);
xs.push(p[0] + t * (q[0] - p[0]));
}
}
if (xs.length < 2) continue;
xs.sort(function (a, b) { return a - b; });
var cellRow = (j / SUB) | 0;
for (var k = 0; k + 1 < xs.length; k += 2) {
var xa = xs[k], xb = xs[k + 1];
if (xb <= xa) continue;
var i0 = Math.ceil(xa / SUBP - 0.5);
var i1 = Math.ceil(xb / SUBP - 0.5) - 1;
if (i0 < 0) i0 = 0;
if (i1 > CELLS * SUB - 1) i1 = CELLS * SUB - 1;
for (var s = i0; s <= i1; s++) {
var cellCol = (s / SUB) | 0;
var idx = cellRow * CELLS + cellCol;
if (mode === 'target') {
if (cellCnt[idx] < 255) cellCnt[idx]++;
} else if (mode === 'hole') {
if (cellCnt[idx] > 0) cellCnt[idx]--;
} else {
if (cellCnt[idx] < 250) cellCnt[idx]++;
if (pieceBit) cellBits[idx] |= pieceBit;
}
}
}
}
}
function Judge() {
this.cellCnt = new Uint8Array(CELLS * CELLS);
this.cellBits = new Uint8Array(CELLS * CELLS);
this.multi = new Uint8Array(CELLS * CELLS);
this.targetFrac = new Uint8Array(CELLS * CELLS);
this.targetTotal = 0;
this.one = new Uint8Array(CELLS * CELLS);
}
Judge.prototype.setTarget = function (outline, holes) {
var t = new Uint8Array(CELLS * CELLS);
rasterize(outline, t, null, 0, 'target');
if (holes && holes.length) {
for (var hi = 0; hi < holes.length; hi++) rasterize(holes[hi], t, null, 0, 'hole');
}
this.targetFrac = t;
var total = 0;
for (var i = 0; i < t.length; i++) total += t[i];
this.targetTotal = total;
};
Judge.prototype.measure = function (poly) {
var one = this.one, tf = this.targetFrac;
one.fill(0);
rasterize(poly, one, null, 0, 'piece');
var total = 0, inside = 0;
for (var c = 0; c < one.length; c++) {
var n = one[c];
if (!n) continue;
if (n > SUB * SUB) n = SUB * SUB;
total += n;
if (tf[c]) inside += n * (tf[c] / (SUB * SUB));
}
var area = Math.abs(polySignedArea(poly));
if (!total) return { outside: 1, inside: 0, samples: 0, area: area };
return {
outside: 1 - inside / total,
inside: inside / total,
samples: total,
area: area
};
};
function polySignedArea(poly) {
var a = 0;
for (var i = 0; i < poly.length; i++) {
var p = poly[i], q = poly[(i + 1) % poly.length];
a += p[0] * q[1] - q[0] * p[1];
}
return a * 0.5;
}
Judge.prototype.judge = function (polys) {
var cnt = this.cellCnt, bits = this.cellBits, multi = this.multi;
cnt.fill(0); bits.fill(0); multi.fill(0);
var nPieces = 0;
for (var i = 0; i < polys.length; i++) {
var pi = polys[i][1];
if (pi < 0 || pi > 7) throw new Error('judge: pieceIndex 超出 Uint8 位掩码范围 0..7');
if (pi + 1 > nPieces) nPieces = pi + 1;
rasterize(polys[i][0], cnt, bits, 1 << pi, 'piece');
}
if (nPieces > 8) nPieces = 8;
var tf = this.targetFrac;
var coverNum = 0, overNum = 0, total = this.targetTotal;
var FULL = SUB * SUB;
for (var c = 0; c < cnt.length; c++) {
var n = cnt[c];
if (n === 0) continue;
if (tf[c] > 0) coverNum += n < FULL ? n : FULL;
if (n > FULL) overNum += n - FULL;
var b = bits[c];
if (b && (b & (b - 1))) multi[c] = 1;
}
var pairMap = {};
for (var y = 1; y < CELLS - 1; y++) {
for (var x = 1; x < CELLS - 1; x++) {
var idx = y * CELLS + x;
if (!multi[idx]) continue;
if (!multi[idx - 1] || !multi[idx + 1] || !multi[idx - CELLS] || !multi[idx + CELLS]) continue;
var bb = bits[idx];
for (var a = 0; a < nPieces; a++) {
if (!(bb & (1 << a))) continue;
for (var d = a + 1; d < nPieces; d++) {
if (bb & (1 << d)) pairMap[a + '-' + d] = (pairMap[a + '-' + d] || 0) + 1;
}
}
}
}
var pairs = [];
for (var k in pairMap) pairs.push({ key: k, cells: pairMap[k] });
pairs.sort(function (p, q) { return q.cells - p.cells; });
return {
coverage: total > 0 ? coverNum / total : 0,
overflow: total > 0 ? overNum / total : 0,
overlapPairs: pairs
};
};
var FFULL = SUB * SUB;
function rasterUnion(polys, buf) {
buf.fill(0);
var SUBROWS = CELLS * SUB;
for (var k = 0; k < polys.length; k++) {
var poly = polys[k];
if (!poly || poly.length < 3) continue;
var n = poly.length;
for (var j = 0; j < SUBROWS; j++) {
var y = (j + 0.5) * SUBP;
var xs = [];
for (var i = 0; i < n; i++) {
var p = poly[i], q = poly[(i + 1) % n];
if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) {
xs.push(p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
}
}
if (xs.length < 2) continue;
xs.sort(function (a, b) { return a - b; });
var row = (j / SUB) | 0;
for (var m = 0; m + 1 < xs.length; m += 2) {
if (xs[m + 1] <= xs[m]) continue;
var i0 = Math.ceil(xs[m] / SUBP - 0.5);
var i1 = Math.ceil(xs[m + 1] / SUBP - 0.5) - 1;
if (i0 < 0) i0 = 0;
if (i1 > CELLS * SUB - 1) i1 = CELLS * SUB - 1;
for (var s = i0; s <= i1; s++) {
var idx = row * CELLS + ((s / SUB) | 0);
if (buf[idx] < FFULL) buf[idx]++;
}
}
}
}
return buf;
}
function sumBuf(buf) {
var t = 0;
for (var i = 0; i < buf.length; i++) t += buf[i];
return t;
}
function faceCentroid(polys) {
var A = 0, cx = 0, cy = 0;
for (var i = 0; i < polys.length; i++) {
var p = polys[i];
if (!p || p.length < 3) continue;
var a = G.area(p);
if (a <= 0) continue;
var c = G.centroid(p);
A += a; cx += c[0] * a; cy += c[1] * a;
}
if (A <= 0) return [BOARD / 2, BOARD / 2];
return [cx / A, cy / A];
}
function shiftPolys(polys, dx, dy) {
var out = new Array(polys.length);
for (var i = 0; i < polys.length; i++) {
var p = polys[i], q = new Array(p.length);
for (var j = 0; j < p.length; j++) q[j] = [p[j][0] + dx, p[j][1] + dy];
out[i] = q;
}
return out;
}
function rotPolys(polys, deg) {
var a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
var cx = BOARD / 2, cy = BOARD / 2;
var out = new Array(polys.length);
for (var i = 0; i < polys.length; i++) {
var p = polys[i], q = new Array(p.length);
for (var j = 0; j < p.length; j++) {
var x = p[j][0] - cx, y = p[j][1] - cy;
q[j] = [cx + x * ca - y * sa, cy + x * sa + y * ca];
}
out[i] = q;
}
return out;
}
function mirPolys(polys) {
var cx = BOARD / 2;
var out = new Array(polys.length);
for (var i = 0; i < polys.length; i++) {
var p = polys[i], q = new Array(p.length);
for (var j = 0; j < p.length; j++) q[j] = [2 * cx - p[j][0], p[j][1]];
out[i] = q;
}
return out;
}
function dilateMask(src, r) {
var out = new Uint8Array(CELLS * CELLS);
var tmp = new Uint8Array(CELLS * CELLS);
var x, y, k, m, x0, x1, y0, y1;
for (y = 0; y < CELLS; y++) {
var row = y * CELLS;
for (x = 0; x < CELLS; x++) {
m = 0; x0 = x - r; if (x0 < 0) x0 = 0; x1 = x + r; if (x1 > CELLS - 1) x1 = CELLS - 1;
for (k = x0; k <= x1; k++) if (src[row + k]) { m = 1; break; }
tmp[row + x] = m;
}
}
for (y = 0; y < CELLS; y++) {
y0 = y - r; if (y0 < 0) y0 = 0; y1 = y + r; if (y1 > CELLS - 1) y1 = CELLS - 1;
for (x = 0; x < CELLS; x++) {
m = 0;
for (k = y0; k <= y1; k++) if (tmp[k * CELLS + x]) { m = 1; break; }
out[y * CELLS + x] = m;
}
}
return out;
}
function FreeJudge() {
this.targ = new Uint8Array(CELLS * CELLS);
this.cand = new Uint8Array(CELLS * CELLS);
this.one = new Uint8Array(CELLS * CELLS);
this.mask = new Uint8Array(CELLS * CELLS);
this.targDil = null;
this.candDil = new Uint8Array(CELLS * CELLS);
this.targTotal = 0;
this.targPolys = [];
this.bandCells = 2;
this.rawCapDiff = 0.25;
this.homeTol = 0.40;
this.inTol = 0.12;
this.holeTol = 0.20;
this.holeAbsTol = 0.018;
this.shapeTol = 0.12;
this.chunkR = 5;
this.chunkTol = 0.012;
this.unitPx = 0;
this.altTiling = true;
this.altMinPieces = 5;
this.inTolAlt = 0.18;
this.inTolAltAbs = 0.13;
this.pass = 0.05;
this.near = 0.09;
this.rawDiff = 0;
this.last = null;
}
FreeJudge.prototype.setPieces = function (polys) {
var good = [], i;
for (i = 0; i < polys.length; i++) if (polys[i] && polys[i].length >= 3) good.push(polys[i]);
var c = faceCentroid(good);
this.targPolys = shiftPolys(good, BOARD / 2 - c[0], BOARD / 2 - c[1]);
rasterUnion(this.targPolys, this.targ);
this.targTotal = sumBuf(this.targ);
this.targArea = new Array(this.targPolys.length);
for (i = 0; i < this.targPolys.length; i++) this.targArea[i] = Math.abs(G.area(this.targPolys[i]));
this.targDil = null;
this._tdR = -1;
this.chunkDil = null;
this._ckR = -1;
this.last = null;
};
FreeJudge.prototype.setPileSlots = function (slots, tol) {
this.pileSlots = slots || null;
this.pileTol = tol == null ? 48 : tol;
};
function polySig(p) {
var c = G.centroid(p), out = [], i;
for (i = 0; i < p.length; i++) {
var dx = p[i][0] - c[0], dy = p[i][1] - c[1];
out.push({ r: Math.hypot(dx, dy), a: Math.atan2(dy, dx) });
}
return out;
}
function onlyShift(a, b, rtol, atol) {
if (!a || !b || a.length !== b.length) return false;
var sa = polySig(a), sb = polySig(b), n = sa.length;
var used = new Array(n), i;
for (i = 0; i < n; i++) used[i] = 0;
function rec(k) {
if (k === n) return true;
for (var j = 0; j < n; j++) {
if (used[j]) continue;
if (Math.abs(sa[k].r - sb[j].r) > rtol) continue;
var da = Math.abs(sa[k].a - sb[j].a);
if (da > Math.PI) da = 2 * Math.PI - da;
if (da > atol) continue;
used[j] = 1;
if (rec(k + 1)) return true;
used[j] = 0;
}
return false;
}
return rec(0);
}
function sameUnderRotate(a, b, rtol, atol) {
if (!a || !b || a.length !== b.length) return false;
var sa = polySig(a), sb = polySig(b), n = sa.length;
var ra = [], rb = [], i, j, k;
for (i = 0; i < n; i++) { ra.push(sa[i].r); rb.push(sb[i].r); }
ra.sort(function (x, y) { return x - y; });
rb.sort(function (x, y) { return x - y; });
for (i = 0; i < n; i++) if (Math.abs(ra[i] - rb[i]) > rtol) return false;
for (k = 0; k < n; k++) {
var d = sb[k].a - sa[0].a;
var used = new Array(n);
for (i = 0; i < n; i++) used[i] = 0;
var rec = function (m) {
if (m === n) return true;
for (var jj = 0; jj < n; jj++) {
if (used[jj]) continue;
if (Math.abs(sa[m].r - sb[jj].r) > rtol) continue;
var da = sa[m].a + d - sb[jj].a;
da = Math.atan2(Math.sin(da), Math.cos(da));
if (Math.abs(da) > atol) continue;
used[jj] = 1;
if (rec(m + 1)) return true;
used[jj] = 0;
}
return false;
};
if (rec(0)) return true;
}
return false;
}
FreeJudge.prototype._pairSlots = function (polys, seed) {
var good = [], i, j;
for (i = 0; i < polys.length; i++) if (polys[i] && polys[i].length >= 3) good.push(polys[i]);
if (good.length !== this.targPolys.length) return null;
var n = good.length, m = this.targPolys.length;
var cf = faceCentroid(good);
var nrm = shiftPolys(good, BOARD / 2 - cf[0], BOARD / 2 - cf[1]);
var cps = [], cts = [];
for (i = 0; i < n; i++) cps.push(G.centroid(nrm[i]));
for (i = 0; i < m; i++) cts.push(G.centroid(this.targPolys[i]));
var cand = [];
for (i = 0; i < n; i++) {
cand[i] = [];
for (j = 0; j < m; j++) {
if (!onlyShift(nrm[i], this.targPolys[j], 2.0, 0.0175)) continue;
var dx = cts[j][0] - cps[i][0], dy = cts[j][1] - cps[i][1];
var d = Math.sqrt(dx * dx + dy * dy);
if (d > seed) continue;
cand[i].push({ j: j, dx: dx, dy: dy, d: d });
}
if (!cand[i].length) return null;
cand[i].sort(function (a, b) { return a.d - b.d; });
}
var used = [], pick = [];
for (j = 0; j < m; j++) used.push(0);
function rec(k) {
if (k === n) return true;
for (var t = 0; t < cand[k].length; t++) {
var cj = cand[k][t].j;
if (used[cj]) continue;
used[cj] = 1; pick[k] = cand[k][t];
if (rec(k + 1)) return true;
used[cj] = 0;
}
return false;
}
if (!rec(0)) return null;
var bestRes = -1, bi = 0, k1, k2, rx, ry, rr;
for (k1 = 0; k1 < n; k1++) {
var worst = 0;
for (i = 0; i < n; i++) {
rx = pick[i].dx - pick[k1].dx;
ry = pick[i].dy - pick[k1].dy;
rr = Math.sqrt(rx * rx + ry * ry);
if (rr > worst) worst = rr;
}
if (bestRes < 0 || worst < bestRes) { bestRes = worst; bi = k1; }
}
this._relaxRes = bestRes;
var out = [];
for (i = 0; i < n; i++) out.push(shiftPolys([nrm[i]], pick[i].dx, pick[i].dy)[0]);
this._relaxFrame = { x: pick[bi].dx, y: pick[bi].dy };
return { poly: out, res: bestRes };
};
FreeJudge.prototype.relaxBySlots = function (polys, R) {
var pi = this._pairSlots(polys, R * 3);
if (!pi) return null;
if (pi.res > R) return null;
return pi.poly;
};
FreeJudge.prototype._hand = function (nrm) {
var i, j;
if (!this.targPolys || !this.targPolys.length) return -1;
for (i = 0; i < nrm.length; i++) {
var ai = Math.abs(G.area(nrm[i])), hit = -1;
for (j = 0; j < this.targPolys.length; j++) {
var aj = this.targArea ? this.targArea[j] : Math.abs(G.area(this.targPolys[j]));
if (!(aj > 0)) continue;
if (Math.abs(ai - aj) > 0.03 * aj) continue;
if (sameUnderRotate(nrm[i], this.targPolys[j], 2.0, 0.0175)) { hit = j; break; }
}
if (hit < 0) return i;
}
return -1;
};
FreeJudge.prototype._handCount = function (nrm, opt) {
var i, j, count = 0;
if (!this.targPolys || !this.targPolys.length) return 0;
var worstShift = 0, U = this.unitPx > 0 ? this.unitPx : 1;
for (i = 0; i < nrm.length; i++) {
var ai = Math.abs(G.area(nrm[i])), hit = -1;
for (j = 0; j < this.targPolys.length; j++) {
var aj = this.targArea ? this.targArea[j] : Math.abs(G.area(this.targPolys[j]));
if (!(aj > 0)) continue;
if (Math.abs(ai - aj) > 0.03 * aj) continue;
if (sameUnderRotate(nrm[i], this.targPolys[j], 2.0, 0.0175)) { hit = j; break; }
}
if (hit < 0) count++;
else if (opt && opt.checkShift) {
var pc = G.centroid(nrm[i]), tc = G.centroid(this.targPolys[hit]);
var dx = pc[0] - tc[0], dy = pc[1] - tc[1];
var sh = Math.sqrt(dx * dx + dy * dy) / U;
if (sh > worstShift) worstShift = sh;
}
}
if (opt && opt.checkShift) opt.worstShift = worstShift;
return count;
};
FreeJudge.prototype._driftU = function (polys) {
if (!(this.unitPx > 0)) return null;
var U = this.unitPx;
var seed = 3 * U;
var pi = this._pairSlots(polys, seed);
if (!pi) return null;
return pi.res / U;
};
FreeJudge.prototype.judgeFlex = function (polys, opt) {
opt = opt || {};
var r = this.judge(polys, opt);
if (r.ok) return r;
var R = opt.relaxR == null ? 28.6 : opt.relaxR;
var p2 = this.relaxBySlots(polys, R);
if (!p2) return r;
var r2 = this.judge(p2, opt);
if (r2.ok) { r2.relaxed = true; return r2; }
this.judge(polys, opt);
return r;
};
FreeJudge.prototype.judge = function (polys, opt) {
opt = opt || {};
var pass = opt.pass == null ? this.pass : opt.pass;
var near = opt.near == null ? this.near : opt.near;
var res = {
ok: false, diff: 1, extra: 1, miss: 1, rot: 0, mirror: false,
code: null, pieceOutside: [], isolated: [], overlaps: [],
n: polys.length, candPolys: null,
homeMax: 0, homeWorst: -1, homeDist: [], outAbs: 0, gridDev: 0,
mirrorPiece: -1
};
var good = [], i, j;
for (i = 0; i < polys.length; i++) if (polys[i] && polys[i].length >= 3) good.push(polys[i]);
if (!good.length) { res.code = 'EMPTY'; return res; }
var allBelow = true, pile = [], gi = 0;
for (i = 0; i < polys.length; i++) {
if (!polys[i] || polys[i].length < 3) continue;
var inPile;
if (this.pileSlots && this.pileSlots[i]) {
var gc = G.centroid(polys[i]), sl0 = this.pileSlots[i];
inPile = Math.hypot(gc[0] - sl0.x, gc[1] - sl0.y) <= this.pileTol;
} else {
inPile = G.bbox([polys[i]])[1] >= 1000;
}
if (inPile) pile.push(gi);
else allBelow = false;
gi++;
}
res.allBelow = allBelow;
res.stillPile = pile;
var c = faceCentroid(good);
var nrm = shiftPolys(good, BOARD / 2 - c[0], BOARD / 2 - c[1]);
res.candPolys = nrm;
res.shift = [c[0] - BOARD / 2, c[1] - BOARD / 2];
rasterUnion(nrm, this.cand);
var d0 = this._diff();
res.diff = d0.diff;
res.extra = d0.extra;
res.miss = d0.miss;
res.rawDiff = this.rawDiff;
this._home(res, nrm);
res.pieceOutside = this._outside(nrm);
var outMax = 0;
for (i = 0; i < res.pieceOutside.length; i++) {
if (res.pieceOutside[i] > outMax) outMax = res.pieceOutside[i];
}
res.outMax = outMax;
res.outAbs = this.outAbsSum || 0;
var tolHome = this.homeTol == null ? 1 : this.homeTol;
var inTol = this.inTol == null ? 1 : this.inTol;
var tile = this._tile(nrm);
res.tile = tile;
res.tileMin = tile.min;
var tileOk = tile.min >= (this.tileMinFrac == null ? 0.95 : this.tileMinFrac);
res.pieceShape = this._shape(nrm);
var shapeMax = 0, shapeWorst = -1;
for (i = 0; i < res.pieceShape.length; i++) {
if (res.pieceShape[i] > shapeMax) { shapeMax = res.pieceShape[i]; shapeWorst = i; }
}
res.shapeMax = shapeMax;
res.shapeWorst = shapeWorst;
var tolShape = this.shapeTol == null ? 2 : this.shapeTol;
var shapeOk = shapeMax <= tolShape;
res.ownDist = new Array(nrm.length);
var assign = this._shapeAssign || [];
for (i = 0; i < nrm.length; i++) {
var aj = assign[i];
if (aj == null || aj < 0 || !this.targPolys[aj]) { res.ownDist[i] = 99; continue; }
var pc = G.centroid(nrm[i]), tc = G.centroid(this.targPolys[aj]);
res.ownDist[i] = Math.hypot(pc[0] - tc[0], pc[1] - tc[1]) /
(this.unitPx > 0 ? this.unitPx : 1);
}
var inPlaceTol = this.inPlaceTol == null ? 0.12 : this.inPlaceTol;
var shapeBadN = 0;
for (i = 0; i < res.pieceShape.length; i++) if (res.pieceShape[i] > tolShape) shapeBadN++;
res.shapeBadN = shapeBadN;
var spinBadMax = this.spinBadMax == null ? 1 : this.spinBadMax;
var inPlaceSpin = -1;
if (shapeBadN <= spinBadMax) {
for (i = 0; i < res.ownDist.length; i++) {
if (res.ownDist[i] <= inPlaceTol && res.pieceShape[i] > tolShape) { inPlaceSpin = i; break; }
}
}
res.inPlaceSpin = inPlaceSpin;
var inTolAltAbs = this.inTolAltAbs == null ? 0.13 : this.inTolAltAbs;
res.gridDev = this._gridDev(nrm);
var gridOk = res.gridDev <= (this.gridTolDeg == null ? 1.5 : this.gridTolDeg);
var rawAltCap = this.rawAltCap == null ? 0.13 : this.rawAltCap;
var rawAltOk = res.rawDiff <= rawAltCap;
var altMulti = shapeBadN > spinBadMax;
var badMin = shapeBadN;
if (shapeBadN > spinBadMax && this.targPolys && nrm.length) {
var savedAssign = this._shapeAssign;
for (var rk = 45; rk < 360; rk += 45) {
var shs = this._shape(rotPolys(nrm, rk));
var bn2 = 0;
for (i = 0; i < shs.length; i++) if (shs[i] > tolShape) bn2++;
if (bn2 < badMin) badMin = bn2;
if (badMin <= spinBadMax) break;
}
this._shapeAssign = savedAssign;
}
res.badMin = badMin;
altMulti = badMin > spinBadMax;
var relocMax = 0;
var tgT = this.targPolys || [], tgA = this.targArea || [];
var tgC = new Array(tgT.length), tgi;
for (tgi = 0; tgi < tgT.length; tgi++) tgC[tgi] = G.centroid(tgT[tgi]);
var uPx = this.unitPx > 0 ? this.unitPx : 1;
for (i = 0; i < nrm.length; i++) {
if (!nrm[i] || nrm[i].length < 3) continue;
var pc = G.centroid(nrm[i]), ai = Math.abs(G.area(nrm[i])), near = 99;
for (tgi = 0; tgi < tgT.length; tgi++) {
if (!tgA[tgi] || Math.abs(tgA[tgi] - ai) / ai > 0.10) continue;
var ddx = pc[0] - tgC[tgi][0], ddy = pc[1] - tgC[tgi][1];
var dd = Math.sqrt(ddx * ddx + ddy * ddy) / uPx;
if (dd < near) near = dd;
}
if (near > relocMax) relocMax = near;
}
res.relocMax = relocMax;
var relocMinU = this.relocMinU == null ? 0.5 : this.relocMinU;
var altTileMin = this.tileMinAltFrac == null ? (this.tileMinFrac == null ? 0.95 : this.tileMinFrac) : this.tileMinAltFrac;
var tileOkAlt = tile.min >= altTileMin;
var altBaseOk = res.outAbs <= inTolAltAbs && tileOkAlt && gridOk && rawAltOk;
var altReloc = shapeBadN === 0 && altBaseOk && relocMax >= relocMinU;
res.altReloc = altReloc;
altMulti = altMulti || altReloc;
var inBounds = this.altTiling !== false && !opt.altOff &&
res.outAbs <= inTolAltAbs && tileOk && gridOk && rawAltOk &&
inPlaceSpin < 0 && altMulti;
res.inBounds = inBounds;
res.chunkDiff = this._chunk(this.chunkR);
var tolChunk = this.chunkTol == null ? 1 : this.chunkTol;
var chunkOk = res.chunkDiff <= tolChunk;
var cap = this.rawCapDiff == null ? 1 : this.rawCapDiff;
var okCore = d0.diff <= pass && this.rawDiff <= cap && chunkOk &&
((res.homeMax == null || res.homeMax <= tolHome) && shapeOk || inBounds);
res.mirrorPiece = -1;
var flipBad = 0, shiftInfo = { checkShift: true, worstShift: 0 };
if ((okCore || shapeMax > tolShape) && res.homeMax <= tolHome) {
flipBad = this._handCount(nrm, shiftInfo);
}
res.flipBad = flipBad;
res.mirrorShiftU = shiftInfo.worstShift;
var mirrorShiftTol = this.driftTol == null ? 0.12 : this.driftTol;
var mirrorShiftOk = shiftInfo.worstShift <= mirrorShiftTol;
var mirrorOutTol = this.inTolAltAbsMirror == null ? inTolAltAbs : this.inTolAltAbsMirror;
var mirrorPair = flipBad >= 2 && mirrorShiftOk && rawAltOk && res.outAbs <= mirrorOutTol &&
tileOkAlt && gridOk && res.chunkDiff <= tolChunk;
if (mirrorPair) {
for (var oi = 0; oi < nrm.length && mirrorPair; oi++) {
for (var oj = oi + 1; oj < nrm.length; oj++) {
var oa = Math.abs(G.area(nrm[oi])), ob = Math.abs(G.area(nrm[oj]));
if (G.overlapArea(nrm[oi], nrm[oj]) > Math.min(oa, ob) * 0.004) { mirrorPair = false; break; }
}
}
}
if ((okCore || shapeMax > tolShape) && res.homeMax <= tolHome) res.mirrorPiece = mirrorPair ? -1 : this._hand(nrm);
res.ok = okCore && res.mirrorPiece < 0;
res.drift = null;
res.driftOk = true;
if (this.unitPx > 0 && (res.ok || opt.tryRotate !== false)) {
var driftU = this._driftU(nrm);
res.drift = driftU;
if (!res.altReloc && driftU != null && driftU > (this.driftTol == null ? 0.22 : this.driftTol)) {
res.ok = false; res.driftOk = false;
}
}
res.pieceHole = 0;
res.pieceHoleAt = -1;
res.pieceHoleAbs = 0;
if (res.ok) {
var hole = this._hole();
res.pieceHole = hole.max;
res.pieceHoleAt = hole.at;
res.pieceHoleAbs = hole.abs;
res.holeMiss = hole.miss;
var tolHole = this.holeTol == null ? 1 : this.holeTol;
var tolAbs = this.holeAbsTol == null ? 1 : this.holeAbsTol;
var tightDiff = d0.diff <= 0.022;
if (hole.max > tolHole || (!tightDiff && hole.abs > tolAbs)) res.ok = false;
}
if (!res.ok && opt.tryRotate !== false && res.driftOk !== false) {
var rots = [90, 180, 270];
var spin45 = this.spin45 !== false;
if (spin45) rots = [45, 90, 135, 180, 225, 270, 315];
var hit = null, k2;
var spinBadMax2 = this.spinBadMax == null ? 1 : this.spinBadMax;
for (k2 = 0; k2 < rots.length; k2++) {
var back = rotPolys(nrm, rots[k2]);
rasterUnion(back, this.cand);
if (this._diff().diff > pass) continue;
var rb = this.judge(back, {
pass: pass, near: near, tryRotate: false, altOff: true
});
if (rb.ok) { hit = { rot: rots[k2], mirror: false, res: rb }; break; }
if (rb.badMin <= spinBadMax2) continue;
var rr = this.judge(back, { pass: pass, near: near, tryRotate: false });
if (rr.ok) { hit = { rot: rots[k2], mirror: false, res: rr }; break; }
}
if (!hit) {
var cands = [
{ rot: 0, mirror: true }, { rot: 90, mirror: true },
{ rot: 180, mirror: true }, { rot: 270, mirror: true }
];
for (k2 = 0; k2 < cands.length; k2++) {
var pl2 = mirPolys(nrm);
if (cands[k2].rot) pl2 = rotPolys(pl2, cands[k2].rot);
rasterUnion(pl2, this.cand);
if (this._diff().diff <= pass) { hit = { rot: cands[k2].rot, mirror: true }; break; }
}
}
rasterUnion(nrm, this.cand);
if (hit && hit.res) {
var out = hit.res;
out.rot = hit.rot; out.mirror = false; out.wholeRot = hit.rot;
this.last = out;
return out;
}
if (hit) { res.rot = hit.rot; res.mirror = hit.mirror; }
}
this._diagnose(res, nrm, pass, near);
this.last = res;
return res;
};
FreeJudge.prototype._diff = function () {
var c = this.cand, t = this.targ, tot = this.targTotal;
if (!tot) { this.rawDiff = 1; return { diff: 1, extra: 1, miss: 1 }; }
var r = this.bandCells || 0, i;
var re = 0, rm = 0;
for (i = 0; i < c.length; i++) {
var a0 = c[i], b0 = t[i];
if (a0 > b0) re += a0 - b0; else if (b0 > a0) rm += b0 - a0;
}
this.rawDiff = Math.max(re, rm) / tot;
if (!r) return { diff: this.rawDiff, extra: re / tot, miss: rm / tot };
if (this._tdR !== r || !this.targDil) {
this.targDil = dilateMask(t, r);
this._tdR = r;
}
var cd = dilateMask(c, r);
var e = 0, m = 0;
for (i = 0; i < c.length; i++) {
var a = c[i], b = t[i];
if (a > b) { if (!this.targDil[i]) e += a - b; }
else if (b > a) { if (!cd[i]) m += b - a; }
}
return { diff: Math.max(e, m) / tot, extra: e / tot, miss: m / tot };
};
FreeJudge.prototype._diffRaw = function () {
var c = this.cand, t = this.targ, tot = this.targTotal;
var e = 0, m = 0;
for (var i = 0; i < c.length; i++) {
var a = c[i], b = t[i];
if (a > b) e += a - b;
else if (b > a) m += b - a;
}
if (!tot) return { diff: 1, extra: 1, miss: 1 };
return { extra: e / tot, miss: m / tot, diff: Math.max(e, m) / tot };
};
FreeJudge.prototype.diffMask = function () {
var c = this.cand, t = this.targ, m = this.mask;
for (var i = 0; i < m.length; i++) {
var a = c[i], b = t[i];
if (a > 3 && a > b + 3) m[i] = 1;
else if (b > 3 && b > a + 3) m[i] = 2;
else m[i] = 0;
}
return m;
};
FreeJudge.prototype._home = function (res, polys) {
var tg = this.targPolys || [], n = polys.length, i, j;
if (!tg.length) { res.homeMax = 0; res.homeWorst = -1; res.homeDist = []; return; }
var tC = new Array(tg.length);
for (j = 0; j < tg.length; j++) tC[j] = G.centroid(tg[j]);
var dist = new Array(n), worst = 0, wi = -1;
for (i = 0; i < n; i++) {
var p = polys[i];
if (!p || p.length < 3) { dist[i] = 0; continue; }
var a = G.area(p);
if (a <= 0) { dist[i] = 0; continue; }
var c = G.centroid(p), best = -1, bestOv = -1;
for (j = 0; j < tg.length; j++) {
var ov = G.overlapArea(p, tg[j]);
if (ov > bestOv) { bestOv = ov; best = j; }
}
if (best < 0 || bestOv <= 0) {
dist[i] = 99;
} else {
var base = this.unitPx > 0 ? this.unitPx : Math.sqrt(a);
dist[i] = Math.sqrt(
(c[0] - tC[best][0]) * (c[0] - tC[best][0]) +
(c[1] - tC[best][1]) * (c[1] - tC[best][1])
) / base;
}
if (dist[i] > worst) { worst = dist[i]; wi = i; }
}
res.homeDist = dist;
res.homeMax = worst;
res.homeWorst = wi;
};
FreeJudge.prototype._outside = function (polys) {
var n = polys.length, out = new Array(n), i, j, absSum = 0;
for (i = 0; i < n; i++) {
rasterUnion([polys[i]], this.one);
var tot = 0, o = 0;
for (j = 0; j < this.one.length; j++) {
var v = this.one[j];
if (!v) continue;
tot += v;
if (!this.targ[j]) o += v;
}
out[i] = tot ? o / tot : 0;
absSum += o;
}
this.outAbsSum = this.targTotal ? absSum / this.targTotal : 0;
return out;
};
FreeJudge.prototype._hole = function () {
var tg = this.targPolys || [], r = this.bandCells || 0;
if (!tg.length) return { max: 0, at: -1, miss: [], abs: 0, absAt: -1 };
var cd = dilateMask(this.cand, r);
var buf = this.holeBuf || (this.holeBuf = new Uint8Array(CELLS * CELLS));
var tt = this.targTotal || 0;
var miss = [], max = 0, at = -1, abs = 0, absAt = -1, j, i;
for (j = 0; j < tg.length; j++) {
rasterUnion([tg[j]], buf);
var tot = 0, o = 0;
for (i = 0; i < buf.length; i++) {
var b = buf[i];
if (!b) continue;
tot += b;
if (!cd[i]) o += b;
}
var v = tot ? o / tot : 0;
miss.push(v);
if (v > max) { max = v; at = j; }
var av = tt ? o / tt : 0;
if (av > abs) { abs = av; absAt = j; }
}
return { max: max, at: at, miss: miss, abs: abs, absAt: absAt };
};
FreeJudge.prototype._shape = function (polys) {
var tg = this.targPolys || [], ta = this.targArea || [], n = polys.length;
var out = new Array(n), i, j, k;
if (!tg.length) { for (i = 0; i < n; i++) out[i] = 0; return out; }
var BIG = 99, C = new Array(n);
for (i = 0; i < n; i++) {
var p = polys[i], row = new Array(tg.length);
var a = (p && p.length >= 3) ? Math.abs(G.area(p)) : 0;
var pc = a > 0 ? G.centroid(p) : null;
for (j = 0; j < tg.length; j++) {
var aj = ta[j];
row[j] = BIG;
if (!a || !aj) continue;
if (Math.abs(aj - a) / a > 0.10) continue;
var dx = G.centroid(tg[j])[0] - pc[0], dy = G.centroid(tg[j])[1] - pc[1];
var moved = new Array(p.length);
for (k = 0; k < p.length; k++) moved[k] = [p[k][0] + dx, p[k][1] + dy];
var ov = G.overlapArea(moved, tg[j]);
if (ov < 0) ov = 0;
var v = (a + aj - 2 * ov) / (0.5 * (a + aj));
row[j] = v < 0 ? 0 : (v > 2 ? 2 : v);
}
C[i] = row;
}
var usedR = new Array(n), usedC = new Array(tg.length);
var assign = new Array(n);
for (i = 0; i < n; i++) { usedR[i] = false; out[i] = 0; assign[i] = -1; }
for (j = 0; j < tg.length; j++) usedC[j] = false;
for (var step = 0; step < n; step++) {
var bi = -1, bj = -1, bv = BIG;
for (i = 0; i < n; i++) {
if (usedR[i]) continue;
for (j = 0; j < tg.length; j++) {
if (usedC[j]) continue;
if (C[i][j] < bv) { bv = C[i][j]; bi = i; bj = j; }
}
}
if (bi < 0) break;
usedR[bi] = true; usedC[bj] = true;
out[bi] = bv;
assign[bi] = bj;
}
this._shapeAssign = assign;
return out;
};
FreeJudge.prototype._chunk = function (r) {
var c = this.cand, t = this.targ, tot = this.targTotal;
if (!tot) return 1;
if (!r) return 0;
if (this._ckR !== r || !this.chunkDil) { this.chunkDil = dilateMask(t, r); this._ckR = r; }
var cd = dilateMask(c, r);
var e = 0, m = 0, i;
for (i = 0; i < c.length; i++) {
var a = c[i], b = t[i];
if (a > b) { if (!this.chunkDil[i]) e += a - b; }
else if (b > a) { if (!cd[i]) m += b - a; }
}
return Math.max(e, m) / tot;
};
function segDist2(px, py, a, b) {
var dx = b[0] - a[0], dy = b[1] - a[1];
var L2 = dx * dx + dy * dy;
var t = L2 > 0 ? ((px - a[0]) * dx + (py - a[1]) * dy) / L2 : 0;
if (t < 0) t = 0; else if (t > 1) t = 1;
var qx = a[0] + t * dx - px, qy = a[1] + t * dy - py;
return qx * qx + qy * qy;
}
FreeJudge.prototype._tile = function (polys) {
var n = polys.length, i, j, k, s, m;
var unit = this.unitPx > 0 ? this.unitPx : 100;
var tol = unit * (this.tileTolU == null ? 0.18 : this.tileTolU);
var cells = Math.max(1, Math.round(tol / CELL));
if (this._tileCells !== cells || !this.tileBord) {
var b = this.tileBuf || (this.tileBuf = new Uint8Array(CELLS * CELLS));
var t = this.targ, x, y;
b.fill(0);
for (y = 0; y < CELLS; y++) {
for (x = 0; x < CELLS; x++) {
var id = y * CELLS + x;
if (!t[id]) continue;
if (x === 0 || y === 0 || x === CELLS - 1 || y === CELLS - 1 ||
!t[id - 1] || !t[id + 1] || !t[id - CELLS] || !t[id + CELLS]) b[id] = 1;
}
}
this.tileBord = dilateMask(b, cells);
this._tileCells = cells;
}
var fracs = new Array(n), worst = 1, wi = -1, tol2 = tol * tol;
for (i = 0; i < n; i++) {
var p = polys[i];
if (!p || p.length < 3) { fracs[i] = 1; continue; }
var tot = 0, hit = 0;
for (k = 0; k < p.length; k++) {
var a0 = p[k], b0 = p[(k + 1) % p.length];
var L = Math.sqrt((b0[0] - a0[0]) * (b0[0] - a0[0]) + (b0[1] - a0[1]) * (b0[1] - a0[1]));
if (L < 1) continue;
var K = Math.max(3, Math.min(24, Math.round(L / (tol * 0.5))));
for (s = 0; s < K; s++) {
var tt = (s + 0.5) / K;
var px = a0[0] + (b0[0] - a0[0]) * tt, py = a0[1] + (b0[1] - a0[1]) * tt;
tot++;
var gx = Math.floor(px / CELL), gy = Math.floor(py / CELL);
if (gx >= 0 && gy >= 0 && gx < CELLS && gy < CELLS && this.tileBord[gy * CELLS + gx]) { hit++; continue; }
var near = false;
for (j = 0; j < n && !near; j++) {
if (j === i) continue;
var q = polys[j];
if (!q || q.length < 3) continue;
for (m = 0; m < q.length && !near; m++) {
if (segDist2(px, py, q[m], q[(m + 1) % q.length]) <= tol2) near = true;
}
}
if (near) hit++;
}
}
fracs[i] = tot ? hit / tot : 1;
if (fracs[i] < worst) { worst = fracs[i]; wi = i; }
}
return { fracs: fracs, min: worst, at: wi };
};
FreeJudge.prototype._gridDev = function (polys) {
var worst = 0, i, k;
for (i = 0; i < polys.length; i++) {
var p = polys[i];
if (!p || p.length < 3) continue;
for (k = 0; k < p.length; k++) {
var a = p[k], b = p[(k + 1) % p.length];
var dx = b[0] - a[0], dy = b[1] - a[1];
if (dx * dx + dy * dy < 1) continue;
var ang = Math.atan2(dy, dx) * 180 / Math.PI;
var m = ((ang % 45) + 45) % 45;
var d = m < 45 - m ? m : 45 - m;
if (d > worst) worst = d;
}
}
return worst;
};
FreeJudge.prototype._diagnose = function (res, polys, pass, near) {
var i, j, n = polys.length, self = this;
var areas = new Array(n);
for (i = 0; i < n; i++) areas[i] = G.area(polys[i]);
for (i = 0; i < n; i++) {
for (j = i + 1; j < n; j++) {
var ov = G.overlapArea(polys[i], polys[j]);
var lim = Math.min(areas[i], areas[j]) * 0.004;
if (ov > lim) res.overlaps.push([i, j, ov / Math.min(areas[i], areas[j])]);
}
}
res.isolated = res.stillPile ? res.stillPile.slice() : [];
if (!res.pieceOutside) res.pieceOutside = this._outside(polys);
var tg = this.targPolys, tgArea = new Array(tg.length);
for (j = 0; j < tg.length; j++) tgArea[j] = G.area(tg[j]);
res.pieceBad = new Array(n);
for (i = 0; i < n; i++) {
var ai = areas[i], best = 0;
for (j = 0; j < tg.length; j++) {
var it = G.overlapArea(polys[i], tg[j]);
if (it <= 0) continue;
var iou = it / (ai + tgArea[j] - it);
if (iou > best) best = iou;
}
res.pieceBad[i] = 1 - best;
}
var worst = 0, wi = -1;
for (i = 0; i < res.pieceBad.length; i++) {
if (res.pieceBad[i] > worst) { worst = res.pieceBad[i]; wi = i; }
}
if (res.ok) { res.code = 'OK'; return; }
if (res.allBelow) { res.code = 'NOT_STARTED'; return; }
if (res.isolated.length) { res.code = 'SPREAD'; return; }
if (res.mirrorPiece >= 0) {
res.worstPiece = res.mirrorPiece;
res.code = 'PIECE_MIRROR';
return;
}
if (!res.inBounds && res.homeMax > (self.homeTol == null ? 1 : self.homeTol)) {
res.worstPiece = res.homeWorst;
res.code = 'PIECE_FAR';
return;
}
if (!res.inBounds && res.shapeMax > (self.shapeTol == null ? 2 : self.shapeTol)) {
res.worstPiece = res.shapeWorst;
res.code = 'PIECE_SPIN';
return;
}
if (res.pieceHole > (self.holeTol == null ? 1 : self.holeTol) ||
res.pieceHoleAbs > (self.holeAbsTol == null ? 1 : self.holeAbsTol)) {
if (wi >= 0) res.worstPiece = wi;
else if (res.homeWorst != null && res.homeWorst >= 0) res.worstPiece = res.homeWorst;
res.code = 'PIECE_HOLE';
return;
}
if (res.overlaps.length) {
var p0 = res.overlaps[0][0], p1 = res.overlaps[0][1];
res.worstPiece = (res.pieceBad[p1] || 0) > (res.pieceBad[p0] || 0) ? p1 : p0;
res.code = 'OVERLAP';
return;
}
if (res.rot && res.mirror) { res.code = 'MIRRORED_ROT'; return; }
if (res.rot) { res.code = 'ROTATED'; return; }
if (res.mirror) { res.code = 'MIRRORED'; return; }
if (wi >= 0 && worst > 0.12) res.worstPiece = wi;
if ((wi >= 0 && res.pieceOutside[wi] > 0.35) || worst > 0.55) {
res.code = 'PIECE_OUT'; return;
}
if (res.diff <= near) { res.code = 'NEAR'; return; }
if (res.extra > res.miss * 1.6) { res.code = 'EXTRA'; return; }
if (res.miss > res.extra * 1.6) { res.code = 'MISS'; return; }
res.code = 'MISMATCH';
};
return {
Judge: Judge,
FreeJudge: FreeJudge,
CELLS: CELLS, SUB: SUB, CELL: CELL,
BOARD: BOARD
};
});
