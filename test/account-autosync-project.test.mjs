import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = app.indexOf('async function createProjectFromFile(');
const end = app.indexOf('\n// Open an existing .deer project', start);
const fn = start >= 0 && end > start ? app.slice(start, end) : '';

test('creating a project from the Account page starts Sync Data automatically', () => {
    assert.ok(fn, 'createProjectFromFile() exists');
    assert.match(fn, /await saveState\(\);/);
    assert.match(fn, /if \(ascBinding\) \{[\s\S]*?ascLoadProjectSummaries\(\)[\s\S]*?ascStartDownload\(app\)/);
    assert.ok(fn.indexOf('await saveState();') < fn.indexOf('ascStartDownload(app)'),
        'the binding must be saved before the sync dialog reads it back');
});

test('auto-sync has an app fallback when the Account list cache lacks the app', () => {
    assert.match(fn, /const app = \(st\.apps \|\| \[\]\)\.find\(a => a\.id === ascBinding\.appId\) \|\| \{/);
    assert.match(fn, /id: ascBinding\.appId/);
    assert.match(fn, /name: ascBinding\.name \|\| ''/);
});

test('auto-sync is gated by the ascBinding created only from the Account page', () => {
    const callAt = fn.indexOf('ascStartDownload(app)');
    const guardAt = fn.lastIndexOf('if (ascBinding) {', callAt);
    const returnAt = fn.indexOf('return id;', callAt);
    assert.ok(guardAt >= 0 && guardAt < callAt && callAt < returnAt,
        'ascStartDownload must sit inside the ascBinding block before the function returns');
});
