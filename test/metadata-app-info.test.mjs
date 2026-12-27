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

test('App Category and Secondary Category use custom category dropdowns instead of text fields', () => {
    const config = fn('metadataAppInfoConfigCard', '\nfunction metadataLoadVersionDetails');
    assert.match(config, /addField\('category', 'App Category', 'The primary category affects App Store search and recommendations\.'\)/);
    assert.match(config, /addField\('secondaryCategory', 'Secondary Category', 'Optional — complements the primary category\.'\)/);
    assert.match(config, /metadataBuildCategoryDropdown\(info, key, labelKey\)/);
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /metadataAppInfoConfigCard\(info\)/);
    assert.ok(!render.includes("['category', 'App Category'"));
    const dropdown = fn('metadataBuildCategoryDropdown', 'document.addEventListener');
    assert.match(dropdown, /metadata-category-button/);
    assert.match(dropdown, /metadata-category-menu/);
    assert.match(dropdown, /role = 'listbox'|role', 'listbox'/);
    assert.ok(!dropdown.includes("createElement('select')"));
    assert.ok(dropdown.includes('WATCH_OS') === false);
});

test('category dropdown lists App Store categories and can clear secondary category', () => {
    const cats = app.slice(app.indexOf('const METADATA_APP_CATEGORY_OPTIONS'), app.indexOf('function metadataAppCategoryLabel'));
    for (const name of ['Books', 'Business', 'Developer Tools', 'Entertainment', 'Games', 'Graphics & Design', 'Health & Fitness', 'Productivity', 'Sports', 'Utilities', 'Weather']) {
        assert.ok(cats.includes(name), name);
    }
    const dropdown = fn('metadataBuildCategoryDropdown', 'document.addEventListener');
    assert.match(dropdown, /options\.unshift\(\['', t\('Not set'\)\]\)/);
    assert.match(dropdown, /metadata-category-check/);
    assert.match(app, /function metadataCloseCategoryMenus\(/);
    assert.match(app, /document\.addEventListener\('click', \(e\) => \{[\s\S]{0,700}\.metadata-category-menu/);
    assert.match(dropdown, /document\.body\.appendChild\(menu\);/);
    assert.match(dropdown, /selected\.focus\(\{ preventScroll: true \}\);/);
    assert.match(css, /\.metadata-category-menu\s*\{[^{}]*position:\s*fixed/);
});

test('App Info facts split languages into Primary Language and Localized Languages rows', () => {
    const facts = fn('metadataAppInfoFactsBlock', '// ===== Version history');
    // Row labels 主要语言 / 本地化语言 share the font treatment of the id rows above.
    assert.match(facts, /rowLabel\.className = 'metadata-app-card-idlabel';/);
    assert.match(facts, /rowLabel\.textContent = t\(labelKey\);/);
    assert.match(facts, /addChipRow\('Primary Language', primary \? \[primary\] : \[\], defaultKey\);/);
    assert.match(facts, /addChipRow\('Localized Languages', localized, ''\);/);
    assert.match(facts, /metadataAvailableLanguages\(\)/);
    assert.match(facts, /addLanguage\(primary\)/);
    assert.match(facts, /metadata-language-name/);
    assert.match(facts, /is-primary/);
    // The old qualifier chip copy (默认 / 本地化) is gone: the row label says it.
    assert.ok(!facts.includes("t('Language')"));
    assert.ok(!facts.includes("t('Default')"));
    assert.ok(!facts.includes("t('Localized')"));
    assert.ok(!facts.includes("t('Default language')"));
    assert.ok(!facts.includes('ov.version'));
    assert.ok(!facts.includes('ov.state'));
    // The primary locale is not repeated in the localized row.
    assert.match(facts, /const localized = sorted\.filter\(code => String\(code\)\.toLowerCase\(\) !== defaultKey\);/);
    assert.match(css, /\.metadata-language-name\.is-primary\s*\{[^{}]*font-weight:\s*700/);
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /metadataAppInfoFactsBlock\(ov, info\)/);
    assert.match(zh, /'Primary Language': '主要语言'/);
    assert.match(zh, /'Localized Languages': '本地化语言'/);
    assert.match(zh, /'Supported Platforms': '支持平台'/);
});

test('bold marks the app default (ASC primary) and the strikethrough marks dropped locales', () => {
    const facts = fn('metadataAppInfoFactsBlock', '// ===== Version history');
    // Bold is the app's default language: the ASC primary locale — the
    // project's defaultLocale must not override it.
    assert.match(facts, /const defaultKey = String\(primary \|\| ''\)\.toLowerCase\(\);/);
    assert.match(facts, /isDefault \? ' is-primary' : ''/);
    assert.ok(!facts.includes("String(state.defaultLocale || '').toLowerCase()"), 'the project defaultLocale does not drive the bold');
    assert.ok(!/is-default/.test(facts), 'the separate is-default class is gone');
    // Currently supported = latest release localizations + synced ASC
    // locales; anything else that older versions carried is struck through
    // — including the default language itself.
    assert.match(facts, /const supportedNow = new Set\(\);/);
    assert.match(facts, /state\.appMetadata\.ascLocales/);
    assert.match(facts, /const latestVersion = sortMetadataReleaseHistory\(/);
    assert.match(facts, /latestVersion\.whatsNew/);
    assert.match(facts, /if \(!key \|\| supportedNow\.has\(key\) \|\| historicalOnly\.has\(key\)\) continue;/);
    assert.match(facts, /historicalOnly\.has\(key\) \? ' is-historical' : ''/);
    assert.match(css, /\.metadata-language-name\.is-historical\s*\{[^{}]*text-decoration:\s*line-through/);
    assert.ok(!css.includes('.metadata-language-name.is-default'), 'dead is-default CSS is gone');
});

test('the overview card shows the identifiers as read-only rows with copy buttons', () => {
    const facts = fn('metadataAppInfoFactsBlock', '// ===== Version history');
    assert.match(facts, /addIdRow\(t\('App Store ID'\), ov\.appId \|\| ''\)/);
    assert.match(facts, /addIdRow\(t\('Bundle ID'\), info\.bundleId \|\| ''\)/);
    assert.match(facts, /addIdRow\(t\('SKU'\), info\.sku \|\| ''\)/);
    assert.match(facts, /metadata-app-card-idrow metadata-fact-copyable/);
    assert.match(facts, /value\.textContent = valueText \|\| t\('Not set'\)/);
    const copy = fn('metadataCreateFactsCopyButton', 'function metadataCloseCategoryMenus');
    assert.match(copy, /navigator\.clipboard\.writeText/);
    assert.match(copy, /metadata-fact-copy/);
    assert.match(css, /\.metadata-fact-copyable:hover \.metadata-fact-copy[^{]*\{[^{}]*opacity:\s*1/);
});

test('the App Info cards use the overview + config card layout', () => {
    assert.match(css, /\.metadata-app-card\s*\{[^{}]*border-radius:\s*12px[^{}]*background:\s*var\(--bg-secondary\)/);
    assert.match(css, /\.metadata-appinfo\s*\{[^{}]*gap:\s*22px/);
    assert.match(css, /\.metadata-config-card\s*\{[^{}]*border-radius:\s*12px/);
    assert.match(css, /\.metadata-config-hint\s*\{[^{}]*font-size:/);
    assert.match(css, /\.metadata-app-card-chips\s*\{[^{}]*flex-wrap:\s*wrap/);
    assert.match(zh, /'Language': '语言'/);
    assert.match(zh, /'App Category': '应用分类'/);
    assert.match(zh, /'Secondary Category': '次级类别'/);
    assert.match(zh, /'Categories & Ranking': '分类与排名'/);
    assert.match(zh, /'The primary category affects App Store search and recommendations\.': '主分类影响 App Store 的搜索与推荐。'/);
    assert.match(zh, /'Optional — complements the primary category\.': '可选，用于补充主分类。'/);
});

test('the category dropdowns show 未设置 in grey when empty', () => {
    const dropdown = fn('metadataBuildCategoryDropdown', 'document.addEventListener');
    assert.match(dropdown, /buttonLabel\.textContent = selectedId\s*\n\s*\? metadataAppCategoryLabel\(selectedRaw\)\s*\n\s*: t\('Not set'\);/);
    assert.match(dropdown, /if \(!selectedId\) buttonLabel\.classList\.add\('empty'\);/);
    assert.match(dropdown, /options\.unshift\(\['', t\('Not set'\)\]\)/);
    assert.match(css, /\.metadata-category-button-label\.empty\s*\{[^{}]*color:\s*var\(--text-tertiary\)/);
    assert.ok(!app.includes("t('None')"), 'the bare None label is gone');
});

test('the ASC primary locale is highlighted in the Primary Language row', () => {
    const facts = fn('metadataAppInfoFactsBlock', '// ===== Version history');
    // Bold marks the APP's primary language — the ASC primary locale. The
    // screenshots project's defaultLocale is a different concept and must
    // not steal the highlight.
    assert.match(facts, /const defaultKey = String\(primary \|\| ''\)\.toLowerCase\(\);/);
    assert.match(facts, /const isDefault = !!highlightKey && key === String\(highlightKey\)\.toLowerCase\(\);/);
    assert.match(facts, /isDefault \? ' is-primary' : ''/);
    assert.match(css, /\.metadata-language-name\.is-primary\s*\{[^{}]*font-weight:\s*700/);
    assert.ok(!css.includes('.metadata-language-name.is-default'));
});

test('languages only found in older versions are struck through and sorted last', () => {
    const facts = fn('metadataAppInfoFactsBlock', '// ===== Version history');
    assert.ok(facts.indexOf('metadataAvailableLanguages()') <
        facts.indexOf('metadataSupportedLocalesForApp(metadataReleaseHistoryAppId())'));
    // Currently supported = the latest release's localizations + the synced
    // ASC locale list — NOT the primary locale and NOT project drafts.
    assert.match(facts, /const supportedNow = new Set\(\);/);
    assert.match(facts, /state\.appMetadata\.ascLocales/);
    assert.match(facts, /latestVersion\.whatsNew/);
    assert.match(facts, /const historicalOnly = new Set\(\);/);
    assert.match(facts, /!key \|\| supportedNow\.has\(key\) \|\| historicalOnly\.has\(key\)/);
    assert.match(facts, /historicalOnly\.add\(key\);\s*\n\s*languages\.push\(String\(code\)\);/);
    assert.match(facts, /historicalOnly\.has\(key\) \? ' is-historical' : ''/);
    assert.match(css, /\.metadata-language-name\.is-historical\s*\{[^{}]*text-decoration:\s*line-through/);
});

test('App Info loads the version history when its language fact needs historical locales', () => {
    const ensure = fn('metadataLoadHistoricalLanguagesIfNeeded', '\n// ===== Version history');
    assert.match(ensure, /metadataReleaseHistoryAppId\(\)/);
    assert.match(ensure, /readMetadataReleaseHistoryCache\(appId\)/);
    assert.match(ensure, /loadMetadataReleaseHistory\(appId\)/);
    const render = fn('renderMetadataPage', '\nfunction renderSubsections');
    assert.match(render, /metadataLoadHistoricalLanguagesIfNeeded\(\);/);
    const load = fn('loadMetadataReleaseHistory', '\npaintMetadataReleaseHistory');
    assert.match(load, /if \(isMetadataSubpage\(gallerySubpage\)\) \{/);
});

test('a language added to the project is selectable in the metadata workspace before the next ASC sync', () => {
    const src = fn('metadataAvailableLanguages', '\nfunction metadataDefaultLanguage');
    const available = new Function('state', 'metadataLocaleList', src + '\nreturn metadataAvailableLanguages;');
    const list = available(
        {
            projectLanguages: ['en-US', 'zh-Hans', 'ja-JP'],
            defaultLocale: 'en-US',
            appMetadata: {
                ascLocales: ['en-US', 'zh-Hans'],
                storeListings: { 'en-US': {}, 'zh-Hans': {}, 'ja-JP': {} },
                release: { whatsNew: { 'en-US': '', 'zh-Hans': '', 'ja-JP': '' } }
            }
        },
        () => ['en-US', 'zh-Hans', 'ja-JP']
    )();
    assert.deepEqual([...new Set(list)], list, 'no duplicates');
    assert.ok(list.includes('ja-JP'), 'the new project language is available before ascLocales catches up');
    assert.ok(list.includes('en-US'));

    // An ASC locale that is not a screenshot project language stays available too.
    const ascOnly = available(
        {
            projectLanguages: ['en-US'], defaultLocale: 'en-US',
            appMetadata: { ascLocales: ['en-US', 'fr-FR'], storeListings: {}, release: { whatsNew: {} } }
        },
        () => ['en-US']
    )();
    assert.ok(ascOnly.includes('fr-FR'));
});

test('the Supported Platforms fact uses the app\'s ASC platforms instead of the Screenshots device groups', () => {
    const facts = fn('metadataAppInfoFactsBlock', '// ===== Version history');
    assert.ok(!facts.includes('PRIMARY_DEVICE_GROUPS'));
    assert.ok(!facts.includes("t('Platforms')"));
    assert.match(facts, /addChipRow\('Supported Platforms', metadataAppSupportedPlatforms\(ov\), '', 'metadata-platform-chip', p => p\);/);
    assert.match(facts, /metadata-platform-chip/);
    const platforms = fn('metadataAppSupportedPlatforms', '\nfunction metadataAppInfoFactsBlock');
    assert.match(platforms, /info\.platforms/);
    assert.match(platforms, /info\.platform/);
    assert.match(platforms, /readMetadataReleaseHistoryCache/);
    assert.match(platforms, /ascAppPlatformLabel/);
    assert.ok(!platforms.includes('PRIMARY_DEVICE_GROUPS'));
    assert.ok(!platforms.includes('Apple Watch'));
    assert.match(app, /if \(p === 'WATCH_OS'\) return 'watchOS';/);

    // The Screenshots taxonomy itself is untouched: it is a canvas device list.
    const groups = app.slice(app.indexOf('const PRIMARY_DEVICE_GROUPS = ['),
        app.indexOf('function isPrimaryModelSize'));
    for (const name of ['iPhone', 'iPhone Duo', 'iPad', 'Mac', 'Apple Watch']) {
        assert.ok(groups.includes("name: '" + name + "'"), name);
    }
});

test('metadataAppSupportedPlatforms maps ASC enums, dedupes and orders them', () => {
    const src = fn('metadataAppSupportedPlatforms', '\nfunction metadataAppInfoFactsBlock');
    const labels = p => ({ IOS: 'iOS', MAC_OS: 'macOS', WATCH_OS: 'watchOS', TV_OS: 'tvOS', VISION_OS: 'visionOS' }[p] || p || '');
    const run = (am, versions, app) => new Function('state', 'metadataReleaseHistoryAppId',
        'readMetadataReleaseHistoryCache', 'ascAccountState', 'ascAppPlatformLabel',
        src + '\nreturn metadataAppSupportedPlatforms;')(
        { appMetadata: am },
        () => (am.ascOverview && am.ascOverview.appId) || '',
        () => versions || [],
        () => (app ? { apps: [app] } : null),
        labels
    )(am.ascOverview);

    // The project's sole platform is macOS: no watchOS, no device-taxonomy names.
    const macOnly = run({
        ascOverview: { appId: 'a1', primaryLocale: 'en-US', platforms: ['MAC_OS'], platform: 'MAC_OS' },
        release: { platform: 'MAC_OS' }
    }, [], null);
    assert.deepEqual(macOnly, ['macOS']);

    // Deduped and in the App Store Connect platform order.
    assert.deepEqual(run({
        ascOverview: { appId: 'a1', platforms: ['MAC_OS', 'IOS', 'IOS'], platform: 'IOS' }
    }, [{ platform: 'MAC_OS' }, { platform: 'TV_OS' }], null), ['iOS', 'macOS', 'tvOS']);

    // No overview yet: the history and the linked account app still name it.
    assert.deepEqual(run({ ascOverview: { appId: 'a1' } },
        [{ platform: 'IOS' }], { id: 'a1', platforms: ['IOS', 'MAC_OS'] }), ['iOS', 'macOS']);

    // Nothing synced at all: only the locally stored release platform is known.
    assert.deepEqual(run({ release: { platform: 'MAC_OS' } }, [], null), ['macOS']);
    assert.deepEqual(run({}, [], null), []);
});

test('language lists follow the CJK-friendly fixed order under a CJK UI', () => {
    // zh/ja/ko UI: fixed order (en, es, fr, zh-Hans, zh-Hant, ja, ko, ru, de,
    // then the rest alphabetically); Western UI: alphabetical by name.
    assert.match(app, /const UI_LANGUAGE_ORDER_CJK = \['en', 'es', 'fr', 'zh-hans', 'zh-hant', 'ja', 'ko', 'ru', 'de'\];/);
    assert.match(app, /function uiLanguageIsCjk\(/);
    assert.match(app, /function sortLanguagesForUi\(/);
    assert.match(app, /uiLanguageIsCjk\(\)/);
    // Applied at every language list: shared app-toolbar selector, translate
    // source menu, gallery label menu, App Info chips.
    assert.match(app, /sortLanguagesForUi\(\s*\n\s*Array\.isArray\(state\.projectLanguages\) \? state\.projectLanguages : \[\], state\.defaultLocale\)/);
    assert.match(app, /function buildAppLanguageSelector\([\s\S]*?sortLanguagesForUi\(/);
    assert.match(app, /for \(const loc of sortLanguagesForUi\(state\.projectLanguages, state\.defaultLocale\)\) \{/);
    assert.match(app, /const sorted = sortLanguagesForUi\(languages, primary\);/);
    // The default language is pinned to the first position.
    assert.match(app, /function sortLanguagesForUi\(locales, defaultLocale\)/);
    assert.match(app, /return \[head, \.\.\.sorted\.filter\(code => String\(code\)\.toLowerCase\(\) !== defKey\)\];/);
    assert.match(zh, /'Default language': '\u9ed8\u8ba4\u8bed\u8a00'/);
});

test('the categories config card has an ASC sync button', () => {
    const config = fn('metadataAppInfoConfigCard', '\nasync function metadataSyncCategoriesFromAsc');
    assert.match(config, /metadata-config-card-head/);
    assert.match(config, /metadata-category-sync-btn/);
    assert.match(config, /METADATA_HISTORY_REFRESH_ICON/);
    assert.match(config, /_metadataCategorySyncing/);
    assert.match(config, /t\('Sync categories from App Store Connect'\)/);
    assert.match(config, /metadataCategorySyncNotice/);
    assert.match(css, /\.metadata-category-sync-btn\s*\{[^{}]*border-radius:\s*7px/);
    assert.match(css, /\.metadata-category-sync-status\.error\s*\{[^{}]*color:\s*#e2534b/);
});

test('the category sync reconciles local, remote and the last synced baseline', () => {
    const sync = fn('metadataSyncCategoriesFromAsc', '\n// The App Info language fact also lists');
    assert.match(sync, /if \(!appId \|\| _metadataCategorySyncing\) return;/);
    assert.match(sync, /include=appInfoLocalizations,primaryCategory,secondaryCategory/);
    assert.match(sync, /preferredStates/);
    // Only remote changed: adopt the remote value.
    assert.match(sync, /Only App Store changed: adopt the remote value\./);
    // Only local changed: push it to App Store Connect.
    assert.match(sync, /patchRels\[s\.key\] = s\.local;/);
    assert.match(sync, /ascApiSend\('PATCH', '\/v1\/appInfos\/'/);
    assert.match(sync, /primaryCategory: \{ data: patchRels\.category \? \{ type: 'appCategories', id: patchRels\.category \} : null \}/);
    // Both changed: conflict — the App Store value wins and is reported.
    assert.match(sync, /Both sides changed: conflict — the App Store value wins\./);
    assert.match(sync, /t\('Category conflict \(\{detail\}\) — the App Store value was applied\.'/);
    // The applied values become the next baseline.
    assert.match(sync, /rec\.lastSynced = \{/);
    assert.match(sync, /_metadataCategorySyncing = false;/);
    assert.match(sync, /renderMetadataPage\(\);/);
    assert.match(zh, /'Categories synced with App Store\.': '已与 App Store 同步分类。'/);
    assert.match(zh, /'Category conflict \(\{detail\}\) — the App Store value was applied\.': '分类冲突（\{detail\}），已采用 App Store 的设置。'/);
});
