// Gallery v2.1 (optional) — schema-level smoke tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAgainstSchemaFile } from '../src/ajv.mjs';

const SOURCE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const HASH = 'a'.repeat(64);

test('gallery sources schema accepts a valid source list', () => {
    const { valid, errors } = validateAgainstSchemaFile('gallery-sources.schema.json', {
        sources: [{ id: SOURCE_ID, name: 'Desktop', recursive: false }]
    });
    assert.equal(valid, true, JSON.stringify(errors));
});

test('gallery sources schema rejects a non-ULID source id', () => {
    const { valid } = validateAgainstSchemaFile('gallery-sources.schema.json', {
        sources: [{ id: 'not-a-ulid', name: 'Desktop', recursive: false }]
    });
    assert.equal(valid, false);
});

test('gallery sources schema accepts optional skipDirs', () => {
    const { valid, errors } = validateAgainstSchemaFile('gallery-sources.schema.json', {
        sources: [{ id: SOURCE_ID, name: 'Project', recursive: true, skipDirs: ['build', 'build/ios'] }]
    });
    assert.equal(valid, true, JSON.stringify(errors));
});

test('gallery sources schema rejects duplicate skipDirs', () => {
    const { valid } = validateAgainstSchemaFile('gallery-sources.schema.json', {
        sources: [{ id: SOURCE_ID, name: 'Project', recursive: true, skipDirs: ['build', 'build'] }]
    });
    assert.equal(valid, false);
});

test('gallery sources schema accepts optional per-source sizeFilter', () => {
    const { valid, errors } = validateAgainstSchemaFile('gallery-sources.schema.json', {
        sources: [{ id: SOURCE_ID, name: 'Project', recursive: true, sizeFilter: { minWidth: 128, maxHeight: 4096 } }]
    });
    assert.equal(valid, true, JSON.stringify(errors));
});

test('gallery sources schema rejects negative sizeFilter values', () => {
    const { valid } = validateAgainstSchemaFile('gallery-sources.schema.json', {
        sources: [{ id: SOURCE_ID, name: 'Project', recursive: true, sizeFilter: { minWidth: -1 } }]
    });
    assert.equal(valid, false);
});

test('gallery label schema accepts locale + optional contentHash', () => {
    const { valid, errors } = validateAgainstSchemaFile('gallery-label.schema.json', {
        sourceId: SOURCE_ID,
        items: [
            { path: 'Shots/home.png', locale: 'zh-Hans', contentHash: HASH },
            { path: 'Shots/empty.png', locale: 'en-US' }
        ]
    });
    assert.equal(valid, true, JSON.stringify(errors));
});

test('gallery label schema rejects uppercase contentHash and invalid locale', () => {
    const upperHash = validateAgainstSchemaFile('gallery-label.schema.json', {
        sourceId: SOURCE_ID,
        items: [{ path: 'home.png', locale: 'en-US', contentHash: HASH.toUpperCase() }]
    });
    assert.equal(upperHash.valid, false);
    const badLocale = validateAgainstSchemaFile('gallery-label.schema.json', {
        sourceId: SOURCE_ID,
        items: [{ path: 'home.png', locale: 'not a locale' }]
    });
    assert.equal(badLocale.valid, false);
});
