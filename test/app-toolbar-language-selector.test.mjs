import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

function fn(name, nextMarker) {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `${name} exists`);
    const end = nextMarker ? app.indexOf(nextMarker, start) : app.length;
    return app.slice(start, end > start ? end : app.length);
}

test('the workspace title is pinned to the left of the app toolbar', () => {
    assert.match(css, /\.app-toolbar-center\s*\{[^{}]*justify-content:\s*flex-start/);
    assert.match(css, /\.canvas-statusbar\s*\{[^{}]*justify-content:\s*flex-start/);
    assert.match(css, /\.canvas-statusbar\s*\{[^{}]*padding-left:\s*0/);
});

test('the shared language selector is centred on the app-toolbar row', () => {
    const toolbar = index.slice(index.indexOf('<div class="app-toolbar"'), index.indexOf('<button class="sidebar-toggle-btn"'));
    assert.match(toolbar, /<div class="app-toolbar-language" id="app-toolbar-language"><\/div>/);
    const slotAt = toolbar.indexOf('id="app-toolbar-language"');
    const rightAt = toolbar.indexOf('<div class="app-toolbar-right"');
    const centerAt = toolbar.indexOf('<div class="app-toolbar-center"');
    assert.ok(centerAt >= 0 && centerAt < slotAt && slotAt < rightAt,
        'the selector slot is a direct child between the title and the right-hand controls');

    assert.match(css, /\.app-toolbar\s*\{[^{}]*display:\s*grid/);
    assert.match(css, /\.app-toolbar\s*\{[^{}]*grid-template-columns:\s*minmax\(0, 1fr\) auto minmax\(0, 1fr\)/);
    assert.match(css, /\.app-toolbar-center\s*\{[^{}]*grid-column:\s*1/);
    assert.match(css, /\.app-toolbar-language\s*\{[^{}]*grid-column:\s*2/);
    assert.match(css, /\.app-toolbar-right\s*\{[^{}]*grid-column:\s*3[^{}]*justify-self:\s*end/);
});

test('the old language dropdown is replaced by the shared selector', () => {
    assert.ok(!index.includes('id="language-picker"'), 'the dropdown wrapper is gone');
    assert.ok(!index.includes('id="language-menu"'), 'the dropdown menu is gone');
    assert.ok(!index.includes('id="language-btn-label"'), 'the dropdown label is gone');
    assert.ok(!app.includes('language-menu-items'), 'the old menu builder is gone');

    const render = fn('renderAppToolbarLanguage', '\n// Backwards-compatible UI refresh hooks');
    assert.match(render, /buildAppLanguageSelector\(slot, \{/);
    assert.match(render, /current: state\.currentLanguage/);
    assert.match(render, /switchGlobalLanguage\(loc\)/);
});

test('the metadata locale selector is built into the app-toolbar slot, not the page body', () => {
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /renderAppToolbarLanguage\(\);/);
    const builder = fn('buildMetadataLanguageToolbar', '\nfunction metadataToggleTranslateSourceMenu');
    assert.ok(!builder.includes('metadata-lang-segments'), 'the page toolbar no longer builds the selector');
    assert.match(builder, /if \(!editingSelected\) return;/, 'no language bar when there is no translate button');

    assert.match(css, /\.app-toolbar-language\s+\.metadata-lang-settings\s*\{[^{}]*margin-left:\s*0/,
        'the gear sits beside the capsule inside the centred slot');
});

test('the shared selector is refreshed on workspace and locale changes', () => {
    const gallery = fn('updateGalleryTreeEntryState', '\n// Switching between the two Gallery subpages');
    assert.match(gallery, /renderAppToolbarLanguage\(\)/);
    const header = fn('updatePanelHeader', '\n// ===== Screenshot library tab');
    assert.match(header, /renderAppToolbarLanguage\(\)/);
    assert.match(app, /function updateLanguageMenu\(\)\s*\{\s*\n\s*renderAppToolbarLanguage\(\);/);
    assert.match(app, /function updateLanguageButton\(\)\s*\{\s*\n\s*renderAppToolbarLanguage\(\);/);
});

test('the language capsule no longer carries the Language options text button', () => {
    const selector = fn('buildAppLanguageSelector', '\n// Decide which language the app-toolbar capsule');
    assert.ok(!selector.includes('metadata-lang-options'), 'the text button is gone from the capsule');
    assert.ok(!selector.includes("t('Language options')"), 'no Language options label inside the capsule');
    assert.ok(!app.includes('showLanguageOptionsMenu'), 'the capsule no longer opens an options menu');
    assert.ok(!css.includes('.metadata-lang-options'), 'the removed button styles are gone');
    assert.match(selector, /className = 'metadata-lang-settings'/, 'the settings gear stays beside the capsule');
});
