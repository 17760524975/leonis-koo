# -*- coding: utf-8 -*-
"""v0.112 通关「Perfect!」人声换音色 —— 候选批量合成 + 客观分析
==================================================================
用户要求：「能把 perfect 的人声，换个更加欢快、更能带动人情绪的声音吗」

听感是主观的，但「欢快」在声学上有几个可量化的代理指标：
  1. 基频中位数 F0 —— 高音区天然更兴奋（童声/女声 > 成人男声）
  2. 基频起伏幅度 (max-min)/median —— 语调摆动越大，情绪越满
  3. 句末上扬度 —— 结尾 F0 高于中段 = 惊喜语气；低于 = 陈述/收束
  4. 时长 —— 必须放得进 900ms 的结算面板窗口（perfectAt = 900 - 时长）
  5. 语速 —— 稍快更活泼（edge-tts 的 rate）

这个脚本只做「生成 + 量」，不做取舍判断，选择在报告里给依据。

用法：
    python tools/audiokit/sfx_cand.py                # 全部候选
    python tools/audiokit/sfx_cand.py --only emma    # 只跑名字含 emma 的
    python tools/audiokit/sfx_cand.py --text 'Perfect!'

落盘：tools/out/cand/<key>.wav（24kHz/16bit/单声道，与正式素材同规格）
"""
import asyncio
import os
import sys

import numpy as np
import soundfile as sf

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'tools', 'out', 'cand')

# key, voice, rate, pitch, 备注（备注只用于报告，不影响合成）
CAND = [
    ('cur_ana',      'en-US-AnaNeural',     '+0%',  '+0Hz',  'v0.111 现役：童声，Cute 但偏平'),
    ('ana_up',       'en-US-AnaNeural',     '+12%', '+18Hz', '同一个童声，提速 + 提调'),
    ('emma',         'en-US-EmmaNeural',    '+10%', '+12Hz', 'Cheerful 标签，清亮'),
    ('emma_fast',    'en-US-EmmaNeural',    '+18%', '+20Hz', '同上更冲'),
    ('ava',          'en-US-AvaNeural',     '+12%', '+15Hz', 'Expressive 标签'),
    ('aria',         'en-US-AriaNeural',    '+14%', '+18Hz', 'Positive 标签'),
    ('maisie',       'en-GB-MaisieNeural',  '+8%',  '+10Hz', '真儿童声（英音），很活泼'),
    ('libby',        'en-GB-LibbyNeural',   '+8%',  '+10Hz', '真儿童声（英音）'),
    ('roger',        'en-US-RogerNeural',   '+10%', '+15Hz', 'Lively 标签，但是成年男声'),
    ('emma_max',     'en-US-EmmaNeural',    '+25%', '+25Hz', 'Emma 推到极限'),
    ('ana_fast',     'en-US-AnaNeural',     '+25%', '+20Hz', '童声推到极限（验起音能否救回来）'),
]


def arg_of(name, default):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


def synth(text, voice, rate, pitch, dst):
    import edge_tts

    async def run():
        await edge_tts.Communicate(text, voice, rate=rate, pitch=pitch).save(dst)

    asyncio.run(run())


def trim(d, sr, th=0.012, pad=0.02):
    win = max(1, int(sr * 0.01))
    env = np.convolve(np.abs(d), np.ones(win) / win, 'same')
    idx = np.where(env > th)[0]
    if not len(idx):
        return d
    a = max(0, idx[0] - int(sr * pad))
    b = min(len(d), idx[-1] + int(sr * pad))
    return d[a:b]


def f0_track(d, sr, fmin=70.0, fmax=520.0):
    """自相关基频估计（朴素但够用），返回浊音帧的 F0 序列（Hz）"""
    fl, hop = int(sr * 0.040), int(sr * 0.010)
    lo, hi = int(sr / fmax), int(sr / fmin)
    out = []
    for s in range(0, len(d) - fl, hop):
        f = d[s:s + fl]
        e = float(np.dot(f, f))
        if e < 1e-4:                       # 静音帧
            continue
        f = f - f.mean()
        ac = np.correlate(f, f, 'full')[fl - 1:]
        if ac[0] <= 0:
            continue
        ac = ac / ac[0]
        seg = ac[lo:min(hi, len(ac) - 1)]
        if not len(seg):
            continue
        k = int(np.argmax(seg))
        if seg[k] < 0.35:                  # 清音/噪声，丢弃
            continue
        out.append(sr / (lo + k))
    return np.array(out)


def analyse(d, sr):
    f0 = f0_track(d, sr)
    dur = len(d) / sr
    # 谱质心：明亮度/雀跃感的声学代理（高频多 = 听起来更亮更精神）
    spec = np.abs(np.fft.rfft(d * np.hanning(len(d))))
    frq = np.fft.rfftfreq(len(d), 1.0 / sr)
    cent = float((spec * frq).sum() / max(1e-9, spec.sum()))
    # 起音锐度：能量从 10% 到 90% 用时（越短越"冲"，喊出来的感觉）
    win = max(1, int(sr * 0.005))
    env = np.convolve(np.abs(d), np.ones(win) / win, 'same')
    mx = env.max()
    i10 = int(np.argmax(env > mx * 0.10))
    i90 = int(np.argmax(env > mx * 0.90))
    attack = (i90 - i10) / sr * 1000.0
    if not len(f0):
        return dict(dur=dur, f0=0, swing=0, rise=0, cent=cent, pk=0, attack=attack)
    med = float(np.median(f0))
    swing = (float(f0.max()) - float(f0.min())) / med if med else 0
    n = len(f0)
    head = float(np.median(f0[n // 3:n * 2 // 3])) if n >= 3 else med  # 中段（重音区）
    tail = float(np.median(f0[int(n * 0.72):])) if n >= 3 else med     # 尾段
    rise = (tail - head) / med if med else 0
    return dict(dur=dur, f0=med, swing=swing, rise=rise, cent=cent,
                pk=float(f0.max()), attack=attack)


def main():
    text = arg_of('--text', 'Perfect!')
    only = arg_of('--only', '')
    os.makedirs(OUT, exist_ok=True)
    rows = []
    for key, voice, rate, pitch, note in CAND:
        if only and only not in key:
            continue
        mp3 = os.path.join(OUT, key + '.mp3')
        wav = os.path.join(OUT, key + '.wav')
        if not os.path.exists(mp3) or '--resynth' in sys.argv:
            try:
                synth(text, voice, rate, pitch, mp3)
            except Exception as ex:        # 网络/音色不存在都记一笔，不中断其它候选
                print('  %-10s FAILED  %s' % (key, ex))
                continue
        d, sr = sf.read(mp3)
        if d.ndim > 1:
            d = d.mean(1)
        d = trim(d, sr)
        ni, no = int(sr * 0.003), int(sr * 0.045)
        if len(d) > ni + no:
            d[:ni] *= np.linspace(0, 1, ni)
            d[-no:] *= np.linspace(1, 0, no)
        d = d / max(1e-6, np.abs(d).max()) * 0.92
        sf.write(wav, d, sr, subtype='PCM_16')
        a = analyse(d, sr)
        rows.append((key, voice, rate, pitch, a, note))
        print('  %-10s F0 %4.0fHz pk %4.0f swing %4.2f cent %5.0fHz atk %4.1fms %6.3fs  %s'
              % (key, a['f0'], a['pk'], a['swing'], a['cent'], a['attack'],
                 a['dur'], note))
    if rows:
        # 欢快度粗排：高音 × 明亮度 × 起音锐度 × 起伏，时长超过 700ms 的扣分（塞不进面板窗口）
        def score(a):
            s = a['f0'] * (a['cent'] / 1000.0) * (1.0 + max(0.0, a['swing']))
            s *= 1.0 + max(0.0, (40.0 - a['attack']) / 40.0)
            if a['dur'] > 0.70:
                s *= 0.6
            return s
        print('\n按「高音 × 明亮 × 起音快 × 起伏大」粗排（听感仍以试听为准）：')
        for r in sorted(rows, key=lambda x: -score(x[4])):
            print('  %-10s %6.1f' % (r[0], score(r[4])))


if __name__ == '__main__':
    main()
