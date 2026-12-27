import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

function fn(name, nextMarker) {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `${name} exists`);
    const end = app.indexOf(nextMarker, start);
    assert.ok(end > start, `${name} has an end marker`);
    return app.slice(start, end);
}

test('the auxiliary text list does not read the Elements-tab emptyEl local', () => {
    const aux = fn('updateAuxElementsList', '\nfunction populateTextElementInputs');
    assert.ok(!/\bemptyEl\b/.test(aux),
        'a text-bearing screenshot must not abort screenshot selection with a ReferenceError');
});

test('a normal screenshot card repaints immediately after resetting selection context', () => {
    const handler = app.slice(app.indexOf("item.addEventListener('click', (e) => {", app.indexOf('function updateScreenshotList')));
    assert.match(handler, /state\.selectedIndex = index;[\s\S]{0,220}resetSelectionContext\(\);[\s\S]{0,220}updateScreenshotList\(true\);/);
});
