/* 生成 v0.112 试听对比页（一次性工具）
 * 把候选 wav 与通关琶音都内嵌成 base64 —— file:// 打开时最稳，不依赖相对路径授权。
 * 用法：node tools/audiokit/audition.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const CAND = path.join(ROOT, 'tools', 'out', 'cand');
const OUT = path.join(CAND, 'audition.html');

const LIST = [
  ['cur_ana',   '童声 Ana（v0.111 现役）', 'en-US-AnaNeural',     '+0%',  '+0Hz',  'Cute 标签，但起音 80ms，是「软软地说」'],
  ['emma',      'Emma',                     'en-US-EmmaNeural',    '+10%', '+12Hz', 'Cheerful 标签，起音 7.9ms'],
  ['emma_fast', 'Emma 提速版（已装上）',      'en-US-EmmaNeural',    '+18%', '+20Hz', '起音 7.8ms，455ms，综合最优'],
  ['emma_max',  'Emma 极限版',               'en-US-EmmaNeural',    '+25%', '+25Hz', '429ms，更冲，但可能听着急'],
  ['aria',      'Aria',                      'en-US-AriaNeural',    '+14%', '+18Hz', 'Positive 标签，起伏最大'],
  ['maisie',    'Maisie（英音童声）',         'en-GB-MaisieNeural',  '+8%',  '+10Hz', '421Hz 最高最亮，但语调平'],
  ['libby',     'Libby（英音童声）',          'en-GB-LibbyNeural',   '+8%',  '+10Hz', '261Hz，偏轻'],
  ['ana_up',    '童声 Ana 提速提调',          'en-US-AnaNeural',     '+12%', '+18Hz', '音高救起来了，起音仍 96ms'],
  ['ana_fast',  '童声 Ana 推到极限',          'en-US-AnaNeural',     '+25%', '+20Hz', '起音仍 85ms —— 这条证明童声救不回来'],
  ['roger',     'Roger（成年男声）',          'en-US-RogerNeural',   '+10%', '+15Hz', 'Lively 标签，起伏 1.65 最大，但像主播'],
];

const b64 = p => 'data:audio/wav;base64,' + fs.readFileSync(p).toString('base64');
const winB64 = b64(path.join(ROOT, 'miniprogram/assets/audio/sfx_win.wav'));

/* 指标由 sfx_cand.py 实量得出，这里硬写只为展示；数字变了不影响试听 */
const METRIC = {
  cur_ana: 'F0 356Hz · 起音 80ms · 633ms',
  emma: 'F0 353Hz · 起音 7.9ms · 488ms',
  emma_fast: 'F0 364Hz · 起音 7.8ms · 455ms',
  emma_max: 'F0 364Hz · 起音 7.5ms · 429ms',
  aria: 'F0 304Hz · 起音 28ms · 498ms',
  maisie: 'F0 421Hz · 起音 100ms · 432ms',
  libby: 'F0 261Hz · 起音 48ms · 548ms',
  ana_up: 'F0 393Hz · 起音 96ms · 570ms',
  ana_fast: 'F0 407Hz · 起音 85ms · 519ms',
  roger: 'F0 258Hz · 起音 53ms · 360ms',
};

const rows = LIST.map(([key, label, voice, rate, pitch, note], i) => {
  const wav = path.join(CAND, key + '.wav');
  if (!fs.existsSync(wav)) return '';
  return `<div class="row${key === 'emma_fast' ? ' cur' : ''}" data-key="${key}">
    <div class="idx">${String(i + 1).padStart(2, '0')}</div>
    <div class="meta">
      <div class="name">${label}${key === 'emma_fast' ? '<span class="tag">已装</span>' : ''}</div>
      <div class="sub"><code>${voice}</code> · rate ${rate} · pitch ${pitch}</div>
      <div class="num">${METRIC[key] || ''}</div>
      <div class="note">${note}</div>
    </div>
    <div class="btns">
      <button data-play="${key}">单独听</button>
      <button data-game="${key}" class="ghost">游戏里听</button>
    </div>
    <div class="bar"><i></i></div>
  </div>`;
}).join('\n');

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>v0.112 Perfect! 音色试听</title>
<style>
  :root{
    --paper:#FBF6EC; --card:#FFFFFF; --ink:#3A3025; --sub:#8A7C68;
    --line:#E8DFCE; --accent:#E2703A; --accent2:#C9552A; --soft:#FDF0E4;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--paper);color:var(--ink);
    font:15px/1.55 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
    padding:32px 20px 64px}
  .wrap{max-width:820px;margin:0 auto}
  h1{font-size:24px;margin:0 0 6px;letter-spacing:.5px}
  .lead{color:var(--sub);margin:0 0 4px}
  .lead b{color:var(--accent2)}
  .hint{background:var(--soft);border-left:3px solid var(--accent);
    padding:10px 14px;border-radius:6px;color:#6F5F4C;font-size:13.5px;margin:18px 0 26px}
  .row{display:grid;grid-template-columns:38px 1fr auto;gap:14px;align-items:center;
    background:var(--card);border:1px solid var(--line);border-radius:12px;
    padding:14px 16px;margin-bottom:10px;position:relative;overflow:hidden}
  .row.cur{border-color:var(--accent);box-shadow:0 0 0 2px rgba(226,112,58,.14)}
  .idx{font:600 13px/1 ui-monospace,monospace;color:var(--sub)}
  .name{font-weight:650;font-size:16px}
  .tag{display:inline-block;margin-left:8px;font-size:11px;font-weight:600;
    color:#fff;background:var(--accent);border-radius:20px;padding:2px 8px;vertical-align:2px}
  .sub{color:var(--sub);font-size:12.5px;margin-top:2px}
  .sub code{background:#F4EEE3;padding:1px 5px;border-radius:4px}
  .num{color:var(--accent2);font:600 12.5px/1.5 ui-monospace,monospace;margin-top:3px}
  .note{color:#94856F;font-size:12.5px;margin-top:1px}
  .btns{display:flex;flex-direction:column;gap:6px}
  button{font:600 13px/1 inherit;padding:9px 16px;border-radius:9px;cursor:pointer;
    border:1px solid var(--accent);background:var(--accent);color:#fff;transition:.15s}
  button:hover{background:var(--accent2);border-color:var(--accent2)}
  button.ghost{background:transparent;color:var(--accent2)}
  button.ghost:hover{background:var(--soft)}
  button:active{transform:scale(.97)}
  .bar{position:absolute;left:0;bottom:0;height:3px;width:100%;background:transparent}
  .bar i{display:block;height:100%;width:0;background:var(--accent);opacity:.55}
  .row.on .bar i{animation:grow var(--d,0.5s) linear forwards}
  @keyframes grow{from{width:0}to{width:100%}}
  .foot{margin-top:26px;color:var(--sub);font-size:12.5px;line-height:1.7}
  .foot code{background:#F4EEE3;padding:1px 5px;border-radius:4px}
</style></head><body><div class="wrap">
<h1>「Perfect!」音色试听 · v0.112</h1>
<p class="lead">你要的是「更欢快、更能带动情绪」。听感只能由你决定 —— 这里放全部候选。</p>
<div class="hint">
  <b>建议先点每行的「游戏里听」</b>：它会先响通关琶音，430ms 后人声进来，跟你实际通关听到的一模一样。
  单独听容易挑到「好听但不合用」的 —— 真实场景里人声是叠在琶音上的，900ms 后结算面板才压上来。
</div>
${rows}
<div class="foot">
  已装的是 <b>03 Emma 提速版</b>（<code>--voice en-US-EmmaNeural --rate "+18%" --pitch "+20Hz"</code>，455ms）。<br>
  想换哪个直接说编号即可，我改一行命令重生成素材、重算起播点与增益、跑回归。<br>
  客观指标只作参考：真正拉开差距的是<b>起音速度</b> —— 童声 Ana 要 80ms 才到峰值（像温和地说），
  Emma 只要 7.8ms（像喊出来），这是「带不动情绪」的物理原因。
</div>
<script>
const SRC = ${JSON.stringify(Object.fromEntries(LIST.map(([k]) => [k, b64(path.join(CAND, k + '.wav'))])))};
const WIN = ${JSON.stringify(winB64)};
// 与 config.js 一致：sfx_win 0.95 / sfx_perfect 0.95 / sfx_yes 1.00 / 起播 430ms
const GAIN = {win: 0.95, perfect: 0.95};
const AT = 430;
const cache = {};
function A(src, gain) {
  if (!cache[src]) cache[src] = new Audio(src);
  const a = cache[src].cloneNode();
  a.src = src; a.volume = gain; return a;
}
function mark(key, ms) {
  const row = document.querySelector('.row[data-key="' + key + '"]');
  if (!row) return;
  row.classList.remove('on');
  void row.offsetWidth;
  row.style.setProperty('--d', ms + 'ms');
  row.classList.add('on');
  setTimeout(() => row.classList.remove('on'), ms + 100);
}
document.addEventListener('click', e => {
  const solo = e.target.dataset.play, game = e.target.dataset.game;
  if (solo) {
    A(SRC[solo], GAIN.perfect).play();
    mark(solo, 455);
  }
  if (game) {
    A(WIN, GAIN.win).play();
    setTimeout(() => A(SRC[game], GAIN.perfect).play(), AT);
    mark(game, 1200);
  }
});
</script></div></body></html>`;

fs.writeFileSync(OUT, html, 'utf8');
console.log('  ' + path.relative(ROOT, OUT) + '  ' + (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');
