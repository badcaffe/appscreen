// Smoke test: the generated browser bundles execute in a sandbox and the
// engine validates documents and full projects through the memory adapter.
// Run: node --test project-format/test/bundle.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');

function loadBundles() {
    const sandbox = {
        window: {},
        crypto: globalThis.crypto,
        TextEncoder,
        TextDecoder,
        structuredClone,
        console,
        setTimeout,
        clearTimeout
    };
    sandbox.globalThis = sandbox;
    const context = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'vendor', 'ajv-bundle.js'), 'utf8'),
        context, { filename: 'vendor/ajv-bundle.js' });
    vm.runInContext(fs.readFileSync(path.join(REPO, 'contract-engine.js'), 'utf8'),
        context, { filename: 'contract-engine.js' });
    return sandbox.window;
}

test('bundles expose Ajv globals and the DeerWorksEngine API', () => {
    const w = loadBundles();
    assert.ok(w.DeerWorksAjv2020, 'Ajv global present');
    assert.ok(w.DeerWorksAjvFormats, 'ajv-formats global present');
    const engine = w.DeerWorksEngine;
    assert.ok(engine, 'engine global present');
    for (const key of ['generateUlid', 'validateAgainstSchemaFile', 'loadProject', 'validateProjectSemantics',
        'resolveSetItem', 'resolveSet', 'validateProject', 'createMemoryAdapter', 'createTauriAdapter',
        'deepMerge', 'insertAddedElements', 'readImageDimensions']) {
        assert.equal(typeof engine[key], 'function', `engine.${key} is a function`);
    }
    assert.equal(typeof engine.DEVICE_REGISTRY, 'object');
});

test('bundle: schema validation works end to end', () => {
    const engine = loadBundles().DeerWorksEngine;
    const valid = engine.validateAgainstSchemaFile('manifest.schema.json', {
        format: 'com.deerworks.project',
        formatVersion: 1,
        projectId: '01ARZ3NDEKTSV4RRFFQ69G5FAA',
        createdAt: '2026-12-13T00:00:00Z',
        defaultLocale: 'en-US'
    });
    assert.equal(valid.valid, true, JSON.stringify(valid.errors));

    const invalid = engine.validateAgainstSchemaFile('manifest.schema.json', {
        format: 'com.deerworks.project',
        formatVersion: 2,
        projectId: 'nope',
        createdAt: 'not-a-date',
        defaultLocale: 'en-US'
    });
    assert.equal(invalid.valid, false);
});

test('bundle: validates a full project through the memory adapter', async () => {
    const engine = loadBundles().DeerWorksEngine;
    const png1x1 = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
        0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 0x90, 0x77, 0x53, 0xde,
        0, 0, 0, 10, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00,
        0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4,
        0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
    ]);
    const sha = await engine.createMemoryAdapter('mem', {}).digestHex(png1x1);
    const files = {
        'manifest.json': JSON.stringify({
            format: 'com.deerworks.project', formatVersion: 1,
            projectId: '01ARZ3NDEKTSV4RRFFQ69G5FAA',
            createdAt: '2026-12-13T00:00:00Z', defaultLocale: 'en-US'
        }),
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json': JSON.stringify({
            id: '01ARZ3NDEKTSV4RRFFQ69G5FAB', name: 'Hero',
            baseDeviceClass: 'iphone-di-large', supportedDeviceClasses: ['iphone-di-large'],
            referenceWidth: 1290, referenceHeight: 2796,
            background: { source: 'own', color: '#101820' },
            elements: [{
                id: 'shot_main', type: 'capture',
                frame: { x: 70, y: 298, width: 1150, height: 2498 },
                slotId: 'main_screen'
            }]
        }),
        'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAC/capture.json': JSON.stringify({
            id: '01ARZ3NDEKTSV4RRFFQ69G5FAC',
            source: { type: 'import', deviceClass: 'iphone-di-large', locale: 'en-US',
                capturedAt: '2026-12-13T00:00:00Z' },
            image: { path: 'img/screen.png', sha256: sha }
        }),
        'Typography/typography.json': JSON.stringify({
            roles: { headline: { font: { source: 'system', family: 'SF Pro', weight: 700 }, fontSize: 64 } }
        }),
        'Localizations/en-US/strings.json': JSON.stringify({
            id: '01ARZ3NDEKTSV4RRFFQ69G5FAD', locale: 'en-US', strings: { headline: 'Hello' }
        }),
        'Localizations/en-US/typography-overrides.json': JSON.stringify({ locale: 'en-US', roles: {} }),
        'ScreenshotSets/s1.json': JSON.stringify({
            id: '01ARZ3NDEKTSV4RRFFQ69G5FAE', name: 'S', locale: 'en-US',
            deviceClass: 'iphone-di-large', purpose: 'default',
            stringsRef: '01ARZ3NDEKTSV4RRFFQ69G5FAD',
            items: [{ id: '01ARZ3NDEKTSV4RRFFQ69G5FAF', designRef: '01ARZ3NDEKTSV4RRFFQ69G5FAB',
                order: 0, slotBindings: { main_screen: '01ARZ3NDEKTSV4RRFFQ69G5FAC' } }]
        }),
        'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAC/img/screen.png': png1x1
    };
    const adapter = engine.createMemoryAdapter('mem', files);
    const result = await engine.validateProject('mem', adapter);
    // vm-realm arrays need copying into the host realm for deepStrictEqual.
    assert.deepEqual([...result.errors.map(e => `${e.code}@${e.layer}`)], [],
        JSON.stringify([...result.errors]));
    assert.deepEqual([...result.warnings.map(w => w.code)], [], JSON.stringify([...result.warnings]));
    assert.equal(Object.keys(result.resolvedSets).length, 1);
});

test('bundle: ULID generator matches the D3 pattern', () => {
    const engine = loadBundles().DeerWorksEngine;
    for (let i = 0; i < 50; i++) {
        assert.match(engine.generateUlid(), /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    }
});
