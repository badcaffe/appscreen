#!/usr/bin/env python3
"""Drive tools/glb_viewer.html in headless Chrome: dump part info + render views."""
import argparse, base64, json, os, sys
from playwright.sync_api import sync_playwright

VIEWS = {
    "front": [0, -1, 0],
    "back": [0, 1, 0],
    "top": [0, 0, 1],
    "bottom": [0, 0, -1],
    "right": [1, 0, 0],
    "left": [-1, 0, 0],
    "iso": [1, -1, 0.8],
    "iso2": [-1, -1, 0.6],
    "above": [0, 1, 0],
    "below": [0, -1, 0],
    "sx": [-1, 0, 0],
    "sz": [0, 0, -1],
    "iso3": [1, 1, -0.8],
    "fiso": [0.7, 0.6, 1.0],
    "biso": [-0.7, 0.6, -1.0],
    "screen0": [0.865, 0.502, 0.0],
    "screen0b": [-0.865, -0.502, 0.0],
}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--glb", required=True)
    ap.add_argument("--out", default="/tmp/glbshots")
    ap.add_argument("--views", default="iso,front,top")
    ap.add_argument("--mode", default="parts")
    ap.add_argument("--hide", default="")
    ap.add_argument("--tag", default="")
    ap.add_argument("--port", default="8000")
    ap.add_argument("--info", default="")
    ap.add_argument("--fixed", action="store_true", help="frame the whole loaded bbox, not the visible parts")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    page_url = f"http://127.0.0.1:{args.port}/tools/glb_viewer.html"
    glb_url = f"http://127.0.0.1:{args.port}/" + args.glb.lstrip("./")

    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome", headless=True,
                args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                      "--allow-file-access-from-files"])
        except Exception:
            browser = p.chromium.launch(headless=True,
                args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": 900, "height": 900})
        logs = []
        page.on("console", lambda m: logs.append(m.type + ": " + m.text))
        page.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
        page.goto(page_url)
        page.wait_for_function("window.API !== undefined", timeout=20000)
        info = page.evaluate("u => window.API.load(u)", glb_url)
        page.evaluate("m => window.API.setMode(m)", args.mode)
        for h in [x for x in args.hide.split(",") if x.strip()]:
            page.evaluate("i => window.API.hide(i)", int(h))
        page.wait_for_timeout(300)
        if args.info:
            with open(args.info, "w") as f:
                json.dump(info, f, indent=1)
        files = []
        for v in [x for x in args.views.split(",") if x.strip()]:
            d = VIEWS[v]
            opts = {"margin":1.06}
            if args.fixed:
                opts["bbox"] = [info["bbox"]["min"], info["bbox"]["max"]]
            page.evaluate("a => window.API.renderFrom(a[0], a[1])", [d, opts])
            page.wait_for_timeout(250)
            data = page.evaluate("window.API.png()")
            fn = os.path.join(args.out, f"{args.tag+'_' if args.tag else ''}{v}_{args.mode}.png")
            with open(fn, "wb") as f:
                f.write(base64.b64decode(data.split(",", 1)[1]))
            files.append(fn)
        browser.close()
    errs=[l for l in logs if l.startswith("PAGEERROR") or l.startswith("error")]
    print(json.dumps({"ok": True, "files": files, "errors": errs[:5]}, ensure_ascii=False))

if __name__ == "__main__":
    main()
