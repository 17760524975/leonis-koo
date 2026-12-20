(function (root, factory) {
var G = root.TANGRAM_GEOM, J = root.TANGRAM_JUDGE, D = root.TANGRAM_DATA, C = root.TANGRAM_CONFIG;
if (typeof require !== 'undefined') {
if (!G) G = require('./geom.js');
if (!J) J = require('./judge.js');
if (!D) D = require('./levels.js');
if (!C) C = require('./config.js');
}
root.TANGRAM_CORE = factory(G, J, D, C);
if (typeof module !== 'undefined' && module.exports) module.exports = root.TANGRAM_CORE;
})(typeof window !== 'undefined' ? window : globalThis, function (G, J, D, C) {
'use strict';
var COL = C.COLORS, LAY = C.LAYOUT;
var WS = LAY.BOARD.size / 1000;
var BASE_BOARD_Y = LAY.BOARD.y;
var BASE_BOARD_H = LAY.BOARD.h;
var BOARD_MAX_NUDGE = 90;
var SETS = D.sets || (typeof globalThis !== 'undefined' ? globalThis.TANGRAM_SETS : null) || null;
var DEFAULT_SET = D.defaultSet || 'tangram4';
var FALLBACK_CHAP = ['启蒙', '熟悉', '转折', '嵌套', '交错', '硬骨头'];
function pilePack(order, TRAY, LOCAL, TRAY_BB, WS) {
var PL = C.LAYOUT.PILE;
var cell = PL.cell || 8, step = PL.step || 12;
var pad = PL.pad || TRAY.pad || 10;
var bx0 = LAY.BOARD.x + pad, bx1 = LAY.BOARD.x + LAY.BOARD.size - pad;
var by0 = TRAY.top, by1 = TRAY.bottom;
var items = order.map(function (id, i) {
var poly = LOCAL[id].map(function (v) { return [v[0] * WS, v[1] * WS]; });
var bb = G.bbox([poly]);
var ce = G.centroid(poly);
var cells = [], x, y;
for (x = bb[0]; x < bb[2]; x += cell) {
for (y = bb[1]; y < bb[3]; y += cell) {
var px = x + cell / 2, py = y + cell / 2;
if (G.pointInPoly([px, py], poly)) cells.push([px - ce[0], py - ce[1]]);
}
}
return {
id: id, slotIdx: i, poly: poly,
cx: ce[0], cy: ce[1],
minX: bb[0] - ce[0], maxX: bb[2] - ce[0],
minY: bb[1] - ce[1], maxY: bb[3] - ce[1],
w: bb[2] - bb[0], h: bb[3] - bb[1],
area: Math.abs(G.area(poly)), cells: cells
};
});
var queue = items.slice().sort(function (a, b) { return b.area - a.area; });
var occ = {}, near = {}, keys = 0;
function cellKey(x, y) { return Math.round(x / cell) * 4096 + Math.round(y / cell); }
function occAt(x, y) {
var a = occ[cellKey(x, y)];
return !!(a && a.length);
}
function mark(x, y, slotIdx) {
var k = cellKey(x, y);
if (!occ[k]) { occ[k] = []; keys++; }
occ[k].push(slotIdx);
var ix = Math.round(x / cell), iy = Math.round(y / cell);
for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) near[(ix + dx) * 4096 + (iy + dy)] = 1;
}
var midX = (bx0 + bx1) / 2, midY = (by0 + by1) / 2;
var spanW = PL.spanW || 0;
var sx0 = spanW ? Math.max(bx0, midX - spanW / 2) : bx0;
var sx1 = spanW ? Math.min(bx1, midX + spanW / 2) : bx1;
var spanH = PL.spanH || 0;
var sy0 = spanH ? Math.max(by0, midY - spanH / 2) : by0;
var sy1 = spanH ? Math.min(by1, midY + spanH / 2) : by1;
for (var qi = 0; qi < queue.length; qi++) {
var it = queue[qi], best = null;
for (var pass = 0; pass < 2 && !best; pass++) {
var rx0 = pass === 0 ? sx0 : bx0, rx1 = pass === 0 ? sx1 : bx1;
var ry0 = pass === 0 ? sy0 : by0, ry1 = pass === 0 ? sy1 : by1;
var loX = rx0 - it.minX, hiX = rx1 - it.maxX;
var loY = ry0 - it.minY, hiY = ry1 - it.maxY;
if (hiX < loX || hiY < loY) continue;
for (var gx = loX; gx <= hiX + 0.01; gx += step) {
for (var gy = loY; gy <= hiY + 0.01; gy += step) {
var cov = 0, c;
for (c = 0; c < it.cells.length; c++) {
if (occAt(gx + it.cells[c][0], gy + it.cells[c][1])) cov++;
}
var covR = cov / Math.max(1, it.cells.length);
var nearHit = 0;
for (c = 0; c < it.cells.length; c++) {
if (near[cellKey(gx + it.cells[c][0], gy + it.cells[c][1])]) nearHit++;
}
var h = Math.sin(gx * 12.9898 + gy * 78.233 + qi * 37.719) * 43758.5453;
var jit = (h - Math.floor(h)) * (PL.jitter || 0);
var cost = covR * 100
+ nearHit / Math.max(1, it.cells.length) * 34
+ (occAt(gx, gy) ? 60 : 0)
+ jit
+ Math.abs(gx - midX) * 0.012
+ Math.abs(gy - midY) * 0.010;
if (!best || cost < best.cost) best = { x: gx, y: gy, cost: cost, cov: covR };
}
}
}
if (!best) best = { x: midX, y: midY, cost: 0, cov: 1 };
it.x = best.x; it.y = best.y; it.cov = best.cov;
for (var m = 0; m < it.cells.length; m++) mark(it.x + it.cells[m][0], it.y + it.cells[m][1], it.slotIdx);
}
var slots = [], minVis = 1, ux0 = 1e9, ux1 = -1e9, uy0 = 1e9, uy1 = -1e9;
for (var i2 = 0; i2 < items.length; i2++) {
var a = items[i2];
var hidden = 0;
for (var n = 0; n < a.cells.length; n++) {
var xx = a.x + a.cells[n][0], yy = a.y + a.cells[n][1];
var k2 = cellKey(xx, yy);
var arr = occ[k2] || [];
for (var z = 0; z < arr.length; z++) if (arr[z] > a.slotIdx) { hidden++; break; }
if (xx < ux0) ux0 = xx; if (xx > ux1) ux1 = xx;
if (yy < uy0) uy0 = yy; if (yy > uy1) uy1 = yy;
}
a.vis = 1 - hidden / Math.max(1, a.cells.length);
if (a.vis < minVis) minVis = a.vis;
slots[a.slotIdx] = { x: a.x, y: a.y, w: a.w, h: a.h, vis: a.vis, cover: a.cov };
}
return {
slots: slots,
fit: { w: ux1 - ux0, h: uy1 - uy0 },
info: { minVisible: minVis, cells: keys, band: [by0, by1], pad: pad }
};
}
var SET_CACHE = {};
function buildSet(key) {
if (SET_CACHE[key]) return SET_CACHE[key];
var meta = (SETS && SETS[key]) || {};
var ds = (key === DEFAULT_SET) ? D.dataset : meta.dataset;
var levels = (key === DEFAULT_SET) ? D.levels : meta.levels;
var UNIT = ds.unitScale;
var LOCAL = {}, TRAY_BB = {}, id;
for (id in ds.pieces) {
LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * UNIT, v[1] * UNIT]; });
}
for (id in LOCAL) {
var bb = G.bbox([LOCAL[id]]);
var ce = G.centroid(LOCAL[id]);
TRAY_BB[id] = {
cx: (bb[0] + bb[2]) / 2 * WS, cy: (bb[1] + bb[3]) / 2 * WS,
ccx: ce[0] * WS, ccy: ce[1] * WS,
w: (bb[2] - bb[0]) * WS, h: (bb[3] - bb[1]) * WS
};
}
var TRAY = meta.tray || C.LAYOUT.TRAY;
var ovr = C.LAYOUT.TRAY_OVERRIDE && C.LAYOUT.TRAY_OVERRIDE[key];
if (ovr) {
var merged = {}, tk;
for (tk in TRAY) merged[tk] = TRAY[tk];
for (tk in ovr) merged[tk] = ovr[tk];
TRAY = merged;
}
var PACK = pilePack(ds.pieceOrder, TRAY, LOCAL, TRAY_BB, WS);
var SLOT_POS = PACK.slots;
var totalW = PACK.fit.w, totalH = PACK.fit.h;
var band = TRAY.bottom - TRAY.top;
var out = {
ds: ds, levels: levels, LOCAL: LOCAL, TRAY_BB: TRAY_BB, SLOT_POS: SLOT_POS,
chapPer: meta.chapPer || 20, chapNames: meta.chapNames || FALLBACK_CHAP,
chapTitles: meta.chapTitles || null,
chapters: meta.chapters || null,
completeTitle: meta.completeTitle || '', completeSub: meta.completeSub || '',
saveKey: meta.saveKey || C.SAVE_KEY, snapGrid: meta.snapGrid || null,
fit: { totalW: totalW, totalH: totalH, band: band, pile: PACK.info }
};
SET_CACHE[key] = out;
return out;
}
var B0 = buildSet(DEFAULT_SET);
var DS = B0.ds, LEVELS = B0.levels, LOCAL = B0.LOCAL, TRAY_BB = B0.TRAY_BB;
var SLOT_POS = B0.SLOT_POS, CHAP_PER = B0.chapPer, CHAP_NAMES = B0.chapNames;
var CHAP_TITLES = B0.chapTitles, COMPLETE_TITLE = B0.completeTitle, COMPLETE_SUB = B0.completeSub;
var CHAP_LIST = B0.chapters;
var SAVE_KEY = B0.saveKey, SNAP_GRID = B0.snapGrid;
function w2d(x) { return LAY.BOARD.x + x * WS; }
function h2d(y) { return LAY.BOARD.y + y * WS; }
function d2w(x) { return (x - LAY.BOARD.x) / WS; }
function d2wy(y) { return (y - LAY.BOARD.y) / WS; }
var TOOL_X = (function () {
var n = 5, total = n * LAY.TOOLBAR.w + (n - 1) * LAY.TOOLBAR.gap;
var x0 = LAY.BOARD.x + (LAY.BOARD.size - total) / 2;
var arr = [];
for (var i = 0; i < n; i++) arr.push(x0 + LAY.TOOLBAR.w / 2 + i * (LAY.TOOLBAR.w + LAY.TOOLBAR.gap));
return arr;
})();
var TOOL_Y = LAY.TOOLBAR.y + LAY.TOOLBAR.h / 2;
var FONT = C.FONT.body;
var FONT_DISPLAY = C.FONT.display;
function font(size, weight, disp) {
var fam = disp ? (C.FONT.display || FONT_DISPLAY) : (C.FONT.body || FONT);
var w = (C.FONT && C.FONT.singleWeight) ? '' : (weight ? weight + ' ' : '');
return w + size + 'px ' + fam;
}
return function createGame(env) {
var ctx = env.ctx;
var state = {
page: (env && env.boot) ? 'boot' : 'home',
boot: { p: 0, view: 0, t: 0, real: 0, ended: false, label: '正在准备木盒…' },
jump: null,
setKey: DEFAULT_SET,
free: false,
qhint: null,
qpin: null,
qpins: [],
overlay: null,
levelIdx: 0,
lvPage: 0,
lvMem: {},
lvScroll: 0, lvScrollMax: 0, lvView: null,
pieces: [],
selId: null,
drag: null,
activePointer: false,
time: 0,
elapsed: 0,
running: false,
ended: false,
steps: 0,
hintUsed: false,
hintLv: 0,
hintPaid: 0,
hintTier: 2,
covFrom: 0, covTo: 0, covT: 1, cov: 0,
msg: '', msgTag: '', msgT: 0,
homeRun: false,
overlapT: 0,
overlapPairs: [],
win: null,
flower: null,
lowFps: false,
fade: 1,
pageT: 0,
hint: null,
judge: null,
judgeMs: 0,
press: null,
pressT: 0,
lastTap: null,
save: null,
settingsFx: true,
settingsBgm: true,
settingsHaptics: true,
hapticAt: 0,
lastSnap: null,
lastEdge: null,
result: null,
starShown: 0,
resT: 0,
coinSfxDone: false,
mulFx: null,
winYesDone: false,
streakGain: 0,
rankTab: 0,
skinTab: 0,
inviteCd: 0,
inviteCode: '', inviteBy: '', inviteStat: null, inviteErr: '',
inviteBusy: false, inviteReported: false, inviteBoundCode: '', inviteCodeToBind: '',
inviteScroll: 0, inviteScrollMax: 0, inviteList: null, scrollDrag: null,
buyItem: null,
fxParts: null,
rankBack: null,
rankT: 0,
rankScroll: 0,
rankScrollMax: 0,
net: { on: false, ready: false, nick: '', openid: '', syncing: false, ts: 0, err: '' },
me: { nick: '', avatar: '', src: 'auto', auth: false, err: '', busy: false },
authShown: false, authBtnRect: null,
authBackToRank: false,
rankProfileDirty: false,
rankList: null,
rankErr: '',
rankLoading: false,
rankCache: {},
rankListTab: -1,
rankFetchAt: 0,
rankNote: '',
weekHealed: false,
rankSeq: 0,
rankInflight: null,
rankWaitFrom: 0,
rankMeta: { nextResetAt: 0, weekKey: '', weekStars: 0, weekCleared: 0 },
friendRankInfo: null,
rankTickAt: 0,
rankPaintSig: '',
streakBeforeFail: 0,
seenBeforeFail: [],
friendT: 0,
bgmDuck: false,
timeLimit: 0,
timeLeft: 0,
hearts: 3,
reviveUsed: 0,
adLv: 0,
adHint: 0,
tut: null,
toast: null,
adSim: null,
adWait: null,
onlineMark: 0,
onlineSaveT: 0
};
var hits = [];
var view = { scale: 1, ox: 0, oy: 0, w: 0, h: 0, dh: C.DESIGN.h, dpr: 1,
safeTop: C.SAFE.top, safeBottom: C.SAFE.bottom,
padU: 0, x0: 0, vw: C.DESIGN.w };
var VIS_KEY = 'tangram_visual_v1';
var VIS_FIELDS = ['skin', 'bgFx', 'pieceStyle', 'sfxStyle', 'boardBg'];
function loadVisual() {
var raw = null;
try { raw = env.storage.get(VIS_KEY); } catch (e) { raw = null; }
if (!raw) return null;
var o = raw;
if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
return (o && typeof o === 'object') ? o : null;
}
function saveVisual(src) {
var s = src || (state && state.save) || {};
var o = {};
for (var i = 0; i < VIS_FIELDS.length; i++) o[VIS_FIELDS[i]] = s[VIS_FIELDS[i]];
try { env.storage.set(VIS_KEY, JSON.stringify(o)); } catch (e) { }
}
function applyVisualTo(s) {
var v = loadVisual();
if (!v) return false;
if (v.skin && C.SKINS && C.SKINS[v.skin]) s.skin = v.skin;
if (v.bgFx && C.BG_FX && C.BG_FX[v.bgFx]) s.bgFx = v.bgFx;
if (v.pieceStyle && C.PIECE_STYLES && C.PIECE_STYLES[v.pieceStyle]) s.pieceStyle = v.pieceStyle;
if (v.sfxStyle && C.SFX_STYLES && C.SFX_STYLES[v.sfxStyle]) s.sfxStyle = v.sfxStyle;
if (v.boardBg && C.BOARD_BG && C.BOARD_BG[v.boardBg]) s.boardBg = v.boardBg;
return true;
}
var AUDIO_KEY = 'tangram_audio_v1';
function loadAudioPrefs() {
var raw = null;
try { raw = env.storage.get(AUDIO_KEY); } catch (e) { raw = null; }
if (!raw) return null;
var o = raw;
if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
return (o && typeof o === 'object') ? o : null;
}
function saveAudioPrefs(src) {
var st = src || (state && state.save && state.save.settings) || {};
try {
env.storage.set(AUDIO_KEY, JSON.stringify({
sfx: st.sfx !== false,
bgm: st.bgm !== false,
haptics: st.haptics !== false
}));
} catch (e) { }
}
function applyAudioPrefsTo(s) {
var a = loadAudioPrefs();
if (!a) return false;
s.settings = s.settings || {};
if (typeof a.sfx === 'boolean') s.settings.sfx = a.sfx;
if (typeof a.bgm === 'boolean') s.settings.bgm = a.bgm;
if (typeof a.haptics === 'boolean') s.settings.haptics = a.haptics;
return true;
}
var WALLET_KEY = 'tangram_wallet_v1';
var WALLET_FIELDS = ['coin', 'energy', 'energyMax', 'energyTs',
'freeEnergyUsed', 'freeEnergyDay', 'hintItems'];
function loadWallet() {
var raw = null;
try { raw = env.storage.get(WALLET_KEY); } catch (e) { raw = null; }
if (!raw) return null;
var o = raw;
if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
return (o && typeof o === 'object') ? o : null;
}
function writeWallet(src) {
var s = src || (state && state.save) || {};
var o = {}, i;
for (i = 0; i < WALLET_FIELDS.length; i++) o[WALLET_FIELDS[i]] = s[WALLET_FIELDS[i]];
try { env.storage.set(WALLET_KEY, JSON.stringify(o)); } catch (e) { }
}
function applyWalletTo(s) {
var w = loadWallet();
if (!w) { writeWallet(s); return false; }
for (var i = 0; i < WALLET_FIELDS.length; i++) {
var f = WALLET_FIELDS[i];
if (w[f] !== undefined && w[f] !== null) s[f] = w[f];
}
return true;
}
var SHOP_KEY = 'tangram_shop_v1';
var SHOP_MAP = { bgfx: 'BG_FX', pstyle: 'PIECE_STYLES', boardbg: 'BOARD_BG' };
function loadShop() {
var raw = null;
try { raw = env.storage.get(SHOP_KEY); } catch (e) { raw = null; }
if (!raw) return null;
var o = raw;
if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
return (o && typeof o === 'object') ? o : null;
}
function writeShop(o) {
try { env.storage.set(SHOP_KEY, JSON.stringify(o || {})); } catch (e) { }
}
function itemPrice(kind, key) {
var m = C[SHOP_MAP[kind]];
var it = m && m[key];
return (it && typeof it.price === 'number') ? it.price : 0;
}
function ownsItem(kind, key) {
var o = loadShop();
var arr = o && o[kind];
return Array.isArray(arr) && arr.indexOf(key) >= 0;
}
function grantItem(kind, key) {
var o = loadShop() || {};
if (!Array.isArray(o[kind])) o[kind] = [];
if (o[kind].indexOf(key) < 0) o[kind].push(key);
writeShop(o);
}
function itemLocked(kind, key) {
return itemPrice(kind, key) > 0 && !ownsItem(kind, key);
}
function seedShop(s) {
if (!loadShop()) writeShop({});
if (s.bgFx && itemPrice('bgfx', s.bgFx) > 0) grantItem('bgfx', s.bgFx);
if (s.pieceStyle && itemPrice('pstyle', s.pieceStyle) > 0) grantItem('pstyle', s.pieceStyle);
if (s.boardBg && itemPrice('boardbg', s.boardBg) > 0) grantItem('boardbg', s.boardBg);
}
var ONLINE_KEY = 'tangram_online_v1';
function loadOnline() {
var raw = null;
try { raw = env.storage.get(ONLINE_KEY); } catch (e) { raw = null; }
if (!raw) return null;
var o = raw;
if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
return (o && typeof o === 'object') ? o : null;
}
function writeOnline(src) {
var s = src || (state && state.save) || {};
var o = {
onlineDay: s.onlineDay || '',
onlineSec: (typeof s.onlineSec === 'number' && isFinite(s.onlineSec)) ? s.onlineSec : 0,
onlineGot: (s.onlineGot && typeof s.onlineGot === 'object') ? s.onlineGot : {}
};
try { env.storage.set(ONLINE_KEY, JSON.stringify(o)); } catch (e) { }
return o;
}
function mergeOnlineInto(out, o) {
if (!o || typeof o !== 'object') return;
if (typeof o.onlineSec === 'number' && isFinite(o.onlineSec) && o.onlineSec > out.onlineSec) {
out.onlineSec = o.onlineSec;
}
var g = o.onlineGot, k;
if (g && typeof g === 'object') { for (k in g) if (g[k]) out.onlineGot[k] = true; }
}
function seedOnline(cur) {
var d = todayKey(), out = { onlineDay: d, onlineSec: 0, onlineGot: {} }, i;
var ks = saveKeys();
for (i = 0; i < ks.length; i++) {
var o = readSaveByKey(ks[i]);
if (o && o.onlineDay === d) mergeOnlineInto(out, o);
}
if (cur && cur.onlineDay === d) mergeOnlineInto(out, cur);
writeOnline(out);
return out;
}
function applyOnlineTo(s) {
var o = loadOnline();
if (!o) o = seedOnline(s);
s.onlineDay = (typeof o.onlineDay === 'string') ? o.onlineDay : '';
s.onlineSec = (typeof o.onlineSec === 'number' && isFinite(o.onlineSec) && o.onlineSec >= 0)
? Math.min(C.ONLINE.maxSec, o.onlineSec) : 0;
var g = (o.onlineGot && typeof o.onlineGot === 'object') ? o.onlineGot : {};
var got = {}, k;
for (k in g) if (g[k]) got[k] = true;
s.onlineGot = got;
return true;
}
var EPOCH_KEY = 'tangram_data_epoch';
var WIPE_PENDING = 'tangram_wipe_pending';
function rawGet(k) { try { return env.storage.get(k); } catch (e) { return null; } }
function rawSet(k, v) { try { env.storage.set(k, v); } catch (e) { } }
function hasLocalProgress() {
var ks = saveKeys(), i, o, lv;
for (i = 0; i < ks.length; i++) {
o = readSaveByKey(ks[i]);
if (!o) continue;
if ((o.unlockedMax || 1) > 1) return true;
for (lv in (o.starOf || {})) if ((o.starOf[lv] || 0) > 0) return true;
if (o.weekQ && o.weekQ.length) return true;
}
var w = loadWallet();
if (w && (w.coin || 0) > (C.ECON.coinInit || 0)) return true;
return false;
}
function wipeEpoch() {
var D = C.DATA || {};
if (!D.epoch) return false;
var okLocal = String(rawGet(EPOCH_KEY)) === String(D.epoch);
var pending = String(rawGet(WIPE_PENDING)) === '1';
if (okLocal) return pending;
if (!pending && !hasLocalProgress()) {
rawSet(EPOCH_KEY, String(D.epoch));
return false;
}
var ks = saveKeys(), i, extra = [WALLET_KEY, ONLINE_KEY, SHOP_KEY];
for (i = 0; i < ks.length; i++) rawSet(ks[i], '');
for (i = 0; i < extra.length; i++) rawSet(extra[i], '');
rawSet(EPOCH_KEY, String(D.epoch));
rawSet(WIPE_PENDING, '1');
return true;
}
function defaultSave() {
var E = C.ECON;
return {
playerId: 'local', starOf: {}, unlockedMax: 1, bestTime: {}, hintUsed: {},
starPaid: {},
settings: { sfx: true, bgm: true },
coin: E.coinInit,
energy: E.energyInit, energyMax: E.energyMax, energyTs: Date.now(),
freeEnergyUsed: 0, freeEnergyDay: '',
onlineDay: '', onlineSec: 0, onlineGot: {},
hintItems: 0,
inviteCount: 0, inviteSeen: 0, inviteGot: [], inviteV: 2,
skin: 'warm',
bgFx: 'classic',
pieceStyle: 'classic',
sfxStyle: 'wood',
boardBg: 'cream',
bgmIdx: 0,
streak: 0,
bestStreak: 0,
streakSeen: [],
resume: null,
profile: null,
authSkipAt: 0,
updatedAt: Date.now()
};
}
function loadSave() {
var raw = null;
try { raw = env.storage.get(SAVE_KEY); } catch (e) { raw = null; }
var s = defaultSave();
if (raw) {
try {
var o = typeof raw === 'string' ? JSON.parse(raw) : raw;
if (o && typeof o === 'object') {
var E = C.ECON;
s.starOf = o.starOf || {};
s.starPaid = (o.starPaid && typeof o.starPaid === 'object') ? o.starPaid : {};
s.unlockedMax = o.unlockedMax || 1;
s.bestTime = o.bestTime || {};
s.hintUsed = o.hintUsed || {};
s.settings = o.settings || { sfx: true, bgm: true };
s.coin = (typeof o.coin === 'number') ? o.coin : E.coinInit;
s.energy = (typeof o.energy === 'number') ? o.energy : E.energyInit;
s.energyMax = (typeof o.energyMax === 'number') ? o.energyMax : E.energyMax;
s.energyTs = (typeof o.energyTs === 'number') ? o.energyTs : Date.now();
s.freeEnergyUsed = (typeof o.freeEnergyUsed === 'number') ? o.freeEnergyUsed : 0;
s.freeEnergyDay = o.freeEnergyDay || '';
s.onlineDay = o.onlineDay || '';
s.onlineSec = (typeof o.onlineSec === 'number') ? o.onlineSec : 0;
s.onlineGot = (o.onlineGot && typeof o.onlineGot === 'object') ? o.onlineGot : {};
s.hintItems = (typeof o.hintItems === 'number') ? o.hintItems : 0;
s.resume = (o.resume && typeof o.resume === 'object' && typeof o.resume.lv === 'number')
? o.resume : null;
var ivV = (o.inviteV | 0);
s.inviteV = 2;
s.inviteCount = ivV >= 2 && (typeof o.inviteCount === 'number')
? Math.max(0, o.inviteCount) : 0;
s.inviteSeen = ivV >= 2 && (typeof o.inviteSeen === 'number')
? Math.max(0, o.inviteSeen) : 0;
s.inviteGot = Array.isArray(o.inviteGot)
? o.inviteGot.filter(function (n) { return typeof n === 'number'; }) : [];
s.profile = (o.profile && typeof o.profile === 'object') ? o.profile : null;
s.authSkipAt = (typeof o.authSkipAt === 'number') ? o.authSkipAt : 0;
s.skin = 'warm';
s.bgFx = (C.BG_FX && C.BG_FX[o.bgFx]) ? o.bgFx : 'classic';
if (s.bgFx === 'geometric') s.bgFx = 'classic';
s.pieceStyle = (C.PIECE_STYLES && C.PIECE_STYLES[o.pieceStyle]) ? o.pieceStyle : 'classic';
s.sfxStyle = (C.SFX_STYLES && C.SFX_STYLES[o.sfxStyle]) ? o.sfxStyle : 'wood';
s.boardBg = (C.BOARD_BG && C.BOARD_BG[o.boardBg]) ? o.boardBg : 'cream';
s.bgmIdx = (typeof o.bgmIdx === 'number') ? o.bgmIdx : 0;
s.streak = (typeof o.streak === 'number') ? o.streak : 0;
s.bestStreak = (typeof o.bestStreak === 'number')
? o.bestStreak : Math.max(0, s.streak);
s.streakSeen = Array.isArray(o.streakSeen)
? o.streakSeen.map(String) : [];
}
} catch (e) { }
}
try {
var curSig = LEVELS.map(function (l) { return l.name || ''; });
if (Array.isArray(s.lvSig) && s.lvSig.length &&
s.lvSig.join('|') !== curSig.join('|')) {
var oldSig = s.lvSig;
var mapOld2New = {};
for (var ni2 = 0; ni2 < curSig.length; ni2++) {
var oi2 = oldSig.indexOf(curSig[ni2]);
if (oi2 >= 0 && mapOld2New[oi2] === undefined) mapOld2New[oi2] = ni2;
}
var remapObj = function (src) {
var out = {};
for (var k in src) {
var oi3 = parseInt(k, 10) - 1;
if (isNaN(oi3) || mapOld2New[oi3] === undefined) continue;
out[String(mapOld2New[oi3] + 1)] = src[k];
}
return out;
};
s.starOf = remapObj(s.starOf || {});
s.starPaid = remapObj(s.starPaid || {});
s.bestTime = remapObj(s.bestTime || {});
s.hintUsed = remapObj(s.hintUsed || {});
var newUnlocked = 1;
for (var oi4 = 0; oi4 < (s.unlockedMax || 1); oi4++) {
if (mapOld2New[oi4] === undefined) continue;
newUnlocked = Math.max(newUnlocked, mapOld2New[oi4] + 2);
}
s.unlockedMax = Math.min(curSig.length, newUnlocked);
}
s.lvSig = curSig;
} catch (e2) { }
var maxLv = LEVELS.length;
if (s.unlockedMax > maxLv) s.unlockedMax = maxLv;
if (s.unlockedMax < 1) s.unlockedMax = 1;
var OLD_STAR_COIN = [2, 3, 5];
var NEW_TOTALS = C.ECON.starReward;
for (var k in s.starOf) {
if (!(Number(k) >= 1 && Number(k) <= maxLv)) {
delete s.starOf[k];
delete s.starPaid[k];
continue;
}
var pst = s.starOf[k] || 0;
if (typeof s.starPaid[k] !== 'number') {
s.starPaid[k] = pst > 0 ? (OLD_STAR_COIN[pst - 1] || 0) : 0;
}
var cap0 = pst > 0 ? (NEW_TOTALS[pst - 1] || 0) : 0;
if (s.starPaid[k] > cap0) s.starPaid[k] = cap0;
}
var seen = [], seenMap = {};
for (var si = 0; si < s.streakSeen.length; si++) {
var sk2 = String(s.streakSeen[si]);
if (!(Number(sk2) >= 1 && Number(sk2) <= maxLv)) continue;
if (seenMap[sk2]) continue;
seenMap[sk2] = 1;
seen.push(sk2);
}
s.streakSeen = seen;
if (!applyVisualTo(s)) s.bgFx = 'classic';
if (s.bgFx === 'geometric') s.bgFx = 'classic';
if (!applyAudioPrefsTo(s)) saveAudioPrefs(s.settings);
applyWalletTo(s);
applyOnlineTo(s);
seedShop(s);
return s;
}
function writeLocal(keepTs) {
if (!keepTs) state.save.updatedAt = Date.now();
try { env.storage.set(SAVE_KEY, JSON.stringify(state.save)); } catch (e) { }
writeWallet(state.save);
writeOnline(state.save);
saveAudioPrefs(state.save.settings);
}
function persist() {
state.dirty = true;
writeLocal();
cloudPush(false);
}
var CLOUD = env.cloud || null;
function cloudOn() { return !!(CLOUD && CLOUD.enabled && CLOUD.enabled()); }
var PROFILE = env.profile || null;
function profileOn() { return !!(PROFILE && (!PROFILE.enabled || PROFILE.enabled())); }
function profileCanAuth() { return !!(PROFILE && PROFILE.canAuth && PROFILE.canAuth()); }
function meNick() {
return state.me.nick || state.net.nick || (C.PLAYER.defaultName + '玩家');
}
function meAvatarUrl() { return state.me.avatar || ''; }
function applyProfile(p, push) {
if (!p) return false;
var changed = false;
if (p.nick && p.nick !== state.me.nick) { state.me.nick = p.nick; changed = true; }
if (p.avatar !== undefined && (p.avatar || '') !== state.me.avatar) {
state.me.avatar = p.avatar || ''; changed = true;
}
if (p.src && p.src !== state.me.src) { state.me.src = p.src; changed = true; }
if (p.auth !== undefined && !!p.auth !== !!state.me.auth) { state.me.auth = !!p.auth; changed = true; }
state.net.nick = meNick();
if (!changed) return false;
state.dirty = true;
state.save.profile = { nick: meNick(), avatar: meAvatarUrl(), src: state.me.src, auth: !!state.me.auth };
if (push === false) return true;
if (push === 'local') writeLocal();
else {
state.rankProfileDirty = true;
invalidateRankCaches();
persist(); cloudPush(true);
}
return true;
}
function invalidateRankCaches() {
for (var k in state.rankCache) {
if (Object.prototype.hasOwnProperty.call(state.rankCache, k)) delete state.rankCache[k];
}
try {
var storeKey = (C.RANK && C.RANK.cacheKey) || 'tangram_rank_cache_v1';
rawSet(storeKey, '{}');
} catch (e) {}
}
function profileStateText() {
if (!profileOn()) return '';
if (state.me.busy) return '正在读取微信资料…';
if (state.me.err) return state.me.err;
if (state.me.auth) return '微信昵称头像已授权';
if (state.me.src === 'custom') return '自定义昵称 · 未授权微信资料';
if (profileCanAuth()) return '未授权 · 点下方按钮使用微信资料';
return '';
}
function cssRect(cx, cy, w, h) {
var p = uiPoint(cx, cy);
var u = uiScale();
return {
left: view.ox + (p[0] - w * u / 2) * view.scale,
top: view.oy + (p[1] - h * u / 2) * view.scale,
width: w * u * view.scale,
height: h * u * view.scale
};
}
function syncProfileButton() {
if (!PROFILE || !PROFILE.place) return;
var r0 = state.authBtnRect;
var need = state.overlay === 'auth' && r0 && profileCanAuth() && !state.me.auth;
if (!need) { hideProfileButton(); return; }
var P = C.PLAYER;
var r = cssRect(r0.x, r0.y, r0.w, r0.h);
r.label = P.authLabel;
r.fontSize = Math.round(28 * view.scale * uiScale());
try { PROFILE.place(r); } catch (e) { }
}
function hideProfileButton() {
if (PROFILE && PROFILE.hide) { try { PROFILE.hide(); } catch (e) {} }
}
function requestProfile() {
if (!profileOn()) { toast('当前环境读不到微信资料'); return; }
if (state.me.busy) return;
state.me.busy = true;
state.me.err = '';
PROFILE.request(function (err, p) {
state.me.busy = false;
if (err) {
state.me.err = (err && err.msg) || '读取失败';
toast(state.me.err);
syncProfileButton();
return;
}
applyProfile(p);
if (state.me.auth && state.overlay === 'auth') {
state.overlay = state.authBackToRank ? 'rank' : null;
state.authBackToRank = false;
hideProfileButton();
}
syncProfileButton();
});
}
function renameProfile() {
if (!PROFILE || !PROFILE.rename) { toast('当前环境不支持改昵称'); return; }
PROFILE.rename(meNick(), function (err, nick) {
if (err || !nick) return;
var n = String(nick).replace(/[\r\n\t]/g, ' ').trim().slice(0, C.PLAYER.nickMax);
if (!n || n === state.me.nick) return;
applyProfile({ nick: n, avatar: state.me.avatar, src: 'custom', auth: !!state.me.auth });
syncProfileButton();
});
}
function imgHQ() {
try { ctx.imageSmoothingEnabled = true; } catch (e) {}
try { ctx.imageSmoothingQuality = 'high'; } catch (e2) {}
}
function drawAvatar(cx, cy, r, nick, url, color) {
var img = (url && PROFILE && PROFILE.imageOf) ? PROFILE.imageOf(url) : null;
var side = r * 2, cr = Math.round(side * 0.22);
if (img) {
ctx.save();
rr(cx - r, cy - r, side, side, cr); ctx.clip();
imgHQ();
try { ctx.drawImage(img, cx - r, cy - r, side, side); ctx.restore(); return; }
catch (e) { ctx.restore(); }
}
rr(cx - r, cy - r, side, side, cr);
ctx.fillStyle = color || COL.gold; ctx.fill();
text((nick || '?').slice(0, 1), cx, cy + 1, Math.round(r * 1.02), '#FFFFFF', 'center', '700');
}
function saveKeys() {
var ks = [C.SAVE_KEY];
if (SETS && SETS.tangram7 && SETS.tangram7.saveKey && SETS.tangram7.saveKey !== C.SAVE_KEY) {
ks.push(SETS.tangram7.saveKey);
}
return ks;
}
function readSaveByKey(k) {
try {
var raw = env.storage.get(k);
if (!raw) return null;
var o = typeof raw === 'string' ? JSON.parse(raw) : raw;
return (o && typeof o === 'object') ? o : null;
} catch (e) { return null; }
}
function writeSaveByKey(k, o) {
try { env.storage.set(k, JSON.stringify(o)); } catch (e) {}
}
function starsOfSave(o) {
var n = 0;
for (var k in (o.starOf || {})) n += o.starOf[k] || 0;
return n;
}
function mergeSave(a, b) {
if (!a) return b;
if (!b) return a;
var newer = ((b.updatedAt || 0) > (a.updatedAt || 0)) ? b : a;
var out = {}, k;
for (k in a) out[k] = a[k];
for (k in b) out[k] = b[k];
out.coin = newer.coin;
out.energy = newer.energy;
out.energyTs = newer.energyTs;
out.settings = newer.settings || out.settings;
out.skin = 'warm';
out.starOf = {};
var lv;
for (lv in (a.starOf || {})) out.starOf[lv] = a.starOf[lv] || 0;
for (lv in (b.starOf || {})) out.starOf[lv] = Math.max(out.starOf[lv] || 0, b.starOf[lv] || 0);
out.starPaid = {};
for (lv in (a.starPaid || {})) out.starPaid[lv] = a.starPaid[lv] || 0;
for (lv in (b.starPaid || {})) out.starPaid[lv] = Math.max(out.starPaid[lv] || 0, b.starPaid[lv] || 0);
out.unlockedMax = Math.max(a.unlockedMax || 1, b.unlockedMax || 1);
out.streak = (newer.streak || 0);
out.streakSeen = (newer.streakSeen || []).slice();
out.bestStreak = Math.max(a.bestStreak || 0, b.bestStreak || 0);
out.onlineDay = a.onlineDay || '';
out.onlineSec = a.onlineSec || 0;
out.onlineGot = a.onlineGot || {};
out.hintItems = (newer.hintItems || 0);
out.resume = newer.resume || null;
out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
applyVisualTo(out);
if (!applyAudioPrefsTo(out)) saveAudioPrefs(out.settings);
applyOnlineTo(out);
return out;
}
function collectCloud() {
writeLocal();
var sets = {}, ks = saveKeys(), i, gOn = loadOnline();
for (i = 0; i < ks.length; i++) {
var o = readSaveByKey(ks[i]);
if (!o) continue;
if (gOn) {
o.onlineDay = gOn.onlineDay || '';
o.onlineSec = gOn.onlineSec || 0;
o.onlineGot = gOn.onlineGot || {};
}
sets[ks[i]] = o;
}
var stars = 0, cleared = 0, best = state.save.bestStreak || 0, sk, lv;
for (sk in sets) {
for (lv in (sets[sk].starOf || {})) {
var v = sets[sk].starOf[lv] || 0;
if (v > 0) { cleared++; stars += v; }
}
if ((sets[sk].bestStreak || 0) > best) best = sets[sk].bestStreak || 0;
}
var qs = [], qSeen = {}, qs0, qi0, ev0, qk0;
for (sk in sets) {
qs0 = sets[sk].weekQ || [];
for (qi0 = 0; qi0 < qs0.length; qi0++) {
ev0 = qs0[qi0];
if (!ev0 || !ev0.uid) continue;
qk0 = ev0.uid + '|' + (ev0.rev | 0) + '|' + ev0.day;
if (qSeen[qk0]) continue;
qSeen[qk0] = 1;
qs.push(ev0);
}
}
return {
sets: sets,
stats: { stars: stars, cleared: cleared, streak: best,
weekEvents: qs.slice(0, 40),
weekStars: (function () { try { return weekStats().stars; } catch (e) { return 0; } })(),
weekCleared: (function () { try { return weekStats().cleared; } catch (e) { return 0; } })() },
profile: { nick: meNick(), avatar: meAvatarUrl(), src: state.me.src, auth: !!state.me.auth }
};
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function dayKeyCN(t) {
var d = new Date((t || Date.now()) + 8 * 3600 * 1000);
return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}
function weekKeyCN(t) {
var d = new Date((t || Date.now()) + 8 * 3600 * 1000);
var day = d.getUTCDay() || 7;
var thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day));
var y0 = Date.UTC(thu.getUTCFullYear(), 0, 1);
var wk = Math.ceil(((thu - y0) / 86400000 + 1) / 7);
return thu.getUTCFullYear() + '-W' + pad2(wk);
}
function lvUid(lv) { return (lv && (lv.uid || String(lv.id || ''))) || ''; }
function weekLedger() {
var s = state.save, wk = weekKeyCN();
if (s.weekWeek !== wk) { s.weekWeek = wk; s.weekSeen = {}; }
if (!s.weekSeen) s.weekSeen = {};
return s.weekSeen;
}
function weekStats() {
weekLedger();
var ks = saveKeys(), wk = weekKeyCN(), i, dk, u, seen, o;
var sum = 0, uids = {};
for (i = 0; i < ks.length; i++) {
o = (ks[i] === SAVE_KEY) ? state.save : readSaveByKey(ks[i]);
if (!o || !o.weekSeen || o.weekWeek !== wk) continue;
seen = o.weekSeen;
for (dk in seen) for (u in seen[dk]) {
sum += seen[dk][u] | 0;
uids[ks[i] + '#' + u] = 1;
}
}
var n = 0;
for (u in uids) n++;
return { stars: sum, cleared: n };
}
function recordWeekWin(lv, stars) {
if (!lv || !stars) return false;
var seen = weekLedger(), dk = dayKeyCN();
var day = seen[dk] || (seen[dk] = {});
var u = lvUid(lv);
if (!u) return false;
if ((day[u] | 0) >= stars) return false;
day[u] = stars;
var s = state.save;
if (!s.weekQ) s.weekQ = [];
s.weekQ.push({ uid: u, rev: (lv.rev | 0) || 1, stars: stars | 0, day: dk });
if (s.weekQ.length > 40) s.weekQ = s.weekQ.slice(-40);
return true;
}
function friendStats() {
var st = myStats(), wk = weekStats();
return { cleared: st.cleared, streak: st.streak, stars: st.stars, weekStars: wk.stars };
}
function myStats() {
var ks = saveKeys(), i, stars = 0, cleared = 0, best = 0, o;
for (i = 0; i < ks.length; i++) {
o = (ks[i] === SAVE_KEY) ? state.save : readSaveByKey(ks[i]);
if (!o) continue;
for (var lv in (o.starOf || {})) {
var v = o.starOf[lv] || 0;
if (v > 0) { cleared++; stars += v; }
}
if ((o.bestStreak || 0) > best) best = o.bestStreak || 0;
}
return { stars: stars, cleared: cleared, streak: best };
}
function publishFriend() {
if (!env.friend || !env.friend.publish) return;
try { env.friend.publish(friendStats()); } catch (e) { }
}
var pushTimer = null, pushing = false, pushAgain = false;
function cloudPush(immediate) {
if (!cloudOn() || !state.net.ready) return;
if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
if (immediate) { doCloudPush(); return; }
pushTimer = setTimeout(doCloudPush, C.CLOUD.pushDebounceMs || 3500);
}
function doCloudPush() {
if (!cloudOn() || !state.net.ready) return;
if (pushing) { pushAgain = true; return; }
pushing = true;
state.net.syncing = true;
var payload = collectCloud();
var sent = payload.stats.weekEvents || [];
CLOUD.save(payload, function (err, res) {
pushing = false;
state.net.syncing = false;
if (pushAgain) { pushAgain = false; cloudPush(true); }
if (err) { state.net.err = String((err && err.msg) || err); return; }
state.net.err = '';
state.net.ts = Date.now();
if (res && res.me) state.rankMe = res.me;
if (res && res.weekResetAt) state.rankMeta.nextResetAt = res.weekResetAt;
if (state.overlay === 'rank' && state.rankTab !== 1 &&
(state.rankTab === 2 || state.rankProfileDirty)) {
if (state.rankProfileDirty) state.rankInflight = null;
delete state.rankCache[rankCacheKey(state.rankTab)];
cloudRank(state.rankTab, true);
}
if (state.rankProfileDirty) state.rankProfileDirty = false;
if (sent.length) {
var done = null;
if (res && res.weekApplied) {
done = {};
for (var ai = 0; ai < res.weekApplied.length; ai++) done[res.weekApplied[ai]] = 1;
}
var kq = saveKeys(), cleaned = false, ki, ksave, kq0, kkeep, kj, kev, kkey;
for (ki = 0; ki < kq.length; ki++) {
ksave = (kq[ki] === SAVE_KEY) ? state.save : readSaveByKey(kq[ki]);
if (!ksave || !ksave.weekQ || !ksave.weekQ.length) continue;
kq0 = ksave.weekQ; kkeep = [];
for (kj = 0; kj < kq0.length; kj++) {
kev = kq0[kj];
kkey = kev.uid + '|' + (kev.rev | 0) + '|' + kev.day;
if (done ? !done[kkey] : sent.indexOf(kev) < 0) kkeep.push(kev);
}
if (kkeep.length !== kq0.length) {
ksave.weekQ = kkeep;
cleaned = true;
if (kq[ki] !== SAVE_KEY) writeSaveByKey(kq[ki], ksave);
}
}
if (cleaned) persist();
}
});
}
function cloudPull() {
if (!cloudOn()) return;
CLOUD.load(function (err, remote) {
state.net.ready = true;
if (err || !remote || !remote.sets) return;
var changed = false, k, bestMerged = null, bestTs = -1;
for (k in remote.sets) {
var l = readSaveByKey(k), m = mergeSave(l, remote.sets[k]);
if (!l || (m.updatedAt || 0) > (l.updatedAt || 0) ||
(m.unlockedMax || 0) > (l.unlockedMax || 0) ||
starsOfSave(m) > starsOfSave(l)) {
writeSaveByKey(k, m);
changed = true;
}
if ((m.updatedAt || 0) > bestTs) { bestTs = m.updatedAt || 0; bestMerged = m; }
}
if (bestMerged) writeWallet(bestMerged);
if (changed) {
state.save = loadSave();
initSkin();
applyAudio();
}
publishFriend();
cloudPush(true);
});
}
function rankCacheKey(tab) {
return String(tab);
}
function rankCacheOf(tab) {
var d = state.rankCache[rankCacheKey(tab)];
if (!d) return null;
if (tab === 2) {
if (!d.weekKey || d.weekKey !== weekKeyCN()) return null;
if (state.rankMeta.weekKey && d.weekKey !== state.rankMeta.weekKey) return null;
}
return d;
}
var RANK_CACHE_STORE = (C.RANK && C.RANK.cacheKey) || 'tangram_rank_cache_v1';
function rankCacheTrim(d) {
if (!d || !d.list) return null;
var rows = d.list.slice(0, (C.RANK && C.RANK.topN) || 100);
return {
list: rows, me: d.me || null,
nextResetAt: d.nextResetAt || 0, weekKey: d.weekKey || '',
totalPlayers: d.totalPlayers || 0
};
}
function rankCacheLoad() {
if (!cloudOn()) return;
var raw = rawGet(RANK_CACHE_STORE), o = null;
if (!raw) return;
try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
if (!o || typeof o !== 'object') return;
var nowWeek = weekKeyCN();
for (var k in o) {
var d = rankCacheTrim(o[k]);
if (!d || !d.list.length) continue;
if (k === '2' && (!d.weekKey || d.weekKey !== nowWeek)) continue;
state.rankCache[k] = d;
if (k === '2' && d.weekKey && !state.rankMeta.weekKey) {
state.rankMeta.weekKey = d.weekKey;
state.rankMeta.nextResetAt = d.nextResetAt || 0;
}
}
}
function rankCacheSave() {
if (!cloudOn()) return;
var out = {}, n = 0, k, d;
for (k in state.rankCache) {
d = rankCacheTrim(state.rankCache[k]);
if (!d || !d.list.length) continue;
out[k] = d;
if (++n >= 4) break;
}
try { rawSet(RANK_CACHE_STORE, JSON.stringify(out)); } catch (e) { }
}
function cloudRank(tab, force) {
if (!cloudOn()) { state.rankLoading = false; return; }
var now = Date.now(), f = state.rankInflight;
if (f && f.tab === tab && now - f.at < 800) {
state.rankLoading = true;
state.rankWaitFrom = f.at;
if (state.rankTab === tab) state.rankErr = '';
return;
}
state.rankFetchAt = now;
var seq = ++state.rankSeq, ck = rankCacheKey(tab);
state.rankLoading = true;
state.rankWaitFrom = now;
if (state.rankTab === tab) state.rankErr = '';
state.rankInflight = { tab: tab, seq: seq, at: now };
var done = false;
function settle(err, res) {
if (done) return;
done = true;
if (seq !== state.rankSeq) {
if (!err && res && !state.rankCache[ck]) state.rankCache[ck] = res;
return;
}
state.rankInflight = null;
state.rankLoading = false;
if (err) {
if (state.rankTab === tab) {
var cachedErr = rankCacheOf(tab);
if (cachedErr && cachedErr.list && cachedErr.list.length) {
state.rankList = cachedErr;
state.rankListTab = tab;
state.rankErr = '';
toast('更新失败，显示上次数据');
} else {
state.rankErr = (err && err.msg) || '网络异常';
state.rankList = null;
state.rankListTab = tab;
}
state.dirty = true;
}
return;
}
var data = res || { list: [], me: null };
state.rankCache[ck] = data;
state.rankNote = data.note || '';
if (data.nextResetAt) state.rankMeta.nextResetAt = data.nextResetAt;
if (data.weekKey) state.rankMeta.weekKey = data.weekKey;
if (data.me && tab === 2) {
state.rankMeta.weekStars = data.me.v || 0;
state.rankMeta.weekCleared = data.me.v2 || 0;
if (!(data.me.v | 0) && !state.weekHealed) {
var wkLocal = 0;
try { wkLocal = weekStats().stars; } catch (e) { wkLocal = 0; }
if (wkLocal > 0) {
state.weekHealed = true;
cloudPush(true);
try {
setTimeout(function () {
if (state.rankTab === 2) cloudRank(2);
else delete state.rankCache[rankCacheKey(2)];
}, 2000);
} catch (e2) { }
}
}
}
state.dirty = true;
if (state.rankTab === tab) { state.rankList = data; state.rankListTab = tab; }
rankCacheSave();
}
var attempt = 0, fired = false, wd = null;
function clearWatch() { if (wd) { clearTimeout(wd); wd = null; } }
function attemptCall() {
if (done) return;
attempt++;
fired = false;
clearWatch();
if (state.rankInflight && state.rankInflight.seq === seq) state.rankInflight.at = Date.now();
CLOUD.rank(tab, function (err, res) {
if (done || fired) return;
fired = true;
clearWatch();
settle(err, res);
});
try {
wd = setTimeout(function () {
if (done || fired) return;
fired = true;
if (attempt < 2 && seq === state.rankSeq) {
attemptCall();
} else {
settle({ msg: '请求超时，点「重新加载」再试' });
}
}, (C.RANK && C.RANK.fetchTimeout) || 6000);
if (wd && wd.unref) wd.unref();
} catch (e3) { }
}
attemptCall();
}
function selectRankTab(tab, force) {
state.rankTab = tab;
state.rankErr = '';
state.rankLoading = false;
state.rankPaintSig = '';
state.rankScroll = 0;
state.rankScrollMax = 0;
if (tab === 1) {
state.rankListTab = 1;
state.rankScrollMax = 0;
openFriendRankGated(force);
state.dirty = true;
return;
}
state.rankList = rankCacheOf(tab);
state.rankListTab = tab;
state.dirty = true;
cloudRank(tab, force);
}
function friendOn() {
return !!(env.friend && env.friend.available && env.friend.available());
}
function openFriendRank(force) {
if (!friendOn()) return;
var L = C.RANK.list, V = rankView();
var box = friendBlit();
state.friendT = Date.now();
state.friendRankInfo = null;
var fs = friendStats();
var PAD = (C.RANK.friend && C.RANK.friend.pad) || 0;
try {
env.friend.show({
w: L.w, h: V.h, card: friendCardH(), k: box.k, scrollY: 0, pad: PAD,
pw: box.dw, ph: box.dh,
ss: (C.RANK.friend && C.RANK.friend.ss) || 1,
reload: !!force,
pal: {
text: COL.text, sub: COL.textSub, rowBg: COL.surface,
rowText: COL.textOnSurface || COL.text,
rowSub: COL.textOnChip || COL.textSub,
me: COL.surfaceHi, meText: COL.accentText,
gold: COL.gold, line: COL.line,
ink0: (C.RANK.starInk && C.RANK.starInk[0]) || '#B2731A',
ink1: (C.RANK.starInk && C.RANK.starInk[1]) || '#6C7B8A',
ink2: (C.RANK.starInk && C.RANK.starInk[2]) || '#96522A',
ink3: (C.RANK.starInk && C.RANK.starInk[3]) || '#8C7A63'
},
me: { openid: state.net.openid || '', nick: meNick(), avatar: meAvatarUrl(),
cleared: fs.cleared, stars: fs.stars, weekStars: fs.weekStars, streak: fs.streak }
});
} catch (e) { }
}
function openFriendRankGated(force) {
var P = env.privacy;
if (!P || !P.ensure) { openFriendRank(force); return; }
try {
P.ensure(function () { openFriendRank(force); });
} catch (e) { openFriendRank(force); }
}
function applyFriendRankInfo(info) {
if (!info || state.rankTab !== 1) return;
state.friendRankInfo = info;
state.rankPaintSig = '';
state.dirty = true;
}
function netText() {
if (state.net.ready && (state.net.nick || state.me.nick)) {
return state.net.syncing ? '同步中…' : ('已同步 · ' + meNick());
}
if (!cloudOn()) return '未开启（纯本地）';
if (state.net.err) return '同步失败：' + state.net.err;
return state.net.ready ? '已登录' : '正在登录…';
}
function todayKey() {
var d = new Date();
return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}
function clampN(n, a, b) { return Math.max(a, Math.min(b, n)); }
function totalStars() {
var n = 0;
for (var k in state.save.starOf) n += state.save.starOf[k] || 0;
return n;
}
function syncEnergy(silent) {
var E = C.ECON, s = state.save;
if (!s) return;
var now = Date.now();
if ((s.energy || 0) < s.energyMax) {
var el = (now - (s.energyTs || now)) / 1000;
var n = Math.floor(el / E.energyRecoverSec);
if (n > 0) {
var gained = Math.min(n, s.energyMax - s.energy);
s.energy += gained;
s.energyTs = s.energyTs + gained * E.energyRecoverSec * 1000;
if (s.energy >= s.energyMax) s.energyTs = now;
persist();
}
} else {
s.energyTs = now;
}
}
function toast(t) { state.toast = { text: t, t: 0 }; }
function addCoin(n, why) {
var s = state.save; if (!s) return;
s.coin = Math.max(0, (s.coin || 0) + n);
persist();
}
function addEnergy(n, why, overflow) {
var s = state.save; if (!s) return;
var was = s.energy || 0;
s.energy = overflow ? (was + n) : Math.min(s.energyMax, was + n);
if (was >= s.energyMax) s.energyTs = Date.now();
persist();
var got = s.energy - was;
}
function spendEnergy() {
var E = C.ECON, s = state.save;
syncEnergy(true);
if ((s.energy || 0) < E.energyCostLevel) return false;
var wasFull = s.energy >= s.energyMax;
s.energy -= E.energyCostLevel;
if (wasFull) s.energyTs = Date.now();
persist();
return true;
}
function timeLimitOf(lv) {
var T = C.TIMER;
if (T.fixedSec > 0) return T.fixedSec;
if (lv && typeof lv.timeLimit === 'number' && lv.timeLimit > 0) {
return clampN(lv.timeLimit, T.minSec, T.maxSec);
}
var pt = (lv && lv.parTime) || 60;
return clampN(Math.round(pt * T.parFactor), T.minSec, T.maxSec);
}
function heartsOf(left, limit) {
if (left <= 0) return 0;
var r = left / (limit || 1);
return r > 2 / 3 ? 3 : (r > 1 / 3 ? 2 : 1);
}
function freeEnergyUsedToday() {
var s = state.save, d = todayKey();
if (s.freeEnergyDay !== d) { s.freeEnergyDay = d; s.freeEnergyUsed = 0; persist(); }
return s.freeEnergyUsed || 0;
}
function freeEnergyLeft() {
return Math.max(0, C.ECON.freeEnergyPerDay - freeEnergyUsedToday());
}
function grantFreeEnergy(byAd) {
var E = C.ECON, s = state.save;
if (freeEnergyLeft() <= 0) { toast('今日次数已用完'); return false; }
s.freeEnergyUsed = (s.freeEnergyUsed || 0) + 1;
var n = byAd ? E.freeEnergyShare * E.freeEnergyAdMul : E.freeEnergyShare;
addEnergy(n, byAd ? '看广告' : '分享获得', !!byAd);
return true;
}
function onlineRoll() {
var s = state.save; if (!s) return false;
var d = todayKey();
if (s.onlineDay === d) return false;
s.onlineDay = d;
s.onlineSec = 0;
s.onlineGot = {};
return true;
}
function onlineSync() {
var s = state.save; if (!s) return false;
var rolled = onlineRoll();
if (!state.onlineMark) return rolled;
var now = Date.now();
var el = (now - state.onlineMark) / 1000;
state.onlineMark = now;
if (el > 300) el = 300;
if (el > 0) s.onlineSec = Math.min(C.ONLINE.maxSec, (s.onlineSec || 0) + el);
return rolled;
}
function onlineSecNow() {
onlineSync();
return Math.max(0, Math.floor(state.save.onlineSec || 0));
}
function onlineClock(sec) {
sec = Math.max(0, Math.floor(sec));
var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
function p2(n) { return (n < 10 ? '0' : '') + n; }
return h > 0 ? (h + ':' + p2(m) + ':' + p2(ss)) : (p2(m) + ':' + p2(ss));
}
function onlineTierList() {
var sec = onlineSecNow(), got = state.save.onlineGot || {}, out = [];
var T = C.ONLINE.tiers;
for (var i = 0; i < T.length; i++) {
var t = T[i];
out.push({
id: t.id, at: t.at, label: t.label,
energy: t.energy || 0, coin: t.coin || 0, hint: t.hint || 0,
got: !!got[t.id],
ready: !got[t.id] && sec >= t.at,
left: Math.max(0, t.at - sec)
});
}
return out;
}
function onlineClaimCount() {
var arr = onlineTierList(), n = 0;
for (var i = 0; i < arr.length; i++) if (arr[i].ready) n++;
return n;
}
function onlineClaim(id) {
var arr = onlineTierList(), t = null;
for (var i = 0; i < arr.length; i++) if (arr[i].id === id) t = arr[i];
if (!t) return false;
if (t.got) { toast('这一档已经领过了'); return false; }
if (!t.ready) { toast('还差 ' + onlineClock(t.left) + ' 才能领'); return false; }
var s = state.save;
var got = s.onlineGot || (s.onlineGot = {});
got[id] = true;
if (t.coin) s.coin = (s.coin || 0) + t.coin;
if (t.energy) s.energy = (s.energy || 0) + t.energy;
if (t.hint) s.hintItems = (s.hintItems || 0) + t.hint;
persist();
env.audio.play('sfx_mul');
return true;
}
function canTakeHint() {
if (state.page !== 'play' || state.win) return false;
if (state.tut && !state.free) { toast('教学关不用买提示，照着屏幕上的指令做就行'); return false; }
if (state.hint) {
var hst0 = null, lv0 = LEVELS[state.levelIdx];
for (var c0 = 0; c0 < lv0.solution.length; c0++) {
if (lv0.solution[c0].id === state.hint.id) hst0 = lv0.solution[c0];
}
if (hst0 && !slotCovered(hst0)) {
return false;
}
}
if (!(state.free ? pickFreeHintPiece() : pickHintPiece())) return false;
return true;
}
function useHintItem() {
var s = state.save;
if ((s.hintItems || 0) <= 0) { toast(C.HINT.itemName + '不足'); return; }
if (!canTakeHint()) return;
s.hintItems -= 1;
persist();
useHint();
}
function onlineTick(dt) {
var s = state.save; if (!s) return;
if (!state.onlineMark) { state.onlineMark = Date.now(); return; }
if (onlineRoll()) { state.onlineSaveT = 0; writeLocal(true); }
onlineSync();
state.onlineSaveT += dt;
if (state.onlineSaveT >= (C.ONLINE.persistSec || 15) * 1000) {
state.onlineSaveT = 0;
writeLocal(true);
}
}
var BASE_COL = {};
for (var _bk in C.COLORS) BASE_COL[_bk] = C.COLORS[_bk];
function refreshPalette() {
var k, sk;
for (k in BASE_COL) COL[k] = BASE_COL[k];
var key = state.save.skin || 'warm';
sk = C.SKINS[key];
if (!sk) { key = 'warm'; state.save.skin = key; sk = C.SKINS.warm; }
state.darkSkin = !!sk.dark;
if (state.darkSkin && C.DARK_PAL) { for (k in C.DARK_PAL) COL[k] = C.DARK_PAL[k]; }
for (k in sk) { if (k !== 'name' && k !== 'dark') COL[k] = sk[k]; }
var fxKey = state.save.bgFx;
if (!C.BG_FX || !C.BG_FX[fxKey]) { fxKey = 'classic'; state.save.bgFx = fxKey; }
var fx = C.BG_FX && C.BG_FX[fxKey];
state.darkFx = !!(fx && fx.dark);
if (state.darkFx && C.DARK_PAL) {
for (k in C.DARK_PAL) COL[k] = C.DARK_PAL[k];
}
state.darkUi = !!(state.darkSkin || state.darkFx);
clearGrads();
clearTextW();
}
function applySkin(key) {
var sk = C.SKINS[key];
if (!sk) return;
state.save.skin = key;
refreshPalette();
saveVisual();
persist();
}
var QUALITY = [
{ shadow: 0, particles: 0.45, fps: 30 },
{ shadow: 0.55, particles: 0.7, fps: 0 },
{ shadow: 1, particles: 1, fps: 0 }
];
state.quality = { tier: 2, shadow: 1, particles: 1, fps: 0 };
function initQuality() {
var d = (env.device && env.device()) || {};
var t = d.tier;
if (typeof t !== 'number') {
var bl = d.benchmarkLevel;
t = (typeof bl === 'number' && bl > 0) ? (bl < 10 ? 0 : bl < 20 ? 1 : 2) : 2;
}
t = Math.max(0, Math.min(2, t | 0));
var q = QUALITY[t];
state.quality = { tier: t, shadow: q.shadow, particles: q.particles, fps: q.fps };
if (q.fps && env.setFps) { try { env.setFps(q.fps); } catch (e) {} }
}
function qShadow(v) { return v * (state.quality ? state.quality.shadow : 1); }
function qParticles(n) { return Math.max(1, Math.round(n * (state.quality ? state.quality.particles : 1))); }
var GRADS = {}, GRAD_N = 0;
function grad(key, build) {
var g = GRADS[key];
if (!g) {
if (GRAD_N > 300) { GRADS = {}; GRAD_N = 0; }
g = GRADS[key] = build();
GRAD_N++;
}
return g;
}
function clearGrads() { GRADS = {}; GRAD_N = 0; }
var TWM = {}, TWM_N = 0;
function meas(str) {
var s = String(str === undefined || str === null ? '' : str);
var k = (ctx.font || '') + '|' + s;
var v = TWM[k];
if (v === undefined) {
if (TWM_N > 400) { TWM = {}; TWM_N = 0; }
v = TWM[k] = ctx.measureText ? ctx.measureText(s).width : 0;
TWM_N++;
}
return v;
}
function clearTextW() { TWM = {}; TWM_N = 0; }
function gcHint() { try { if (env.gc) env.gc(); } catch (e) {} }
function trimMemory() {
clearGrads();
clearTextW();
state.fxParts = null;
state.dirty = true;
}
function initSkin() {
refreshPalette();
state.fxParts = null;
state.save.sfxStyle = 'wood';
if (env.audio && env.audio.setSfxStyle) env.audio.setSfxStyle('wood');
}
function applyBgFx(key) {
if (!C.BG_FX || !C.BG_FX[key]) return;
state.save.bgFx = key;
state.fxParts = null;
refreshPalette();
saveVisual();
persist();
}
function applyPieceStyle(key) {
if (!C.PIECE_STYLES || !C.PIECE_STYLES[key]) return;
state.save.pieceStyle = key;
saveVisual();
persist();
}
function applyBoardBg(key) {
if (!C.BOARD_BG || !C.BOARD_BG[key]) return;
state.save.boardBg = key;
saveVisual();
persist();
env.audio.play('sfx_tap');
}
function applySfxStyle(key) {
if (!C.SFX_STYLES || !C.SFX_STYLES[key]) return;
state.save.sfxStyle = key;
if (env.audio && env.audio.setSfxStyle) env.audio.setSfxStyle(key);
saveVisual();
persist();
env.audio.play('sfx_pick');
}
function pickSkinItem(kind, key) {
if (!itemLocked(kind, key)) {
applySkinKind(kind, key);
return;
}
var m = C[SHOP_MAP[kind]], it = m && m[key];
if (!it) return;
env.audio.play('sfx_tap');
state.buyItem = { kind: kind, key: key, price: it.price || 0, name: it.name, desc: it.desc };
state.overlay = 'buy';
}
function applySkinKind(kind, key) {
if (kind === 'bgfx') applyBgFx(key);
else if (kind === 'boardbg') applyBoardBg(key);
else applyPieceStyle(key);
}
function buySkinItem() {
var it = state.buyItem, s = state.save;
if (!it) { state.overlay = 'skin'; return; }
if ((s.coin || 0) < it.price) { toast('巧币不足，还需 ' + (it.price - (s.coin || 0)) + ' 巧币'); return; }
s.coin -= it.price;
persist();
grantItem(it.kind, it.key);
applySkinKind(it.kind, it.key);
state.buyItem = null;
state.overlay = 'skin';
env.audio.play('sfx_win');
toast('已解锁：' + it.name);
}
var AD_LV_KINDS = { coin10: 1 };
function adLvLimit() { return C.ECON.adPerLevel || 3; }
function adLvLeft() { return Math.max(0, adLvLimit() - (state.adLv || 0)); }
function hintAdMax() { return C.ECON.hintAdMax || 1; }
function hintAdLeft() { return Math.max(0, hintAdMax() - (state.adHint || 0)); }
function reviveMax() { return C.ECON.reviveMax || 1; }
function reviveLeft() { return Math.max(0, reviveMax() - (state.reviveUsed || 0)); }
function adStart(kind) {
if (state.adSim || state.adWait) return;
if (kind === 'revive' && reviveLeft() <= 0) {
toast('本关复活次数已用完（每关最多 ' + reviveMax() + ' 次）');
return;
}
if (kind === 'hint' && hintAdLeft() <= 0) {
return;
}
if (AD_LV_KINDS[kind] && adLvLeft() <= 0) {
return;
}
env.audio.play('sfx_tap');
if (adAvailable()) {
state.adWait = kind;
env.ad.rewarded(kind, function (ok, msg) {
state.adWait = null;
if (ok) { adFinishKind(kind); return; }
if (env.ad && env.ad.simFallback) { state.adSim = { kind: kind, t: 0 }; return; }
toast(msg || '广告暂时不可用，试试用巧币复活');
});
return;
}
state.adSim = { kind: kind, t: 0 };
}
function adFinish() {
var kind = state.adSim && state.adSim.kind;
state.adSim = null;
adFinishKind(kind);
}
function adFinishKind(kind) {
if (AD_LV_KINDS[kind]) state.adLv = (state.adLv || 0) + 1;
if (kind === 'hint') state.adHint = (state.adHint || 0) + 1;
if (kind === 'energy') grantFreeEnergy(true);
else if (kind === 'revive') doRevive(true);
else if (kind === 'invite') doInviteShare();
else if (kind === 'hint') useHint();
else if (kind === 'coin10') grantWinAdMul();
}
function adAvailable() {
return !!(env.ad && env.ad.rewarded);
}
function warmAd(kind) {
if (!adAvailable()) return;
try { if (env.ad.warm) env.ad.warm(kind); } catch (e) {}
}
function failLevel() {
if (state.overlay === 'fail') return;
var s = state.save;
state.running = false;
state.ended = true;
clearResume();
state.overlay = 'fail';
state.failT = 0;
state.selId = null;
warmAd('revive');
state.streakBeforeFail = s.streak || 0;
state.seenBeforeFail = (s.streakSeen || []).slice();
if (state.streakBeforeFail > 0 || state.seenBeforeFail.length) {
s.streak = 0;
s.streakSeen = [];
persist();
cloudPush(true);
publishFriend();
}
if (env.audio.halt) env.audio.halt();
env.audio.play('sfx_timeup');
haptic(24, true);
}
function doRevive(byAd) {
var E = C.ECON, s = state.save;
if (reviveLeft() <= 0) {
toast('本关复活次数已用完，重新挑战吧');
return;
}
if (byAd) {
} else {
if ((s.coin || 0) < E.coinRevive) { toast('巧币不足'); return; }
s.coin -= E.coinRevive;
}
state.reviveUsed++;
var hadBp = (state.streakBeforeFail > 0) || ((state.seenBeforeFail || []).length > 0);
if (hadBp) {
s.streak = state.streakBeforeFail || 0;
s.streakSeen = (state.seenBeforeFail || []).slice();
}
state.streakBeforeFail = 0;
state.seenBeforeFail = [];
var add = (C.TIMER.reviveSec > 0 ? C.TIMER.reviveSec : state.timeLimit / C.TIMER.hearts);
state.timeLeft = Math.min(state.timeLimit, state.timeLeft + add);
state.hearts = heartsOf(state.timeLeft, state.timeLimit);
persist();
if (hadBp) { cloudPush(true); publishFriend(); }
state.overlay = null;
state.running = true;
state.ended = false;
env.audio.play('sfx_snap');
setLevelScene();
}
function grantWinAdMul() {
var r = state.result;
if (!r || r.adUsed || !r.gain) { toast('本关没有可翻倍的奖励'); return; }
var mul = (C.ECON.coinWinAdMul || 5);
var extra = r.gain * (mul - 1);
state.save.coin = Math.max(0, (state.save.coin || 0) + extra);
r.adUsed = true;
r.extra = extra;
persist();
state.mulFx = { t: 0, from: r.gain, to: r.gain * mul };
env.audio.play('sfx_mul');
}
function giveUp() {
state.overlay = null;
state.running = false;
state.ended = true;
clearResume();
state.save.streak = 0;
state.save.streakSeen = [];
state.streakBeforeFail = 0;
state.seenBeforeFail = [];
persist();
cloudPush(true);
publishFriend();
go('levels');
}
var INVITE = env.invite || null;
function inviteOn() { return !!(INVITE && INVITE.stat); }
function inviteApplyCount(n, pending) {
var s = state.save;
if (!s) return [];
if (typeof n === 'number' && n > (s.inviteCount || 0)) {
s.inviteCount = n;
state.dirty = true;
}
return inviteGrant();
}
function grantInviteTier(t) {
var s = state.save;
if (!t) return;
if (t.coin) s.coin = (s.coin || 0) + t.coin;
if (t.energy) addEnergy(t.energy, null, true);
if (t.hint) s.hintItems = (s.hintItems || 0) + t.hint;
if (t.pstyle) grantItem('pstyle', t.pstyle);
if (t.bgfx) grantItem('bgfx', t.bgfx);
}
function inviteGrant() {
var s = state.save, T = (C.INVITE && C.INVITE.tiers) || [], out = [];
if (!s) return out;
if (!Array.isArray(s.inviteGot)) s.inviteGot = [];
for (var i = 0; i < T.length; i++) {
var t = T[i];
if ((s.inviteCount || 0) < t.n) break;
if (s.inviteGot.indexOf(t.n) >= 0) continue;
grantInviteTier(t);
s.inviteGot.push(t.n);
out.push(t);
}
return out;
}
function inviteSync(cb) {
cb = cb || function () {};
if (!inviteOn()) { cb(null, null); return; }
if (state.inviteBusy) { cb(null, state.inviteStat); return; }
state.inviteBusy = true;
INVITE.stat(function (err, r) {
state.inviteBusy = false;
if (err) { state.inviteErr = (err && err.msg) || '云端不可用'; cb(err, null); return; }
state.inviteErr = '';
var cnt = (r && r.count) | 0, pend = (r && r.pending) | 0;
state.inviteStat = { count: cnt, pending: pend, at: Date.now() };
var tiers = inviteApplyCount(cnt, pend);
if (tiers.length) toast('邀请奖励到账 ' + tiers.length + ' 档');
persist();
state.dirty = true;
cb(null, state.inviteStat);
});
}
function bindInvite(code) {
code = String(code || '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase().slice(0, 12);
if (!code) return;
state.inviteCodeToBind = code;
if (!INVITE || !INVITE.bind) return;
if (cloudOn() && !state.net.ready) return;
if (state.inviteBoundCode === code) return;
state.inviteBoundCode = code;
INVITE.bind(code, function (err, r) {
if (err) { toast('邀请链接无效：' + ((err && err.msg) || '未知原因')); return; }
state.inviteBy = (r && r.inviter) || '';
state.dirty = true;
maybeReportInvite();
});
}
function maybeReportInvite() {
var s = state.save;
if (!s || !INVITE || !INVITE.report) return;
if (state.inviteReported) return;
if (myStats().cleared < (C.INVITE.needCleared || 4)) return;
state.inviteReported = true;
INVITE.report(function (err, r) {
if (err || !r || !r.counted) { state.inviteReported = false; return; }
});
}
function inviteHasNews() {
var s = state.save;
if (!s) return false;
return (s.inviteCount || 0) > (s.inviteSeen || 0);
}
function inviteNextTier() {
var s = state.save, T = (C.INVITE && C.INVITE.tiers) || [];
for (var i = 0; i < T.length; i++) if ((s.inviteCount || 0) < T[i].n) return T[i];
return null;
}
function setInviteScroll(v) {
var m = state.inviteScrollMax || 0;
state.inviteScroll = Math.max(0, Math.min(m, v));
state.dirty = true;
}
function setLvScroll(v) {
var m = state.lvScrollMax || 0;
state.lvScroll = Math.max(0, Math.min(m, v));
}
function doInviteShare() {
var s = state.save, V = C.INVITE, now = Date.now();
if (!s) return;
if (state.inviteCd && now < state.inviteCd) return;
state.inviteCd = now + (V.shareCdMs || 1200);
var send = function (code) {
if (env.share) {
try {
env.share({
title: '缺的那块，留给你',
invite: code || '',
kind: 'invite',
imageUrl: (C.SHARE_IMG && C.SHARE_IMG.invite) || '',
imageUrlId: (C.SHARE && C.SHARE.invite) || ''
});
} catch (e) {}
}
};
if (INVITE && INVITE.code) {
INVITE.code(function (err, r) {
if (err || !r || !r.code) {
toast('云服务未连接，邀请码暂时取不到');
return;
}
state.inviteCode = r.code;
send(r.code);
});
return;
}
send('');
}
function useSet(key) {
if (!SETS || !SETS[key] || key === state.setKey) return;
if (state.save) { onlineSync(); writeLocal(true); }
var b = buildSet(key);
DS = b.ds; LEVELS = b.levels; LOCAL = b.LOCAL; TRAY_BB = b.TRAY_BB;
SLOT_POS = b.SLOT_POS; CHAP_PER = b.chapPer; CHAP_NAMES = b.chapNames;
CHAP_TITLES = b.chapTitles; CHAP_LIST = b.chapters;
COMPLETE_TITLE = b.completeTitle; COMPLETE_SUB = b.completeSub;
SAVE_KEY = b.saveKey; SNAP_GRID = b.snapGrid;
state.setKey = key;
state.save = loadSave();
writeLocal(true);
state.settingsFx = state.save.settings.sfx !== false;
state.settingsBgm = state.save.settings.bgm !== false;
state.settingsHaptics = state.save.settings.haptics !== false;
applyAudio();
state.levelIdx = 0; state.pieces = []; state.selId = null;
state.drag = null; state.win = null; state.result = null; state.overlay = null;
state.streakBeforeFail = 0;
state.seenBeforeFail = [];
state.flower = null;
state.winFx = null;
state.petalScene = null;
state.lastTap = null;
state.fjudge = null;
state.fres = null;
state.diffRects = null;
state.diffT = 0;
state.autoT = 0;
state.lastJudgeAt = 0;
state.failN = 0;
state.lastReport = null;
state.qhint = null;
state.qpin = null;
state.qpins = [];
state.free = false;
if (state.page === 'home') {
state.dirty = true;
} else {
go('home');
}
}
function bgmSceneKey() {
var B = C.BGM || {}, arr = B.scenes || [];
if (!arr.length) return 'home';
var per = B.levelsPerTrack || 5;
return arr[Math.floor(state.levelIdx / per) % arr.length];
}
function setLevelScene() {
if (env.audio && env.audio.setScene) env.audio.setScene(bgmSceneKey());
}
function setBoot(p, label) {
var bt = state.boot;
if (!bt) return;
if (typeof p === 'number' && p > bt.p) bt.p = Math.min(1, p);
if (label) bt.label = label;
state.dirty = true;
}
function bootDone() {
var bt = state.boot;
if (!bt || bt.ended) return;
bt.p = 1;
bt.ended = true;
state.dirty = true;
}
function bootTap() {
var bt = state.boot;
if (!bt || !bt.ended) return false;
var BA = C.BOOT_ART || {};
bt.t = Math.max(bt.t, (BA.minMs || 2200) + 1);
bt.doneT = 1e9;
state.dirty = true;
return true;
}
function go(page) {
if (state.page === 'play' && page !== 'play') saveResume();
state.page = page;
state.fade = 0;
state.pageT = 0;
if (env.audio && env.audio.setScene) {
if (page === 'home' || page === 'levels') env.audio.setScene('home');
else if (page === 'play') env.audio.setScene(bgmSceneKey());
}
if (page !== 'play') { state.running = false; }
if (state.overlay !== 'auth') hideProfileButton();
if (page !== 'play') { state.win = null; state.flower = null; state.winFx = null; state.petalScene = null; }
if (page === 'levels') {
var mem = state.lvMem && state.lvMem[state.setKey];
if (mem && typeof mem.page === 'number' && mem.page >= 0 && mem.page < chapterCount()) {
state.lvPage = mem.page;
state.lvScroll = Math.max(0, mem.scroll || 0);
} else {
var um = Math.max(1, Math.min(state.save.unlockedMax || 1, LEVELS.length));
state.lvPage = chapterOf(um - 1);
state.lvScroll = 0;
}
}
if (page === 'home') askAuthOnHome();
}
function isTutLevel(idx) {
var T = C.TUTORIAL;
return !!(T && T.on && idx < (T.levels || 1));
}
function saveResume() {
var s = state.save, i = state.levelIdx;
if (state.page !== 'play') return;
if (state.win || state.tut || state.ended) return;
if (isTutLevel(i)) return;
if ((s.starOf[String(i + 1)] || 0) > 0) return;
if (!(state.timeLeft > 0)) return;
var pc = [], k;
for (k = 0; k < state.pieces.length; k++) {
var p = state.pieces[k];
if (p.onBoard) {
pc.push([p.id, Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10,
Math.round(p.angle), p.flipped ? 1 : 0]);
}
}
if (state.free ? !state.steps : (!pc.length && !state.steps)) return;
s.resume = {
lv: i, tl: state.timeLimit, left: Math.round(state.timeLeft * 100) / 100,
el: Math.round(state.elapsed || 0), st: state.steps || 0,
rv: state.reviveUsed || 0, pc: pc, at: Date.now()
};
persist();
}
function clearResume() {
if (!state.save.resume) return;
state.save.resume = null;
persist();
}
function takeResume(idx) {
var r = state.save.resume;
if (!r || r.lv !== idx) return null;
if ((state.save.starOf[String(idx + 1)] || 0) > 0) return null;
if (isTutLevel(idx)) return null;
return r;
}
function resumeIdx() {
var r = state.save && state.save.resume;
if (!r || typeof r.lv !== 'number') return -1;
if (r.lv < 0 || r.lv >= LEVELS.length) return -1;
if ((state.save.starOf[String(r.lv + 1)] || 0) > 0) return -1;
if (isTutLevel(r.lv)) return -1;
return r.lv;
}
function clearedAll() {
if (!LEVELS.length) return false;
var so = (state.save && state.save.starOf) || {};
for (var i = 0; i < LEVELS.length; i++) {
if (!((so[String(i + 1)] || 0) > 0)) return false;
}
return true;
}
function chapterOpen(c) {
var ci = chapterInfo(c);
if (!ci || ci.count <= 0) return false;
return (state.save.unlockedMax || 1) > ci.from;
}
function rememberLevelView() {
if (state.page !== 'levels') return;
if (!state.lvMem) state.lvMem = {};
state.lvMem[state.setKey] = {
page: state.lvPage || 0,
scroll: state.lvScroll || 0
};
}
function nextEnergyCost(idx) {
var n = idx + 1;
if (n >= LEVELS.length) return 0;
var s = state.save;
if (!s) return 0;
if ((s.starOf[String(n + 1)] || 0) > 0) return 0;
if (takeResume(n)) return 0;
if (isTutLevel(n)) return 0;
return C.ECON.energyCostLevel || 0;
}
function openLevel(idx) {
var s = state.save;
var r = takeResume(idx);
rememberLevelView();
var cleared = (s.starOf[String(idx + 1)] || 0) > 0;
if (!r && !cleared && !isTutLevel(idx) && !spendEnergy()) {
state.overlay = 'energy';
warmAd('energy');
return false;
}
setupLevel(idx, r ? { resume: r } : null);
go('play');
return true;
}
function openSharedLevel(setKey, lv) {
var n = parseInt(lv, 10);
if (!(n > 0)) return false;
if (state.page === 'boot') { state.jump = { set: setKey || null, lv: n }; return true; }
return jumpTo(setKey, n);
}
function jumpTo(setKey, n) {
if (setKey && SETS && SETS[setKey] && setKey !== state.setKey) useSet(setKey);
var idx = Math.min(LEVELS.length, n) - 1;
if (idx < 0) return false;
if (state.page === 'play' && state.levelIdx === idx && !state.win && !state.overlay) return true;
state.overlay = null;
state.drag = null;
state.selId = null;
setupLevel(idx, null);
go('play');
toast('好友分享的第 ' + (idx + 1) + ' 关 · ' + (LEVELS[idx].name || ''));
return true;
}
function bootLanding() {
var jp = state.jump;
state.jump = null;
if (jp && jumpTo(jp.set, jp.lv)) return true;
go('home');
return false;
}
function setupLevel(idx, opts) {
opts = opts || {};
gcHint();
state.levelIdx = idx;
var lv = LEVELS[idx];
var FREE = !!(C.FREE && C.FREE.on);
state.free = FREE;
state.pieces = DS.pieceOrder.map(function (id, i) {
var pc = {
id: id, slot: i,
x: 0, y: 0, angle: 0, flipped: false,
onBoard: false,
dAngle: 0, dFlipped: false,
rot: null, flip: null,
pulse: 0, ring: 0, breathe: 0,
grabT: 0,
z: 0,
fit: false
};
if (FREE) {
var sp0 = SLOT_POS[i];
if (sp0) {
pc.onBoard = true;
pc.x = (sp0.x - LAY.BOARD.x) / WS;
pc.y = (sp0.y - LAY.BOARD.y) / WS;
}
}
return pc;
});
state.zSeq = 0;
if (FREE) {
for (var zi = 0; zi < state.pieces.length; zi++) state.pieces[zi].z = ++state.zSeq;
}
state.selId = null;
state.drag = null;
if (!opts.keepTimer) { state.elapsed = 0; state.steps = 0; }
state.hintUsed = false;
state.hintLv = 0;
state.hintPaid = 0;
state.hintTier = LEVELS[idx].hintTier ||
((LEVELS[idx].splitLines && LEVELS[idx].splitLines.length) ? 2 : 1);
state.cov = 0; state.covFrom = 0; state.covTo = 0; state.covT = 1;
state.msg = ''; state.msgTag = ''; state.msgT = 0;
state.overlapT = 0; state.overlapPairs = [];
state.win = null; state.result = null; state.resT = 0; state.starShown = 0;
state.coinSfxDone = false;
state.flower = null;
state.winFx = null;
state.petalScene = null;
state.lastTap = null;
state.hint = null;
state.qhint = null;
state.qpin = null;
state.qpins = [];
state.judge = new J.Judge();
state.judge.setTarget(lv.outline, lv.holes);
if (FREE) {
var FJ = new J.FreeJudge();
var fp = (C.FREE.profiles && C.FREE.profiles[lv.chapter]) || {};
var pick = function (k, dft) {
var v = fp[k];
if (v == null) v = C.FREE[k];
return v == null ? dft : v;
};
FJ.pass = pick('passDiff', 0.03);
FJ.near = pick('nearDiff', 0.06);
var bandU = pick('bandU', null);
var unit = (DS && DS.unitScale) ? DS.unitScale : 96;
if (bandU != null) {
var cells = Math.round(bandU * unit / 4);
FJ.bandCells = Math.max(1, cells);
} else {
FJ.bandCells = pick('bandCells', 2);
}
FJ.rawCapDiff = pick('rawCapDiff', 0.25);
FJ.rawAltCap = pick('rawAltCap', 0.13);
FJ.homeTol = pick('homeTol', 0.25);
FJ.inTol = pick('inTol', 0.06);
FJ.holeTol = pick('holeTol', 0.20);
FJ.holeAbsTol = pick('holeAbsTol', 0.018);
FJ.shapeTol = pick('shapeTol', 0.12);
FJ.chunkR = pick('chunkR', 5);
FJ.chunkTol = pick('chunkTol', 0.012);
FJ.tileTolU = pick('tileTolU', 0.18);
FJ.tileMinFrac = pick('tileMinFrac', 0.95);
FJ.tileMinAltFrac = pick('tileMinAltFrac', 0.75);
FJ.driftTol = pick('slotTolU', 0.22);
FJ.inTolAlt = pick('inTolAlt', 0.18);
FJ.inTolAltAbs = pick('inTolAltAbs', 0.08);
FJ.inTolAltAbsMirror = pick('inTolAltAbsMirror', 0.12);
FJ.gridTolDeg = pick('gridTolDeg', 1.5);
FJ.inPlaceTol = pick('inPlaceTol', 0.12);
FJ.spinBadMax = pick('spinBadMax', 1);
FJ.relocMinU = pick('relocMinU', 0.5);
FJ.spin45 = pick('wholeRot', 1) !== 0;
FJ.altMinPieces = C.FREE.altMinPieces == null ? 5 : C.FREE.altMinPieces;
FJ.altTiling = DS.pieceOrder.length >= FJ.altMinPieces;
FJ.unitPx = unit;
FJ.setPieces(lv.solution.map(function (st) {
return G.toWorld(LOCAL[st.id], st);
}));
FJ.setPileSlots(state.pieces.map(function (p) { return { x: p.x, y: p.y }; }));
state.fjudge = FJ;
state.fres = null;
state.diffRects = null;
state.diffT = 0;
state.autoT = 0;
state.lastJudgeAt = 0;
state.failN = 0;
state.lastReport = null;
state.homeRun = false;
}
state.running = true;
state.ended = false;
state.lastSnap = null;
state.lastEdge = null;
var tl = timeLimitOf(lv);
if (opts.resume) {
var r0 = opts.resume;
state.timeLimit = Math.min(r0.tl || tl, tl);
state.timeLeft = Math.max(0, Math.min(r0.left || 0, state.timeLimit));
state.hearts = heartsOf(state.timeLeft, state.timeLimit);
state.reviveUsed = r0.rv || 0;
state.elapsed = Math.max(0, r0.el || 0);
state.steps = Math.max(0, r0.st || 0);
if (r0.pc && r0.pc.length) {
for (var qi = 0; qi < r0.pc.length; qi++) {
var it = r0.pc[qi];
for (var pi = 0; pi < state.pieces.length; pi++) {
var pp = state.pieces[pi];
if (pp.id !== it[0]) continue;
pp.onBoard = true;
pp.x = it[1]; pp.y = it[2];
pp.angle = it[3]; pp.dAngle = it[3];
pp.flipped = !!it[4]; pp.dFlipped = !!it[4];
raisePiece(pp);
break;
}
}
}
} else if (opts.keepTimer) {
state.timeLimit = state.timeLimit || tl;
state.timeLeft = Math.max(0, state.timeLeft);
state.hearts = heartsOf(state.timeLeft, state.timeLimit || 1);
} else {
state.timeLimit = tl;
state.timeLeft = tl;
state.hearts = C.TIMER.hearts;
state.reviveUsed = 0;
state.adLv = 0;
state.adHint = 0;
}
state.tut = makeTutorial(idx, opts);
}
function makeTutorial(idx, opts) {
var T = C.TUTORIAL;
if (!T || !T.on) return null;
if (env.tutorial === false) return null;
if (idx >= (T.levels || 1)) return null;
return { t: 0, done: false };
}
function tutStep() {
if (state.free) return freeTutStep();
var lv = LEVELS[state.levelIdx], i;
for (i = 0; i < lv.solution.length; i++) {
var st = lv.solution[i], p = pieceOf(st.id);
if (!p) continue;
if (!p.onBoard) {
return { kind: 'drag', id: st.id, demo: 'drag', stage: 2, total: 3,
text: '按住亮起来的这块，拖到同色虚影上' };
}
if (pieceSolved(p, st)) continue;
if (!!p.flipped !== !!st.flipped) {
return { kind: 'flip', id: st.id, demo: 'flip', stage: 3, total: 3,
text: '要翻面：双击板子，或点下方翻面按钮' };
}
if (Math.abs(p.x - st.x) > 1 || Math.abs(p.y - st.y) > 1) {
return { kind: 'drag', id: st.id, demo: 'drag', stage: 2, total: 3,
text: '按住板子，拖到同色虚影上' };
}
return { kind: 'rot', id: st.id, demo: 'rot', stage: 3, total: 3,
text: '拖住小圆点，把板子转正' };
}
return null;
}
var TUT_STEPS = [
{ demo: 'look', text: '① 看中间的拼法，题目在左上角' },
{ demo: 'hand', text: '② 按住板子，拖到纸上' },
{ demo: 'tap', text: '③ 停手两秒自动判' }
];
function freeTutStep() {
var r = state.fres, T = state.tut;
if (T && T.sel) {
var sel = TUT_STEPS[T.sel - 1];
if (sel) {
return { kind: sel.demo === 'hand' ? 'drag' : 'tap', demo: sel.demo,
text: sel.text, stage: T.sel, total: 3, picked: true };
}
}
if (r && (r.code === 'NOT_STARTED' || r.code === 'SPREAD')) {
return { kind: 'drag', text: TUT_STEPS[0].text, demo: 'look', stage: 1, total: 3 };
}
if (state.failN > 0) {
return { kind: 'tap', text: '③ 红=多出来 蓝=缺的', demo: 'tap', stage: 3, total: 3 };
}
if (state.steps >= 3) {
return { kind: 'tap', text: TUT_STEPS[2].text, demo: 'tap', stage: 3, total: 3 };
}
if (state.steps >= 1) {
return { kind: 'drag', text: TUT_STEPS[1].text, demo: 'hand', stage: 2, total: 3 };
}
return { kind: 'drag', text: TUT_STEPS[0].text, demo: 'look', stage: 1, total: 3 };
}
function tutDotPick(n) {
if (!state.tut) return;
state.tut.sel = state.tut.sel === n ? 0 : n;
env.audio.play('sfx_tap');
state.dirty = true;
}
function tutSkip() {
state.tut = null;
}
function piecePoly(p) {
return G.toWorld(LOCAL[p.id], {
x: p.x, y: p.y,
angle: p.dAngle, flipped: p.dFlipped
});
}
function piecePolyDesign(p) {
return piecePoly(p).map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
}
function trayTransform(p) {
var bb = TRAY_BB[p.id];
var sp = SLOT_POS[p.slot];
return {
cx: sp.x,
cy: sp.y,
s: 1,
lcx: bb.ccx !== undefined ? bb.ccx : bb.cx,
lcy: bb.ccy !== undefined ? bb.ccy : bb.cy
};
}
function trayPoly(p) {
var t = trayTransform(p);
return LOCAL[p.id].map(function (v) {
return [t.cx + (v[0] * WS - t.lcx) * t.s, t.cy + (v[1] * WS - t.lcy) * t.s];
});
}
function boardPieces() {
return state.pieces.filter(function (p) { return p.onBoard; });
}
function raisePiece(p) {
state.zSeq = (state.zSeq || 0) + 1;
p.z = state.zSeq;
}
function boardByZ() {
return boardPieces().sort(function (a, b) {
var za = a.z || 0, zb = b.z || 0;
if (za !== zb) return za - zb;
return DS.pieceOrder.indexOf(a.id) - DS.pieceOrder.indexOf(b.id);
});
}
function pieceIssue(p, tolOverride) {
var lv = LEVELS[state.levelIdx];
var tol = tolOverride > 0 ? tolOverride : (C.JUDGE.fitTol || 3);
var poly = piecePoly(p);
var mine = G.area(poly);
var lim = mine * (C.JUDGE.pairOverlapTol || 0.004);
var others = boardPieces();
for (var i = 0; i < others.length; i++) {
var o = others[i];
if (o === p) continue;
if (G.overlapArea(poly, piecePoly(o)) > lim) return 'overlap';
}
if (!state.free && !G.pieceInside(poly, lv.outline, lv.holes, tol)) return 'outside';
return null;
}
function pieceFit(p, tolOverride) {
return !pieceIssue(p, tolOverride);
}
function judgeNow() {
var lv = LEVELS[state.levelIdx];
var list = boardPieces();
var arr = list.map(function (p) {
return [piecePoly(p), DS.pieceOrder.indexOf(p.id)];
});
var t0 = nowMs();
var r = state.judge.judge(arr);
state.judgeMs = nowMs() - t0;
var areas = arr.map(function (a) { return G.area(a[0]); });
var bad = [];
for (var i = 0; i < r.overlapPairs.length; i++) {
var k = r.overlapPairs[i].key.split('-');
var a = +k[0], b = +k[1];
var ov = r.overlapPairs[i].cells * J.CELL * J.CELL;
var lim = C.JUDGE.pairTol * Math.min(areas[arr.findIndex(function (x) { return x[1] === a; })],
areas[arr.findIndex(function (x) { return x[1] === b; })]);
if (ov > lim) bad.push(r.overlapPairs[i]);
}
var fits = list.map(function (p) { return pieceFit(p); });
return { coverage: r.coverage, overflow: r.overflow, overlaps: bad, fits: fits, list: list };
}
function runJudge(isDrop) {
if (state.free) return;
var lv = LEVELS[state.levelIdx];
var r = judgeNow();
state.overlapPairs = r.overlaps;
var fitN = 0;
for (var fq = 0; fq < r.fits.length; fq++) if (r.fits[fq]) fitN++;
state.fitN = fitN;
var progTo = DS.pieceOrder.length ? fitN / DS.pieceOrder.length : 0;
state.covFrom = state.cov;
state.covTo = progTo;
state.covT = 0;
var dragId = state.drag ? state.drag.id : null;
for (var fi = 0; fi < r.list.length; fi++) {
if (r.list[fi].id === dragId) continue;
r.list[fi].fit = !!r.fits[fi];
r.list[fi].issue = r.fits[fi] ? null : pieceIssue(r.list[fi]);
}
if (r.overlaps.length) {
state.overlapT = 400;
flashMsg('有两块压在一起了');
env.audio.play('sfx_fail');
return;
}
var allPlaced = boardPieces().length === DS.pieceOrder.length;
var allFit = r.fits.length === DS.pieceOrder.length && r.fits.every(function (x) { return x; });
if (allPlaced && allFit) {
win();
return;
}
}
function scheduleAutoJudge() {
if (!state.free || state.win || state.page !== 'play') return;
state.autoT = C.FREE.autoDelay;
}
function afterTransform(p) {
if (!state.free || state.win || state.page !== 'play' || !p || !p.onBoard) return;
state.lastSnap = null;
var sn = snapPiece(p, false);
if (sn) {
p.pulse = 1; p.ring = 1;
env.audio.play('sfx_snap');
haptic(C.SNAP.vibrateMs);
}
scheduleAutoJudge();
}
function failText(r) {
var order = DS.pieceOrder;
switch (r.code) {
case 'NOT_STARTED':
case 'SPREAD':
return '';
case 'OVERLAP':
return '有两块叠在一起了';
case 'ROTATED':
return r.rot === 180 ? '整幅上下颠倒了' : '整幅转了 ' + r.rot + '°，转回来试试';
case 'MIRRORED':
return '这幅图是反的，板要翻个面';
case 'MIRRORED_ROT':
return '方向不对，又转了又反了';
case 'PIECE_OUT':
var wid = order[r.worstPiece] || '';
var nm = (DS.pieces[wid] && DS.pieces[wid].name) || '有一块';
return nm + ' 放错位置了';
case 'PIECE_FAR':
var fid = order[r.homeWorst] || '';
var fnm = (DS.pieces[fid] && DS.pieces[fid].name) || '有一块';
return fnm + ' 不在这里';
case 'PIECE_MIRROR':
var mid = order[r.mirrorPiece] || '';
var mnm = (DS.pieces[mid] && DS.pieces[mid].name) || '有一块';
return mnm + ' 翻面了，翻回来';
case 'PIECE_SPIN':
var sid = order[r.shapeWorst] || '';
var snm = (DS.pieces[sid] && DS.pieces[sid].name) || '有一块';
return snm + ' 的方向不对，转一下试试';
case 'PIECE_HOLE':
var hid = order[r.worstPiece] || '';
var hnm = (DS.pieces[hid] && DS.pieces[hid].name) || '';
return hnm ? (hnm + ' 的位置还空着，搬回去') : '有一块的位置空着，搬回去';
case 'NEAR':
return '已经很接近了，再挪一点点';
case 'EXTRA':
return '有 ' + Math.round(r.extra * 100) + '% 拼到图案外面了';
case 'MISS':
return '还有 ' + Math.round(r.miss * 100) + '% 没盖住';
default:
return '还不太对，再看看题目';
}
}
function buildDiffRects(mask, shift) {
var out = [], N = J.CELLS, CELL = 1000 / N;
var sx = shift ? shift[0] : 0, sy = shift ? shift[1] : 0;
for (var y = 0; y < N; y++) {
var x = 0;
while (x < N) {
var v = mask[y * N + x];
if (!v) { x++; continue; }
var x0 = x;
while (x < N && mask[y * N + x] === v) x++;
out.push({
k: v,
x: w2d(x0 * CELL + sx), y: h2d(y * CELL + sy),
w: (x - x0) * CELL * WS, h: CELL * WS
});
}
}
return out;
}
function autoJudge(force) {
if (!state.free || state.win || state.page !== 'play') return;
if (state.overlay === 'result' || state.overlay === 'fail') return;
if (state.drag) { state.autoT = 0; return; }
for (var ai = 0; ai < state.pieces.length; ai++) {
var ap = state.pieces[ai];
if (ap.rot || ap.flip) { state.autoT = (C.ANIM.rotate || 180); return; }
}
var now = nowMs();
var gap = C.FREE.cooldown || 0;
if (!force && state.lastJudgeAt && now - state.lastJudgeAt < gap) {
state.autoT = gap - (now - state.lastJudgeAt);
return;
}
var fj = state.fjudge;
if (!fj) return;
var polys = state.pieces.map(function (p) { return piecePoly(p); });
var r = fj.judgeFlex
? fj.judgeFlex(polys, { relaxR: (C.FREE.slotTolU == null ? 0.55 : C.FREE.slotTolU) * unitPx() })
: fj.judge(polys);
state.fres = r;
if (r.ok) { state.lastJudgeAt = now; win(); return; }
if (r.stillPile && r.stillPile.length) {
state.diffT = 0;
state.diffRects = null;
if (isLastStep(r)) state.homeRun = true;
return;
}
state.lastJudgeAt = now;
var prevRep = state.lastReport;
var worthTelling = !prevRep || prevRep.code !== r.code || r.diff < prevRep.diff - 0.04;
state.lastReport = { code: r.code, diff: r.diff };
if (!worthTelling) {
state.diffT = 0;
state.diffRects = null;
return;
}
state.failN = (state.failN || 0) + 1;
if (C.FREE.diffOverlay === false) {
state.diffRects = null;
state.diffT = 0;
} else {
state.diffRects = buildDiffRects(fj.diffMask(), r.shift);
state.diffT = C.FREE.diffHold;
}
var hard = r.code === 'PIECE_OUT' || r.code === 'PIECE_FAR' || r.code === 'PIECE_HOLE' ||
r.code === 'PIECE_SPIN' || r.code === 'PIECE_MIRROR' ||
r.code === 'OVERLAP' ||
r.code === 'ROTATED' || r.code === 'MIRRORED' || r.code === 'MIRRORED_ROT' ||
r.code === 'EXTRA' || r.code === 'MISS' || r.code === 'MISMATCH';
if (isLastStep(r)) state.homeRun = true;
var pen = hard ? (C.FREE.failPenaltySec || 0) : 0;
if (pen > 0) {
state.timeLeft = Math.max(0, state.timeLeft - pen);
state.hearts = heartsOf(state.timeLeft, state.timeLimit || 1);
}
var failWord = failText(r);
if (failWord) flashMsg(failWord + (pen > 0 ? '  -' + pen + 's' : ''));
else { state.msg = ''; state.msgT = 0; }
env.audio.play('sfx_fail');
if (state.timeLeft <= 0) failLevel();
}
function isLastStep(r) {
if (!r || r.ok) return false;
if (r.stillPile && r.stillPile.length === 1) return true;
if (r.stillPile && r.stillPile.length) return false;
return r.diff <= (C.FREE.lastStepDiff || 0.10);
}
function flashMsg(t, tag) { state.msg = t; state.msgTag = tag || ''; state.msgT = 1500; }
function win() {
var lv = LEVELS[state.levelIdx];
state.running = false;
clearResume();
state.overlay = null;
state.qhint = null;
state.hint = null;
state.win = { t: 0 };
state.winYesDone = false;
state.mulFx = null;
if (state.tut) state.tut = null;
state.flower = { t: 0 };
state.winFx = makeWinFx(lv);
state.petalScene = makePetalScene(lv);
env.audio.play('sfx_win');
var stars = 1;
if (state.elapsed <= lv.parTime * C.STAR.twoStarTimeFactor) stars = 2;
var t3 = C.STAR.threeStarTimeFactor == null ? 1 : C.STAR.threeStarTimeFactor;
if (state.elapsed <= lv.parTime * t3 && state.steps <= lv.parSteps) stars = 3;
var k = String(state.levelIdx + 1);
var s = state.save;
var SR = C.ECON.starReward;
var prevStars = s.starOf[k] || 0;
var bestStars = Math.max(prevStars, stars);
var firstClear = prevStars === 0;
var targetTotal = SR[bestStars - 1] || 0;
var paidTotal = prevStars > 0
? (typeof s.starPaid[k] === 'number' ? s.starPaid[k] : (SR[prevStars - 1] || 0))
: 0;
var gain = Math.max(0, targetTotal - paidTotal);
var poseSnap = state.pieces.map(function (pp) {
return { id: pp.id, x: pp.x, y: pp.y, angle: pp.dAngle, flipped: !!pp.dFlipped };
});
state.result = { stars: stars, time: state.elapsed, steps: state.steps,
pose: poseSnap,
prevStars: prevStars, bestStars: bestStars,
first: firstClear, up: bestStars > prevStars,
gain: gain, target: targetTotal, adUsed: false };
s.starOf[k] = bestStars;
recordWeekWin(lv, stars);
if (gain > 0) {
s.coin = Math.max(0, (s.coin || 0) + gain);
s.starPaid[k] = targetTotal;
}
if (!s.bestTime[k] || state.elapsed < s.bestTime[k]) s.bestTime[k] = +state.elapsed.toFixed(1);
if (state.levelIdx + 1 === s.unlockedMax && s.unlockedMax < LEVELS.length) s.unlockedMax = state.levelIdx + 2;
if (s.unlockedMax > LEVELS.length) s.unlockedMax = LEVELS.length;
var E2 = C.ECON;
state.streakGain = 0;
state.streakBeforeFail = 0;
state.seenBeforeFail = [];
if (!s.streakSeen) s.streakSeen = [];
if (firstClear && s.streakSeen.indexOf(k) < 0) {
s.streak = (s.streak || 0) + 1;
s.streakSeen.push(k);
s.bestStreak = Math.max(s.bestStreak || 0, s.streak);
if (s.streak % C.STREAK.step === 0) {
s.coin += C.STREAK.coin;
state.streakGain = C.STREAK.coin;
}
}
persist();
cloudPush(true);
publishFriend();
maybeReportInvite();
var iv = (C.ADS && C.ADS.interstitial) || null;
if (iv && iv.unitId && env.ad && env.ad.interstitial) {
var clearedAll = 0, sk;
for (sk in state.save.starOf) if (state.save.starOf[sk] > 0) clearedAll++;
if (clearedAll > 0 && clearedAll % (iv.everyLevels || 3) === 0) env.ad.interstitial();
}
}
function nextLevel() {
if (state.levelIdx + 1 >= LEVELS.length) {
state.overlay = null;
go('levels');
return;
}
if (!openLevel(state.levelIdx + 1)) return;
state.overlay = null;
state.win = null; state.result = null; state.flower = null; state.winFx = null; state.petalScene = null;
state.adSim = null; state.adWait = null;
setLevelScene();
}
function flipSymmetric(id) {
var poly = LOCAL[id];
if (!poly) return false;
var used = [], i, j;
for (i = 0; i < poly.length; i++) {
var hit = -1;
for (j = 0; j < poly.length; j++) {
if (used[j]) continue;
if (Math.abs(poly[i][0] + poly[j][0]) < 1e-6 &&
Math.abs(poly[i][1] - poly[j][1]) < 1e-6) { hit = j; break; }
}
if (hit < 0) return false;
used[hit] = 1;
}
return true;
}
function sameShape(a, b) {
if (a === b) return true;
var pa = LOCAL[a], pb = LOCAL[b], i;
if (!pa || !pb || pa.length !== pb.length) return false;
var ea = [], eb = [];
for (i = 0; i < pa.length; i++) {
ea.push(Math.round(Math.hypot(pa[(i + 1) % pa.length][0] - pa[i][0],
pa[(i + 1) % pa.length][1] - pa[i][1]) * 10));
eb.push(Math.round(Math.hypot(pb[(i + 1) % pb.length][0] - pb[i][0],
pb[(i + 1) % pb.length][1] - pb[i][1]) * 10));
}
ea.sort(function (x, y) { return x - y; });
eb.sort(function (x, y) { return x - y; });
for (i = 0; i < ea.length; i++) if (Math.abs(ea[i] - eb[i]) > 2) return false;
return true;
}
function unitPx() { return (DS && DS.unitScale) ? DS.unitScale : 96; }
function slotBusy(s, self) {
var uu = unitPx(), lim = 0.3 * uu;
var list = boardPieces();
for (var i = 0; i < list.length; i++) {
var q = list[i];
if (q === self || !q.onBoard) continue;
var dx = q.x - s.x, dy = q.y - s.y;
if (dx * dx + dy * dy > lim * lim) continue;
var da = ((q.dAngle - s.angle) % 360 + 540) % 360 - 180;
if (Math.abs(da) <= 8) return true;
}
return false;
}
function snapToSolution(p) {
var lv = LEVELS[state.levelIdx];
if (!lv || !lv.solution) return false;
var sd = C.SNAP.solDist || 120, sa = C.SNAP.solAngle || 14;
var best = null, bestD = Infinity, i;
for (i = 0; i < lv.solution.length; i++) {
var s = lv.solution[i];
if (!sameShape(s.id, p.id)) continue;
var dx = s.x - p.x, dy = s.y - p.y, d2 = dx * dx + dy * dy;
if (d2 > sd * sd) continue;
var da = ((p.dAngle - s.angle) % 360 + 540) % 360 - 180;
if (Math.abs(da) > sa) continue;
if (!flipSymmetric(p.id) && (!!p.dFlipped !== !!s.flipped)) continue;
if (slotBusy(s, p)) continue;
if (d2 < bestD) { bestD = d2; best = s; }
}
if (!best) return false;
p.x = best.x; p.y = best.y;
p.dAngle = best.angle;
if (flipSymmetric(p.id)) p.dFlipped = !!best.flipped;
state.lastSnap = null;
state.lastEdge = null;
return true;
}
function snapOnOverlap(p) {
var lv = LEVELS[state.levelIdx];
if (!lv || !lv.solution) return false;
var need = C.SNAP.overlapFrac == null ? 0.65 : C.SNAP.overlapFrac;
var sa = C.SNAP.solAngle || 14;
var mine = piecePoly(p), myArea = Math.abs(G.area(mine));
if (!myArea) return false;
var best = null, bestF = 0, i;
for (i = 0; i < lv.solution.length; i++) {
var s = lv.solution[i];
if (!sameShape(s.id, p.id)) continue;
var da = ((p.dAngle - s.angle) % 360 + 540) % 360 - 180;
if (Math.abs(da) > sa) continue;
if (!flipSymmetric(p.id) && (!!p.dFlipped !== !!s.flipped)) continue;
if (slotBusy(s, p)) continue;
var f = G.overlapArea(mine, G.toWorld(LOCAL[s.id], s)) / myArea;
if (f > bestF) { bestF = f; best = s; }
}
if (!best || bestF < need) return false;
p.x = best.x; p.y = best.y;
p.dAngle = best.angle;
if (flipSymmetric(p.id)) p.dFlipped = !!best.flipped;
state.lastSnap = null;
state.lastEdge = null;
return true;
}
function scanEdgeNear(mine, op) {
var near = C.SNAP.freeNear == null ? 22 : C.SNAP.freeNear;
var angTol = C.SNAP.freeNearAngle == null ? 12 : C.SNAP.freeNearAngle;
var ovMin = C.SNAP.freeNearOverlap == null ? 0.28 : C.SNAP.freeNearOverlap;
var best = null, i, j;
for (i = 0; i < mine.length; i++) {
var a = mine[i], b = mine[(i + 1) % mine.length];
var ex = b[0] - a[0], ey = b[1] - a[1];
var el = Math.sqrt(ex * ex + ey * ey);
if (el < 1e-6) continue;
var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
for (j = 0; j < op.length; j++) {
var e0 = op[j], e1 = op[(j + 1) % op.length];
var dx = e1[0] - e0[0], dy = e1[1] - e0[1];
var L = Math.sqrt(dx * dx + dy * dy);
if (L < 1e-6) continue;
var ang = Math.abs(Math.atan2(ex * dy - ey * dx, ex * dx + ey * dy)) * 180 / Math.PI;
if (ang > 90) ang = 180 - ang;
if (ang > angTol) continue;
var nx = -dy / L, ny = dx / L;
var s = (mx - e0[0]) * nx + (my - e0[1]) * ny;
var dist = Math.abs(s);
if (dist > near || dist < 0.8) continue;
var proj = (mx - e0[0]) * (dx / L) + (my - e0[1]) * (dy / L);
var ov = Math.min(proj + el / 2, L) - Math.max(proj - el / 2, 0);
if (ov < ovMin * Math.min(el, L)) continue;
if (!best || dist < best.dist) best = { dist: dist, s: s, nx: nx, ny: ny };
}
}
return best;
}
function snapNearFree(p) {
if (!(C.SNAP.freeNear > 0)) return false;
var mine = piecePoly(p), myArea = Math.abs(G.area(mine));
var nearV = C.SNAP.freeNearV == null ? 14 : C.SNAP.freeNearV;
var touch = C.SNAP.freeNearTouch == null ? 4 : C.SNAP.freeNearTouch;
var skipOv = C.SNAP.overlapSkip == null ? 0.18 : C.SNAP.overlapSkip;
var others = boardPieces();
var bestE = null, bestV = null, i, j, k;
var ma = G.bbox([mine]);
for (i = 0; i < others.length; i++) {
var q = others[i];
if (q === p || !q.onBoard) continue;
var op = piecePoly(q), oArea = Math.abs(G.area(op));
var mb = G.bbox([op]);
var pad = Math.max(C.SNAP.freeNear == null ? 22 : C.SNAP.freeNear, nearV);
if (mb[0] > ma[2] + pad || mb[2] < ma[0] - pad ||
mb[1] > ma[3] + pad || mb[3] < ma[1] - pad) continue;
if (myArea > 1e-6 && oArea > 1e-6) {
if (G.overlapArea(mine, op) / Math.min(myArea, oArea) > skipOv) continue;
}
var c = scanEdgeNear(mine, op);
if (c && (!bestE || c.dist < bestE.dist)) bestE = c;
var gap = Infinity;
for (k = 0; k < mine.length; k++) gap = Math.min(gap, G.distPtPolyEdge(mine[k], op));
if (gap > touch) for (k = 0; k < op.length; k++) gap = Math.min(gap, G.distPtPolyEdge(op[k], mine));
if (gap > touch) continue;
for (j = 0; j < mine.length; j++) {
for (k = 0; k < op.length; k++) {
var dvx = op[k][0] - mine[j][0], dvy = op[k][1] - mine[j][1];
var d = Math.sqrt(dvx * dvx + dvy * dvy);
if (d < 0.8 || d > nearV) continue;
if (!bestV || d < bestV.d) bestV = { d: d, dx: dvx, dy: dvy };
}
}
}
if (bestE) {
p.x += -bestE.s * bestE.nx;
p.y += -bestE.s * bestE.ny;
return true;
}
if (bestV) { p.x += bestV.dx; p.y += bestV.dy; return true; }
return false;
}
function snapPiece(p, live) {
var lv = LEVELS[state.levelIdx];
if (state.free && C.SNAP.freeOff) {
if (!live) {
if (snapOnOverlap(p)) return true;
return snapNearFree(p);
}
if (snapNearFree(p)) { state.lastSnap = null; state.lastEdge = null; return true; }
return snapOnOverlap(p);
}
if (!state.free && snapToSolution(p)) return true;
var targets = [];
var i;
if (!state.free) for (i = 0; i < lv.outline.length; i++) targets.push(lv.outline[i]);
var others = boardPieces();
for (i = 0; i < others.length; i++) {
if (others[i] === p) continue;
var op = piecePoly(others[i]);
for (var j = 0; j < op.length; j++) targets.push(op[j]);
}
var mine = piecePoly(p);
var best = null;
for (i = 0; i < mine.length; i++) {
for (var k = 0; k < targets.length; k++) {
var dx = targets[k][0] - mine[i][0], dy = targets[k][1] - mine[i][1];
var d = Math.sqrt(dx * dx + dy * dy);
if (!best || d < best.d) best = { d: d, dx: dx, dy: dy, tx: targets[k][0], ty: targets[k][1], mi: i };
}
}
if (live && state.lastSnap && best) {
var lx = state.lastSnap.tx - mine[state.lastSnap.mi][0];
var ly = state.lastSnap.ty - mine[state.lastSnap.mi][1];
var ld = Math.sqrt(lx * lx + ly * ly);
if (ld <= C.SNAP.vertex && ld - best.d < C.SNAP.switchHyst) {
best = { d: ld, dx: lx, dy: ly, tx: state.lastSnap.tx, ty: state.lastSnap.ty, mi: state.lastSnap.mi };
}
}
if (best && best.d <= C.SNAP.vertex) {
p.x += best.dx; p.y += best.dy;
state.lastSnap = { tx: best.tx, ty: best.ty, mi: best.mi };
state.lastEdge = null;
return true;
}
state.lastSnap = null;
if (edgeSnap(p, mine, live)) return true;
var grid = SNAP_GRID || C.SNAP.grid;
var gx = Math.round(p.x / grid) * grid;
var gy = Math.round(p.y / grid) * grid;
if (Math.sqrt((gx - p.x) * (gx - p.x) + (gy - p.y) * (gy - p.y)) <= C.SNAP.gridMax) {
p.x = gx; p.y = gy;
}
return false;
}
function collectTargetEdges(p) {
var lv = LEVELS[state.levelIdx];
var edges = [];
var i, j;
if (!state.free) {
for (i = 0; i < lv.outline.length; i++) {
edges.push([lv.outline[i], lv.outline[(i + 1) % lv.outline.length], 'o' + i]);
}
}
var others = boardPieces();
for (i = 0; i < others.length; i++) {
if (others[i] === p) continue;
var op = piecePoly(others[i]);
for (j = 0; j < op.length; j++) {
edges.push([op[j], op[(j + 1) % op.length], 'p' + i + '_' + j]);
}
}
return edges;
}
function scanEdge(mine, edges) {
var best = null;
for (var i = 0; i < mine.length; i++) {
var a = mine[i], b = mine[(i + 1) % mine.length];
var ex = b[0] - a[0], ey = b[1] - a[1];
var el = Math.hypot(ex, ey);
if (el < 1e-6) continue;
var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
for (var j = 0; j < edges.length; j++) {
var e = edges[j];
var dx = e[1][0] - e[0][0], dy = e[1][1] - e[0][1];
var L = Math.hypot(dx, dy);
if (L < 1e-6) continue;
var ang = Math.abs(Math.atan2(ex * dy - ey * dx, ex * dx + ey * dy)) * 180 / Math.PI;
if (ang > 90) ang = 180 - ang;
if (ang > C.SNAP.edgeAngle) continue;
var nx = -dy / L, ny = dx / L;
var s = (mx - e[0][0]) * nx + (my - e[0][1]) * ny;
var dist = Math.abs(s);
if (dist > C.SNAP.edge || dist < 1e-6) continue;
var proj = (mx - e[0][0]) * (dx / L) + (my - e[0][1]) * (dy / L);
var ov = Math.min(proj + el / 2, L) - Math.max(proj - el / 2, 0);
if (ov < C.SNAP.edgeMinOverlap * Math.min(el, L)) continue;
if (!best || dist < best.dist) {
best = { dist: dist, s: s, nx: nx, ny: ny, tkey: e[2], mi: i };
}
}
}
return best;
}
function edgeDistOf(tkey, mi, mine, edges) {
for (var j = 0; j < edges.length; j++) {
if (edges[j][2] !== tkey) continue;
var e = edges[j];
var a = mine[mi], b = mine[(mi + 1) % mine.length];
var ex = b[0] - a[0], ey = b[1] - a[1];
var dx = e[1][0] - e[0][0], dy = e[1][1] - e[0][1];
var L = Math.hypot(dx, dy);
if (L < 1e-6) return null;
var ang = Math.abs(Math.atan2(ex * dy - ey * dx, ex * dx + ey * dy)) * 180 / Math.PI;
if (ang > 90) ang = 180 - ang;
if (ang > C.SNAP.edgeAngle) return null;
var nx = -dy / L, ny = dx / L;
var s = ((a[0] + b[0]) / 2 - e[0][0]) * nx + ((a[1] + b[1]) / 2 - e[0][1]) * ny;
var dist = Math.abs(s);
if (dist > C.SNAP.edge || dist < 1e-6) return null;
return { dist: dist, s: s, nx: nx, ny: ny, tkey: tkey, mi: mi };
}
return null;
}
function edgeSnap(p, mine, live) {
var edges = collectTargetEdges(p);
var best = scanEdge(mine, edges);
if (live && state.lastEdge && best) {
if (state.lastEdge.tkey !== best.tkey || state.lastEdge.mi !== best.mi) {
var prev = edgeDistOf(state.lastEdge.tkey, state.lastEdge.mi, mine, edges);
if (prev && best.dist - prev.dist < C.SNAP.switchHyst) best = prev;
}
}
if (best) {
p.x += -best.s * best.nx;
p.y += -best.s * best.ny;
state.lastEdge = { tkey: best.tkey, mi: best.mi };
return true;
}
state.lastEdge = null;
return false;
}
function clampToBoard(p) {
var pad = 30;
if (p.x < pad) p.x = pad;
if (p.x > 1000 - pad) p.x = 1000 - pad;
if (p.y < pad) p.y = pad;
var yMax = 1000 - pad;
if (state.free) yMax = ((LAY.BOARD.h || LAY.BOARD.size) - 8) / WS;
if (p.y > yMax) p.y = yMax;
}
function hitTest(x, y, kind) {
for (var i = hits.length - 1; i >= 0; i--) {
var h = hits[i];
if (kind && h.kind !== kind) continue;
if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
}
return null;
}
function addHit(cx, cy, w, h, id, kind) {
var hw = Math.max(w, LAY.MIN_HIT), hh = Math.max(h, LAY.MIN_HIT);
hits.push({ x: cx - hw / 2, y: cy - hh / 2, w: hw, h: hh, id: id, kind: kind || 'btn' });
}
function onDown(x, y) {
env.audio.unlock();
state.activePointer = true;
if (state.page === 'boot') { bootTap(); return; }
if (state.overlay) {
var q0 = fromUiPoint(x, y);
handleOverlayDown(q0[0], q0[1]);
return;
}
if (state.page === 'home' || state.page === 'levels') { handlePageDown(x, y); return; }
if (state.page === 'play') handlePlayDown(x, y);
}
function onMove(x, y) {
if (!state.activePointer) return;
if (state.overlay) {
var qm = fromUiPoint(x, y);
x = qm[0]; y = qm[1];
}
if (state.scrollDrag) {
var sdy = y - state.scrollDrag.y0;
if (!state.scrollDrag.moved && Math.abs(sdy) > 10) {
state.scrollDrag.moved = true;
state.press = null;
}
if (state.scrollDrag.moved) {
if (state.scrollDrag.kind === 'levels') setLvScroll(state.scrollDrag.s0 - sdy);
else if (state.scrollDrag.kind === 'rank') setRankScroll(state.scrollDrag.s0 - sdy);
else if (state.scrollDrag.kind === 'frank') {
var fdy = state.scrollDrag.lastY - y;
if (Math.abs(fdy) >= 1) {
state.scrollDrag.lastY = y;
if (env.friend && env.friend.drag) {
try { env.friend.drag(fdy); } catch (e) {}
}
}
}
else setInviteScroll(state.scrollDrag.s0 - sdy);
}
return;
}
if (state.drag) {
var p = pieceOf(state.drag.id);
if (!p) return;
if (state.drag.mode === 'rotate') {
var rwx = d2w(x), rwy = d2wy(y);
var a = Math.atan2(rwy - p.y, rwx - p.x);
var d = a - state.drag.lastA;
while (d > Math.PI) d -= 2 * Math.PI;
while (d < -Math.PI) d += 2 * Math.PI;
state.drag.acc += d * 180 / Math.PI;
state.drag.lastA = a;
var q = Math.round(state.drag.acc / C.GESTURE.ringStep) * C.GESTURE.ringStep;
p.dAngle = state.drag.baseAngle + q;
p.ring = 0; p.breathe = 0;
return;
}
var slop = C.GESTURE.tapSlop == null ? 8 : C.GESTURE.tapSlop;
if (!state.drag.moved) {
var ddx = x - (state.drag.downX == null ? x : state.drag.downX);
var ddy = y - (state.drag.downY == null ? y : state.drag.downY);
if (ddx * ddx + ddy * ddy > slop * slop) state.drag.moved = true;
}
if (!state.drag.moved) return;
var wx = d2w(x) - state.drag.offX;
var wy = d2wy(y) - state.drag.offY;
p.x = wx; p.y = wy;
if (!p.onBoard) { p.onBoard = true; raisePiece(p); }
clampToBoard(p);
var bx0 = p.x, by0 = p.y;
var hit = snapPiece(p, true);
if (hit && !state.drag.hitPrev) haptic(C.SNAP.hapticMs);
state.drag.hitPrev = !!hit;
var sdx = p.x - bx0, sdy = p.y - by0;
var sd = Math.sqrt(sdx * sdx + sdy * sdy);
if (sd > 0.01) {
var kk = Math.pow(Math.max(0, 1 - sd / 150), 3);
p.x = bx0 + sdx * kk;
p.y = by0 + sdy * kk;
}
p.ring = hit ? 1 : 0;
p.breathe = hit ? (p.breathe || 0.001) : 0;
if (!state.free) {
var iss = pieceIssue(p);
p.issue = iss;
p.fit = !iss;
p.shake = iss === 'overlap' ? 240 : 0;
} else {
p.issue = null; p.fit = false; p.shake = 0;
}
}
}
function onUp(x, y) {
if (!state.activePointer) return;
if (state.overlay) {
var qu = fromUiPoint(x, y);
x = qu[0]; y = qu[1];
}
state.activePointer = false;
var scr0 = state.scrollDrag;
state.scrollDrag = null;
if (scr0 && scr0.moved) state.press = null;
var btn = state.press;
state.press = null;
if (btn) {
var h = hitTest(x, y);
if (h && h.id === btn) fireBtn(btn);
state.lastTap = null;
}
if (state.drag && state.drag.mode === 'rotate') {
state.lastTap = null;
var rp = pieceOf(state.drag.id);
var fh = !!state.drag.fromHandle;
var tapMove = fh ? Math.hypot(x - state.drag.startX, y - state.drag.startY) : 1e9;
if (fh && tapMove < C.GESTURE.handleTapMove) {
if (rp) {
var hb = rp.rot ? rp.rot.to : rp.dAngle;
var hto = hb + 45;
var hdev = hto - rp.dAngle;
if (Math.abs(hdev) > 90) { rp.dAngle = hto - (hdev > 0 ? 90 : -90); hdev = hto - rp.dAngle; }
var hdur = Math.min(C.ANIM.rotate, Math.max(60, Math.abs(hdev) / 45 * C.ANIM.rotate));
rp.rot = { from: rp.dAngle, to: hto, t: 0, dur: hdur };
rp.angle = ((rp.angle + 45) % 360 + 360) % 360;
state.steps++;
}
state.drag = null;
return;
}
var to = state.drag.baseAngle + Math.round(state.drag.acc / C.GESTURE.ringSnap) * C.GESTURE.ringSnap;
state.drag = null;
if (rp) {
rp.angle = ((to % 360) + 360) % 360;
if (Math.abs(rp.dAngle - to) > 0.01) {
rp.rot = { from: rp.dAngle, to: to, t: 0, dur: C.ANIM.rotate };
} else {
rp.dAngle = to;
}
state.steps++;
if (rp.onBoard) {
state.lastSnap = null;
var rsnap = snapPiece(rp, false);
if (rsnap) {
rp.pulse = 1; rp.ring = 1;
env.audio.play('sfx_snap');
haptic(C.SNAP.vibrateMs);
}
if (state.free) scheduleAutoJudge(); else runJudge(true);
}
}
return;
}
if (state.drag) {
var p = pieceOf(state.drag.id);
var moved = state.drag.moved;
var fromTray = state.drag.fromTray;
var downX = state.drag.downX, downY = state.drag.downY;
state.drag = null;
if (p) {
p.breathe = 0;
if (!moved) {
if (fromTray) p.onBoard = false;
state.selId = p.id;
var tapDist = (downX == null) ? 0 : Math.hypot(x - downX, y - downY);
var cleanTap = !fromTray && p.onBoard && tapDist < C.GESTURE.doubleTapMove;
var tapNow = nowMs();
if (cleanTap && state.lastTap && state.lastTap.id === p.id &&
(tapNow - state.lastTap.t) < C.GESTURE.doubleTapMs) {
if (!p.flip) {
p.flip = { t: 0 };
state.steps++;
env.audio.play('sfx_tap');
}
state.lastTap = null;
} else {
state.lastTap = cleanTap ? { id: p.id, t: tapNow } : null;
}
} else {
state.lastTap = null;
clampToBoard(p);
var preX = p.x, preY = p.y;
var snapped = snapPiece(p, false);
state.steps++;
if (Math.hypot(p.x - preX, p.y - preY) > 3) {
p.drawOff = { x: (preX - p.x) * WS, y: (preY - p.y) * WS, t: 0, dur: 90 };
}
if (snapped) {
p.pulse = 1; p.ring = 1;
env.audio.play('sfx_snap');
haptic(C.SNAP.vibrateMs);
}
if (state.free) scheduleAutoJudge(); else runJudge(true);
}
}
}
}
function pieceOf(id) {
for (var i = 0; i < state.pieces.length; i++) if (state.pieces[i].id === id) return state.pieces[i];
return null;
}
function rememberPin(id) {
if (!id) return;
state.qpin = id;
if (!state.qpins) state.qpins = [];
if (state.qpins.indexOf(id) < 0) state.qpins.push(id);
}
function pinnedIds() {
var src = (state.qpins && state.qpins.length) ? state.qpins : (state.qpin ? [state.qpin] : []);
var out = [], i;
for (i = 0; i < src.length; i++) if (src[i] && out.indexOf(src[i]) < 0) out.push(src[i]);
return out;
}
function fireBtn(id) {
env.audio.play('sfx_tap');
var lv = LEVELS[state.levelIdx];
switch (id) {
case 'back_home': go('home'); break;
case 'back_levels': go('levels'); break;
case 'start': {
if (clearedAll() && resumeIdx() < 0) { go('levels'); break; }
var ridx = resumeIdx();
var idx = ridx >= 0 ? ridx : Math.min((state.save.unlockedMax || 1) - 1, LEVELS.length - 1);
if (idx < 0) idx = 0;
openLevel(idx); break;
}
case 'to_levels': go('levels'); break;
case 'set_t4':
case 'set_t7': {
var nk = id === 'set_t4' ? 'tangram4' : 'tangram7';
if (nk !== state.setKey) useSet(nk);
break;
}
case 'settings': state.overlay = 'settings'; break;
case 'close_settings': state.overlay = null; hideProfileButton(); break;
case 'auth_ok': state.authBackToRank = false; requestProfile(); break;
case 'rank_auth':
state.authBackToRank = true;
state.overlay = 'auth';
state.authBtnRect = null;
state.dirty = true;
requestProfile();
break;
case 'auth_skip': closeAuthPrompt(true); break;
case 'toggle_sfx':
state.settingsFx = !state.settingsFx;
state.save.settings.sfx = state.settingsFx;
saveAudioPrefs(state.save.settings);
persist(); applyAudio(); break;
case 'toggle_bgm':
state.settingsBgm = !state.settingsBgm;
state.save.settings.bgm = state.settingsBgm;
saveAudioPrefs(state.save.settings);
persist(); applyAudio(); break;
case 'toggle_haptics':
state.settingsHaptics = !state.settingsHaptics;
state.save.settings.haptics = state.settingsHaptics;
saveAudioPrefs(state.save.settings);
persist();
if (state.settingsHaptics) haptic(C.SNAP.vibrateMs, true);
break;
case 'close_settings': state.overlay = null; hideProfileButton(); break;
case 'rot_ccw':
case 'rot_cw': {
var p = pieceOf(state.selId);
if (!p) break;
var delta = id === 'rot_cw' ? 45 : -45;
var base = p.rot ? p.rot.to : p.dAngle;
var to = base + delta;
var dev = to - p.dAngle;
if (Math.abs(dev) > 90) { p.dAngle = to - (dev > 0 ? 90 : -90); dev = to - p.dAngle; }
var dur = Math.min(C.ANIM.rotate, Math.max(60, Math.abs(dev) / 45 * C.ANIM.rotate));
p.rot = { from: p.dAngle, to: to, t: 0, dur: dur };
p.angle = ((p.angle + delta) % 360 + 360) % 360;
state.steps++;
break;
}
case 'flip': {
var q = pieceOf(state.selId);
if (!q || q.flip) break;
q.flip = { t: 0 };
state.steps++;
break;
}
case 'hint': {
if (state.tut && !state.free) { toast('教学关不用买提示，照着屏幕上的指令做就行'); break; }
if ((state.save.hintItems || 0) > 0) { useHintItem(); break; }
state.overlay = 'hint';
warmAd('hint');
env.audio.play('sfx_tap');
break;
}
case 'hint_ad': adStart('hint'); break;
case 'hint_coin': useHintCoin(); break;
case 'hint_item': useHintItem(); break;
case 'restart':
setupLevel(state.levelIdx, { keepTimer: true });
saveResume();
toast('已重排，倒计时继续');
break;
case 'qcard':
if (state.page === 'play' && state.free) {
state.qhint = { id: null };
state.overlay = 'qhint';
env.audio.play('sfx_tap');
}
break;
case 'qhint_ok':
if (state.qhint && state.qhint.id) rememberPin(state.qhint.id);
state.overlay = null;
state.qhint = null;
env.audio.play('sfx_tap');
break;
case 'tut_skip': tutSkip(); break;
case 'tut_dot_1': tutDotPick(1); break;
case 'tut_dot_2': tutDotPick(2); break;
case 'tut_dot_3': tutDotPick(3); break;
case 'next': nextLevel(); break;
case 'win_ad5': adStart('coin10'); break;
case 'replay': setupLevel(state.levelIdx); state.overlay = null;
setLevelScene();
break;
case 'to_list': state.overlay = null; gcHint(); go('levels'); break;
case 'to_home_from_result': state.overlay = null; gcHint(); go('home'); break;
case 'hud_energy': state.overlay = 'energy'; warmAd('energy'); break;
case 'entry_skin': state.overlay = 'skin'; break;
case 'entry_invite':
state.inviteScroll = 0;
state.overlay = 'invite';
inviteSync(function () {
if (!state.save) return;
state.save.inviteSeen = state.save.inviteCount || 0;
persist();
state.dirty = true;
});
break;
case 'entry_rank': openRank(null); break;
case 'share_pattern': sharePattern(); break;
case 'open_rank': openRank('result'); break;
case 'rank_t0': selectRankTab(0, true); break;
case 'rank_t1': selectRankTab(1, state.rankTab === 1); break;
case 'rank_t2': selectRankTab(2, true); break;
case 'rank_retry': cloudRank(state.rankTab, true); break;
case 'close_rank':
state.overlay = state.rankBack || null;
break;
case 'online_claim': state.overlay = 'online'; break;
case 'free_share': grantFreeEnergy(false); break;
case 'free_ad': adStart('energy'); break;
case 'ad_revive': adStart('revive'); break;
case 'coin_revive': doRevive(false); break;
case 'give_up': giveUp(); break;
case 'buy_confirm': buySkinItem(); break;
case 'buy_cancel': state.buyItem = null; state.overlay = 'skin'; break;
case 'invite_share': doInviteShare(); break;
case 'close_sheet':
case 'close_energy':
case 'close_hint':
case 'close_fail':
if (!state.adSim) state.overlay = null;
break;
case 'lvl': break;
default:
if (id.indexOf('invite_claim') === 0) {
inviteSync(function (err, st) {
if (st && (st.count || 0) === 0 && state.inviteErr) toast(state.inviteErr);
});
break;
}
if (id.indexOf('skin_tab_') === 0) { state.skinTab = +id.slice(9) || 0; break; }
if (id.indexOf('boardbg_') === 0) { pickSkinItem('boardbg', id.slice(8)); break; }
if (id.indexOf('bgfx_') === 0) { pickSkinItem('bgfx', id.slice(5)); break; }
if (id.indexOf('pstyle_') === 0) { pickSkinItem('pstyle', id.slice(7)); break; }
if (id.indexOf('online_o') === 0) { onlineClaim(id.slice(7)); break; }
if (id.indexOf('lvpage_') === 0) {
state.lvPage = +id.slice(7);
state.lvScroll = 0;
state.pageT = 0;
break;
}
if (id.indexOf('lvl_') === 0) {
var n = +id.slice(4);
if (n <= state.save.unlockedMax) openLevel(n - 1);
else toast('通关前一关后解锁');
}
}
}
function useHint() {
if (state.page !== 'play' || state.win) return false;
var pid = state.free ? pickFreeHintPiece() : pickHintPiece();
if (!pid) return false;
state.hintLv++;
state.hintPaid++;
if (!state.hintUsed) {
state.hintUsed = true;
state.save.hintUsed[String(state.levelIdx + 1)] = true;
persist();
}
if (state.free) {
state.qhint = { id: pid, t: 0 };
state.overlay = 'qhint';
env.audio.play('sfx_snap');
toast('这块板占题目里的这一块');
return true;
}
state.hint = { id: pid, t: 0 };
state.overlay = null;
env.audio.play('sfx_snap');
toast('已标出下一块的位置，照着摆就行');
return true;
}
function pickFreeHintPiece() {
var lv = LEVELS[state.levelIdx], order = DS.pieceOrder || [];
var seen = pinnedIds(), i, id;
var bad = {};
if (state.fres && state.fres.pieceBad) {
for (i = 0; i < order.length; i++) bad[order[i]] = state.fres.pieceBad[i] || 0;
}
var pending = [], unseenPending = [];
for (i = 0; i < lv.solution.length; i++) {
id = lv.solution[i].id;
if (slotCovered(lv.solution[i])) continue;
pending.push(id);
if (seen.indexOf(id) < 0 && unseenPending.indexOf(id) < 0) unseenPending.push(id);
}
if (!pending.length) return null;
function worst(list) {
if (!list.length) return null;
var top = list[0], k;
for (k = 1; k < list.length; k++) if ((bad[list[k]] || 0) > (bad[top] || 0)) top = list[k];
return top;
}
return worst(unseenPending) || worst(pending);
}
function useHintCoin() {
var H = C.HINT, s = state.save;
if ((s.coin || 0) < H.coinCost) { toast('巧币不足，看视频也能拿提示'); return; }
if (!canTakeHint()) return;
s.coin -= H.coinCost;
persist();
useHint();
}
function pieceSolved(p, st) {
return !!p && p.onBoard &&
Math.abs(p.x - st.x) <= 1 && Math.abs(p.y - st.y) <= 1 &&
Math.abs(((p.angle - st.angle) % 360 + 540) % 360 - 180) <= 1 &&
!!p.flipped === !!st.flipped;
}
function slotCovered(st) {
var slotPoly = G.toWorld(LOCAL[st.id], st);
var a = Math.abs(G.area(slotPoly));
if (!(a > 0)) return false;
for (var i = 0; i < state.pieces.length; i++) {
var q = state.pieces[i];
if (!q || !q.onBoard) continue;
if (G.overlapArea(piecePoly(q), slotPoly) > a * 0.98) return true;
}
return false;
}
function pickHintPiece() {
var lv = LEVELS[state.levelIdx], i, st, p, covered = [];
for (i = 0; i < lv.solution.length; i++) covered[i] = slotCovered(lv.solution[i]);
for (i = 0; i < lv.solution.length; i++) {
if (covered[i]) continue;
st = lv.solution[i]; p = pieceOf(st.id);
if (!p || !p.onBoard) return st.id;
}
for (i = 0; i < lv.solution.length; i++) {
if (covered[i]) continue;
st = lv.solution[i]; p = pieceOf(st.id);
if (!p || !pieceFit(p)) return st.id;
}
for (i = 0; i < lv.solution.length; i++) {
if (covered[i]) continue;
return lv.solution[i].id;
}
return null;
}
function handleOverlayDown(x, y) {
var h = hitTest(x, y);
if (h && h.id) { state.press = h.id; }
else if (state.overlay === 'qhint') {
if (state.qhint && state.qhint.id) rememberPin(state.qhint.id);
state.overlay = null; state.qhint = null;
}
else if (state.overlay === 'settings') { }
if (state.overlay === 'invite') {
var L0 = state.inviteList;
if (L0 && x >= L0.x && x <= L0.x + L0.w && y >= L0.y && y <= L0.y + L0.h) {
state.scrollDrag = { y0: y, s0: state.inviteScroll || 0, moved: false };
}
}
if (state.overlay === 'rank') {
var V = rankView();
var inView = x >= V.x && x <= V.x + V.w && y >= V.y && y <= V.y + V.h;
if (state.rankTab === 1 && inView) {
state.scrollDrag = { kind: 'frank', y0: y, lastY: y, moved: false };
} else if (state.rankScrollMax > 0 && inView) {
state.scrollDrag = { kind: 'rank', y0: y, s0: state.rankScroll || 0, moved: false };
}
}
}
function handlePageDown(x, y) {
var h = hitTest(x, y);
if (h && h.id) state.press = h.id;
if (state.page === 'levels') {
var V = state.lvView;
if (V && x >= V.x && x <= V.x + V.w && y >= V.y && y <= V.y + V.h) {
state.scrollDrag = { kind: 'levels', y0: y, s0: state.lvScroll || 0, moved: false };
}
}
}
function pieceRadii(p) {
var poly = piecePoly(p);
var inr = Infinity, circ = 0;
for (var i = 0; i < poly.length; i++) {
var a = poly[i], b = poly[(i + 1) % poly.length];
var d = G.distPtSeg([p.x, p.y], a, b);
if (d < inr) inr = d;
var dv = Math.hypot(a[0] - p.x, a[1] - p.y);
if (dv > circ) circ = dv;
}
return { inr: inr, circ: circ };
}
function handleLocal(p) {
var L = LOCAL[p.id], v = L[0], bd = -1, i, d;
for (i = 0; i < L.length; i++) {
d = L[i][0] * L[i][0] + L[i][1] * L[i][1];
if (d > bd) { bd = d; v = L[i]; }
}
var len = Math.sqrt(bd) || 1;
var out = C.GESTURE.handleOut / WS;
return [v[0] + v[0] / len * out, v[1] + v[1] / len * out];
}
function handleWorld(p) {
return G.toWorld([handleLocal(p)], {
x: p.x, y: p.y, angle: p.dAngle, flipped: p.dFlipped
})[0];
}
function handleDesign(p) {
var w = handleWorld(p);
return [w2d(w[0]), h2d(w[1])];
}
function handlePlayDown(x, y) {
var h = hitTest(x, y);
if (h && h.kind === 'btn') { state.press = h.id; return; }
if (state.win) return;
var wx = d2w(x), wy = d2wy(y);
if (state.selId) {
var hp = pieceOf(state.selId);
if (hp && hp.onBoard) {
var hd = handleDesign(hp);
var inBody = G.pointInPoly([x, y], piecePolyDesign(hp));
if (!inBody && Math.hypot(x - hd[0], y - hd[1]) <= C.GESTURE.handleRadius) {
hp.grabT = 1; hp.rot = null; state.selId = hp.id;
state.drag = { id: hp.id, mode: 'rotate', fromHandle: true,
baseAngle: hp.angle, acc: 0,
lastA: Math.atan2(wy - hp.y, wx - hp.x),
startX: x, startY: y };
state.lastTap = null;
env.audio.play('sfx_pick');
return;
}
}
}
var best = null, bestBoard = null;
for (var i = 0; i < state.pieces.length; i++) {
var p = state.pieces[i];
var poly = p.onBoard ? piecePolyDesign(p) : trayPoly(p);
if (!G.pointInPoly([x, y], poly)) continue;
var sp0 = p.onBoard ? null : SLOT_POS[p.slot];
var cx0 = p.onBoard ? w2d(p.x) : sp0.x;
var cy0 = p.onBoard ? h2d(p.y) : sp0.y;
var hit0 = { p: p, d: 0, sp: sp0, cx: cx0, cy: cy0 };
if (p.onBoard) {
if (!bestBoard || (p.z || 0) >= (bestBoard.p.z || 0)) bestBoard = hit0;
} else {
best = hit0;
}
}
if (bestBoard) best = bestBoard;
if (!best) {
for (var i2 = 0; i2 < state.pieces.length; i2++) {
var p2 = state.pieces[i2];
if (p2.onBoard) continue;
var sp2 = SLOT_POS[p2.slot];
var d2 = Math.hypot(x - sp2.x, y - sp2.y);
if (d2 <= C.LAYOUT.MIN_HIT / 2 && (!best || d2 < best.d)) {
best = { p: p2, d: d2, sp: sp2, cx: sp2.x, cy: sp2.y };
}
}
}
if (!best) { state.selId = null; return; }
var pc = best.p;
state.selId = pc.id;
pc.grabT = 1;
pc.rot = null;
raisePiece(pc);
if (!pc.onBoard) {
pc.onBoard = true;
pc.x = wx - (x - best.cx) / WS;
pc.y = wy - (y - best.cy) / WS;
clampToBoard(pc);
state.drag = { id: pc.id, offX: (x - best.cx) / WS, offY: (y - best.cy) / WS, moved: false, fromTray: true, mode: 'drag', downX: x, downY: y };
} else {
var rr = pieceRadii(pc);
var dC = Math.hypot(wx - pc.x, wy - pc.y);
var ringInner = Math.max(rr.inr, rr.circ * 0.55);
if (dC > ringInner) {
state.drag = { id: pc.id, mode: 'rotate', baseAngle: pc.angle, acc: 0,
lastA: Math.atan2(wy - pc.y, wx - pc.x) };
} else {
state.drag = { id: pc.id, offX: wx - pc.x, offY: wy - pc.y, moved: false, fromTray: false, mode: 'drag', downX: x, downY: y };
}
}
env.audio.play('sfx_pick');
}
function haptic(ms, force) {
if (!state.settingsHaptics) return false;
var t = nowMs();
if (!force && t - (state.hapticAt || 0) < 90) return false;
state.hapticAt = t;
if (env.vibrate) { try { env.vibrate(ms); } catch (e) {} }
return true;
}
function applyAudio() {
env.audio.setEnabled(state.settingsFx, state.settingsBgm);
}
function nowMs() { return Date.now(); }
function update(dt) {
state.time += dt;
state.dt = dt;
if (state.page === 'boot') {
var bt = state.boot;
var BA = C.BOOT_ART || {};
var minMs = BA.minMs || 2200, tailMs = BA.tailMs || 320;
bt.t += dt;
bt.real += dt;
var gate = Math.min(1, bt.t / minMs);
var want = Math.min(1, bt.p, gate);
bt.view += (want - bt.view) * Math.min(1, dt / 90);
if (bt.view < 0.0004) bt.view = 0;
if (bt.ended && bt.t >= minMs) {
bt.doneT = (bt.doneT || 0) + dt;
if (bt.doneT >= tailMs) { bt.view = 1; bootLanding(); }
}
}
if (state.overlay === 'fail') state.failT = (state.failT || 0) + dt;
onlineTick(dt);
if (state.page === 'play' && state.running && !state.overlay && !state.win) {
state.elapsed += dt / 1000;
var tutFreeze = !!(state.tut && C.TUTORIAL.freezeTimer);
if (state.timeLeft > 0 && !tutFreeze) {
state.timeLeft = Math.max(0, state.timeLeft - dt / 1000);
state.hearts = heartsOf(state.timeLeft, state.timeLimit || 1);
if (state.timeLeft <= 0) failLevel();
}
if (state.tut) {
state.tut.t += dt;
var tstep = tutStep();
if (tstep && tstep.kind === 'rot' && state.selId !== tstep.id && !state.drag) {
state.selId = tstep.id;
}
var tutReady = state.pieces && state.pieces.length === DS.pieceOrder.length;
if (!tstep && tutReady && !state.free) {
state.tut = null;
}
}
}
if (state.toast) { state.toast.t += dt; if (state.toast.t > 1600) state.toast = null; }
if (state.adSim) {
state.adSim.t += dt;
if (state.adSim.t >= C.ECON.adSimMs) adFinish();
}
if (state.fade < 1) state.fade = Math.min(1, state.fade + dt / C.ANIM.pageFade);
state.pageT += dt;
var wantDuck = state.overlay === 'result' || !!state.adWait;
if (wantDuck !== state.bgmDuck) {
state.bgmDuck = wantDuck;
if (env.audio.duck) env.audio.duck(wantDuck);
}
if (state.free && state.page === 'play' && !state.win && !state.overlay) {
if (state.autoT > 0) {
state.autoT -= dt;
if (state.autoT <= 0) { state.autoT = 0; autoJudge(); }
}
}
if (state.diffT > 0) state.diffT = Math.max(0, state.diffT - dt);
if (state.msgT > 0) state.msgT -= dt;
if (state.overlapT > 0) state.overlapT -= dt;
if (state.covT < 1) {
state.covT = Math.min(1, state.covT + dt / C.ANIM.progressTween);
var e = G.easeOutCubic(state.covT);
state.cov = state.covFrom + (state.covTo - state.covFrom) * e;
}
for (var i = 0; i < state.pieces.length; i++) {
var p = state.pieces[i];
if (p.rot) {
p.rot.t = Math.min(1, p.rot.t + dt / (p.rot.dur || C.ANIM.rotate));
var e2 = G.easeOutQuint(p.rot.t);
p.dAngle = p.rot.from + (p.rot.to - p.rot.from) * e2;
if (p.rot.t >= 1) { p.dAngle = p.rot.to; p.rot = null; afterTransform(p); }
}
if (p.flip) {
p.flip.t = Math.min(1, p.flip.t + dt / C.ANIM.flip);
if (p.flip.t >= 0.5 && p.flipped === p.dFlipped) p.dFlipped = !p.dFlipped;
if (p.flip.t >= 1) { p.flipped = p.dFlipped; p.flip = null; afterTransform(p); }
}
if (p.pulse > 0) p.pulse = Math.max(0, p.pulse - dt / C.SNAP.pulseMs);
if (p.ring > 0) p.ring = Math.max(0, p.ring - dt / C.SNAP.ringMs);
if (p.grabT > 0) p.grabT = Math.max(0, p.grabT - dt / C.ANIM.grab);
if (p.breathe > 0) p.breathe = (p.breathe + dt / C.SNAP.breatheMs) % 1;
if (p.shake > 0) p.shake = Math.max(0, p.shake - dt);
if (p.drawOff) {
p.drawOff.t += dt;
if (p.drawOff.t >= p.drawOff.dur) p.drawOff = null;
}
}
if (state.flower) {
state.flower.t += dt;
if (state.flower.t > C.WIN_FX.petalTotal) {
state.flower = null;
state.petalScene = null;
}
}
if (state.winFx) {
state.winFx.t += dt;
if (state.winFx.t > C.WIN_FX.life) state.winFx = null;
}
if (state.win) {
state.win.t += dt;
var vStars = state.result ? (state.result.stars | 0) : 0;
var vPerfect = vStars >= 3 && (C.WIN_CHECK && C.WIN_CHECK.perfectAt != null);
var vAt = vPerfect ? C.WIN_CHECK.perfectAt
: ((C.WIN_CHECK && C.WIN_CHECK.yesAt) || 0);
if (!state.winYesDone && state.win.t >= vAt) {
state.winYesDone = true;
env.audio.play(vPerfect ? 'sfx_perfect' : 'sfx_yes');
}
if (state.win.t > C.ANIM.winShrink + C.ANIM.winDelay && !state.overlay) {
state.overlay = 'result';
state.resT = 0;
state.starShown = 0;
state.coinSfxDone = false;
warmAd('coin10');
}
}
if (state.overlay === 'result') {
state.resT += dt;
if (state.mulFx) state.mulFx.t += dt;
var n = Math.min(3, Math.floor(state.resT / C.ANIM.starStep));
state.starShown = state.result ? Math.min(state.result.stars, n) : 0;
var cAt0 = C.WIN.rewardAnimAt == null ? 260 : C.WIN.rewardAnimAt;
if (!state.coinSfxDone && state.resT >= cAt0) {
state.coinSfxDone = true;
if (state.result && state.result.gain > 0) env.audio.play('sfx_coin');
}
}
if (state.overlay === 'rank') {
state.rankT += dt;
if (Date.now() - state.rankTickAt > 60000) {
state.rankTickAt = Date.now();
state.dirty = true;
if (state.rankTab === 2 && state.rankMeta.nextResetAt &&
Date.now() > state.rankMeta.nextResetAt) cloudRank(2);
}
}
if (!state.free && state.hint) {
var hsH = null, lvH = LEVELS[state.levelIdx];
for (var qh = 0; qh < lvH.solution.length; qh++) {
if (lvH.solution[qh].id === state.hint.id) hsH = lvH.solution[qh];
}
if (!hsH) state.hint = null;
else if (slotCovered(hsH)) state.hint = null;
}
if (state.press) state.pressT += dt;
}
function rr(x, y, w, h, r) {
r = Math.min(r, w / 2, h / 2);
ctx.beginPath();
ctx.moveTo(x + r, y);
ctx.lineTo(x + w - r, y);
ctx.arcTo(x + w, y, x + w, y + r, r);
ctx.lineTo(x + w, y + h - r);
ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
ctx.lineTo(x + r, y + h);
ctx.arcTo(x, y + h, x, y + h - r, r);
ctx.lineTo(x, y + r);
ctx.arcTo(x, y, x + r, y, r);
ctx.closePath();
}
function carr(x, y, w, h, r) {
r = Math.min(r, w / 2, h / 2);
ctx.moveTo(x + r, y);
ctx.lineTo(x + w - r, y);
ctx.arcTo(x + w, y, x + w, y + r, r);
ctx.lineTo(x + w, y + h - r);
ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
ctx.lineTo(x + r, y + h);
ctx.arcTo(x, y + h, x, y + h - r, r);
ctx.lineTo(x, y + r);
ctx.arcTo(x, y, x + r, y, r);
ctx.closePath();
}
function shadow(blur, dy, color) {
ctx.shadowBlur = qShadow(blur); ctx.shadowColor = color; ctx.shadowOffsetY = dy;
}
function noShadow() { ctx.shadowBlur = qShadow(0); ctx.shadowColor = 'transparent'; ctx.shadowOffsetY = 0; }
function rgbOf(c) {
if (!c) return null;
c = String(c).trim();
var m;
if (c.charAt(0) === '#') {
var h = c.slice(1);
if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
if (h.length !== 6) return null;
return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
}
m = c.match(/^rgba?\(([^)]+)\)$/i);
if (!m) return null;
var p = m[1].split(',');
if (p.length < 3) return null;
return { r: +p[0], g: +p[1], b: +p[2], a: p.length > 3 ? +p[3] : 1 };
}
function overRgb(fg, bg) {
if (!fg) return bg;
if (!bg) return fg;
var a = Math.max(0, Math.min(1, fg.a == null ? 1 : fg.a));
return {
r: fg.r * a + bg.r * (1 - a),
g: fg.g * a + bg.g * (1 - a),
b: fg.b * a + bg.b * (1 - a),
a: 1
};
}
function relLum(c) {
function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}
function contrastOf(a, b) {
var la = relLum(a), lb = relLum(b);
return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function bestInk(bg, base, inks) {
var b = rgbOf(base) || { r: 255, g: 255, b: 255, a: 1 };
var layer = overRgb(rgbOf(bg), b);
var best = (inks && inks[0]) || COL.text, bestC = -1;
for (var i = 0; inks && i < inks.length; i++) {
var ink = inks[i];
if (!ink) continue;
var c = contrastOf(layer, rgbOf(ink) || b);
if (c > bestC) { bestC = c; best = ink; }
}
return best;
}
function inkOnSurface(highlight, sub) {
var page = rgbOf(COL.bg || '#000000') || { r: 0, g: 0, b: 0, a: 1 };
var card = overRgb(rgbOf(COL.card || '#FFFFFF'), page);
var face = highlight ? COL.surfaceHi : COL.surface;
var main = sub ? (COL.textOnSurface || COL.textSub) : (COL.textOnSurface || COL.text);
return bestInk(face, 'rgb(' + Math.round(card.r) + ',' + Math.round(card.g) + ',' + Math.round(card.b) + ')',
[main, sub ? COL.textSub : COL.text, COL.inkOnLight || '#202A36']);
}
function text(str, x, y, size, color, align, weight, disp) {
ctx.font = font(size, weight, disp);
ctx.fillStyle = color;
ctx.textAlign = align || 'left';
ctx.textBaseline = 'middle';
ctx.fillText(str, x, y);
}
function textOutlined(str, x, y, size, color, outline, lw, align, weight) {
ctx.font = font(size, weight || '700', true);
ctx.textAlign = align || 'center';
ctx.textBaseline = 'middle';
ctx.lineJoin = 'round';
ctx.miterLimit = 2;
if (outline && lw) {
ctx.lineWidth = lw;
ctx.strokeStyle = outline;
ctx.strokeText(str, x, y);
}
ctx.fillStyle = color;
ctx.fillText(str, x, y);
}
function textFit(str, x, y, size, color, align, weight, maxW) {
var s = String(str === undefined || str === null ? '' : str);
if (maxW && ctx.measureText) {
ctx.font = font(size, weight);
if (meas(s) > maxW) {
while (s.length > 1 && meas(s + '…') > maxW) s = s.slice(0, -1);
s += '…';
}
}
text(s, x, y, size, color, align, weight);
}
function fShade(hex, pct) {
var n = parseInt(hex.slice(1), 16);
var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
r = Math.max(0, Math.min(255, Math.round(r * (1 + pct / 100))));
g = Math.max(0, Math.min(255, Math.round(g * (1 + pct / 100))));
b = Math.max(0, Math.min(255, Math.round(b * (1 + pct / 100))));
return 'rgb(' + r + ',' + g + ',' + b + ')';
}
function drawRosePetal(c, x, y, size, rot, flip, alpha, hex) {
if (alpha <= 0.01 || size <= 1) return;
var fx = flip;
if (fx > -0.12 && fx < 0.12) fx = fx < 0 ? -0.12 : 0.12;
var L = size, W = size * 0.80;
alpha *= 0.74 + 0.26 * Math.abs(fx);
var lit = 0.70 + 0.30 * Math.abs(fx);
if (fx < 0) lit *= 0.88;
c.save();
c.translate(x, y);
c.rotate(rot);
c.scale(fx, 1);
c.globalAlpha = alpha;
c.beginPath();
c.moveTo(0, 0);
c.bezierCurveTo(-W * 0.74, -L * 0.20, -W * 0.94, -L * 0.62, -W * 0.42, -L * 0.94);
c.quadraticCurveTo(-W * 0.24, -L * 0.83, -W * 0.11, -L * 0.97);
c.quadraticCurveTo(0, -L * 0.85, W * 0.11, -L * 0.97);
c.quadraticCurveTo(W * 0.24, -L * 0.83, W * 0.42, -L * 0.94);
c.bezierCurveTo(W * 0.94, -L * 0.62, W * 0.74, -L * 0.20, 0, 0);
c.closePath();
c.fillStyle = fShade(hex, (lit - 1) * 100);
c.fill();
c.beginPath();
c.moveTo(-W * 0.04, -L * 0.06);
c.bezierCurveTo(-W * 0.50, -L * 0.26, -W * 0.66, -L * 0.62, -W * 0.38, -L * 0.90);
c.bezierCurveTo(-W * 0.28, -L * 0.66, -W * 0.26, -L * 0.36, -W * 0.02, -L * 0.12);
c.closePath();
c.fillStyle = fShade(hex, (lit - 1) * 100 - 26);
c.fill();
c.beginPath();
c.moveTo(-W * 0.30, -L * 0.92);
c.quadraticCurveTo(0, -L * 0.80, W * 0.30, -L * 0.92);
c.strokeStyle = fShade(hex, 26);
c.lineWidth = Math.max(0.8, size * 0.05);
c.stroke();
c.restore();
}
function drawButterfly(c, x, y, size, rot, flap, alpha, pal) {
if (alpha <= 0.01) return;
var open = 0.24 + 0.76 * flap;
c.save();
c.translate(x, y);
c.rotate(rot);
c.globalAlpha = alpha;
for (var s = -1; s <= 1; s += 2) {
c.save();
c.scale(s * open, 1);
c.beginPath();
c.moveTo(size * 0.04, -size * 0.06);
c.bezierCurveTo(size * 0.52, -size * 0.86, size * 1.06, -size * 0.66, size * 0.94, -size * 0.14);
c.bezierCurveTo(size * 0.86, size * 0.10, size * 0.34, size * 0.12, size * 0.04, size * 0.02);
c.closePath();
c.fillStyle = pal.w1; c.fill();
c.strokeStyle = pal.e; c.lineWidth = Math.max(0.9, size * 0.06); c.stroke();
c.beginPath();
c.moveTo(size * 0.03, size * 0.05);
c.bezierCurveTo(size * 0.56, size * 0.16, size * 0.74, size * 0.56, size * 0.40, size * 0.88);
c.bezierCurveTo(size * 0.14, size * 1.00, -size * 0.04, size * 0.62, -size * 0.02, size * 0.26);
c.closePath();
c.fillStyle = pal.w2; c.fill(); c.stroke();
c.beginPath();
c.arc(size * 0.52, -size * 0.36, size * 0.15, 0, Math.PI * 2);
c.fillStyle = pal.s; c.fill();
c.restore();
}
c.beginPath();
if (c.ellipse) c.ellipse(0, size * 0.10, size * 0.075, size * 0.46, 0, 0, Math.PI * 2);
else c.arc(0, size * 0.10, size * 0.12, 0, Math.PI * 2);
c.fillStyle = '#3A2A1E'; c.fill();
c.beginPath();
c.moveTo(0, -size * 0.32);
c.quadraticCurveTo(-size * 0.30, -size * 0.70, -size * 0.46, -size * 0.88);
c.moveTo(0, -size * 0.32);
c.quadraticCurveTo(size * 0.30, -size * 0.70, size * 0.46, -size * 0.88);
c.strokeStyle = '#3A2A1E';
c.lineWidth = Math.max(0.7, size * 0.045);
c.stroke();
c.restore();
}
function makePetalScene(lv) {
var Wd = C.DESIGN.w;
var low = !!state.lowFps;
var petals = [], i, n = low ? 16 : 28;
for (i = 0; i < n; i++) {
petals.push({
x0: 20 + Math.random() * (Wd - 40),
y0: -30 - Math.random() * 210,
vx: (Math.random() - 0.5) * 70,
size: 17 + Math.random() * 13,
rot0: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 1.8,
flip0: Math.random() * Math.PI * 2, flipV: 1.0 + Math.random() * 2.0,
sway: Math.random() * Math.PI * 2, swayA: 10 + Math.random() * 18,
swayF: 0.8 + Math.random() * 0.9,
ci: (Math.random() * C.WIN_FX.petalColors.length) | 0,
delay: Math.random() * 900
});
}
var bfs = [], nb = low ? 3 : 5;
for (i = 0; i < nb; i++) {
bfs.push({
delay: 120 + i * 260,
x0: 70 + Math.random() * (Wd - 140),
y0: -40 - Math.random() * 120,
ax: 50 + Math.random() * 70, ay: 18 + Math.random() * 26,
fx: 0.5 + Math.random() * 0.5, fy: 0.85 + Math.random() * 0.7,
ph: Math.random() * Math.PI * 2,
drop: 55 + Math.random() * 40,
size: 18 + Math.random() * 8,
rot0: (Math.random() - 0.5) * 0.5,
flapHz: 6.2 + Math.random() * 3.4,
pal: C.WIN_FX.butterfly[i % C.WIN_FX.butterfly.length]
});
}
return { cx: Wd / 2, cy: 0, petals: petals, butterflies: bfs };
}
function drawPetalScene(t, low) {
var sc = state.petalScene;
if (!sc) return;
var life = C.WIN_FX.petalTotal;
var i, tt, a;
for (i = 0; i < sc.petals.length; i++) {
var p = sc.petals[i];
tt = (t - p.delay) / 1000;
if (tt <= 0) continue;
var k = 1.6, vt = 168;
var ek = 1 - Math.exp(-k * tt);
var x = p.x0 + p.vx * ek / k + Math.sin(tt * p.swayF * 6.283 + p.sway) * p.swayA * Math.min(1, tt / 0.6);
var y = p.y0 + (40 - vt) * ek / k + vt * tt;
a = Math.min(1, tt / 0.12);
if (t > life - 450) a *= Math.max(0, (life - t) / 450);
if (a <= 0.01) continue;
drawRosePetal(ctx, x, y, p.size, p.rot0 + p.spin * tt,
Math.cos(p.flip0 + p.flipV * tt), a, C.WIN_FX.petalColors[p.ci]);
}
for (i = 0; i < sc.butterflies.length; i++) {
var b = sc.butterflies[i];
tt = (t - b.delay) / 1000;
if (tt <= 0) continue;
var bx = b.x0 + Math.sin(tt * b.fx + b.ph) * b.ax + tt * 22;
var by = b.y0 + b.drop * tt + Math.sin(tt * b.fy + b.ph * 1.7) * b.ay;
a = Math.min(1, tt / 0.3);
if (t > life - 450) a *= Math.max(0, (life - t) / 450);
if (a <= 0.01) continue;
drawButterfly(ctx, bx, by, b.size, b.rot0 + Math.sin(tt * 1.4 + b.ph) * 0.24,
0.5 + 0.5 * Math.sin(tt * 6.283 * b.flapHz), a, b.pal);
}
}
function makeWinFx(lv) {
var pal = [];
DS.pieceOrder.forEach(function (id) { if (DS.pieces[id]) pal.push(DS.pieces[id].color); });
pal = pal.concat(['#FFD93D', '#FF6B6B', '#4D96FF', '#6BCB77', '#B983FF', '#FF9F1C', '#FFFFFF']);
var CF = C.WIN_FX, Wd = viewW(), X0 = viewX0();
var parts = [], wv, i;
for (wv = 0; wv < CF.waves.length; wv++) {
var w = CF.waves[wv];
var n = qParticles(w.n * (state.lowFps ? 0.55 : 1));
for (i = 0; i < n; i++) {
parts.push({
delay: w.at + Math.random() * (wv === 0 ? 120 : 420),
x: X0 + 18 + Math.random() * (Wd - 36),
y: -40 - Math.random() * (60 + wv * 46),
vx: (Math.random() - 0.5) * 46,
vy: 40 + Math.random() * 90,
w: 7 + Math.random() * 6,
h: 5 + Math.random() * 4,
rot0: Math.random() * Math.PI * 2,
spin: (Math.random() - 0.5) * 3.4,
flip0: Math.random() * Math.PI * 2,
flipV: 3.4 + Math.random() * 5.0,
sway: Math.random() * Math.PI * 2,
swayA: 11 + Math.random() * 20,
swayF: 0.7 + Math.random() * 1.1,
color: pal[(Math.random() * pal.length) | 0]
});
}
}
return { t: 0, parts: parts };
}
function drawWinFx() {
var fx = state.winFx;
if (!fx || state.reduceMotion) return;
var t = fx.t / 1000;
var CF = C.WIN_FX;
var fadeAll = t > CF.fadeStart ? Math.max(0, 1 - (t - CF.fadeStart) / CF.fadeDur) : 1;
if (fadeAll <= 0) return;
var k = CF.drag, vt = CF.terminal;
var H = DH() + 80;
for (var i = 0; i < fx.parts.length; i++) {
var p = fx.parts[i];
var tt = t - p.delay / 1000;
if (tt <= 0) continue;
var ek = 1 - Math.exp(-k * tt);
var x = p.x + p.vx * ek / k + Math.sin(tt * p.swayF * 6.283 + p.sway) * p.swayA * Math.min(1, tt / 0.7);
var y = p.y + (p.vy - vt) * ek / k + vt * tt;
if (y > H) continue;
var rot = p.rot0 + p.spin * tt;
var flip = p.flip0 + p.flipV * tt;
var cf = Math.cos(flip);
var acf = Math.abs(cf);
var hh = p.h * Math.max(0.07, acf);
var lit = (0.70 + 0.30 * acf) * (cf < 0 ? 0.86 : 1);
ctx.save();
ctx.globalAlpha = fadeAll * (tt < 0.14 ? tt / 0.14 : 1) * 0.95;
ctx.translate(x, y);
ctx.rotate(rot);
ctx.fillStyle = fShade(p.color, (lit - 1) * 100);
ctx.fillRect(-p.w / 2, -hh / 2, p.w, hh);
ctx.fillStyle = fShade(p.color, (lit - 1) * 100 + 16);
ctx.fillRect(-p.w / 2, -hh / 2, p.w, Math.max(0.6, hh * 0.38));
if (acf < 0.30) {
ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 * (1 - acf / 0.30)).toFixed(3) + ')';
ctx.lineWidth = 1;
ctx.beginPath();
ctx.moveTo(-p.w / 2, hh / 2);
ctx.lineTo(p.w / 2, hh / 2);
ctx.stroke();
}
ctx.restore();
}
}
function glossBtn(x, y, w, h, tone, pressed, disabled) {
var rad = h / 2, rim = C.BTN.rimW | 0, eh = C.BTN.edgeH | 0;
var A = disabled ? '#F1E6D2' : tone.a,
B = disabled ? '#E6D8BE' : tone.b,
E = disabled ? '#D6C4A6' : tone.edge;
ctx.save();
if (!disabled) shadow(C.BTN.shadowBlur, C.BTN.shadowDy + (pressed ? -3 : 0), 'rgba(96,64,32,0.26)');
rr(x, y, w, h, rad);
ctx.fillStyle = B; ctx.fill();
noShadow();
ctx.save(); rr(x, y, w, h, rad); ctx.clip();
ctx.fillStyle = grad('gb|' + Math.round(y) + '|' + Math.round(h) + '|' + A + B, function () {
var g = ctx.createLinearGradient(0, y, 0, y + h);
g.addColorStop(0, A); g.addColorStop(1, B);
return g;
});
ctx.fillRect(x, y, w, h);
ctx.fillStyle = E;
ctx.fillRect(x, y + h - eh, w, eh + 2);
ctx.fillStyle = grad('gl|' + Math.round(y) + '|' + Math.round(h) + A, function () {
var g2 = ctx.createLinearGradient(0, y, 0, y + h * 0.66);
g2.addColorStop(0, 'rgba(255,255,255,' + (C.BTN.glossA + 0.30) + ')');
g2.addColorStop(0.52, 'rgba(255,255,255,' + (C.BTN.glossA * 0.42) + ')');
g2.addColorStop(1, 'rgba(255,255,255,0)');
return g2;
});
ctx.fillRect(x, y, w, h * 0.66);
ctx.restore();
ctx.lineWidth = rim;
ctx.strokeStyle = disabled ? 'rgba(255,255,255,0.5)' : tone.rim;
rr(x + rim / 2, y + rim / 2, w - rim, h - rim, Math.max(2, rad - rim / 2));
ctx.stroke();
ctx.restore();
}
function btnText(str, x, y, size, ink, align, dark) {
if (dark) {
text(str, x, y, size, ink, align, '700', true);
} else {
textOutlined(str, x, y, size, ink, 'rgba(48,26,10,0.42)', 3, align, '700');
}
}
function drawButton(b) {
var pressed = state.press === b.id;
var dy = pressed ? 2 : 0;
var x = b.x - b.w / 2, y = b.y - b.h / 2 + dy;
ctx.save();
if (b.variant === 'primary' || b.variant === 'danger' || b.variant === 'ok' || b.variant === 'info') {
var isDanger = b.variant === 'danger';
var toneKey = b.variant === 'primary' ? 'primary' : b.variant;
var tn = (C.BTN.tones && C.BTN.tones[toneKey]) || C.BTN.tones.primary;
glossBtn(x, y, b.w, b.h, tn, pressed, !!b.disabled);
var fg = b.disabled ? 'rgba(122,96,60,0.55)' : tn.ink;
var darkInk = b.variant === 'primary' || b.variant === 'secondary';
if (b.cost != null) {
var csz = 28, cg1 = 11, cg2 = 5;
ctx.save();
ctx.font = font(b.size || 32, '700', true);
var twc = ctx.measureText ? meas(String(b.label)) : 0;
ctx.font = font(22, '700', true);
var ctxt = '-' + b.cost, tcw = ctx.measureText ? meas(ctxt) : 24;
ctx.restore();
var totW = twc + cg1 + csz + cg2 + tcw;
var cx0 = b.x - totW / 2;
btnText(b.label, cx0, b.y + dy, b.size || 32, fg, 'left', darkInk);
drawIcon('energy', cx0 + twc + cg1 + csz / 2, b.y + dy + 1, fg, 0.76);
text(ctxt, cx0 + twc + cg1 + csz + cg2, b.y + dy + 1, 22, fg, 'left', '700');
} else if (b.icon && b.iconInline) {
var isz = 34, igap = 9;
ctx.save(); ctx.font = font(b.size || 32, '700', true);
var tw = ctx.measureText ? meas(String(b.label)) : 0;
ctx.restore();
var x0 = b.x - (isz + igap + tw) / 2;
drawIcon(b.icon, x0 + isz / 2, b.y + dy, fg, b.iconScale || 0.95);
btnText(b.label, x0 + isz + igap, b.y + dy, b.size || 32, fg, 'left', darkInk);
} else if (b.icon) {
drawIcon(b.icon, b.x - b.w / 2 + 56, b.y + dy, fg, 0.95);
btnText(b.label, b.x + 18, b.y + dy, b.size || 32, fg, 'center', darkInk);
} else {
btnText(b.label, b.x, b.y + dy, b.size || 32, fg, 'center', darkInk);
}
} else if (b.variant === 'tool') {
var dis = !!b.disabled;
if (b.tone) {
var tn = b.tone;
var dkT = !!state.darkUi;
var cx0 = b.x - b.w / 2, cy0 = b.y - b.h / 2 + dy;
ctx.save();
if (!dis) shadow(0, 7, dkT ? 'rgba(0,0,0,0.34)' : 'rgba(122,98,66,0.16)');
rr(cx0, cy0, b.w, b.h, 30);
ctx.fillStyle = grad('tone|' + Math.round(cy0) + '|' + Math.round(b.h) + '|' +
(dis ? 'x' : 'n') + (dkT ? 'd' : 'l') + tn.bg1 + tn.bg2, function () {
var tg = ctx.createLinearGradient(0, cy0, 0, cy0 + b.h);
tg.addColorStop(0, dis ? (dkT ? '#2A313D' : '#F3E8D4') : tn.bg1);
tg.addColorStop(1, dis ? (dkT ? '#232A35' : '#E8DAC2') : tn.bg2);
return tg;
});
ctx.fill();
noShadow();
ctx.save(); rr(cx0, cy0, b.w, b.h, 30); ctx.clip();
ctx.fillStyle = dis ? (dkT ? '#1C222C' : '#DCCCAD') : tn.edge;
ctx.fillRect(cx0, cy0 + b.h - 6, b.w, 9);
if (ctx.ellipse) {
ctx.beginPath();
ctx.ellipse(b.x - b.w * 0.06, cy0 + 15, b.w * 0.30, 9, 0, 0, Math.PI * 2);
ctx.fillStyle = dkT ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.6)'; ctx.fill();
}
ctx.restore();
ctx.lineWidth = 2.2;
ctx.strokeStyle = dis ? 'rgba(150,128,98,0.30)' : 'rgba(104,72,40,0.30)';
rr(cx0, cy0, b.w, b.h, 30); ctx.stroke();
ctx.lineWidth = 1.6;
ctx.strokeStyle = dkT ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.55)';
rr(cx0 + 3.5, cy0 + 3.5, b.w - 7, b.h - 7, 26.5); ctx.stroke();
var artIc = C.ICON_ART && C.ICON_ART.enabled && C.ICON_ART.map[b.icon];
drawIcon(b.icon, b.x, b.y + dy - 3,
dis ? COL.disabledIcon : tn.ink, b.iconScale || (artIc ? 1.5 : 1.16));
ctx.restore();
} else {
rr(x, y, b.w, b.h, 26);
ctx.fillStyle = dis ? COL.disabledBg : COL.rim;
ctx.fill();
ctx.lineWidth = 2.5;
ctx.strokeStyle = dis ? COL.disabledBg : COL.cardEdge;
ctx.stroke();
ctx.lineWidth = 1.5;
ctx.strokeStyle = 'rgba(255,255,255,0.7)';
rr(x + 3.5, y + 3.5, b.w - 7, b.h - 7, 23);
ctx.stroke();
noShadow();
drawIcon(b.icon, b.x, b.y + dy,
dis ? COL.disabledIcon : COL.text, b.iconScale || 1);
}
if (b.badge) {
var bt = String(b.badge);
if (b.badge > 99) bt = '99+';
ctx.save();
ctx.font = font(17, '700', true);
var tw = ctx.measureText ? meas(bt) : 20;
var bw2 = Math.max(32, tw + 16), bh2 = 32;
var bcy = b.y - b.h / 2 + 6 + bh2 / 2 + (pressed ? 2 : 0);
var bcx = b.x + b.w / 2 - 6 - bw2 / 2;
rr(bcx - bw2 / 2 - 2.5, bcy - bh2 / 2 - 2.5, bw2 + 5, bh2 + 5, (bh2 + 5) / 2);
ctx.fillStyle = COL.rim;
ctx.fill();
rr(bcx - bw2 / 2, bcy - bh2 / 2, bw2, bh2, bh2 / 2);
ctx.fillStyle = COL.danger || '#D2553C';
ctx.fill();
ctx.lineWidth = 2;
ctx.strokeStyle = COL.dangerEdge || '#8C2A1B';
ctx.stroke();
ctx.restore();
textOutlined(bt, bcx, bcy + 1, 17, '#FFF6E4', 'rgba(120,32,18,0.55)', 3, 'center', '700');
}
} else if (b.variant === 'ghost') {
text(b.label, b.x, b.y + dy, b.size || 22, pressed ? COL.text : COL.textSub, 'center', '500');
} else {
var srad = b.h / 2;
var secTone = (C.BTN.tones && C.BTN.tones.secondary) || C.BTN.tones.primary;
glossBtn(x, y, b.w, b.h, secTone, pressed, !!b.disabled);
var sfg = b.disabled ? COL.disabledIcon : secTone.ink;
if (b.icon && b.iconInline) {
var isz2 = 34, igap2 = 9;
ctx.save(); ctx.font = font(b.size || 30, '700', true);
var tw2 = ctx.measureText ? meas(String(b.label)) : 0;
ctx.restore();
var x2 = b.x - (isz2 + igap2 + tw2) / 2;
drawIcon(b.icon, x2 + isz2 / 2, b.y + dy, sfg, b.iconScale || 0.95);
btnText(b.label, x2 + isz2 + igap2, b.y + dy, b.size || 30, sfg, 'left', true);
} else {
if (b.icon) drawIcon(b.icon, x + 46, b.y + dy, sfg, 0.86);
btnText(b.label, b.x + (b.icon ? 20 : 0), b.y + dy, b.size || 30,
sfg, 'center', '500');
}
}
ctx.restore();
}
function badgeDisc(rad, c1, c2, edge) {
var g = grad('bd|' + rad + '|' + c1 + c2 + (edge || ''), function () {
var gg = ctx.createLinearGradient(-rad * 0.6, -rad, rad * 0.5, rad);
gg.addColorStop(0, c1); gg.addColorStop(1, c2);
return gg;
});
ctx.beginPath(); ctx.arc(0, 0, rad, 0, Math.PI * 2);
ctx.fillStyle = g; ctx.fill();
ctx.lineWidth = 2.4; ctx.strokeStyle = edge || 'rgba(0,0,0,0.18)'; ctx.stroke();
ctx.beginPath(); ctx.arc(-rad * 0.28, -rad * 0.32, rad * 0.34, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,255,255,0.42)'; ctx.fill();
}
var iconPhase = 0;
var stickerOK = null;
function stickerPatch() {
if (stickerOK !== null) return stickerOK;
var oStroke = ctx.stroke, oFill = ctx.fill;
var ST_OUT = (C.ICON && C.ICON.out) || 2.8;
var ST_COLOR = (C.ICON && C.ICON.color) || 'rgba(74,46,26,0.92)';
var pStroke = function () {
if (iconPhase === 1) {
var lw = ctx.lineWidth, ss = ctx.strokeStyle;
ctx.lineWidth = (lw || 3) + ST_OUT * 2;
ctx.strokeStyle = ST_COLOR;
oStroke.call(ctx);
ctx.lineWidth = lw; ctx.strokeStyle = ss;
return;
}
oStroke.call(ctx);
};
var pFill = function () {
if (iconPhase === 1) {
var lw = ctx.lineWidth, ss = ctx.strokeStyle;
ctx.lineWidth = ST_OUT * 2;
ctx.strokeStyle = ST_COLOR;
oStroke.call(ctx);
ctx.lineWidth = lw; ctx.strokeStyle = ss;
return;
}
oFill.call(ctx);
};
try {
ctx.stroke = pStroke;
ctx.fill = pFill;
stickerOK = (ctx.stroke === pStroke && ctx.fill === pFill);
} catch (e) { stickerOK = false; }
return stickerOK;
}
function drawIcon(name, cx, cy, color, s, variant) {
s = s || 1;
var IA = C.ICON_ART;
var rec = IA && IA.enabled && IA.map[name];
var art = rec && env.images && env.images[rec.key];
if (art) {
var side = (rec.size || 32) * s;
ctx.save();
if (variant === 'off') ctx.globalAlpha = ctx.globalAlpha * (IA.offAlpha || 0.32);
ctx.drawImage(art, cx - side / 2, cy - side / 2 + (rec.dy || 0) * s, side, side);
ctx.restore();
return;
}
var stickerOn = !!(C.ICON && C.ICON.sticker) && !(state.quality && state.quality.tier === 0);
var useSticker = stickerOn && stickerPatch();
ctx.save();
ctx.translate(cx, cy);
ctx.scale(s, s);
for (var pass = useSticker ? 1 : 2; pass <= 2; pass++) {
iconPhase = pass;
ctx.strokeStyle = color; ctx.fillStyle = color;
ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
if (name === 'coin') {
badgeDisc(15.5, '#FFE07A', '#F5A623', 'rgba(150,90,10,0.55)');
ctx.strokeStyle = 'rgba(150,90,10,0.42)'; ctx.lineWidth = 1.6;
ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
ctx.fillStyle = '#B86E12';
ctx.beginPath();
for (var ci = 0; ci < 10; ci++) {
var ca = -Math.PI / 2 + ci * Math.PI / 5, cr = ci % 2 === 0 ? 6.6 : 2.9;
var cxx = Math.cos(ca) * cr, cyy = Math.sin(ca) * cr;
if (ci === 0) ctx.moveTo(cxx, cyy); else ctx.lineTo(cxx, cyy);
}
ctx.closePath(); ctx.fill();
} else if (name === 'energy') {
badgeDisc(15.5, '#8FE3FF', '#22A9E8', 'rgba(12,78,128,0.5)');
ctx.beginPath();
ctx.moveTo(3, -11); ctx.lineTo(-8, 1.5); ctx.lineTo(-1.5, 1.5);
ctx.lineTo(-4, 11); ctx.lineTo(8.5, -2.5); ctx.lineTo(1.5, -2.5);
ctx.closePath();
ctx.lineWidth = 2.4; ctx.strokeStyle = '#0E6FA8'; ctx.stroke();
ctx.fillStyle = '#FFFFFF'; ctx.fill();
} else if (name === 'hint') {
var by0 = -3.6;
var glow = grad('ic|' + name + '|' + color + '|' + s + '|glow', function () {
var gg = ctx.createRadialGradient(0, by0, 3, 0, by0, 21);
gg.addColorStop(0, 'rgba(255,214,92,0.60)');
gg.addColorStop(1, 'rgba(255,214,92,0)');
return gg;
});
ctx.beginPath(); ctx.arc(0, by0, 21, 0, Math.PI * 2);
ctx.fillStyle = glow; ctx.fill();
ctx.beginPath();
ctx.arc(0, by0, 10.6, Math.PI * 0.80, Math.PI * 2.20);
ctx.quadraticCurveTo(8.2, by0 + 11, 4.6, 10.4);
ctx.lineTo(-4.6, 10.4);
ctx.quadraticCurveTo(-8.2, by0 + 11, -8.4, by0 + 9.6);
ctx.closePath();
var bg2 = grad('ic|' + name + '|' + color + '|' + s + '|body', function () {
var gg = ctx.createLinearGradient(-9, -12, 7, 12);
gg.addColorStop(0, '#FFE888'); gg.addColorStop(0.55, '#FFCC4D'); gg.addColorStop(1, '#F5A623');
return gg;
});
ctx.fillStyle = bg2; ctx.fill();
ctx.lineWidth = 2.2; ctx.strokeStyle = '#D9861A'; ctx.stroke();
ctx.lineWidth = 2.4; ctx.strokeStyle = '#C57C16';
ctx.beginPath(); ctx.moveTo(-4.8, 14.2); ctx.lineTo(4.8, 14.2); ctx.stroke();
ctx.beginPath(); ctx.moveTo(-4.0, 18.0); ctx.lineTo(4.0, 18.0); ctx.stroke();
ctx.beginPath(); ctx.arc(-3.6, by0 - 3.4, 3.1, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fill();
} else if (name === 'rank') {
ctx.lineWidth = 3; ctx.strokeStyle = shadeHex(color, -0.18);
ctx.beginPath(); ctx.moveTo(-9, -11); ctx.lineTo(9, -11);
ctx.lineTo(6, -1); ctx.quadraticCurveTo(0, 5, -6, -1); ctx.closePath();
ctx.fillStyle = hexA(color, 0.42); ctx.fill(); ctx.stroke();
ctx.beginPath(); ctx.arc(-11, -7, 4, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
ctx.beginPath(); ctx.arc(11, -7, 4, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(0, 10); ctx.stroke();
ctx.lineWidth = 3.6; ctx.beginPath(); ctx.moveTo(-9, 12); ctx.lineTo(9, 12); ctx.stroke();
ctx.fillStyle = '#FFFFFF';
ctx.beginPath(); ctx.arc(0, -6, 2.4, 0, Math.PI * 2); ctx.fill();
} else if (name === 'online' || name === 'gift') {
ctx.fillStyle = hexA(color, 0.30);
ctx.strokeStyle = shadeHex(color, -0.2); ctx.lineWidth = 2.6;
rr(-13, -6, 26, 17, 3); ctx.fill(); ctx.stroke();
ctx.fillStyle = hexA(color, 0.46);
rr(-15, -10, 30, 6, 2); ctx.fill(); ctx.stroke();
ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(0, 11); ctx.stroke();
ctx.beginPath(); ctx.moveTo(0, -10); ctx.quadraticCurveTo(-12, -20, -7, -11); ctx.stroke();
ctx.beginPath(); ctx.moveTo(0, -10); ctx.quadraticCurveTo(12, -20, 7, -11); ctx.stroke();
ctx.fillStyle = '#FFFFFF';
ctx.beginPath(); ctx.arc(9, 1, 2, 0, Math.PI * 2); ctx.fill();
} else if (name === 'gear') {
ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2);
ctx.strokeStyle = shadeHex(color, -0.12); ctx.lineWidth = 3.4; ctx.stroke();
ctx.fillStyle = color;
for (var gi = 0; gi < 8; gi++) {
ctx.save(); ctx.rotate(gi * Math.PI / 4);
rr(-3.4, -16.5, 6.8, 7, 2); ctx.fill();
ctx.restore();
}
ctx.beginPath(); ctx.arc(0, 0, 3.8, 0, Math.PI * 2);
ctx.fillStyle = hexA(color, 0.35); ctx.fill();
ctx.strokeStyle = shadeHex(color, -0.2); ctx.lineWidth = 2.4; ctx.stroke();
} else if (name === 'heart') {
var hg = grad('ic|' + name + '|' + color + '|' + s + '|heart', function () {
var gg = ctx.createLinearGradient(0, -12, 0, 12);
gg.addColorStop(0, shadeHex(color, 0.28)); gg.addColorStop(1, color);
return gg;
});
ctx.beginPath();
ctx.moveTo(0, 14);
ctx.bezierCurveTo(-21, -2, -14, -17, 0, -7);
ctx.bezierCurveTo(14, -17, 21, -2, 0, 14);
ctx.closePath(); ctx.fillStyle = hg; ctx.fill();
ctx.beginPath(); ctx.arc(-5, -5, 2.6, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,255,255,0.62)'; ctx.fill();
} else if (name === 'invite') {
ctx.lineWidth = 3; ctx.strokeStyle = shadeHex(color, -0.15);
ctx.beginPath(); ctx.arc(-8, -7, 5, 0, Math.PI * 2); ctx.stroke();
ctx.beginPath(); ctx.arc(8, -7, 5, 0, Math.PI * 2); ctx.stroke();
ctx.beginPath(); ctx.arc(-8, 15, 10, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
ctx.beginPath(); ctx.arc(8, 15, 10, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
ctx.fillStyle = '#FF6B8A';
ctx.beginPath(); ctx.moveTo(0, 2);
ctx.bezierCurveTo(-7, -4, -4, -9, 0, -5);
ctx.bezierCurveTo(4, -9, 7, -4, 0, 2); ctx.closePath(); ctx.fill();
} else if (name === 'skin') {
ctx.lineWidth = 3; ctx.strokeStyle = shadeHex(color, -0.15);
if (ctx.ellipse) { ctx.beginPath(); ctx.ellipse(0, 0, 17, 13, 0, 0, Math.PI * 2); ctx.stroke(); }
else { ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.stroke(); }
var dots = ['#FF6B6B', '#4FA8E0', '#63C88B'];
for (var di = 0; di < 3; di++) {
ctx.beginPath(); ctx.arc(-7 + di * 8, -3 + (di === 1 ? -4 : 0), 3, 0, Math.PI * 2);
ctx.fillStyle = dots[di]; ctx.fill();
}
} else if (name === 'back') {
ctx.lineWidth = 5.2;
ctx.lineCap = 'round';
ctx.lineJoin = 'round';
ctx.beginPath();
ctx.moveTo(6.5, -12); ctx.lineTo(-8, 0); ctx.lineTo(6.5, 12);
ctx.stroke();
ctx.beginPath();
ctx.moveTo(-6.5, 0); ctx.lineTo(9, 0);
ctx.stroke();
} else if (name === 'rotL' || name === 'rotR') {
var cw = name === 'rotR';
var R2 = 12.4, TH = -Math.PI * 0.5;
ctx.lineWidth = 5.2; ctx.lineCap = 'round';
ctx.beginPath();
if (cw) ctx.arc(0, 0, R2, TH + Math.PI * 0.39, TH + Math.PI * 2, false);
else ctx.arc(0, 0, R2, TH - Math.PI * 0.39, TH - Math.PI * 2, true);
ctx.stroke();
ctx.save();
ctx.translate(0, -R2);
if (!cw) ctx.rotate(Math.PI);
ctx.beginPath();
ctx.moveTo(7.6, 0); ctx.lineTo(-5.6, -6.4); ctx.lineTo(-2.2, 0); ctx.lineTo(-5.6, 6.4);
ctx.closePath(); ctx.fill();
ctx.restore();
} else if (name === 'flip') {
ctx.lineWidth = 5; ctx.lineCap = 'round';
ctx.beginPath(); ctx.moveTo(-13, -7.5); ctx.lineTo(10, -7.5); ctx.stroke();
ctx.beginPath();
ctx.moveTo(14, -7.5); ctx.lineTo(5.4, -12.6); ctx.lineTo(5.4, -2.4);
ctx.closePath(); ctx.fill();
ctx.beginPath(); ctx.moveTo(13, 7.5); ctx.lineTo(-10, 7.5); ctx.stroke();
ctx.beginPath();
ctx.moveTo(-14, 7.5); ctx.lineTo(-5.4, 2.4); ctx.lineTo(-5.4, 12.6);
ctx.closePath(); ctx.fill();
} else if (name === 'restart') {
var R3 = 12.4;
ctx.lineWidth = 5; ctx.lineCap = 'round';
var arcs = [[Math.PI * 0.55, Math.PI * 1.45], [Math.PI * 1.55, Math.PI * 2.45]];
for (var ai = 0; ai < 2; ai++) {
ctx.beginPath();
ctx.arc(0, 0, R3, arcs[ai][0], arcs[ai][1], false);
ctx.stroke();
var hEnd = arcs[ai][1];
ctx.save();
ctx.translate(Math.cos(hEnd) * R3, Math.sin(hEnd) * R3);
ctx.rotate(Math.atan2(Math.cos(hEnd), -Math.sin(hEnd)));
ctx.beginPath();
ctx.moveTo(7.2, 0); ctx.lineTo(-5.4, -6.0); ctx.lineTo(-2.1, 0); ctx.lineTo(-5.4, 6.0);
ctx.closePath(); ctx.fill();
ctx.restore();
}
} else if (name === 'lock') {
ctx.lineWidth = 3.5;
rr(-11, -2, 22, 18, 4); ctx.fill();
ctx.beginPath();
ctx.arc(0, -3, 7, Math.PI, 0);
ctx.stroke();
} else if (name === 'desktop') {
ctx.lineWidth = 3;
rr(-10, -17, 17, 34, 4); ctx.stroke();
ctx.beginPath(); ctx.moveTo(-6, 12); ctx.lineTo(-1, 12); ctx.stroke();
ctx.lineWidth = 2.6;
rr(9, -6, 7, 7, 1.6); ctx.stroke();
rr(9, 3, 7, 7, 1.6); ctx.stroke();
rr(9, 12, 7, 7, 1.6); ctx.stroke();
} else if (name === 'close') {
ctx.lineWidth = 4.2;
ctx.beginPath(); ctx.moveTo(-10, -10); ctx.lineTo(10, 10); ctx.stroke();
ctx.beginPath(); ctx.moveTo(10, -10); ctx.lineTo(-10, 10); ctx.stroke();
} else if (name === 'share') {
ctx.beginPath(); ctx.arc(-11, 0, 4.6, 0, Math.PI * 2); ctx.fill();
ctx.beginPath(); ctx.arc(10, -9, 4.6, 0, Math.PI * 2); ctx.fill();
ctx.beginPath(); ctx.arc(10, 9, 4.6, 0, Math.PI * 2); ctx.fill();
ctx.lineWidth = 3;
ctx.beginPath(); ctx.moveTo(-7, -2); ctx.lineTo(6, -8); ctx.stroke();
ctx.beginPath(); ctx.moveTo(-7, 2); ctx.lineTo(6, 8); ctx.stroke();
} else if (name === 'video') {
ctx.save();
ctx.lineCap = 'round'; ctx.lineJoin = 'round';
ctx.strokeStyle = color; ctx.fillStyle = color;
ctx.lineWidth = 3;
ctx.beginPath(); ctx.moveTo(-5.2, -8.4); ctx.lineTo(-8.6, -15.2); ctx.stroke();
ctx.beginPath(); ctx.moveTo(5.2, -8.4); ctx.lineTo(8.6, -15.2); ctx.stroke();
ctx.beginPath(); ctx.arc(-8.9, -16.1, 2.0, 0, Math.PI * 2); ctx.fill();
ctx.beginPath(); ctx.arc(8.9, -16.1, 2.0, 0, Math.PI * 2); ctx.fill();
rr(-14, -8.6, 28, 21, 6.5);
ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();
ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();
ctx.fillStyle = color;
ctx.beginPath();
ctx.moveTo(-3.8, -2.4); ctx.lineTo(5.0, 1.9); ctx.lineTo(-3.8, 6.2);
ctx.closePath(); ctx.fill();
ctx.beginPath();
ctx.moveTo(15.6, -16.9); ctx.lineTo(16.5, -14.6); ctx.lineTo(18.8, -13.7);
ctx.lineTo(16.5, -12.8); ctx.lineTo(15.6, -10.5); ctx.lineTo(14.7, -12.8);
ctx.lineTo(12.4, -13.7); ctx.lineTo(14.7, -14.6);
ctx.closePath(); ctx.fill();
ctx.restore();
} else if (name === 'check') {
ctx.lineWidth = 4.6;
ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(-2, 8); ctx.lineTo(10, -8); ctx.stroke();
} else if (name === 'plus') {
ctx.lineWidth = 4.6;
ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(0, 9); ctx.stroke();
ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(9, 0); ctx.stroke();
}
}
iconPhase = 0;
ctx.restore();
}
function starTierIdx(v, tab) {
var T = (C.RANK && C.RANK.starTier && (C.RANK.starTier[tab] || C.RANK.starTier[0]));
var n = v | 0;
if (!T) return 0;
if (n >= T[0]) return 0;
if (n >= T[1]) return 1;
if (n >= T[2]) return 2;
return 3;
}
function starTierKey(v, tab) {
var SA = C.ICON_ART && C.ICON_ART.enabled ? C.ICON_ART.star : null;
if (!SA) return null;
return SA.on;
}
function starTierInk(v, tab) {
var A = (C.RANK && C.RANK.starInk) || [];
var i = starTierIdx(v, tab);
return A[i] || (i === 0 ? COL.starOn : COL.starOff);
}
function drawStar(cx, cy, r, filled, scale, vectorOnly, imgKey, tint) {
var SA = C.ICON_ART && C.ICON_ART.enabled && !vectorOnly ? C.ICON_ART.star : null;
var key = imgKey || (SA ? (filled ? SA.on : SA.off) : '');
var simg = key && env.images && env.images[key];
if (simg) {
var side = r * (SA.box || 2.02) * (scale || 1);
imgHQ();
ctx.drawImage(simg, cx - side / 2, cy - side / 2, side, side);
return;
}
ctx.save();
ctx.translate(cx, cy);
if (scale && scale !== 1) ctx.scale(scale, scale);
ctx.beginPath();
for (var i = 0; i < 10; i++) {
var a = -Math.PI / 2 + i * Math.PI / 5;
var rr2 = i % 2 === 0 ? r : r * 0.45;
var x = Math.cos(a) * rr2, y = Math.sin(a) * rr2;
if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
}
ctx.closePath();
ctx.fillStyle = tint || (filled ? COL.starOn : COL.starOff);
ctx.fill();
ctx.restore();
}
function drawHomeGlow(t, low) {
var spots = [
[0.20, 0.30, 0.62, 0.00],
[0.80, 0.60, 0.55, 1.90],
[0.46, 0.86, 0.50, 3.40]
];
var W = viewW(), X0 = viewX0(), H = DH();
var n = low ? 2 : 3;
for (var i = 0; i < n; i++) {
var s = spots[i];
var px = X0 + W * s[0] + Math.sin(t * (0.42 + i * 0.10) + s[3]) * 136;
var py = H * s[1] + Math.cos(t * (0.33 + i * 0.08) + s[3]) * 104;
var r = W * s[2] * (1 + 0.07 * Math.sin(t * 0.55 + i));
var gr = ctx.createRadialGradient(px, py, r * 0.10, px, py, r);
var ga = state.darkUi ? 0.5 : 1;
gr.addColorStop(0, 'rgba(255,244,214,' + (0.34 * ga).toFixed(3) + ')');
gr.addColorStop(0.55, 'rgba(255,232,190,' + (0.12 * ga).toFixed(3) + ')');
gr.addColorStop(1, 'rgba(255,232,190,0)');
ctx.fillStyle = gr;
ctx.fillRect(X0, 0, W, H);
}
drawHomeSweep(t);
}
function drawHomeSweep(t) {
var ph = (t / 11) % 1;
var W = viewW();
var sx = viewX0() + (-0.45 + ph * 1.9) * W;
ctx.save();
ctx.translate(sx, 0);
ctx.rotate(-0.16);
var lg = ctx.createLinearGradient(-260, 0, 260, 0);
lg.addColorStop(0, 'rgba(255,255,255,0)');
lg.addColorStop(0.5, 'rgba(255,255,255,' + (state.darkUi ? '0.05' : '0.12') + ')');
lg.addColorStop(1, 'rgba(255,255,255,0)');
ctx.fillStyle = lg;
ctx.fillRect(-260, -C.DESIGN.h, 520, C.DESIGN.h * 3);
ctx.restore();
}
function fxRnd(seed) {
var x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
return x - Math.floor(x);
}
function buildFxParts(key) {
var P = (C.BG_FX_PARTS && C.BG_FX_PARTS[key]) || {};
var mode = C.BG_FX[key] ? C.BG_FX[key].mode : 'glow';
var pal = ['#FF8A5B', '#4FA8E0', '#63C88B', '#A87BE8', '#D96A9B', '#FFC53D', '#3FB8B0'];
var out = { mode: mode, items: [], t: 0 };
var i, r1, r2, r3;
if (mode === 'bubbles' || mode === 'petals' || mode === 'geometric' ||
mode === 'snow' || mode === 'firefly') {
var cnt = qParticles(P.count || 22);
for (i = 0; i < cnt; i++) {
r1 = fxRnd(i * 4 + 1); r2 = fxRnd(i * 4 + 2); r3 = fxRnd(i * 4 + 3);
var r4 = fxRnd(i * 4 + 4);
out.items.push({
x: viewX0() + r1 * viewW(), y: r2 * DH(),
size: mode === 'bubbles' ? (10 + r3 * 34)
: mode === 'firefly' ? (2 + r3 * 4.5)
: mode === 'snow' ? (4.5 + r3 * 9) : (10 + r3 * 16),
sp: mode === 'firefly' ? (10 + r4 * 24)
: mode === 'snow' ? (28 + r4 * 46) : (18 + r4 * 42),
ph: r1 * 6.28, sway: mode === 'snow' ? (20 + r3 * 34) : (12 + r3 * 26),
color: mode === 'firefly' ? (r3 > 0.5 ? '#7FA83A' : '#C9812A')
: mode === 'snow' ? '#FFFFFF' : pal[i % pal.length],
spin: (r2 - 0.5) * 2.2,
rot: r3 * 6.28,
shape: i % 3
});
}
}
return out;
}
function drawFxLayer(tSec, dtMs, intensity) {
var key = state.save.bgFx || 'classic';
var def = C.BG_FX && C.BG_FX[key];
if (!def || def.mode === 'glow') return;
var inten = (intensity === undefined ? 1 : intensity);
if (state.reduceMotion) {
if (def.dark) drawFxDarkBase(def.mode);
return;
}
if (!state.fxParts || state.fxParts.mode !== def.mode) state.fxParts = buildFxParts(key);
var F = state.fxParts;
var low = !!state.lowFps;
var n = F.items.length;
var W = viewW(), H = DH();
var dt = Math.min(0.05, dtMs / 1000);
F.t += dt;
ctx.save();
if (def.dark) drawFxDarkBase(def.mode);
if (def.mode === 'bubbles' || def.mode === 'petals' || def.mode === 'geometric' ||
def.mode === 'snow' || def.mode === 'firefly') {
var step = low ? 2 : 1;
for (var i = 0; i < n; i += step) {
var it = F.items[i];
var yy, xx;
if (def.mode === 'bubbles') {
yy = ((it.y - F.t * it.sp) % (H + 120) + (H + 120)) % (H + 120) - 60;
xx = it.x + Math.sin(F.t * 0.8 + it.ph) * it.sway;
ctx.globalAlpha = 0.46 * inten;
ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 2;
ctx.beginPath(); ctx.arc(xx, yy, it.size, 0, Math.PI * 2); ctx.stroke();
var bg = ctx.createRadialGradient(xx - it.size * 0.3, yy - it.size * 0.3, 1, xx, yy, it.size);
bg.addColorStop(0, 'rgba(255,255,255,0.55)');
bg.addColorStop(0.7, hexA(it.color, 0.16));
bg.addColorStop(1, hexA(it.color, 0.34));
ctx.fillStyle = bg;
ctx.beginPath(); ctx.arc(xx, yy, it.size - 1, 0, Math.PI * 2); ctx.fill();
ctx.globalAlpha = 0.72 * inten; ctx.fillStyle = '#FFFFFF';
ctx.beginPath(); ctx.arc(xx - it.size * 0.32, yy - it.size * 0.32, Math.max(1.5, it.size * 0.14), 0, Math.PI * 2); ctx.fill();
} else if (def.mode === 'petals') {
yy = ((it.y + F.t * it.sp * 0.6) % (H + 100) + (H + 100)) % (H + 100) - 50;
xx = it.x + Math.sin(F.t * 0.9 + it.ph) * it.sway;
ctx.globalAlpha = 0.72 * inten;
ctx.save(); ctx.translate(xx, yy); ctx.rotate(it.rot + F.t * it.spin);
ctx.fillStyle = hexA(it.color, 0.92);
petalPath(ctx, it.size * 1.2); ctx.fill();
ctx.restore();
} else if (def.mode === 'snow') {
yy = ((it.y + F.t * it.sp) % (H + 100) + (H + 100)) % (H + 100) - 50;
xx = it.x + Math.sin(F.t * 1.1 + it.ph) * it.sway;
ctx.globalAlpha = 0.92 * inten; ctx.fillStyle = '#FFFFFF';
ctx.shadowColor = 'rgba(120,165,215,0.85)'; ctx.shadowBlur = qShadow(8);
ctx.beginPath(); ctx.arc(xx, yy, it.size * 0.5, 0, Math.PI * 2); ctx.fill();
ctx.shadowBlur = qShadow(0);
ctx.strokeStyle = 'rgba(140,175,215,0.5)'; ctx.lineWidth = 1.2; ctx.stroke();
if (it.size > 8) {
ctx.globalAlpha = 0.5 * inten; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1;
ctx.beginPath(); ctx.moveTo(xx - it.size, yy); ctx.lineTo(xx + it.size, yy);
ctx.moveTo(xx, yy - it.size); ctx.lineTo(xx, yy + it.size); ctx.stroke();
}
} else if (def.mode === 'firefly') {
yy = it.y + Math.sin(F.t * 0.5 + it.ph) * 40;
xx = it.x + Math.sin(F.t * 0.8 + it.ph * 1.6) * it.sway;
var fg = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(F.t * 2.2 + it.ph * 3));
ctx.globalAlpha = fg * 0.26 * inten;
ctx.fillStyle = it.color;
ctx.beginPath(); ctx.arc(xx, yy, it.size * 2.3, 0, Math.PI * 2); ctx.fill();
ctx.globalAlpha = fg * inten;
ctx.beginPath(); ctx.arc(xx, yy, it.size, 0, Math.PI * 2); ctx.fill();
ctx.globalAlpha = fg * 0.9 * inten;
ctx.fillStyle = '#FFFCF0';
ctx.beginPath(); ctx.arc(xx - it.size * 0.22, yy - it.size * 0.22, it.size * 0.40, 0, Math.PI * 2); ctx.fill();
} else {
yy = ((it.y - F.t * it.sp * 0.5) % (H + 120) + (H + 120)) % (H + 120) - 60;
xx = it.x + Math.sin(F.t * 0.7 + it.ph) * it.sway;
ctx.globalAlpha = 0.42 * inten;
ctx.save(); ctx.translate(xx, yy); ctx.rotate(it.rot + F.t * it.spin * 0.5);
ctx.fillStyle = hexA(it.color, 0.95);
var sz = it.size * 1.15;
ctx.beginPath();
if (it.shape === 0) { ctx.moveTo(-sz, sz * 0.6); ctx.lineTo(sz, sz * 0.6); ctx.lineTo(0, -sz); }
else if (it.shape === 1) { ctx.rect(-sz * 0.7, -sz * 0.7, sz * 1.4, sz * 1.4); }
else { ctx.moveTo(-sz, sz * 0.5); ctx.lineTo(sz * 0.6, sz * 0.5); ctx.lineTo(sz, -sz * 0.5); ctx.lineTo(-sz * 0.6, -sz * 0.5); }
ctx.closePath(); ctx.fill();
ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.stroke();
ctx.restore();
}
}
ctx.globalAlpha = 1; ctx.shadowBlur = qShadow(0);
}
ctx.restore();
}
function drawFxDarkBase(mode) {
var W = viewW(), X0 = viewX0(), H = DH();
var g = ctx.createLinearGradient(0, 0, W * 0.3, H);
if (mode === 'firefly') {
g.addColorStop(0, '#0C2230'); g.addColorStop(0.55, '#091C26'); g.addColorStop(1, '#05121A');
} else {
g.addColorStop(0, '#16234A'); g.addColorStop(0.55, '#0E1732'); g.addColorStop(1, '#070B1C');
}
ctx.fillStyle = g; ctx.fillRect(X0, 0, W, H);
var rg = ctx.createRadialGradient(375, H * 0.12, 20, 375, H * 0.12, Math.max(W, H) * 0.62);
rg.addColorStop(0, 'rgba(150,180,255,0.14)'); rg.addColorStop(1, 'rgba(150,180,255,0)');
ctx.fillStyle = rg; ctx.fillRect(X0, 0, W, H);
}
function petalPath(c, s) {
c.beginPath();
c.moveTo(0, -s);
c.bezierCurveTo(s * 0.9, -s * 0.5, s * 0.9, s * 0.6, 0, s);
c.bezierCurveTo(-s * 0.9, s * 0.6, -s * 0.9, -s * 0.5, 0, -s);
c.closePath();
}
function hexA(hex, a) {
var h = hex.replace('#', '');
if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
var v = parseInt(h, 16);
return 'rgba(' + ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
}
function drawBg(mode) {
var withArt = (mode === true || mode === 'home');
var fx = withArt && !state.reduceMotion;
var t = state.time / 1000;
var bgh = DH();
var W = viewW(), X0 = viewX0();
state.bgGeom = null;
state.bgPic = null;
var img = withArt && !state.darkUi && env.images && env.images.home_bg;
var wall = null;
if (!state.darkUi && env.images) {
if (mode === 'levels') wall = env.images.level_wall;
else if (mode === 'play') wall = env.images.play_wall;
}
var crisp = !!((img || wall) && (!C.HOME_VFX || C.HOME_VFX.photoCrisp !== false));
if (img || wall) {
var pic = img || wall;
var kb = (img && fx && !crisp) ? 1.06 : 1;
var sc = Math.max(W / (pic.width || 1), bgh / (pic.height || 1)) * kb;
var dw = (pic.width || 1) * sc, dh = (pic.height || 1) * sc;
var dx = X0 + (W - dw) / 2 + (img && fx && !crisp ? Math.sin(t * 0.26) * 22 : 0);
var dy = (bgh - dh) / 2 + (img && fx && !crisp ? Math.cos(t * 0.19) * 18 : 0);
ctx.drawImage(pic, dx, dy, dw, dh);
state.bgGeom = (wall && !img) ? { sc: sc, dy: dy, dx: dx, ih: pic.height || 0 } : null;
state.bgPic = wall || null;
if (COL.tint && !crisp) { ctx.fillStyle = COL.tint; ctx.fillRect(X0, 0, W, bgh); }
} else {
ctx.fillStyle = grad('bg|' + (state.save.skin || '') + '|' + Math.round(bgh), function () {
var g = ctx.createLinearGradient(0, 0, 0, bgh);
g.addColorStop(0, COL.bgTop || COL.card || '#FBF3E6');
g.addColorStop(0.45, COL.bg);
g.addColorStop(1, COL.bgDeep);
return g;
});
ctx.fillRect(X0, 0, W, bgh);
var la = state.darkUi ? 0.10 : 0.85;
ctx.fillStyle = grad('bgglow|' + (state.darkUi ? 'd' : 'l'), function () {
var rg = ctx.createRadialGradient(180, 180, 20, 180, 180, 620);
rg.addColorStop(0, 'rgba(255,255,255,' + la + ')');
rg.addColorStop(0.55, 'rgba(255,255,255,' + (la * 0.26).toFixed(3) + ')');
rg.addColorStop(1, 'rgba(255,255,255,0)');
return rg;
});
ctx.fillRect(X0, 0, W, bgh);
}
if (fx && !crisp) drawHomeGlow(t, !!state.lowFps);
}
function homeLayout() {
var HL = C.LAYOUT.HOME;
var bottom = Math.max(140, (view.safeBottom || 0) + 40);
var starY = DH() - bottom;
var startY = starY - 86;
var set7Y = startY - (HL.startGap || 126);
var set4Y = set7Y - (HL.setGap || 118);
return { starY: starY, set7Y: set7Y, set4Y: set4Y, startY: startY,
shift: Math.max(0, startY - HL.startY) };
}
function renderBoot() {
var w = C.DESIGN.w, h = DH(), bt = state.boot;
var pic = env.images && env.images.boot_bg;
var BA = C.BOOT_ART;
if (!pic || !BA || !BA.src) { renderBootClassic(); return; }
var W = viewW(), X0 = viewX0();
var sc = Math.max(W / (pic.width || 1), h / (pic.height || 1));
var dw = (pic.width || 1) * sc, dh = (pic.height || 1) * sc;
var dx = X0 + (W - dw) / 2, dy = (h - dh) / 2;
ctx.drawImage(pic, dx, dy, dw, dh);
var kx = dw / BA.src.w, ky = dh / BA.src.h;
var lg = env.images && env.images.logo;
var LO = BA.logo;
if (lg && LO && LO.w) {
var lw = LO.w * kx;
var lh = lw * (lg.height || 1) / (lg.width || 1);
var lcx = dx + (BA.src.w / 2) * kx;
var lcy = dy + LO.cy * ky;
if (lcy - lh / 2 < 6) lcy = 6 + lh / 2;
ctx.save();
ctx.shadowColor = 'rgba(120,78,40,0.16)';
ctx.shadowBlur = qShadow(12);
ctx.shadowOffsetY = 6;
ctx.drawImage(lg, lcx - lw / 2, lcy - lh / 2, lw, lh);
ctx.restore();
}
var B = BA.bar;
var bx = dx + B.x0 * kx, by = dy + B.y0 * ky;
var bw = (B.x1 - B.x0) * kx, bh = (B.y1 - B.y0) * ky;
var barDy = 0;
if (by + bh > h - 28) barDy = (h - 28) - (by + bh);
if (by + barDy < 8) barDy = 8 - by;
by += barDy;
var rad = bh / 2;
var pv = Math.max(0, Math.min(1, bt.view || 0));
if (pv > 0.004) {
ctx.save();
rr(bx, by, bw, bh, rad);
ctx.clip();
var fw = Math.max(bh, bw * pv);
ctx.fillStyle = grad('bootfill|' + Math.round(by) + '|' + Math.round(bh), function () {
var g = ctx.createLinearGradient(0, by, 0, by + bh);
g.addColorStop(0, BA.fillTop); g.addColorStop(0.45, BA.fillMid);
g.addColorStop(0.82, BA.fillLow); g.addColorStop(1, BA.fillEnd);
return g;
});
rr(bx, by, fw, bh, rad); ctx.fill();
ctx.fillStyle = 'rgba(255,255,255,0.30)';
ctx.fillRect(bx, by + bh * 0.12, fw, bh * 0.20);
ctx.restore();
}
var pc = BA.pct;
var pcY = dy + pc.cy * ky + barDy;
if (pcY < 24) pcY = 24;
if (pcY > h - 24) pcY = h - 24;
text(Math.round(pv * 100) + '%',
dx + pc.right * kx, pcY,
pc.size * ky, BA.pctColor, 'right', '700');
text(C.version + ' · ' + (C.BRAND && C.BRAND.name ? C.BRAND.name : ''),
w / 2, h - 44, 16, 'rgba(122,74,38,0.50)', 'center', '500');
}
function renderBootClassic() {
var w = C.DESIGN.w, h = DH(), bt = state.boot;
var W = viewW(), X0 = viewX0();
var bg = env.images && env.images.board_cream;
if (bg) {
var bs = Math.max(W / (bg.width || 1), h / (bg.height || 1));
ctx.drawImage(bg, X0 + (W - bg.width * bs) / 2, (h - bg.height * bs) / 2,
bg.width * bs, bg.height * bs);
ctx.fillStyle = 'rgba(255,250,240,0.34)';
ctx.fillRect(X0, 0, W, h);
} else {
ctx.fillStyle = grad('boot|' + Math.round(h), function () {
var g = ctx.createLinearGradient(0, 0, 0, h);
g.addColorStop(0, '#FDF6E8'); g.addColorStop(1, '#EFDDC2');
return g;
});
ctx.fillRect(X0, 0, W, h);
}
ctx.fillStyle = grad('bootlight|' + Math.round(h), function () {
var rg = ctx.createRadialGradient(X0 + W * 0.20, h * 0.14, 20, X0 + W * 0.20, h * 0.14, Math.max(W, h) * 0.95);
rg.addColorStop(0, 'rgba(255,255,255,0.58)');
rg.addColorStop(0.55, 'rgba(255,255,255,0.14)');
rg.addColorStop(1, 'rgba(255,255,255,0)');
return rg;
});
ctx.fillRect(X0, 0, W, h);
var e = G.easeOutCubic(Math.min(1, bt.t / 420));
var fw = 468, fh = fw * 777 / 600;
var fcx = w / 2, fcy = Math.max(fh / 2 + 70, h * 0.445);
var fr = env.images && env.images.frame_wood;
ctx.save();
ctx.globalAlpha = e;
ctx.translate(fcx, fcy);
ctx.scale(0.96 + 0.04 * e, 0.96 + 0.04 * e);
ctx.translate(-fcx, -fcy);
if (fr) {
ctx.drawImage(fr, fcx - fw / 2, fcy - fh / 2, fw, fh);
} else {
shadow(18, 8, 'rgba(96,64,32,0.22)');
rr(fcx - fw / 2, fcy - fh / 2, fw, fh, 24);
ctx.fillStyle = COL.card; ctx.fill();
noShadow();
ctx.lineWidth = 3; ctx.strokeStyle = COL.cardEdge;
rr(fcx - fw / 2, fcy - fh / 2, fw, fh, 24); ctx.stroke();
}
var pw = fw * 479 / 600, ph = fh * 656 / 777;
var pcy = fcy - fh / 2 + fh * (64 + 656 / 2) / 777;
var lx = fcx;
textOutlined('方寸巧拼', lx, pcy - ph * 0.20, 52, COL.text, 'rgba(255,250,238,0.9)', 3.5, 'center', '700');
ctx.save();
rr(lx - 44, pcy - ph * 0.075, 88, 2.5, 1.2);
ctx.fillStyle = hexA(COL.brass || '#E8C88F', 0.95); ctx.fill();
ctx.restore();
text('四巧 · 七巧 · 慢慢拼', lx, pcy - ph * 0.005, 18, COL.textSub, 'center', '500');
var pw2 = 236, ph2 = 12;
var pct = Math.round(bt.view * 100);
text(pct + '%', lx, pcy + ph * 0.20, 20, COL.goldDeep, 'center', '700');
var bx = lx - pw2 / 2, byy = pcy + ph * 0.255;
ctx.save();
rr(bx, byy, pw2, ph2, ph2 / 2);
ctx.fillStyle = 'rgba(150,110,66,0.16)'; ctx.fill();
ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(150,110,66,0.22)';
rr(bx, byy, pw2, ph2, ph2 / 2); ctx.stroke();
if (bt.view > 0.01) {
ctx.save();
rr(bx, byy, Math.max(ph2, pw2 * bt.view), ph2, ph2 / 2);
ctx.clip();
ctx.fillStyle = grad('bootbar', function () {
var g = ctx.createLinearGradient(bx, 0, bx + pw2, 0);
g.addColorStop(0, '#F6C15A'); g.addColorStop(1, COL.goldDeep || '#E29320');
return g;
});
ctx.fillRect(bx, byy, pw2, ph2);
ctx.fillStyle = 'rgba(255,255,255,0.35)';
ctx.fillRect(bx, byy + 1, pw2, 4);
ctx.restore();
}
ctx.restore();
ctx.restore();
text(C.version + ' · ' + (C.BRAND && C.BRAND.name ? C.BRAND.name : ''),
w / 2, h - 46, 16, hexA(COL.textSub, 0.75), 'center', '500');
}
function renderHome() {
drawBg(true);
drawFxLayer(state.time / 1000, state.dt || 16);
var t = state.time / 1000;
var float = Math.sin(t * 1.4) * 3;
var HL = homeLayout();
var starY = HL.starY, set7Y = HL.set7Y, set4Y = HL.set4Y, startY = HL.startY;
var homeShift = HL.shift;
var V = C.HOME_VFX || {};
var logo = env.images && env.images.logo;
var logoH = 0;
if (logo) {
var LO = C.HOME_LOGO || {};
var lw = LO.w || 500;
logoH = lw * (logo.height || 1) / (logo.width || 1);
var lcy = (LO.cy || 360) + float * 0.5;
var bob = state.reduceMotion ? 0 : Math.sin(t * 1.2) * 1.6;
ctx.save();
ctx.shadowColor = 'rgba(120,78,40,0.18)';
ctx.shadowBlur = qShadow(10);
ctx.shadowOffsetY = 5;
ctx.drawImage(logo, (C.DESIGN.w - lw) / 2, lcy - logoH / 2 + bob, lw, logoH);
ctx.restore();
} else {
ctx.save();
var titleScale = 1 + 0.012 * Math.sin(t * 1.6);
ctx.translate(C.DESIGN.w / 2, 412 + float);
ctx.scale(titleScale, titleScale);
if (V.titleGlow !== false) {
ctx.shadowColor = V.titleGlowColor || 'rgba(255,255,255,0.55)';
ctx.shadowBlur = qShadow(22);
}
ctx.font = V.titleFontFamily ? ('700 78px ' + V.titleFontFamily) : font(78, '700', true);
ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
ctx.lineJoin = 'round';
if (V.titleStroke) {
ctx.lineWidth = V.titleStroke;
ctx.strokeStyle = V.titleStrokeColor || COL.woodDark || '#6B4223';
ctx.strokeText(C.BRAND.name, 0, 0);
}
ctx.shadowColor = 'rgba(96,64,32,0.28)';
ctx.shadowBlur = qShadow(12);
ctx.shadowOffsetY = 4;
ctx.fillStyle = V.titleFill || COL.cream || '#FFF4D8';
ctx.fillText(C.BRAND.name, 0, 0);
ctx.restore();
textOutlined(C.BRAND.slogan, C.DESIGN.w / 2, 480 + float, 26,
COL.text, 'rgba(255,250,238,0.88)', 4.5, 'center', '500');
}
var deco = C.HOME_DECO;
if (!logo || V.decoWithLogo) {
var decoX = C.DESIGN.w / 2 + deco.cxOff, decoY = deco.cy + float + homeShift * 0.45;
if (V.decoHalo !== false && !state.reduceMotion) {
ctx.save();
var halo = ctx.createRadialGradient(decoX, decoY + 20, 20, decoX, decoY + 20, 300);
halo.addColorStop(0, hexA(COL.gold || '#FFB93D', 0.16));
halo.addColorStop(1, hexA(COL.gold || '#FFB93D', 0));
ctx.fillStyle = halo;
ctx.fillRect(decoX - 320, decoY - 300, 640, 640);
var sn = V.decoSparkN || 10;
for (var q = 0; q < sn; q++) {
var qa = (q / sn) * Math.PI * 2 + t * 0.35;
var qr = 210 + Math.sin(t * 1.2 + q) * 22;
var qx = decoX + Math.cos(qa) * qr * 1.05;
var qy = decoY + Math.sin(qa) * qr * 0.52 + 20;
var qa2 = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2 + q * 1.7));
ctx.globalAlpha = qa2;
ctx.fillStyle = q % 2 ? '#FFFFFF' : (COL.gold || '#FFB93D');
var qs = q % 3 === 0 ? 4 : 2.4;
ctx.beginPath(); ctx.arc(qx, qy, qs, 0, Math.PI * 2); ctx.fill();
}
ctx.restore();
}
for (var i = 0; i < deco.pieces.length; i++) {
var d = deco.pieces[i];
var bob = Math.sin(t * 1.1 + i * 0.9) * 3;
ctx.save();
ctx.translate(C.DESIGN.w / 2 + deco.cxOff, decoY + bob);
ctx.beginPath();
for (var k = 0; k < d.pts.length; k++) {
if (k === 0) ctx.moveTo(d.pts[k][0], d.pts[k][1]);
else ctx.lineTo(d.pts[k][0], d.pts[k][1]);
}
ctx.closePath();
shadow(12, 4, 'rgba(96,64,32,0.13)');
ctx.fillStyle = d.c;
ctx.fill();
noShadow();
ctx.lineWidth = 2;
ctx.strokeStyle = 'rgba(255,255,255,0.6)';
ctx.stroke();
ctx.restore();
}
}
var HU = C.LAYOUT.HUD;
var hy = view.safeTop + HU.y0;
var ey = hy + HU.rowGap;
var coinLabel = String(state.save.coin || 0);
var energyLabel = (state.save.energy || 0) + '/' + state.save.energyMax;
ctx.font = font(HU.fontSize, HU.fontWeight);
var pwCoin = HU.padL + meas(coinLabel) + HU.padR;
var pwEnergy = HU.padL + meas(energyLabel) + HU.plusPad;
var pillW = Math.max(pwCoin, pwEnergy, HU.pillMinW);
var hudIconX = HU.rightAnchor
? (C.DESIGN.w - HU.rightPad - HU.pillDx - pillW)
: HU.iconX;
function hudPill(iconName, iconColor, iconScale, label, rowY) {
var px = hudIconX + HU.pillDx;
var pw = pillW;
var ph = HU.pillH;
ctx.save();
shadow(10, 4, 'rgba(96,64,32,0.24)');
rr(px, rowY - ph / 2, pw, ph, ph / 2);
ctx.fillStyle = (state.darkUi && HU.pillFillDark) ? HU.pillFillDark : HU.pillFill;
ctx.fill();
noShadow();
ctx.lineWidth = HU.border;
ctx.strokeStyle = HU.pillStroke;
ctx.stroke();
ctx.restore();
drawIcon(iconName, hudIconX, rowY, iconColor, iconScale);
text(label, px + HU.padL, rowY + 1, HU.fontSize, HU.textColor, 'left', HU.fontWeight);
return px + pw;
}
hudPill('coin', COL.gold, HU.coinScale, coinLabel, hy);
var energyRight = hudPill('energy', '#3DBEF0', HU.energyScale, energyLabel, ey);
var pcx = energyRight - HU.plusInset, pcy = ey, pr = HU.plusR;
ctx.save();
shadow(8, 3, 'rgba(38,150,86,0.38)');
ctx.beginPath(); ctx.arc(pcx, pcy, pr, 0, Math.PI * 2);
ctx.fillStyle = HU.plusFill;
ctx.fill();
noShadow();
ctx.lineWidth = 2;
ctx.strokeStyle = 'rgba(255,255,255,0.85)';
ctx.stroke();
ctx.restore();
drawIcon('plus', pcx, pcy, '#FFFFFF', 0.5);
addHit(pcx, pcy, HU.plusHit, HU.plusHit, 'hud_energy');
var H = C.LAYOUT.HOME;
function homeEntry(id, icon, label, ex, eyy, badge) {
if (V.ringPulseMs && !state.reduceMotion) {
var ph2 = (state.time % V.ringPulseMs) / V.ringPulseMs;
var wave = 0.5 + 0.5 * Math.sin(ph2 * Math.PI * 2 - eyy / 90);
ctx.save();
ctx.shadowColor = hexA(COL.gold || '#FFB93D', 0.35 + wave * 0.3);
ctx.shadowBlur = qShadow(8 + wave * 14);
rr(ex - H.entryW / 2, eyy - H.entryW / 2, H.entryW, H.entryW, 24);
ctx.fillStyle = COL.card; ctx.fill();
ctx.restore();
}
var eb = { id: id, x: ex, y: eyy, w: H.entryW, h: H.entryW, variant: 'tool', icon: icon };
var icRec = C.ICON_ART && C.ICON_ART.enabled && C.ICON_ART.map[icon];
if (icRec && env.images && env.images[icRec.key]) {
eb.iconScale = H.entryIconScale || 2.2;
}
addHit(ex, eyy, H.entryW, H.entryW, id);
drawButton(eb);
textOutlined(label, ex, eyy + H.labelDy, H.labelSize,
COL.text, 'rgba(255,250,238,0.85)', 3.5, 'center', '500');
if (badge) {
ctx.beginPath(); ctx.arc(ex + 36, eyy - 36, 8, 0, Math.PI * 2);
ctx.fillStyle = '#FF5A5A'; ctx.fill();
}
}
var lx = H.entryX, rx = C.DESIGN.w - H.entryX, e0 = H.entryY0, eg = H.entryGap;
homeEntry('entry_skin', 'skin', '皮肤', lx, e0);
homeEntry('entry_invite', 'invite', '邀请有礼', lx, e0 + eg, inviteHasNews());
homeEntry('entry_rank', 'rank', '排行榜', rx, e0);
var oReady = onlineClaimCount();
homeEntry('online_claim', 'online', '在线奖励', rx, e0 + eg * 1.5);
var otxt = oReady > 0 ? ('可领 ' + oReady) : onlineClock(onlineSecNow());
var bbx = rx, bby = e0 + eg * 1.5 - 70, bw2 = 92, bh2 = 36;
ctx.save();
rr(bbx - bw2 / 2, bby - bh2 / 2, bw2, bh2, bh2 / 2);
ctx.fillStyle = oReady > 0 ? '#FF5A5A' : 'rgba(255,255,255,0.95)';
ctx.fill();
noShadow();
ctx.restore();
text(otxt, bbx, bby, 19, oReady > 0 ? '#FFFFFF' : COL.goldDeep, 'center', '700');
var allDone = clearedAll();
var ri = resumeIdx();
var startLabel = allDone
? '已通关'
: (ri >= 0
? '继续 第 ' + (ri + 1) + ' 关'
: (state.save.unlockedMax > 1
? '继续 第 ' + Math.min(state.save.unlockedMax, LEVELS.length) + ' 关'
: '开始'));
var b1 = { id: 'start', x: C.DESIGN.w / 2, y: startY, w: 420, h: 108, label: startLabel, variant: 'primary', size: 32 };
addHit(b1.x, b1.y, b1.w, b1.h, 'start');
drawButton(b1);
if (V.btnShineMs && !state.reduceMotion) {
var shinePh = (state.time % V.btnShineMs) / V.btnShineMs;
var sx0 = b1.x - b1.w / 2 - 90 + shinePh * (b1.w + 180);
ctx.save();
rr(b1.x - b1.w / 2, b1.y - b1.h / 2, b1.w, b1.h, b1.h / 2); ctx.clip();
var sg = ctx.createLinearGradient(sx0 - 60, 0, sx0 + 60, 0);
sg.addColorStop(0, 'rgba(255,255,255,0)');
sg.addColorStop(0.5, 'rgba(255,255,255,0.42)');
sg.addColorStop(1, 'rgba(255,255,255,0)');
ctx.fillStyle = sg;
ctx.save(); ctx.rotate(-0.14);
ctx.fillRect(sx0 - 80, b1.y - b1.h, 160, b1.h * 3);
ctx.restore();
ctx.restore();
}
var SET_PIECE_COLORS = ['#4FA8E0', '#63C88B', '#FF8A5B', '#A87BE8', '#F5C84D', '#EE7FA8', '#59C7C0'];
function setFacet(pts, color) {
ctx.beginPath();
ctx.moveTo(pts[0][0], pts[0][1]);
for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
ctx.closePath();
ctx.fillStyle = color; ctx.fill();
ctx.lineWidth = 1.6; ctx.lineJoin = 'round';
ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.stroke();
}
function setBadge(kind, cx, cy, s) {
var r = s / 2;
ctx.save(); ctx.translate(cx, cy);
ctx.beginPath(); rr(-r - 8, -r - 8, s + 16, s + 16, 14);
ctx.fillStyle = 'rgba(255,255,255,0.82)'; ctx.fill();
ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(150,168,205,0.45)'; ctx.stroke();
if (C.ICON_ART && C.ICON_ART.enabled && env.images && env.images.ic_box) {
ctx.drawImage(env.images.ic_box, -s / 2, -s / 2, s, s);
ctx.restore();
return;
}
if (kind === 't4') {
setFacet([[0, -r], [r, 0], [0, 0]], SET_PIECE_COLORS[0]);
setFacet([[0, -r], [-r, 0], [0, 0]], SET_PIECE_COLORS[1]);
setFacet([[-r, 0], [0, r], [0, 0]], SET_PIECE_COLORS[2]);
setFacet([[r, 0], [0, r], [0, 0]], SET_PIECE_COLORS[3]);
} else {
setFacet([[-r, -r], [0, -r], [-r, 0]], SET_PIECE_COLORS[0]);
setFacet([[0, -r], [0, 0], [-r, 0]], SET_PIECE_COLORS[1]);
setFacet([[0, -r], [r, -r], [r, 0]], SET_PIECE_COLORS[2]);
setFacet([[0, -r], [r, 0], [0, 0]], SET_PIECE_COLORS[3]);
setFacet([[-r, 0], [0, 0], [-r, r]], SET_PIECE_COLORS[4]);
setFacet([[0, 0], [0, r], [-r, r]], SET_PIECE_COLORS[5]);
setFacet([[0, 0], [r, 0], [r, r], [0, r]], SET_PIECE_COLORS[6]);
}
ctx.restore();
}
function setEntryLabel(label, x, y, sel, size) {
var dark = state.darkUi || state.darkFx;
ctx.save();
ctx.font = V.titleFontFamily ? ('700 ' + (size || 38) + 'px ' + V.titleFontFamily) : font(size || 38, '700', true);
ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
ctx.lineWidth = 3; ctx.lineJoin = 'round';
ctx.strokeStyle = dark ? 'rgba(18,24,34,0.55)' : 'rgba(255,250,238,0.9)';
ctx.strokeText(label, x, y);
ctx.fillStyle = dark ? (sel ? '#F3C87E' : '#DCE6F5') : (sel ? '#7A4A00' : '#4A3220');
ctx.fillText(label, x, y);
ctx.restore();
}
function setEntry(id, key, kind, yy) {
var sel = state.setKey === key;
var dark = state.darkUi || state.darkFx;
var w = H.setW || 408, h = H.setH || 100, x = C.DESIGN.w / 2;
addHit(x, yy, w, h, id);
ctx.save();
ctx.shadowColor = sel ? hexA(COL.gold || '#FFB93D', dark ? 0.34 : 0.5) : (dark ? 'rgba(0,0,0,0.34)' : 'rgba(96,64,32,0.22)');
ctx.shadowBlur = qShadow(sel ? 26 : 14); ctx.shadowOffsetY = 5;
var g = ctx.createLinearGradient(x - w / 2, yy - h / 2, x + w / 2, yy + h / 2);
if (dark) {
if (sel) { g.addColorStop(0, '#4A4334'); g.addColorStop(1, '#3A3427'); }
else { g.addColorStop(0, '#323B4A'); g.addColorStop(1, '#28303D'); }
} else if (sel) { g.addColorStop(0, '#FFFDF6'); g.addColorStop(1, '#FFE4B8'); }
else { g.addColorStop(0, '#FFFCF2'); g.addColorStop(1, '#F6E7CD'); }
rr(x - w / 2, yy - h / 2, w, h, 24); ctx.fillStyle = g; ctx.fill();
ctx.shadowBlur = qShadow(0); ctx.shadowOffsetY = 0;
ctx.save(); rr(x - w / 2 + 3, yy - h / 2 + 3, w - 6, h - 6, 21); ctx.clip();
var hl = ctx.createLinearGradient(0, yy - h / 2, 0, yy + h / 2);
if (dark) {
hl.addColorStop(0, 'rgba(255,255,255,0.10)'); hl.addColorStop(0.45, 'rgba(255,255,255,0.02)');
hl.addColorStop(1, 'rgba(0,0,0,0.10)');
} else {
hl.addColorStop(0, 'rgba(255,255,255,0.85)'); hl.addColorStop(0.45, 'rgba(255,255,255,0.05)');
hl.addColorStop(1, 'rgba(0,0,0,0.04)');
}
ctx.fillStyle = hl; ctx.fillRect(x - w / 2, yy - h / 2, w, h);
ctx.restore();
rr(x - w / 2, yy - h / 2, w, h, 24);
ctx.lineWidth = sel ? 4 : 2;
ctx.strokeStyle = sel ? (COL.goldEdge || '#E5962D')
: (dark ? 'rgba(160,178,205,0.42)' : 'rgba(201,168,118,0.9)');
ctx.stroke();
ctx.restore();
setBadge(kind, x - 134, yy, 58);
setEntryLabel(kind === 't4' ? '四巧板' : '七巧板', x - 76, yy + 1, sel, 38);
if (sel) {
var px = x + w / 2 - 52;
ctx.save();
ctx.beginPath(); ctx.arc(px, yy, 13, 0, Math.PI * 2);
ctx.fillStyle = hexA(COL.gold || '#FFB93D', 0.22); ctx.fill();
drawIcon('check', px, yy, COL.goldEdge || '#E5962D', 0.52);
ctx.restore();
}
}
setEntry('set_t4', 'tangram4', 't4', set4Y);
setEntry('set_t7', 'tangram7', 't7', set7Y);
homeEntry('settings', 'gear', '设置', rx, e0 + eg * 3);
text('已获得 ' + totalStars() + '/' + (LEVELS.length * 3) + ' 星', C.DESIGN.w / 2, starY, 24, COL.textSub, 'center');
}
function chapterInfo(c) {
if (CHAP_LIST && CHAP_LIST[c]) {
var it = CHAP_LIST[c];
var from0 = Math.max(0, (it.from || 1) - 1);
var cnt = it.count || (LEVELS.length - from0);
return {
from: from0, count: Math.min(cnt, LEVELS.length - from0),
name: it.name || CHAP_NAMES[c] || ('第 ' + (c + 1) + ' 章'),
title: it.title || null
};
}
var f = c * CHAP_PER;
return {
from: f, count: Math.max(0, Math.min(CHAP_PER, LEVELS.length - f)),
name: CHAP_NAMES[c] || ('第 ' + (c + 1) + ' 章'),
title: (CHAP_TITLES && CHAP_TITLES[c]) || null
};
}
function chapterCount() {
if (CHAP_LIST && CHAP_LIST.length) return CHAP_LIST.length;
return Math.max(1, Math.ceil(LEVELS.length / CHAP_PER));
}
function chapterOf(idx) {
var n = chapterCount();
for (var c = 0; c < n; c++) {
var ci = chapterInfo(c);
if (idx >= ci.from && idx < ci.from + ci.count) return c;
}
return 0;
}
function chapterName(c) {
return chapterInfo(c).name;
}
function drawLevelThumb(outline, cx, cy, maxW, maxH, fill, edge, holes) {
if (!outline || outline.length < 3) return;
var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
for (var i = 0; i < outline.length; i++) {
var v = outline[i];
if (v[0] < bx0) bx0 = v[0];
if (v[0] > bx1) bx1 = v[0];
if (v[1] < by0) by0 = v[1];
if (v[1] > by1) by1 = v[1];
}
var bw = bx1 - bx0, bh = by1 - by0;
if (!(bw > 0) || !(bh > 0)) return;
var s = Math.min(maxW / bw, maxH / bh);
var ox = cx - bw * s / 2, oy = cy - bh * s / 2;
ctx.save();
ctx.beginPath();
for (var j = 0; j < outline.length; j++) {
var px = ox + (outline[j][0] - bx0) * s;
var py = oy + (outline[j][1] - by0) * s;
if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
}
ctx.closePath();
var hs = holes || [];
for (var m2 = 0; m2 < hs.length; m2++) {
var hr2 = hs[m2];
if (!hr2 || hr2.length < 3) continue;
ctx.moveTo(ox + (hr2[0][0] - bx0) * s, oy + (hr2[0][1] - by0) * s);
for (var n2 = 1; n2 < hr2.length; n2++) {
ctx.lineTo(ox + (hr2[n2][0] - bx0) * s, oy + (hr2[n2][1] - by0) * s);
}
ctx.closePath();
}
ctx.fillStyle = fill;
if (hs.length) ctx.fill('evenodd'); else ctx.fill();
ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
ctx.strokeStyle = edge; ctx.stroke();
ctx.restore();
}
function renderLevels() {
drawBg('levels');
drawFxLayer(state.time / 1000, state.dt || 16, 0.55);
var by = view.safeTop + 40;
var bb = { id: 'back_home', x: 70, y: by + 8, w: 76, h: 76, variant: 'tool', icon: 'back' };
addHit(bb.x, bb.y, bb.w, bb.h, 'back_home');
drawButton(bb);
titlePlate('关卡', C.DESIGN.w / 2, by + 8, 206, 76, 40);
var nCh = chapterCount();
var page = Math.max(0, Math.min(state.lvPage || 0, nCh - 1));
state.lvPage = page;
var CH = chapterInfo(page);
var ph = 64;
var pgap = nCh > 7 ? 6 : 10;
var avail = C.DESIGN.w - 32;
var pw = Math.min(nCh <= 3 ? 148 : 96, Math.floor((avail - (nCh - 1) * pgap) / nCh));
var ptotal = nCh * pw + (nCh - 1) * pgap;
var px0 = (C.DESIGN.w - ptotal) / 2 + pw / 2;
var py = view.safeTop + 96 + ph / 2;
for (var c = 0; c < nCh; c++) {
var pcx = px0 + c * (pw + pgap);
var on = c === page;
var pressed = state.press === 'lvpage_' + c;
ctx.save();
rr(pcx - pw / 2, py - ph / 2 + (pressed ? 2 : 0), pw, ph, ph / 2);
ctx.fillStyle = on ? COL.gold : COL.card;
ctx.fill();
if (!on) { ctx.lineWidth = 2; ctx.strokeStyle = COL.line; ctx.stroke(); }
ctx.restore();
var ci = chapterInfo(c);
var lbl = chapterOpen(c) ? (ci.title || ci.name) : '待解锁';
var fSize = lbl.length > 3 ? 20 : 24;
if (lbl.length * fSize > pw - 14) {
fSize = Math.max(14, Math.floor((pw - 14) / lbl.length));
}
text(lbl, pcx, py, fSize, on ? COL.btnText : COL.textSub, 'center', '600');
addHit(pcx, py, pw, ph, 'lvpage_' + c, 'btn');
}
var cols = 4, cw = 160, chh = 185, gx = 16, gy2 = 16;
var n = CH.count;
var totalW = cols * cw + (cols - 1) * gx;
var x0 = (C.DESIGN.w - totalW) / 2 + cw / 2;
var viewTop = py + ph / 2 + 26;
var viewBot = C.DESIGN.h - (view.safeBottom || 0) - 24;
var viewH = Math.max(120, viewBot - viewTop);
var rows = Math.ceil(n / cols);
var contentH = rows * chh + Math.max(0, rows - 1) * gy2;
var canScroll = contentH > viewH + 1;
state.lvScrollMax = canScroll ? (contentH - viewH) : 0;
if (!(state.lvScroll > 0)) state.lvScroll = 0;
if (state.lvScroll > state.lvScrollMax) state.lvScroll = state.lvScrollMax;
state.lvView = canScroll ? { x: 0, y: viewTop, w: C.DESIGN.w, h: viewH } : null;
var sc = state.lvScroll || 0;
ctx.save();
if (canScroll) {
ctx.beginPath();
ctx.rect(0, viewTop, C.DESIGN.w, viewH);
ctx.clip();
}
for (var i = 0; i < n; i++) {
var idx = CH.from + i;
var cx = x0 + (i % cols) * (cw + gx);
var cy = viewTop - sc + chh / 2 + Math.floor(i / cols) * (chh + gy2);
if (canScroll && (cy + chh / 2 < viewTop - 8 || cy - chh / 2 > viewBot + 8)) continue;
var locked = (idx + 1) > state.save.unlockedMax;
var press = state.press === 'lvl_' + (idx + 1);
var tk = Math.max(0, Math.min(1, (state.pageT - i * 24) / 240));
tk = 1 - (1 - tk) * (1 - tk);
var cellY = cy + (1 - tk) * 12;
ctx.save();
ctx.globalAlpha = tk;
cardBox(cx - cw / 2, cellY - chh / 2 + (press ? 2 : 0), cw, chh, C.CARD.radius,
{ fill: locked ? COL.disabledBg : COL.card });
var lv = LEVELS[idx];
if (locked) {
ctx.save();
ctx.beginPath();
ctx.arc(cx, cellY - 30, 43, 0, Math.PI * 2);
ctx.setLineDash([7, 7]);
ctx.lineWidth = 2.5;
ctx.strokeStyle = hexA(COL.disabledIcon || '#C3CDD9', 0.62);
ctx.stroke();
ctx.setLineDash([]);
ctx.restore();
drawIcon('lock', cx, cellY - 32, COL.textSub, 1.5);
text('待解锁', cx, cellY + 44, 18, COL.textSub, 'center', '600');
} else {
drawLevelThumb(lv.outline, cx, cellY - 30, 116, 104,
COL.targetFill, COL.targetEdge, lv.holes);
var stars = state.save.starOf[String(idx + 1)] || 0;
for (var s = 0; s < 3; s++) {
drawStar(cx - 40 + s * 40, cellY + 42, 17, s < stars);
}
if (stars > 0 && stars < 3) {
var SRt = C.ECON.starReward;
var sp = state.save.starPaid || {};
var paidN = (typeof sp[String(idx + 1)] === 'number')
? sp[String(idx + 1)] : (SRt[stars - 1] || 0);
var rest = Math.max(0, (SRt[stars] || 0) - paidN);
if (rest > 0) drawStarGainTag(cx + 46, cellY + 74, rest);
}
}
ctx.restore();
if (canScroll && (cellY + chh / 2 < viewTop + 4 || cellY - chh / 2 > viewBot - 4)) continue;
addHit(cx, cellY, cw, chh, 'lvl_' + (idx + 1), 'btn');
}
ctx.restore();
if (canScroll) {
var trackX = C.DESIGN.w - 14, trackY = viewTop + 8, trackH = viewH - 16;
var th = Math.max(48, trackH * viewH / contentH);
var ty = trackY + (trackH - th) * (sc / (contentH - viewH || 1));
ctx.save();
rr(trackX - 3, trackY, 6, trackH, 3);
ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.10)' : 'rgba(96,64,32,0.06)';
ctx.fill();
rr(trackX - 3, ty, 6, th, 3);
ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.34)' : 'rgba(96,64,32,0.22)';
ctx.fill();
ctx.restore();
}
}
function drawStarGainTag(x, y, n) {
var t = '↑' + n, h = 20;
ctx.font = font(15, '700');
var w = Math.max(32, meas(t) + 14);
ctx.save();
rr(x - w / 2, y - h / 2, w, h, h / 2);
ctx.fillStyle = 'rgba(233,177,106,0.18)';
ctx.fill();
ctx.lineWidth = 1.2;
ctx.strokeStyle = 'rgba(233,177,106,0.55)';
ctx.stroke();
ctx.restore();
text(t, x, y + 1, 16, state.darkUi ? COL.gold : COL.goldDeep, 'center', '700');
}
function starTag(r) {
var n = Math.max(1, Math.min(3, (r && (r.bestStars || r.stars)) || 1));
var t = '';
for (var i = 0; i < n; i++) t += '★';
return t;
}
function shortNum(n) {
n = Math.max(0, Math.floor(n || 0));
if (n < 10000) return String(n);
if (n < 100000000) {
return (n / 10000).toFixed(n < 100000 ? 1 : 0).replace(/\.0$/, '') + '万';
}
return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
}
function playHud(cy) {
var M = C.LAYOUT.HUD_MIN, s = state.save;
var rows = [
{ icon: 'coin', color: COL.gold, scale: M.coinScale, num: shortNum(s.coin), sub: '' },
{ icon: 'energy', color: '#3DBEF0', scale: M.energyScale,
num: shortNum(s.energy), sub: '/' + s.energyMax }
];
var ratio = M.subFontSize / M.fontSize;
var fsz = M.fontSize, wEach = 0, guard = 0;
while (guard++ < 20) {
wEach = 0;
for (var i = 0; i < rows.length; i++) {
ctx.font = font(fsz, M.fontWeight);
var w = M.padL + meas(rows[i].num) + M.padR;
if (rows[i].sub) {
ctx.font = font(Math.max(12, Math.round(fsz * ratio)), M.fontWeight);
w += meas(rows[i].sub);
}
if (w > wEach) wEach = w;
}
if (wEach <= M.maxW || fsz <= M.minFontSize) break;
fsz -= 2;
}
var x = M.rightAnchor ? (C.DESIGN.w - M.rightPad - wEach) : M.left;
var ph = M.pillH;
var subFs = Math.max(12, Math.round(fsz * ratio));
for (var k = 0; k < rows.length; k++) {
var r = rows[k], rowY = cy - (M.topShift || 0) + (k - 0.5) * M.rowGap;
ctx.save();
shadow(8, 3, 'rgba(96,64,32,0.20)');
rr(x, rowY - ph / 2, wEach, ph, ph / 2);
ctx.fillStyle = (state.darkUi && M.pillFillDark) ? M.pillFillDark : M.pillFill;
ctx.fill();
noShadow();
ctx.lineWidth = M.border;
ctx.strokeStyle = M.pillStroke;
ctx.stroke();
ctx.restore();
drawIcon(r.icon, x + M.iconInset, rowY, r.color, r.scale);
text(r.num, x + M.padL, rowY + 1, fsz, M.textColor, 'left', M.fontWeight);
if (r.sub) {
ctx.save();
ctx.font = font(fsz, M.fontWeight);
var nw = meas(r.num);
ctx.restore();
text(r.sub, x + M.padL + nw + 1, rowY + 2, subFs,
hexA(M.textColor, 0.72), 'left', M.fontWeight);
}
}
}
var TUT_ICON = { drag: '拖', rot: '转', flip: '翻' };
function drawTutGhost(lv) {
if (state.free) return;
var T = C.TUTORIAL, step = tutStep(), i;
for (i = 0; i < lv.solution.length; i++) {
var st = lv.solution[i], p = pieceOf(st.id);
if (pieceSolved(p, st)) continue;
var gp = G.toWorld(LOCAL[st.id], st).map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
var isCur = !!(step && step.id === st.id && step.kind === 'drag');
var ga = isCur
? (T.ghostAlpha + 0.10 + 0.06 * Math.sin(state.time / 220))
: T.ghostAlpha;
ctx.save();
ctx.beginPath();
ctx.moveTo(gp[0][0], gp[0][1]);
for (var gi = 1; gi < gp.length; gi++) ctx.lineTo(gp[gi][0], gp[gi][1]);
ctx.closePath();
ctx.globalAlpha = ga;
ctx.fillStyle = DS.pieces[st.id].color;
ctx.fill();
ctx.globalAlpha = isCur ? 0.95 : 0.55;
ctx.lineWidth = isCur ? 3 : 2;
ctx.setLineDash([8, 6]);
ctx.strokeStyle = isCur ? COL.goldDeep : COL.gold;
ctx.stroke();
ctx.setLineDash([]);
ctx.restore();
}
}
function drawTutIcon(kind, cx, cy, r) {
ctx.save();
ctx.translate(cx, cy);
ctx.lineCap = 'round';
ctx.lineJoin = 'round';
ctx.strokeStyle = COL.goldDeep;
ctx.fillStyle = COL.goldDeep;
ctx.lineWidth = Math.max(2.4, r * 0.16);
if (kind === 'look') {
ctx.beginPath();
ctx.moveTo(-r * 0.82, 0);
ctx.quadraticCurveTo(0, -r * 0.90, r * 0.82, 0);
ctx.quadraticCurveTo(0, r * 0.66, -r * 0.82, 0);
ctx.closePath();
ctx.fillStyle = 'rgba(255,252,244,0.95)';
ctx.fill();
ctx.lineWidth = Math.max(2.2, r * 0.14);
ctx.strokeStyle = COL.goldDeep;
ctx.stroke();
ctx.beginPath();
ctx.arc(0, -r * 0.02, r * 0.27, 0, Math.PI * 2);
ctx.fillStyle = COL.goldDeep;
ctx.fill();
ctx.beginPath();
ctx.arc(-r * 0.10, -r * 0.12, r * 0.08, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,255,255,0.95)';
ctx.fill();
} else if (kind === 'hand' || kind === 'drag' || kind === 'snap') {
ctx.restore();
var hk = r / 30;
drawHandPointer(cx - 10 * hk, cy - 21 * hk, r * 0.95, 1);
return;
} else if (kind === 'tap' || kind === 'wait') {
ctx.beginPath();
ctx.arc(0, r * 0.06, r * 0.74, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,252,244,0.95)';
ctx.fill();
ctx.lineWidth = Math.max(2.2, r * 0.14);
ctx.strokeStyle = COL.goldDeep;
ctx.stroke();
ctx.beginPath();
ctx.moveTo(0, r * 0.06); ctx.lineTo(0, -r * 0.42);
ctx.moveTo(0, r * 0.06); ctx.lineTo(r * 0.36, r * 0.24);
ctx.lineWidth = Math.max(2.4, r * 0.15);
ctx.lineCap = 'round';
ctx.stroke();
ctx.beginPath();
ctx.moveTo(-r * 0.16, -r * 0.82);
ctx.lineTo(r * 0.16, -r * 0.82);
ctx.stroke();
} else if (kind === 'rot') {
ctx.beginPath();
ctx.arc(0, 0, r * 0.78, -0.5, 4.3);
ctx.stroke();
var ax = Math.cos(-0.5) * r * 0.78, ay = Math.sin(-0.5) * r * 0.78;
ctx.beginPath();
ctx.moveTo(ax - r * 0.34, ay - r * 0.06);
ctx.lineTo(ax + r * 0.18, ay + r * 0.24);
ctx.lineTo(ax + r * 0.06, ay - r * 0.36);
ctx.closePath();
ctx.fill();
} else if (kind === 'flip') {
ctx.beginPath();
ctx.moveTo(-r * 0.62, -r * 0.26); ctx.lineTo(r * 0.58, -r * 0.26);
ctx.stroke();
ctx.beginPath();
ctx.moveTo(r * 0.62, r * 0.26); ctx.lineTo(-r * 0.58, r * 0.26);
ctx.stroke();
ctx.beginPath();
ctx.moveTo(r * 0.62, -r * 0.26); ctx.lineTo(r * 0.24, -r * 0.56);
ctx.lineTo(r * 0.24, r * 0.04);
ctx.closePath(); ctx.fill();
ctx.beginPath();
ctx.moveTo(-r * 0.62, r * 0.26); ctx.lineTo(-r * 0.24, r * 0.56);
ctx.lineTo(-r * 0.24, -r * 0.04);
ctx.closePath(); ctx.fill();
} else {
ctx.restore();
drawHandPointer(cx - 10 * (r / 30), cy - 21 * (r / 30), r * 0.95, 1);
return;
}
ctx.restore();
}
function handAnchorOnPoly(pts) {
if (!pts || pts.length < 3) return [0, 0];
var i, vi = 0, best = -1e9;
for (i = 0; i < pts.length; i++) {
var sc = pts[i][0] + pts[i][1];
if (sc > best) { best = sc; vi = i; }
}
var c = G.centroid(pts), k = 0.38;
return [pts[vi][0] + (c[0] - pts[vi][0]) * k, pts[vi][1] + (c[1] - pts[vi][1]) * k];
}
function drawTutFocus() {
var step = tutStep();
if (!step) return;
var p = pieceOf(step.id);
if (!p && state.free && state.tut) {
var lvF = LEVELS[state.levelIdx];
if (lvF && lvF.solution) {
var diF = state.tut.demoIdx;
if (diF == null) { diF = tutDemoIdx(lvF); state.tut.demoIdx = diF; }
var stF = lvF.solution[diF], candF = null;
if (stF) candF = pieceOf(stF.id);
if (candF && pieceSolved(candF, stF)) {
candF = null;
for (var fi = 0; fi < lvF.solution.length; fi++) {
var pf = pieceOf(lvF.solution[fi].id);
if (pf && !pieceSolved(pf, lvF.solution[fi])) { candF = pf; break; }
}
}
p = candF;
}
}
if (!p) return;
var pts = p.onBoard ? piecePolyDesign(p) : trayPoly(p);
if (!pts || !pts.length) return;
var a = 0.55 + 0.30 * Math.sin(state.time / 180);
var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, i;
for (i = 0; i < pts.length; i++) {
if (pts[i][0] < minX) minX = pts[i][0];
if (pts[i][0] > maxX) maxX = pts[i][0];
if (pts[i][1] < minY) minY = pts[i][1];
if (pts[i][1] > maxY) maxY = pts[i][1];
}
ctx.save();
ctx.beginPath();
for (i = 0; i < pts.length; i++) {
if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]);
}
ctx.closePath();
ctx.fillStyle = 'rgba(255,185,61,0.14)';
ctx.fill();
ctx.lineWidth = 9;
ctx.strokeStyle = 'rgba(255,255,255,0.92)';
ctx.stroke();
ctx.lineWidth = 4.5;
ctx.strokeStyle = 'rgba(255,159,28,' + a.toFixed(2) + ')';
ctx.stroke();
if (state.free) {
var hp = p, hpts = pts;
var sp = state.selId ? pieceOf(state.selId) : null;
if (sp && sp.id !== p.id) {
var lvS = LEVELS[state.levelIdx], stS = null, si;
if (lvS && lvS.solution) {
for (si = 0; si < lvS.solution.length; si++) {
if (lvS.solution[si].id === sp.id) { stS = lvS.solution[si]; break; }
}
}
if (!stS || !pieceSolved(sp, stS)) {
var spts = sp.onBoard ? piecePolyDesign(sp) : trayPoly(sp);
if (spts && spts.length >= 3) { hp = sp; hpts = spts; }
}
}
var an = handAnchorOnPoly(hpts);
var hx = an[0], hy = an[1];
var canvasB = LAY.BOARD;
if (hy > canvasB.y + (canvasB.h || canvasB.size) - 30) hy = canvasB.y + (canvasB.h || canvasB.size) - 30;
drawHandPointer(hx, hy - Math.abs(Math.sin(state.time / 320)) * 6,
C.TUTORIAL.handSize || 40, 0.95);
ctx.restore();
return;
}
if (p.onBoard) { ctx.restore(); return; }
var T = C.TUTORIAL, B = LAY.BOARD;
var cx = (minX + maxX) / 2;
var up = (minY - 34) > (B.y + T.textY + 34);
var ay = up ? (minY - 30) : (maxY + 30);
var bob = Math.sin(state.time / 200) * 4;
ctx.beginPath();
if (up) {
ctx.moveTo(cx, ay + 18 + bob);
ctx.lineTo(cx - 16, ay - 8 + bob);
ctx.lineTo(cx + 16, ay - 8 + bob);
} else {
ctx.moveTo(cx, ay - 18 + bob);
ctx.lineTo(cx - 16, ay + 8 + bob);
ctx.lineTo(cx + 16, ay + 8 + bob);
}
ctx.closePath();
ctx.fillStyle = COL.goldDeep;
ctx.fill();
ctx.restore();
}
function tutStageGeo(lv) {
var T = C.TUTORIAL, B = LAY.BOARD, i, j;
if (!lv || !lv.solution || !lv.solution.length) return null;
var w = T.stageW || 404, h = T.stageH || 336;
var R = {
x: B.x + B.size * 0.62 - w / 2,
y: B.y + B.size * 0.5 - h / 2,
w: w, h: h
};
var padX = 32, padT = 56, padB = 50;
var bx = 1e9, by = 1e9, bx2 = -1e9, by2 = -1e9;
for (i = 0; i < lv.solution.length; i++) {
var poly = G.toWorld(LOCAL[lv.solution[i].id], lv.solution[i]);
for (j = 0; j < poly.length; j++) {
if (poly[j][0] < bx) bx = poly[j][0];
if (poly[j][0] > bx2) bx2 = poly[j][0];
if (poly[j][1] < by) by = poly[j][1];
if (poly[j][1] > by2) by2 = poly[j][1];
}
}
if (!(bx2 > bx) || !(by2 > by)) return null;
var iw = w - padX * 2, ih = h - padT - padB;
var k = Math.min(iw / (bx2 - bx), ih / (by2 - by));
R.k = k;
R.ox = R.x + padX + (iw - (bx2 - bx) * k) / 2 - bx * k;
R.oy = R.y + padT + (ih - (by2 - by) * k) / 2 - by * k;
return R;
}
function tutDemoIdx(lv) {
var sol = (lv && lv.solution) || [], i;
for (i = 0; i < sol.length; i++) if (sol[i].flipped) return i;
for (i = 0; i < sol.length; i++) if (Math.abs(((sol[i].angle || 0) % 360)) > 5) return i;
return 0;
}
function drawHandPointer(x, y, u, alpha, col) {
var a = alpha == null ? 1 : alpha;
if (a <= 0.01) return;
var k = (u || 40) / 40;
var solid = !!col;
var handImg = env.images && env.images.ic_hand;
if (handImg) {
var hh = 66 * k, sc = hh / (handImg.height || 242), hw = handImg.width * sc;
ctx.save();
ctx.globalAlpha *= a;
try { ctx.drawImage(handImg, x - 100 * sc, y - 10 * sc, hw, hh); } catch (e) {}
ctx.restore();
return;
}
ctx.save();
ctx.globalAlpha *= a;
ctx.translate(x, y);
ctx.rotate(-0.07);
ctx.lineJoin = 'round';
ctx.lineCap = 'round';
function path() {
ctx.beginPath();
ctx.moveTo(0, 0);
ctx.bezierCurveTo(4.2 * k, 0.5 * k, 6.4 * k, 4 * k, 7 * k, 10 * k);
ctx.lineTo(11 * k, 29 * k);
ctx.quadraticCurveTo(12 * k, 33 * k, 14.5 * k, 27.5 * k);
ctx.quadraticCurveTo(16 * k, 17 * k, 20.5 * k, 17 * k);
ctx.quadraticCurveTo(25 * k, 17 * k, 25 * k, 25 * k);
ctx.quadraticCurveTo(25 * k, 29 * k, 27.5 * k, 26 * k);
ctx.quadraticCurveTo(29 * k, 16 * k, 33 * k, 16 * k);
ctx.quadraticCurveTo(37.5 * k, 16 * k, 37.5 * k, 24 * k);
ctx.quadraticCurveTo(37.5 * k, 28 * k, 40 * k, 25 * k);
ctx.quadraticCurveTo(41.5 * k, 19 * k, 44.5 * k, 19.5 * k);
ctx.quadraticCurveTo(48 * k, 20.5 * k, 47.5 * k, 30 * k);
ctx.quadraticCurveTo(49.5 * k, 44 * k, 45 * k, 54 * k);
ctx.quadraticCurveTo(41 * k, 61 * k, 32 * k, 62 * k);
ctx.quadraticCurveTo(20 * k, 64 * k, 12 * k, 58.5 * k);
ctx.lineTo(8 * k, 47 * k);
ctx.quadraticCurveTo(-1 * k, 46 * k, -5 * k, 41 * k);
ctx.quadraticCurveTo(-13 * k, 37 * k, -13.5 * k, 32 * k);
ctx.quadraticCurveTo(-14 * k, 27 * k, -6 * k, 26 * k);
ctx.quadraticCurveTo(1 * k, 25.5 * k, 0 * k, 29.5 * k);
ctx.quadraticCurveTo(-1 * k, 26 * k, -3.5 * k, 24 * k);
ctx.lineTo(-4.5 * k, 11 * k);
ctx.bezierCurveTo(-5.2 * k, 4 * k, -4 * k, 0, 0, 0);
ctx.closePath();
}
if (solid) {
path();
ctx.fillStyle = col;
ctx.fill();
} else {
ctx.save();
ctx.shadowColor = 'rgba(40,32,20,0.26)';
ctx.shadowBlur = 7 * k;
ctx.shadowOffsetY = 3 * k;
path();
var grd = ctx.createLinearGradient(-12 * k, 0, 40 * k, 62 * k);
grd.addColorStop(0, '#ECEEF0');
grd.addColorStop(0.45, '#F7F8F9');
grd.addColorStop(1, '#FFFFFF');
ctx.fillStyle = grd;
ctx.fill();
ctx.restore();
path();
ctx.lineWidth = Math.max(2, 2.8 * k);
ctx.strokeStyle = 'rgba(38,38,40,0.94)';
ctx.stroke();
}
ctx.restore();
}
function drawTutStage(lv) {
if (!state.tut || !lv) return;
var T = C.TUTORIAL;
var R = state.tut.geo;
if (R === undefined) { R = tutStageGeo(lv); state.tut.geo = R; }
if (!R || !lv.solution || !lv.solution.length) return;
var sol = lv.solution, i, j;
var di = state.tut.demoIdx;
if (di == null) { di = tutDemoIdx(lv); state.tut.demoIdx = di; }
var demo = sol[di];
if (!demo) return;
var cardA = state.steps >= 3 ? 0.5 : (state.steps >= 1 ? 0.66 : 1);
if (state.drag) cardA *= 0.55;
if (cardA <= 0.03) return;
var per = T.demoMs || 4200;
var ph = (state.time % per) / per;
var ease = G.easeOutCubic;
var pDrag = ease(Math.min(1, ph / 0.30));
var pRot = Math.min(1, Math.max(0, (ph - 0.30) / 0.22));
var pFlip = Math.min(1, Math.max(0, (ph - 0.52) / 0.18));
var done = ph >= 0.70;
ctx.save();
ctx.globalAlpha *= cardA;
if (state.steps >= 2) {
var scCard = state.steps >= 3 ? 0.66 : 0.82;
var BC = LAY.BOARD;
var ccx0 = R.x + R.w * 0.5, ccy0 = R.y + R.h * 0.5;
var ttx = BC.x + BC.size - R.w * scCard * 0.5 - 14;
var tty = R.y + R.h * scCard * 0.5 + (state.steps >= 3 ? 8 : 0);
ctx.translate(ttx, tty);
ctx.scale(scCard, scCard);
ctx.translate(-ccx0, -ccy0);
}
ctx.save();
ctx.shadowColor = 'rgba(74,50,20,0.18)';
ctx.shadowBlur = 18;
ctx.shadowOffsetY = 6;
rr(R.x, R.y, R.w, R.h, 26);
ctx.fillStyle = state.darkUi ? 'rgba(24,30,40,0.94)' : 'rgba(255,252,244,0.96)';
ctx.fill();
ctx.restore();
rr(R.x, R.y, R.w, R.h, 26);
ctx.setLineDash([9, 7]);
ctx.lineWidth = 2.6;
ctx.strokeStyle = 'rgba(214,164,68,0.60)';
ctx.stroke();
ctx.setLineDash([]);
text('拼法示意', R.x + 26, R.y + 32, 22, COL.textSub, 'left', '600');
text('照着摆', R.x + R.w - 26, R.y + 32, 20, 'rgba(150,124,78,0.9)', 'right', '500');
var slotPoly = G.toWorld(LOCAL[demo.id], demo);
ctx.beginPath();
for (j = 0; j < slotPoly.length; j++) {
var sx = R.ox + slotPoly[j][0] * R.k, sy = R.oy + slotPoly[j][1] * R.k;
if (j === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
}
ctx.closePath();
ctx.setLineDash([8, 7]);
ctx.lineWidth = 2.4;
ctx.strokeStyle = 'rgba(255,159,28,0.55)';
ctx.stroke();
ctx.setLineDash([]);
ctx.fillStyle = 'rgba(255,196,92,0.10)';
ctx.fill();
for (i = 0; i < sol.length; i++) {
if (i === di) continue;
var poly = G.toWorld(LOCAL[sol[i].id], sol[i]);
ctx.beginPath();
for (j = 0; j < poly.length; j++) {
var px = R.ox + poly[j][0] * R.k, py = R.oy + poly[j][1] * R.k;
if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
}
ctx.closePath();
ctx.fillStyle = DS.pieces[sol[i].id].color;
ctx.globalAlpha = cardA * 0.92;
ctx.fill();
ctx.globalAlpha = cardA;
ctx.lineWidth = 2.6;
ctx.strokeStyle = DS.pieces[sol[i].id].color;
ctx.stroke();
}
var ang = (demo.angle || 0) - 46 * (1 - pRot);
var flipOn = !!demo.flipped && pFlip >= 0.5;
var fx = 1;
if (demo.flipped && ph > 0.52) fx = Math.abs(pFlip * 2 - 1);
var dpts = G.toWorld(LOCAL[demo.id], {
x: demo.x, y: demo.y, angle: ang, flipped: flipOn
});
var cx = 0, cy = 0;
for (j = 0; j < dpts.length; j++) {
dpts[j][0] = R.ox + dpts[j][0] * R.k;
dpts[j][1] = R.oy + dpts[j][1] * R.k;
cx += dpts[j][0]; cy += dpts[j][1];
}
cx /= dpts.length; cy /= dpts.length;
var offX = -128 * (1 - pDrag), offY = 104 * (1 - pDrag);
var bMinX = 1e9, bMaxX = -1e9, bMaxY = -1e9;
ctx.beginPath();
for (j = 0; j < dpts.length; j++) {
var qx = cx + (dpts[j][0] - cx) * fx + offX;
var qy = dpts[j][1] + offY;
if (qx < bMinX) bMinX = qx;
if (qx > bMaxX) bMaxX = qx;
if (qy > bMaxY) bMaxY = qy;
if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
}
ctx.closePath();
ctx.fillStyle = DS.pieces[demo.id].color;
ctx.fill();
ctx.lineWidth = 2.6;
ctx.strokeStyle = 'rgba(255,255,255,0.85)';
ctx.stroke();
if (ph >= 0.30 && ph < 0.54) {
var rr2 = Math.max(46, R.k * 60);
ctx.beginPath();
ctx.arc(cx + offX, cy + offY, rr2, -0.6, 4.3);
ctx.lineWidth = 3;
ctx.strokeStyle = 'rgba(214,150,44,0.9)';
ctx.stroke();
var ax = cx + offX + Math.cos(-0.6) * rr2, ay = cy + offY + Math.sin(-0.6) * rr2;
ctx.beginPath();
ctx.moveTo(ax - 11, ay - 2);
ctx.lineTo(ax + 5, ay + 7);
ctx.lineTo(ax + 1, ay - 11);
ctx.closePath();
ctx.fillStyle = 'rgba(214,150,44,0.95)';
ctx.fill();
}
if (demo.flipped && ph >= 0.52 && ph < 0.72) {
for (var kk = 0; kk < 2; kk++) {
var q2 = (pFlip * 2 + kk * 0.5) % 1;
ctx.save();
ctx.globalAlpha = cardA * (1 - q2) * 0.7;
ctx.beginPath();
ctx.arc(cx + offX, cy + offY, 22 + q2 * 44, 0, Math.PI * 2);
ctx.lineWidth = 3;
ctx.strokeStyle = 'rgba(255,159,28,0.95)';
ctx.stroke();
ctx.restore();
}
ctx.save();
ctx.strokeStyle = 'rgba(120,96,56,0.75)';
ctx.lineWidth = 2.4;
ctx.beginPath();
ctx.moveTo(cx + offX - 34, cy + offY - 30); ctx.lineTo(cx + offX + 34, cy + offY - 30);
ctx.moveTo(cx + offX + 34, cy + offY + 30); ctx.lineTo(cx + offX - 34, cy + offY + 30);
ctx.stroke();
ctx.restore();
}
if (done) {
var pulse = 0.55 + 0.45 * Math.sin((ph - 0.70) / 0.30 * Math.PI * 2);
ctx.save();
ctx.globalAlpha = cardA * (0.35 + 0.45 * pulse);
ctx.beginPath();
ctx.arc(cx, cy, Math.max(30, R.k * 52), 0, Math.PI * 2);
ctx.lineWidth = 3.4;
ctx.strokeStyle = 'rgba(214,164,68,0.95)';
ctx.stroke();
ctx.restore();
}
var hx = Math.max(R.x + 30, Math.min(bMaxX - 6, R.x + R.w - 30));
var hy = Math.min(bMaxY + 4, R.y + R.h - 116);
var handA = 1;
if (ph < 0.04) handA = ph / 0.04;
if (ph > 0.96) handA = Math.max(0, (1 - ph) / 0.04);
if (ph < 0.72) drawHandPointer(hx, hy, T.handSize || 27, handA);
var capL1 = '按住板子，拖到虚线处';
var capL2 = '拖住小圆点，把板子转正';
var capL3 = demo.flipped ? '要翻面：双击板子，或点下方翻面按钮' : '位置和角度对上就吸住';
var capL4 = '这一关就是这样拼';
var cap = ph < 0.30 ? capL1 : ph < 0.52 ? capL2 : ph < 0.70 ? capL3 : capL4;
var capW = R.w - 40;
var fs = 22;
ctx.font = font(fs, '600');
var cw = meas(cap);
while (cw > capW && fs > 16) {
fs -= 1;
ctx.font = font(fs, '600');
cw = meas(cap);
}
ctx.save();
rr(R.x + 18, R.y + R.h - 46, R.w - 36, 34, 17);
ctx.fillStyle = state.darkUi ? 'rgba(46,54,66,0.85)' : 'rgba(255,246,228,0.95)';
ctx.fill();
ctx.restore();
text(cap, R.x + R.w / 2, R.y + R.h - 29, fs, state.darkUi ? '#F6E7C8' : '#7A5A22', 'center', '600');
ctx.restore();
}
function drawTutTip(lv) {
var T = C.TUTORIAL, B = LAY.BOARD;
var step = tutStep();
var txt = step ? step.text : '拼好了，点「下一关」继续';
var kind = step ? (step.demo || step.kind) : 'hand';
var size = T.textSize, iconW = T.iconR * 2 + 14;
ctx.font = font(size, '600');
var tw = ctx.measureText ? meas(txt) : 300;
var maxW = B.size - 120;
if (state.free) {
var Q = C.FREE.qcard || { dx: 16, w: 200 };
var laneL = B.x + Q.dx + Q.w + 14;
var laneR = B.x + B.size - 90;
maxW = laneR - laneL - 32;
}
while (tw + iconW > maxW && size > 18) {
size -= 2;
ctx.font = font(size, '600');
tw = ctx.measureText ? meas(txt) : tw;
}
var groupW = iconW + tw;
var gx;
if (state.free) {
var Q2 = C.FREE.qcard || { dx: 16, w: 200 };
var l0 = B.x + Q2.dx + Q2.w + 14, r0 = B.x + B.size - 90;
gx = l0 + (r0 - l0 - groupW) / 2;
if (gx < l0) gx = l0;
} else {
gx = C.DESIGN.w / 2 - groupW / 2;
}
var gy = B.y + T.textY;
ctx.save();
rr(gx - 16, gy - 26, groupW + 32, 52, 26);
ctx.fillStyle = state.darkUi ? 'rgba(12,18,28,0.72)' : 'rgba(255,255,255,0.82)';
ctx.fill();
ctx.restore();
var bob = Math.sin(state.time / 260) * 3;
drawTutIcon(kind, gx + T.iconR, gy + bob, T.iconR);
text(txt, gx + iconW, gy, size, inkOnCard(false), 'left', '600');
var sx = B.x + B.size - T.skipW / 2 - 26;
var sy = B.bottom - 40;
ctx.save();
rr(sx - T.skipW / 2 - 8, sy - 24, T.skipW + 16, 48, 24);
ctx.fillStyle = state.darkUi ? 'rgba(12,18,28,0.42)' : 'rgba(255,255,255,0.55)';
ctx.fill();
ctx.restore();
text(T.skipText, sx, sy, 22, inkOnCard(true), 'center', '500');
ctx.save();
ctx.strokeStyle = 'rgba(122,138,156,0.55)';
ctx.lineWidth = 1.5;
ctx.beginPath();
ctx.moveTo(sx - 44, sy + 15); ctx.lineTo(sx + 44, sy + 15);
ctx.stroke();
ctx.restore();
addHit(sx, sy, T.skipW, 72, 'tut_skip');
if (step && step.total && step.stage) {
var n = step.total, gap = T.dotGap || 30, rdot = T.dotR || 7;
var dx0 = gx + groupW / 2 - (n - 1) * gap / 2;
var dy0 = gy + 33;
for (var di = 0; di < n; di++) {
var cur = (di + 1) === step.stage;
ctx.save();
ctx.beginPath();
ctx.arc(dx0 + di * gap, dy0, cur ? rdot + 1 : rdot, 0, Math.PI * 2);
ctx.fillStyle = cur ? COL.goldDeep : 'rgba(122,138,156,0.30)';
ctx.fill();
ctx.restore();
hits.push({ x: dx0 + di * gap - gap / 2 + 1, y: dy0 - 21, w: gap - 2, h: 42,
id: 'tut_dot_' + (di + 1), kind: 'btn' });
}
}
}
function drawDotGrid() {
var B = LAY.BOARD, F = C.FREE;
var step = (F.dotGrid || 48) * WS;
var bottom = B.y + (B.h || B.size);
var r = 1.2;
ctx.save();
ctx.fillStyle = 'rgba(96,64,32,' + (F.dotAlpha || 0.1) + ')';
ctx.beginPath();
for (var y = B.y + step; y < bottom - step * 0.5; y += step) {
for (var x = B.x + step; x < B.x + B.size - step * 0.5; x += step) {
ctx.rect(x - r, y - r, r * 2, r * 2);
}
}
ctx.fill();
ctx.restore();
}
function ptSegDist(px, py, ax, ay, bx, by) {
var vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
var L = vx * vx + vy * vy;
var t = L ? (wx * vx + wy * vy) / L : 0;
t = t < 0 ? 0 : (t > 1 ? 1 : t);
var dx = px - (ax + vx * t), dy = py - (ay + vy * t);
return Math.sqrt(dx * dx + dy * dy);
}
function seamGapWorld(ps) {
var n = ps.length, i, j, k, m, best = 0;
var near = 0.15 * unitPx();
for (i = 0; i < n; i++) {
if (!ps[i] || ps[i].length < 3) continue;
for (j = i + 1; j < n; j++) {
if (!ps[j] || ps[j].length < 3) continue;
var A = ps[i], B = ps[j], dmin = 1e9;
for (k = 0; k < A.length; k++) {
var a0 = A[k], a1 = A[(k + 1) % A.length];
for (m = 0; m < B.length; m++) {
var b0 = B[m], b1 = B[(m + 1) % B.length];
var d1 = ptSegDist(a0[0], a0[1], b0[0], b0[1], b1[0], b1[1]);
var d2 = ptSegDist(b0[0], b0[1], a0[0], a0[1], a1[0], a1[1]);
if (d1 < dmin) dmin = d1;
if (d2 < dmin) dmin = d2;
}
}
if (dmin < near && dmin > best) best = dmin;
}
}
return best;
}
function paintQuestion(lv, ps, ccx, ccy, sc, mcx, mcy, opt) {
opt = opt || {};
var pins = pinnedIds(), hi = opt.highlight || null;
var marked = pins.slice();
if (hi && marked.indexOf(hi) < 0) marked.push(hi);
var i, j, p, qx, qy;
ctx.save();
ctx.beginPath();
for (i = 0; i < ps.length; i++) {
if (marked.indexOf(lv.solution[i].id) >= 0) continue;
p = ps[i];
for (j = 0; j < p.length; j++) {
qx = ccx + (p[j][0] - mcx) * sc;
qy = ccy + (p[j][1] - mcy) * sc;
if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
}
ctx.closePath();
}
ctx.fillStyle = opt.base || '#D9E3F0';
ctx.fill();
var gapPx = seamGapWorld(ps) * sc;
ctx.strokeStyle = opt.base || '#D9E3F0';
ctx.lineJoin = 'round';
ctx.lineWidth = Math.max(2.4, Math.min(9, gapPx + 1.6));
ctx.stroke();
ctx.restore();
function drawMarked(id, pulse) {
var def = DS.pieces[id] || {}, k, minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
for (k = 0; k < ps.length; k++) {
if (lv.solution[k].id !== id) continue;
p = ps[k];
ctx.save();
ctx.beginPath();
for (j = 0; j < p.length; j++) {
qx = ccx + (p[j][0] - mcx) * sc;
qy = ccy + (p[j][1] - mcy) * sc;
if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
if (qx < minX) minX = qx;
if (qy < minY) minY = qy;
if (qx > maxX) maxX = qx;
if (qy > maxY) maxY = qy;
}
ctx.closePath();
ctx.fillStyle = def.color || '#FFCB5C';
ctx.fill();
ctx.lineWidth = opt.strokeW || 2.5;
ctx.strokeStyle = def.stroke || '#E08A00';
ctx.stroke();
ctx.restore();
if (pulse && maxX > minX && maxY > minY) {
var rad = Math.max(maxX - minX, maxY - minY) * 0.60;
var grow = 1 + Math.sin(state.time * 0.005) * 0.055;
ctx.save();
ctx.beginPath();
ctx.arc((minX + maxX) / 2, (minY + maxY) / 2, rad * grow, 0, Math.PI * 2);
ctx.setLineDash([10, 9]);
ctx.lineWidth = 3.5;
ctx.strokeStyle = def.stroke || '#E08A00';
ctx.globalAlpha = 0.8;
ctx.stroke();
ctx.restore();
}
break;
}
}
for (i = 0; i < pins.length; i++) drawMarked(pins[i], false);
if (hi) drawMarked(hi, !!opt.pulse);
}
function drawQCard(lv) {
var B = LAY.BOARD, Q = C.FREE.qcard || { dx: 16, dy: 30, w: 200, h: 230 };
var x = B.x + Q.dx, y = B.y + Q.dy, w = Q.w, h = Q.h;
ctx.save();
shadow(14, 5, 'rgba(96,64,32,0.22)');
rr(x, y, w, h, 20);
ctx.fillStyle = COL.rim;
ctx.fill();
noShadow();
ctx.restore();
ctx.save();
rr(x, y, w, h, 20);
ctx.lineWidth = 2;
ctx.strokeStyle = COL.cardEdge;
ctx.stroke();
ctx.restore();
var ps = lv.solution.map(function (st) { return G.toWorld(LOCAL[st.id], st); });
if (ps.length) {
var b = G.bbox(ps);
var bw = b[2] - b[0], bh = b[3] - b[1];
var padX = 14, topPad = 26, botPad = 44;
var tw = w - padX * 2, th = h - topPad - botPad;
var sc = Math.min(tw / bw, th / bh);
var ccx = x + w / 2, ccy = y + topPad + th / 2;
var mcx = (b[0] + b[2]) / 2, mcy = (b[1] + b[3]) / 2;
paintQuestion(lv, ps, ccx, ccy, sc, mcx, mcy, { base: '#E3CFAE', strokeW: 2.5 });
}
var nm = '第 ' + (state.levelIdx + 1) + ' 关' + (lv.name ? ' · ' + lv.name : '');
ctx.save();
ctx.font = font(16, '500');
var maxW = w - 88;
if (ctx.measureText && meas(nm) > maxW) {
while (nm.length > 1 && meas(nm + '…') > maxW) nm = nm.slice(0, -1);
nm += '…';
}
ctx.restore();
text(nm, x + w / 2, y + h - 22, 16, COL.textSub, 'center', '500');
var zx = x + w - 26, zy = y + h - 22;
ctx.save();
ctx.beginPath(); ctx.arc(zx, zy, 13, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,252,242,0.96)'; ctx.fill();
ctx.lineWidth = 2; ctx.strokeStyle = '#FFF6E4'; ctx.stroke();
ctx.beginPath(); ctx.arc(zx - 1.5, zy - 1.5, 4.5, 0, Math.PI * 2);
ctx.lineWidth = 2; ctx.strokeStyle = COL.textSub; ctx.stroke();
ctx.beginPath(); ctx.moveTo(zx + 2, zy + 2); ctx.lineTo(zx + 6, zy + 6);
ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
ctx.restore();
drawClip(x + w / 2, y);
}
function drawClip(cx, top) {
var w = 56, h = 32, x = cx - w / 2, y = top - 17;
var ck = Math.round(x) + '_' + Math.round(y);
if (!drawClip._g || drawClip._k !== ck) {
var ng = ctx.createLinearGradient(0, y, 0, y + h);
ng.addColorStop(0, '#F3DCB0');
ng.addColorStop(0.52, '#B98C4A');
ng.addColorStop(1, '#8A5F28');
drawClip._g = ng; drawClip._k = ck;
}
var g = drawClip._g;
ctx.save();
shadow(8, 4, 'rgba(96,64,32,0.32)');
rr(x, y, w, h, 12);
ctx.fillStyle = g;
ctx.fill();
noShadow();
ctx.restore();
ctx.save();
rr(x + 3, y + 2.5, w - 6, h * 0.40, 8);
ctx.fillStyle = 'rgba(255,255,255,0.22)';
ctx.fill();
ctx.restore();
ctx.save();
ctx.fillStyle = '#E9EFF7';
ctx.beginPath(); ctx.arc(x + 13, y + h / 2, 4, 0, Math.PI * 2); ctx.fill();
ctx.beginPath(); ctx.arc(x + w - 13, y + h / 2, 4, 0, Math.PI * 2); ctx.fill();
ctx.restore();
}
function drawFreeDiff() {
if (C.FREE.diffOverlay === false) return;
if (!state.free || state.diffT <= 0 || !state.diffRects || !state.diffRects.length) return;
var a = Math.min(1, state.diffT / 320);
ctx.save();
ctx.globalAlpha = a;
var i, r;
ctx.fillStyle = 'rgba(226,75,74,0.52)';
for (i = 0; i < state.diffRects.length; i++) {
r = state.diffRects[i];
if (r.k !== 1) continue;
ctx.fillRect(r.x, r.y, Math.max(r.w, 0.9), Math.max(r.h, 0.9));
}
ctx.fillStyle = 'rgba(52,132,214,0.40)';
for (i = 0; i < state.diffRects.length; i++) {
r = state.diffRects[i];
if (r.k !== 2) continue;
ctx.fillRect(r.x, r.y, Math.max(r.w, 0.9), Math.max(r.h, 0.9));
}
ctx.restore();
}
function drawWinCheck() {
var W = C.WIN_CHECK || {};
if (W.on === false || !state.win || !state.pieces) return;
var t = state.win.t - (W.delay || 0);
if (t <= 0) return;
var u = Math.min(1, t / (W.stroke || 340));
var eu = G.easeOutCubic(u);
var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, any = false;
for (var i = 0; i < state.pieces.length; i++) {
var pc = state.pieces[i];
if (!pc.onBoard) continue;
var dp = piecePolyDesign(pc);
for (var q = 0; q < dp.length; q++) {
if (dp[q][0] < bx0) bx0 = dp[q][0];
if (dp[q][0] > bx1) bx1 = dp[q][0];
if (dp[q][1] < by0) by0 = dp[q][1];
if (dp[q][1] > by1) by1 = dp[q][1];
any = true;
}
}
if (!any) return;
var S = W.size || 210;
var cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
var B = LAY.BOARD, pad = S * 0.62;
cx = Math.max(B.x + pad, Math.min(B.x + B.size - pad, cx));
cy = Math.max(B.y + pad, Math.min(B.y + B.h - pad, cy));
var ax = -0.50 * S, ay = 0.06 * S;
var bx = -0.14 * S, by = 0.40 * S;
var ex = 0.50 * S, ey = -0.36 * S;
var L1 = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
var L2 = Math.sqrt((ex - bx) * (ex - bx) + (ey - by) * (ey - by));
var d = eu * (L1 + L2);
var px, py;
if (d <= L1) {
var f1 = L1 > 0 ? d / L1 : 1;
px = ax + (bx - ax) * f1; py = ay + (by - ay) * f1;
} else {
var f2 = L2 > 0 ? (d - L1) / L2 : 1;
px = bx + (ex - bx) * f2; py = by + (ey - by) * f2;
}
var pop = u < 1 ? 1 + 0.05 * Math.sin(u * Math.PI) : 1;
var fadeOut = 1;
if (state.overlay === 'result') {
fadeOut = Math.max(0, 1 - (state.resT || 0) / 220);
if (fadeOut <= 0) return;
}
ctx.save();
ctx.globalAlpha = Math.min(1, t / 90) * fadeOut;
ctx.translate(cx, cy);
ctx.rotate(-0.05);
ctx.scale(pop, pop);
ctx.lineCap = 'round';
ctx.lineJoin = 'round';
function strokePath() {
ctx.beginPath();
ctx.moveTo(ax, ay);
if (d > L1) ctx.lineTo(bx, by);
ctx.lineTo(px, py);
ctx.stroke();
}
shadow(16, 5, 'rgba(90,40,24,0.26)');
ctx.strokeStyle = W.halo || 'rgba(255,255,255,0.94)';
ctx.lineWidth = W.haloW || 38;
strokePath();
noShadow();
ctx.strokeStyle = W.color || '#E23B2E';
ctx.lineWidth = W.lineW || 24;
strokePath();
ctx.restore();
}
function cardTopFade(B, h) {
var g = state.bgGeom, pic = state.bgPic;
if (!g || !pic || state.darkUi || !(h > 0)) return;
var sc = g.sc || 1, iw = pic.width || 1, ih = g.ih || (pic.height || 1);
var dx = (typeof g.dx === 'number') ? g.dx : ((C.DESIGN.w - iw * sc) / 2), dy = g.dy || 0;
var N = 14, r = 28, a0 = 0.94;
ctx.save();
ctx.beginPath();
ctx.moveTo(B.x, B.y + h);
ctx.lineTo(B.x, B.y + r);
ctx.arc(B.x + r, B.y + r, r, Math.PI, Math.PI * 1.5);
ctx.lineTo(B.x + B.size - r, B.y);
ctx.arc(B.x + B.size - r, B.y + r, r, Math.PI * 1.5, Math.PI * 2);
ctx.lineTo(B.x + B.size, B.y + h);
ctx.closePath();
ctx.clip();
for (var i = 0; i < N; i++) {
var sy = B.y + h * i / N, sh = h / N;
var t = (i + 0.5) / N;
var a = a0 * Math.pow(1 - t, 1.35);
if (a < 0.02) continue;
var sx = (B.x - dx) / sc, sw = B.size / sc;
var sy0 = (sy - dy) / sc, sh0 = (sh + 0.6) / sc;
var cx0 = Math.max(0, sx), cw0 = Math.min(iw, sx + sw) - cx0;
var cy0 = Math.max(0, sy0), ch0 = Math.min(ih, sy0 + sh0) - cy0;
if (cw0 <= 0 || ch0 <= 0) continue;
ctx.globalAlpha = a;
ctx.drawImage(pic, cx0, cy0, cw0, ch0,
B.x + (cx0 - sx) * sc, sy + (cy0 - sy0) * sc, cw0 * sc, ch0 * sc);
}
ctx.globalAlpha = 1;
ctx.restore();
}
function renderPlay() {
var lv = LEVELS[state.levelIdx];
drawBg('play');
drawFxLayer(state.time / 1000, state.dt || 16, 0.45);
var by = hudAnchorY();
var capW = 240, capH = 56, capCx = C.DESIGN.w / 2, capL = capCx - capW / 2;
var leftS = Math.max(0, Math.ceil(state.timeLeft));
var mm = Math.floor(leftS / 60), ss = leftS % 60;
var timeTxt = (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
var warn = leftS <= C.TIMER.warnSec;
ctx.save();
rr(capL, by - capH / 2, capW, capH, capH / 2);
ctx.fillStyle = COL.pillBg || 'rgba(255,255,255,0.86)';
ctx.fill();
ctx.lineWidth = 2;
ctx.strokeStyle = warn ? hexA(COL.dangerText || '#E5484D', 0.55) : COL.cardEdge;
ctx.stroke();
ctx.restore();
var hcnt = C.TIMER.hearts;
for (var hi = 0; hi < hcnt; hi++) {
var hx = capL + 26 + hi * 26;
drawIcon('heart', hx, by, hi < state.hearts ? '#FF5A5A' : (COL.disabledIcon || 'rgba(150,162,180,0.42)'), 0.62,
hi < state.hearts ? 'on' : 'off');
}
ctx.save();
ctx.font = font(34, '700');
var timeW = ctx.measureText ? meas(timeTxt) : 90;
ctx.restore();
var timeCx = capL + capW - 22 - timeW / 2;
var pl = warn ? (1 + Math.sin(state.time * 0.012) * 0.07) : 1;
ctx.save();
ctx.translate(timeCx, by);
ctx.scale(pl, pl);
text(timeTxt, 0, 0, 34, warn ? (COL.dangerText || '#E5484D') : (COL.pillInk || COL.btnText), 'center', '700');
ctx.restore();
if (state.overlay !== 'fail' && state.overlay !== 'result') playHud(by);
var B = LAY.BOARD;
var BH = B.h || B.size;
ctx.save();
shadow(16, 4, COL.shadow);
rr(B.x, B.y, B.size, BH, 28);
ctx.fillStyle = COL.card; ctx.fill();
noShadow();
ctx.restore();
var bbKey = (C.BOARD_BG && C.BOARD_BG[state.save.boardBg]) ? state.save.boardBg : 'cream';
var bmat = env.images && env.images['board_' + bbKey];
ctx.save(); rr(B.x, B.y, B.size, BH, 28); ctx.clip();
if (bmat && !state.darkUi) {
var mw = bmat.width || 1, mh = bmat.height || 1;
var ms = Math.max(B.size / mw, BH / mh);
ctx.drawImage(bmat, B.x + (B.size - mw * ms) / 2, B.y + (BH - mh * ms) / 2,
mw * ms, mh * ms);
ctx.fillStyle = (C.BOARD_BG[bbKey] || {}).veil || 'rgba(255,250,240,0.10)';
ctx.fillRect(B.x, B.y, B.size, BH);
} else {
var dkPaper = !!state.darkUi;
if (dkPaper) { ctx.fillStyle = COL.board; ctx.fillRect(B.x, B.y, B.size, BH); }
ctx.strokeStyle = dkPaper ? 'rgba(255,255,255,0.035)' : 'rgba(96,64,32,0.022)'; ctx.lineWidth = 1;
var rows = Math.round(BH / 27);
for (var i = 0; i < rows; i++) {
var yy = B.y + 20 + i * 27;
ctx.beginPath(); ctx.moveTo(B.x, yy); ctx.lineTo(B.x + B.size, yy + 6); ctx.stroke();
}
}
ctx.restore();
ctx.save();
ctx.lineWidth = 1.5;
ctx.strokeStyle = 'rgba(120,86,52,0.14)';
rr(B.x + 1, B.y + 1, B.size - 2, BH - 2, 27);
ctx.stroke();
ctx.restore();
cardTopFade(B, (C.CARD_FADE && C.CARD_FADE.h) || 0);
if (state.free) drawDotGrid();
var headTxt = '第 ' + (state.levelIdx + 1) + ' 关' + (lv.name ? ' · ' + lv.name : '');
var headMax = B.size - 52;
ctx.save();
ctx.font = font(22, '600');
if (ctx.measureText && meas(headTxt) > headMax) {
var hm = headTxt;
while (hm.length > 1 && meas(hm + '…') > headMax) hm = hm.slice(0, -1);
headTxt = hm + '…';
}
ctx.restore();
if (!state.free) text(headTxt, B.x + 26, B.y + 32, 22, inkOnCard(true), 'left', '600');
if (!state.free) {
var hasTiersLv = !!(lv.splitLines && lv.splitLines.length);
var drawTier = hasTiersLv ? (state.hintTier || 2) : 1;
var outline = lv.outline.map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
ctx.save();
ctx.beginPath();
ctx.moveTo(outline[0][0], outline[0][1]);
for (var o = 1; o < outline.length; o++) ctx.lineTo(outline[o][0], outline[o][1]);
ctx.closePath();
var holes = lv.holes || [];
for (var hh = 0; hh < holes.length; hh++) {
var hr = holes[hh];
if (!hr || hr.length < 3) continue;
ctx.moveTo(w2d(hr[0][0]), h2d(hr[0][1]));
for (var hk = 1; hk < hr.length; hk++) ctx.lineTo(w2d(hr[hk][0]), h2d(hr[hk][1]));
ctx.closePath();
}
ctx.fillStyle = drawTier === 3 ? COL.targetSilhouette : COL.targetFill;
if (holes.length) ctx.fill('evenodd'); else ctx.fill();
if (drawTier === 1) {
ctx.lineWidth = 3;
ctx.strokeStyle = COL.targetEdge;
ctx.setLineDash([8, 6]);
ctx.stroke();
ctx.setLineDash([]);
} else if (drawTier === 2) {
ctx.lineWidth = 1.5;
ctx.strokeStyle = COL.targetEdge;
ctx.stroke();
}
ctx.restore();
}
if (!state.free && state.tut) drawTutGhost(lv);
var dragging = state.drag ? state.drag.id : null;
var boardList = boardByZ();
for (var m = 0; m < boardList.length; m++) {
var p = boardList[m];
if (p.id === dragging) continue;
drawBoardPiece(p);
}
var lvGap = LEVELS[state.levelIdx];
if (lvGap && lvGap.gapFill && lvGap.gapFill.length) {
for (var gi = 0; gi < lvGap.gapFill.length; gi++) {
var gp = lvGap.gapFill[gi];
var gpiece = pieceOf(gp.a);
if (!gpiece || !gpiece.onBoard) continue;
if (!(gpiece.fit || pieceFit(gpiece))) continue;
var gdef = DS.pieces[gp.a];
if (!gdef || !gp.pts || gp.pts.length < 3) continue;
ctx.save();
ctx.beginPath();
for (var gj = 0; gj < gp.pts.length; gj++) {
var gv = gp.pts[gj];
if (gj === 0) ctx.moveTo(w2d(gv[0]), h2d(gv[1]));
else ctx.lineTo(w2d(gv[0]), h2d(gv[1]));
}
ctx.closePath();
ctx.fillStyle = gdef.color;
ctx.fill();
ctx.restore();
}
}
drawFreeDiff();
if (!state.free && state.hint) drawHintGuide(lv);
for (var t = 0; t < state.pieces.length; t++) {
if (!state.pieces[t].onBoard) drawTrayPiece(state.pieces[t]);
}
if (!state.free && state.hint) drawHintTray();
if (state.tut) drawTutFocus();
if (dragging) {
var dp = pieceOf(dragging);
if (dp) drawBoardPiece(dp);
}
if (!state.win && state.selId) {
var selp = pieceOf(state.selId);
if (selp && selp.onBoard) {
var hpos = handleDesign(selp);
drawRotateHandle(hpos[0], hpos[1]);
}
}
if (!state.free) {
var P = LAY.PROGRESS;
ctx.save();
ctx.strokeStyle = 'rgba(96,64,32,0.065)';
ctx.lineWidth = 1.5;
ctx.beginPath();
ctx.moveTo(B.x + 26, B.y + B.size + 24);
ctx.lineTo(B.x + B.size - 26, B.y + B.size + 24);
ctx.stroke();
ctx.restore();
text('已拼', P.x, P.y + P.h / 2, 26, COL.textSub, 'left');
var px = P.x + 74, pw = P.w - 144;
rr(px, P.y, pw, P.h, P.h / 2);
ctx.fillStyle = COL.track; ctx.fill();
var pct = Math.max(0, Math.min(1, state.cov));
if (pct > 0.001) {
ctx.save();
rr(px, P.y, pw, P.h, P.h / 2); ctx.clip();
ctx.fillStyle = grad('prog|' + Math.round(px) + '|' + Math.round(pw) + '|' +
COL.progressA + COL.progressB, function () {
var pg = ctx.createLinearGradient(px, 0, px + pw, 0);
pg.addColorStop(0, COL.progressA); pg.addColorStop(1, COL.progressB);
return pg;
});
ctx.fillRect(px, P.y, Math.max(P.h, pw * pct), P.h);
ctx.restore();
}
text((state.fitN || 0) + '/' + DS.pieceOrder.length, C.DESIGN.w - 60, P.y + P.h / 2, 26, COL.text, 'right', '600');
}
if (state.msgT > 0) {
var alpha = Math.min(1, state.msgT / 400);
ctx.save();
ctx.globalAlpha = alpha;
var my = (LAY.MSG && LAY.MSG.y != null) ? LAY.MSG.y
: (LAY.BOARD.y + LAY.BOARD.size - 60);
ctx.font = font(26, '500');
var mw = (ctx.measureText ? meas(state.msg) : 200) + 52;
var tag = state.msgTag || '';
var tw = 0, tw2 = 0, tagGap = 10, tagH = 38;
if (tag) {
ctx.font = font(19, '600');
tw2 = (ctx.measureText ? meas(tag) : 120);
tw = tw2 + 30;
}
var groupW = mw + (tag ? tagGap + tw : 0);
var gx = (C.DESIGN.w - groupW) / 2;
if (state.free) {
var QH2 = C.FREE.qcard;
if (QH2) {
var qR = LAY.BOARD.x + QH2.dx + QH2.w;
var qT = LAY.BOARD.y + QH2.dy, qB = qT + QH2.h;
if (my + 27 > qT && my - 27 < qB && gx < qR + 36) {
var lx0 = qR + 36, rx0 = C.DESIGN.w - 24;
gx = (groupW <= rx0 - lx0) ? lx0 + (rx0 - lx0 - groupW) / 2
: Math.max(lx0 - 20, rx0 - groupW);
}
}
}
rr(gx, my - 27, mw, 54, 27);
ctx.fillStyle = 'rgba(96,64,32,0.82)';
ctx.fill();
text(state.msg, gx + mw / 2, my, 26, '#FFFFFF', 'center', '500');
if (tag) {
var tx = gx + mw + tagGap;
rr(tx, my - tagH / 2, tw, tagH, tagH / 2);
ctx.fillStyle = 'rgba(255,213,120,0.96)';
ctx.fill();
ctx.lineWidth = 1.6;
ctx.strokeStyle = 'rgba(176,111,12,0.55)';
ctx.stroke();
text(tag, tx + tw / 2, my + 1, 19, '#6B3D0B', 'center', '600');
}
ctx.restore();
}
if (state.tut) drawTutStage(lv);
if (state.tut) drawTutTip(lv);
if (state.free) {
drawQCard(lv);
var QH = C.FREE.qcard || { dx: 16, dy: 30, w: 200, h: 230 };
addHit(LAY.BOARD.x + QH.dx + QH.w / 2, LAY.BOARD.y + QH.dy + QH.h / 2, QH.w, QH.h, 'qcard');
}
var TOOL_TONE = {
rot_ccw: { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#3E8E86' },
rot_cw: { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#5C8F35' },
flip: { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#A2662F' },
hint: { bg1: '#FFF7DE', bg2: '#FFE7AE', edge: '#E5C687', ink: '#C2840F' },
back_levels: { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#B25C34' }
};
var TOOL_TONE_DARK = {
rot_ccw: { bg1: '#2B3949', bg2: '#233040', edge: '#1B2532', ink: '#6FC0F0' },
rot_cw: { bg1: '#26382F', bg2: '#1F2E27', edge: '#172420', ink: '#5FD3A6' },
flip: { bg1: '#302B40', bg2: '#272238', edge: '#1E1A2C', ink: '#A98BF0' },
hint: { bg1: '#3A3222', bg2: '#2F291C', edge: '#241F14', ink: '#FFC96B' },
back_levels: { bg1: '#3A3229', bg2: '#2F2921', edge: '#241F19', ink: '#F0A76A' }
};
var sel = pieceOf(state.selId);
var tools = [
{ id: 'rot_ccw', icon: 'rotL', disabled: !sel },
{ id: 'rot_cw', icon: 'rotR', disabled: !sel },
{ id: 'flip', icon: 'flip', disabled: !sel },
{ id: 'hint', icon: 'hint', badge: (state.save.hintItems || 0) },
{ id: 'back_levels', icon: 'back', disabled: false }
];
for (var i2 = 0; i2 < tools.length; i2++) {
var tb = {
id: tools[i2].id, x: TOOL_X[i2], y: TOOL_Y,
w: LAY.TOOLBAR.w, h: LAY.TOOLBAR.h,
variant: 'tool', icon: tools[i2].icon, disabled: tools[i2].disabled,
tone: (state.darkUi ? TOOL_TONE_DARK : TOOL_TONE)[tools[i2].id],
badge: tools[i2].badge
};
addHit(tb.x, tb.y, tb.w, tb.h, tb.id);
drawButton(tb);
}
if (state.flower && !state.reduceMotion) {
drawPetalScene(state.flower.t, !!state.lowFps);
}
drawWinCheck();
}
function drawPolyPiece(pts, def, opts) {
opts = opts || {};
var scale = opts.scale === undefined ? 1 : opts.scale;
var sx = opts.sx === undefined ? 1 : opts.sx;
var cx = opts.cx, cy = opts.cy;
var placed = cx !== undefined;
var alpha = opts.alpha === undefined ? 1 : opts.alpha;
function mapX(x) { return placed ? cx + (x - cx) * scale * sx : x * scale; }
function mapY(y) { return placed ? cy + (y - cy) * scale : y * scale; }
function path() {
ctx.beginPath();
for (var i = 0; i < pts.length; i++) {
var x = mapX(pts[i][0]), y = mapY(pts[i][1]);
if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
}
ctx.closePath();
}
var bb = G.bbox([pts]);
var px0 = placed ? mapX(bb[0]) : bb[0] * scale;
var px1 = placed ? mapX(bb[2]) : bb[2] * scale;
var py0 = placed ? mapY(bb[1]) : bb[1] * scale;
var py1 = placed ? mapY(bb[3]) : bb[3] * scale;
var pstyle = (state.save && state.save.pieceStyle) || 'classic';
ctx.save();
ctx.globalAlpha = alpha;
if (pstyle === 'neon') {
ctx.shadowColor = def.color; ctx.shadowBlur = qShadow(18);
path(); ctx.fillStyle = shadeHex(def.color, -0.55); ctx.fill();
ctx.shadowBlur = qShadow(0);
} else if (pstyle === 'glow') {
ctx.shadowColor = def.color; ctx.shadowBlur = qShadow(13);
path(); ctx.fillStyle = def.color; ctx.fill();
ctx.shadowBlur = qShadow(0);
} else {
shadow(C.PIECE.shadowBlur, C.PIECE.shadowDy, COL.shadowPiece);
path(); ctx.fillStyle = def.color; ctx.fill();
noShadow();
}
ctx.restore();
ctx.save();
ctx.globalAlpha = alpha;
ctx.save();
path(); ctx.clip();
var GK = 'pc|' + pstyle + '|' + Math.round(px0) + '|' + Math.round(py0) + '|' +
Math.round(px1) + '|' + Math.round(py1);
if (pstyle === 'wood') {
ctx.fillStyle = grad(GK + '|w', function () {
var wg = ctx.createLinearGradient(px0, py0, px1, py0);
wg.addColorStop(0, 'rgba(120,72,32,0.16)');
wg.addColorStop(0.3, 'rgba(255,225,180,0.10)');
wg.addColorStop(0.6, 'rgba(120,72,32,0.10)');
wg.addColorStop(1, 'rgba(120,72,32,0.20)');
return wg;
});
ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
ctx.strokeStyle = 'rgba(90,52,20,0.10)'; ctx.lineWidth = 1;
for (var wy = py0 + 6; wy < py1; wy += 9) {
ctx.beginPath(); ctx.moveTo(px0, wy); ctx.lineTo(px1, wy); ctx.stroke();
}
} else if (pstyle === 'crystal') {
ctx.fillStyle = grad(GK + '|r', function () {
var crg = ctx.createLinearGradient(px0, py0, px1, py1);
crg.addColorStop(0, 'rgba(255,255,255,0.72)');
crg.addColorStop(0.28, 'rgba(255,255,255,0.06)');
crg.addColorStop(0.55, 'rgba(255,255,255,0.30)');
crg.addColorStop(1, 'rgba(0,40,90,0.20)');
return crg;
});
ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
ctx.strokeStyle = 'rgba(255,255,255,0.42)'; ctx.lineWidth = 2;
var cmx = (px0 + px1) / 2, cmy = (py0 + py1) / 2;
ctx.beginPath(); ctx.moveTo(px0, cmy); ctx.lineTo(cmx, py0); ctx.lineTo(px1, cmy);
ctx.moveTo(cmx, py0); ctx.lineTo(cmx, py1); ctx.stroke();
} else if (pstyle === 'jade') {
ctx.fillStyle = grad(GK + '|j', function () {
var jg = ctx.createRadialGradient(px0 + (px1 - px0) * 0.35, py0 + (py1 - py0) * 0.3, 4,
(px0 + px1) / 2, (py0 + py1) / 2, Math.max(px1 - px0, py1 - py0));
jg.addColorStop(0, 'rgba(255,255,255,0.42)');
jg.addColorStop(0.6, 'rgba(255,255,255,0)');
jg.addColorStop(1, 'rgba(10,70,50,0.22)');
return jg;
});
ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
ctx.strokeStyle = 'rgba(255,255,255,0.24)'; ctx.lineWidth = 2.2;
for (var jj = 0; jj < 3; jj++) {
var jy = py0 + (py1 - py0) * (0.3 + jj * 0.22);
ctx.beginPath(); ctx.moveTo(px0, jy);
ctx.bezierCurveTo(px0 + (px1 - px0) * 0.3, jy - 12,
px0 + (px1 - px0) * 0.6, jy + 12, px1, jy);
ctx.stroke();
}
}
ctx.fillStyle = grad(GK + '|h|' + Math.round(scale * 10), function () {
var g = ctx.createLinearGradient(0, py0, 0, Math.min(py1, py0 + 14 * Math.max(scale, 0.5)));
g.addColorStop(0, C.PIECE.highlight);
g.addColorStop(1, 'rgba(255,255,255,0)');
return g;
});
ctx.fillRect(px0, py0, px1 - px0, Math.max(4, py1 - py0));
ctx.restore();
if (opts.fitted && C.PIECE.seamBleed > 0) {
var lvB = LEVELS[state.levelIdx];
ctx.save();
if (lvB && lvB.outline && lvB.outline.length >= 3) {
ctx.beginPath();
ctx.moveTo(w2d(lvB.outline[0][0]), h2d(lvB.outline[0][1]));
for (var ob = 1; ob < lvB.outline.length; ob++) ctx.lineTo(w2d(lvB.outline[ob][0]), h2d(lvB.outline[ob][1]));
ctx.closePath();
var holB = lvB.holes || [];
for (var hb = 0; hb < holB.length; hb++) {
var hrB = holB[hb];
if (!hrB || hrB.length < 3) continue;
ctx.moveTo(w2d(hrB[0][0]), h2d(hrB[0][1]));
for (var hc = 1; hc < hrB.length; hc++) ctx.lineTo(w2d(hrB[hc][0]), h2d(hrB[hc][1]));
ctx.closePath();
}
if (ctx.clip) { try { ctx.clip('evenodd'); } catch (eB) { ctx.clip(); } }
}
path();
ctx.lineWidth = C.PIECE.strokeW + C.PIECE.seamBleed * 2;
ctx.strokeStyle = def.color;
ctx.lineJoin = 'round';
ctx.stroke();
ctx.restore();
}
path();
var glowing = pstyle === 'neon' || pstyle === 'glow';
ctx.lineWidth = glowing ? C.PIECE.strokeW + 0.6 : C.PIECE.strokeW;
ctx.strokeStyle = glowing ? def.color
: pstyle === 'crystal' ? 'rgba(255,255,255,0.85)'
: (def.stroke || '#000000');
ctx.lineJoin = 'round';
ctx.stroke();
ctx.restore();
}
function inkOnCard(sub) {
if (state.darkUi) return sub ? (COL.textSub || '#B9C6E6') : (COL.text || '#E4EBF8');
return sub ? '#5A687C' : COL.text;
}
function shadeHex(hex, pct) {
if (!hex || hex.charAt(0) !== '#') return hex || '#000000';
var h = hex.slice(1);
if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
var v = parseInt(h, 16), isNaNV = isNaN(v);
if (isNaNV) return hex;
var r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
function adj(c) { return Math.max(0, Math.min(255, Math.round(c + (pct > 0 ? (255 - c) * pct : c * pct)))); }
return 'rgb(' + adj(r) + ',' + adj(g) + ',' + adj(b) + ')';
}
function drawRotateHandle(cx, cy) {
var R = C.GESTURE.handleVisual / 2;
ctx.save();
ctx.beginPath();
ctx.arc(cx, cy, R, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,185,61,0.30)';
ctx.fill();
ctx.lineWidth = 2.5;
ctx.strokeStyle = 'rgba(224,138,0,0.92)';
ctx.stroke();
var ar = R * 0.56;
var a0 = -Math.PI * 0.70, a1 = Math.PI * 0.55;
ctx.beginPath();
ctx.arc(cx, cy, ar, a0, a1);
ctx.lineWidth = Math.max(4, R * 0.16);
ctx.lineCap = 'round';
ctx.strokeStyle = '#7A4A00';
ctx.stroke();
var ex = cx + ar * Math.cos(a1), ey = cy + ar * Math.sin(a1);
var tx = -Math.sin(a1), ty = Math.cos(a1);
var nx = Math.cos(a1), ny = Math.sin(a1);
var ah = R * 0.30;
ctx.beginPath();
ctx.moveTo(ex + tx * ah, ey + ty * ah);
ctx.lineTo(ex - tx * ah * 0.5 + nx * ah * 0.72, ey - ty * ah * 0.5 + ny * ah * 0.72);
ctx.lineTo(ex - tx * ah * 0.5 - nx * ah * 0.72, ey - ty * ah * 0.5 - ny * ah * 0.72);
ctx.closePath();
ctx.fillStyle = '#7A4A00';
ctx.fill();
ctx.restore();
}
function drawBoardPiece(p) {
var pts = piecePolyDesign(p);
var offX = 0, offY = 0;
if (p.shake > 0) offX += Math.sin(state.time / 22) * 3.2 * Math.min(1, p.shake / 160);
if (p.drawOff) {
var ok2 = 1 - p.drawOff.t / p.drawOff.dur;
offX += p.drawOff.x * ok2;
offY += p.drawOff.y * ok2;
}
var shakeRestore = false;
if (offX || offY) {
ctx.save();
ctx.translate(offX, offY);
shakeRestore = true;
}
var def = DS.pieces[p.id];
var pulse = p.pulse > 0 ? 1 + 0.06 * Math.sin(p.pulse * Math.PI) : 1;
var grab = p.grabT > 0 ? 1 + 0.04 * p.grabT : 1;
var sx = 1;
if (p.flip) sx = Math.abs(Math.cos(p.flip.t * Math.PI));
var cyc = h2d(p.y);
var cxc = w2d(p.x);
if (p.breathe > 0) {
ctx.save();
var al = 0.25 + 0.25 * Math.sin(p.breathe * Math.PI * 2);
ctx.beginPath();
for (var i = 0; i < pts.length; i++) { if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]); }
ctx.closePath();
ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,255,255,' + al.toFixed(2) + ')';
ctx.stroke();
ctx.restore();
}
if (p.ring > 0) {
var k = 1 - p.ring;
var off = C.SNAP.ringOffset * k;
var rw = C.SNAP.ringW + (C.SNAP.ringWEnd - C.SNAP.ringW) * k;
var ra = C.SNAP.ringAlpha * p.ring;
ctx.save();
ctx.beginPath();
ctx.rect(cxc - 260, cyc - 260, 520, 520);
for (var q0 = 0; q0 < pts.length; q0++) {
if (q0 === 0) ctx.moveTo(pts[q0][0], pts[q0][1]); else ctx.lineTo(pts[q0][0], pts[q0][1]);
}
ctx.closePath();
if (ctx.clip) ctx.clip('evenodd');
ctx.lineJoin = 'round';
ctx.shadowBlur = qShadow(C.SNAP.ringGlowBlur);
ctx.shadowColor = def.color;
ctx.strokeStyle = def.color;
ctx.globalAlpha = ra * C.SNAP.ringGlowAlpha;
ctx.lineWidth = 2 * off + rw + 7;
ctx.beginPath();
for (var q1 = 0; q1 < pts.length; q1++) {
if (q1 === 0) ctx.moveTo(pts[q1][0], pts[q1][1]); else ctx.lineTo(pts[q1][0], pts[q1][1]);
}
ctx.closePath(); ctx.stroke();
ctx.shadowBlur = qShadow(0);
ctx.strokeStyle = COL.snapRing;
ctx.globalAlpha = ra;
ctx.lineWidth = 2 * off + rw;
ctx.beginPath();
for (var q2 = 0; q2 < pts.length; q2++) {
if (q2 === 0) ctx.moveTo(pts[q2][0], pts[q2][1]); else ctx.lineTo(pts[q2][0], pts[q2][1]);
}
ctx.closePath(); ctx.stroke();
ctx.restore();
}
var winScale = 1;
if (state.win) {
var wt = Math.min(1, state.win.t / C.ANIM.winShrink);
winScale = 1 - 0.02 * Math.sin(wt * Math.PI);
}
drawPolyPiece(pts, def, { cx: cxc, cy: cyc, scale: pulse * grab * winScale, sx: sx,
fitted: !!p.fit });
if (state.selId === p.id && !state.win) {
ctx.save();
ctx.beginPath();
for (var s2 = 0; s2 < pts.length; s2++) { if (s2 === 0) ctx.moveTo(pts[s2][0], pts[s2][1]); else ctx.lineTo(pts[s2][0], pts[s2][1]); }
ctx.closePath();
ctx.fillStyle = 'rgba(255,185,61,0.15)';
ctx.fill();
ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,185,61,0.92)';
ctx.stroke();
ctx.restore();
}
var moving2 = !!(state.drag && state.drag.id === p.id);
var issue = p.issue || null;
if ((p.fit || issue) && !state.win) {
var isBad = !!issue;
var cMain = isBad ? '255,38,38' : '34,197,94';
var t = state.time;
var pulse = moving2 ? (0.72 + 0.28 * Math.sin(t / 110)) : 0.92;
ctx.save();
ctx.beginPath();
for (var s3 = 0; s3 < pts.length; s3++) {
if (s3 === 0) ctx.moveTo(pts[s3][0], pts[s3][1]); else ctx.lineTo(pts[s3][0], pts[s3][1]);
}
ctx.closePath();
ctx.fillStyle = 'rgba(' + cMain + ',' + (isBad ? 0.34 : (moving2 ? 0.26 : 0.18)) + ')';
ctx.fill();
ctx.lineJoin = 'round';
ctx.shadowBlur = qShadow(moving2 ? 26 : 18);
ctx.shadowColor = 'rgba(' + cMain + ',0.95)';
ctx.lineWidth = moving2 ? 7.5 : (isBad ? 6.5 : 5.5);
ctx.strokeStyle = 'rgba(' + cMain + ',' + pulse.toFixed(2) + ')';
ctx.stroke();
ctx.shadowBlur = qShadow(0);
ctx.lineWidth = 2;
ctx.strokeStyle = 'rgba(255,255,255,' + (isBad ? 0.72 : 0.85) + ')';
ctx.stroke();
if (moving2 && !isBad) {
var ph = (t % 620) / 620;
var grow = 4 + ph * 22;
ctx.globalAlpha = (1 - ph) * 0.55;
ctx.lineWidth = 3;
ctx.strokeStyle = 'rgba(34,197,94,0.9)';
ctx.beginPath();
for (var s4 = 0; s4 < pts.length; s4++) {
var vx = pts[s4][0], vy = pts[s4][1];
var cx0 = cxc, cy0 = cyc;
var dxv = vx - cx0, dyv = vy - cy0, dl = Math.sqrt(dxv * dxv + dyv * dyv) || 1;
var px2 = vx + dxv / dl * grow, py2 = vy + dyv / dl * grow;
if (s4 === 0) ctx.moveTo(px2, py2); else ctx.lineTo(px2, py2);
}
ctx.closePath();
ctx.stroke();
}
ctx.restore();
}
if (shakeRestore) ctx.restore();
}
function drawHintGuide(lv) {
var H = C.HINT, hh = state.hint;
var hs = null;
for (var q = 0; q < lv.solution.length; q++) if (lv.solution[q].id === hh.id) hs = lv.solution[q];
if (!hs) return;
var pz = pieceOf(hh.id);
var onBoard = !!(pz && pz.onBoard);
var hp = G.toWorld(LOCAL[hs.id], hs).map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
var a = 0.30 + 0.22 * Math.sin(state.time / 180);
ctx.save();
ctx.beginPath();
ctx.moveTo(hp[0][0], hp[0][1]);
for (var h2 = 1; h2 < hp.length; h2++) ctx.lineTo(hp[h2][0], hp[h2][1]);
ctx.closePath();
ctx.fillStyle = 'rgba(255,185,61,' + a.toFixed(2) + ')';
ctx.fill();
ctx.lineJoin = 'round';
ctx.lineWidth = 7;
ctx.strokeStyle = 'rgba(255,255,255,0.9)';
ctx.stroke();
ctx.lineWidth = 3.5;
ctx.strokeStyle = COL.gold;
ctx.setLineDash([10, 7]);
ctx.stroke();
ctx.setLineDash([]);
ctx.restore();
if (onBoard) {
var bp = piecePolyDesign(pz);
ctx.save();
ctx.beginPath();
for (var b2 = 0; b2 < bp.length; b2++) {
if (b2 === 0) ctx.moveTo(bp[b2][0], bp[b2][1]); else ctx.lineTo(bp[b2][0], bp[b2][1]);
}
ctx.closePath();
ctx.fillStyle = 'rgba(255,185,61,0.10)';
ctx.fill();
ctx.lineWidth = 3;
ctx.setLineDash([6, 5]);
ctx.strokeStyle = 'rgba(255,159,28,0.95)';
ctx.stroke();
ctx.setLineDash([]);
var x0 = w2d(pz.x), y0 = h2d(pz.y), x1 = w2d(hs.x), y1 = h2d(hs.y);
var dx = x1 - x0, dy = y1 - y0, dd = Math.hypot(dx, dy);
if (dd > 40) {
var ux = dx / dd, uy = dy / dd, ex = x1 - ux * 26, ey = y1 - uy * 26;
ctx.beginPath();
ctx.moveTo(x0 + ux * 18, y0 + uy * 18);
ctx.lineTo(ex, ey);
ctx.lineWidth = 3;
ctx.strokeStyle = 'rgba(255,159,28,0.75)';
ctx.setLineDash([9, 7]);
ctx.stroke();
ctx.setLineDash([]);
ctx.beginPath();
ctx.moveTo(ex, ey);
ctx.lineTo(ex - ux * 14 - uy * 8, ey - uy * 14 + ux * 8);
ctx.lineTo(ex - ux * 14 + uy * 8, ey - uy * 14 - ux * 8);
ctx.closePath();
ctx.fillStyle = 'rgba(255,159,28,0.95)';
ctx.fill();
}
ctx.restore();
}
var label, lw, lh = 40, ly;
if (onBoard) {
var pTop = 1e9, pBot = -1e9;
var pbp = piecePolyDesign(pz);
for (var b3 = 0; b3 < pbp.length; b3++) {
if (pbp[b3][1] < pTop) pTop = pbp[b3][1];
if (pbp[b3][1] > pBot) pBot = pbp[b3][1];
}
label = H.labels.move; lw = 138;
ly = pTop - 28;
if (ly < LAY.BOARD.y + 30) ly = pBot + 28;
} else {
var cx = 0, cy = 0, hpTop = 1e9, hpBot = -1e9;
for (var c2 = 0; c2 < hp.length; c2++) {
cx += hp[c2][0]; cy += hp[c2][1];
if (hp[c2][1] < hpTop) hpTop = hp[c2][1];
if (hp[c2][1] > hpBot) hpBot = hp[c2][1];
}
label = H.labels.place; lw = 96;
cx /= hp.length; cy /= hp.length;
ly = hpTop - 26;
if (ly < LAY.BOARD.y + 30) ly = hpBot + 26;
}
var bTop = LAY.BOARD.y + 26, bBot = LAY.BOARD.y + LAY.BOARD.size - 26;
var bL = LAY.BOARD.x + lw / 2 + 8, bR = LAY.BOARD.x + LAY.BOARD.size - lw / 2 - 8;
var lx = onBoard ? w2d(pz.x) : cx;
lx = Math.max(bL, Math.min(bR, lx));
ly = Math.max(bTop, Math.min(bBot, ly));
rr(lx - lw / 2, ly - lh / 2, lw, lh, lh / 2);
ctx.fillStyle = 'rgba(96,64,32,0.86)';
ctx.fill();
text(label, lx, ly + 1, 20, '#FFFFFF', 'center', '600');
if (!onBoard) {
var sp0 = SLOT_POS[pz.slot];
ctx.save();
ctx.setLineDash([10, 10]);
ctx.lineWidth = 3;
ctx.strokeStyle = 'rgba(255,159,28,0.55)';
ctx.beginPath();
ctx.moveTo(sp0.x, sp0.y);
ctx.lineTo(w2d(hs.x), h2d(hs.y));
ctx.stroke();
ctx.setLineDash([]);
ctx.restore();
}
}
function drawHintTray() {
var hh = state.hint;
if (!hh) return;
var p = pieceOf(hh.id);
if (!p || p.onBoard) return;
var pts = trayPoly(p);
var a = 0.6 + 0.35 * Math.sin(state.time / 200);
ctx.save();
ctx.beginPath();
for (var i = 0; i < pts.length; i++) {
if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]);
}
ctx.closePath();
ctx.fillStyle = 'rgba(255,185,61,0.16)';
ctx.fill();
ctx.lineWidth = 5;
ctx.strokeStyle = 'rgba(255,159,28,' + a.toFixed(2) + ')';
ctx.stroke();
var sp = SLOT_POS[p.slot];
var minY = Math.min.apply(null, pts.map(function (v) { return v[1]; }));
var maxY = Math.max.apply(null, pts.map(function (v) { return v[1]; }));
var py = minY - 34;
if (py < C.LAYOUT.PROGRESS.y + 40) py = maxY + 34;
var pw = 132, ph = 46;
rr(sp.x - pw / 2, py - ph / 2, pw, ph, ph / 2);
ctx.fillStyle = 'rgba(96,64,32,0.88)';
ctx.fill();
text(C.HINT.labels.use, sp.x, py + 1, 24, '#FFFFFF', 'center', '600');
ctx.restore();
}
function drawTrayPiece(p) {
var pts = trayPoly(p);
var def = DS.pieces[p.id];
drawPolyPiece(pts, def);
if (state.selId === p.id && !state.win) {
ctx.save();
ctx.beginPath();
for (var i = 0; i < pts.length; i++) { if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]); }
ctx.closePath();
ctx.fillStyle = 'rgba(255,185,61,0.15)';
ctx.fill();
ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,185,61,0.92)';
ctx.stroke();
ctx.restore();
}
}
function cardBox(x, y, w, h, r, opts) {
opts = opts || {};
var rimW = opts.rimW == null ? (C.CARD.rimW || 7) : opts.rimW;
var rad = Math.min(r, w / 2, h / 2);
ctx.save();
shadow(C.CARD.shadowBlur, C.CARD.shadowDy, opts.shadow || C.CARD.shadow);
rr(x, y, w, h, rad);
ctx.fillStyle = opts.rim || COL.rim || '#FFFAEE';
ctx.fill();
noShadow();
ctx.restore();
var ix = x + rimW, iy = y + rimW, iw = w - rimW * 2, ih = h - rimW * 2;
var irad = Math.max(2, rad - rimW * 0.8);
rr(ix, iy, iw, ih, irad);
ctx.fillStyle = opts.fill || COL.face || COL.card;
ctx.fill();
ctx.save();
rr(ix, iy, iw, ih, irad);
ctx.clip();
var gh = ih * (C.CARD.topGlowH || 0.22);
var g = grad('card|glow|' + Math.round(y) + '|' + Math.round(h), function () {
var gg = ctx.createLinearGradient(0, iy, 0, iy + gh);
gg.addColorStop(0, C.CARD.topGlow);
gg.addColorStop(1, 'rgba(255,255,255,0)');
return gg;
});
ctx.fillStyle = g;
ctx.fillRect(ix, iy, iw, gh);
ctx.restore();
ctx.save();
ctx.lineWidth = C.CARD.edgeW;
ctx.strokeStyle = opts.edge || C.CARD.edge;
rr(x + C.CARD.edgeW / 2, y + C.CARD.edgeW / 2, w - C.CARD.edgeW, h - C.CARD.edgeW, rad - 1);
ctx.stroke();
ctx.lineWidth = 1.5;
ctx.strokeStyle = 'rgba(201,168,118,0.55)';
rr(ix, iy, iw, ih, irad);
ctx.stroke();
ctx.restore();
}
function woodPlaque(cx, cy, w, h) {
var x = cx - w / 2, y = cy - h / 2, rad = Math.min(h / 2, 26);
ctx.save();
shadow(12, 5, 'rgba(76,48,24,0.28)');
rr(x, y, w, h, rad);
ctx.fillStyle = grad('wood|' + Math.round(w) + '|' + Math.round(h), function () {
var gg = ctx.createLinearGradient(0, y, 0, y + h);
gg.addColorStop(0, '#A97A49');
gg.addColorStop(0.42, '#8A5A33');
gg.addColorStop(1, '#6B4223');
return gg;
});
ctx.fill();
noShadow();
ctx.save();
rr(x, y, w, h, rad); ctx.clip();
ctx.fillStyle = 'rgba(255,236,200,0.20)';
ctx.fillRect(x, y + 3, w, h * 0.26);
ctx.restore();
ctx.lineWidth = 3;
ctx.strokeStyle = '#553317';
rr(x, y, w, h, rad);
ctx.stroke();
ctx.lineWidth = 2;
ctx.strokeStyle = 'rgba(255,226,180,0.28)';
rr(x + 5, y + 5, w - 10, h - 10, Math.max(2, rad - 5));
ctx.stroke();
if (w > 150) {
rivet(x + 26, cy); rivet(x + w - 26, cy);
}
ctx.restore();
}
function rivet(cx, cy) {
ctx.save();
ctx.beginPath(); ctx.arc(cx, cy, 5.4, 0, Math.PI * 2);
ctx.fillStyle = '#E8C88F'; ctx.fill();
ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(92,58,26,0.65)'; ctx.stroke();
ctx.beginPath(); ctx.arc(cx - 1.4, cy - 1.6, 2.1, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,248,226,0.9)'; ctx.fill();
ctx.restore();
}
function drawCard(cx, cy, w, h, r) {
cardBox(cx - w / 2, cy - h / 2, w, h, r);
}
function drawSolved(lv, cx, cy, maxSide, k, pose) {
var src = (pose && pose.length) ? pose : lv.solution;
var polys = [], i, j, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
for (i = 0; i < src.length; i++) {
var st = src[i];
if (!st || !LOCAL[st.id]) continue;
var wp = G.toWorld(LOCAL[st.id], st);
polys.push({ id: st.id, pts: wp });
for (j = 0; j < wp.length; j++) {
if (wp[j][0] < minX) minX = wp[j][0];
if (wp[j][0] > maxX) maxX = wp[j][0];
if (wp[j][1] < minY) minY = wp[j][1];
if (wp[j][1] > maxY) maxY = wp[j][1];
}
}
var bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
var s = maxSide / Math.max(bw, bh) * (k || 1);
var ox = cx - bw * s / 2 - minX * s, oy = cy - bh * s / 2 - minY * s;
for (i = 0; i < polys.length; i++) {
var pc = (DS.pieces && DS.pieces[polys[i].id]) || {};
ctx.beginPath();
for (j = 0; j < polys[i].pts.length; j++) {
var qx = ox + polys[i].pts[j][0] * s, qy = oy + polys[i].pts[j][1] * s;
if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
}
ctx.closePath();
ctx.fillStyle = pc.color || COL.gold;
ctx.fill();
ctx.lineWidth = 1;
ctx.strokeStyle = pc.stroke || 'rgba(80,52,24,0.28)';
ctx.stroke();
}
return { s: s, w: bw * s, h: bh * s };
}
function drawStreakCrown(cx, cy, k) {
ctx.save();
ctx.translate(cx, cy); ctx.scale(k || 1, k || 1);
ctx.lineJoin = 'round'; ctx.lineCap = 'round';
var g = grad('crown|' + Math.round(cx) + '|' + Math.round(cy), function () {
var lg = ctx.createLinearGradient(0, -14, 0, 12);
lg.addColorStop(0, '#FFE593');
lg.addColorStop(0.55, '#FFC945');
lg.addColorStop(1, '#EEA11C');
return lg;
});
ctx.beginPath();
ctx.moveTo(-13.6, 8.6);
ctx.lineTo(-15.4, -8.2);
ctx.lineTo(-7.4, -1.4);
ctx.lineTo(0, -12.2);
ctx.lineTo(7.4, -1.4);
ctx.lineTo(15.4, -8.2);
ctx.lineTo(13.6, 8.6);
ctx.closePath();
ctx.fillStyle = g; ctx.fill();
ctx.lineWidth = 2.6; ctx.strokeStyle = '#8C5510'; ctx.stroke();
ctx.beginPath();
rr(-13.2, 2.4, 26.4, 6.2, 3.1);
ctx.fillStyle = '#F2A82B'; ctx.fill();
ctx.lineWidth = 2.2; ctx.strokeStyle = '#8C5510'; ctx.stroke();
var jewels = [[0, -12.2, 2.9], [-15.4, -8.2, 2.3], [15.4, -8.2, 2.3]];
for (var i = 0; i < jewels.length; i++) {
ctx.beginPath();
ctx.arc(jewels[i][0], jewels[i][1], jewels[i][2], 0, Math.PI * 2);
ctx.fillStyle = '#FFF6D2'; ctx.fill();
ctx.lineWidth = 1.6; ctx.strokeStyle = '#8C5510'; ctx.stroke();
}
ctx.beginPath();
ctx.arc(-4.6, 5.4, 3.4, Math.PI * 1.05, Math.PI * 1.75);
ctx.lineWidth = 1.8; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.stroke();
ctx.restore();
}
function drawSideIcon(id, cx, cy, icon, color) {
var W = C.WIN, r = (W.sideIconS || 64) / 2;
ctx.save();
shadow(14, 5, 'rgba(58,38,18,0.30)');
ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,249,238,0.97)';
ctx.fill();
noShadow();
ctx.lineWidth = 2.6;
ctx.strokeStyle = 'rgba(198,142,66,0.9)';
ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
ctx.lineWidth = 1.3;
ctx.strokeStyle = 'rgba(255,255,255,0.85)';
ctx.beginPath(); ctx.arc(cx, cy, r - 3.4, 0, Math.PI * 2); ctx.stroke();
ctx.restore();
drawIcon(icon, cx, cy, color || COL.text, W.sideIconScale || 1.35);
addHit(cx, cy, r * 2, r * 2, id);
}
function drawStreakBar(y, streak) {
var W = C.WIN, ST = C.STREAK;
var n = ((streak - 1) % ST.step) + 1;
var x0 = 168, x1 = 596, bh = 38, by = y - bh / 2;
drawStreakCrown(W.streakX0, y - 8, 1.15);
text('连胜', W.streakX0, y + 26, 17, '#B4690E', 'center', '700');
rr(x0, by, x1 - x0, bh, bh / 2);
ctx.fillStyle = 'rgba(214,205,192,0.55)'; ctx.fill();
var pw = (x1 - x0) * n / ST.step;
if (pw > bh) {
ctx.save();
rr(x0, by, pw, bh, bh / 2);
ctx.clip();
var g = ctx.createLinearGradient(x0, 0, x1, 0);
g.addColorStop(0, '#FFD24A');
g.addColorStop(1, '#FFB01F');
ctx.fillStyle = g;
ctx.fillRect(x0, by, pw, bh);
ctx.restore();
}
text(n + '/' + ST.step, (x0 + x1) / 2, y + 1, 22, '#8A5A1A', 'center', '700');
if (state.streakGain > 0) {
text('+' + state.streakGain, x1 - 26, y + 1, 20, '#8A5A1A', 'right', '700');
}
var full = n >= ST.step;
if (full) {
ctx.save();
var cg = ctx.createRadialGradient(W.streakX1, y, 4, W.streakX1, y, 30);
cg.addColorStop(0, 'rgba(255,196,64,0.42)');
cg.addColorStop(1, 'rgba(255,196,64,0)');
ctx.fillStyle = cg;
ctx.beginPath(); ctx.arc(W.streakX1, y, 30, 0, Math.PI * 2); ctx.fill();
ctx.restore();
}
drawIcon('coin', W.streakX1, y, '#B86E12', full ? 1.42 : 1.28);
}
function drawCoinBurst(cx, cy, p) {
if (!(p < 1)) return;
var n = 9, i;
ctx.save();
for (i = 0; i < n; i++) {
var k = (i - (n - 1) / 2) / ((n - 1) / 2);
var ang = -Math.PI / 2 + k * 1.05;
var d = 24 + (56 + 30 * (1 - Math.abs(k))) * G.easeOutCubic(p);
var x = cx + Math.cos(ang) * d;
var y = cy + Math.sin(ang) * d + 34 * p * p;
var r = 12 * (1 - 0.18 * p);
var sq = Math.abs(Math.cos(p * Math.PI * 1.7 + i * 0.5));
var rx = Math.max(1.2, r * (0.34 + 0.66 * sq));
ctx.globalAlpha = Math.max(0, 1 - p * 0.9);
ctx.beginPath();
ctx.ellipse(x, y, rx, r, 0, 0, Math.PI * 2);
ctx.fillStyle = '#F2A93B';
ctx.fill();
ctx.lineWidth = 2.2;
ctx.strokeStyle = '#C9761A';
ctx.stroke();
if (rx > r * 0.55) {
ctx.beginPath();
ctx.ellipse(x, y - r * 0.06, rx * 0.60, r * 0.60, 0, 0, Math.PI * 2);
ctx.fillStyle = '#FFD98A';
ctx.fill();
}
}
ctx.restore();
}
function renderResult() {
var W = C.WIN;
ctx.fillStyle = COL.mask;
ctx.fillRect(viewX0(), 0, viewW(), DH());
playHud(hudAnchorY());
var appear = Math.min(1, state.resT / C.ANIM.panelFade);
var e = G.easeOutCubic(appear);
ctx.save();
ctx.globalAlpha = e;
var cy = W.cy + (1 - e) * 24;
var dy = cy - W.cy;
drawCard(C.DESIGN.w / 2, cy, W.cardW, W.cardH, 34);
var lv = LEVELS[state.levelIdx];
var last = state.levelIdx === LEVELS.length - 1;
drawStreakBar(W.streakY + dy, state.save.streak || 0);
titlePlate(last ? (COMPLETE_TITLE || '四巧板全部完成') : '拼好了！',
C.DESIGN.w / 2, cy - W.cardH / 2, 0, 84, 40);
var subTxt = last ? (COMPLETE_SUB || '七巧板即将开启') : lv.name;
if (subTxt) text(subTxt, C.DESIGN.w / 2, W.nameY + dy, W.nameSize, COL.textSub, 'center');
var boxW = W.shapeBox, boxH = W.shapeBox, bx = C.DESIGN.w / 2, byc = W.shapeY + dy;
ctx.save();
shadow(16, 6, 'rgba(96,64,32,0.10)');
rr(bx - boxW / 2, byc - boxH / 2, boxW, boxH, 26);
ctx.fillStyle = 'rgba(255,255,255,0.94)'; ctx.fill();
noShadow(); ctx.restore();
ctx.lineWidth = 2;
ctx.strokeStyle = 'rgba(255,185,61,0.55)';
rr(bx - boxW / 2, byc - boxH / 2, boxW, boxH, 26);
ctx.stroke();
var pop = G.easeOutBack(Math.min(1, Math.max(0, (state.resT - 140) / 460)));
drawSolved(lv, bx, byc, W.shapeMax, 0.84 + 0.16 * pop,
state.result && state.result.pose);
for (var i = 0; i < 3; i++) {
var on = state.result && i < state.result.stars;
var shown = state.starShown > i;
var sc = 1;
if (shown) {
var st = Math.min(1, (state.resT - i * C.ANIM.starStep) / 160);
sc = 0.6 + 0.55 * G.easeOutBack(st);
if (st >= 1) sc = 1;
}
drawStar(C.DESIGN.w / 2 - W.starGap + i * W.starGap, W.starY + dy, W.starR, on && shown, on ? sc : 1);
}
var sec = Math.floor(state.result ? state.result.time : 0);
var mm = Math.floor(sec / 60), ss = sec % 60;
text('用时', C.DESIGN.w / 2 - 120, W.statLabelY + dy, 22, COL.textSub, 'center');
text((mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss,
C.DESIGN.w / 2 - 120, W.statValueY + dy, 30, COL.text, 'center', '600');
text('步数', C.DESIGN.w / 2 + 120, W.statLabelY + dy, 22, COL.textSub, 'center');
text(String(state.result ? state.result.steps : 0),
C.DESIGN.w / 2 + 120, W.statValueY + dy, 30, COL.text, 'center', '600');
var rw = W.rewardW, rh = W.rewardH, ry = W.rewardY + dy;
var res = state.result || { first: false, gain: 0, adUsed: false };
var mul = C.ECON.coinWinAdMul || 5;
var adLeft = adLvLeft();
var hasGain = (res.gain || 0) > 0;
var bigGain = hasGain ? (res.adUsed ? res.gain * mul : res.gain) : 0;
var cAt = W.rewardAnimAt == null ? 260 : W.rewardAnimAt;
var cDur = W.rewardAnimMs || 620;
var cProg = Math.min(1, Math.max(0, (state.resT - cAt) / cDur));
var mx = state.mulFx;
var mulMs = W.mulAnimMs || 520;
var mulP = mx ? Math.min(1, Math.max(0, mx.t / mulMs)) : 0;
var shownGain = mx
? Math.round(mx.from + (mx.to - mx.from) * G.easeOutCubic(mulP))
: Math.round(bigGain * G.easeOutCubic(cProg));
var numTxt = '+' + shownGain;
var coinS = 34, coinGap = 9, numSize = 27;
ctx.save();
ctx.font = font(numSize, '700', true);
var numW = meas(numTxt);
var chipTxt = '×' + mul, chipW = 0;
if (res.adUsed) {
ctx.font = font(19, '700', true);
chipW = meas(chipTxt) + 17;
}
ctx.restore();
var rowW2 = coinS + coinGap + numW + (res.adUsed ? coinGap + chipW : 0);
var pillW = Math.max(200, rowW2 + 90);
ctx.save();
rr(C.DESIGN.w / 2 - pillW / 2, ry - rh / 2, pillW, rh, rh / 2);
ctx.fillStyle = hasGain ? 'rgba(255,185,61,0.14)' : 'rgba(120,130,146,0.10)';
ctx.fill();
ctx.lineWidth = 1.5;
ctx.strokeStyle = hasGain ? 'rgba(255,159,28,0.55)' : 'rgba(120,130,146,0.20)';
ctx.stroke();
ctx.restore();
var rx0 = C.DESIGN.w / 2 - rowW2 / 2;
var coinPulse = mx ? (1.02 + 0.26 * Math.sin(Math.PI * mulP) * (1 - mulP * 0.35)) : 1.02;
drawIcon('coin', rx0 + coinS / 2, ry, hasGain ? COL.goldDeep : COL.textSub,
hasGain ? coinPulse : 0.88, hasGain ? undefined : 'off');
if (mx) drawCoinBurst(rx0 + coinS / 2, ry, Math.min(1, mx.t / (W.mulBurstMs || 700)));
text(numTxt, rx0 + coinS + coinGap, ry + 1, numSize,
hasGain ? COL.text : COL.textSub, 'left', '700');
if (res.adUsed) {
var chx = rx0 + coinS + coinGap + numW + coinGap + chipW / 2;
var cs = mx ? G.easeOutBack(Math.min(1, mulP * 1.6)) : 1;
if (cs < 0.55) cs = 0.55;
ctx.save();
ctx.translate(chx, ry);
ctx.scale(cs, cs);
rr(-chipW / 2, -14, chipW, 28, 14);
ctx.fillStyle = 'rgba(255,159,28,0.92)';
ctx.fill();
ctx.lineWidth = 1.4;
ctx.strokeStyle = 'rgba(196,108,10,0.55)';
ctx.stroke();
text(chipTxt, 0, 1, 19, '#FFF6E4', 'center', '700');
ctx.restore();
}
var showMul = hasGain && !res.adUsed;
var canAd = showMul && adLeft > 0;
var nextW = W.primaryW, nextX = C.DESIGN.w / 2, adX = 0;
if (showMul) {
var rowW = W.adMulW + W.btnGap + W.primaryW;
var rowX0 = C.DESIGN.w / 2 - rowW / 2;
adX = rowX0 + W.adMulW / 2;
nextX = rowX0 + W.adMulW + W.btnGap + W.primaryW / 2;
nextW = W.primaryW;
}
if (showMul) {
var bMul = { id: 'win_ad5', x: adX, y: W.primaryY + dy, w: W.adMulW, h: W.primaryH,
label: canAd ? (mul + '倍奖励') : '本关已看完',
variant: 'danger', size: canAd ? 24 : 20, disabled: !!state.adSim || !canAd,
icon: 'video', iconInline: true, iconScale: 1.05 };
if (canAd && !state.adSim) addHit(bMul.x, bMul.y, bMul.w, bMul.h, 'win_ad5');
drawButton(bMul);
}
var b1 = { id: last ? 'to_list' : 'next', x: nextX, y: W.primaryY + dy,
w: nextW, h: W.primaryH, label: last ? '返回' : '下一关', variant: 'primary', size: 30,
cost: last ? null : nextEnergyCost(state.levelIdx) };
addHit(b1.x, b1.y, b1.w, b1.h, b1.id);
drawButton(b1);
drawSideIcon('share_pattern', W.sideIconL, W.sideIconY + dy, 'share',
W.shareIconColor || '#C17A2E');
drawSideIcon('open_rank', W.sideIconR, W.sideIconY + dy, 'rank', '#D98A00');
var b4 = { id: 'replay', x: last ? C.DESIGN.w / 2 : C.DESIGN.w / 2 - 108,
y: W.row3Y + dy, w: 200, h: W.row3H, label: '重玩', variant: 'ghost', size: 22 };
addHit(b4.x, b4.y, b4.w, b4.h, 'replay');
drawButton(b4);
if (!last) {
var b5 = { id: 'to_list', x: C.DESIGN.w / 2 + 108, y: W.row3Y + dy,
w: 200, h: W.row3H, label: '返回', variant: 'ghost', size: 22 };
addHit(b5.x, b5.y, b5.w, b5.h, 'to_list');
drawButton(b5);
}
ctx.restore();
adLayer();
if (state.adSim || state.adWait) hits = [];
}
var RANK_COLORS = ['#FF8A5B', '#4FA8E0', '#63C88B', '#A87BE8', '#D96A9B', '#FFC53D', '#3FB8B0'];
function num(v) {
if (typeof v === 'number' && isFinite(v)) return v;
var n = parseInt(v, 10);
return isFinite(n) ? n : 0;
}
function myRankPair(tab) {
var st = myStats();
if (tab === 2) {
var wk = weekStats();
return { v: Math.max(wk.stars, state.rankMeta.weekStars || 0),
v2: wk.cleared, v3: st.streak };
}
return { v: st.stars, v2: st.cleared, v3: 0 };
}
function rankSubText(tab, item) {
if (tab === 2) return '本周 ' + (item.v2 || 0) + ' 关 · 连胜 ' + (item.v3 || 0);
return '通关 ' + (item.v2 || 0) + ' 关';
}
function rankData() {
var tab = state.rankTab, raw = [], i;
if (C.RANK.useMock) raw = (C.RANK.mock[tab] || []).slice();
else if (tab !== 1 && state.rankList && state.rankList.list) raw = state.rankList.list;
var list = [];
for (i = 0; i < raw.length; i++) {
var r = raw[i];
list.push({
n: r.n || r.nick || '玩家',
v: num(r.v !== undefined ? r.v : r.value),
v2: num(r.v2), v3: num(r.v3),
c: r.c || r.color || RANK_COLORS[i % RANK_COLORS.length],
a: r.a || r.avatar || '',
me: !!r.me
});
}
var rows = C.RANK.list.rows || 4;
var top = list;
var mine = null, rank = 0;
for (i = 0; i < list.length; i++) if (list[i].me) { mine = list[i]; rank = i + 1; }
var mc = (tab !== 1 && state.rankList) ? state.rankList.me : null;
if (!mine && tab === 1) {
var fv = myRankPair(1);
mine = { n: meNick(), v: fv.v, v2: fv.v2, v3: 0,
c: COL.gold, a: meAvatarUrl(), me: true };
rank = 0;
} else if (!mine) {
var pv = myRankPair(tab);
mine = {
n: (mc && mc.nick) || meNick(),
v: (mc && mc.v !== undefined) ? num(mc.v) : pv.v,
v2: (mc && mc.v2 !== undefined) ? num(mc.v2) : pv.v2,
v3: (mc && mc.v3 !== undefined) ? num(mc.v3) : pv.v3,
c: COL.gold, a: meAvatarUrl(), me: true
};
rank = (mc && mc.rank) || (list.length + 1);
}
var inTop = false;
for (i = 0; i < top.length; i++) if (top[i].me) inTop = true;
var need = 0;
if (!inTop && top.length >= rows) need = Math.max(1, top[rows - 1].v - mine.v + 1);
return { top: top, mine: mine, rank: rank, inTop: inTop,
empty: list.length === 0, need: need, rows: rows };
}
function rankRow(item, y, idx, highlight) {
var L = C.RANK.list, x0 = L.x, w = L.w, h = L.rowH, tab = state.rankTab;
var RW = L.row || {};
var rowBg = highlight ? COL.surfaceHi : COL.surface;
var rowInk = inkOnSurface(highlight, false);
var rowSub = inkOnSurface(false, true);
var valInk = highlight ? bestInk(rowBg, COL.card, [COL.accentText, COL.textOnSurfaceHi, rowInk]) : rowInk;
ctx.save();
rr(x0, y - h / 2, w, h, RW.radius || 16);
ctx.fillStyle = rowBg;
ctx.fill();
if (highlight) {
ctx.lineWidth = 2;
ctx.strokeStyle = hexA(COL.gold || '#FFB93D', 0.55);
ctx.stroke();
}
ctx.restore();
var rankCx = x0 + (RW.rankCx || 56), avaCx = x0 + (RW.avaCx || 150),
nameX = x0 + (RW.nameX || 196);
var rankSize = RW.rankSize || 30, nameSize = RW.nameSize || 26,
subSize = RW.subSize || 20, valSize = RW.valSize || 28;
if (idx < 3) {
var mi = env.images && env.images['ic_medal' + (idx + 1)];
if (mi) {
var mh = RW.medalH || 96, mw = mh * (mi.width / mi.height);
imgHQ();
ctx.drawImage(mi, rankCx - mw / 2, y - mh / 2, mw, mh);
} else {
text(String(idx + 1), rankCx, y + 1, rankSize, '#3A2A12', 'center', '700');
}
} else {
var rk = idx + 1;
text(String(rk > 99 ? '99+' : rk), rankCx, y + 1, rk > 99 ? 22 : rankSize,
highlight ? valInk : rowSub, 'center', '700');
}
drawAvatar(avaCx, y, RW.avaR || 34, item.n, item.a, item.c || COL.gold);
textFit(item.n, nameX, y + (RW.nameDy === undefined ? -18 : RW.nameDy), nameSize,
rowInk, 'left', highlight ? '700' : '500',
x0 + w - (RW.nameMax || 200) - nameX);
text(rankSubText(tab, item), nameX, y + (RW.subDy === undefined ? 20 : RW.subDy),
subSize, rowSub, 'left');
var vTxt = String(item.v), starR = RW.starR || 15;
var vRight = x0 + w - (RW.vRight || 24);
ctx.font = font(valSize, '700');
var vw = ctx.measureText ? ctx.measureText(vTxt).width : (vTxt.length * 17);
var vInk = starTierInk(item.v, tab);
drawStar(vRight - vw - starR * 2.2 - 8, y, starR, true, 1, false,
starTierKey(item.v, tab), COL.starOn);
text(vTxt, vRight, y + 1, valSize, vInk || valInk, 'right', '700');
}
function friendCardH() {
var F = C.RANK.friend || {}, M = C.RANK.mine || {};
if (!F.card || C.RANK.useMock) return 0;
var V = rankView();
var top = (M.y || 0) - (M.h || 0) / 2;
var gap = Math.max(0, Math.round(top - (V.y + V.h)));
return gap + (M.h | 0);
}
function friendBlit() {
var V = rankView(), PADF = (C.RANK.friend && C.RANK.friend.pad) || 0;
var dpr = view.dpr || 1, s = view.scale || 1;
var u = uiScale(), k = dpr * s * u;
var w = V.w + PADF, h = V.h + friendCardH();
var a = uiPoint(V.x - PADF, V.y), b = uiPoint(V.x - PADF + w, V.y + h);
return {
dx: Math.round((view.ox + a[0] * s) * dpr),
dy: Math.round((view.oy + a[1] * s) * dpr),
dw: Math.round((b[0] - a[0]) * s * dpr),
dh: Math.round((b[1] - a[1]) * s * dpr),
w: w * u, h: h * u, k: k
};
}
function renderFriendRank(d, ry) {
var L = C.RANK.list, V = rankView(), img = null;
var waited = state.friendT ? (Date.now() - state.friendT) : 0;
if (friendOn() && state.friendT && waited > 80) {
try { img = env.friend.image(); } catch (e) { img = null; }
}
if (img) {
var box = friendBlit();
var iw = img.width | 0, ih = img.height | 0;
ctx.save();
ctx.setTransform(1, 0, 0, 1, 0, 0);
if (iw > 0 && ih > 0 && Math.abs(iw - box.dw) <= 1 && Math.abs(ih - box.dh) <= 1) {
try { ctx.imageSmoothingEnabled = false; } catch (e1) {}
try { ctx.drawImage(img, box.dx, box.dy, iw, ih); } catch (e2) {}
} else {
try { ctx.imageSmoothingEnabled = true; } catch (e3) {}
try { ctx.imageSmoothingQuality = 'high'; } catch (e4) {}
try { ctx.drawImage(img, box.dx, box.dy, box.dw, box.dh); } catch (e5) {}
}
ctx.restore();
return;
}
if (friendOn()) {
return;
}
if (C.RANK.useMock) {
for (var i = 0; i < d.top.length; i++) {
rankRow(d.top[i], ry + i * L.step, i, !!d.top[i].me);
}
return;
}
text('好友榜要在微信小游戏里看', C.DESIGN.w / 2, ry + 100, 26, COL.text, 'center', '600');
text('浏览器预览拿不到微信好友关系链', C.DESIGN.w / 2, ry + 144, 19, COL.textSub, 'center');
text('真机上会自动读取已授权好友的通关星数', C.DESIGN.w / 2, ry + 176, 19, COL.textSub, 'center');
}
function rankCountdown(nextAt) {
if (!nextAt) return '';
var left = nextAt - Date.now();
if (left <= 0) return '即将重置';
var min = Math.floor(left / 60000);
if (min < 1) return '即将重置';
var dd = Math.floor(min / 1440), hh = Math.floor((min % 1440) / 60), mm = min % 60;
if (dd >= 1) return '距重置 ' + dd + '天 ' + hh + '小时';
if (hh >= 1) return '距重置 ' + hh + '小时 ' + mm + '分';
var ss = Math.floor(left / 1000) % 60;
return '距重置 ' + mm + '分 ' + ss + '秒';
}
function renderMyRankCard(d) {
var M = C.RANK.mine, x0 = M.x, w = M.w, h = M.h, cy = M.y, tab = state.rankTab;
var MR = M.row || {};
var bg = COL.surfaceHi;
var ink = inkOnSurface(true, false);
var sub = inkOnSurface(true, true);
var valInk = bestInk(bg, COL.card, [COL.accentText, ink]);
rr(x0, cy - h / 2, w, h, MR.radius || 20);
ctx.fillStyle = bg; ctx.fill();
ctx.lineWidth = 1.5; ctx.strokeStyle = hexA(COL.gold || '#FFB93D', MR.borderA == null ? 0.35 : MR.borderA); ctx.stroke();
var rk = d.rank || 0;
var medal = (rk >= 1 && rk <= 3) ? (env.images && env.images['ic_medal' + rk]) : null;
var bCx = x0 + (MR.badgeCx == null ? 44 : MR.badgeCx);
var bCy = cy + (MR.badgeDy == null ? -20 : MR.badgeDy);
if (medal) {
var mratio = medal.width / medal.height;
var maxW = MR.medalMax || 64, maxH = MR.medalH || 58;
var mw = Math.min(maxH * mratio, maxW), mh = mw / mratio;
imgHQ();
ctx.drawImage(medal, bCx - mw / 2, bCy - mh / 2, mw, mh);
} else {
ctx.beginPath(); ctx.arc(bCx, bCy, MR.badgeR || 24, 0, Math.PI * 2);
ctx.fillStyle = COL.gold; ctx.fill();
var badge = rk > 99 ? '99+' : (rk ? String(rk) : (tab === 1 ? '我' : '—'));
text(badge, bCx, bCy + 1, rk > 99 ? 16 : (MR.badgeSize || 22), COL.btnText, 'center', '700');
}
drawAvatar(x0 + (MR.avaCx == null ? 112 : MR.avaCx), bCy, MR.avaR || 30,
d.mine.n, d.mine.a, COL.gold);
var nX = x0 + (MR.nameX == null ? 156 : MR.nameX);
textFit(d.mine.n, nX, bCy, MR.nameSize || 24, ink, 'left', '700',
w - (MR.nameX == null ? 156 : MR.nameX) - (MR.namePadR || 180));
var val = tab === 2 ? ('连胜 ' + (d.mine.v3 || 0)) : ((d.mine.v2 || 0) + ' 关');
var vTxt = d.mine.v + ' · ' + val, vRight = x0 + w - (MR.valRight || 24);
var starR = MR.starR || 14, vSize = MR.valSize || 22;
ctx.font = font(vSize, '700');
var vw = ctx.measureText ? ctx.measureText(vTxt).width : vTxt.length * 13;
var mInk = starTierInk(d.mine.v, tab);
drawStar(vRight - vw - starR * 2.2 - 6, bCy + 1, starR, true, 1, false,
starTierKey(d.mine.v, tab), COL.starOn);
text(vTxt, vRight, bCy + 1, vSize, mInk || valInk, 'right', '700');
text(rankCardHint(d, tab), x0 + (MR.hintX == null ? 24 : MR.hintX),
cy + (MR.hintDy == null ? 30 : MR.hintDy), MR.hintSize || 18, sub, 'left');
if (tab !== 1 && !state.me.auth && profileCanAuth() && C.PLAYER.rankAuthHint) {
var ah = C.PLAYER.rankAuthBtn || {}, aw = ah.w || 250, abh = ah.h || 56;
var ax = x0 + w - (MR.valRight || 24) - aw, ay = cy + (MR.hintDy == null ? 30 : MR.hintDy);
text(C.PLAYER.rankAuthHint, ax + aw, ay, MR.hintSize || 18, COL.gold, 'right', '700');
ctx.save();
ctx.fillStyle = hexA(COL.gold || '#FFB93D', 0.55);
ctx.fillRect(ax + aw - 190, ay + 13, 190, 1.5);
ctx.restore();
addHit(ax + aw - abh, ay - abh / 2, abh + 20, abh, 'rank_auth');
}
}
function rankCardHint(d, tab) {
var rows = (C.RANK.list && C.RANK.list.rows) || 4;
if (tab === 1 && !C.RANK.useMock) {
if (!friendOn()) return '邀请微信好友一起拼 · 真机上才能读关系链';
return (C.RANK.friend && C.RANK.friend.cardHint) ||
'好友榜 · 按总星数排 · 通关的好友才会出现';
}
if (tab === 2) {
if (d.empty) return '本周通关即可上榜 · 按星数累计 · 周一 00:00 重置';
if (d.inTop && d.rank) return '已在榜上 · 第 ' + d.rank + ' 名 · 周一 00:00 重置';
if (d.need) return '再得 ' + d.need + ' 星进入前 ' + rows + ' · 周一 00:00 重置';
return '本周已得 ' + (d.mine.v || 0) + ' 星 · 周一 00:00 重置';
}
if (d.empty) return '通关一关即可上榜';
if (d.inTop) return '已在榜上 · 第 ' + d.rank + ' 名';
if (d.need) return '再得 ' + d.need + ' 星进入前 ' + rows;
return '我的名次 · 第 ' + d.rank + ' 名';
}
function rankView() {
var L = C.RANK.list, V = C.RANK.view || {};
var y0 = (V.top != null) ? V.top : (L.top - L.rowH / 2);
var y1 = (V.bottom != null) ? V.bottom : (L.top + L.step * (L.rows - 1) + L.rowH / 2);
return { x: L.x, y: y0, w: L.w, h: Math.max(80, y1 - y0 - (V.pad || 0)) };
}
function rankMaxScroll(n) {
var L = C.RANK.list, V = rankView();
if (!(n > 0)) return 0;
var content = (n - 1) * L.step + L.rowH;
return Math.max(0, content - V.h);
}
function setRankScroll(v, silent) {
var m = state.rankScrollMax || 0;
var nv = Math.max(0, Math.min(m, v));
if (Math.abs(nv - state.rankScroll) < 0.5) return false;
state.rankScroll = nv;
state.dirty = true;
if (state.rankTab === 1 && !silent && env.friend && env.friend.scroll) {
try { env.friend.scroll(nv); } catch (e) {}
}
return true;
}
function rankLoadingBar(x, tabsY, w) {
var y = tabsY + 34, h = 4, ph = 0;
try {
ph = ((Date.now() - (state.rankWaitFrom || Date.now())) % 1100) / 1100;
} catch (e) { ph = 0; }
ctx.save();
rr(x, y, w, h, h / 2);
ctx.fillStyle = hexA(COL.text || '#2C3A4B', 0.08);
ctx.fill();
ctx.save();
rr(x, y, w, h, h / 2);
ctx.clip();
var bw = Math.max(48, w * 0.30), bx = x + (w + bw) * ph - bw;
rr(bx, y, bw, h, h / 2);
ctx.fillStyle = hexA(COL.gold || '#FFB93D', 0.80);
ctx.fill();
ctx.restore();
ctx.restore();
}
function rankScrollBar() {
if (!(state.rankScrollMax > 0)) return;
var V = rankView(), B = C.RANK.bar || { x: 6, w: 6, pad: 4 };
var tx = V.x + V.w - B.w - B.x, ty = V.y + B.pad, th = V.h - B.pad * 2;
var n = state.rankScrollMax + V.h;
var bh = Math.max(36, th * (V.h / n));
var by = ty + (th - bh) * (state.rankScrollMax ? state.rankScroll / state.rankScrollMax : 0);
ctx.save();
rr(tx, ty, B.w, th, B.w / 2);
ctx.fillStyle = hexA(COL.text || '#2C3A4B', 0.10);
ctx.fill();
rr(tx, by, B.w, bh, B.w / 2);
ctx.fillStyle = hexA(COL.text || '#2C3A4B', 0.34);
ctx.fill();
ctx.restore();
}
function renderRank() {
var R = C.RANK;
var W = R.card.w, H = R.card.h, cy = R.card.cy;
ctx.fillStyle = COL.mask;
ctx.fillRect(viewX0(), 0, viewW(), DH());
var dy = 0;
drawCard(C.DESIGN.w / 2, cy + dy, W, H, 34);
titlePlate('排行榜', C.DESIGN.w / 2, cy - H / 2 + dy, 236, 84, 40);
var tw = 176, gap = 10, tx0 = C.DESIGN.w / 2 - (tw * 3 + gap * 2) / 2;
for (var i = 0; i < 3; i++) {
var tx = tx0 + i * (tw + gap) + tw / 2, ty = R.tabsY + dy;
var tabOn = state.rankTab === i;
var tabBg = tabOn ? COL.gold : COL.chipOff;
rr(tx - tw / 2, ty - 27, tw, 54, 27);
ctx.fillStyle = tabBg;
ctx.fill();
var tabInk = tabOn
? bestInk(tabBg, COL.card, [COL.btnText, '#2A1D00', COL.inkOnLight || '#202A36'])
: bestInk(tabBg, COL.card, [COL.textOnChip, COL.textSub, COL.inkOnLight || '#202A36']);
text(R.tabs[i], tx, ty + 1, 24, tabInk, 'center', '700');
addHit(tx, ty, tw + 12, 80, 'rank_t' + i);
}
if (state.rankLoading && state.rankTab !== 1) rankLoadingBar(tx0, R.tabsY + dy, tw * 3 + gap * 2);
var L = R.list;
var d = rankData();
var rn = (state.rankTab === 1) ? 0 : d.top.length;
state.rankScrollMax = rankMaxScroll(rn);
if (state.rankScroll > state.rankScrollMax) setRankScroll(state.rankScrollMax, true);
var ry = L.top + dy - 42, step = L.step;
var V0 = rankView();
if (state.rankTab === 1) {
renderFriendRank(d, ry);
} else if (state.rankLoading && !d.top.length) {
} else if (state.rankErr && !d.top.length) {
text('榜单加载失败', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
text(state.rankErr, C.DESIGN.w / 2, ry + 140, 19, COL.textSub, 'center');
var bR = { id: 'rank_retry', x: C.DESIGN.w / 2, y: ry + 224, w: 260, h: 76,
label: '重新加载', variant: 'primary', size: 26 };
addHit(bR.x, bR.y, bR.w, bR.h, 'rank_retry');
drawButton(bR);
} else if (!cloudOn() && !C.RANK.useMock && !state.rankList) {
text('未开启云同步', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
text('当前进度只保存在这台手机上', C.DESIGN.w / 2, ry + 148, 19, COL.textSub, 'center');
} else if (d.empty && state.rankNote) {
text('本周榜查询失败', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
text(state.rankNote, C.DESIGN.w / 2, ry + 140, 18, COL.textSub, 'center');
} else if (d.empty && state.rankTab === 2) {
var wk = weekStats(), wkSrv = state.rankMeta.weekStars || 0;
text('本周还没有人上榜', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
text('你本周 ' + wk.stars + ' 星 · 拼完一关就会上榜',
C.DESIGN.w / 2, ry + 140, 19, COL.textSub, 'center');
text(wk.stars > 0 && !wkSrv
? '云端还没收到（本地 ' + wk.stars + ' / 云端 0）· 正在补推一次'
: '每周一 00:00 清零重排',
C.DESIGN.w / 2, ry + 172, 18, COL.textSub, 'center');
} else if (d.empty) {
text('还没有人上榜', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
text('拼完一关就会出现在这里', C.DESIGN.w / 2, ry + 140, 19, COL.textSub, 'center');
} else {
ctx.save();
ctx.beginPath();
ctx.rect(V0.x, V0.y, V0.w, V0.h);
ctx.clip();
var j0 = Math.floor((state.rankScroll + (V0.y - ry) - L.rowH / 2) / step) + 1;
if (!(j0 > 0)) j0 = 0;
var j1 = Math.ceil((state.rankScroll + (V0.y + V0.h - ry) + L.rowH / 2) / step) - 1;
if (j1 > d.top.length - 1) j1 = d.top.length - 1;
for (var j = j0; j <= j1; j++) {
rankRow(d.top[j], ry + j * step - state.rankScroll, j, !!d.top[j].me);
}
ctx.restore();
}
if (state.rankScroll > 0) {
ctx.save();
ctx.fillStyle = hexA(COL.text || '#4A3220', 0.30);
ctx.fillRect(V0.x, V0.y, V0.w, 1.5);
ctx.restore();
}
if (state.rankScroll < state.rankScrollMax) {
ctx.save();
ctx.fillStyle = hexA(COL.text || '#4A3220', 0.30);
ctx.fillRect(V0.x, V0.y + V0.h - 1.5, V0.w, 1.5);
ctx.restore();
}
if (state.rankTab !== 1) rankScrollBar();
if (!(state.rankTab === 1 && friendOn() && state.friendT && friendCardH() > 0)) {
renderMyRankCard(d);
}
sheetClose(C.RANK.close.y, 'close_rank');
ctx.restore();
}
function openRank(from) {
state.rankBack = from || null;
state.overlay = 'rank';
state.rankT = 0;
state.rankScroll = 0;
state.rankScrollMax = 0;
publishFriend();
state.rankTickAt = Date.now();
state.rankPaintSig = '';
selectRankTab(state.rankTab, true);
}
function sharePattern() {
var lv = LEVELS[state.levelIdx];
var name = lv.name || ('第 ' + (state.levelIdx + 1) + ' 关');
var stars = state.result ? state.result.stars : 0;
var starTxt = stars ? ' ' + new Array(stars + 1).join('★') : '';
var title = '「' + name + '」' + starTxt + (starTxt ? '，' : '') + '点开就拼';
if (env.share) {
try {
env.share({
title: title, text: title, capture: true,
kind: 'work',
shareBg: env.images && env.images.share_work,
shareLayout: C.SHARE_IMG && C.SHARE_IMG.workLayout,
shareStats: {
time: Math.max(0, Math.round((state.result && state.result.time) || 0)),
stars: Math.max(0, stars | 0)
},
query: 'lv=' + (state.levelIdx + 1) + '&s=' + state.setKey
});
} catch (err) { }
}
}
function sharePuzzlePolys() {
var lv = LEVELS[state.levelIdx] || { solution: [] };
var polys = [], i, p;
var src = boardPieces();
for (i = 0; i < src.length; i++) {
p = src[i];
if (!DS.pieces[p.id]) continue;
polys.push({ id: p.id, pts: piecePoly(p) });
}
if (polys.length < 3) {
polys = [];
for (i = 0; i < (lv.solution || []).length; i++) {
var st = lv.solution[i];
if (!DS.pieces[st.id]) continue;
polys.push({ id: st.id, pts: G.toWorld(LOCAL[st.id], st) });
}
}
return polys;
}
function drawSharePuzzleAt(g, cx, cy, availW, availH, lineW) {
var polys = sharePuzzlePolys(), i, j;
if (!polys.length || !g) return false;
var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
for (i = 0; i < polys.length; i++) {
for (j = 0; j < polys[i].pts.length; j++) {
var v = polys[i].pts[j];
if (v[0] < x0) x0 = v[0];
if (v[0] > x1) x1 = v[0];
if (v[1] < y0) y0 = v[1];
if (v[1] > y1) y1 = v[1];
}
}
var spanW = Math.max(1, x1 - x0), spanH = Math.max(1, y1 - y0);
var sc = Math.min(Math.max(1, availW) / spanW, Math.max(1, availH) / spanH);
var ox = cx - ((x0 + x1) / 2) * sc;
var oy = cy - ((y0 + y1) / 2) * sc;
for (i = 0; i < polys.length; i++) {
var q = polys[i], col = DS.pieces[q.id].color || '#C9A227';
g.beginPath();
for (j = 0; j < q.pts.length; j++) {
var px = ox + q.pts[j][0] * sc, py = oy + q.pts[j][1] * sc;
if (j === 0) g.moveTo(px, py); else g.lineTo(px, py);
}
g.closePath();
g.fillStyle = col;
g.fill();
g.lineWidth = Math.max(0.5, lineW || 2);
g.strokeStyle = col;
g.stroke();
}
return true;
}
function paintSharePuzzle(g, cx, cy, availW, availH, lineW) {
return drawSharePuzzleAt(g, cx, cy, availW, availH, lineW);
}
function paintShareFooter(g, footer, stats, k) {
if (!g || !footer || !footer.clear || !footer.line1) return false;
k = k || 1;
try {
g.fillStyle = '#FFFFFF';
g.fillRect(footer.clear.x * k, footer.clear.y * k,
footer.clear.w * k, footer.clear.h * k);
var sec = Math.max(0, Math.round((stats && stats.time) || 0));
var stars = Math.max(0, (stats && stats.stars) | 0);
var text = '用时 ' + sec + ' 秒  ·  获得 ' + stars + ' 星';
var line = footer.line1;
g.fillStyle = line.color || '#A6764A';
g.font = 'bold ' + Math.round((line.size || 17) * k) + 'px sans-serif';
g.textAlign = 'center';
g.textBaseline = 'middle';
g.fillText(text, (line.cx || 250) * k, (line.y || 313) * k);
return true;
} catch (e) { return false; }
}
function paintShareCard(g, W, H) {
W = Math.max(200, Math.round(W || 500));
H = Math.max(160, Math.round(H || 400));
var lv = LEVELS[state.levelIdx] || { solution: [] };
var stars = (state.result && state.result.stars) || 0;
var name = lv.name || ('第 ' + (state.levelIdx + 1) + ' 关');
var k = W / 500;
function box(x, y, w, h, r) {
r = Math.min(r, w / 2, h / 2);
g.beginPath();
g.moveTo(x + r, y);
g.lineTo(x + w - r, y); g.arcTo(x + w, y, x + w, y + r, r);
g.lineTo(x + w, y + h - r); g.arcTo(x + w, y + h, x + w - r, y + h, r);
g.lineTo(x + r, y + h); g.arcTo(x, y + h, x, y + h - r, r);
g.lineTo(x, y + r); g.arcTo(x, y, x + r, y, r);
g.closePath();
}
function txt(str, x, y, size, color, align, weight) {
g.font = font(Math.round(size * k), weight || '400');
g.fillStyle = color;
g.textAlign = align || 'center';
g.textBaseline = 'middle';
g.fillText(str, x * k, y * k);
}
function txtTrack(str, cx, y, size, color, track, weight) {
g.font = font(Math.round(size * k), weight || '400');
var tr = track * k, wsum = 0, i, ws = [];
for (i = 0; i < str.length; i++) { ws.push(g.measureText(str.charAt(i)).width); wsum += ws[i]; }
wsum += tr * (str.length - 1);
var x = cx * k - wsum / 2;
g.fillStyle = color;
g.textAlign = 'left';
g.textBaseline = 'middle';
for (i = 0; i < str.length; i++) { g.fillText(str.charAt(i), x, y * k); x += ws[i] + tr; }
}
var bg = g.createLinearGradient(0, 0, 0, H);
bg.addColorStop(0, '#FFF9ED');
bg.addColorStop(1, '#F5E1C0');
g.fillStyle = bg;
g.fillRect(0, 0, W, H);
g.lineWidth = 2 * k;
g.strokeStyle = 'rgba(198,150,86,0.38)';
box(10 * k, 10 * k, 480 * k, 380 * k, 16 * k); g.stroke();
txt('方寸巧拼', 44, 45, 24, '#8A5A2B', 'left', '700');
txt((DS.name || '七巧板') + ' · 第 ' + (state.levelIdx + 1) + ' 关', 456, 45, 17,
'rgba(138,90,43,0.68)', 'right');
g.save();
g.shadowColor = 'rgba(150,110,60,0.22)';
g.shadowBlur = 18 * k;
g.shadowOffsetY = 5 * k;
g.fillStyle = 'rgba(255,255,255,0.96)';
box(40 * k, 72 * k, 420 * k, 218 * k, 22 * k); g.fill();
g.restore();
g.lineWidth = 1.6 * k;
g.strokeStyle = 'rgba(214,178,124,0.55)';
box(40 * k, 72 * k, 420 * k, 218 * k, 22 * k); g.stroke();
drawSharePuzzleAt(g, 250 * k, 181 * k, (420 - 24) * k, (218 - 24) * k, 2.4 * k);
var size = 30, starTxt = stars ? (new Array(stars + 1).join('★')) : '';
g.font = font(Math.round(size * k), '700');
var nameW = g.measureText ? g.measureText(name).width : 60 * k;
g.font = font(Math.round((size - 4) * k), '400');
var starW = starTxt ? (g.measureText ? g.measureText(starTxt).width : 40 * k) : 0;
var gap = starTxt ? 10 * k : 0;
var totalW = nameW + gap + starW;
var nx = 250 * k - totalW / 2;
g.textAlign = 'left';
g.textBaseline = 'middle';
g.font = font(Math.round(size * k), '700');
g.fillStyle = '#6B4423';
g.fillText(name, nx, 322 * k);
if (starTxt) {
g.font = font(Math.round((size - 4) * k), '400');
g.fillStyle = '#F0A22E';
g.fillText(starTxt, nx + nameW + gap, 322 * k + 1 * k);
}
txtTrack('点开就拼这一关', 250, 367, 19, 'rgba(138,90,43,0.80)', 6, '500');
return true;
}
function renderSettings() {
var P = C.PLAYER;
hideProfileButton();
var CH = 700, cxs = C.DESIGN.w / 2;
var cy = sheetBg(588, CH);
titlePlate('设置', cxs, cy - CH / 2, 214, 84, 40);
var cw = P.card.w, ch = 160, ccy = cy - 166;
rr(cxs - cw / 2, ccy - ch / 2, cw, ch, 24);
ctx.fillStyle = COL.surface; ctx.fill();
var ax = cxs - cw / 2 + 34 + P.card.avatarR;
drawAvatar(ax, ccy, P.card.avatarR, meNick(), meAvatarUrl(), COL.gold);
var nx = ax + P.card.avatarR + P.card.gap;
textFit(meNick(), nx, ccy + 1, 32, inkOnSurface(false, false), 'left', '700',
cxs + cw / 2 - 24 - nx);
var rows = [
{ label: '音效', id: 'toggle_sfx', on: state.settingsFx },
{ label: '音乐', id: 'toggle_bgm', on: state.settingsBgm },
{ label: '震动', id: 'toggle_haptics', on: state.settingsHaptics }
];
for (var i = 0; i < rows.length; i++) {
var y = cy - 16 + i * 110;
text(rows[i].label, 190, y, 32, COL.text, 'left');
var sw = 108, sh = 56, sx = 480;
rr(sx, y - sh / 2, sw, sh, sh / 2);
ctx.fillStyle = rows[i].on ? COL.progressA : COL.lineDeep;
ctx.fill();
ctx.beginPath();
ctx.arc(rows[i].on ? sx + sw - sh / 2 : sx + sh / 2, y, sh / 2 - 5, 0, Math.PI * 2);
ctx.fillStyle = '#FFFFFF'; ctx.fill();
addHit(sx + sw / 2, y, sw + 40, 88, rows[i].id);
}
sheetClose(cy + CH / 2 - 56, 'close_settings');
}
var AUTH_RETRY_MS = (C.PLAYER && C.PLAYER.authRetryMs) || 4 * 3600 * 1000;
function wantAuthPrompt(force) {
if (!profileCanAuth() || state.me.auth) return false;
if (state.authShown && !force) return false;
var skipAt = state.save.authSkipAt || 0;
return !(skipAt && (Date.now() - skipAt) < AUTH_RETRY_MS);
}
function askAuthOnHome() {
if (!wantAuthPrompt()) return;
state.authShown = true;
state.overlay = 'auth';
}
function closeAuthPrompt(skipDays) {
if (skipDays) { state.save.authSkipAt = Date.now(); persist(); }
if (state.overlay === 'auth') {
state.overlay = state.authBackToRank ? 'rank' : null;
state.authBackToRank = false;
}
hideProfileButton();
}
function renderAuth() {
var cxs = C.DESIGN.w / 2, CH = 500, cy = sheetBg(600, CH);
titlePlate('微信登录', cxs, cy - CH / 2, 220, 84, 40);
drawAvatar(cxs, cy - 142, 54, meNick(), meAvatarUrl(), COL.gold);
textFit(meNick(), cxs, cy - 54, 30, COL.text, 'center', '700', 420);
text('用微信头像昵称，和朋友一起上榜', cxs, cy - 14, 22, COL.textSub, 'center');
var P0 = C.PLAYER, bx = cxs, by = cy + 60;
var bw = P0.authBtn.w || 420, bh = P0.authBtn.h || 96;
drawButton({ id: 'auth_ok', x: bx, y: by, w: bw, h: bh,
label: C.PLAYER.authLabel, variant: 'secondary', size: 26 });
addHit(bx, by, bw, bh, 'auth_ok');
state.authBtnRect = { x: bx, y: by, w: bw, h: bh };
syncProfileButton();
text('以后再说', cxs, cy + 158, 26, COL.textSub, 'center', '600');
addHit(cxs, cy + 158, 220, 72, 'auth_skip');
}
function sheetBg(w, h) {
ctx.fillStyle = COL.mask;
ctx.fillRect(viewX0(), 0, viewW(), DH());
var cy = DH() / 2;
drawCard(C.DESIGN.w / 2, cy, w, h, 32);
return cy;
}
function titlePlate(txt, cx, cy, w, h, size) {
ctx.save();
ctx.font = font(size || 40, '700', true);
var need = (ctx.measureText ? meas(txt) : 0) + 96;
ctx.restore();
woodPlaque(cx, cy, Math.max(w || 0, need), h || 84);
textOutlined(txt, cx, cy + 1, size || 40, COL.cream, 'rgba(58,34,14,0.55)', 5, 'center', '700');
}
function sheetTitle(txt, cy, cardH) {
titlePlate(txt, C.DESIGN.w / 2, cy - cardH / 2, 220, 88, 40);
}
function sheetClose(vy, id) {
var cx = C.DESIGN.w / 2;
ctx.save();
ctx.beginPath(); ctx.arc(cx, vy, 40, 0, Math.PI * 2);
ctx.fillStyle = COL.rim; ctx.fill();
ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(201,168,118,0.75)'; ctx.stroke();
ctx.beginPath(); ctx.arc(cx, vy, 33, 0, Math.PI * 2);
ctx.fillStyle = grad('close|' + Math.round(vy), function () {
var g = ctx.createLinearGradient(0, vy - 33, 0, vy + 33);
g.addColorStop(0, '#E4705A'); g.addColorStop(1, '#C3402B');
return g;
});
ctx.fill();
ctx.lineWidth = 2.5; ctx.strokeStyle = '#8C2A1B'; ctx.stroke();
ctx.restore();
drawIcon('close', cx, vy, '#FFF6E4', 1.15);
addHit(cx, vy, 100, 100, id || 'close_sheet');
}
function adLayer() {
if (!state.adSim) return;
var p = Math.min(1, state.adSim.t / C.ECON.adSimMs);
ctx.fillStyle = 'rgba(20,24,36,0.55)';
ctx.fillRect(viewX0(), 0, viewW(), DH());
var cy = DH() / 2;
drawCard(C.DESIGN.w / 2, cy, 460, 240, 26);
text('广告播放中…', C.DESIGN.w / 2, cy - 46, 32, COL.text, 'center', '600');
ctx.save();
rr(C.DESIGN.w / 2 - 170, cy + 10, 340, 20, 10);
ctx.fillStyle = COL.track; ctx.fill();
rr(C.DESIGN.w / 2 - 170, cy + 10, 340 * p, 20, 10);
ctx.fillStyle = COL.gold; ctx.fill();
ctx.restore();
text(Math.round(p * 100) + '%', C.DESIGN.w / 2, cy + 70, 26, COL.textSub, 'center');
hits = [];
}
function renderQHint() {
var lv = LEVELS[state.levelIdx];
var q = state.qhint || {};
var fres = state.fres;
var CW = 600, CH = 880;
var cx = (C.DESIGN.w - CW) / 2, cy = Math.max(0, DH() / 2 - CH / 2);
ctx.save();
ctx.fillStyle = 'rgba(44,32,22,0.66)';
ctx.fillRect(viewX0(), 0, viewW(), DH());
ctx.restore();
ctx.save();
shadow(30, 12, 'rgba(0,0,0,0.34)');
rr(cx, cy, CW, CH, 40);
ctx.fillStyle = COL.card || '#FFFFFF';
ctx.fill();
noShadow();
ctx.restore();
var head = '第 ' + (state.levelIdx + 1) + ' 关' + (lv.name ? ' · ' + lv.name : '');
text(head, C.DESIGN.w / 2, cy + 56, 30, inkOnCard(true), 'center', '600');
var pinN = pinnedIds().length;
var sub = q.id ? '这块板要盖住图案的这里'
: (pinN ? '题目原大一览 · 已标出查过的 ' + pinN + ' 块' : '题目原大一览');
if (q.id && fres) {
if (fres.code === 'ROTATED') sub = '整幅方向转了 ' + fres.rot + '° · 校正后这块在这';
else if (fres.code === 'MIRRORED') sub = '整幅是反的 · 这块翻回来应该在这';
else if (fres.code === 'MIRRORED_ROT') sub = '整幅转了又翻面了 · 这块在这';
else if (fres.code === 'SPREAD' && fres.isolated && fres.isolated.length) {
sub = '有 ' + fres.isolated.length + ' 块还没拼进来 · 这块在图案的这里';
} else if (fres.code === 'OVERLAP') sub = '有两块压在一起了 · 这块在这';
}
text(sub, C.DESIGN.w / 2, cy + 98, 19, COL.textSub, 'center');
var ps = lv.solution.map(function (st) { return G.toWorld(LOCAL[st.id], st); });
if (ps.length) {
var b = G.bbox(ps), bw = b[2] - b[0], bh = b[3] - b[1];
var boxW = 470, boxH = 420;
var ccx = C.DESIGN.w / 2, ccy = cy + 330;
var sc = Math.min(boxW / bw, boxH / bh);
var mcx = (b[0] + b[2]) / 2, mcy = (b[1] + b[3]) / 2;
paintQuestion(lv, ps, ccx, ccy, sc, mcx, mcy, {
base: '#E6EDF7', strokeW: 3.5, highlight: q.id, pulse: true
});
}
var BW = 300, BH = 76;
var bx = (C.DESIGN.w - BW) / 2, byy = cy + CH - 152;
ctx.save();
shadow(8, 5, 'rgba(224,138,0,0.28)');
rr(bx, byy, BW, BH, BH / 2);
var bg = ctx.createLinearGradient(0, byy, 0, byy + BH);
bg.addColorStop(0, '#FFCB5C');
bg.addColorStop(1, '#FFB93D');
ctx.fillStyle = bg;
ctx.fill();
noShadow();
ctx.restore();
text('知道了', C.DESIGN.w / 2, byy + BH / 2, 28, '#7A4A00', 'center', '700');
addHit(C.DESIGN.w / 2, byy + BH / 2, BW, BH, 'qhint_ok');
}
function renderHint() {
var H = C.HINT, s = state.save;
var busy = !!state.adSim || !!state.adWait;
var items = s.hintItems || 0;
var hasItem = items > 0 && !busy;
var ch = hasItem ? 720 : 616;
var cy = sheetBg(640, ch);
sheetTitle('提示', cy, ch);
var top = cy - ch / 2;
var y = top + 330;
text('帮你看下一步', C.DESIGN.w / 2, top + 168, 38, COL.text, 'center', '700');
text('用后会直接在题板上标出下一块的位置，照着摆就行', C.DESIGN.w / 2, top + 224, 24, COL.textSub, 'center');
if (hasItem) {
var bItem = { id: 'hint_item', x: C.DESIGN.w / 2, y: y, w: 480, h: 92,
label: '用' + H.itemName + ' · 剩 ' + items, variant: 'primary', size: 28 };
addHit(bItem.x, bItem.y, bItem.w, bItem.h, 'hint_item');
drawButton(bItem);
y += 104;
}
var canCoin = (s.coin || 0) >= H.coinCost && !busy;
var bCoin = { id: 'hint_coin', x: C.DESIGN.w / 2, y: y, w: 480, h: 92,
label: (s.coin || 0) >= H.coinCost ? (H.coinCost + ' · 买 1 次') : ('巧币不足 ' + (s.coin || 0) + '/' + H.coinCost),
variant: (!hasItem && canCoin) ? 'primary' : 'secondary', size: 28, disabled: !canCoin,
icon: 'coin', iconInline: true, iconScale: 1.06 };
if (canCoin) addHit(bCoin.x, bCoin.y, bCoin.w, bCoin.h, 'hint_coin');
drawButton(bCoin);
y += 104;
var adLvOk = hintAdLeft() > 0;
var bAd = { id: 'hint_ad', x: C.DESIGN.w / 2, y: y, w: 480, h: 92,
label: adLvOk ? '免费一次' : '本关免费机会已用完',
variant: 'danger', size: adLvOk ? 28 : 24, icon: 'video', iconInline: true, iconScale: 1.05,
disabled: busy || !adLvOk };
if (!busy && adLvOk) addHit(bAd.x, bAd.y, bAd.w, bAd.h, 'hint_ad');
drawButton(bAd);
if (adLvOk) {
text('每关只能看 1 次视频换提示', C.DESIGN.w / 2, y + 74, 20, COL.textSub, 'center');
sheetClose(y + 130, 'close_hint');
} else {
sheetClose(y + 104, 'close_hint');
}
adLayer();
}
function renderFail() {
var t = state.failT || 0, A = C.FAIL_ANIM || {};
var flashMs = A.flashMs || 360, enterMs = A.enterMs || 440;
var heartMs = A.heartMs || 700, bannerMs = A.bannerMs || 1700;
var cardDelay = A.cardDelay || 460, shardMs = A.shardMs || 900;
var anim = !state.reduceMotion;
var enter = anim ? Math.max(0, Math.min(1, (t - cardDelay) / enterMs)) : 1;
var e = G.easeOutCubic(enter);
var cardOn = !anim || enter > 0;
var hitOK = !anim || enter >= 1;
var contentA = anim ? Math.max(0, Math.min(1, (enter - 0.55) / 0.35)) : 1;
var cy = DH() / 2, top = cy - 410;
var cx = C.DESIGN.w / 2;
ctx.fillStyle = COL.mask;
ctx.fillRect(viewX0(), 0, viewW(), DH());
if (anim && t < flashMs) {
var fa = 1 - t / flashMs;
if (ctx.createRadialGradient) {
var vg = ctx.createRadialGradient(cx, cy, DH() * 0.04, cx, cy, DH() * 0.72);
vg.addColorStop(0, 'rgba(229,72,77,' + (0.05 * fa).toFixed(3) + ')');
vg.addColorStop(0.52, 'rgba(190,30,40,' + (0.18 * fa).toFixed(3) + ')');
vg.addColorStop(1, 'rgba(96,10,18,' + (0.58 * fa).toFixed(3) + ')');
ctx.fillStyle = vg;
ctx.fillRect(viewX0(), 0, viewW(), DH());
}
ctx.fillStyle = 'rgba(229,72,77,' + (0.34 * fa).toFixed(3) + ')';
ctx.fillRect(viewX0(), 0, viewW(), DH());
}
if (anim && t < shardMs) {
var sp = Math.max(0, Math.min(1, t / shardMs));
var sr = 44 + 190 * G.easeOutCubic(sp);
for (var si = 0; si < 14; si++) {
var sa = -Math.PI / 2 + si * 2 * Math.PI / 14 + si * 0.11;
var ss = 9 + (si % 4) * 4;
ctx.save();
ctx.globalAlpha = (1 - sp) * 0.88;
ctx.translate(cx + Math.cos(sa) * sr, cy + Math.sin(sa) * sr);
ctx.rotate(sa + sp * 1.6);
ctx.beginPath();
ctx.moveTo(0, -ss);
ctx.lineTo(ss * 0.82, ss * 0.72);
ctx.lineTo(-ss * 0.62, ss * 0.42);
ctx.closePath();
ctx.fillStyle = si % 3 === 0 ? '#FFD7A6' : (si % 3 === 1 ? '#E5484D' : '#FF8A78');
ctx.fill();
ctx.restore();
}
}
var shake = anim && t < 300 ? Math.sin(t / 22) * 7 * (1 - t / 300) : 0;
if (anim && t < bannerMs) {
var bp = Math.min(1, t / 420);
var byy = (cy - 520) - (1 - G.easeOutBack(bp)) * 90 + shake;
var ba = t > 580 ? Math.max(0, 1 - (t - 580) / (bannerMs - 580)) : 1;
ctx.save();
ctx.globalAlpha = ba;
ctx.translate(cx + shake, byy);
ctx.rotate(-0.05 * (1 - bp));
rr(-165, -34, 330, 68, 34);
ctx.fillStyle = 'rgba(214,58,62,0.96)'; ctx.fill();
text('时间到！', 0, 1, 38, '#FFFFFF', 'center', '700');
ctx.restore();
}
if (anim && t < cardDelay) {
var iy = cy + 150;
ctx.save();
ctx.globalAlpha = Math.max(0, 1 - t / cardDelay);
rr(cx - 118, iy - 36, 236, 72, 36);
ctx.fillStyle = 'rgba(74,14,18,0.55)'; ctx.fill();
text('挑战失败', cx, iy, 34, '#FFE3E3', 'center', '700');
ctx.restore();
}
if (cardOn) {
ctx.save();
if (anim && enter < 1) {
ctx.translate(cx, cy);
ctx.scale(0.94 + 0.06 * e, 0.94 + 0.06 * e);
ctx.translate(-cx, -cy + (1 - e) * 48 + shake * 0.5);
}
ctx.globalAlpha = 1;
var solid = overRgb(rgbOf(COL.card || '#FFFFFF'), rgbOf(COL.bg || '#000000'));
if (solid) {
ctx.fillStyle = 'rgb(' + Math.round(solid.r) + ',' + Math.round(solid.g) + ',' + Math.round(solid.b) + ')';
rr(cx - 300, cy - 410, 600, 820, 32);
ctx.fill();
}
drawCard(cx, cy, 600, 820, 32);
sheetTitle('游戏失败', cy, 820);
var s = state.save;
if (contentA > 0) {
ctx.save();
ctx.globalAlpha *= contentA;
var rvLeft = reviveLeft();
var rvOk = rvLeft > 0;
var showStreak = Math.max(s.streak || 0, state.streakBeforeFail || 0);
text(showStreak > 0 ? ('已经连胜 ' + showStreak + ' 关了') : '本轮挑战结束',
cx, top + 305, 32, COL.text, 'center', '600');
text(rvOk ? (showStreak > 0 ? '复活可以保持连胜' : '下次再来，连胜从 1 重新算')
: '连胜已经清零，重新挑战从头开始',
cx, top + 355, 26, COL.textSub, 'center');
var canAd = !state.adSim && rvOk;
var adLvOk = rvOk;
var bAd = { id: 'ad_revive', x: cx, y: top + 465, w: 480, h: 96,
label: adLvOk ? '看视频复活' : '本关复活次数已用完',
variant: 'danger', size: adLvOk ? 32 : 24, disabled: !adLvOk,
icon: 'video', iconInline: true, iconScale: 1.05 };
if (canAd && hitOK) addHit(bAd.x, bAd.y, bAd.w, bAd.h, 'ad_revive');
drawButton(bAd);
var coinOk = (s.coin || 0) >= C.ECON.coinRevive;
var canCoin = rvOk && coinOk && !state.adSim;
var bCoin = { id: 'coin_revive', x: cx, y: top + 612, w: 480, h: 96,
label: !rvOk ? '复活次数已用完'
: (coinOk ? (C.ECON.coinRevive + ' · 复活')
: ('巧币不足 ' + (s.coin || 0) + '/' + C.ECON.coinRevive)),
variant: 'secondary', size: 30, disabled: !canCoin,
icon: 'coin', iconInline: true, iconScale: 1.06, pill: true };
if (canCoin && hitOK) addHit(bCoin.x, bCoin.y, bCoin.w, bCoin.h, 'coin_revive');
drawButton(bCoin);
var gy = top + 740;
text(rvOk ? '忍痛放弃' : '重新挑战', cx, gy, 30, COL.textSub, 'center', '500');
if (hitOK) addHit(cx, gy, 240, 86, 'give_up');
ctx.restore();
}
ctx.restore();
}
var hp = anim ? (0.72 + 0.28 * G.easeOutBack(Math.min(1, t / heartMs))) : 1;
var beat = anim ? 1 + 0.055 * Math.sin(t / 90) * Math.max(0, 1 - t / 760) : 1;
var heartY = anim ? (cy + (top + 175 - cy) * e) : (top + 175);
var hs = (anim ? (3.55 - 0.35 * e) : 3.2) * hp * beat;
drawIcon('heart', cx, heartY, COL.dangerText || '#FF5A5A', hs);
if (anim && t > 280 && t < 1150) {
var ca = Math.min(1, (t - 280) / 180) * Math.max(0, 1 - (t - 700) / 450);
var k = hs / 3.2;
ctx.save();
ctx.globalAlpha = ca * 0.60;
ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3 * k;
ctx.beginPath();
ctx.moveTo(cx - 16 * k, heartY - 27 * k);
ctx.lineTo(cx - 2 * k, heartY + 3 * k);
ctx.lineTo(cx - 14 * k, heartY + 23 * k);
ctx.moveTo(cx + 14 * k, heartY - 23 * k);
ctx.lineTo(cx + 3 * k, heartY + 3 * k);
ctx.lineTo(cx + 16 * k, heartY + 21 * k);
ctx.stroke();
ctx.restore();
}
playHud(hudAnchorY());
adLayer();
}
function renderEnergy() {
var cy = sheetBg(600, 660);
sheetTitle('免费体力', cy, 660);
var top = cy - 660 / 2;
var per = C.ECON.freeEnergyShare * C.ECON.freeEnergyAdMul;
drawIcon('energy', C.DESIGN.w / 2 - 62, top + 200, '#3DBEF0', 3.2);
text('+' + per, C.DESIGN.w / 2 + 56, top + 200, 40, COL.text, 'center', '700');
var used = freeEnergyUsedToday(), total = C.ECON.freeEnergyPerDay;
var leftN = Math.max(0, total - used);
var can = leftN > 0 && !state.adSim;
var bAd = { id: 'free_ad', x: C.DESIGN.w / 2, y: top + 400, w: 460, h: 96,
label: C.ECON.freeEnergyAdMul + ' 倍获得', variant: 'danger', size: 30, disabled: !can,
icon: 'video', iconInline: true, iconScale: 1.05 };
addHit(bAd.x, bAd.y, bAd.w, bAd.h, 'free_ad');
drawButton(bAd);
text('单次 ' + C.ECON.freeEnergyShare + ' 点 × ' + C.ECON.freeEnergyAdMul + ' 倍 · 每日 ' + total + ' 次',
C.DESIGN.w / 2, top + 470, 20, COL.textSub, 'center');
text('使用次数 ' + used + '/' + total, C.DESIGN.w / 2, top + 510, 24, COL.textSub, 'center');
sheetClose(top + 700, 'close_energy');
adLayer();
}
function renderOnline() {
var CH = 1130;
var cy = sheetBg(680, CH), top = cy - CH / 2;
sheetTitle('在线奖励', cy, CH);
var sec = onlineSecNow(), arr = onlineTierList();
var i;
text(onlineClock(sec), C.DESIGN.w / 2, top + 148, 54, COL.goldDeep, 'center', '700');
var next = null;
for (i = 0; i < arr.length; i++) { if (!arr[i].got) { next = arr[i]; break; } }
var p = next ? Math.min(1, sec / next.at) : 1;
var bx = C.DESIGN.w / 2 - 260, bw = 520, by = top + 196;
ctx.save();
rr(bx, by, bw, 12, 6); ctx.fillStyle = COL.track; ctx.fill();
if (p > 0) { rr(bx, by, Math.max(12, bw * p), 12, 6); ctx.fillStyle = COL.gold; ctx.fill(); }
ctx.restore();
var readyN = onlineClaimCount();
var note = readyN > 0 ? ('有 ' + readyN + ' 档奖励可领')
: (!next ? '今天的奖励已全部领完'
: ('距「' + next.label + '」还差 ' + onlineClock(next.left)));
text(note, C.DESIGN.w / 2, top + 232, 20, COL.textSub, 'center');
for (i = 0; i < arr.length; i++) {
var t = arr[i], y = top + 318 + i * 122;
ctx.save();
rr(55, y - 56, 640, 112, 20);
ctx.fillStyle = t.ready ? 'rgba(255,185,61,0.13)' : 'rgba(74,51,39,0.05)';
ctx.fill();
if (t.ready) { ctx.lineWidth = 2; ctx.strokeStyle = COL.gold; ctx.stroke(); }
ctx.restore();
text('在线 ' + t.label, 86, y - 18, 27, COL.text, 'left', '600');
var rw = [];
if (t.energy) rw.push({ icon: 'energy', n: t.energy });
if (t.coin) rw.push({ icon: 'coin', n: t.coin });
if (t.hint) rw.push({ icon: 'hint', n: t.hint });
drawRewardRow(rw, 86, y + 22, !!t.got);
var label = t.got ? '已领取' : (t.ready ? '领取' : ('差 ' + onlineClock(t.left)));
var b = {
id: 'online_' + t.id, x: 596, y: y, w: 150, h: 70,
label: label, variant: t.ready ? 'primary' : 'secondary',
size: t.ready || t.got ? 24 : 20,
disabled: t.got || !t.ready
};
addHit(b.x, b.y, b.w, b.h, b.id);
drawButton(b);
}
sheetClose(top + CH - 60, 'close_sheet');
adLayer();
}
function drawRewardRow(items, x, y, dim) {
var cx = x;
for (var i = 0; i < items.length; i++) {
var it = items[i];
drawIcon(it.icon, cx + 19, y, COL.goldDeep, 1.18);
var txt = '+' + it.n;
ctx.font = font(24, '600');
var tw = ctx.measureText ? meas(txt) : 28;
text(txt, cx + 42, y + 1, 24, dim ? COL.textSub : COL.goldDeep, 'left', '600');
cx += 42 + tw + 22;
}
}
var INV_ROW_H = 118, INV_HEAD_H = 32, INV_PITCH = 130;
function tierRewards(t) {
var out = [];
if (t.coin) out.push({ kind: 'coin', n: t.coin });
if (t.energy) out.push({ kind: 'energy', n: t.energy });
if (t.hint) out.push({ kind: 'hint', n: t.hint });
if (t.pstyle) out.push({ kind: 'pstyle', key: t.pstyle, n: 1 });
if (t.bgfx) out.push({ kind: 'bgfx', key: t.bgfx, n: 1 });
return out;
}
var PS_ICON_COL = {
classic: '#4FA8E0', wood: '#C08850', neon: '#8A6BF0',
crystal: '#3E9BD6', jade: '#3FAF7C', glow: '#57D48C'
};
function drawRewardIcon(kind, key, x, y, box) {
if (kind === 'coin' || kind === 'energy' || kind === 'hint') {
drawIcon(kind, x, y, COL.text, box / 44);
return;
}
var r = box / 2;
ctx.save();
ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.10)' : 'rgba(96,64,32,0.05)';
ctx.fill();
ctx.lineWidth = 1.6; ctx.strokeStyle = hexA(COL.gold, 0.55); ctx.stroke();
ctx.clip();
if (kind === 'pstyle') {
drawPreviewPiece(x, y + r * 0.06, r * 0.80, PS_ICON_COL[key] || '#4FA8E0', key);
} else {
drawBgSwatch(key, x, y, r);
}
ctx.restore();
}
function drawBgSwatch(key, x, y, r) {
var fx = C.BG_FX[key] || {}, mode = fx.mode || 'glow', i;
var bgCol = state.darkUi ? 'rgba(255,255,255,0.12)'
: (mode === 'snow' ? '#DCEBF5'
: mode === 'bubbles' ? '#E4F2FB' : '#FFF6E2');
ctx.fillStyle = bgCol;
ctx.fillRect(x - r, y - r, r * 2, r * 2);
if (mode === 'bubbles') {
var bc = ['#78C4F0', '#F7A8C0', '#F7C873'];
for (i = 0; i < 4; i++) {
var bx = x - 7 + (i % 2) * 12, by = y - 7 + Math.floor(i / 2) * 13;
var br = i % 3 === 0 ? 5 : 3.8;
ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2);
ctx.fillStyle = hexA(bc[i % 3], 0.30); ctx.fill();
ctx.lineWidth = 1.3; ctx.strokeStyle = bc[i % 3]; ctx.stroke();
}
} else if (mode === 'petals') {
var pc = ['#F7A0BE', '#EF7F9E', '#FFC0CE'];
for (i = 0; i < 4; i++) {
var px2 = x - 6 + (i % 2) * 12, py2 = y - 7 + Math.floor(i / 2) * 13;
ctx.save(); ctx.translate(px2, py2); ctx.rotate(-0.6 + i * 0.45);
ctx.beginPath(); ctx.ellipse(0, 0, 5, 2.5, 0, 0, Math.PI * 2);
ctx.fillStyle = pc[i % 3]; ctx.fill();
ctx.restore();
}
} else {
var dots = mode === 'snow' ? '#FFFFFF'
: mode === 'firefly' ? '#7FA83A'
: '#F5B93D';
for (i = 0; i < 6; i++) {
var dx = x - 10 + (i % 3) * 10, dy = y - 8 + Math.floor(i / 3) * 13;
ctx.beginPath(); ctx.arc(dx, dy, i % 2 ? 2.2 : 1.5, 0, Math.PI * 2);
ctx.fillStyle = dots; ctx.fill();
}
}
}
function addListHit(x, y, w, h, id, L) {
var y0 = Math.max(y - h / 2, L.y), y1 = Math.min(y + h / 2, L.y + L.h);
if (y1 - y0 < 24) return;
hits.push({ x: x - w / 2, y: y0, w: w, h: y1 - y0, id: id, kind: 'btn' });
}
function drawInviteRow(t, rx, ry, w, cnt, got) {
var done = got.indexOf(t.n) >= 0;
var can = cnt >= t.n;
ctx.save();
rr(rx, ry, w, INV_ROW_H, 16);
ctx.fillStyle = done ? hexA(COL.gold, state.darkUi ? 0.13 : 0.10) : COL.card;
ctx.fill();
ctx.lineWidth = 1.4;
ctx.strokeStyle = done ? hexA(COL.gold, 0.5) : COL.line;
ctx.stroke();
ctx.restore();
var dk = !!state.darkUi;
ctx.save();
rr(rx + 1, ry + 1, w - 2, INV_HEAD_H, 14);
var hg = ctx.createLinearGradient(0, ry, 0, ry + INV_HEAD_H);
if (dk) {
hg.addColorStop(0, hexA(COL.gold, 0.34)); hg.addColorStop(1, hexA(COL.gold, 0.20));
} else {
hg.addColorStop(0, shadeHex(COL.gold, 0.20)); hg.addColorStop(1, COL.gold);
}
ctx.fillStyle = hg; ctx.fill();
ctx.fillRect(rx + 1, ry + INV_HEAD_H - 10, w - 2, 10);
ctx.restore();
text('累计邀请 ' + t.n + ' 人进入游戏', rx + w / 2, ry + INV_HEAD_H / 2 + 1,
20, dk ? COL.gold : COL.btnText, 'center', '700');
var cy = ry + INV_HEAD_H + (INV_ROW_H - INV_HEAD_H) / 2;
var rw = tierRewards(t);
for (var i = 0; i < rw.length; i++) {
var ix = rx + 58 + i * 98;
drawRewardIcon(rw[i].kind, rw[i].key, ix, cy - 8, 54);
text('×' + rw[i].n, ix, cy + 29, 19, done ? COL.goldDeep : COL.textSub, 'center', '700');
}
var barX = rx + 206, barW = 176, barH = 30;
var pr = t.n > 0 ? Math.min(1, cnt / t.n) : 0;
ctx.save();
rr(barX, cy - barH / 2, barW, barH, barH / 2);
ctx.fillStyle = COL.track; ctx.fill();
if (pr > 0) {
rr(barX, cy - barH / 2, Math.max(barH, barW * pr), barH, barH / 2);
var pg = ctx.createLinearGradient(0, cy - barH / 2, 0, cy + barH / 2);
pg.addColorStop(0, shadeHex(COL.gold, 0.16)); pg.addColorStop(1, COL.gold);
ctx.fillStyle = pg; ctx.fill();
}
ctx.restore();
var barInk = pr >= 0.55 ? COL.btnText
: bestInk(COL.track, COL.card, [COL.textOnChip, COL.textSub, COL.inkOnLight || '#202A36']);
text(Math.min(cnt, t.n) + '/' + t.n, barX + barW / 2, cy + 1, 18, barInk, 'center', '700');
var bw = 148, bh = 60, bx = rx + w - 16 - bw / 2;
if (done) {
ctx.save();
rr(bx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.07)' : 'rgba(120,130,146,0.11)';
ctx.fill();
ctx.restore();
text('已领取', bx, cy + 1, 22, COL.textSub, 'center', '600');
return null;
}
if (can) {
ctx.save(); shadow(8, 3, COL.shadow);
rr(bx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
var cg = ctx.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2);
cg.addColorStop(0, COL.gold); cg.addColorStop(1, COL.goldDeep);
ctx.fillStyle = cg; ctx.fill(); noShadow(); ctx.restore();
text('领取', bx, cy + 1, 24, COL.btnText, 'center', '700');
return 'invite_claim_' + t.n;
}
ctx.save(); shadow(8, 3, 'rgba(30,120,160,0.26)');
rr(bx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
var ig = ctx.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2);
ig.addColorStop(0, '#5AD0F0'); ig.addColorStop(1, '#27A9D8');
ctx.fillStyle = ig; ctx.fill(); noShadow(); ctx.restore();
drawIcon('share', bx - 38, cy, '#FFFFFF', 0.72);
text('邀请', bx + 16, cy + 1, 22, '#FFFFFF', 'center', '700');
return 'invite_share';
}
function renderInvite() {
var V = C.INVITE, T = V.tiers, s = state.save;
var CH = Math.max(860, Math.min(1180, DH() - 140));
var cy = sheetBg(660, CH);
sheetTitle('邀请有礼', cy, CH);
var top = cy - CH / 2, cx = C.DESIGN.w / 2;
var cnt = s.inviteCount || 0;
var got = s.inviteGot || [];
var pendN = state.inviteStat ? (state.inviteStat.pending | 0) : 0;
text('邀请的好友需完成任意 ' + V.needCleared + ' 关才计入',
cx, top + 92, 20, COL.textSub, 'center');
var sum = '已邀请 ' + cnt + ' 人 · 已完成 ' + got.length + '/' + T.length + ' 档';
if (pendN) sum += ' · ' + pendN + ' 位在闯关中';
text(sum, cx, top + 124, 22, COL.goldDeep, 'center', '700');
var subIv = '';
if (!inviteOn()) subIv = '云服务未连接 · 邀请暂不可用';
else if (state.inviteErr) subIv = '云服务连接失败：' + state.inviteErr;
else if (state.inviteBy) subIv = '你已接受 ' + state.inviteBy + ' 的邀请 · 通关 ' + V.needCleared + ' 关后计入';
if (subIv) text(subIv, cx, top + 148, 16, COL.textSub, 'center');
var L = { x: cx - 290, y: top + 162, w: 580, h: CH - 162 - 128 };
state.inviteList = L;
var contentH = T.length * INV_PITCH - (INV_PITCH - INV_ROW_H);
state.inviteScrollMax = Math.max(0, contentH - L.h);
if (state.inviteScroll > state.inviteScrollMax) state.inviteScroll = state.inviteScrollMax;
if (!(state.inviteScroll > 0)) state.inviteScroll = 0;
var sc = state.inviteScroll;
ctx.save();
rr(L.x, L.y, L.w, L.h, 16);
ctx.clip();
var rowX = L.x + 10, rowW = L.w - 20;
for (var i = 0; i < T.length; i++) {
var ry = L.y + i * INV_PITCH - sc;
if (ry + INV_ROW_H < L.y - 2 || ry > L.y + L.h + 2) continue;
var rid = drawInviteRow(T[i], rowX, ry, rowW, cnt, got);
if (rid) addListHit(rowX + rowW - 16 - 74, ry + INV_HEAD_H + (INV_ROW_H - INV_HEAD_H) / 2,
148, 60, rid, L);
}
ctx.restore();
if (state.inviteScrollMax > 0) {
var trH = L.h - 16, thH = Math.max(64, trH * (L.h / contentH));
var thY = L.y + 8 + (trH - thH) * (sc / state.inviteScrollMax);
ctx.save();
rr(L.x + L.w - 7, L.y + 8, 5, trH, 3);
ctx.fillStyle = hexA(COL.textSub, 0.14); ctx.fill();
rr(L.x + L.w - 7, thY, 5, thH, 3);
ctx.fillStyle = hexA(COL.gold, 0.75); ctx.fill();
ctx.restore();
}
sheetClose(top + CH - 56, 'close_sheet');
adLayer();
}
function renderSkin() {
var tab0 = state.skinTab || 0;
if (tab0 > 2) tab0 = 0;
var cnt0 = tab0 === 0 ? Object.keys(C.BG_FX).length
: tab0 === 1 ? Object.keys(C.PIECE_STYLES).length
: Object.keys(C.BOARD_BG).length;
var rows0 = Math.ceil(cnt0 / 3);
var CH = rows0 <= 1 ? 540 : (rows0 === 2 ? 720 : (rows0 === 3 ? 860 : 1000));
if (tab0 === 2 && rows0 === 2) CH -= 40;
var cy = sheetBg(660, CH);
sheetTitle('皮肤', cy, CH);
var top = cy - CH / 2;
var tab = tab0;
var TABS = [
{ k: 'bg', label: '背景' },
{ k: 'piece', label: '板件' },
{ k: 'board', label: '底图' }
];
var tabW = 172, tabGap = 16, tabY = top + 96;
var totalW = TABS.length * tabW + (TABS.length - 1) * tabGap;
var tabX0 = C.DESIGN.w / 2 - totalW / 2;
for (var ti = 0; ti < TABS.length; ti++) {
var tx = tabX0 + ti * (tabW + tabGap);
var active = ti === tab;
ctx.save();
rr(tx, tabY - 34, tabW, 68, 20);
ctx.fillStyle = active ? COL.gold : COL.disabledBg;
if (active) shadow(8, 3, hexA(COL.goldDeep || '#FF9F1C', 0.35));
ctx.fill(); noShadow(); ctx.restore();
text(TABS[ti].label, tx + tabW / 2, tabY + 1, 27,
active ? COL.btnText : COL.textSub, 'center', active ? '700' : '500');
addHit(tx + tabW / 2, tabY, tabW, 68, 'skin_tab_' + ti);
}
var gridTop = top + 190;
if (tab === 0) {
var curFx = state.save.bgFx || 'classic';
var fxKeys = Object.keys(C.BG_FX);
drawSkinGrid(fxKeys, gridTop, curFx, function (k, x, y, sel) {
var mode = C.BG_FX[k].mode;
rr(x - 54, y - 44, 108, 78, 12);
ctx.fillStyle = C.BG_FX[k].dark ? '#141C36'
: (mode === 'snow' ? '#DCEBF5'
: mode === 'bubbles' ? '#E4F2FB' : COL.card);
ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = COL.line; ctx.stroke();
ctx.save(); rr(x - 54, y - 44, 108, 78, 12); ctx.clip();
drawFxPreview(mode, x, y);
ctx.restore();
if (sel) skinCheck(x, y, 170, 160);
text(C.BG_FX[k].name, x, y + 46, 22, COL.text, 'center', '600');
text(C.BG_FX[k].desc, x, y + 68, 17, COL.textSub, 'center');
}, 'bgfx_');
} else if (tab === 1) {
var curPs = state.save.pieceStyle || 'classic';
var psKeys = Object.keys(C.PIECE_STYLES);
drawSkinGrid(psKeys, gridTop, curPs, function (k, x, y, sel) {
rr(x - 54, y - 44, 108, 78, 12); ctx.fillStyle = COL.card; ctx.fill();
ctx.lineWidth = 1; ctx.strokeStyle = COL.line; ctx.stroke();
var demo = ['#4FA8E0', '#63C88B', '#FF8A5B'];
for (var pi = 0; pi < 3; pi++) {
var vx = x - 34 + pi * 34;
drawPreviewPiece(vx, y - 5, 26, demo[pi], k);
}
if (sel) skinCheck(x, y, 170, 160);
text(C.PIECE_STYLES[k].name, x, y + 46, 22, COL.text, 'center', '600');
text(C.PIECE_STYLES[k].desc, x, y + 68, 17, COL.textSub, 'center');
}, 'pstyle_');
text('带价签的要花巧币解锁 · 买一次四巧 / 七巧都能用',
C.DESIGN.w / 2, gridTop + (rows0 - 1) * 182 + 168 + 44, 20, COL.textSub, 'center');
} else {
var curBb = state.save.boardBg || 'cream';
var bbKeys = Object.keys(C.BOARD_BG);
drawSkinGrid(bbKeys, gridTop, curBb, function (k, x, y, sel) {
rr(x - 54, y - 44, 108, 78, 12); ctx.fillStyle = COL.board; ctx.fill();
var bimg = env.images && env.images['board_' + k];
if (bimg) {
ctx.save();
rr(x - 54, y - 44, 108, 78, 12); ctx.clip();
var bw = bimg.width || 1, bh = bimg.height || 1;
var bs = Math.max(108 / bw, 78 / bh) * 1.9;
ctx.drawImage(bimg, x - bw * bs / 2, y - 9 - bh * bs / 2, bw * bs, bh * bs);
ctx.globalAlpha = 0.45;
ctx.fillStyle = (C.BOARD_BG[k] || {}).veil || 'rgba(255,250,240,0.1)';
ctx.fillRect(x - 54, y - 44, 108, 78);
ctx.restore();
}
ctx.lineWidth = 1; ctx.strokeStyle = COL.line;
rr(x - 54, y - 44, 108, 78, 12); ctx.stroke();
if (sel) skinCheck(x, y, 170, 160);
text(C.BOARD_BG[k].name, x, y + 46, 22, COL.text, 'center', '600');
text(C.BOARD_BG[k].desc, x, y + 68, 17, COL.textSub, 'center');
}, 'boardbg_');
}
sheetClose(top + CH - 34, 'close_sheet');
}
function renderBuy() {
var it = state.buyItem;
if (!it) { state.overlay = 'skin'; return; }
var CH = 600, cy = sheetBg(600, CH);
sheetTitle('解锁皮肤', cy, CH);
var top = cy - CH / 2, s = state.save;
var cx = C.DESIGN.w / 2;
var px = cx, py = top + 170;
if (it.kind === 'bgfx') {
var mode = (C.BG_FX[it.key] || {}).mode || 'glow';
rr(px - 90, py - 60, 180, 120, 16);
ctx.fillStyle = C.BG_FX[it.key] && C.BG_FX[it.key].dark ? '#141C36'
: (mode === 'snow' ? '#DCEBF5' : COL.card);
ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = COL.line; ctx.stroke();
ctx.save(); rr(px - 90, py - 60, 180, 120, 16); ctx.clip();
drawFxPreview(mode, px, py);
ctx.restore();
} else if (it.kind === 'boardbg') {
rr(px - 90, py - 60, 180, 120, 16);
ctx.fillStyle = COL.board; ctx.fill();
var bbimg = env.images && env.images['board_' + it.key];
if (bbimg) {
ctx.save(); rr(px - 90, py - 60, 180, 120, 16); ctx.clip();
var bW = bbimg.width || 1, bH = bbimg.height || 1;
var bS = Math.max(180 / bW, 120 / bH) * 1.6;
ctx.drawImage(bbimg, px - bW * bS / 2, py - bH * bS / 2, bW * bS, bH * bS);
ctx.globalAlpha = 0.5;
ctx.fillStyle = (C.BOARD_BG[it.key] || {}).veil || 'rgba(255,250,240,0.1)';
ctx.fillRect(px - 90, py - 60, 180, 120);
ctx.restore();
}
ctx.lineWidth = 1.5; ctx.strokeStyle = COL.line;
rr(px - 90, py - 60, 180, 120, 16); ctx.stroke();
} else {
rr(px - 90, py - 60, 180, 120, 16);
ctx.fillStyle = COL.card; ctx.fill();
ctx.lineWidth = 1.5; ctx.strokeStyle = COL.line; ctx.stroke();
var demo = ['#4FA8E0', '#63C88B', '#FF8A5B'];
for (var pi = 0; pi < 3; pi++) drawPreviewPiece(px - 44 + pi * 44, py + 4, 34, demo[pi], it.key);
}
text(it.name, cx, top + 276, 36, COL.text, 'center', '700');
text(it.desc || '', cx, top + 312, 22, COL.textSub, 'center');
text('买一次 · 四巧 / 七巧都能用', cx, top + 350, 19, COL.textSub, 'center');
var priceTxt = it.price + ' 巧币';
ctx.font = font(34, '700');
var pw = (ctx.measureText ? meas(priceTxt) : 120);
var gx0 = cx - (pw + 34) / 2;
drawIcon('coin', gx0 + 14, top + 400, COL.gold, 0.85);
text(priceTxt, gx0 + 34, top + 400, 34, COL.goldDeep, 'left', '700');
var poor = (s.coin || 0) < it.price;
text(poor ? ('巧币不足 · 当前 ' + (s.coin || 0)) : ('当前巧币 ' + (s.coin || 0)),
cx, top + 442, 22, poor ? '#E4654F' : COL.textSub, 'center');
var bw = 224;
drawButton({ id: 'buy_cancel', x: cx - 126, y: top + 518, w: bw, h: 92,
label: '再想想', variant: 'secondary', size: 30 });
addHit(cx - 126, top + 518, bw, 92, 'buy_cancel');
drawButton({ id: 'buy_confirm', x: cx + 126, y: top + 518, w: bw, h: 92,
label: poor ? '巧币不足' : '立即解锁', variant: 'primary', size: 30, disabled: poor });
addHit(cx + 126, top + 518, bw, 92, 'buy_confirm');
}
function drawSkinGrid(keys, gridTop, curKey, drawCell, idPrefix) {
var kind = idPrefix === 'bgfx_' ? 'bgfx'
: idPrefix === 'pstyle_' ? 'pstyle'
: idPrefix === 'boardbg_' ? 'boardbg' : null;
var cols = 3, cw = 178, ch = 168, gx = 14, gy = 14;
var startX = C.DESIGN.w / 2 - (cols * cw + (cols - 1) * gx) / 2 + cw / 2;
for (var i = 0; i < keys.length; i++) {
var k = keys[i];
var col = i % cols, row = Math.floor(i / cols);
var x = startX + col * (cw + gx);
var y = gridTop + row * (ch + gy) + ch / 2;
skinOptionBox(x, y, cw - 8, ch - 8, curKey === k);
drawCell(k, x, y, curKey === k);
if (kind) {
var pr = itemPrice(kind, k);
if (pr > 0 && !ownsItem(kind, k)) drawPriceTag(x, y, pr);
}
addHit(x, y, cw, ch, idPrefix + k);
}
}
function drawPriceTag(x, y, price) {
var w = 76, h = 32;
var px = x + 85 - 10 - w, py = y - 80 + 4;
ctx.save();
rr(px, py, w, h, h / 2);
ctx.fillStyle = COL.gold; ctx.fill();
ctx.lineWidth = 1.5; ctx.strokeStyle = hexA(COL.goldEdge || '#E08A00', 0.75); ctx.stroke();
ctx.restore();
drawIcon('coin', px + 19, py + h / 2, COL.btnText, 0.5);
text(String(price), px + 34, py + h / 2 + 1, 20, COL.btnText, 'left', '700');
}
function skinOptionBox(x, y, w, h, sel) {
ctx.save();
rr(x - w / 2, y - h / 2, w, h, 18);
ctx.fillStyle = COL.card; ctx.fill();
ctx.lineWidth = sel ? 5 : 1.5;
ctx.strokeStyle = sel ? COL.goldEdge : COL.line;
if (sel) shadow(8, 3, hexA(COL.goldDeep || '#FF9F1C', 0.3));
ctx.stroke(); noShadow();
ctx.restore();
}
function skinCheck(x, y, boxW, boxH) {
var cx = x + (boxW || 170) / 2 - 22;
var cy = y - (boxH || 168) / 2 + 20;
ctx.save();
shadow(4, 2, 'rgba(96,64,32,0.25)');
ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2);
ctx.fillStyle = COL.gold; ctx.fill();
noShadow();
ctx.restore();
drawIcon('check', cx, cy, COL.btnText, 0.7);
}
function drawFxPreview(mode, x, y) {
if (mode === 'glow') {
var g = ctx.createRadialGradient(x, y, 4, x, y, 62);
g.addColorStop(0, 'rgba(255,224,160,0.95)'); g.addColorStop(1, 'rgba(255,224,160,0)');
ctx.fillStyle = g; ctx.fillRect(x - 60, y - 55, 120, 110);
} else if (mode === 'bubbles') {
var bTone = ['rgba(96,175,240,', 'rgba(255,150,180,', 'rgba(250,196,105,'];
for (var b = 0; b < 6; b++) {
var bx = x - 42 + fxRnd(b * 5) * 84, by = y - 38 + fxRnd(b * 5 + 2) * 74;
var br = 5 + fxRnd(b * 5 + 3) * 9, bt = bTone[b % 3];
ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2);
ctx.fillStyle = bt + '0.18)'; ctx.fill();
ctx.strokeStyle = bt + '0.85)'; ctx.lineWidth = 1.3; ctx.stroke();
ctx.beginPath(); ctx.arc(bx - br * 0.34, by - br * 0.34, br * 0.2, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fill();
}
} else if (mode === 'petals') {
for (var p = 0; p < 5; p++) {
ctx.save(); ctx.translate(x - 38 + fxRnd(p * 7) * 76, y - 34 + fxRnd(p * 7 + 1) * 68);
ctx.rotate(fxRnd(p * 7 + 2) * 6); ctx.fillStyle = hexA('#FF9BB0', 0.85);
petalPath(ctx, 7); ctx.fill(); ctx.restore();
}
} else if (mode === 'geometric') {
var pc = ['#4FA8E0', '#FF8A5B', '#63C88B', '#A87BE8'];
for (var gi = 0; gi < 4; gi++) {
ctx.save(); ctx.translate(x - 36 + fxRnd(gi * 9) * 72, y - 32 + fxRnd(gi * 9 + 1) * 64);
ctx.rotate(fxRnd(gi * 9 + 2) * 6); ctx.fillStyle = hexA(pc[gi], 0.7);
ctx.beginPath(); ctx.moveTo(-11, 7); ctx.lineTo(11, 7); ctx.lineTo(0, -11); ctx.closePath(); ctx.fill();
ctx.restore();
}
} else if (mode === 'snow') {
for (var si = 0; si < 12; si++) {
var sxx = x - 48 + fxRnd(si * 5 + 1) * 96, syy = y - 42 + fxRnd(si * 5 + 2) * 84;
ctx.globalAlpha = 0.55 + fxRnd(si * 5 + 3) * 0.45; ctx.fillStyle = '#FFFFFF';
ctx.beginPath(); ctx.arc(sxx, syy, 1.6 + fxRnd(si * 5 + 4) * 2.6, 0, Math.PI * 2); ctx.fill();
}
ctx.globalAlpha = 1;
} else if (mode === 'firefly') {
for (var fi = 0; fi < 11; fi++) {
var fxx = x - 46 + fxRnd(fi * 6 + 1) * 92, fyy = y - 40 + fxRnd(fi * 6 + 2) * 80;
ctx.fillStyle = fi % 2 ? '#7FA83A' : '#C9812A';
ctx.beginPath(); ctx.arc(fxx, fyy, 2 + fxRnd(fi * 6 + 3) * 2, 0, Math.PI * 2); ctx.fill();
}
}
}
function drawPreviewPiece(x, y, r, color, style) {
ctx.save();
ctx.translate(x, y);
ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r, r * 0.8); ctx.lineTo(-r, r * 0.8); ctx.closePath();
if (style === 'neon') {
ctx.shadowColor = color; ctx.shadowBlur = qShadow(10); ctx.fillStyle = shadeHex(color, -0.5);
} else if (style === 'glow') {
ctx.shadowColor = color; ctx.shadowBlur = qShadow(9); ctx.fillStyle = color;
} else ctx.fillStyle = color;
ctx.fill(); ctx.shadowBlur = qShadow(0);
ctx.save(); ctx.clip();
if (style === 'wood') {
ctx.strokeStyle = 'rgba(90,52,20,0.18)'; ctx.lineWidth = 1;
for (var yy = -r; yy < r; yy += 5) { ctx.beginPath(); ctx.moveTo(-r, yy); ctx.lineTo(r, yy); ctx.stroke(); }
} else if (style === 'crystal') {
var cg = ctx.createLinearGradient(-r, -r, r, r);
cg.addColorStop(0, 'rgba(255,255,255,0.7)'); cg.addColorStop(0.5, 'rgba(255,255,255,0.05)');
cg.addColorStop(1, 'rgba(0,40,90,0.2)'); ctx.fillStyle = cg; ctx.fillRect(-r, -r, r * 2, r * 2);
ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.4;
ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(0, -r); ctx.lineTo(r, 0);
ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke();
} else if (style === 'jade') {
var jg = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 1, 0, 0, r * 2);
jg.addColorStop(0, 'rgba(255,255,255,0.45)'); jg.addColorStop(1, 'rgba(10,70,50,0.24)');
ctx.fillStyle = jg; ctx.fillRect(-r, -r, r * 2, r * 2);
ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1.6;
ctx.beginPath(); ctx.moveTo(-r, 0); ctx.bezierCurveTo(-r * 0.3, -8, r * 0.3, 8, r, 0); ctx.stroke();
}
ctx.restore();
ctx.lineWidth = 1.5;
ctx.strokeStyle = (style === 'neon' || style === 'glow') ? color
: style === 'crystal' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.25)';
ctx.stroke(); ctx.restore();
}
function renderToast() {
if (!state.toast) return;
var a = Math.min(1, state.toast.t / 120);
if (state.toast.t > 1300) a = Math.max(0, 1 - (state.toast.t - 1300) / 300);
ctx.save();
ctx.globalAlpha = a;
var tw = Math.min(560, 40 + state.toast.text.length * 26);
rr(C.DESIGN.w / 2 - tw / 2, DH() - 300, tw, 68, 34);
ctx.fillStyle = 'rgba(96,64,32,0.90)'; ctx.fill();
text(state.toast.text, C.DESIGN.w / 2, DH() - 266, 26, '#FFFFFF', 'center', '600');
ctx.restore();
}
function render() {
var w = view.w, h = view.h, dpr = view.dpr || 1;
ctx.save();
hits = [];
if (state.page === 'boot') renderBoot();
else if (state.page === 'home') renderHome();
else if (state.page === 'levels') renderLevels();
else if (state.page === 'play') renderPlay();
if (state.overlay) hits = [];
var uiOn = uiBegin();
if (state.overlay === 'result') renderResult();
else if (state.overlay === 'rank') renderRank();
else if (state.overlay === 'settings') renderSettings();
else if (state.overlay === 'auth') renderAuth();
else if (state.overlay === 'fail') renderFail();
else if (state.overlay === 'hint') renderHint();
else if (state.overlay === 'qhint') renderQHint();
else if (state.overlay === 'energy') renderEnergy();
else if (state.overlay === 'online') renderOnline();
else if (state.overlay === 'invite') renderInvite();
else if (state.overlay === 'skin') renderSkin();
else if (state.overlay === 'buy') renderBuy();
uiEnd(uiOn);
if (state.winFx) drawWinFx();
uiOn = uiBegin();
renderToast();
uiEnd(uiOn);
if (state.fade < 1) {
ctx.save();
ctx.globalAlpha = 1 - state.fade;
ctx.fillStyle = COL.bg;
ctx.fillRect(viewX0(), 0, viewW(), DH());
ctx.restore();
}
ctx.restore();
}
function DH() { return view.dh || C.DESIGN.h; }
function viewX0() { return view.x0 || 0; }
function viewW() { return view.vw || C.DESIGN.w; }
function fillViewport(color) {
if (color !== undefined) ctx.fillStyle = color;
ctx.fillRect(viewX0(), 0, viewW(), DH());
}
function uiScale() {
var R = C.RENDER || {};
if (!R.uiScaleOnWide || !(view.ox > 0) || !(view.scale > 0)) return 1;
var padU = view.ox / view.scale;
var max = Math.max(1, R.uiScaleMax || 1.25);
var pad = Math.max(1, R.uiScalePad || 120);
return 1 + Math.min(1, padU / pad) * (max - 1);
}
function uiPoint(x, y) {
var u = uiScale();
if (u === 1) return [x, y];
var cx = C.DESIGN.w / 2, cy = DH() / 2;
return [cx + (x - cx) * u, cy + (y - cy) * u];
}
function fromUiPoint(x, y) {
var u = uiScale();
if (u === 1) return [x, y];
var cx = C.DESIGN.w / 2, cy = DH() / 2;
return [cx + (x - cx) / u, cy + (y - cy) / u];
}
function uiBegin() {
var u = uiScale();
if (u === 1) return false;
ctx.save();
ctx.translate(C.DESIGN.w / 2, DH() / 2);
ctx.scale(u, u);
ctx.translate(-C.DESIGN.w / 2, -DH() / 2);
return true;
}
function uiEnd(on) { if (on) ctx.restore(); }
function hudStackH() {
var M = LAY.HUD_MIN;
return (M.topPad || 0) + M.rowGap + M.pillH;
}
function hudAnchorY() {
var M = LAY.HUD_MIN;
return view.safeTop + (M.topPad || 0) + M.pillH / 2 + M.rowGap / 2;
}
function resize() {
var s = env.size();
if (!s || !(s.w > 0) || !(s.h > 0)) return;
var dpr = env.dpr ? env.dpr() : 1;
view.w = s.w; view.h = s.h; view.dpr = dpr;
view.scale = Math.min(s.w / C.DESIGN.w, s.h / C.DESIGN.h);
view.dh = Math.max(C.DESIGN.h, s.h / view.scale);
view.ox = (s.w - C.DESIGN.w * view.scale) / 2;
view.oy = 0;
view.padU = view.scale > 0 ? view.ox / view.scale : 0;
view.x0 = -view.padU;
view.vw = C.DESIGN.w + 2 * view.padU;
var si = env.safeInsets ? env.safeInsets() : { top: 0, bottom: 0 };
view.safeTop = Math.max(C.SAFE.top, (si.top || 0) / view.scale);
view.safeBottom = Math.max(C.SAFE.bottom, (si.bottom || 0) / view.scale);
var needTop = view.safeTop + hudStackH() + (LAY.HUD_MIN.gapToCard || 0);
var nudge = Math.max(0, Math.min(BOARD_MAX_NUDGE, needTop - BASE_BOARD_Y));
LAY.BOARD.y = BASE_BOARD_Y + nudge;
LAY.BOARD.h = BASE_BOARD_H - nudge;
view.boardNudge = nudge;
if (state.overlay === 'auth') syncProfileButton();
if (state.overlay === 'rank' && state.rankTab === 1 && friendOn()) {
try { openFriendRank(true); } catch (e) { }
}
clearGrads();
clearTextW();
state.fxParts = null;
var cv = ctx.canvas;
if (cv) {
cv.width = Math.round(s.w * dpr);
cv.height = Math.round(s.h * dpr);
if (cv.style) { cv.style.width = s.w + 'px'; cv.style.height = s.h + 'px'; }
}
ctx.imageSmoothingEnabled = true;
if ('imageSmoothingQuality' in ctx) {
ctx.imageSmoothingQuality = (C.RENDER && C.RENDER.smoothing) || 'high';
}
}
var lastT = 0;
var fpsAvg = 0;
var lowStreak = 0, highStreak = 0;
var rafHost = (typeof globalThis !== 'undefined' && globalThis) || null;
var rafFn = (typeof requestAnimationFrame !== 'undefined' && requestAnimationFrame) ||
(rafHost && rafHost.requestAnimationFrame && rafHost.requestAnimationFrame.bind(rafHost)) ||
function (cb) { return setTimeout(function () { cb(nowMs()); }, 16); };
function frame(ts) {
if (!lastT) lastT = ts;
var dt = ts - lastT;
if (!(dt > 0)) dt = 0;
if (dt > 64) dt = 64;
lastT = ts;
fpsAvg = fpsAvg ? fpsAvg * 0.9 + dt * 0.1 : dt;
if (fpsAvg > 26) { lowStreak++; highStreak = 0; }
else if (fpsAvg < 20) { highStreak++; lowStreak = 0; }
else { lowStreak = 0; highStreak = 0; }
if (!state.lowFps && lowStreak >= 15) { state.lowFps = true; lowStreak = 0; }
else if (state.lowFps && highStreak >= 40) { state.lowFps = false; highStreak = 0; }
update(dt);
var dpr = view.dpr || 1;
state.dirty = false;
var cv0 = ctx.canvas;
if (cv0 && cv0.width && cv0.height) {
ctx.setTransform(1, 0, 0, 1, 0, 0);
ctx.fillStyle = COL.bgDeep || COL.bg || '#0B1020';
ctx.fillRect(0, 0, cv0.width, cv0.height);
}
ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.ox, dpr * view.oy);
var padU = view.padU || 0;
ctx.save();
ctx.beginPath();
ctx.rect(-padU, 0, C.DESIGN.w + 2 * padU, DH());
ctx.clip();
render();
ctx.restore();
rafFn(frame);
}
function toDesign(cssX, cssY) {
return [(cssX - view.ox) / view.scale, (cssY - view.oy) / view.scale];
}
function init() {
state.wipeCloud = wipeEpoch();
state.save = loadSave();
rankCacheLoad();
state.settingsFx = state.save.settings.sfx !== false;
state.settingsBgm = state.save.settings.bgm !== false;
state.settingsHaptics = state.save.settings.haptics !== false;
initSkin();
initQuality();
saveVisual();
applyAudio();
if (state.save.profile) applyProfile(state.save.profile, false);
if (profileOn() && PROFILE.restore) {
try { PROFILE.restore(state.save.profile || null); } catch (e) {}
}
if (profileOn() && PROFILE.onChange) {
PROFILE.onChange(function (p) {
applyProfile(p);
if (state.me.auth && state.overlay === 'auth') {
state.overlay = state.authBackToRank ? 'rank' : null;
state.authBackToRank = false;
hideProfileButton();
}
syncProfileButton();
});
}
if (profileOn() && PROFILE.onImg) {
try { PROFILE.onImg(function () { state.dirty = true; }); } catch (e) {}
}
if (env.friend && env.friend.onRank) {
try { env.friend.onRank(function (info) { applyFriendRankInfo(info); }); } catch (e) {}
}
if (profileOn() && PROFILE.boot) { try { PROFILE.boot(); } catch (e) {} }
resize();
env.bindInput(function (type, cssX, cssY) {
state.dirty = true;
var d = toDesign(cssX, cssY);
if (type === 'down') onDown(d[0], d[1]);
else if (type === 'move') onMove(d[0], d[1]);
else if (type === 'up') onUp(d[0], d[1]);
else { state.activePointer = false; state.drag = null; state.press = null; state.lastTap = null; }
});
if (cloudOn()) {
state.net.on = true;
CLOUD.init(function (err, info) {
if (err) {
state.net.err = (err && err.msg) || String(err);
state.net.ready = false;
return;
}
state.net.nick = (info && info.nick) || '';
state.net.openid = (info && info.openid) || '';
state.net.ready = true;
if (info && (info.nick || info.avatar)) {
var remote = {
nick: info.nick || '', avatar: info.avatar || '',
src: info.src || 'auto', auth: !!info.auth
};
var keepLocal = (state.me.src === 'custom' || state.me.src === 'wx') && remote.src === 'auto';
if (!keepLocal) applyProfile(remote, 'local');
}
var afterLogin = function (allowPull) {
if (allowPull && C.CLOUD.pullOnBoot) cloudPull();
inviteSync();
maybeReportInvite();
if (state.inviteCodeToBind) bindInvite(state.inviteCodeToBind);
};
if (state.wipeCloud && CLOUD.reset) {
CLOUD.reset(function (err) {
if (!err) {
state.wipeCloud = false;
rawSet(WIPE_PENDING, '');
}
afterLogin(!err);
});
} else {
if (state.wipeCloud) { state.wipeCloud = false; rawSet(WIPE_PENDING, ''); }
afterLogin(true);
}
});
}
if (env.onHide) env.onHide(function () {
saveResume();
state.running = false;
onlineSync();
state.onlineMark = 0;
state.onlineSaveT = 0;
writeLocal(true);
});
if (env.onShow) env.onShow(function () {
if (state.page === 'play' && !state.win && state.timeLeft > 0) state.running = true;
state.onlineMark = Date.now();
lastT = 0;
});
onlineRoll();
writeLocal(true);
publishFriend();
state.onlineMark = Date.now();
lastT = 0;
frame(nowMs());
}
return {
init: init,
setBoot: setBoot, bootDone: bootDone, bootTap: bootTap,
resize: resize,
state: state,
trimMemory: trimMemory,
paintShareCard: paintShareCard,
paintSharePuzzle: paintSharePuzzle,
paintShareFooter: paintShareFooter,
bindInvite: bindInvite,
openSharedLevel: openSharedLevel,
_debug: { judgeNow: judgeNow, setupLevel: setupLevel, useSet: useSet, win: win,
onDown: onDown, onMove: onMove, onUp: onUp,
w2d: w2d, h2d: h2d, runJudge: runJudge,
render: render,
autoJudge: function () { autoJudge(true); },
pickHint: pickHintPiece, slotCovered: slotCovered, useHint: useHint,
pickFreeHint: pickFreeHintPiece,
handleAt: handleDesign,
fireBtn: fireBtn, syncEnergy: syncEnergy, onlineClaim: onlineClaim,
applySkin: applySkin, grantFreeEnergy: grantFreeEnergy,
doRevive: doRevive,
grantWinAdMul: grantWinAdMul,
paintShareCard: paintShareCard, paintSharePuzzle: paintSharePuzzle,
paintShareFooter: paintShareFooter, sharePattern: sharePattern,
reviveLeft: reviveLeft, reviveMax: reviveMax,
hintAdLeft: hintAdLeft, hintAdMax: hintAdMax,
tutStageGeo: tutStageGeo, tutDemoIdx: tutDemoIdx,
adLvLeft: adLvLeft, adLvLimit: adLvLimit, adStart: adStart, adFinish: adFinish,
applyBgFx: applyBgFx, applyPieceStyle: applyPieceStyle, applySfxStyle: applySfxStyle,
initQuality: initQuality, qualityTiers: QUALITY,
doInviteShare: doInviteShare, inviteGrant: inviteGrant,
inviteHasNews: inviteHasNews, inviteNextTier: inviteNextTier,
inviteSync: inviteSync, bindInvite: bindInvite, maybeReportInvite: maybeReportInvite,
openSharedLevel: openSharedLevel, bootLanding: bootLanding,
inviteApplyCount: inviteApplyCount, inviteTiers: C.INVITE.tiers,
setInviteScroll: setInviteScroll,
onDown: onDown, onMove: onMove, onUp: onUp,
snapPiece: snapPiece, piecePoly: piecePoly,
snapNearFree: snapNearFree, snapOnOverlap: snapOnOverlap,
tierRewards: tierRewards,
pickSkinItem: pickSkinItem, buySkinItem: buySkinItem,
itemPrice: itemPrice, ownsItem: ownsItem, itemLocked: itemLocked,
grantItem: grantItem, loadShop: loadShop, seedShop: seedShop, shopKey: SHOP_KEY,
onlineSecNow: onlineSecNow, onlineTierList: onlineTierList,
onlineClaimCount: onlineClaimCount, onlineClock: onlineClock,
onlineSync: onlineSync, useHintItem: useHintItem, onlineTick: onlineTick,
onlineKey: ONLINE_KEY, loadOnline: loadOnline, writeOnline: writeOnline,
applyOnlineTo: applyOnlineTo,
timeLimitOf: timeLimitOf, heartsOf: heartsOf, totalStars: totalStars,
homeLayout: homeLayout, designH: DH,
uiScale: uiScale, uiPoint: uiPoint, fromUiPoint: fromUiPoint,
cloudPush: cloudPush, cloudPull: cloudPull, cloudRank: cloudRank,
openRank: openRank, netText: netText, go: go,
selectRankTab: selectRankTab, rankData: rankData, myStats: myStats,
weekStats: weekStats, recordWeekWin: recordWeekWin,
rankCacheKey: rankCacheKey, rankCacheOf: rankCacheOf,
rankView: rankView, rankMaxScroll: rankMaxScroll, setRankScroll: setRankScroll,
starTierIdx: starTierIdx, starTierInk: starTierInk, starTierKey: starTierKey,
weekKeyCN: weekKeyCN, dayKeyCN: dayKeyCN,
applyFriendRankInfo: applyFriendRankInfo, rankCountdown: rankCountdown,
friendStats: friendStats, publishFriend: publishFriend, friendOn: friendOn,
openFriendRank: openFriendRank, failLevel: failLevel,
friendBlit: friendBlit,
giveUp: giveUp,
hitList: function () { return hits.slice(); },
tutStep: tutStep, tutSkip: tutSkip,
saveResume: saveResume, takeResume: takeResume, clearResume: clearResume,
openLevel: openLevel, isTutLevel: isTutLevel,
runJudge: runJudge,
mergeSave: mergeSave, collectCloud: collectCloud,
meNick: meNick, applyProfile: applyProfile, profileStateText: profileStateText,
invalidateRankCaches: invalidateRankCaches,
requestProfile: requestProfile, renameProfile: renameProfile,
syncProfileButton: syncProfileButton, hideProfileButton: hideProfileButton,
profileCanAuth: profileCanAuth, drawAvatar: drawAvatar,
get LEVELS() { return LEVELS; }, get slots() { return SLOT_POS; },
get dataset() { return DS; }, get setKey() { return state.setKey; },
get COLORS() { return COL; },
rgbOf: rgbOf, relLum: relLum, contrastOf: contrastOf, bestInk: bestInk,
inkOnSurface: inkOnSurface,
get saveKey() { return SAVE_KEY; }, buildSet: buildSet,
get BRAND() { return C.BRAND; },
petalCount: function () { return state.petalScene ? state.petalScene.petals.length : 0; },
paintShareCard: paintShareCard, paintSharePuzzle: paintSharePuzzle,
paintShareFooter: paintShareFooter, sharePattern: sharePattern }
};
};
});
