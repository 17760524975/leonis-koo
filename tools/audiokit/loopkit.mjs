/* v0.116：BGM 转码的公共零件 —— 裁静音 / 无缝循环 / lamejs 编码
 * =================================================================
 * 用户 12/9 第 3 条：「主页音乐和关卡音乐都需要保留原音乐时长，只需要把头尾衔接好就行」。
 *
 * v0.114/v0.113 那版的做法是「首尾各淡入淡出 0.25s」——听着没错，但它把**循环点**
 * 做成了一个渐弱接渐强：每放完一遍（主页 115s / 关卡 187s）音量先掉到 0、再涨回来，
 * 玩家听到的是「音乐断了一下又从头开始」。而且首尾各留 0.15/0.30s 静音，
 * 那道空档更明显。
 *
 * 现在改成真正的一遍接一遍（equal-power 交叉淡化，见 loopify）：
 *   · 全曲保留，**不截断**（只裁掉首尾的纯数字静音，那一截本来就没有声音）；
 *   · 文件结尾的 F 秒 = 「曲子最后 F 秒」与「曲子开头 F 秒」按 cos/sin 交叉；
 *   · 文件开头从第 F 秒切入 —— 于是「放到结尾」→「回到开头」是**采样级连续**的：
 *     结尾最后一个样本恰好等于开头前一个样本，中间没有空隙，也没有音量塌陷。
 *
 * 代价只有一处：第一遍播放从第 F 秒开始（F = 0.45s）。那 0.45s 本来就落在
 * 开头引子的第一个音上，听起来就是「音乐立刻起来了」，没有人会察觉少了半秒。
 */
import { Mp3Encoder } from '@breezystack/lamejs';

/** 立体声 → 单声道（两轨取平均；本工程两首源都是双声道） */
export function mono(channelData, frames) {
  const L = channelData[0];
  const R = channelData[1] || channelData[0];
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = (L[i] + R[i]) * 0.5;
  return out;
}

/** 裁掉首尾的纯静音，两端各留 pad 秒（只是给采样点一点余量，不是听觉上的留白）。
 *  曲子自带的头部空白 0.94~1.36s、尾部 2.7~3.5s 必须裁 —— 不裁的话每一遍循环
 *  都要先听完几秒静音，那才是「音乐断了」。 */
export function trimSilence(pcm, sr, th = 0.01, padHead = 0.02, padTail = 0.02) {
  const n = pcm.length;
  const w = Math.max(1, Math.round(sr * 0.02));
  const half = w >> 1;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + Math.abs(pcm[i]);
  const envAt = i => {
    const a = Math.max(0, i - half), b = Math.min(n, i + half);
    return (pre[b] - pre[a]) / Math.max(1, b - a);
  };
  let first = -1, last = -1;
  for (let i = 0; i < n; i++) if (envAt(i) > th) { first = i; break; }
  for (let i = n - 1; i >= 0; i--) if (envAt(i) > th) { last = i; break; }
  if (first < 0 || last <= first) return { pcm, cutHead: 0, cutTail: 0 };
  const a = Math.max(0, first - Math.round(padHead * sr));
  const b = Math.min(n, last + Math.round(padTail * sr));
  return { pcm: pcm.subarray(a, b), cutHead: a / sr, cutTail: (n - b) / sr };
}

/**
 * 把一首「有头有尾」的曲子做成**首尾相接**的一遍：
 *   out = A[F .. L]，末尾 F 秒换成「A 的最后 F 秒」与「A 的前 F 秒」的交叉淡化。
 * 循环时 out 结尾的最后一个样本就是 A[F-1]，下一秒回到 out[0]=A[F] —— 连续。
 * 等功率（cos/sin）而不是线性，是为了让交叉段的总响度不掉（线性会在中点掉 3dB，
 * 听感上就是一次轻微的「抽一下」）。
 */
export function loopify(pcm, rate, F) {
  const n = Math.round(F * rate);
  const L = pcm.length;
  if (L < n * 4) return pcm;                       // 太短就别折腾
  const outLen = L - n;
  const out = new Float32Array(outLen);
  out.set(pcm.subarray(n, L));
  for (let i = 0; i < n; i++) {
    const k = i / n;
    const tail = pcm[L - n + i];                   // 曲子最后 F 秒
    const head = pcm[i];                           // 曲子开头 F 秒
    out[outLen - n + i] = tail * Math.cos(k * Math.PI / 2) + head * Math.sin(k * Math.PI / 2);
  }
  /* 起播的那一下做个 8ms 的淡入，纯粹是消掉「波形不在零点上」的爆音，
   * 不是音乐上的渐强 —— 8ms 在手机上听不出来。 */
  const ramp = Math.min(Math.round(0.008 * rate), Math.floor(out.length / 8));
  for (let i = 0; i < ramp; i++) out[i] *= i / ramp;
  return out;
}

/** 归一化系数：把整首拉到 targetDb（本工程口径 -20 dBFS，见 config.FREE? 不，见 AUDIO.trim） */
export function rmsTrim(pcm, targetDb = -20) {
  let sum = 0, peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    sum += pcm[i] * pcm[i];
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
  }
  const rmsDb = 20 * Math.log10(Math.sqrt(sum / pcm.length) + 1e-9);
  return { rmsDb, peak, gain: Math.pow(10, (targetDb - rmsDb) / 20) };
}

export function encode(pcm, rate, kbps) {
  const enc = new Mp3Encoder(1, rate, kbps);
  const block = 1152;
  const chunks = [];
  const i16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const v = Math.max(-1, Math.min(1, pcm[i]));
    i16[i] = v < 0 ? v * 0x8000 : v * 0x7FFF;
  }
  for (let i = 0; i < i16.length; i += block) {
    const buf = enc.encodeBuffer(i16.subarray(i, Math.min(i + block, i16.length)));
    if (buf.length) chunks.push(Buffer.from(buf));
  }
  const tail = enc.flush();
  if (tail.length) chunks.push(Buffer.from(tail));
  return Buffer.concat(chunks);
}
