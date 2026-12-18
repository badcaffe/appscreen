// Data Contract v1 — Phase 4: filesystem integrity tests.
// Run: node --test project-format/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import { loadProject } from '../src/project-loader.mjs';
import { validateProjectFilesystem, readImageDimensions, findPathCollisions }
    from '../src/filesystem.mjs';
import { writeProject, rmProject, baseProject, patchProject, ULID } from './helpers/make-project.mjs';
import { fsProject } from './helpers/fs-project.mjs';
import { nodeFsAdapter } from '../src/adapters/node-fs.mjs';
import { makePng, makeJpeg } from './helpers/png.mjs';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function writeWithBinaries(files, binaries) {
    const dir = writeProject(files);
    for (const [rel, buf] of Object.entries(binaries)) {
        const abs = path.join(dir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, buf);
    }
    return dir;
}

async function validateFS({ files, binaries }) {
    const dir = writeWithBinaries(files, binaries);
    try {
        return await validateProjectFilesystem(await loadProject(dir, nodeFsAdapter));
    } finally {
        rmProject(dir);
    }
}

test('valid project with real images and hashes passes filesystem checks', async () => {
    const { errors } = await validateFS(fsProject());
    assert.deepEqual(errors, [], JSON.stringify(errors, null, 1));
});

test('nested relative path resolves against the capture.json directory (D6)', async () => {
    // The image lives at PROJECT ROOT, but capture.json declares it relative
    // to its own directory — the project-root file must NOT satisfy it.
    const { files } = fsProject();
    const moved = patchProject(files, 'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json',
        doc => { doc.image.path = 'screen.png'; return doc; });
    const binaries = { 'screen.png': makePng(50, 100) };
    const { errors } = await validateFS({ files: moved, binaries });
    assert.ok(errors.some(e => e.code === 'FILE_MISSING'), JSON.stringify(errors));
});

test('missing image file is reported', async () => {
    const { files, binaries } = fsProject();
    delete binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png'];
    const { errors } = await validateFS({ files, binaries });
    assert.equal(errors.filter(e => e.code === 'FILE_MISSING').length, 1, JSON.stringify(errors));
});

function declareCaptureImage(files, binaries, relPath, png) {
    const moved = patchProject(files, 'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json',
        doc => { doc.image.path = relPath; doc.image.sha256 = sha256(png); return doc; });
    return { files: moved, binaries };
}

test('SHA-256 mismatch is reported', async () => {
    const { files, binaries } = fsProject();
    binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png'] = makePng(50, 101);
    const { errors } = await validateFS({ files, binaries });
    assert.ok(errors.some(e => e.code === 'FILE_HASH_MISMATCH'), JSON.stringify(errors));
});

test('symlink escaping the project is reported', async () => {
    const { files, binaries } = fsProject();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deerworks-outside-'));
    const outsideFile = path.join(outsideDir, 'secret.png');
    fs.writeFileSync(outsideFile, binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png']);
    const dir = writeWithBinaries(files, {});
    const linkPath = path.join(dir, 'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png');
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    fs.symlinkSync(outsideFile, linkPath);
    try {
        const { errors } = await validateProjectFilesystem(await loadProject(dir, nodeFsAdapter));
        assert.ok(errors.some(e =>
            e.code === 'PATH_ESCAPES_PROJECT' && e.details.reason === 'symlink-escape'),
            JSON.stringify(errors));
    } finally {
        rmProject(dir);
        fs.rmSync(outsideDir, { recursive: true, force: true });
    }
});

test('path traversal segments are rejected', async () => {
    const { files, binaries } = fsProject();
    files['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json'].image =
        { path: '../outside.png', sha256: 'ab'.repeat(32) };
    binaries['Captures/outside.png'] = makePng(1, 1);
    const { errors } = await validateFS({ files, binaries });
    assert.ok(errors.some(e =>
        e.code === 'PATH_ESCAPES_PROJECT' && e.details.reason === 'unsafe-segment'),
        JSON.stringify(errors));
});

test('deviceFrame screen geometry exceeding the real image size is reported', async () => {
    const { files, binaries } = fsProject();
    // frame.png is 200x400; declare a screen that runs past the edge.
    files['Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAD/asset.json'].screen =
        { x: 150, y: 350, width: 100, height: 100, cornerRadius: 0 };
    const { errors } = await validateFS({ files, binaries });
    assert.ok(errors.some(e => e.code === 'ASSET_SCREEN_OUT_OF_BOUNDS'), JSON.stringify(errors));
});

test('declared path differing only by case is a collision, not a match', async () => {
    let { files, binaries } = fsProject();
    // Move the image to the capture directory root under the name screen.png.
    const png = binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png'];
    delete binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png'];
    binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/screen.png'] = png;
    ({ files } = declareCaptureImage(files, binaries, 'Screen.png', png));
    const { errors } = await validateFS({ files, binaries });
    assert.ok(errors.some(e => e.code === 'PATH_CASE_COLLISION'), JSON.stringify(errors));
});

test('declared path differing only by Unicode normalization is a collision', async () => {
    const nfcName = 'caf\u00e9.png';   // café (NFC)
    const nfdName = 'cafe\u0301.png';  // café (NFD)
    let { files, binaries } = fsProject();
    const png = binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png'];
    delete binaries['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png'];
    // On disk: NFD spelling, in the capture directory root.
    binaries[`Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/${nfdName}`] = png;
    ({ files } = declareCaptureImage(files, binaries, nfcName, png));
    const { errors } = await validateFS({ files, binaries });
    assert.ok(errors.some(e => e.code === 'PATH_NORMALIZATION_COLLISION'), JSON.stringify(errors));
});

test('findPathCollisions detects case and normalization duplicates in the listing', async () => {
    const collisions = findPathCollisions([
        'Assets/a/image.png',
        'Assets/a/Image.png',
        'Localizations/zh-Hans/café.png',
        'Localizations/zh-Hans/cafe\u0301.png'
    ]);
    const kinds = collisions.map(c => c.kind).sort();
    assert.deepEqual(kinds, ['PATH_CASE_COLLISION', 'PATH_NORMALIZATION_COLLISION'],
        JSON.stringify(collisions));
});

test('readImageDimensions handles PNG and JPEG', async () => {
    assert.deepEqual(readImageDimensions(makePng(3, 4)), { width: 3, height: 4 });
    assert.deepEqual(readImageDimensions(makePng(1320, 2868)), { width: 1320, height: 2868 });
    assert.deepEqual(readImageDimensions(makeJpeg(16, 9)), { width: 16, height: 9 });
    assert.equal(readImageDimensions(Buffer.from('plain text')), null);
});

test('unknown object ids do not collide with capture ULIDs in fs tests', async () => {
    // guard: ULID constants used above stay unique (mirrors D3 checks)
    const ids = Object.values(ULID);
    assert.equal(new Set(ids).size, ids.length);
});
