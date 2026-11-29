/* 生成 v0.65 白纸拼图原型（静态 HTML，所有坐标预计算）
 * 用法：node docs/prototype/gen.js
 * 关键约定：
 *  1. 画布内 SVG 的坐标系 = 画布本地像素（不叠加 .paper 的 left/top），这是上一版整幅图下移 216px 被裁的原因。
 *  2. 题目剪影/弹窗图形必须用"整组共用一次变换"，不能每块板各自归一化（那会把 7 块板叠成爆炸星）。
 *  3. 托盘坐标用托盘本地坐标（0..300），不是屏幕绝对坐标。
 */
const fs = require('fs');
const ROOT = 'D:/User/wechat_game/leonis-koo-tangram/leonis-koo-tangram/';
global.window = undefined;
const G = require(ROOT + 'js/geom.js');
require(ROOT + 'miniprogram/js/levels.js');

const T = globalThis.TANGRAM_DATA.sets.tangram7;
const DS = T.dataset, LEVELS = T.levels, UNIT = DS.unitScale;
const LOCAL = {};
for (const id of DS.pieceOrder) LOCAL[id] = G.makeLocal(DS.pieces[id].base).map(v => [v[0] * UNIT, v[1] * UNIT]);

const LV = LEVELS.find(l => l.id === 62);
const SOL = LV.solution.map(s => ({ id: s.id, poly: G.toWorld(LOCAL[s.id], s) }));

const bb = (() => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const s of SOL) for (const v of s.poly) { a = Math.min(a, v[0]); b = Math.min(b, v[1]); c = Math.max(c, v[0]); d = Math.max(d, v[1]); } return [a, b, c, d]; })();

/* ---------- 画布：1000 世界单位 → 734px，图形居中 ---------- */
const PAPER = 734, S = PAPER / 1000;
const CX = PAPER / 2, CY = 400;
const ox = CX - (bb[2] - bb[0]) * S / 2;
const oy = CY - (bb[3] - bb[1]) * S / 2;
const px = x => (x - bb[0]) * S + ox;
const py = y => (y - bb[1]) * S + oy;

const r1 = v => (Math.round(v * 10) / 10);
const ptsStr = pts => pts.map(v => r1(v[0]) + ',' + r1(v[1])).join(' ');
const boxOf = pts => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const v of pts) { a = Math.min(a, v[0]); b = Math.min(b, v[1]); c = Math.max(c, v[0]); d = Math.max(d, v[1]); } return [a, b, c, d]; };

/* 每块各自归一化（只用于托盘槽位） */
function fitOne(pts, w, h, cx, cy) {
  const b = boxOf(pts), s = Math.min(w / (b[2] - b[0]), h / (b[3] - b[1]));
  const dx = cx - (b[0] + b[2]) / 2 * s, dy = cy - (b[1] + b[3]) / 2 * s;
  return pts.map(p => [p[0] * s + dx, p[1] * s + dy]);
}
/* 整组共用一次变换（题目剪影 / 弹窗，必须用这个） */
function fitSet(list, w, h, cx, cy) {
  const all = [].concat(...list.map(x => x.poly)), b = boxOf(all);
  const s = Math.min(w / (b[2] - b[0]), h / (b[3] - b[1]));
  const dx = cx - (b[0] + b[2]) / 2 * s, dy = cy - (b[1] + b[3]) / 2 * s;
  return list.map(x => ({ id: x.id, poly: x.poly.map(p => [p[0] * s + dx, p[1] * s + dy]) }));
}

const COLOR = id => ({ fill: DS.pieces[id].color, stroke: DS.pieces[id].stroke });
const NAME = id => DS.pieces[id].name;

/* ---------- 画布上的板件 ---------- */
function placed(ids, wrongId) {
  let out = '';
  for (const id of ids) {
    const p = SOL.find(s => s.id === id);
    const shifted = id === wrongId ? p.poly.map(v => [v[0] + 62, v[1] - 42]) : p.poly;
    const c = COLOR(id);
    const isW = id === wrongId;
    out += `<g filter="url(#drop)"><polygon points="${ptsStr(shifted.map(v => [px(v[0]), py(v[1])]))}" fill="${c.fill}" stroke="${isW ? '#E24B4A' : c.stroke}" stroke-width="${isW ? 4.5 : 2.6}" stroke-linejoin="round"/></g>`;
  }
  return out;
}

/* ---------- 差异图（栅格 → 合并成矩形） ---------- */
function raster(polys) {
  const N = 250, SUB = 3, step = 1000 / (N * SUB);
  const buf = new Uint8Array(N * N);
  for (const poly of polys) {
    const n = poly.length;
    for (let j = 0; j < N * SUB; j++) {
      const y = (j + 0.5) * step, xs = [];
      for (let i = 0; i < n; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
      }
      if (xs.length < 2) continue;
      xs.sort((m, n2) => m - n2);
      const row = (j / SUB) | 0;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        let i0 = Math.ceil(xs[k] / step - 0.5), i1 = Math.ceil(xs[k + 1] / step - 0.5) - 1;
        if (i0 < 0) i0 = 0; if (i1 > N * SUB - 1) i1 = N * SUB - 1;
        for (let t = i0; t <= i1; t++) { const idx = row * N + ((t / SUB) | 0); if (buf[idx] < 9) buf[idx]++; }
      }
    }
  }
  return buf;
}
function diffRects() {
  const N = 250;
  const targ = raster(SOL.map(s => s.poly));
  const play = raster(SOL.map(s => s.id === 'T1' ? s.poly.map(v => [v[0] + 62, v[1] - 42]) : s.poly));
  const runs = f => { const o = []; for (let y = 0; y < N; y++) { let x = 0; while (x < N) { if (!f(y * N + x)) { x++; continue; } const s0 = x; while (x < N && f(y * N + x)) x++; o.push([s0, y, x - s0]); } } return o; };
  const extra = runs(i => play[i] > 3 && targ[i] <= 3);
  const miss = runs(i => targ[i] > 3 && play[i] <= 3);
  const merge = list => { // 竖直合并等高同宽矩形，减少节点
    const map = new Map();
    for (const [x, y, w] of list) { const k = x + ':' + w; if (!map.has(k)) map.set(k, []); map.get(k).push(y); }
    const out = [];
    for (const [k, ys] of map) {
      ys.sort((a, b) => a - b);
      let st = ys[0], prev = ys[0];
      for (let i = 1; i <= ys.length; i++) {
        if (i < ys.length && ys[i] === prev + 1) { prev = ys[i]; continue; }
        const [x, w] = k.split(':').map(Number);
        out.push([x, st, w, prev - st + 1]);
        if (i < ys.length) { st = ys[i]; prev = ys[i]; }
      }
    }
    return out;
  };
  const CELL = 1000 / N;
  const toPx = list => merge(list).map(([x, y, w, h]) => [
    r1((x * CELL - bb[0]) * S + ox), r1((y * CELL - bb[1]) * S + oy),
    r1(w * CELL * S), r1(h * CELL * S)
  ]);
  return { extra: toPx(extra), miss: toPx(miss) };
}
const DIFF = diffRects();

/* ---------- 题目卡 / 弹窗 ---------- */
function cardSVG(box) {
  const set = fitSet(SOL, box.w, box.h, box.cx, box.cy);
  return set.map(p => `<polygon points="${ptsStr(p.poly)}" fill="#D9E3F0"/>`).join('');
}
const MODAL = { w: 600, x: 75, y: 268, svgTop: 116, svgH: 500, cx: 300, cy: 250 };
function modalBody() {
  const set = fitSet(SOL, 440, 400, 300, 246);
  const others = set.filter(p => p.id !== 'T1').map(p => `<polygon points="${ptsStr(p.poly)}" fill="#E6EDF7"/>`).join('');
  const t = set.find(p => p.id === 'T1');
  const c = COLOR('T1');
  const b = boxOf(t.poly);
  const gx = (b[0] + b[2]) / 2, gy = (b[1] + b[3]) / 2;
  const rad = Math.max(b[2] - b[0], b[3] - b[1]) * 0.62;
  return {
    svg: `${others}
      <polygon points="${ptsStr(t.poly)}" fill="${c.fill}" fill-opacity=".92" stroke="${c.stroke}" stroke-width="3.5" stroke-linejoin="round"/>
      <circle class="pulse" cx="${r1(gx)}" cy="${r1(gy)}" r="${r1(rad)}" fill="none" stroke="${c.stroke}" stroke-width="3.5" stroke-dasharray="10 9" opacity=".8"/>`,
    gx, gy, bottom: b[3]
  };
}

/* ---------- 起始摊放区（画布内下半部分，不再是画布外的托盘） ----------
 * 画布 = 734 × 1088；上半 734 是"拼图区"（世界 1000×1000 的 1:1 映射），
 * 下半 354 是空白纸面，7 块板开场就摊在这里，玩家自己往上拖。 */
const PAPER_H = 1180;
const STAGE_Y = 736;
const STAGE = [
  { id: 'T1', cx: 148, cy: 130, w: 246, h: 132 },
  { id: 'T2', cx: 396, cy: 130, w: 246, h: 132 },
  { id: 'S', cx: 628, cy: 130, w: 132, h: 132 },
  { id: 'P', cx: 116, cy: 310, w: 176, h: 140 },
  { id: 'T3', cx: 300, cy: 310, w: 176, h: 140 },
  { id: 'T4', cx: 462, cy: 310, w: 118, h: 118 },
  { id: 'T5', cx: 622, cy: 310, w: 176, h: 96 }
];
function staging(placedIds) {
  let out = '';
  for (const L of STAGE) {
    if (placedIds.includes(L.id)) continue;
    const p = SOL.find(s => s.id === L.id);
    const pts = fitOne(p.poly, L.w, L.h, L.cx, L.cy).map(v => [v[0], v[1] + STAGE_Y]);
    const c = COLOR(L.id);
    out += `<g filter="url(#drop)"><polygon points="${ptsStr(pts)}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="2.6" stroke-linejoin="round"/></g>`;
  }
  return out;
}

/* ---------- 图标 ---------- */
const heart = color => `<svg width="30" height="28" viewBox="0 0 24 22"><path d="M12 21C5 15.6 1.5 12.1 1.5 8.1 1.5 4.7 4.1 2 7.3 2c1.9 0 3.6.9 4.7 2.4C13.1 2.9 14.8 2 16.7 2c3.2 0 5.8 2.7 5.8 6.1 0 4-3.5 7.5-10.5 12.9z" fill="${color}"/></svg>`;
function icon(name, color) {
  const c = color || '#7A8A9C';
  const m = {
    undo: '<path d="M9 6H4V1" stroke="' + c + '" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M4 6c2-3 5.5-4 8.5-3S18 7 17.5 11" stroke="' + c + '" stroke-width="2" fill="none" stroke-linecap="round"/>',
    restart: '<path d="M4 9a6 6 0 1 1 2 6" stroke="' + c + '" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M4 4v5h5" stroke="' + c + '" stroke-width="2" fill="none" stroke-linecap="round"/>',
    menu: '<path d="M4 6h12M4 10h12M4 14h8" stroke="' + c + '" stroke-width="2" stroke-linecap="round"/>',
    bulb: '<path d="M8 15h4M8.5 17.5h3M10 3a5 5 0 0 1 3 9v2H7v-2a5 5 0 0 1 3-9z" stroke="' + c + '" stroke-width="1.9" fill="none" stroke-linejoin="round"/>',
    more: '<circle cx="5" cy="10" r="1.7" fill="' + c + '"/><circle cx="10" cy="10" r="1.7" fill="' + c + '"/><circle cx="15" cy="10" r="1.7" fill="' + c + '"/>',
    check: '<path d="M4 11l4.5 4.5L17 6" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    zoom: '<circle cx="9" cy="9" r="5" stroke="#8FA2B8" stroke-width="2" fill="none"/><path d="M13 13l4 4" stroke="#8FA2B8" stroke-width="2" stroke-linecap="round"/>'
  };
  return `<svg width="44" height="40" viewBox="0 0 20 20">${m[name]}</svg>`;
}

/* ---------- 单屏 ---------- */
function screen(o) {
  const ids = o.placed || [];
  const n = ids.length;
  const qcard = o.qcard === false ? '' : `
    <div class="qcard">
      <div class="qclip"></div>
      <svg width="172" height="158" style="position:absolute;left:14px;top:28px">${cardSVG({ w: 158, h: 140, cx: 86, cy: 80 })}</svg>
      <div class="qname">第 ${LV.id} 关 · ${LV.name}</div>
      <div class="qzoom"><svg width="15" height="15" viewBox="0 0 20 20"><circle cx="9" cy="9" r="5" stroke="#8FA2B8" stroke-width="2" fill="none"/><path d="M13 13l4 4" stroke="#8FA2B8" stroke-width="2" stroke-linecap="round"/></svg></div>
    </div>`;

  const diffLayer = o.diff ? `
    <g clip-path="url(#cpaper)">
      ${DIFF.extra.map(r => `<rect x="${r[0]}" y="${r[1]}" width="${Math.max(r[2], .6)}" height="${Math.max(r[3], .6)}" fill="rgba(226,75,74,.55)"/>`).join('')}
      ${DIFF.miss.map(r => `<rect x="${r[0]}" y="${r[1]}" width="${Math.max(r[2], .6)}" height="${Math.max(r[3], .6)}" fill="rgba(52,132,214,.42)"/>`).join('')}
    </g>` : '';

  return `<div class="screen">
    <div class="hud">
      <div class="pill coin"><span class="dot" style="background:linear-gradient(180deg,#FFD166,#F2A93B)"></span>50</div>
      <div class="pill energy"><span class="dot" style="background:linear-gradient(180deg,#8ED0FF,#4FA8E0)"></span>16/16</div>
      <div class="timer">
        <div class="hearts">${heart('#F47FA8')}${heart('#F47FA8')}${heart('#F47FA8')}</div>
        <div class="time">${o.time || '02:30'}</div>
      </div>
    </div>

    <div class="paper">
      <div class="dots"></div>
      <svg class="build" width="734" height="${PAPER_H}">
        <defs>
          <filter id="drop" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#5B4632" flood-opacity="0.18"/>
          </filter>
          <clipPath id="cpaper"><rect x="0" y="0" width="734" height="${PAPER_H}" rx="34"/></clipPath>
        </defs>
        ${placed(ids, o.wrong)}
        ${diffLayer}
        ${staging(ids)}
      </svg>
      ${qcard}
      ${o.toast ? `<div class="toast">${o.toast}</div>` : ''}
    </div>

    <div class="bar">
      <div class="tb">${icon('undo')}</div>
      <div class="tb">${icon('restart')}</div>
      <div class="tb">${icon('menu')}</div>
      <div class="tb ${o.hintOn ? 'on' : ''}">${icon('bulb', o.hintOn ? '#E08A00' : '#7A8A9C')}<span class="badge">2</span></div>
      <div class="tb">${icon('more')}</div>
    </div>
    ${o.win ? winLayer() : ''}
    ${o.overlay ? modal() : ''}
  </div>`;
}

/* 自动识别通过 → 直接结算，不需要玩家确认 */
function winLayer() {
  return `<div class="scrim soft"></div>
    <div class="win">
      <div class="wcheck">${icon('check', '#0C3E24')}</div>
      <div class="wtitle">拼对了</div>
      <div class="wsub">停手后自动识别 · 一次通过</div>
      <div class="wstars">${'★'.repeat(3)}</div>
      <div class="wbtn">下一关</div>
    </div>`;
}

function modal() {
  const m = modalBody();
  return `<div class="scrim"></div>
    <div class="modal">
      <div class="mhead">题目 · 第 ${LV.id} 关 ${LV.name}</div>
      <div class="msub">这块板要盖住图案的这里</div>
      <svg width="600" height="500" style="position:absolute;left:0;top:116px">${m.svg}</svg>
      <div class="chip" style="left:300px;top:${r1(116 + 500 + 8)}px;transform:translateX(-50%)">橙色大三角① 盖这里</div>
      <div class="mbtn">知道了</div>
      <div class="mfoot">查找道具 -1 · 剩余 1 个</div>
    </div>`;
}

const SCREENS = [
  { cap: '① 挑战开始', sub: '题目卡用卡扣挂在纸左上，7 块板直接摊在纸上，没有确认键', placed: [] },
  { cap: '② 摆上 5 块', sub: '系统不给任何对错提示，玩家也不需要点按钮', placed: ['T2', 'P', 'S', 'T3', 'T5'], time: '01:48' },
  { cap: '③ 自动判定失败 · 差异图', sub: '停手后自动判：红=拼出界 蓝=还空着，扣 3 秒并给理由', placed: ['T1', 'T2', 'P', 'S', 'T3', 'T4', 'T5'], wrong: 'T1', diff: true, time: '01:41', toast: `<span>这块放错位置了：橙色大三角①</span><span class="minus">-3s</span>` },
  { cap: '④ 查找道具 · 作用在题目上', sub: '点题目卡进浮层，指到这块板该盖哪一块区域', placed: ['T2', 'P', 'S', 'T3', 'T5', 'T4'], hintOn: true, overlay: 'piece', time: '01:37' },
  { cap: '⑤ 自动判定通过', sub: '不再需要玩家确认，停手识别通过后直接结算', placed: ['T1', 'T2', 'P', 'S', 'T3', 'T4', 'T5'], win: true, time: '01:22' }
];

const HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>方寸巧拼 · 白纸拼图玩法原型 v6</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;}
  body{background:#15161A;color:#E8EBF0;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;padding:36px 28px 60px;}
  .head{max-width:1760px;margin:0 auto 26px;}
  .head h1{font-size:17px;font-weight:500;letter-spacing:.3px;}
  .head p{font-size:13px;color:#8C93A0;line-height:1.7;margin-top:8px;max-width:960px;}
  .row{display:flex;gap:26px;max-width:1760px;margin:0 auto;overflow-x:auto;padding-bottom:14px;}
  figure{flex:0 0 auto;}
  .frame{width:375px;height:812px;border-radius:30px;overflow:hidden;background:#F6E9D4;position:relative;
         box-shadow:0 18px 44px rgba(0,0,0,.5),0 0 0 1px rgba(255,255,255,.07);}
  .screen{width:750px;height:1624px;transform:scale(.5);transform-origin:top left;position:relative;
          background:#F6E9D4;color:#2C3A4B;overflow:hidden;}
  .screen:before{content:"";position:absolute;inset:0;
     background:radial-gradient(120% 70% at 50% 0%,rgba(255,255,255,.55),rgba(255,255,255,0) 60%),
                repeating-linear-gradient(96deg,rgba(199,164,120,.05) 0 2px,rgba(199,164,120,0) 2px 9px);}
  figcaption{margin-top:12px;font-size:13px;color:#C9CEDA;text-align:center;}
  figcaption b{display:block;font-size:12px;color:#7C8494;font-weight:400;margin-top:4px;}

  .hud{position:absolute;left:0;top:0;width:750px;height:150px;}
  .pill{position:absolute;display:flex;align-items:center;gap:10px;border-radius:26px;
        background:rgba(30,40,52,.72);color:#fff;font-weight:700;font-size:28px;
        border:2.5px solid rgba(255,255,255,.5);padding:0 20px;height:52px;}
  .pill.coin{left:26px;top:22px;}
  .pill.energy{left:26px;top:80px;height:46px;font-size:24px;background:rgba(30,40,52,.6);}
  .dot{width:24px;height:24px;border-radius:50%;display:inline-block;}
  .timer{position:absolute;left:375px;top:16px;transform:translateX(-50%);text-align:center;}
  .hearts{display:flex;gap:9px;justify-content:center;height:28px;}
  .time{font-size:38px;font-weight:700;letter-spacing:1px;margin-top:10px;color:#37424F;}

  .paper{position:absolute;left:8px;top:190px;width:734px;height:${PAPER_H}px;background:#fff;border-radius:34px;
         box-shadow:0 12px 26px rgba(92,66,42,.12);overflow:hidden;border:2px solid #F0E8DB;}
  .dots{position:absolute;inset:0;
        background-image:radial-gradient(circle,rgba(44,58,75,.12) 1.6px,transparent 1.7px);
        background-size:35.2px 35.2px;background-position:17px 17px;}
  .build{position:absolute;left:0;top:0;}

  .qcard{position:absolute;left:16px;top:30px;width:200px;height:230px;background:#FCFDFF;border-radius:20px;
         border:2px solid #E9EFF7;box-shadow:0 14px 26px rgba(86,108,140,.16),0 3px 8px rgba(86,108,140,.1);}
  .qclip{position:absolute;left:72px;top:-17px;width:56px;height:32px;border-radius:12px;
         background:linear-gradient(180deg,#A7B2C0,#6B7785 52%,#4F5B69);
         box-shadow:0 6px 14px rgba(44,58,75,.32),inset 0 -2px 4px rgba(0,0,0,.28),inset 0 3px 4px rgba(255,255,255,.45);}
  .qclip:before,.qclip:after{content:"";position:absolute;top:50%;width:8px;height:8px;margin-top:-4px;border-radius:50%;
         background:radial-gradient(circle at 34% 30%,#F2F6FA,#9FAAB8);box-shadow:0 1px 2px rgba(0,0,0,.35);}
  .qclip:before{left:9px;}
  .qclip:after{right:9px;}
  .qname{position:absolute;left:0;top:192px;width:200px;text-align:center;font-size:16px;color:#8A97A8;letter-spacing:.3px;}
  .qzoom{position:absolute;right:8px;top:8px;width:28px;height:28px;border-radius:9px;background:rgba(242,246,252,.94);
         border:2px solid #fff;box-shadow:0 3px 8px rgba(92,66,42,.14);
         display:flex;align-items:center;justify-content:center;}

  .toast{position:absolute;left:50%;transform:translateX(-50%);top:700px;display:flex;align-items:center;gap:14px;
         background:rgba(38,48,60,.92);color:#fff;border-radius:22px;padding:16px 24px;font-size:23px;white-space:nowrap;
         box-shadow:0 10px 24px rgba(30,40,52,.28);}
  .toast .minus{background:rgba(255,255,255,.16);border-radius:12px;padding:4px 12px;font-size:20px;font-weight:700;}

  .bar{position:absolute;left:85px;top:1414px;display:flex;gap:20px;}
  .tb{width:100px;height:100px;border-radius:26px;background:#fff;border:2.5px solid #EDE3D2;
      box-shadow:0 6px 0 rgba(180,150,110,.22);display:flex;align-items:center;justify-content:center;position:relative;}
  .tb.on{background:#FFF4DC;border-color:#FFC94D;box-shadow:0 0 0 7px rgba(255,185,61,.22),0 6px 0 rgba(224,138,0,.25);}
  .badge{position:absolute;right:-6px;top:-6px;min-width:34px;height:34px;border-radius:17px;background:#FF7A6B;
         color:#fff;font-size:20px;font-weight:700;display:flex;align-items:center;justify-content:center;border:3px solid #fff;}

  .scrim{position:absolute;inset:0;background:rgba(44,32,22,.66);}
  .scrim.soft{background:rgba(44,32,22,.42);}

  .win{position:absolute;left:145px;top:556px;width:460px;height:480px;background:#fff;border-radius:40px;
       box-shadow:0 30px 60px rgba(0,0,0,.32);}
  .wcheck{position:absolute;left:50%;top:52px;width:112px;height:112px;margin-left:-56px;border-radius:50%;
          background:linear-gradient(180deg,#7EDFA8,#4FB87A);border:4px solid #EAF8F0;
          display:flex;align-items:center;justify-content:center;color:#0C3E24;
          box-shadow:0 10px 22px rgba(47,148,99,.3);}
  .wcheck svg{width:64px;height:58px;}
  .wtitle{position:absolute;left:0;top:190px;width:460px;text-align:center;font-size:42px;font-weight:700;color:#2C3A4B;letter-spacing:2px;}
  .wsub{position:absolute;left:0;top:252px;width:460px;text-align:center;font-size:19px;color:#8A97A8;}
  .wstars{position:absolute;left:0;top:298px;width:460px;text-align:center;font-size:44px;color:#FFB93D;letter-spacing:12px;}
  .wbtn{position:absolute;left:110px;bottom:44px;width:240px;height:76px;border-radius:38px;
        background:linear-gradient(180deg,#FFCB5C,#FFB93D);border:2.5px solid #E08A00;color:#7A4A00;
        font-size:28px;font-weight:700;display:flex;align-items:center;justify-content:center;
        box-shadow:0 7px 0 rgba(224,138,0,.25);}
  .modal{position:absolute;left:${MODAL.x}px;top:${MODAL.y}px;width:600px;height:900px;background:#fff;border-radius:40px;
         box-shadow:0 30px 60px rgba(0,0,0,.35);}
  .mhead{position:absolute;left:0;top:34px;width:600px;text-align:center;font-size:30px;font-weight:600;}
  .msub{position:absolute;left:0;top:78px;width:600px;text-align:center;font-size:19px;color:#8A97A8;}
  .mfoot{position:absolute;left:0;bottom:26px;width:600px;text-align:center;font-size:18px;color:#A7B2C2;}
  .mbtn{position:absolute;left:150px;bottom:74px;width:300px;height:74px;border-radius:37px;
        background:linear-gradient(180deg,#FFCB5C,#FFB93D);border:2.5px solid #E08A00;color:#7A4A00;
        font-size:28px;font-weight:700;display:flex;align-items:center;justify-content:center;
        box-shadow:0 7px 0 rgba(224,138,0,.25);}
  .chip{position:absolute;background:#2C3A4B;color:#fff;border-radius:16px;padding:14px 22px;font-size:21px;white-space:nowrap;}
  @keyframes pulse{0%,100%{opacity:.85;transform:scale(1);}50%{opacity:.3;transform:scale(1.1);}}
  .pulse{animation:pulse 1.6s ease-in-out infinite;transform-box:fill-box;transform-origin:center;}
</style>
</head>
<body>
<div class="head">
  <h1>方寸巧拼 · 白纸拼图（自由拼）关卡页原型 v6</h1>
  <p>用第 ${LV.id} 关「${LV.name}」的真实解算数据绘制：画布上的 7 块板、题目卡剪影、失败差异图全部由 <code>lv.solution</code> + <code>geom.toWorld</code> 换算。v6 去掉了「确认拼图」——玩家停手约 0.6 秒后系统自动判定，通过就直接进结算，失败才弹差异图和理由；题目卡回到纸内左上角，改用金属卡扣「挂」在纸上（不再是胶带粘贴）。上半 734×734 仍是 1000×1000 世界单位的 1:1 映射，判定尺度不变。</p>
</div>
<div class="row" id="row"></div>
<script>
const SCREENS = ${JSON.stringify(SCREENS.map(s => ({ ...s, html: screen(s) })))};
document.getElementById('row').innerHTML = SCREENS.map(s => \`
  <figure>
    <div class="frame">\${s.html}</div>
    <figcaption>\${s.cap}<b>\${s.sub}</b></figcaption>
  </figure>\`).join('');
</script>
</body>
</html>`;

const OUT = ROOT + 'docs/prototype/v0.65-白纸拼图原型.html';
fs.writeFileSync(OUT, HTML, 'utf8');

/* ---------- 自检 ---------- */
const all = [];
for (const s of SOL) for (const v of s.poly) all.push([px(v[0]), py(v[1])]);
const bx = boxOf(all);
console.log('关卡', LV.id, LV.name, '世界包围盒', bb.map(r1));
console.log('画布内包围盒 x', r1(bx[0]), r1(bx[2]), ' y', r1(bx[1]), r1(bx[3]), '(画布 734×734)');
console.log('越界?', bx[0] < 0 || bx[1] < 0 || bx[2] > 734 || bx[3] > 734);
const card = { x: 16, y: 30, w: 200, h: 230 };
for (const s of SOL) {
  const b = boxOf(s.poly.map(v => [px(v[0]), py(v[1])]));
  const hit = !(b[2] < card.x || b[0] > card.x + card.w || b[3] < card.y || b[1] > card.y + card.h);
  if (hit) console.log('  ! 板', s.id, '与题目卡重叠', b.map(r1));
}
console.log('差异矩形 extra', DIFF.extra.length, ' miss', DIFF.miss.length);
console.log('输出', OUT, HTML.length, 'bytes');
console.log('含 NaN?', /NaN/.test(HTML), ' 含 undefined?', /undefined/.test(HTML));
