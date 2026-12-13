/* 从 js/config.js 生成开放数据域的行版式（单一源）
 *
 * 为什么要有这个工具（用户 12/10 第四次：「三榜的布局、五角星、数字颜色、
 * 一二三名奖牌都要统一」）：
 *   好友榜画在开放数据域里 —— 那是个独立 JS 环境，读不到主域 config，
 *   于是 v0.65 起就在子域里**手抄了一份**行版式。抄完就漂移：
 *   星图标尺寸差 9%、落点右移 r/2、高亮描边颜色不一样、奖牌被画布左边界切……
 *   每一版都在「补一次」，补完下次又忘了另一边。
 *
 *   现在反过来：`js/config.js` 的 `RANK.list.row` 是唯一来源，
 *   本工具把同一组数**生成**成子域 index.js 里的 LAYOUT 块。
 *   子域手改那个块 → `node tools/gen_odc_layout.js --check` 立刻报错。
 *
 * 用法：
 *   node tools/gen_odc_layout.js            重写子域的 LAYOUT 块
 *   node tools/gen_odc_layout.js --check    只校验（CI / runall 用），不一致退出码 1
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const TARGET = path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js');

const BEGIN = '/* ==== LAYOUT:BEGIN（由 tools/gen_odc_layout.js 从 js/config.js 生成，勿手改） ==== */';
const END = '/* ==== LAYOUT:END ==== */';

/* 人类可读的 JSON：数字/字符串数组压成一行，其它按 2 空格展开。
 * （纯 JSON.stringify 会把 starTier / starInk 拆成每行一个数，diff 时很难看） */
function fmt(v, ind) {
  ind = ind || '';
  const pad = ind + '  ';
  if (Array.isArray(v)) {
    const flat = v.every((x) => typeof x !== 'object' || x === null);
    if (flat) return '[' + v.map((x) => JSON.stringify(x)).join(', ') + ']';
    return '[\n' + v.map((x) => pad + fmt(x, pad)).join(',\n') + '\n' + ind + ']';
  }
  if (v && typeof v === 'object') {
    const ks = Object.keys(v);
    return '{\n' + ks.map((k) => pad + JSON.stringify(k) + ': ' + fmt(v[k], pad)).join(',\n') +
      '\n' + ind + '}';
  }
  return JSON.stringify(v);
}

function build() {
  const R = CFG.RANK || {};
  const L = R.list || {};
  const row = L.row || {};
  const bar = R.bar || {};
  const tier = (R.starTier && (R.starTier[0] || R.starTier['0'])) || [200, 100, 40];
  const ink = R.starInk || ['#95580B', '#5E6A78', '#96522A', '#77654E'];
  const pad = (R.friend && R.friend.pad) || 0;
  /* v0.127：好友榜「我的名次」卡改成子域画（只有子域知道我在好友里第几），
   * 卡内几何同样从 config 生成 —— 主域 renderMyRankCard 读同一组数。 */
  const mine = R.mine || {};
  const cardHint = (R.friend && R.friend.cardHint) || '';
  /* 字体族也要同一串 —— 主域 font() 用的是 C.FONT.body，
   * 子域原来自己写了一份（少了 "Heiti SC" 这一档），字宽细差一点，
   * 「两榜看起来不一样」有一部分就是字导致的。 */
  const fam = (CFG.FONT && CFG.FONT.body) || '"PingFang SC","Microsoft YaHei",sans-serif';

  /* 只把子域真正要用的数写进去；顺序固定，diff 才可读 */
  const out = {
    w: L.w, h: L.h, rowH: L.rowH, step: L.step, rows: L.rows,
    pad: pad,
    row: {
      rankCx: row.rankCx, avaCx: row.avaCx, nameX: row.nameX,
      avaR: row.avaR, medalH: row.medalH,
      nameSize: row.nameSize, subSize: row.subSize,
      valSize: row.valSize, rankSize: row.rankSize,
      nameDy: row.nameDy, subDy: row.subDy,
      starR: row.starR, starBox: row.starBox,
      vRight: row.vRight, nameMax: row.nameMax, radius: row.radius
    },
    starTier: tier,
    starInk: ink,
    bar: { x: bar.x, w: bar.w, pad: bar.pad },
    mine: { h: mine.h, row: mine.row || {} },
    cardHint: cardHint,
    font: fam
  };

  const body = [
    BEGIN,
    'var LAYOUT = ' + fmt(out) + ';',
    '',
    '/* 子域内部沿用的短名（旧代码里到处是 L.xxx / TIER / STAR_BOX） */',
    'var L = { w: LAYOUT.w, h: LAYOUT.h, rowH: LAYOUT.rowH, step: LAYOUT.step, rows: LAYOUT.rows };',
    'var ROWR = LAYOUT.row;',
    'var TIER = LAYOUT.starTier;',
    'var STAR_BOX = LAYOUT.row.starBox;',
    'var MINE = LAYOUT.mine;',        // v0.127：「我的名次」卡（子域负责画）
    END
  ].join('\n');

  return { block: body, layout: out };
}

function readTarget() {
  return fs.readFileSync(TARGET, 'utf8');
}

function splice(src, block) {
  const i = src.indexOf(BEGIN);
  const j = src.indexOf(END);
  if (i < 0 || j < 0 || j < i) {
    throw new Error('子域里找不到 LAYOUT 生成块标记（BEGIN/END）—— 先手工补上两个标记');
  }
  return src.slice(0, i) + block + src.slice(j + END.length);
}

function main() {
  const check = process.argv.indexOf('--check') >= 0;
  const { block, layout } = build();
  const src = readTarget();
  const next = splice(src, block);
  if (check) {
    /* Windows 工作副本是 CRLF（.gitattributes 的 eol=crlf），而生成块是 LF，
     * 直接比字符串会把「完全一致」判成不一致。比对前统一换行符。 */
    const norm = (s) => String(s).replace(/\r\n/g, '\n');
    if (norm(next) !== norm(src)) {
      console.error('[x] 开放数据域的行版式与 js/config.js 不一致 —— 跑 node tools/gen_odc_layout.js 重新生成');
      /* 指出第一处差异，便于排查 */
      const a = norm(src).split('\n'), b = norm(next).split('\n');
      for (let k = 0; k < Math.max(a.length, b.length); k++) {
        if (a[k] !== b[k]) {
          console.error('   首个差异在子域第 ' + (k + 1) + ' 行：');
          console.error('     现在: ' + String(a[k]).trim());
          console.error('     应为: ' + String(b[k]).trim());
          break;
        }
      }
      process.exit(1);
    }
    console.log('[OK] 开放数据域行版式与 config 一致（' + TARGET.replace(ROOT + path.sep, '') + '）');
    return;
  }
  if (next !== src) {
    fs.writeFileSync(TARGET, next, 'utf8');
    console.log('[OK] 已从 config 生成子域行版式 → ' + TARGET.replace(ROOT + path.sep, ''));
  } else {
    console.log('[OK] 子域行版式已是最新');
  }
  return layout;
}

module.exports = { build, splice, main, BEGIN, END, TARGET };

if (require.main === module) main();
