// Regression guards for text/mockup dragging:
// - text objects use the same alignment-guide set as mockups;
// - text-block guides are removed on release;
// - 3D composition does not re-allocate its WebGL target every drag frame;
// - the 250ms state-save debounce cannot land on the main thread mid-drag.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appSource = fs.readFileSync(new URL('../../app.js', import.meta.url), 'utf8');
const threeSource = fs.readFileSync(new URL('../../three-renderer.js', import.meta.url), 'utf8');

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

test('text elements and text blocks draw the full mockup alignment-guide set', () => {
    const drawGuides = extractFunction(appSource, 'drawSnapGuides');
    assert.match(drawGuides, /if \(draggingElement\)[\s\S]*?const rect[\s\S]*?computeDeviceGuides\(rect, dims\)/);
    assert.match(drawGuides, /else if \(draggingTextBlock\)[\s\S]*?getTextBlockRects\(dims\)[\s\S]*?computeDeviceGuides\(rect, dims\)/);
});

test('text block moves repaint guides and release hides them', () => {
    const move = extractFunction(appSource, 'applyTextBlockMove');
    assert.match(move, /updateCanvas\(\);\s*drawSnapGuides\(\);/);
    const clearDrag = extractFunction(appSource, 'clearDrag');
    assert.match(clearDrag, /if \(draggingTextBlock\)[\s\S]*?setSnapGuideVisibility\(false, false\)[\s\S]*?draggingTextBlock = null/);
});

test('selecting a canvas headline/subheadline switches the sidebar to Text', () => {
    const fn = extractFunction(appSource, 'selectTextBlock');
    assert.match(fn, /\.app-toolbar \.tab\[data-tab="text"\]/);
    assert.match(fn, /!textTab\.classList\.contains\('active'\)\) textTab\.click\(\)/);
});

test('clicking bare canvas clears selection and switches the sidebar to Canvas', () => {
    const fn = extractFunction(appSource, 'clearCanvasSelection');
    assert.match(fn, /\.app-toolbar \.tab\[data-tab="background"\]/);
    assert.match(fn, /!canvasTab\.classList\.contains\('active'\)\) canvasTab\.click\(\)/);
});

test('selecting a mockup switches the sidebar to Mockups', () => {
    const fn = extractFunction(appSource, 'selectCanvasPlacement');
    assert.match(fn, /\.app-toolbar \.tab\[data-tab="screenshot"\]/);
    assert.match(fn, /!mockupsTab\.classList\.contains\('active'\)\) mockupsTab\.click\(\)/);
});

test('3D renderers keep their target size instead of resizing twice per frame', () => {
    for (const name of ['renderThreeJSToCanvas', 'renderThreeJSForScreenshot']) {
        const fn = extractFunction(threeSource, name);
        assert.equal((fn.match(/threeRenderer\.setSize\(/g) || []).length, 1,
            `${name} must only call setSize behind the target-size cache check`);
        assert.match(fn, /threeRenderer\.domElement\.width !== renderW/);
        assert.doesNotMatch(fn, /width:\s*400,\s*height:\s*700/,
            `${name} must not restore the old 400x700 buffer after rendering`);
    }
    // The old half-resolution drag draft forced a renderer resize on drag
    // start/end. Full-resolution frames are now cheap enough to use directly.
    assert.doesNotMatch(appSource, /__draft3DCanvas/);
});

test('state-save debounce defers while a pointer drag is active', () => {
    const fn = extractFunction(appSource, 'scheduleStateSave');
    assert.match(fn, /window\.__isUiDragActive\(\)/);
    assert.match(fn, /scheduleStateSave\(\);\s*return;/);
});

test('pure canvas selection changes skip the project-wide state save', () => {
    for (const name of ['selectTextBlock', 'selectCanvasPlacement', 'clearCanvasSelection']) {
        const fn = extractFunction(appSource, name);
        assert.match(fn, /updateCanvas\(\{ skipStateSave: true \}\)/,
            `${name} is a selection-only update and must not schedule saveState`);
    }
    assert.equal((appSource.match(/if \(needsRedraw\) updateCanvas\(\{ skipStateSave: true \}\);/g) || []).length, 2,
        'element/popout selection redraws must skip state saves');
    assert.match(extractFunction(appSource, 'clearDrag'), /updateCanvas\(\{ skipStateSave: true \}\)/,
        'removing the selection guide is not a content change');
    assert.match(threeSource, /const endCanvasDrag = [\s\S]*?updateCanvas\(\{ skipStateSave: true \}\)/,
        'mockup pointerup without movement must not schedule a save');
    // A real move still has to persist the new position.
    assert.match(extractFunction(appSource, 'applyDragMove'), /updateCanvas\(\);/);
    assert.match(extractFunction(appSource, 'applyTextBlockMove'), /updateCanvas\(\);/);
});

test('selection overlay sync is event-driven instead of a perpetual 60fps redraw', () => {
    const fn = extractFunction(appSource, 'scheduleSelectionOverlaySync');
    assert.match(fn, /if \(_selectionOverlayRaf \|\| _selectionOverlayDrawing\) return;/);
    assert.match(fn, /_selectionOverlayRaf = requestAnimationFrame\(\(\) => \{/);
    assert.match(fn, /try \{\s*drawSelectionOverlay\(\);\s*\} finally \{\s*_selectionOverlayDrawing = false;/);
    const codeOnly = fn.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(codeOnly, /requestAnimationFrame\(tick\)|lastViewKey/,
        'a fresh rAF closure used to reset lastViewKey and redraw the whole overlay every frame');
    assert.match(appSource, /window\.addEventListener\('scroll', \(\) => scheduleSelectionOverlaySync\(\), true\)/);
    assert.match(appSource, /window\.addEventListener\('resize', \(\) => scheduleSelectionOverlaySync\(\)\)/);
    assert.match(appSource, /new ResizeObserver\(\(\) => scheduleSelectionOverlaySync\(\)\)[\s\S]*?observe\(canvas\)/);
    assert.match(appSource, /if \(canvasArea\) selectionOverlayViewObserver\.observe\(canvasArea\)/);
    assert.match(appSource, /function applyCanvasZoom\(\) \{[\s\S]*?scheduleSelectionOverlaySync\(\);/);
});

test('asset-load and 3D crossfade redraws do not schedule autosaves', () => {
    // Switching screenshots loads a model / crossfades / loads frames. Those
    // callbacks only repaint the view; they must not schedule the next
    // .deer save (which used to land right as the user started clicking).
    assert.ok((threeSource.match(/updateCanvas\(\{ skipStateSave: true \}\)/g) || []).length >= 6,
        'model load, adoptModel, crossfade, cached model and drag settle redraws must skip state saves');
    assert.match(threeSource, /adoptModel[\s\S]*?updateCanvas\(\{ skipStateSave: true \}\)/);
    assert.match(threeSource, /const step = \(now\) => \{[\s\S]*?updateCanvas\(\{ skipStateSave: true \}\)/);
    assert.match(threeSource, /loadCachedPhoneModel\(screenshotDeviceType\)\.then[\s\S]*?updateCanvas\(\{ skipStateSave: true \}\)/);
    assert.match(appSource, /deviceFrameMetaByPath = byPath;\s*\n\s*if \(typeof updateCanvas === 'function'\) updateCanvas\(\{ skipStateSave: true \}\);/);
    assert.match(appSource, /img\.onload = \(\) => \{\s*\n\s*if \(typeof updateCanvas === 'function'\) updateCanvas\(\{ skipStateSave: true \}\);\s*\n\s*scheduleThumbnailRefresh\(false\);/);
});
