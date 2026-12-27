// Round-trip coverage for frameless multi-Capture designs emitted by the
// flattened-design decomposition workspace.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { RED_1X1_PNG, buildSampleRecord } from './helpers/sample-record.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');

function loadSandbox() {
    const sandbox = {
        window: {}, crypto: globalThis.crypto, TextEncoder, TextDecoder,
        structuredClone, console, setTimeout, clearTimeout,
        atob: globalThis.atob, btoa: globalThis.btoa
    };
    sandbox.globalThis = sandbox;
    const context = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'vendor', 'ajv-bundle.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'contract-engine.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'contract-mapping.js'), 'utf8'), context);
    return sandbox.window;
}

function framelessRecord() {
    const record = buildSampleRecord();
    const png = `data:image/png;base64,${RED_1X1_PNG.toString('base64')}`;
    const shot = record.deviceGroups['iphone-di-large'].screenshots[0];
    const base = shot.screenshot;
    shot.orientation = 'portrait';
    shot.localizedImages = { en: { src: png, name: 'Hero en' } };
    shot.text.headlineLanguages = ['en'];
    shot.text.subheadlineLanguages = ['en'];
    shot.text.headlines = { en: 'Beautiful app' };
    shot.text.subheadlines = { en: 'Get it now' };
    shot.elements = [{
        id: 'text-el', type: 'text', x: 50, y: 20, width: 50, rotation: 0,
        opacity: 100, layer: 'above-text', image: null, src: null,
        name: 'Headline', text: 'Beautiful app', texts: { en: 'Beautiful app' },
        font: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
        fontSize: 96, fontWeight: '700', fontColor: '#ffffff', italic: false,
        frame: 'none', frameColor: '#ffffff', frameScale: 100,
        textAlign: 'center', lineHeight: 1.08
    }];
    record.captures = [
        { id: 'appcap-a', lang: 'en', src: png, name: 'Screen 1', width: 1, height: 1 },
        { id: 'appcap-b', lang: 'en', src: png, name: 'Screen 2', width: 1, height: 1 }
    ];
    shot.devices = [
        {
            id: 'placement-a', deviceClass: 'none', renderMode: 'plain',
            fullscreen: true,
            captures: { en: 'appcap-a' }, popouts: [],
            screenshot: { ...base, scale: 60, x: -20, y: -25, cornerRadius: 0 }
        },
        {
            id: 'placement-b', deviceClass: 'none', renderMode: 'plain',
            captures: { en: 'appcap-b' }, popouts: [],
            screenshot: { ...base, scale: 30, x: 24, y: 30, cornerRadius: 20 }
        }
    ];
    shot.screenshot = shot.devices[0].screenshot;
    shot.popouts = [];
    return record;
}

test('frameless multi-capture design keeps one Capture per placement and its Full Screen state', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const record = framelessRecord();
    const { docs, binaries, contractMap } = await mapping.serializeProject(record, {
        name: 'Demo', fileCreatedAt: '2026-12-13T00:00:00Z'
    });
    const design = Object.entries(docs).find(([key]) => key.startsWith('Designs/'))[1];
    const captures = design.elements.filter(el => el.type === 'capture');
    assert.equal(captures.length, 2);
    assert.deepEqual([...captures.map(el => el.slotId)], ['main_screen', 'screen_1']);
    assert.equal(design.extensions.deerworks.framelessPlacements.length, 2);
    const set = Object.entries(docs).find(([key]) => key.startsWith('ScreenshotSets/'))[1];
    assert.deepEqual(Object.keys(set.items[0].slotBindings).sort(), ['main_screen', 'screen_1']);
    assert.equal(new Set(Object.values(set.items[0].slotBindings)).size, 2);

    const adapter = engine.createMemoryAdapter('mem', { ...docs, ...binaries });
    const result = await engine.validateProject('mem', adapter);
    assert.deepEqual([...result.errors], [], JSON.stringify([...result.errors]));
    assert.ok([...result.warnings].every(warning => warning.code === 'CAPTURE_ASPECT_MISMATCH'));

    const restored = mapping.deserializePackage(result.project, binaries);
    const shot = restored.record.deviceGroups['iphone-di-large'].screenshots[0];
    assert.equal(shot.devices.length, 2);
    assert.ok(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(shot.devices[0].captures.en));
    assert.ok(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(shot.devices[1].captures.en));
    assert.notEqual(shot.devices[0].captures.en, shot.devices[1].captures.en);
    assert.equal(shot.devices[1].screenshot.scale, 30);
    assert.equal(shot.devices[1].screenshot.cornerRadius, 20);
    assert.equal(shot.devices[0].fullscreen, true);
    assert.equal(shot.devices[1].fullscreen, false);
    assert.equal(restored.record.captures.length, 2);
    assert.equal(shot.elements[0].textAlign, 'center');
    assert.equal(shot.elements[0].lineHeight, 1.08);

    // Re-saving a package that was just opened must not churn Capture IDs.
    restored.record.contractMap = restored.contractMap;
    const second = await mapping.serializeProject(restored.record, { name: 'Demo' });
    const set2 = Object.entries(second.docs).find(([key]) => key.startsWith('ScreenshotSets/'))[1];
    assert.equal(JSON.stringify(set2.items[0].slotBindings), JSON.stringify(set.items[0].slotBindings));
    assert.equal(JSON.stringify(restored.contractMap.captureIds), JSON.stringify(contractMap.captureIds));
    assert.equal(design.extensions.deerworks.framelessPlacements[0].fullscreen, true);
});

test('a text element missing one language still gets a Strings key and passes validation', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const record = buildSampleRecord();
    const shot = record.deviceGroups['iphone-di-large'].screenshots[0];
    shot.elements = [{
        id: 'text-el-locale', type: 'text', x: 50, y: 20, width: 50, rotation: 0,
        opacity: 100, layer: 'above-text', image: null, src: null,
        name: 'Element', text: 'Element label', texts: { en: 'Element label' },
        font: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
        fontSize: 60, fontWeight: '600', fontColor: '#ffffff', italic: false,
        frame: 'none', frameColor: '#ffffff', frameScale: 100,
        textAlign: 'center', lineHeight: 1.08
    }];
    const { docs, binaries } = await mapping.serializeProject(record, {
        name: 'Demo', fileCreatedAt: '2026-12-13T00:00:00Z'
    });
    const zhStrings = docs['Localizations/zh-Hans/strings.json'].strings;
    assert.equal(zhStrings['s0_elem_0'], '',
        'the missing zh-Hans translation must still emit the textBinding key');
    const adapter = engine.createMemoryAdapter('mem', { ...docs, ...binaries });
    const result = await engine.validateProject('mem', adapter);
    assert.equal(result.errors.some(error => error.code === 'TEXT_KEY_NOT_FOUND'), false,
        JSON.stringify(result.errors.filter(error => error.code === 'TEXT_KEY_NOT_FOUND')));
});

test('project-capture Gallery labels use a schema-valid ULID source only in the contract and round-trip', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const record = buildSampleRecord();
    record.galleryLabels = {
        '__deerworks_project_captures__': {
            cap_1: { locale: 'en', contentHash: 'a'.repeat(64) }
        }
    };
    const { docs, binaries } = await mapping.serializeProject(record, { name: 'Demo' });
    const labelDoc = docs['Gallery/labels/01ARZ3NDEKTSV4RRFFQ69G5FAV.json'];
    assert.ok(labelDoc, 'project-capture labels must use a ULID filename in the package');
    assert.equal(labelDoc.sourceId, '01ARZ3NDEKTSV4RRFFQ69G5FAV');
    assert.equal(docs['Gallery/labels/__deerworks_project_captures__.json'], undefined);

    const adapter = engine.createMemoryAdapter('mem', { ...docs, ...binaries });
    const result = await engine.validateProject('mem', adapter);
    assert.deepEqual([...result.errors], [], JSON.stringify(result.errors));

    const restored = mapping.deserializePackage(result.project, binaries);
    assert.equal(JSON.stringify(restored.record.galleryLabels), JSON.stringify(record.galleryLabels));
    assert.equal(restored.record.galleryLabels['__deerworks_project_captures__'].cap_1.locale, 'en');
});
