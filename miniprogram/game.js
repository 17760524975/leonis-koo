/* 方寸巧拼 · 微信小游戏平台适配层
 * 只做「wx.* ↔ 核心」的桥：Canvas / 尺寸 / 安全区 / 触摸 / 存档 / 音频 / 震动 / 图片
 * 核心逻辑全部在 js/core.js，两端同源。
 */
'use strict';

var CONFIG = require('./js/config.js');
var geom = require('./js/geom.js');
var judge = require('./js/judge.js');
var data = require('./js/levels.js');
var core = require('./js/core.js');
var cloudLib = require('./js/cloud.js');     // v0.9：微信登录 + 云存档 + 真实榜单
var profileLib = require('./js/wxprofile.js'); // v0.14：微信昵称 / 头像（原生授权按钮）
var friendLib = require('./js/friendrank.js'); // v0.18：好友榜（开放数据域 + 微信托管数据）
var adLib = require('./js/ad.js');           // v0.9：banner / 激励视频 / 插屏

/* ---------------- 画布 ---------------- */
var canvas = wx.createCanvas();
var ctx = canvas.getContext('2d');

/* ---------------- 全局错误「接住」（v0.135） ----------------
 * 用户 12/13 报「排行榜一直报错，但看不到具体内容」，截图里只有：
 *   regular expression: /wx[0-9a-f]{16}/: Stack overflow
 *   report error: Maximum call stack size exceeded  RangeError
 * 栈全在工具自己身上（WAGame.js 的 errorReport + extensions/inject/documentstart
 * 的 t.deepSerialize）。也就是说：**业务代码先抛了一个错，工具去上报它的时候，
 * 在「把错误相关对象深序列化 + 对超长堆栈跑正则」这一步又爆了一次栈**，
 * 原始的 message 就这么被吃掉了。
 *
 * 这里补三件事，规矩是「只碰字符串」：
 *   ① 接住 wx.onError / wx.onUnhandledRejection，把内容压成 300 字以内的纯文本；
 *   ② 只把**字符串**交给 console —— 永远不传对象 / 错误实例，避免再触发一次深序列化
 *      （这正是工具爆栈的入口）；
 *   ③ **主通道写 storage，不写 console**：工具「调试器 → Storage」面板只看值，
 *      不经过注入扩展的 deepSerialize，所以就算它再炸，诊断也不会丢。
 * 排查：Storage 里看 `__diag`（最近 16 条带阶段标记的记录）；
 *       控制台敲 __errDiag() / __errList() 也行（返回的都是纯字符串）。
 */
var ERR_LOG = [], ERR_LAST = null;
function briefMsg(e) {
  var s = '';
  try {
    if (typeof e === 'string') s = e;
    else if (e && (e.message || e.errMsg)) {
      s = String(e.message || e.errMsg);
      /* 堆栈只取第一帧：够定位到文件行，又不会把几千帧一起喂给正则 */
      var st = e.stack ? String(e.stack).split('\n')[1] : '';
      if (st) s += ' |' + st.replace(/^\s*at\s*/, ' at ');
    } else s = String(e);
  } catch (x) { s = '[unstringifiable]'; }
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > 300 ? s.slice(0, 300) + '…' : s;
}
/* 诊断环形缓冲：全部是标量，落 storage（`__diag`），不落 console */
var DIAG = [];
function diag(tag, extra) {
  var rec = { ms: Date.now(), tag: String(tag) };
  if (extra !== undefined && extra !== null) rec.info = String(extra).slice(0, 160);
  DIAG.push(rec);
  if (DIAG.length > 16) DIAG.shift();
  try { storage.set('__diag', JSON.stringify(DIAG)); } catch (x) {}
}
function catchErr(e, where) {
  var rec = { at: where, msg: briefMsg(e), t: Date.now() };
  ERR_LAST = rec;
  ERR_LOG.push(rec);
  if (ERR_LOG.length > 20) ERR_LOG.shift();
  diag('err:' + where, rec.msg);
  /* 只传字符串。工具那条爆栈的路子就是从「console 参数深序列化」进来的 */
  try { console.error('[方寸巧拼] ' + where + ' → ' + rec.msg); } catch (x) {}
}
try { if (wx.onError) wx.onError(function (e) { catchErr(e, 'onError'); }); } catch (e1) {}
try {
  if (wx.onUnhandledRejection) wx.onUnhandledRejection(function (r) { catchErr(r && r.reason, 'promise'); });
} catch (e2) {}
try {
  globalThis.__errDiag = function () { return ERR_LAST ? (ERR_LAST.at + ' → ' + ERR_LAST.msg) : '(无错误)'; };
  globalThis.__errList = function () { return ERR_LOG.slice(); };
} catch (e3) {}

/* ---------------- 系统信息（新旧 API 兼容） ---------------- */
function sysInfo() {
  var info = null;
  try {
    if (wx.getWindowInfo) info = wx.getWindowInfo();
    else info = wx.getSystemInfoSync();
  } catch (e) {
    info = { windowWidth: 375, windowHeight: 667, pixelRatio: 2, safeArea: null };
  }
  return info;
}

function viewportSize() {
  var i = sysInfo();
  return { w: i.windowWidth || 375, h: i.windowHeight || 667 };
}
/* v0.62：设备档位（官方《运行性能》的「机型适配」）——
 * benchmarkLevel 在 Android 上由微信给出（10 以下低端 / 20 以上高端），iOS 拿不到就按高端算。
 * 真机实测：Canvas 2D 的成本几乎全在填充率，而全屏填充 ∝ dpr²，
 * 所以档位第一件事就是压 dpr 上限，第二件事才是关阴影 / 减粒子。 */
var _devTier = -1;
function deviceInfo() {
  try {
    if (wx.getDeviceInfo) return wx.getDeviceInfo() || {};
    return wx.getSystemInfoSync() || {};
  } catch (e) { return {}; }
}
function deviceTier() {
  if (_devTier >= 0) return _devTier;
  var bl = deviceInfo().benchmarkLevel;
  _devTier = (typeof bl === 'number' && bl > 0) ? (bl < 10 ? 0 : bl < 20 ? 1 : 2) : 2;
  return _devTier;
}
/* v0.144：PC 微信窗口的 pixelRatio 通常是 1，按 1× 出图再放大后
 * 字体 / 图标 / 贴图都发虚。桌面端强制至少 CONFIG.RENDER.pcMinDpr 倍超采样，
 * 同时不突破原有档位上限，避免大窗口无限堆填充率。 */
function isDesktopPlatform() {
  var p = '';
  try { p = String(deviceInfo().platform || sysInfo().platform || '').toLowerCase(); } catch (e) {}
  return /windows|mac|linux|pc|devtools/.test(p);
}
function dpr() {
  var i = sysInfo();
  var pr = i.pixelRatio || 1;
  /* 3 → 2.5 省 31% 填充，3 → 2 省 56%；纯色矢量的观感差别远小于这笔收益 */
  var cap = deviceTier() >= 2 ? 2.5 : (deviceTier() === 1 ? 2 : 1.75);
  if (isDesktopPlatform()) {
    var min = (CONFIG.RENDER && CONFIG.RENDER.pcMinDpr) || 2;
    return Math.min(cap, Math.max(pr, min));
  }
  return Math.min(pr, cap);
}
function safeInsets() {
  var i = sysInfo();
  var sa = i.safeArea;
  if (!sa) return { top: 0, bottom: 0 };
  var sh = i.screenHeight || i.windowHeight || 0;
  return {
    top: sa.top || 0,
    bottom: Math.max(0, (i.screenHeight || sh) - (sa.bottom || 0))
  };
}

/* ---------------- 存档（同步 API） ---------------- */
var memStore = {};
var storage = {
  get: function (k) {
    try { var v = wx.getStorageSync(k); return v === '' || v === undefined ? (memStore[k] || null) : v; }
    catch (e) { return memStore[k] || null; }
  },
  set: function (k, v) {
    try { wx.setStorageSync(k, v); } catch (e) { memStore[k] = v; }
  }
};

/* ---------------- 音频 ----------------
 * 首选 wx.createWebAudioContext + decodeAudioData：低延迟、可精确循环、可变调。
 * 不可用 / 解码失败 → wx.createInnerAudioContext 元素池兜底（延迟略高但能出声）。
 * 全部失败 → Web Audio 合成兜底。任何一步失败都不抛异常。
 * iOS 静音键：obeyMuteSwitch 必须关掉，否则用户开静音就听不见。
 */
var AC = null, masterGain = null;
var buf = {}, pool = {}, poolIdx = {};
var enabled = { sfx: true, bgm: true };
var ducked = false, snapVoices = 0, lastTapAt = 0;
var unlocked = false, buffersReady = false, loadedOk = 0, elementMode = false;

try { if (wx.setInnerAudioOption) wx.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true }); } catch (e) {}

function initAudio() {
  if (AC) return;
  try {
    if (wx.createWebAudioContext) {
      AC = wx.createWebAudioContext();
      masterGain = AC.createGain();
      masterGain.gain.value = 1;
      masterGain.connect(AC.destination);
    }
  } catch (e) { AC = null; }
}

/* v0.14.2：WebAudio 会被系统挂起 —— 回主页没声音的根因
 *
 * 现象：第一次进主页有音乐 → 进关卡（InnerAudioContext 播 mp3）→ 回主页静音。
 * 原因：小游戏在原生音频起播/音频会话切换时会把 wx.createWebAudioContext 置为
 * suspended，此时 currentTime 冻结、排进去的音符一个都不发。mp3 走的是另一套
 * （InnerAudioContext），所以关卡那边照常有声——这就是"只有主页没音乐"的原因。
 * 我们的代码从来没主动 suspend 过，所以只需要在"要出声"的时机确保它在 running。
 * v0.115：合成主页曲已删，这两个函数只剩音效链路在用（play() 每次点击都叫醒）。 */
function ensureAC() {
  if (!AC) return false;
  try {
    if (AC.state === 'suspended' && AC.resume) AC.resume();
  } catch (e) {}
  return true;
}
function acRunning() { return !!(AC && AC.state === 'running'); }

function tone(freq, dur, type, gain, delay, slideTo) {
  if (!AC) return;
  try {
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
  } catch (e) {}
}
function noiseBurst(dur, gain, filterFreq, delay) {
  if (!AC) return;
  try {
    var t0 = AC.currentTime + (delay || 0);
    var n = Math.floor(AC.sampleRate * dur);
    var buf2 = AC.createBuffer(1, n, AC.sampleRate);
    var d = buf2.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5);
    var src = AC.createBufferSource();
    src.buffer = buf2;
    var bp = AC.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = filterFreq || 1800; bp.Q.value = 1.1;
    var g = AC.createGain();
    g.gain.value = gain || 0.18;
    src.connect(bp); bp.connect(g); g.connect(masterGain);
    src.start(t0);
  } catch (e) {}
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
  if (mat.click > 0) noiseBurst(mat.tau * 3, gain * mat.click * 0.5, mat.hz, delay);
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
  var st = (CONFIG.SFX_STYLES && CONFIG.SFX_STYLES[key]) ||
    (CONFIG.SFX_STYLES && CONFIG.SFX_STYLES.wood) || { pitch: 1, decay: 1, wave: 'sine' };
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
    /* v0.48 时间到（超时失败）：A 小调下行 A4→F4→D4→A3，每音 0.19s 错开，
     * 尾巴补一个 A2 闷音收句。和 sfx_win 一样属于"情绪表达"，不随木质/铃音
     * 等材质风格切换，也不读 wav 素材（纯合成，零文件）。总长约 1.55s。 */
    sfx_timeup: function () {
      /* 先一记低频「落地」+ 短噪声，像倒计时牌砸在桌面上；
       * 再走 A 小调下行。纯正弦低频在手机外放上容易被忽略，
       * 所以低频与噪声都给到比普通 UI 音更高一档。 */
      strike(82.41, 1.05, 0.20, SFX_MAT.wood, 'triangle');
      noiseBurst(0.18, 0.13, 220, 0);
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


/* 包内路径：文件系统 API 不接受前导 './' */
function pkgPath(name) {
  return (CONFIG.AUDIO.base + (CONFIG.AUDIO.files[name] || '')).replace(/^\.\//, '');
}

function decode(ab, cb) {
  var done = false;
  function ok(b) { if (done) return; done = true; cb(b || null); }
  try {
    var ret = AC.decodeAudioData(ab, ok, function () { ok(null); });
    if (ret && ret.then) ret.then(ok, function () { ok(null); });
  } catch (e) { ok(null); }
}

function loadBuffers() {
  if (!CONFIG.AUDIO.enabled || !AC || buffersReady) return;
  var names = Object.keys(CONFIG.AUDIO.files);
  var left = names.length;
  if (!left) { buffersReady = true; elementMode = true; return; }
  function settle(got) {
    if (got) loadedOk++;
    if (--left > 0) return;
    buffersReady = true;
    elementMode = loadedOk === 0;
    startBgm();
  }
  names.forEach(function (name) {
    var ab = null;
    try {
      ab = wx.getFileSystemManager().readFileSync(pkgPath(name));
    } catch (e) { ab = null; }
    if (!ab) { settle(false); return; }
    decode(ab, function (b) { if (b) buf[name] = b; settle(!!b); });
  });
}

/* ---------------- v0.115：删掉 v0.13 的合成主页曲引擎 ----------------
 * 用户 12/9：「把代码里老的音乐素材都删除掉，减少包大小」。
 *
 * 这一段是 v0.13~v0.78 的主页 BGM：100 BPM 八小节、四个声部、几百行排程，
 * 乐谱在 CONFIG.AUDIO.home。v0.79 起主页改成预渲染的 bgm_home.mp3（主包），
 * 合成曲只留作「mp3 解码失败」的兜底 —— 两年没被走到过一次，却整段留在包里。
 *
 * 一并清掉的东西：
 *   · HOME_OSC / homeGate / homeLead / homeSeq / homeGen / homeDying 这一套状态；
 *   · stopHomeGen / flushHomeDead / gateTo / createHomeGen / homeTone /
 *     homeMallet / homeBar / homeStart / homeStop 这十来个函数；
 *   · WebAudio 侧的 bgmGain 总线（连同只服务它的软限幅）；sfx 走 masterGain，
 *     不受影响。
 * 行为变化只有一处：主页 mp3 解码失败时不再退回合成曲，而是安静（原来那种
 * 兜底本身听着就不是曲子）。要恢复旧行为，git 里 v0.114 的这段代码完整可查。
 */

/* ---------------- 关卡 mp3：每首一个 InnerAudioContext，解锁时建好预载 ----------------
 * 切曲 = 暂停旧的 + 播新的，同步完成；实例在解锁时就建好并设 src，
 * 平台据此开始缓冲，真正播的时候不用再等解码。
 * v0.62：4 首 mp3 搬进分包 audio-pkg/，上面这套逻辑不变，只在「拿路径」处加一道闸门。
 */
var BGM_CTX = {}, curCtx = null, bgmScene = 'home', bgmFileNow = '';

/* v0.62 音频分包闸门 —— BGM 占旧主包 2.0MB / 63%，是「关卡扩不动」的真正原因。
 * 现在主包只装短音效，mp3 全部在 audio-pkg/ 里按需下载：
 *   · 首次触摸就 wx.preDownloadSubpackage 预取（玩家在主页点两下再进关，基本已就绪）；
 *   · 真正要放关卡曲时若还没好，先让主页合成曲继续响，就绪后由 done() 补播，中间不静默；
 *   · 失败 = 永久静音降级（主页仍有合成轻音乐），绝不影响玩法；
 *   · 失败 60s 后允许重试一次，网络恢复的用户不用重启小程序。
 * 注意：分包没就绪时**不能**建 InnerAudioContext —— src 指向分包内路径，
 * 此时加载必然失败，还会把「错误」缓存进实例里。 */
var PKG = { state: 0, cbs: [], failAt: 0, task: null };   // 0 未开始 / 1 加载中 / 2 就绪 / 3 失败
function bgmPkgName() { return (CONFIG.AUDIO && CONFIG.AUDIO.subpackage) || 'audio'; }
function loadBgmPkg(cb) {
  if (cb) {
    if (PKG.state === 2) { cb(true); return; }
    if (PKG.state === 3 && (Date.now() - PKG.failAt) < 60000) { cb(false); return; }
    PKG.cbs.push(cb);
  }
  if (PKG.state === 1 || PKG.state === 2) return;
  if (PKG.state === 3) { PKG.state = 0; PKG.failAt = 0; }   // 超时重试
  PKG.state = 1;
  var done = function (ok) {
    PKG.state = ok ? 2 : 3;
    if (!ok) PKG.failAt = Date.now();
    var list = PKG.cbs; PKG.cbs = [];
    for (var i = 0; i < list.length; i++) { try { list[i](ok); } catch (e) {} }
    if (ok) {
      /* 就绪后才允许建实例 + 预载；如果玩家已经在关卡里等着听，立刻补播 */
      bgmPreloaded = false;
      preloadBgm();
      if (unlocked && enabled.bgm && bgmScene !== 'home') bgmPlay(bgmScene);
    }
  };
  if (!wx.loadSubpackage) { done(false); return; }
  try {
    PKG.task = wx.loadSubpackage({
      name: bgmPkgName(),
      success: function () { PKG.task = null; done(true); },
      fail: function () { PKG.task = null; done(false); }
    });
  } catch (e) { done(false); }
}
/* 三个触发点：首次触摸（预取）、进关卡（必须）、设置里重新打开音乐 */
function bgmPkgReady() { return PKG.state === 2; }

function bgmFile(key) {
  var m = (CONFIG.AUDIO && CONFIG.AUDIO.bgm) || {};
  if (key === 'home') return m.home || '';
  var arr = m.lv || [];
  if (!arr.length) return m.home || '';
  var i = parseInt(String(key).replace(/^lv/, ''), 10);
  return arr[((isFinite(i) && i > 0 ? i - 1 : 0) % arr.length)];
}
/* v0.79：主页曲在主包（assets/audio/），关卡曲在分包（audio-pkg/）。
 * 冷启动就要响的东西不能等分包下载，所以路径和「分包就绪」的闸门都要按文件分流。 */
function bgmHomeFile() { return (CONFIG.AUDIO.bgm && CONFIG.AUDIO.bgm.home) || ''; }
function isMainBgm(file) { var h = bgmHomeFile(); return !!h && file === h; }
function bgmPath(file) {
  var base = (isMainBgm(file) ? (CONFIG.AUDIO.base || '')
    : (CONFIG.AUDIO.bgmPkg || CONFIG.AUDIO.base || '')) + file;
  return base.replace(/^\.\//, '');
}
function ctxFor(file) {
  if (BGM_CTX[file]) return BGM_CTX[file];
  /* v0.79：主包曲不需要等分包；只有分包曲才卡这道闸 */
  if (!isMainBgm(file) && !bgmPkgReady()) return null;   // v0.62：分包未就绪不建实例
  var a = null;
  try {
    a = wx.createInnerAudioContext();
    a.loop = true;
    a.obeyMuteSwitch = false;
    a.volume = 0;
    a.src = bgmPath(file);
    /* 加载完时如果正是"该响却没响"，补一次 play —— 覆盖 pause/play 抢拍丢首播的机型 */
    if (a.onCanplay) a.onCanplay(function () {
      if (enabled.bgm && bgmFileNow === file && a.paused) { try { a.play(); } catch (e) {} }
    });
    if (a.onError) a.onError(function (e) {
      /* v0.115：原来这里会退回 WebAudio 合成曲兜底，合成引擎已随「清老素材」删除，
       * 现在只记错误码。主页曲在主包、本地 mp3，解码失败概率极低；
       * 真失败了就是安静，不再播一首不是曲子的兜底音。 */
      a._err = (e && (e.errMsg || e.errCode)) || 'audio error';
    });
  } catch (e) { return null; }
  BGM_CTX[file] = a;
  return a;
}
/* v0.14.1：预载只做「建实例 + 设 src」，不再 play→pause 预热。
 *
 * v0.13 那版是解锁时把 4 首一起 play()、90ms 后统一 pause()。两个坑：
 *   ① 玩家第一下点的就是「开始」时，解锁与进关卡在同一拍发生 ——
 *      bgm_lv1 刚被 bgmPlay 正式播上，90ms 后预载的 pause 把它掐了，
 *      「进拼图音乐直接没了」，而且之后没有代码会把它救回来；
 *   ② loadBuffers() 解码完会再调一次 startBgm() → 再预载一遍。这次可能发生在
 *      玩家已经在关卡里放歌之后，同样把正在放的掐掉（"随机中途没音乐"）。
 *   ③ 4 个解码器同一拍启动，就是玩家说的"卡顿"。
 * 现在：一个 preloaded 闸门只建一次；InnerAudioContext 在设 src 时就会开始缓冲，
 * 不需要真的出声去"暖机"；真正该响的时候由 startCtx 的 300ms 看门狗兜底。 */
var bgmPreloaded = false;
function preloadBgm() {
  /* v0.62：分包没好就只排队，不能提前建实例（src 指向分包路径，必失败） */
  if (!bgmPkgReady()) { loadBgmPkg(); return; }
  if (bgmPreloaded) return;
  bgmPreloaded = true;
  var lv = (CONFIG.AUDIO.bgm && CONFIG.AUDIO.bgm.lv) || [];
  for (var i = 0; i < lv.length; i++) ctxFor(lv[i]);
}
/* v0.116：进出关卡「一律从头起播」 --------------------------------------
 * 用户 12/9 第 4 条：「进入关卡音乐从新开始播放，退出关卡回到主页或列表页
 * 主页音乐也从新开始播放，不需要接着上次进度播放」。
 *
 * v0.115 那版把这句话读反了 —— 做成了「位置记账、接着上次放」，
 * 所以这一版把 BGM_POS / 心跳 / resumePos 整套删掉，回到「每次切场景 seek(0)」。
 *
 * 为什么不能只靠 pause()/play()：pause 名义上保留位置，主页曲在主包、关卡曲在
 * 分包，来回切是两个实例换焦点，平台给旧实例一次 stop 之后更是什么都不剩。
 * 与其赌底层，不如每次起播前显式把位置按回 0（见 startCtx）。
 */
function pauseAll(except) {
  for (var k in BGM_CTX) {
    if (!Object.prototype.hasOwnProperty.call(BGM_CTX, k)) continue;
    var a = BGM_CTX[k];
    if (a === except) continue;
    try { a.pause(); } catch (e) {}
    try { a.volume = 0; } catch (e) {}
  }
}
function bgmTarget() {
  if (!enabled.bgm) return 0;
  return ducked ? CONFIG.AUDIO.bgmDuckVolume : CONFIG.AUDIO.bgmVolume;
}
function trimOf(key) {
  /* 传进来的可能是文件名（bgm_lv1.mp3），也可能只是键（home），统一去掉扩展名 */
  var k = String(key || '').replace(/\.mp3$/i, '');
  var t = (CONFIG.AUDIO.trim || {})[k];
  return (typeof t === 'number' && t > 0) ? t : 1;
}
function applyBgmGain() {
  var v = bgmTarget();
  if (curCtx) { try { curCtx.volume = Math.max(0, Math.min(1, v * trimOf(bgmFileNow))); } catch (e) {} }
}
function bgmPlay(key) {
  var file = bgmFile(key);
  if (!file) {                                  // 配置里没给文件：安静（合成兜底已删）
    pauseAll(null);
    curCtx = null; bgmFileNow = '';
    return;
  }
  /* v0.62：分包还没就绪 —— 先让当前那首继续响着，别提前把音乐掐成静音。
   * 分包成功回调里会再调一次 bgmPlay(bgmScene) 补播。
   * v0.79：主页曲在主包，不该等分包。 */
  if (!isMainBgm(file) && !bgmPkgReady()) { loadBgmPkg(); return; }
  var a = ctxFor(file);
  if (!a) return;
  /* 同一首已经在放就别重头开始——1~5 关都是 lv1，换关不该把音乐倒回去 */
  if (a === curCtx && a.paused === false) {
    try { a.volume = Math.min(1, bgmTarget() * trimOf(file)); } catch (e) {}
    armWatch(a, file);
    return;
  }
  pauseAll(a);
  curCtx = a; bgmFileNow = file;
  try { a.volume = Math.min(1, bgmTarget() * trimOf(file)); } catch (e) {}
  startCtx(a, file);
}

/* 首播补一次：个别机型在 pause→play 的同一拍里会丢掉这次 play（回调不报错），
 * 300ms 后如果还是 paused 就再补一次；只补一次，不做无限重试。 */
function armWatch(a, file) {
  if (a._watch) { clearTimeout(a._watch); a._watch = null; }
  a._watch = setTimeout(function () {
    a._watch = null;
    if (!enabled.bgm || bgmFileNow !== file) return;
    if (a.paused) { try { a.play(); } catch (e) {} }
  }, 300);
}
/* v0.116：每次起播都「回到第 0 秒再放」。
 *   · 先 seek(0)：实例可能停在上一轮的中途（换场景时 pauseAll 只暂停不归零），
 *     不按回去就会接着那半句往下放 —— 用户 12/9 第 4 条要的正是「不要接着播」；
 *   · 再 play()；
 *   · 120ms 后核对一次：个别机型在暂停态下 seek 不落地，这时位置还在老地方，
 *     补一次 seek(0)。只补一次，不做无限重试。
 * 注意反过来也成立：这里绝不能「按记录的位置 seek」——那是 v0.115 的做法，
 * 用户已经明确否掉。 */
function startCtx(a, file) {
  try { a.seek(0); } catch (e) {}
  try { a.play(); } catch (e) {}
  setTimeout(function () {
    if (!a || bgmFileNow !== file || a.paused) return;
    try { if (a.currentTime > 0.6) a.seek(0); } catch (e) {}
  }, 120);
  armWatch(a, file);
}
function bgmSetScene(key) {
  if (!key || key === bgmScene) { if (unlocked && enabled.bgm) bgmPlay(bgmScene); return; }
  bgmScene = key;
  if (!unlocked || !enabled.bgm) return;
  bgmPlay(key);
}
/* v0.48：超时失败时给失败乐句让出安静的背景。
 * 只停声、不改 bgmScene —— 复活时 core.js 的 setLevelScene() 会按原场景恢复。
 * 不用 setScene('home')：那会把主页曲放起来，比关卡曲还吵。 */
function bgmHalt() {
  pauseAll(null);
  curCtx = null; bgmFileNow = '';
}
/* 第一次用户手势（解锁音频）后进入：主页直接起播 */
function startBgm() {
  if (!unlocked || !enabled.bgm) { applyBgmGain(); return; }
  bgmPlay(bgmScene);
}

function playElement(name, rate, gain) {
  var path = pkgPath(name);
  if (!path) return false;
  try {
    var arr = pool[name] || (pool[name] = []);
    var i = (poolIdx[name] = ((poolIdx[name] || 0) + 1) % 2);
    var el = arr[i];
    if (!el) {
      el = arr[i] = wx.createInnerAudioContext();
      el.src = path;
      el.obeyMuteSwitch = false;
    }
    el.stop();
    el.playbackRate = Math.max(0.5, Math.min(2, rate));
    el.volume = Math.max(0, Math.min(1, gain));
    el.play();
    return true;
  } catch (e) { return false; }
}

function playSfx(name) {
  if (!enabled.sfx) return;
  if (name === 'sfx_snap' && snapVoices >= CONFIG.AUDIO.snapVoices) return;
  if (name === 'sfx_tap') {
    var t = Date.now();
    if (t - lastTapAt < CONFIG.AUDIO.tapGuardMs) return;
    lastTapAt = t;
  }
  var rate = 1 + (Math.random() * 0.10 - 0.05);
  var gain = (CONFIG.AUDIO.sfxGain[name] || 0.9) * (0.95 + Math.random() * 0.10);
  /* v0.27：非木质风格必须走合成（wav 缓冲是固定的木质录音，换风格听不出差别）。
   * v0.31：通关音是"情绪表达"、不属于材质风格，任何风格都优先播重制后的素材。 */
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

/* v0.14.1：解锁这一拍只做「出声」，其它活挪到下一拍。
 * loadBuffers() 里 4 次 readFileSync + 解码是同步 I/O，紧跟在点击后面执行，
 * 就是"点开始卡一下"的直接来源；preloadBgm() 建 4 个 InnerAudioContext 也一样。
 * 现在先起主页曲，120ms 后再预热，玩家听感上完全无感。 */
function warmUp() {
  if (!unlocked) return;
  preloadBgm();
  loadBuffers();
}

var audio = {
  unlock: function () {
    initAudio();
    ensureAC();
    unlocked = true;
    startBgm();                       // 先出声
    setTimeout(warmUp, 120);          // 音效解码 + mp3 预载算下一拍
  },
  setEnabled: function (sfx, bgm) {
    enabled.sfx = sfx; enabled.bgm = bgm;
    if (!bgm) {
      /* 关音乐：先撤看门狗再停，否则 300ms 后的重播会把刚关掉的又放起来 */
      if (curCtx && curCtx._watch) { clearTimeout(curCtx._watch); curCtx._watch = null; }
      pauseAll(null); curCtx = null; bgmFileNow = '';
    } else if (unlocked) bgmPlay(bgmScene);
    applyBgmGain();
  },
  duck: function (on) { ducked = !!on; applyBgmGain(); },
  setScene: function (k) { bgmSetScene(k); },   // v0.5：主页 / 关卡多场景 BGM
  halt: function () { bgmHalt(); },             // v0.48：失败乐句前让背景安静（不改场景）
  setSfxStyle: function (key) {                  // v0.27：切换交互音效风格
    if (!CONFIG.SFX_STYLES || !CONFIG.SFX_STYLES[key]) key = 'wood';
    sfxStyleKey = key;
    synth = buildSfxSynth(key);
  },
  setVisible: function (v) {
    if (!v) {
      if (curCtx && curCtx._watch) { clearTimeout(curCtx._watch); curCtx._watch = null; }
      pauseAll(null);                           // 切后台：全停（位置已记账，回前台接着放）
    } else if (unlocked && enabled.bgm) {
      ensureAC();                             // 切后台也可能被挂起
      bgmPlay(bgmScene);
    }
  },
  play: function (name) {
    if (!enabled.sfx) return;
    ensureAC();                               // 每次点击都顺手叫醒（点击是真手势，resume 最容易被接受）
    playSfx(name);
  }
};
/* 调试/验收钩子：tools/verify_audio.js 用它直接驱动 BGM 切场景（与 __game 同性质） */
audio.bgmInfo = function () {
  var n = 0, k;
  for (k in BGM_CTX) if (BGM_CTX[k] && BGM_CTX[k].paused === false) n++;
  var a = BGM_CTX[bgmFileNow];
  return {
    scene: bgmScene,
    /* v0.115：合成主页曲引擎已删（清老素材），这三个字段只为兼容验收脚本保留：
     * home 恒 false —— verify_audio 的「没走合成路径」断言因此仍然成立。 */
    home: false, gate: null, gain: null,
    file: bgmFileNow, playing: n, ctxs: Object.keys(BGM_CTX).length,
    volume: curCtx ? curCtx.volume : null, paused: curCtx ? curCtx.paused : null,
    preloaded: bgmPreloaded, ac: AC ? AC.state : null,
    /* v0.116：位置不再记账（进出关卡一律从头）。cur = 实例此刻的 currentTime，
     * seeks = 这个实例被 seek 过几次 —— 验收据此断言「切场景后确实按回了 0」。 */
    cur: (a && typeof a.currentTime === 'number') ? a.currentTime : null,
    seeks: (a && a._seeks) || 0,
    live: 0, dead: 0
  };
};
globalThis.__audio = audio;

/* ---------------- 震动 ---------------- */
function vibrate(ms) {
  try { wx.vibrateShort({ type: ms > 10 ? 'medium' : 'light' }); } catch (e) {}
}

/* ---------------- 图片（素材未到位则跳过） ---------------- */
var images = {};
/* v0.117：加载页进度改成「真加载」-------------------------------------------
 * 用户 12/10 第 1 条：「第一次进入游戏的加载页需要把进度条的加载和游戏资源加载
 * 做成真实的，现在加载页很快就过了，很不真实」。
 *
 * 旧实现是 24 张图**并行**、每张算 1/24：快机上 150ms 全到齐，进度条一瞬到底；
 * 然后靠 BOOT_ART.holdMs 干等 1.4 秒 —— 观感当然假。
 *
 * 现在分四段**串行**，每段都是一个真实阶段，段内按张数推进（标注也换成阶段名）：
 *   ① 木盒    boot_bg                     0.00 → 0.14  没有它连加载页都画不出来
 *   ② 主界面  logo / home_bg / 全部图标    0.14 → 0.46  进主页要用的全在这一段
 *   ③ 卡纸    六张底板 + 对局墙 + 奖牌小手  0.46 → 0.78  进关卡要用的
 *   ④ 预热    逐张缩到 8×8 离屏画一遍      0.78 → 1.00
 * 第④段为什么是「真」的：离屏 drawImage 会强制解码并建纹理，正是首帧卡顿的来源；
 * 20 多张全部预热掉之后，进主页/进对局的第一帧不会再顿一下。这一段不是 sleep。
 * 段与段之间 setTimeout(0) 让出一帧，进度条才会「一格一格」地走。
 *
 * 兜底：8 秒看门狗。某张图既不 load 也不 error（极少见）时也要能进游戏 ——
 * 宁可缺一张图，绝不能卡死在加载页。
 */
function loadArt(done, onp) {
  if (!CONFIG.ART.enabled) { done(); return; }
  var all = Object.keys(CONFIG.ART.files);
  if (!all.length) { done(); return; }
  var bootKeys = all.filter(function (k) { return k === 'boot_bg'; });
  var rest = all.filter(function (k) { return k !== 'boot_bg'; });
  var homeKeys = rest.filter(function (k) { return k === 'logo' || k === 'home_bg' || /^ic_/.test(k); });
  var playKeys = rest.filter(function (k) { return homeKeys.indexOf(k) < 0; });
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
    function tick() {
      report(base + ph.w * (total - left) / total, ph.label);
    }
    function oneDone() {
      if (moved) return;
      left--; tick();
      if (!left) { moved = true; pi++; setTimeout(phase, 0); }
    }
    tick();
    keys.forEach(function (k) {
      try {
        var img = wx.createImage();
        img.onload = function () { images[k] = img; oneDone(); };
        img.onerror = oneDone;
        img.src = (CONFIG.ART.base + CONFIG.ART.files[k]).replace(/^\.\//, '');
      } catch (e) { oneDone(); }
    });
  }

  /* ④ 预热：真解码 + 建纹理，不是 sleep */
  function warm() {
    var keys = Object.keys(images), i = 0, g2 = null, cv = null;
    try {
      cv = wx.createCanvas();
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

/* ---------------- 触摸 ---------------- */
var inputHandler = null;
var active = false;
function emit(type, x, y) { if (inputHandler) inputHandler(type, x, y); }

function bindInput(fn) {
  inputHandler = fn;
  function pos(e) {
    var t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
    if (!t) return null;
    return [t.clientX, t.clientY];
  }
  wx.onTouchStart(function (e) {
    if (active) return;              // 单指锁定：已有一块被抓，第二根手指忽略
    active = true;
    var p = pos(e);
    if (p) emit('down', p[0], p[1]);
  });
  wx.onTouchMove(function (e) {
    if (!active) return;
    var p = pos(e);
    if (p) emit('move', p[0], p[1]);
  });
  var end = function (e) {
    active = false;
    var p = pos(e);
    emit('up', p ? p[0] : 0, p ? p[1] : 0);
  };
  wx.onTouchEnd(end);
  wx.onTouchCancel(function () { active = false; emit('cancel', 0, 0); });
}

/* v0.62：首次触摸就把 BGM 分包静默预取。
 * 玩家在主网点一下（任何一下）→ 开始下载 2MB；等他真的进关卡时通常已就绪，
 * 既不给首屏增加冷启动负担，也不会出现「进关半天没音乐」。
 * 关掉了音乐设置的人不下 —— 省流量。 */
var pkgKicked = false;
function kickBgmPkg() {
  if (pkgKicked) return;
  pkgKicked = true;
  if (!enabled.bgm) return;
  loadBgmPkg();
}
try {
  wx.onTouchStart(kickBgmPkg);
  if (wx.onShow) wx.onShow(function () { if (unlocked && enabled.bgm) loadBgmPkg(); });
} catch (e) {}

/* ---------------- v0.105 字体：回到系统黑体 ----------------
 * v0.96 曾用 wx.loadFont 随包加载开源楷体（霞鹜文楷 GB）。用户 12/4 要求撤回：
 * 「还是把字体改为默认的黑体，删除下载的开源字体」。
 * 现在 CONFIG.FONT.file 为空串 → 整段加载直接跳过，栈落在苹方 / 思源黑 / 雅黑上，
 * 主包也少 305KB。将来若要再嵌字体，把 file/family 填回 config 即可，这段留着。 */
try {
  var _fontFile = CONFIG.FONT && CONFIG.FONT.file;
  if (_fontFile && wx.loadFont) {
    var _fontFam = wx.loadFont(_fontFile);
    if (_fontFam) {
      var _fontStack = '"' + _fontFam + '",' + CONFIG.FONT.displayFallback;
      CONFIG.FONT.story = _fontStack;
      CONFIG.FONT.body = _fontStack;
      CONFIG.FONT.display = _fontStack;
    }
  }
} catch (e) {}

/* ---------------- v0.120 隐私授权 ---------------- */
/* 关系链（好友榜）是隐私接口。小游戏侧的正确姿势：
 *   1) MP 后台「设置-服务内容声明-用户隐私保护指引」里声明「微信朋友关系」；
 *   2) MP 后台「设置-基本设置-隐私授权弹窗」开启官方弹窗组件；
 *   3) 主域在调隐私接口之前先 wx.requirePrivacyAuthorize 拉一次授权。
 * 第 3 步就是我们这里做的：成功 → 好友榜照常读；失败 → 也照常进去，
 * 由子域把「没同意授权」的原因画在榜上（比一片空白强）。
 * 会话内只申请一次，玩家拒绝后不再反复弹。 */
var privacyApi = (function () {
  var asked = false, ok = false;
  return {
    ensure: function (cb) {
      cb = cb || function () {};
      if (asked) return cb(ok);
      if (typeof wx === 'undefined' || !wx.requirePrivacyAuthorize) {
        asked = true; ok = true; return cb(true);       // 老基础库没有这套接口
      }
      try {
        wx.requirePrivacyAuthorize({
          success: function () { asked = true; ok = true; cb(true); },
          fail: function () { asked = true; ok = false; cb(false); },
          complete: function () {}
        });
      } catch (e) { asked = true; ok = true; cb(true); }
    },
    /* 调试/验收用 */
    state: function () { return { asked: asked, ok: ok }; }
  };
})();

/* ---------------- 启动 ---------------- */
function boot() {
  /* v0.111：邀请有礼和云存档共用同一个云实例（两次 createCloud 会各自持有一份
   * openid / 昵称缓存，登出登录后会不一致）。 */
  var cloudApi = cloudLib.createCloud();
  /* v0.135：**榜单链路探针**（用户 12/13 那张「reporter error」截图）。
   * 工具那条爆栈的栈是 console → 注入扩展 deepSerialize → JSON.stringify，
   * 说明「某个 wx API 回调里抛了异常，基础库打完日志再上报时就二次爆栈」。
   * 我们无法从控制台看到原始 message，所以在进入核心层之前把 rank 的回调包一层：
   *   · 打点（发出去 / 回来了 / 结算到哪一步）只写 storage；
   *   · settle 里抛出的异常在这里被接住，记成一条纯文本。
   * 排查：调试器 → Storage → `__diag`。 */
  (function traceRank() {
    var raw = cloudApi.rank;
    if (typeof raw !== 'function') return;
    cloudApi.rank = function (tab, cb) {
      diag('rank.send', 'tab=' + tab);
      return raw.call(cloudApi, tab, function (err, res) {
        diag('rank.back', err ? ('err=' + ((err && err.msg) || ''))
          : ('n=' + ((res && res.list && res.list.length) || 0) +
             ' me=' + ((res && res.me && res.me.rank) || 0)));
        if (typeof cb !== 'function') return;
        try { cb(err, res); diag('rank.settle.ok', 'tab=' + tab); }
        catch (e) { catchErr(e, 'rank.settle'); }
      });
    };
  })();
  var game = core({
    ctx: ctx,
    size: viewportSize,
    dpr: dpr,
    safeInsets: safeInsets,
    bindInput: bindInput,
    /* v0.62 性能三件套：设备档位、帧率上限、GC 提示 */
    device: function () { return { tier: deviceTier(), benchmarkLevel: deviceInfo().benchmarkLevel }; },
    setFps: function (n) { try { if (wx.setPreferredFramesPerSecond) wx.setPreferredFramesPerSecond(n); } catch (e) {} },
    gc: function () { try { if (wx.triggerGC) wx.triggerGC(); } catch (e) {} },
    storage: storage,
    audio: audio,
    vibrate: vibrate,
    images: images,
    /* v0.77：先停在启动页，等图片就绪再进主页 */
    boot: true,
    cloud: cloudApi,                         // 没配 CLOUD.envId 时 enabled() 返回 false
    /* v0.120：隐私授权闸门。好友榜读的是微信关系链，属于隐私接口 ——
     * 用户没点过同意时子域里的 getFriendCloudStorage 直接失败
     *（errno 104 / 1025 / 1026，报错原文是「please go to mp ... announce your privacy」）。
     * 子域没有 requirePrivacyAuthorize，只能主域在拉起好友榜之前申请一次：
     * 后台开启「设置-基本设置-隐私授权弹窗」后，这一步弹的就是官方弹窗。 */
    privacy: privacyApi,
    /* v0.111：邀请有礼改成真邀请 —— 这四个方法全部落到云函数 player 的
     * ivcode / ivbind / ivreport / ivstat。云不可用时回调 err，core 降级显示文案，
     * **不再有任何本地计时模拟**（v0.41~v0.110 那套 60 秒自动 +1 已删）。 */
    invite: {
      code: function (cb) { cloudApi.inviteCode(cb); },
      bind: function (code, cb) { cloudApi.inviteBind(code, cb); },
      report: function (cb) { cloudApi.inviteReport(cb); },
      stat: function (cb) { cloudApi.inviteStat(cb); }
    },
    profile: profileLib.createProfile(),     // v0.14：微信昵称/头像（不可用时 core 自动降级）
    friend: friendLib.createFriend(),        // v0.18：好友榜（开放数据域，不可用时降级文案）
    ad: adLib.createAd(),                    // 没配 unitId 时 banner 空操作、rewarded 不存在
    share: function (opt) {                   // v0.5 邀请有礼 / v0.8 分享成品图案
      opt = opt || {};
      var title = opt.title || '方寸巧拼 · 一起来拼图！';
      /* v0.111：邀请分享必须带 ?iv=<我的邀请码> —— 好友点开时 game.js 从
       * getLaunchOptionsSync().query 取回它交给 core.bindInvite，云端据此建关系。
       * 不带码的分享（作品卡）照旧，只是不能用来计入邀请。 */
      var ivq = opt.invite ? ('iv=' + encodeURIComponent(opt.invite)) : '';
      var doShare = function (imageUrl) {
        try {
          var o = { title: title };
          if (imageUrl) o.imageUrl = imageUrl;
          /* v0.118 + v0.140：图位编号 —— 官方规则 imageUrl 与 imageUrlId 同传时
           * imageUrl 优先。现在邀请卡 / 通用封面都给了包内 imageUrl，图位只作
           * 运营覆盖入口；作品卡走离屏导出的临时文件，同样不受影响。 */
          if (opt.imageUrlId) o.imageUrlId = opt.imageUrlId;
          /* v0.118：邀请码与关卡参数可以同时存在（一次分享既是拉新也是作品卡），
           * 旧版 `if (ivq) o.query = ivq` 会把 opt.query 直接覆盖掉。
           * 官方要求格式是 key1=val1&key2=val2，这里拼起来而不是二选一。 */
          var q = [];
          if (ivq) q.push(ivq);
          if (opt.query) q.push(opt.query);
          if (q.length) o.query = q.join('&');
          wx.shareAppMessage(o);
        } catch (e) {}
      };
      /* v0.140：邀请卡 / 通用封面是包内静态 JPG —— 官方 imageUrl 支持
       * 「相对代码包根目录的图片文件路径」，直接交给微信即可。此前两者都没传，
       * 微信就截当前游戏画面，正是用户截图里那张 HUD + 邀请弹窗的根因。 */
      if (opt.imageUrl) { doShare(opt.imageUrl); return; }
      /* 兜底（v0.8 老路）：整屏截图。只在「作品卡」画不出来时才用。 */
      var screenShare = function () {
        if (canvas && canvas.toTempFilePath) {
          try {
            canvas.toTempFilePath({
              x: 0, y: 0, width: canvas.width, height: canvas.height,
              destWidth: 500, destHeight: Math.round(500 * canvas.height / Math.max(1, canvas.width)),
              success: function (res) { doShare(res.tempFilePath); },
              fail: function () { doShare(null); }
            });
            return true;
          } catch (e) { /* 落到纯文字 */ }
        }
        return false;
      };
      /* v0.105：分享「拼好的图案」改成单独画一张 5:4 作品卡 —— 图案居中放大，
       * 不再是"整个结算页的截图（面板压着棋盘、图案只露半截）"。
       * v0.140：作品卡改走用户给的底图：先画 800×640 设计稿，白掉旧图案占位区，
       * 再让 core 把**当前这一关**的板件画进同一位置；底部文案保持原图不动。
       * v0.141：真正让作品卡生效 —— 小游戏没有 wx.canvasToTempFilePath，
       * 正确接口是离屏画布实例的 toTempFilePathSync / toTempFilePath（官方示例）。
       * 上一版调用了不存在的 wx API → 直接 return false → 玩家看到整屏截图。
       * 同时把底部「一关四十秒」换成 core.paintShareFooter 写的用时 / 星数。 */
      if (opt.capture) {
        var CARD_W = 500, CARD_H = 400, SS = 2;      // 2 倍出图 = 1000×800，压缩后 ~100KB
        var workFallback = function () {
          /* 作品卡导出失败也绝不回整屏截图：至少给用户设计的作品底图。 */
          var SI = CONFIG.SHARE_IMG || {};
          if (opt.kind === 'work' && SI.work) doShare(SI.work);
          else if (!screenShare()) doShare(null);
        };
        var cardShare = function () {
          var g = globalThis.__game;
          if (!g || !wx.createCanvas) return false;
          var off, oc;
          try {
            off = wx.createCanvas();
            off.width = CARD_W * SS; off.height = CARD_H * SS;
            oc = off.getContext('2d');
            if (!oc) return false;
            var painted = false;
            var lay = opt.shareLayout;
            if (opt.kind === 'work') {
              /* 底图没预载到也要出卡：白底 + 动态图案 + 动态文案，仍不是截图。 */
              oc.fillStyle = '#FFFFFF';
              oc.fillRect(0, 0, CARD_W * SS, CARD_H * SS);
              if (opt.shareBg) oc.drawImage(opt.shareBg, 0, 0, CARD_W * SS, CARD_H * SS);
              var c = lay && lay.clear, s = lay && lay.stage;
              if (c) {
                oc.fillStyle = '#FFFFFF';
                oc.fillRect(c.x * SS, c.y * SS, c.w * SS, c.h * SS);
              }
              if (g.paintSharePuzzle && s) {
                g.paintSharePuzzle(oc, s.cx * SS, s.cy * SS, s.w * SS, s.h * SS, 2.4 * SS);
              }
              if (g.paintShareFooter && lay && lay.footer) {
                g.paintShareFooter(oc, lay.footer, opt.shareStats, SS);
              }
              painted = true;
            } else if (g.paintShareCard) {
              g.paintShareCard(oc, CARD_W * SS, CARD_H * SS);
              painted = true;
            }
            if (!painted) return false;
          } catch (e) { return false; }
          /* 官方小游戏接口：Canvas.toTempFilePathSync / Canvas.toTempFilePath。
           * 同步导出优先 —— 拿到路径就能立刻调 wx.shareAppMessage，卡片不会掉回截图。 */
          var exp = function (fileType) {
            return {
              x: 0, y: 0, width: CARD_W * SS, height: CARD_H * SS,
              destWidth: CARD_W * SS, destHeight: CARD_H * SS,
              fileType: fileType, quality: 0.92
            };
          };
          var types = ['jpg', 'png'], ti;
          for (ti = 0; ti < types.length; ti++) {
            if (typeof off.toTempFilePathSync !== 'function') break;
            try {
              var p = off.toTempFilePathSync(exp(types[ti]));
              if (p) { doShare(p); return true; }
            } catch (e) { /* 换 png 再试 */ }
          }
          if (typeof off.toTempFilePath === 'function') {
            try {
              var eo = exp('jpg');
              eo.success = function (res) {
                if (res && res.tempFilePath) doShare(res.tempFilePath);
                else workFallback();
              };
              eo.fail = workFallback;
              off.toTempFilePath(eo);
              return true;
            } catch (e) { /* 落到静态作品底图 */ }
          }
          return false;
        };
        if (cardShare()) return;
        workFallback();
        return;
      }
      doShare(null);
    },
    onHide: function (cb) { wx.onHide(function () { audio.setVisible(false); cb(); }); },
    onShow: function (cb) { wx.onShow(function () { audio.setVisible(true); cb(); }); }
  });
  game.init();
  globalThis.__game = game;

  /* v0.145：PC 微信窗口可以任意拖拽改大小。v0.144 只让 core 支持 resize()，
   * 但这里从没注册窗口变化回调 —— view.scale/ox/dh 与画布像素一直停在启动
   * 那一帧，于是弹窗、按钮、字号、图标全都留在旧位置。现在窗口变化 / 回前台
   * 都触发一次重排；老基础库没有 onWindowResize 时，桌面端再用低频轮询兜底。
   * 用尺寸 + dpr 做签名，移动窗口到不同缩放屏也能重算超采样。 */
  var resizeTimer = null;
  function viewSig() {
    var v = viewportSize();
    return v.w + 'x' + v.h + '@' + dpr();
  }
  var lastViewSig = viewSig();
  function resizeIfChanged() {
    var sig = viewSig();
    if (sig === lastViewSig) return;
    lastViewSig = sig;
    try { game.resize(); } catch (e) { catchErr(e, 'windowResize'); }
  }
  try {
    if (wx.onWindowResize) {
      wx.onWindowResize(function () {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(resizeIfChanged, 80);
      });
    }
    if (wx.onShow) wx.onShow(resizeIfChanged);
  } catch (e) { /* 老基础库没有这些 API，走下面的轮询兜底 */ }
  if (isDesktopPlatform()) {
    setInterval(resizeIfChanged, 500);
  }
  /* v0.111：从分享卡片进来时把邀请码交给 core（云登录是异步的，
   * core 会先记下、登录成功后自己补绑，见 bindInvite / CLOUD.init）。 */
  /* v0.118：分享落地。分享卡里带的参数有两类，都从 query 里取：
   *   iv         邀请码 → core.bindInvite（v0.111）
   *   lv / s     关卡号 + 数据集 → core.openSharedLevel（v0.118「点开就拼这一关」）
   * 冷启动读 getLaunchOptionsSync()，热启动（已在后台被卡片唤起）读 onShow(res)。
   * 两路共用这一个函数，免得两边解析口径漂移。 */
  var applyLaunchQuery = function (query) {
    if (!query) return;
    if (query.iv) { try { game.bindInvite(String(query.iv)); } catch (e) {} }
    if (query.lv) {
      try { game.openSharedLevel(query.s ? String(query.s) : '', String(query.lv)); } catch (e) {}
    }
  };
  try {
    var _lo = wx.getLaunchOptionsSync ? wx.getLaunchOptionsSync() : null;
    applyLaunchQuery(_lo && _lo.query);
  } catch (e) { /* 老基础库没有这个 API */ }
  /* 已经在后台时点分享卡片回来：走 onShow 的 query（getLaunchOptionsSync 只给冷启动那次） */
  try {
    if (wx.onShow) wx.onShow(function (res) { applyLaunchQuery(res && res.query); });
  } catch (e) {}

  /* ---------------- v0.129 起：右上角菜单分享（转发 / 朋友圈） ----------------
   * v0.129 之前只做了「主动拉起」（env.share 里的 wx.shareAppMessage），从没设置过菜单：
   *   · 没调 wx.showShareMenu → 「转发」保持默认的不可点击态；
   *   · 没注册 wx.onShareTimeline → 朋友圈项即使出现也点不动；
   *   · 没注册 wx.onShareAppMessage → 菜单转发出去是微信默认卡片，邀请码带不出去。
   * 官方限制（wx.showShareMenu）：menus 参数是 **Beta，暂只在 Android 平台支持**，
   * 且「显示分享到朋友圈时必须同时显示发送给朋友」。所以 iOS 上朋友圈项不会出现、
   * 出现了也点不动 —— 这不是我们没配，是平台能力。
   * 另一条硬限制：**开发版/体验版不开放朋友圈分享**，必须线上正式版。
   * v0.132 修的是调用姿势：见下方 applyShareMenu 上方那段。
   */
  var shareInvite = '';
  var refreshShareInvite = function () {
    try {
      cloudApi.inviteCode(function (err, r) {
        shareInvite = (!err && r && r.code) ? String(r.code) : '';
      });
    } catch (e) { shareInvite = ''; }
  };
  /* 菜单转发的载荷：标题 + 邀请码 + 图片。
   * v0.140：右上角「发送给朋友 / 朋友圈」等所有非邀请分享统一用包内封面图。
   * imageUrl 是相对代码包根目录的路径，官方支持；imageUrlId 仅作运营覆盖入口。 */
  var sharePayload = function () {
    var S = CONFIG.SHARE || {}, SI = CONFIG.SHARE_IMG || {};
    var o = { title: '方寸巧拼 · 一起来拼图！' };
    if (shareInvite) o.query = 'iv=' + encodeURIComponent(shareInvite);
    if (SI.cover) o.imageUrl = SI.cover;
    if (S.work) o.imageUrlId = S.work;
    return o;
  };
  /* ---------------- v0.132：菜单转发的「一次塞两项」是置灰的元凶 ----------------
   * v0.129 只调了一次 showShareMenu，而且 menus 一次性塞了 shareAppMessage +
   * shareTimeline。客户端只要拒绝这个组合（iOS 未开放 shareTimeline、基础库 < 2.11.3、
   * 账号暂无朋友圈能力、开发版/体验版），**整条调用就 fail**，菜单随即退回
   * 「转发默认不可点击」的初始态 —— 玩家看到的正是两个按钮一起变灰、文案写着
   * 「当前页面不可转发 / 当前页面不可分享」，不是「只少了朋友圈」。
   * 官方两条硬规则：① 小游戏菜单里的「转发」**默认不可点击**，必须主动
   * showShareMenu；② menus 里的 shareTimeline 是 Beta、暂只 Android 支持，且
   * 「显示分享到朋友圈时必须同时显示发送给朋友」（只传 shareTimeline 属非法组合）。
   * 所以顺序改成「先注册回调 → 再按能力三级降级」：两项 → 只转发 → 无 menus，
   * 任何一级成功即止，最差也一定拿到「转发」；回前台再补一次，因为客户端会在
   * 切后台/回前台时把菜单状态重置。
   * 本函数自包含（只用 wxapi / st 两个入参），tools/verify_v132.js 会把它原样抠出来
   * 用假 wx 跑真行为，所以别在里面引用外部变量。 */
  var shareState = { level: 0, applied: '', err: '', dropped: '', sdk: '', platform: '' };
  try {
    var _si = (wx.getAppBaseInfo && wx.getAppBaseInfo()) ||
              (wx.getSystemInfoSync && wx.getSystemInfoSync()) || {};
    shareState.sdk = _si.SDKVersion || '';
    shareState.platform = _si.platform || '';
  } catch (e) {}

  var applyShareMenu = function (wxapi, st) {
    if (!wxapi || !wxapi.showShareMenu) { st.err = 'no-api'; return; }
    st.level = 0; st.applied = ''; st.err = ''; st.dropped = '';
    var hasMenus = true;
    try { hasMenus = !!(wxapi.canIUse && wxapi.canIUse('showShareMenu.object.menus')); }
    catch (e) { hasMenus = false; }
    var tries = [];
    if (hasMenus) tries.push(['shareAppMessage+shareTimeline', ['shareAppMessage', 'shareTimeline']]);
    if (hasMenus) tries.push(['shareAppMessage', ['shareAppMessage']]);
    tries.push(['', null]);                       /* 不传 menus = 官方默认值 */
    var go = function (i) {
      if (i >= tries.length || st.level > 0) return;
      var opt = { withShareTicket: true };
      if (tries[i][1]) opt.menus = tries[i][1];
      var settled = false;
      opt.success = function () {
        settled = true; st.level = i + 1; st.applied = tries[i][0] || 'default'; st.err = '';
      };
      opt.fail = function (res) {
        if (settled) return;
        settled = true;
        st.err = (res && res.errMsg) || 'fail';
        st.dropped = tries[i][0] || 'default';
        go(i + 1);
      };
      try { wxapi.showShareMenu(opt); }
      catch (e) {
        if (!settled) { settled = true; st.err = String((e && e.message) || e); go(i + 1); }
      }
    };
    go(0);
  };

  /* 必须先注册回调，再开菜单：菜单亮着却没有 onShareAppMessage，玩家转发出去的是
   * 微信默认卡片，邀请码带不出去（点了不算邀请）。 */
  try { if (wx.onShareAppMessage) wx.onShareAppMessage(sharePayload); } catch (e) {}
  try { if (wx.onShareTimeline) wx.onShareTimeline(sharePayload); } catch (e) {}
  applyShareMenu(wx, shareState);
  /* 启动阶段同步调用有可能早于客户端菜单初始化，首帧后再补一次（幂等）。 */
  try { setTimeout(function () { applyShareMenu(wx, shareState); }, 0); } catch (e) {}
  /* 真机排查用：控制台 __shareDiag() 能区分「参数被拒（我们的问题）」与
   * 「平台根本没这个能力（改不了）」——level 1/2/3 依次是 两项/仅转发/无menus。 */
  try {
    globalThis.__shareDiag = function () {
      return { level: shareState.level, applied: shareState.applied, err: shareState.err,
               dropped: shareState.dropped, sdk: shareState.sdk, platform: shareState.platform };
    };
  } catch (e) {}

  /* 邀请码是云函数发下来的，登录成功才有 —— 启动拿一次，回前台再补一次
   * （第一次可能还在登录中，拿到空串；onShow 时登录已完成）。 */
  refreshShareInvite();
  try {
    if (wx.onShow) wx.onShow(function () {
      refreshShareInvite();
      applyShareMenu(wx, shareState);   /* 回前台菜单状态会被重置，补一次 */
    });
  } catch (e) {}
  /* v0.62：官方《垃圾回收》—— 内存告警时先丢缓存（渐变/测宽/粒子），再请系统 GC。
   * 贴图与存档不动：丢图片会让首页闪白，存档丢了更不可接受。 */
  try {
    if (wx.onMemoryWarning) {
      wx.onMemoryWarning(function () {
        try { game.trimMemory(); } catch (e) {}
        try { if (wx.triggerGC) wx.triggerGC(); } catch (e) {}
      });
    }
  } catch (e) {}
}

/* v0.77 启动顺序：先起引擎（启动页立刻可见，不再是白屏），
 * 再加载图片 —— 旧版是图片全到才 init，冷启动先看到 1~2 秒空白。 */
boot();
var _g0 = globalThis.__game;

/* v0.78：启动页期间就把音频解锁掉。
 *
 * 症状：v0.77 加了启动页之后，进主页没有音乐，点了某个功能才响。
 * 原因：解锁（audio.unlock）只挂在 core.js 的 onDown —— 也就是第一次触摸。
 * 旧版没有启动页时，玩家进主页总要摸一下屏幕才玩得到东西；现在启动页是
 * 自动做完就跳主页，中间一个手势都没有，unlocked 一直是 false，
 * bgmSetScene('home') 直接 return，于是主页静音，直到玩家点了某个按钮。
 *
 * 小游戏端本来就不需要手势就能起播（InnerAudioContext / WebAudio 都允许），
 * 所以这里主动解一次。unlock() 本身幂等：bgmPlay() 见到同一首在放不会从头开始，
 * 重复调用不会叠出两首音乐。
 * 万一某个机型仍然拦，onDown 里每次触摸都会再调一次 unlock()，照样能响。 */
try { audio.unlock(); } catch (e) {}

/* v0.126：激励视频预热。
 * 流量主已开通，启动 1.2s 后把**兜底位**（复活位）那条广告先拉到本地 —— 失败页
 * 是四个入口里最急的一个（弹出来就要点）。其余三条（提示 / 巧币×10 / 领体力）
 * 由 core 在对应面板打开时 warm(kind) 按需拉，四条一起下会抢首屏带宽。
 * 延后 1.2s 是为了不和主包 3MB 的资源解码抢带宽；失败静默（onError 里没有回调）。 */
setTimeout(function () {
  try { if (adLib && adLib.preload) adLib.preload(); } catch (e) {}
}, 1200);

/* 注（v0.117）：一度想在加载页顺手 `kickBgmPkg()` 把 BGM 分包拉下来「让这两秒更真实」，
 * 最后没做 —— 音频实例的建立时机是 v0.14.1 明确设计的「解锁之后 120ms，不堵点击那一拍」，
 * 提前拉会把这个保证打掉，而玩家并没有要求「更长的加载」。加载页的真实性靠
 * 「分阶段真加载 + 时间闸」就够了，见 loadArt 的注释。
 */
if (_g0 && _g0.setBoot) _g0.setBoot(0.10, '正在准备画框…');
loadArt(function () {
  if (_g0 && _g0.bootDone) _g0.bootDone();
}, function (p, label) {
  /* v0.117：label 由 loadArt 按阶段给（打开木盒 / 加载主界面 / 准备卡纸 / 校验画面），
   * 不再是一句「正在加载材质…」从头挂到尾。 */
  if (_g0 && _g0.setBoot) _g0.setBoot(0.10 + 0.90 * p, label);
});
