// Decomposer corner-radius regression: after a user manually moves a screen
// boundary (e.g. raises the top edge), the automatic radius belongs to the
// OLD bounds. It must be measured again against the new bounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import core from '../decomposition-core.js';

const decompositionSource = fs.readFileSync(new URL('../decomposition.js', import.meta.url), 'utf8');

function makeRoundedScreen(W, H, l, t, w, h, radius) {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const px = x + 0.5, py = y + 0.5;
        const cx = Math.max(l + radius, Math.min(l + w - radius, px));
        const cy = Math.max(t + radius, Math.min(t + h - radius, py));
        const skipsCorner = (px < l + radius || px > l + w - radius) &&
            (py < t + radius || py > t + h - radius);
        const inside = !skipsCorner || ((px - cx) ** 2 + (py - cy) ** 2 <= radius * radius);
        data[i] = inside ? 200 : 30;
        data[i + 1] = inside ? 180 : 40;
        data[i + 2] = inside ? 150 : 50;
        data[i + 3] = 255;
    }
    return { width: W, height: H, data };
}

test('raising a cropped top edge re-measures the larger true screen corner radius', () => {
    const R = 90;
    const imageData = makeRoundedScreen(600, 1000, 40, 80, 520, 840, R);
    const image = { width: imageData.width, height: imageData.height, data: imageData.data };
    const initial = { x: 40, y: 120, width: 520, height: 800 }; // top 40px too low
    const corrected = { x: 40, y: 80, width: 520, height: 840 };
    const before = core.measureScreenCornerRadius(
        { bounds: initial, aspect: initial.width / initial.height }, image, 1, 0);
    const after = core.measureScreenCornerRadius(
        { bounds: corrected, aspect: corrected.width / corrected.height }, image, 1, 0);
    assert.ok(before + 30 < after, `expected larger radius after fixing top: ${before} -> ${after}`);
    assert.ok(Math.abs(after - R) <= 12, `${after} should approximate the ${R}px corner`);
});

test('manual rect resize re-fits auto radius against the new bounds', () => {
    assert.match(decompositionSource, /if \(drag\.mode === 'resize'\) refitCaptureCornerRadius\(capture\);/);
    assert.match(decompositionSource, /Core\.measureScreenCornerRadius\(\s*candidate, session\.colorData\.imageData, session\.colorData\.scale, fallback\)/);

    const match = /function refitCaptureCornerRadius\(capture\)\s*\{/.exec(decompositionSource);
    assert.ok(match, 'refitCaptureCornerRadius not found');
    const brace = decompositionSource.indexOf('{', match.index);
    let depth = 0, end = brace;
    for (; end < decompositionSource.length; end++) {
        if (decompositionSource[end] === '{') depth++;
        else if (decompositionSource[end] === '}') {
            depth--;
            if (depth === 0) break;
        }
    }
    const fnSource = decompositionSource.slice(match.index, end + 1);
    let measuredCandidate = null;
    const Core = {
        suggestScreenCornerRadius: () => 20,
        measureScreenCornerRadius: (candidate, data, scale, fallback) => {
            measuredCandidate = { candidate, data, scale, fallback };
            return 77;
        }
    };
    const session = { colorData: { imageData: {}, scale: 0.5 } };
    const refit = new Function('Core', 'session', 'deviceDimensions',
        fnSource + '\nreturn refitCaptureCornerRadius;')(Core, session, {});
    const capture = { kind: 'rect', rect: { x: 10, y: 20, width: 300, height: 500 }, cornerRadius: 12 };
    assert.equal(refit(capture), true);
    assert.equal(capture.cornerRadius, 77);
    assert.deepEqual(measuredCandidate.candidate.bounds, capture.rect);
    assert.equal(measuredCandidate.scale, 0.5);

    const manual = { ...capture, cornerRadius: 12, cornerRadiusManual: true };
    assert.equal(refit(manual), false);
    assert.equal(manual.cornerRadius, 12);
    assert.match(decompositionSource, /capture\.cornerRadiusManual = true;/,
        'editing the slider must mark the radius as a manual override');
});
