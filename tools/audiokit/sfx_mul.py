# -*- coding: utf-8 -*-
"""v0.99 通关结算「10 倍奖励」的钱声（sfx_mul.wav）
====================================================
用户要求：「10倍奖励看完视频以后要加一个金币翻倍得到的音效和金币增加的动画。」

音色设计（和 sfx_coin 同族，但必须一听就知道「变多了」）：

    C6 ──► E6 ──► G6 ──► C7      木琴三连音 + 高八度收尾，纯上行
    1046   1318   1568   2093     每根间隔 65ms，像一串金币连环落下
                 └ 叠一层 3.2~9kHz 的短噪声（0.09s，很轻）当"金币相碰"的光泽

与 sfx_coin 的分工：
  · sfx_coin 是「进账」—— 0.34s，C6→G6 纯五度，跟在 sfx_win 后面 260ms；
  · sfx_mul  是「翻倍」—— 0.62s，多走两个音、最后落在 C7，
    听感是"还没完，还在涨"。两者叠在同一个结算页，但不能听起来是同一颗。

用法：
    python tools/audiokit/sfx_mul.py
落盘：assets 不在 sync.js 管辖内，脚本自己写 preview 与 miniprogram 两份。
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import sfx_synth as S  # noqa: E402  （复用 strike / noise_burst / norm / write）

OUT_NAME = 'sfx_mul.wav'


def sfx_mul():
    b = np.zeros(int(0.62 * S.SR))
    P = ((1, 1.0, 1.0), (2.0, 0.28, 0.55), (3.1, 0.10, 0.34))
    # 上行四音：前三个是"一二三"，最后一个高八度是"翻上去了"
    S.place(b, S.strike(1046.50, 0.22, 0.50, 0.080, P, detune=0.003), 0.000)
    S.place(b, S.strike(1318.51, 0.22, 0.46, 0.080, P, detune=0.004), 0.065)
    S.place(b, S.strike(1567.98, 0.30, 0.44, 0.095, P, detune=0.004), 0.130)
    S.place(b, S.strike(2093.00, 0.34, 0.28, 0.110, P, detune=0.005), 0.205)
    # 金币相碰的"哗"：只给 0.09s、很轻，是光泽不是噪声
    S.place(b, S.noise_burst(0.09, 0.085, 3200, 9000, 0.014), 0.130)
    return S.fade_tail(S.norm(S.band(b, 300, 10000), -20.0, peak_db=-4.5), 14)


if __name__ == '__main__':
    np.random.seed(20261203)
    S.write(OUT_NAME, sfx_mul())
    for p in (os.path.join(S.OUT, OUT_NAME), os.path.join(S.OUT_MP, OUT_NAME)):
        print('  →', os.path.relpath(p, S.ROOT), os.path.getsize(p), 'bytes')
