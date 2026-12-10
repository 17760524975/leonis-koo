#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""PNG 调色板量化（主包瘦身专用，不改分辨率、不改版式）。

为什么需要它
-----------
主包硬上限 4MB，v0.114 主页曲（用户点名要进主包）吃掉 565KB 后主包 3.77MB，
离硬限只剩 230KB —— 再加任何素材都会传不上去。最大的单文件是
assets/img/logo.png（1000×589 RGBA，653KB）：它是大面积柔和渐变 + 奶油描边 +
极淡投影，RGBA 真彩色存下来一个像素要 1.14 字节。

能不能只降分辨率？不能随便降 —— 加载页 logo 的宽度是 BOOT_ART.logo.w=1000
**图像像素**（js/config.js 里写死，并注明「运行期只会缩小，不会放大」），
竖屏 1080×2400 机型上 cover 后 kx≈0.88，实际画 882 设备像素；1440×3200 机型
会到 1176 像素，本来就在放大。降采样立刻糊。

所以走调色板：256 色 + Floyd–Steinberg 抖动，分辨率原样保留，实测
653KB → 63KB（-90%），2 倍放大肉眼无色带，alpha 从 256 级降到 60 级
（仅 2.3% 像素是半透明，边缘依旧柔）。

用法
----
  python tools/opt_png.py <a.png> [b.png ...] [--colors 256] [--min-kb 40] [--dry]

  --colors   调色板色数，默认 256
  --min-kb   小于这个体积的文件跳过（默认 40KB，小图标量化收益不值当）
  --dry      只报告，不写盘

安全阀
------
量化后算 RGB 最大/平均误差 + 「误差 > 24 的像素占比」，超过 --max-bad（默认 1.5%）
就判定「会看出色带」，不写盘并说明原因。这样换别的图进来也不会悄悄劣化。
"""
import os
import sys
from PIL import Image

LIMIT_BAD = 1.5      # 误差 > 24 的像素占比上限（%）
ERR_BIG = 24         # 「看得出」的单通道误差阈值（0..255）


def rgb_error(a, b):
    """逐像素比较 RGB（只在两边都不透明的像素上比，alpha 由 quantize 自己保）。"""
    w, h = a.size
    pa, pb = a.load(), b.load()
    step = 2 if w * h > 400000 else 1
    mx = tot = n = big = 0
    for y in range(0, h, step):
        for x in range(0, w, step):
            r1, g1, b1, a1 = pa[x, y]
            r2, g2, b2, a2 = pb[x, y]
            if a1 > 250 and a2 > 250:
                d = max(abs(r1 - r2), abs(g1 - g2), abs(b1 - b2))
                tot += d
                n += 1
                if d > ERR_BIG:
                    big += 1
                if d > mx:
                    mx = d
    if not n:
        return mx, 0.0, 0.0
    return mx, tot / float(n), 100.0 * big / n


def quantize(path, colors, dry):
    src_kb = os.path.getsize(path) / 1024.0
    im = Image.open(path).convert('RGBA')
    q = im.quantize(colors=colors, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
    tmp = path + '.opt.tmp'
    q.save(tmp, format='PNG', optimize=True)
    new_kb = os.path.getsize(tmp) / 1024.0
    back = Image.open(tmp).convert('RGBA')
    mx, mean, bad = rgb_error(im, back)

    if new_kb >= src_kb:
        os.remove(tmp)
        return 'skip  %-34s %6.0fKB → %6.0fKB（量化后没变小，保留原图）' % (os.path.basename(path), src_kb, new_kb)
    if bad > LIMIT_BAD:
        os.remove(tmp)
        return 'REJECT %-33s %6.0fKB → %6.0fKB，误差>24 的像素 %.2f%% > %.1f%%，会看出色带' % (
            os.path.basename(path), src_kb, new_kb, bad, LIMIT_BAD)

    tok = '  dry  ' if dry else 'ok    '
    if not dry:
        os.replace(tmp, path)
    else:
        os.remove(tmp)
    return '%s %-34s %6.0fKB → %6.0fKB（-%2.0f%%）  误差 max %d / mean %.1f / 超标 %.2f%%' % (
        tok, os.path.basename(path), src_kb, new_kb, 100 * (1 - new_kb / src_kb), mx, mean, bad)


def main():
    argv = sys.argv[1:]
    colors, min_kb, dry = 256, 40.0, False
    files = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--dry':
            dry = True
        elif a == '--colors':
            colors = int(argv[i + 1]); i += 1
        elif a == '--min-kb':
            min_kb = float(argv[i + 1]); i += 1
        else:
            files.append(a)
        i += 1
    if not files:
        print(__doc__)
        return 2

    for f in files:
        if not os.path.exists(f):
            print('MISS  ' + f)
            continue
        if os.path.getsize(f) / 1024.0 < min_kb:
            print('skip  %-34s %.0fKB < %.0fKB 门槛' % (os.path.basename(f), os.path.getsize(f) / 1024.0, min_kb))
            continue
        print(quantize(f, colors, dry))
    return 0


if __name__ == '__main__':
    sys.exit(main())
