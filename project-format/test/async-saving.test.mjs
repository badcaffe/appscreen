// Regression guards for non-blocking persistence:
// - saveState streams the large snapshot to a worker instead of blocking in put();
// - .deer serialization/validation and base64 building run in a worker;
// - the file save reads only after the async state commit;
// - project switches await the async state save.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appSource = fs.readFileSync(new URL('../../app.js', import.meta.url), 'utf8');
const stateWorker = fs.readFileSync(new URL('../../state-save-worker.js', import.meta.url), 'utf8');
const deerWorker = fs.readFileSync(new URL('../../deer-save-worker.js', import.meta.url), 'utf8');
const rustSource = fs.readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8');

function extractFunction(source, name) {
    const match = new RegExp('\\n[ \\t]*(?:async\\s+)?function ' + name + '\\(').exec(source);
    assert.ok(match, `function ${name}() not found`);
    const start = match.index + 1;
    const brace = source.indexOf('{', start);
    let depth = 0;
    for (let i = brace; i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start + 1, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}()`);
}

test('saveState streams snapshots to the state worker and returns a promise', () => {
    const fn = extractFunction(appSource, 'saveState');
    assert.match(fn, /getStateSaveWorker\(\)/);
    assert.match(fn, /streamStateSnapshotToWorker\(/);
    assert.match(fn, /_lastStateSavePromise = pending/);

    const streamFn = extractFunction(appSource, 'streamStateSnapshotToWorker');
    assert.match(streamFn, /worker\.postMessage\(\{ type: 'begin', jobId, header \}\)/);
    assert.match(streamFn, /await new Promise\(\(resolve\) => setTimeout\(resolve, 0\)\)/,
        'streaming must yield to the UI between small chunks');
    assert.match(streamFn, /worker\.postMessage\(\{ type: 'commit', jobId \}\)/);
});

test('the state worker owns the large IndexedDB put', () => {
    assert.match(stateWorker, /indexedDB\.open\(DB_NAME, DB_VERSION\)/);
    assert.match(stateWorker, /objectStore\(PROJECTS_STORE\)\.put\(record\)/);
    assert.match(stateWorker, /type: 'state-saved'/);
    assert.match(stateWorker, /type: 'state-save-error'/);
});

test('.deer serialization, validation and payload encoding run in the worker', () => {
    const fn = extractFunction(appSource, 'writeProjectFileToDisk');
    assert.match(fn, /deerWorkerRequest\(/);
    assert.match(fn, /write_package_tree/);
    assert.doesNotMatch(fn, /ContractMapping\.serializeProject/,
        'the active path must not serialize the package on the main thread');
    assert.match(deerWorker, /ContractMapping\.serializeProject\(record, msg\.meta\)/);
    assert.match(deerWorker, /DeerWorksEngine\.validateProject\('mem', mem\)/);
    assert.match(deerWorker, /type: 'deer-batch'/);
    assert.match(deerWorker, /type: 'deer-finalized'/);
    assert.match(deerWorker, /MAX_BATCH_CHARS = 2_000_000/);
});

test('file saves wait for the async state commit and project switches await it', () => {
    const scheduleFn = extractFunction(appSource, 'scheduleProjectFileSave');
    assert.match(scheduleFn, /await _lastStateSavePromise/);
    assert.match(extractFunction(appSource, 'switchProject'), /await saveState\(\);/);
});

test('a .deer finalize merges contractMap into the latest record instead of overwriting it', () => {
    const finalize = deerWorker.slice(deerWorker.indexOf("if (msg.type === 'finalize')"));
    assert.match(finalize, /const req = store\.get\(job\.projectId\)/);
    assert.match(finalize, /latest\.contractMap = job\.contractMap/);
    assert.match(finalize, /store\.put\(latest\)/);
});

test('saving lists package paths only and does not read/serialize the whole package', () => {
    for (const name of ['writeProjectFileToDisk', 'writeProjectFileToDiskLegacy']) {
        const fn = extractFunction(appSource, name);
        assert.match(fn, /list_package_tree/, `${name} must use the path-only listing command`);
        assert.doesNotMatch(fn, /read_package_tree/,
            `${name} must not read/base64 the whole package just to find stale files`);
    }
    // Opening a package genuinely needs file contents and keeps the full read.
    assert.match(extractFunction(appSource, 'openPackageAtPath'), /read_package_tree/);
});

test('package writes and full-content reads are off the Tauri main thread', () => {
    assert.match(rustSource, /async fn write_package_tree\(root: String, files: Vec<PackageFileIn>\)/);
    assert.match(rustSource, /spawn_blocking\(move \|\| write_package_tree_sync\(root, files\)\)/);
    assert.match(rustSource, /fn write_package_tree_sync\(root: String, files: Vec<PackageFileIn>\)/);
    assert.match(rustSource, /#\[tauri::command\]\s*\nfn list_package_tree\(root: String\) -> Result<Vec<String>, String>/);
    assert.match(rustSource, /list_package_tree,\s*\n\s*write_package_tree,/);
});
