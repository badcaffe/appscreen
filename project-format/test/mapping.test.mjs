// Round-trip tests: app record -> contract package -> engine validation ->
// app record. The mapping module is a classic script, so it is evaluated in
// a vm sandbox alongside the generated engine bundles (the same way the app
// loads them).
// Run: node --test project-format/test/mapping.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSampleRecord, RED_1X1_PNG } from './helpers/sample-record.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');

function loadSandbox() {
    const sandbox = {
        window: {},
        crypto: globalThis.crypto,
        TextEncoder,
        TextDecoder,
        structuredClone,
        console,
        setTimeout,
        clearTimeout,
        atob: globalThis.atob,
        btoa: globalThis.btoa
    };
    sandbox.globalThis = sandbox;
    const context = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'vendor', 'ajv-bundle.js'), 'utf8'),
        context, { filename: 'vendor/ajv-bundle.js' });
    vm.runInContext(fs.readFileSync(path.join(REPO, 'contract-engine.js'), 'utf8'),
        context, { filename: 'contract-engine.js' });
    vm.runInContext(fs.readFileSync(path.join(REPO, 'contract-mapping.js'), 'utf8'),
        context, { filename: 'contract-mapping.js' });
    return sandbox.window;
}

test('serialize -> engine validation: the package is contract-clean', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const { docs, binaries, contractMap } = await mapping.serializeProject(buildSampleRecord(), { name: 'Demo', fileCreatedAt: '2026-12-13T00:00:00Z' });
    assert.ok(docs['manifest.json']);
    const adapter = engine.createMemoryAdapter('mem', { ...docs, ...binaries });
    const result = await engine.validateProject('mem', adapter);
    assert.deepEqual([...result.errors.map(e => `${e.code}@${e.layer}: ${e.message}`)], [],
        JSON.stringify([...result.errors]));
    assert.deepEqual([...result.warnings.map(x => x.code)], [], JSON.stringify([...result.warnings]));
    assert.ok(contractMap.projectId);
    assert.ok(Object.keys(binaries).length >= 1, 'capture + graphic binaries');
});

test('deserialize restores the app record (round trip)', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const original = buildSampleRecord();
    const { docs, binaries } = await mapping.serializeProject(original, { name: 'Demo', fileCreatedAt: '2026-12-13T00:00:00Z' });
    const adapter = engine.createMemoryAdapter('mem', { ...docs, ...binaries });
    const validated = await engine.validateProject('mem', adapter);
    assert.deepEqual([...validated.errors], [], 'precondition: valid package');

    const { record, contractMap } = mapping.deserializePackage(validated.project, binaries);
    assert.equal(record.name, 'Demo');
    assert.deepEqual([...record.projectLanguages], ['en', 'zh-Hans']);
    const group = record.deviceGroups['iphone-di-large'];
    assert.ok(group, 'device group restored');
    assert.equal(group.screenshots.length, 1);
    const shot = group.screenshots[0];
    assert.equal(shot.name, 'Hero');
    assert.equal(shot.text.headlines['en'], 'Beautiful app');
    assert.equal(shot.text.headlines['zh-Hans'], '漂亮的应用');
    assert.equal(shot.text.subheadlines['zh-Hans'], '立即下载');
    assert.equal(shot.localizedImages['en'].src, `data:image/png;base64,${RED_1X1_PNG.toString('base64')}`);
    assert.equal(shot.localizedImages['zh-Hans'].name, 'Hero zh');
    // vm-realm objects: compare structurally via JSON.
    assert.equal(JSON.stringify(shot.popouts),
        JSON.stringify(original.deviceGroups['iphone-di-large'].screenshots[0].popouts));
    assert.equal(shot.overrides.note, 'style-transfer');
    // Full app objects survive through extensions.
    assert.equal(shot.screenshot.scale, 82);
    assert.equal(shot.background.type, 'gradient');
    assert.equal(shot.background.gradient.angle, 135);
    // Elements: graphic restores its dataURL, text element restores texts.
    const graphic = shot.elements.find(e => e.type === 'graphic');
    assert.ok(graphic, 'graphic element restored');
    assert.equal(graphic.src, `data:image/png;base64,${RED_1X1_PNG.toString('base64')}`);
    assert.equal(graphic.opacity, 90);
    const textEl = shot.elements.find(e => e.type === 'text');
    assert.ok(textEl, 'text element restored');
    assert.equal(textEl.texts['zh-Hans'], '免费试用');
    assert.equal(record.appMetadata.name, 'My App');
    assert.ok(contractMap.projectId);
});

test('independent text-block positions round-trip through the package', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const original = buildSampleRecord();
    const shot0 = original.deviceGroups['iphone-di-large'].screenshots[0];
    // Explicit per-block positions: percent of the canvas, block-centre
    // anchored. They ride in extensions.deerworks.text (no schema change).
    shot0.text.headlineX = 42.5;
    shot0.text.headlineY = 18;
    shot0.text.subheadlineX = 61.25;
    shot0.text.subheadlineY = 83.5;

    const { docs, binaries } = await mapping.serializeProject(original, { name: 'Demo', fileCreatedAt: '2026-12-13T00:00:00Z' });
    const adapter = engine.createMemoryAdapter('mem', { ...docs, ...binaries });
    const validated = await engine.validateProject('mem', adapter);
    assert.deepEqual([...validated.errors], [], 'precondition: valid package');

    const { record } = mapping.deserializePackage(validated.project, binaries);
    const shot = record.deviceGroups['iphone-di-large'].screenshots[0];
    assert.equal(shot.text.headlineX, 42.5);
    assert.equal(shot.text.headlineY, 18);
    assert.equal(shot.text.subheadlineX, 61.25);
    assert.equal(shot.text.subheadlineY, 83.5);
    // The approximate headline element frame centres on the explicit x/y.
    const designDoc = Object.values(docs).find(d => d.elements &&
        d.elements.some(e => e.id === 'headline'));
    assert.ok(designDoc, 'design doc with headline element');
    const headlineFrame = designDoc.elements.find(e => e.id === 'headline').frame;
    assert.ok(headlineFrame, 'headline frame present');
    assert.ok(Number.isFinite(headlineFrame.x) && Number.isFinite(headlineFrame.y),
        'headline frame positioned');
    assert.equal(record.name, 'Demo');
});

test('ULID stability: reserializing the restored record keeps the same ids', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const { docs, binaries, contractMap } = await mapping.serializeProject(buildSampleRecord(), { name: 'Demo' });
    const adapter = engine.createMemoryAdapter('mem', { ...docs, ...binaries });
    const validated = await engine.validateProject('mem', adapter);
    const { record } = mapping.deserializePackage(validated.project, binaries);
    record.contractMap = contractMap;

    const second = await mapping.serializeProject(record, { name: 'Demo' });
    assert.equal(second.contractMap.projectId, contractMap.projectId);
    assert.deepEqual(second.contractMap.designIds, contractMap.designIds);
    assert.deepEqual(second.contractMap.captureIds, contractMap.captureIds);
    assert.deepEqual(second.contractMap.setIds, contractMap.setIds);
    assert.deepEqual(second.contractMap.stringsIds, contractMap.stringsIds);
    assert.deepEqual(second.contractMap.assetIds, contractMap.assetIds);
    // Design/capture/strings documents keep the same object ids.
    assert.equal(JSON.stringify(second.docs['manifest.json'].projectId), JSON.stringify(docs['manifest.json'].projectId));
    const firstSets = Object.keys(docs).filter(k => k.startsWith('ScreenshotSets/')).sort();
    const secondSets = Object.keys(second.docs).filter(k => k.startsWith('ScreenshotSets/')).sort();
    assert.deepEqual(secondSets, firstSets);
});

test('immutability: changed image content gets a new capture ULID', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const record = buildSampleRecord();
    const first = await mapping.serializeProject(record, { name: 'Demo' });
    const adapter = engine.createMemoryAdapter('mem', { ...first.docs, ...first.binaries });
    const validated = await engine.validateProject('mem', adapter);
    const { record: restored, contractMap } = mapping.deserializePackage(validated.project, first.binaries);
    restored.contractMap = contractMap;
    // Snapshot BEFORE any mutation: serializeProject mutates the passed map.
    const firstIds = JSON.parse(JSON.stringify(contractMap.captureIds));

    // Simulate the user replacing the screenshot image.
    const otherPng = Buffer.from(RED_1X1_PNG);
    otherPng[25] = 0x64; // alter IHDR byte -> different hash
    const newSrc = `data:image/png;base64,${otherPng.toString('base64')}`;
    restored.deviceGroups['iphone-di-large'].screenshots[0].localizedImages['en'].src = newSrc;

    const second = await mapping.serializeProject(restored, { name: 'Demo' });
    const oldKey = 'iphone-di-large/0/en';
    assert.notEqual(second.contractMap.captureIds[oldKey], firstIds[oldKey],
        'content change must produce a new Capture id');
    // zh-Hans content unchanged -> same id.
    assert.equal(second.contractMap.captureIds['iphone-di-large/0/zh-Hans'],
        firstIds['iphone-di-large/0/zh-Hans']);
});
