# -*- coding: utf-8 -*-
"""
七巧板/四巧板关卡图案渲染器
严格复刻 core.js 的 toWorld / makeLocal / centroid 逻辑：
  local = (base - centroid(base)) * unitScale
  world = R(angle) * F(flipped) * local + (x, y)
用途：把游戏内任意关卡渲染成干净的多边形图（无 UI、透明背景、任意尺寸），
用于制作合规的推广素材（规范要求"局部放大、重新组合"，不建议直接截图）。
"""
import json
import math
from PIL import Image, ImageDraw

DATA = json.load(open("tools/tangram_data.json", encoding="utf-8"))


# ---------- 几何（与 geom.js 完全一致的算法） ----------
def centroid(poly):
    a = 0.0
    cx = 0.0
    cy = 0.0
    n = len(poly)
    for i in range(n):
        p = poly[i]
        q = poly[(i + 1) % n]
        cr = p[0] * q[1] - q[0] * p[1]
        a += cr
        cx += (p[0] + q[0]) * cr
        cy += (p[1] + q[1]) * cr
    a *= 0.5
    if abs(a) < 1e-12:
        return (0.0, 0.0)
    return (cx / (6 * a), cy / (6 * a))


def make_local(base):
    c = centroid(base)
    return [(p[0] - c[0], p[1] - c[1]) for p in base]


def to_world(local, st):
    a = math.radians(st.get("angle") or 0)
    ca, sa = math.cos(a), math.sin(a)
    fx = -1 if st.get("flipped") else 1
    out = []
    for x0, y0 in local:
        x = x0 * fx
        y = y0
        out.append((x * ca - y * sa + st["x"], x * sa + y * ca + st["y"]))
    return out


def poly_area(poly):
    a = 0.0
    n = len(poly)
    for i in range(n):
        p = poly[i]
        q = poly[(i + 1) % n]
        a += p[0] * q[1] - q[0] * p[1]
    return abs(a) * 0.5


# ---------- 取关卡 ----------
def get_level(set_key, level_id):
    s = DATA[set_key]
    for lv in s["levels"]:
        if lv["id"] == level_id:
            return s, lv
    raise KeyError(f"level {level_id} not in {set_key}")


def level_polys(set_key, level_id):
    """返回 [(poly_world, color, piece_id), ...]"""
    s, lv = get_level(set_key, level_id)
    unit = s["unitScale"]
    pieces = s["pieces"]
    locals_ = {pid: [(x * unit, y * unit) for x, y in make_local(p["base"])]
               for pid, p in pieces.items()}
    out = []
    for st in lv["solution"]:
        loc = locals_[st["id"]]
        out.append((to_world(loc, st), pieces[st["id"]]["color"], st["id"]))
    return out


def bounds(polys):
    xs = [p[0] for poly, _, _ in polys for p in poly]
    ys = [p[1] for poly, _, _ in polys for p in poly]
    return min(xs), min(ys), max(xs), max(ys)


def render(set_key, level_id, size=800, pad=0.06, bg=None, stroke="#FFFFFF",
           stroke_w=0, shadow=False):
    """渲染单关图案，等比居中，返回 RGBA Image"""
    polys = level_polys(set_key, level_id)
    x0, y0, x1, y1 = bounds(polys)
    w, h = x1 - x0, y1 - y0
    scale = (size * (1 - pad * 2)) / max(w, h)
    ox = (size - w * scale) / 2 - x0 * scale
    oy = (size - h * scale) / 2 - y0 * scale

    img = Image.new("RGBA", (size, size), bg or (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if shadow:
        sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        ds = ImageDraw.Draw(sh)
        for poly, color, _ in polys:
            pts = [(x * scale + ox + 4, y * scale + oy + 6) for x, y in poly]
            ds.polygon(pts, fill=(120, 80, 40, 70))
        from PIL import ImageFilter
        sh = sh.filter(ImageFilter.GaussianBlur(7))
        img.alpha_composite(sh)
        d = ImageDraw.Draw(img)

    for poly, color, _ in polys:
        pts = [(x * scale + ox, y * scale + oy) for x, y in poly]
        d.polygon(pts, fill=color, outline=stroke if stroke_w else None,
                  width=stroke_w if stroke_w else 1)
    return img


def check_cover(set_key, level_id):
    """验证：7 块面积和 == 轮廓面积（误差 <0.5%），说明形状换算正确"""
    s, lv = get_level(set_key, level_id)
    polys = level_polys(set_key, level_id)
    total = sum(poly_area(p) for p, _, _ in polys)
    out_area = poly_area([tuple(p) for p in lv["outline"]])
    diff = abs(total - out_area) / out_area * 100
    return total, out_area, diff


if __name__ == "__main__":
    print("=== 形状精度自检（板件面积和 vs 轮廓面积）===")
    for sk, ids in [("tangram7", [1, 20, 46, 58]), ("tangram4", [1, 36])]:
        for lid in ids:
            t, o, d = check_cover(sk, lid)
            s, lv = get_level(sk, lid)
            flag = "OK" if d < 0.5 else "!! MISMATCH"
            print(f"  {sk} #{lid:<3} {lv['name']:<8} 板件和={t:10.2f} 轮廓={o:10.2f} 差={d:6.3f}%  {flag}")

    # 渲染验证图
    im = render("tangram7", 1, 600, bg=(255, 255, 255, 255))
    im.save("tools/_verify_lv1.png")
    im2 = render("tangram7", 20, 600, bg=(255, 255, 255, 255))
    im2.save("tools/_verify_lv20.png")
    print("\n渲染验证图已保存 tools/_verify_lv1.png / _verify_lv20.png")
