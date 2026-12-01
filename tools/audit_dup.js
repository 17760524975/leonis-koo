/* 关卡查重：找出「图案几乎是同一个」的关卡（用户实测：七巧板几何章第 5、6 关一样）
 * 用法：node tools/audit_dup.js [阈值]
 *
 * 判定：两关的剪影栅格化成 96×96 的掩码（平移无关，用各自 bbox 归一化），
 * 算 IoU；IoU ≥ 阈值就算重复。旋转/镜像不归一 —— 玩家看到的是同一个朝向的形。
 *
 * 阈值为什么是 0.90 而不是 0.97：v0.75 那对「看起来一模一样」的第 5、6 关，实测 IoU 只有 90.01%
 * （顶边差 23 个单位 + 多插一个共线点，但 bbox 归一化会把这点差异放大）。
 * 反过来字母 B(21) 与 D(23) 的 IoU 是 93.59% —— 数字上更像，实际是两个不同的字母。
 * 所以这个工具只负责「按相似度排队」，最终是不是重复要人眼看。
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));

const TH = +(process.argv[2] || 0.9);
const N = 96;
const SETS = global.TANGRAM_SETS || global.SETS;

function maskOf(outline) {
  const bb = G.bbox([outline]);
  const bw = bb[2] - bb[0], bh = bb[3] - bb[1];
  const s = Math.min((N - 2) / bw, (N - 2) / bh);
  const ox = (N - bw * s) / 2, oy = (N - bh * s) / 2;
  const m = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const px = (i + 0.5 - ox) / s + bb[0], py = (j + 0.5 - oy) / s + bb[1];
      if (G.pointInPoly([px, py], outline)) m[j * N + i] = 1;
    }
  }
  return m;
}
function iou(a, b) {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) inter++;
    if (a[i] || b[i]) uni++;
  }
  return uni ? inter / uni : 0;
}

let total = 0;
Object.keys(SETS).forEach(function (key) {
  const set = SETS[key], levels = set.levels;
  const masks = levels.map(function (lv) { return maskOf(lv.outline); });
  const hits = [];
  for (let i = 0; i < levels.length; i++) {
    for (let j = i + 1; j < levels.length; j++) {
      const v = iou(masks[i], masks[j]);
      if (v >= TH) hits.push({ a: levels[i], b: levels[j], v: v });
    }
  }
  console.log('\n=== ' + key + '（' + levels.length + ' 关，阈值 IoU ≥ ' + TH + '）===');
  if (!hits.length) { console.log('  无（IoU ≥ ' + TH + '）'); return; }
  hits.sort(function (x, y) { return y.v - x.v; });
  console.log('  共 ' + hits.length + ' 对，按相似度排序（前 6 对人工复核）：');
  hits.forEach(function (h) {
    const pa = h.a.outline.length, pb = h.b.outline.length;
    console.log('  第' + String(h.a.id).padStart(2) + '关 ' + String(h.a.name || '').padEnd(6) +
      ' ↔ 第' + String(h.b.id).padStart(2) + '关 ' + String(h.b.name || '').padEnd(6) +
      '  IoU ' + (h.v * 100).toFixed(2) + '%' +
      (pa !== pb ? '   （顶点数不同：' + pa + ' vs ' + pb + '，但看起来是同一个形）' : ''));
    total++;
  });
});
console.log('\n合计 ' + total + ' 对候选' + (total ? ' · 需人工复核' : ' · 干净'));
