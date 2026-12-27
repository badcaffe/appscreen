import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

test('the Mockups tab and panel are named Device / 设备', () => {
    assert.match(index, /data-tab="screenshot" title="Device"/);
    assert.match(index, /<span>Device<\/span>/);
    assert.match(app, /screenshot: 'Device'/);
    assert.match(zh, /'Device': '设备'/);
});

test('the device menu uses Device Frame and the full Auto Assign Frame / No Frame labels', () => {
    assert.ok(app.includes("addHeader(t('Device Frame'))"));
    assert.ok(app.includes("addOpt(t('Auto Assign Frame'), placement.autoResolved"));
    assert.ok(app.includes("addOpt(t('No Frame'), isFrameless"));
    assert.match(zh, /'Device Frame': '设备外框'/);
    assert.match(zh, /'No Frame': '无外框'/);
    assert.match(zh, /'Auto Assign Frame': '自动指定外框'/);
    assert.ok(app.includes("t('Full Screen')"));
    assert.ok(!app.includes(">Full Screen</button>"));
});

test('the device menu has a divider after No Frame and none between Clear capture and Remove Device', () => {
    const start = app.indexOf('function openMockupCardMenu(');
    const end = app.indexOf('\n// Shared fixed-position placement', start);
    assert.ok(start >= 0 && end > start);
    const menuCode = app.slice(start, end);
    assert.match(menuCode, /addOpt\(t\('No Frame'\)[^\n]*\n\s*addDivider\(\);/);
    assert.match(menuCode, /if \(placement\.captures\?\.\[lang\]\) \{[\s\S]*?addOpt\(t\('Clear capture'\)[\s\S]*?\} else \{\s*addDivider\(\);\s*\}\s*addOpt\(t\('Remove Device'\)/);
});

test('placement pickers show their full list instead of scrolling', () => {
    const block = css.match(/\n\.placement-picker\s*\{([^{}]*)\}/);
    assert.ok(block, 'base placement picker rule exists');
    assert.match(block[1], /max-height:\s*none/);
    assert.match(block[1], /overflow-y:\s*visible/);
});

test('the en-US language label is shown as English / 英语', () => {
    assert.ok(app.includes("'en-US': 'English'"));
    assert.ok(!app.includes('English (US)'));
    assert.match(zh, /'English \(US\)': '英语'/);
});
