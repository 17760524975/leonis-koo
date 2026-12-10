# -*- coding: utf-8 -*-
"""
微信后台「话题」背景图
规格：展示尺寸宽高比最大 4:3 -> 出图 1200x900（正好 4:3，是上限，不会再被裁）
内容：作品陈列（玩家晒通关作品 = 话题的内容形态）
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from PIL import Image, ImageDraw, ImageFilter
import render_tangram as RT
from poster_lib import (bg_gradient, card, text_center, text_at, text_width,
                        font, save_jpg, INK, INK2, ACCENT, CARD)
from share_cards import draw_pattern, text_cx, hairline

W, H = 1200, 900
OUT = "cover/topic"
os.makedirs(OUT, exist_ok=True)


def make_tile(size, setkey, lid, angle=0.0, pad_ratio=0.15):
    """生成一张「作品卡」：白卡 + 图案 + 软阴影，可轻微旋转（像钉在墙上）"""
    P = int(size * pad_ratio)
    S = size + P * 2
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    box = (P, P, P + size, P + size)
    card(layer, box, radius=int(size * 0.085),
         fill=(255, 255, 255, 253),
         blur=max(8, int(size * 0.065)), alpha=58)
    polys = RT.level_polys(setkey, lid)
    inset = size * 0.055
    draw_pattern(layer, polys,
                 (P + inset, P + inset, P + size - inset, P + size - inset),
                 pad=0.05)
    if angle:
        layer = layer.rotate(angle, resample=Image.BICUBIC, expand=False)
    return layer, S


def paste_tile(img, size, cx, cy, setkey, lid, angle=0.0):
    layer, S = make_tile(size, setkey, lid, angle)
    img.alpha_composite(layer, (int(cx - S / 2), int(cy - S / 2)))


def brand_line(img, y, left_txt, right_txt, lsize=34, rsize=21):
    text_at(img, 78, y, left_txt, lsize, (138, 92, 46))
    tw = text_width(img, right_txt, rsize, False)
    text_at(img, W - 78 - tw, y + 10, right_txt, rsize, (178, 133, 92), bold=False)


# ============ A 版：等距作品墙（3 列 × 2 行） ============
def build_grid():
    img = bg_gradient(W, H)
    brand_line(img, 46, "方寸巧拼", "七巧板 · 四巧板 · 103 关")

    tile, gx, gy = 300, 42, 38
    total = tile * 3 + gx * 2
    left = (W - total) // 2 + tile // 2
    top = 150 + tile // 2

    picks = [
        (("tangram7", 1), -2.6), (("tangram7", 6), 1.8), (("tangram7", 20), -1.6),
        (("tangram7", 27), 2.2), (("tangram7", 14), -2.0), (("tangram7", 36), 1.5),
    ]
    for i, ((sk, lid), ang) in enumerate(picks):
        cx = left + (i % 3) * (tile + gx)
        cy = top + (i // 3) * (tile + gy)
        paste_tile(img, tile, cx, cy, sk, lid, ang)

    text_center(img, 828, "一 关 一 幅 作 品", 34, (150, 102, 54), True, tracking=6)
    return img


# ============ B 版：大图 + 四小图 ============
def build_hero():
    img = bg_gradient(W, H)
    brand_line(img, 46, "方寸巧拼", "七巧板 · 四巧板 · 103 关")

    # 中央大图
    paste_tile(img, 430, W / 2, 452, "tangram7", 1, -1.4)
    # 四角小图
    small = 208
    paste_tile(img, small, 190, 276, "tangram7", 6, -3.4)
    paste_tile(img, small, 1010, 276, "tangram7", 20, 3.0)
    paste_tile(img, small, 190, 636, "tangram7", 27, 2.6)
    paste_tile(img, small, 1010, 636, "tangram7", 36, -2.8)

    text_center(img, 812, "一 关 一 幅 作 品", 34, (150, 102, 54), True, tracking=6)
    return img


if __name__ == "__main__":
    for fn, im in [("方寸巧拼_话题背景_备选_作品墙.jpg", build_grid()),
                   ("方寸巧拼_话题背景_主推_大图.jpg", build_hero())]:
        p = os.path.join(OUT, fn)
        q, kb = save_jpg(im, p, target_kb=200)
        print(f"{fn:16s} {im.size[0]}x{im.size[1]}  ratio={im.size[0]/im.size[1]:.3f}  q={q}  {kb:6.1f}KB")
