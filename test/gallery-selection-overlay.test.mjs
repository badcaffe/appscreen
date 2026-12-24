// Regression guard: the canvas selection frame must not leak into the
// Gallery / Account pages. The selection SVG is a body-level fixed overlay
// (outside .canvas-area), so the mode CSS that hides the canvas cannot hide
// it; WebKit keeps painting its stale viewBox over the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

function extractFunction(source, name) {
    const match = new RegExp('\\n[ \\t]*function ' + name + '\\(').exec(source);
    assert.ok(match, `function ${name}() not found`);
    const start = match.index + 1;
    const brace = source.indexOf('{', start);
    let depth = 0;
    for (let i = brace; i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start + 1, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}()`);
}

test('leaving the canvas view hides the body-level selection overlay', () => {
    const hide = extractFunction(appSource, 'hideCanvasSelectionOverlay');
    assert.match(hide, /canvas-selection-overlay/);
    assert.match(hide, /\.style\.display = 'none'/);
    assert.match(hide, /\.innerHTML = ''/);

    const gallery = extractFunction(appSource, 'setGalleryMode');
    // The helper call has to sit in the `on` branch — not the else branch.
    const onBranch = gallery.slice(gallery.indexOf('if (on) {'), gallery.indexOf('} else {'));
    assert.match(onBranch, /hideCanvasSelectionOverlay\(\);/,
        'entering Gallery hides the selection overlay explicitly');

    const account = extractFunction(appSource, 'setAccountPage');
    const accountOn = account.slice(account.indexOf('if (on) {'), account.indexOf('} else if'));
    assert.match(accountOn, /hideCanvasSelectionOverlay\(\);/,
        'entering the account page hides the selection overlay too');
});

test('drawSelectionOverlay refuses to paint while Gallery/Account owns the canvas', () => {
    const draw = extractFunction(appSource, 'drawSelectionOverlay');
    const guard = draw.match(/if \(galleryActive \|\| accountPageActive\) \{([\s\S]*?)\}/);
    assert.ok(guard, 'drawSelectionOverlay has the gallery/account guard');
    assert.match(guard[1], /hideCanvasSelectionOverlay\(\);\s*return;/);
    // Guard must run before geometry is computed: the hidden canvas gives
    // a 0×0 rect and WebKit still paints the old viewBox.
    assert.ok(draw.indexOf('if (galleryActive || accountPageActive)') < draw.indexOf('getCanvasDimensions()'),
        'the guard runs before the selection geometry is measured');
});

test('returning to the account-page exit repaints the selection frame', () => {
    const account = extractFunction(appSource, 'setAccountPage');
    assert.match(account, /else if \(typeof drawSelectionOverlay === 'function'\) \{[\s\S]*?drawSelectionOverlay\(\);/,
        'leaving the account page restores selection chrome (updateCanvas is not always called)');
});
