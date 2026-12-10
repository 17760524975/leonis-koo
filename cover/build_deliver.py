# -*- coding: utf-8 -*-
"""
方寸巧拼 · 通用素材封面（定稿）
规格：650×250 / JPG / ≤80KB / 不放图标与游戏名
素材：docs/shots/v0.117/v117_02_boot_page.png（游戏真实启动页，3D 场景）
手法：浅景深（顶部背景虚化，焦点落到桌面）+ 克制调色
输出：cover/交付/
"""
import os
from PIL import Image, ImageEnhance, ImageFilter

SRC = "docs/shots/v0.117/v117_02_boot_page.png"
OUT = "cover/交付"
W, H = 650, 250
RATIO = W / H

os.makedirs(OUT, exist_ok=True)

SPECS = [
    # 文件名, 裁切窗口(原图坐标), 景深比例, 模糊半径
    ("方寸巧拼_封面_主推_全景观深.jpg", (0, 1230, 1552, 1786), 0.34, 2.6),
    ("方寸巧拼_封面_备选_桌面特写.jpg", (520, 1320, 1420, 1790), 0.36, 3.0),
]


def crop_to_ratio(im, box):
    c = im.crop(box)
    w, h = c.size
    if w / h > RATIO:
        nw = int(h * RATIO); x0 = (w - nw) // 2
        c = c.crop((x0, 0, x0 + nw, h))
    else:
        nh = int(w / RATIO); y0 = (h - nh) // 2
        c = c.crop((0, y0, w, y0 + nh))
    return c.resize((W, H), Image.LANCZOS)


def dof(img, top_ratio, max_blur):
    """顶部背景渐变虚化，模拟浅景深"""
    h = img.height
    cut = max(1, int(h * top_ratio))
    blur = img.filter(ImageFilter.GaussianBlur(max_blur))
    mask = Image.new("L", (img.width, h), 0)
    px = mask.load()
    for y in range(cut):
        t = 1 - (y / (cut - 1))
        v = int(255 * (t ** 1.3))
        for x in range(img.width):
            px[x, y] = v
    return Image.composite(blur, img, mask)


def grade(img):
    img = ImageEnhance.Contrast(img).enhance(1.06)
    img = ImageEnhance.Color(img).enhance(1.10)
    return ImageEnhance.Brightness(img).enhance(1.01)


def save_jpg(img, path, target_kb=80):
    rgb = img.convert("RGB")
    lo, hi, best = 50, 95, None
    while lo <= hi:
        q = (lo + hi) // 2
        rgb.save(path, "JPEG", quality=q, optimize=True, progressive=True)
        kb = os.path.getsize(path) / 1024
        if kb <= target_kb:
            best = (q, kb); lo = q + 1
        else:
            hi = q - 1
    if best is None:
        rgb.save(path, "JPEG", quality=50, optimize=True, progressive=True)
        best = (50, os.path.getsize(path) / 1024)
    return best


def main():
    src = Image.open(SRC).convert("RGB")
    rows = []
    for name, box, tr, mb in SPECS:
        img = crop_to_ratio(src, box)
        img = dof(grade(img), tr, mb)
        q, kb = save_jpg(img, os.path.join(OUT, name))
        rows.append((name, q, kb))

    print("=== 定稿输出 ===")
    for name, q, kb in rows:
        p = os.path.join(OUT, name)
        im = Image.open(p)
        ok1 = im.size == (650, 250)
        ok2 = kb <= 80
        print(f"{name:36s} {im.size[0]}x{im.size[1]}  q={q}  {kb:5.1f}KB  尺寸{'OK' if ok1 else 'FAIL'} 体积{'OK' if ok2 else 'FAIL'}  格式{im.format}")


if __name__ == "__main__":
    main()
