# -*- coding: utf-8 -*-
"""v0.77 音效重制：按「奶油木盒」材质合成 6 个短音。
设计口径（与美术同一套语言）：
  · 材质：木头 + 毛毡 + 木琴，没有任何金属尖响、没有 8bit 方波；
  · 频段：能量集中在 150~1200Hz，4kHz 以上只留一点点"咬合"噪声；
  · 包络：1~4ms 起音（不能有 click）、指数衰减、尾巴自然收干净；
  · 每个音都做 ±3% 随机微失谐的第二个声部，避免"电子合成器"的单薄感。
输出：22050Hz / 16bit / 单声道 WAV（MP3 有 25ms 编码延迟，点击音会拖手）。

v0.115 采样率 44100 → 22050：用户 12/9 要求「减少包大小」。这批音效的能量全部
压在 150~1200Hz（本文件自己的设计口径），最高的高频层也只到 8~9kHz，
22.05kHz 的 Nyquist 是 11kHz —— 采下来听不出区别，而主包省下 250KB。
改这里等于改「构建口径」：谁重跑脚本，产物就是 22.05kHz，不会再退回 44.1kHz。
"""
import numpy as np, wave, os

SR = 22050
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'preview', 'assets', 'audio')
OUT_MP = os.path.join(ROOT, 'miniprogram', 'assets', 'audio')

def db(x):
    return 20 * np.log10(max(x, 1e-9))

def band(x, lo=None, hi=None):
    """FFT 软带通：4 阶滚降，不产生时域振铃。"""
    n = len(x)
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    m = np.ones_like(f)
    if lo: m *= 1.0 / (1.0 + (lo / np.maximum(f, 1e-3)) ** 4)
    if hi: m *= 1.0 / (1.0 + (f / hi) ** 4)
    return np.fft.irfft(X * m, n)

def env(n, attack, tau, hold=0.0):
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    d = np.exp(-np.maximum(t - hold, 0) / tau)
    return a * d

def strike(freq, dur, amp, tau, partials=((1.0, 1.0, 1.0),), detune=0.0,
           glide=0.0, attack=0.003, hold=0.0):
    """一次敲击：可选起音下滑（glide）与第二个微失谐声部。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for mult, pamp, ptau in partials:
        for dt in ([0.0, detune] if detune else [0.0]):
            f = freq * (1 + dt) * (1 + glide * np.exp(-t / 0.018))
            ph = 2 * np.pi * np.cumsum(f) / SR
            out += pamp * np.sin(ph) * np.exp(-t / (tau * ptau))
    return out * amp * env(n, attack, 1e12, hold) * np.exp(-t / tau) * (1 / max(tau, 1e-4)) * 0.06

def noise_burst(dur, amp, lo=None, hi=None, tau=0.01, attack=0.0008):
    """噪声层。尾巴必须自己收干净：直接截断会在频谱上留下一条竖线，
    也就是耳朵里的「咔」。"""
    n = int(dur * SR)
    x = np.random.RandomState(7).randn(n)
    x = band(x, lo, hi)
    e = env(n, attack, tau)
    k = int(n * 0.28)
    e[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    return x * amp * e

def place(buf, sig, at):
    i = int(at * SR)
    j = min(len(buf), i + len(sig))
    if i < len(buf):
        buf[i:j] += sig[:j - i]

def norm(x, rms_db, peak_db=-1.2):
    r = np.sqrt((x ** 2).mean())
    x = x * (10 ** (rms_db / 20) / max(r, 1e-9))
    p = np.abs(x).max()
    lim = 10 ** (peak_db / 20)
    if p > lim:
        x = np.tanh(x / lim * 1.1) * lim      # 软限幅，别硬切出方波
    return x

def fade_tail(x, ms=12):
    n = int(ms / 1000 * SR)
    if n < len(x):
        x[-n:] *= np.linspace(1, 0, n) ** 1.5
    return x

def write(name, x):
    x = np.clip(x, -1, 1)
    data = (x * 32767).astype(np.int16)
    p = os.path.join(OUT, name)
    w = wave.open(p, 'wb')
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(data.tobytes()); w.close()
    # 小游戏端同一份（主包 assets/audio）
    import shutil
    os.makedirs(OUT_MP, exist_ok=True)
    shutil.copy(p, os.path.join(OUT_MP, name))
    print('%-16s %5.0f KB  %4.0f ms  rms %5.1f  peak %5.1f dBFS' % (
        name, os.path.getsize(p) / 1024, len(x) / SR * 1000,
        db(np.sqrt((x ** 2).mean())), db(np.abs(x).max())))

# ---------------- 1. 点击：木珠轻磕 ----------------
def sfx_tap():
    b = np.zeros(int(0.13 * SR))
    place(b, strike(520, 0.12, 1.0, 0.030,
                    ((1, 1.0, 1.0), (1.5, 0.42, 0.6), (2.3, 0.18, 0.35)), detune=0.004), 0)
    place(b, strike(208, 0.12, 0.55, 0.045, ((1, 1.0, 1.0), (2, 0.2, 0.5))), 0)
    place(b, noise_burst(0.02, 0.35, 1400, 4200, 0.004), 0)
    return fade_tail(norm(band(b, 90, 5200), -20.5))

# ---------------- 2. 拿起板件：毛毡摩擦 + 轻微上扬 ----------------
def sfx_pick():
    """拿起板件：低音"抬起来"的体感 + 一小段毛毡摩擦。
    摩擦噪声刻意压在 500~1800Hz：更高会像撕纸，是"塑料"而不是"木盒"。"""
    b = np.zeros(int(0.20 * SR))
    place(b, strike(196, 0.19, 0.55, 0.060, ((1, 1.0, 1.0), (2, 0.18, 0.5))), 0)
    place(b, noise_burst(0.17, 0.20, 500, 1800, 0.050, attack=0.014), 0)
    place(b, strike(392, 0.19, 0.62, 0.055, ((1, 1.0, 1.0), (2, 0.22, 0.5)), glide=0.30), 0.006)
    place(b, strike(784, 0.10, 0.12, 0.030), 0.010)
    return fade_tail(norm(band(b, 120, 4000), -21.3))

# ---------------- 3. 落位：木质"笃" + 纸面落定 ----------------
def sfx_snap():
    b = np.zeros(int(0.34 * SR))
    place(b, strike(300, 0.32, 1.0, 0.055,
                    ((1, 1.0, 1.0), (1.5, 0.45, 0.55), (2.4, 0.22, 0.4), (3.9, 0.09, 0.28)),
                    detune=0.006, glide=-0.18), 0)
    place(b, strike(148, 0.33, 0.85, 0.10, ((1, 1.0, 1.0), (2, 0.18, 0.5))), 0)
    place(b, noise_burst(0.03, 0.5, 1200, 5000, 0.006), 0)
    place(b, noise_burst(0.14, 0.16, 400, 2200, 0.045, attack=0.004), 0.020)
    return fade_tail(norm(band(b, 90, 6000), -19.4))

# ---------------- 4. 没拼上：两声闷闷的低音 ----------------
def sfx_fail():
    b = np.zeros(int(0.46 * SR))
    place(b, strike(330, 0.28, 0.85, 0.075, ((1, 1.0, 1.0), (2, 0.22, 0.5), (3, 0.08, 0.3))), 0)
    place(b, strike(294, 0.32, 0.85, 0.085, ((1, 1.0, 1.0), (2, 0.22, 0.5), (3, 0.08, 0.3))), 0.16)
    place(b, noise_burst(0.16, 0.10, 180, 1200, 0.05, attack=0.010), 0)
    return fade_tail(norm(band(b, 80, 2600), -19.6))

# ---------------- 5. 通关：木琴琶音 + 和弦收尾 ----------------
def sfx_win():
    b = np.zeros(int(2.05 * SR))
    P = ((1, 1.0, 1.0), (2.0, 0.30, 0.55), (3.0, 0.11, 0.34), (4.2, 0.05, 0.22))
    seq = [(523.25, 0.00), (659.25, 0.105), (783.99, 0.210), (1046.50, 0.315)]
    for f, at in seq:
        place(b, strike(f, 1.25, 0.9, 0.42, P, detune=0.0025), at)
    # 和弦：C5 + E5 + G5 + C6，比琶音轻一档，只做"托底"
    for f in (523.25, 659.25, 783.99, 1046.50):
        place(b, strike(f, 1.55, 0.34, 0.55, P, detune=0.003, attack=0.012), 0.50)
    # 低音根音，给"完成感"一个落点
    place(b, strike(130.81, 1.50, 0.55, 0.60, ((1, 1.0, 1.0), (2, 0.25, 0.6))), 0.50)
    # 一层很轻的"空气声"，像木盒里的余响
    place(b, noise_burst(1.0, 0.05, 300, 2600, 0.40, attack=0.06), 0.06)
    return fade_tail(norm(band(b, 80, 7000), -18.4, peak_db=-1.6), 60)

# ---------------- 6. 时间到：下行四音 ----------------
def sfx_timeup():
    b = np.zeros(int(1.62 * SR))
    P = ((1, 1.0, 1.0), (2.0, 0.26, 0.55), (3.0, 0.09, 0.32))
    seq = [(392.00, 0.00, 0.55), (329.63, 0.20, 0.55), (261.63, 0.40, 0.62), (220.00, 0.60, 0.85)]
    for f, at, tau in seq:
        place(b, strike(f, 1.0, 0.8, tau, P, detune=0.004), at)
    place(b, strike(110.0, 1.0, 0.6, 0.55, ((1, 1.0, 1.0), (2, 0.2, 0.6))), 0.60)
    place(b, noise_burst(0.5, 0.05, 200, 1600, 0.22, attack=0.05), 0.55)
    return fade_tail(norm(band(b, 70, 5200), -19.0), 40)

# ---------------- 7. 巧币进账：木琴双音上行 + 一点亮星 ----------------
def sfx_coin():
    """结算页奖励数字走字时的进账音（v0.92）。
    要满足三个约束：
      · 和 sfx_win 的 C 大调琶音同族 —— 取 C6(1046.5) → G6(1567.98) 的纯五度上行，
        不会和通关音"打架"；两根音都落在木琴的 partials 上；
      · 只有 0.34s —— 它跟在 sfx_win 后面 260ms 才响，太长会和琶音尾巴糊在一起；
      · 高频亮星（3~8kHz 的短噪声）只给 0.06s、−23dBFS，是"叮"的光泽不是"嚓"的噪声。"""
    b = np.zeros(int(0.34 * SR))
    P = ((1, 1.0, 1.0), (2.0, 0.28, 0.55), (3.1, 0.10, 0.34))
    place(b, strike(1046.50, 0.20, 0.55, 0.075, P, detune=0.003), 0)
    place(b, strike(1567.98, 0.26, 0.42, 0.090, P, detune=0.004), 0.075)
    place(b, noise_burst(0.06, 0.10, 3000, 8000, 0.012), 0.075)
    return fade_tail(norm(band(b, 300, 9000), -21.0, peak_db=-5.2), 10)

if __name__ == '__main__':
    np.random.seed(20261202)
    write('sfx_tap.wav', sfx_tap())
    write('sfx_pick.wav', sfx_pick())
    write('sfx_snap.wav', sfx_snap())
    write('sfx_fail.wav', sfx_fail())
    write('sfx_win.wav', sfx_win())
    write('sfx_timeup.wav', sfx_timeup())
    write('sfx_coin.wav', sfx_coin())
