# -*- coding: utf-8 -*-
"""
分享卡制作：3 张静态图（后台「分享图片」3 个图位）+ 1 张通关动态卡设计稿
规格：5:4（微信分享卡显示比例），800×640，JPEG -> 压到 <=128KB（保守，避开分享封面 128KB 常见上限）
"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from PIL import Image, ImageDraw, ImageFont, ImageFilter
import render_tangram as RT
from poster_lib import (bg_gradient, card, text_center, text_at, text_width,
                        font, soft_shadow, save_jpg, BG_TOP, BG_BOT, CARD,
                        INK, INK2, ACCENT)

W, H = 800, 640
OUT = "cover/share"
os.makedirs(OUT, exist_ok=True)


# ---------- 工具 ----------
def dashed_poly(d, pts, color, width=4, dash=14, gap=10, closed=True):
    """按像素长度画虚线多边形"""
    n = len(pts)
    segs = [(pts[i], pts[(i + 1) % n]) for i in range(n if closed else n - 1)]
    for (x0, y0), (x1, y1) in segs:
        L = math.hypot(x1 - x0, y1 - y0)
        if L < 1e-6:
            continue
        ux, uy = (x1 - x0) / L, (y1 - y0) / L
        t = 0.0
        on = True
        while t < L:
            step = dash if on else gap
            t2 = min(L, t + step)
            if on:
                d.line([(x0 + ux * t, y0 + uy * t), (x0 + ux * t2, y0 + uy * t2)],
                       fill=color, width=width)
            t = t2
            on = not on


def fit_polys(polys, box, pad=0.06):
    """把一组世界坐标多边形等比缩放进 box，返回 (映射函数, 缩放)"""
    xs = [p[0] for poly, _, _ in polys for p in poly]
    ys = [p[1] for poly, _, _ in polys for p in poly]
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    bw, bh = box[2] - box[0], box[3] - box[1]
    sc = min(bw * (1 - pad * 2) / max(1e-6, x1 - x0),
             bh * (1 - pad * 2) / max(1e-6, y1 - y0))
    ox = (box[0] + box[2]) / 2 - (x0 + x1) / 2 * sc
    oy = (box[1] + box[3]) / 2 - (y0 + y1) / 2 * sc
    return (lambda pt: (pt[0] * sc + ox, pt[1] * sc + oy)), sc


def draw_pattern(dst, polys, box, pad=0.06, skip_id=None, missing_style=None):
    """按原始板件颜色绘制图案；skip_id 那块画成虚线空位"""
    mp, sc = fit_polys(polys, box, pad)
    # 描边宽度必须按实际像素算，不能用缩放系数（sc≈1.3 时会算出 90px 白边糊死整个图案）
    side = min(box[2] - box[0], box[3] - box[1])
    sw = max(2, int(side / 230))
    layer = Image.new("RGBA", dst.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for poly, color, pid in polys:
        pts = [mp(p) for p in poly]
        if skip_id is not None and pid == skip_id:
            continue
        d.polygon(pts, fill=color, outline=(255, 255, 255, 235), width=sw)
    dst.alpha_composite(layer)
    if skip_id is not None and missing_style:
        d2 = ImageDraw.Draw(dst)
        for poly, color, pid in polys:
            if pid != skip_id:
                continue
            pts = [mp(p) for p in poly]
            fill, line = missing_style
            d2.polygon(pts, fill=fill)
            dashed_poly(d2, pts, line, width=5, dash=16, gap=12)


def pill(img, cx, cy, txt, size=20, padx=20, pady=9, fill=(255, 250, 240, 235),
         color=INK2, radius=None):
    d = ImageDraw.Draw(img)
    f = font(size, True)
    tw = d.textlength(txt, font=f)
    bb = d.textbbox((0, 0), txt, font=f)
    th = bb[3] - bb[1]
    w, h = tw + padx * 2, th + pady * 2
    r = radius if radius else h / 2
    x0, y0 = cx - w / 2, cy - h / 2
    ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(ov).rounded_rectangle((x0, y0, x0 + w, y0 + h), radius=r,
                                        fill=fill, outline=(226, 200, 166, 200), width=2)
    img.alpha_composite(ov)
    d.text((cx - tw / 2, cy - th / 2 - bb[1]), txt, font=f, fill=color)
    return w, h


def text_cx(img, cx, cy, txt, size, color=INK, bold=True, tracking=0):
    """以 cx 为中心绘制（text_center 只能相对整图居中，多列布局必须用这个）"""
    d = ImageDraw.Draw(img)
    f = font(size, bold)
    if tracking:
        widths = [d.textlength(ch, font=f) for ch in txt]
        total = sum(widths) + tracking * (len(txt) - 1)
        x = cx - total / 2
        bb = d.textbbox((0, 0), txt, font=f)
        for ch, w in zip(txt, widths):
            d.text((x, cy - bb[1]), ch, font=f, fill=color)
            x += w + tracking
        return
    tw = d.textlength(txt, font=f)
    bb = d.textbbox((0, 0), txt, font=f)
    d.text((cx - tw / 2, cy - bb[1]), txt, font=f, fill=color)


def hairline(img, x0, x1, y, color=(198, 170, 138, 150)):
    d = ImageDraw.Draw(img)
    d.line([(x0, y), (x1, y)], fill=color, width=3)


# ============ 卡 1：邀请卡（缺一块） ============
def build_invite():
    img = bg_gradient(W, H)
    # 右：卡纸
    box = (302, 58, 782, 582)
    card(img, box, radius=30, blur=20, alpha=52)
    polys = RT.level_polys("tangram7", 1)          # 正方形
    # 缺最大那块
    big = max(polys, key=lambda t: RT.poly_area(t[0]))
    draw_pattern(img, polys, (300, 80, 780, 560), pad=0.09,
                 skip_id=big[2], missing_style=((255, 252, 245, 150), ACCENT))

    # 左：文字
    x0 = 46
    text_at(img, x0, 196, "这块", 76, INK)
    text_at(img, x0, 288, "留给你", 76, INK)
    hairline(img, x0 + 2, x0 + 118, 404)
    text_at(img, x0, 424, "103 关，等你来补", 26, INK2)
    return img


# ============ 卡 2：作品卡（通关兜底 / 无对局分享） ============
def build_work():
    img = bg_gradient(W, H)
    box = (92, 46, 708, 594)
    card(img, box, radius=30, blur=20, alpha=52)
    polys = RT.level_polys("tangram7", 1)
    draw_pattern(img, polys, (104, 54, 696, 436), pad=0.05)
    hairline(img, 400 - 84, 400 + 84, 472)
    text_center(img, 488, "一 关 四 十 秒", 24, INK2, True, tracking=3)
    text_center(img, 522, "103 关，关关不同", 46, INK, True, tracking=0)
    return img


# ============ 卡 3：题材卡（群 / 朋友圈 / 通用） ============
def build_theme():
    img = bg_gradient(W, H)
    text_center(img, 82, "四 种 题 材", 28, INK2, True, tracking=7)
    text_center(img, 126, "几何 · 字母 · 生肖 · 舞者", 40, INK, True, tracking=1)

    picks = [("tangram7", 1, "几何"), ("tangram7", 20, "字母"),
             ("tangram7", 55, "生肖"), ("tangram7", 58, "舞者")]
    tw = 180
    gap = 16
    total = tw * 4 + gap * 3
    left = (W - total) // 2
    top = 218
    for i, (sk, lid, label) in enumerate(picks):
        x = left + i * (tw + gap)
        card(img, (x, top, x + tw, top + tw), radius=22, blur=13, alpha=42,
             border=(240, 226, 203))
        polys = RT.level_polys(sk, lid)
        draw_pattern(img, polys, (x + 6, top + 6, x + tw - 6, top + tw - 6), pad=0.07)
        text_cx(img, x + tw / 2, top + tw + 22, label, 28, INK2, True, tracking=2)

    text_center(img, 486, "103 关，每关一个新造型", 44, INK, True)
    return img


# ============ 卡 4：通关动态卡（设计稿，逻辑坐标 500×400 ×1.6）============
def build_clear():
    S = 1.6
    img = bg_gradient(W, H, top=(255, 249, 237), bot=(245, 225, 192))
    d = ImageDraw.Draw(img)
    # 外框
    d.rounded_rectangle((10 * S, 10 * S, 490 * S, 390 * S), radius=16 * S,
                        outline=(198, 150, 86, 110), width=3)
    # 顶部：品牌 + 分组·关卡
    text_at(img, 44 * S, 33 * S, "方寸巧拼", 24 * S, (138, 90, 43))
    grp = "七巧板 · 第 36 关"
    tw = text_width(img, grp, 17 * S, False)
    text_at(img, 456 * S - tw, 35 * S, grp, 17 * S, (150, 105, 60))

    # 白卡 + 图案
    cbox = (40 * S, 72 * S, 460 * S, 290 * S)
    card(img, cbox, radius=22 * S, fill=(255, 255, 255, 246), blur=18 * S, alpha=52)
    polys = RT.level_polys("tangram7", 36)
    draw_pattern(img, polys, (52 * S, 84 * S, 448 * S, 278 * S), pad=0.02)

    # 关卡名 + 星
    name, stars = "字母 Q", 3
    f1 = font(int(30 * S), True)
    f2 = font(int(26 * S), False)
    st = "★" * stars
    nw = d.textlength(name, font=f1)
    sw = d.textlength(st, font=f2)
    total_w = nw + 10 * S + sw
    nx = 250 * S - total_w / 2
    bb = d.textbbox((0, 0), name, font=f1)
    d.text((nx, 322 * S - (bb[3] - bb[1]) / 2 - bb[1]), name, font=f1, fill=(107, 68, 35))
    bb2 = d.textbbox((0, 0), st, font=f2)
    d.text((nx + nw + 10 * S, 322 * S - (bb2[3] - bb2[1]) / 2 - bb2[1]), st,
           font=f2, fill=(240, 162, 46))

    # CTA
    text_center(img, 362 * S, "点 开 就 拼 这 一 关", 19 * S, (138, 90, 43), False, tracking=2)
    return img


if __name__ == "__main__":
    jobs = [
        ("方寸巧拼_分享图1_邀请卡.jpg", build_invite()),
        ("方寸巧拼_分享图2_作品卡.jpg", build_work()),
        ("方寸巧拼_分享图3_题材卡.jpg", build_theme()),
        ("方寸巧拼_通关卡_设计稿.jpg", build_clear()),
    ]
    for fn, im in jobs:
        p = os.path.join(OUT, fn)
        q, kb = save_jpg(im, p, target_kb=126)
        print(f"{fn:28s} {im.size[0]}x{im.size[1]}  q={q}  {kb:6.1f}KB")
