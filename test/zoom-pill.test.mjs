// The canvas and Decompose zoom pills share the same sizing/icon markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

function cssBlock(selector) {
    const start = css.indexOf(selector + ' {');
    assert.ok(start >= 0, `missing CSS block for ${selector}`);
    const end = css.indexOf('}', start);
    return css.slice(start, end + 1);
}

test('zoom pill capsule and controls use the enlarged shared sizing', () => {
    const pill = cssBlock('.canvas-zoom-pill');
    assert.match(pill, /gap: 2px/);
    assert.match(pill, /border-radius: 18px/);
    assert.match(pill, /padding: 3px/);

    const button = cssBlock('.zoom-pill-btn');
    assert.match(button, /width: 30px/);
    assert.match(button, /height: 30px/);
    assert.match(css, /\.zoom-pill-btn svg \{\s*width: 14px;\s*height: 14px;/);

    const level = cssBlock('.zoom-pill-level');
    assert.match(level, /min-width: 70px/);
    assert.match(level, /height: 30px/);
    assert.match(level, /font-size: calc\(13px \* var\(--ui-font-scale, 1\)\)/);

    const sep = cssBlock('.zoom-pill-sep');
    assert.match(sep, /height: 20px/);
});

test('both Fit Screen buttons use the Lucide fullscreen icon', () => {
    for (const id of ['canvas-zoom-fit-btn', 'decomposition-zoom-fit']) {
        const start = index.indexOf(`id="${id}"`);
        assert.ok(start >= 0, `missing ${id}`);
        const end = index.indexOf('</button>', start);
        const markup = index.slice(start, end);
        assert.ok(markup.includes('viewBox="0 0 24 24"'), `${id} should keep the Lucide 24px viewBox`);
        assert.ok(markup.includes('M3 7V5a2 2 0 0 1 2-2h2'), `${id} is missing the Lucide fullscreen corner path`);
        assert.ok(markup.includes('<rect width="10" height="8" x="7" y="8" rx="1"/>'),
            `${id} is missing the Lucide fullscreen centre rect`);
        assert.ok(!markup.includes('M15 3h6v6'), `${id} still uses the old diagonal expand icon`);
    }
});
