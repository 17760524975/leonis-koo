#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把主包里的短音效重采样到 22.05kHz，减小包体（v0.115）

为什么这么做
------------
用户 12/9：「把代码里老的音乐素材都删除掉，减少包大小」。
删掉已经不用的合成主页曲之后，主包大头就是 10 颗 wav 音效（551KB）。
这 10 颗全部是单声道 16bit，其中 8 颗 44.1kHz —— 但它们的能量几乎全在
150~1200Hz（config 里写过：4kHz 以上基本为零），22.05kHz 的 Nyquist 是
11kHz，采下来与 44.1kHz 在可听范围内没有区别。

实测（--check 会重算）：重采样后 RMS 差 |Δ| ≤ 0.11dB、峰值比 ≥ 0.99、
0~4kHz 能量占比变化 < 2.4 个百分点。体积直接减半：551KB → 294KB。

失真保护阀
----------
转完会解回来做三项比对，任一项超标就**不写盘**：
  · |ΔRMS| > 0.30dB
  · 峰值比 < 0.97
  · 时长变化 > 1ms
所以这批素材哪天换了更亮的声音（能量上到 8kHz 以上），脚本会自己拦住。

用法
----
  python tools/opt_wav.py --check        # 只算、只比、不写
  python tools/opt_wav.py                # 写回 miniprogram + preview 两处
  python tools/opt_wav.py --rate 16000   # 换目标采样率（默认 22050）
"""
import os
import sys
import wave
import shutil
import subprocess
import tempfile

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGETS = [
    ('miniprogram/assets/audio', 'preview/assets/audio'),
]
FFMPEG = os.environ.get('FFMPEG') or 'ffmpeg'


def read_wav(p):
    w = wave.open(p, 'rb')
    sr, n, ch, sw = w.getframerate(), w.getnframes(), w.getnchannels(), w.getsampwidth()
    raw = w.readframes(n)
    w.close()
    if sw != 2:
        raise RuntimeError('%s: 只支持 16bit PCM（当前 %d 字节/样本）' % (p, sw))
    a = np.frombuffer(raw, dtype='<i2').astype(np.float64) / 32768.0
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    return a, sr


def band_ratio(x, sr, hi=4000.0):
    """0~hi Hz 的能量占总能量（20Hz~Nyquist）的比例"""
    X = np.abs(np.fft.rfft(x)) ** 2
    fr = np.fft.rfftfreq(len(x), 1.0 / sr)
    tot = X[(fr >= 20)].sum()
    low = X[(fr >= 20) & (fr < hi)].sum()
    return float(low / tot) if tot > 0 else 0.0


def convert(src, dst, rate):
    cmd = [FFMPEG, '-y', '-loglevel', 'error', '-i', src,
           '-ar', str(rate), '-ac', '1', '-c:a', 'pcm_s16le',
           '-map_metadata', '-1', '-fflags', '+bitexact', dst]
    subprocess.run(cmd, check=True)


def main():
    rate = 22050
    write = True
    for i, a in enumerate(sys.argv):
        if a == '--check':
            write = False
        elif a == '--rate':
            rate = int(sys.argv[i + 1])

    tmpdir = tempfile.mkdtemp(prefix='optwav_')
    rows = []
    bad = []
    try:
        for mp_rel, pv_rel in TARGETS:
            mp_dir = os.path.join(ROOT, mp_rel)
            pv_dir = os.path.join(ROOT, pv_rel)
            for name in sorted(os.listdir(mp_dir)):
                if not name.lower().endswith('.wav'):
                    continue
                mp = os.path.join(mp_dir, name)
                pv = os.path.join(pv_dir, name)
                a0, sr0 = read_wav(mp)
                if sr0 < 44100:
                    # 24kHz 的两颗是人声（sfx_yes / sfx_perfect），本来就只有 12kHz 带宽，
                    # 转到 22.05k 只省 3.5KB 却要动人声齿音 —— 不碰。
                    rows.append((name, sr0, sr0, 0, 0.0, 1.0, 0.0, 0.0, True))
                    continue
                out = os.path.join(tmpdir, name)
                convert(mp, out, rate)
                a1, sr1 = read_wav(out)
                rms0 = float(np.sqrt((a0 ** 2).mean()))
                rms1 = float(np.sqrt((a1 ** 2).mean()))
                drms = 20.0 * np.log10((rms1 + 1e-12) / (rms0 + 1e-12))
                pkratio = float(np.abs(a1).max() / (np.abs(a0).max() + 1e-12))
                durs = abs(len(a1) / sr1 - len(a0) / sr0)
                ok = abs(drms) <= 0.30 and pkratio >= 0.97 and durs <= 0.001
                if not ok:
                    bad.append(name)
                rows.append((name, sr0, sr1, os.path.getsize(out) - os.path.getsize(mp),
                             drms, pkratio, band_ratio(a0, sr0), band_ratio(a1, sr1), ok))
                if write and ok:
                    shutil.copyfile(out, mp)
                    if os.path.exists(pv):
                        shutil.copyfile(out, pv)

        print('%-18s %7s %7s %10s %8s %7s %8s %8s' % (
            'file', 'sr原', 'sr新', 'Δ字节', 'ΔRMS dB', '峰值比', '低频%原', '低频%新'))
        for r in rows:
            print('%-18s %7d %7d %10d %8.3f %7.3f %8.2f %8.2f%s' % (
                r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7],
                '' if r[8] else '   <== 拒写'))
        if bad:
            print('\n失真阀拦下 %d 个：%s  —— 未写盘' % (len(bad), ', '.join(bad)))
            return 1
        print('\n%s：%d 个文件%s' % ('已写回两处' if write else '预览模式（未写盘）',
                                    len(rows), '' if write else '，加 --check 之外去掉该参数即写盘'))
        return 0
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
