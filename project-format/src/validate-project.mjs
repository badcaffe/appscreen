// Project Validator orchestrator: runs every validation layer in order and
// attributes each diagnostic to its layer (baseline §9):
//   1. loader       — manifest presence, JSON parse
//   2. schema       — per-document Ajv strict validation
//   3. semantic     — pre-resolution project-wide rules
//   4. resolver     — Base -> Variant -> SetItem per SetItem, plus
//                     post-resolution validation of the merged design
//   5. filesystem   — files, hashes, real image dimensions, path safety
//
// Downstream layers only run when their inputs survived the previous layer:
// schema failures stop everything, semantic failures stop the Resolver,
// filesystem checks are independent of the Resolver.
//
// The orchestrator is async because loading and the filesystem layer go
// through the injected fs adapter (Tauri commands / Web Crypto in the
// browser, node:fs in tests).

import { loadProject } from './project-loader.mjs';
import { validateAgainstSchemaFile } from './ajv.mjs';
import { validateProjectSemantics } from './semantic.mjs';
import { resolveSet } from './resolver.mjs';
import { validateProjectFilesystem } from './filesystem.mjs';
import { warning } from './errors.mjs';
import { deviceAspect } from './device-registry.mjs';

const ASPECT_RELATIVE_TOLERANCE = 0.01;

const DOC_COLLECTIONS = [
    ['designs', 'design.schema.json'],
    ['variants', 'variant.schema.json'],
    ['captures', 'capture.schema.json'],
    ['assets', 'asset.schema.json'],
    ['typographyOverrides', 'typography-overrides.schema.json'],
    ['strings', 'strings.schema.json'],
    ['sets', 'screenshot-set.schema.json']
];

function collectDocErrors(project) {
    const errors = [];
    const check = (file, doc, schemaFile) => {
        const { valid, errors: ajvErrors } = validateAgainstSchemaFile(schemaFile, doc);
        if (!valid) {
            for (const e of ajvErrors) {
                errors.push({
                    severity: 'error',
                    code: 'SCHEMA_INVALID',
                    layer: 'schema',
                    message: `${file}: ${e.message}`,
                    file,
                    path: e.instancePath || '/',
                    details: { schemaFile, keyword: e.keyword, params: e.params ?? null }
                });
            }
        }
    };
    if (project.manifest) check(project.manifest.file, project.manifest.doc, 'manifest.schema.json');
    for (const [collection, schemaFile] of DOC_COLLECTIONS) {
        for (const { file, doc } of project[collection]) check(file, doc, schemaFile);
    }
    if (project.typography) check(project.typographyFile, project.typography, 'typography.schema.json');
    if (project.gallerySources) check(project.gallerySources.file, project.gallerySources.doc, 'gallery-sources.schema.json');
    for (const { file, doc } of project.galleryLabels) check(file, doc, 'gallery-label.schema.json');
    return errors;
}

/**
 * CAPTURE_ASPECT_MISMATCH post-resolution: the capture must be compared
 * against the MERGED element frame (variant/setitem overrides resize it),
 * so the orchestrator runs this against resolveSet output.
 */
function checkResolvedCaptureAspects(project, resolvedSets, warnings) {
    for (const { doc: set } of project.sets) {
        const results = resolvedSets[set.id];
        if (!results) continue;
        for (const result of results) {
            const resolved = result.resolved;
            for (const [slot, captureRef] of Object.entries(resolved.slotBindings)) {
                const capture = project.captures.find(c => c.doc.id === captureRef);
                if (!capture) continue;
                const element = resolved.elements.find(
                    el => (el.type === 'capture' && el.slotId === slot) ||
                          (el.type === 'deviceFrame' && el.screenSlot === slot));
                let targetRect = element ? element.frame : null;
                if (element && element.type === 'deviceFrame') {
                    const frameAsset = project.assets.find(a => a.doc.id === element.assetRef);
                    if (frameAsset && frameAsset.doc.screen) targetRect = frameAsset.doc.screen;
                }
                const captureAspect = deviceAspect(capture.doc.source.deviceClass);
                if (captureAspect === null || !targetRect) continue;
                const frameAspect = targetRect.width / targetRect.height;
                // Orientation-aware: a landscape design legitimately rotates
                // capture and frame together, so compare against the rotated
                // (reciprocal) canonical ratio.
                const designLandscape = resolved.referenceWidth > resolved.referenceHeight;
                const expected = designLandscape ? 1 / captureAspect : captureAspect;
                const diff = Math.abs(expected - frameAspect) / Math.max(Math.abs(expected), 1e-9);
                if (diff > ASPECT_RELATIVE_TOLERANCE) {
                    warnings.push(warning('CAPTURE_ASPECT_MISMATCH', 'post-resolution',
                        `capture aspect (${captureAspect.toFixed(4)}) differs from resolved frame aspect (${frameAspect.toFixed(4)}) by ${(diff * 100).toFixed(1)}%`,
                        { file: `set ${set.id} item ${resolved.designId}`, path: `/slotBindings/${slot}`,
                            details: { captureAspect, frameAspect, slot } }));
                }
            }
        }
    }
}

export async function validateProject(rootDir, adapter) {
    const project = await loadProject(rootDir, adapter);
    const errors = [...project.loadErrors];
    const warnings = [];
    const resolvedSets = {};

    const schemaClean = project.loadErrors.length === 0;
    if (schemaClean) {
        const schemaErrors = collectDocErrors(project);
        errors.push(...schemaErrors);
        if (schemaErrors.length === 0) {
            const semantic = validateProjectSemantics(project);
            errors.push(...semantic.errors);
            warnings.push(...semantic.warnings);

            if (semantic.errors.length === 0) {
                for (const { doc } of project.sets) {
                    const results = resolveSet(project, doc);
                    resolvedSets[doc.id] = results;
                    for (const result of results) {
                        errors.push(...result.errors);
                    }
                }
                checkResolvedCaptureAspects(project, resolvedSets, warnings);
            }

            const fsResult = await validateProjectFilesystem(project);
            errors.push(...fsResult.errors);
            warnings.push(...fsResult.warnings);
        }
    }

    return {
        ok: errors.length === 0,
        errors,
        warnings,
        resolvedSets,
        project
    };
}
