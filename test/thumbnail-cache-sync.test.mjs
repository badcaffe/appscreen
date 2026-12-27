import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('the selected-only thumbnail pass also updates the per-shot cache', () => {
    const start = app.indexOf("if (selectedOnly !== false && isActive && main.width > 0) {");
    assert.ok(start >= 0, 'selected-row fast path exists');
    const end = app.indexOf('if (selectedOnly === true && !isActive)', start);
    const branch = app.slice(start, end);
    assert.match(branch, /const cached = cachedThumbCanvas\(shot, dims\)/);
    assert.match(branch, /cc\.clearRect\(0, 0, w, h\)/);
    assert.match(branch, /cc\.drawImage\(main, 0, 0, w, h\)/);
});

test('updateCanvas snapshots the active thumbnail cache before the debounce', () => {
    assert.match(app, /function cacheActiveThumbFromMain\(\) \{[\s\S]*?cc\.drawImage\(main, 0, 0, cached\.width, cached\.height\);/);
    assert.match(app, /cacheActiveThumbFromMain\(\);\s*\n\s*updateScreenshotListTitles\(\);\s*\n\s*scheduleThumbnailRefresh\(true\);/);
});

test('IDB hydration only fills rows that have no fresh in-memory thumbnail', () => {
    assert.match(app, /if \(!_thumbCanvasCache\.has\(shot\)\) hydrateThumbFromIdb\(thumbCanvas2/);
    assert.match(app, /if \(!_thumbCanvasCache\.has\(screenshot\)\) hydrateThumbFromIdb\(thumbCanvas/);
});
