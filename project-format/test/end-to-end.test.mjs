// Data Contract v1 — Phase 5: end-to-end integration tests.
// Run: node --test project-format/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { validateProject } from '../src/validate-project.mjs';
import { validateAgainstSchemaFile, SCHEMA_DIR } from '../src/ajv.mjs';
import { deepMerge } from '../src/resolver.mjs';
import { fsProject } from './helpers/fs-project.mjs';
import { nodeFsAdapter } from '../src/adapters/node-fs.mjs';
import { writeProject, rmProject } from './helpers/make-project.mjs';
import { makePng } from './helpers/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLE = path.resolve(SCHEMA_DIR, '../examples/MyApp.shotsuno');
const INVALID_DIR = path.resolve(SCHEMA_DIR, '../fixtures/invalid');
const ENGINE_FIXTURES = path.join(HERE, 'fixtures', 'engine-invalid');

// ------------------------------------------------------------------
// 1. The rebuilt example project passes the COMPLETE validator.
test('rebuilt example project passes the complete project validator', async () => {
    const result = await validateProject(EXAMPLE, nodeFsAdapter);
    assert.equal(result.ok, true, JSON.stringify(result.errors, null, 1));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, [], JSON.stringify(result.warnings, null, 1));
    assert.equal(Object.keys(result.resolvedSets).length, 3, 'three Sets resolved');
});

test('example: iPad coverage resolves through the Variant with D4 insertion order', async () => {
    const result = await validateProject(EXAMPLE, nodeFsAdapter);
    const ipadResults = result.resolvedSets['01ARZ3NDEKTSV4RRFFQ69G5FAT'];
    assert.equal(ipadResults.length, 1);
    const resolved = ipadResults[0].resolved;
    assert.equal(ipadResults[0].ok, true);
    assert.equal(resolved.variantId, '01ARZ3NDEKTSV4RRFFQ69G5FAD');
    assert.equal(resolved.referenceWidth, 2064);
    assert.equal(resolved.referenceHeight, 2752);
    // badge (front) + headline (base) + icon (after headline) + screen_main.
    assert.deepEqual(resolved.elements.map(e => e.id),
        ['badge', 'headline', 'icon', 'screen_main']);
    // Variant partial frame override merged over the base frame.
    assert.deepEqual(resolved.elements[3].frame, { x: 96, y: 100, width: 1872, height: 2496 });
});

test('example: zh-Hans set applies the Locale Typography Override', async () => {
    const result = await validateProject(EXAMPLE, nodeFsAdapter);
    const zhResults = result.resolvedSets['01ARZ3NDEKTSV4RRFFQ69G5FAR'];
    assert.equal(zhResults[0].ok, true);
    assert.equal(zhResults[0].resolved.typography.headline.fontSize, 72);
    assert.equal(zhResults[0].resolved.background.source, 'set');
    assert.deepEqual(zhResults[0].resolved.backgroundWindow,
        { x: 0.04, y: 0.03, width: 0.46, height: 0.92 });
    // SetItem overrides applied: itemEn1 shrinks the headline.
    const enItems = result.resolvedSets['01ARZ3NDEKTSV4RRFFQ69G5FAP'];
    assert.equal(enItems[1].resolved.elements[0].style.fontSize, 64);
    assert.equal(enItems[1].resolved.elements[1].visible, false);
});

test('example: full validation is deterministic', async () => {
    const a = JSON.stringify(await validateProject(EXAMPLE, nodeFsAdapter));
    const b = JSON.stringify(await validateProject(EXAMPLE, nodeFsAdapter));
    assert.equal(a, b);
});

// ------------------------------------------------------------------
// 2. The 47 authoritative schema fixtures fail with their frozen
//    expected.json (layer/keyword/instancePath regression guard).
test('authoritative fixtures match their frozen expected.json', async () => {
    const fixtures = fs.readdirSync(INVALID_DIR)
        .filter(f => f.endsWith('.json') && !f.endsWith('.expected.json'))
        .sort();
    assert.equal(fixtures.length, 47);
    for (const file of fixtures) {
        const { schema, instance } = JSON.parse(
            fs.readFileSync(path.join(INVALID_DIR, file), 'utf8'));
        const expected = JSON.parse(
            fs.readFileSync(path.join(INVALID_DIR, file.replace(/\.json$/, '.expected.json')), 'utf8'));
        const { valid, errors } = validateAgainstSchemaFile(schema, instance);
        assert.equal(valid, false, `${file} must stay invalid`);
        assert.ok(errors.length > 0, `${file} must produce diagnostics`);
        const first = errors[0];
        assert.equal(first.keyword, expected.keyword,
            `${file}: expected keyword ${expected.keyword}, got ${first.keyword}`);
        assert.equal(first.instancePath || '/', expected.instancePath,
            `${file}: expected instancePath ${expected.instancePath}, got ${first.instancePath}`);
        assert.equal(expected.layer, 'schema');
        assert.equal(expected.schemaFile, schema);
    }
});

// ------------------------------------------------------------------
// 3. Engine-layer negative fixtures: every case fails at its declared
//    layer with its declared code.
function applyMutations(base, mutations) {
    const { files, binaries } = structuredClone(base);
    const symlinks = {}; // rel -> outside absolute target
    const outsideDirs = [];
    for (const m of mutations ?? []) {
        switch (m.op) {
            case 'patch': {
                const doc = structuredClone(files[m.file]);
                // replaceKeys: patch REPLACES these keys instead of merging.
                for (const k of m.replaceKeys ?? []) delete doc[k];
                files[m.file] = deepMerge(doc, m.patch);
                break;
            }
            case 'deleteFile':
                delete files[m.file];
                break;
            case 'deleteBinary':
                delete binaries[m.rel];
                break;
            case 'corruptBinary':
                binaries[m.rel] = Buffer.from([...binaries[m.rel].slice(0, -1),
                    binaries[m.rel].at(-1) ^ 0xff]);
                break;
            case 'moveBinary':
                binaries[m.to] = binaries[m.from];
                delete binaries[m.from];
                break;
            case 'writePng':
                binaries[m.rel] = makePng(m.width, m.height);
                break;
            case 'symlinkOutside': {
                const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shotsuno-escape-'));
                outsideDirs.push(outsideDir);
                const target = path.join(outsideDir, m.name);
                fs.writeFileSync(target, binaries[m.rel]);
                delete binaries[m.rel];
                symlinks[m.rel] = target;
                break;
            }
            default:
                throw new Error(`unknown mutation op: ${m.op}`);
        }
    }
    return { files, binaries, symlinks, outsideDirs };
}

for (const file of fs.readdirSync(ENGINE_FIXTURES).filter(f => f.endsWith('.json')).sort()) {
    const fixture = JSON.parse(fs.readFileSync(path.join(ENGINE_FIXTURES, file), 'utf8'));
    test(`engine fixture: ${fixture.name}`, async () => {
        const { files, binaries, symlinks, outsideDirs } = applyMutations(fsProject(), fixture.mutations);
        const dir = writeProject(files);
        try {
            for (const [rel, buf] of Object.entries(binaries)) {
                const abs = path.join(dir, rel);
                fs.mkdirSync(path.dirname(abs), { recursive: true });
                fs.writeFileSync(abs, buf);
            }
            for (const [rel, target] of Object.entries(symlinks)) {
                const abs = path.join(dir, rel);
                fs.mkdirSync(path.dirname(abs), { recursive: true });
                fs.symlinkSync(target, abs);
            }
            const result = await validateProject(dir, nodeFsAdapter);
            const severity = fixture.expect.severity;
            const pool = severity === 'warning' ? result.warnings : result.errors;
            const matches = pool.filter(d =>
                d.code === fixture.expect.code &&
                d.layer === fixture.expect.layer &&
                (!fixture.expect.pathPrefix || (d.path ?? '').startsWith(fixture.expect.pathPrefix)));
            assert.ok(matches.length > 0,
                `expected ${severity} ${fixture.expect.code} at layer ${fixture.expect.layer}; got ` +
                `errors=${JSON.stringify(result.errors)} warnings=${JSON.stringify(result.warnings)}`);
        } finally {
            rmProject(dir);
            for (const d of outsideDirs) fs.rmSync(d, { recursive: true, force: true });
        }
    });
}
