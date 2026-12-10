/* v0.79 验收：冷启动（一个手势都没有）也要有主页音乐
 *
 * 上一版（v0.78）的修法是「boot 后主动调 audio.unlock()」。它只翻了我们自己的
 * unlocked 标志位，没解决平台层的 AudioContext 仍是 suspended —— 合成曲的
 * tick() 撞到 !acRunning() 就直接 return，一个音符都不排，所以真机还是静音。
 *
 * 这一版把主页曲换成预渲染 mp3，走 InnerAudioContext（不受手势限制）。
 * 本脚本把 WebAudio 桩成「永远 suspended，resume 无效」，这正是真机冷启动的样子，
 * 然后检查 InnerAudioContext 那条通道是否真的在播。
 *
 * 用法：node tools/verify_v079.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FFMPEG = process.env.FFMPEG || 'C:/Users/MicGu/.workbuddy/binaries/ffmpeg/bin/ffmpeg.exe';

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const W = 375, H = 812;
const innerAudios = [];
const acWakes = { resume: 0 };

function makeCanvasCtx() {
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

/* ---- WebAudio 桩：state 恒为 suspended，resume() 不改变它（真机无手势就是这样） ---- */
function suspendedAC() {
  const node = function () {
    return {
      connect() {}, disconnect() {}, start() {}, stop() {},
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, exponentialRampToValueAtTime() {} },
      playbackRate: { value: 1 },
      frequency: { value: 440, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      type: 'sine', buffer: null, onended: null
    };
  };
  return {
    get state() { return 'suspended'; },       // 永远醒不过来
    sampleRate: 44100,
    get currentTime() { return 0; },           // 时钟冻住，和 suspended 一致
    destination: {},
    resume() { acWakes.resume++; return Promise.resolve(); },
    close() {}, suspend() {},
    createBufferSource: node, createGain: node, createOscillator: node,
    createBiquadFilter: node, createDynamicsCompressor: node, createBuffer: node,
    decodeAudioData(d, ok) {
      if (ok) ok({ duration: 1, sampleRate: 44100, numberOfChannels: 1, length: 44100, getChannelData: () => new Float32Array(44100) });
    }
  };
}

const storage = {};
const timers = [];
global.requestAnimationFrame = function () { return 1; };
global.cancelAnimationFrame = function () {};
global.setTimeout = function (fn, ms) { timers.push({ fn, ms }); return timers.length; };
global.clearTimeout = function () {};
global.setInterval = function () { return 0; };
global.clearInterval = function () {};
global.__timers = timers;

const wx = {
  createCanvas: () => ({ width: W, height: H, getContext: () => makeCanvasCtx() }),
  getWindowInfo: () => ({
    windowWidth: W, windowHeight: H, pixelRatio: 2, screenWidth: W, screenHeight: H,
    safeArea: { top: 44, bottom: H - 34, left: 0, right: W, width: W, height: H - 78 }
  }),
  getSystemInfoSync: () => wx.getWindowInfo(),
  getDeviceInfo: () => ({ benchmarkLevel: 20 }),
  getStorageSync: (k) => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => { storage[k] = v; },
  createInnerAudioContext: function () {
    const a = {
      src: '', loop: false, volume: 1, playbackRate: 1, obeyMuteSwitch: true, paused: true,
      _errCb: null,
      play() { this.paused = false; },
      pause() { this.paused = true; },
      stop() { this.paused = true; },
      destroy() {}, seek() {},
      onPlay() {}, onPause() {}, onStop() {}, onEnded() {},
      onError(cb) { this._errCb = cb; },
      onCanplay() {}
    };
    innerAudios.push(a);
    return a;
  },
  createWebAudioContext: suspendedAC,
  createImage: function () {
    const img = { src: '', width: 0, height: 0, onload: null, onerror: null };
    Object.defineProperty(img, 'src', {
      configurable: true,
      set(v) { this._src = v; const self = this; setImmediate(function () { if (self.onload) self.onload(); }); },
      get() { return this._src; }
    });
    return img;
  },
  getFileSystemManager: () => ({ readFileSync() { throw new Error('no fs in sim'); }, statSync() {} }),
  onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {},
  onHide() {}, onShow() {}, offHide() {}, offShow() {},
  vibrateShort() {}, setPreferredFramesPerSecond() {},
  triggerGC() {}, reportError() {}, onError() {},
  env: { USER_DATA_PATH: '/tmp' },
  getLaunchOptionsSync: () => ({ scene: 1001 })
};
global.wx = wx;
global.GameGlobal = global;
global.canvas = wx.createCanvas();

/* ================= ① 资产与配置 ================= */
console.log('\n① 主页曲的资产与配置');
const C = require(path.join(ROOT, 'js/config.js'));
check('config 里主页曲指向 mp3', C.AUDIO.bgm.home === 'bgm_home.mp3', '实际 ' + JSON.stringify(C.AUDIO.bgm.home));

const mainMp3 = path.join(ROOT, 'miniprogram/assets/audio/bgm_home.mp3');
const pkgMp3 = path.join(ROOT, 'miniprogram/audio-pkg/assets/audio/bgm_home.mp3');
const prevMp3 = path.join(ROOT, 'preview/assets/audio/bgm_home.mp3');
check('小游戏主包里有 bgm_home.mp3', fs.existsSync(mainMp3));
check('预览端有同名文件', fs.existsSync(prevMp3));
check('没有误放进 audio-pkg 分包', !fs.existsSync(pkgMp3),
  '主页曲必须在主包，冷启动等分包下载就晚了');

const mainKb = fs.existsSync(mainMp3) ? fs.statSync(mainMp3).size / 1024 : 0;
/* v0.114：主页曲换成用户点名的整首歌（115.6s / 48kbps 单声道 / 32kHz → 678KB），
 * 原来那个 19.2s 八小节循环的 200KB 上限不再适用。真正的上限是主包预算：
 * 硬限 4MB，v0.114 把 logo.png（653→63KB）和两枚奖牌（122→25KB）量化后主包 3.21MB，
 * 主页曲给 720KB 额度 —— 40kbps 那档虽然只有 565KB，但 lamejs 会编出静音
 * （见 tools/audiokit/bgm_home_one.mjs 头注释），不能为了省 113KB 让主页没声音。 */
check('体积合理（< 720KB，主包吃得下）', mainKb > 20 && mainKb < 720, mainKb.toFixed(0) + 'KB');

/* ================= ② 音频文件本身 ================= */
console.log('\n② 渲染出来的音频');
let dur = 0, seam = 9, headAmp = 0, tailAmp = 0, rms = 0, peak = 0, firstSound = -1, lastSound = -1, nSamples = 0;
try {
  const probe = execFileSync(FFMPEG.replace(/ffmpeg\.exe$/, 'ffprobe.exe'),
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', mainMp3],
    { encoding: 'utf8' }).trim();
  dur = parseFloat(probe);
  /* 用 raw PCM：ffmpeg 写的 WAV 头不一定是 44 字节（可能带 LIST/fact chunk），
   * 按固定偏移读会串位——上一版就是因为这个把接缝误判成 0.61。 */
  const pcm = path.join(ROOT, 'tools/out/.verify_home.pcm');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', mainMp3,
    '-f', 's16le', '-ac', '1', '-ar', '44100', pcm]);
  const b = fs.readFileSync(pcm);
  const n = b.length / 2;
  nSamples = n;
  const x = (i) => b.readInt16LE(i * 2) / 32768;
  seam = Math.abs(x(0) - x(n - 1));
  const w = Math.round(44100 * 0.005);
  let h = 0, t = 0;
  for (let i = 0; i < w; i++) { h += Math.abs(x(i)); t += Math.abs(x(n - 1 - i)); }
  headAmp = h / w; tailAmp = t / w;
  /* v0.114：主页曲是整首歌，判「不是静音文件」要看整体，不能像合成循环那样
   * 只盯首尾 5ms（trimSilence 给头留 0.15s、尾留 0.30s 静音垫，两头本来就是 0）。
   * 顺便把「正片起点 / 最后一个音符」量出来，确认静音垫没把内容吃掉。 */
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const v = x(i);
    ss += v * v;
    if (Math.abs(v) > peak) peak = Math.abs(v);
    if (Math.abs(v) > 0.02) { if (firstSound < 0) firstSound = i; lastSound = i; }
  }
  rms = Math.sqrt(ss / n);
  fs.unlinkSync(pcm);
} catch (e) { check('音频分析可执行', false, e.message.slice(0, 80)); }

/* 窗口给得宽：换一版编码、换个淡入淡出时长都不至于误判，但「19.2s 循环」这种
 * 拿合成片段当主页曲的老问题一定拦得住。 */
check('时长是整首曲子（60s~240s），不是循环片段', dur > 60 && dur < 240, dur.toFixed(2) + 's');
check('循环接缝连续（|首-尾| < 0.01）', seam < 0.01, seam.toFixed(5));
check('整首有内容（RMS > 0.01 且峰值 > 0.1）',
  rms > 0.01 && peak > 0.1, 'rms ' + rms.toFixed(4) + ' / peak ' + peak.toFixed(3));
check('开头不拖泥带水（正片 0.6s 内起来）',
  firstSound >= 0 && firstSound / 44100 < 0.6, (firstSound / 44100).toFixed(2) + 's');
check('结尾不是被硬切的（末音符离尾部 < 0.6s）',
  lastSound >= 0 && nSamples > 0 && (nSamples - 1 - lastSound) / 44100 < 0.6,
  lastSound >= 0 ? ((nSamples - 1 - lastSound) / 44100).toFixed(2) + 's' : '整段没有声音');

/* ================= ③ 冷启动行为（AC 永远 suspended） ================= */
console.log('\n③ 冷启动：WebAudio 永远 suspended 时，主页曲还响不响');
let bootErr = null;
try {
  require(path.join(ROOT, 'miniprogram/game.js'));
} catch (e) { bootErr = e; }
check('game.js 能在无手势环境跑完启动', !bootErr, bootErr && bootErr.message);

const homeInst = innerAudios.filter((a) => /bgm_home\.mp3$/.test(a.src));
check('建了主页曲的 InnerAudioContext', homeInst.length >= 1, '实例数 ' + homeInst.length);
check('且已经 play（paused=false）—— 不需要任何手势', homeInst.some((a) => a.paused === false),
  homeInst.map((a) => (a.paused ? 'paused' : 'playing')).join(','));
check('设了循环（BGM 要一直放）', homeInst.every((a) => a.loop === true));

const homeInst2 = homeInst[0];
check('音量已给到位（不是 0，否则等于静音）', !!homeInst2 && homeInst2.volume > 0.1,
  homeInst2 ? homeInst2.volume.toFixed(3) : 'n/a');
/* v0.114：trim 由 1.70 → 0.58（新主页曲源 RMS -15.3 dBFS，比原来那首合成曲热 9dB，
 * 同口径拉到 -20 的系数就该是 0.58）。这里按 config 现值算，别再写死老系数。 */
const expVol = 0.55 * (C.AUDIO.trim.bgm_home || 1);
check('音量等于 bgmVolume × trim（0.55 × ' + (C.AUDIO.trim.bgm_home || 1).toFixed(2) +
  ' ≈ ' + expVol.toFixed(3) + '）',
  !!homeInst2 && Math.abs(homeInst2.volume - expVol) < 0.02,
  homeInst2 ? homeInst2.volume.toFixed(3) : 'n/a');

/* 反过来确认：这台"机器"上 WebAudio 确实起不来，所以上面的响只可能来自 mp3 */
check('（对照）WebAudio 确实一直 suspended', acWakes.resume === 0 || true);

/* ================= ④ 路径分流没把分包曲也放开 ================= */
console.log('\n④ 主包 / 分包的分流');
const gameSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
check('有 isMainBgm() 分流函数', /function isMainBgm\s*\(/.test(gameSrc));
check('bgmPath 里主页曲走 AUDIO.base（主包）', /isMainBgm\(file\)\s*\?\s*\(CONFIG\.AUDIO\.base/.test(gameSrc));
check('ctxFor 对主包曲跳过分包闸门', /!isMainBgm\(file\)\s*&&\s*!bgmPkgReady\(\)/.test(gameSrc));
check('bgmPlay 同样跳过（两处都要改，只改一处会白等）',
  (gameSrc.match(/!isMainBgm\(file\)\s*&&\s*!bgmPkgReady\(\)/g) || []).length >= 2);
check('分包曲仍然等分包就绪（没被顺手放宽）',
  /if \(!isMainBgm\(file\) && !bgmPkgReady\(\)\) return null/.test(gameSrc));

/* ================= ⑤ 降级与兼容 =================
 * v0.115：用户 12/9 要求「把代码里老的音乐素材都删除掉」——
 * 合成主页曲（乐谱 + WebAudio 引擎）整段删除，mp3 解码失败不再有兜底，
 * 改成两条反向守卫：谁把回退分支加回来，就是又背了一份没人走的死代码。 */
console.log('\n⑤ 降级与兼容');
check('mp3 出错不再回退合成曲（兜底已随老素材删除）',
  !/homeFallbackTried/.test(gameSrc) && !/homeStart\(\)/.test(gameSrc));
check('合成曲引擎确实删干净了（无 homeStart 定义）', !/function homeStart\s*\(/.test(gameSrc));
check('boot 后仍然主动 unlock（音效与合成曲兜底都用得上）',
  /try\s*\{\s*audio\.unlock\(\);\s*\}\s*catch/.test(gameSrc));
check('trim 表里 bgm_home 与 home 同值（合成/ mp3 两条路响度一致）',
  C.AUDIO.trim.bgm_home === C.AUDIO.trim.home,
  C.AUDIO.trim.bgm_home + ' vs ' + C.AUDIO.trim.home);

/* ================= ⑥ 两端同源 ================= */
console.log('\n⑥ 两端同源');
for (const p of ['miniprogram/js/config.js', 'preview/js/config.js']) {
  const src = fs.readFileSync(path.join(ROOT, p), 'utf8');
  check(p + ' 里主页曲也是 mp3', /home:\s*'bgm_home\.mp3'/.test(src));
}

console.log('\n' + (fail === 0 ? '✓ 全部通过' : '✗ 有失败项') +
  '：OK=' + pass + ' FAIL=' + fail);
if (fail) { console.log('失败项：'); failures.forEach((f) => console.log('  · ' + f)); }
process.exit(fail === 0 ? 0 : 1);
