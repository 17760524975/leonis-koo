/* v0.116：把用户给的「主页音乐.mp3」转成主页 BGM（bgm_home.mp3）
 * =================================================================
 * 用户 12/9：「主页游戏音乐修改为 主页音乐.mp3」（v0.114）
 * 用户 12/9 第 3 条：「主页音乐和关卡音乐都需要保留原音乐时长，只需要把头尾衔接好就行」
 *   → 这一版把「首尾淡入淡出」换成**真的首尾相接**（tools/audiokit/loopkit.mjs 的 loopify）：
 *     全曲保留，只裁掉首尾纯静音，再拿末尾 0.45s 与开头 0.45s 等功率交叉，
 *     循环点前后采样级连续，不再有「渐弱→静音→渐强」那一下。
 *
 * 输出位置：主页曲必须留在**主包**（v0.79 的结论：主包 mp3 冷启动免手势就能响），
 * 所以体积直接吃主包余额（115s × 48kbps 单声道 ≈ 690KB）。
 *
 * ⚠ 码率陷阱（v0.114 踩过，别再踩）
 *   @breezystack/lamejs 在 44.1kHz 单声道下会按码率自己挑输出采样率：
 *     24kbps→16k / 32kbps→22.05k / 40kbps→24k / 48kbps→32k / 64kbps 起保持 44.1k
 *   其中 **40kbps（24kHz）这一档编出来是近乎静音的**：实测 -12.7dBFS 的测试音
 *   编完只剩 -49.3dBFS，波形基本全 0；其余档位都正常。第一版就是选了 40kbps
 *   「刚好塞进主包」，结果主页一直没声音，直到 verify_v079 量 RMS 才暴露。
 *   现在默认 48kbps（→32kHz），听感与关卡曲同档。末尾还有一道「编完再解回来量 RMS」
 *   的自检，静音流进不了包。
 *
 * 用法： node tools/audiokit/bgm_home_one.mjs [--kbps=48] [--fade=0.45]
 * 源：   audio/主页音乐.mp3（构建源，不读桌面路径）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MPEGDecoder } from 'mpg123-decoder';
import { mono, trimSilence, loopify, rmsTrim, encode } from './loopkit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'audio', '主页音乐.mp3');
const OUT_NAME = 'bgm_home.mp3';
const OUTS = [
  path.join(ROOT, 'miniprogram', 'assets', 'audio'),   // 主包（免手势）
  path.join(ROOT, 'preview', 'assets', 'audio')
];

const arg = (k, d) => {
  const hit = process.argv.find(a => a.startsWith('--' + k + '='));
  return hit ? Number(hit.split('=')[1]) : d;
};
const KBPS = arg('kbps', 48);
const FADE = arg('fade', 0.45);      // 首尾交叉淡化长度（秒）

if (!fs.existsSync(SRC)) {
  console.log('缺构建源：' + path.relative(ROOT, SRC) +
    '\n  （把桌面上的「主页音乐.mp3」拷到 audio/ 目录再跑）');
  process.exit(1);
}

const decoder = new MPEGDecoder();
await decoder.ready;

const u8 = new Uint8Array(fs.readFileSync(SRC));
const { channelData, samplesDecoded, sampleRate } = decoder.decode(u8);
let pcm = mono(channelData, samplesDecoded);

/* 先裁静音（那几秒没有声音），再算响度 —— 不能把静音算进 RMS */
const cut = trimSilence(pcm, sampleRate);
pcm = cut.pcm;

const { rmsDb, peak, gain } = rmsTrim(pcm, -20);
for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;

/* v0.116：首尾相接。这一步会把文件长度减掉 FADE 秒（曲子的最后 FADE 秒挪去与开头叠化），
 * 音乐内容一个音都不少，换掉的是「一遍的尾巴再接一遍的头」那道缝。 */
pcm = loopify(pcm, sampleRate, FADE);

const mp3 = encode(pcm, sampleRate, KBPS);

/* 编完立刻解回来量电平 —— lamejs 会「成功」编出一段静音（见头注释的 40kbps 陷阱），
 * 只有解回来才知道。编解码本身有损，允许 -6dB 的偏差，但静音流一定拦得住。 */
const back = new MPEGDecoder();
await back.ready;
const dec = back.decode(new Uint8Array(mp3));
let bsum = 0, bpeak = 0, bn = 0;
for (const ch of dec.channelData) {
  for (let i = 0; i < ch.length; i++) {
    const v = ch[i];
    bsum += v * v; bn++;
    if (Math.abs(v) > bpeak) bpeak = Math.abs(v);
  }
}
const backDb = 20 * Math.log10(Math.sqrt(bsum / bn) + 1e-9);
const wantDb = -20;                                  // rmsTrim 的目标电平
if (backDb < wantDb - 8 || bpeak < 0.05) {
  console.error(`✗ 编码结果是静音/严重掉电平：编前 ${wantDb.toFixed(1)}dBFS → 产物 ` +
    `${backDb.toFixed(1)}dBFS（峰值 ${bpeak.toFixed(3)}）\n` +
    `  多半是 lamejs 的码率/采样率组合问题（40kbps→24kHz 会编出静音），换 --kbps=48 或 64。`);
  process.exit(1);
}

/* 循环点自检：文件末样本与首样本必须「接得上」—— 差的绝对值不能比音乐本身
 * 相邻样本的落差大一个量级，否则就是有台阶（会「咔」一声）。 */
const seam = Math.abs(pcm[0] - pcm[pcm.length - 1]);
let maxStep = 0;
for (let i = 1; i < pcm.length; i++) {
  const d = Math.abs(pcm[i] - pcm[i - 1]);
  if (d > maxStep) maxStep = d;
}
if (seam > maxStep) {
  console.error(`✗ 循环点有台阶：|末-首| = ${seam.toFixed(4)} > 曲内相邻样本最大落差 ${maxStep.toFixed(4)}`);
  process.exit(1);
}

for (const dir of OUTS) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, OUT_NAME), mp3);
}
console.log(`  ${OUT_NAME}  ${(mp3.length / 1024).toFixed(0)}KB  ` +
  `${(pcm.length / sampleRate).toFixed(1)}s / 源 ${(samplesDecoded / sampleRate).toFixed(1)}s  ` +
  `${sampleRate}Hz  ${KBPS}kbps 单声道`);
console.log(`  裁掉 头部 ${cut.cutHead.toFixed(2)}s / 尾部 ${cut.cutTail.toFixed(2)}s（纯静音）  ` +
  `首尾叠化 ${FADE}s`);
console.log(`  源 RMS ${rmsDb.toFixed(1)} dBFS  峰值 ${peak.toFixed(2)}  → 增益 ${gain.toFixed(2)}（拉到 -20 dBFS）`);
console.log(`  自检 解回 RMS ${backDb.toFixed(1)} dBFS / 峰值 ${bpeak.toFixed(3)}  ✓ 不是静音；` +
  `循环点 |末-首| = ${seam.toFixed(4)} ≤ 曲内最大落差 ${maxStep.toFixed(4)} ✓ 接得上`);
