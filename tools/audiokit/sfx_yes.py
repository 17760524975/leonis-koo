# -*- coding: utf-8 -*-
"""v0.97 通关「Yes!」人声（sfx_yes.wav）
======================================
用户要求：「拼图成功了以后，先用动画在画布上打一个红勾勾，配上 yes 的音效，再弹窗。」

为什么不像其它音效那样在 game.js 里实时合成：那套 synth 只有正弦/三角波 + 包络，
拼得出木琴、拼不出人声。这一颗走**预渲染素材**（和 sfx_win / sfx_coin 同一条通路：
C.AUDIO.files 里登记 → loadBuffers 预解码 → playSfx 里 file-first）。

音源：微软 Edge 神经语音（edge-tts，免费、无需密钥），en-US-AnaNeural —— 童声，
一个小孩说「Yes!」比成人播音腔更适合这个画风。合成出来的 mp3 前后有 1s 静音，
脚本负责裁掉、淡入淡出、归一化，输出 24kHz / 16bit / 单声道 wav（21KB）。

用法：
    python tools/audiokit/sfx_yes.py            # 联网重新合成
    python tools/audiokit/sfx_yes.py --keep     # 保留中间 mp3 便于试听

依赖：pip install edge-tts soundfile --index-url https://pypi.org/simple
落盘：assets 不进 sync.js 的管辖范围，三端要各自拷一份（脚本末尾直接做掉）。
"""
import asyncio
import os
import shutil
import sys

import numpy as np
import soundfile as sf

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
TMP = os.path.join(ROOT, 'tools', 'out')


def arg_of(name, default):
    """取 --name value（v0.111 加：同一个脚本既能合成 Yes! 也能合成 Perfect!）"""
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


TEXT = arg_of('--text', 'Yes!')
OUT_NAME = arg_of('--out', 'sfx_yes.wav')
# v0.112：音色/语速/音调可指定。Ana 是「Cartoon, Cute」的轻软童声，起音 80ms 拖，
# 换成 Emma（Cheerful）起音 7.8ms 才喊得出情绪 —— 详见 docs/v0.112。
VOICE = arg_of('--voice', 'en-US-AnaNeural')
RATE = arg_of('--rate', '+0%')
PITCH = arg_of('--pitch', '+0Hz')
TARGETS = [
    os.path.join(ROOT, 'preview', 'assets', 'audio', OUT_NAME),
    os.path.join(ROOT, 'miniprogram', 'assets', 'audio', OUT_NAME),
]


def synth_mp3(dst):
    import edge_tts

    async def run():
        await edge_tts.Communicate(TEXT, VOICE, rate=RATE, pitch=PITCH).save(dst)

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


def main():
    os.makedirs(TMP, exist_ok=True)
    # 中间 mp3 按「输出名 + 音色 + 语速 + 音调」分文件：只按输出名分的话，
    # 换了 --voice 仍会复用上次的 mp3，文件时间和内容对不上，很难查。
    tag = '%s_%s_%s' % (VOICE, RATE, PITCH)
    tag = ''.join(ch if ch.isalnum() else '_' for ch in tag)
    mp3 = os.path.join(TMP, OUT_NAME.replace('.wav', '') + '_' + tag + '_src.mp3')
    if not os.path.exists(mp3) or '--resynth' in sys.argv:
        synth_mp3(mp3)
    d, sr = sf.read(mp3)
    if d.ndim > 1:
        d = d.mean(1)
    d = trim(d, sr)
    # 3ms 淡入（防爆音）+ 45ms 淡出（尾巴收干净，不要突然截断）
    ni, no = int(sr * 0.003), int(sr * 0.045)
    d[:ni] *= np.linspace(0, 1, ni)
    d[-no:] *= np.linspace(1, 0, no)
    d = d / max(1e-6, np.abs(d).max()) * 0.92
    for p in TARGETS:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        sf.write(p, d, sr, subtype='PCM_16')
        print('  %-58s %5.1f KB  %.3fs' % (os.path.relpath(p, ROOT),
                                           os.path.getsize(p) / 1024, len(d) / sr))
    if '--keep' not in sys.argv:
        try:
            os.remove(mp3)
        except OSError:
            pass


if __name__ == '__main__':
    main()
