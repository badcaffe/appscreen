import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

function fn(name, nextMarker) {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `${name} exists`);
    const end = nextMarker ? app.indexOf(nextMarker, start) : app.length;
    return app.slice(start, end > start ? end : app.length);
}

test('the shared language selector carries its settings gear beside the capsule', () => {
    const bar = fn('buildAppLanguageSelector', '\n// The screenshots workspace');
    assert.match(bar, /className = 'metadata-lang-settings'/);
    assert.match(bar, /openLanguagesModal\(\)/, 'the gear opens the Project Languages window');
    assert.match(bar, /t\('Edit Languages\.\.\.'\)/, 'it reuses the Edit Languages action title');
    // Borderless icon button in the refresh-cw style, pushed to the far
    // right; order keeps it last when status spans are appended later.
    assert.match(css, /\.metadata-lang-settings\s*\{[^{}]*margin-left:\s*auto/);
    assert.match(css, /\.metadata-lang-settings\s*\{[^{}]*order:\s*10/);
    assert.match(css, /\.metadata-lang-settings\s*\{[^{}]*border:\s*0[^{}]*background:\s*transparent/);
});

test('the app-toolbar language slot is only filled on the Release metadata page', () => {
    const render = fn('renderAppToolbarLanguage', '\n// Backwards-compatible UI refresh hooks');
    assert.match(render, /slot\.innerHTML = '';/);
    assert.match(render, /gallerySubpage !== 'release'/, 'App Information keeps the slot empty');
    assert.match(render, /metadataSelectedLocale = loc;/);
    assert.ok(!app.includes('language-menu-items'), 'the old dropdown list is gone');
    assert.ok(!app.includes('language-btn-label'), 'the old dropdown label is gone');
});

test('the release form opens with a clear top margin above App Name', () => {
    assert.match(css, /body\.metadata-release-active \.metadata-form\s*\{[^{}]*padding-top:\s*20px/);
});
