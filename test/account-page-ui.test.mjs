import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '');

test('account platform filter reserves room for its chevron', () => {
    const rule = css.match(/\n\.account-platform\s*\{([^{}]*)\}/);
    assert.ok(rule, 'account platform select rule exists');
    const body = stripComments(rule[1]);
    assert.match(body, /padding:\s*6px 30px 6px 10px/);
    assert.match(body, /background-position:\s*right 9px center/);
    assert.doesNotMatch(body, /(?:^|;)\s*background\s*:/,
        'must not reset the shared select chevron with the background shorthand');
});

test('account page shows a hover edit button and inline name input', () => {
    assert.ok(index.includes('id="account-title-edit"'));
    assert.ok(index.includes('id="account-title-input"'));
    assert.match(css, /\.account-title-row:hover \.account-title-edit,\s*\.account-title-edit:focus-visible\s*\{[^{}]*opacity:\s*1/);
    assert.ok(app.includes('function initAccountTitleEdit()'));
    assert.ok(app.includes('initAccountTitleEdit();'));
    assert.ok(app.includes('window.DeerWorksASC.setApiKeyName(next)'));
});

test('account page hides the Preview toolbar button', () => {
    assert.match(css, /body\.account-mode #preview-strip-btn\s*\{\s*display:\s*none\s*!important/);
});

test('current-project labels use the short Current wording', () => {
    assert.ok(app.includes("t('(Current)')"));
    assert.ok(!app.includes('(Current Project)'));
    assert.match(zh, /'\(Current\)': '（当前）'/);
});

test('account app version renders on its own line', () => {
    assert.ok(app.includes("bundleEl.className = 'account-app-bundle'"));
    assert.ok(app.includes("versionEl.className = 'account-app-version'"));
    assert.ok(!app.includes('[app.bundleId, app.versionString]'));
});
