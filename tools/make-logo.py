#!/usr/bin/env python3
"""make-logo.py: build the inglenook logo files. The wordmark is
"inglenook" in URW Gothic Demi (fonts-urw-base35), turned into outlines so
it looks the same on every machine; its second "n" is the lamp-lit arch:
an amber arch drawn to that n's own width, x-height and stem, with the
lamp low in its doorway.

Writes:
  brand/mark.svg         the lamp-lit arch on its own
  brand/logo.svg         the wordmark (light text, for dark backgrounds)
  brand/avatar.svg/.png  square 1024 px picture (arch on the warm background),
                         for GitHub/social profile pictures
  site/logo.svg          copy of brand/logo.svg for the box's screens
  website/logo.svg       copy of brand/logo.svg for the project website

Needs python3-gi (Pango, PangoCairo), python3-cairo and rsvg-convert.
"""
import os
import shutil
import subprocess

import cairo
import gi

gi.require_version("Pango", "1.0")
gi.require_version("PangoCairo", "1.0")
from gi.repository import Pango, PangoCairo  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEXT = "#fbf3ea"
BG = "#17120e"

# The arch, in its own coordinates (viewBox 8 6 48 54): outer arch with the
# doorway cut out, and the amber lamp in the doorway.
ARCH = "M8 60V30a24 24 0 0 1 48 0v30zM21 60V33a11 11 0 0 1 22 0v27z"
GRAD = ('<linearGradient id="{id}" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#ffd98a"/><stop offset="1" stop-color="#ee8a3a"/>'
        '</linearGradient>')


def mark_group(x, y, h, gid):
    """The arch scaled to height h, its bottom-left corner at (x, y)."""
    s = h / 54
    return (f'<g transform="translate({x - 8 * s:.2f} {y - 60 * s:.2f}) scale({s:.4f})">'
            f'<path fill-rule="evenodd" d="{ARCH}" fill="url(#{gid})"/>'
            f'<circle cx="32" cy="45" r="4.5" fill="#f6b94c"/></g>')


def text_outline(text, size):
    """Outlines of `text` in URW Gothic Demi at `size` px, baseline at y=0.
    Returns {char index: [subpath, ...]} where a subpath is a list of
    (cairo path type, points); each closed shape is given to the letter
    whose box holds its centre."""
    surf = cairo.RecordingSurface(cairo.CONTENT_COLOR_ALPHA, None)
    ctx = cairo.Context(surf)
    layout = PangoCairo.create_layout(ctx)
    desc = Pango.FontDescription()
    desc.set_family("URW Gothic")
    desc.set_weight(Pango.Weight.SEMIBOLD)   # fontconfig "Demi"
    desc.set_absolute_size(size * Pango.SCALE)
    layout.set_font_description(desc)
    attrs = Pango.AttrList()
    attrs.insert(Pango.attr_letter_spacing_new(int(-0.02 * size * Pango.SCALE)))
    layout.set_attributes(attrs)
    layout.set_text(text, -1)
    fam = layout.get_context().load_font(desc).describe().get_family()
    if "URW Gothic" not in fam:
        raise SystemExit(f"URW Gothic not found (got {fam}); install fonts-urw-base35")
    base = layout.get_baseline() / Pango.SCALE
    ctx.move_to(0, -base)
    PangoCairo.layout_path(ctx, layout)
    starts = [layout.index_to_pos(i).x / Pango.SCALE for i in range(len(text))]
    subs, cur = [], []
    for kind, pts in ctx.copy_path():
        if kind == cairo.PATH_MOVE_TO and cur:
            subs.append(cur)
            cur = []
        cur.append((kind, pts))
    subs.append(cur)
    letters = {}
    for sp in subs:
        x0, x1, _, _ = bbox([sp])
        c = (x0 + x1) / 2
        letters.setdefault(max(i for i, x in enumerate(starts) if x <= c), []).append(sp)
    return letters


def bbox(subpaths):
    xs = [p[i] for sp in subpaths for _, p in sp for i in range(0, len(p), 2)]
    ys = [p[i] for sp in subpaths for _, p in sp for i in range(1, len(p), 2)]
    return min(xs), max(xs), min(ys), max(ys)


def path_d(subpaths):
    out = []
    for sp in subpaths:
        for kind, pts in sp:
            out.append({cairo.PATH_MOVE_TO: "M", cairo.PATH_LINE_TO: "L",
                        cairo.PATH_CURVE_TO: "C", cairo.PATH_CLOSE_PATH: "Z"}[kind]
                       + " ".join(f"{v:.2f}" for v in pts))
    return "".join(out)


def write(path, data):
    full = os.path.join(ROOT, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w") as f:
        f.write(data)
    print("wrote", path)


def main():
    size = 100
    text = "inglenook"
    letters = text_outline(text, size)
    arch_i = 5                                    # the second "n"
    assert text[arch_i] == "n"
    others = [sp for i, sps in sorted(letters.items()) if i != arch_i for sp in sps]
    # The arch takes the n's place: same width, x-height and stem.
    nx0, nx1, ny0, _ = bbox(letters[arch_i])
    xh = -ny0
    stem = 0.2335 * xh                            # URW Gothic Demi n stem / x-height
    big = (nx1 - nx0) / 2
    small = big - stem
    cy = -xh + big
    arch = (f"M{nx0:.2f} 0V{cy:.2f}A{big:.2f} {big:.2f} 0 0 1 {nx1:.2f} {cy:.2f}V0"
            f"H{nx1 - stem:.2f}V{cy:.2f}A{small:.2f} {small:.2f} 0 0 0 {nx0 + stem:.2f} {cy:.2f}V0Z")
    lamp = f'<circle cx="{(nx0 + nx1) / 2:.2f}" cy="{-0.21 * xh:.2f}" r="{0.075 * xh:.2f}" fill="#f6b94c"/>'
    x0, x1, y0, y1 = bbox(others)
    pad = 2
    vb = f"{x0 - pad:.2f} {y0 - pad:.2f} {x1 - x0 + 2 * pad:.2f} {y1 - y0 + 2 * pad:.2f}"

    logo = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="inglenook">'
            f'<title>inglenook</title><defs>{GRAD.format(id="ig")}</defs>'
            f'<path fill="{TEXT}" d="{path_d(others)}"/>'
            f'<path d="{arch}" fill="url(#ig)"/>{lamp}</svg>\n')
    mark = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 6 48 54" role="img" aria-label="inglenook">'
            f'<title>inglenook</title><defs>{GRAD.format(id="ig")}</defs>'
            f'<path fill-rule="evenodd" d="{ARCH}" fill="url(#ig)"/>'
            f'<circle cx="32" cy="45" r="4.5" fill="#f6b94c"/></svg>\n')
    # Square picture: warm background, soft lamp glow, the arch centred.
    av_h = 560
    av_w = av_h * 48 / 54
    avatar = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">'
              f'<defs>{GRAD.format(id="ig")}'
              f'<radialGradient id="glow" cx="0.5" cy="0.62" r="0.62">'
              f'<stop offset="0" stop-color="#4a3118"/><stop offset="1" stop-color="{BG}"/></radialGradient></defs>'
              f'<rect width="1024" height="1024" fill="url(#glow)"/>'
              f'{mark_group((1024 - av_w) / 2, (1024 + av_h) / 2, av_h, "ig")}</svg>\n')

    write("brand/logo.svg", logo)
    write("brand/mark.svg", mark)
    write("brand/avatar.svg", avatar)
    for dest in ("site/logo.svg", "website/logo.svg"):
        shutil.copyfile(os.path.join(ROOT, "brand/logo.svg"), os.path.join(ROOT, dest))
        print("wrote", dest)
    subprocess.run(["rsvg-convert", "-w", "1024", "-h", "1024", "-o",
                    os.path.join(ROOT, "brand/avatar.png"), os.path.join(ROOT, "brand/avatar.svg")],
                   check=True)
    print("wrote brand/avatar.png")


if __name__ == "__main__":
    main()
