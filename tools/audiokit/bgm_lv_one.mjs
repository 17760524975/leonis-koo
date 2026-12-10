/* v0.116：把用户给的「关卡音乐.mp3」转成唯一一首关卡 BGM
 * ==========================================================
 * 用户 12/8：「进入关卡的音乐修改 —— 音乐现在统一修改成一个音乐」（v0.113）
 * 用户 12/9 第 3 条：「主页音乐和关卡音乐都需要保留原音乐时长，只需要把头尾衔接好就行」
 *   → 与 bgm_home_one.mjs 同一套口径：全曲保留（只裁首尾纯静音），
 *     末尾 0.45s 与开头 0.45s 等功率交叉（tools/audiokit/loopkit.mjs 的 loopify），
 *     循环点是采样级连续的，不再有「渐弱→静音→渐强」那一下。
 *
 * 输出到音频分包 audio-pkg/（关卡曲在主包外，v0.62 起）；preview 端没有分包概念，
 * 放 assets/audio/。
 *
 * 用法： node tools/audiokit/bgm_lv_one.mjs [--kbps=48] [--fade=0.45]
 * 源：   audio/关卡音乐.mp3（从桌面拷进来的构建源，不直接读桌面路径，
 *        否则换台机器/删桌面就重建不出来）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MPEGDecoder } from 'mpg123-decoder';
import { mono, trimSilence, loopify, rmsTrim, encode } from './loopkit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'audio', '关卡音乐.mp3');
const OUT_NAME = 'bgm_lv.mp3';
const OUTS = [
  path.join(ROOT, 'miniprogram', 'audio-pkg', 'assets', 'audio'),
  path.join(ROOT, 'preview', 'assets', 'audio')
];

const arg = (k, d) => {
  const hit = process.argv.find(a => a.startsWith('--' + k + '='));
  return hit ? Number(hit.split('=')[1]) : d;
};
const KBPS = arg('kbps', 48);
const FADE = arg('fade', 0.45);

if (!fs.existsSync(SRC)) {
  console.log('缺构建源：' + path.relative(ROOT, SRC) +
    '\n  （把桌面上的「关卡音乐.mp3」拷到 audio/ 目录再跑）');
  process.exit(1);
}

const decoder = new MPEGDecoder();
await decoder.ready;

const u8 = new Uint8Array(fs.readFileSync(SRC));
const { channelData, samplesDecoded, sampleRate } = decoder.decode(u8);
let pcm = mono(channelData, samplesDecoded);

/* 先裁静音，再算响度 —— trim 要按「实际会被播到的那一段」定，
 * 不能把几秒静音算进 RMS（那会把系数算大、正片反而过响）。 */
const cut = trimSilence(pcm, sampleRate);
pcm = cut.pcm;

/* 响度：口径见 config 的 trim 注释（拉到 -20 dBFS） */
const { rmsDb, peak, gain } = rmsTrim(pcm, -20);
for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;

pcm = loopify(pcm, sampleRate, FADE);

const mp3 = encode(pcm, sampleRate, KBPS);

/* 循环点自检：文件末样本与首样本必须接得上（否则循环那一下会「咔」）。 */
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
console.log(`  源 RMS ${rmsDb.toFixed(1)} dBFS  峰值 ${peak.toFixed(2)}  → 增益 ${gain.toFixed(2)}`);
console.log(`  自检 循环点 |末-首| = ${seam.toFixed(4)} ≤ 曲内最大落差 ${maxStep.toFixed(4)} ✓ 接得上`);
