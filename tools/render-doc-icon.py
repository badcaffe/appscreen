#!/usr/bin/env python3
# Renders the .deer document icon: the macOS generic document file icon
# (the system's white page with the folded top-right corner) carrying
# img/deerworks-doc.png as its page content.
#
# Usage: python3 tools/render-doc-icon.py
# Output: tools/DeerWorksDoc-source.png (1024x1024) and
#         src-tauri/icons/DeerWorksDoc.icns (all required sizes).

from pathlib import Path
import shutil
import subprocess
import tempfile

from PIL import Image


REPO = Path(__file__).resolve().parent.parent
GLYPH = REPO / "img" / "deerworks-doc.png"
SYSTEM_DOCUMENT_ICON = Path(
    "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericDocumentIcon.icns"
)
SOURCE_OUT = REPO / "tools" / "DeerWorksDoc-source.png"
ICNS_OUT = REPO / "src-tauri" / "icons" / "DeerWorksDoc.icns"

CANVAS = 1024
GLYPH_WIDTH = 520

ICONSET_FILES = (
    (16, "icon_16x16.png"),
    (32, "icon_16x16@2x.png"),
    (32, "icon_32x32.png"),
    (64, "icon_32x32@2x.png"),
    (128, "icon_128x128.png"),
    (256, "icon_128x128@2x.png"),
    (256, "icon_256x256.png"),
    (512, "icon_256x256@2x.png"),
    (512, "icon_512x512.png"),
    (1024, "icon_512x512@2x.png"),
)


def render():
    if not SYSTEM_DOCUMENT_ICON.is_file():
        raise FileNotFoundError(
            f"macOS generic document icon not found: {SYSTEM_DOCUMENT_ICON}"
        )

    template = Image.open(SYSTEM_DOCUMENT_ICON).convert("RGBA")
    if template.size != (CANVAS, CANVAS):
        template = template.resize((CANVAS, CANVAS), Image.Resampling.LANCZOS)

    glyph = Image.open(GLYPH).convert("RGBA")
    bbox = glyph.getchannel("A").getbbox()
    if bbox:
        glyph = glyph.crop(bbox)
    glyph_h = round(glyph.height * GLYPH_WIDTH / glyph.width)
    glyph = glyph.resize((GLYPH_WIDTH, glyph_h), Image.Resampling.LANCZOS)

    # Centre the wide DeerWorks mark on the white page, not on the glyph's
    # transparent-padded square canvas. The system icon's visible bounds
    # give the optical centre of the page (the drop shadow stays balanced).
    page_box = template.getchannel("A").getbbox() or (0, 0, CANVAS, CANVAS)
    gx = (page_box[0] + page_box[2] - GLYPH_WIDTH) // 2
    gy = (page_box[1] + page_box[3] - glyph_h) // 2

    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    canvas.alpha_composite(template)
    canvas.alpha_composite(glyph, (gx, gy))
    canvas.save(SOURCE_OUT)
    print(f"wrote {SOURCE_OUT} ({CANVAS}x{CANVAS})")

    with tempfile.TemporaryDirectory(prefix="deerworks-doc-") as tmp:
        iconset = Path(tmp) / "DeerWorksDoc.iconset"
        iconset.mkdir()
        for size, name in ICONSET_FILES:
            # Let macOS resize each representation from the 1024px master,
            # matching the pipeline used by the previous icon build.
            subprocess.run(
                [
                    "sips",
                    "-z",
                    str(size),
                    str(size),
                    str(SOURCE_OUT),
                    "--out",
                    str(iconset / name),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
            )
        # iconutil can fail when writing straight into a mounted workspace.
        # Build in the temporary directory, then swap the finished icon in.
        icns_tmp = Path(tmp) / "DeerWorksDoc.icns"
        subprocess.run(
            ["iconutil", "-c", "icns", str(iconset), "-o", str(icns_tmp)],
            check=True,
        )
        shutil.copyfile(icns_tmp, ICNS_OUT)
    print(f"wrote {ICNS_OUT}")


if __name__ == "__main__":
    render()
