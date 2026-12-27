import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

function fn(name, nextMarker) {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `${name} exists`);
    const end = nextMarker ? app.indexOf(nextMarker, start) : app.length;
    return app.slice(start, end > start ? end : app.length);
}

test('historical version metadata is cached in a map keyed by the version string', () => {
    const load = fn('metadataLoadVersionDetails', '\nfunction buildMetadataVersionReadOnlyView');
    assert.match(load, /versionKey = String\(\(version && version\.versionString\) \|\| ''\)/);
    assert.match(load, /_metadataVersionDetailsCache\.set\(versionKey, \{\s*\n\s*appId,/);
    assert.match(load, /cached\.appId === appId && !cached\.error/);
    assert.match(load, /\{ appId, error: metadataApiErrorMessage\(e\) \}/);
    const read = fn('buildMetadataVersionReadOnlyView', '\nasync function metadataTranslateCurrentVersion');
    assert.match(read, /metadataVersionDetailsEntry\(appId, version\)/);
    assert.match(read, /void metadataLoadVersionDetails\(appId, version\);/);
    assert.match(read, /_metadataVersionDetailsCache\.delete\(key\)/);
    const entry = fn('metadataVersionDetailsEntry', '\nasync function metadataLoadVersionDetails');
    assert.match(entry, /entry\.appId === appId \? entry : null/);
});

test('the Release page language toolbar mounts at the top of the middle column', () => {
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /buildMetadataLanguageToolbar\(host, releaseAppId, editingSelected\);/);
    const bar = fn('buildMetadataLanguageToolbar', '\nfunction metadataToggleTranslateSourceMenu');
    assert.match(bar, /className = 'metadata-language-toolbar'/);
    assert.match(bar, /host\.appendChild\(bar\)/);
});

test('the Release page language toolbar only carries the translate button, and vanishes without it', () => {
    const bar = fn('buildMetadataLanguageToolbar', '\nfunction metadataToggleTranslateSourceMenu');
    assert.match(bar, /if \(!editingSelected\) return;/, 'no empty bar when the translate button is hidden');
    assert.ok(!bar.includes('metadata-lang-segments'), 'the language selector moved to the app toolbar');
    assert.ok(!bar.includes('metadata-lang-settings'), 'the settings gear moved beside the selector');
    assert.ok(!bar.includes('metadata-lang-options'), 'the language options entry moved with the selector');
});

test('the segmented language selector switches the metadata view language only', () => {
    const seg = fn('buildAppLanguageSelector', '\n// The screenshots workspace');
    assert.match(seg, /className = 'metadata-lang-segments'/);
    assert.match(seg, /const name = getLanguageDisplayName\(loc\);\s*\n\s*seg\.textContent = name;/, 'segments use full language names');
    assert.match(seg, /loc === opts\.current \? ' active'/);
    const render = fn('renderAppToolbarLanguage', '\n// Backwards-compatible UI refresh hooks');
    assert.match(render, /metadataSelectedLocale = loc;/);
    assert.match(render, /renderMetadataPage\(\);/);
    // Light-capsule style: grey track, white pill for the active language,
    // no dividers between segments.
    assert.match(css, /\.metadata-lang-segments\s*\{[^{}]*border-radius:\s*999px[^{}]*background:\s*var\(--bg-tertiary\)/);
    assert.match(css, /\.metadata-lang-segment\.active\s*\{[^{}]*background:\s*var\(--bg-secondary\)/);
    assert.ok(!/\.metadata-lang-segment\s*\{[^{}]*border-right/.test(css), 'segments have no dividers');
});

test('the language toolbar is an opaque pinned bar covering the column top', () => {
    assert.ok(!/\.metadata-language-toolbar\s*\{[^{}]*position:\s*sticky/.test(css), 'no sticky inside the scroller');
    assert.ok(!/\.metadata-language-toolbar\s*\{[^{}]*border-radius:\s*999px/.test(css), 'no capsule radius on the pinned bar');
    assert.match(css, /\.metadata-language-toolbar\s*\{[^{}]*background:\s*var\(--bg-secondary\)/, 'opaque so content scrolls under nothing');
});

test('the language toolbar is a pinned bar and the release content scrolls below it', () => {
    const bar = fn('buildMetadataLanguageToolbar', '\nfunction metadataToggleTranslateSourceMenu');
    assert.ok(!bar.includes("position: 'sticky'"), 'the bar no longer sticks inside the scroller');
    assert.ok(!bar.includes('IntersectionObserver'), 'the stuck sentinel machinery is gone');
    // Pinned bar look: full width, bottom divider only.
    assert.match(css, /\.metadata-language-toolbar\s*\{[^{}]*flex: 0 0 auto[^{}]*border-bottom:\s*1px solid var\(--border-color\)/);
    assert.ok(!/\.metadata-language-toolbar\.stuck/.test(css), 'the stuck variant is gone');
    assert.ok(!css.includes('.metadata-language-toolbar-sentinel'), 'the sentinel is gone');
    // The release content scrolls in its own container below the toolbar.
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /scrollWrap\.className = 'metadata-release-scroll';/);
    assert.match(render, /scrollWrap\.appendChild\(form\);/);
    assert.match(render, /scrollWrap\.scrollTop = prevReleaseScrollTop;/);
    assert.match(css, /\.metadata-release-scroll\s*\{[^{}]*flex: 1 1 auto[^{}]*overflow-y:\s*auto/);
    assert.match(css, /body\.metadata-release-active \.canvas-area\s*\{[^{}]*overflow:\s*hidden/);
    assert.match(css, /body\.metadata-release-active \.gallery-page-inner\s*\{[^{}]*max-width:\s*none/);
    assert.match(css, /body\.metadata-release-active \.metadata-page-body\s*\{[^{}]*max-width:\s*none/);
    assert.match(css, /body\.metadata-release-active \.metadata-form\s*\{[^{}]*max-width:\s*760px/);
    // Scroll offsets are saved/restored against the inner scroller.
    const helper = fn('galleryScrollElement', '\nfunction setGallerySubpage');
    assert.match(helper, /subpage === 'release'\s*\n\s*\? document\.querySelector\('\.metadata-release-scroll'\)/);
});

test('the translate split button is a capsule as tall as the segment pill', () => {
    assert.match(css, /\.metadata-translate-split\s*\{[^{}]*height:\s*28px[^{}]*border-radius:\s*999px/);
    assert.match(css, /\.metadata-lang-segment\s*\{[^{}]*height:\s*28px/);
});

test('the split button translates from the displayed source language and greys out on equality', () => {
    const srcHelper = fn('metadataTranslateSourceLocale', '\nfunction buildMetadataLanguageToolbar');
    assert.match(srcHelper, /const src = _metadataTranslateSource \|\| state\.defaultLocale;/);
    assert.match(srcHelper, /candidates\.includes\(src\) \? src/, 'the default resolves against the project languages');
    const bar = fn('buildMetadataLanguageToolbar', '\nfunction metadataToggleTranslateSourceMenu');
    assert.match(bar, /const src = metadataTranslateSourceLocale\(\);/);
    assert.match(bar, /if \(!editingSelected\) return;/);
    assert.match(bar, /t\('Translate from \{lang\}', \{ lang: getLanguageDisplayName\(src\) \}\)/);
    assert.match(bar, /main\.disabled = true;/);
    assert.match(bar, /src === locale/);
    assert.match(bar, /t\('The source language matches the language being edited\.'\)/);
    assert.match(bar, /_metadataTranslating\s*\? t\('Translating\.\.\.'\)/);
    assert.match(zh, /'Translate from \{lang\}': '翻译自 \{lang\}'/);
});

test('the split button only exists while the version being edited is selected', () => {
    const bar = fn('buildMetadataLanguageToolbar', '\nfunction metadataToggleTranslateSourceMenu');
    assert.match(bar, /if \(!editingSelected\) return;/);
    assert.match(bar, /bar\.appendChild\(split\);/);
    assert.match(bar, /bar\.appendChild\(status\);/);
    // The whole split button block lives after the editingSelected guard, so
    // the bar (and everything in it) is omitted when the translate button is.
    assert.ok(bar.indexOf('if (!editingSelected) return;') < bar.indexOf('bar.appendChild(split);'));
    assert.ok(bar.indexOf('bar.appendChild(split);') < bar.indexOf('host.appendChild(bar);'));
    assert.ok(!bar.includes("t('Select the version being edited to translate.')"), 'the disabled variant is replaced by hiding');
    assert.ok(!app.includes('Select the version being edited to translate.'), 'dead key removed from app');
    assert.ok(!zh.includes('选择正在编辑的版本后才能翻译。'), 'dead key removed from translations');
});

test('the arrow menu only changes the source language without translating', () => {
    const menu = fn('metadataToggleTranslateSourceMenu', '\nasync function metadataTranslateCurrentVersion');
    assert.match(menu, /title\.textContent = t\('Source language'\)/);
    assert.match(menu, /_metadataTranslateSource = loc;/);
    assert.match(menu, /menu\.remove\(\);/);
    assert.match(menu, /renderMetadataPage\(\);/);
    assert.ok(!menu.includes('metadataTranslateCurrentVersion'), 'picking a source language must not start translating');
    assert.match(menu, /document\.removeEventListener\('mousedown', close, true\)/);
});

test('translation fills the editable draft through the configured LLM provider', () => {
    const flow = fn('metadataTranslateCurrentVersion', '\n// The App Store icon shown before the version number');
    assert.match(flow, /if \(src === tgt\) return;/);
    assert.match(flow, /metadataStoreListingFor\(src\)/);
    assert.match(flow, /rel\.whatsNew\[src\]/);
    assert.match(flow, /getSelectedProvider\(\)/);
    assert.match(flow, /providerConfig\.storageKey/);
    assert.match(flow, /t\('Add your LLM API key in Settings to use AI translation\.'\)/);
    assert.match(flow, /translateWithAnthropic\(apiKey, prompt\)/);
    assert.match(flow, /translateWithOpenAI\(apiKey, prompt\)/);
    assert.match(flow, /translateWithGoogle\(apiKey, prompt\)/);
    assert.match(flow, /translateWithOpenAICompatible\(apiKey, prompt\)/);
    assert.match(flow, /_metadataTranslating = true;/);
    assert.match(flow, /renderMetadataPage\(\);/);
    // Only empty target fields are filled — manual content stays.
    assert.match(flow, /!String\(tgtListing\[key\] \|\| ''\)\.trim\(\)/);
    assert.match(flow, /!String\(rel\.whatsNew\[tgt\] \|\| ''\)\.trim\(\)/);
    assert.match(flow, /syncLegacyAppMetadataMirror\(\);/);
    assert.match(flow, /await saveState\(\);/);
    assert.match(flow, /_metadataTranslating = false;/);
    assert.match(flow, /t\('Enter the source language content first\.'\)/);
});

test('the language toolbar and menu follow the metadata font-scale convention', () => {
    for (const line of css.split('\n')) {
        if (/^\.metadata-(language-toolbar|lang-segment|translate-main|translate-menu-item|translate-menu-title|translate-status)[^{]*\{/.test(line) && line.includes('font-size:')) {
            assert.ok(line.includes('var(--ui-font-scale'), line);
            assert.ok(line.includes('var(--metadata-font-scale, 1.1)'), line);
        }
    }
    assert.match(css, /\.metadata-translate-menu\s*\{[^{}]*position:\s*fixed/);
    assert.match(css, /\.metadata-translate-split\s*\{[^{}]*border-radius:\s*999px/);
});

test('translate toolbar translations exist', () => {
    assert.match(zh, /'Change source language': '更改源语言'/);
    assert.match(zh, /'Source language': '源语言'/);
    assert.match(zh, /'Enter the source language content first\.': '请先填写源语言内容。'/);
    assert.match(zh, /'Translated \{n\} field\(s\) from \{lang\}\.': '已从 \{lang\} 翻译 \{n\} 个字段。'/);
    assert.match(zh, /'Nothing to fill — the \{lang\} fields already have content\.': '\{lang\} 内容已存在，没有需要填充的字段。'/);
    assert.match(zh, /'The source language matches the language being edited\.': '源语言与正在编辑的语言相同。'/);
});
