import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

test('the pending section renders a Confirm all button wired to the batch confirm', () => {
    assert.match(app, /className = 'gallery-pending-head'/);
    assert.match(app, /className = 'gallery-btn gallery-pending-confirm'/);
    assert.match(app, /confirmAllBtn\.textContent = t\('Confirm all'\)/);
    assert.match(app, /confirmAllBtn\.addEventListener\('click', confirmAllPendingGalleryFiles\)/);
    assert.match(css, /\.gallery-pending-head\s*\{[^{}]*justify-content:\s*space-between/);
});

test('confirmAllPendingGalleryFiles keeps each pending image\'s language', () => {
    const start = app.indexOf('async function confirmAllPendingGalleryFiles()');
    assert.ok(start >= 0, 'confirmAllPendingGalleryFiles exists');
    const body = app.slice(start, app.indexOf('\nfunction showGalleryLabelMenu', start));
    assert.match(body, /for \(const f of galleryPendingFiles\(\)\)/);
    assert.match(body, /groups\.has\(f\.locale\)/);
    assert.match(body, /groups\.get\(f\.locale\)\.push\(f\)/);
    assert.match(body, /setGalleryLanguageForFiles\(files, locale, \{ confirmPending: true \}\)/);
});

test('only the explicit confirm-all path may batch pending images', () => {
    const start = app.indexOf('async function setGalleryLanguageForFiles(');
    assert.ok(start >= 0);
    const header = app.slice(start, app.indexOf('\n{', start) + 2);
    assert.match(header, /opts/);
    const guard = app.slice(start, start + 800);
    assert.match(guard, /files\.length === 1 \|\| !\!\(opts && opts\.confirmPending\)/);
});

test('the pending language menu only shows the original-language line', () => {
    assert.match(app, /t\('Original language: \{lang\}'/);
    assert.ok(!app.includes("t('The image content changed. Original language: {lang}'"));
    assert.match(zh, /'Original language: \{lang\}': '原语言：\{lang\}'/);
    assert.match(zh, /'Confirm all': '全部确认'/);
});
