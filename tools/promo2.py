# -*- coding: utf-8 -*-
"""推广图 2：题材矩阵 —— 4 类题材 × 3 个代表作，展示内容厚度"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from poster_lib import *
from PIL import Image, ImageDraw, ImageFilter

W, H = 720, 1280
OUT = "cover/promo"
os.makedirs(OUT, exist_ok=True)

ROWS = [
    ("几何", "19 关", [(1, "正方形"), (6, "凹六边形"), (14, "斜方六边形")]),
    ("字母", "26 关", [(20, "A"), (27, "H"), (36, "Q")]),
    ("生肖", "12 关", [(46, "鼠"), (47, "牛"), (52, "马")]),
    ("舞者", "10 关", [(58, "回眸"), (60, "托盘"), (64, "探海")]),
]


def build():
    img = bg_gradient(W, H).convert("RGBA")
    d = ImageDraw.Draw(img)

    # 标题区
    text_center(img, 62, "103 关 · 每关一个新造型", 40, INK, bold=True)
    text_center(img, 124, "四种题材，慢慢拼", 25, INK2, bold=False, tracking=2)

    top = 192
    row_h = 250
    tile = 160          # 图案卡尺寸
    gap = 16
    left = 40           # 标签左边界
    grid_left = 168     # 图案起始 x

    for ri, (name, cnt, items) in enumerate(ROWS):
        ry = top + ri * row_h

        # 行标签：题材名 + 关数
        d.text((left, ry + 6), name, font=font(30), fill=INK)
        d.text((left, ry + 46), cnt, font=font(21, False), fill=INK2)

        # 3 个图案卡
        for ci, (lid, lname) in enumerate(items):
            x = grid_left + ci * (tile + gap)
            box = (x, ry, x + tile, ry + tile)
            card(img, box, radius=24, blur=13, alpha=40, border=(240, 226, 203))
            paste_pattern(img, "tangram7", lid, (x + 7, ry + 7, x + tile - 7, ry + tile - 7),
                          pad=0.06)

    # 底部
    text_center(img, 1214, "拖一拖，拼出你的收藏", 27, INK2, bold=True, tracking=2)
    return img


if __name__ == "__main__":
    img = build()
    q, kb = save_jpg(img, f"{OUT}/方寸巧拼_推广图2_题材.jpg")
    print(f"方寸巧拼_推广图2_题材.jpg  {img.size}  q={q}  {kb:.1f}KB")
