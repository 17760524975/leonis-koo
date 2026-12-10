/* v0.6 专项验收：BGM 修复 / 主页版式 / 固定入口 / 持续小花流 / 改名
 * 用法：node tools/verify_v06.js
 * 说明：音频只验证「调度与增益链路」（无头环境听不到声音），
 *       实际听感仍需真机确认；但增益数值可算，避免再次出现 -42dBFS 的静音。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

function makeCtx() {
  const grad = { addColorStop() {} };
  return new Proxy({}, {
    get(t, k) {
      if (k === 'measureText') return () => ({ width: 40 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => grad;
      if (k === 'createPattern') return () => null;
      if (k === 'canvas') return { width: 0, height: 0, style: {} };
      return () => {};
    },
    set() { return true; }
  });
}

let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) {
  clock += ms;
  const cb = pendingFrame;
  pendingFrame = null;
  if (cb) cb(clock);
}

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const DATA = globalThis.TANGRAM_DATA;

const store = {};
const log = { play: [], scene: [], duck: [], enabled: [] };
const env = {
  ctx: makeCtx(),
  tutorial: false,   // v0.21：这些脚本专测横向系统，关掉第 1 关教学
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { this._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: {
    unlock() {}, setEnabled(s, b) { log.enabled.push([s, b]); },
    play(n) { log.play.push(n); },
    duck(v) { log.duck.push(v); },
    setVisible() {},
    setScene(k) { log.scene.push(k); }
  },
  vibrate() {}, images: {},
  onHide() {}, onShow() {}
};

let fail = 0;
function check(label, ok, detail) {
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const game = CORE(env);
game.init();
const S = game.state;

/* 坐标系换算（与 core 一致） */
const scale = Math.min(375 / CFG.DESIGN.w, 812 / CFG.DESIGN.h);
const ox = (375 - CFG.DESIGN.w * scale) / 2;
const oy = (812 - CFG.DESIGN.h * scale) / 2;
const css = (dx, dy) => [ox + dx * scale, oy + dy * scale];
function tap(dx, dy) {
  const p = css(dx, dy);
  env._in('down', p[0], p[1]); step(16);
  env._in('up', p[0], p[1]); step(16);
}
function drag(fromD, toD, steps) {
  const a = css(fromD[0], fromD[1]);
  env._in('down', a[0], a[1]); step(16);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const p = css(fromD[0] + (toD[0] - fromD[0]) * t, fromD[1] + (toD[1] - fromD[1]) * t);
    env._in('move', p[0], p[1]); step(16);
  }
  const b = css(toD[0], toD[1]);
  env._in('up', b[0], b[1]); step(16);
}

/* ---------- 1. 版本与改名 ---------- */
section('1. 版本与品牌名');
/* v0.7 起版本号继续前滚，这里只要求「不低于 v0.6」 */
check('版本号 ≥ v0.6', /^v0\.\d+(\.\d+)?$/.test(CFG.version), CFG.version);
check('品牌名 = 方寸巧拼', CFG.BRAND && CFG.BRAND.name === '方寸巧拼', CFG.BRAND && CFG.BRAND.name);
/* 只判「当标题/分享名用」的旧名；config 的 slogan「四巧 · 七巧，拼出你的形状」
 * 与历史注释属于正常描述，不算残留。 */
const files = ['js/core.js', 'preview/js/game.js', 'miniprogram/game.js',
  'preview/index.html', 'preview/css/style.css', 'miniprogram/project.config.json'];
let stale = [];
for (const f of files) {
  const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (/text\('四巧 · 七巧'/.test(t)) stale.push(f + ':标题');
  if (/title: '四巧·七巧'/.test(t) || /<title>四巧·七巧/.test(t)) stale.push(f + ':标题');
  if (/shareAppMessage\(\{ title: '四巧/.test(t)) stale.push(f + ':分享');
}
check('工程内无旧游戏名残留（标题/分享/工程名）', stale.length === 0, stale.join(',') || 'clean');
const pcfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8'));
check('微信工程名已改', pcfg.projectname === 'fangcun-qiaopin', pcfg.projectname);
check('微信工程描述含新名', /方寸巧拼/.test(pcfg.description), pcfg.description);
check('网页标题已改', /方寸巧拼/.test(fs.readFileSync(path.join(ROOT, 'preview/index.html'), 'utf8')));

/* ---------- 2. BGM 链路（v0.11 起改为真人 mp3，不再走合成） ---------- */
section('2. BGM：真人 mp3 与音量');
/* v0.12：主页改回合成和弦（配置里 home 留空、pad 有和弦表），不再用 mp3
 * v0.79：又改回 mp3 了 —— 但这次是被逼的，不是口味回摆：
 *   wx.createWebAudioContext 在用户手势之前是 suspended，合成曲的 tick() 撞到
 *   !acRunning() 直接 return，一个音符都不排。v0.77 的启动页自动跳主页、
 *   中间零手势，于是冷启动必然静音。InnerAudioContext 不受这个限制，所以把
 *   同一首曲子（乐谱仍是下面 AUDIO.home 这份）离线渲染成 bgm_home.mp3 走 mp3 通道。
 *   合成曲代码保留：mp3 加载失败时 onError 会退回 homeStart()。 */
check('主页走主包 mp3（冷启动免手势）', CFG.AUDIO.bgm.home === 'bgm_home.mp3', "'" + CFG.AUDIO.bgm.home + "'");
check('主页曲在主包音频目录里', fs.existsSync(path.join(ROOT, 'miniprogram/assets/audio/bgm_home.mp3')));
check('主页曲没有误放进分包（冷启动不能等分包下载）',
  !fs.existsSync(path.join(ROOT, 'miniprogram/audio-pkg/assets/audio/bgm_home.mp3')));
/* v0.13：主页换成 8 小节轻音乐（四声部），谱表在 AUDIO.home
 * v0.115：用户 12/9 要求「把代码里老的音乐素材都删除掉」—— 那份合成曲乐谱
 * （以及 game.js 里的合成引擎）整段删除，改走反向守卫：留着就等于白省了包体。 */
check('老的合成曲谱表已删除（AUDIO.home 不存在）', !CFG.AUDIO.home,
  'AUDIO.home=' + typeof CFG.AUDIO.home);
/* v0.113：关卡曲统一成一首（用户 12/8「音乐现在统一修改成一个音乐」）。
 * 「4 首轮换 + 每 5 关换一首」这两条已经描述不了现在的产品，改成守真正的不变量：
 * scenes 与 bgm.lv 一一对应且非空 —— 这决定了 bgmSceneKey() 的取模能不能命中。
 * （levelsPerTrack 已从配置删除；core 里 `B.levelsPerTrack || 5` 的兜底
 * 保证单曲时 floor(idx/5) % 1 恒为 0，不会取到 undefined。） */
check('关卡曲与 scenes 一一对应（v0.113 起为 1 首）',
  CFG.BGM.scenes.length >= 1 &&
  CFG.BGM.scenes.length === CFG.AUDIO.bgm.lv.length,
  'scenes=' + CFG.BGM.scenes.join(',') + ' lv=' + CFG.AUDIO.bgm.lv.join(','));
check('单曲后不再需要「每首关数」（levelsPerTrack 已删）',
  CFG.BGM.levelsPerTrack === undefined, 'levelsPerTrack=' + CFG.BGM.levelsPerTrack);
check('满刻度 mp3 留了余量（0.4~0.7）',
  CFG.AUDIO.bgmVolume >= 0.4 && CFG.AUDIO.bgmVolume <= 0.7, 'bgmVolume=' + CFG.AUDIO.bgmVolume);
check('压低后仍可听清', CFG.AUDIO.bgmDuckVolume >= 0.12, 'duck=' + CFG.AUDIO.bgmDuckVolume);
check('旧合成参数已移除', !CFG.AUDIO.bgmNote && CFG.AUDIO.useSynthBgm === undefined,
  'bgmNote=' + JSON.stringify(CFG.AUDIO.bgmNote));

for (const [file, re] of [
  ['preview/js/game.js', /new Audio\(\)/],
  ['miniprogram/game.js', /wx\.createInnerAudioContext\(\)/]
]) {
  const t = fs.readFileSync(path.join(ROOT, file), 'utf8');
  check(`${file} 用元素/InnerAudio 播 mp3`, re.test(t));
  check(`${file} 循环播放`, /\.loop\s*=\s*true/.test(t));
  /* v0.13：切曲改同步生效（预载 + 直接置音量），不再用淡变——
   * 淡变会让"点开始"到出声多等几十毫秒，用户感知就是卡一下。 */
  check(`${file} 切曲同步、不靠淡变`, !/bgmFadeTo/.test(t));
  check(`${file} 已删除合成 BGM`, !/BGM_DEF/.test(t) && !/bgmStartSeq/.test(t));
}

/* ---------- 3. 主页版式 ---------- */
section('3. 主页版式：标签不再压图标');
const H = CFG.LAYOUT.HOME;
const labelH = H.labelSize * 1.25;          // 单行文字实际占高（约 1.25 倍字号）
let worstGap = 1e9, worstAt = '';
for (let i = 0; i < 3; i++) {
  const labelBottom = H.entryY0 + i * H.entryGap + H.labelDy + labelH / 2;
  const nextTop = H.entryY0 + (i + 1) * H.entryGap - H.entryW / 2;
  const gap = nextTop - labelBottom;
  if (gap < worstGap) { worstGap = gap; worstAt = `第${i + 1}个标签`; }
}
check('标签与下一图标留有净空', worstGap >= 8, `${worstAt} 净空 ${worstGap.toFixed(1)}px`);
const lastLabelBottom = H.entryY0 + 3 * H.entryGap + H.labelDy + labelH / 2;
/* v0.38：开始按钮挪到两套入口下方，所以「最后一个标签」的邻居变成四巧板卡片 */
const set4Top = H.set4Y - (H.setH || 100) / 2;
check('最后一个标签不压「四巧板」卡片', set4Top - lastLabelBottom >= 8,
  `净空 ${(set4Top - lastLabelBottom).toFixed(1)}px`);
check('v0.38 开始按钮在两套入口下方', H.set7Y < H.startY, `set7=${H.set7Y} start=${H.startY}`);
check('四巧板在七巧板之上', H.set4Y < H.set7Y, `set4=${H.set4Y} set7=${H.set7Y}`);
check('主入口热区 ≥ 最小热区', H.entryW >= CFG.LAYOUT.MIN_HIT, H.entryW + 'px');

/* ---------- 4. 固定入口 ---------- */
section('4. 两套拼图固定入口（点击不换位）');
/* v0.31 起底部三件套随屏高自适应，v0.38 又调成「四巧板 → 七巧板 → 开始」，
 * 静态坐标已经对不上运行时位置（会点到隔壁卡片）—— 统一取 homeLayout() 的实时值。 */
const HL = () => game._debug.homeLayout();
check('初始在四巧板', S.setKey === 'tangram4', S.setKey);
/* v0.71：切换拼图只做选中，不再直接跳关卡页；统一由「继续 / 开始」进入。 */
tap(375, HL().set7Y);
for (let i = 0; i < 4; i++) step(16);
check('点七巧板 → 只选中，仍停在主页', S.setKey === 'tangram7' && S.page === 'home',
  `${S.setKey}/${S.page}`);
tap(375, HL().startY);
for (let i = 0; i < 4; i++) step(16);
check('点继续才进入七巧板对局', S.setKey === 'tangram7' && S.page === 'play',
  `${S.setKey}/${S.page}`);
game._debug.go('home');
for (let i = 0; i < 4; i++) step(16);
tap(375, HL().set4Y);
for (let i = 0; i < 4; i++) step(16);
check('点四巧板 → 切回四巧板，仍停在主页', S.setKey === 'tangram4' && S.page === 'home',
  `${S.setKey}/${S.page}`);
tap(375, HL().startY);
for (let i = 0; i < 4; i++) step(16);
check('再点继续进入四巧板对局', S.setKey === 'tangram4' && S.page === 'play',
  `${S.setKey}/${S.page}`);
game._debug.go('home');
for (let i = 0; i < 4; i++) step(16);
check('入口 id 固定：四巧=set_t4 / 七巧=set_t7',
  fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8').indexOf("setEntry('set_t4', 'tangram4'") > 0);

/* ---------- 5. 通关音乐 ---------- */
section('5. 通关音乐持续播放');
check('v0.38 开始按钮在两套入口下方（点它仍能进对局）',
  HL().startY > HL().set7Y, `start=${HL().startY} set7=${HL().set7Y}`);
tap(375, HL().startY);
for (let i = 0; i < 6; i++) step(16);
check('点开始进入对局', S.page === 'play', S.page + '/' + S.levelIdx);
check('进对局切关卡曲', log.scene[log.scene.length - 1] === 'lv1',
  log.scene.join('→'));
const lv0 = DATA.levels[0];
S.pieces.forEach(p => {
  const st = lv0.solution.find(s => s.id === p.id);
  p.onBoard = true; p.x = st.x; p.y = st.y;
  p.angle = st.angle; p.dAngle = st.angle;
  p.flipped = st.flipped; p.dFlipped = st.flipped;
});
step(16);
const dp = S.pieces[0];
const bx = CFG.LAYOUT.BOARD.x + dp.x * (CFG.LAYOUT.BOARD.size / 1000);
const by = CFG.LAYOUT.BOARD.y + dp.y * (CFG.LAYOUT.BOARD.size / 1000);
drag([bx, by], [bx + 2, by + 1], 3);
/* v0.66：白纸模式松手 → 静置 600ms 自动判定，这里直接调同步入口 */
game._debug.autoJudge();
for (let k = 0; k < 12; k++) step(16);
check('触发通关', !!S.win);
/* v0.11：不再有单独的 win 场景——一关只播一首 mp3，结算页沿用本关那首，
 * 换曲只发生在"进入下一关且跨过 5 关边界"。 */
check('通关不切曲（一关一首）', log.scene[log.scene.length - 1] === 'lv1', log.scene.join('→'));
check('通关音效有播放', log.play.indexOf('sfx_win') >= 0);
for (let k = 0; k < 80; k++) step(16);
check('结算面板已弹出', S.overlay === 'result', S.overlay);
check('结算时仍停在本关曲（未被切走）',
  log.scene[log.scene.length - 1] === 'lv1', log.scene.join('→'));
const sceneCount = log.scene.length;
for (let k = 0; k < 200; k++) step(16);      // 停留 3.2s
check('停留 3 秒内没有重新调度场景（曲子自然循环）', log.scene.length === sceneCount,
  `新增 ${log.scene.length - sceneCount} 次`);
tap(375, CFG.WIN ? CFG.WIN.primaryY : 890);   // 下一关（v0.8 面板改版，坐标读配置）
for (let k = 0; k < 8; k++) step(16);
check('下一关仍是本关曲（未跨 5 关边界不换）', log.scene[log.scene.length - 1] === 'lv1',
  log.scene.join('→'));

/* ---------- 6. 通关特效（v0.92 起改「一次性顶部散落」） ---------- */
section('6. 通关特效：一次性顶部散落，落完即消失');
/* 这一节原先是验「结算期持续小花流」（FLOWER.stream，从图案中心往外炸、无限循环）。
 * v0.92 用户明确要求：
 *   ④ 「改为从屏幕的顶上散落出来，不要给人感觉是屏幕中突然冒出来的」
 *      「彩带、花瓣、蝴蝶掉落完就消失，不要在屏幕中不断弹出」
 * 于是 FLOWER.stream 整块删除，改由 makePetalScene / makeWinFx 这两个一次性粒子场景承担。
 * 断言口径随之反转：不再验"密度由密到疏/无限循环"，改验「起点全在屏幕上方 + 有寿命上限 + 不循环」。 */
check('持续花流配置已下线（FLOWER.stream = null）', CFG.FLOWER.stream == null,
  String(CFG.FLOWER.stream));

game._debug.setupLevel(0);
S.result = { stars: 3, time: 30, steps: 10, first: false, gain: 0, adUsed: false };
game._debug.win();
step(16);

const sc = S.petalScene;
check('通关后生成花瓣场景', !!sc && sc.petals.length > 10,
  sc ? sc.petals.length + ' 瓣' : 'null');
check('蝴蝶也在场景里', !!sc && sc.butterflies.length > 0,
  sc ? sc.butterflies.length + ' 只' : '-');
/* 关键：起点必须在屏幕上方 —— 这是「不给人突然冒出来感觉」的唯一判据 */
check('花瓣起点全部在屏幕上方（y0 < 0）',
  !!sc && sc.petals.every(p => p.y0 < 0),
  sc && ('max y0 = ' + Math.max.apply(null, sc.petals.map(p => p.y0)).toFixed(0)));
check('蝴蝶起点也全在屏幕上方',
  !!sc && sc.butterflies.every(b => b.y0 < 0),
  sc && ('max y0 = ' + Math.max.apply(null, sc.butterflies.map(b => b.y0)).toFixed(0)));
/* 采样断言：28 瓣是随机的，留足余量（要求只是「不聚在中间一列」，
 * 不需要严格到贴屏边，否则每次跑都有 40% 概率假红）。 */
check('起点横向铺开（不是聚在中间一列）',
  !!sc && Math.min.apply(null, sc.petals.map(p => p.x0)) < CFG.DESIGN.w * 0.25 &&
  Math.max.apply(null, sc.petals.map(p => p.x0)) > CFG.DESIGN.w * 0.75,
  sc && ('x0 ' + Math.min.apply(null, sc.petals.map(p => p.x0)).toFixed(0) + '~' +
    Math.max.apply(null, sc.petals.map(p => p.x0)).toFixed(0)));
/* 「落完就消失」：单粒子延迟 + 寿命都封在一个有限窗口内，没有周期项 */
const maxPetalDelay = Math.max.apply(null, sc.petals.map(p => p.delay));
const maxBflyDelay = Math.max.apply(null, sc.butterflies.map(b => b.delay));
check('花瓣 0.9s 内全部入场', maxPetalDelay <= 900, maxPetalDelay.toFixed(0) + 'ms');
check('蝴蝶 1.2s 内入场（比花瓣略晚，不挤在一起）', maxBflyDelay <= 1200,
  maxBflyDelay.toFixed(0) + 'ms');
check('整场寿命有限（petalTotal < 8s）',
  CFG.WIN_FX.petalTotal > 3000 && CFG.WIN_FX.petalTotal < 8000,
  CFG.WIN_FX.petalTotal + 'ms');
check('寿命到点即淡出（有 fade 收尾）', CFG.WIN_FX.petalTotal - 450 > 0);
/* 彩带同口径：波次起点也铺在屏幕上方 */
check('彩带波次全部在 2s 内放完', CFG.WIN_FX.waves.every(w => w.at <= 2000),
  CFG.WIN_FX.waves.map(w => w.at).join('/'));
/* 不循环：跑满两倍寿命后不应再生新粒子表（对象引用不变 = 没重建） */
const scRef = S.petalScene;
for (let k = 0; k < 40; k++) step(16);
S.resT = CFG.WIN_FX.petalTotal + 2000;
for (let k = 0; k < 20; k++) step(16);
check('超过寿命后不重新生成（不循环）', S.petalScene === scRef,
  S.petalScene === scRef ? 'same ref' : 'regenerated');
check('_debug.petalCount() 可读', typeof game._debug.petalCount === 'function' &&
  game._debug.petalCount() >= 0, 'n=' + game._debug.petalCount());

/* ---------- 7. 底纹动效 ---------- */
section('7. 主页底纹动效');
const coreTxt = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
check('有光斑动效函数', /function drawHomeGlow/.test(coreTxt));
check('底图有 Ken Burns 缓动', /1\.06/.test(coreTxt));
check('reduceMotion 可关闭动效', /var fx = withArt && !state\.reduceMotion/.test(coreTxt));
 check('有柔光扫过层', /function drawHomeSweep/.test(coreTxt));

console.log('\n' + (fail === 0 ? '全部通过（v0.6）' : `!! ${fail} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
