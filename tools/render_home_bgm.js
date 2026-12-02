/* 把主页合成曲离线渲染成 mp3（v0.79）
 *
 * 为什么需要这个脚本：
 *   主页 BGM 一直是 WebAudio 实时合成（CONFIG.AUDIO.bgm.home = ''）。
 *   但 wx.createWebAudioContext 在用户手势之前是 suspended，homeStart() 里
 *   tick() 撞到 !acRunning() 就直接 return，一个音符都不排 —— 表现为「进主页没音乐」。
 *   v0.77 加了自动跳转的启动页，把原来「点开始」那个手势消掉了，于是必然静音。
 *
 *   小游戏的 InnerAudioContext 不受这个限制（官方文档明确 autoplay + loop 适合 BGM），
 *   所以把这首曲子离线渲染成 mp3、放主包，主页改走 mp3 通道。
 *
 * 怎么保证听感不变：
 *   · 乐谱、音色、包络、力度抖动全部从 js/config.js 与 game.js 的同一套参数复刻；
 *   · 三角波用 31 次谐波的带限波表（等价于 WebAudio 的 type='triangle'）；
 *   · 木琴 = 正弦基音 + 4.02 倍频泛音（0.14 幅度、0.26 时长），与 homeMallet 一致；
 *   · hJit 伪随机照抄，所以每次生成的 mp3 都是同一份（可复现）。
 *
 * 循环无缝的关键是 overlap-add：
 *   渲染 8 小节 + 4 秒尾巴，再把尾巴按样本叠加回开头。
 *   这样 loop 时第 8 小节的残响正好接上第 1 小节，接缝处没有静音或突变。
 *
 * 用法：node tools/render_home_bgm.js
 * 输出：miniprogram/assets/audio/bgm_home.mp3（主包，冷启动必须能立刻播）
 *       preview/assets/audio/bgm_home.mp3
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const C = require(path.join(ROOT, 'js/config.js'));
const H = C.AUDIO.home;

const SR = 44100;
const BEAT = 60 / (H.bpm || 100);
const BAR = BEAT * 4;
const BARS = H.prog.length;              // 8
const LOOP = BAR * BARS;                 // 19.2s
const TAIL = 4.0;                        // 留够残响，折叠回开头
const N = Math.ceil((LOOP + TAIL) * SR);

/* 两条总线：非旋律走 gate，旋律单独一路（它要过分回声） */
const DRY = new Float32Array(N);
const LEAD = new Float32Array(N);

function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
function hJit(i) { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }

/* 带限三角波波表：8/π² · Σ(-1)^((k-1)/2)·sin(kωt)/k²，k 只取奇数。
 * 31 次谐波对应最高音 392Hz → 12kHz，仍在 Nyquist 之内。 */
const WB = 4096;
const TRI = new Float32Array(WB);
for (let i = 0; i < WB; i++) {
  let v = 0;
  for (let k = 1; k <= 31; k += 2) {
    const sign = ((k - 1) / 2) % 2 === 0 ? 1 : -1;
    v += sign * Math.sin(2 * Math.PI * k * i / WB) / (k * k);
  }
  TRI[i] = v * 8 / (Math.PI * Math.PI);
}
function triAt(phase) {
  const p = phase - Math.floor(phase);
  const pos = p * WB;
  const i0 = pos | 0;
  const f = pos - i0;
  const a = TRI[i0], b = TRI[(i0 + 1) & (WB - 1)];
  return a + (b - a) * f;
}

/* 单个泛音：线性起音 → 指数衰减到 0.0001，与 homePartial 的包络逐样本等价。
 * WebAudio 的 exponentialRamp 是 v0·(v1/v0)^((t-t0)/(t1-t0))，所以按样本等比递减。 */
function partial(bus, freq, at, dur, peak, type, attack) {
  const a = Math.max(0.003, attack || 0.006);
  const d = Math.max(dur, a + 0.03);
  const i0 = Math.max(0, Math.floor(at * SR));
  const i1 = Math.min(N, Math.ceil((at + d + 0.05) * SR));
  if (i1 <= i0) return;
  const decayPer = Math.pow(0.0001 / peak, 1 / ((d - a) * SR));
  const w = freq / SR;                     // 每样本推进的周期数
  let env = 0.0001;
  let phase = 0;
  /* 起音段是线性的：从 0.0001 到 peak。指数段接着从 peak 开始递减。 */
  const attackSamples = a * SR;
  const decaySamples = (d - a) * SR;
  let acc = 0.0001;
  for (let i = i0; i < i1; i++) {
    const k = i - i0;                      // 自起音起的样本数
    let e;
    if (k < attackSamples) {
      e = 0.0001 + (peak - 0.0001) * (k / attackSamples);
      acc = peak;                          // 起音结束时把指数段起点对齐到 peak
    } else if (k < attackSamples + decaySamples) {
      e = acc;
      acc *= decayPer;
    } else {
      e = 0.0001;
    }
    const s = (type === 'triangle') ? triAt(phase) : Math.sin(2 * Math.PI * phase);
    bus[i] += s * e;
    phase += w;
    if (phase >= 1) phase -= Math.floor(phase);
  }
}

/* 木琴：基音 + 4.02 倍频泛音，与 game.js 的 homeMallet 完全一致 */
function mallet(bus, freq, at, dur, peak) {
  partial(bus, freq, at, dur, peak, 'sine', 0.006);
  partial(bus, freq * 4.02, at, dur * 0.26, peak * 0.14, 'sine', 0.004);
}

/* 一小节四条声部，照抄 homeBar */
function renderBar(bar) {
  const P = H.prog;
  const ch = P[bar % P.length];
  const g = H.gain || {};
  const t0 = bar * BAR;

  partial(DRY, mtof(ch.b), t0, BEAT * 1.7, g.bass || 0.17, 'triangle', 0.012);
  partial(DRY, mtof(ch.b), t0 + BEAT * 2, BEAT * 1.5, (g.bass || 0.17) * 0.82, 'triangle', 0.012);

  for (let c = 0; c < ch.ch.length; c++) {
    partial(DRY, mtof(ch.ch[c]), t0 + c * 0.02, BEAT * 1.6, g.chord || 0.05, 'triangle', 0.02);
  }

  const arp = H.arp || [0, 1, 2, 1];
  for (let k = 0; k < 8; k++) {
    const idx = arp[k % arp.length];
    const m = idx === 3 ? ch.ch[0] + 12 : ch.ch[idx];
    const v = (g.arp || 0.085) * (0.85 + 0.3 * hJit(bar * 8 + k));
    mallet(DRY, mtof(m), t0 + k * BEAT / 2 + hJit(bar * 8 + k + 99) * 0.006, BEAT * 0.55, v);
  }

  const mel = H.melody || [];
  for (let q = 0; q < mel.length; q++) {
    const n = mel[q];
    if (n[0] !== bar % P.length) continue;
    mallet(LEAD, mtof(n[2]), t0 + n[1] * BEAT, n[3] * BEAT * 1.15, g.lead || 0.125);
  }
}

for (let b = 0; b < BARS; b++) renderBar(b);

/* 旋律回声：lead → delay(0.32s) → wet 0.22，同时 delay → fb 0.24 → delay。
 * 反馈环是 d[n] = in[n-D] + fb·d[n-D]，与原图同构。 */
const E = H.echo || {};
const D = Math.round((E.delay || 0.32) * SR);
const FB = E.feedback == null ? 0.24 : E.feedback;
const WET = E.wet == null ? 0.22 : E.wet;
const DL = new Float32Array(N);
for (let i = 0; i < N; i++) {
  const src = i - D;
  DL[i] = (src >= 0 ? LEAD[src] : 0) + (src >= 0 ? FB * DL[src] : 0);
}

/* 混合：DRY + LEAD + wet·DL，homeGate 增益是 1，bgmGain/compressor 不在这里做
 * （播放时 InnerAudioContext 的 volume 会乘 bgmVolume × trim.home，与合成路径同口径） */
let MIX = new Float32Array(N);
for (let i = 0; i < N; i++) MIX[i] = DRY[i] + LEAD[i] + WET * DL[i];

/* overlap-add：把 [LOOP, LOOP+TAIL) 的残响折叠回开头，循环时无缝 */
const LOOP_N = Math.round(LOOP * SR);
for (let i = LOOP_N; i < N; i++) {
  const j = i - LOOP_N;
  const fade = 1 - (i - LOOP_N) / (N - LOOP_N);   // 尾巴末端渐隐，避免折叠点生硬
  MIX[j] += MIX[i] * fade;
}
MIX = MIX.subarray(0, LOOP_N);

/* 归一化：目标是「源 RMS ≈ -24.6 dBFS」——config 里 trim.home = 1.70 就是按这个
 * 反推的（-24.6 + 20log10(0.55×1.70) ≈ 关卡 mp3 的播放响度）。峰值压在 0.7 以内。 */
let sumSq = 0, peak = 0;
for (let i = 0; i < MIX.length; i++) {
  const v = MIX[i];
  sumSq += v * v;
  const a = Math.abs(v);
  if (a > peak) peak = a;
}
const rms = Math.sqrt(sumSq / MIX.length);
const rmsDb = 20 * Math.log10(rms || 1e-9);
const TARGET_DB = -24.6;
let gain = Math.pow(10, (TARGET_DB - rmsDb) / 20);
/* 峰值保护：乘完不许超过 0.7 */
if (peak * gain > 0.7) gain = 0.7 / peak;

const out = new Float32Array(MIX.length);
let clipped = 0;
for (let i = 0; i < MIX.length; i++) {
  let v = MIX[i] * gain;
  if (v > 0.999) { v = 0.999; clipped++; }
  if (v < -0.999) { v = -0.999; clipped++; }
  out[i] = v;
}

/* 写 16bit 单声道 WAV */
const wavPath = path.join(ROOT, 'tools', 'out', '.tmp_bgm_home.wav');
const nBytes = out.length * 2;
const hdr = Buffer.alloc(44);
hdr.write('RIFF', 0, 'ascii');
hdr.writeUInt32LE(36 + nBytes, 4);
hdr.write('WAVE', 8, 'ascii');
hdr.write('fmt ', 12, 'ascii');
hdr.writeUInt32LE(16, 16);
hdr.writeUInt16LE(1, 20);          // PCM
hdr.writeUInt16LE(1, 22);          // mono
hdr.writeUInt32LE(SR, 24);
hdr.writeUInt32LE(SR * 2, 28);
hdr.writeUInt16LE(2, 32);
hdr.writeUInt16LE(16, 34);
hdr.write('data', 36, 'ascii');
hdr.writeUInt32LE(nBytes, 40);
const pcm = Buffer.alloc(nBytes);
for (let i = 0; i < out.length; i++) {
  let s = Math.round(out[i] * 32767);
  if (s > 32767) s = 32767;
  if (s < -32768) s = -32768;
  pcm.writeInt16LE(s, i * 2);
}
fs.writeFileSync(wavPath, Buffer.concat([hdr, pcm]));

/* ffmpeg 转 mp3：单声道 48kbps，与关卡曲同规格（19.2s ≈ 115KB） */
const FFMPEG = process.env.FFMPEG || 'C:/Users/MicGu/.workbuddy/binaries/ffmpeg/bin/ffmpeg.exe';
const targets = [
  path.join(ROOT, 'miniprogram/assets/audio/bgm_home.mp3'),
  path.join(ROOT, 'preview/assets/audio/bgm_home.mp3')
];
for (const t of targets) {
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', wavPath,
    '-ac', '1', '-ar', '44100', '-b:a', '48k', t]);
}
// fs.unlinkSync(wavPath);  // 调试期保留，供接缝分析

const kb = targets.map(t => (fs.statSync(t).size / 1024).toFixed(0));
console.log('主页曲渲染完成');
console.log('  循环长度    ' + LOOP.toFixed(2) + 's（' + BARS + ' 小节 @ ' + H.bpm + ' BPM）');
console.log('  折叠尾巴    ' + TAIL + 's（overlap-add，循环无缝）');
console.log('  源 RMS      ' + rmsDb.toFixed(1) + ' dBFS → 归一化到 ' + TARGET_DB + ' dBFS');
console.log('  峰值        ' + (peak * gain).toFixed(3) + '（限 0.7）');
console.log('  削波样本    ' + clipped);
console.log('  输出        ' + targets.map((t, i) => path.relative(ROOT, t) + ' ' + kb[i] + 'KB').join('\n              '));
