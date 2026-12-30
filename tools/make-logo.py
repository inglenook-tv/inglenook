#!/usr/bin/env python3
"""make-logo.py: build the inglenook logo files from the arch mark and the
URW Gothic Demi font (fonts-urw-base35), with the letters turned into
outlines so the logo looks the same on every machine.

Writes:
  brand/mark.svg         the lamp-lit arch on its own
  brand/logo.svg         arch + "inglenook" (light text, for dark backgrounds)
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
    """Outline path of `text` in URW Gothic Demi at `size` px, baseline at y=0.
    Returns (path d, ink left, ink right, ink top, ink bottom)."""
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
    d = []
    for kind, pts in ctx.copy_path():
        p = " ".join(f"{v:.2f}" for v in pts)
        d.append({cairo.PATH_MOVE_TO: "M", cairo.PATH_LINE_TO: "L",
                  cairo.PATH_CURVE_TO: "C", cairo.PATH_CLOSE_PATH: "Z"}[kind] + p)
    x0, y0, x1, y1 = ctx.fill_extents()
    return "".join(d), x0, x1, y0, y1


def write(path, data):
    full = os.path.join(ROOT, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w") as f:
        f.write(data)
    print("wrote", path)


def main():
    size = 100
    d, tx0, tx1, ty0, ty1 = text_outline("inglenook", size)
    cap = -ty0                      # top of "l"/"k" above the baseline
    gap = 0.26 * size
    mark_h = cap                    # the arch stands as tall as the "l"
    mark_w = mark_h * 48 / 54
    text_x = mark_w + gap - tx0     # shift the text so its ink starts after the gap
    top, bottom = -cap, ty1         # bottom = the "g" descender
    pad = 2
    w = text_x + tx1 + pad
    vb = f"{-pad} {top - pad:.2f} {w + pad:.2f} {bottom - top + 2 * pad:.2f}"

    logo = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="inglenook">'
            f'<title>inglenook</title><defs>{GRAD.format(id="ig")}</defs>'
            f'{mark_group(0, 0, mark_h, "ig")}'
            f'<path transform="translate({text_x:.2f} 0)" fill="{TEXT}" d="{d}"/></svg>\n')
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
