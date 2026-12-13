// Filesystem integrity validation (baseline §9 layer 5).
// Capture/Asset image paths are resolved relative to the directory of their
// JSON document (D6) through a canonical directory walk, then checked for:
//   - unsafe segments (`..`, `.`, absolute, backslash) — schema already
//     rejects these; re-checked here as defense in depth
//   - existence (FILE_MISSING)
//   - case-folding collisions (PATH_CASE_COLLISION)
//   - NFC/NFD normalization collisions (PATH_NORMALIZATION_COLLISION)
//   - symlink escape via realpath (PATH_ESCAPES_PROJECT)
//   - actual SHA-256 (FILE_HASH_MISMATCH)
//   - deviceFrame screen geometry against real image dimensions
//     (ASSET_SCREEN_OUT_OF_BOUNDS)
//
// All I/O goes through the injected fs adapter; SHA-256 is asynchronous
// (Web Crypto in the browser, node:crypto in tests), so the whole layer
// is async.

import { error } from './errors.mjs';
import { posixDirname, posixBasename } from './posix-path.mjs';

// ------------------------------------------------------------------
// Image dimension probing (PNG IHDR / JPEG SOF) — DataView based so it
// works on both Buffer and browser Uint8Array.

export function readImageDimensions(buffer) {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    if (buffer.length >= 24 &&
        buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
        // PNG: width/height are big-endian uint32 at offsets 16/20 (IHDR).
        return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
        // JPEG: scan for SOF0/SOF1/SOF2 markers.
        let offset = 2;
        while (offset + 9 <= buffer.length) {
            if (buffer[offset] !== 0xff) { offset += 1; continue; }
            const marker = view.getUint8(offset + 1);
            if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd9)) { offset += 2; continue; }
            const length = view.getUint16(offset + 2);
            if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
                return {
                    height: view.getUint16(offset + 5),
                    width: view.getUint16(offset + 7)
                };
            }
            offset += 2 + length;
        }
    }
    return null;
}

// ------------------------------------------------------------------
// Canonical path resolution with collision detection

function findCollisionSibling(entries, name) {
    const lower = name.toLowerCase();
    const nfc = name.normalize('NFC');
    for (const entry of entries) {
        if (entry === name) continue;
        if (entry.toLowerCase() === lower) return { entry, kind: 'case' };
        if (entry.normalize('NFC') === nfc) return { entry, kind: 'normalization' };
    }
    return null;
}

/**
 * Resolve `relPath` (already segment-safe) from `baseDir`, verifying every
 * segment exists with its exact spelling. Returns:
 *   { ok: true, absolute }
 *   { ok: false, code, existingPath? } — code is FILE_MISSING,
 *   PATH_CASE_COLLISION or PATH_NORMALIZATION_COLLISION.
 */
export async function resolveCanonical(adapter, rootDir, baseDir, relPath) {
    const segments = relPath.split('/');
    let current = baseDir;
    let walked = '';
    for (let i = 0; i < segments.length; i++) {
        const segment = segments[i];
        let entries;
        try {
            entries = await adapter.listDir(current);
        } catch {
            return { ok: false, code: 'FILE_MISSING', missingSegment: walked || '/' };
        }
        if (!entries.some(e => e.name === segment)) {
            const sibling = findCollisionSibling(entries.map(e => e.name), segment);
            if (sibling) {
                return {
                    ok: false,
                    code: sibling.kind === 'case'
                        ? 'PATH_CASE_COLLISION'
                        : 'PATH_NORMALIZATION_COLLISION',
                    existingPath: walked ? `${walked}/${sibling.entry}` : sibling.entry
                };
            }
            return { ok: false, code: 'FILE_MISSING', missingSegment: walked ? `${walked}/${segment}` : segment };
        }
        current = adapter.join(current, segment);
        walked = walked ? `${walked}/${segment}` : segment;
    }
    return { ok: true, absolute: current };
}

/** Directory-level scan over the whole project listing. */
export function findPathCollisions(relPaths) {
    const errors = [];
    const byDirLower = new Map();
    const byDirNfc = new Map();
    for (const rel of relPaths) {
        const dir = posixDirname(rel);
        const name = posixBasename(rel);
        const lowerKey = `${dir}\u0000${name.toLowerCase()}`;
        const nfcKey = `${dir}\u0000${name.normalize('NFC')}`;
        if (!byDirLower.has(lowerKey)) byDirLower.set(lowerKey, []);
        if (!byDirNfc.has(nfcKey)) byDirNfc.set(nfcKey, []);
        byDirLower.get(lowerKey).push(rel);
        byDirNfc.get(nfcKey).push(rel);
    }
    for (const [key, group] of byDirLower) {
        const names = [...new Set(group.map(posixBasename))];
        if (names.length > 1) {
            errors.push({ kind: 'PATH_CASE_COLLISION', dir: key.split('\u0000')[0], names });
        }
    }
    for (const [key, group] of byDirNfc) {
        const names = [...new Set(group.map(posixBasename))];
        if (names.length > 1) {
            errors.push({ kind: 'PATH_NORMALIZATION_COLLISION', dir: key.split('\u0000')[0], names });
        }
    }
    return errors;
}

// ------------------------------------------------------------------
// Whole-project filesystem validation

async function checkImageReference(addErr, project, docFile, image, label) {
    const adapter = project.adapter;
    const baseDir = adapter.join(project.rootDir, posixDirname(docFile));

    // Defense in depth: segment rules (schema already enforces these).
    const segments = image.path.split('/');
    if (image.path.startsWith('/') || image.path.includes('\\') ||
        segments.some(s => s === '' || s === '.' || s === '..')) {
        addErr('PATH_ESCAPES_PROJECT',
            `${label} path "${image.path}" contains unsafe segments`,
            docFile, '/image/path', { reason: 'unsafe-segment', path: image.path });
        return;
    }

    const resolved = await resolveCanonical(adapter, project.rootDir, baseDir, image.path);
    if (!resolved.ok) {
        if (resolved.code === 'FILE_MISSING') {
            addErr('FILE_MISSING',
                `${label} file "${image.path}" does not exist next to ${docFile}`,
                docFile, '/image/path', { path: image.path });
        } else {
            addErr(resolved.code,
                `${label} path "${image.path}" collides with "${resolved.existingPath}" ` +
                `(${resolved.code === 'PATH_CASE_COLLISION' ? 'case-insensitive' : 'Unicode normalization'} match)`,
                docFile, '/image/path',
                { path: image.path, existingPath: resolved.existingPath });
        }
        return;
    }

    // Symlink escape: the real location must stay inside the project.
    const rootReal = await adapter.realpath(project.rootDir);
    const real = await adapter.realpath(resolved.absolute);
    if (real !== rootReal && !real.startsWith(rootReal + '/')) {
        addErr('PATH_ESCAPES_PROJECT',
            `${label} file resolves to ${real}, outside the project package`,
            docFile, '/image/path', { reason: 'symlink-escape', real });
        return;
    }

    // Actual SHA-256.
    const bytes = await adapter.readBytes(resolved.absolute);
    const actual = await adapter.digestHex(bytes);
    if (actual !== image.sha256) {
        addErr('FILE_HASH_MISMATCH',
            `${label} SHA-256 mismatch: declared ${image.sha256.slice(0, 12)}…, actual ${actual.slice(0, 12)}…`,
            docFile, '/image/sha256', { declared: image.sha256, actual });
    }
    return bytes;
}


export async function validateProjectFilesystem(project) {
    const adapter = project.adapter;
    const errors = [];
    const addErr = (code, message, file, jsonPath, details) =>
        errors.push(error(code, 'filesystem', message, { file, path: jsonPath, details }));

    for (const { file, doc } of project.captures) {
        if (doc.image) await checkImageReference(addErr, project, file, doc.image, 'capture image');
    }

    for (const { file, doc } of project.assets) {
        if (!doc.image) continue;
        const bytes = await checkImageReference(addErr, project, file, doc.image, 'asset image');
        // Declared screen opening must fit the real image dimensions.
        if (bytes && doc.kind === 'deviceFrame' && doc.screen) {
            const dims = readImageDimensions(bytes);
            if (dims) {
                const s = doc.screen;
                if (s.x + s.width > dims.width || s.y + s.height > dims.height) {
                    addErr('ASSET_SCREEN_OUT_OF_BOUNDS',
                        `deviceFrame screen opening (${s.x},${s.y} ${s.width}×${s.height}) exceeds the real image size ${dims.width}×${dims.height}`,
                        file, '/screen', { screen: s, imageDimensions: dims });
                }
            }
        }
    }

    // Directory-wide case/normalization collisions among project files.
    for (const collision of findPathCollisions(project.files)) {
        addErr(collision.kind,
            `project contains ${collision.kind === 'PATH_CASE_COLLISION'
                ? 'names differing only by case'
                : 'names equal after Unicode normalization'}: ${collision.names.join(' vs ')}`,
            collision.dir, null, { names: collision.names });
    }

    return { errors, warnings: [] };
}
