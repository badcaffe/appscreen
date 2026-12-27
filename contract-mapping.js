// Contract mapping: app project record <-> Data Contract v1 package.
//
//   ContractMapping.serializeProject(record, meta)
//     -> { docs, binaries, contractMap }
//        docs     : { relPath: plain object }   (JSON documents)
//        binaries : { relPath: Uint8Array }     (images)
//        contractMap : stable ULID/hash bookkeeping to persist on the record
//
//   ContractMapping.deserializePackage(project, binaries, adapter)
//     -> { record, contractMap }
//        project  : loaded contract project (DeerWorksEngine.loadProject)
//        binaries : { relPath: Uint8Array } read from the package
//
// Fidelity strategy: contract fields carry the normalized v1 model; the
// full app-side objects ride in `extensions.deerworks` (the D12 extension
// namespace) so a saved package restores the editing state exactly.
// Captures/Assets are immutable (§3): changed image content hashes get a
// new ULID; unchanged content keeps its stable id across saves.
(function(global) {
'use strict';

// App extension reader: packages saved before the DeerWorks rebrand
// carry their app-side objects under `extensions.shotsuno`.
function docExt(doc) {
    const e = doc && doc.extensions;
    return (e && (e.deerworks || e.shotsuno)) || {};
}

function cleanGallerySizeFilter(sf) {
    if (!sf || typeof sf !== 'object') return null;
    const out = {};
    for (const k of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
        if (Number.isInteger(sf[k]) && sf[k] >= 0) out[k] = sf[k];
    }
    return Object.keys(out).length ? out : null;
}
function deerWorksEngine() {
    const e = global.DeerWorksEngine || (typeof window !== 'undefined' && window.DeerWorksEngine);
    if (!e) throw new Error('DeerWorksEngine not loaded');
    return e;
}

// ------------------------------------------------------------------
// dataURL / bytes helpers (pure JS, no DOM)

function dataURLToBytes(dataURL) {
    const m = /^data:([^;,]+);base64,([\s\S]*)$/.exec(dataURL || '');
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: m[1], bytes };
}

function bytesToDataURL(bytes, mime) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < b.length; i += chunk) {
        bin += String.fromCharCode.apply(null, b.subarray(i, Math.min(i + chunk, b.length)));
    }
    return `data:${mime || 'image/png'};base64,${btoa(bin)}`;
}

function bytesToBase64(bytes) {
    return bytesToDataURL(bytes, '').split(';base64,')[1] || '';
}

const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

// Virtual in-app Gallery source for captures produced by Decompose. Its
// state key is intentionally readable, but Gallery/labels/*.json requires a
// ULID sourceId and matching filename. Map it only at the contract boundary:
// existing app state (and the UI label lookup key) stays unchanged.
const PROJECT_CAPTURE_GALLERY_SOURCE_ID = '__deerworks_project_captures__';
const PROJECT_CAPTURE_GALLERY_SOURCE_ULID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

function isoNow() { return new Date().toISOString(); }

function primaryFontFamily(cssFontStack) {
    const generic = ['-apple-system', 'blinkmacsystemfont', 'segoe ui', 'roboto',
        'helvetica', 'arial', 'sans-serif', 'serif', 'monospace', 'system-ui'];
    const parts = String(cssFontStack || '').split(',');
    for (let i = parts.length - 1; i >= 0; i--) {
        const token = parts[i].trim().replace(/["']/g, '');
        const lower = token.toLowerCase();
        if (token && !generic.some(g => lower === g || lower.startsWith(g))) return token;
    }
    return 'SF Pro';
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function weightInt(weight) {
    const n = parseInt(weight, 10);
    return Number.isFinite(n) ? clamp(n, 1, 1000) : 400;
}

function slug(name) {
    return String(name || 'project')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '') || 'project';
}

function languagesOf(record) {
    const langs = new Set(record.projectLanguages || []);
    if (record.currentLanguage) langs.add(record.currentLanguage);
    for (const group of Object.values(record.deviceGroups || {})) {
        for (const shot of (group.screenshots || [])) {
            for (const lang of Object.keys(shot.localizedImages || {})) langs.add(lang);
            const t = shot.text || {};
            for (const lang of Object.keys(t.headlines || {})) if (t.headlines[lang]) langs.add(lang);
            for (const lang of Object.keys(t.subheadlines || {})) if (t.subheadlines[lang]) langs.add(lang);
            for (const el of (shot.elements || [])) {
                for (const lang of Object.keys(el.texts || {})) if (el.texts[lang]) langs.add(lang);
            }
        }
    }
    return [...langs].sort();
}

function baseReferenceDims(record, dev, shot) {
    const engine = deerWorksEngine();
    if (dev === 'custom') {
        return { width: record.customWidth || 1290, height: record.customHeight || 2796 };
    }
    if (dev === 'iphone-duo') {
        let folded = shot && typeof shot.duoFolded === 'boolean' ? shot.duoFolded : null;
        if (folded === null) {
            const group = record.deviceGroups && record.deviceGroups[dev];
            if (group && typeof group.duoFolded === 'boolean') folded = group.duoFolded;
        }
        // Frame outer aspect: keeps device and canvas geometry aligned.
        return folded === true
            ? { width: 1574, height: 2194 }
            : { width: 2247, height: 3093 };
    }
    const dims = engine.DEVICE_REGISTRY[dev];
    if (dims && dims.width > 0) return { width: dims.width, height: dims.height };
    return { width: 1290, height: 2796 };
}

// Canvas orientation is stored per device group on the app record. Packages
// keep it in manifest.extensions.deerworks.canvasOrientations and also write
// the oriented dimensions into each Design's referenceWidth/referenceHeight.
function groupOrientation(record, dev) {
    const stored = record.deviceGroups && record.deviceGroups[dev]
        ? record.deviceGroups[dev].orientation : null;
    if (stored === 'portrait' || stored === 'landscape') return stored;
    const base = baseReferenceDims(record, dev);
    return base.width > base.height ? 'landscape' : 'portrait';
}

function referenceDims(record, dev) {
    const base = baseReferenceDims(record, dev);
    const orientation = groupOrientation(record, dev);
    const natural = base.width > base.height ? 'landscape' : 'portrait';
    if (orientation !== natural) return { width: base.height, height: base.width };
    return base;
}

// Per-screenshot orientation (new): each screenshot may carry its own;
// falls back to the group orientation
function shotOrientation(record, dev, shot) {
    if (shot && (shot.orientation === 'portrait' || shot.orientation === 'landscape')) {
        return shot.orientation;
    }
    return groupOrientation(record, dev);
}

function referenceDimsForShot(record, dev, shot) {
    const base = baseReferenceDims(record, dev, shot);
    const orientation = shotOrientation(record, dev, shot);
    const natural = base.width > base.height ? 'landscape' : 'portrait';
    if (orientation !== natural) return { width: base.height, height: base.width };
    return base;
}

// Frameless screenshot placements (the decomposition workspace emits these)
// need more than the legacy single-capture shortcut: one Capture element and
// one slot per placement, plus enough app-specific state to restore each
// placement's exact transform after reopening.
function framelessPlacementPlan(record, shot, dims) {
    if (!Array.isArray(shot.devices) || !shot.devices.length) return null;
    if (!shot.devices.every(placement => placement.deviceClass === 'none')) return null;
    const langs = Object.keys(shot.localizedImages || {}).filter(lang => shot.localizedImages[lang]?.src);
    if (!langs.length) return null;
    const pool = new Map((record.captures || []).map(capture => [capture.id, capture]));
    const plan = [];
    for (let i = 0; i < shot.devices.length; i++) {
        const placement = shot.devices[i];
        const captures = {};
        for (const lang of langs) {
            const captureId = placement.captures && placement.captures[lang];
            const capture = captureId ? pool.get(captureId) : null;
            if (!capture || !capture.src || !capture.width || !capture.height) return null;
            captures[lang] = capture;
        }
        plan.push({
            placement,
            index: i,
            slotId: i === 0 ? 'main_screen' : `screen_${i}`,
            elementId: i === 0 ? 'main_shot' : `screen_shot_${i}`,
            captures
        });
    }
    return plan;
}

function plainPlacementRect(dims, settings, captureWidth, captureHeight) {
    const scale = (Number(settings.scale) || 80) / 100;
    let imageWidth = dims.width * scale;
    let imageHeight = (captureHeight / captureWidth) * imageWidth;
    if (imageHeight > dims.height * scale) {
        imageHeight = dims.height * scale;
        imageWidth = (captureWidth / captureHeight) * imageHeight;
    }
    const x = (dims.width - imageWidth) / 2 +
        ((settings.x || 0) / 100) * ((dims.width + imageWidth) / 2);
    const y = (dims.height - imageHeight) / 2 +
        ((settings.y || 0) / 100) * ((dims.height + imageHeight) / 2);
    return {
        x: Math.round(x), y: Math.round(y),
        width: Math.max(1, Math.round(imageWidth)),
        height: Math.max(1, Math.round(imageHeight)),
        cornerRadius: (settings.cornerRadius || 0) * (imageWidth / 400)
    };
}

// Per-screenshot orientation map keyed 'dev/index' (survives reorders
// within a session; the order is stable across saves)
function shotOrientations(record) {
    const out = {};
    for (const dev of Object.keys(record.deviceGroups || {})) {
        (record.deviceGroups[dev].screenshots || []).forEach((shot, i) => {
            if (shot.orientation === 'portrait' || shot.orientation === 'landscape') {
                out[`${dev}/${i}`] = shot.orientation;
            }
        });
    }
    return out;
}

function groupOrientations(record) {
    const out = {};
    for (const dev of Object.keys(record.deviceGroups || {})) {
        out[dev] = groupOrientation(record, dev);
    }
    return out;
}

function shotDuoFoldedMap(record) {
    const out = {};
    for (const dev of Object.keys(record.deviceGroups || {})) {
        (record.deviceGroups[dev].screenshots || []).forEach((shot, i) => {
            if (typeof shot.duoFolded === 'boolean') out[`${dev}/${i}`] = shot.duoFolded;
        });
    }
    return out;
}

function groupDuoFoldedMap(record) {
    const out = {};
    for (const dev of Object.keys(record.deviceGroups || {})) {
        if (typeof record.deviceGroups[dev].duoFolded === 'boolean') out[dev] = record.deviceGroups[dev].duoFolded;
    }
    return out;
}

function newMap() {
    return {
        projectId: null,
        designIds: {}, captureIds: {}, captureHashes: {}, captureCapturedAt: {},
        assetIds: {}, setIds: {}, itemIds: {}, stringsIds: {}
    };
}

function normalizeMap(raw) {
    const map = newMap();
    if (raw && typeof raw === 'object') {
        for (const key of Object.keys(map)) {
            if (raw[key] !== undefined) map[key] = raw[key];
        }
    }
    return map;
}

// ------------------------------------------------------------------
// serializeProject(record, meta)

async function serializeProject(record, meta) {
    const engine = deerWorksEngine();
    const digest = async (bytes) => {
        const adapter = engine.createMemoryAdapter('mem', {});
        return adapter.digestHex(bytes);
    };
    const ulid = () => engine.generateUlid();
    const map = normalizeMap(record.contractMap);
    if (!map.projectId) map.projectId = ulid();

    const docs = {};
    const binaries = {};
    const languages = languagesOf(record);

    // ---- manifest ----
    docs['manifest.json'] = {
        format: 'com.deerworks.project',
        formatVersion: 1,
        projectId: map.projectId,
        createdAt: (meta && meta.fileCreatedAt) || map.createdAt || isoNow(),
        defaultLocale: record.defaultLocale || (record.projectLanguages && record.projectLanguages[0]) || 'en-US',
        extensions: {
            deerworks: {
                legacyId: record.id || null,
                name: (meta && meta.name) || record.name || 'Project',
                appMetadata: record.appMetadata || {},
                defaults: record.defaults || {},
                outputDevice: record.outputDevice || 'iphone-di-large',
                currentLanguage: record.currentLanguage || 'en-US',
                selectedIndex: typeof record.selectedIndex === 'number' ? record.selectedIndex : 0,
                customWidth: record.customWidth || null,
                customHeight: record.customHeight || null,
                canvasOrientations: groupOrientations(record),
                shotOrientations: shotOrientations(record),
                shotDuoFolded: shotDuoFoldedMap(record),
                groupDuoFolded: groupDuoFoldedMap(record),
                ascBinding: record.ascBinding || null
            }
        }
    };

    // ---- typography (project roles from the text defaults, D2) ----
    const textDefaults = (record.defaults && record.defaults.text) || {};
    const typography = { roles: {} };
    if (textDefaults.headlineSize) {
        typography.roles.headline = {
            font: {
                source: 'system',
                family: primaryFontFamily(textDefaults.headlineFont),
                weight: weightInt(textDefaults.headlineWeight)
            },
            fontSize: clamp(textDefaults.headlineSize || 100, 1, 1024),
            lineHeight: clamp((textDefaults.lineHeight || 110) / 100, 0.5, 3)
        };
    }
    if (textDefaults.subheadlineSize) {
        typography.roles.subheadline = {
            font: {
                source: 'system',
                family: primaryFontFamily(textDefaults.subheadlineFont),
                weight: weightInt(textDefaults.subheadlineWeight)
            },
            fontSize: clamp(textDefaults.subheadlineSize || 50, 1, 1024)
        };
    }
    if (!Object.keys(typography.roles).length) {
        typography.roles.headline = {
            font: { source: 'system', family: 'SF Pro', weight: 600 },
            fontSize: 100
        };
    }
    docs['Typography/typography.json'] = typography;

    // ---- pass 1: hash + allocate assets for graphic elements ----
    const assetByHash = {};   // sha -> { id, ext, bytes, aspect, relDir }
    const shaBySrc = new Map(); // element.src dataURL -> sha
    const graphicDims = new Map(); // src -> {width, height}
    for (const group of Object.values(record.deviceGroups || {})) {
        for (const shot of (group.screenshots || [])) {
            for (const el of (shot.elements || [])) {
                if (el.type !== 'graphic' || !el.src || shaBySrc.has(el.src)) continue;
                const parsed = dataURLToBytes(el.src);
                if (!parsed) continue;
                const sha = await digest(parsed.bytes);
                shaBySrc.set(el.src, sha);
                graphicDims.set(el.src, engine.readImageDimensions(parsed.bytes) || { width: 1, height: 1 });
                if (!assetByHash[sha]) {
                    const id = map.assetIds[sha] || ulid();
                    map.assetIds[sha] = id;
                    const ext = MIME_EXT[parsed.mime] || 'png';
                    const relDir = `Assets/graphic-${id}`;
                    assetByHash[sha] = { id, ext, bytes: parsed.bytes, relDir };
                    docs[`${relDir}/asset.json`] = {
                        id,
                        kind: 'image',
                        image: { path: `image.${ext}`, sha256: sha },
                        extensions: { deerworks: { key: sha } }
                    };
                    binaries[`${relDir}/image.${ext}`] = parsed.bytes;
                }
            }
        }
    }

    // ---- pass 2: designs (one per screenshot) ----
    const designDirs = {};        // `${dev}/${i}` -> { dir, design }
    const bindings = {};          // `${dev}/${i}` -> [{ key, values: {lang} }]
    const shotsByDev = {};        // dev -> [shot...] (live references)
    const framelessPlans = {};    // `${dev}/${i}` -> per-frameless-placement IO plan

    for (const dev of Object.keys(record.deviceGroups || {})) {
        const screenshots = (record.deviceGroups[dev] || {}).screenshots || [];
        if (!screenshots.length) continue;
        shotsByDev[dev] = screenshots;

        screenshots.forEach((shot, i) => {
            const dims = referenceDimsForShot(record, dev, shot);
            const shotKey = `${dev}/${i}`;
            const placementPlan = framelessPlacementPlan(record, shot, dims);
            if (placementPlan) framelessPlans[shotKey] = placementPlan;
            if (!map.designIds[shotKey]) map.designIds[shotKey] = ulid();
            const designId = map.designIds[shotKey];

            const bg = shot.background || {};
            const bgPrimary = bg.type === 'solid'
                ? (bg.solid || '#1a1a2e')
                : ((bg.gradient && bg.gradient.stops && bg.gradient.stops[0]) ? bg.gradient.stops[0].color : '#101820');
            const bgExt = clone(bg);
            delete bgExt.image; // runtime-only (IndexedDB does not persist it either)

            const design = {
                id: designId,
                name: shot.name || `Screenshot ${i + 1}`,
                baseDeviceClass: dev,
                supportedDeviceClasses: [dev],
                referenceWidth: dims.width,
                referenceHeight: dims.height,
                background: { source: 'own', color: bgPrimary },
                elements: [],
                extensions: {
                    deerworks: {
                        key: shotKey,
                        background: bgExt,
                        screenshot: clone(shot.screenshot) || null,
                        popouts: clone(shot.popouts) || [],
                        overrides: clone(shot.overrides) || null,
                        deviceGroupKey: dev
                    }
                }
            };
            if (placementPlan) {
                design.extensions.deerworks.framelessPlacements = placementPlan.map(plan => ({
                    slotId: plan.slotId,
                    elementId: plan.elementId,
                    placementId: plan.placement.id,
                    deviceClass: plan.placement.deviceClass || 'none',
                    renderMode: plan.placement.renderMode || 'plain',
                    fullscreen: plan.placement.fullscreen === true,
                    screenshot: clone(plan.placement.screenshot) || {},
                    popouts: clone(plan.placement.popouts) || [],
                    captureIds: {}
                }));
            }

            const text = shot.text || {};
            const layout = (text.perLanguageLayout && text.languageSettings &&
                text.languageSettings[text.currentLayoutLang || 'en-US']) || text;
            const topOffset = typeof layout.offsetY === 'number' ? layout.offsetY : 12;
            const headlineH = Math.round(dims.height * 0.12);
            const subheadH = Math.round(dims.height * 0.08);
            // Explicit per-block positions (headlineX/Y, subheadlineX/Y —
            // 0-100 percent, block-centre anchored) split the two blocks
            // into independent individuals; without them the shared
            // offsetY/position anchor math below applies.
            const hasHeadlineXY = typeof layout.headlineX === 'number' &&
                typeof layout.headlineY === 'number';
            const hasSubXY = typeof layout.subheadlineX === 'number' &&
                typeof layout.subheadlineY === 'number';

            const headlinePresent = text.headlines &&
                Object.keys(text.headlines).some(l => text.headlines[l]);
            const subheadPresent = text.subheadlines &&
                Object.keys(text.subheadlines).some(l => text.subheadlines[l]);

            // Approximate element frames: exact x/y for independent blocks,
            // legacy anchor math (plus the fixed 12%/8% block heights)
            // otherwise. App state round-trips through extensions.deerworks,
            // so these frames only feed contract-side consumers.
            const headlineFrame = () => {
                const width = Math.round(dims.width * 0.84);
                if (hasHeadlineXY) {
                    return {
                        x: Math.round(dims.width * layout.headlineX / 100 - width / 2),
                        y: Math.round(dims.height * layout.headlineY / 100 - headlineH / 2),
                        width,
                        height: headlineH
                    };
                }
                return {
                    x: Math.round(dims.width * 0.08),
                    y: layout.position === 'bottom'
                        ? Math.round(dims.height * (1 - topOffset / 100) - headlineH - (subheadPresent ? subheadH : 0))
                        : Math.round(dims.height * topOffset / 100),
                    width,
                    height: headlineH
                };
            };
            const subheadFrame = () => {
                const width = Math.round(dims.width * 0.8);
                if (hasSubXY) {
                    return {
                        x: Math.round(dims.width * layout.subheadlineX / 100 - width / 2),
                        y: Math.round(dims.height * layout.subheadlineY / 100 - subheadH / 2),
                        width,
                        height: subheadH
                    };
                }
                return {
                    x: Math.round(dims.width * 0.1),
                    y: layout.position === 'bottom'
                        ? Math.round(dims.height * (1 - topOffset / 100) - subheadH)
                        : Math.round(dims.height * topOffset / 100) + headlineH,
                    width,
                    height: subheadH
                };
            };

            if (headlinePresent) {
                design.elements.push({
                    id: 'headline',
                    type: 'text',
                    frame: headlineFrame(),
                    content: { kind: 'textBinding', key: `s${i}_headline` },
                    style: { fontRole: 'headline', textAlign: 'center' },
                    extensions: { deerworks: { field: 'headline', text: appTextSettings(text, ['headlines', 'subheadlines']) } }
                });
            }
            if (subheadPresent) {
                design.elements.push({
                    id: 'subheadline',
                    type: 'text',
                    frame: subheadFrame(),
                    content: { kind: 'textBinding', key: `s${i}_subheadline` },
                    style: { fontRole: 'subheadline', textAlign: 'center' },
                    extensions: { deerworks: { field: 'subheadline' } }
                });
            }

            if (placementPlan) {
                // A single Design can own several independent Capture slots.
                // This is the multi-device path used by the decomposition
                // workspace (frameless screens, current locale only).
                const firstLang = Object.keys(placementPlan[0].captures)[0];
                placementPlan.forEach(plan => {
                    const capture = plan.captures[firstLang];
                    const rect = plainPlacementRect(dims, plan.placement.screenshot || {},
                        capture.width, capture.height);
                    design.elements.push({
                        id: plan.elementId,
                        type: 'capture',
                        frame: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                        slotId: plan.slotId,
                        fit: 'contain',
                        ...(rect.cornerRadius > 0.01
                            ? { style: { cornerRadius: Math.round(rect.cornerRadius * 100) / 100 } }
                            : {}),
                        extensions: {
                            deerworks: { field: 'shot', placementSlot: plan.slotId }
                        }
                    });
                });
            } else {
                // The screenshot itself (capture element); frame keeps the exact
                // device aspect so CAPTURE_ASPECT_MISMATCH stays silent.
                const shotCfg = shot.screenshot || {};
                const scale = typeof shotCfg.scale === 'number' ? shotCfg.scale : 80;
                const shotW = Math.max(1, Math.round(dims.width * scale / 100));
                const shotH = Math.max(1, Math.round(shotW * dims.height / dims.width));
                design.elements.push({
                    id: 'main_shot',
                    type: 'capture',
                    frame: {
                        x: Math.round(dims.width / 2 - shotW / 2 + dims.width * ((shotCfg.x || 0) / 100)),
                        y: Math.round(dims.height / 2 - shotH / 2 + dims.height * ((shotCfg.y || 0) / 100)),
                        width: shotW,
                        height: shotH
                    },
                    slotId: 'main_screen',
                    fit: 'contain',
                    extensions: { deerworks: { field: 'shot' } }
                });
            }

            // App elements in their layer order.
            (shot.elements || []).forEach((el, j) => {
                const elId = `el_${j}`;
                const frameW = Math.max(1, Math.round(dims.width * (el.width || 20) / 100));
                if (el.type === 'graphic') {
                    const sha = shaBySrc.get(el.src);
                    if (!sha) return; // undecodable graphic: skip
                    const dims2 = graphicDims.get(el.src) || { width: 1, height: 1 };
                    design.elements.push({
                        id: elId,
                        type: 'image',
                        frame: {
                            x: Math.round(dims.width * (el.x || 0) / 100 - frameW / 2),
                            y: Math.round(dims.height * (el.y || 0) / 100),
                            width: frameW,
                            height: Math.max(1, Math.round(frameW * dims2.height / dims2.width))
                        },
                        assetRef: assetByHash[sha].id,
                        fit: 'contain',
                        extensions: { deerworks: { field: 'element', element: appElementSettings(el) } }
                    });
                } else {
                    design.elements.push({
                        id: elId,
                        type: 'text',
                        frame: {
                            x: Math.round(dims.width * (el.x || 0) / 100 - frameW / 2),
                            y: Math.round(dims.height * (el.y || 0) / 100),
                            width: frameW,
                            height: Math.round(frameW * 0.6)
                        },
                        content: { kind: 'textBinding', key: `s${i}_elem_${j}` },
                        style: { opacity: clamp((typeof el.opacity === 'number' ? el.opacity : 100) / 100, 0, 1) },
                        extensions: { deerworks: { field: 'element', element: appElementSettings(el) } }
                    });
                }
            });

            const dir = `Designs/${slug(design.name)}-${designId}`;
            docs[`${dir}/design.json`] = design;
            designDirs[shotKey] = { dir, design };

            // Binding key/value bookkeeping for the Strings documents.
            const list = [];
            if (headlinePresent) {
                list.push({ key: `s${i}_headline`, values: clone(text.headlines) || {} });
            }
            if (subheadPresent) {
                list.push({ key: `s${i}_subheadline`, values: clone(text.subheadlines) || {} });
            }
            (shot.elements || []).forEach((el, j) => {
                if (el.type === 'text' && el.texts) {
                    list.push({ key: `s${i}_elem_${j}`, values: clone(el.texts) });
                }
            });
            bindings[shotKey] = list;
        });
    }

    // ---- pass 3: captures per (shot, language with an image) ----
    const imageLangs = {}; // dev -> Set(lang)
    for (const dev of Object.keys(shotsByDev)) {
        imageLangs[dev] = new Set();
        shotsByDev[dev].forEach((shot, i) => {
            for (const [lang, li] of Object.entries(shot.localizedImages || {})) {
                if (!li || !li.src) continue;
                const parsed = dataURLToBytes(li.src);
                if (!parsed) continue;
                imageLangs[dev].add(lang);
            }
        });
        let i = 0;
        for (const shot of shotsByDev[dev]) {
            const shotKey = `${dev}/${i}`;
            const plan = framelessPlans[shotKey];
            const sources = [];
            if (plan) {
                plan.forEach(planEntry => {
                    for (const [lang, capture] of Object.entries(planEntry.captures)) {
                        sources.push({
                            lang, src: capture.src, name: capture.name,
                            first: planEntry.index === 0,
                            planEntry
                        });
                    }
                });
            } else {
                for (const [lang, li] of Object.entries(shot.localizedImages || {})) {
                    if (li && li.src) sources.push({ lang, src: li.src, name: li.name, first: true });
                }
            }
            for (const source of sources) {
                const parsed = dataURLToBytes(source.src);
                if (!parsed) continue;
                const sha = await digest(parsed.bytes);
                const key = source.planEntry && !source.first
                    ? `${dev}/${i}/${source.planEntry.slotId}/${source.lang}`
                    : `${dev}/${i}/${source.lang}`;
                // Immutability: same content keeps its id; new content is a
                // new Capture object (§3).
                if (!map.captureIds[key] || map.captureHashes[key] !== sha) {
                    map.captureIds[key] = ulid();
                    map.captureHashes[key] = sha;
                }
                if (!map.captureCapturedAt[key]) map.captureCapturedAt[key] = isoNow();
                const captureId = map.captureIds[key];
                const ext = MIME_EXT[parsed.mime] || 'png';
                const dir = `Captures/cap-${dev}-${i}-${slug(source.lang)}-${captureId}`;
                docs[`${dir}/capture.json`] = {
                    id: captureId,
                    source: {
                        type: 'import',
                        deviceClass: dev,
                        locale: source.lang,
                        capturedAt: map.captureCapturedAt[key]
                    },
                    image: { path: `img/screen.${ext}`, sha256: sha },
                    extensions: {
                        deerworks: {
                            key, contentSha: sha, name: source.name || shot.name
                        }
                    }
                };
                binaries[`${dir}/img/screen.${ext}`] = parsed.bytes;
                if (source.planEntry) {
                    const design = designDirs[shotKey].design;
                    const saved = design.extensions.deerworks.framelessPlacements[source.planEntry.index];
                    if (saved) saved.captureIds[source.lang] = captureId;
                }
            }
            i++;
        }
    }

    // ---- pass 4: Strings resources per language ----
    const stringsDocs = {};
    for (const lang of languages) {
        const strings = {};
        for (const key of Object.keys(bindings)) {
            for (const b of bindings[key]) {
                const value = b.values[lang];
                // Every textBinding in a language's Set needs a Strings key.
                // A missing translation is an empty string, not an absent key
                // (element text objects can be sparse after language changes).
                strings[b.key] = typeof value === 'string' ? value : '';
            }
        }
        if (!Object.keys(strings).length) continue; // minProperties: 1
        if (!map.stringsIds[lang]) map.stringsIds[lang] = ulid();
        const doc = {
            id: map.stringsIds[lang],
            locale: lang,
            strings,
            extensions: { deerworks: { key: lang } }
        };
        docs[`Localizations/${lang}/strings.json`] = doc;
        stringsDocs[lang] = doc;
    }

    // ---- pass 5: Screenshot Sets per (device, language with images) ----
    const projectExt = docExt(docs['manifest.json']);
    for (const dev of Object.keys(imageLangs)) {
        for (const lang of [...imageLangs[dev]].sort()) {
            // The Strings resource the Set references must exist.
            if (!stringsDocs[lang]) {
                // Locale has images but no text at all: provide an empty key
                // so the document satisfies minProperties: 1.
                if (!map.stringsIds[lang]) map.stringsIds[lang] = ulid();
                stringsDocs[lang] = {
                    id: map.stringsIds[lang],
                    locale: lang,
                    strings: { headline: '' },
                    extensions: { deerworks: { key: lang } }
                };
                docs[`Localizations/${lang}/strings.json`] = stringsDocs[lang];
            }
            const setKey = `${dev}/${lang}`;
            if (!map.setIds[setKey]) map.setIds[setKey] = ulid();
            const setId = map.setIds[setKey];
            const items = [];
            shotsByDev[dev].forEach((shot, i) => {
                if (!imageLangs[dev].has(lang)) return;
                const designInfo = designDirs[`${dev}/${i}`];
                if (!designInfo) return;
                let slotBindings = {};
                const frameless = designInfo.design.extensions &&
                    designInfo.design.extensions.deerworks &&
                    designInfo.design.extensions.deerworks.framelessPlacements;
                if (Array.isArray(frameless)) {
                    for (const placementInfo of frameless) {
                        if (placementInfo.captureIds && placementInfo.captureIds[lang]) {
                            slotBindings[placementInfo.slotId] = placementInfo.captureIds[lang];
                        }
                    }
                } else {
                    // The capture for (shot, lang) was created in pass 3.
                    const captureEntry = Object.entries(docs).find(([rel, d]) =>
                        rel.startsWith('Captures/') && d.extensions &&
                        docExt(d).key === `${dev}/${i}/${lang}`);
                    if (captureEntry) slotBindings.main_screen = captureEntry[1].id;
                }
                if (!Object.keys(slotBindings).length) return;
                const itemKey = `${dev}/${lang}/${i}`;
                if (!map.itemIds[itemKey]) map.itemIds[itemKey] = ulid();
                items.push({
                    id: map.itemIds[itemKey],
                    designRef: designInfo.design.id,
                    order: i,
                    slotBindings,
                    extensions: { deerworks: { key: itemKey } }
                });
            });
            if (!items.length) continue;
            const setName = `${projectExt.name} ${dev} ${lang}`;
            docs[`ScreenshotSets/${slug(setName)}-${setId}.json`] = {
                id: setId,
                name: setName,
                locale: lang,
                deviceClass: dev,
                purpose: 'default',
                stringsRef: stringsDocs[lang].id,
                items,
                extensions: { deerworks: { key: setKey } }
            };
        }
    }

    // ---- Gallery sources + per-source language labels (optional) ----
    const gSources = Array.isArray(record.gallerySources) ? record.gallerySources : [];
    const gLabels = (record.galleryLabels && typeof record.galleryLabels === 'object') ? record.galleryLabels : {};
    const gLabelSources = new Set([...gSources.map(s => s.id), ...Object.keys(gLabels)]);
    if (gSources.length || gLabelSources.size) {
        docs['Gallery/sources.json'] = {
            sources: gSources
                .map(s => { const out = { id: s.id, name: s.name || 'Source', recursive: !!s.recursive }; if (Array.isArray(s.skipDirs) && s.skipDirs.length) out.skipDirs = s.skipDirs.slice(); const sf = cleanGallerySizeFilter(s.sizeFilter); if (sf) out.sizeFilter = sf; return out; })
                .sort((a, b) => a.id.localeCompare(b.id))
        };
        for (const sid of [...gLabelSources].sort()) {
            const labels = gLabels[sid] || {};
            const items = Object.entries(labels)
                .filter(([, v]) => v && typeof v.locale === 'string')
                .map(([path, v]) => {
                    const item = { path, locale: v.locale };
                    if (v.contentHash) item.contentHash = v.contentHash;
                    return item;
                })
                .sort((a, b) => a.path.localeCompare(b.path));
            const contractSourceId = sid === PROJECT_CAPTURE_GALLERY_SOURCE_ID
                ? PROJECT_CAPTURE_GALLERY_SOURCE_ULID : sid;
            docs[`Gallery/labels/${contractSourceId}.json`] = { sourceId: contractSourceId, items };
        }
    }

    return { docs, binaries, contractMap: map };
}

function appTextSettings(text, omitKeys) {
    const copy = clone(text) || {};
    for (const k of omitKeys) delete copy[k];
    return copy;
}

function appElementSettings(el) {
    const copy = clone(el) || {};
    delete copy.image; // runtime-only
    return copy;
}

// ------------------------------------------------------------------
// deserializePackage(project, binaries)

function deepMerge(base, patch) {
    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const out = isObj(base) ? { ...base } : {};
    for (const [k, v] of Object.entries(patch || {})) {
        out[k] = isObj(v) && isObj(base ? base[k] : null) ? deepMerge(base[k], v) : clone(v);
    }
    return out;
}

function deserializePackage(project, binaries) {
    const engine = deerWorksEngine();
    if (!project.manifest) throw new Error('package has no manifest');
    const manifest = project.manifest.doc;
    const mx = docExt(manifest);

    const index = {
        design: new Map(), capture: new Map(), asset: new Map(), strings: new Map(), set: []
    };
    for (const d of project.designs) index.design.set(d.doc.id, d);
    for (const c of project.captures) index.capture.set(c.doc.id, c);
    for (const a of project.assets) index.asset.set(a.doc.id, a);
    for (const s of project.strings) index.strings.set(s.doc.locale, s.doc);
    for (const s of project.sets) index.set.push(s.doc);
    index.set.sort((a, b) => (a.deviceClass + a.locale).localeCompare(b.deviceClass + b.locale));

    // bytes lookup: rel path -> Uint8Array (keys are project-relative)
    const bytesAt = (relPath) => binaries[relPath] || binaries['/' + relPath] || null;
    const stringsForLocale = (lang) => index.strings.get(lang) || null;

    const captureDataURL = (captureDoc) => {
        const dir = captureDirOf(project, captureDoc.id);
        if (!dir) return null;
        const rel = `${dir}/${captureDoc.image.path}`;
        const bytes = bytesAt(rel);
        if (!bytes) return null;
        const ext = (captureDoc.image.path.split('.').pop() || 'png').toLowerCase();
        return bytesToDataURL(bytes, EXT_MIME[ext] || 'image/png');
    };

    function captureDirOf(_project, captureId) {
        for (const c of project.captures) {
            if (c.doc.id === captureId) {
                const i = c.file.lastIndexOf('/');
                return i === -1 ? '.' : c.file.slice(0, i);
            }
        }
        return null;
    }

    const defaults = (mx.defaults || {});
    const baseText = defaults.text || {};
    const baseScreenshot = defaults.screenshot || {};
    const baseBackground = defaults.background || { type: 'gradient', gradient: { angle: 135, stops: [] }, solid: '#1a1a2e' };

    const record = {
        id: mx.legacyId || `project_${Date.now()}`,
        formatVersion: 4,
        deviceGroups: {},
        activeDevice: null,
        selectedIndex: typeof mx.selectedIndex === 'number' ? mx.selectedIndex : 0,
        outputDevice: mx.outputDevice || (index.set[0] ? index.set[0].deviceClass : 'iphone-di-large'),
        customWidth: mx.customWidth || 1290,
        customHeight: mx.customHeight || 2796,
        appMetadata: mx.appMetadata || {},
        ascBinding: mx.ascBinding || null,
        currentLanguage: mx.currentLanguage || (index.set[0] ? index.set[0].locale : 'en-US'),
        defaultLocale: manifest.defaultLocale || 'en-US',
        projectLanguages: Object.keys(index.strings).sort(),
        captures: [],
        defaults: clone(defaults) || {},
        name: mx.name || 'Project'
    };
    if (!record.defaults.background) record.defaults.background = clone(baseBackground);
    if (!record.defaults.text) record.defaults.text = clone(baseText);
    if (!record.defaults.screenshot) record.defaults.screenshot = clone(baseScreenshot);

    const map = newMap();
    map.projectId = manifest.projectId;
    map.createdAt = manifest.createdAt;

    // Shots are keyed by design: locale Sets merge into ONE device-group
    // screenshot whose localizedImages/texts accumulate per language.
    const shotByDesignId = new Map(); // designId -> { shot, dev, order }

    // Record a bound capture in the contract map + return its dataURL and
    // per-language display name.
    const boundCapture = (item, lang) => {
        const captureRef = item.slotBindings && item.slotBindings.main_screen;
        const captureEntry = captureRef ? index.capture.get(captureRef) : null;
        if (!captureEntry) return null;
        const cdoc = captureEntry.doc;
        const cext = docExt(cdoc);
        if (cext.key) {
            map.captureIds[cext.key] = cdoc.id;
            map.captureHashes[cext.key] = cext.contentSha || cdoc.image.sha256;
            map.captureCapturedAt[cext.key] = cdoc.source.capturedAt;
        }
        return { dataURL: captureDataURL(cdoc), name: cext.name || null };
    };

    // Restore every frameless Capture slot. The Design's capture elements and
    // SetItem.slotBindings remain the semantic source; the placement settings
    // (exact scale/position/radius) are app-specific and live in extensions.
    const addFramelessDevices = (shot, design, item, lang) => {
        const dext = docExt(design);
        const placements = dext.framelessPlacements;
        if (!Array.isArray(placements) || !placements.length) return false;
        if (!Array.isArray(shot.devices)) shot.devices = [];
        for (let i = 0; i < placements.length; i++) {
            const saved = placements[i];
            if (!shot.devices[i]) {
                shot.devices[i] = {
                    id: saved.placementId || `restored_${design.id}_${i}`,
                    deviceClass: saved.deviceClass || 'none',
                    renderMode: saved.renderMode || 'plain',
                    autoResolved: false,
                    captures: {},
                    screenshot: deepMerge(baseScreenshot, saved.screenshot || {}),
                    popouts: clone(saved.popouts) || []
                };
            }
            shot.devices[i].fullscreen = saved.fullscreen === true;
            const captureId = item.slotBindings && item.slotBindings[saved.slotId];
            if (!captureId) continue;
            const captureEntry = index.capture.get(captureId);
            if (!captureEntry) continue;
            const cdoc = captureEntry.doc;
            const cext = docExt(cdoc);
            const dataURL = captureDataURL(cdoc);
            if (!dataURL) continue;
            shot.devices[i].captures[lang] = captureId;
            if (cext.key) {
                map.captureIds[cext.key] = cdoc.id;
                map.captureHashes[cext.key] = cext.contentSha || cdoc.image.sha256;
                map.captureCapturedAt[cext.key] = cdoc.source.capturedAt;
            }
            if (!record.captures.some(c => c.id === captureId)) {
                const dir = captureDirOf(project, cdoc.id);
                const bytes = dir ? bytesAt(`${dir}/${cdoc.image.path}`) : null;
                const dims = bytes ? (engine.readImageDimensions(bytes) || {}) : {};
                record.captures.push({
                    id: captureId,
                    lang,
                    src: dataURL,
                    name: cext.name || design.name,
                    width: dims.width || 0,
                    height: dims.height || 0
                });
            }
            if (i === 0) {
                shot.localizedImages[lang] = {
                    src: dataURL,
                    name: cext.name || design.name
                };
            }
        }
        if (shot.devices[0]) {
            shot.screenshot = shot.devices[0].screenshot;
            shot.popouts = shot.devices[0].popouts;
        }
        return true;
    };

    for (const set of index.set) {
        const dev = set.deviceClass;
        const lang = set.locale;
        if (!record.projectLanguages.includes(lang)) record.projectLanguages.push(lang);
        const group = record.deviceGroups[dev] || (record.deviceGroups[dev] = { screenshots: [] });
        const setExt = docExt(set);
        if (setExt && setExt.key) {
            map.setIds[setExt.key] = set.id;
        }
        if (set.stringsRef) {
            for (const s of project.strings) {
                if (s.doc.id === set.stringsRef) map.stringsIds[s.doc.locale] = s.doc.id;
            }
        }

        const sortedItems = [...set.items].sort((a, b) => a.order - b.order);
        for (const item of sortedItems) {
            const itemExt = docExt(item);
            if (itemExt && itemExt.key) {
                map.itemIds[itemExt.key] = item.id;
            }
            const entry = index.design.get(item.designRef);
            if (!entry) continue;
            const design = entry.doc;
            const dext = docExt(design);
            if (dext.key) map.designIds[dext.key] = design.id;

            let existing = shotByDesignId.get(design.id);
            if (existing && existing.dev === dev) {
                // Merge this locale into the existing shot.
                const shot = existing.shot;
                addFramelessDevices(shot, design, item, lang);
                const captured = boundCapture(item, lang);
                if (captured && captured.dataURL) {
                    shot.localizedImages[lang] = { src: captured.dataURL, name: captured.name || design.name };
                }
                mergeLocaleIntoShot(shot, design, lang, stringsForLocale(lang));
                continue;
            }
            const shot = {
                name: design.name,
                deviceType: dev,
                localizedImages: {},
                background: dext.background
                    ? clone(dext.background)
                    : deriveBackground(design.background),
                screenshot: deepMerge(baseScreenshot, dext.screenshot || {}),
                text: deepMerge(baseText, {}),
                elements: [],
                popouts: clone(dext.popouts) || [],
                overrides: dext.overrides ? clone(dext.overrides) : undefined
            };
            addFramelessDevices(shot, design, item, lang);

            // The capture bound into the design's main slot.
            const captured = boundCapture(item, lang);
            if (captured && captured.dataURL) {
                shot.localizedImages[lang] = { src: captured.dataURL, name: captured.name || design.name };
            }

            // Design elements back into app text/element objects.
            const langStrings = index.strings.get(lang);
            const stringsOf = (key) => (langStrings && langStrings.strings[key]) || '';

            const textPatch = {};
            let headlines = null, subheadlines = null;
            for (const el of design.elements) {
                const elExt = docExt(el);
                if (el.type === 'text' && elExt.field === 'headline') {
                    headlines = headlines || {};
                    headlines[lang] = stringsOf(el.content.key);
                    if (elExt.text) shot.text = deepMerge(shot.text, elExt.text);
                } else if (el.type === 'text' && elExt.field === 'subheadline') {
                    subheadlines = subheadlines || {};
                    subheadlines[lang] = stringsOf(el.content.key);
                } else if (el.type === 'text' && elExt.field === 'element') {
                    const appEl = deepMerge(baseElementDefaults(), elExt.element || {});
                    appEl.type = 'text';
                    appEl.texts = appEl.texts || {};
                    appEl.texts[lang] = stringsOf(el.content ? el.content.key : '');
                    shot.elements.push(appEl);
                } else if (el.type === 'image' && elExt.field === 'element') {
                    const appEl = deepMerge(baseElementDefaults(), elExt.element || {});
                    appEl.type = 'graphic';
                    if (!appEl.src && el.assetRef) {
                        const asset = index.asset.get(el.assetRef);
                        if (asset) {
                            const aext = docExt(asset.doc);
                            if (aext.key) map.assetIds[aext.key] = asset.doc.id;
                            const dir = assetDirOf(project, asset.doc.id);
                            if (dir) {
                                const bytes = bytesAt(`${dir}/${asset.doc.image.path}`);
                                if (bytes) {
                                    const ext2 = (asset.doc.image.path.split('.').pop() || 'png').toLowerCase();
                                    appEl.src = bytesToDataURL(bytes, EXT_MIME[ext2] || 'image/png');
                                }
                            }
                        }
                    }
                    shot.elements.push(appEl);
                }
            }
            if (headlines) textPatch.headlines = headlines;
            if (subheadlines) textPatch.subheadlines = subheadlines;
            if (headlines && !shot.text.headlineLanguages.includes(lang)) shot.text.headlineLanguages.push(lang);
            if (subheadlines && !shot.text.subheadlineLanguages.includes(lang)) shot.text.subheadlineLanguages.push(lang);
            shot.text = deepMerge(shot.text, textPatch);

            shot.__order = item.order;
            group.screenshots.push(shot);
            shotByDesignId.set(design.id, { shot, dev, order: item.order });
        }
    }

    // Keep the original screenshot order per device group.
    for (const group of Object.values(record.deviceGroups)) {
        group.screenshots.sort((a, b) => (a.__order || 0) - (b.__order || 0));
        for (const shot of group.screenshots) delete shot.__order;
    }

    // Restore canvas orientations. An active canvas with no screenshots has
    // no ScreenshotSet in the package, so recreate its empty group here.
    const orientations = mx.canvasOrientations || {};
    // Per-screenshot orientations (keyed dev/index)
    const shotOri = mx.shotOrientations || {};
    for (const [dev, group] of Object.entries(record.deviceGroups || {})) {
        (group.screenshots || []).forEach((shot, i) => {
            const ori = shotOri[`${dev}/${i}`];
            if (ori === 'portrait' || ori === 'landscape') shot.orientation = ori;
        });
    }
    for (const [dev, ori] of Object.entries(orientations)) {
        if (ori !== 'portrait' && ori !== 'landscape') continue;
        if (record.deviceGroups[dev]) {
            record.deviceGroups[dev].orientation = ori;
        } else if (dev === record.outputDevice) {
            record.deviceGroups[dev] = { screenshots: [], orientation: ori };
        }
    }

    // Restore per-shot / per-group Duo folded state.
    const shotDuoFold = mx.shotDuoFolded || {};
    for (const [dev, group] of Object.entries(record.deviceGroups || {})) {
        (group.screenshots || []).forEach((shot, i) => {
            const v = shotDuoFold[`${dev}/${i}`];
            if (typeof v === 'boolean') shot.duoFolded = v;
        });
    }
    const groupDuoFold = mx.groupDuoFolded || {};
    for (const [dev, v] of Object.entries(groupDuoFold)) {
        if (typeof v === 'boolean' && record.deviceGroups[dev]) record.deviceGroups[dev].duoFolded = v;
    }

    // Gallery sources/labels (v2.1) — optional for old packages.
    record.gallerySources = project.gallerySources
        ? (project.gallerySources.doc.sources || []).map(s => { const out = { id: s.id, name: s.name, recursive: !!s.recursive }; if (Array.isArray(s.skipDirs) && s.skipDirs.length) out.skipDirs = s.skipDirs.slice(); const sf = cleanGallerySizeFilter(s.sizeFilter); if (sf) out.sizeFilter = sf; return out; })
        : [];
    const labelMap = {};
    for (const entry of (project.galleryLabels || [])) {
        const srcId = entry.doc.sourceId === PROJECT_CAPTURE_GALLERY_SOURCE_ULID
            ? PROJECT_CAPTURE_GALLERY_SOURCE_ID : entry.doc.sourceId;
        if (!labelMap[srcId]) labelMap[srcId] = {};
        for (const item of (entry.doc.items || [])) {
            labelMap[srcId][item.path] = item.contentHash
                ? { locale: item.locale, contentHash: item.contentHash }
                : { locale: item.locale };
        }
    }
    record.galleryLabels = labelMap;
    record.defaultLocale = manifest.defaultLocale || record.defaultLocale || 'en-US';

    return { record, contractMap: map };
}

// Merge one locale's SetItem into an existing shot (second+ languages).
function mergeLocaleIntoShot(shot, design, lang, langStrings) {
    const dext = docExt(design);
    const stringsOf = (key) => (langStrings && langStrings.strings[key]) || '';

    for (const el of design.elements) {
        const elExt = (el.extensions && el.extensions.deerworks) || {};
        if (el.type === 'text' && elExt.field === 'headline') {
            shot.text.headlines = shot.text.headlines || {};
            shot.text.headlines[lang] = stringsOf(el.content.key);
            if (elExt.text) shot.text = deepMerge(shot.text, elExt.text);
        } else if (el.type === 'text' && elExt.field === 'subheadline') {
            shot.text.subheadlines = shot.text.subheadlines || {};
            shot.text.subheadlines[lang] = stringsOf(el.content.key);
        } else if (el.type === 'text' && elExt.field === 'element') {
            const appEl = shot.elements.find(e => e.id === (elExt.element && elExt.element.id));
            if (appEl) {
                appEl.texts = appEl.texts || {};
                appEl.texts[lang] = stringsOf(el.content.key);
            }
        }
    }
    if (shot.text.headlineLanguages && !shot.text.headlineLanguages.includes(lang)) {
        shot.text.headlineLanguages.push(lang);
    }
    if (shot.text.subheadlineLanguages && !shot.text.subheadlineLanguages.includes(lang)) {
        shot.text.subheadlineLanguages.push(lang);
    }
}

function baseElementDefaults() {
    return {
        id: null,
        type: 'text',
        x: 50, y: 50,
        width: 20,
        rotation: 0,
        opacity: 100,
        layer: 'above-text',
        name: 'Element',
        font: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
        fontSize: 60,
        fontWeight: '600',
        fontColor: '#ffffff',
        textAlign: 'center',
        lineHeight: 1.05,
        italic: false,
        frame: 'none',
        frameColor: '#ffffff',
        frameScale: 100
    };
}

function assetDirOf(project, assetId) {
    for (const a of project.assets) {
        if (a.doc.id === assetId) {
            const i = a.file.lastIndexOf('/');
            return i === -1 ? '.' : a.file.slice(0, i);
        }
    }
    return null;
}

function deriveBackground(contractBackground) {
    const bg = clone(baseSafeBackground());
    if (contractBackground && contractBackground.source === 'own' && contractBackground.color) {
        bg.type = 'solid';
        bg.solid = contractBackground.color;
    }
    return bg;
}

function baseSafeBackground() {
    return {
        type: 'solid',
        solid: '#1a1a2e',
        gradient: { angle: 135, stops: [] },
        image: null,
        imageFit: 'cover',
        imageBlur: 0,
        overlayColor: '#000000',
        overlayOpacity: 0,
        noise: false,
        noiseIntensity: 10
    };
}

global.ContractMapping = {
    serializeProject,
    deserializePackage,
    dataURLToBytes,
    bytesToDataURL,
    bytesToBase64,
    slug,
    languagesOf
};

})(typeof window !== 'undefined' ? window : globalThis);
