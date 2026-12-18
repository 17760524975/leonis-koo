/* 方寸巧拼 · 网页平台适配层
 * 只做「浏览器 ↔ 核心」的桥：Canvas / 尺寸 / 安全区 / 触摸 / 存档 / 音频 / 震动 / 图片
 * 核心逻辑一行都不在这里。
 */
(function () {
  'use strict';
  var C = window.TANGRAM_CONFIG;

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d', { alpha: false });
  if ('imageSmoothingQuality' in ctx && C && C.RENDER) {
    ctx.imageSmoothingQuality = C.RENDER.smoothing || 'high';
  }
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
  /* v0.144：浏览器预览在 PC 上 devicePixelRatio 也常是 1。
   * 用指针类型/UA 识别桌面端，强制至少 2× 超采样；移动端保持原上限口径。 */
  function isDesktopPlatform() {
    var ua = '';
    try { ua = String(navigator.userAgent || ''); } catch (e) {}
    try {
      if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) return true;
    } catch (e) {}
    return /windows|macintosh|linux/i.test(ua);
  }
  function displayDpr() {
    var pr = window.devicePixelRatio || 1;
    var R = C && C.RENDER ? C.RENDER : {};
    if (isDesktopPlatform()) return Math.max(pr, R.pcMinDpr || 2);
    return Math.min(pr, 3);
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
  var AC = null, masterGain = null;
  var buf = {}, pool = {}, poolIdx = {};
  var enabled = { sfx: true, bgm: true };
  var ducked = false, snapVoices = 0, lastTapAt = 0;
  var unlocked = false, buffersReady = false, loadedOk = 0, elementMode = false;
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

  /* ---- v0.115：合成主页曲引擎已删（与 miniprogram/game.js 同步） ----
   * 用户 12/9：「把代码里老的音乐素材都删除掉」。主页曲早已是预渲染 mp3，
   * 这段合成引擎（乐谱 + 四声部排程 + 代际隔离）只剩兜底用途，整段清掉。
   * 旧的 8 小节乐谱在 config.js 的 AUDIO.home 里，也已删除。 */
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
  /* v0.116：起播前把位置按回 0，然后才 play —— 不再「按记录的位置 seek」。 */
  function startEl(el, file) {
    try { el.currentTime = 0; } catch (e) {}
    var p = el.play();
    setTimeout(function () {
      if (!el || bgmFileNow !== file || el.paused) return;
      try { if (el.currentTime > 0.6) el.currentTime = 0; } catch (e) {}
    }, 120);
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
  /* v0.116：切场景「一律从头起播」（与 miniprogram/game.js 同口径）
   * 用户 12/9 第 4 条：进关卡要重新开头放关卡曲，回主页/列表页也要重新开头放主页曲，
   * 不要接着上次进度。v0.115 那版记账续播读反了，这一版整套删掉。
   * HTML5 <audio> 的 pause/play 本身保留 currentTime（换焦点、长时间暂停后
   * 浏览器还可能重载源），所以起播前显式把 currentTime 按回 0。 */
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
  }
  function bgmPlay(key) {
    var file = bgmFile(key);
    if (!file) {                                  // 配置里没给文件：安静（合成兜底已删）
      pauseAll(null);
      curEl = null; bgmFileNow = '';
      return;
    }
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
    /* v0.97：sfx_yes 是预制人声，同样只走素材 —— 合成器里没有它，
   * 一旦落到 synth[name] 分支就是静音。 */
  /* v0.99：sfx_mul（10 倍奖励的翻倍音）也是预渲染素材，合成器里没有它。 */
  /* v0.111：sfx_perfect（三星通关的「Perfect!」）同样是预制人声。 */
  if (sfxStyleKey === 'wood' || name === 'sfx_win' || name === 'sfx_timeup' ||
      name === 'sfx_coin' || name === 'sfx_yes' || name === 'sfx_mul' ||
      name === 'sfx_perfect') {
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
        pauseAll(null); curEl = null; bgmFileNow = '';   // 关卡 mp3（位置已记账）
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
        pauseAll(null);                           // 切后台：全停（位置已记账，回前台接着放）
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
      scene: bgmScene,
      /* v0.115：合成主页曲引擎已删，这三个字段只为兼容验收脚本保留（home 恒 false） */
      home: false, gain: null, gate: null,
      preloaded: !!bgmPreloaded, els: Object.keys(EL).length, ac: AC ? AC.state : null,
      live: 0, dead: 0,
      /* v0.116：位置不再记账（进出关卡一律从头，见 startEl） */
      playing: (function () { var n = 0; for (var k in EL) if (EL[k] && !EL[k].paused) n++; return n; })()
    };
    if (curEl) {
      info.src = curEl.src; info.file = bgmFileNow;
      info.volume = curEl.volume; info.paused = curEl.paused; info.loop = curEl.loop;
      info.ready = curEl.readyState;                 // 4 = 预载完成，切过来能立刻响
      info.cur = (typeof curEl.currentTime === 'number') ? curEl.currentTime : null;
      info.seeks = curEl._seeks || 0;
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
  /* v0.117：加载页进度改成「真加载」—— 与 miniprogram/game.js 同一套实现。
   * 用户 12/10 第 1 条：「加载页很快就过了，很不真实」。
   * 旧版 24 张并行、每张 1/24，快机上 150ms 全到齐 → 条一瞬到底，再干等 1.4s。
   * 现在分四段串行（木盒 → 主界面 → 卡纸 → 预算热），段内按张数推进。 */
  function loadArt(done, onp) {
    if (!C.ART.enabled) { done(); return; }
    var all = [], k;
    for (k in C.ART.files) all.push(k);
    if (!all.length) { done(); return; }
    var bootKeys = all.filter(function (x) { return x === 'boot_bg'; });
    var rest = all.filter(function (x) { return x !== 'boot_bg'; });
    var homeKeys = rest.filter(function (x) { return x === 'logo' || x === 'home_bg' || /^ic_/.test(x); });
    var playKeys = rest.filter(function (x) { return homeKeys.indexOf(x) < 0; });
    var PH = [
      { keys: bootKeys, w: 0.14, label: '正在打开木盒…' },
      { keys: homeKeys, w: 0.32, label: '正在加载主界面…' },
      { keys: playKeys, w: 0.32, label: '正在准备卡纸…' }
    ];
    var finished = false;
    function finish() { if (finished) return; finished = true; done(); }
    function report(v, label) { if (onp) { try { onp(v, label); } catch (e) {} } }
    var watchdog = setTimeout(finish, 8000);

    var pi = 0;
    function phase() {
      if (finished) return;
      if (pi >= PH.length) { warm(); return; }
      var ph = PH[pi], keys = ph.keys, total = keys.length;
      var base = 0, i;
      for (i = 0; i < pi; i++) base += PH[i].w;
      if (!total) { pi++; phase(); return; }
      var left = total, moved = false;
      function tick() { report(base + ph.w * (total - left) / total, ph.label); }
      function oneDone() {
        if (moved) return;
        left--; tick();
        if (!left) { moved = true; pi++; setTimeout(phase, 0); }
      }
      tick();
      keys.forEach(function (key) {
        var img = new Image();
        img.onload = function () { images[key] = img; oneDone(); };
        img.onerror = oneDone;
        img.src = C.ART.base + C.ART.files[key];
      });
    }

    /* ④ 预热：离屏缩画一遍，强制解码（首帧卡顿的根源） */
    function warm() {
      var keys = Object.keys(images), i = 0, g2 = null, cv = null;
      try {
        cv = document.createElement('canvas');
        cv.width = 8; cv.height = 8;
        g2 = cv.getContext('2d');
      } catch (e) { g2 = null; }
      function next() {
        if (finished) return;
        if (i >= keys.length) { report(1, '正在校验画面…'); clearTimeout(watchdog); finish(); return; }
        var im = images[keys[i++]];
        if (g2) { try { g2.clearRect(0, 0, 8, 8); g2.drawImage(im, 0, 0, 8, 8); } catch (e) {} }
        report(0.78 + 0.22 * i / Math.max(1, keys.length), '正在校验画面…');
        setTimeout(next, 0);
      }
      next();
    }

    phase();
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
      dpr: displayDpr,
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
        /* v0.118：链接带上和分享卡同一套参数（lv / s / iv），
         * 浏览器里点开就是那一关 —— 验收现场要能复现真机的落地，
         * 不然「点开就拼这一关」在网页预览里永远是句空话。 */
        var url = location.origin + location.pathname;
        var qs = [];
        if (opt.invite) qs.push('iv=' + encodeURIComponent(opt.invite));
        if (opt.query) qs.push(opt.query);
        if (qs.length) url += '?' + qs.join('&');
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

    /* v0.118：分享落地，和小游戏端同一套参数（lv / s / iv）。
     * 冷启动读地址栏，等于小程序端的 getLaunchOptionsSync().query；
     * 网页没有「后台唤起」这回事，所以不需要 onShow 那一路。
     * 只在带了 lv 时才动手 —— _shot.html 的 ?s=场景 不能被这里吃掉。 */
    try {
      var _lq = new URLSearchParams(location.search);
      if (_lq.get('lv')) game.openSharedLevel(_lq.get('s') || '', _lq.get('lv'));
    } catch (e) {}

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

  /* v0.105 字体：回到系统黑体。
   * v0.96 曾用 FontFace 异步加载开源楷体；用户 12/4 要求撤回（config.FONT.file 已置空）。
   * 没有 file 就直接 done()，启动不再为字体多等一帧 —— 顺带消掉「先在楷体/宋体
   * 回退栈上画两帧、字体到了再跳一下」的观感。 */
  function loadFont(done) {
    var file = (C.FONT && C.FONT.file) || '';
    var fam = (C.FONT && C.FONT.family) || '';
    if (!file || !fam) { done(); return; }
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
    if (g0 && g0.setBoot) g0.setBoot(0.10, '正在准备画框…');
    loadArt(function () {
      if (g0 && g0.bootDone) g0.bootDone();
    }, function (p, label) {
      /* v0.117：label 按阶段给（打开木盒 / 加载主界面 / 准备卡纸 / 校验画面） */
      if (g0 && g0.setBoot) g0.setBoot(0.10 + 0.90 * p, label);
    });
  });
})();
