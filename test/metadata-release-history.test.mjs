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

test('the Release page paints the version history into the right sidebar', () => {
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /paintMetadataReleaseHistory\(\)/);
    assert.ok(!/\.metadata-release-item\.editing\s*\{[^{}]*border-color:\s*var\(--accent\)/.test(css), 'Editing card is not accent-bordered');
});

test('version history is read from ASC with all versions and localizations', () => {
    assert.match(app, /include=appStoreVersionLocalizations/);
    assert.match(app, /'\/v1\/apps\/' \+ encodeURIComponent\(appId\) \+[\s\S]{0,120}appStoreVersions\?limit=200/);
    assert.match(app, /sortMetadataReleaseHistory\(versions\)/);
    const sort = fn('sortMetadataReleaseHistory', '\nasync function ascFetchReleaseHistory');
    assert.match(sort, /tb - ta/);
});

test('version history is cached in localStorage, never in project state', () => {
    const read = fn('readMetadataReleaseHistoryCache', '\nfunction writeMetadataReleaseHistoryCache');
    assert.match(read, /localStorage\.getItem/);
    assert.match(app, /deerworks\.ascReleaseHistory\.v1:/);
    const paint = fn('paintMetadataReleaseHistory', '\nfunction paintMetadataReleaseList');
    assert.match(paint, /readMetadataReleaseHistoryCache\(appId\)/);
    assert.match(paint, /loadMetadataReleaseHistory\(appId\)/);
    assert.ok(!app.includes('am.releaseHistory'));
    assert.ok(!app.includes('appMetadata.releaseHistory'));
});

test('the list distinguishes Editing and Latest Released using ASC state mappings', () => {
    const list = fn('paintMetadataReleaseList', '\nfunction metadataNewVersionFormElement');
    assert.match(list, /metadataVersionIsPending\(v\)/);
    assert.match(list, /t\('Editing'\)/);
    assert.match(list, /t\('Latest Released'\)/);
    assert.ok(!list.includes('Current Version'), 'ambiguous Current Version label is gone');
    assert.match(list, /metadataReleaseStateLabel\(v\)/);
    assert.match(app, /function metadataReleaseStateLabel\(v\)/);
    for (const state of ['READY_FOR_SALE', 'READY_FOR_DISTRIBUTION', 'PREPARE_FOR_SUBMISSION', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'REJECTED']) {
        assert.ok(app.includes(state), state + ' must be mapped explicitly');
    }
});

test('a metadata sync invalidates the local version history cache', () => {
    const apply = fn('ascApplyBundleToMetadata', '\nfunction closeAscDownloadModal');
    assert.match(apply, /clearMetadataReleaseHistoryCache\(bundle\.app\.id\)/);
    assert.match(zh, /'This version is no longer in editing state\. Refresh Version History\.'/);
    assert.match(zh, /'Latest Released': '最新已发布版本'/);
});

test('a missing ASC connection fails with a clear message and offers Sign in', () => {
    const jwt = fn('buildJwt', '\n    let pickingKeyFile');
    assert.match(jwt, /if \(!c \|\| !c\.privateKey \|\| !c\.keyId\)/);
    assert.match(jwt, /App Store Connect is not connected\. Sign in with an API key first\./);
    assert.match(jwt, /if \(!dB\)/);
    assert.match(app, /function ascHasStoredKey\(\)/);
    const read = fn('buildMetadataVersionReadOnlyView', '\nasync function metadataLoadVersionDetails');
    assert.match(read, /if \(!ascHasStoredKey\(\)\)/);
    assert.match(read, /t\('Sign in'\)/);
    assert.match(read, /sidebar-account-btn/);
    assert.match(zh, /'App Store Connect is not connected\. Sign in with an API key first\.': '尚未连接 App Store Connect。请先使用 API 密钥登录。'/);
    assert.match(zh, /'The App Store Connect API key could not be read\. Choose the \.p8 file again\.'/);
});

test('the history list shows no release notes — they are edited on the left column', () => {
    const list = fn('paintMetadataReleaseList', '\nfunction metadataNewVersionFormElement');
    assert.ok(!list.includes('metadata-release-notes'), 'no notes block in history items');
    assert.ok(!list.includes("t('Initial Release')"), 'Initial Release label is gone');
    assert.ok(!list.includes('No release notes for this language'));
    const paint = fn('paintMetadataReleaseHistory', '\nfunction metadataAttachStoreTextareaResize');
    assert.ok(!paint.includes('whatsNew'), 'the history container renders no notes');
    assert.match(zh, /"What's new": '新功能'/);
});

test('a released version selected on the right swaps the left column to read-only ASC content', () => {
    const read = fn('buildMetadataVersionReadOnlyView', '\nasync function metadataLoadVersionDetails');
    assert.match(read, /control\.readOnly = true/);
    assert.match(read, /metadata-field-readonly/);
    assert.match(read, /version\.whatsNew && version\.whatsNew\[locale\]/);
    assert.match(read, /t\('Loading version details…'\)/);
    assert.match(read, /t\('Could not load version details: \{msg\}'/);
    assert.match(read, /_metadataVersionDetailsCache\.delete\(key\)/);
    const load = fn('metadataLoadVersionDetails', '\nfunction buildMetadataVersionReadOnlyView');
    assert.match(load, /\/v1\/appStoreVersions\/' \+ encodeURIComponent\(versionId\) \+\s*\n\s*'\/appStoreVersionLocalizations\?limit=200'/);
    assert.match(load, /gallerySubpage === 'release' && _metadataSelectedVersionId === versionId/);
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /buildMetadataVersionReadOnlyView\(form, releaseAppId, selected, locale\)/);
    assert.match(render, /editingSelected/);
    assert.match(css, /\.metadata-field-readonly input,\s*\n\.metadata-field-readonly textarea\s*\{[^{}]*background:\s*var\(--bg-tertiary\)/);
    assert.match(zh, /'Loading version details…': '正在加载版本详情…'/);
});

test('DeerWorks snapshots App Info history for future releases', () => {
    assert.match(app, /METADATA_APP_INFO_HISTORY_PREFIX = 'deerworks\.ascAppInfoHistory\.v1:'/);
    const capture = fn('metadataCaptureAppInfoSnapshot', '\nfunction metadataFindAppInfoSnapshot');
    assert.match(capture, /capturedAt: new Date\(\)\.toISOString\(\),/);
    assert.match(capture, /source,/);
    assert.match(capture, /JSON\.stringify\(latest\.locales\) === JSON\.stringify\(clean\)/, 'duplicate captures are skipped');
    const find = fn('metadataFindAppInfoSnapshot', '\nfunction metadataReleaseHistoryCacheKey');
    assert.match(find, /s\.versionId === versionId/);
    // Capture point 1: every ASC metadata sync.
    const apply = fn('ascApplyBundleToMetadata', '\nfunction closeAscDownloadModal');
    assert.match(apply, /metadataCaptureAppInfoSnapshot\(bundle\.app\.id, 'asc-sync', bundle\.version \|\| null, snapshotLocales\)/);
    // Capture point 2: every newly created release.
    const complete = fn('metadataCompleteVersionCreation', 'createMetadataNewVersion');
    assert.match(complete, /metadataCaptureAppInfoSnapshot\(appId, 'release-created', created, snapshotLocales\)/);
});

test('versions without a snapshot carry a hover-tipped warning icon on their labels', () => {
    const read = fn('buildMetadataVersionReadOnlyView', '\nasync function metadataLoadVersionDetails');
    assert.match(read, /const snapshot = metadataFindAppInfoSnapshot\(appId, version\.id\);/);
    assert.match(read, /\(snapLoc && snapLoc\.name\) \? snapLoc\.name/);
    assert.match(read, /t\('Historical snapshot \u00b7 \{date\}'/);
    // The newest released version IS the live listing — its current values
    // are accurate, so it gets no marker. Older versions without a snapshot
    // carry img/warning.png beside their field labels with a short-delay tip.
    assert.match(read, /const sortedCache = sortMetadataReleaseHistory\(\s*\n\s*readMetadataReleaseHistoryCache\(appId\) \|\| \[\]\);/);
    assert.match(read, /const oldest = sortedCache\[sortedCache\.length - 1\] \|\| null;/);
    assert.match(read, /const isInitialRelease = !!\(oldest && oldest\.id === version\.id\);/);
    assert.match(read, /if \(!isInitialRelease\) \{\s*\n\s*defs\.push\(\['whatsNew', "What's new", 'Release notes', 'textarea', notesValue\]\);\s*\n\s*\}/);
    assert.match(read, /const defs = \[\s*\n\s*\['name', 'App Name', 'App name', 'input', nameValue\],\s*\n\s*\['subtitle', 'Subtitle', '30 characters max', 'input', subtitleValue\]\s*\n\s*\];/);
    assert.match(read, /const isLiveListing = !!\(latestReleased && latestReleased\.id === version\.id\);/);
    assert.match(read, /const historyWarn = isLiveListing\s*\n\s*\? ''\s*\n\s*: t\('No history snapshot; showing the current App Store information\.'\);/);
    assert.match(read, /if \(!snapOk && !isLiveListing\) \{\s*\n\s*const warn = document\.createElement\('span'\);/);
    assert.match(read, /const langBar = document\.querySelector\('\.metadata-language-toolbar'\);/);
    assert.match(read, /warn\.className = 'metadata-history-warn';/);
    assert.match(read, /warn\.setAttribute\('aria-label', historyWarn\);/);
    assert.match(read, /warn\.innerHTML = '<img src="img\/warning\.png" alt="">';/);
    assert.match(read, /warn\.addEventListener\('mouseenter', \(\) => metadataShowHistoryWarnTip\(warn, historyWarn\)\);/);
    assert.match(read, /warn\.addEventListener\('mouseleave', metadataHideHistoryWarnTip\);/);
    assert.match(app, /function metadataShowHistoryWarnTip\(anchor, text\)/);
    assert.match(app, /, 150\);/);
    assert.match(css, /\.metadata-history-warn\s*\{[^{}]*width:\s*16px/);
    assert.match(css, /\.metadata-history-warn img\s*\{[^{}]*width:\s*100%/);
    assert.match(css, /\.metadata-history-warn-tip\s*\{[^{}]*position:\s*fixed/);
    assert.match(css, /\.metadata-version-value-note\s*\{[^{}]*font-size:/);
    assert.match(zh, /'No history snapshot; showing the current App Store information\.': '\u6ca1\u6709\u5386\u53f2\u5feb\u7167\uff0c\u663e\u793a\u5f53\u524d App Store \u4fe1\u606f'/);
    assert.ok(!zh.includes('Historical value unavailable. Showing current App Store information.'), 'old text note is gone');
    assert.ok(!app.includes('METADATA_HISTORY_WARN_ICON'), 'the lucide svg constant is gone');
});
