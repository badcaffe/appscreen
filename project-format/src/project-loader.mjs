// Loads a .deer project package into a plain, deterministic structure.
// The loader only parses; all contract checks live in the validation
// layers (schema, semantic, resolver, filesystem). All I/O goes through
// an injected fs adapter (node-fs in tests, Tauri/memory in the browser).

import { error } from './errors.mjs';
import { posixJoin, posixDirname, posixNormalize } from './posix-path.mjs';

// Fixed document names per directory convention (S4: file names inside an
// object directory are application-generated; display names live in `name`).
const DESIGN_FILE = 'design.json';
const VARIANT_PREFIX = 'variant.';
const CAPTURE_FILE = 'capture.json';
const ASSET_FILE = 'asset.json';
const STRINGS_FILE = 'strings.json';
const TYPO_OVERRIDES_FILE = 'typography-overrides.json';

async function walk(adapter, dir, rel = '') {
    const out = [];
    const entries = await adapter.listDir(dir);
    for (const e of entries) {
        const relPath = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDir) {
            out.push(...await walk(adapter, adapter.join(dir, e.name), relPath));
        } else {
            out.push(relPath);
        }
    }
    return out;
}

function classify(relPath) {
    const segments = relPath.split('/');
    const name = segments[segments.length - 1];

    if (relPath === 'manifest.json') return { kind: 'manifest' };

    // Designs/<dir>/design.json and Designs/<dir>/variant.<deviceClass>.json
    if (segments[0] === 'Designs' && segments.length === 3) {
        if (name === DESIGN_FILE) return { kind: 'design' };
        if (name.startsWith(VARIANT_PREFIX) && name.endsWith('.json')) return { kind: 'variant' };
    }

    if (segments[0] === 'Captures' && segments.length === 3 && name === CAPTURE_FILE) return { kind: 'capture' };
    if (segments[0] === 'Assets' && segments.length === 3 && name === ASSET_FILE) return { kind: 'asset' };

    if (segments[0] === 'Typography' && segments.length === 2 && name === 'typography.json') return { kind: 'typography' };

    if (segments[0] === 'Localizations' && segments.length === 3) {
        if (name === STRINGS_FILE) return { kind: 'strings', localeDir: segments[1] };
        if (name === TYPO_OVERRIDES_FILE) return { kind: 'typography-overrides', localeDir: segments[1] };
    }

    if (segments[0] === 'ScreenshotSets' && segments.length === 2 && name.endsWith('.json')) {
        return { kind: 'set' };
    }

    if (relPath === 'Gallery/sources.json') return { kind: 'gallerySources' };
    if (segments[0] === 'Gallery' && segments[1] === 'labels' && segments.length === 3 && name.endsWith('.json')) {
        return { kind: 'galleryLabel', labelFileSourceId: name.slice(0, -5) };
    }

    return { kind: 'unknown' };
}

/**
 * Load the project at `rootDir` through `adapter`. Returns a
 * deterministic structure; never throws for content problems — those are
 * reported as load errors.
 */
export async function loadProject(rootDir, adapter) {
    const relFiles = await walk(adapter, rootDir);
    const project = {
        rootDir,
        adapter,
        files: relFiles,
        manifest: null,
        designs: [],   // { file, doc }
        variants: [],  // { file, doc }
        captures: [],  // { file, doc }
        assets: [],    // { file, doc }
        typography: null, typographyFile: null,
        typographyOverrides: [], // { file, doc, localeDir }
        strings: [],   // { file, doc, localeDir }
        sets: [],      // { file, doc }
        gallerySources: null, // { file, doc }
        galleryLabels: [], // { file, doc, labelFileSourceId }
        unknownFiles: [],
        loadErrors: []
    };

    let sawManifest = false;
    for (const rel of relFiles) {
        // Skip system/dot noise; these are not project documents.
        const base = rel.split('/').pop();
        if (base.startsWith('.')) continue;

        const info = classify(rel);
        if (info.kind === 'unknown') { project.unknownFiles.push(rel); continue; }
        if (info.kind === 'manifest') sawManifest = true;

        let doc;
        try {
            doc = JSON.parse(await adapter.readText(adapter.join(rootDir, rel)));
        } catch (e) {
            project.loadErrors.push(error('DOCUMENT_PARSE_FAILED', 'loader',
                `invalid JSON in ${rel}: ${e.message}`, { file: rel }));
            continue;
        }

        switch (info.kind) {
            case 'manifest': project.manifest = { file: rel, doc }; break;
            case 'design': project.designs.push({ file: rel, doc }); break;
            case 'variant': project.variants.push({ file: rel, doc }); break;
            case 'capture': project.captures.push({ file: rel, doc }); break;
            case 'asset': project.assets.push({ file: rel, doc }); break;
            case 'typography': project.typography = doc; project.typographyFile = rel; break;
            case 'typography-overrides':
                project.typographyOverrides.push({ file: rel, doc, localeDir: info.localeDir });
                break;
            case 'strings': project.strings.push({ file: rel, doc, localeDir: info.localeDir }); break;
            case 'set': project.sets.push({ file: rel, doc }); break;
            case 'gallerySources': project.gallerySources = { file: rel, doc }; break;
            case 'galleryLabel': project.galleryLabels.push({ file: rel, doc, labelFileSourceId: info.labelFileSourceId }); break;
        }
    }

    if (!sawManifest) {
        project.loadErrors.push(error('MANIFEST_MISSING', 'loader',
            'manifest.json not found at project root', { file: 'manifest.json' }));
    }

    // D12: files matching no document convention warn — unless they are
    // images referenced by a loaded Capture/Asset document.
    const referenced = new Set();
    const noteImage = (docFile, image) => {
        if (!image || typeof image.path !== 'string') return;
        referenced.add(posixNormalize(posixJoin(posixDirname(docFile), image.path)));
    };
    for (const { file, doc } of project.captures) noteImage(file, doc.image);
    for (const { file, doc } of project.assets) noteImage(file, doc.image);
    project.unknownFiles = project.unknownFiles.filter(rel => !referenced.has(rel));

    return project;
}

