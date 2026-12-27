import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

function fn(name, nextMarker) {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `${name} exists`);
    const end = nextMarker ? app.indexOf(nextMarker, start) : app.length;
    return app.slice(start, end > start ? end : app.length);
}

test('the Release page toolbar title reads Release instead of Metadata', () => {
    const label = fn('workspaceStatusLabel', '\nfunction updatePanelHeader');
    assert.match(label, /gallerySubpage === 'release'\)\s*return t\('Release'\)/);
    assert.match(label, /isMetadataSubpage\(gallerySubpage\) \? t\('Metadata'\)/);
    assert.match(zh, /'Release': '版本发布'/);
});

test('the duplicate in-page Release heading is hidden; App Information keeps its title', () => {
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /const hidePageHead = gallerySubpage === 'release'/);
    assert.match(render, /pageHead\.hidden = hidePageHead/);
    assert.match(render, /title\.hidden = hidePageHead/);
    assert.match(render, /METADATA_SUBPAGE_TITLE_KEYS\[gallerySubpage\]/);
    assert.match(index, /id="metadata-page-head"/);
});

test('Create New Version lives in the right sidebar panel header, not the centre page', () => {
    const pageStart = index.indexOf('<section class="gallery-subpage metadata-page" id="metadata-page"');
    const pageEnd = index.indexOf('</section>', pageStart);
    assert.ok(pageStart >= 0 && pageEnd > pageStart);
    assert.ok(!index.slice(pageStart, pageEnd).includes('metadata-add-release-btn'),
        'the centre column no longer hosts the button');

    const btnPos = index.indexOf('id="metadata-add-release-btn"');
    const sidebarStart = index.indexOf('<div class="sidebar sidebar-right">');
    const panelHeaderStart = index.indexOf('<div class="panel-header">', sidebarStart);
    const galleryInspectorStart = index.indexOf('<!-- Gallery inspector', panelHeaderStart);
    assert.ok(btnPos > panelHeaderStart && btnPos < galleryInspectorStart,
        'the button sits in the right sidebar panel header next to Version History');
    assert.match(index, /id="metadata-add-release-btn" title="Create New Version" aria-label="Create New Version"/);
});

test('the button is only shown for the active Release subpage', () => {
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /const releaseActive = !!galleryActive && gallerySubpage === 'release';/);
    assert.match(render, /addReleaseBtn\.hidden = !releaseActive;/);
    const tree = fn('updateGalleryTreeEntryState', '\nfunction setGallerySubpage');
    assert.match(tree, /addReleaseBtn\.hidden = !\(!!galleryActive && gallerySubpage === 'release'\);/);
});

test('the Release history sidebar stays clickable in a project without screenshots', () => {
    assert.match(css,
        /body\.metadata-mode\.metadata-release-active \.sidebar-right\.disabled \.sidebar-content\s*\{[^{}]*pointer-events:\s*auto/);
});

test('a stale active library tab cannot take over or freeze the Release history sidebar', () => {
    // #tab-library keeps its .active class after entering Gallery/Metadata.
    // Its canvas-workspace-only layout rules must not still match there.
    const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...cssNoComments.matchAll(/([^{}]*:has\(#tab-library\.active\)[^{}]*)\{/g)]
        .map(m => m[1].trim());
    assert.ok(selectors.length >= 5, 'the library sidebar layout rules exist');
    for (const selector of selectors) {
        assert.ok(selector.startsWith('body:not(.gallery-mode) '),
            'canvas-only library layout is scoped out of Gallery/Metadata mode: ' + selector);
    }
    assert.match(css, /body\.metadata-mode\.metadata-release-active \.sidebar-right #tab-metadata-history\s*\{[^{}]*display:\s*block/);
});

test('a released version selected in the sidebar also shows App Name and Subtitle', () => {
    const read = fn('buildMetadataVersionReadOnlyView', '\nfunction paintMetadataReleaseList');
    assert.match(read, /const appInfo = \(entry && entry\.appInfoLocalizations && entry\.appInfoLocalizations\[locale\]\) \|\| null;/);
    assert.match(read, /metadataStoreListingFor\(locale\)/);
    assert.match(read, /\['name', 'App Name', 'App name', 'input', nameValue\]/);
    assert.match(read, /\['subtitle', 'Subtitle', '30 characters max', 'input', subtitleValue\]/);
    assert.match(read, /control\.readOnly = true/);

    const load = fn('metadataLoadVersionDetails', '\n// A historical (released) version is selected');
    assert.match(load, /appInfos\?limit=10&include=appInfoLocalizations/);
    assert.match(load, /metadataVersionAppInfoLocalizations\(appInfos, version\)/);

    const info = fn('metadataVersionAppInfoLocalizations', '\nasync function metadataLoadVersionDetails');
    assert.match(info, /PREPARE_FOR_SUBMISSION/);
    assert.match(info, /READY_FOR_SALE/);
    assert.match(info, /name: a\.name \|\| ''/);
    assert.match(info, /subtitle: a\.subtitle \|\| ''/);
    assert.match(zh, /'App Name': '应用名称'/);
    assert.match(zh, /'Subtitle': '副标题'/);
});

test('version details repaint when the default-selected released version finishes loading', () => {
    const load = fn('metadataLoadVersionDetails', '\n// A historical (released) version is selected');
    assert.match(load, /selectedNow = metadataResolveSelectedVersion\(/);
    assert.match(load, /selectedNow\.id === versionId/);
});
