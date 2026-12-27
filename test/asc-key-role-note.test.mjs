import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

test('the API key instructions carry the role note below the first step', () => {
    const firstStep = index.indexOf('id="asc-step-visit"');
    const secondStep = index.indexOf('id="asc-step-file"', firstStep);
    const noteAt = index.indexOf('class="asc-guide asc-key-role-note"', firstStep);
    const firstStepTitleAt = index.indexOf('asc-step-text', firstStep);
    assert.ok(firstStepTitleAt < noteAt && noteAt < secondStep, 'the note sits below the first line and above the second step');
    assert.match(index, /<p class="asc-guide asc-key-role-note" id="asc-key-role-note">Requires App Manager \(recommended\) or Admin access\.<\/p>/);
    assert.match(index, new RegExp(`id="asc-step-visit"[^>]*aria-describedby="asc-key-role-note"`));
});

test('the role note is indented with the first step text rather than its bullet', () => {
    assert.match(css, /\.asc-step-with-note\s*\{[^{}]*align-items:\s*flex-start/);
    assert.match(css, /\.asc-step-with-note \.asc-step-dot\s*\{[^{}]*margin-top:/);
    assert.match(css, /\.asc-step-body\s*\{[^{}]*display:\s*flex;[^{}]*flex-direction:\s*column/);
});

test('the role note says App Manager (recommended) or Admin in Chinese', () => {
    assert.match(zh, /'Requires App Manager \(recommended\) or Admin access\.': '必须拥有 App Manager 权限（推荐）或 Admin 权限'/);
    assert.match(css, /\.asc-key-role-note\s*\{[^{}]*font-size:/);
    assert.match(css, /\.asc-key-role-note\s*\{[^{}]*color:\s*var\(--text-secondary\)/);
});
