// Package I/O end-to-end: serialize an app record, write REAL files to a
// temp directory (as write_package_tree would), validate with the node fs
// adapter (loader + schema + semantic + resolver + filesystem), then read
// the package back and deserialize — the same flow the app performs via
// Tauri commands.
// Run: node --test project-format/test/package-io.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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


test('package save/open round trip through real disk files', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const record = buildSampleRecord();

    const { docs, binaries, contractMap } = await mapping.serializeProject(record, {
        name: 'Disk Demo', fileCreatedAt: '2026-12-13T00:00:00Z'
    });
    record.contractMap = contractMap;

    // Write like write_package_tree: JSON docs pretty-printed, binaries raw.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deerworks-pkg-'));
    const all = { ...docs, ...binaries };
    for (const [rel, content] of Object.entries(all)) {
        const abs = path.join(root, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        if (typeof content === 'string') {
            fs.writeFileSync(abs, content);
        } else if (ArrayBuffer.isView(content)) {
            // ArrayBuffer.isView works across vm realms; instanceof does not.
            fs.writeFileSync(abs, Buffer.from(content.buffer, content.byteOffset, content.byteLength));
        } else {
            fs.writeFileSync(abs, JSON.stringify(content, null, 2) + '\n');
        }
    }

    try {
        const { nodeFsAdapter } = await import('../src/adapters/node-fs.mjs');
        const result = await engine.validateProject(root, nodeFsAdapter);
        assert.deepEqual([...result.errors.map(e => `${e.code}@${e.layer}: ${e.message}`)], [],
            JSON.stringify([...result.errors]));
        assert.deepEqual([...result.warnings.map(x => x.code)], [], JSON.stringify([...result.warnings]));
        assert.equal(Object.keys(result.resolvedSets).length >= 1, true);

        // Reopen: deserialize from the on-disk package.
        const { record: restored, contractMap: map2 } = mapping.deserializePackage(result.project, binaries);
        restored.contractMap = map2;
        assert.equal(restored.name, 'Disk Demo');
        const shot = restored.deviceGroups['iphone-di-large'].screenshots[0];
        assert.equal(shot.text.headlines['en'], 'Beautiful app');
        assert.equal(shot.localizedImages['en'].src, `data:image/png;base64,${RED_1X1_PNG.toString('base64')}`);

        // Re-saving the restored record keeps ULIDs stable on disk.
        const second = await mapping.serializeProject(restored, { name: 'Disk Demo' });
        assert.deepEqual(second.contractMap.designIds, contractMap.designIds);
        assert.deepEqual(second.contractMap.captureIds, contractMap.captureIds);
        assert.deepEqual(second.contractMap.setIds, contractMap.setIds);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('open-gate regression: the memory adapter must include image bytes (openPackageAtPath flow)', async () => {
    const w = loadSandbox();
    const engine = w.DeerWorksEngine;
    const mapping = w.ContractMapping;
    const { docs, binaries } = await mapping.serializeProject(buildSampleRecord(), { name: 'Open Gate' });

    // Mirror app.js openPackageAtPath: .json entries stay text, everything
    // else lands in a separate `binaries` map.
    const memFiles = {};
    for (const [rel, doc] of Object.entries(docs)) {
        memFiles[rel] = typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2);
    }
    const imageRels = Object.keys(binaries);

    // The bug: adapter without binaries -> filesystem layer reports
    // FILE_MISSING for every capture image even though the package is fine.
    const broken = engine.createMemoryAdapter('mem', memFiles);
    const brokenResult = await engine.validateProject('mem', broken);
    assert.ok([...brokenResult.errors].some(e => e.code === 'FILE_MISSING'),
        'sanity: split adapter without binaries must fail');

    // The fix: merge binaries into the adapter exactly like the app does.
    const adapter = engine.createMemoryAdapter('mem', Object.assign({}, memFiles, binaries));
    const result = await engine.validateProject('mem', adapter);
    assert.deepEqual([...result.errors.map(e => `${e.code}@${e.layer}`)], [],
        JSON.stringify([...result.errors]));
    void imageRels;
});

