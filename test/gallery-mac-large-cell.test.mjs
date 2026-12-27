import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

function readFunction(name) {
    const start = app.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const end = app.indexOf('\n}', start);
    assert.ok(end > start, `${name} has a complete body`);
    return app.slice(start, end + 2);
}

test('Mac captures use the same large 2×2 gallery cell as iPhone Duo', () => {
    const usesLargeCell = new Function(
        `${readFunction('galleryCardUsesLargeCell')}\nreturn galleryCardUsesLargeCell;`
    )();
    assert.equal(usesLargeCell('mac'), true);
    assert.equal(usesLargeCell('iphone-duo'), true);
    assert.equal(usesLargeCell('ipad-13'), true);
    assert.equal(usesLargeCell('iphone-16-17-18-pro'), false);
    assert.equal(usesLargeCell('other'), false);
    assert.equal(usesLargeCell(''), false);
});

test('the gallery card and layout treat the large-cell flag as one image per block', () => {
    assert.match(app, /card\.dataset\.tablet = galleryCardUsesLargeCell\(f\.group\) \? '1' : '0'/);
    assert.match(app, /if \(isTablet\(first\)\)[\s\S]*?gridColumn = \(col \+ 1\) \+ ' \/ span 2'/);
    assert.match(app, /if \(isTablet\(first\)\)[\s\S]*?gridRow = \(bandTop \+ 1\) \+ ' \/ span 2'/);
    assert.match(css, /\.gallery-card\[data-tablet="1"\] \.gallery-card-thumb\s*\{[^{}]*display:\s*flex/);
});
