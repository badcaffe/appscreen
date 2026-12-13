// Data Contract v1 — Phase 1: schema layer tests.
// Run: node --test project-format/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { getValidator, listSchemaFiles, SCHEMA_DIR, validateAgainstSchemaFile } from '../src/ajv.mjs';
import { validCases, invalidCases } from './helpers/schema-cases.mjs';

const V1_ROOT = path.resolve(SCHEMA_DIR, '..');
const EXAMPLE_DIR = path.join(V1_ROOT, 'examples', 'MyApp.shotsuno');
const INVALID_FIXTURES = path.join(V1_ROOT, 'fixtures', 'invalid');

// Authoritative example documents and the schema each must satisfy.
// Layout convention: Designs/<slug>-<ULID>/design.json + variant.<class>.json.
const PROJECT_FILES = {
    'manifest.json': 'manifest.schema.json',
    'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json': 'design.schema.json',
    'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json': 'variant.schema.json',
    'Designs/feature-01ARZ3NDEKTSV4RRFFQ69G5FAC/design.json': 'design.schema.json',
    'Captures/home-en-01ARZ3NDEKTSV4RRFFQ69G5FAH/capture.json': 'capture.schema.json',
    'Captures/home-zh-01ARZ3NDEKTSV4RRFFQ69G5FAJ/capture.json': 'capture.schema.json',
    'Captures/home-ipad-01ARZ3NDEKTSV4RRFFQ69G5FAK/capture.json': 'capture.schema.json',
    'Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAE/asset.json': 'asset.schema.json',
    'Assets/bg-01ARZ3NDEKTSV4RRFFQ69G5FAF/asset.json': 'asset.schema.json',
    'Assets/icon-01ARZ3NDEKTSV4RRFFQ69G5FAG/asset.json': 'asset.schema.json',
    'Typography/typography.json': 'typography.schema.json',
    'Localizations/en-US/strings.json': 'strings.schema.json',
    'Localizations/en-US/typography-overrides.json': 'typography-overrides.schema.json',
    'Localizations/zh-Hans/strings.json': 'strings.schema.json',
    'Localizations/zh-Hans/typography-overrides.json': 'typography-overrides.schema.json',
    'ScreenshotSets/default-en-US-01ARZ3NDEKTSV4RRFFQ69G5FAP.json': 'screenshot-set.schema.json',
    'ScreenshotSets/cpp-zh-Hans-01ARZ3NDEKTSV4RRFFQ69G5FAR.json': 'screenshot-set.schema.json',
    'ScreenshotSets/ipad-en-US-01ARZ3NDEKTSV4RRFFQ69G5FAT.json': 'screenshot-set.schema.json'
};

test('all schemas compile under Ajv strict mode', () => {
    const files = listSchemaFiles();
    assert.equal(files.length, 10);
    for (const file of files) {
        assert.doesNotThrow(() => getValidator(file), `${file} must compile`);
    }
});

for (const [rel, schemaFile] of Object.entries(PROJECT_FILES)) {
    test(`example document schema-valid: ${rel}`, () => {
        const doc = JSON.parse(fs.readFileSync(path.join(EXAMPLE_DIR, rel), 'utf8'));
        const { valid, errors } = validateAgainstSchemaFile(schemaFile, doc);
        assert.equal(valid, true, `${rel} should pass ${schemaFile}: ${JSON.stringify(errors)}`);
    });
}

test('authoritative invalid fixtures are all rejected at the schema layer', (t) => {
    const files = fs.readdirSync(INVALID_FIXTURES)
        .filter(f => f.endsWith('.json') && !f.endsWith('.expected.json'))
        .sort();
    assert.equal(files.length, 47, 'expected the 47 known negative fixtures');
    const unexpectedlyValid = [];
    for (const file of files) {
        const { schema, instance } = JSON.parse(
            fs.readFileSync(path.join(INVALID_FIXTURES, file), 'utf8'));
        const { valid } = validateAgainstSchemaFile(schema, instance);
        if (valid) unexpectedlyValid.push(file);
    }
    assert.deepEqual(unexpectedlyValid, [],
        `fixtures that must fail schema validation: ${unexpectedlyValid.join(', ')}`);
});

for (const c of validCases) {
    test(`valid structural case: ${c.name}`, () => {
        const { valid, errors } = validateAgainstSchemaFile(c.schemaFile, c.instance);
        assert.equal(valid, true, `should pass ${c.schemaFile}: ${JSON.stringify(errors)}`);
    });
}

for (const c of invalidCases) {
    test(`invalid structural case: ${c.name}`, () => {
        const { valid, errors } = validateAgainstSchemaFile(c.schemaFile, c.instance);
        assert.equal(valid, false, `should be rejected by ${c.schemaFile}`);
        if (c.expect) {
            assert.ok(
                errors.some(e => e.keyword === c.expect.keyword),
                `expected a '${c.expect.keyword}' error, got: ${JSON.stringify(errors)}`
            );
        }
    });
}
