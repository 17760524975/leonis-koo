/* v0.12 音频端到端验收：用 wx 桩真实执行 miniprogram/game.js，
 * 直接驱动 audio.unlock / setScene，断言两套链路都对：
 *   · 主页/关卡列表 = 合成和弦（WebAudio 振荡器），
 *   · 关卡 = 真人 mp3（InnerAudioContext），
 * 以及循环、压低、开关、前后台。这是静态检查替代不了的：能抓到路径拼错、
 * src 没设、切场景没生效、和弦没让位给 mp3（两首同时在响）。
 * 用法：node tools/verify_audio.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const W = 375, H = 812;

let fail = 0;
function check(label, ok, detail) {
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}

function makeCtx() {
  const store = {
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1,
    font: '', textAlign: 'left', textBaseline: 'alphabetic',
    lineCap: 'butt', lineJoin: 'miter', shadowBlur: 0, shadowColor: 'transparent',
    shadowOffsetX: 0, shadowOffsetY: 0, globalCompositeOperation: 'source-over',
    canvas: { width: W, height: H }
  };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      return function () {
        if (k === 'measureText') return { width: 20 };
        if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') {
          return { addColorStop() {} };
        }
        return undefined;
      };
    },
    set(t, k, v) { t[k] = v; return true; }
  });
}

const storage = {};
const players = [];
const SUBPKG = [];          // v0.62：loadSubpackage 的调用记录
function mkPlayer() {
  const a = {
    src: '', loop: false, volume: 1, playbackRate: 1, obeyMuteSwitch: true, paused: true,
    /* v0.115：续播记账靠 currentTime / seek，桩里必须真的有这两位 */
    currentTime: 0,
    _onErr: null,
    plays: 0, seeks: 0,
    play() { this.paused = false; this.plays++; }, pause() { this.paused = true; },
    /* 真机 stop() 会把进度清零 —— 这正是「回主页又从 0 开始」的成因，桩要还原它 */
    stop() { this.paused = true; this.currentTime = 0; }, destroy() {},
    seek(t) { this.seeks++; if (typeof t === 'number') this.currentTime = t; },
    onPlay() {}, onPause() {}, onStop() {}, onEnded() {},
    onError(cb) { this._onErr = cb; }, onCanplay() {}
  };
  players.push(a);
  return a;
}

global.requestAnimationFrame = () => 1;
global.cancelAnimationFrame = () => {};
/* WebAudio 桩：只实现 game.js 用到的部分，并把振荡器记下来，
 * 这样能断言"主页到底有没有真的在发声"（旧版合成 BGM 就是这么验的）。 */
const oscillators = [];
function mkParam(v) {
  return {
    value: v, events: [],
    setValueAtTime(x, t) { this.events.push(['set', x, t]); this.value = x; return this; },
    linearRampToValueAtTime(x, t) { this.events.push(['lin', x, t]); this.value = x; return this; },
    exponentialRampToValueAtTime(x, t) { this.events.push(['exp', x, t]); this.value = x; return this; },
    setTargetAtTime(x, t, c) { this.events.push(['tgt', x, t]); this.value = x; return this; },
    cancelScheduledValues() { return this; }
  };
}
let AC_REF = null;
function mkAC() {
  const ac = {
    currentTime: 0, sampleRate: 44100, state: 'running', destination: {}, resumeCalls: 0,
    createGain: () => ({ gain: mkParam(1), connect() {}, disconnect() {} }),
    createOscillator: () => {
      const o = {
        type: 'sine', frequency: mkParam(440), startedAt: -1, stoppedAt: -1,
        connect() {}, disconnect() {},
        start(t) { o.startedAt = t; }, stop(t) { o.stoppedAt = t; }
      };
      oscillators.push(o);
      return o;
    },
    createBiquadFilter: () => ({ type: 'lowpass', frequency: mkParam(1000), Q: mkParam(1), connect() {}, disconnect() {} }),
    createDelay: () => ({ delayTime: mkParam(0), connect() {}, disconnect() {} }),
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => ({
      buffer: null, loop: false, playbackRate: mkParam(1),
      connect() {}, disconnect() {}, start() {}, stop() {}, onended: null
    }),
    createDynamicsCompressor: () => ({
      threshold: mkParam(-24), knee: mkParam(30), ratio: mkParam(12),
      attack: mkParam(0.003), release: mkParam(0.25), connect() {}, disconnect() {}
    }),
    decodeAudioData: () => new Promise(() => {}),
    resume() { ac.state = 'running'; ac.resumeCalls++; },
    suspend() { ac.state = 'suspended'; }
  };
  AC_REF = ac;
  return ac;
}

const wx = {
  createCanvas: () => ({ width: W, height: H, getContext: () => makeCtx() }),
  getWindowInfo: () => ({
    windowWidth: W, windowHeight: H, pixelRatio: 2, screenWidth: W, screenHeight: H,
    safeArea: { top: 44, bottom: H - 34, left: 0, right: W, width: W, height: H - 78 }
  }),
  getSystemInfoSync: null,
  getStorageSync: k => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => { storage[k] = v; },
  createInnerAudioContext: mkPlayer,
  createWebAudioContext: () => mkAC(),
  createImage: () => {
    const img = { src: '', width: 0, height: 0, onload: null, onerror: null };
    Object.defineProperty(img, 'src', {
      configurable: true,
      set(v) { this._src = v; setImmediate(() => { if (this.onload) this.onload(); }); },
      get() { return this._src; }
    });
    return img;
  },
  /* v0.62：BGM 在 audio-pkg 分包里。这里给一个「成功」的桩：
   * 关键是要验证 loadSubpackage 之前**不建 InnerAudioContext**，
   * 成功之后才预载 4 首（src 必须带 audio-pkg/ 前缀）。 */
  loadSubpackage: opt => {
    SUBPKG.push(opt);
    setImmediate(() => { if (opt && opt.success) opt.success({ errMsg: 'loadSubpackage:ok' }); });
    return { onProgressUpdate() {} };
  },
  getFileSystemManager: () => ({ readFileSync() { throw new Error('no fs'); }, statSync() {} }),
  onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {},
  onHide() {}, onShow() {}, offHide() {}, offShow() {},
  vibrateShort() {}, setPreferredFramesPerSecond() {}, setInnerAudioOption() {},
  triggerGC() {}, reportError() {}, onError() {},
  env: { USER_DATA_PATH: '/tmp' },
  getLaunchOptionsSync: () => ({ scene: 1001 })
};
wx.getSystemInfoSync = wx.getWindowInfo;
global.wx = wx;
global.GameGlobal = global;

require(path.join(ROOT, 'miniprogram/game.js'));
const CFG = require(path.join(ROOT, 'miniprogram/js/config.js'));

const sleep = ms => new Promise(r => setTimeout(r, ms));

setImmediate(async function () {
  console.log('v0.13 音频验收：主页轻音乐 + 关卡 mp3，切场景零延迟');
  const audio = global.__audio;
  const game = global.__game;
  if (!audio || !game) { console.log('  [XX] 启动失败：__audio/__game 未创建'); process.exit(1); }

  /* v0.79：主页 BGM 从「WebAudio 实时合成」换成「主包 mp3」。
   * 这份验收原本是按合成曲写的（home=true / gate=1 / osc>20），真实行为变了，
   * 但测试不能因此变松：用 homeOn() 统一判「主页曲在不在放」，两条路径都成立，
   * 合成曲只在 mp3 加载失败降级时才起来。 */
  const HOME_MP3 = CFG.AUDIO.bgm.home || '';
  const homeOn = (i) => (HOME_MP3 ? (i.file === HOME_MP3 && i.playing > 0) : i.home === true);

  console.log('\n== 1. 主页 = 主包 mp3（冷启动免手势） ==');
  audio.unlock();
  const i1 = audio.bgmInfo();
  check('解锁后主页曲在放', homeOn(i1),
    'file=' + i1.file + ' playing=' + i1.playing + ' home=' + i1.home);
  const trim = CFG.AUDIO.trim || {};
  /* v0.113：关卡曲从「4 首轮换」改成「统一 1 首」。这份验收原本到处写死 4 和
   * bgm_lv1..4，改完就全红 —— 但红的是「几条」，不是「对不对」。所以从配置派生：
   * 以后想恢复多首，这里不用再动。 */
  const LV = CFG.AUDIO.bgm.lv || [];
  const NLV = LV.length;
  const LV0 = LV[0] || '';
  const LV0_KEY = LV0.replace(/\.mp3$/, '');
  const srcOf = f => 'audio-pkg/assets/audio/' + f;
  if (HOME_MP3) {
    /* 走 mp3：音量挂在 InnerAudioContext 上，合成曲的闸门压根没建 */
    check('主页曲是主包那首 mp3', i1.file === HOME_MP3, i1.file);
    check('主页音量 = bgmVolume × trim.bgm_home',
      Math.abs(i1.volume - Math.min(1, CFG.AUDIO.bgmVolume * trim.bgm_home)) < 0.01,
      'vol=' + i1.volume.toFixed(2) + ' 期望=' + (CFG.AUDIO.bgmVolume * trim.bgm_home).toFixed(2));
    check('没走合成路径（合成曲 home=false、闸门未建）', i1.home === false && i1.gate == null,
      'home=' + i1.home + ' gate=' + i1.gate);
  } else {
    check('闸门已打开（gate=1）', Math.abs(i1.gate - 1) < 0.01, 'gate=' + i1.gate);
    check('总线音量 = bgmVolume × trim.home',
      Math.abs(i1.gain - CFG.AUDIO.bgmVolume * trim.home) < 0.01,
      'gain=' + i1.gain.toFixed(2) + ' 期望=' + (CFG.AUDIO.bgmVolume * trim.home).toFixed(2));
  }
  check('响度对齐表覆盖主页 + ' + NLV + ' 首关卡',
    typeof trim.home === 'number' && typeof trim.bgm_home === 'number' &&
    CFG.AUDIO.bgm.lv.every(f => typeof trim[f.replace(/\.mp3$/, '')] === 'number'),
    JSON.stringify(trim));
  /* v0.14.1：预载挪到解锁后 120ms（不再堵住点击那一拍），所以这里等一下 */
  await sleep(200);
  /* v0.79：ctxs 里多出来的那个是主页 mp3，属于预期 */
  const wantCtx = HOME_MP3 ? NLV + 1 : NLV;
  check(NLV + ' 首关卡曲在解锁后预载完成', audio.bgmInfo().ctxs === wantCtx,
    'ctxs=' + audio.bgmInfo().ctxs + ' 期望=' + wantCtx);
  /* v0.62：分包闸门 —— 解锁时先拉 audio-pkg，成功后才建实例，路径必须指向分包 */
  check('解锁触发了音频分包加载（1 次）', SUBPKG.length === 1, 'calls=' + SUBPKG.length);
  check('分包名 / 路径正确', SUBPKG[0] && SUBPKG[0].name === 'audio', SUBPKG[0] && SUBPKG[0].name);
  /* v0.79：主页曲在主包，不该混进"只能来自分包"的那批里。
   * v0.113：按配置里的文件名逐个认，不再假设是 bgm_lv1..4。 */
  const lvPlayers = players.filter(p => LV.some(f => p.src === srcOf(f)));
  check(NLV + ' 首关卡曲的 src 都在 audio-pkg/assets/audio/ 下',
    lvPlayers.length === NLV && lvPlayers.every(p => LV.some(f => p.src === srcOf(f))),
    lvPlayers.map(p => p.src).join(' | '));
  if (HOME_MP3) {
    const hp = players.filter(p => new RegExp(HOME_MP3.replace('.', '\\.') + '$').test(p.src));
    check('主页曲的 src 在主包 assets/audio/（不带 audio-pkg 前缀）',
      hp.length === 1 && hp[0].src === 'assets/audio/' + HOME_MP3,
      hp.map(p => p.src).join(' | ') || '没建实例');
  }
  check('预载不留声（在播的只有主页那一首）',
    audio.bgmInfo().playing === (HOME_MP3 ? 1 : 0), 'playing=' + audio.bgmInfo().playing);
  check('解锁当拍只做「出声」（不阻塞点击）',
    HOME_MP3 ? (i1.ctxs === 1 && homeOn(i1)) : (i1.ctxs === 0 && i1.home === true),
    'instant ctxs=' + i1.ctxs + ' home=' + i1.home + ' playing=' + i1.playing);
  /* 合成曲的音符/音色断言只在「真的走合成」时有意义；
   * mp3 模式下改成验「渲染它的那份乐谱和音色参数还在」，见第 6 段。 */
  if (!HOME_MP3) {
    const nHome = oscillators.length;
    check('主页排出了音符（振荡器 > 20）', nHome > 20, 'osc=' + nHome);
    const types = [...new Set(oscillators.map(o => o.type))].sort().join(',');
    check('两条音色齐：木琴 sine + 低音/和弦 triangle', types === 'sine,triangle', types);
    const freqs = oscillators.map(o => o.frequency.value);
    check('音域铺开（最低 < 200Hz，最高 > 600Hz）',
      Math.min(...freqs) < 200 && Math.max(...freqs) > 600,
      'min=' + Math.min(...freqs).toFixed(1) + ' max=' + Math.max(...freqs).toFixed(1));
  }
  check('主页现在引用主包 mp3（不再是空串）',
    HOME_MP3 === 'bgm_home.mp3', "'" + CFG.AUDIO.bgm.home + "'");

  console.log('\n== 2. 进关卡：同步切、不再等 ==');
  audio.setScene('lv1');
  const i2 = audio.bgmInfo();                     // 调用返回后立刻读，不等任何定时器
  check('主页曲立刻停', !homeOn(i2), 'file=' + i2.file + ' playing=' + i2.playing + ' home=' + i2.home);
  check('mp3 立刻处于播放态', i2.paused === false && i2.file === LV0,
    i2.file + ' paused=' + i2.paused);
  check('mp3 音量已乘本条 trim',
    Math.abs(i2.volume - Math.min(1, CFG.AUDIO.bgmVolume * trim[LV0_KEY])) < 0.01,
    'vol=' + i2.volume.toFixed(2));
  check('同时只有 1 首在播', i2.playing === 1, 'playing=' + i2.playing);
  await sleep(120);
  check('闸门已归零（残留音不会继续响）', Math.abs(audio.bgmInfo().gate) < 0.01,
    'gate=' + audio.bgmInfo().gate);
  check('切曲不新建实例（复用预载的 ' + NLV + ' 个 + 主页那 1 个）', audio.bgmInfo().ctxs === wantCtx,
    'ctxs=' + audio.bgmInfo().ctxs + ' 期望=' + wantCtx);

  console.log('\n== 3. 回主页：mp3 同步切回 ==');
  audio.setScene('home');
  const i3 = audio.bgmInfo();
  check('主页曲立刻起', homeOn(i3),
    'file=' + i3.file + ' playing=' + i3.playing + ' home=' + i3.home);
  if (HOME_MP3) {
    /* 主页自己就是 mp3，所以不再是「playing=0」，而是「只剩主页那一首在播」 */
    check('关卡曲已让位，只剩主页曲在播', i3.file === HOME_MP3 && i3.playing === 1,
      i3.file + ' playing=' + i3.playing);
  } else {
    check('mp3 立刻停止（playing=0）', i3.playing === 0, 'playing=' + i3.playing);
    check('回主页重新打开闸门', Math.abs(i3.gate - 1) < 0.01, 'gate=' + i3.gate);
  }

  console.log('\n== 4. 关卡不换曲（v0.113：统一一首） ==');
  /* 这一节原本验「第 3 首 → bgm_lv3、第 4 首 → bgm_lv4」的轮换。
   * 用户 12/8 把关卡曲统一成一首：scenes 只剩一个元素，bgmSceneKey() 里的
   * % arr.length 恒为 0 —— 所有关卡段都落在同一首上。
   * 断言的语义跟着改，但守的东西没变松：换段不换曲、不重头开始、不多建实例。 */
  audio.setScene('lv1');
  await sleep(60);
  const lvp4 = players.filter(p => p.src === srcOf(LV0))[0];
  const plays4 = lvp4 ? lvp4.plays : -1;
  const before = audio.bgmInfo().ctxs;
  audio.setScene('lv3');
  await sleep(60);
  check('进到第 3 段仍是同一首', audio.bgmInfo().file === LV0, audio.bgmInfo().file);
  audio.setScene('lv4');
  await sleep(60);
  check('进到第 4 段仍是同一首', audio.bgmInfo().file === LV0, audio.bgmInfo().file);
  check('仍复用预载实例', audio.bgmInfo().ctxs === before, 'ctxs=' + audio.bgmInfo().ctxs);
  check('换段后只剩 1 首在播', audio.bgmInfo().playing === 1, 'playing=' + audio.bgmInfo().playing);
  /* 同一首重复设场景不该从头放（否则每过一关音乐都会"跳回开头"） */
  audio.setScene('lv4');
  await sleep(60);
  check('同一首不重头开始（plays 不增加）', lvp4 && lvp4.plays === plays4,
    'plays ' + plays4 + '→' + (lvp4 ? lvp4.plays : 'none'));

  console.log('\n== 5. 压低 / 开关 / 前后台 ==');
  audio.duck(true);
  const curFile = audio.bgmInfo().file;
  check('弹窗压到 duck × trim', Math.abs(audio.bgmInfo().volume - CFG.AUDIO.bgmDuckVolume * trim[String(curFile || '').replace(/\.mp3$/, '')]) < 0.01,
    'vol=' + audio.bgmInfo().volume.toFixed(2));
  audio.duck(false);
  check('恢复 bgmVolume × trim',
    Math.abs(audio.bgmInfo().volume - Math.min(1, CFG.AUDIO.bgmVolume * trim[String(curFile || '').replace(/\.mp3$/, '')])) < 0.01,
    'vol=' + audio.bgmInfo().volume.toFixed(2));
  audio.setEnabled(true, false);
  check('关 BGM：全部停止', audio.bgmInfo().playing === 0 && !homeOn(audio.bgmInfo()),
    'playing=' + audio.bgmInfo().playing + ' home=' + audio.bgmInfo().home);
  check('关 BGM：总线归零', Math.abs(audio.bgmInfo().gain) < 0.01, 'gain=' + audio.bgmInfo().gain);
  audio.setEnabled(true, true);
  await sleep(60);
  check('重开 BGM 恢复播放', audio.bgmInfo().playing === 1, 'playing=' + audio.bgmInfo().playing);
  audio.setVisible(false);
  check('切后台全部停止', audio.bgmInfo().playing === 0 && !homeOn(audio.bgmInfo()),
    'playing=' + audio.bgmInfo().playing + ' home=' + audio.bgmInfo().home);
  audio.setVisible(true);
  await sleep(60);
  check('回前台恢复', audio.bgmInfo().playing === 1 || homeOn(audio.bgmInfo()),
    'playing=' + audio.bgmInfo().playing + ' home=' + audio.bgmInfo().home + ' file=' + audio.bgmInfo().file);

  console.log('\n== 6. 关卡曲资源齐（v0.62：都在 audio-pkg 分包里） ==');
  /* 主包不能再有 mp3 —— 有就说明分包没生效，包体又回到 3.2MB */
  const mainPkgLv = CFG.AUDIO.bgm.lv.filter(f => fs.existsSync(path.join(ROOT, 'miniprogram', 'assets/audio', f)));
  check('主包内不再残留关卡曲', mainPkgLv.length === 0, mainPkgLv.join(',') || 'none');
  for (const f of CFG.AUDIO.bgm.lv) {
    const fp = path.join(ROOT, 'miniprogram', 'audio-pkg', 'assets/audio', f);
    check(f, fs.existsSync(fp) && fs.statSync(fp).size > 100 * 1024,
      fs.existsSync(fp) ? Math.round(fs.statSync(fp).size / 1024) + 'KB' : '缺失');
  }
  /* v0.115：合成主页曲（乐谱 + WebAudio 引擎）已按用户要求整段删除，
   * 原来这三条「谱表完整 / 木琴音色 / 三角波低音」的断言失去对象，改成反向守卫：
   * 谁把 CONFIG.AUDIO.home 或 homeStart() 加回来，包体就白省了，这里立刻报红。 */
  check('合成主页曲已清干净（CONFIG.AUDIO.home 不存在）', !CFG.AUDIO.home,
    'AUDIO.home=' + typeof CFG.AUDIO.home);
  const gameSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  check('合成引擎已清干净（无 homeStart/homeStop 定义）',
    !/function homeStart/.test(gameSrc) && !/function homeStop/.test(gameSrc));
  check('主页曲在主包里是 mp3，且不在分包', HOME_MP3 === 'bgm_home.mp3' &&
    fs.existsSync(path.join(ROOT, 'miniprogram/assets/audio/bgm_home.mp3')) &&
    !fs.existsSync(path.join(ROOT, 'miniprogram/audio-pkg/assets/audio/bgm_home.mp3')));

  console.log('\n== 7. v0.14.1：进关卡不会被「预载收声」掐掉 ==');
  /* 上一版的坑：解锁时把 4 首 play() 起来、90ms 后统一 pause()。
   * 玩家第一下点的就是「开始」时，解锁与进关卡同一拍，lv1 刚播上就被 90ms 后的
   * pause 掐掉 → "进拼图音乐直接没了"，而且没有代码救回来。 */
  audio.setScene('lv1');
  const lv1p = players.filter(p => p.src === srcOf(LV0))[0];
  const playsAtEntry = lv1p.plays;
  await sleep(260);
  check('进关卡 260ms 后仍在播（不被预载 pause 掐掉）',
    audio.bgmInfo().paused === false && audio.bgmInfo().playing === 1,
    'paused=' + audio.bgmInfo().paused + ' playing=' + audio.bgmInfo().playing);
  check('没有反复 play（plays 只 +1）', lv1p.plays - playsAtEntry <= 1,
    'plays ' + playsAtEntry + '→' + lv1p.plays);
  check('预载闸门只开一次（loadBuffers 完成再调 startBgm 不会二次预载）',
    audio.bgmInfo().preloaded === true && audio.bgmInfo().ctxs === wantCtx,
    'preloaded=' + audio.bgmInfo().preloaded + ' ctxs=' + audio.bgmInfo().ctxs);

  console.log('\n== 8. 首播被吞时看门狗补一次 ==');
  /* v0.113：单曲之后不能再靠「换到 lv2 / 换到 lv3」制造一次新的 play ——
   * 三个 key 都指向同一个文件，setScene 发现文件没变会直接 return。
   * 改成「回主页再进关卡」：这正是玩家真实动作，也必然触发新的 play。 */
  audio.setScene('home');
  await sleep(80);
  const lv2p = players.filter(p => p.src === srcOf(LV0))[0];
  /* 制造"点了 play 但没起来"：下一次 play 只计数不真的播 */
  let swallow = true;
  const realPlay = lv2p.play.bind(lv2p);
  lv2p.play = function () {
    if (swallow) { swallow = false; lv2p.plays++; return; }
    return realPlay();
  };
  audio.setScene('lv1');
  await sleep(40);
  check('首播被吞时确实处于暂停', lv2p.paused === true, 'paused=' + lv2p.paused);
  await sleep(360);
  check('300ms 看门狗把它补起来了', lv2p.paused === false, 'paused=' + lv2p.paused);
  lv2p.play = realPlay;          // 还原，后面的合成曲段落还要用这个实例

  console.log('\n== 9. 源码约束（两端一致的做法） ==');
  /* v0.116：守卫要看**代码**，不能看注释 —— 说明里会老老实实写出
 * 「v0.115 的 BGM_POS / resumePos 已删」，把名字抄进注释是应该的，不该报红。 */
const codeOnly = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const miniSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  const pvSrc = fs.readFileSync(path.join(ROOT, 'preview/js/game.js'), 'utf8');
  check('小程序：预载里不再 play() / pause()', !/a\.play\(\)[\s\S]{0,200}a\.pause\(\)/.test(miniSrc));
  check('小程序：预载有一次性闸门', /bgmPreloaded/.test(miniSrc));
  /* v0.116：v0.14.1 那句「不再 seek(0)」已经作废 —— 现在起播前必须按回 0，
   * 否则「回主页/进关卡从新开始」就做不到（见 10.5 段）。 */
  check('小程序：起播前 seek(0)（v0.116 起是硬要求）', /\.seek\(0\)/.test(miniSrc));
  check('小程序：没有续播记账（v0.115 那一套已删）',
    !/BGM_POS|function rememberPos|function resumePos/.test(codeOnly(miniSrc)));
  /* 只卡 bgmPlay 段：音效池 playElement 里的 currentTime=0 是正常的"重头播一声" */
  const pvBgm = pvSrc.slice(pvSrc.indexOf('function bgmPlay'), pvSrc.indexOf('function bgmSetScene'));
  check('预览：bgm 起播前把 currentTime 按回 0（v0.116）',
    /currentTime = 0/.test(pvSrc.slice(pvSrc.indexOf('function startEl'), pvSrc.indexOf('function bgmPlay'))) ||
    /currentTime = 0/.test(pvBgm));
  check('预览：有 canplay 补播 + 看门狗', /startEl\(/.test(pvSrc) && /armWatch\(/.test(pvSrc));
  check('两端都关掉了在飞的补播（关音乐时）', /_watch/.test(miniSrc) && /_watch/.test(pvSrc));

  /* ===== v0.115：合成主页曲（乐谱 + WebAudio 引擎）已整段删除 =====
   * 原 9.5~13 段验的是合成曲的生命周期（降级模式 / 挂起唤醒 / 闸门 / 不叠代）。
   * 引擎删掉后这些断言没有对象了，改成两类：
   *   ① 守卫 —— 谁把合成曲加回来，包体就白省了，这里立刻报红；
   *   ② 仍成立的真实链路 —— sfx 走 WebAudio，平台挂起后下一次点击必须能唤醒它。 */
  console.log('\n== 10. 合成曲已删（守卫）+ 音效链路仍能自醒 ==');
  check('源码里没有回退合成曲的分支', !/homeStart\(\)/.test(miniSrc));
  check('game.js 不含合成曲引擎残留',
    !/function homeStart|function homeStop|function gateTo\s*\(/.test(miniSrc));
  check('config 里没有合成曲乐谱（AUDIO.home 整段）', !CFG.AUDIO.home,
    'AUDIO.home=' + typeof CFG.AUDIO.home);

  /* 音效走 WebAudio：平台把 AC 挂起后，下一次点击必须 resume，否则点击无声。
   * v0.115 删掉的是 BGM 的合成路径，这条 sfx 通道不能跟着一起坏。 */
  AC_REF.state = 'suspended';
  const resumeBefore = AC_REF.resumeCalls;
  audio.play('sfx_tap');
  await sleep(30);
  check('挂起后点击音效会自动 resume', AC_REF.resumeCalls - resumeBefore === 1,
    'resumeCalls +' + (AC_REF.resumeCalls - resumeBefore));

  /* ---- v0.116 进出关卡：一律从头起播 -------------------------------------
   * 用户 12/9 第 4 条：进关卡要重新开头放关卡曲，回主页/列表页也要重新开头放
   * 主页曲，**不要**接着上次进度。（v0.115 那版做成了续播，已整套删掉。）
   * 真机上盯着两件事：① 起播前 seek 过 0；② 落点确实是 0 —— 平台会把旧实例
   * stop 掉、也可能吞掉暂停态下的 seek，所以这里每一步都显式把 currentTime
   * 拨到一个「上一轮的中途」，看下一轮会不会被按回 0。 */
  console.log('\n== 10.5 进出关卡一律从头（v0.116） ==');
  audio.setScene('home');
  await sleep(40);
  const homeP = players.filter(p => String(p.src).indexOf('bgm_home.mp3') >= 0).pop();
  const lvP = players.filter(p => String(p.src).indexOf('bgm_lv.mp3') >= 0).pop();
  check('主页曲 / 关卡曲各有一个实例', !!homeP && !!lvP);

  /* ① 主页听到 42.5s → 进关卡：关卡曲必须从 0 起，主页实例暂停 */
  homeP.currentTime = 42.5;
  lvP.currentTime = 88;                       // 上一轮留下的中途位置
  lvP.seeks = 0;
  audio.setScene('lv1');
  await sleep(30);
  check('进关卡：关卡曲 seek 到 0 并真的落在 0',
    lvP.seeks > 0 && Math.abs(lvP.currentTime) < 0.05,
    'cur=' + lvP.currentTime + ' seeks=' + lvP.seeks);
  check('进关卡：主页实例已暂停（不是还在响）', homeP.paused === true);
  check('进关卡：关卡实例在响', lvP.paused === false);

  /* ② 关卡听到 100s → 回主页：主页曲必须从 0 起 */
  lvP.currentTime = 100;
  homeP.seeks = 0;
  audio.setScene('home');
  await sleep(30);
  check('回主页：主页曲 seek 到 0 并真的落在 0',
    homeP.seeks > 0 && Math.abs(homeP.currentTime) < 0.05,
    'cur=' + homeP.currentTime + ' seeks=' + homeP.seeks);

  /* ③ 模拟平台把旧实例 stop 掉（进度清零）再来一遍：仍然是从 0，不残留任何记账 */
  homeP.stop();
  audio.setScene('lv1');
  await sleep(30);
  check('被平台 stop 过之后再进关卡，关卡曲仍从 0 起',
    Math.abs(lvP.currentTime) < 0.05, 'cur=' + lvP.currentTime);
  lvP.stop();
  audio.setScene('home');
  await sleep(30);
  check('被平台 stop 过之后再回主页，主页曲仍从 0 起',
    Math.abs(homeP.currentTime) < 0.05, 'cur=' + homeP.currentTime);

  /* ④ 源码守卫：续播那一套必须彻底没了，起播必须显式按回 0 */
  check('小程序：没有续播记账残留（BGM_POS / rememberPos / resumePos）',
    !/BGM_POS|function rememberPos|function resumePos/.test(codeOnly(miniSrc)));
  check('小程序：startCtx 里 seek(0) 之后再 play',
    /function startCtx[\s\S]{0,400}?\.seek\(0\)[\s\S]{0,200}?\.play\(\)/.test(miniSrc));
  const pvHome = fs.readFileSync(path.join(ROOT, 'preview/js/game.js'), 'utf8');
  check('预览端：没有续播记账残留，且起播前 currentTime = 0',
    !/BGM_POS|function resumePos|function rememberPos/.test(codeOnly(pvHome)) &&
    /function startEl[\s\S]{0,300}?currentTime = 0/.test(pvHome));

  /* ---- 12. v0.29.2 新增、v0.29.3 音频回退后仍保留的「拼接失败音」 ---- */
  console.log('\n== 12. 拼接失败音效（回退后保留） ==');
  const failWavMp = path.join(ROOT, 'miniprogram/assets/audio/sfx_fail.wav');
  const failWavPv = path.join(ROOT, 'preview/assets/audio/sfx_fail.wav');
  const failExists = fs.existsSync(failWavMp) && fs.existsSync(failWavPv);
  check('配置注册了 sfx_fail.wav', CFG.AUDIO.files.sfx_fail === 'sfx_fail.wav',
    String(CFG.AUDIO.files.sfx_fail));
  check('失败音比成功吸附音轻', typeof CFG.AUDIO.sfxGain.sfx_fail === 'number' &&
    CFG.AUDIO.sfxGain.sfx_fail < CFG.AUDIO.sfxGain.sfx_snap,
    'fail=' + CFG.AUDIO.sfxGain.sfx_fail + ' snap=' + CFG.AUDIO.sfxGain.sfx_snap);
  check('两端失败音资源齐且一致', failExists &&
    fs.readFileSync(failWavMp).equals(fs.readFileSync(failWavPv)),
    failExists ? fs.statSync(failWavMp).size + 'B' : 'missing');
  check('两端合成兜底都有 sfx_fail',
    /sfx_fail:\s*function/.test(miniSrc) && /sfx_fail:\s*function/.test(pvHome),
    'miniprogram=' + /sfx_fail:\s*function/.test(miniSrc) + ' preview=' + /sfx_fail:\s*function/.test(pvHome));
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  check('重叠失败时确实调用 sfx_fail',
    /overlaps\.length[\s\S]{0,300}env\.audio\.play\('sfx_fail'\)/.test(coreSrc));

  /* ---- v0.115：「两代主页曲叠加」这一类问题随合成引擎一起消失 ----
   * 旧版症状（v0.47）：快速进出主页时音乐叠两三遍。根因是振荡器提前一小节排进
   * 时间轴，clearInterval 拦不住已排好的音。现在 BGM 是 InnerAudioContext 单流，
   * 一个文件一个实例，pause/play 天然不会叠；只剩「位置」要记（见 10.5 段）。
   * 下面保留两条针对 mp3 路径的反向守卫：不许出现第二个 BGM 实例池、
   * 不许在切场景时新建实例（新建 = src 重设 = 进度归零）。 */
  audio.setScene('home');
  await sleep(40);
  check('切场景不新建 BGM 实例（新建就等于从头播）', audio.bgmInfo().ctxs <= players.length);
  const _mini = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  const _pv = fs.readFileSync(path.join(ROOT, 'preview/js/game.js'), 'utf8');
  /* 只认「定义/赋值」形态：删除说明的注释里会提到 homeDying 这些名字，不该算残留 */
  check('两端都没有合成曲的「代际」结构残留',
    !/function stopHomeGen/.test(_mini) && !/function stopHomeGen/.test(_pv) &&
    !/homeDying = \[\]/.test(_mini) && !/homeDying = \[\]/.test(_pv));
  /* v0.116：v0.115 的续播记账（BGM_POS + resumePos + 900ms 心跳）必须彻底清掉，
   * 反过来的要求（每次起播 seek(0)）在 10.5 段已经逐条验过了。 */
  check('两端都没有续播记账残留',
    !/function resumePos|function rememberPos|function posTick/.test(codeOnly(_mini)) &&
    !/function resumePos|function rememberPos|function posTick/.test(codeOnly(_pv)));

  console.log('\n' + (fail === 0 ? '音频验收全部通过' : `!! ${fail} 项未通过`));
  process.exit(fail === 0 ? 0 : 1);
});
