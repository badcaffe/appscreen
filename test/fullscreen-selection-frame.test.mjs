// Frameless + Full Screen mockups have no resize/rotate handles; their
// selection frame fills the canvas and follows its rounded outline.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

function extractFunction(name) {
    const start = appSource.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `function ${name} not found`);
    const brace = appSource.indexOf('{', start);
    let depth = 0;
    for (let i = brace; i < appSource.length; i++) {
        if (appSource[i] === '{') depth++;
        else if (appSource[i] === '}' && --depth === 0) return appSource.slice(start, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}`);
}

test('frameless + fullscreen is recognized as the edge-hugging selection state', () => {
    const helper = extractFunction('isFullscreenFramelessSelection');
    assert.match(helper, /if \(!selectedDevice\) return false/);
    assert.match(helper, /placement\.deviceClass === 'none' && placement\.fullscreen/);
    assert.match(extractFunction('getSelectionHandles'), /if \(isFullscreenFramelessSelection\(\)\) return \[\]/);
});

test('frameless + fullscreen selection frame hugs and rounds to the canvas and is thicker', () => {
    const fn = extractFunction('drawSelectionOverlay');
    assert.match(fn, /const fullscreenFrameless = isFullscreenFramelessSelection\(\)/);
    assert.match(fn, /\{ x: 0, y: 0, w: dims\.width, h: dims\.height, rotation: 0 \}/);
    assert.match(fn, /strokeW = Math\.max\(1, 3 \/ scale\)/);
    assert.match(fn, /borderTopLeftRadius/);
    assert.match(fn, /frameRadius = Math\.max\(12, \.\.\.cssRadii\) \/ baseScale/);
    assert.match(fn, /frameEl\.setAttribute\('rx', frameRadius\)/);
    assert.match(fn, /frameEl\.setAttribute\('ry', frameRadius\)/);
    assert.match(fn, /fullscreenFrameless\s*\?\s*'none'/,
        'the fullscreen frameless frame must be a solid line');
});

test('ordinary selections keep the original thin square frame and handles', () => {
    const fn = extractFunction('drawSelectionOverlay');
    assert.match(fn, /let strokeW = Math\.max\(1, 1\.5 \/ scale\)/);
    assert.match(fn, /let frameRadius = 0/);
    assert.match(fn, /: rect;/);
    assert.match(fn, /if \(rotation\) \{\s*frameEl\.setAttribute\('transform', `rotate\(\$\{rotation\}/);
});
