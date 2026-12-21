// Pre-resolution semantic validation (baseline §9 layer 2).
// Operates on a loaded project (project-loader.mjs) and enforces the
// project-wide rules that JSON Schema cannot express: global ULID
// uniqueness, reference existence/type, device registry + Variant rules
// (D1/D10), slot bindings, unique SetItem order (D14), background
// coupling (D9), locale rules (D15/S5) and compatibility warnings.
// It does NOT run the Resolver; the project validator orchestrator calls
// the Resolver per SetItem after this layer passes.

import { error, warning } from './errors.mjs';
import { deviceClassExists } from './device-registry.mjs';

export const BACKGROUND_WINDOW_TOLERANCE = 1e-9;

function slotIdsOfDesign(designDoc) {
    const slots = [];
    for (let i = 0; i < designDoc.elements.length; i++) {
        const el = designDoc.elements[i];
        if (el.type === 'capture') slots.push({ slot: el.slotId, elementIndex: i });
        if (el.type === 'deviceFrame') slots.push({ slot: el.screenSlot, elementIndex: i });
    }
    return slots;
}

export function validateProjectSemantics(project) {
    const errors = [];
    const warnings = [];

    const addErr = (code, message, file, path, details) =>
        errors.push(error(code, 'semantic', message, { file, path, details }));
    const addWarn = (code, message, file, path, details) =>
        warnings.push(warning(code, 'semantic', message, { file, path, details }));

    // ------------------------------------------------------------------
    // 0. Unknown files (D12): plain files that match no document convention
    //    warn — they never invalidate the project.
    for (const rel of project.unknownFiles || []) {
        warnings.push(warning('UNKNOWN_FILE', 'semantic',
            `unrecognized file is not part of the contract (D12)`, { file: rel }));
    }

    // ------------------------------------------------------------------
    // Indexes (by ULID). Deterministic insertion order.
    const designById = new Map();
    for (const d of project.designs) designById.set(d.doc.id, d);
    const variantById = new Map();
    for (const v of project.variants) variantById.set(v.doc.id, v);
    const captureById = new Map();
    for (const c of project.captures) captureById.set(c.doc.id, c);
    const assetById = new Map();
    for (const a of project.assets) assetById.set(a.doc.id, a);
    const stringsById = new Map();
    for (const s of project.strings) stringsById.set(s.doc.id, s);

    // ------------------------------------------------------------------
    // 1. Global ULID uniqueness (D3): manifest.projectId + every persisted
    //    object id (captures, assets, designs, variants, sets, setItems,
    //    strings resources). Also builds the object-type index used to
    //    distinguish REFERENCE_NOT_FOUND from REFERENCE_TYPE_MISMATCH.
    const idLocations = new Map();
    const objectTypeById = new Map();
    const note = (id, file, pointer, type) => {
        if (!idLocations.has(id)) idLocations.set(id, []);
        idLocations.get(id).push({ file, pointer });
        if (!objectTypeById.has(id)) objectTypeById.set(id, type);
    };
    if (project.manifest) {
        note(project.manifest.doc.projectId, project.manifest.file, '/projectId', 'project');
    }
    for (const { file, doc } of project.captures) note(doc.id, file, '/id', 'capture');
    for (const { file, doc } of project.assets) note(doc.id, file, '/id', 'asset');
    for (const { file, doc } of project.designs) note(doc.id, file, '/id', 'design');
    for (const { file, doc } of project.variants) note(doc.id, file, '/id', 'variant');
    for (const { file, doc } of project.strings) note(doc.id, file, '/id', 'strings');
    for (const { file, doc } of project.sets) {
        note(doc.id, file, '/id', 'set');
        for (let i = 0; i < doc.items.length; i++) {
            note(doc.items[i].id, file, `/items/${i}/id`, 'set-item');
        }
    }
    for (const [id, places] of idLocations) {
        if (places.length > 1) {
            addErr('DUPLICATE_ID',
                `ULID ${id} is used by ${places.length} objects; IDs must be globally unique (D3)`,
                places[places.length - 1].file, places[places.length - 1].pointer,
                { id, occurrences: places });
        }
    }

    // ------------------------------------------------------------------
    // 2. Device registry (D10) + Variant coverage (D1).
    const checkDeviceClass = (deviceClass, file, pointer) => {
        if (!deviceClassExists(deviceClass)) {
            addErr('UNKNOWN_DEVICE_CLASS',
                `device class "${deviceClass}" is not in the engine registry (D10)`,
                file, pointer, { deviceClass });
            return false;
        }
        return true;
    };

    for (const { file, doc } of project.designs) {
        checkDeviceClass(doc.baseDeviceClass, file, '/baseDeviceClass');
        doc.supportedDeviceClasses.forEach((dc, i) => {
            checkDeviceClass(dc, file, `/supportedDeviceClasses/${i}`);
        });
        if (!doc.supportedDeviceClasses.includes(doc.baseDeviceClass)) {
            addErr('BASE_DEVICE_CLASS_INVALID',
                `baseDeviceClass "${doc.baseDeviceClass}" must be listed in supportedDeviceClasses (D1)`,
                file, '/baseDeviceClass');
        }
        // Element/slot ID namespaces within the Base Design.
        const elementIds = new Map();
        doc.elements.forEach((el, i) => {
            if (elementIds.has(el.id)) {
                addErr('ELEMENT_ID_DUPLICATE',
                    `element id "${el.id}" is declared twice in the design`,
                    file, `/elements/${i}/id`, { id: el.id });
            }
            elementIds.set(el.id, i);
        });
        const seenSlots = new Map();
        for (const { slot, elementIndex } of slotIdsOfDesign(doc)) {
            if (seenSlots.has(slot)) {
                addErr('DUPLICATE_SLOT_ID',
                    `slot id "${slot}" is declared by more than one element (S7)`,
                    file, `/elements/${elementIndex}`, { slot });
            }
            seenSlots.set(slot, elementIndex);
        }
    }

    const variantsByDesignAndClass = new Map();
    for (const { file, doc } of project.variants) {
        if (!checkDeviceClass(doc.deviceClass, file, '/deviceClass')) continue;
        if (!designById.has(doc.designRef)) {
            addErr('REFERENCE_NOT_FOUND',
                `variant.designRef ${doc.designRef} does not match any Design`,
                file, '/designRef', { refId: doc.designRef, expectedType: 'design' });
            continue;
        }
        const design = designById.get(doc.designRef);
        if (doc.deviceClass === design.doc.baseDeviceClass) {
            addErr('BASE_DEVICE_CLASS_INVALID',
                `base device class "${doc.deviceClass}" must use the Base Design directly and must not have a Variant (D1)`,
                file, '/deviceClass', { designRef: doc.designRef });
        }
        const key = `${doc.designRef} ${doc.deviceClass}`;
        if (!variantsByDesignAndClass.has(key)) variantsByDesignAndClass.set(key, []);
        variantsByDesignAndClass.get(key).push({ file, doc });
    }

    for (const { file, doc } of project.designs) {
        for (const dc of doc.supportedDeviceClasses) {
            if (dc === doc.baseDeviceClass) continue;
            const group = variantsByDesignAndClass.get(`${doc.id} ${dc}`);
            if (!group || group.length === 0) {
                addErr('MISSING_VARIANT',
                    `supported device class "${dc}" has no Variant; silent fallback is not allowed (D1)`,
                    file, '/supportedDeviceClasses', { designRef: doc.id, deviceClass: dc });
            } else if (group.length > 1) {
                addErr('DUPLICATE_VARIANT',
                    `supported device class "${dc}" has ${group.length} Variants; exactly one is required (D1)`,
                    group[1].file, '/deviceClass', { designRef: doc.id, deviceClass: dc });
            }
        }
    }

    // ------------------------------------------------------------------
    // 3. References: existence + type. An id that exists as another object
    //    type is a REFERENCE_TYPE_MISMATCH; a wholly unknown id is
    //    REFERENCE_NOT_FOUND.
    const checkRef = (refId, expectedIndex, expectedType, file, pointer) => {
        const actualType = objectTypeById.get(refId);
        if (!actualType) {
            addErr('REFERENCE_NOT_FOUND',
                `${pointer} references ${refId}, which does not exist`,
                file, pointer, { refId, expectedType });
            return null;
        }
        if (actualType !== expectedType) {
            addErr('REFERENCE_TYPE_MISMATCH',
                `${pointer} references ${refId}, which is a ${actualType}, not a ${expectedType}`,
                file, pointer, { refId, expectedType, actualType });
            return null;
        }
        return expectedIndex.get(refId);
    };

    for (const { file, doc } of project.sets) {
        checkRef(doc.stringsRef, stringsById, 'strings', file, '/stringsRef');
        if (doc.setBackground !== undefined) {
            const asset = checkRef(doc.setBackground, assetById, 'asset', file, '/setBackground');
            if (asset && asset.doc.kind !== 'background') {
                addErr('REFERENCE_TYPE_MISMATCH',
                    `setBackground must reference an Asset with kind "background", got "${asset.doc.kind}" (D9)`,
                    file, '/setBackground', { refId: doc.setBackground, expectedType: 'asset:background' });
            }
        }
        doc.items.forEach((item, i) => {
            const design = checkRef(item.designRef, designById, 'design', file, `/items/${i}/designRef`);
            if (item.variantRef !== undefined) {
                const variant = checkRef(item.variantRef, variantById, 'variant', file, `/items/${i}/variantRef`);
                if (variant && design && variant.doc.designRef !== item.designRef) {
                    addErr('REFERENCE_TYPE_MISMATCH',
                        `item Variant belongs to design ${variant.doc.designRef}, not ${item.designRef}`,
                        file, `/items/${i}/variantRef`, { refId: item.variantRef, expectedType: 'variant-of-design' });
                }
                if (variant && variant.doc.deviceClass !== doc.deviceClass) {
                    addErr('REFERENCE_TYPE_MISMATCH',
                        `item Variant targets device class "${variant.doc.deviceClass}" but the Set targets "${doc.deviceClass}"`,
                        file, `/items/${i}/variantRef`, { refId: item.variantRef, expectedType: 'variant-of-set-device-class' });
                }
            } else if (design && design.doc.baseDeviceClass !== doc.deviceClass) {
                // D1: an item without a Variant renders the Base Design; that is
                // only correct for the base device class (no silent fallback).
                addErr('MISSING_VARIANT',
                    `Set device class "${doc.deviceClass}" is not the design's base class "${design.doc.baseDeviceClass}"; the item must reference a Variant`,
                    file, `/items/${i}/variantRef`,
                    { reason: 'set-item-renders-base-for-non-base-class', deviceClass: doc.deviceClass });
            }
            for (const [slot, captureRef] of Object.entries(item.slotBindings ?? {})) {
                const capture = checkRef(captureRef, captureById, 'capture', file, `/items/${i}/slotBindings/${slot}`);
                if (!capture) continue;
                applyCaptureWarnings(addWarn, capture.doc, doc, file,
                    `/items/${i}/slotBindings/${slot}`);
            }
        });
    }

    for (const { file, doc } of project.designs) {
        if (doc.background.source === 'own' && doc.background.assetRef !== undefined) {
            const asset = checkRef(doc.background.assetRef, assetById, 'asset', file, '/background/assetRef');
            if (asset && asset.doc.kind === 'deviceFrame') {
                addErr('REFERENCE_TYPE_MISMATCH',
                    'background assetRef must not reference a deviceFrame asset',
                    file, '/background/assetRef', { refId: doc.background.assetRef, expectedType: 'asset' });
            }
        }
        // Element asset references: existence + expected kind. This is the
        // single authoritative layer for these checks; the Resolver relies
        // on them and does not duplicate them.
        doc.elements.forEach((el, i) => {
            if (el.type === 'image') {
                const asset = checkRef(el.assetRef, assetById, 'asset', file, `/elements/${i}/assetRef`);
                if (asset && asset.doc.kind !== 'image') {
                    addErr('REFERENCE_TYPE_MISMATCH',
                        `image element must reference an Asset with kind "image", got "${asset.doc.kind}"`,
                        file, `/elements/${i}/assetRef`, { refId: el.assetRef, expectedType: 'asset:image' });
                }
            }
            if (el.type === 'deviceFrame') {
                const asset = checkRef(el.assetRef, assetById, 'asset', file, `/elements/${i}/assetRef`);
                if (asset && asset.doc.kind !== 'deviceFrame') {
                    addErr('REFERENCE_TYPE_MISMATCH',
                        `deviceFrame element must reference an Asset with kind "deviceFrame", got "${asset.doc.kind}"`,
                        file, `/elements/${i}/assetRef`, { refId: el.assetRef, expectedType: 'asset:deviceFrame' });
                }
            }
        });
    }

    for (const { file, doc } of project.variants) {
        (doc.addedElements ?? []).forEach((added, i) => {
            const el = added.element;
            if (el.type === 'image') {
                const asset = checkRef(el.assetRef, assetById, 'asset', file, `/addedElements/${i}/element/assetRef`);
                if (asset && asset.doc.kind !== 'image') {
                    addErr('REFERENCE_TYPE_MISMATCH',
                        `added image element must reference an Asset with kind "image", got "${asset.doc.kind}"`,
                        file, `/addedElements/${i}/element/assetRef`, { refId: el.assetRef, expectedType: 'asset:image' });
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // 4. Slot bindings completeness (per SetItem, against the Base Design --
    //    Variants cannot add capture/deviceFrame elements, so slots are fixed).
    for (const { file, doc } of project.sets) {
        doc.items.forEach((item, i) => {
            const design = designById.get(item.designRef);
            if (!design) return;
            const slots = slotIdsOfDesign(design.doc);
            const bindings = item.slotBindings ?? {};
            for (const { slot } of slots) {
                if (!(slot in bindings)) {
                    addErr('REQUIRED_SLOT_UNBOUND',
                        `slot "${slot}" of design ${item.designRef} has no binding in this SetItem`,
                        file, `/items/${i}/slotBindings`, { slot, designRef: item.designRef });
                }
            }
            for (const slot of Object.keys(bindings)) {
                if (!slots.some(s => s.slot === slot)) {
                    addErr('UNKNOWN_SLOT_BINDING',
                        `slotBindings key "${slot}" does not match any slot of design ${item.designRef}`,
                        file, `/items/${i}/slotBindings/${slot}`, { slot });
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // 5. Unique SetItem order (D14).
    for (const { file, doc } of project.sets) {
        const seenOrder = new Map();
        doc.items.forEach((item, i) => {
            if (seenOrder.has(item.order)) {
                addErr('DUPLICATE_ORDER',
                    `order ${item.order} is used by more than one SetItem in this Set (D14)`,
                    file, `/items/${i}/order`, { order: item.order });
            }
            seenOrder.set(item.order, i);
        });
    }

    // ------------------------------------------------------------------
    // 6. Background coupling (D9).
    for (const { file, doc } of project.sets) {
        const hasSetBackground = doc.setBackground !== undefined;
        doc.items.forEach((item, i) => {
            const design = designById.get(item.designRef);
            if (!design) return;
            const source = design.doc.background.source;
            const hasWindow = item.backgroundWindow !== undefined;
            if (source === 'set') {
                if (!hasSetBackground) {
                    addErr('BACKGROUND_SOURCE_MISMATCH',
                        `design ${item.designRef} uses background.source "set" but the Set declares no setBackground (D9)`,
                        file, '/setBackground', { designRef: item.designRef });
                }
                if (!hasWindow) {
                    addErr('BACKGROUND_SOURCE_MISMATCH',
                        `design ${item.designRef} uses background.source "set"; the SetItem must provide backgroundWindow explicitly (D9)`,
                        file, `/items/${i}/backgroundWindow`, { designRef: item.designRef });
                }
            } else if (hasWindow) {
                addErr('BACKGROUND_SOURCE_MISMATCH',
                    `design ${item.designRef} uses background.source "own"; SetItems must not provide backgroundWindow (D9)`,
                    file, `/items/${i}/backgroundWindow`, { designRef: item.designRef });
            }
            if (hasWindow) {
                const w = item.backgroundWindow;
                if (w.x + w.width > 1 + BACKGROUND_WINDOW_TOLERANCE ||
                    w.y + w.height > 1 + BACKGROUND_WINDOW_TOLERANCE) {
                    addErr('BACKGROUND_WINDOW_INVALID',
                        `backgroundWindow exceeds the background image bounds (tolerance ${BACKGROUND_WINDOW_TOLERANCE})`,
                        file, `/items/${i}/backgroundWindow`, { window: w });
                }
            }
            if (hasSetBackground && source === 'own') {
                addWarn('SET_BACKGROUND_UNUSED',
                    `Set declares setBackground but item ${i} renders a design with background.source "own"; the window is not applied (D9)`,
                    file, `/items/${i}`);
            }
        });
    }

    // ------------------------------------------------------------------
    // 7. Locale rules (D15/S5).
    const canonical = (l) => l.toLowerCase();
    const localeSources = [];
    if (project.manifest) {
        localeSources.push({ locale: project.manifest.doc.defaultLocale, file: project.manifest.file, pointer: '/defaultLocale' });
    }
    for (const { file, doc } of project.sets) {
        localeSources.push({ locale: doc.locale, file, pointer: '/locale' });
    }
    for (const { file, doc } of project.strings) {
        localeSources.push({ locale: doc.locale, file, pointer: '/locale' });
    }
    for (const { file, doc } of project.typographyOverrides) {
        localeSources.push({ locale: doc.locale, file, pointer: '/locale' });
    }
    for (const { file, doc } of project.captures) {
        localeSources.push({ locale: doc.source.locale, file, pointer: '/source/locale' });
    }

    const byCanonical = new Map();
    for (const src of localeSources) {
        const key = canonical(src.locale);
        if (!byCanonical.has(key)) byCanonical.set(key, []);
        byCanonical.get(key).push(src);
    }
    for (const [key, places] of byCanonical) {
        const spellings = new Set(places.map(p => p.locale));
        if (spellings.size > 1) {
            addErr('LOCALE_CASE_CONFLICT',
                `locales ${[...spellings].map(s => `"${s}"`).join(' and ')} differ only by case (S5)`,
                places[places.length - 1].file, places[places.length - 1].pointer,
                { canonical: key, spellings: [...spellings] });
        }
    }
    // Locale directory case conflicts (directories are not schema-checked).
    // Compare distinct directory spellings, not file counts.
    const localeDirs = new Map();
    for (const s of project.strings) recordDir(localeDirs, s.localeDir, s.file);
    for (const o of project.typographyOverrides) recordDir(localeDirs, o.localeDir, o.file);
    for (const [key, places] of localeDirs) {
        const spellings = [...new Set(places.map(p => p.dir))];
        if (spellings.length > 1) {
            addErr('LOCALE_CASE_CONFLICT',
                `Localizations directories ${spellings.map(s => `"${s}"`).join(' and ')} differ only by case (S5)`,
                places[places.length - 1].file, null, { canonical: key, dirs: spellings });
        }
    }

    // Strings / typography-override directory agreement.
    for (const { file, doc, localeDir } of project.strings) {
        if (doc.locale !== localeDir) {
            addErr('STRINGS_LOCALE_DIR_MISMATCH',
                `strings resource declares locale "${doc.locale}" but lives in Localizations/${localeDir}/`,
                file, '/locale', { localeDir });
        }
    }
    const overridesByCanonical = new Map();
    for (const { file, doc, localeDir } of project.typographyOverrides) {
        if (doc.locale !== localeDir) {
            addErr('TYPOGRAPHY_LOCALE_MISMATCH',
                `typography override declares locale "${doc.locale}" but lives in Localizations/${localeDir}/ (D15)`,
                file, '/locale', { localeDir });
        }
        const key = canonical(doc.locale);
        if (!overridesByCanonical.has(key)) overridesByCanonical.set(key, []);
        overridesByCanonical.get(key).push({ file, doc });
    }
    for (const [key, list] of overridesByCanonical) {
        if (list.length > 1) {
            addErr('TYPOGRAPHY_OVERRIDE_DUPLICATE',
                `${list.length} typography override files exist for locale "${key}"; at most one per locale (D15)`,
                list[1].file, '/locale', { locale: key });
        }
    }

    // ------------------------------------------------------------------
    // 8. Typography roles (D2): elements and overrides may only reference
    //    declared project roles; overrides may not invent roles.
    const declaredRoles = new Set(Object.keys((project.typography && project.typography.roles) || {}));
    for (const { file, doc } of project.designs) {
        doc.elements.forEach((el, i) => {
            const role = el.style && el.style.fontRole;
            if (role !== undefined && !declaredRoles.has(role)) {
                addErr('UNKNOWN_FONT_ROLE',
                    `element references fontRole "${role}", which no Typography Role declares`,
                    file, `/elements/${i}/style/fontRole`, { role });
            }
        });
    }
    for (const { file, doc } of project.typographyOverrides) {
        for (const role of Object.keys(doc.roles || {})) {
            if (!declaredRoles.has(role)) {
                addErr('UNKNOWN_FONT_ROLE',
                    `Locale Typography Override defines role "${role}", which the project Typography does not declare; overrides cannot create roles (D2)`,
                    file, `/roles/${role}`, { role });
            }
        }
    }

    // ------------------------------------------------------------------
    // 9. Compatibility warnings.
    for (const { file, doc } of project.sets) {
        const strings = stringsById.get(doc.stringsRef);
        if (strings && strings.doc.locale !== doc.locale) {
            addWarn('STRINGS_LOCALE_MISMATCH',
                `Set locale "${doc.locale}" differs from Strings locale "${strings.doc.locale}"; no fallback chain exists (D7)`,
                file, '/stringsRef', { setLocale: doc.locale, stringsLocale: strings.doc.locale });
        }
    }

    // ------------------------------------------------------------------
    // 10. Gallery sources / labels (v2.1 optional).
    if (project.gallerySources) {
        const seenSourceIds = new Set();
        for (let i = 0; i < (project.gallerySources.doc.sources || []).length; i++) {
            const src = project.gallerySources.doc.sources[i];
            if (seenSourceIds.has(src.id)) {
                addErr('GALLERY_SOURCE_ID_DUPLICATE',
                    `Gallery source id "${src.id}" is duplicated`,
                    project.gallerySources.file, `/sources/${i}/id`, { sourceId: src.id });
            }
            seenSourceIds.add(src.id);
        }
    }
    const gallerySourceIds = new Set(
        ((project.gallerySources && project.gallerySources.doc.sources) || []).map(s => s.id));
    for (const { file, doc, labelFileSourceId } of (project.galleryLabels || [])) {
        if (doc.sourceId !== labelFileSourceId) {
            addErr('GALLERY_LABEL_SOURCE_MISMATCH',
                `Gallery label file name "${labelFileSourceId}" does not match sourceId "${doc.sourceId}"`,
                file, '/sourceId', { fileNameSourceId: labelFileSourceId, sourceId: doc.sourceId });
        }
        if (!gallerySourceIds.has(doc.sourceId)) {
            addWarn('GALLERY_LABEL_SOURCE_MISSING',
                `Gallery label references missing source "${doc.sourceId}"`,
                file, '/sourceId', { sourceId: doc.sourceId });
        }
        const seenPaths = new Set();
        for (let i = 0; i < (doc.items || []).length; i++) {
            const item = doc.items[i];
            const path = item.path;
            const invalid = typeof path !== 'string' || path.length === 0 || path.startsWith('/') ||
                path.includes('\\') || path !== path.normalize('NFC') ||
                path.split('/').some(seg => seg === '' || seg === '.' || seg === '..');
            if (invalid) {
                addErr('GALLERY_LABEL_PATH_INVALID', `Gallery label path "${path}" is invalid`,
                    file, `/items/${i}/path`, { path });
                continue;
            }
            if (seenPaths.has(path)) {
                addErr('GALLERY_LABEL_PATH_DUPLICATE', `Gallery label path "${path}" is duplicated in this source`,
                    file, `/items/${i}/path`, { path });
            }
            seenPaths.add(path);
        }
    }

    return { errors, warnings };
}

function recordDir(dirMap, dir, file) {
    const key = dir.toLowerCase();
    if (!dirMap.has(key)) dirMap.set(key, []);
    dirMap.get(key).push({ dir, file });
}

// Capture/Set compatibility warnings for one bound capture.
// Locale/device comparisons need no geometry, so they run pre-resolution.
// CAPTURE_ASPECT_MISMATCH needs the MERGED element frame (variant/setitem
// overrides may resize it), so it is checked post-resolution by the
// project validator orchestrator — not duplicated here.
function applyCaptureWarnings(addWarn, captureDoc, setDoc, setFile, pointer) {
    if (captureDoc.source.locale !== setDoc.locale) {
        addWarn('CAPTURE_LOCALE_MISMATCH',
            `capture locale "${captureDoc.source.locale}" differs from Set locale "${setDoc.locale}"`,
            setFile, pointer, { captureLocale: captureDoc.source.locale, setLocale: setDoc.locale });
    }
    if (captureDoc.source.deviceClass !== setDoc.deviceClass) {
        addWarn('CAPTURE_DEVICE_MISMATCH',
            `capture device class "${captureDoc.source.deviceClass}" differs from Set device class "${setDoc.deviceClass}"`,
            setFile, pointer, { captureDeviceClass: captureDoc.source.deviceClass, setDeviceClass: setDoc.deviceClass });
    }
}
