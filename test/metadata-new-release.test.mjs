import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const rust = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

function fn(name, nextName) {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `${name} exists`);
    const end = nextName ? app.indexOf('function ' + nextName + '(', start) : app.length;
    return app.slice(start, end > start ? end : app.length);
}

test('the Release header has a solid blue circle plus button with Create New Version tooltip', () => {
    assert.match(index, /id="metadata-add-release-btn"/);
    assert.match(index, /title="Create New Version"/);
    assert.match(css, /\.metadata-add-release-btn\s*\{[^{}]*border-radius:\s*50%[^{}]*background:\s*var\(--accent\)/);
    assert.match(app, /getElementById\('metadata-add-release-btn'\)\?\.addEventListener\('click'/);
    assert.match(zh, /'Create New Version': '创建新版本'/);
});

test('the Version History heading label is removed and the refresh control stays', () => {
    const paint = fn('paintMetadataReleaseHistory', '\nfunction paintMetadataReleaseList');
    assert.ok(!paint.includes("t('Version History')"), 'heading label is removed');
    assert.ok(!paint.includes('metadata-release-history-head'), 'old heading row is gone');
    assert.match(app, /function metadataCreateHistoryRefreshButton\(/);
    assert.match(css, /\.metadata-release-history\s*\{[^{}]*border-top:\s*none/);
});

test('the history refresh control is a borderless icon button and the form gets tail spacing', () => {
    assert.match(app, /button\.className = 'metadata-release-history-refresh'/);
    assert.match(app, /METADATA_HISTORY_REFRESH_ICON/);
    assert.match(app, /class="lucide lucide-refresh-cw"/);
    assert.match(app, /<path d="M21 3v5h5"\/><path d="M21 12a9 9 0 0 1-9 9 9\.75 9\.75 0 0 1-6\.74-2\.74L3 16"\/><path d="M3 21v-5h5"\/>/);
    assert.match(app, /btn\.setAttribute\('aria-label', t\('Refresh'\)\)/);
    assert.match(css, /\.metadata-release-history-refresh\s*\{[^{}]*border:\s*0[^{}]*background:\s*transparent/);
    assert.ok(!css.includes('min-width: 66px'), 'text-button sizing is gone');
    assert.match(css, /\.metadata-new-version-form\s*\{[^{}]*margin-bottom:\s*12px/);
    assert.match(app, /metadata-refresh-spinner/);
    assert.match(css, /@keyframes metadata-refresh-spin/);
});

test('the Editing card owns the inline version number and Update action; notes live on the left column', () => {
    const list = fn('paintMetadataReleaseList', 'metadataNewVersionFormElement');
    assert.match(list, /metadata-release-version-input/);
    assert.match(list, /metadata-update-version-button/);
    assert.match(list, /t\('Update'\)/);
    assert.match(list, /updateMetadataReleaseVersion\(v\.id\)/);
    assert.ok(!list.includes('metadata-release-whatsnew'), 'release notes are not edited inside the history list');
    const render = fn('renderMetadataPage', 'renderSubsections');
    assert.match(render, /metadata-release-whatsnew/);
    assert.match(render, /metadataAddCharCount\(notesField, notesControl, 4000\)/);
    assert.ok(!render.includes("metadataMakeField(versionInput, t('App Version'), 'metadata-release-version')"), 'top version input removed');
    assert.match(css, /\.metadata-release-version-input\s*\{[^{}]*font-size:\s*calc\(15px \* var\(--ui-font-scale, 1\) \* var\(--metadata-font-scale, 1.1\)\)/);
});

test('Update PATCHes the editable version number and localization in ASC', () => {
    const update = fn('updateMetadataReleaseVersion', 'ascFetchReleaseHistory');
    assert.match(update, /ascApiSend\('PATCH', '\/v1\/appStoreVersions\/'/);
    assert.match(update, /attributes: \{ versionString: nextVersion \}/);
    assert.match(update, /ascUpsertReleaseLocalization\(versionId, locale, nextNotes, am\)/);
    assert.match(update, /t\('Version \{version\} updated\.'/);
});

test('the version list shows ASC states, Editing and Latest Released, and keeps in-progress versions', () => {
    const list = fn('paintMetadataReleaseList', 'metadataNewVersionFormElement');
    assert.match(list, /metadataVersionIsPending\(v\)/);
    assert.match(list, /t\('Editing'\)/);
    assert.match(list, /t\('Latest Released'\)/);
    assert.match(list, /metadataReleaseStateLabel\(v\)/);
    assert.ok(!list.includes('Current Version'));
    assert.match(list, /metadata-release-app-icon/);
    assert.match(list, /_metadataVersionIconUrls\.get\(v\.id\) \|\| metadataReadVersionIconUrl\(v\.id\)/);
    assert.match(list, /void metadataLoadVersionIcon\(v\.id, v\.buildId, appId\)/);
    assert.match(list, /if \(!activeEditing\) \{\s*\n\s*const created = Date\.parse\(v\.createdDate \|\| ''\);/);
    assert.match(css, /\.metadata-release-app-icon\s*\{[^{}]*width:\s*28px/);
    assert.match(css, /\.metadata-release-app-icon\s*\{[^{}]*border-radius:\s*6\.5px/);
    const load = fn('metadataLoadAppIcon', '\nasync function metadataLoadVersionIcon');
    assert.match(load, /ascAccountState\(\)\.apps/);
    assert.match(load, /include=appStoreIcon/);
    assert.match(load, /appstore_fetch_asset/);
    assert.match(load, /_ascIconUrls\.set\(appId/);
    const versionIcon = fn('metadataLoadVersionIcon', '\nfunction paintMetadataReleaseList');
    assert.match(versionIcon, /\/v1\/appStoreVersions\/' \+ encodeURIComponent\(versionId\) \+ '\?include=build'/);
    // The Build resource's relationship is named `icons` (the included
    // resources are typed `buildIcons`).
    assert.match(versionIcon, /\/v1\/builds\/' \+ encodeURIComponent\(buildId\) \+ '\?include=icons'/);
    assert.match(versionIcon, /x\.attributes\.iconAsset/);
    assert.match(versionIcon, /metadataIconAssetUrl\(pick\.attributes\.iconAsset, 256\)/);
    assert.match(versionIcon, /appstore_fetch_asset/);
    assert.match(versionIcon, /_metadataVersionIconFailed\.add\(versionId\)/);
    assert.match(versionIcon, /await metadataLoadAppIcon\(appId\)/);
    // Icons persist per version as data URLs: a new session renders them
    // from localStorage without refetching.
    assert.match(versionIcon, /'data:image\/png;base64,' \+ base64FromBytes\(view\)/);
    assert.match(versionIcon, /metadataWriteVersionIconUrl\(versionId, dataUrl\)/);
    assert.match(versionIcon, /_metadataVersionIconUrls\.set\(versionId, dataUrl\)/);
    assert.match(app, /METADATA_VERSION_ICON_PREFIX = 'deerworks\.ascVersionIcon\.v1:'/);
    assert.match(app, /return localStorage\.getItem\(METADATA_VERSION_ICON_PREFIX \+ versionId\) \|\| '';/);
    assert.match(app, /localStorage\.setItem\(METADATA_VERSION_ICON_PREFIX \+ versionId, dataUrl\);/);
    const force = fn('loadMetadataReleaseHistory', '\nfunction metadataSetHistoryRefreshLoading');
    assert.match(force, /if \(force\) \{\s*\n\s*\/\/ A manual refresh also retries version icons that failed earlier\.\s*\n\s*_metadataVersionIconFailed\.clear\(\);/);
    assert.match(css, /\.metadata-release-item\.latest-released \.metadata-release-badge\.latest,\s*\n\.metadata-release-item\.editing \.metadata-release-badge\.editing\s*\{[^{}]*position:\s*absolute/);
    assert.match(css, /\{ position: absolute; top: -1px; left: -1px; border-radius: 10px 0 10px 0; padding: 3px 10px; \}/);
    assert.match(css, /\.metadata-release-item\.editing \.metadata-release-badge\.editing\s*\{[^{}]*position:\s*absolute/);
    assert.match(css, /\.metadata-release-item\.latest-released,\s*\n\.metadata-release-item\.editing\s*\{[^{}]*padding-top:\s*34px/);
    const stateMap = fn('metadataReleaseStateLabel', 'metadataPendingReleaseForApp');
    assert.match(stateMap, /READY_FOR_SALE/);
    assert.match(stateMap, /READY_FOR_DISTRIBUTION/);
    assert.match(stateMap, /WAITING_FOR_REVIEW/);
    assert.match(stateMap, /IN_REVIEW/);
    assert.match(stateMap, /REJECTED/);
    assert.match(stateMap, /PREPARE_FOR_SUBMISSION/);
});

test('a platform with an in-progress version blocks creation with a disabled Already Exists button', () => {
    const form = fn('metadataNewVersionFormElement', 'startMetadataNewReleaseDraft');
    assert.match(form, /metadataVersionIsPending\(v\)/);
    assert.match(form, /t\('Already Exists'\)/);
    assert.match(form, /createBtn\.disabled = true/);
    assert.match(form, /versionInput\.readOnly = true/);
    assert.match(form, /versionInput\.value = String\(editing\.versionString \|\| ''\)/);
    assert.match(form, /versionField\.classList\.add\('metadata-field-readonly'\)/);
    assert.match(app, /function metadataEnterExistingVersion\(/);
    assert.match(app, /rel\.ascVersionId = pending\.id \|\| null/);
    assert.match(app, /rel\.platform = pending\.platform \|\| ''/);
    assert.ok(!form.includes('metadata-open-existing-version'), 'Open Existing Version button is gone');
    assert.ok(!form.includes('metadata-new-version-blocked'), 'blocked panel replaced by the disabled button');
    assert.ok(!css.includes('.metadata-new-version-blocked'), 'blocked panel CSS is gone');
});

test('the plus flow opens an inline New Version form with the expected fields and actions', () => {
    const form = fn('metadataNewVersionFormElement', 'startMetadataNewReleaseDraft');
    assert.match(form, /t\('New Version'\)/);
    assert.match(form, /t\('Version Number'\)/);
    assert.match(form, /t\('Create Version'\)/);
    assert.match(form, /t\('Cancel'\)/);
    assert.match(form, /platformChoices = \['IOS', 'MAC_OS', 'WATCH_OS', 'TV_OS'\]/);
    assert.match(form, /metadata-platform-segmented/);
    assert.match(form, /metadata-platform-segment/);
    assert.ok(!form.includes("createElement('select')"), 'Platform is rendered as a segmented control, not a dropdown');
    assert.ok(!form.includes('whatsNew'), 'the creation form collects no release notes');
    assert.ok(!form.includes('metadata-new-version-hint'), 'explanatory hint text is gone');
    assert.ok(!form.includes("versionInput.placeholder"), 'the version input has no placeholder text');
    const paint = fn('paintMetadataReleaseHistory', '\nfunction metadataAttachStoreTextareaResize');
    assert.match(paint, /numInput\.focus\(\{ preventScroll: true \}\)/);
    assert.match(paint, /!numInput\.readOnly/, 'the read-only blocked input is not focused');
});

test('the form action buttons sit right-aligned and match the Update button style', () => {
    const form = fn('metadataNewVersionFormElement', 'startMetadataNewReleaseDraft');
    assert.match(form, /cancelBtn\.className = 'gallery-btn ghost metadata-release-update-btn'/);
    assert.match(form, /createBtn\.className = 'gallery-btn primary metadata-create-version metadata-release-update-btn'/);
    assert.match(css, /\.metadata-new-version-actions\s*\{[^{}]*justify-content:\s*flex-end/);
    assert.match(css, /\.metadata-release-update-btn\s*\{[^{}]*padding:\s*7px 16px/);
    assert.ok(!/\.metadata-release-update-btn\s*\{[^{}]*margin-left/.test(css), 'buttons no longer carry the auto left margin');
    assert.match(css, /\.metadata-release-edit-actions\s*\{[^{}]*justify-content:\s*flex-end/);
});

test('creation validates against fresh ASC data, confirms the external write, then POSTs', () => {
    const create = fn('createMetadataNewVersion', 'metadataCompleteVersionCreation');
    assert.match(create, /await ascFetchReleaseHistory\(appId\)/);
    assert.match(create, /metadataVersionIsPending\(v\)/);
    assert.match(create, /metadataFindDuplicateVersion\(versions, platform, versionString\)/);
    assert.match(create, /showAppConfirm\(/);
    assert.match(create, /ascApiSend\('POST', '\/v1\/appStoreVersions'/);
    assert.match(create, /relationships: \{ app: \{ data: \{ type: 'apps', id: appId \} \} \}/);
    assert.match(create, /draft\.uncertain/);
    const complete = fn('metadataCompleteVersionCreation', 'createMetadataNewVersion');
    assert.match(complete, /metadataSaveNewVersionIntoCache\(appId, created\)/);
    assert.match(complete, /applyPendingReleaseDraft\(created\)/);
});

test('version creation no longer collects What\'s New — notes live on the Release page', () => {
    assert.ok(!app.includes('retryMetadataLocalization'), 'creation localization retry machinery is gone');
    assert.ok(!app.includes('_metadataLocalizationRetry'), 'creation localization retry state is gone');
    assert.ok(!app.includes('metadata-localization-retry'), 'retry UI class is gone');
    assert.ok(!app.includes('draft.whatsNew'), 'the draft collects no notes');
    const complete = fn('metadataCompleteVersionCreation', 'createMetadataNewVersion');
    assert.ok(!complete.includes('ascUpsertReleaseLocalization'), 'creation does not write localization');
    assert.match(app, /async function ascUpsertReleaseLocalization\(/);
    assert.match(zh, /'Already Exists': '已存在'/);
    assert.ok(!zh.includes("What's New (Optional)"), 'creation notes translation is gone');
    assert.ok(!zh.includes('Open Existing Version'), 'open-existing translation is gone');
    assert.ok(!css.includes('.metadata-localization-retry'), 'retry CSS is gone');
    assert.ok(!css.includes('.metadata-new-version-hint'), 'hint CSS is gone');
});

test('the Rust backend exposes a validated ASC write command', () => {
    assert.match(rust, /fn appstore_connect_send\(/);
    assert.match(rust, /"POST" \| "PATCH"/);
    assert.match(rust, /appstore_connect_send,\s*\n/);
    assert.match(app, /core\.invoke\('appstore_connect_send'/);
});

test('new release translations exist', () => {
    assert.match(zh, /'Create New Version': '创建新版本'/);
    assert.match(zh, /'New Version': '新版本'/);
    assert.match(zh, /'Create Version': '创建版本'/);
    assert.match(zh, /'Latest Released': '最新已发布版本'/);
});test('duplicate / editing conflicts and uncertain creates are handled without a second POST', () => {
    const create = fn('createMetadataNewVersion', 'metadataCompleteVersionCreation');
    assert.match(create, /t\('Version \{version\} is already \{state\} for \{platform\}\.'/);
    assert.match(create, /t\('Version \{version\} already exists for \{platform\}\.'/);
    assert.match(create, /if \(draft\.uncertain\)[\s\S]*metadataFindDuplicateVersion\(versions, platform, versionString\)/);
    assert.match(create, /after = await ascFetchReleaseHistory\(appId\)/);
    assert.match(create, /draft\.uncertain = !e\.status \|\| e\.status >= 500/);
    assert.ok(create.includes('Could not confirm whether the version was created'));
});

test('the created version is linked to the local Release', () => {
    const complete = fn('metadataCompleteVersionCreation', 'createMetadataNewVersion');
    assert.match(complete, /applyPendingReleaseDraft\(created\)/);
    assert.match(complete, /metadataSaveNewVersionIntoCache\(appId, created\)/);
});


test('refresh button sits below the active Editing card and keeps the list during refresh', () => {
    const list = fn('paintMetadataReleaseList', 'metadataNewVersionFormElement');
    assert.match(list, /list\.insertBefore\(refresh, activeEditingItem\.nextSibling\)/);
    assert.match(list, /metadataCreateHistoryRefreshButton\(appId\)/);
    const load = fn('loadMetadataReleaseHistory', 'paintMetadataReleaseHistory');
    assert.ok(!load.includes('clearMetadataReleaseHistoryCache'), 'refresh must not clear the visible cache');
    assert.match(load, /JSON\.stringify\(previous\) !== JSON\.stringify\(versions\)/);
    assert.match(load, /metadataSetHistoryRefreshLoading\(true\)/);
    assert.match(load, /metadataSetHistoryRefreshLoading\(false\)/);
    assert.match(app, /metadata-refresh-spinner/);
    assert.match(css, /@keyframes metadata-refresh-spin/);
});

test('the update message is inside the Update row, not in the global notice area', () => {
    const list = fn('paintMetadataReleaseList', 'metadataNewVersionFormElement');
    assert.match(list, /metadata-release-edit-status/);
    assert.match(list, /actions\.appendChild\(status\)/);
    const paint = fn('paintMetadataReleaseHistory', '\nfunction paintMetadataReleaseList');
    assert.match(paint, /if \(!activeEditing\)[\s\S]{0,250}metadata-release-submit-notice|if \(!activeEditing\)/);
    assert.match(paint, /_metadataReleaseSubmitNotice\.text/);
});

test('the Editing card is neutral and no longer resizable; textarea resize belongs to the fields', () => {
    assert.ok(!/\.metadata-release-item\.editing\s*\{[^{}]*border-color:\s*var\(--accent\)/.test(css));
    assert.ok(!/\.metadata-release-item\.editing\s*\{[^{}]*background:\s*var\(--accent-subtle\)/.test(css));
    assert.match(css, /\.metadata-release-item\.active-editing\s*\{[^{}]*display:\s*flex/);
    assert.ok(!app.includes('metadata-release-resize-handle'), 'card resize handle is gone');
    assert.ok(!app.includes('METADATA_RELEASE_CARD_DEFAULT_HEIGHT'), 'card height persistence is gone');
    assert.ok(!app.includes('writeMetadataReleaseCardHeight'), 'card height writes are gone');
    assert.ok(!css.includes('.metadata-release-resize-handle'));
    assert.match(css, /\.metadata-field textarea\.metadata-textarea-resizable\s*\{[^{}]*resize:\s*none/);
    assert.match(css, /\.metadata-textarea-resize-handle::after\s*\{[^{}]*height:\s*1px/);
});

test('the Platform segmented control offers four platforms and still allows switching', () => {
    const form = fn('metadataNewVersionFormElement', 'startMetadataNewReleaseDraft');
    assert.match(form, /WATCH_OS/);
    assert.match(form, /TV_OS/);
    assert.match(form, /metadata-platform-segmented/);
    assert.match(form, /segment\.setAttribute\('role', 'radio'\)/);
    assert.match(form, /segment\.setAttribute\('aria-checked'/);
    assert.match(form, /draft\.platform = p;/);
    assert.match(app, /if \(p === 'WATCH_OS'\) return 'watchOS'/);
    assert.match(zh, /'Platform': '平台'/);
    const list = fn('paintMetadataReleaseList', 'metadataNewVersionFormElement');
    assert.match(list, /metadataEnterExistingVersion\(v\)/);
    assert.match(list, /metadata-release-version-switch/);
    assert.match(app, /function metadataAdoptPendingIfNeeded\(/);
    assert.match(app, /metadataEnterExistingVersion\(v\)/);
});

test('the trailing Editing state text is omitted because the Editing badge already shows it', () => {
    const list = fn('paintMetadataReleaseList', 'metadataNewVersionFormElement');
    assert.match(list, /if \(!editing\) \{[\s\S]{0,250}stateEl\.textContent = metadataReleaseStateLabel\(v\)/);
});


test('Release top facts and ASC Version ID line are removed', () => {
    const render = fn('renderMetadataPage', 'renderSubsections');
    const release = render.slice(render.indexOf("gallerySubpage === 'release'"));
    assert.ok(!release.includes('metadataFactsBlock(['));
    assert.ok(!release.includes('App Store Connect Version ID'));
    assert.ok(!app.includes("t('App Store Connect Version ID: {id}'"));
});

test('Release page heading/rows get more padding and a taller header row', () => {
    assert.match(css, /\.metadata-release-item\s*\{[^{}]*padding:\s*18px 20px/);
    assert.match(css, /\.metadata-release-item-head\s*\{[^{}]*min-height:\s*32px/);
    assert.ok(!css.includes('.metadata-release-notes'), 'notes display rows are gone from the history list');
});

test('all Metadata page font sizes follow the app UI font-scale setting and get a 10% boost', () => {
    for (const line of css.split('\n')) {
        if (/^\.metadata[^{]*\{/.test(line) && line.includes('font-size:')) {
            assert.ok(line.includes('var(--ui-font-scale'), line);
            assert.ok(line.includes('var(--metadata-font-scale, 1.1)'), line);
        }
    }
    assert.match(css, /--metadata-font-scale:\s*1\.1/);
    assert.match(css, /\.metadata-page \.gallery-subpage-title\s*\{[^{}]*var\(--ui-font-scale/);
    assert.match(css, /\.metadata-page \.gallery-btn\s*\{[^{}]*var\(--ui-font-scale/);
    assert.match(css, /\.metadata-field select\s*\{[^{}]*var\(--ui-font-scale/);
});


test('bottom resizing is pointer-anchored and uses the up-down cursor while dragging', () => {
    const handle = fn('metadataAttachStoreTextareaResize', 'paintMetadataReleaseList');
    assert.match(handle, /e\.clientY - top/);
    assert.match(handle, /document\.body\.classList\.add\('metadata-resizing'\)/);
    assert.match(handle, /document\.body\.classList\.remove\('metadata-resizing'\)/);
    assert.match(css, /body\.metadata-resizing,\s*body\.metadata-resizing \*\s*\{[^{}]*cursor:\s*ns-resize !important/);
    assert.match(css, /\.metadata-textarea-resize-handle\s*\{[^{}]*cursor:\s*ns-resize !important/);
});

test('description, promotional text and What\'s New have their own bottom resize handle', () => {
    const render = fn('renderMetadataPage', 'renderSubsections');
    assert.match(render, /if \(key === 'description' \|\| key === 'promotionalText'\) \{[\s\S]{0,160}metadataAttachStoreTextareaResize\(field, control, key\)/);
    assert.match(render, /metadataAttachStoreTextareaResize\(notesField, notesControl, 'whatsNew'\)/);
    const attach = fn('metadataAttachStoreTextareaResize', 'paintMetadataReleaseList');
    assert.match(attach, /metadata-textarea-resize-wrap/);
    assert.match(attach, /metadata-textarea-resize-handle/);
    assert.match(attach, /e\.clientY - top/);
    assert.match(attach, /readMetadataTextareaHeight\(appId, key\)/);
    assert.match(attach, /writeMetadataTextareaHeight\(appId, key/);
    assert.match(attach, /document\.body\.classList\.add\('metadata-resizing'\)/);
    assert.match(css, /\.metadata-field textarea\.metadata-textarea-resizable\s*\{[^{}]*resize:\s*none/);
    assert.match(css, /\.metadata-textarea-resize-handle::after\s*\{[^{}]*height:\s*1px/);
});

test('Description textarea starts much taller by default', () => {
    const render = fn('renderMetadataPage', 'renderSubsections');
    assert.match(render, /key === 'description' \? 24 : 7/);
});


test("the What's New field keeps a tall textarea, a character count and its translations", () => {
    const render = fn('renderMetadataPage', 'renderSubsections');
    assert.match(render, /metadataMakeField\(notesControl, t\("What's new"\), 'metadata-release-whatsnew'\)/);
    assert.match(render, /metadataAddCharCount\(notesField, notesControl, 4000\)/);
    assert.match(css, /\.metadata-release-whatsnew-input\s*\{[^{}]*min-height:\s*140px/);
    assert.match(zh, /"What's new": '新功能'/);
    assert.match(zh, /'Release notes': '版本说明'/);
});


test('the version history lives in the real right sidebar on the Release page', () => {
    const render = fn('renderMetadataPage', 'renderSubsections');
    assert.ok(!render.includes('metadata-release-split'), 'the in-page split is gone');
    assert.ok(!render.includes("id = 'metadata-release-history'"), 'the history section is not created in the page');
    assert.match(render, /paintMetadataReleaseHistory\(\)/);
    assert.match(index, /id="tab-metadata-history"/);
    assert.match(index, /id="metadata-release-history"/);
    assert.match(css, /body\.metadata-mode\.metadata-release-active \.sidebar-right\s*\{[^{}]*display:\s*flex !important/);
    assert.match(css, /body\.metadata-mode\.metadata-release-active \.app-container\s*\{[^{}]*grid-template-columns:[^;]*minmax\(380px, var\(--inspector-w/);
    assert.match(css, /\.metadata-platform-segmented\s*\{[^{}]*flex-wrap:\s*nowrap/);
    assert.match(css, /\.metadata-platform-segment\s*\{[^{}]*white-space:\s*nowrap/);
    assert.match(css, /body\.metadata-mode \.sidebar-right #tab-gallery\s*\{[^{}]*display:\s*none/);
    assert.match(css, /body\.metadata-mode\.metadata-release-active \.sidebar-right #tab-metadata-history\s*\{[^{}]*display:\s*block/);
    assert.ok(!css.includes('.metadata-release-split'), 'split grid CSS is gone');
    assert.ok(!css.includes('.metadata-release-divider'), 'divider CSS is gone');
    assert.ok(!app.includes('metadataAttachReleaseDividerDrag'), 'divider drag is gone');
    assert.ok(!app.includes('metadataHistoryWidth'), 'in-page sidebar width persistence is gone');
});

test('the history sidebar panel is titled Version History with selectable cards', () => {
    assert.match(app, /gallerySubpage === 'release'\s*\n\s*\? t\('Version History'\)/);
    assert.match(zh, /'Version History': '版本历史'/);
    assert.match(css, /\.metadata-release-item\.selected\s*\{[^{}]*border-color:\s*var\(--accent\)/);
    assert.match(css, /\.metadata-release-item\.selected\s*\{[^{}]*background:\s*var\(--accent-subtle\)/);
    const list = fn('paintMetadataReleaseList', 'metadataNewVersionFormElement');
    assert.match(list, /metadataResolveSelectedVersion\(sorted\)/);
    assert.match(list, /isSelected \? ' selected'/);
    assert.match(list, /_metadataSelectedVersionId = v\.id/);
});

test('selection defaults to the latest released version and survives resolution', () => {
    const resolve = fn('metadataResolveSelectedVersion', '\nfunction metadataPendingReleaseForApp');
    assert.match(resolve, /sorted\.find\(v => v && v\.id === _metadataSelectedVersionId\)/);
    assert.match(resolve, /sorted\.find\(metadataVersionIsLive\)/);
    assert.match(resolve, /sorted\.find\(v => v && v\.id === rel\.ascVersionId\) \|\| sorted\[0\]/);
    assert.match(app, /_metadataSelectedVersionId = null;\n    \}/);
});
