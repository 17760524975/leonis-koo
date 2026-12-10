# -*- coding: utf-8 -*-
"""推广图 3：生肖作品特写 —— 倾斜白卡纸上的生肖造型"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from poster_lib import *
import render_tangram as RT
from PIL import Image, ImageDraw, ImageFilter

W, H = 720, 1280
OUT = "cover/promo"
TARGET = 36           # 四巧板 T 字型（板件完全紧密，面积校验 0.000%）


def build():
    img = bg_gradient(W, H).convert("RGBA")

    text_center(img, 64, "四块板，三十秒一个", 40, INK, bold=True)
    text_center(img, 126, "四巧板入门 36 关，手熟了再上七巧板", 24, INK2, bold=False, tracking=1)

    # ---------- 倾斜的白色卡纸 ----------
    cw, ch_ = 604, 604
    paper = Image.new("RGBA", (cw, ch_), (0, 0, 0, 0))
    pd = ImageDraw.Draw(paper)
    pd.rounded_rectangle((0, 0, cw - 1, ch_ - 1), radius=30, fill=(255, 253, 248, 255))

    # 卡纸上的图案
    pat = RT.render("tangram4", TARGET, cw, pad=0.085,
                    bg=(0, 0, 0, 0), stroke=(255, 255, 255, 255), stroke_w=3)
    paper.alpha_composite(pat, (0, 0))

    rot = paper.rotate(-2.6, expand=True, resample=Image.BICUBIC)
    rw, rh = rot.size

    # 阴影（跟随卡纸形状）
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    alpha = rot.split()[3].filter(ImageFilter.GaussianBlur(17))
    tint = Image.new("RGBA", rot.size, (150, 104, 58, 0))
    tint.putalpha(alpha.point(lambda v: int(v * 0.34)))
    px = (W - rw) // 2
    py = 172
    sh.alpha_composite(tint, (px + 2, py + 18))
    img.alpha_composite(sh)

    img.alpha_composite(rot, (px, py))

    # ---------- 文案 ----------
    
    

    # 分隔线
    d = ImageDraw.Draw(img)
    d.line([(W / 2 - 90, 852), (W / 2 + 90, 852)], fill=(216, 192, 163), width=2)

    text_center(img, 890, "四 巧 板", 31, INK, bold=True, tracking=4)
    text_center(img, 934, "36 关 · 四块板", 23, INK2, bold=False, tracking=1)

    text_center(img, 1096, "拼顺了，还有七巧板 67 关", 24, INK2, bold=False, tracking=1)
    return img


if __name__ == "__main__":
    img = build()
    q, kb = save_jpg(img, f"{OUT}/方寸巧拼_推广图3_入门.jpg")
    print(f"方寸巧拼_推广图3_入门.jpg  {img.size}  q={q}  {kb:.1f}KB")
