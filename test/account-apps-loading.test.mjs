import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

test('the first app-list load paints a prominent animated status instead of plain text', () => {
    assert.match(app, /const initialLoading = st\.loading && !st\.apps\.length;/);
    assert.match(app, /if \(initialLoading\) \{\s+host\.appendChild\(buildAccountAppsLoading\(\)\);/);
    assert.match(app, /host\.setAttribute\('aria-busy', initialLoading \? 'true' : 'false'\)/);
    assert.match(app, /function buildAccountAppsLoading\(\)/);
    assert.match(app, /loading\.setAttribute\('role', 'status'\)/);
    assert.match(app, /loading\.setAttribute\('aria-live', 'polite'\)/);
    assert.match(app, /account-apps-loader-ring/);
    assert.match(app, /account-apps-loader-halo/);
});

test('the app-list loader is large and animated', () => {
    assert.match(css, /\.account-apps-loading\s*\{[^{}]*min-height:\s*clamp\(300px, 46vh, 480px\)/);
    assert.match(css, /\.account-apps-loader\s*\{[^{}]*width:\s*120px; height:\s*120px/);
    assert.match(css, /\.account-apps-loader-ring\s*\{[^{}]*animation:\s*account-apps-loader-spin/);
    assert.match(css, /@keyframes account-apps-loader-spin/);
    assert.match(css, /@keyframes account-apps-loader-pulse/);
});

test('the new loading copy is localized in Chinese', () => {
    assert.match(zh, /'Loading apps…': '正在加载应用…'/);
    assert.match(zh, /'Syncing apps, versions, and project links…': '正在同步应用、版本和项目关联…'/);
});
