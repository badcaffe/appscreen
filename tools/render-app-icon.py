#!/usr/bin/env python3
# Renders AppIcon.icon (Apple Icon Composer descriptor) into a 1024x1024
# source PNG for `tauri icon`, since Icon Composer is not installed and
# tauri icon cannot read .icon files.
#
# Approximation of icon.json semantics:
#   fill: automatic-gradient srgb 0.000,0.590,1.000  -> subtle vertical gradient
#   layer: ShotsUnoInternal.png @ scale 0.6, centered, neutral shadow (0.5)
#   translucency: skipped (Apple material, not reproducible here)
#
# Usage: python3 tools/render-app-icon.py
# Output: tools/app-icon-source.png  (then: npx tauri icon tools/app-icon-source.png)

from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
LAYER = REPO / "AppIcon.icon" / "Assets" / "ShotsUnoInternal.png"
OUT = REPO / "tools" / "app-icon-source.png"

CANVAS = 1024
# macOS Big Sur+ plate: 824pt artwork on a 1024 canvas (Apple icon grid).
PLATE = 824
PLATE_RADIUS = 186
SCALE = 0.6
BASE = (0.0, 0.5898, 1.0)  # automatic-gradient base color, srgb


def gradient_plate(size):
    """Vertical two-stop gradient of the automatic color, drawn with the
    macOS rounded-square plate shape."""
    top = tuple(int(c * 255) for c in (
        min(1.0, BASE[0] + 0.16), min(1.0, BASE[1] + 0.16 * BASE[1] ** 0.5), min(1.0, BASE[2])))
    bottom = tuple(int(c * 255) for c in (
        BASE[0], max(0.0, BASE[1] - 0.12), max(0.0, BASE[2] - 0.10)))
    grad = Image.new("RGBA", (size, size))
    for y in range(size):
        t = y / (size - 1)
        row = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        ImageDraw.Draw(grad).line([(0, y), (size, y)], fill=row + (255,))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [(0, 0), (size - 1, size - 1)], radius=PLATE_RADIUS, fill=255)
    plate = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    plate.paste(grad, ((CANVAS - size) // 2, (CANVAS - size) // 2), mask)
    return plate


def glyph_with_shadow():
    layer = Image.open(LAYER).convert("RGBA")
    target_h = round(CANVAS * SCALE)
    target_w = round(layer.width * target_h / layer.height)
    glyph = layer.resize((target_w, target_h), Image.LANCZOS)

    # Neutral drop shadow: black at 50% opacity, blurred, slight y offset.
    alpha = glyph.split()[3]
    shadow = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    offset = ((CANVAS - target_w) // 2, (CANVAS - target_h) // 2 + 26)
    shadow.paste(Image.new("RGBA", (target_w, target_h), (0, 0, 0, 128)), offset, alpha)
    shadow = shadow.filter(ImageFilter.GaussianBlur(24))
    return shadow, glyph


def main():
    canvas = gradient_plate(PLATE)
    shadow, glyph = glyph_with_shadow()
    canvas.alpha_composite(shadow)
    canvas.alpha_composite(glyph, ((CANVAS - glyph.width) // 2, (CANVAS - glyph.height) // 2))
    canvas.save(OUT)
    print(f"wrote {OUT} ({CANVAS}x{CANVAS})")


if __name__ == "__main__":
    main()
