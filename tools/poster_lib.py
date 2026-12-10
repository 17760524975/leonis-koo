# -*- coding: utf-8 -*-
"""
推广图共用绘图库：背景、卡纸、圆角卡、文字、图案贴图
"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from PIL import Image, ImageDraw, ImageFont, ImageFilter
from render_tangram import render

FONT_BD = "C:/Windows/Fonts/msyhbd.ttc"
FONT_RG = "C:/Windows/Fonts/msyh.ttc"

# 取自游戏内配色
BG_TOP = (253, 246, 233)
BG_BOT = (251, 239, 219)
CARD = (255, 253, 248)
INK = (122, 75, 34)
INK2 = (176, 128, 85)
ACCENT = (226, 154, 63)


def font(size, bold=True):
    return ImageFont.truetype(FONT_BD if bold else FONT_RG, size)


def bg_gradient(w, h, top=BG_TOP, bot=BG_BOT):
    """纵向暖米渐变，模拟纸面受光"""
    img = Image.new("RGB", (w, h), top)
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / (h - 1)
        # 轻微非线性：上部更亮
        t = t ** 0.85
        c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3))
        d.line([(0, y), (w, y)], fill=c)
    return img.convert("RGBA")


def soft_shadow(img, box, radius, blur=18, alpha=48, offset=(0, 8), color=(150, 105, 60)):
    """在指定区域下方投柔和阴影"""
    x0, y0, x1, y1 = box
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(sh)
    d.rounded_rectangle((x0 + offset[0], y0 + offset[1], x1 + offset[0], y1 + offset[1]),
                        radius=radius, fill=color + (alpha,))
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    img.alpha_composite(sh)


def card(img, box, radius=26, fill=CARD, border=None, shadow=True, blur=18, alpha=46):
    if shadow:
        soft_shadow(img, box, radius, blur=blur, alpha=alpha)
    ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    d.rounded_rectangle(box, radius=radius, fill=fill,
                        outline=border, width=2 if border else 0)
    img.alpha_composite(ov)


def text_center(img, cy, txt, size, color=INK, bold=True, shadow=False, tracking=0):
    """水平居中绘制一行文字，返回实际高度"""
    d = ImageDraw.Draw(img)
    f = font(size, bold)
    if tracking:
        # 逐字绘制，支持字距
        widths = [d.textlength(ch, font=f) for ch in txt]
        total = sum(widths) + tracking * (len(txt) - 1)
        x = (img.width - total) / 2
        for ch, w in zip(txt, widths):
            d.text((x, cy), ch, font=f, fill=color)
            x += w + tracking
        bb = d.textbbox((0, 0), txt, font=f)
        return bb[3] - bb[1]
    bb = d.textbbox((0, 0), txt, font=f)
    w = bb[2] - bb[0]
    h = bb[3] - bb[1]
    if shadow:
        sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
        ImageDraw.Draw(sh).text(((img.width - w) / 2 + 2, cy + 3), txt, font=f,
                                fill=(140, 95, 55, 90))
        sh = sh.filter(ImageFilter.GaussianBlur(4))
        img.alpha_composite(sh)
        d = ImageDraw.Draw(img)
    d.text(((img.width - w) / 2, cy), txt, font=f, fill=color)
    return h


def text_at(img, x, y, txt, size, color=INK, bold=True, anchor_left=True):
    d = ImageDraw.Draw(img)
    f = font(size, bold)
    d.text((x, y), txt, font=f, fill=color)


def text_width(img, txt, size, bold=True):
    d = ImageDraw.Draw(img)
    return d.textlength(txt, font=font(size, bold))


def paste_pattern(img, set_key, level_id, box, pad=0.10, outline_color=None):
    """把渲染好的关卡图案贴到 box（等比 contain 居中）"""
    bw = box[2] - box[0]
    bh = box[3] - box[1]
    side = min(bw, bh)
    pat = render(set_key, level_id, side, pad=pad,
                 bg=(0, 0, 0, 0), stroke=(255, 255, 255, 255), stroke_w=max(2, side // 230))
    x = box[0] + (bw - side) // 2
    y = box[1] + (bh - side) // 2
    img.alpha_composite(pat, (x, y))
    return pat


def paste_img(img, src, box, fit="contain"):
    """任意 RGBA 图等比贴入 box"""
    bw = box[2] - box[0]
    bh = box[3] - box[1]
    w, h = src.size
    r = min(bw / w, bh / h) if fit == "contain" else max(bw / w, bh / h)
    nw, nh = max(1, int(w * r)), max(1, int(h * r))
    s = src.resize((nw, nh), Image.LANCZOS)
    img.alpha_composite(s, (box[0] + (bw - nw) // 2, box[1] + (bh - nh) // 2))
    return s


def save_jpg(img, path, target_kb=195):
    rgb = img.convert("RGB")
    lo, hi, best = 55, 98, None
    while lo <= hi:
        q = (lo + hi) // 2
        rgb.save(path, "JPEG", quality=q, optimize=True, subsampling=0, progressive=False)
        kb = os.path.getsize(path) / 1024
        if kb <= target_kb:
            best = (q, kb)
            lo = q + 1
        else:
            hi = q - 1
    if best is None:
        rgb.save(path, "JPEG", quality=55, optimize=True, subsampling=0)
        return (55, os.path.getsize(path) / 1024)
    # 关键：退出循环时文件停在"最后一次尝试"的质量上，那一次可能是失败的。
    # 必须用记录下来的最优质量重新落盘。
    rgb.save(path, "JPEG", quality=best[0], optimize=True, subsampling=0)
    return (best[0], os.path.getsize(path) / 1024)
