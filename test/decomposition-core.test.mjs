import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import core from '../decomposition-core.js';

test('Vision normalized bounds convert from bottom-left to top-left image pixels', () => {
    assert.deepEqual(core.visionRectToImage({ x: 0, y: 0.75, width: 0.25, height: 0.25 }, 400, 200), {
        x: 0, y: 0, width: 100, height: 50
    });
    assert.deepEqual(core.visionRectToImage({ x: 0.75, y: 0, width: 0.25, height: 0.25 }, 400, 200), {
        x: 300, y: 150, width: 100, height: 50
    });
    assert.deepEqual(core.visionRectToImage({ x: 0, y: 0, width: 0.25, height: 0.25 }, 400, 200), {
        x: 0, y: 150, width: 100, height: 50
    });
    assert.deepEqual(core.visionRectToImage({ x: 0.75, y: 0.75, width: 0.25, height: 0.25 }, 400, 200), {
        x: 300, y: 0, width: 100, height: 50
    });
});

test('text is filtered using geometry against the original capture, not an OCR crop', () => {
    const capture = { points: core.rectPoints({ x: 100, y: 100, width: 300, height: 500 }) };
    assert.equal(core.classifyTextRect({ x: 120, y: 150, width: 150, height: 30 }, [capture]), 'inside');
    assert.equal(core.classifyTextRect({ x: 50, y: 50, width: 40, height: 25 }, [capture]), 'outside');
    assert.equal(core.classifyTextRect({ x: 370, y: 200, width: 100, height: 30 }, [capture]), 'ambiguous');
});

test('a rotated or perspective capture uses its real quadrilateral for filtering', () => {
    const diamond = superellipseDiamondCapture();
    assert.equal(core.classifyTextRect({ x: 88, y: 88, width: 24, height: 24 }, [diamond]), 'ambiguous');
    assert.equal(core.classifyTextRect({ x: 94, y: 94, width: 12, height: 12 }, [diamond]), 'inside');
    assert.equal(core.classifyTextRect({ x: 0, y: 0, width: 8, height: 8 }, [diamond]), 'outside');
});

function superellipseDiamondCapture() {
    // A square rotated 45 degrees: its bbox is 80..120 but its corners are
    // outside the actual capture polygon.
    return { points: [
        { x: 100, y: 80 }, { x: 120, y: 100 },
        { x: 100, y: 120 }, { x: 80, y: 100 }
    ] };
}

test('multi-line centered text is grouped and alignment is estimated', () => {
    const groups = core.groupObservations([
        { id: 'a', text: 'Every Paper Style', confidence: 0.95, rect: { x: 120, y: 100, width: 330, height: 60 } },
        { id: 'b', text: 'Ready-Made Presets', confidence: 0.92, rect: { x: 100, y: 174, width: 370, height: 60 } }
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].text, 'Every Paper Style\nReady-Made Presets');
    assert.equal(groups[0].alignment, 'center');
});

test('left aligned lines are grouped separately from a distant heading', () => {
    const groups = core.groupObservations([
        { id: 'title', text: 'TempoUno', confidence: 0.98, rect: { x: 100, y: 20, width: 220, height: 70 } },
        { id: 'l1', text: 'Create a beat', confidence: 0.91, rect: { x: 100, y: 400, width: 350, height: 45 } },
        { id: 'l2', text: 'in seconds', confidence: 0.9, rect: { x: 100, y: 458, width: 240, height: 45 } }
    ]);
    assert.equal(groups.length, 2);
    const body = groups.find(g => g.lines.some(l => l.id === 'l1'));
    assert.equal(body.lines.length, 2);
    assert.equal(body.alignment, 'left');
});

test('a large headline and a smaller supporting line stay in separate blocks', () => {
    const groups = core.groupObservations([
        { id: 'headline', text: 'Free Timing', confidence: 1,
            rect: { x: 100, y: 100, width: 350, height: 52 } },
        { id: 'supporting', text: 'Count Down. Count Up.', confidence: 1,
            rect: { x: 92, y: 170, width: 360, height: 24 } }
    ]);
    assert.equal(groups.length, 2);
});

test('an oversize text line is capped to the OCR box width', () => {
    // Saved design values: 171.2px title measured 1540.8px against a 1284px
    // OCR box (no spaces => wrapText cannot break it). The subtitle fits.
    const titleSize = core.fitFontSizeToWidth(171.2, 1540.8, 1284);
    assert.equal(titleSize, 142.6);
    assert.ok(titleSize * 1540.8 / 171.2 <= 1284.05);
    assert.equal(core.fitFontSizeToWidth(82.9, 554.7, 645), 82.9);
});

test('same-size lines with clearly different ink density stay separate', () => {
    const groups = core.groupObservations([
        { id: 'bold', text: 'Free Timing', confidence: 1, inkCoverage: 0.31,
            rect: { x: 100, y: 100, width: 350, height: 40 } },
        { id: 'regular', text: 'Count Down. Count Up.', confidence: 1, inkCoverage: 0.13,
            rect: { x: 96, y: 150, width: 360, height: 40 } }
    ]);
    assert.equal(groups.length, 2);
});

test('a group can be split into individually editable lines and merged again', () => {
    const [group] = core.groupObservations([
        { id: 'a', text: 'One', confidence: 0.9, rect: { x: 100, y: 100, width: 140, height: 50 } },
        { id: 'b', text: 'Two', confidence: 0.9, rect: { x: 100, y: 160, width: 140, height: 50 } }
    ]);
    const split = core.splitGroup(group);
    assert.equal(split.length, 2);
    const merged = core.mergeGroups(split);
    assert.equal(merged.text, 'One\nTwo');
});

test('homography maps a quadrilateral back to a rectified rectangle', () => {
    const source = [
        { x: 10, y: 10 }, { x: 110, y: 20 },
        { x: 100, y: 130 }, { x: 20, y: 120 }
    ];
    const dest = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 110 }, { x: 0, y: 110 }];
    const h = core.homographyBetween(dest, source);
    for (const point of dest) {
        const mapped = core.applyHomography(h, point.x, point.y);
        const i = dest.indexOf(point);
        assert.ok(Math.abs(mapped.x - source[i].x) < 1e-6);
        assert.ok(Math.abs(mapped.y - source[i].y) < 1e-6);
    }
});

test('identity perspective warp preserves pixel values', () => {
    const pixels = new Uint8ClampedArray(4 * 3 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = (i / 4) % 255;
        pixels[i + 1] = 40;
        pixels[i + 2] = 200;
        pixels[i + 3] = 255;
    }
    const source = { width: 4, height: 3, data: pixels };
    const quad = core.rectPoints({ x: 0, y: 0, width: 4, height: 3 });
    const warped = core.warpImageDataToQuad(source, quad, 4, 3);
    assert.deepEqual([...warped.data], [...pixels]);
});

test('plain placement settings invert the editor draw math exactly', () => {
    const dims = { width: 1320, height: 2868 };
    const target = { x: 143, y: 240, width: 720, height: 720 * 2868 / 1320 };
    const settings = core.placementSettingsForRect(target, dims, 720, 720 * 2868 / 1320);
    // Replay the renderer math used by app.js drawScreenshotToContext.
    const outW = dims.width * settings.scale / 100;
    const outH = (target.height / target.width) * outW;
    const left = (dims.width - outW) / 2 + settings.x / 100 * ((dims.width + outW) / 2);
    const top = (dims.height - outH) / 2 + settings.y / 100 * ((dims.height + outH) / 2);
    assert.ok(Math.abs(left - target.x) < 0.001);
    assert.ok(Math.abs(top - target.y) < 0.001);
    assert.ok(Math.abs(outW - target.width) < 0.001);
    assert.ok(Math.abs(outH - target.height) < 0.001);
});

test('contain mapping keeps aspect ratio and centers the poster', () => {
    const fit = core.computeCanvasFit(1600, 900, 1320, 2868);
    assert.equal(fit.scale, 0.825);
    assert.equal(fit.offsetX, 0);
    assert.equal(fit.offsetY, 1062.75);
});

test('text colour sampling prefers the minority high-contrast cluster', () => {
    const width = 120, height = 80;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const isGlyph = x >= 30 && x < 90 && y >= 25 && y < 55 && ((x + y) % 7 < 3);
            data[i] = isGlyph ? 18 : 242;
            data[i + 1] = isGlyph ? 22 : 242;
            data[i + 2] = isGlyph ? 30 : 242;
            data[i + 3] = 255;
        }
    }
    const result = core.sampleTextColor({ width, height, data }, [{ x: 25, y: 20, width: 70, height: 40 }]);
    assert.ok(result.hex.toLowerCase() !== '#f2f2f2');
    assert.ok(result.contrast > 100);
});

test('a clean two-colour linear background is fitted and a photo-like mixture falls back', () => {
    const width = 800, height = 600;
    const samples = [];
    for (let y = 10; y < height; y += 30) {
        for (let x = 10; x < width; x += 30) {
            const t = x / width;
            samples.push({
                x, y, r: 20 + t * 200, g: 80 + t * 100, b: 220 - t * 160
            });
        }
    }
    const gradient = core.fitBackground(samples, width, height);
    assert.equal(gradient.type, 'gradient');
    assert.ok(gradient.stops[0].color !== gradient.stops[1].color);
    const noisy = samples.map((s, i) => ({
        ...s,
        r: (i % 3 === 0) ? 0 : 255,
        g: (i % 5 < 2) ? 0 : 255,
        b: (i % 7 < 3) ? 0 : 255
    }));
    assert.equal(core.fitBackground(noisy, width, height).type, 'solid');
});

test('screen detection keeps the inner screen, rejects UI cards, and preserves multiple devices', () => {
    const W = 1320, H = 2868;
    const ratios = [1320 / 2868, 1668 / 2388, 2560 / 1600, 1080 / 1920];
    const raw = [
        // device outer shell around the first screen
        rectCandidate(W, H, 98, 743, 501, 1050),
        // its actual screen
        rectCandidate(W, H, 138, 784, 421, 967),
        // a large card inside that screen (would match an Android ratio)
        rectCandidate(W, H, 161, 1367, 375, 221),
        // a second, independent screen
        rectCandidate(W, H, 765, 1185, 416, 966),
        // a tiny icon inside the second screen
        rectCandidate(W, H, 996, 2300, 81, 100)
    ];
    const selected = core.filterScreenCandidates(raw, {
        imageWidth: W, imageHeight: H, aspectRatios: ratios,
        // This fixture's two screens are only ~11% of the canvas; keep the
        // threshold small here so the nesting/device logic stays covered.
        minAreaFraction: 0.04
    });
    assert.equal(selected.length, 2);
    assert.deepEqual(selected.map(c => [Math.round(c.bounds.x), Math.round(c.bounds.y)]), [[138, 784], [765, 1185]]);
});

test('near-identical Vision rectangles collapse to one screen candidate', () => {
    const W = 1000, H = 2000;
    const a = rectCandidate(W, H, 100, 400, 400, 900);
    const b = rectCandidate(W, H, 102, 402, 397, 897);
    const result = core.filterScreenCandidates([a, b], {
        imageWidth: W, imageHeight: H, aspectRatios: [.46]
    });
    assert.equal(result.length, 1);
});

test('a screen cut by the image edge is completed to the image aspect ratio', () => {
    const W = 1320, H = 2868;
    const visible = rectCandidate(W, H, 430, 2300, 460, 568);
    const result = core.filterScreenCandidates([visible], {
        imageWidth: W, imageHeight: H, aspectRatios: [1320 / 2868]
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].clipped, true);
    assert.deepEqual([...result[0].clippedSides], ['bottom']);
    assert.ok(Math.abs(result[0].bounds.height - 460 * 2868 / 1320) < 0.01);
    assert.ok(result[0].bounds.y + result[0].bounds.height > H,
        'completed screen extends beyond the source image for black padding');
});

test('small device-looking rectangles are ignored as candidates', () => {
    const W = 1320, H = 2868;
    const tooSmall = rectCandidate(W, H, 100, 500, 200, 434);
    const result = core.filterScreenCandidates([tooSmall], {
        imageWidth: W, imageHeight: H, aspectRatios: [1320 / 2868]
    });
    assert.equal(result.length, 0);
});

test('whole-image aspect rejects an inner panel that only matches another device class', () => {
    const W = 1320, H = 2868;
    // The true screen follows the poster's iPhone aspect ratio.
    const screen = rectCandidate(W, H, 200, 500, 800, 1738);
    // A teal content band that ends above the yellow footer looks closer to
    // an Android ratio, and used to win because it was the innermost box.
    const innerPanel = rectCandidate(W, H, 200, 500, 800, 1460);
    const result = core.filterScreenCandidates([screen, innerPanel], {
        imageWidth: W, imageHeight: H,
        aspectRatios: [1320 / 2868, 1080 / 1920]
    });
    assert.equal(result.length, 1);
    assert.equal(Math.round(result[0].bounds.height), 1738);
});

test('image-aspect preference keeps a separate tablet-ratio screen', () => {
    const W = 1320, H = 2868;
    const phone = rectCandidate(W, H, 50, 600, 300, 652);       // ~0.46
    const tablet = rectCandidate(W, H, 450, 600, 500, 714);     // ~0.70
    const result = core.filterScreenCandidates([phone, tablet], {
        imageWidth: W, imageHeight: H, aspectRatios: [0.46, 0.70],
        minAreaFraction: 0.04
    });
    assert.equal(result.length, 2);
    assert.ok(result.some(candidate => Math.abs(candidate.aspect - 0.70) < 0.01));
});

test('corner-radius fallback ignores web presets and uses the nearest device class', () => {
    const dims = {
        'iphone-di-large': { width: 1320, height: 2868 },
        'web-feature': { width: 1024, height: 500 }
    };
    const radius = core.suggestScreenCornerRadius({
        aspect: 0.4806, bounds: { width: 1039, height: 2161 }
    }, dims);
    assert.ok(Math.abs(radius - 1039 * 0.14) < 0.2, 'ignores the closer web-feature ratio');
});

test('corner radius is measured from the actual rounded screen boundary', () => {
    const W = 300, H = 500;
    const l = 20, t = 20, w = 260, h = 460, radius = 45;
    const data = new Uint8ClampedArray(W * H * 4);
    const polygon = [];
    const addQuad = (p0, c, p1) => {
        for (let i = 0; i < 24; i++) {
            const u = i / 24, omu = 1 - u;
            polygon.push({
                x: omu * omu * p0[0] + 2 * omu * u * c[0] + u * u * p1[0],
                y: omu * omu * p0[1] + 2 * omu * u * c[1] + u * u * p1[1]
            });
        }
    };
    addQuad([l + radius, t], [l, t], [l, t + radius]);
    addQuad([l, t + h - radius], [l, t + h], [l + radius, t + h]);
    addQuad([l + w - radius, t + h], [l + w, t + h], [l + w, t + h - radius]);
    addQuad([l + w, t + radius], [l + w, t], [l + w - radius, t]);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const inside = core.pointInPolygon(x + 0.5, y + 0.5, polygon);
            data[i] = inside ? 200 : 30;
            data[i + 1] = inside ? 180 : 40;
            data[i + 2] = inside ? 150 : 50;
            data[i + 3] = 255;
        }
    }
    const measured = core.measureScreenCornerRadius({
        bounds: { x: l, y: t, width: w, height: h }, aspect: w / h
    }, { width: W, height: H, data }, 1, 0);
    assert.ok(Math.abs(measured - radius) <= 5, `${measured} should match ${radius}`);
});

test('a wildly skewed candidate is rejected instead of displacing the upright screen', () => {
    const W = 1320, H = 2868;
    // Actual Vision output for b.png: an outer box, a skewed box whose top
    // edge is ~27 degrees (top-right is above the image), and the real screen.
    const raw = [
        [ [75.93, 362.46], [1236.95, 362.26], [1238.5, 2795.64], [79.17, 2794.62] ],
        [ [108.76, 460.4], [1204.1, -87.05], [1207.69, 2761.81], [108.37, 2765.39] ],
        [ [125.08, 415.76], [1192.23, 412.29], [1191.13, 2746.34], [123.44, 2749.91] ]
    ].map(points => ({ confidence: 1, points: points.map(([x, y]) => ({ x, y })) }));
    const result = core.filterScreenCandidates(raw, {
        imageWidth: W, imageHeight: H,
        aspectRatios: [0.460251046, 0.462203024, 0.459954233, 0.698492462, 0.5625]
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sourceIndex, 2);
    assert.ok(result[0].bounds.width > 1000);
});

test('a whole rotated screen is accepted when its top and sides stay a rectangle', () => {
    const W = 1320, H = 2868;
    // Actual Vision output for the blood-pressure poster: phone tilted ~3°.
    const raw = [
        { confidence: 1, points: [
            { x: 254, y: 781 }, { x: 1166, y: 828 },
            { x: 1065, y: 2730 }, { x: 153, y: 2682 }
        ] },
        // A skewed, non-rectangular alternative must not displace it.
        { confidence: 1, points: [
            { x: 891, y: 843 }, { x: 1132, y: 857 },
            { x: 1038, y: 2695 }, { x: 88, y: 2660 }
        ] }
    ];
    const result = core.filterScreenCandidates(raw, {
        imageWidth: W, imageHeight: H,
        aspectRatios: [0.4603, 0.46, 0.4622, 0.4621, 0.7035, 0.75, 0.7496, 0.6985, 0.625, 0.8387, 0.5625]
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sourceIndex, 0);
    assert.ok(result[0].areaFraction > 0.12);
});

test('a rotated phone outer frame is trimmed inward to its screen edge', () => {
    const W = 400, H = 500, cx = 200, cy = 250, angle = 3 * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const map = (x, y) => ({ x: cx + cos * x - sin * y, y: cy + sin * x + cos * y });
    const w = 300, h = 400, inset = 15;
    const outer = [
        map(-w / 2, -h / 2), map(w / 2, -h / 2),
        map(w / 2, h / 2), map(-w / 2, h / 2)
    ];
    const inner = [
        map(-w / 2 + inset, -h / 2 + inset), map(w / 2 - inset, -h / 2 + inset),
        map(w / 2 - inset, h / 2 - inset), map(-w / 2 + inset, h / 2 - inset)
    ];
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const color = core.pointInPolygon(x + 0.5, y + 0.5, inner) ? [250, 250, 250]
                : core.pointInPolygon(x + 0.5, y + 0.5, outer) ? [0, 0, 0]
                    : [240, 240, 240];
            data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
        }
    }
    const refined = core.refineScreenCandidate({
        points: outer, bounds: core.boundsOfPoints(outer)
    }, { width: W, height: H, data }, 1);
    assert.equal(refined.rotatedTrimmed, true);
    assert.equal(refined.rectified, undefined);
    refined.points.forEach((point, i) => {
        assert.ok(Math.hypot(point.x - inner[i].x, point.y - inner[i].y) < 3,
            `corner ${i} should be on the inner screen edge`);
    });
});

test('a large occluded screen beats the poster cards despite its slanted bottom edge', () => {
    const W = 1319, H = 2868;
    const raw = [
        // Actual b-favorites phone-screen candidate. Its bottom edge is
        // occluded by the sticker; top and side edges are upright.
        [ [144.1, 598.2], [1167.7, 594.3], [1170.7, 2736.1], [147.0, 2408.6] ],
        // Four ~7–9% photo cards inside the screen.
        [ [669.8, 885.5], [1132.1, 877.9], [1135.4, 1646.6], [677.2, 1645.5] ],
        [ [186.3, 883.2], [651.3, 876.1], [649.7, 1443.1], [186.3, 1439.4] ],
        [ [667.1, 1664.7], [1134.3, 1661.6], [1133.4, 2217.7], [673.3, 2219.0] ],
        [ [185.4, 1664.8], [650.5, 1661.6], [646.8, 2205.2], [188.4, 2215.1] ]
    ].map(points => ({ confidence: 1, points: points.map(([x, y]) => ({ x, y })) }));
    const aspectRatios = [0.4603, 0.46, 0.4622, 0.4621, 0.7035, 0.75, 0.7496, 0.6985, 0.625, 0.8387, 0.5625];
    const result = core.filterScreenCandidates(raw, {
        imageWidth: W, imageHeight: H, aspectRatios
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sourceIndex, 0);
    assert.ok(result[0].bounds.width > 1000);
    // The photo cards alone are below the default screen-area share.
    assert.equal(core.filterScreenCandidates(raw.slice(1), {
        imageWidth: W, imageHeight: H, aspectRatios
    }).length, 0);
});

test('a tightly cropped screen spanning over 80% of its image is still selectable', () => {
    const W = 618, H = 1274;
    // Points come from Vision on the reported phone-screen crop. The correct
    // full-screen candidate covers 80.6% of the image, while the old 80% cap
    // removed it and left a teal content band.
    const screen = { confidence: 1, sourceIndex: 0, points: [
        { x: 41.53, y: 68.87 }, { x: 578.06, y: 66.75 },
        { x: 577.91, y: 1241.43 }, { x: 31.01, y: 1237.51 }
    ] };
    const band = { confidence: 1, sourceIndex: 1, points: [
        { x: 41.89, y: 77.46 }, { x: 564.44, y: 81.5 },
        { x: 568.06, y: 1048.99 }, { x: 41.31, y: 1046.19 }
    ] };
    const result = core.filterScreenCandidates([screen, band], {
        imageWidth: W, imageHeight: H,
        aspectRatios: [0.460251046, 0.462203024, 0.459954233, 0.698492462, 0.5625, 0.625]
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sourceIndex, 0);
});

test('a gray screen outline is trimmed to the screen content boundary', () => {
    const W = 200, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 30; data[i + 1] = 40; data[i + 2] = 50; data[i + 3] = 255;
    }
    const fill = (x, y, w, h, color) => {
        for (let py = y; py < y + h; py++) {
            for (let px = x; px < x + w; px++) {
                const i = (py * W + px) * 4;
                data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2];
            }
        }
    };
    fill(30, 30, 140, 340, [100, 110, 120]);
    fill(33, 33, 134, 334, [0, 120, 100]);
    const bounds = { x: 30, y: 30, width: 140, height: 340 };
    const refined = core.refineScreenCandidate({
        bounds, points: core.rectPoints(bounds), area: 140 * 340
    }, { width: W, height: H, data }, 1);
    assert.equal(refined.rectified, true);
    assert.deepEqual(refined.bounds, { x: 33, y: 33, width: 134, height: 334 });
    const alreadyTight = core.refineScreenCandidate({
        bounds: refined.bounds, points: refined.points
    }, { width: W, height: H, data }, 1);
    assert.equal(alreadyTight.rectified, undefined);
});

test('a slightly undersized screen box is snapped outward to the content edge', () => {
    const W = 200, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 30; data[i + 1] = 40; data[i + 2] = 50; data[i + 3] = 255;
    }
    const fill = (x, y, w, h, color) => {
        for (let py = y; py < y + h; py++) {
            for (let px = x; px < x + w; px++) {
                const i = (py * W + px) * 4;
                data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2];
            }
        }
    };
    fill(30, 30, 140, 340, [100, 110, 120]);
    fill(33, 33, 134, 334, [0, 120, 100]);
    const bounds = { x: 35, y: 35, width: 130, height: 330 };
    const refined = core.refineScreenCandidate({
        bounds, points: core.rectPoints(bounds)
    }, { width: W, height: H, data }, 1);
    assert.equal(refined.rectified, true);
    assert.deepEqual(refined.bounds, { x: 33, y: 33, width: 134, height: 334 });
});

function rectCandidate(W, H, x, y, w, h) {
    // Vision observations are normalized with an origin at bottom-left.
    const n = (px, py) => ({ x: px / W, y: 1 - py / H });
    return {
        confidence: 1,
        points: [n(x, y), n(x + w, y), n(x + w, y + h), n(x, y + h)]
            .map(p => ({ x: p.x * W, y: (1 - p.y) * H }))
    };
}

test('all project locales map to their supported Vision OCR languages', () => {
    assert.deepEqual(
        core.visionOcrLanguagesForLocales(
            ['en-US', 'zh-Hans', 'fr-FR', 'en-GB', 'pt-PT', 'ja-JP', 'de-DE', 'ar']),
        ['en-US', 'zh-Hans', 'fr-FR', 'pt-BR', 'ja-JP', 'de-DE', 'ar-SA']);
    assert.deepEqual(
        core.visionOcrLanguagesForLocales(['zh-HK', 'zh-Hans-CN', 'en', 'vi-VN']),
        ['zh-Hant', 'zh-Hans', 'en-US', 'vi-VT']);
});

test('outside text heights auto-assign headline, subheadline and supporting roles', () => {
    assert.equal(core.classifyTextHeightRole(100, 100), 'headline');
    assert.equal(core.classifyTextHeightRole(86, 100), 'headline');
    assert.equal(core.classifyTextHeightRole(60, 100), 'subheadline');
    assert.equal(core.classifyTextHeightRole(24, 100), 'supporting');
    assert.equal(core.classifyTextHeightRole(0, 100), 'supporting');
});

test('kana icon misreads are rejected unless the project supports Japanese', () => {
    assert.equal(core.isOcrTextAllowedForLanguages('三分ー', ['en-US', 'zh-Hans']), false);
    assert.equal(core.isOcrTextAllowedForLanguages('三の', ['en-US', 'zh-Hans']), false);
    assert.equal(core.isOcrTextAllowedForLanguages('三分ー', ['en-US', 'ja-JP']), true);
    assert.equal(core.isOcrTextAllowedForLanguages('Every Paper Style', ['en-US', 'zh-Hans']), true);
    assert.equal(core.isOcrTextAllowedForLanguages('こんにちは世界', ['en-US', 'zh-Hans']), true);
});

test('icon-like short CJK boxes that are too wide per glyph are rejected', () => {
    assert.equal(core.isOcrTextBoxPlausible('三分④', 220.13, 56.23, 1), false);
    assert.equal(core.isOcrTextBoxPlausible('三分ー', 179, 42, 1), false);
    assert.equal(core.isOcrTextBoxPlausible('三の', 133, 50, 1), false);
    assert.equal(core.isOcrTextBoxPlausible('図', 58, 42, 1), false);
    assert.equal(core.isOcrTextBoxPlausible('米字格', 171, 54, 1), true);
    assert.equal(core.isOcrTextBoxPlausible('流程与闹钟', 429, 88, 1), true);
    assert.equal(core.isOcrTextBoxPlausible('三分④', 220, 56, 3), true);
    assert.equal(core.isOcrTextBoxPlausible('m', 75, 42, 1), true);
});

test('out-of-source pixels in a warped quad use the gray fill', () => {
    const pixels = new Uint8ClampedArray(4 * 3 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = 10; pixels[i + 1] = 20; pixels[i + 2] = 30; pixels[i + 3] = 255;
    }
    const source = { width: 4, height: 3, data: pixels };
    const quad = [{ x: -2, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 3 }, { x: -2, y: 3 }];
    const warped = core.warpImageDataToQuad(source, quad, 4, 3, [128, 128, 128, 255]);
    assert.deepEqual([...warped.data.slice(0, 4)], [128, 128, 128, 255]);
    assert.deepEqual([...warped.data.slice(12, 16)], [10, 20, 30, 255]);
});

test('near-edge interior decoration lines do not replace the real screen edge', () => {
    const W = 200, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    const fill = (x, y, w, h, color) => {
        for (let py = y; py < y + h; py++) {
            for (let px = x; px < x + w; px++) {
                const i = (py * W + px) * 4;
                data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
            }
        }
    };
    fill(0, 0, W, H, [110, 117, 127]);
    fill(30, 30, 140, 340, [20, 30, 36]);
    // A thin, lower-contrast card outline sits near the left screen edge.
    fill(36, 30, 3, 340, [33, 43, 49]);
    const bounds = { x: 30, y: 30, width: 140, height: 340 };
    const refined = core.refineScreenCandidate({
        bounds, points: core.rectPoints(bounds)
    }, { width: W, height: H, data }, 1);
    assert.deepEqual(refined.bounds, bounds);
    assert.equal(refined.rectified, undefined);
});

function clippedScreenFixture({ screenTop = 0 } = {}) {
    const W = 200, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 80; data[i + 1] = 100; data[i + 2] = 120; data[i + 3] = 255;
    }
    for (let y = screenTop; y < 260; y++) {
        for (let x = 30; x < 170; x++) {
            const i = (y * W + x) * 4;
            data[i] = 20; data[i + 1] = 24; data[i + 2] = 28;
        }
    }
    return {
        candidate: {
            bounds: { x: 30, y: 100, width: 140, height: 160 },
            points: core.rectPoints({ x: 30, y: 100, width: 140, height: 160 }),
            aspect: 140 / 160
        },
        imageData: { width: W, height: H, data }
    };
}

test('a screen-like band continuing to the image top is extended and aspect-completed', () => {
    // Matches APP_IPHONE_67_4: Vision only found an inner sheet whose
    // width is the same as the screen behind it. Its band reaches image y=0,
    // so the top is a clipped screen edge and must be completed to the
    // image's own screen aspect ratio (图三).
    const { candidate, imageData } = clippedScreenFixture();
    const result = core.extendClippedScreenCandidate(candidate, imageData, 1, {
        imageWidth: imageData.width, imageHeight: imageData.height,
        aspectRatios: [imageData.width / imageData.height]
    });
    assert.notEqual(result, candidate);
    assert.equal(result.clipped, true);
    assert.deepEqual([...result.clippedSides], ['top']);
    assert.ok(Math.abs(result.bounds.y - (-20)) < 1e-6, `top should be -20, got ${result.bounds.y}`);
    assert.ok(Math.abs(result.bounds.height - 280) < 1e-6);
    assert.ok(Math.abs(result.aspect - 0.5) < 1e-9);
    assert.ok(Math.abs(result.bounds.height - result.bounds.width / 0.5) < 1e-6);
});

test('an inner card whose area above is ordinary background is not extended', () => {
    const { candidate, imageData } = clippedScreenFixture({ screenTop: 100 });
    const result = core.extendClippedScreenCandidate(candidate, imageData, 1, {
        imageWidth: imageData.width, imageHeight: imageData.height,
        aspectRatios: [imageData.width / imageData.height]
    });
    assert.equal(result, candidate);
    assert.equal(result.clipped, undefined);
});

test('a screen-like band continuing to the image bottom is extended and aspect-completed', () => {
    // Matches 460x1022bb.webp: Vision found the screen's upper portion; the
    // same-width screen band continues down to the image's bottom edge.
    const W = 200, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 80; data[i + 1] = 100; data[i + 2] = 120; data[i + 3] = 255;
    }
    for (let y = 180; y < H; y++) {
        for (let x = 30; x < 170; x++) {
            const i = (y * W + x) * 4;
            data[i] = 20; data[i + 1] = 24; data[i + 2] = 28;
        }
    }
    const bounds = { x: 30, y: 180, width: 140, height: 120 };
    const candidate = { bounds, points: core.rectPoints(bounds), aspect: 140 / 100 };
    const result = core.extendClippedScreenCandidate(candidate,
        { width: W, height: H, data }, 1, {
            imageWidth: W, imageHeight: H, aspectRatios: [W / H]
        });
    assert.equal(result.clipped, true);
    assert.deepEqual([...result.clippedSides], ['bottom']);
    assert.ok(Math.abs(result.bounds.y - 180) < 1e-6);
    assert.ok(Math.abs(result.bounds.height - 280) < 1e-6);
    assert.ok(Math.abs(result.bounds.y + result.bounds.height - 460) < 1e-6);
    assert.ok(Math.abs(result.aspect - 0.5) < 1e-9);
});

test('the clipped-screen extension only applies when the image aspect is a known screen ratio', () => {
    const { candidate, imageData } = clippedScreenFixture();
    const result = core.extendClippedScreenCandidate(candidate, imageData, 1, {
        imageWidth: imageData.width, imageHeight: imageData.height,
        aspectRatios: [0.75]
    });
    assert.equal(result, candidate);
});

test('automatic screen analysis applies clipped-screen extension after refinement', () => {
    const source = fs.readFileSync(new URL('../decomposition.js', import.meta.url), 'utf8');
    assert.match(source, /Core\.extendClippedScreenCandidate\(refined/);
});

test('Sobel fallback finds a large white screen bounded by the image edges', () => {
    const W = 200, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 20; data[i + 1] = 25; data[i + 2] = 32; data[i + 3] = 255;
    }
    for (let y = 60; y < H; y++) {
        for (let x = 30; x < W; x++) {
            const i = (y * W + x) * 4;
            data[i] = 248; data[i + 1] = 248; data[i + 2] = 248;
        }
    }
    const candidate = core.detectScreenFromEdges({ width: W, height: H, data }, 1, {
        imageWidth: W, imageHeight: H, aspectRatios: [W / H]
    });
    assert.ok(candidate, 'the clipped bright screen should be found');
    assert.ok(Math.abs(candidate.bounds.x - 30) <= 2);
    assert.ok(Math.abs(candidate.bounds.y - 60) <= 2);
    assert.ok(Math.abs(candidate.bounds.width - 170) <= 2);
    assert.ok(Math.abs(candidate.bounds.height - 340) <= 2);
    assert.equal(candidate.edgeDetected, true);
});

test('Sobel fallback uses the right screen edge instead of an overflowing image edge', () => {
    const W = 200, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 20; data[i + 1] = 25; data[i + 2] = 32; data[i + 3] = 255;
    }
    for (let y = 80; y < H; y++) {
        for (let x = 20; x < 160; x++) {
            const i = (y * W + x) * 4;
            data[i] = 248; data[i + 1] = 248; data[i + 2] = 248;
        }
    }
    const candidate = core.detectScreenFromEdges({ width: W, height: H, data }, 1, {
        imageWidth: W, imageHeight: H, aspectRatios: [140 / 320]
    });
    assert.ok(candidate);
    assert.ok(Math.abs(candidate.bounds.x - 20) <= 2);
    assert.ok(Math.abs(candidate.bounds.width - 140) <= 2,
        `right edge should stop at the screen edge, got width ${candidate.bounds.width}`);
});

test('Sobel fallback rejects a blank image and a screen aspect it cannot match', () => {
    const W = 100, H = 200;
    const flat = new Uint8ClampedArray(W * H * 4).fill(255);
    assert.equal(core.detectScreenFromEdges({ width: W, height: H, data: flat }, 1, {
        imageWidth: W, imageHeight: H, aspectRatios: [0.5]
    }), null);
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 20; data[i + 1] = 20; data[i + 2] = 20; data[i + 3] = 255;
    }
    for (let y = 30; y < H; y++) for (let x = 15; x < W; x++) {
        const i = (y * W + x) * 4;
        data[i] = 250; data[i + 1] = 250; data[i + 2] = 250;
    }
    assert.equal(core.detectScreenFromEdges({ width: W, height: H, data }, 1, {
        imageWidth: W, imageHeight: H, aspectRatios: [0.75]
    }), null);
});

test('automatic screen analysis uses the Sobel fallback only when Vision candidates filter empty', () => {
    const source = fs.readFileSync(new URL('../decomposition.js', import.meta.url), 'utf8');
    assert.match(source, /if \(!selected\.length && session\.colorData\) \{[\s\S]*?Core\.detectScreenFromEdges\(/);
    assert.match(source, /const refined = session\.colorData && !candidate\.edgeDetected/);
});

function occludedBottomFixture({ restoreScreen = true, screenEnd = 400 } = {}) {
    const W = 250, H = 400;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 200; data[i + 1] = 120; data[i + 2] = 100; data[i + 3] = 255;
    }
    for (let y = 100; y < H; y++) {
        if (y >= 240 && (!restoreScreen || y < 320)) {
            for (let x = 0; x < W; x++) {
                const i = (y * W + x) * 4;
                data[i] = 200; data[i + 1] = 240; data[i + 2] = 80;
            }
            continue;
        }
        if (y >= screenEnd) continue;
        for (let x = 30; x < 190; x++) {
            const i = (y * W + x) * 4;
            data[i] = 20; data[i + 1] = 24; data[i + 2] = 28;
        }
    }
    const bounds = { x: 30, y: 100, width: 160, height: 140 };
    return {
        candidate: { bounds, points: core.rectPoints(bounds), aspect: 160 / 100 },
        imageData: { width: W, height: H, data }
    };
}

test('a wide button occluding the screen does not stop bottom extension; it extends to the image edge without aspect-completing', () => {
    const { candidate, imageData } = occludedBottomFixture();
    const result = core.extendClippedScreenCandidate(candidate, imageData, 1, {
        imageWidth: imageData.width, imageHeight: imageData.height,
        aspectRatios: [imageData.width / imageData.height]
    });
    assert.notEqual(result, candidate);
    assert.equal(result.clipped, true);
    assert.deepEqual([...result.clippedSides], ['bottom']);
    assert.ok(Math.abs(result.bounds.y - 100) < 1e-6);
    assert.ok(Math.abs(result.bounds.height - 300) < 1e-6,
        '图二: stop at the visible image bottom instead of aspect-completing');
    assert.ok(Math.abs(result.bounds.y + result.bounds.height - 400) < 1e-6);
    assert.ok(Math.abs(result.aspect - 160 / 300) < 1e-9);
});

test('after an occluder, the extension stops at the last strong screen row instead of the poster background', () => {
    const { candidate, imageData } = occludedBottomFixture({ screenEnd: 370 });
    const result = core.extendClippedScreenCandidate(candidate, imageData, 1, {
        imageWidth: imageData.width, imageHeight: imageData.height,
        aspectRatios: [imageData.width / imageData.height]
    });
    assert.notEqual(result, candidate);
    assert.equal(result.clipped, false);
    assert.equal(result.clippedSides, undefined);
    assert.ok(Math.abs(result.bounds.height - 270) < 1e-6,
        `should end at screen row 370, got bottom ${result.bounds.y + result.bounds.height}`);
});

test('a low-contrast gap that never returns to screen contrast is not extended', () => {
    const { candidate, imageData } = occludedBottomFixture({ restoreScreen: false });
    const result = core.extendClippedScreenCandidate(candidate, imageData, 1, {
        imageWidth: imageData.width, imageHeight: imageData.height,
        aspectRatios: [imageData.width / imageData.height]
    });
    assert.equal(result, candidate);
    assert.notEqual(result.clipped, true);
});

test('rotated edge fitting corrects a guide quad whose tilt differs from the real screen', () => {
    const W = 400, H = 500, cx = 200, cy = 250;
    const map = (angle, x, y) => ({
        x: cx + Math.cos(angle) * x - Math.sin(angle) * y,
        y: cy + Math.sin(angle) * x + Math.cos(angle) * y
    });
    const rect = (angle, hw, hh) => [
        map(angle, -hw, -hh), map(angle, hw, -hh),
        map(angle, hw, hh), map(angle, -hw, hh)
    ];
    const real = rect(2 * Math.PI / 180, 120, 150);
    const guide = rect(4 * Math.PI / 180, 120, 150);
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const v = core.pointInPolygon(x + 0.5, y + 0.5, real) ? 250 : 0;
            data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
        }
    }
    const refined = core.refineScreenCandidate({
        points: guide, bounds: core.boundsOfPoints(guide)
    }, { width: W, height: H, data }, 1);
    assert.equal(refined.rotatedTrimmed, true);
    refined.points.forEach((point, i) => {
        assert.ok(Math.hypot(point.x - real[i].x, point.y - real[i].y) < 3,
            `corner ${i} should follow the real 2° screen, not the 4° guide`);
    });
});

test('rotated edge fitting finds a dark-blue screen using the bezel run, not luminance contrast alone', () => {
    const W = 400, H = 500, cx = 200, cy = 250;
    const angle = 3 * Math.PI / 180;
    const map = (x, y) => ({
        x: cx + Math.cos(angle) * x - Math.sin(angle) * y,
        y: cy + Math.sin(angle) * x + Math.cos(angle) * y
    });
    const rect = (hw, hh) => [map(-hw, -hh), map(hw, -hh), map(hw, hh), map(-hw, hh)];
    const screen = rect(110, 140);
    const outer = rect(123, 155);
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const bezel = core.pointInPolygon(x + 0.5, y + 0.5, outer);
            const inScreen = core.pointInPolygon(x + 0.5, y + 0.5, screen);
            const color = inScreen ? [20, 27, 80] : bezel ? [0, 0, 0] : [240, 238, 236];
            data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
        }
    }
    const refined = core.refineScreenCandidate({
        points: outer, bounds: core.boundsOfPoints(outer)
    }, { width: W, height: H, data }, 1);
    assert.equal(refined.edgeFitted, true);
    refined.points.forEach((point, i) => {
        assert.ok(Math.hypot(point.x - screen[i].x, point.y - screen[i].y) < 3,
            `corner ${i} should be on the dark-blue display edge`);
    });
});

test('a white sticker over the top-left corner is bypassed by extrapolating the top and left edge lines', () => {
    const W = 400, H = 500, cx = 200, cy = 250;
    const angle = 3 * Math.PI / 180;
    const map = (x, y) => ({
        x: cx + Math.cos(angle) * x - Math.sin(angle) * y,
        y: cy + Math.sin(angle) * x + Math.cos(angle) * y
    });
    const rect = (hw, hh) => [map(-hw, -hh), map(hw, -hh), map(hw, hh), map(-hw, hh)];
    const screen = rect(110, 140);
    const outer = rect(123, 155);
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const bezel = core.pointInPolygon(x + 0.5, y + 0.5, outer);
            const inScreen = core.pointInPolygon(x + 0.5, y + 0.5, screen);
            const color = inScreen ? [20, 27, 80] : bezel ? [0, 0, 0] : [240, 238, 236];
            data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
            if (Math.hypot(x + 0.5 - screen[0].x, y + 0.5 - screen[0].y) < 45) {
                data[i] = 240; data[i + 1] = 238; data[i + 2] = 236;
            }
        }
    }
    const refined = core.refineScreenCandidate({
        points: outer, bounds: core.boundsOfPoints(outer)
    }, { width: W, height: H, data }, 1);
    assert.equal(refined.edgeFitted, true);
    refined.points.forEach((point, i) => {
        assert.ok(Math.hypot(point.x - screen[i].x, point.y - screen[i].y) < 4,
            `corner ${i} should be recovered by the top/left line intersection`);
    });
});

test('a near-rectangular 2D screen gets a soft perpendicularity prior on its top edge', () => {
    const W = 400, H = 500;
    const screen = [
        { x: 100, y: 100 }, { x: 299.84, y: 97 },
        { x: 315.13, y: 388.73 }, { x: 115.68, y: 399.18 }
    ];
    const center = { x: 207.66, y: 246.23 };
    const outer = screen.map(p => ({ x: center.x + (p.x - center.x) * 1.1, y: center.y + (p.y - center.y) * 1.1 }));
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const inScreen = core.pointInPolygon(x + 0.5, y + 0.5, screen);
            const bezel = core.pointInPolygon(x + 0.5, y + 0.5, outer);
            const color = inScreen ? [20, 27, 80] : bezel ? [0, 0, 0] : [240, 238, 236];
            data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
        }
    }
    const fit = core.fitRotatedScreenEdges({ points: outer }, { width: W, height: H, data }, 1);
    assert.ok(fit);
    assert.equal(fit.planarAdjusted, true);
    const topSlope = (fit.points[1].y - fit.points[0].y) / (fit.points[1].x - fit.points[0].x);
    // The measured top was -0.015; vertical sides ask for about -0.0524.
    assert.ok(topSlope < -0.04, `top slope should be pulled toward perpendicular, got ${topSlope}`);
    assert.ok(Math.abs(topSlope + 0.0524) < 0.01);
});

test('a clearly perspective trapezoid is not forced into a right-angled rectangle', () => {
    const W = 500, H = 500;
    const screen = [
        { x: 80, y: 100 }, { x: 280, y: 100 },
        { x: 330, y: 400 }, { x: 30, y: 400 }
    ];
    const center = { x: 180, y: 250 };
    const outer = screen.map(p => ({ x: center.x + (p.x - center.x) * 1.06, y: center.y + (p.y - center.y) * 1.06 }));
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const inScreen = core.pointInPolygon(x + 0.5, y + 0.5, screen);
            const bezel = core.pointInPolygon(x + 0.5, y + 0.5, outer);
            const color = inScreen ? [20, 27, 80] : bezel ? [0, 0, 0] : [240, 238, 236];
            data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
        }
    }
    const fit = core.fitRotatedScreenEdges({ points: outer }, { width: W, height: H, data }, 1);
    assert.ok(fit);
    assert.equal(fit.planarAdjusted, false);
    const topSlope = (fit.points[1].y - fit.points[0].y) / (fit.points[1].x - fit.points[0].x);
    assert.ok(Math.abs(topSlope) < 0.02, `perspective top should remain its measured slope, got ${topSlope}`);
});

test('stacked top/bottom screen halves from the creators screenshot merge into one full screen candidate', () => {
    const W = 1320, H = 2868;
    // Actual Vision rectangles: the video area above and the Comments sheet
    // below (both ~26% of the image and not independently screen-shaped).
    const top = [
        { x: 179.61574137210846, y: 598.7035746574402 },
        { x: 1137.4234628677368, y: 598.7519524097443 },
        { x: 1140.9698009490967, y: 1640.3826538324356 },
        { x: 171.17031276226044, y: 1645.5082168579102 }
    ];
    const bottom = [
        { x: 182.87238657474518, y: 1617.3699724674225 },
        { x: 1128.2848405838013, y: 1614.3720048666 },
        { x: 1130.43865442276, y: 2661.8893000781536 },
        { x: 186.07437014579773, y: 2663.3491372168064 }
    ];
    const ratios = [0.46, 0.4603, 0.4621, 0.4622, 0.5625, 0.625,
        0.6985, 0.7035, 0.7496, 0.75, 0.8387];
    const result = core.filterScreenCandidates([
        { confidence: 1, points: bottom }, { confidence: 1, points: top }
    ], { imageWidth: W, imageHeight: H, aspectRatios: ratios });
    assert.equal(result.length, 1, 'the two halves must become one screen, not two captures');
    assert.ok(Array.isArray(result[0].mergedFrom) && result[0].mergedFrom.length === 2);
    assert.ok(Math.abs(result[0].bounds.x - 179.62) < 1);
    assert.ok(Math.abs(result[0].bounds.y - 598.70) < 1);
    assert.ok(Math.abs(result[0].bounds.width - 957.81) < 1);
    assert.ok(Math.abs(result[0].bounds.height - 2064.65) < 1);
    assert.ok(Math.abs(result[0].aspect - 0.4608) < 0.01);
});

test('a clipped screen still measures its visible rounded corners instead of using the device fallback', () => {
    const W = 300, H = 500;
    const l = 20, t = 20, w = 260, h = 460, radius = 45;
    const data = new Uint8ClampedArray(W * H * 4);
    const polygon = [];
    const addQuad = (p0, c, p1) => {
        for (let i = 0; i < 24; i++) {
            const u = i / 24, omu = 1 - u;
            polygon.push({
                x: omu * omu * p0[0] + 2 * omu * u * c[0] + u * u * p1[0],
                y: omu * omu * p0[1] + 2 * omu * u * c[1] + u * u * p1[1]
            });
        }
    };
    addQuad([l + radius, t], [l, t], [l, t + radius]);
    addQuad([l, t + h - radius], [l, t + h], [l + radius, t + h]);
    addQuad([l + w - radius, t + h], [l + w, t + h], [l + w, t + h - radius]);
    addQuad([l + w, t + radius], [l + w, t], [l + w - radius, t]);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const inside = core.pointInPolygon(x + 0.5, y + 0.5, polygon);
            data[i] = inside ? 200 : 30;
            data[i + 1] = inside ? 180 : 40;
            data[i + 2] = inside ? 150 : 50;
            data[i + 3] = 255;
        }
    }
    const measured = core.measureScreenCornerRadius({
        bounds: { x: l, y: t, width: w, height: h + 200 }, aspect: w / (h + 200),
        clipped: true, clippedSides: ['bottom']
    }, { width: W, height: H, data }, 1, 7);
    assert.ok(Math.abs(measured - radius) <= 5,
        `clipped screen should still measure ~${radius}, got ${measured}`);
    assert.notEqual(measured, 7);
});

test('automatic screen analysis measures the corner radius even when the screen is clipped', () => {
    const source = fs.readFileSync(new URL('../decomposition.js', import.meta.url), 'utf8');
    assert.match(source, /const cornerRadius = session\.colorData && screenCandidate\.rectified\s*\n?\s*\? Core\.measureScreenCornerRadius\(/);
    assert.doesNotMatch(source, /cornerRadius = session\.colorData && screenCandidate\.rectified && !screenCandidate\.clipped/);
});

test('Decompose capture handles use the smaller 9px square after screen detection', () => {
    const source = fs.readFileSync(new URL('../decomposition.js', import.meta.url), 'utf8');
    assert.match(source, /const size = 4\.5 \/ Math\.max\(session\.displayScale, 0\.0001\);/);
    assert.doesNotMatch(source, /const size = 7 \/ Math\.max\(session\.displayScale, 0\.0001\);/);
});

test('landscape screen aspect snapping can reach the device boundary beyond the old work bounds', () => {
    const ratio = 2868 / 1320;
    const x = 176.17714285714285, y = 764.1171428571429;
    const height = 829.6714285714286;
    const rightEdge = x + height * ratio;
    const rect = { x, y, width: rightEdge - x - 3, height };
    const tightBounds = { left: -330, right: 1650, top: -717, bottom: 3585 };
    const dragRoom = { left: -330 - 2868, right: 1650 + 2868, top: -717 - 2868, bottom: 3585 + 2868 };
    assert.equal(core.snapAspectEdge(rect, 'e', ratio, 10, tightBounds), null,
        'the old workBounds stopped the edge before the landscape boundary');
    const snapped = core.snapAspectEdge(rect, 'e', ratio, 10, dragRoom);
    assert.ok(snapped);
    assert.ok(Math.abs(snapped.edge - rightEdge) < 1e-6);
    assert.ok(Math.abs(snapped.rect.height - height) < 1e-6);
    assert.ok(Math.abs(snapped.rect.width - height * ratio) < 1e-6);
    assert.equal(core.snapAspectEdge(rect, 'e', 1320 / 2868, 10, dragRoom), null,
        'portrait ratio should not match a landscape-sized edge');
});

test('Decompose aspect snapping tries the reciprocal orientation and resize drags use the wider dragBounds', () => {
    const source = fs.readFileSync(new URL('../decomposition.js', import.meta.url), 'utf8');
    assert.match(source, /const sourceAspect = session\.width \/ session\.height;\s*\n\s*const ratios = \[sourceAspect\];\s*\n\s*if \(Math\.abs\(sourceAspect - 1\) > 1e-6\) ratios\.push\(1 \/ sourceAspect\);/);
    assert.match(source, /eventPoint\(event, drag\.mode === 'resize' \? dragBounds\(\) : undefined\)/);
    assert.match(source, /function dragBounds\(\) \{[\s\S]*?const extra = Math\.max\(session\.width, session\.height\);/);
});
