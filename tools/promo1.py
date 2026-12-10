# -*- coding: utf-8 -*-
"""推广图 1：玩法演示 —— 7 块散板 → 拼成一个造型"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from poster_lib import *
from render_tangram import make_local, to_world, DATA
from PIL import Image, ImageDraw, ImageFilter

W, H = 720, 1280
OUT = "cover/promo"
TARGET = 1           # 正方形（七块紧密拼合，视觉最饱满）

# 散落摆位（相对散落区中心）：(x, y, angle)  —— 角度取 45° 步进，与游戏一致
SCATTER = {
    "T1": (-160, -100, 0),
    "P":  (70, -130, 0),
    "T2": (190, -40, 180),
    "T3": (-170, 50, 0),
    "S":  (-10, 70, 45),
    "T4": (120, 40, 0),
    "T5": (250, 90, 0),
}


def piece_polys(set_key, level_id, ids_pos=None, scale=1.0, origin=(0, 0)):
    """按指定位置渲染板件；ids_pos=None 时按 solution 原位"""
    s = DATA[set_key]
    unit = s["unitScale"] * scale
    pieces = s["pieces"]
    lv = next(l for l in s["levels"] if l["id"] == level_id)

    if ids_pos is None:
        sol = lv["solution"]
    else:
        sol = []
        for pid, (px, py, ang) in ids_pos.items():
            sol.append({"id": pid, "x": origin[0] + px, "y": origin[1] + py,
                        "angle": ang, "flipped": False})

    out = []
    for st in sol:
        base = pieces[st["id"]]["base"]
        loc = [(x * unit, y * unit) for x, y in make_local(base)]
        poly = to_world(loc, st)
        out.append((poly, pieces[st["id"]]["color"]))
    return out


def draw_polys(img, polys, scale, ox, oy, stroke_w=3):
    d = ImageDraw.Draw(img)
    for poly, color in polys:
        pts = [(x * scale + ox, y * scale + oy) for x, y in poly]
        d.polygon(pts, fill=color, outline=(255, 255, 255, 255), width=stroke_w)


def bbox_of(polys):
    xs = [p[0] for poly, _ in polys for p in poly]
    ys = [p[1] for poly, _ in polys for p in poly]
    return min(xs), min(ys), max(xs), max(ys)


def build():
    img = bg_gradient(W, H).convert("RGBA")
    d = ImageDraw.Draw(img)

    text_center(img, 64, "七块板，拼出一个造型", 40, INK, bold=True)
    text_center(img, 128, "拖过去，转一转，自己就贴合", 25, INK2, bold=False, tracking=1)

    # ---------- 上：拼好的图案 ----------
    polys = piece_polys("tangram7", TARGET)
    x0, y0, x1, y1 = bbox_of(polys)
    area_w, area_h = 506, 506
    sc = min(area_w / (x1 - x0), area_h / (y1 - y0))
    ox = (W - (x1 - x0) * sc) / 2 - x0 * sc
    oy = 178 + (area_h - (y1 - y0) * sc) / 2 - y0 * sc

    # 阴影
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ds = ImageDraw.Draw(sh)
    for poly, _ in polys:
        pts = [(x * sc + ox + 3, y * sc + oy + 12) for x, y in poly]
        ds.polygon(pts, fill=(150, 105, 60, 46))
    sh = sh.filter(ImageFilter.GaussianBlur(11))
    img.alpha_composite(sh)

    draw_polys(img, polys, sc, ox, oy, stroke_w=3)

    # ---------- 中：分隔与箭头 ----------
    ay = 722
    # 向下的双线箭头
    d.line([(W / 2, ay - 18), (W / 2, ay + 18)], fill=(206, 176, 140), width=4)
    d.polygon([(W / 2 - 13, ay + 12), (W / 2 + 13, ay + 12), (W / 2, ay + 32)],
              fill=(206, 176, 140))

    # ---------- 下：散落的七块板 ----------
    spolys = piece_polys("tangram7", TARGET, ids_pos=SCATTER, scale=0.62, origin=(0, 0))
    sx0, sy0, sx1, sy1 = bbox_of(spolys)
    sc2 = min(660 / (sx1 - sx0), 404 / (sy1 - sy0))
    ox2 = (W - (sx1 - sx0) * sc2) / 2 - sx0 * sc2
    oy2 = 776 + (404 - (sy1 - sy0) * sc2) / 2 - sy0 * sc2

    sh2 = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ds2 = ImageDraw.Draw(sh2)
    for poly, _ in spolys:
        pts = [(x * sc2 + ox2 + 2, y * sc2 + oy2 + 8) for x, y in poly]
        ds2.polygon(pts, fill=(150, 105, 60, 40))
    sh2 = sh2.filter(ImageFilter.GaussianBlur(9))
    img.alpha_composite(sh2)

    draw_polys(img, spolys, sc2, ox2, oy2, stroke_w=3)

    # ---------- 底部 ----------
    text_center(img, 1218, "103 关，慢慢拼", 26, INK2, bold=True, tracking=3)
    return img


if __name__ == "__main__":
    img = build()
    q, kb = save_jpg(img, f"{OUT}/方寸巧拼_推广图1_玩法.jpg")
    print(f"方寸巧拼_推广图1_玩法.jpg  {img.size}  q={q}  {kb:.1f}KB")
