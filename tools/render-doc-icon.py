#!/usr/bin/env python3
# Renders the .shotsuno document icon: the classic macOS paper sheet
# (white page, top-right dog-ear fold, hairline border, drop shadow) with
# img/ShotsUnoDoc.png composited as the page content.
#
# Usage: python3 tools/render-doc-icon.py
# Output: tools/ShotsUnoDoc-source.png (1024x1024), then build the icns:
#   mkdir -p tools/ShotsUnoDoc.iconset
#   (sips -z loop, see tools/make-doc-icon.sh) -> iconutil -c icns

from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
GLYPH = REPO / "img" / "ShotsUnoDoc.png"
OUT = REPO / "tools" / "ShotsUnoDoc-source.png"

CANVAS = 1024
PAGE_W = 764
PAGE_H = 996
FOLD = 132          # top-right dog-ear size
PAGE_RADIUS = 22    # subtle corner rounding on the three square corners
BORDER = (216 / 255.0, 216 / 255.0, 222 / 255.0)
SHADOW_OPACITY = 70


def page_mask(size_w, size_h):
    """Page silhouette with the top-right corner cut for the fold."""
    mask = Image.new("L", (size_w, size_h), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle(
        [0, 0, size_w - 1, size_h - 1],
        radius=PAGE_RADIUS,
        fill=255,
        corners=(True, False, True, True),  # top-right corner square (fold)
    )
    # Cut the fold triangle.
    d.polygon(
        [(size_w - FOLD, 0), (size_w - 1, FOLD), (size_w - 1, 0)],
        fill=0,
    )
    return mask


def render():
    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    x0 = (CANVAS - PAGE_W) // 2
    y0 = (CANVAS - PAGE_H) // 2
    x1, y1 = x0 + PAGE_W, y0 + PAGE_H

    # Drop shadow from the page silhouette.
    mask = page_mask(PAGE_W, PAGE_H)
    shadow_layer = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    shadow_layer.paste(
        Image.new("RGBA", (PAGE_W, PAGE_H), (0, 0, 0, SHADOW_OPACITY)),
        (x0, y0 + 18),
        mask,
    )
    canvas.alpha_composite(shadow_layer.filter(ImageFilter.GaussianBlur(18)))

    # Page body: white sheet with a hairline border.
    page = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    sheet = Image.new("RGBA", (PAGE_W, PAGE_H), (255, 255, 255, 255))
    page.paste(sheet, (x0, y0), mask)
    border = Image.new("RGBA", (PAGE_W, PAGE_H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(border)
    bd.rounded_rectangle(
        [1, 1, PAGE_W - 2, PAGE_H - 2],
        radius=PAGE_RADIUS,
        outline=tuple(int(c * 255) for c in BORDER) + (255,),
        width=2,
        corners=(True, False, True, True),
    )
    canvas.alpha_composite(page)
    canvas.alpha_composite(border, (x0, y0))

    # Dog-ear fold (light gray triangle over the cut corner).
    fold = ImageDraw.Draw(canvas)
    fold.polygon(
        [(x1 - FOLD, y0), (x1 - FOLD, y0 + FOLD), (x1, y0 + FOLD)],
        fill=(229, 229, 234, 255),
    )
    fold.line(
        [(x1 - FOLD, y0), (x1 - FOLD, y0 + FOLD), (x1, y0 + FOLD)],
        fill=tuple(int(c * 255) for c in BORDER) + (255,),
        width=2,
    )

    # Page content: the ShotsUno doc glyph as a centered preview.
    glyph_src = Image.open(GLYPH).convert("RGBA")
    glyph_w = round(PAGE_W * 0.56)
    glyph_h = round(glyph_src.height * glyph_w / glyph_src.width)
    glyph = glyph_src.resize((glyph_w, glyph_h), Image.LANCZOS)
    gx = x0 + (PAGE_W - glyph_w) // 2
    gy = y0 + round(PAGE_H * 0.24)
    canvas.alpha_composite(glyph, (gx, gy))

    canvas.save(OUT)
    print(f"wrote {OUT} ({CANVAS}x{CANVAS})")


if __name__ == "__main__":
    render()
