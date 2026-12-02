/* 方寸巧拼 · 网页平台适配层
 * 只做「浏览器 ↔ 核心」的桥：Canvas / 尺寸 / 安全区 / 触摸 / 存档 / 音频 / 震动 / 图片
 * 核心逻辑一行都不在这里。
 */
(function () {
  'use strict';
  var C = window.TANGRAM_CONFIG;

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d', { alpha: false });
  var probe = document.getElementById('safe-probe');

  /* ---------------- 尺寸 ---------------- */
  function viewportSize() {
    // iOS Safari 的 100% 高度在地址栏收起/展开时会变，用 innerWidth/Height 更可靠
    var w = window.innerWidth || document.documentElement.clientWidth || 375;
    var h = window.innerHeight || document.documentElement.clientHeight || 667;
    return { w: w, h: h };
  }
  function readSafeInsets() {
    var cs = window.getComputedStyle(probe);
    var t = parseFloat(cs.paddingTop) || 0;
    var b = parseFloat(cs.paddingBottom) || 0;
    return { top: t, bottom: b };
  }

  /* ---------------- 存档 ---------------- */
  var memStore = {};
  var storage = {
    get: function (k) {
      try { return window.localStorage.getItem(k); } catch (e) { return memStore[k] || null; }
    },
    set: function (k, v) {
      try { window.localStorage.setItem(k, v); } catch (e) { memStore[k] = v; }
    }
  };

  /* ---------------- 音频 ----------------
   * 移动端自动播放限制：AudioContext 必须在用户手势里创建/resume，
   * 所以第一次 pointerdown 才 initAudio()，之前一律静音不报错。
   * 载入优先级：fetch+decodeAudioData（低延迟、可精确循环、可变调）
   *   → <audio> 元素池（file:// 双击打开时 fetch 被浏览器禁掉，只能走这条）
   *   → Web Audio 合成（素材缺失时兜底，保证「有声音」而不是静音）
   */
  var AC = null, masterGain = null, bgmGain = null, bgmSrc = null;
  var buf = {}, pool = {}, poolIdx = {};
  var enabled = { sfx: true, bgm: true };
  var ducked = false, snapVoices = 0, lastTapAt = 0;
  var unlocked = false, buffersReady = false, loadedOk = 0, elementMode = false;
  var bgmStarted = false;
  var bgmScene = 'home';

  function initAudio() {
    if (AC) return;
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    try {
      AC = new Ctor();
      masterGain = AC.createGain();
      masterGain.gain.value = 1;
      masterGain.connect(AC.destination);
      bgmGain = AC.createGain();
      bgmGain.gain.value = 0;
      /* v0.7：合成 BGM 音符振幅提到 0.115/0.19/0.14 后，多音叠加峰值接近 0.45，
       * 这里挂一道软限幅（阈值 -8dB / 6:1）兜住瞬态，避免手机外放破音。
       * 老基础库或音频实现没有 createDynamicsCompressor 时静默回退直连，不影响发声。 */
      var bgmBus = masterGain;
      try {
        if (AC.createDynamicsCompressor) {
          var lim = AC.createDynamicsCompressor();
          lim.threshold.value = -7;
          lim.knee.value = 8;
          lim.ratio.value = 6;
          lim.attack.value = 0.005;
          lim.release.value = 0.28;
          lim.connect(masterGain);
          bgmBus = lim;
        }
      } catch (e) { bgmBus = masterGain; }
      bgmGain.connect(bgmBus);
    } catch (e) { AC = null; }
  }
  function resumeAudio() {
    initAudio();
    if (AC && AC.state === 'suspended') { try { AC.resume(); } catch (e) {} }
  }

  // ---- 合成音效 ----
  function tone(freq, dur, type, gain, delay, slideTo) {
    if (!AC) return;
    var t0 = AC.currentTime + (delay || 0);
    var o = AC.createOscillator();
    var g = AC.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.2, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(masterGain);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function noise(dur, gain, filterFreq, delay) {
    if (!AC) return;
    var t0 = AC.currentTime + (delay || 0);
    var n = Math.floor(AC.sampleRate * dur);
    var buf = AC.createBuffer(1, n, AC.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5);
    var src = AC.createBufferSource();
    src.buffer = buf;
    var bp = AC.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = filterFreq || 1800; bp.Q.value = 1.1;
    var g = AC.createGain();
    g.gain.value = gain || 0.18;
    src.connect(bp); bp.connect(g); g.connect(masterGain);
    src.start(t0);
  }

  /* ---------- v0.58 音效引擎：乐器化模态合成 ----------
 * v0.31 已经用「非谐分音 + 噪声瞬态」摆脱了电子音，但 8 种风格跑的是同一套算法，
 * 只改音高/衰减倍数 —— 听感上就是「同一件乐器调了个音」，谈不上像木琴或钟。
 * 这一版按每件真实乐器的物理特征重写：
 *   ① 分音比照乐器本身的振动模态（马林巴琴条 1:4:10、青铜钟 hum/prime/tierce、
 *      铝管风铃的极端非谐 1:2.76:5.4…）；
 *   ② 主要分音成对出现、相差几音分 → 慢速拍频（"嗡——"的晃动，钟/风铃的灵魂）；
 *   ③ 每次敲击挂一个琴体低通 + 共振 Q，把散落的分音收成一个整体
 *      （没有这一步，分音各自干响，听起来就是几个正弦叠加）；
 *   ④ 1.2ms 起音 + 槌头噪声瞬态 + 低频冲击（木质/马林巴落地的那声"咚"）。
 * 8 种风格 = 8 件乐器，分音表、包络、滤波器全部独立。 */

var SFX_BASE = {
  tap:  { f: 660, d: 0.10, g: 0.11 },
  pick: { f: 392, d: 0.14, g: 0.15 },
  snap: { f: 198, d: 0.26, g: 0.22 }
};

/* p: [分音比, 振幅, 衰减秒]；beat: 拍频失谐（音分）；ring: 余音延长倍数
 * lpMul/lpQ: 琴体低通截止（×f0）与 Q；fenv: 截止扫频（减法合成的滤波器包络）
 * click/hz/tau: 瞬态强度 / 中心频率 / 时长；thump: 低频冲击强度 */
var SFX_MAT = {
  /* 木质梆子：非谐、极短、强起音，带一点低频"闷"的体感 */
  wood: {
    wave: 'triangle', ring: 1.0,
    p: [[1, 1, .052], [2.42, .44, .030], [4.11, .20, .018], [6.80, .09, .011], [.50, .32, .066]],
    click: .62, hz: 2600, tau: .0022, glide: -.045,
    lpMul: 12, lpQ: 1.2, thump: .22
  },
  /* 青铜钟：hum .5 / prime 1 / tierce 1.19 / quint 1.51 / nominal 2.0
   * + 上方 deciem 2.5 / undeciem 3.0 / duodeciem 4.07；失谐 7 音分 → 拍频余音 */
  bell: {
    wave: 'sine', ring: 2.4, beat: 7, norm: .50,
    p: [[.50, .52, 1.55], [1, .95, 1.10], [1.19, .60, .92], [1.51, .40, .76],
        [2.00, .52, .60], [2.51, .24, .44], [3.01, .18, .32], [4.07, .10, .22]],
    click: .10, hz: 7200, tau: .0014, glide: 0,
    lpMul: 16, lpQ: .9
  },
  /* 水滴：真实水滴是音高向上滑的"嘀"（不是往下掉），极短，带一点水花噪声 */
  water: {
    wave: 'sine', ring: 1.0,
    p: [[1, 1, .120], [1.62, .30, .070], [2.90, .12, .038]],
    click: .34, hz: 3200, tau: .0016, glide: .34,
    lpMul: 20, lpQ: 1.6
  },
  /* 8-bit 街机：方波 + 快速下滑 + 极短，像芯片音源的单声道 blip */
  retro: {
    wave: 'square', ring: .85,
    p: [[1, 1, .100], [2.00, .32, .062], [3.00, .14, .034]],
    click: .18, hz: 5200, tau: .0011, glide: -.16,
    lpMul: 9, lpQ: .7
  },
  /* 铝管风铃：分音极端非谐（1 : 2.76 : 5.4 : 8.9），余音极长，靠 4 音分拍频晃动 */
  chime: {
    wave: 'sine', ring: 3.2, beat: 4,
    p: [[1, 1, 1.85], [2.76, .40, 1.25], [5.40, .20, .85], [8.93, .10, .50], [13.3, .04, .30]],
    click: .05, hz: 8200, tau: .0013, glide: 0,
    lpMul: 22, lpQ: .8
  },
  /* 马林巴：琴条按 1 : 4 : 10 调音（4 倍频是"木"的音色来源），槌头噪声偏软 */
  marimba: {
    wave: 'sine', ring: 1.4,
    p: [[1, 1, .380], [4.00, .40, .140], [9.90, .12, .046], [16.2, .05, .020]],
    click: .30, hz: 1500, tau: .0026, glide: -.018,
    lpMul: 11, lpQ: 1.0, thump: .12
  },
  /* 泡泡：更低更短，上行滑音更夸张（肥皂泡破裂的"啵"） */
  bubble: {
    wave: 'sine', ring: .7,
    p: [[1, 1, .080], [2.24, .26, .042]],
    click: .30, hz: 2400, tau: .0015, glide: .52,
    lpMul: 18, lpQ: 2.0, thump: .10
  },
  /* 减法合成 lead：锯齿波 + 滤波器包络（截止从亮扫到暗） */
  synth: {
    wave: 'sawtooth', ring: 1.0,
    p: [[1, 1, .200], [2.00, .38, .130], [3.00, .20, .085]],
    click: .05, hz: 4000, tau: .0013, glide: 0,
    lpMul: 16, lpQ: 6, fenv: { from: 26, to: 6, t: .13 }
  }
};

/* 一次敲击：琴体滤波 → 分音组（含拍频对）→ 瞬态 / 低频冲击。delay 用于琶音排程。 */
function strike(f0, dur, gain, mat, wave, delay) {
  if (!AC) return;
  var t0 = AC.currentTime + (delay || 0);
  /* ① 琴体：低通 + 共振，把散落的分音收成一件乐器；合成器再加滤波器包络 */
  var dest = masterGain;
  try {
    if (AC.createBiquadFilter) {
      var body = AC.createBiquadFilter();
      body.type = 'lowpass';
      body.frequency.setValueAtTime(Math.max(320, f0 * (mat.lpMul || 14)), t0);
      if (mat.lpQ) body.Q.value = mat.lpQ;
      if (mat.fenv) {
        var fe = mat.fenv;
        body.frequency.setValueAtTime(Math.max(240, f0 * fe.from), t0);
        body.frequency.exponentialRampToValueAtTime(Math.max(200, f0 * fe.to), t0 + fe.t);
      }
      body.connect(masterGain);
      dest = body;
    }
  } catch (e) { dest = masterGain; }

  var oscType = mat.wave || ((wave && wave !== 'sine') ? wave : 'sine');
  var ring = mat.ring || 1;
  /* ② 分音组：拍频对只给前 3 个主分音（全部成对会让声音糊成一团，也浪费振子） */
  for (var i = 0; i < mat.p.length; i++) {
    var r = mat.p[i][0], a = mat.p[i][1], tau = mat.p[i][2];
    var copies = (mat.beat && i < 3) ? 2 : 1;
    for (var ci = 0; ci < copies; ci++) {
      try {
        var o = AC.createOscillator(), g = AC.createGain();
        o.type = oscType;
        o.frequency.setValueAtTime(f0 * r, t0);
        if (mat.glide) {
          o.frequency.exponentialRampToValueAtTime(Math.max(20, f0 * r * (1 + mat.glide)), t0 + 0.06);
        }
        if (ci === 1) {
          if (o.detune) o.detune.setValueAtTime(mat.beat, t0);      // 几音分 → 慢速拍频
          else o.frequency.setValueAtTime(f0 * r * (1 + mat.beat / 1200), t0);
        }
        /* 余音 = dur × ring，且不超过自身衰减时间的 5.5 倍（钟/风铃才长得起来） */
        var life = Math.min(2.6, Math.max(0.05, Math.min(dur * ring, tau * 5.5)));
        var amp = Math.max(0.0004, gain * a * (ci === 1 ? 0.55 : 1) * (mat.norm || 1));
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(amp, t0 + 0.0012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + life);
        o.connect(g); g.connect(dest);
        o.start(t0); o.stop(t0 + life + 0.02);
      } catch (e) {}
    }
  }
  /* ③ 槌头/指尖碰上的那一下：极短带通噪声 */
  if (mat.click > 0) noise(mat.tau * 3, gain * mat.click * 0.5, mat.hz, delay);
  /* ④ 低频冲击：木质/马林巴落地的那声"咚"，只有高频分音没有重量 */
  if (mat.thump) {
    try {
      var o2 = AC.createOscillator(), g2 = AC.createGain();
      o2.type = 'sine';
      o2.frequency.setValueAtTime(f0 * 0.5, t0);
      o2.frequency.exponentialRampToValueAtTime(Math.max(30, f0 * 0.3), t0 + 0.09);
      g2.gain.setValueAtTime(0.0001, t0);
      g2.gain.exponentialRampToValueAtTime(Math.max(0.0004, gain * mat.thump), t0 + 0.006);
      g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
      o2.connect(g2); g2.connect(masterGain);
      o2.start(t0); o2.stop(t0 + 0.13);
    } catch (e) {}
  }
}

function buildSfxSynth(key) {
  var st = (C.SFX_STYLES && C.SFX_STYLES[key]) ||
    (C.SFX_STYLES && C.SFX_STYLES.wood) || { pitch: 1, decay: 1, wave: 'sine' };
  var mat = SFX_MAT[key] || SFX_MAT.wood;
  var p = st.pitch || 1, d = st.decay || 1, w = st.wave;
  return {
    sfx_tap:  function () { strike(SFX_BASE.tap.f * p, SFX_BASE.tap.d * d, SFX_BASE.tap.g, mat, w); },
    sfx_pick: function () { strike(SFX_BASE.pick.f * p, SFX_BASE.pick.d * d, SFX_BASE.pick.g, mat, w); },
    sfx_snap: function () { strike(SFX_BASE.snap.f * p, SFX_BASE.snap.d * d, SFX_BASE.snap.g, mat, w); },
    /* 失败音永远是「闷」的木质：换风格也不该把"拼错了"变成清脆铃音 */
    sfx_fail: function () { strike(168, 0.26, 0.14, SFX_MAT.wood, 'sine'); },
    /* 通关琶音：C5-E5-G5-C6 钟琴分音，尾巴接鲜花动效（素材缺失时兜底） */
    sfx_win: function () {
      var ns = [523.25, 659.25, 783.99, 1046.50];
      for (var i = 0; i < ns.length; i++) {
        strike(ns[i], 0.42, 0.11 - i * 0.005, SFX_MAT.bell, 'sine', i * 0.085);
      }
      strike(261.63, 0.6, 0.055, SFX_MAT.bell, 'sine', 0.255);
    },
    /* v0.48 时间到（超时失败）：A 小调下行 A4→F4→D4→A3，尾巴补 A2 闷音。
     * 与 sfx_win 同属情绪表达，不随材质风格切换、纯合成零文件。 */
    sfx_timeup: function () {
      /* 低频落地 + 短噪声，再走 A 小调下行（与小程序端同谱） */
      strike(82.41, 1.05, 0.20, SFX_MAT.wood, 'triangle');
      noise(0.18, 0.13, 220, 0);
      var ns = [440.00, 349.23, 293.66, 220.00];
      for (var i = 0; i < ns.length; i++) {
        strike(ns[i], 0.28, 0.13 - i * 0.014, SFX_MAT.bell, 'sine', i * 0.19);
      }
      strike(110.00, 1.05, 0.09, SFX_MAT.wood, 'sine', 0.62);
    }
  };
}
var synth = buildSfxSynth('wood');
var sfxStyleKey = 'wood';


  /* ---- 预加载：fetch → decodeAudioData ---- */
  function loadBuffers() {
    if (!C.AUDIO.enabled || !AC || buffersReady) return;
    // file:// 双击打开时浏览器禁用 fetch（连 XHR 也不行），别白试一遍：
    // 直接走 <audio> 元素池。必须同步决定，才能保住手势上下文里 play() 的放行资格。
    if (location.protocol === 'file:') {
      buffersReady = true;
      elementMode = true;
      startBgm();
      return;
    }
    var names = [], k;
    for (k in C.AUDIO.files) names.push(k);
    var left = names.length;
    if (!left) { buffersReady = true; elementMode = true; return; }
    function settle(ok) {
      if (ok) loadedOk++;
      if (--left > 0) return;
      buffersReady = true;
      elementMode = loadedOk === 0;       // 全部失败（典型：file:// 双击打开）→ 元素池
      startBgm();
    }
    names.forEach(function (name) {
      fetch(C.AUDIO.base + C.AUDIO.files[name], { cache: 'force-cache' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
        .then(function (ab) {
          return new Promise(function (res, rej) {
            try { AC.decodeAudioData(ab, res, rej); } catch (e) { rej(e); }
          });
        })
        .then(function (b) { buf[name] = b; settle(true); })
        .catch(function () { settle(false); });
    });
  }

  /* ---- v0.13 主页轻音乐（合成，零音频文件） ----
   * 四个声部按 8 小节谱排程：低音 / 和弦轻扫 / 八分琶音 / 主旋律，
   * 谱在 config 的 AUDIO.home（MIDI 记谱），改曲子只动配置不动代码。
   *
   * 为什么中间要多一个闸门（homeGate）：振荡器是提前一小节排进时间轴的，
   * 只 clearInterval 拦不住已经排好的音——切到关卡后还会再响一整小节（2.4s），
   * 听起来就是"主页音乐切不过去"。闸门 30ms 拉到 0、随后硬停振荡器。 */
  var HOME_OSC = [], homeGate = null, homeLead = null, homeSeq = null;
  /* v0.49：每一代拥有独立 gate/lead/delay（详见 miniprogram/game.js 同处注释）。
   * v0.47 只停旧振荡器，仍共用 gate 与 delay；快速切页时旧回声尾巴会被新开闸放大。 */
  var homeGen = null, homeDying = [];

  function stopHomeGen(gen) {
    if (!gen) return;
    if (gen.stopTimer) { clearTimeout(gen.stopTimer); gen.stopTimer = 0; }
    if (gen.seq && gen.seq.timer) { clearInterval(gen.seq.timer); gen.seq.timer = 0; }
    if (gen.watch) { clearTimeout(gen.watch); gen.watch = 0; }
    for (var i = 0; i < gen.osc.length; i++) {
      try { gen.osc[i].stop(); } catch (e) {}
    }
    gen.osc = [];
    try {
      if (gen.gate && gen.gate.gain) {
        if (gen.gate.gain.cancelScheduledValues) gen.gate.gain.cancelScheduledValues(0);
        if (gen.gate.gain.setValueAtTime) gen.gate.gain.setValueAtTime(0, AC ? AC.currentTime : 0);
        gen.gate.gain.value = 0;
      }
    } catch (e) {}
    try { if (gen.gate) gen.gate.disconnect(); } catch (e) {}
    try { if (gen.lead) gen.lead.disconnect(); } catch (e) {}
    try { if (gen.delay) gen.delay.disconnect(); } catch (e) {}
    try { if (gen.fb) gen.fb.disconnect(); } catch (e) {}
    try { if (gen.wet) gen.wet.disconnect(); } catch (e) {}
    var k = homeDying.indexOf(gen);
    if (k >= 0) homeDying.splice(k, 1);
  }

  function flushHomeDead() {
    var list = homeDying.slice(0);
    homeDying = [];
    for (var i = 0; i < list.length; i++) stopHomeGen(list[i]);
  }

  function createHomeGen() {
    if (!AC) return null;
    var gen = { osc: [], gate: null, lead: null, delay: null, fb: null, wet: null,
      seq: null, watch: 0, stopTimer: 0 };
    try {
      gen.gate = AC.createGain();
      gen.gate.gain.value = 0;
      gen.gate.connect(bgmGain);
      var E = (C.AUDIO.home && C.AUDIO.home.echo) || {};
      gen.lead = AC.createGain();
      gen.lead.gain.value = 1;
      gen.lead.connect(gen.gate);
      if (AC.createDelay && E.delay) {
        gen.delay = AC.createDelay(1.0);
        gen.fb = AC.createGain();
        gen.wet = AC.createGain();
        gen.delay.delayTime.value = E.delay;
        gen.fb.gain.value = E.feedback || 0.24;
        gen.wet.gain.value = E.wet || 0.22;
        gen.lead.connect(gen.delay);
        gen.delay.connect(gen.fb); gen.fb.connect(gen.delay);
        gen.delay.connect(gen.wet); gen.wet.connect(gen.gate);
      }
    } catch (e) {
      stopHomeGen(gen);
      return null;
    }
    return gen;
  }

  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  /* 单个泛音：线性起音 + 指数衰减 —— 木琴/音盒的"颗粒"就来自这个包络 */
  function homePartial(freq, at, dur, peak, type, attack, dest) {
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = type;
    o.frequency.value = freq;
    var a = Math.max(0.003, attack || 0.006);
    var d = Math.max(dur, a + 0.03);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(peak, at + a);
    g.gain.exponentialRampToValueAtTime(0.0001, at + d);
    o.connect(g); g.connect(dest || homeGate);
    o.start(at); o.stop(at + d + 0.05);
    o._end = at + d + 0.05;
    HOME_OSC.push(o);
    /* v0.47：长驻主页时按"响完没有"清一遍，避免几百个已结束的振荡器一直被引用 */
    if (HOME_OSC.length > 300) {
      var keep = [], nowT = AC.currentTime;
      for (var pi = 0; pi < HOME_OSC.length; pi++) {
        if ((HOME_OSC[pi]._end || 0) > nowT) keep.push(HOME_OSC[pi]);
      }
      HOME_OSC = keep;
      if (homeGen) homeGen.osc = keep;
    }
  }
  /* 木琴音：基音 + 很弱的 4 倍频泛音（给一点"木"的亮度，不是钟声） */
  function homeMallet(freq, at, dur, peak, dest) {
    homePartial(freq, at, dur, peak, 'sine', 0.006, dest);
    homePartial(freq * 4.02, at, dur * 0.26, peak * 0.14, 'sine', 0.004, dest);
  }
  /* 力度/时间抖动：确定性哈希，同一遍听感稳定，但每个音不完全一样 */
  function hJit(i) { var x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }

  function homeBar(bar, t0, beat) {
    var H = C.AUDIO.home, P = H.prog, i = bar % P.length;
    var ch = P[i], g = H.gain || {};
    /* 低音：1、3 拍各一下，三角波，1.7 拍收 */
    homePartial(mtof(ch.b), t0, beat * 1.7, g.bass || 0.17, 'triangle', 0.012);
    homePartial(mtof(ch.b), t0 + beat * 2, beat * 1.5, (g.bass || 0.17) * 0.82, 'triangle', 0.012);
    /* 和弦轻扫：第一拍把三个和弦音错开 20ms 扫下来，音量很低，只做和声垫 */
    for (var c = 0; c < ch.ch.length; c++) {
      homePartial(mtof(ch.ch[c]), t0 + c * 0.02, beat * 1.6, g.chord || 0.05, 'triangle', 0.02);
    }
    /* 八分琶音 */
    var arp = H.arp || [0, 1, 2, 1];
    for (var k = 0; k < 8; k++) {
      var idx = arp[k % arp.length];
      var m = idx === 3 ? ch.ch[0] + 12 : ch.ch[idx];
      var v = (g.arp || 0.085) * (0.85 + 0.3 * hJit(bar * 8 + k));
      homeMallet(mtof(m), t0 + k * beat / 2 + hJit(bar * 8 + k + 99) * 0.006, beat * 0.55, v);
    }
    /* 主旋律 */
    var mel = H.melody || [], mb = bar % P.length;
    for (var q = 0; q < mel.length; q++) {
      var n = mel[q];
      if (n[0] !== mb) continue;
      homeMallet(mtof(n[2]), t0 + n[1] * beat, n[3] * beat * 1.15, g.lead || 0.125, homeLead);
    }
  }

  function homeStart() {
    if (!AC || !enabled.bgm) return;
    resumeAudio();                               // v0.14.2：挂起的 AudioContext 先叫醒，否则排了也不响
    if (homeGen && homeGen.seq) { applyBgmGain(); return; }   // 已在放
    if (homeGen) homeStop(false);                // 异常残留：先硬停，别挡新代
    var H = C.AUDIO.home;
    if (!H || !H.prog) return;
    /* 旧代整张图先断开（含 delay 反馈环），再建新代 */
    flushHomeDead();
    var gen = createHomeGen();
    if (!gen) return;
    homeGen = gen; HOME_OSC = gen.osc; homeGate = gen.gate; homeLead = gen.lead;
    /* 闸门直接置 1：每个音自带 5~20ms 起音，闸门不需要再淡入；
     * 用 ramp 反而要看音频时钟推进，页面在后台时会停在 0 → 误判"没声音"。 */
    try {
      if (gen.gate.gain.cancelScheduledValues) gen.gate.gain.cancelScheduledValues(AC.currentTime);
      gen.gate.gain.value = 1;
    } catch (e) {}
    var beat = 60 / (H.bpm || 100), bar = beat * 4;
    var seq = gen.seq = { bar: 0, nextT: AC.currentTime + 0.04, timer: 0 };
    homeSeq = seq;
    var tick = function () {
      if (!homeGen || homeGen.seq !== seq || !AC) return;
      var horizon = AC.currentTime + bar * 0.98 + 0.05, guard = 0;
      while (seq.nextT < horizon && guard++ < 4) {
        homeBar(seq.bar, seq.nextT, beat);
        seq.nextT += bar; seq.bar++;
      }
    };
    tick();
    seq.timer = setInterval(tick, 400);           // 提前一小节排程，定时器抖动不影响发音
    applyBgmGain();
  }

  function homeStop(soft) {
    var gen = homeGen;
    if (gen) {
      if (gen.seq && gen.seq.timer) { clearInterval(gen.seq.timer); gen.seq.timer = 0; }
      gen.seq = null;
    }
    homeGen = null; homeSeq = null; HOME_OSC = [];
    homeGate = null; homeLead = null;
    flushHomeDead();
    if (!gen || !AC) return;
    /* soft=true：进关卡时主页曲淡出 150ms，给 mp3 一点缓冲时间。
     * 硬切（30ms）会先静音一两百毫秒，听感就是"音乐没了"。 */
    var ramp = soft ? 0.15 : 0.03;
    try {
      gen.gate.gain.cancelScheduledValues(AC.currentTime);
      gen.gate.gain.setValueAtTime(gen.gate.gain.value, AC.currentTime);
      gen.gate.gain.linearRampToValueAtTime(0, AC.currentTime + ramp);
    } catch (e) { try { if (gen.gate) gen.gate.gain.value = 0; } catch (e2) {} }
    /* 这一代自己的 gate/delay，新代开闸不会把它复活 */
    homeDying.push(gen);
    gen.stopTimer = setTimeout(function () {
      gen.stopTimer = 0;
      stopHomeGen(gen);
    }, soft ? 190 : 60);
  }

  /* ---- 关卡 mp3：每首一个 <audio>，开局预载 ----
   * 切曲 = 暂停旧的 + 播新的，两步同步完成；预载把"点开始后等几百毫秒才响"
   * 这段等待吃掉了。音量 0→目标用 60ms 抬起，避免爆音。 */
  var EL = {}, curEl = null, bgmFileNow = '';

  function bgmFile(key) {
    var A = C.AUDIO, m = A.bgm || {};
    if (key === 'home') return m.home || '';
    var arr = m.lv || [];
    if (!arr.length) return m.home || '';
    var i = parseInt(String(key).replace(/^lv/, ''), 10);
    return arr[((isFinite(i) && i > 0 ? i - 1 : 0) % arr.length)];
  }
  function elFor(file) {
    if (EL[file]) return EL[file];
    var el = new Audio();
    el.loop = true;
    el.preload = 'auto';
    el.volume = 0;
    try { el.src = C.AUDIO.base + file; } catch (e) {}
    EL[file] = el;
    return el;
  }
  /* v0.14.1：预载只建元素（preload=auto 会自己缓冲），不真的 play()。
   * 加闸门是为了"只建一次"——反复进来会重复请求 4 个文件。 */
  var bgmPreloaded = false;
  function preloadBgm() {
    if (bgmPreloaded) return;
    bgmPreloaded = true;
    var lv = (C.AUDIO.bgm && C.AUDIO.bgm.lv) || [];
    for (var i = 0; i < lv.length; i++) elFor(lv[i]);
  }
  /* 首播兜底：play() 在"还没缓冲好"时会 reject，不重试就是「进关卡没音乐」。
   * 一次 canplay 补播 + 320ms 看门狗，两道就够，不做无限重试。 */
  function armWatch(el, file) {
    if (el._watch) { clearTimeout(el._watch); el._watch = null; }
    el._watch = setTimeout(function () {
      el._watch = null;
      if (!enabled.bgm || bgmFileNow !== file) return;
      if (el.paused) { var q = el.play(); if (q && q.catch) q.catch(function () {}); }
    }, 320);
  }
  function startEl(el, file) {
    var p = el.play();
    if (p && p.catch) {
      p.catch(function () {
        if (!el.addEventListener) return;
        var once = function () {
          el.removeEventListener('canplay', once);
          if (enabled.bgm && bgmFileNow === file) {
            var q = el.play(); if (q && q.catch) q.catch(function () {});
          }
        };
        el.addEventListener('canplay', once);
      });
    }
    armWatch(el, file);
  }
  function pauseAll(except) {
    for (var k in EL) {
      if (!Object.prototype.hasOwnProperty.call(EL, k)) continue;
      var el = EL[k];
      if (el === except) continue;
      if (!el.paused) { try { el.pause(); } catch (e) {} }
      try { el.volume = 0; } catch (e) {}
    }
  }
  function bgmTarget() {
    if (!enabled.bgm) return 0;
    return ducked ? C.AUDIO.bgmDuckVolume : C.AUDIO.bgmVolume;
  }
  /* v0.13 响度对齐：每首乘自己的 trim 系数（见 config 注释），
   * 不然四首关卡曲之间会差 10dB。 */
  function trimOf(key) {
    /* 传进来的可能是文件名（bgm_lv1.mp3），也可能只是键（home），统一去掉扩展名 */
    var k = String(key || '').replace(/\.mp3$/i, '');
    var t = (C.AUDIO.trim || {})[k];
    return (typeof t === 'number' && t > 0) ? t : 1;
  }
  function applyBgmGain() {
    var v = bgmTarget();
    if (curEl) { try { curEl.volume = Math.max(0, Math.min(1, v * trimOf(bgmFileNow))); } catch (e) {} }
    if (bgmGain && AC) {
      try {
        if (bgmGain.gain.cancelScheduledValues) bgmGain.gain.cancelScheduledValues(AC.currentTime);
        bgmGain.gain.value = v * trimOf('home');
      } catch (e) {}
    }
  }
  function bgmPlay(key) {
    var file = bgmFile(key);
    if (!file) {                                  // 主页/关卡列表：合成轻音乐
      pauseAll(null);
      curEl = null; bgmFileNow = '';
      homeStart();
      return;
    }
    homeStop(true);                               // 进关卡：主页曲淡出 150ms 让位给 mp3
    preloadBgm();
    var el = elFor(file);
    /* 同一首已经在放就别重头开始——1~5 关都是 lv1，换关不该把音乐倒回去 */
    if (el === curEl && !el.paused) {
      try { el.volume = Math.min(1, bgmTarget() * trimOf(file)); } catch (e) {}
      armWatch(el, file);
      return;
    }
    pauseAll(el);
    curEl = el; bgmFileNow = file;
    /* 音量直接给到位：曲目本身从静音开始，不存在爆音；
     * 淡入只会让"点开始"到出声多等几十毫秒。
     * v0.14.1：不再 currentTime=0 —— 元数据没到之前赋值会抛、还可能触发一次重解；
     * 回到同一首时"接着放"比"倒回开头"更不容易听出接缝。 */
    try { el.volume = Math.min(1, bgmTarget() * trimOf(file)); } catch (e) {}
    startEl(el, file);
  }
  function bgmSetScene(key) {
    if (!key || key === bgmScene) { if (unlocked && enabled.bgm) bgmPlay(bgmScene); return; }
    bgmScene = key;
    if (!unlocked || !enabled.bgm) return;
    bgmPlay(key);
  }
  /* v0.48：超时失败时停掉背景曲给失败乐句让路，但保留 bgmScene，
   * 复活时 setLevelScene() 会自然恢复。 */
  function bgmHalt() {
    pauseAll(null);
    homeStop(false);
    curEl = null; bgmFileNow = '';
  }
  /* 第一次用户手势（解锁音频）后进入：主页直接起播 */
  function startBgm() {
    if (!unlocked || !enabled.bgm) { applyBgmGain(); return; }
    preloadBgm();
    bgmPlay(bgmScene);
  }

  /* ---- 音效：buffer 优先，元素池次之，合成兜底 ---- */
  function playElement(name, rate, gain) {
    var url = C.AUDIO.base + C.AUDIO.files[name];
    if (!url) return false;
    var arr = pool[name] || (pool[name] = []);
    var i = (poolIdx[name] = ((poolIdx[name] || 0) + 1) % 3);
    var el = arr[i];
    if (!el) { el = arr[i] = new Audio(url); el.preload = 'auto'; }
    try {
      el.currentTime = 0;
      el.playbackRate = rate;
      el.volume = Math.max(0, Math.min(1, gain));
      var p = el.play();
      if (p && p.catch) p.catch(function () {});
      return true;
    } catch (e) { return false; }
  }
  function playSfx(name) {
    if (!enabled.sfx) return;
    if (name === 'sfx_snap' && snapVoices >= C.AUDIO.snapVoices) return;
    if (name === 'sfx_tap') {                 // 连点丢帧，避免机关枪
      var t = Date.now();
      if (t - lastTapAt < C.AUDIO.tapGuardMs) return;
      lastTapAt = t;
    }
    // 每次 ±5% 变调 + ±5% 音量：90ms 的木头声听不出音高差，但能打散复读机感
    var rate = 1 + (Math.random() * 0.10 - 0.05);
    var gain = (C.AUDIO.sfxGain[name] || 0.9) * (0.95 + Math.random() * 0.10);
    /* v0.27：非木质风格必须走合成（wav 缓冲是固定的木质录音，换风格听不出差别）。
     * wood 保持原优先级（buffer → element → synth），零回归。
     * v0.31：通关音属于"情绪表达"，不随材质风格变，任何风格都优先播重制素材。 */
    /* v0.48：sfx_timeup 与 sfx_win 同属情绪表达，任何音效风格下都直接走合成 */
    /* v0.92：sfx_coin 也走素材播放 —— 它只在结算页响一次，
     * 没有对应的合成实现，跟风格走会变成静音。 */
    if (sfxStyleKey === 'wood' || name === 'sfx_win' || name === 'sfx_timeup' ||
      name === 'sfx_coin') {
      if (buf[name] && AC) {
        try {
          var s = AC.createBufferSource();
          s.buffer = buf[name];
          s.playbackRate.value = rate;
          var g = AC.createGain();
          g.gain.value = gain;
          s.connect(g); g.connect(masterGain);
          if (name === 'sfx_snap') { snapVoices++; s.onended = function () { snapVoices--; }; }
          s.start();
          return;
        } catch (e) { /* 落到下面 */ }
      }
      if (elementMode && playElement(name, rate, gain)) return;
    }
    if (synth[name]) synth[name]();
  }

  var audio = {
    unlock: function () {
      resumeAudio();
      unlocked = true;
      loadBuffers();
      startBgm();
    },
    setEnabled: function (sfx, bgm) {
      enabled.sfx = sfx; enabled.bgm = bgm;
      if (!bgm) {
        /* 先撤看门狗再停，否则 320ms 后的补播会把刚关掉的又放起来 */
        if (curEl && curEl._watch) { clearTimeout(curEl._watch); curEl._watch = null; }
        pauseAll(null); curEl = null; bgmFileNow = '';   // 关卡 mp3
        homeStop();                               // 主页轻音乐（同时清掉已排程的音）
      } else if (unlocked) bgmPlay(bgmScene);
      applyBgmGain();
    },
    duck: function (on) { ducked = !!on; applyBgmGain(); },
    setScene: function (k) { bgmSetScene(k); },   // v0.5：主页 / 关卡多场景 BGM
    halt: function () { bgmHalt(); },             // v0.48：失败乐句前让背景安静（不改场景）
    setSfxStyle: function (key) {                  // v0.27：切换交互音效风格
      if (!C.SFX_STYLES || !C.SFX_STYLES[key]) key = 'wood';
      sfxStyleKey = key;
      synth = buildSfxSynth(key);
    },
    setVisible: function (v) {                    // 切后台：停调度并静音；回前台恢复
      if (!v) {
        if (curEl && curEl._watch) { clearTimeout(curEl._watch); curEl._watch = null; }
        pauseAll(null); homeStop();               // 切后台：两边都停，别继续排程
      } else if (unlocked && enabled.bgm) {
        bgmPlay(bgmScene);
      }
    },
    play: function (name) {
      if (!enabled.sfx) return;
      resumeAudio();
      playSfx(name);
    }
  };
  /* 调试/验收钩子：tools/audio_probe.html 用它直接驱动 BGM 并读回状态 */
  audio.bgmInfo = function () {
    var info = {
      scene: bgmScene, home: !!homeGen, gain: (bgmGain && bgmGain.gain) ? bgmGain.gain.value : null,
      gate: (homeGen && homeGen.gate && homeGen.gate.gain) ? homeGen.gate.gain.value : null,
      preloaded: !!bgmPreloaded, els: Object.keys(EL).length, ac: AC ? AC.state : null,
      live: (function () {
        if (!AC || !homeGen) return 0;
        var n = 0, now = AC.currentTime;
        for (var i = 0; i < homeGen.osc.length; i++) if ((homeGen.osc[i]._end || 0) > now) n++;
        return n;
      })(),
      dead: homeDying.length,
      playing: (function () { var n = 0; for (var k in EL) if (EL[k] && !EL[k].paused) n++; return n; })()
    };
    if (curEl) {
      info.src = curEl.src; info.file = bgmFileNow;
      info.volume = curEl.volume; info.paused = curEl.paused; info.loop = curEl.loop;
      info.ready = curEl.readyState;                 // 4 = 预载完成，切过来能立刻响
    }
    return info;
  };
  window.__audio = audio;

  /* ---------------- 震动 ---------------- */
  function vibrate(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {}
  }

  /* ---------------- 图片（素材未到位则跳过，避免 404） ---------------- */
  var images = {};
  /* v0.77：加一个进度回调 —— 启动页要按「已到几张 / 共几张」推进度条 */
  function loadArt(done, onp) {
    if (!C.ART.enabled) { done(); return; }
    var keys = [], total = 0, loaded = 0;
    for (var k in C.ART.files) { keys.push(k); total++; }
    if (!total) { done(); return; }
    var finished = false;
    var tick = function () {
      if (onp) { try { onp(loaded / total); } catch (e) {} }
    };
    var finish = function () { if (finished) return; finished = true; done(); };
    keys.forEach(function (k) {
      var img = new Image();
      img.onload = function () { images[k] = img; loaded++; tick(); if (loaded === total) finish(); };
      img.onerror = function () { loaded++; tick(); if (loaded === total) finish(); };
      img.src = C.ART.base + C.ART.files[k];
    });
    setTimeout(finish, 2000);   // 兜底：图片卡住也要能进游戏
  }

  /* ---------------- 输入 ---------------- */
  var inputHandler = null;
  function emit(type, x, y) { if (inputHandler) inputHandler(type, x, y); }

  function bindInput(fn) {
    inputHandler = fn;
    var usePointer = !!window.PointerEvent;
    var activeId = null;

    function canvasPos(clientX, clientY) {
      var r = canvas.getBoundingClientRect();
      return [clientX - r.left, clientY - r.top];
    }

    if (usePointer) {
      canvas.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        if (activeId !== null) return;           // 只允许单指抓取
        activeId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        var p = canvasPos(e.clientX, e.clientY);
        emit('down', p[0], p[1]);
      }, { passive: false });
      canvas.addEventListener('pointermove', function (e) {
        if (e.pointerId !== activeId) return;
        e.preventDefault();
        var p = canvasPos(e.clientX, e.clientY);
        emit('move', p[0], p[1]);
      }, { passive: false });
      var up = function (e) {
        if (e.pointerId !== activeId) return;
        activeId = null;
        var p = canvasPos(e.clientX, e.clientY);
        emit('up', p[0], p[1]);
      };
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', function (e) {
        if (e.pointerId !== activeId) return;
        activeId = null;
        emit('cancel', 0, 0);
      });
    } else {
      // 老设备：只挂 touch，绝不同时挂 click（否则会触发两次）
      canvas.addEventListener('touchstart', function (e) {
        e.preventDefault();
        if (activeId !== null) return;
        var t = e.changedTouches[0];
        activeId = t.identifier;
        var p = canvasPos(t.clientX, t.clientY);
        emit('down', p[0], p[1]);
      }, { passive: false });
      canvas.addEventListener('touchmove', function (e) {
        e.preventDefault();
        for (var i = 0; i < e.changedTouches.length; i++) {
          var t = e.changedTouches[i];
          if (t.identifier === activeId) {
            var p = canvasPos(t.clientX, t.clientY);
            emit('move', p[0], p[1]);
          }
        }
      }, { passive: false });
      canvas.addEventListener('touchend', function (e) {
        e.preventDefault();
        for (var i = 0; i < e.changedTouches.length; i++) {
          var t = e.changedTouches[i];
          if (t.identifier === activeId) {
            activeId = null;
            var p = canvasPos(t.clientX, t.clientY);
            emit('up', p[0], p[1]);
          }
        }
      }, { passive: false });
      canvas.addEventListener('touchcancel', function () {
        activeId = null; emit('cancel', 0, 0);
      }, { passive: false });
    }

    // 桌面端：鼠标已由 pointer 覆盖；这里只补键盘/右键屏蔽
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    // 阻止 iOS 双击缩放 / 双指缩放
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    document.addEventListener('dblclick', function (e) { e.preventDefault(); });
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    var game = window.TANGRAM_CORE({
      ctx: ctx,
      size: viewportSize,
      dpr: function () { return Math.min(window.devicePixelRatio || 1, 3); },
      safeInsets: readSafeInsets,
      bindInput: bindInput,
      storage: storage,
      audio: audio,
      vibrate: vibrate,
      images: images,
      /* v0.77：先停在启动页，等字体 + 图片都就绪再进主页 */
      boot: true,
      /* v0.9：浏览器没有真广告/真云开发，两个适配层都返回「不可用」，
       * 核心层自动降级（广告走模拟、榜单显示未开启云同步） */
      ad: window.TANGRAM_AD.createAd(),
      cloud: window.TANGRAM_CLOUD.createCloud(),
      share: function (opt) {                     // v0.5 邀请有礼 / v0.8 分享成品图案
        opt = opt || {};
        var text = opt.text || '一起来拼图！';
        var url = location.href;
        try {
          if (navigator.share) navigator.share({ title: opt.title || '方寸巧拼', text: text, url: url });
          else if (navigator.clipboard) navigator.clipboard.writeText(text + ' ' + url);
        } catch (e) {}
      },
      onHide: function (cb) {
        document.addEventListener('visibilitychange', function () {
          if (document.hidden) { audio.setVisible(false); cb(); }
        });
      },
      onShow: function (cb) {
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden) { audio.setVisible(true); cb(); }
        });
      }
    });
    game.init();
    window.__game = game;

    var timer = null;
    function onResize() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { game.resize(); }, 100);
    }
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', function () { setTimeout(onResize, 260); });
    // iOS 地址栏收起展开
    window.addEventListener('scroll', function () { window.scrollTo(0, 0); });
  }

  /* v0.76 展示字体：站酷快乐体子集（assets/fonts/，约 244KB，SIL OFL 授权）。
   * FontFace 是异步的：最多等 800ms，字体没到也照常进入游戏（自动回退圆体 / 系统黑体）。 */
  function loadFont(done) {
    var fam = (C.FONT && C.FONT.family) || 'QiaoDisplay';
    var file = (C.FONT && C.FONT.file) || 'assets/fonts/qiao-display.ttf';
    var settled = false;
    var fin = function () { if (!settled) { settled = true; done(); } };
    try {
      if (window.FontFace && document.fonts && document.fonts.add) {
        var ff = new FontFace(fam, 'url(' + file + ')');
        ff.load().then(function (f) { document.fonts.add(f); fin(); }, fin);
      } else { fin(); }
    } catch (e) { fin(); }
    setTimeout(fin, 800);
  }

  /* v0.77 启动顺序：先起引擎（启动页立刻可见，不再是白屏），
   * 再并行加载展示字体与图片 —— 旧版是全都加载完才 init，用户先看到 1~2 秒空白。 */
  boot();
  var g0 = window.__game;
  if (g0 && g0.setBoot) g0.setBoot(0.06, '正在准备画框…');
  loadFont(function () {
    if (g0 && g0.setBoot) g0.setBoot(0.16, '正在加载材质…');
    loadArt(function () {
      if (g0 && g0.bootDone) g0.bootDone();
    }, function (p) {
      if (g0 && g0.setBoot) g0.setBoot(0.16 + 0.84 * p, '正在加载材质…');
    });
  });
})();
