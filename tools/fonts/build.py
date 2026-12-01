# -*- coding: utf-8 -*-
"""v0.76 展示字体子集构建

站酷快乐体（ZCOOL KuaiLe，SIL OFL 1.1）整包 3.2MB，直接进主包会挤爆体积，
所以只保留「代码里真正会画出来的字」：
  1. 扫 js/*.js，去掉注释（注释里的中文占绝大多数，但一个字都不会上屏）
  2. 只取字符串字面量里的字符 —— UI 文案、按钮名、单位、标点全在这里
  3. 额外补 ASCII 可打印区、常用中文标点、数字全角
产物：assets/fonts/qiao-display.ttf

用法： python tools/fonts/build.py [源 ttf]
源文件缺省用 tools/fonts/src/zcool-kuaile.ttf。
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC_DEFAULT = os.path.join(ROOT, 'tools', 'fonts', 'src', 'zcool-kuaile.ttf')
OUT = os.path.join(ROOT, 'assets', 'fonts', 'qiao-display.ttf')

EXTRA = (
    ' !"#$%&\'()*+,-./0123456789:;<=>?@'
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`'
    'abcdefghijklmnopqrstuvwxyz{|}~'
    '·—…“”‘’、。，！？；：（）【】《》〈〉「」『』￥×÷±°′″'
    '０１２３４５６７８９'
)


def strip_comments(src):
    """粗暴但够用的注释剥离：先块注释，再行注释（不处理字符串里的 // ，见下）。"""
    out = []
    i, n = 0, len(src)
    quote = None
    while i < n:
        c = src[i]
        if quote:
            out.append(c)
            if c == '\\':
                if i + 1 < n:
                    out.append(src[i + 1])
                    i += 2
                    continue
            elif c == quote:
                quote = None
            i += 1
            continue
        if c in ('"', "'", '`'):
            quote = c
            out.append(c)
            i += 1
            continue
        if c == '/' and i + 1 < n and src[i + 1] == '*':
            j = src.find('*/', i + 2)
            i = n if j < 0 else j + 2
            continue
        if c == '/' and i + 1 < n and src[i + 1] == '/':
            j = src.find('\n', i + 2)
            i = n if j < 0 else j
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def chars_from(path):
    with open(path, 'r', encoding='utf-8') as f:
        src = f.read()
    src = strip_comments(src)
    got = set()
    for m in re.finditer(r'"([^"\\]*(?:\\.[^"\\]*)*)"|\'([^\'\\]*(?:\\.[^\'\\]*)*)\'', src):
        s = m.group(1) if m.group(1) is not None else m.group(2)
        got.update(s)
    return got


def main():
    src_font = sys.argv[1] if len(sys.argv) > 1 else SRC_DEFAULT
    if not os.path.exists(src_font):
        sys.exit('找不到源字体：%s' % src_font)

    got = set(EXTRA)
    jsdir = os.path.join(ROOT, 'js')
    for name in sorted(os.listdir(jsdir)):
        if name.endswith('.js'):
            got |= chars_from(os.path.join(jsdir, name))

    # 去掉控制字符与代理区，只留可打印
    chars = sorted(c for c in got if c.isprintable() and ord(c) > 31)
    text = ''.join(chars)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    from fontTools import subset
    from fontTools.ttLib import TTFont

    opts = subset.Options()
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.notdef_outline = True
    opts.recalc_bounds = True
    opts.drop_tables += ['DSIG']

    font = TTFont(src_font)
    sub = subset.Subsetter(options=opts)
    sub.populate(text=text)
    sub.subset(font)
    font.save(OUT)

    total = 0
    for name in sorted(os.listdir(jsdir)):
        if name.endswith('.js'):
            total += len(chars_from(os.path.join(jsdir, name)))

    print('字符数 %d（去重后）' % len(chars))
    print('输出 %s  %.1f KB' % (os.path.relpath(OUT, ROOT), os.path.getsize(OUT) / 1024.0))


if __name__ == '__main__':
    main()
