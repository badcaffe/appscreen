// State management
const state = {
    appMetadata: {
        // Application identity (not localized).
        appInfo: { bundleId: '', sku: '', category: '' },
        // Localized App Store listing fields, keyed by locale.
        storeListings: {},
        // Current release, separate from Store Listing: version is global,
        // release notes are localized.
        release: { version: '1.0.0', whatsNew: {} },
        // Legacy flat mirrors kept in sync for older files/exports.
        name: '', subtitle: '', description: '', whatsNew: '',
        keywords: '', appVersion: '1.0.0'
    },
    // App Store Connect app bound to this project (one-to-one, saved in
    // the .deer package): { appId, bundleId, sku, name } | null
    ascBinding: null,
    // Per-device-group screenshot sets. state.screenshots always refs the
    // active group's array, so the rest of the codebase stays untouched.
    deviceGroups: { 'iphone-di-large': { screenshots: [], orientation: 'portrait' } },
    screenshots: [],
    // Capture pool: images currently referenced by device placements.
    // Entries { id, lang, src, name, image, width, height } — package
    // persistence happens through the save pipeline (an entry with no
    // referencing placement is dropped from the next save).
    captures: [],
    selectedIndex: 0,
    transferTarget: null, // Index of screenshot waiting to receive style transfer
    outputDevice: 'iphone-di-large',
    currentLanguage: 'en-US', // Global current language for all text
    defaultLocale: 'en-US', // Baseline locale (manifest.defaultLocale), independent of currentLanguage
    projectLanguages: ['en-US'], // Languages available in this project
    gallerySources: [], // [{ id, name, recursive }] — mirrors Gallery/sources.json
    galleryLabels: {}, // { sourceId: { relPath: { locale, contentHash? } } } — mirrors Gallery/labels/*.json
    customWidth: 1290,
    customHeight: 2796,
    // Default settings applied to new screenshots
    defaults: {
        background: {
            type: 'gradient',
            gradient: {
                angle: 135,
                stops: [
                    { color: '#A6B5DB', position: 0 },
                    { color: '#7C899B', position: 100 }
                ]
            },
            solid: '#1a1a2e',
            image: null,
            imageFit: 'cover',
            imageBlur: 0,
            overlayColor: '#000000',
            overlayOpacity: 0,
            noise: false,
            noiseIntensity: 10
        },
        screenshot: {
            scale: 80,
            y: 5,
            x: 0,
            rotation: 0,
            perspective: 0,
            cornerRadius: 32,
            use3D: false,
            device3D: 'iphone',
            rotation3D: { x: 0, y: 0, z: 0 },
            shadow: {
                enabled: true,
                color: '#000000',
                blur: 40,
                opacity: 30,
                x: 0,
                y: 20
            },
            frame: {
                enabled: false,
                color: '#1d1d1f',
                width: 12,
                opacity: 100
            }
        },
        text: {
            headlineEnabled: true,
            headlines: { 'en-US': '' },
            headlineLanguages: ['en-US'],
            currentHeadlineLang: 'en-US',
            headlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
            headlineSize: 100,
            headlineWeight: '600',
            headlineItalic: false,
            headlineUnderline: false,
            headlineStrikethrough: false,
            headlineColor: '#ffffff',
            headlineRotation: 0,
            perLanguageLayout: false,
            languageSettings: {
                'en-US': {
                    headlineSize: 100,
                    subheadlineSize: 50,
                    position: 'top',
                    offsetY: 12,
                    lineHeight: 110,
                    headlineRotation: 0,
                    subheadlineRotation: 0
                }
            },
            currentLayoutLang: 'en-US',
            position: 'top',
            offsetY: 12,
            lineHeight: 110,
            subheadlineEnabled: false,
            subheadlines: { 'en-US': '' },
            subheadlineLanguages: ['en-US'],
            currentSubheadlineLang: 'en-US',
            subheadlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
            subheadlineSize: 50,
            subheadlineWeight: '400',
            subheadlineItalic: false,
            subheadlineUnderline: false,
            subheadlineStrikethrough: false,
            subheadlineRotation: 0,
            subheadlineColor: '#ffffff',
            subheadlineOpacity: 70
        },
        elements: [],
        popouts: []
    }
};

const baseTextDefaults = JSON.parse(JSON.stringify(state.defaults.text));
// getText() runs on every hover hit-test (via getTextBlockRects), often many
// times per mouse move. Remember which objects have already been normalized
// so the fast path can return the same object instead of deep-cloning all
// text settings with JSON on every read. New/imported/cloned objects still
// go through the full normalization once.
const _normalizedTextSettings = new WeakSet();

// Runtime-only state (not persisted)
let selectedElementId = null;
let selectedPopoutId = null;
let draggingElement = null;
// Screenshot-level text-block body drag state ('headline' | 'sub') —
// top level so drawSnapGuides can render centre guides while it runs
let draggingTextBlock = null;
// Canvas selection for the device and the screenshot-level text blocks
// ('headline' | 'subheadline'); mutually exclusive with the ids above.
// selectedPlacementId identifies WHICH device placement is focused —
// it drives the inspector, drag/resize and per-device guides.
let selectedDevice = false;
let selectedPlacementId = null;
let selectedTextBlock = null;

// Preload laurel SVG images for element frames
const laurelImages = {};
['laurel-simple-left', 'laurel-detailed-left'].forEach(name => {
    const img = new Image();
    img.src = `img/${name}.svg`;
    laurelImages[name] = img;
});

// Helper functions to get/set current screenshot settings
function getCurrentScreenshot() {
    if (state.screenshots.length === 0) return null;
    return state.screenshots[state.selectedIndex];
}

function getBackground() {
    const screenshot = getCurrentScreenshot();
    return screenshot ? screenshot.background : state.defaults.background;
}

function getScreenshotSettings() {
    const placement = getActivePlacement();
    return placement ? placement.screenshot : state.defaults.screenshot;
}

// ===== Capture pool + device placements (v5 structure) ==============
// A Screenshot is a composition: background/text/elements on the canvas
// plus 1..N device placements, each showing per-language captures from
// the pool. localizedImages remains as a live mirror of devices[0]'s
// slots so the language utils and the contract serializer keep working.

let _captureSeq = 0;

function newCaptureId() {
    return 'cap_' + Date.now().toString(36) + '_' + (++_captureSeq);
}

function newPlacementId() {
    return 'dev_' + Date.now().toString(36) + '_' + (++_captureSeq);
}

function getCaptureById(id) {
    return state.captures.find(c => c.id === id) || null;
}

// Returns the existing pool entry for identical bytes (dedupe by dataURL),
// creating one when absent. `img` is the decoded Image (may be null).
function ensureCapture(lang, src, name, img, meta) {
    if (!src) return null;
    let cap = state.captures.find(c => c.src === src);
    if (!cap) {
        cap = {
            id: newCaptureId(),
            lang: lang || 'en-US',
            src,
            name: name || '',
            image: img || null,
            width: img?.width || 0,
            height: img?.height || 0,
            mtimeMs: meta?.modifiedMs ?? null
        };
        state.captures.push(cap);
    }
    return cap;
}

// Number of placement language slots referencing the capture, across
// every screenshot in every group
function captureRefCount(id) {
    let n = 0;
    Object.values(state.deviceGroups).forEach(group =>
        (group.screenshots || []).forEach(shot =>
            (shot.devices || []).forEach(placement =>
                Object.values(placement.captures || {}).forEach(cid => {
                    if (cid === id) n++;
                }))));
    return n;
}

// Drop the pool entry once nothing references it anymore. Called after a
// slot reassignment/removal; the entry disappears from the next save.
function releaseCapture(id) {
    if (!id) return;
    if (captureRefCount(id) === 0) {
        const i = state.captures.findIndex(c => c.id === id);
        if (i !== -1) state.captures.splice(i, 1);
    }
}

function createPlacement(deviceClass) {
    const placement = {
        id: newPlacementId(),
        deviceClass,
        captures: {}, // lang -> captureId
        screenshot: JSON.parse(JSON.stringify(state.defaults.screenshot)),
        popouts: []
    };
    // Render mode: every placement renders as its 2D frame (Surface) by
    // default; the Mockup card's type chip switches it to the 3D Model
    // on demand. ('none' is frameless — flat capture, never a device.)
    placement.renderMode = 'surface';
    placement.screenshot.use3D = false;
    return placement;
}

function getActivePlacement(shot) {
    shot = shot || getCurrentScreenshot();
    const devices = shot?.devices || [];
    if (selectedPlacementId !== null) {
        const focused = devices.find(d => d.id === selectedPlacementId);
        if (focused) return focused;
    }
    return devices[0] || null;
}

// Assign a capture to a placement's language slot, updating the
// localizedImages mirror and releasing the replaced reference. An
// 'Automatic' placement resolves its device model from the capture's
// pixel size at this moment.
function assignPlacementCapture(shot, placement, lang, captureId, src, name, img) {
    // Automatic placements re-resolve on EVERY capture drop — the model
    // always matches the capture actually being shown. The flag clears
    // when the user explicitly picks a type from the "..." menu.
    if (placement.deviceClass === 'auto' || placement.autoResolved) {
        const w = img?.width || 0;
        const h = img?.height || 0;
        if (w && h) {
            const matched = matchDeviceClassForCapture(w, h);
            // No exact device size → stay Automatic (no frame guessed).
            placement.deviceClass = matched || 'auto';
            placement.autoResolved = true;
        }
    }
    const prevId = placement.captures[lang];
    placement.captures[lang] = captureId;
    if (!shot.localizedImages) shot.localizedImages = {};
    shot.localizedImages[lang] = { image: img || getCaptureById(captureId)?.image || null, src, name };
    if (prevId && prevId !== captureId) releaseCapture(prevId);
    // The mockup card shows the capture name/preview — refresh it so the
    // card tracks the canvas immediately (not on the next full sync).
    renderDevicePlacementList();
    scheduleMockupPreviews();
}

function getText() {
    const screenshot = getCurrentScreenshot();
    if (screenshot) {
        screenshot.text = normalizeTextSettings(screenshot.text);
        return screenshot.text;
    }
    state.defaults.text = normalizeTextSettings(state.defaults.text);
    return state.defaults.text;
}

function getTextLayoutLanguage(text) {
    if (text.currentLayoutLang) return text.currentLayoutLang;
    if (text.headlineEnabled !== false) return text.currentHeadlineLang || 'en-US';
    if (text.subheadlineEnabled) return text.currentSubheadlineLang || 'en-US';
    return text.currentHeadlineLang || text.currentSubheadlineLang || 'en-US';
}

function getTextLanguageSettings(text, lang) {
    if (!text.languageSettings) text.languageSettings = {};
    if (!text.languageSettings[lang]) {
        const sourceLang = text.currentLayoutLang || text.currentHeadlineLang || text.currentSubheadlineLang || 'en-US';
        const sourceSettings = text.languageSettings[sourceLang];
        text.languageSettings[lang] = {
            headlineSize: sourceSettings ? sourceSettings.headlineSize : (text.headlineSize || 100),
            subheadlineSize: sourceSettings ? sourceSettings.subheadlineSize : (text.subheadlineSize || 50),
            position: sourceSettings ? sourceSettings.position : (text.position || 'top'),
            offsetY: sourceSettings ? sourceSettings.offsetY : (typeof text.offsetY === 'number' ? text.offsetY : 12),
            lineHeight: sourceSettings ? sourceSettings.lineHeight : (text.lineHeight || 110),
            headlineRotation: sourceSettings ? (sourceSettings.headlineRotation || 0) : (text.headlineRotation || 0),
            subheadlineRotation: sourceSettings ? (sourceSettings.subheadlineRotation || 0) : (text.subheadlineRotation || 0),
            // Explicit per-block positions ride along when the source
            // language has them (JSON.stringify drops the undefined keys,
            // so legacy layouts never persist them)
            headlineX: sourceSettings && typeof sourceSettings.headlineX === 'number' ? sourceSettings.headlineX : undefined,
            headlineY: sourceSettings && typeof sourceSettings.headlineY === 'number' ? sourceSettings.headlineY : undefined,
            subheadlineX: sourceSettings && typeof sourceSettings.subheadlineX === 'number' ? sourceSettings.subheadlineX : undefined,
            subheadlineY: sourceSettings && typeof sourceSettings.subheadlineY === 'number' ? sourceSettings.subheadlineY : undefined
        };
    }
    // Backfill rotation for language layouts saved before canvas rotation
    // existed. Keep it in the layout entry so per-language layouts can
    // rotate independently.
    const settings = text.languageSettings[lang];
    if (typeof settings.headlineRotation !== 'number') {
        settings.headlineRotation = text.headlineRotation || 0;
    }
    if (typeof settings.subheadlineRotation !== 'number') {
        settings.subheadlineRotation = text.subheadlineRotation || 0;
    }
    return settings;
}

function getEffectiveLayout(text, lang) {
    if (!text.perLanguageLayout) {
        return {
            headlineSize: text.headlineSize || 100,
            subheadlineSize: text.subheadlineSize || 50,
            position: text.position || 'top',
            offsetY: typeof text.offsetY === 'number' ? text.offsetY : 12,
            lineHeight: text.lineHeight || 110,
            headlineRotation: text.headlineRotation || 0,
            subheadlineRotation: text.subheadlineRotation || 0,
            // Explicit per-block positions: optional — absent means the
            // block still uses the legacy shared anchor (offsetY/position)
            headlineX: typeof text.headlineX === 'number' ? text.headlineX : undefined,
            headlineY: typeof text.headlineY === 'number' ? text.headlineY : undefined,
            subheadlineX: typeof text.subheadlineX === 'number' ? text.subheadlineX : undefined,
            subheadlineY: typeof text.subheadlineY === 'number' ? text.subheadlineY : undefined
        };
    }
    return getTextLanguageSettings(text, lang);
}

function normalizeTextSettings(text) {
    if (text && typeof text === 'object' && _normalizedTextSettings.has(text)) return text;
    const merged = JSON.parse(JSON.stringify(baseTextDefaults));
    if (text) {
        Object.assign(merged, text);
        if (text.languageSettings) {
            merged.languageSettings = JSON.parse(JSON.stringify(text.languageSettings));
        }
    }

    merged.headlines = merged.headlines || { 'en-US': '' };
    merged.headlineLanguages = merged.headlineLanguages || ['en-US'];
    merged.currentHeadlineLang = merged.currentHeadlineLang || merged.headlineLanguages[0] || 'en-US';
    merged.currentLayoutLang = merged.currentLayoutLang || merged.currentHeadlineLang || 'en-US';

    merged.subheadlines = merged.subheadlines || { 'en-US': '' };
    merged.subheadlineLanguages = merged.subheadlineLanguages || ['en-US'];
    merged.currentSubheadlineLang = merged.currentSubheadlineLang || merged.subheadlineLanguages[0] || 'en-US';

    if (!merged.languageSettings) merged.languageSettings = {};
    const languages = new Set([...merged.headlineLanguages, ...merged.subheadlineLanguages]);
    if (languages.size === 0) languages.add('en-US');
    languages.forEach((lang) => {
        getTextLanguageSettings(merged, lang);
    });

    _normalizedTextSettings.add(merged);
    return merged;
}

function getElements() {
    const screenshot = getCurrentScreenshot();
    return screenshot ? (screenshot.elements || []) : [];
}

function getSelectedElement() {
    if (!selectedElementId) return null;
    return getElements().find(el => el.id === selectedElementId) || null;
}

function getElementText(el) {
    if (el.texts) {
        return el.texts[state.currentLanguage]
            || el.texts['en-US']
            || Object.values(el.texts).find(v => v)
            || el.text || '';
    }
    return el.text || '';
}

function setElementProperty(id, key, value) {
    const elements = getElements();
    const el = elements.find(e => e.id === id);
    if (el) {
        el[key] = value;
        updateCanvas();
        updateElementsList();
    }
}

// ===== Device placement list (multi-device, drag to reorder) ========
// Array order = paint order: dragging a row up moves that device to the
// back, dragging it down brings it to the front.

function focusedPlacementIndex() {
    const shot = getCurrentScreenshot();
    const devices = shot?.devices || [];
    const idx = devices.findIndex(d => d.id === selectedPlacementId);
    return idx === -1 ? 0 : idx;
}

function placementTypeLabel(placement) {
    if (placement.deviceClass === 'none') return t('Frameless');
    if (placement.deviceClass === 'auto') return t('Automatic');
    return PLACEABLE_LABELS[placement.deviceClass] ||
        DEVICE_NAMES[placement.deviceClass] || placement.deviceClass;
}

// ===== Surface-mode 2D device frames ================================
// Each device class maps to a 2D PNG shell (devices/2d) plus a 3D GLB
// (devices/3d). devices/2d/manifest.json records each frame's pixel size
// and its transparent screen aperture, which the capture is aligned into.
const DEVICE_ASSETS = {
    'iphone-di-large': { surface2d: 'devices/2d/iphone-18-pro-max.png', model3d: 'devices/3d/iphone-18-pro-max.glb' },
    'iphone-di-medium': { surface2d: 'devices/2d/iphone-17-pro.png', model3d: 'devices/3d/iphone-17-pro.glb' },
    'iphone-fid-large': { surface2d: 'devices/2d/iphone-14.png', model3d: 'devices/3d/iphone-14.glb' },
    'iphone-fid-medium': { surface2d: 'devices/2d/iphone-12-pro.png', model3d: 'devices/3d/iphone-12-pro.glb' },
    'iphone-duo': { surface2d: 'devices/2d/iphone-duo-closed.png', model3d: 'devices/3d/iphone-duo-closed.glb' },
    'ipad-13': { surface2d: 'devices/2d/ipad-pro-13inch.png', model3d: 'devices/3d/ipad-pro-13inch.glb' },
    'ipad-12.9': { surface2d: 'devices/2d/ipad-pro-13inch.png', model3d: 'devices/3d/ipad-pro-13inch.glb' },
    'ipad-11': { surface2d: 'devices/2d/ipad-pro-11inch.png', model3d: 'devices/3d/ipad-pro-11inch.glb' },
    'mac': { surface2d: 'devices/2d/macbook-pro-16-2021.png', model3d: 'devices/3d/macbook-pro-16-2021.glb' },
    'macos-2560x1600': { surface2d: 'devices/2d/macbook-pro-16-2021.png', model3d: 'devices/3d/macbook-pro-16-2021.glb' },
    'macos-2880x1800': { surface2d: 'devices/2d/macbook-pro-16-2021.png', model3d: 'devices/3d/macbook-pro-16-2021.glb' },
    'macos-1440x900': { surface2d: 'devices/2d/macbook-pro-16-2021.png', model3d: 'devices/3d/macbook-pro-16-2021.glb' },
    'macos-1280x800': { surface2d: 'devices/2d/macbook-pro-16-2021.png', model3d: 'devices/3d/macbook-pro-16-2021.glb' }
};

let deviceFrameMetaByPath = null; // frame png path -> manifest entry

async function loadDeviceFrameManifest() {
    try {
        const res = await fetch('devices/2d/manifest.json');
        const json = await res.json();
        const byPath = {};
        (json.frames || []).forEach(f => {
            if (!f.frame) return;
            // key by FILE NAME: the actual PNGs live in devices/2d/, while
            // the manifest references devices/<name>.png
            byPath[f.frame.split('/').pop()] = f;
        });
        deviceFrameMetaByPath = byPath;
        if (typeof updateCanvas === 'function') updateCanvas({ skipStateSave: true });
    } catch (e) {
        console.warn('device frame manifest unavailable:', e);
    }
}
loadDeviceFrameManifest();

const deviceFrameImgCache = new Map(); // path -> Image

function deviceFrameMetaFor(path) {
    if (!deviceFrameMetaByPath || !path) return null;
    const base = path.split('/').pop();
    return deviceFrameMetaByPath[base] || null;
}

function getDeviceFrameImg(path) {
    let img = deviceFrameImgCache.get(path);
    if (!img) {
        img = new Image();
        img.onload = () => {
            if (typeof updateCanvas === 'function') updateCanvas({ skipStateSave: true });
            scheduleThumbnailRefresh(false);
        };
        img.src = path;
        deviceFrameImgCache.set(path, img);
    }
    return img;
}

// ===== Surface-mode frame overlay ===================================
// Surface-mode placements draw the capture flat and overlay the 2D PNG
// device frame (devices/2d). The frame's transparent screen aperture
// (manifest screenOpening) defines where the capture shows through, so
// the frame is aligned from the capture rect via the aperture's offsets
// and scales — and it rotates together with the capture.

// Pick the Surface frame asset for a placement (Duo: folded capture →
// closed frame, open capture → open frame; other classes map directly)
function placementSurfaceFrameAsset(shot, placement) {
    const key = placement.deviceClass;
    const base = DEVICE_ASSETS[key];
    if (!base || !base.surface2d) return null;
    if (key === 'iphone-duo') {
        const cap = getPlacementCaptureImage(shot, placement);
        const w = cap?.width || cap?.image?.width || 0;
        const h = cap?.height || cap?.image?.height || 0;
        // folded captures are portrait-narrow (1398 x 2034); open captures
        // are wide (2853 x 2007)
        const frame = (w > h)
            ? 'devices/2d/iphone-duo-open.png'
            : 'devices/2d/iphone-duo-closed.png';
        return { ...base, surface2d: frame };
    }
    return base;
}

// Surface render mode: the 2D frame PNG (shell) keeps its own aspect and
// scale; the capture is STRETCHED into the shell's transparent screen
// aperture. Shell and capture rotate together with settings.rotation.
function drawPlacementSurface(context, dims, shot, placement, capImg, assetOverride) {
    const pss = placement.screenshot;
    const asset = assetOverride || placementSurfaceFrameAsset(shot, placement);
    const frameImg = asset ? getDeviceFrameImg(asset.surface2d) : null;
    const meta = asset ? deviceFrameMetaFor(asset.surface2d) : null;

    const scale = Math.min(2, Math.max(0.05, (pss.scale || 80) / 100));
    const frameAspect = (frameImg && frameImg.height)
        ? frameImg.width / frameImg.height
        : (meta && meta.image ? meta.image.width / meta.image.height : 0.5);
    // The frame is laid out in its NATURAL orientation, then rotated ±90°
    // ONLY when the requested orientation differs from the frame's natural
    // one (a landscape-native Duo frame in a portrait canvas, or a
    // portrait iPhone frame shown landscape). The capture is placed into
    // the on-screen aperture upright — never rotated with the frame.
    const frameNatural = frameAspect > 1 ? 'landscape' : 'portrait';
    const requested = pss.orientation ||
        (dims.width > dims.height ? 'landscape' : 'portrait');
    const needRotate = frameNatural !== requested;
    // Local (natural-orientation) frame size, fitted so the footprint
    // (rotated when needRotate) fills dims per scale
    let pw, ph;
    if (!needRotate) {
        pw = dims.width * scale;
        ph = pw / frameAspect;
        if (ph > dims.height * scale) {
            ph = dims.height * scale;
            pw = ph * frameAspect;
        }
    } else {
        // The natural frame is portrait; after a ±90° rotation its
        // natural HEIGHT becomes the footprint width. Fit the rotated
        // footprint into dims (it used to be based only on dims.height,
        // which made landscape frames half-size inside a landscape canvas).
        ph = dims.width * scale;
        pw = ph * frameAspect;
        if (pw > dims.height * scale) {
            pw = dims.height * scale;
            ph = pw / frameAspect;
        }
    }
    const shellW = needRotate ? ph : pw;
    const shellH = needRotate ? pw : ph;
    const shellX = (dims.width - shellW) / 2 +
        ((pss.x || 0) / 100) * ((dims.width + shellW) / 2);
    const shellY = (dims.height - shellH) / 2 +
        ((pss.y || 0) / 100) * ((dims.height + shellH) / 2);
    const cx = shellX + shellW / 2;
    const cy = shellY + shellH / 2;

    // Screen aperture rect in frame-local space (transparent window of
    // the frame PNG — the capture may only show inside it)
    const px = pw / (frameImg ? frameImg.width : pw);
    const so = meta && meta.screenOpening
        ? meta.screenOpening
        : { x: 0, y: 0, width: meta && meta.image ? meta.image.width : pw / px,
            height: meta && meta.image ? meta.image.height : ph / px };
    const apX = so.x * px;
    const apY = so.y * px;
    const apW = so.width * px;
    const apH = so.height * px;

    // Landscape screenshot: assume the Dynamic Island / notch is on the
    // LEFT side of the frame (rotate the natural portrait frame -90°).
    const swapRad = needRotate ? (requested === 'landscape' ? -Math.PI / 2 : Math.PI / 2) : 0;
    const tiltRad = (pss.rotation || 0) * Math.PI / 180;
    const th = swapRad + tiltRad;
    const cosT = Math.cos(th), sinT = Math.sin(th);
    // frame-local (pw x ph, natural orientation) -> screen
    const toScreen = (lx, ly) => {
        const dx = lx - pw / 2, dy = ly - ph / 2;
        return [cx + (dx * cosT - dy * sinT), cy + (dx * sinT + dy * cosT)];
    };

    // 1. Capture: placed into the rotated screen aperture FIRST (upright
    //    on screen; only the user tilt rotates it, together with the
    //    device), clipped to the rounded aperture.
    if (capImg) {
        // Screen corner radius: per-frame factor = the metallic edge's
        // max intrusion into the aperture box / aperture width, measured
        // from each frame PNG's alpha arc (see devices/2d/manifest.json)
        // Measured from each frame PNG's transparent aperture outline:
        // corner radius (in frame px) ÷ screen-opening width. These are
        // actual radii — the previous smaller "edge intrusion" values
        // let the capture corner peek out behind the frame rounding.
        const FRAME_CORNER_FACTORS = {
                'ipad-pro-11inch.png': 60 / 1668,
                'ipad-pro-13inch.png': 60 / 2752,
                'iphone-12-pro.png': 147 / 1170,
                'iphone-14.png': 147 / 1170,
                'iphone-17-pro.png': 193 / 1206,
                'iphone-18-pro-max.png': 195.5 / 1320,
                'iphone-duo-120.png': 166 / 2853,
                'iphone-duo-closed.png': 25.5 / 1398,
                'iphone-duo-open.png': 166 / 2853,
                'iphone-duo.png': 166 / 2853,
                'macbook-pro-16-2021.png': 39 / 3454,
            };
        const cornerKey = (asset && asset.surface2d ? asset.surface2d : '').split('/').pop();
        // Folded Duo frame: hinge corners are tight (25.5px) while the
        // free-edge corners are the big (182px) arc. Using the left radius
        // on all four corners lets the capture poke outside the frame at
        // the rounded right corners.
        const FRAME_CORNER_RADII_PX = {
            'iphone-duo-closed.png': [25.5, 182, 182, 25.5],
            // MacBook 2D screen: rounded TOP corners only — the bottom
            // edge meets the hinge and is square (radius ~0).
            'macbook-pro-16-2021.png': [35, 35, 2, 2],
        };
        const ar = FRAME_CORNER_RADII_PX[cornerKey]
            ? FRAME_CORNER_RADII_PX[cornerKey].map(r => r * px)
            : apW * (FRAME_CORNER_FACTORS[cornerKey] ?? 0.05);
        const [scx, scy] = toScreen(apX + apW / 2, apY + apH / 2);
        const screenW = needRotate ? apH : apW;
        const screenH = needRotate ? apW : apH;
        // Stretch the capture to the whole screen aperture regardless of
        // its own aspect ratio (letterboxing left bars around the capture
        // — e.g. the MacBook 2D screen). Match the device screen.
        context.save();
        context.translate(scx, scy);
        context.rotate(tiltRad);        // tilt rotates device + capture together
        context.beginPath();
        context.roundRect(-screenW / 2, -screenH / 2, screenW, screenH, ar);
        context.clip();
        context.drawImage(capImg, -screenW / 2, -screenH / 2, screenW, screenH);
        context.restore();
    }

    // 2. Device frame OVER the capture (the frame PNG's transparent
    //    aperture shows the capture; its Dynamic Island graphic draws on
    //    top so it stays visible over any capture)
    context.save();
    context.translate(cx, cy);
    context.rotate(th);
    context.translate(-pw / 2, -ph / 2);
    if (frameImg) {
        context.drawImage(frameImg, 0, 0, pw, ph);
    }
    context.restore();
}
function updateMockupAddButton() {
    const btn = document.getElementById('add-mockup-btn');
    if (!btn) return;
    const onMockupsTab = document
        .querySelector('.app-toolbar .tab[data-tab="screenshot"]')
        ?.classList.contains('active') || false;
    btn.style.display = (onMockupsTab && getCurrentScreenshot()) ? 'flex' : 'none';
}

function renderDevicePlacementList() {
    const toolbar = document.getElementById('placement-toolbar');
    if (!toolbar) return;
    const shot = getCurrentScreenshot();
    const devices = shot?.devices || [];
    const visible = !!shot;
    toolbar.style.display = visible ? 'flex' : 'none';
    updateMockupAddButton();

    const list = document.getElementById('device-placement-list');
    if (!list) return;
    list.innerHTML = '';

    const lang = state.currentLanguage || 'en-US';

    devices.forEach((placement, index) => {
        const row = document.createElement('div');
        row.className = 'device-placement-row' +
            (placement.id === selectedPlacementId ? ' selected' : '');
        row.draggable = true;
        row.dataset.placementIndex = index;
                row.innerHTML = `
            <div class="mc-header">
                <svg class="drag-handle" width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="9" cy="5" r="1.6"/><circle cx="15" cy="5" r="1.6"/>
                    <circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/>
                    <circle cx="9" cy="19" r="1.6"/><circle cx="15" cy="19" r="1.6"/>
                </svg>
                <span class="mc-name"></span>
                <button class="mc-orient" title="${t('Toggle portrait / landscape')}">
                    <svg class="ico-portrait" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="7" y="2" width="10" height="20" rx="2"/>
                    </svg>
                    <svg class="ico-landscape" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="2" y="7" width="20" height="10" rx="2"/>
                    </svg>
                </button>
                <button class="mc-mode" title="${t('Switch 2D / 3D')}">
                    <svg class="ico-model" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
                        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>
                    </svg>
                    <svg class="ico-surface" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/>
                    </svg>
                </button>
                <button type="button" class="mc-fullscreen-btn" title="${t('Fill the whole canvas without a border')}">Full Screen</button>
                <button class="mc-menu" title="${t('Mockup options')}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                        <circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/>
                    </svg>
                </button>
            </div>
            <div class="mc-body">
                <canvas class="mc-preview" width="144" height="108"></canvas>
                <div class="mc-info">
                    <div class="mc-line mc-line1"></div>
                    <div class="mc-line mc-line2"></div>
                    <div class="mc-line mc-line3"></div>
                </div>
            </div>`;
        row.querySelector('.mc-name').textContent = placementTypeLabel(placement);

        // Capture info (current language slot of THIS placement):
        //  • iOS-simulator style file names ("Screenshot <device> <date>
        //    at <h>.<m>.<s>.png") → Captured: date time / From: device
        //  • anything else → Created: file mtime / From: best-guess device
        //  • resolution always last. Missing items are omitted.
        const cap = getPlacementCaptureImage(shot, placement);
        const sim = cap ? parseSimulatorScreenshot(cap.name) : null;
        const line1 = row.querySelector('.mc-line1');
        const line2 = row.querySelector('.mc-line2');
        const line3 = row.querySelector('.mc-line3');
        if (!cap) {
            line1.textContent = t('No capture assigned');
            line2.textContent = '';
            line3.textContent = '';
        } else {
            if (sim && sim.ms) {
                line1.textContent = `${t('Captured at')} ${formatDateTime(sim.ms)}`;
                line2.textContent = `${t('From')} ${sim.device}`;
            } else {
                line1.textContent = cap.mtimeMs ? `${t('Created at')} ${formatDateTime(cap.mtimeMs)}` : '';
                const devGuess = deviceNameFromFilename(cap.name) ||
                    guessDeviceFromResolution(cap.width, cap.height);
                line2.textContent = devGuess ? `${t('From')} ${devGuess}` : '';
            }
            line3.textContent = (cap.width && cap.height) ? `${cap.width} × ${cap.height}` : '';
        }
        line1.parentElement.title = cap ? (cap.name || '') : '';

        // Click selects the placement (inspector + canvas frame follow);
        // buttons handle their own actions
        row.addEventListener('click', (e) => {
            if (e.target.closest('.mc-header button')) return;
            selectCanvasPlacement(placement);
        });

        // 2D / 3D mode toggle (hidden for frameless placements)
        const isFramelessCard = placement.deviceClass === 'none';

        // Full Screen — a Frameless-card option (fills the canvas borderless)
        const fsBtn = row.querySelector('.mc-fullscreen-btn');
        if (fsBtn) {
            fsBtn.style.display = isFramelessCard ? '' : 'none';
            fsBtn.classList.toggle('active', !!placement.fullscreen);
            fsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (placement.fullscreen) ascRestoreAfterFullscreen(placement);
                else placement.fullscreen = true;
                selectCanvasPlacement(placement);   // the card becomes the selected one
                renderDevicePlacementList();
                syncUIWithState();
                updateCanvas();
                saveState();
            });
        }

        const modeBtn = row.querySelector('.mc-mode');
        const mode = placement.renderMode || 'model';
        modeBtn.style.display = isFramelessCard ? 'none' : '';
        modeBtn.classList.toggle('is-model', mode === 'model');
        modeBtn.title = mode === 'model' ? t('3D mode · Click to switch to 2D') : t('2D mode · Click to switch to 3D');
        modeBtn.setAttribute('aria-label', modeBtn.title);
        modeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            changePlacementMode(placement, mode === 'model' ? 'surface' : 'model');
        });

        // Portrait / landscape toggle — 2D mode only. Swaps the device
        // footprint (rotates the frame ±90) and re-fits the capture into
        // the rotated screen; any legacy rotation is cleared.
        const orientBtn = row.querySelector('.mc-orient');
        const isLandscape = placement.screenshot.orientation === 'landscape';
        orientBtn.style.display = (!isFramelessCard && mode === 'surface') ? '' : 'none';
        orientBtn.classList.toggle('is-landscape', isLandscape);
        orientBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            placement.screenshot.rotation = 0;
            placement.screenshot.orientation = isLandscape ? 'portrait' : 'landscape';
            renderDevicePlacementList();
            updateCanvas();
            saveState();
            scheduleMockupPreviews();
            syncUIWithState();
        });

        // ... menu: device type + clear capture + remove mockup
        row.querySelector('.mc-menu').addEventListener('click', (e) => {
            e.stopPropagation();
            openMockupCardMenu(placement, e.currentTarget);
        });

        // Card preview: the device (frame/model) with its capture —
        // debounced, rendered after the rows are in place.
        row.querySelector('.mc-preview')._placementId = placement.id;
        scheduleMockupPreviews();

        // Drag to reorder: order = paint order (last = front-most)
        row.addEventListener('dragstart', (e) => {
            draggedPlacementIndex = index;
            row.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
        });
        row.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (draggedPlacementIndex === null || draggedPlacementIndex === index) return;
            document.querySelectorAll('.device-placement-row')
                .forEach(r => r.classList.remove('drag-insert-before', 'drag-insert-after'));
            const rect = row.getBoundingClientRect();
            (e.clientY < rect.top + rect.height / 2
                ? row.classList.add('drag-insert-before')
                : row.classList.add('drag-insert-after'));
        });
        row.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (draggedPlacementIndex === null || draggedPlacementIndex === index) return;
            const rect = row.getBoundingClientRect();
            const dropAbove = e.clientY < rect.top + rect.height / 2;
            const shot2 = getCurrentScreenshot();
            const moved = shot2.devices.splice(draggedPlacementIndex, 1)[0];
            let target = index;
            if (draggedPlacementIndex < index && !dropAbove) target = index;      // after
            if (draggedPlacementIndex < index && dropAbove) target = index - 1;   // before
            if (draggedPlacementIndex > index) target = dropAbove ? index : index + 1;
            shot2.devices.splice(target, 0, moved);
            draggedPlacementIndex = null;
            document.querySelectorAll('.device-placement-row')
                .forEach(r => r.classList.remove('drag-insert-before', 'drag-insert-after'));
            updateCanvas();
            renderDevicePlacementList();
            saveState();
        });
        row.addEventListener('dragend', () => {
            draggedPlacementIndex = null;
            row.classList.remove('dragging');
            document.querySelectorAll('.device-placement-row')
                .forEach(r => r.classList.remove('drag-insert-before', 'drag-insert-after'));
        });

        list.appendChild(row);
    });
}

// Device name parsed out of a capture file name (e.g. "Simulator
// Screenshot - iPhone 16 Pro - ..."). Null when nothing matches.
// iOS-simulator screenshot file names:
// "Screenshot <device> <YYYY-MM-DD> at <h>.<m>.<s>.png"
function parseSimulatorScreenshot(name) {
    const m = String(name || '').match(
        /^Screenshot\s+(.+?)\s+(\d{4})-(\d{2})-(\d{2})\s+at\s+(\d{1,2})\.(\d{2})\.(\d{2})\s*([AP]M)?\.png$/i);
    if (!m) return null;
    let hour = parseInt(m[5], 10);
    if (m[8]) {
        const isPM = /p/i.test(m[8]);
        if (isPM && hour < 12) hour += 12;
        if (!isPM && hour === 12) hour = 0;
    }
    // Local time from the parsed components; the display format follows
    // the system locale via toLocaleString (see formatDateTime).
    const d = new Date(+m[2], +m[3] - 1, +m[4], hour, +m[6], +m[7]);
    const ms = isNaN(d.getTime()) ? null : d.getTime();
    return {
        device: m[1].replace(/_+/g, ' ').trim(),
        ms
    };
}

// Best-effort device name from the capture resolution
function guessDeviceFromResolution(width, height) {
    if (!width || !height || typeof matchDeviceClassForCapture !== 'function') return null;
    const names = {
        'iphone': 'iPhone', 'iphone-duo': 'iPhone Duo', 'ipad': 'iPad',
        'mac': 'Mac', 'watch': 'Apple Watch'
    };
    try {
        const cls = matchDeviceClassForCapture(width, height);
        if (!cls) return null;
        if (cls === 'iphone-duo') return names['iphone-duo'];
        if (cls.startsWith('iphone')) return names.iphone;
        if (cls.startsWith('ipad')) return names.ipad;
        if (cls.startsWith('mac')) return names.mac;
        if (cls.startsWith('apple-watch')) return names.watch;
        return null;
    } catch (e) { return null; }
}

function deviceNameFromFilename(name) {
    if (!name) return null;
    const m = String(name).match(
        /(iPhone(?:\s*\d+\w*)?|iPad(?:\s*\w+)?|MacBook(?:\s*\w+)?|iMac|Mac\s*Studio|Mac\s*Pro|Apple\s*Watch(?:\s*\w+)?)/i);
    return m ? m[1].replace(/_+/g, ' ').trim() : null;
}

function formatDateTime(ms) {
    const d = new Date(Number(ms));
    if (isNaN(d.getTime())) return null;
    return d.toLocaleString(ascDateLocale(), {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit'
    });
}

// Card preview render: the placement drawn alone (transparent bg) at
// canvas resolution, cropped to the device rect. Debounced per rebuild.
let _mcPreviewTimer = null;
let _mcOffCanvas = null;
function scheduleMockupPreviews() {
    if (_mcPreviewTimer) return;
    _mcPreviewTimer = setTimeout(() => {
        _mcPreviewTimer = null;
        renderMockupPreviews();
    }, 250);
}

function renderMockupPreviews() {
    const shot = getCurrentScreenshot();
    if (!shot) return;
    const dims = getCanvasDimensions();
    if (!_mcOffCanvas) _mcOffCanvas = document.createElement('canvas');
    _mcOffCanvas.width = dims.width;
    _mcOffCanvas.height = dims.height;
    const octx = _mcOffCanvas.getContext('2d');
    document.querySelectorAll('.mc-preview').forEach(preview => {
        try {
            const placement = shot.devices?.find(d => d.id === preview._placementId);
            if (!placement) { preview.style.display = 'none'; return; }
            const pipeline = placementRenderPipeline(shot, placement, placement.screenshot);
            const cap = getPlacementCaptureImage(shot, placement);
            octx.clearRect(0, 0, dims.width, dims.height);
            let drew = true;
            // No capture yet: a blank screen surrogate so the preview shows
            // frame/model + an empty screen instead of a see-through hole.
            const capImg = (cap?.image && cap.image.complete) ? cap.image
                : (() => {
                    const b = document.createElement('canvas');
                    b.width = 256; b.height = 256;
                    const bc = b.getContext('2d');
                    bc.fillStyle = '#14141c';
                    bc.fillRect(0, 0, 256, 256);
                    return b;
                })();
            if (pipeline === 'model3d' && typeof renderThreeJSForScreenshot === 'function') {
                renderThreeJSForScreenshot(_mcOffCanvas, dims.width, dims.height, state.selectedIndex, placement, 1);
            } else if (pipeline === 'surface') {
                drawPlacementSurface(octx, dims, shot, placement, capImg);
            } else if (capImg.complete) {
                drawScreenshotToContext(octx, dims, capImg, placementEffectiveShotSettings(placement), { duoShape: placementCaptureDuoShape(placement, capImg) });
            } else {
                drew = false; // nothing to show yet
            }
            const rect = drew ? getDeviceRect(dims, placement) : null;
            if (!rect || rect.w <= 0 || rect.h <= 0) { preview.style.display = 'none'; return; }
            preview.style.display = '';
            // Crop to the device rect (small padding) and fit the preview
            const pad = Math.max(rect.w, rect.h) * 0.06;
            const sx = Math.max(0, rect.x - pad);
            const sy = Math.max(0, rect.y - pad);
            const sw = Math.min(dims.width - sx, rect.w + pad * 2);
            const sh = Math.min(dims.height - sy, rect.h + pad * 2);
            const aspect = sw / sh;
            let W = 144, H = Math.round(W / aspect);
            if (H > 108) { H = 108; W = Math.round(H * aspect); }
            preview.width = W;
            preview.height = H;
            const c2 = preview.getContext('2d');
            c2.imageSmoothingEnabled = true;
            if ('imageSmoothingQuality' in c2) c2.imageSmoothingQuality = 'high';
            c2.clearRect(0, 0, W, H);
            c2.drawImage(_mcOffCanvas, sx, sy, sw, sh, 0, 0, W, H);
        } catch (e) { /* keep the previous frame on transient failures */ }
    });
    // Drop popover thumbs of shots that left the current group.
    const keep = new Set(state.screenshots.map(shot => 'pop|' + thumbCacheKey(shot)));
    for (const k of [..._popoverThumbCache.keys()]) {
        if (!keep.has(k)) _popoverThumbCache.delete(k);
    }
}

function addDeviceOfClass(deviceClass) {
    const shot = getCurrentScreenshot();
    if (!shot) return;
    const placement = createPlacement(deviceClass);
    if (deviceClass === 'auto') placement.autoResolved = true;
    // Cascade new placements toward the right so they don't perfectly
    // overlap the existing ones
    const n = (shot.devices || []).length;
    placement.screenshot.x = Math.max(-60, Math.min(60, n * 15));
    shot.devices.push(placement);
    selectCanvasPlacement(placement);
    saveState();
    renderDevicePlacementList();
}

function clearPlacementCapture(placement) {
    if (!placement) return;
    const shot = getCurrentScreenshot();
    const lang = state.currentLanguage || 'en-US';
    const prevId = placement.captures?.[lang];
    if (!prevId) return;
    delete placement.captures[lang];
    if (shot?.localizedImages) delete shot.localizedImages[lang];
    releaseCapture(prevId);
    renderDevicePlacementList();
    updateCanvas();
    saveState();
}

function removePlacement(placement) {
    const shot = getCurrentScreenshot();
    if (!shot) return;
    const idx = shot.devices.findIndex(d => d.id === placement.id);
    if (idx === -1) return;
    // Release the placement's capture references (package copies with no
    // remaining reference are dropped from the next save)
    const slotIds = new Set(Object.values(placement.captures || {}));
    shot.devices.splice(idx, 1);
    slotIds.forEach(releaseCapture);
    if (selectedPlacementId === placement.id) selectedPlacementId = null;
    renderDevicePlacementList();
    updateCanvas();
    saveState();
}

// "…" menu on a placement row: change that placement's device type
function openPlacementTypeMenu(placement, anchorBtn) {
    const menu = document.getElementById('placement-type-menu');
    if (!menu) return;

    menu.innerHTML = '';
    const entries = [
        { type: 'auto', label: t('Automatic') },
        { type: 'none', label: t('Frameless') },
        ...PLACEABLE_DEVICES.map(key => ({ type: key, label: PLACEABLE_LABELS[key] || DEVICE_NAMES[key] || key }))
    ];
    entries.forEach(({ type, label }) => {
        // An auto-following placement shows "Automatic" as its mode, even
        // though deviceClass holds the last resolved model
        const selected = placement.autoResolved
            ? type === 'auto'
            : placement.deviceClass === type;
        const opt = document.createElement('div');
        opt.className = 'picker-option' + (selected ? ' selected' : '');
        opt.innerHTML = `<span class="p-name"></span>`;
        opt.querySelector('.p-name').textContent = label;
        opt.addEventListener('click', (e) => {
            e.stopPropagation();
            changePlacementDeviceType(placement, type);
            menu.classList.remove('open');
        });
        menu.appendChild(opt);
    });

    positionFixedMenu(menu, anchorBtn, 210);
}

// Combined "..." menu on a mockup card: render mode (Surface / Model)
// + device type (Automatic / Frameless / models) + clear capture.
function openMockupCardMenu(placement, anchor) {
    const menu = document.getElementById('placement-mode-menu');
    if (!menu) return;
    menu.innerHTML = '';

    const addHeader = (label) => {
        const h = document.createElement('div');
        h.className = 'picker-section';
        h.textContent = label;
        menu.appendChild(h);
    };
    const addDivider = () => {
        const d = document.createElement('div');
        d.className = 'picker-divider';
        menu.appendChild(d);
    };
    const addOpt = (label, selected, onClick) => {
        const opt = document.createElement('div');
        opt.className = 'picker-option' + (selected ? ' selected' : '');
        opt.innerHTML = `<span class="p-name"></span>`;
        opt.querySelector('.p-name').textContent = label;
        opt.addEventListener('click', (e) => {
            e.stopPropagation();
            onClick();
            menu.classList.remove('open');
        });
        menu.appendChild(opt);
    };

    const isFrameless = placement.deviceClass === 'none';

    addHeader(t('Device'));
    addOpt(t('Automatic'), placement.autoResolved || placement.deviceClass === 'auto',
        () => changePlacementDeviceType(placement, 'auto'));
    addOpt(t('Frameless'), isFrameless, () => changePlacementDeviceType(placement, 'none'));
    PLACEABLE_DEVICES.forEach(key => {
        addOpt(PLACEABLE_LABELS[key] || DEVICE_NAMES[key] || key,
            placement.deviceClass === key,
            () => changePlacementDeviceType(placement, key));
    });
    const lang = state.currentLanguage || 'en-US';
    if (placement.captures?.[lang]) {
        addDivider();
        addOpt(t('Clear capture'), false, () => clearPlacementCapture(placement));
    }
    addDivider();
    addOpt(t('Remove Device'), false, () => removePlacement(placement));

    positionFixedMenu(menu, anchor, 210);
}

// Shared fixed-position placement for the placement popovers (never
// clipped by the sidebar scroll container, clamped inside the window)
function positionFixedMenu(menu, anchorEl, minWidth = 210) {
    menu.classList.add('open');
    const r = anchorEl.getBoundingClientRect();
    const width = Math.max(r.width, minWidth);
    // Clamp inside the window on BOTH axes: anchors near the right edge
    // (mockup card ... buttons) must not push the menu off-screen.
    const left = Math.min(Math.max(r.left, 8), Math.max(8, window.innerWidth - width - 8));
    menu.style.left = left + 'px';
    menu.style.width = width + 'px';
    menu.style.bottom = 'auto';
    const menuH = menu.offsetHeight;
    const maxTop = Math.max(8, window.innerHeight - menuH - 8);
    menu.style.top = Math.min(Math.max(r.bottom + 4, 8), maxTop) + 'px';
}

// Surface (flat 2D capture) vs Model (3D device) — two-item menu
function openPlacementModeMenu(placement, anchorBtn) {
    const menu = document.getElementById('placement-mode-menu');
    if (!menu) return;

    menu.innerHTML = '';
    const entries = [
        { mode: 'surface', label: t('Surface') },
        { mode: 'model', label: t('Model') }
    ];
    entries.forEach(({ mode, label }) => {
        const current = placement.renderMode || 'model';
        const opt = document.createElement('div');
        opt.className = 'picker-option' + (current === mode ? ' selected' : '');
        opt.innerHTML = `<span class="p-name"></span>`;
        opt.querySelector('.p-name').textContent = label;
        opt.addEventListener('click', (e) => {
            e.stopPropagation();
            changePlacementMode(placement, mode);
            menu.classList.remove('open');
        });
        menu.appendChild(opt);
    });

    positionFixedMenu(menu, anchorBtn, 170);
}

// Switch a placement between Surface (deviceClass 'none', flat capture,
// rotatable on the canvas) and Model (3D device). The concrete model is
// remembered so Surface → Model restores it.
function changePlacementMode(placement, mode) {
    if (!placement) return;
    placement.renderMode = mode;
    placement.screenshot.use3D = (mode === 'model');
    renderDevicePlacementList();
    syncUIWithState();
    updateCanvas();
    saveState();
}

function changePlacementDeviceType(placement, newType) {
    if (!placement || placement.deviceClass === newType) return;
    // Leaving a Full Screen Frameless placement: drop the locked full-bleed
    // settings so a device type gets its normal scale/position again.
    if (placement.deviceClass === 'none' && placement.fullscreen) ascRestoreAfterFullscreen(placement);
    placement.deviceClass = newType;
    // Explicit choice from the menu: Automatic keeps following captures,
    // any concrete type stops following
    placement.autoResolved = false;
    const shot = getCurrentScreenshot();
    if (newType === 'none') {
        // Frameless: never renders a model
        placement.screenshot.use3D = false;
    } else {
        placement.screenshot.use3D = true;
        if (newType === 'auto') {
            placement.autoResolved = true;
            // Resolve immediately from the placement's current capture
            const cap = getPlacementCaptureImage(shot, placement);
            if (cap?.width && cap?.height) {
                const matched = matchDeviceClassForCapture(cap.width, cap.height);
                if (matched) placement.deviceClass = matched;
            }
        }
    }
    renderDevicePlacementList();
    syncUIWithState();
    updateCanvas();
    saveState();
}

function initPlacementToolbar() {
    // The + button lives in the panel header (right of the "Mockups"
    // title); the picker menu is fixed-positioned against it
    const addBtn = document.getElementById('add-mockup-btn');
    const picker = document.getElementById('placement-picker');
    if (!addBtn || !picker) return;

    picker.innerHTML = '';

    // First item: Automatic — the placement starts model-less and resolves
    // to the device matching the capture's resolution when one is dropped
    const autoOpt = document.createElement('div');
    autoOpt.className = 'picker-option';
    autoOpt.innerHTML = `
        <span class="p-name"></span>
        <span class="p-dims"></span>`;
    autoOpt.querySelector('.p-name').textContent = t('Automatic');
    autoOpt.addEventListener('click', () => {
        picker.classList.remove('open');
        addDeviceOfClass('auto');
    });
    picker.appendChild(autoOpt);

    // Second item: No device — frameless flat capture, never a model
    const noneOpt = document.createElement('div');
    noneOpt.className = 'picker-option';
    noneOpt.innerHTML = `
        <span class="p-name"></span>
        <span class="p-dims"></span>`;
    noneOpt.querySelector('.p-name').textContent = t('Frameless');
    noneOpt.addEventListener('click', () => {
        picker.classList.remove('open');
        addDeviceOfClass('none');
    });
    picker.appendChild(noneOpt);

    PLACEABLE_DEVICES.forEach(key => {
        const dd = deviceDimensions[key];
        const opt = document.createElement('div');
        opt.className = 'picker-option';
        const dimsText = dd ? `${dd.width} × ${dd.height}` : '';
        opt.innerHTML = `
            <span class="p-name"></span>
            <span class="p-dims">${dimsText}</span>`;
        opt.querySelector('.p-name').textContent = PLACEABLE_LABELS[key] || DEVICE_NAMES[key] || key;
        opt.addEventListener('click', () => {
            picker.classList.remove('open');
            addDeviceOfClass(key);
        });
        picker.appendChild(opt);
    });

    addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (picker.classList.contains('open')) {
            picker.classList.remove('open');
            return;
        }
        // Fixed positioning anchored to the + button: fixed coordinates are
        // never clipped by the sidebar scroll container and paint above
        // the toolbar. Right-aligned with the button (it sits at the panel
        // edge) and flipped above when there is no room below.
        picker.classList.add('open');
        const r = addBtn.getBoundingClientRect();
        const width = Math.max(210, r.width);
        picker.style.width = width + 'px';
        picker.style.top = 'auto';
        picker.style.bottom = 'auto';
        picker.style.left = Math.max(8, r.right - width) + 'px';
        const menuH = picker.offsetHeight || 240;
        const roomBelow = window.innerHeight - r.bottom;
        if (roomBelow > menuH + 8) {
            picker.style.top = (r.bottom + 4) + 'px';
        } else {
            picker.style.bottom = (window.innerHeight - r.top + 4) + 'px';
        }
    });
    document.addEventListener('click', (e) => {
        if (!picker.contains(e.target) && e.target !== addBtn && !addBtn.contains(e.target)) {
            picker.classList.remove('open');
        }
        const typeMenu = document.getElementById('placement-type-menu');
        if (typeMenu && !typeMenu.contains(e.target)) typeMenu.classList.remove('open');
        const modeMenu = document.getElementById('placement-mode-menu');
        if (modeMenu && !modeMenu.contains(e.target)) modeMenu.classList.remove('open');
    });
}

// ===== Popout accessors =====
function getPopouts() {
    const placement = getActivePlacement();
    return placement ? (placement.popouts || []) : [];
}

function getSelectedPopout() {
    if (!selectedPopoutId) return null;
    return getPopouts().find(p => p.id === selectedPopoutId) || null;
}

function setPopoutProperty(id, key, value) {
    const popouts = getPopouts();
    const p = popouts.find(po => po.id === id);
    if (p) {
        if (key.includes('.')) {
            const parts = key.split('.');
            let obj = p;
            for (let i = 0; i < parts.length - 1; i++) {
                obj = obj[parts[i]];
            }
            obj[parts[parts.length - 1]] = value;
        } else {
            p[key] = value;
        }
        updateCanvas();
        updatePopoutProperties();
    }
}

function addPopout() {
    const screenshot = getCurrentScreenshot();
    if (!screenshot) return;
    const img = getScreenshotImage(screenshot);
    if (!img) return;
    if (!screenshot.popouts) screenshot.popouts = [];
    const p = {
        id: crypto.randomUUID(),
        cropX: 25, cropY: 25, cropWidth: 30, cropHeight: 30,
        x: 70, y: 30,
        width: 30,
        rotation: 0, opacity: 100, cornerRadius: 12,
        shadow: { enabled: true, color: '#000000', blur: 30, opacity: 40, x: 0, y: 15 },
        border: { enabled: true, color: '#ffffff', width: 3, opacity: 100 }
    };
    screenshot.popouts.push(p);
    selectedPopoutId = p.id;
    updateCanvas();
    updatePopoutsList();
    updatePopoutProperties();
}

function deletePopout(id) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot || !screenshot.popouts) return;
    screenshot.popouts = screenshot.popouts.filter(p => p.id !== id);
    if (selectedPopoutId === id) selectedPopoutId = null;
    updateCanvas();
    updatePopoutsList();
    updatePopoutProperties();
}

function movePopout(id, direction) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot || !screenshot.popouts) return;
    const idx = screenshot.popouts.findIndex(p => p.id === id);
    if (idx === -1) return;
    if (direction === 'up' && idx < screenshot.popouts.length - 1) {
        [screenshot.popouts[idx], screenshot.popouts[idx + 1]] = [screenshot.popouts[idx + 1], screenshot.popouts[idx]];
    } else if (direction === 'down' && idx > 0) {
        [screenshot.popouts[idx], screenshot.popouts[idx - 1]] = [screenshot.popouts[idx - 1], screenshot.popouts[idx]];
    }
    updateCanvas();
    updatePopoutsList();
}

function addGraphicElement(img, src, name) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot) return;
    if (!screenshot.elements) screenshot.elements = [];
    const el = {
        id: crypto.randomUUID(),
        type: 'graphic',
        x: 50, y: 50,
        width: 20,
        rotation: 0,
        opacity: 100,
        layer: 'above-text',
        image: img,
        src: src,
        name: name || 'Graphic',
        text: '',
        font: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
        fontSize: 60,
        fontWeight: '600',
        fontColor: '#ffffff',
        italic: false,
        frame: 'none',
        frameColor: '#ffffff',
        frameScale: 100
    };
    screenshot.elements.push(el);
    selectedElementId = el.id;
    updateCanvas();
    updateElementsList();
    updateElementProperties();
}

function addTextElement() {
    const screenshot = getCurrentScreenshot();
    if (!screenshot) return;
    if (!screenshot.elements) screenshot.elements = [];
    const el = {
        id: crypto.randomUUID(),
        type: 'text',
        x: 50, y: 50,
        width: 40,
        rotation: 0,
        opacity: 100,
        layer: 'above-text',
        image: null,
        src: null,
        name: 'Text',
        text: 'Your Text',
        texts: { [state.currentLanguage]: 'Your Text' },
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
    screenshot.elements.push(el);
    selectedElementId = el.id;
    updateCanvas();
    updateElementsList();
    updateElementProperties();
}

// ===== Lucide SVG loading & caching =====
const lucideSVGCache = new Map(); // name -> raw SVG text

async function fetchLucideSVG(name) {
    if (lucideSVGCache.has(name)) return lucideSVGCache.get(name);
    // Prefer the locally bundled SVGs (lucide-svgs.js) so the app works offline
    if (typeof LUCIDE_SVGS !== 'undefined' && LUCIDE_SVGS[name]) {
        lucideSVGCache.set(name, LUCIDE_SVGS[name]);
        return LUCIDE_SVGS[name];
    }
    // Fallback to CDN for icons missing from the local bundle (needs network)
    const url = `https://unpkg.com/lucide-static@latest/icons/${name}.svg`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to fetch icon: ${name}`);
    const svgText = await resp.text();
    lucideSVGCache.set(name, svgText);
    return svgText;
}

function colorizeLucideSVG(svgText, color, strokeWidth) {
    return svgText
        .replace(/stroke="currentColor"/g, `stroke="${color}"`)
        .replace(/stroke-width="[^"]*"/g, `stroke-width="${strokeWidth}"`);
}

async function getLucideImage(name, color, strokeWidth) {
    const rawSVG = await fetchLucideSVG(name);
    const colorized = colorizeLucideSVG(rawSVG, color, strokeWidth);
    const blob = new Blob([colorized], { type: 'image/svg+xml' });
    const blobURL = URL.createObjectURL(blob);
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = blobURL;
    });
}

async function updateIconImage(el) {
    if (el.type !== 'icon') return;
    try {
        el.image = await getLucideImage(el.iconName, el.iconColor, el.iconStrokeWidth);
        updateCanvas();
    } catch (e) {
        console.error('Failed to update icon image:', e);
    }
}

function addEmojiElement(emoji, name) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot) return;
    if (!screenshot.elements) screenshot.elements = [];
    const el = {
        id: crypto.randomUUID(),
        type: 'emoji',
        x: 50, y: 50,
        width: 15,
        rotation: 0,
        opacity: 100,
        layer: 'above-text',
        emoji: emoji,
        name: name || 'Emoji',
        image: null,
        src: null,
        text: '',
        font: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
        fontSize: 60,
        fontWeight: '600',
        fontColor: '#ffffff',
        italic: false,
        frame: 'none',
        frameColor: '#ffffff',
        frameScale: 100
    };
    screenshot.elements.push(el);
    selectedElementId = el.id;
    updateCanvas();
    updateElementsList();
    updateElementProperties();
}

async function addIconElement(iconName) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot) return;
    if (!screenshot.elements) screenshot.elements = [];
    const el = {
        id: crypto.randomUUID(),
        type: 'icon',
        x: 50, y: 50,
        width: 15,
        rotation: 0,
        opacity: 100,
        layer: 'above-text',
        iconName: iconName,
        iconColor: '#ffffff',
        iconStrokeWidth: 2,
        iconShadow: { enabled: false, color: '#000000', blur: 20, opacity: 40, x: 0, y: 10 },
        image: null,
        src: null,
        name: iconName,
        text: '',
        font: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
        fontSize: 60,
        fontWeight: '600',
        fontColor: '#ffffff',
        italic: false,
        frame: 'none',
        frameColor: '#ffffff',
        frameScale: 100
    };
    screenshot.elements.push(el);
    selectedElementId = el.id;
    updateElementsList();
    updateElementProperties();
    // Async: fetch icon SVG
    try {
        el.image = await getLucideImage(iconName, el.iconColor, el.iconStrokeWidth);
        updateCanvas();
    } catch (e) {
        console.error('Failed to load icon:', e);
    }
    updateCanvas();
}

function deleteElement(id) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot || !screenshot.elements) return;
    screenshot.elements = screenshot.elements.filter(e => e.id !== id);
    if (selectedElementId === id) selectedElementId = null;
    updateCanvas();
    updateElementsList();
    updateElementProperties();
}

function moveElementLayer(id, direction) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot || !screenshot.elements) return;
    const idx = screenshot.elements.findIndex(e => e.id === id);
    if (idx === -1) return;
    if (direction === 'up' && idx < screenshot.elements.length - 1) {
        [screenshot.elements[idx], screenshot.elements[idx + 1]] = [screenshot.elements[idx + 1], screenshot.elements[idx]];
    } else if (direction === 'down' && idx > 0) {
        [screenshot.elements[idx], screenshot.elements[idx - 1]] = [screenshot.elements[idx - 1], screenshot.elements[idx]];
    }
    updateCanvas();
    updateElementsList();
}

// Add reset buttons to all slider control rows
// Inspector sliders: 0.1 step and click-to-edit value labels.
// The value spans are already kept in sync by the per-slider handlers, so
// editing writes back into the range and re-dispatches an input event.
let inspectorBlurWired = false;

function enhanceInspectorRanges() {
    // Clicking anywhere outside a focused editable value box blurs it —
    // some custom controls swallow the focus change otherwise
    if (!inspectorBlurWired) {
        inspectorBlurWired = true;
        document.addEventListener('pointerdown', (e) => {
            const active = document.activeElement;
            if (active && active.classList && active.classList.contains('range-value-editable') &&
                !active.contains(e.target)) {
                active.blur();
            }
        }, true);
    }
    document.querySelectorAll('.sidebar-right input[type="range"]').forEach(range => {
        range.setAttribute('step', '0.1');
        const valueEl = document.getElementById(range.id + '-value');
        if (!valueEl || valueEl.dataset.editable === '1') return;
        valueEl.dataset.editable = '1';
        valueEl.classList.add('range-value-editable');
        valueEl.setAttribute('contenteditable', 'true');
        valueEl.setAttribute('spellcheck', 'false');
        valueEl.setAttribute('inputmode', 'decimal');

        let originalText = '';
        valueEl.addEventListener('focus', () => {
            originalText = valueEl.textContent;
            const sel = window.getSelection();
            const r = document.createRange();
            r.selectNodeContents(valueEl);
            sel.removeAllRanges();
            sel.addRange(r);
        });
        valueEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); valueEl.blur(); }
            else if (e.key === 'Escape') {
                e.preventDefault();
                valueEl.textContent = originalText;
                valueEl.blur();
            }
        });
        valueEl.addEventListener('blur', () => {
            const m = valueEl.textContent.match(/-?\d+(\.\d+)?/);
            const min = parseFloat(range.min);
            const max = parseFloat(range.max);
            if (!m) { valueEl.textContent = originalText; return; }
            let v = parseFloat(m[0]);
            if (!Number.isFinite(v)) { valueEl.textContent = originalText; return; }
            v = Math.min(max, Math.max(min, v));
            range.value = String(v);
            range.dispatchEvent(new Event('input', { bubbles: true }));
            range.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });
}

function setupSliderResetButtons() {
    document.querySelectorAll('.control-row input[type="range"]').forEach(slider => {
        const row = slider.closest('.control-row');
        if (!row || row.querySelector('.slider-reset-btn')) return;

        const btn = document.createElement('button');
        btn.className = 'slider-reset-btn';
        btn.title = t('Reset to default');
        btn.type = 'button';
        btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 1 3 6.75"/><polyline points="3 16 3 10 9 10"/></svg>';
        btn.addEventListener('click', () => {
            slider.value = slider.defaultValue;
            slider.dispatchEvent(new Event('input', { bubbles: true }));
            slider.dispatchEvent(new Event('change', { bubbles: true }));
        });
        row.appendChild(btn);
    });
}

// Format number to at most 1 decimal place
function formatValue(num) {
    const rounded = Math.round(num * 10) / 10;
    return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1);
}

function setBackground(key, value) {
    const screenshot = getCurrentScreenshot();
    if (screenshot) {
        if (key.includes('.')) {
            const parts = key.split('.');
            let obj = screenshot.background;
            for (let i = 0; i < parts.length - 1; i++) {
                obj = obj[parts[i]];
            }
            obj[parts[parts.length - 1]] = value;
        } else {
            screenshot.background[key] = value;
        }
    }
}

function setScreenshotSetting(key, value) {
    const placement = getActivePlacement();
    if (placement) {
        if (key.includes('.')) {
            const parts = key.split('.');
            let obj = placement.screenshot;
            for (let i = 0; i < parts.length - 1; i++) {
                obj = obj[parts[i]];
            }
            obj[parts[parts.length - 1]] = value;
        } else {
            placement.screenshot[key] = value;
        }
    }
}

function setTextSetting(key, value) {
    const screenshot = getCurrentScreenshot();
    if (screenshot) {
        screenshot.text[key] = value;
    }
}

function setCurrentScreenshotAsDefault() {
    const screenshot = getCurrentScreenshot();
    if (screenshot) {
        const placement = getActivePlacement(screenshot);
        state.defaults.background = JSON.parse(JSON.stringify(screenshot.background));
        state.defaults.screenshot = JSON.parse(JSON.stringify(placement?.screenshot || screenshot.screenshot));
        state.defaults.text = JSON.parse(JSON.stringify(screenshot.text));
    }
}


// ---------------------------------------------------------------------
// BCP 47 locale migration (2026-12)
//  Older projects stored short language codes (en, zh, zh-tw, ...).
//  State/keyed texts now use BCP 47.  The mapping is intentionally only a
//  compatibility default — any already-valid BCP 47 tag is preserved.
// ---------------------------------------------------------------------
const LEGACY_LOCALE_MAP = {
    en: 'en-US', 'en-gb': 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES',
    it: 'it-IT', pt: 'pt-BR', 'pt-br': 'pt-BR', nl: 'nl-NL', ru: 'ru-RU',
    ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-Hans', 'zh-tw': 'zh-Hant', ar: 'ar-SA',
    hi: 'hi-IN', tr: 'tr-TR', fi: 'fi-FI', th: 'th-TH', vi: 'vi-VN', id: 'id-ID',
    pl: 'pl-PL', sv: 'sv-SE', da: 'da-DK', no: 'nb-NO', uk: 'uk-UA'
};

function toBCP47Locale(code) {
    if (!code) return code;
    const s = String(code).replace(/_/g, '-');
    const legacy = LEGACY_LOCALE_MAP[s.toLowerCase()];
    if (legacy) return legacy;
    try { return new Intl.Locale(s).toString(); } catch (e) { return s; }
}

function remapLocaleKeys(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    const out = {};
    for (const k of Object.keys(obj)) out[toBCP47Locale(k)] = obj[k];
    return out;
}

function migrateTextLocaleMaps(txt) {
    if (!txt || typeof txt !== 'object') return;
    for (const field of ['headlines', 'subheadlines', 'languageSettings']) {
        if (txt[field]) txt[field] = remapLocaleKeys(txt[field]);
    }
    for (const field of ['headlineLanguages', 'subheadlineLanguages']) {
        if (Array.isArray(txt[field])) {
            txt[field] = [...new Set(txt[field].map(toBCP47Locale))];
        }
    }
    for (const field of ['currentHeadlineLang', 'currentSubheadlineLang', 'currentLayoutLang']) {
        if (txt[field]) txt[field] = toBCP47Locale(txt[field]);
    }
}

function migrateShotLocaleKeys(shot) {
    if (!shot || typeof shot !== 'object') return;
    migrateTextLocaleMaps(shot.text);
    if (shot.localizedImages) shot.localizedImages = remapLocaleKeys(shot.localizedImages);
    if (shot.devices) {
        for (const d of shot.devices) {
            if (d && d.captures) d.captures = remapLocaleKeys(d.captures);
        }
    }
    if (Array.isArray(shot.elements)) {
        for (const el of shot.elements) {
            if (el && el.texts) el.texts = remapLocaleKeys(el.texts);
        }
    }
}

function migrateContractMapLocales(cm) {
    if (!cm || typeof cm !== 'object') return;
    if (cm.stringsIds) {
        const out = {};
        for (const k of Object.keys(cm.stringsIds)) out[toBCP47Locale(k)] = cm.stringsIds[k];
        cm.stringsIds = out;
    }
    const remapByPart = (obj, partFn) => {
        const out = {};
        for (const k of Object.keys(obj)) {
            const parts = k.split('/');
            partFn(parts);
            out[parts.join('/')] = obj[k];
        }
        return out;
    };
    if (cm.setIds) cm.setIds = remapByPart(cm.setIds, p => { if (p.length >= 2) p[1] = toBCP47Locale(p[1]); });
    if (cm.itemIds) cm.itemIds = remapByPart(cm.itemIds, p => { if (p.length >= 2) p[1] = toBCP47Locale(p[1]); });
    for (const f of ['captureIds', 'captureHashes', 'captureCapturedAt']) {
        if (cm[f]) cm[f] = remapByPart(cm[f], p => { if (p.length >= 3) p[p.length - 1] = toBCP47Locale(p[p.length - 1]); });
    }
}

function migrateRecordLocalesToBCP47(record) {
    if (!record || typeof record !== 'object') return record;
    if (Array.isArray(record.projectLanguages)) {
        record.projectLanguages = [...new Set(record.projectLanguages.map(toBCP47Locale))];
    }
    if (record.currentLanguage) record.currentLanguage = toBCP47Locale(record.currentLanguage);
    const fallbackLocale = (record.projectLanguages && record.projectLanguages[0]) || 'en-US';
    record.defaultLocale = toBCP47Locale(record.defaultLocale || fallbackLocale);
    migrateTextLocaleMaps(record.defaults && record.defaults.text);
    for (const g of Object.values(record.deviceGroups || {})) {
        for (const shot of (g.screenshots || [])) migrateShotLocaleKeys(shot);
    }
    if (Array.isArray(record.screenshots)) {
        for (const shot of record.screenshots) migrateShotLocaleKeys(shot);
    }
    if (Array.isArray(record.captures)) {
        for (const c of record.captures) if (c && c.lang) c.lang = toBCP47Locale(c.lang);
    }
    migrateContractMapLocales(record.contractMap);
    return record;
}

// Language flags mapping
const languageFlags = {
    'en': '🇺🇸', 'en-gb': '🇬🇧', 'de': '🇩🇪', 'fr': '🇫🇷', 'es': '🇪🇸',
    'it': '🇮🇹', 'pt': '🇵🇹', 'pt-br': '🇧🇷', 'nl': '🇳🇱', 'ru': '🇷🇺',
    'ja': '🇯🇵', 'ko': '🇰🇷', 'zh': '🇨🇳', 'zh-tw': '🇨🇳', 'ar': '🇸🇦',
    'hi': '🇮🇳', 'tr': '🇹🇷', 'pl': '🇵🇱', 'sv': '🇸🇪', 'da': '🇩🇰',
    'no': '🇳🇴', 'fi': '🇫🇮', 'th': '🇹🇭', 'vi': '🇻🇳', 'id': '🇮🇩',
    'uk': '🇺🇦'
};

// Google Fonts configuration
const googleFonts = {
    loaded: new Set(),
    loading: new Set(),
    // Popular fonts that are commonly used for marketing/app store
    popular: [
        'Inter', 'Poppins', 'Roboto', 'Open Sans', 'Montserrat', 'Lato', 'Raleway',
        'Nunito', 'Playfair Display', 'Oswald', 'Merriweather', 'Source Sans Pro',
        'PT Sans', 'Ubuntu', 'Rubik', 'Work Sans', 'Quicksand', 'Mulish', 'Barlow',
        'DM Sans', 'Manrope', 'Space Grotesk', 'Plus Jakarta Sans', 'Outfit', 'Sora',
        'Lexend', 'Figtree', 'Albert Sans', 'Urbanist', 'Satoshi', 'General Sans',
        'Bebas Neue', 'Anton', 'Archivo', 'Bitter', 'Cabin', 'Crimson Text',
        'Dancing Script', 'Fira Sans', 'Heebo', 'IBM Plex Sans', 'Josefin Sans',
        'Karla', 'Libre Franklin', 'Lora', 'Noto Sans', 'Nunito Sans', 'Pacifico',
        'Permanent Marker', 'Roboto Condensed', 'Roboto Mono', 'Roboto Slab',
        'Shadows Into Light', 'Signika', 'Slabo 27px', 'Source Code Pro', 'Titillium Web',
        'Varela Round', 'Zilla Slab', 'Arimo', 'Barlow Condensed', 'Catamaran',
        'Comfortaa', 'Cormorant Garamond', 'Dosis', 'EB Garamond', 'Exo 2',
        'Fira Code', 'Hind', 'Inconsolata', 'Indie Flower', 'Jost', 'Kanit',
        'Libre Baskerville', 'Maven Pro', 'Mukta', 'Nanum Gothic', 'Noticia Text',
        'Oxygen', 'Philosopher', 'Play', 'Prompt', 'Rajdhani', 'Red Hat Display',
        'Righteous', 'Saira', 'Sen', 'Spectral', 'Teko', 'Vollkorn', 'Yanone Kaffeesatz',
        'Zeyada', 'Amatic SC', 'Archivo Black', 'Asap', 'Assistant', 'Bangers',
        'BioRhyme', 'Cairo', 'Cardo', 'Chivo', 'Concert One', 'Cormorant',
        'Cousine', 'DM Serif Display', 'DM Serif Text', 'Dela Gothic One',
        'El Messiri', 'Encode Sans', 'Eczar', 'Fahkwang', 'Gelasio'
    ],
    // System fonts that don't need loading
    system: [
        { name: 'SF Pro Display', value: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'" },
        { name: 'SF Pro Rounded', value: "'SF Pro Rounded', -apple-system" },
        { name: 'Helvetica Neue', value: "'Helvetica Neue', Helvetica" },
        { name: 'Avenir Next', value: "'Avenir Next', Avenir" },
        { name: 'Georgia', value: "Georgia, serif" },
        { name: 'Arial', value: "Arial, sans-serif" },
        { name: 'Times New Roman', value: "'Times New Roman', serif" },
        { name: 'Courier New', value: "'Courier New', monospace" },
        { name: 'Verdana', value: "Verdana, sans-serif" },
        { name: 'Trebuchet MS', value: "'Trebuchet MS', sans-serif" }
    ],
    // Cache for all Google Fonts (loaded on demand)
    allFonts: null
};

// Load a Google Font dynamically
async function loadGoogleFont(fontName) {
    // Check if it's a system font
    const isSystem = googleFonts.system.some(f => f.name === fontName);
    if (isSystem) return;

    // If already loaded, just ensure the current weight is available
    if (googleFonts.loaded.has(fontName)) {
        const text = getTextSettings();
        const weight = text.headlineWeight || '600';
        try {
            await document.fonts.load(`${weight} 16px "${fontName}"`);
        } catch (e) {
            // Font already loaded, weight might not exist but that's ok
        }
        return;
    }

    // If currently loading, wait for it
    if (googleFonts.loading.has(fontName)) {
        // Wait a bit and check again
        await new Promise(resolve => setTimeout(resolve, 100));
        if (googleFonts.loading.has(fontName)) {
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        return;
    }

    googleFonts.loading.add(fontName);

    try {
        const link = document.createElement('link');
        link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName)}:wght@300;400;500;600;700;800;900&display=swap`;
        link.rel = 'stylesheet';

        // Wait for stylesheet to load first
        await new Promise((resolve, reject) => {
            link.onload = resolve;
            link.onerror = reject;
            document.head.appendChild(link);
        });

        // Wait for the font to actually load with the required weights
        const text = getTextSettings();
        const headlineWeight = text.headlineWeight || '600';
        const subheadlineWeight = text.subheadlineWeight || '400';

        // Load all weights we might need
        await Promise.all([
            document.fonts.load(`400 16px "${fontName}"`),
            document.fonts.load(`${headlineWeight} 16px "${fontName}"`),
            document.fonts.load(`${subheadlineWeight} 16px "${fontName}"`)
        ]);

        googleFonts.loaded.add(fontName);
        googleFonts.loading.delete(fontName);
    } catch (error) {
        console.warn(`Failed to load font: ${fontName}`, error);
        googleFonts.loading.delete(fontName);
    }
}

// Fetch all Google Fonts from the API (cached)
async function fetchAllGoogleFonts() {
    if (googleFonts.allFonts) {
        return googleFonts.allFonts;
    }

    try {
        // Try to fetch from Google Fonts API v2
        // API key is optional - the API works without it but has lower rate limits
        const apiKey = state.settings?.googleFontsApiKey || '';
        const url = new URL('https://www.googleapis.com/webfonts/v1/webfonts');
        url.searchParams.set('sort', 'popularity');
        if (apiKey) {
            url.searchParams.set('key', apiKey);
        }
        
        try {
            const response = await fetch(url);
            if (response.ok) {
                const data = await response.json();
                if (data.items && data.items.length > 0) {
                    // Extract font family names from API response
                    googleFonts.allFonts = data.items.map(font => font.family);
                    console.log(`Loaded ${googleFonts.allFonts.length} fonts from Google Fonts API`);
                    return googleFonts.allFonts;
                }
            } else if (response.status === 429) {
                console.warn('Google Fonts API rate limit reached, using fallback font list');
            } else {
                console.warn(`Google Fonts API returned status ${response.status}, using fallback font list`);
            }
        } catch (apiError) {
            console.warn('Failed to fetch from Google Fonts API, using fallback font list:', apiError);
        }

        // Fallback to curated list of 1000+ popular fonts
        // This list covers the most commonly used fonts on Google Fonts
        googleFonts.allFonts = [
            ...googleFonts.popular,
            'ABeeZee', 'Abel', 'Abhaya Libre', 'Abril Fatface', 'Aclonica', 'Acme',
            'Actor', 'Adamina', 'Advent Pro', 'Aguafina Script', 'Akronim', 'Aladin',
            'Aldrich', 'Alef', 'Alegreya', 'Alegreya Sans', 'Alegreya Sans SC', 'Alex Brush',
            'Alfa Slab One', 'Alice', 'Alike', 'Alike Angular', 'Allan', 'Allerta',
            'Allison', 'Allura', 'Almendra', 'Amaranth', 'Amatic SC', 'Amethysta',
            'Amiko', 'Amiri', 'Amita', 'Anaheim', 'Andada', 'Andika', 'Angkor',
            'Annie Use Your Telescope', 'Anonymous Pro', 'Antic', 'Antic Didone',
            'Antonio', 'Arapey', 'Arbutus', 'Arbutus Slab', 'Architects Daughter',
            'Archivo Narrow', 'Aref Ruqaa', 'Arima Madurai', 'Arvo', 'Asap Condensed',
            'Asar', 'Asset', 'Astloch', 'Asul', 'Athiti', 'Atkinson Hyperlegible',
            'Atomic Age', 'Aubrey', 'Audiowide', 'Autour One', 'Average', 'Average Sans',
            'Averia Gruesa Libre', 'Averia Libre', 'Averia Sans Libre', 'Averia Serif Libre',
            'B612', 'B612 Mono', 'Bad Script', 'Bahiana', 'Bahianita', 'Bai Jamjuree',
            'Baloo', 'Baloo 2', 'Balsamiq Sans', 'Balthazar', 'Baskervville',
            'Battambang', 'Baumans', 'Bellefair', 'Belleza', 'Bellota', 'Bellota Text',
            'BenchNine', 'Bentham', 'Berkshire Swash', 'Beth Ellen', 'Bevan',
            'Big Shoulders Display', 'Big Shoulders Text', 'Bigelow Rules', 'Bigshot One',
            'Bilbo', 'Bilbo Swash Caps', 'Blinker', 'Bodoni Moda', 'Bokor', 'Bonbon',
            'Boogaloo', 'Bowlby One', 'Bowlby One SC', 'Brawler', 'Bree Serif',
            'Brygada 1918', 'Bubblegum Sans', 'Bubbler One', 'Buda', 'Buenard',
            'Bungee', 'Bungee Hairline', 'Bungee Inline', 'Bungee Outline', 'Bungee Shade',
            'Butcherman', 'Butterfly Kids', 'Cabin Condensed', 'Cabin Sketch', 'Caesar Dressing',
            'Cagliostro', 'Caladea', 'Calistoga', 'Calligraffitti', 'Cambay', 'Cambo',
            'Candal', 'Cantarell', 'Cantata One', 'Cantora One', 'Capriola', 'Cardo',
            'Carme', 'Carrois Gothic', 'Carrois Gothic SC', 'Carter One', 'Castoro',
            'Caveat', 'Caveat Brush', 'Cedarville Cursive', 'Ceviche One', 'Chakra Petch',
            'Changa', 'Changa One', 'Chango', 'Charm', 'Charmonman', 'Chathura',
            'Chau Philomene One', 'Chela One', 'Chelsea Market', 'Chenla', 'Cherry Cream Soda',
            'Cherry Swash', 'Chewy', 'Chicle', 'Chilanka', 'Chonburi', 'Cinzel',
            'Cinzel Decorative', 'Clicker Script', 'Coda', 'Coda Caption', 'Codystar',
            'Coiny', 'Combo', 'Comforter', 'Comforter Brush', 'Comic Neue', 'Coming Soon',
            'Commissioner', 'Condiment', 'Content', 'Contrail One', 'Convergence',
            'Cookie', 'Copse', 'Corben', 'Corinthia', 'Cormorant Infant', 'Cormorant SC',
            'Cormorant Unicase', 'Cormorant Upright', 'Courgette', 'Courier Prime',
            'Covered By Your Grace', 'Crafty Girls', 'Creepster', 'Crete Round',
            'Crimson Pro', 'Croissant One', 'Crushed', 'Cuprum', 'Cute Font',
            'Cutive', 'Cutive Mono', 'Damion', 'Dangrek', 'Darker Grotesque',
            'David Libre', 'Dawning of a New Day', 'Days One', 'Dekko', 'Delius',
            'Delius Swash Caps', 'Delius Unicase', 'Della Respira', 'Denk One',
            'Devonshire', 'Dhurjati', 'Didact Gothic', 'Diplomata', 'Diplomata SC',
            'Do Hyeon', 'Dokdo', 'Domine', 'Donegal One', 'Dongle', 'Doppio One',
            'Dorsa', 'Droid Sans', 'Droid Sans Mono', 'Droid Serif', 'Duru Sans',
            'Dynalight', 'Eagle Lake', 'East Sea Dokdo', 'Eater', 'Economica',
            'Eczar', 'Edu NSW ACT Foundation', 'Edu QLD Beginner', 'Edu SA Beginner',
            'Edu TAS Beginner', 'Edu VIC WA NT Beginner', 'Electrolize', 'Elsie',
            'Elsie Swash Caps', 'Emblema One', 'Emilys Candy', 'Encode Sans Condensed',
            'Encode Sans Expanded', 'Encode Sans Semi Condensed', 'Encode Sans Semi Expanded',
            'Engagement', 'Englebert', 'Enriqueta', 'Ephesis', 'Epilogue', 'Erica One',
            'Esteban', 'Estonia', 'Euphoria Script', 'Ewert', 'Exo', 'Expletus Sans',
            'Explora', 'Fahkwang', 'Fanwood Text', 'Farro', 'Farsan', 'Fascinate',
            'Fascinate Inline', 'Faster One', 'Fasthand', 'Fauna One', 'Faustina',
            'Federant', 'Federo', 'Felipa', 'Fenix', 'Festive', 'Finger Paint',
            'Fira Sans Condensed', 'Fira Sans Extra Condensed', 'Fjalla One', 'Fjord One',
            'Flamenco', 'Flavors', 'Fleur De Leah', 'Flow Block', 'Flow Circular',
            'Flow Rounded', 'Fondamento', 'Fontdiner Swanky', 'Forum', 'Francois One',
            'Frank Ruhl Libre', 'Fraunces', 'Freckle Face', 'Fredericka the Great',
            'Fredoka', 'Fredoka One', 'Freehand', 'Fresca', 'Frijole', 'Fruktur',
            'Fugaz One', 'Fuggles', 'Fuzzy Bubbles', 'GFS Didot', 'GFS Neohellenic',
            'Gabriela', 'Gaegu', 'Gafata', 'Galada', 'Galdeano', 'Galindo', 'Gamja Flower',
            'Gayathri', 'Gelasio', 'Gemunu Libre', 'Genos', 'Gentium Basic', 'Gentium Book Basic',
            'Gentium Book Plus', 'Gentium Plus', 'Geo', 'Georama', 'Geostar', 'Geostar Fill',
            'Germania One', 'Gideon Roman', 'Gidugu', 'Gilda Display', 'Girassol',
            'Give You Glory', 'Glass Antiqua', 'Glegoo', 'Gloria Hallelujah', 'Glory',
            'Gluten', 'Goblin One', 'Gochi Hand', 'Goldman', 'Gorditas', 'Gothic A1',
            'Gotu', 'Goudy Bookletter 1911', 'Gowun Batang', 'Gowun Dodum', 'Graduate',
            'Grand Hotel', 'Grandstander', 'Grape Nuts', 'Gravitas One', 'Great Vibes',
            'Grechen Fuemen', 'Grenze', 'Grenze Gotisch', 'Grey Qo', 'Griffy', 'Gruppo',
            'Gudea', 'Gugi', 'Gupter', 'Gurajada', 'Gwendolyn', 'Habibi', 'Hachi Maru Pop',
            'Hahmlet', 'Halant', 'Hammersmith One', 'Hanalei', 'Hanalei Fill', 'Handlee',
            'Hanuman', 'Happy Monkey', 'Harmattan', 'Headland One', 'Hepta Slab',
            'Herr Von Muellerhoff', 'Hi Melody', 'Hina Mincho', 'Hind Guntur', 'Hind Madurai',
            'Hind Siliguri', 'Hind Vadodara', 'Holtwood One SC', 'Homemade Apple', 'Homenaje',
            'Hubballi', 'Hurricane', 'IBM Plex Mono', 'IBM Plex Sans Condensed', 'IBM Plex Serif',
            'IM Fell DW Pica', 'IM Fell DW Pica SC', 'IM Fell Double Pica', 'IM Fell Double Pica SC',
            'IM Fell English', 'IM Fell English SC', 'IM Fell French Canon', 'IM Fell French Canon SC',
            'IM Fell Great Primer', 'IM Fell Great Primer SC', 'Ibarra Real Nova', 'Iceberg',
            'Iceland', 'Imbue', 'Imperial Script', 'Imprima', 'Inconsolata', 'Inder', 'Ingrid Darling',
            'Inika', 'Inknut Antiqua', 'Inria Sans', 'Inria Serif', 'Inspiration', 'Inter Tight',
            'Irish Grover', 'Island Moments', 'Istok Web', 'Italiana', 'Italianno', 'Itim',
            'Jacques Francois', 'Jacques Francois Shadow', 'Jaldi', 'JetBrains Mono', 'Jim Nightshade',
            'Joan', 'Jockey One', 'Jolly Lodger', 'Jomhuria', 'Jomolhari', 'Josefin Slab',
            'Joti One', 'Jua', 'Judson', 'Julee', 'Julius Sans One', 'Junge', 'Jura',
            'Just Another Hand', 'Just Me Again Down Here', 'K2D', 'Kadwa', 'Kaisei Decol',
            'Kaisei HarunoUmi', 'Kaisei Opti', 'Kaisei Tokumin', 'Kalam', 'Kameron', 'Kanit',
            'Kantumruy', 'Kantumruy Pro', 'Karantina', 'Karla', 'Karma', 'Katibeh', 'Kaushan Script',
            'Kavivanar', 'Kavoon', 'Kdam Thmor Pro', 'Keania One', 'Kelly Slab', 'Kenia',
            'Khand', 'Khmer', 'Khula', 'Kings', 'Kirang Haerang', 'Kite One', 'Kiwi Maru',
            'Klee One', 'Knewave', 'KoHo', 'Kodchasan', 'Koh Santepheap', 'Kolker Brush',
            'Kosugi', 'Kosugi Maru', 'Kotta One', 'Koulen', 'Kranky', 'Kreon', 'Kristi',
            'Krona One', 'Krub', 'Kufam', 'Kulim Park', 'Kumar One', 'Kumar One Outline',
            'Kumbh Sans', 'Kurale', 'La Belle Aurore', 'Lacquer', 'Laila', 'Lakki Reddy',
            'Lalezar', 'Lancelot', 'Langar', 'Lateef', 'League Gothic', 'League Script',
            'League Spartan', 'Leckerli One', 'Ledger', 'Lekton', 'Lemon', 'Lemonada',
            'Lexend Deca', 'Lexend Exa', 'Lexend Giga', 'Lexend Mega', 'Lexend Peta',
            'Lexend Tera', 'Lexend Zetta', 'Libre Barcode 128', 'Libre Barcode 128 Text',
            'Libre Barcode 39', 'Libre Barcode 39 Extended', 'Libre Barcode 39 Extended Text',
            'Libre Barcode 39 Text', 'Libre Barcode EAN13 Text', 'Libre Bodoni', 'Libre Caslon Display',
            'Libre Caslon Text', 'Life Savers', 'Lilita One', 'Lily Script One', 'Limelight',
            'Linden Hill', 'Literata', 'Liu Jian Mao Cao', 'Livvic', 'Lobster', 'Lobster Two',
            'Londrina Outline', 'Londrina Shadow', 'Londrina Sketch', 'Londrina Solid',
            'Long Cang', 'Lora', 'Love Light', 'Love Ya Like A Sister', 'Loved by the King',
            'Lovers Quarrel', 'Luckiest Guy', 'Lusitana', 'Lustria', 'Luxurious Roman',
            'Luxurious Script', 'M PLUS 1', 'M PLUS 1 Code', 'M PLUS 1p', 'M PLUS 2',
            'M PLUS Code Latin', 'M PLUS Rounded 1c', 'Ma Shan Zheng', 'Macondo', 'Macondo Swash Caps',
            'Mada', 'Magra', 'Maiden Orange', 'Maitree', 'Major Mono Display', 'Mako', 'Mali',
            'Mallanna', 'Mandali', 'Manjari', 'Mansalva', 'Manuale', 'Marcellus', 'Marcellus SC',
            'Marck Script', 'Margarine', 'Markazi Text', 'Marko One', 'Marmelad', 'Martel',
            'Martel Sans', 'Marvel', 'Mate', 'Mate SC', 'Material Icons', 'Material Icons Outlined',
            'Material Icons Round', 'Material Icons Sharp', 'Material Icons Two Tone', 'Material Symbols Outlined',
            'Material Symbols Rounded', 'Material Symbols Sharp', 'Maven Pro', 'McLaren', 'Mea Culpa',
            'Meddon', 'MedievalSharp', 'Medula One', 'Meera Inimai', 'Megrim', 'Meie Script',
            'Meow Script', 'Merienda', 'Merienda One', 'Merriweather Sans', 'Metal', 'Metal Mania',
            'Metamorphous', 'Metrophobic', 'Michroma', 'Milonga', 'Miltonian', 'Miltonian Tattoo',
            'Mina', 'Miniver', 'Miriam Libre', 'Mirza', 'Miss Fajardose', 'Mitr', 'Mochiy Pop One',
            'Mochiy Pop P One', 'Modak', 'Modern Antiqua', 'Mogra', 'Mohave', 'Molengo', 'Molle',
            'Monda', 'Monofett', 'Monoton', 'Monsieur La Doulaise', 'Montaga', 'Montagu Slab',
            'MonteCarlo', 'Montez', 'Montserrat Alternates', 'Montserrat Subrayada', 'Moo Lah Lah',
            'Moon Dance', 'Moul', 'Moulpali', 'Mountains of Christmas', 'Mouse Memoirs', 'Mr Bedfort',
            'Mr Dafoe', 'Mr De Haviland', 'Mrs Saint Delafield', 'Mrs Sheppards', 'Ms Madi', 'Mukta Mahee',
            'Mukta Malar', 'Mukta Vaani', 'Muli', 'Murecho', 'MuseoModerno', 'My Soul', 'Mystery Quest',
            'NTR', 'Nanum Brush Script', 'Nanum Gothic Coding', 'Nanum Myeongjo', 'Nanum Pen Script',
            'Neonderthaw', 'Nerko One', 'Neucha', 'Neuton', 'New Rocker', 'New Tegomin', 'News Cycle',
            'Newsreader', 'Niconne', 'Niramit', 'Nixie One', 'Nobile', 'Nokora', 'Norican', 'Nosifer',
            'Notable', 'Nothing You Could Do', 'Noticia Text', 'Noto Color Emoji', 'Noto Emoji',
            'Noto Kufi Arabic', 'Noto Music', 'Noto Naskh Arabic', 'Noto Nastaliq Urdu', 'Noto Rashi Hebrew',
            'Noto Sans Arabic', 'Noto Sans Bengali', 'Noto Sans Devanagari', 'Noto Sans Display',
            'Noto Sans Georgian', 'Noto Sans Hebrew', 'Noto Sans HK', 'Noto Sans JP', 'Noto Sans KR',
            'Noto Sans Mono', 'Noto Sans SC', 'Noto Sans TC', 'Noto Sans Thai', 'Noto Serif',
            'Noto Serif Bengali', 'Noto Serif Devanagari', 'Noto Serif Display', 'Noto Serif Georgian',
            'Noto Serif Hebrew', 'Noto Serif JP', 'Noto Serif KR', 'Noto Serif SC', 'Noto Serif TC',
            'Noto Serif Thai', 'Nova Cut', 'Nova Flat', 'Nova Mono', 'Nova Oval', 'Nova Round',
            'Nova Script', 'Nova Slim', 'Nova Square', 'Numans', 'Nunito', 'Nunito Sans', 'Nuosu SIL',
            'Odibee Sans', 'Odor Mean Chey', 'Offside', 'Oi', 'Old Standard TT', 'Oldenburg', 'Ole',
            'Oleo Script', 'Oleo Script Swash Caps', 'Oooh Baby', 'Open Sans Condensed', 'Oranienbaum',
            'Orbit', 'Orbitron', 'Oregano', 'Orelega One', 'Orienta', 'Original Surfer', 'Oswald',
            'Otomanopee One', 'Outfit', 'Over the Rainbow', 'Overlock', 'Overlock SC', 'Overpass',
            'Overpass Mono', 'Ovo', 'Oxanium', 'Oxygen Mono', 'PT Mono', 'PT Sans Caption',
            'PT Sans Narrow', 'PT Serif', 'PT Serif Caption', 'Pacifico', 'Padauk', 'Padyakke Expanded One',
            'Palanquin', 'Palanquin Dark', 'Palette Mosaic', 'Pangolin', 'Paprika', 'Parisienne',
            'Passero One', 'Passion One', 'Passions Conflict', 'Pathway Gothic One', 'Patrick Hand',
            'Patrick Hand SC', 'Pattaya', 'Patua One', 'Pavanam', 'Paytone One', 'Peddana',
            'Peralta', 'Permanent Marker', 'Petemoss', 'Petit Formal Script', 'Petrona', 'Phetsarath',
            'Philosopher', 'Piazzolla', 'Piedra', 'Pinyon Script', 'Pirata One', 'Plaster', 'Play',
            'Playball', 'Playfair Display SC', 'Podkova', 'Poiret One', 'Poller One', 'Poly', 'Pompiere',
            'Pontano Sans', 'Poor Story', 'Poppins', 'Port Lligat Sans', 'Port Lligat Slab', 'Potta One',
            'Pragati Narrow', 'Praise', 'Prata', 'Preahvihear', 'Press Start 2P', 'Pridi', 'Princess Sofia',
            'Prociono', 'Prompt', 'Prosto One', 'Proza Libre', 'Public Sans', 'Puppies Play', 'Puritan',
            'Purple Purse', 'Qahiri', 'Quando', 'Quantico', 'Quattrocento', 'Quattrocento Sans', 'Questrial',
            'Quicksand', 'Quintessential', 'Qwigley', 'Qwitcher Grypen', 'Racing Sans One', 'Radio Canada',
            'Radley', 'Rajdhani', 'Rakkas', 'Raleway Dots', 'Ramabhadra', 'Ramaraja', 'Rambla', 'Rammetto One',
            'Rampart One', 'Ranchers', 'Rancho', 'Ranga', 'Rasa', 'Rationale', 'Ravi Prakash', 'Readex Pro',
            'Recursive', 'Red Hat Mono', 'Red Hat Text', 'Red Rose', 'Redacted', 'Redacted Script', 'Redressed',
            'Reem Kufi', 'Reenie Beanie', 'Reggae One', 'Revalia', 'Rhodium Libre', 'Ribeye', 'Ribeye Marrow',
            'Righteous', 'Risque', 'Road Rage', 'Roboto Flex', 'Rochester', 'Rock Salt', 'RocknRoll One',
            'Rokkitt', 'Romanesco', 'Ropa Sans', 'Rosario', 'Rosarivo', 'Rouge Script', 'Rowdies', 'Rozha One',
            'Rubik Beastly', 'Rubik Bubbles', 'Rubik Burned', 'Rubik Dirt', 'Rubik Distressed', 'Rubik Glitch',
            'Rubik Marker Hatch', 'Rubik Maze', 'Rubik Microbe', 'Rubik Mono One', 'Rubik Moonrocks',
            'Rubik Puddles', 'Rubik Wet Paint', 'Ruda', 'Rufina', 'Ruge Boogie', 'Ruluko', 'Rum Raisin',
            'Ruslan Display', 'Russo One', 'Ruthie', 'Rye', 'STIX Two Math', 'STIX Two Text', 'Sacramento',
            'Sahitya', 'Sail', 'Saira Condensed', 'Saira Extra Condensed', 'Saira Semi Condensed', 'Saira Stencil One',
            'Salsa', 'Sanchez', 'Sancreek', 'Sansita', 'Sansita Swashed', 'Sarabun', 'Sarala', 'Sarina', 'Sarpanch',
            'Sassy Frass', 'Satisfy', 'Sawarabi Gothic', 'Sawarabi Mincho', 'Scada', 'Scheherazade New', 'Schoolbell',
            'Scope One', 'Seaweed Script', 'Secular One', 'Sedgwick Ave', 'Sedgwick Ave Display', 'Sen',
            'Send Flowers', 'Sevillana', 'Seymour One', 'Shadows Into Light Two', 'Shalimar', 'Shanti',
            'Share', 'Share Tech', 'Share Tech Mono', 'Shippori Antique', 'Shippori Antique B1', 'Shippori Mincho',
            'Shippori Mincho B1', 'Shizuru', 'Shojumaru', 'Short Stack', 'Shrikhand', 'Siemreap', 'Sigmar One',
            'Signika Negative', 'Silkscreen', 'Simonetta', 'Single Day', 'Sintony', 'Sirin Stencil', 'Six Caps',
            'Skranji', 'Slabo 13px', 'Slackey', 'Smokum', 'Smooch', 'Smooch Sans', 'Smythe', 'Sniglet',
            'Snippet', 'Snowburst One', 'Sofadi One', 'Sofia', 'Sofia Sans', 'Sofia Sans Condensed',
            'Sofia Sans Extra Condensed', 'Sofia Sans Semi Condensed', 'Solitreo', 'Solway', 'Song Myung',
            'Sophia', 'Sora', 'Sorts Mill Goudy', 'Source Code Pro', 'Source Sans 3', 'Source Serif 4',
            'Source Serif Pro', 'Space Mono', 'Spartan', 'Special Elite', 'Spectral SC', 'Spicy Rice',
            'Spinnaker', 'Spirax', 'Splash', 'Spline Sans', 'Spline Sans Mono', 'Squada One', 'Square Peg',
            'Sree Krushnadevaraya', 'Sriracha', 'Srisakdi', 'Staatliches', 'Stalemate', 'Stalinist One',
            'Stardos Stencil', 'Stick', 'Stick No Bills', 'Stint Ultra Condensed', 'Stint Ultra Expanded',
            'Stoke', 'Strait', 'Style Script', 'Stylish', 'Sue Ellen Francisco', 'Suez One', 'Sulphur Point',
            'Sumana', 'Sunflower', 'Sunshiney', 'Supermercado One', 'Sura', 'Suranna', 'Suravaram', 'Suwannaphum',
            'Swanky and Moo Moo', 'Syncopate', 'Syne', 'Syne Mono', 'Syne Tactile', 'Tajawal', 'Tangerine',
            'Tapestry', 'Taprom', 'Tauri', 'Taviraj', 'Teko', 'Telex', 'Tenali Ramakrishna', 'Tenor Sans',
            'Text Me One', 'Texturina', 'Thasadith', 'The Girl Next Door', 'The Nautigal', 'Tienne', 'Tillana',
            'Tilt Neon', 'Tilt Prism', 'Tilt Warp', 'Timmana', 'Tinos', 'Tiro Bangla', 'Tiro Devanagari Hindi',
            'Tiro Devanagari Marathi', 'Tiro Devanagari Sanskrit', 'Tiro Gurmukhi', 'Tiro Kannada', 'Tiro Tamil',
            'Tiro Telugu', 'Titan One', 'Trade Winds', 'Train One', 'Trirong', 'Trispace', 'Trocchi',
            'Trochut', 'Truculenta', 'Trykker', 'Tulpen One', 'Turret Road', 'Twinkle Star', 'Ubuntu Condensed',
            'Ubuntu Mono', 'Uchen', 'Ultra', 'Uncial Antiqua', 'Underdog', 'Unica One', 'UnifrakturCook',
            'UnifrakturMaguntia', 'Unkempt', 'Unlock', 'Unna', 'Updock', 'Urbanist', 'Varta', 'Vast Shadow',
            'Vazirmatn', 'Vesper Libre', 'Viaoda Libre', 'Vibes', 'Vibur', 'Vidaloka', 'Viga', 'Voces',
            'Volkhov', 'Vollkorn SC', 'Voltaire', 'Vujahday Script', 'Waiting for the Sunrise', 'Wallpoet',
            'Walter Turncoat', 'Warnes', 'Water Brush', 'Waterfall', 'Wellfleet', 'Wendy One', 'Whisper',
            'WindSong', 'Wire One', 'Wix Madefor Display', 'Wix Madefor Text', 'Work Sans', 'Xanh Mono',
            'Yaldevi', 'Yanone Kaffeesatz', 'Yantramanav', 'Yatra One', 'Yellowtail', 'Yeon Sung', 'Yeseva One',
            'Yesteryear', 'Yomogi', 'Yrsa', 'Ysabeau', 'Ysabeau Infant', 'Ysabeau Office', 'Ysabeau SC',
            'Yuji Boku', 'Yuji Hentaigana Akari', 'Yuji Hentaigana Akebono', 'Yuji Mai', 'Yuji Syuku',
            'Yusei Magic', 'ZCOOL KuaiLe', 'ZCOOL QingKe HuangYou', 'ZCOOL XiaoWei', 'Zen Antique',
            'Zen Antique Soft', 'Zen Dots', 'Zen Kaku Gothic Antique', 'Zen Kaku Gothic New', 'Zen Kurenaido',
            'Zen Loop', 'Zen Maru Gothic', 'Zen Old Mincho', 'Zen Tokyo Zoo', 'Zeyada', 'Zhi Mang Xing',
            'Zilla Slab Highlight'
        ];
        // Remove duplicates
        googleFonts.allFonts = [...new Set(googleFonts.allFonts)].sort();
        return googleFonts.allFonts;
    } catch (error) {
        console.error('Failed to load font list:', error);
        return googleFonts.popular;
    }
}

// Font picker state - separate state for each picker
const fontPickerState = {
    headline: { category: 'popular', search: '' },
    subheadline: { category: 'popular', search: '' },
    element: { category: 'popular', search: '' }
};

// Initialize all font pickers
function initFontPicker() {
    initSingleFontPicker('headline', {
        picker: 'font-picker',
        trigger: 'font-picker-trigger',
        dropdown: 'font-picker-dropdown',
        search: 'font-search',
        list: 'font-picker-list',
        preview: 'font-picker-preview',
        hidden: 'headline-font',
        stateKey: 'headlineFont'
    });

    initSingleFontPicker('subheadline', {
        picker: 'subheadline-font-picker',
        trigger: 'subheadline-font-picker-trigger',
        dropdown: 'subheadline-font-picker-dropdown',
        search: 'subheadline-font-search',
        list: 'subheadline-font-picker-list',
        preview: 'subheadline-font-picker-preview',
        hidden: 'subheadline-font',
        stateKey: 'subheadlineFont'
    });

    initSingleFontPicker('element', {
        picker: 'element-font-picker',
        trigger: 'element-font-picker-trigger',
        dropdown: 'element-font-picker-dropdown',
        search: 'element-font-search',
        list: 'element-font-picker-list',
        preview: 'element-font-picker-preview',
        hidden: 'element-font',
        stateKey: 'font',
        getFont: () => { const el = getSelectedElement(); return el ? el.font : ''; },
        setFont: (value) => { if (selectedElementId) setElementProperty(selectedElementId, 'font', value); }
    });
}

// Initialize a single font picker instance
function initSingleFontPicker(pickerId, ids) {
    const trigger = document.getElementById(ids.trigger);
    const dropdown = document.getElementById(ids.dropdown);
    const searchInput = document.getElementById(ids.search);
    const picker = document.getElementById(ids.picker);

    if (!trigger || !dropdown) return;

    // Toggle dropdown
    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        // Close other font picker dropdowns
        document.querySelectorAll('.font-picker-dropdown.open').forEach(d => {
            if (d.id !== ids.dropdown) d.classList.remove('open');
        });
        dropdown.classList.toggle('open');
        if (dropdown.classList.contains('open')) {
            searchInput.focus();
            renderFontList(pickerId, ids);
        }
    });

    // Close dropdown when clicking outside
    document.addEventListener('click', (e) => {
        if (!e.target.closest(`#${ids.picker}`)) {
            dropdown.classList.remove('open');
        }
    });

    // Search input
    searchInput.addEventListener('input', (e) => {
        fontPickerState[pickerId].search = e.target.value.toLowerCase();
        renderFontList(pickerId, ids);
    });

    // Prevent dropdown close when clicking inside
    dropdown.addEventListener('click', (e) => {
        e.stopPropagation();
    });

    // Category buttons
    const categoryButtons = picker.querySelectorAll('.font-category');
    categoryButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            categoryButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            fontPickerState[pickerId].category = btn.dataset.category;
            renderFontList(pickerId, ids);
        });
    });

    // Initial render
    renderFontList(pickerId, ids);
}

// Render the font list for a specific picker
async function renderFontList(pickerId, ids) {
    const fontList = document.getElementById(ids.list);
    if (!fontList) return;

    const pickerState = fontPickerState[pickerId];
    let fonts = [];
    const currentFont = ids.getFont ? ids.getFont() : getTextSettings()[ids.stateKey];

    if (pickerState.category === 'system') {
        fonts = googleFonts.system.map(f => ({
            name: f.name,
            value: f.value,
            category: 'system'
        }));
    } else if (pickerState.category === 'popular') {
        fonts = googleFonts.popular.map(name => ({
            name,
            value: `'${name}', sans-serif`,
            category: 'google'
        }));
    } else {
        // All fonts
        const allFonts = await fetchAllGoogleFonts();
        fonts = [
            ...googleFonts.system.map(f => ({
                name: f.name,
                value: f.value,
                category: 'system'
            })),
            ...allFonts.map(name => ({
                name,
                value: `'${name}', sans-serif`,
                category: 'google'
            }))
        ];
    }

    // Filter by search
    if (pickerState.search) {
        fonts = fonts.filter(f => f.name.toLowerCase().includes(pickerState.search));
    }

    // Limit to prevent performance issues
    const displayFonts = fonts.slice(0, 100);

    if (displayFonts.length === 0) {
        fontList.innerHTML = '<div class="font-picker-empty">' + t('No fonts found') + '</div>';
        return;
    }

    fontList.innerHTML = displayFonts.map(font => {
        const isSelected = currentFont && (currentFont.includes(font.name) || currentFont === font.value);
        const isLoaded = font.category === 'system' || googleFonts.loaded.has(font.name);
        const isLoading = googleFonts.loading.has(font.name);

        return `
            <div class="font-option ${isSelected ? 'selected' : ''}"
                 data-font-name="${font.name}"
                 data-font-value="${font.value}"
                 data-font-category="${font.category}">
                <span class="font-option-name" style="font-family: ${isLoaded ? font.value : 'inherit'}">${font.name}</span>
                ${isLoading ? '<span class="font-option-loading">' + t('Loading...') + '</span>' :
                `<span class="font-option-category">${font.category}</span>`}
            </div>
        `;
    }).join('');

    // Add click handlers
    fontList.querySelectorAll('.font-option').forEach(option => {
        option.addEventListener('click', async () => {
            const fontName = option.dataset.fontName;
            const fontValue = option.dataset.fontValue;
            const fontCategory = option.dataset.fontCategory;

            // Load Google Font if needed
            if (fontCategory === 'google') {
                option.querySelector('.font-option-category').textContent = t('Loading...');
                option.querySelector('.font-option-category').classList.add('font-option-loading');
                await loadGoogleFont(fontName);
                option.querySelector('.font-option-name').style.fontFamily = fontValue;
                option.querySelector('.font-option-category').textContent = 'google';
                option.querySelector('.font-option-category').classList.remove('font-option-loading');
            }

            // Update state
            document.getElementById(ids.hidden).value = fontValue;
            if (ids.setFont) {
                ids.setFont(fontValue);
            } else {
                setTextValue(ids.stateKey, fontValue);
            }

            // Update preview
            const preview = document.getElementById(ids.preview);
            preview.textContent = fontName;
            preview.style.fontFamily = fontValue;

            // Update selection in list
            fontList.querySelectorAll('.font-option').forEach(opt => opt.classList.remove('selected'));
            option.classList.add('selected');

            // Close dropdown
            document.getElementById(ids.dropdown).classList.remove('open');

            updateCanvas();
        });

        // Preload font on hover for better UX
        option.addEventListener('mouseenter', () => {
            const fontName = option.dataset.fontName;
            const fontCategory = option.dataset.fontCategory;
            if (fontCategory === 'google' && !googleFonts.loaded.has(fontName)) {
                loadGoogleFont(fontName).then(() => {
                    option.querySelector('.font-option-name').style.fontFamily = option.dataset.fontValue;
                });
            }
        });
    });
}

// Update font picker preview from state
function updateFontPickerPreview() {
    updateSingleFontPickerPreview('headline-font', 'font-picker-preview', 'headlineFont');
    updateSingleFontPickerPreview('subheadline-font', 'subheadline-font-picker-preview', 'subheadlineFont');
}

function updateSingleFontPickerPreview(hiddenId, previewId, stateKey) {
    const preview = document.getElementById(previewId);
    const hiddenInput = document.getElementById(hiddenId);
    if (!preview || !hiddenInput) return;

    const text = getTextSettings();
    const fontValue = text[stateKey];
    if (!fontValue) return;

    hiddenInput.value = fontValue;

    // Extract font name from value
    let fontName = 'SF Pro Display';
    const systemFont = googleFonts.system.find(f => f.value === fontValue);
    if (systemFont) {
        fontName = systemFont.name;
    } else {
        // Try to extract from Google Font value like "'Roboto', sans-serif"
        const match = fontValue.match(/'([^']+)'/);
        if (match) {
            fontName = match[1];
            // Load the font if it's a Google Font
            loadGoogleFont(fontName);
        }
    }

    preview.textContent = fontName;
    preview.style.fontFamily = fontValue;
}

function updateElementFontPickerPreview(el) {
    const preview = document.getElementById('element-font-picker-preview');
    const hiddenInput = document.getElementById('element-font');
    if (!preview || !hiddenInput || !el) return;

    const fontValue = el.font;
    if (!fontValue) return;

    hiddenInput.value = fontValue;

    let fontName = 'SF Pro Display';
    const systemFont = googleFonts.system.find(f => f.value === fontValue);
    if (systemFont) {
        fontName = systemFont.name;
    } else {
        const match = fontValue.match(/'([^']+)'/);
        if (match) {
            fontName = match[1];
            loadGoogleFont(fontName);
        }
    }

    preview.textContent = fontName;
    preview.style.fontFamily = fontValue;
}

// Device dimensions
const deviceDimensions = {
    // Four App Store Connect iPhone screenshot classes (portrait)
    'iphone-di-large': { width: 1320, height: 2868 },   // Dynamic Island (large)
    'iphone-di-medium': { width: 1206, height: 2622 },  // Dynamic Island (medium)
    'iphone-fid-large': { width: 1284, height: 2778 },  // Face ID (large)
    'iphone-fid-medium': { width: 1170, height: 2532 },  // Face ID (medium)
    'iphone-duo': { width: 2007, height: 2853 },         // Duo inner display
    'ipad-13': { width: 2064, height: 2752 },            // iPad 13"
    'ipad-12.9': { width: 2048, height: 2732 },           // iPad Pro 12.9"
    'ipad-11': { width: 1668, height: 2388 },
    'mac':        { width: 2560, height: 1600 },  // Mac (ASC 2560x1600)
    'apple-watch': { width: 416, height: 496 },   // Apple Watch 46mm
    'android-phone': { width: 1080, height: 1920 },
    'android-phone-hd': { width: 1440, height: 2560 },
    'android-tablet-7': { width: 1200, height: 1920 },
    'android-tablet-10': { width: 1600, height: 2560 },
    // macOS desktop resolutions (landscape)
    'macos-2880x1800': { width: 2880, height: 1800 },
    'macos-2560x1600': { width: 2560, height: 1600 },
    'macos-1440x900': { width: 1440, height: 900 },
    'macos-1280x800': { width: 1280, height: 800 },
    'web-og': { width: 1200, height: 630 },
    'web-twitter': { width: 1200, height: 675 },
    'web-hero': { width: 1920, height: 1080 },
    'web-feature': { width: 1024, height: 500 }
};

// Portrait/landscape sizes that look tablet-ish by aspect ratio but are
// iPhones (the folding Duo has a tall inner display).
function detectDeviceTypeFromDimensions(w, h) {
    const key = w + 'x' + h;
    if (key === '1398x2034' || key === '2034x1398' ||
        key === '2007x2853' || key === '2853x2007') {
        return 'iPhone';
    }
    if (key === '1280x800' || key === '800x1280') return 'Mac';
    if (key === '416x496' || key === '496x416') return 'Apple Watch';
    return w / h > 0.6 ? 'iPad' : 'iPhone';
}

// DOM elements
const canvas = document.getElementById('preview-canvas');
const ctx = canvas.getContext('2d');

// Deferred-work timers/flags, declared early: async callbacks (device
// frame manifest, capture image loads) can fire while the module is
// still evaluating and must not hit a temporal-dead-zone reference.
let _stateSaveTimer = null;
let _gridUnit = 16; // content-px spacing of the workspace dot grid
let _thumbRefreshTimer = null;
let _thumbRefreshSelectedOnly = false;
let _selectionOverlayRaf = 0;
let _selectionOverlayDrawing = false;
const previewStrip = document.querySelector('.preview-strip');
const canvasWrapper = document.getElementById('canvas-wrapper');


// Prevent browser back/forward gesture on the entire canvas area
canvasWrapper.addEventListener('wheel', (e) => {
    // Prevent horizontal scroll from triggering browser back/forward
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
    }
}, { passive: false });

let suppressSwitchModelUpdate = false;  // Flag to suppress updateCanvas from switchPhoneModel
const fileInput = document.getElementById('file-input');
const screenshotList = document.getElementById('screenshot-list');
const noScreenshot = document.getElementById('no-screenshot');

// IndexedDB for larger storage (can store hundreds of MB vs localStorage's 5-10MB)
let db = null;
const DB_NAME = 'AppStoreScreenshotGenerator';
const DB_VERSION = 3;
const PROJECTS_STORE = 'projects';
const META_STORE = 'meta';
const THUMBS_STORE = 'thumbs';

let currentProjectId = 'default';
let projects = [{ id: 'default', name: 'Default Project', screenshotCount: 0 }];

function openDatabase() {
    return new Promise((resolve, reject) => {
        try {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = (event) => {
                console.error('IndexedDB error:', event.target.error);
                // Continue without database
                resolve(null);
            };

            request.onsuccess = () => {
                db = request.result;
                resolve(db);
            };

            request.onupgradeneeded = (event) => {
                const database = event.target.result;

                // Delete old store if exists (from version 1)
                if (database.objectStoreNames.contains('state')) {
                    database.deleteObjectStore('state');
                }

                // Create projects store
                if (!database.objectStoreNames.contains(PROJECTS_STORE)) {
                    database.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
                }

                // Create meta store for project list and current project
                if (!database.objectStoreNames.contains(META_STORE)) {
                    database.createObjectStore(META_STORE, { keyPath: 'key' });
                }

                // Persisted sidebar thumbnails (v3): painted instantly on
                // the next launch, before captures/frames finish loading
                if (!database.objectStoreNames.contains(THUMBS_STORE)) {
                    database.createObjectStore(THUMBS_STORE);
                }
            };

            request.onblocked = () => {
                console.warn('Database upgrade blocked. Please close other tabs.');
                resolve(null);
            };
        } catch (e) {
            console.error('Failed to open IndexedDB:', e);
            resolve(null);
        }
    });
}

// Load project list and current project
async function loadProjectsMeta() {
    // One-time migration of the pre-rebrand meta key
    try {
        const legacy = localStorage.getItem('shotsunoProjectsMeta');
        if (legacy && !localStorage.getItem('deerworksProjectsMeta')) {
            localStorage.setItem('deerworksProjectsMeta', legacy);
            localStorage.removeItem('shotsunoProjectsMeta');
        }
    } catch (e) { /* storage unavailable */ }
    if (!db) return;

    return new Promise((resolve) => {
        try {
            const transaction = db.transaction([META_STORE], 'readonly');
            const store = transaction.objectStore(META_STORE);

            const projectsReq = store.get('projects');
            const currentReq = store.get('currentProject');

            transaction.oncomplete = () => {
                if (projectsReq.result) {
                    projects = projectsReq.result.value;
                }
                if (currentReq.result) {
                    currentProjectId = currentReq.result.value;
                }
                // Stale current id (closed project) or no projects at all
                if (!projects.some(p => p.id === currentProjectId)) {
                    currentProjectId = projects[0]?.id || null;
                }
                // One-time cleanup: legacy names carried an "(Imported)"
                // suffix from the old dedupe logic
                let renamed = false;
                projects.forEach(p => {
                    if (typeof p.name === 'string' && /\s*\(Imported\)$/.test(p.name)) {
                        p.name = p.name.replace(/\s*\(Imported\)$/, '');
                        renamed = true;
                    }
                });
                if (renamed) saveProjectsMeta();
                updateProjectSelector();
                resolve();
            };

            transaction.onerror = () => resolve();
        } catch (e) {
            resolve();
        }
    });
}

// Save project list and current project
// ===== File-backed projects (.deer) ==========================
// A project bound to a file keeps the file as the source of truth: every
// saveState() schedules an atomic write of the full project envelope.
const DEERWORKS_FORMAT = 'deerworks';
const DEERWORKS_VERSION = 1;
const PROJECT_FILE_EXT = '.deer';

function getProjectMeta(id = currentProjectId) {
    return projects.find(p => p.id === id) || null;
}

function buildProjectFileJson(record, meta) {
    return JSON.stringify({
        format: DEERWORKS_FORMAT,
        version: DEERWORKS_VERSION,
        metadata: {
            createdAt: meta?.fileCreatedAt || new Date().toISOString(),
            modifiedAt: new Date().toISOString()
        },
        project: Object.assign({}, record, { name: meta?.name || record.name || 'Project' })
    }, null, 2);
}

function loadCurrentRecord() {
    return new Promise((resolve) => {
        const tx = db.transaction([PROJECTS_STORE], 'readonly');
        const req = tx.objectStore(PROJECTS_STORE).get(currentProjectId);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
    });
}

function putCurrentRecord(record) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([PROJECTS_STORE], 'readwrite');
        tx.objectStore(PROJECTS_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

// ===== Contract package save (Data Contract v1) ===================
// The .deer path now names a DIRECTORY package (manifest.json,
// Designs/, Captures/, Assets/, Typography/, Localizations/,
// ScreenshotSets/). Every write runs the full contract validation gate
// first: a package that fails validation is never written to disk.

function contractEngineAvailable() {
    return !!(window.DeerWorksEngine && window.ContractMapping);
}

function base64FromText(text) {
    const bytes = new TextEncoder().encode(text);
    return base64FromBytes(bytes);
}

function base64FromBytes(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(bin);
}

function decodeBase64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

function decodeBase64ToText(b64) {
    return new TextDecoder().decode(decodeBase64ToBytes(b64));
}

// .deer package saves: ContractMapping.serializeProject + validation + base64
// building run in a worker instead of blocking the UI for hundreds of ms.
let _deerSaveWorker = null;
let _deerSaveWorkerBroken = false;
let _deerSaveWait = null;
let _deerSaveJobSeq = 0;

function getDeerSaveWorker() {
    if (typeof Worker !== 'function' || _deerSaveWorkerBroken) return null;
    if (_deerSaveWorker) return _deerSaveWorker;
    try {
        const worker = new Worker('deer-save-worker.js');
        worker.onmessage = (event) => {
            const msg = event.data || {};
            const waiter = _deerSaveWait;
            if (!waiter || waiter.id !== msg.id) return;
            _deerSaveWait = null;
            if (msg.type === 'deer-error') {
                const err = new Error(msg.message || 'Deer package save failed');
                err.validation = !!msg.validation;
                err.errors = msg.errors || [];
                err.warnings = msg.warnings || [];
                waiter.reject(err);
            } else {
                waiter.resolve(msg);
            }
        };
        worker.onerror = (event) => {
            _deerSaveWorkerBroken = true;
            _deerSaveWorker = null;
            const waiter = _deerSaveWait;
            _deerSaveWait = null;
            if (waiter) waiter.reject(new Error(event.message || 'Deer package save worker failed'));
            console.error('Deer package save worker failed:', event.message || event);
        };
        _deerSaveWorker = worker;
        return worker;
    } catch (e) {
        _deerSaveWorkerBroken = true;
        console.error('Deer package save worker unavailable:', e);
        return null;
    }
}

function deerWorkerRequest(worker, msg) {
    return new Promise((resolve, reject) => {
        _deerSaveWait = { id: msg.id, resolve, reject };
        worker.postMessage(msg);
    });
}

async function writeProjectFileToDisk() {
    const meta = getProjectMeta();
    if (!meta?.filePath || !window.__TAURI__) return false;
    if (!contractEngineAvailable()) return writeProjectFileToDiskLegacy();
    const worker = getDeerSaveWorker();
    if (!worker) return writeProjectFileToDiskLegacy();

    const t0 = performance.now();
    const prevGalleryKey = galleryProjectKey();
    const id = ++_deerSaveJobSeq;
    let ready;
    try {
        ready = await deerWorkerRequest(worker, {
            type: 'serialize', id, projectId: currentProjectId,
            meta: { name: meta.name, fileCreatedAt: meta.fileCreatedAt }
        });
    } catch (e) {
        if (e.validation) {
            await showContractDiagnostics(
                t('Contract validation failed — the project was not saved'), e.errors || [], e.warnings || []);
            return false;
        }
        throw e;
    }

    const contractMap = ready.contractMap;
    // A brand-new project gets its stable contract id on its first save;
    // move any locally stored gallery list onto that new key.
    if (typeof adoptGalleryProjectKey === 'function') adoptGalleryProjectKey(prevGalleryKey, contractMap.projectId);
    // Live-state propagation is critical: saveState() rebuilds the IndexedDB
    // record from `state`, so a null state.contractMap would clobber the map
    // above and the NEXT save would reallocate every ULID (orphaning docs).
    if (currentProjectId === ready.projectId) state.contractMap = contractMap;

    const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

    // Legacy single-file binding: retire the file and convert in place so
    // the same path remains the project identity.
    try {
        const kind = await invoke('path_kind', { path: meta.filePath });
        if (kind === 'file') {
            const backup = meta.filePath + '.legacy';
            await invoke('rename_path', { from: meta.filePath, to: backup });
            showAppAlert(t('Converted the legacy project file to a .deer package.'), 'success');
        }
    } catch (e) {
        console.warn('legacy conversion check failed:', e);
    }

    // Full sync: the package mirrors THIS save exactly. Contract files left
    // over from earlier saves are removed after all new files are written.
    const nextRels = new Set(ready.rels || []);
    let staleRels = [];
    try {
        const existing = await invoke('list_package_tree', { root: meta.filePath });
        const contractRoots = ['Designs/', 'Captures/', 'Assets/', 'Localizations/', 'ScreenshotSets/', 'Typography/'];
        staleRels = existing
            .filter(rel => !nextRels.has(rel) &&
                (contractRoots.some(r => rel.startsWith(r)) || rel === 'manifest.json'));
    } catch (e) { /* package does not exist yet (first save / legacy conversion) */ }

    // Pull small batches from the worker and await each Tauri write. The
    // awaits give input/paint tasks a chance between batches; serialization
    // and validation (the expensive CPU work) already ran off-thread.
    let done = ready.fileCount === 0;
    while (!done) {
        const batch = await deerWorkerRequest(worker, { type: 'next', id });
        if (batch.files && batch.files.length) {
            await invoke('write_package_tree', { root: meta.filePath, files: batch.files });
        }
        done = !!batch.done;
    }
    for (const rel of staleRels) {
        try { await invoke('remove_path', { root: meta.filePath, rel }); } catch (e) { /* keep going */ }
    }
    // Prune now-empty Localizations locale dirs.
    for (const rel of staleRels) {
        if (rel.startsWith('Localizations/')) {
            const localeDir = rel.split('/').slice(0, 2).join('/');
            try { await invoke('remove_path', { root: meta.filePath, rel: localeDir }); } catch (e) { /* non-empty or gone */ }
        }
    }

    // Persist the contract map (stable ULIDs) with the record — the worker
    // holds the snapshot it serialized, so this is another off-thread put.
    await deerWorkerRequest(worker, { type: 'finalize', id });

    console.log(`package saved: ${ready.fileCount} files in ${Math.round(performance.now() - t0)}ms`);
    return true;
}

async function writeProjectFileToDiskLegacy() {
    const meta = getProjectMeta();
    if (!meta?.filePath || !window.__TAURI__) return false;
    const record = await loadCurrentRecord();
    if (!record) throw new Error('Project record could not be loaded');

    // Engine missing (e.g. plain web server without the bundles): fall back
    // to the legacy single-file envelope rather than losing data.
    if (!contractEngineAvailable()) {
        const json = buildProjectFileJson(record, meta);
        await window.__TAURI__.core.invoke('save_project_file', { path: meta.filePath, contents: json });
        return true;
    }

    record.name = meta.name || record.name || 'Project';
    const t0 = performance.now();
    const prevGalleryKey = galleryProjectKey();
    const { docs, binaries, contractMap } = await ContractMapping.serializeProject(record, meta);
    record.contractMap = contractMap;
    // A brand-new project gets its stable contract id on its first save;
    // move any locally stored gallery list onto that new key.
    if (typeof adoptGalleryProjectKey === 'function') adoptGalleryProjectKey(prevGalleryKey, contractMap.projectId);
    // Live-state propagation is critical: saveState() rebuilds the IndexedDB
    // record from `state`, so a null state.contractMap would clobber the map
    // above and the NEXT save would reallocate every ULID (orphaning docs).
    if (currentProjectId === record.id) state.contractMap = contractMap;

    // Validation gate: schema + semantic + resolver + post-resolution +
    // filesystem checks all run against the in-memory package.
    const mem = window.DeerWorksEngine.createMemoryAdapter('mem', Object.assign({}, docs, binaries));
    const result = await window.DeerWorksEngine.validateProject('mem', mem);
    if (result.errors.length > 0) {
        await showContractDiagnostics(
            t('Contract validation failed — the project was not saved'), result.errors, result.warnings);
        return false;
    }

    const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

    // Legacy single-file binding: retire the file and convert in place so
    // the same path remains the project identity.
    try {
        const kind = await invoke('path_kind', { path: meta.filePath });
        if (kind === 'file') {
            const backup = meta.filePath + '.legacy';
            await invoke('rename_path', { from: meta.filePath, to: backup });
            showAppAlert(t('Converted the legacy project file to a .deer package.'), 'success');
        }
    } catch (e) {
        console.warn('legacy conversion check failed:', e);
    }

    const files = [];
    for (const [rel, doc] of Object.entries(docs)) {
        files.push({ relPath: rel, contentsBase64: base64FromText(JSON.stringify(doc, null, 2) + '\n') });
    }
    for (const [rel, bytes] of Object.entries(binaries)) {
        files.push({ relPath: rel, contentsBase64: base64FromBytes(bytes) });
    }

    // Full sync: the package mirrors THIS save exactly. Contract files left
    // over from earlier saves (renamed sets, dropped languages, retired
    // captures) are removed; non-contract files are untouched (D12 warn
    // semantics). This also auto-heals packages polluted by older builds.
    const nextRels = new Set(files.map(f => f.relPath));
    let staleRels = [];
    try {
        const existing = await invoke('list_package_tree', { root: meta.filePath });
        const contractRoots = ['Designs/', 'Captures/', 'Assets/', 'Localizations/', 'ScreenshotSets/', 'Typography/'];
        staleRels = existing
            .filter(rel => !nextRels.has(rel) &&
                (contractRoots.some(r => rel.startsWith(r)) || rel === 'manifest.json'));
    } catch (e) { /* package does not exist yet (first save / legacy conversion) */ }

    await invoke('write_package_tree', { root: meta.filePath, files });
    for (const rel of staleRels) {
        try { await invoke('remove_path', { root: meta.filePath, rel }); } catch (e) { /* keep going */ }
    }
    // Prune now-empty Localizations locale dirs.
    for (const rel of staleRels) {
        if (rel.startsWith('Localizations/')) {
            const localeDir = rel.split('/').slice(0, 2).join('/');
            try { await invoke('remove_path', { root: meta.filePath, rel: localeDir }); } catch (e) { /* non-empty or gone */ }
        }
    }
    contractMap.savedFiles = files.map(f => f.relPath);

    // Persist the contract map (stable ULIDs) with the record.
    await putCurrentRecord(record);

    console.log(`package saved: ${files.length} files in ${Math.round(performance.now() - t0)}ms`);
    return true;
}

let _fileSaveTimer = null;
let _fileSaveInFlight = false;
let _fileSaveQueued = false;

function scheduleProjectFileSave() {
    const meta = getProjectMeta();
    if (!meta?.filePath) return;
    clearTimeout(_fileSaveTimer);
    _fileSaveTimer = setTimeout(async () => {
        if (_fileSaveInFlight) { _fileSaveQueued = true; return; }
        _fileSaveInFlight = true;
        try {
            // The project package is serialized from the IndexedDB record;
            // wait for a chunked async state write to commit first.
            await _lastStateSavePromise;
            await writeProjectFileToDisk();
        } catch (e) {
            console.error('Auto-save to project package failed:', e);
            showAppAlert(t('Auto-save failed: {msg}', { msg: e.message || e }), 'error');
        } finally {
            _fileSaveInFlight = false;
            if (_fileSaveQueued) {
                _fileSaveQueued = false;
                scheduleProjectFileSave();
            }
        }
    }, 400);
}

// Contract diagnostics panel: lists layer/code/path for every failed
// check. Reused by save-gate and open-gate.
async function showContractDiagnostics(title, errors, warnings = []) {
    const rows = [];
    const row = (d) => {
        const loc = [d.file, d.path].filter(Boolean).join('#');
        return `<div class="contract-diag-row">
            <span class="contract-diag-badge ${d.severity}">${d.severity === 'warning' ? 'W' : 'E'}</span>
            <span class="contract-diag-layer">${d.layer}</span>
            <span class="contract-diag-code">${d.code}</span>
            <span class="contract-diag-loc">${escapeHtmlText(loc)}</span>
            <span class="contract-diag-msg">${escapeHtmlText(d.message || '')}</span>
        </div>`;
    };
    for (const e of errors) rows.push(row(e));
    for (const w of warnings) rows.push(row(w));
    const overlay = document.createElement('div');
    overlay.className = 'contract-diag-overlay';
    overlay.innerHTML = `<div class="contract-diag-panel">
        <h3>${escapeHtmlText(title)}</h3>
        <div class="contract-diag-summary">${t('{n} errors, {m} warnings', { n: errors.length, m: warnings.length })}</div>
        <div class="contract-diag-list">${rows.join('')}</div>
        <div class="contract-diag-actions"><button class="contract-diag-close">${t('Close')}</button></div>
    </div>`;
    document.body.appendChild(overlay);
    await new Promise((resolve) => {
        overlay.querySelector('.contract-diag-close').addEventListener('click', () => {
            overlay.remove();
            resolve();
        });
    });
}

// File > Save (Cmd+S): flush the bound file immediately; projects that are
// not bound yet pick a location first (Save As behaviour).
async function saveProjectNow() {
    if (!window.__TAURI__) return;
    const meta = getProjectMeta();
    if (!meta) return;
    try {
        clearTimeout(_fileSaveTimer);
        if (!meta.filePath) {
            const safeName = (meta.name || 'Project').replace(/[\\/:*?"<>|]/g, '-');
            const path = await window.__TAURI__.dialog.save({
                defaultPath: safeName + PROJECT_FILE_EXT,
                filters: [{ name: 'DeerWorks Project', extensions: ['deer', 'shotsuno'] }]
            });
            if (!path) return;
            meta.filePath = path.endsWith(PROJECT_FILE_EXT) ? path : path + PROJECT_FILE_EXT;
            meta.fileCreatedAt = meta.fileCreatedAt || new Date().toISOString();
            saveProjectsMeta();
        }
        await writeProjectFileToDisk();
    } catch (e) {
        console.error('Save failed:', e);
        await showAppAlert(t('Save failed: {msg}', { msg: e.message || e }), 'error');
    }
}

// Create a project bound to a .deer file
async function createProjectFromFile(name, filePath, duplicateFromId, createdAt, projectIcon, ascBinding) {
    let id;
    if (duplicateFromId) {
        await duplicateProject(duplicateFromId, name);
        id = currentProjectId;
    } else {
        id = 'project_' + Date.now();
        projects.push({ id, name, screenshotCount: 0, icon: projectIcon || null });
        await switchProject(id);
    }
    const meta = getProjectMeta(id);
    if (meta) {
        meta.filePath = filePath;
        meta.fileCreatedAt = createdAt || new Date().toISOString();
        if (duplicateFromId) meta.name = name;
        saveProjectsMeta();
    }
    updateProjectSelector();
    if (ascBinding) {
        state.ascBinding = ascBinding;
        if (typeof ascClearOtherBindingsForApp === 'function') ascClearOtherBindingsForApp(ascBinding.appId, id);
    }
    saveState(); // writes the initial file content
    if (typeof setAccountPage === 'function') setAccountPage(false);
    return id;
}

// Open an existing .deer project: directory packages are documents
// (bundles), NOT folders -- a directory-only panel grays them out. File
// mode + the deerworks extension filter makes both packages and legacy
// single-file projects selectable (path_kind dispatches on open).
async function openProjectFromFile() {
    const selected = await window.__TAURI__.dialog.open({
        multiple: false,
        directory: false,
        title: t('Open DeerWorks Project Package'),
        filters: [{ name: 'DeerWorks Project', extensions: ['deer', 'shotsuno'] }]
    });
    if (!selected) return;
    const filePath = Array.isArray(selected) ? selected[0] : selected;
    await openProjectAtPath(filePath);
}

async function openProjectAtPath(filePath) {
    try {
        let kind = 'missing';
        try {
            kind = await window.__TAURI__.core.invoke('path_kind', { path: filePath });
        } catch (e) { /* older backend: fall through to the file reader */ }
        if (kind === 'dir') {
            await openPackageAtPath(filePath);
            return;
        }
        if (kind === 'missing') {
            await showAppAlert(t('This path does not exist.'), 'error');
            return;
        }
        const text = await window.__TAURI__.core.invoke('read_project_file', { path: filePath });
        let parsed;
        try { parsed = JSON.parse(text); } catch (e) {
            await showAppAlert(t('This file is not a valid DeerWorks project.'), 'error');
            return;
        }
        const isDeerworks = parsed.format === DEERWORKS_FORMAT && parsed.project;
        // Pre-rebrand packages identify as shotsuno / shotsuno-project
        const isLegacyShotsuno = (parsed.format === 'shotsuno' ||
            parsed.format === 'shotsuno-project') && parsed.project;
        const isLegacyExport = parsed.format === 'deerworks-project' && parsed.project;
        if (!isDeerworks && !isLegacyShotsuno && !isLegacyExport) {
            await showAppAlert(t('This file is not a DeerWorks project.'), 'error');
            return;
        }
        if (isDeerworks && parsed.version > DEERWORKS_VERSION) {
            await showAppAlert(t('This project was created by a newer version of DeerWorks.'), 'error');
            return;
        }
        const record = parsed.project;
        const baseName = record.name || filePath.split(/[\\/]/).pop().replace(/\.(deer|deerworks)$/, '');
        const name = baseName;

        // Identity is the file path: reopening a file refreshes the project
        // that is already bound to it instead of creating a duplicate
        const existing = projects.find(p => p.filePath === filePath);
        const id = existing ? existing.id : 'project_' + Date.now();
        record.id = id;
        record.name = name;

        const tx = db.transaction([PROJECTS_STORE], 'readwrite');
        tx.objectStore(PROJECTS_STORE).put(record);
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });

        const shotCount = record.deviceGroups
            ? Object.values(record.deviceGroups).reduce((n, g) => n + ((g.screenshots || []).length), 0)
            : (record.screenshots?.length || 0);
        if (existing) {
            existing.name = name;
            existing.screenshotCount = shotCount;
        } else {
            projects.push({
                id, name,
                screenshotCount: shotCount,
                filePath,
                fileCreatedAt: parsed.metadata?.createdAt || new Date().toISOString()
            });
        }
        saveProjectsMeta();
        await switchProject(id);
        updateProjectSelector();
    } catch (e) {
        console.error('Open project failed:', e);
        await showAppAlert(t('Failed to open project: {msg}', { msg: e.message }), 'error');
    }
}

// Open a contract directory package: read -> validate (full engine gate) ->
// map back into an app record. Invalid packages never reach the editor.
async function openPackageAtPath(packagePath) {
    const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
    const entries = await invoke('read_package_tree', { root: packagePath });
    if (!Array.isArray(entries) || !entries.length) {
        await showAppAlert(t('This folder is not a DeerWorks project package.'), 'error');
        return;
    }
    const memFiles = {};
    const binaries = {};
    for (const entry of entries) {
        if (entry.relPath.endsWith('.json')) {
            memFiles[entry.relPath] = decodeBase64ToText(entry.contentsBase64);
        } else {
            binaries[entry.relPath] = decodeBase64ToBytes(entry.contentsBase64);
        }
    }
    if (!contractEngineAvailable()) {
        await showAppAlert(t('The contract engine is not loaded; cannot open packages.'), 'error');
        return;
    }
    // The validation adapter must see the image bytes too — filesystem
    // integrity checks read them from the package tree.
    const adapter = window.DeerWorksEngine.createMemoryAdapter(
        packagePath, Object.assign({}, memFiles, binaries));
    const result = await window.DeerWorksEngine.validateProject(packagePath, adapter);
    if (result.errors.length > 0) {
        await showContractDiagnostics(
            t('This package is not a valid .deer project'), result.errors, result.warnings);
        return;
    }
    if (result.warnings.length > 0) {
        showAppAlert(t('Opened with {n} contract warnings', { n: result.warnings.length }), 'info');
    }

    const { record, contractMap } = ContractMapping.deserializePackage(result.project, binaries);
    record.contractMap = contractMap;
    migrateRecordLocalesToBCP47(record);
    record.contractMap.savedFiles = entries.map(e => e.relPath);
    record.name = (result.project.manifest.doc.extensions?.deerworks?.name) || record.name;

    // Identity is the package path: reopening refreshes the bound project.
    const existing = projects.find(p => p.filePath === packagePath);
    const id = existing ? existing.id
        : (record.id && !projects.some(p => p.id === record.id) ? record.id : 'project_' + Date.now());
    record.id = id;
    const baseName = record.name || packagePath.split(/[\\/]/).pop().replace(/\.(deer|deerworks)$/, '');
    record.name = baseName;

    await putCurrentRecord(record);

    const screenshotCount = Object.values(record.deviceGroups || {})
        .reduce((n, g) => n + ((g.screenshots || []).length), 0);
    if (existing) {
        existing.name = baseName;
        existing.screenshotCount = screenshotCount;
    } else {
        projects.push({
            id, name: baseName,
            screenshotCount,
            filePath: packagePath,
            fileCreatedAt: result.project.manifest.doc.createdAt || new Date().toISOString()
        });
    }
    saveProjectsMeta();
    await switchProject(id);
    updateProjectSelector();
}

function saveProjectsMeta() {
    if (!db) return;

    try {
        const transaction = db.transaction([META_STORE], 'readwrite');
        const store = transaction.objectStore(META_STORE);
        store.put({ key: 'projects', value: projects });
        store.put({ key: 'currentProject', value: currentProjectId });
        // Mirror for the New Project window (separate WKWebView)
        try {
            localStorage.setItem('deerworksProjectsMeta',
                JSON.stringify(projects.map(p => ({ id: p.id, name: p.name, screenshotCount: p.screenshotCount || 0 }))));
        } catch (e) {}
    } catch (e) {
        console.error('Error saving projects meta:', e);
    }
}

// Update project selector dropdown
function escapeHtmlAttr(v) {
    return String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function escapeHtmlText(v) {
    return String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

// ===== Inspector panel header ====================================
// Values are i18n keys, translated at use time so a language switch
// (without a reload) is reflected
const TAB_TITLES = {
    library: 'Gallery',
    background: 'Canvas',
    screenshot: 'Mockups',
    text: 'Text',
    elements: 'Elements',
    popouts: 'Popouts'
};

let libraryView = localStorage.getItem('libraryView') || 'list';

// Declared early: workspaceStatusLabel() reads it during startup.
let accountPageActive = false;

function workspaceStatusLabel() {
    if (typeof accountPageActive !== 'undefined' && accountPageActive) return t('User');
    if (!galleryActive) return currentDeviceDisplayName();
    return isMetadataSubpage(gallerySubpage) ? t('Metadata') : t('Gallery');
}

function updatePanelHeader(tab) {
    const title = document.getElementById('panel-title');
    const statusTitle = document.getElementById('statusbar-device');
    if (statusTitle) statusTitle.textContent = workspaceStatusLabel();
    if (galleryActive) {
        if (title) title.textContent = workspaceStatusLabel();
        const toggle0 = document.getElementById('library-view-toggle');
        if (toggle0) toggle0.style.display = 'none';
        const addMockup0 = document.getElementById('add-mockup-btn');
        if (addMockup0) addMockup0.style.display = 'none';
        return;
    }
    if (title) title.textContent = TAB_TITLES[tab] ? t(TAB_TITLES[tab]) : '';
    const toggle = document.getElementById('library-view-toggle');
    if (toggle) {
        toggle.style.display = tab === 'library' ? 'flex' : 'none';
        toggle.querySelectorAll('.view-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.view === libraryView));
    }
    // The Mockups + button only makes sense on the mockups tab; its exact
    // visibility (canvas has a screenshot or not) is managed by
    // updateMockupAddButton
    const addMockup = document.getElementById('add-mockup-btn');
    if (addMockup) {
        addMockup.style.display = tab === 'screenshot'
            ? (getCurrentScreenshot() ? 'flex' : 'none')
            : 'none';
    }
}

// ===== Screenshot library tab ====================================
// Lists images from the project's watched folder; dragging one onto the
// canvas replaces the current screenshot.
const _libraryThumbCache = new Map(); // path -> object URL
const _libraryThumbStamp = new Map(); // path -> modified|size the URL was built from

// ===== Screenshot library size groups =============================
// Exact-pixel whitelists (portrait + landscape transposed). Each size maps
// to the device model it belongs to; groups are by display design. Any
// other resolution lands in "other".
// One group per model family; the display name carries the Face ID /
// Dynamic Island / iPad generation marker so the group header says which
// device it is.
const LIBRARY_SIZE_GROUPS = [
    { id: 'iphone-14', name: 'iPhone 14 (Face ID)', sizes: ['1170x2532', '2532x1170'] },
    { id: 'iphone-14-plus', name: 'iPhone 14 Plus (Face ID)', sizes: ['1284x2778', '2778x1284'] },
    { id: 'iphone-14-15-pro-15-16', name: 'iPhone 15/16 & 14/15 Pro (Dynamic Island)',
        sizes: ['1179x2556', '2556x1179'] },
    { id: 'iphone-14-15-pro-max-15-16-plus', name: 'iPhone 14/15 Pro Max & 15/16 Plus (Dynamic Island)',
        sizes: ['1290x2796', '2796x1290'] },
    { id: 'iphone-16-17-18-pro', name: 'iPhone 16/17/18 Pro (Dynamic Island)',
        sizes: ['1206x2622', '2622x1206'] },
    { id: 'iphone-16-17-18-pro-max', name: 'iPhone 16/17/18 Pro Max (Dynamic Island)',
        sizes: ['1320x2868', '2868x1320'] },
    // Multi-device categories (exact resolution sets per device family;
    // both orientations listed since the classifier matches w x h)
    { id: 'iphone-duo', name: 'iPhone Duo',
        sizes: ['1398x2034', '2034x1398', '1878x2670', '2670x1878', '2007x2853', '2853x2007'] },
    { id: 'ipad-mini', name: 'iPad mini',
        sizes: ['1488x2266', '2266x1488', '1512x2316', '2316x1512'] },
    { id: 'ipad-11', name: 'iPad 11"',
        sizes: ['1640x2360', '2360x1640', '1668x2420', '2420x1668'] },
    { id: 'ipad-13', name: 'iPad 13"',
        sizes: ['2048x2732', '2732x2048', '2064x2752', '2752x2064'] }
];

function classifyScreenshotSize(w, h) {
    const key = w + 'x' + h;
    for (const g of LIBRARY_SIZE_GROUPS) {
        if (g.sizes.includes(key)) {
            return { group: g.id, model: g.name };
        }
    }
    return { group: 'other', model: null };
}

// Pixel dimensions cache keyed by path + mtime, so re-renders (watcher
// auto-refresh) don't re-decode images
const _librarySizeCache = new Map();

async function readImageSize(f) {
    const stamp = f.modified + '|' + (f.size || 0);
    const key = f.path + '|' + stamp;
    const cached = _librarySizeCache.get(key);
    if (cached) return cached;
    try {
        // Reuse (and warm) the thumbnail object URL, then decode dimensions.
        // Invalidate it when the file changed (mtime seconds + byte size):
        // a screenshot saved while the watcher fires would otherwise leave
        // the partially-written version cached as a black / half image.
        let url = _libraryThumbCache.get(f.path);
        if (url && _libraryThumbStamp.get(f.path) !== stamp) {
            try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
            _libraryThumbCache.delete(f.path);
            url = null;
        }
        if (!url) {
            const bytes = await window.__TAURI__.core.invoke('read_binary_file', { path: f.path });
            const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
            url = URL.createObjectURL(new Blob([view]));
            _libraryThumbCache.set(f.path, url);
            _libraryThumbStamp.set(f.path, stamp);
        }
        const dims = await new Promise((resolve) => {
            const image = new Image();
            image.onload = () => resolve({ w: image.naturalWidth, h: image.naturalHeight });
            image.onerror = () => resolve(null);
            image.src = url;
        });
        const result = dims
            ? { w: dims.w, h: dims.h, ...classifyScreenshotSize(dims.w, dims.h) }
            : { w: 0, h: 0, group: 'other', model: null };
        _librarySizeCache.set(key, result);
        return result;
    } catch (e) {
        const result = { w: 0, h: 0, group: 'other', model: null };
        _librarySizeCache.set(key, result);
        return result;
    }
}

// ===== Gallery =====================================================
// Per-project list of local screenshot folders. The list lives in this
// machine's localStorage keyed by the project's stable contract id
// (manifest.projectId) — never in the .deer project file. Moving the
// project file keeps its gallery; another machine starts with none.
const GALLERY_DIRS_STORAGE_KEY = 'deerworks.galleryDirs.v1'; // legacy, read-only for migration
const GALLERY_SOURCE_PATHS_STORAGE_KEY = 'deerworks.gallerySourcePaths.v1'; // projectKey -> { sourceId: absPath }
let galleryActive = false;
let _galleryData = null;        // { dirs: [{ sourceId, path, name, recursive, files, error }] }
let _galleryScanSeq = 0;
let _galleryRefreshTimer = null;
let galleryFoldersCollapsed = false;
let gallerySubpage = 'images'; // 'images' | 'sources' | Metadata subpages — Images is the Gallery default
const METADATA_SUBPAGES = ['app-info', 'store-listing', 'release'];
const METADATA_SUBPAGE_TITLE_KEYS = { 'app-info': 'App Information', 'store-listing': 'Store Listing', 'release': 'Release' };
function isMetadataSubpage(subpage = gallerySubpage) { return METADATA_SUBPAGES.includes(subpage); }
const gallerySubpageScroll = { images: 0, sources: 0, 'app-info': 0, 'store-listing': 0, 'release': 0 };
let metadataSelectedLocale = null;
let _languageWarning = { screenshots: false, metadata: false };
let _languageWorkspace = 'screenshots';
let galleryShowFrame = false;
let galleryLastScannedAt = 0;
const GALLERY_SCAN_CACHE_KEY = 'deerworks.galleryScanCache.v1';
const gallerySourceSettingsOpen = new Set();
let _galleryMissingCaptures = [];
let _galleryMissingSeq = 0;
let galleryMissingReviewOpen = false;
try { galleryShowFrame = localStorage.getItem('galleryShowDeviceFrame') === '1'; } catch (e) { /* ignore */ }
const _galleryFramedCache = new Map();
let _galleryLightboxFile = null;
const GALLERY_SHARED_LOCALE = 'mul'; // BCP 47 'multiple languages'; UI label Universal / 通用
const GALLERY_PROJECT_CAPTURE_SOURCE_ID = '__deerworks_project_captures__';
const GALLERY_PROJECT_CAPTURE_PATH_PREFIX = 'deerworks-capture:';
const galleryGroupFilters = new Map(); // groupId -> all | shared | unassigned | canonical locale
const galleryCollapsedGroups = (() => {
    try {
        const raw = JSON.parse(localStorage.getItem('galleryCollapsedGroups') || '[]');
        return new Set(Array.isArray(raw) ? raw : []);
    } catch (e) { return new Set(); }
})();
function saveGalleryCollapsedGroups() {
    try { localStorage.setItem('galleryCollapsedGroups', JSON.stringify([...galleryCollapsedGroups])); } catch (e) { /* ignore */ }
}
let libraryLanguageFilter = 'current';    // current (currentLanguage + unassigned) | all | unassigned
// Selection ("Select" mode) is per gallery category now: each category
// shows its own selection bar, like its per-category language filter.
const gallerySelectGroups = new Set();    // group ids in select mode
const gallerySelectedKeys = new Set();    // sourceId + '|' + rel
const _galleryCardCache = new Map();      // sourceId|rel -> live card element (keeps decoded <img> on re-filter)

function readGalleryDirsMap() {
    try {
        const raw = JSON.parse(localStorage.getItem(GALLERY_DIRS_STORAGE_KEY) || '{}');
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch (e) { return {}; }
}
function writeGalleryDirsMap(map) {
    try { localStorage.setItem(GALLERY_DIRS_STORAGE_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
}
function readGallerySourcePathsMap() {
    try {
        const raw = JSON.parse(localStorage.getItem(GALLERY_SOURCE_PATHS_STORAGE_KEY) || '{}');
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch (e) { return {}; }
}
function writeGallerySourcePathsMap(map) {
    try { localStorage.setItem(GALLERY_SOURCE_PATHS_STORAGE_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
}
function galleryProjectKey() {
    return (state && state.contractMap && state.contractMap.projectId) || currentProjectId || null;
}
function gallerySources() {
    return Array.isArray(state.gallerySources) ? state.gallerySources : [];
}
function gallerySourceLocalPath(sourceId) {
    const key = galleryProjectKey();
    if (!key || !sourceId) return '';
    const map = readGallerySourcePathsMap();
    return (map[key] && typeof map[key][sourceId] === 'string') ? map[key][sourceId] : '';
}
function setGallerySourceLocalPath(sourceId, path) {
    const key = galleryProjectKey();
    if (!key || !sourceId) return;
    const map = readGallerySourcePathsMap();
    if (!map[key] || typeof map[key] !== 'object') map[key] = {};
    if (path) map[key][sourceId] = path; else delete map[key][sourceId];
    writeGallerySourcePathsMap(map);
}

function galleryNormalizeSkipDir(raw) {
    let p = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '').replace(/\/+/g, '/');
    while (p.startsWith('./')) p = p.slice(2);
    if (!p || p === '.') return '';
    try { p = p.normalize('NFC'); } catch (e) { /* ignore */ }
    return p;
}
function gallerySourceSkipDirs(src) {
    const out = [];
    const seen = new Set();
    for (const raw of (Array.isArray(src?.skipDirs) ? src.skipDirs : [])) {
        const p = galleryNormalizeSkipDir(raw);
        if (p && !seen.has(p)) { seen.add(p); out.push(p); }
    }
    return out;
}
function galleryGenUlid() {
    try {
        if (window.DeerWorksEngine && typeof window.DeerWorksEngine.generateUlid === 'function') {
            return window.DeerWorksEngine.generateUlid();
        }
    } catch (e) { /* ignore */ }
    // Fallback: time+counter pseudo ULID shape (Crockford alphabet).
    const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let out = '';
    const t = Date.now();
    for (let i = 0; i < 26; i++) out += A[Math.floor(Math.random() * 32)];
    return out;
}
function getGalleryDirs() {
    // Backwards-compatible helper: returns resolved source paths in source order.
    return gallerySources().map(s => gallerySourceLocalPath(s.id)).filter(Boolean);
}
function removeGalleryDirsForProject(key) {
    if (!key) return;
    const map = readGalleryDirsMap();
    if (key in map) { delete map[key]; writeGalleryDirsMap(map); }
    const paths = readGallerySourcePathsMap();
    if (key in paths) { delete paths[key]; writeGallerySourcePathsMap(paths); }
}
function adoptGalleryProjectKey(oldKey, newKey) {
    if (!oldKey || !newKey || oldKey === newKey) return;
    const map = readGalleryDirsMap();
    if (map[oldKey] && !map[newKey]) {
        map[newKey] = map[oldKey];
        delete map[oldKey];
        writeGalleryDirsMap(map);
    }
    const paths = readGallerySourcePathsMap();
    if (paths[oldKey] && !paths[newKey]) {
        paths[newKey] = paths[oldKey];
        delete paths[oldKey];
        writeGallerySourcePathsMap(paths);
    }
}
function galleryDirName(path) {
    const clean = String(path || '').replace(/[\\/]+$/, '');
    const i = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    return (i >= 0 ? clean.slice(i + 1) : clean) || clean;
}

// Migrate the old per-project absolute-path list into ULID Sources. The
// actual paths move to the local source-path map; only Source metadata is
// stored in the project file.
function migrateGalleryDirsToSources() {
    const key = galleryProjectKey();
    if (!key) return false;
    if (gallerySources().length) return false;
    const legacy = readGalleryDirsMap()[key];
    if (!Array.isArray(legacy) || !legacy.length) return false;
    const paths = readGallerySourcePathsMap();
    if (!paths[key] || typeof paths[key] !== 'object') paths[key] = {};
    const seenPaths = new Set(Object.values(paths[key]));
    const added = [];
    for (const p of legacy) {
        if (typeof p !== 'string' || !p) continue;
        if (seenPaths.has(p)) continue;
        seenPaths.add(p);
        const id = galleryGenUlid();
        added.push({ id, name: galleryDirName(p), recursive: false });
        paths[key][id] = p;
    }
    if (!added.length) return false;
    state.gallerySources = added;
    if (!state.galleryLabels || typeof state.galleryLabels !== 'object') state.galleryLabels = {};
    writeGallerySourcePathsMap(paths);
    const dm = readGalleryDirsMap();
    delete dm[key];
    writeGalleryDirsMap(dm);
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    return true;
}

function galleryLabelFor(f) {
    if (!f || !f.sourceId || !f.rel) return null;
    const bySource = state.galleryLabels && state.galleryLabels[f.sourceId];
    return (bySource && bySource[f.rel]) || null;
}

function galleryLabelKey(f) { return f.sourceId + '|' + f.rel; }

function galleryNormalizeRel(dirPath, f) {
    let rel = f.rel;
    if (!rel && dirPath && f.path && String(f.path).startsWith(dirPath)) {
        rel = String(f.path).slice(dirPath.length);
    }
    rel = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
    try { rel = rel.normalize('NFC'); } catch (e) { /* ignore */ }
    return rel;
}

async function gallerySha256Hex(bytes) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const hash = await crypto.subtle.digest('SHA-256', view);
    return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function galleryReadFileBytes(f) {
    if (f && f.projectCaptureId) {
        const src = String(f.src || '');
        const comma = src.indexOf(',');
        if (comma < 0) throw new Error('Invalid capture data URL');
        return decodeBase64ToBytes(src.slice(comma + 1));
    }
    const bytes = await window.__TAURI__.core.invoke('read_binary_file', { path: f.path });
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}
async function galleryComputeFileHash(f) {
    return gallerySha256Hex(await galleryReadFileBytes(f));
}

// ---- Gallery operation writer (G1) ---------------------------------
// Label edits are applied to the latest label file on disk, checked
// against the in-memory baseline hash, re-applied once on an external
// change, and written atomically through write_package_tree. This keeps
// an external editor / git checkout from being silently overwritten.
function galleryStableStringify(value) {
    if (Array.isArray(value)) return '[' + value.map(galleryStableStringify).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(k =>
            JSON.stringify(k) + ':' + galleryStableStringify(value[k])).join(',') + '}';
    }
    return JSON.stringify(value);
}
function galleryLabelDocFromMap(sourceId, labels) {
    const items = Object.entries(labels || {})
        .filter(([, v]) => v && typeof v.locale === 'string')
        .map(([path, v]) => {
            const item = { path, locale: v.locale };
            if (v.contentHash) item.contentHash = v.contentHash;
            return item;
        })
        .sort((a, b) => a.path.localeCompare(b.path));
    return { sourceId, items };
}
function galleryLabelMapFromDoc(doc) {
    const map = {};
    for (const item of (doc && doc.items) || []) {
        if (!item || typeof item.path !== 'string' || typeof item.locale !== 'string') continue;
        map[item.path] = item.contentHash ? { locale: item.locale, contentHash: item.contentHash } : { locale: item.locale };
    }
    return map;
}
async function galleryReadLabelDocFromDisk(sourceId) {
    const meta = getProjectMeta();
    if (!meta?.filePath || !window.__TAURI__) return undefined;
    const root = String(meta.filePath).replace(/[\\/]+$/, '');
    const full = root + '/Gallery/labels/' + sourceId + '.json';
    try {
        const bytes = await window.__TAURI__.core.invoke('read_binary_file', { path: full });
        const text = new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        return JSON.parse(text);
    } catch (e) {
        return null; // missing (or unreadable) label file
    }
}

async function persistGalleryLabelOperations(ops, prevLabelsBySource) {
    const meta = getProjectMeta();
    if (!meta?.filePath || !window.__TAURI__) return { ok: true, localOnly: true };
    const bySource = new Map();
    for (const op of ops) {
        if (!bySource.has(op.sourceId)) bySource.set(op.sourceId, []);
        bySource.get(op.sourceId).push(op);
    }
    for (const [sourceId, sourceOps] of bySource) {
        const baselineDoc = galleryLabelDocFromMap(sourceId, prevLabelsBySource[sourceId] || {});
        const baselineHash = await gallerySha256Hex(new TextEncoder().encode(galleryStableStringify(baselineDoc)));
        let diskDoc = await galleryReadLabelDocFromDisk(sourceId);
        if (diskDoc === undefined) return { ok: false, sourceId, conflict: 'io' };
        if (!diskDoc) {
            // The label file has not been created yet — persist current state.
            const nextDoc = galleryLabelDocFromMap(sourceId, state.galleryLabels[sourceId] || {});
            const text = JSON.stringify(nextDoc, null, 2) + '\n';
            await window.__TAURI__.core.invoke('write_package_tree', { root: meta.filePath,
                files: [{ relPath: `Gallery/labels/${sourceId}.json`, contentsBase64: base64FromText(text) }] });
            continue;
        }
        let diskHash = await gallerySha256Hex(new TextEncoder().encode(galleryStableStringify(diskDoc)));
        if (diskHash !== baselineHash) {
            // External change: reread and reapply the operation once.
            const firstHash = diskHash;
            diskDoc = await galleryReadLabelDocFromDisk(sourceId);
            if (diskDoc === undefined || !diskDoc) return { ok: false, sourceId };
            diskHash = await gallerySha256Hex(new TextEncoder().encode(galleryStableStringify(diskDoc)));
            if (diskHash !== firstHash) return { ok: false, sourceId };
        }
        const map = galleryLabelMapFromDoc(diskDoc);
        for (const op of sourceOps) {
            if (!op.locale) delete map[op.path];
            else map[op.path] = { locale: op.locale, ...(op.contentHash ? { contentHash: op.contentHash } : {}) };
        }
        const nextDoc = galleryLabelDocFromMap(sourceId, map);
        const text = JSON.stringify(nextDoc, null, 2) + '\n';
        await window.__TAURI__.core.invoke('write_package_tree', { root: meta.filePath,
            files: [{ relPath: `Gallery/labels/${sourceId}.json`, contentsBase64: base64FromText(text) }] });
        state.galleryLabels[sourceId] = galleryLabelMapFromDoc(nextDoc);
    }
    return { ok: true };
}

async function refreshGallery() {
    const token = ++_galleryScanSeq;
    const sources = gallerySources();
    if (!window.__TAURI__) {
        _galleryData = { dirs: sources.map(s => ({ sourceId: s.id, path: gallerySourceLocalPath(s.id), name: s.name, recursive: !!s.recursive, skipDirs: gallerySourceSkipDirs(s), files: [], error: '' })) };
        galleryLastScannedAt = Date.now();
        _galleryMissingSeq++;
        _galleryMissingCaptures = [];
        renderGalleryAll();
        return;
    }
    const result = await Promise.all(sources.map(async (src) => {
        const path = gallerySourceLocalPath(src.id);
        if (!path) return { sourceId: src.id, path: '', name: src.name, recursive: !!src.recursive, skipDirs: gallerySourceSkipDirs(src), files: [], error: 'Local folder path is not configured' };
        try {
            const skipDirs = gallerySourceSkipDirs(src);
            const files = await window.__TAURI__.core.invoke('list_directory_images', {
                path, recursive: !!src.recursive, skipDirs: src.recursive ? skipDirs : []
            });
            return { sourceId: src.id, path, name: src.name, recursive: !!src.recursive, skipDirs, files: Array.isArray(files) ? files : [], error: null };
        } catch (e) {
            return { sourceId: src.id, path, name: src.name, recursive: !!src.recursive, skipDirs: gallerySourceSkipDirs(src), files: [], error: String((e && e.message) || e) };
        }
    }));
    let labelsChanged = false;
    for (const dir of result) {
        for (const f of dir.files) {
            f.__dir = dir.path;
            f.sourceId = dir.sourceId;
            f.rel = galleryNormalizeRel(dir.path, f);
            const dims = await readImageSize(f);
            f.w = dims.w; f.h = dims.h; f.group = dims.group; f.model = dims.model;
            const label = galleryLabelFor(f);
            f.locale = label ? label.locale : null;
            f.labelState = 'unassigned';
            if (label) {
                try {
                    const h = await galleryComputeFileHash(f);
                    f.currentHash = h;
                    if (!label.contentHash) {
                        // First read of a legacy/hash-less label establishes the baseline.
                        label.contentHash = h;
                        labelsChanged = true;
                        f.labelState = 'ok';
                    } else {
                        f.labelState = (h === label.contentHash) ? 'ok' : 'pending';
                    }
                } catch (e) {
                    f.labelState = 'unverified';
                }
            }
        }
        dir.files.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    }
    if (token !== _galleryScanSeq) return; // a newer scan won
    galleryLastScannedAt = Date.now();
    _galleryData = { dirs: result };
    _galleryCardCache.clear(); // new scan = new file objects; rebuild cards once
    if (labelsChanged) { saveState(); if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave(); }
    await refreshGalleryMissingCaptures(result);
    if (token !== _galleryScanSeq) return;
    galleryWriteScanCache(result);
    renderGalleryAll();
}

function galleryAllFiles() {
    const out = galleryProjectCaptureFiles();
    for (const dir of (_galleryData?.dirs || [])) for (const f of dir.files) out.push(f);
    return out;
}

// Project captures are real Gallery images even though they do not belong to
// a folder Source. Keep them as virtual Gallery files backed by their pool
// data URL; this makes Decomposer output browsable/reusable in Gallery Images.
function galleryProjectCaptureFiles() {
    if (!Array.isArray(state.captures)) return [];
    return state.captures.filter(cap => cap && cap.id && cap.src).map(cap => {
        const w = Number(cap.width) || 0;
        const h = Number(cap.height) || 0;
        const sizeClass = classifyScreenshotSize(w, h);
        const file = {
            sourceId: GALLERY_PROJECT_CAPTURE_SOURCE_ID,
            rel: cap.id,
            path: GALLERY_PROJECT_CAPTURE_PATH_PREFIX + cap.id,
            name: cap.name || t('Capture'),
            w, h, group: sizeClass.group, model: sizeClass.model,
            __dir: t('Project Captures'),
            modified: cap.mtimeMs || 0,
            size: 0,
            projectCaptureId: cap.id,
            src: cap.src
        };
        const label = state.galleryLabels?.[file.sourceId]?.[file.rel];
        file.locale = label && typeof label.locale === 'string' ? label.locale : null;
        file.labelState = file.locale ? 'ok' : 'unassigned';
        if (label && label.contentHash) file.currentHash = label.contentHash;
        return file;
    });
}

function galleryReadScanCache(opts = {}) {
    const key = galleryProjectKey();
    if (!key) return null;
    try {
        const all = JSON.parse(localStorage.getItem(GALLERY_SCAN_CACHE_KEY) || '{}') || {};
        let entry = all[key];
        if (!entry && currentProjectId) {
            // contractMap isn't loaded yet during startup priming; the entry
            // also remembers the app-level project id for this lookup.
            for (const k of Object.keys(all)) {
                if (all[k] && all[k].appProjectId === currentProjectId) { entry = all[k]; break; }
            }
        }
        if (!entry || !Array.isArray(entry.dirs)) return null;
        const sources = new Map(gallerySources().map(s => [s.id, s]));
        const useUnfiltered = !!opts.allowUnfiltered && sources.size === 0;
        const dirs = (useUnfiltered ? entry.dirs : entry.dirs.filter(d => sources.has(d.sourceId))).map(d => {
            const src = sources.get(d.sourceId);
            if (!src) return d;
            return Object.assign({}, d, { name: src.name, recursive: !!src.recursive, skipDirs: gallerySourceSkipDirs(src) });
        });
        if (!dirs.length) return null;
        return { dirs, scannedAt: Number(entry.scannedAt) || 0, missing: Array.isArray(entry.missing) ? entry.missing : [] };
    } catch (e) { return null; }
}

function galleryWriteScanCache(dirs) {
    const key = galleryProjectKey();
    if (!key || !Array.isArray(dirs)) return;
    try {
        const all = JSON.parse(localStorage.getItem(GALLERY_SCAN_CACHE_KEY) || '{}') || {};
        all[key] = {
            scannedAt: galleryLastScannedAt || Date.now(),
            appProjectId: currentProjectId || null,
            missing: _galleryMissingCaptures.slice(),
            dirs: dirs.map(d => ({
                sourceId: d.sourceId, path: d.path, name: d.name, recursive: !!d.recursive,
                skipDirs: gallerySourceSkipDirs(d), error: d.error || null,
                files: (d.files || []).map(f => ({
                    name: f.name, path: f.path, rel: f.rel, sourceId: f.sourceId, __dir: f.__dir,
                    w: f.w, h: f.h, group: f.group, model: f.model, modified: f.modified, size: f.size,
                    locale: f.locale, labelState: f.labelState, currentHash: f.currentHash
                }))
            }))
        };
        localStorage.setItem(GALLERY_SCAN_CACHE_KEY, JSON.stringify(all));
    } catch (e) { console.warn('Gallery scan cache unavailable:', e); }
}
const SIDEBAR_COUNT_CACHE_KEY = 'deerworks.sidebarCounts.v1';
let _sidebarCountPreview = null;

function sidebarDeviceCount(device) {
    const actual = groupShots(device).length;
    if (_sidebarCountPreview && typeof _sidebarCountPreview[device] === 'number') return _sidebarCountPreview[device];
    return actual;
}

function gallerySaveSidebarCountsCache() {
    if (!currentProjectId || !state.deviceGroups) return;
    try {
        const counts = {};
        for (const dev of Object.keys(state.deviceGroups)) counts[dev] = (state.deviceGroups[dev].screenshots || []).length;
        const all = JSON.parse(localStorage.getItem(SIDEBAR_COUNT_CACHE_KEY) || '{}') || {};
        all[currentProjectId] = { counts, savedAt: Date.now() };
        localStorage.setItem(SIDEBAR_COUNT_CACHE_KEY, JSON.stringify(all));
    } catch (e) { /* storage unavailable */ }
}

function galleryReadSidebarCountsCache() {
    if (!currentProjectId) return null;
    try {
        const all = JSON.parse(localStorage.getItem(SIDEBAR_COUNT_CACHE_KEY) || '{}') || {};
        return all[currentProjectId] && all[currentProjectId].counts ? all[currentProjectId].counts : null;
    } catch (e) { return null; }
}

// Called immediately after loadProjectsMeta() has resolved currentProjectId,
// BEFORE the (potentially multi-second) IndexedDB loadState() await. That
// keeps the sidebar and Gallery counts from flashing zero on every launch.
function primeSidebarStartupCache() {
    const scan = galleryReadScanCache({ allowUnfiltered: true });
    if (scan) { _galleryData = { dirs: scan.dirs }; _galleryMissingCaptures = scan.missing; }
    const counts = galleryReadSidebarCountsCache();
    if (counts) _sidebarCountPreview = counts;
    if (scan || counts) updateProjectSelector();
}

function galleryNormalFilesFor(filter, sourceFiles) {
    const all = (Array.isArray(sourceFiles) ? sourceFiles : galleryAllFiles()).filter(f => f.labelState !== 'pending');
    if (!filter || filter === 'all') return all;
    if (filter === 'unassigned') return all.filter(f => f.labelState === 'unassigned');
    if (filter === 'shared') return all.filter(f => f.labelState === 'ok' && f.locale === GALLERY_SHARED_LOCALE);
    // A SHARED (BCP 47 "mul") image is discoverable under every language.
    return all.filter(f => f.labelState === 'ok' && ((f.locale || '') === filter || f.locale === GALLERY_SHARED_LOCALE));
}
function gallerySourceSizeFilter(src) {
    const f = (src && src.sizeFilter && typeof src.sizeFilter === 'object') ? src.sizeFilter : {};
    const val = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? v : null;
    return { minWidth: val(f.minWidth), maxWidth: val(f.maxWidth), minHeight: val(f.minHeight), maxHeight: val(f.maxHeight) };
}
function gallerySourceSizeFilterActive(src) {
    const f = gallerySourceSizeFilter(src);
    return f.minWidth !== null || f.maxWidth !== null || f.minHeight !== null || f.maxHeight !== null;
}
function gallerySourceSizeFilteredFiles(files) {
    if (!Array.isArray(files) || !files.length) return files;
    const cache = new Map();
    return files.filter(img => {
        if (!cache.has(img.sourceId)) {
            cache.set(img.sourceId, gallerySourceSizeFilter(gallerySources().find(s => s.id === img.sourceId)));
        }
        const f = cache.get(img.sourceId);
        const w = Number(img.w) || 0, h = Number(img.h) || 0;
        if (f.minWidth !== null && w < f.minWidth) return false;
        if (f.maxWidth !== null && w > f.maxWidth) return false;
        if (f.minHeight !== null && h < f.minHeight) return false;
        if (f.maxHeight !== null && h > f.maxHeight) return false;
        return true;
    });
}
function galleryPendingFiles() {
    return galleryAllFiles().filter(f => f.labelState === 'pending');
}
function galleryGroupsData(files) {
    const all = Array.isArray(files) ? files : galleryAllFiles().filter(f => f.labelState !== 'pending');
    const groups = LIBRARY_SIZE_GROUPS.map(g => ({
        id: g.id, name: g.name, files: all.filter(f => f.group === g.id)
    }));
    groups.push({ id: 'other', name: 'Others', files: all.filter(f => f.group === 'other') });
    return groups;
}
function galleryJoinRootPath(root, rel) {
    const r = String(root || '').replace(/[\\/]+$/, '');
    if (!r) return rel;
    const sep = r.includes('\\') ? '\\' : '/';
    return r + sep + String(rel || '').replace(/^[\\/]+/, '').split('/').join(sep);
}

async function computeGalleryMissingCaptures(dirs) {
    const valid = new Set();
    for (const dir of dirs) for (const f of dir.files) valid.add(dir.sourceId + '|' + f.rel);
    for (const f of galleryProjectCaptureFiles()) valid.add(f.sourceId + '|' + f.rel);
    const missing = [];
    const candidates = [];
    for (const sourceId of Object.keys(state.galleryLabels || {})) {
        const dir = dirs.find(d => d.sourceId === sourceId);
        for (const rel of Object.keys(state.galleryLabels[sourceId] || {})) {
            if (valid.has(sourceId + '|' + rel)) continue;
            if (!dir || dir.error) missing.push({ sourceId, path: rel });
            else candidates.push({ sourceId, path: rel, abs: galleryJoinRootPath(dir.path, rel) });
        }
    }
    if (window.__TAURI__?.core?.invoke && candidates.length) {
        // A source that is still available can temporarily omit files from a
        // scan (recursive off, skipDirs, size filter). Check the real path so
        // those files are not falsely reported as missing.
        const checked = await Promise.all(candidates.map(async (it) => {
            try {
                const exists = await window.__TAURI__.core.invoke('path_is_file', { path: it.abs });
                return exists ? null : { sourceId: it.sourceId, path: it.path };
            } catch (e) {
                return null; // unknown: do not claim it is missing
            }
        }));
        for (const it of checked) if (it) missing.push(it);
    }
    return missing;
}

async function refreshGalleryMissingCaptures(dirs) {
    const seq = ++_galleryMissingSeq;
    const next = await computeGalleryMissingCaptures(dirs || []);
    if (seq !== _galleryMissingSeq) return;
    _galleryMissingCaptures = next;
}

function galleryMissingCaptureLabels() { return _galleryMissingCaptures; }

async function galleryRemoveMissingCaptureEntries(entries) {
    if (!Array.isArray(entries) || !entries.length) return;
    const keys = new Set(entries.map(it => it.sourceId + '|' + it.path));
    for (const it of entries) {
        if (state.galleryLabels?.[it.sourceId]) delete state.galleryLabels[it.sourceId][it.path];
    }
    _galleryMissingCaptures = _galleryMissingCaptures.filter(it => !keys.has(it.sourceId + '|' + it.path));
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    await refreshGalleryMissingCaptures(_galleryData?.dirs || []);
    galleryWriteScanCache(_galleryData?.dirs || []);
    renderGalleryAll();
}

function galleryThumbUrl(f) {
    if (f && f.projectCaptureId) return f.src || '';
    return _libraryThumbCache.get(f.path) || '';
}

// The device frame PNG that belongs to a capture's pixel-size class. Uses
// the same capture→device matcher the editor uses for new placements, so
// once a capture is "an iPhone Duo" its frame is the Duo shell.
function galleryFrameAssetFor(f) {
    if (!f || !f.w || !f.h) return null;
    const cls = matchDeviceClassForCapture(f.w, f.h);
    const base = DEVICE_ASSETS[cls];
    if (!base || !base.surface2d) return null;
    if (cls === 'iphone-duo') {
        return { ...base, surface2d: f.w > f.h ? 'devices/2d/iphone-duo-open.png' : 'devices/2d/iphone-duo-closed.png' };
    }
    return base;
}

// Compose the capture into its 2D device frame at preview resolution.
// drawPlacementSurface does all the aperture/rotation math; it just needs
// a stand-in placement object. Returns a data URL (cached per file/size),
// or the plain thumbnail URL when no frame applies.
function ensureDeviceFrameLoaded(path) {
    const img = getDeviceFrameImg(path);
    if (img.complete && img.naturalWidth) return Promise.resolve(img);
    return new Promise((resolve) => {
        img.addEventListener('load', () => resolve(img), { once: true });
        img.addEventListener('error', () => resolve(img), { once: true });
    });
}

function galleryFramedImage(f, maxSide) {
    const raw = galleryThumbUrl(f);
    if (!galleryShowFrame || !raw) return Promise.resolve(raw);
    const asset = galleryFrameAssetFor(f);
    if (!asset) return Promise.resolve(raw);
    const key = f.path + '|' + f.modified + '|' + maxSide;
    if (_galleryFramedCache.has(key)) return _galleryFramedCache.get(key);
    const p = new Promise((resolve) => {
        let settled = false;
        const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
        const cap = new Image();
        cap.onload = async () => {
            try {
                // The frame PNG loads from disk — wait for it before the
                // aperture math (an unloaded image has width 0 → NaN clip).
                const frameImg = await ensureDeviceFrameLoaded(asset.surface2d);
                if (!frameImg.naturalWidth) { finish(raw); return; }
                const landscape = f.w > f.h;
                // Match the canvas to the DEVICE FRAME's outer aspect (a
                // little different from the raw screenshot aspect). This
                // lets the frame fill the thumbnail instead of leaving a
                // margin around it inside the screenshot-aspect box.
                const frameAspect = frameImg.naturalWidth / frameImg.naturalHeight;
                const outerAspect = landscape === (frameAspect > 1) ? frameAspect : 1 / frameAspect;
                const dims = landscape
                    ? { width: maxSide, height: Math.max(1, Math.round(maxSide / outerAspect)) }
                    : { width: Math.max(1, Math.round(maxSide * outerAspect)), height: maxSide };
                const c = document.createElement('canvas');
                c.width = dims.width; c.height = dims.height;
                const cc = c.getContext('2d');
                cc.imageSmoothingEnabled = true;
                if ('imageSmoothingQuality' in cc) cc.imageSmoothingQuality = 'high';
                const fakePlacement = {
                    deviceClass: matchDeviceClassForCapture(f.w, f.h),
                    screenshot: { scale: 100, x: 0, y: 0, rotation: 0,
                        orientation: landscape ? 'landscape' : 'portrait' }
                };
                drawPlacementSurface(cc, dims, null, fakePlacement, cap, asset);
                try { finish(c.toDataURL('image/png')); } catch (e) { finish(raw); }
            } catch (e) { finish(raw); }
        };
        cap.onerror = () => finish(raw);
        cap.src = raw;
    });
    _galleryFramedCache.set(key, p);
    return p;
}
function galleryImageMetaText(f) {
    const bits = [];
    if (f.__dir) bits.push(galleryDirName(f.__dir));
    if (f.w && f.h) bits.push(`${f.w}×${f.h}`);
    return bits.join(' · ');
}

let _galleryCardTooltipEl = null;

function galleryCardSourceName(f) {
    const src = gallerySources().find(s => s.id === f.sourceId);
    return (src && src.name) || galleryDirName(f.__dir || '') || '';
}

function galleryCardCategoryName(f) {
    if (f.model) return f.model;
    if (f.group === 'other') return t('Others');
    return f.group || '';
}

function galleryCardTooltipParts(f) {
    const source = galleryCardSourceName(f);
    const category = galleryCardCategoryName(f);
    const resolution = (f.w && f.h) ? `${f.w} × ${f.h}` : '';
    return [f.name || '', source || '—', category || '—', resolution || '—'];
}

function hideGalleryCardTooltip() {
    if (_galleryCardTooltipTimer) { clearTimeout(_galleryCardTooltipTimer); _galleryCardTooltipTimer = null; }
    if (_galleryCardTooltipEl) _galleryCardTooltipEl.hidden = true;
}

let _galleryCardTooltipTimer = null;
function showGalleryCardTooltip(card, f) {
    // Hover delay: don't pop the tooltip the instant the pointer touches a
    // card — wait a couple of seconds (cancelled on pointerleave / scroll).
    if (_galleryCardTooltipTimer) clearTimeout(_galleryCardTooltipTimer);
    _galleryCardTooltipTimer = setTimeout(() => {
        _galleryCardTooltipTimer = null;
        if (!card.isConnected) return;
        showGalleryCardTooltipNow(card, f);
    }, 2000);
}

function showGalleryCardTooltipNow(card, f) {
    if (!_galleryCardTooltipEl) {
        const tip = document.createElement('div');
        tip.className = 'gallery-card-tooltip';
        tip.setAttribute('role', 'tooltip');
        tip.hidden = true;
        document.body.appendChild(tip);
        _galleryCardTooltipEl = tip;
    }
    const tip = _galleryCardTooltipEl;
    tip.replaceChildren();
    const parts = galleryCardTooltipParts(f);
    for (let i = 0; i < parts.length; i++) {
        const line = document.createElement('div');
        line.className = i === 0 ? 'gallery-card-tooltip-name' : 'gallery-card-tooltip-line';
        line.textContent = parts[i];
        tip.appendChild(line);
    }
    tip.hidden = false;
    const r = card.getBoundingClientRect();
    const gap = 8;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = r.left + (r.width - tw) / 2;
    left = Math.max(gap, Math.min(window.innerWidth - tw - gap, left));
    let top = r.top - th - gap;
    if (top < gap) top = Math.min(window.innerHeight - th - gap, r.bottom + gap);
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
}

function galleryRowButton(label, action, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gallery-row-btn';
    b.textContent = label;
    b.dataset.action = action;
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
}

function galleryLastScannedText() {
    if (!galleryLastScannedAt) return t('Not scanned yet');
    const sec = Math.max(0, Math.floor((Date.now() - galleryLastScannedAt) / 1000));
    if (sec < 60) return t('Just now');
    const min = Math.floor(sec / 60);
    if (min < 60) return t('{n} min ago', { n: min });
    const hr = Math.floor(min / 60);
    if (hr < 24) return t('{n} h ago', { n: hr });
    return new Date(galleryLastScannedAt).toLocaleDateString();
}

function gallerySizeFilterSummary(sf) {
    const hasW = sf && (sf.minWidth !== null || sf.maxWidth !== null);
    const hasH = sf && (sf.minHeight !== null || sf.maxHeight !== null);
    if (!hasW && !hasH) return '';
    if (hasW && hasH && sf.minWidth !== null && sf.maxWidth === null && sf.maxHeight === null && sf.minWidth === sf.minHeight) {
        return t('Min {w} × {h}', { w: sf.minWidth, h: sf.minHeight });
    }
    const rangeText = (min, max) => {
        if (min !== null && max !== null) return min + '–' + max;
        if (min !== null) return '≥ ' + min;
        return '≤ ' + max;
    };
    const parts = [];
    if (hasW) parts.push(t('Width') + ' ' + rangeText(sf.minWidth, sf.maxWidth));
    if (hasH) parts.push(t('Height') + ' ' + rangeText(sf.minHeight, sf.maxHeight));
    return parts.join(' · ');
}

function gallerySourceScanSummary(dir, src) {
    const parts = [dir.recursive ? t('Recursive') : t('Top level only')];
    const sizeText = gallerySizeFilterSummary(gallerySourceSizeFilter(src));
    if (sizeText) parts.push(sizeText);
    const skipped = gallerySourceSkipDirs(dir).length;
    if (dir.recursive && skipped) parts.push(t('{n} skipped', { n: skipped }));
    return parts.join(' · ');
}

function buildGalleryDirRow(dir, compact) {
    const row = document.createElement('div');
    row.className = 'gallery-dir-row' + (dir.error ? ' missing' : '');
    row.dataset.path = dir.path;
    row.dataset.sourceId = dir.sourceId || '';
    const icon = document.createElement('span');
    icon.className = 'gallery-dir-icon';
    icon.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>';

    const src = gallerySources().find(s => s.id === dir.sourceId) || null;
    const sizeFilterOn = gallerySourceSizeFilterActive(src);
    const total = dir.files.length;
    const shownCount = (!dir.error && sizeFilterOn) ? gallerySourceSizeFilteredFiles(dir.files).length : total;
    const statusForCompact = dir.error
        ? t('Folder not found')
        : (sizeFilterOn ? t('{n} of {m} images', { n: shownCount, m: total }) : t('{n} images', { n: total }));

    if (compact) {
        const meta = document.createElement('div');
        meta.className = 'gallery-dir-meta';
        const name = document.createElement('div');
        name.className = 'gallery-dir-name';
        name.textContent = dir.name;
        const path = document.createElement('div');
        path.className = 'gallery-dir-path';
        path.textContent = dir.path;
        const status = document.createElement('div');
        status.className = 'gallery-dir-status';
        status.textContent = statusForCompact;
        meta.append(name, path, status);
        row.append(icon, meta);
        return row;
    }

    row.classList.add('gallery-source-row');
    const top = document.createElement('div');
    top.className = 'gallery-source-top';
    const heading = document.createElement('div');
    heading.className = 'gallery-source-heading';
    const titleLine = document.createElement('div');
    titleLine.className = 'gallery-source-title-line';
    titleLine.appendChild(icon);
    const name = document.createElement('div');
    name.className = 'gallery-source-name';
    name.textContent = dir.name;
    titleLine.appendChild(name);
    if (dir.error) {
        const badge = document.createElement('span');
        badge.className = 'gallery-source-badge unavailable';
        badge.textContent = t('Unavailable');
        badge.title = dir.error;
        titleLine.appendChild(badge);
    }
    const path = document.createElement('div');
    path.className = 'gallery-source-path';
    path.textContent = dir.path;
    heading.append(titleLine, path);
    top.append(heading);

    const more = document.createElement('details');
    more.className = 'gallery-source-more';
    const moreSummary = document.createElement('summary');
    moreSummary.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>';
    moreSummary.title = t('More');
    moreSummary.setAttribute('aria-label', t('More'));
    more.appendChild(moreSummary);
    const moreMenu = document.createElement('div');
    moreMenu.className = 'gallery-source-menu';
    moreMenu.setAttribute('role', 'menu');
    const addMenuItem = (label, onClick, danger) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'menuitem');
        if (danger) btn.className = 'danger';
        btn.textContent = label;
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            more.open = false;
            onClick();
        });
        moreMenu.appendChild(btn);
    };
    if (dir.error) {
        addMenuItem(t('Locate Folder…'), () => galleryRelocateSource(dir.sourceId));
    }
    if (!dir.error) {
        addMenuItem(t('Show in Finder'), async () => {
            try {
                if (window.__TAURI__?.opener?.revealItemInDir) await window.__TAURI__.opener.revealItemInDir(dir.path);
                else await window.__TAURI__.opener.openPath(dir.path);
            } catch (e) {
                try { await window.__TAURI__.opener.openPath(dir.path); }
                catch (e2) { showAppAlert(t('Could not open the folder'), 'error'); }
            }
        });
    }
    addMenuItem(t('Remove'), () => galleryRemoveSource(dir.sourceId), true);
    more.appendChild(moreMenu);
    top.appendChild(more);
    row.appendChild(top);

    // Prominent image count + scan recency.
    const stats = document.createElement('div');
    stats.className = 'gallery-source-stats';
    const countEl = document.createElement('span');
    countEl.className = 'gallery-source-count';
    countEl.textContent = shownCount.toLocaleString();
    const unit = document.createElement('span');
    unit.className = 'gallery-source-unit';
    unit.textContent = sizeFilterOn ? t('matching images') : t('images');
    stats.append(countEl, unit);
    if (sizeFilterOn) {
        const sep = document.createElement('span');
        sep.className = 'gallery-source-sep'; sep.textContent = '·';
        const totalEl = document.createElement('span');
        totalEl.className = 'gallery-source-total';
        totalEl.textContent = t('{m} total', { m: total.toLocaleString() });
        stats.append(sep, totalEl);
    }
    if (dir.error) {
        const err = document.createElement('span');
        err.className = 'gallery-source-error';
        err.textContent = dir.error;
        stats.appendChild(err);
    }
    row.appendChild(stats);

    const scanSummary = document.createElement('div');
    scanSummary.className = 'gallery-source-scan-summary';
    scanSummary.textContent = gallerySourceScanSummary(dir, src);
    row.appendChild(scanSummary);

    // Scanning Settings — collapsed by default; Recursive, dimensions and
    // skipped directories live inside so the source list stays lightweight.
    const settings = document.createElement('details');
    settings.className = 'gallery-source-settings';
    settings.dataset.sourceId = dir.sourceId || '';
    if (gallerySourceSettingsOpen.has(dir.sourceId)) settings.open = true;
    const settingsSummary = document.createElement('summary');
    settingsSummary.textContent = t('Scanning Settings');
    settings.appendChild(settingsSummary);
    const settingsBody = document.createElement('div');
    settingsBody.className = 'gallery-source-settings-body';

    // Include subdirectories toggle.
    const recursiveRow = document.createElement('label');
    recursiveRow.className = 'gallery-source-setting-toggle';
    const recursiveText = document.createElement('span');
    recursiveText.className = 'gallery-source-setting-copy';
    const recursiveTitle = document.createElement('strong');
    recursiveTitle.textContent = t('Include subdirectories');
    recursiveText.append(recursiveTitle);
    recursiveRow.title = t('Scan images in nested folders.');
    const recursiveInput = document.createElement('input');
    recursiveInput.type = 'checkbox';
    recursiveInput.checked = !!dir.recursive;
    recursiveInput.setAttribute('aria-label', t('Include subdirectories'));
    recursiveInput.addEventListener('change', () => galleryToggleRecursive(dir.sourceId));
    recursiveRow.append(recursiveInput, recursiveText);
    settingsBody.appendChild(recursiveRow);

    // Image dimensions filter.
    const dimBlock = document.createElement('div');
    dimBlock.className = 'gallery-source-setting-block';
    const dimTitle = document.createElement('strong');
    dimTitle.textContent = t('Image Dimensions');
    const dimDesc = document.createElement('span');
    dimDesc.className = 'gallery-source-setting-desc';
    dimDesc.textContent = t('Only include images within these dimensions.');
    dimBlock.append(dimTitle, dimDesc);
    const dimRow = document.createElement('div');
    dimRow.className = 'gallery-source-dimensions';
    const dimInputs = {};
    const sf = gallerySourceSizeFilter(src);
    const addDim = (labelText, minKey, maxKey) => {
        const pair = document.createElement('label');
        pair.className = 'gallery-size-pair';
        const lab = document.createElement('span');
        lab.textContent = labelText;
        const min = document.createElement('input');
        const max = document.createElement('input');
        for (const el of [min, max]) {
            el.type = 'number'; el.min = '0'; el.step = '1'; el.className = 'gallery-size-inline';
        }
        min.placeholder = t('Minimum'); max.placeholder = t('Maximum');
        min.setAttribute('aria-label', t('Minimum') + ' ' + labelText);
        max.setAttribute('aria-label', t('Maximum') + ' ' + labelText);
        min.value = sf[minKey] === null ? '' : String(sf[minKey]);
        max.value = sf[maxKey] === null ? '' : String(sf[maxKey]);
        dimInputs[minKey] = min; dimInputs[maxKey] = max;
        const dash = document.createElement('span'); dash.className = 'gallery-size-dash'; dash.textContent = '–';
        pair.append(lab, min, dash, max);
        dimRow.appendChild(pair);
    };
    addDim(t('Width') + ' (px)', 'minWidth', 'maxWidth');
    addDim(t('Height') + ' (px)', 'minHeight', 'maxHeight');
    dimBlock.appendChild(dimRow);

    const applySizeFilter = () => {
        const val = (el) => {
            const raw = el.value.trim();
            if (!raw) return null;
            const v = Number(raw);
            return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
        };
        const next = { minWidth: val(dimInputs.minWidth), maxWidth: val(dimInputs.maxWidth),
            minHeight: val(dimInputs.minHeight), maxHeight: val(dimInputs.maxHeight) };
        if ((next.minWidth !== null && next.maxWidth !== null && next.minWidth > next.maxWidth) ||
            (next.minHeight !== null && next.maxHeight !== null && next.minHeight > next.maxHeight)) {
            showAppAlert(t('Minimum cannot exceed maximum.'), 'error');
            return;
        }
        const clean = {};
        for (const k of Object.keys(next)) if (next[k] !== null) clean[k] = next[k];
        if (Object.keys(clean).length) src.sizeFilter = clean; else delete src.sizeFilter;
        saveState();
        if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
        renderGalleryAll();
    };
    for (const input of Object.values(dimInputs)) {
        input.addEventListener('change', applySizeFilter);
        input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); applySizeFilter(); } });
    }
    settingsBody.appendChild(dimBlock);

    // Skipped directories (only meaningful while recursive scanning is on).
    if (dir.recursive) {
        const skips = gallerySourceSkipDirs(dir);
        const skipBlock = document.createElement('div');
        skipBlock.className = 'gallery-source-setting-block gallery-dir-skips';
        const skipHead = document.createElement('div');
        skipHead.className = 'gallery-skip-head';
        const skipTitle = document.createElement('strong');
        skipTitle.textContent = t('Skipped Directories');
        const skipCount = document.createElement('span');
        skipCount.className = 'gallery-skip-count';
        skipCount.textContent = t('{n} excluded', { n: skips.length });
        skipHead.append(skipTitle, skipCount);
        skipBlock.appendChild(skipHead);
        const skipList = document.createElement('div');
        skipList.className = 'gallery-skip-list';
        for (const skip of skips) {
            const chip = document.createElement('span');
            chip.className = 'gallery-skip-chip';
            const chipText = document.createElement('span');
            chipText.textContent = skip;
            const rm = document.createElement('button');
            rm.type = 'button'; rm.className = 'gallery-skip-remove'; rm.textContent = '×';
            rm.title = t('Remove') + ' ' + skip;
            rm.setAttribute('aria-label', rm.title);
            rm.addEventListener('click', (e) => { e.stopPropagation(); galleryRemoveSkippedDirectory(dir.sourceId, skip); });
            chip.append(chipText, rm);
            skipList.appendChild(chip);
        }
        const addSkip = document.createElement('button');
        addSkip.type = 'button'; addSkip.className = 'gallery-skip-add';
        addSkip.textContent = '+ ' + t('Add directory');
        addSkip.addEventListener('click', (e) => { e.stopPropagation(); galleryAddSkippedDirectory(dir.sourceId); });
        skipList.appendChild(addSkip);
        skipBlock.appendChild(skipList);
        settingsBody.appendChild(skipBlock);
    }

    settings.appendChild(settingsBody);
    settings.addEventListener('toggle', () => {
        if (settings.open) gallerySourceSettingsOpen.add(dir.sourceId);
        else gallerySourceSettingsOpen.delete(dir.sourceId);
    });
    row.appendChild(settings);
    return row;
}

function applyGalleryFoldersCollapsed() {
    const panel = document.getElementById('gallery-folders-panel');
    const list = document.getElementById('gallery-dir-list');
    const btn = document.getElementById('gallery-folders-toggle');
    if (panel) panel.classList.toggle('collapsed', galleryFoldersCollapsed);
    if (list) list.hidden = galleryFoldersCollapsed;
    if (btn) {
        btn.setAttribute('aria-expanded', galleryFoldersCollapsed ? 'false' : 'true');
        const label = t(galleryFoldersCollapsed ? 'Expand folders' : 'Collapse folders');
        btn.setAttribute('aria-label', label);
        btn.title = label;
    }
}

function renderGalleryDirList() {
    const host = document.getElementById('gallery-dir-list');
    if (!host) return;
    host.innerHTML = '';
    const dirs = _galleryData ? _galleryData.dirs : gallerySources().map(src => ({ sourceId: src.id, path: gallerySourceLocalPath(src.id), name: src.name, recursive: !!src.recursive, skipDirs: gallerySourceSkipDirs(src), files: [], error: gallerySourceLocalPath(src.id) ? null : 'Local folder path is not configured' }));
    if (!dirs.length) {
        const empty = document.createElement('div');
        empty.className = 'gallery-empty-small';
        empty.textContent = t('No folders yet. Add a folder that contains device captures.');
        host.appendChild(empty);
        return;
    }
    dirs.forEach(d => host.appendChild(buildGalleryDirRow(d, false)));
}

function galleryFilterOptionLabel(code) {
    if (code === 'all') return t('All');
    if (code === 'unassigned') return t('Unassigned');
    if (code === 'shared') return t('Universal');
    if (code === GALLERY_SHARED_LOCALE) return t('Universal');
    return getLanguageDisplayName(code);
}

function galleryFilterOptions() {
    return ['all', ...state.projectLanguages, 'shared', 'unassigned'];
}
function galleryGroupFilter(groupId) {
    const active = galleryGroupFilters.get(groupId) || 'all';
    return galleryFilterOptions().includes(active) ? active : 'all';
}
function galleryVisibleFiles() {
    const normal = gallerySourceSizeFilteredFiles(galleryAllFiles().filter(f => f.labelState !== 'pending'));
    const out = [];
    for (const g of galleryGroupsData(normal)) {
        if (!g.files.length) continue;
        out.push(...galleryNormalFilesFor(galleryGroupFilter(g.id), g.files));
    }
    return out;
}

function renderGalleryFilterBar(host, files, activeCode, onSelect) {
    if (!host) return;
    host.innerHTML = '';
    const opts = galleryFilterOptions();

    const addButton = (parent, code, iconOnly) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gallery-filter-btn' + (activeCode === code ? ' active' : '');
        btn.dataset.filter = code;
        const label = galleryFilterOptionLabel(code);
        const countNum = galleryNormalFilesFor(code, files).length;
        let icon = null;
        if (code === 'all') {
            icon = document.createElement('span');
            icon.className = 'gallery-filter-icon';
            icon.innerHTML = GALLERY_ALL_ICON_SVG;
        } else if (code === 'shared') {
            icon = document.createElement('span');
            icon.className = 'gallery-filter-icon';
            icon.innerHTML = GALLERY_EARTH_ICON_SVG;
        } else if (code === 'unassigned') {
            icon = document.createElement('span');
            icon.className = 'gallery-filter-icon gallery-filter-question';
            icon.textContent = '?';
        } else {
            // Language filters: no nested square glyph; use a compact
            // short label instead (EN / 简中 / 繁中 / ES ...).
            icon = document.createElement('span');
            icon.className = 'gallery-filter-short';
            icon.textContent = galleryFilterLanguageShortLabel(code);
        }
        btn.appendChild(icon);
        if (!iconOnly) {
            const text = document.createElement('span');
            text.textContent = label;
            btn.appendChild(text);
        }
        const count = document.createElement('span');
        count.className = 'gallery-filter-count';
        count.textContent = String(countNum);
        btn.appendChild(count);
        const description = code === 'all' ? t('Show all screenshots in this category.')
            : code === 'unassigned' ? t('Screenshots with no language assigned.')
            : code === 'shared' ? t('Screenshots included in every language filter.')
            : '';
        btn.title = description ? label + ' — ' + description : label;
        btn.setAttribute('aria-label', btn.title);
        btn.addEventListener('click', () => onSelect(code));
        parent.appendChild(btn);
    };

    // First group: special ownership filters (icon + text).
    const statusGroup = document.createElement('span');
    statusGroup.className = 'gallery-filter-group';
    statusGroup.setAttribute('aria-label', t('Special labels'));
    for (const code of ['all', 'unassigned', 'shared']) addButton(statusGroup, code, true);
    host.appendChild(statusGroup);

    // Second group: concrete language filters (icon + count only).
    const languageGroup = document.createElement('span');
    languageGroup.className = 'gallery-filter-group';
    languageGroup.setAttribute('aria-label', t('Languages'));
    for (const code of state.projectLanguages) addButton(languageGroup, code, true);
    if (state.projectLanguages.length) {
        const sep = document.createElement('span');
        sep.className = 'gallery-filter-sep';
        sep.setAttribute('aria-hidden', 'true');
        host.appendChild(sep);
        host.appendChild(languageGroup);
    }

    // Third group: language options (icon + numeric count only).
    const optionsWrap = document.createElement('span');
    optionsWrap.className = 'gallery-filter-group';
    const sep2 = document.createElement('span');
    sep2.className = 'gallery-filter-sep';
    sep2.setAttribute('aria-hidden', 'true');
    host.appendChild(sep2);
    const optionsBtn = document.createElement('button');
    optionsBtn.type = 'button';
    optionsBtn.className = 'gallery-filter-btn gallery-filter-options-btn';
    optionsBtn.innerHTML = '<span class="gallery-filter-icon">' + GALLERY_LANGUAGE_OPTIONS_ICON_SVG + '</span>';
    optionsBtn.title = t('Language options');
    optionsBtn.setAttribute('aria-label', optionsBtn.title);
    optionsBtn.addEventListener('click', () => {
        if (typeof openLanguagesModal === 'function') openLanguagesModal();
    });
    optionsWrap.appendChild(optionsBtn);
    host.appendChild(optionsWrap);
}

function galleryGroupSelectActive(groupId) {
    return gallerySelectGroups.has(groupId);
}
function gallerySelectActiveForFile(f) {
    return gallerySelectGroups.has((f && f.group) || 'other');
}

function setGallerySelectMode(on, groupId) {
    if (groupId == null) {
        gallerySelectGroups.clear();
        gallerySelectedKeys.clear();
        renderGalleryGroups();
        return;
    }
    if (on) {
        gallerySelectGroups.add(groupId);
    } else {
        gallerySelectGroups.delete(groupId);
        for (const f of galleryAllFiles()) {
            if ((f.group || 'other') === groupId) gallerySelectedKeys.delete(galleryLabelKey(f));
        }
    }
    renderGalleryGroups();
}

function toggleGallerySelection(f) {
    const k = galleryLabelKey(f);
    if (gallerySelectedKeys.has(k)) gallerySelectedKeys.delete(k); else gallerySelectedKeys.add(k);
    renderGalleryGroups();
}

function gallerySelectAllShown(files) {
    for (const f of (files || galleryVisibleFiles())) gallerySelectedKeys.add(galleryLabelKey(f));
    renderGalleryGroups();
}

function galleryCloseLabelMenu() {
    document.querySelectorAll('.gallery-lang-menu').forEach(el => el.remove());
}

async function setGalleryLanguageForFiles(files, locale) {
    if (!files || !files.length) return;
    // A content-changed image only accepts an explicit single-image confirm.
    const allowed = files.filter(f => f.labelState !== 'pending' || files.length === 1);
    if (!allowed.length) return;
    // Baseline for the operation writer: labels as last loaded/applied.
    const prevLabelsBySource = {};
    for (const f of allowed) {
        if (!(f.sourceId in prevLabelsBySource)) {
            prevLabelsBySource[f.sourceId] = JSON.parse(JSON.stringify(state.galleryLabels?.[f.sourceId] || {}));
        }
    }

    // Apply the visible label state FIRST so the category filter counts
    // update immediately after choosing a language. Hashing / writing the
    // label file can take a moment for several files and must not hold the
    // toolbar counts hostage.
    for (const f of allowed) {
        if (!state.galleryLabels) state.galleryLabels = {};
        if (!state.galleryLabels[f.sourceId]) state.galleryLabels[f.sourceId] = {};
        if (!locale) {
            delete state.galleryLabels[f.sourceId][f.rel];
            f.locale = null; f.labelState = 'unassigned';
        } else {
            const knownHash = (typeof f.currentHash === 'string' && f.currentHash) ? f.currentHash : null;
            state.galleryLabels[f.sourceId][f.rel] = knownHash ? { locale, contentHash: knownHash } : { locale };
            f.locale = locale; f.labelState = 'ok';
        }
    }
    galleryCloseLabelMenu();
    renderGalleryAll();

    let ops = [];
    if (locale) {
        const needHash = allowed.filter(f => !(typeof f.currentHash === 'string' && f.currentHash));
        if (needHash.length) {
            const hashes = await Promise.all(needHash.map(async (f) => {
                try { return [f, await galleryComputeFileHash(f)]; }
                catch (e) { console.warn('Gallery label hash failed:', e); return [f, null]; }
            }));
            for (const [f, h] of hashes) {
                if (!h) continue;
                f.currentHash = h;
                const lab = state.galleryLabels[f.sourceId] && state.galleryLabels[f.sourceId][f.rel];
                if (lab && lab.locale === locale) lab.contentHash = h;
            }
        }
        ops = allowed.map(f => {
            const lab = state.galleryLabels[f.sourceId] && state.galleryLabels[f.sourceId][f.rel];
            const op = { sourceId: f.sourceId, path: f.rel, locale };
            if (lab && lab.contentHash) op.contentHash = lab.contentHash;
            return op;
        });
    } else {
        ops = allowed.map(f => ({ sourceId: f.sourceId, path: f.rel, locale: null }));
    }

    saveState();
    let writeResult = { ok: true };
    try {
        writeResult = await persistGalleryLabelOperations(ops, prevLabelsBySource);
    } catch (e) {
        console.error('Gallery label write failed:', e);
        writeResult = { ok: false, sourceId: '', error: e };
    }
    if (!writeResult.ok) {
        // Roll the in-memory label edit back to the pre-operation baseline.
        for (const sid of Object.keys(prevLabelsBySource)) state.galleryLabels[sid] = prevLabelsBySource[sid];
        saveState();
        renderGalleryAll();
        await showAppAlert(t('Gallery write conflict — the project labels changed externally. Reload the project and try again.'), 'error');
        refreshGallery();
        return;
    }
    saveState();
    await refreshGalleryMissingCaptures(_galleryData?.dirs || []);
    galleryWriteScanCache(_galleryData?.dirs || []);
    renderGalleryAll();
}

function showGalleryLabelMenu(files, anchor, opts) {
    if (!Array.isArray(files)) files = [files];
    galleryCloseLabelMenu();
    if (!files.length) return;
    const f0 = files[0];
    const menu = document.createElement('div');
    menu.className = 'gallery-lang-menu';
    menu.addEventListener('click', (e) => e.stopPropagation());

    const assignMode = !!(opts && opts.assign);
    const title = document.createElement('div');
    title.className = 'gallery-lang-menu-title';
    if (assignMode) title.textContent = t('Assign language');
    else if (files.length > 1) title.textContent = t('Set language');
    else if (f0.labelState === 'pending') title.textContent = t('Image changed — confirm language');
    else title.textContent = t('Set language');
    menu.appendChild(title);

    if (assignMode) {
        // Assign picker: Universal first (the "all languages" option),
        // then each concrete language. Unassigned is reached via Clear
        // assignment in the toolbar (no extra menu entry here).
        const sharedFirst = document.createElement('button');
        sharedFirst.type = 'button';
        sharedFirst.className = 'gallery-lang-option gallery-lang-option-universal' +
            ((files.length === 1 && f0.labelState === 'ok' && f0.locale === GALLERY_SHARED_LOCALE) ? ' current' : '');
        const nm = document.createElement('span');
        nm.className = 'gallery-lang-option-name';
        nm.textContent = t('Universal');
        const sub = document.createElement('span');
        sub.className = 'gallery-lang-option-sub';
        sub.textContent = t('All languages');
        sharedFirst.appendChild(nm);
        sharedFirst.appendChild(sub);
        sharedFirst.addEventListener('click', () => setGalleryLanguageForFiles(files, GALLERY_SHARED_LOCALE));
        menu.appendChild(sharedFirst);
    }

    if (files.length === 1 && f0.labelState === 'pending') {
        const warn = document.createElement('div');
        warn.className = 'gallery-lang-menu-warn';
        warn.textContent = t('The image content changed. Original language: {lang}', { lang: f0.locale === GALLERY_SHARED_LOCALE ? t('Universal') : getLanguageDisplayName(f0.locale) });
        menu.appendChild(warn);
    }

    for (const loc of state.projectLanguages) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'gallery-lang-option' + ((files.length === 1 && f0.labelState === 'ok' && f0.locale === loc) ? ' current' : '');
        b.textContent = getLanguageDisplayName(loc);
        // Default-locale prefill is a suggestion only: it is not written
        // until the user explicitly clicks it here.
        if (files.length === 1 && f0.labelState === 'unassigned' && loc === state.defaultLocale) {
            b.textContent += ' · ' + t('Suggested');
        }
        b.addEventListener('click', () => setGalleryLanguageForFiles(files, loc));
        menu.appendChild(b);
    }
    if (!assignMode) {
        const sharedBtn = document.createElement('button');
        sharedBtn.type = 'button';
        sharedBtn.className = 'gallery-lang-option' +
            ((files.length === 1 && f0.labelState === 'ok' && f0.locale === GALLERY_SHARED_LOCALE) ? ' current' : '');
        sharedBtn.textContent = t('Universal');
        sharedBtn.addEventListener('click', () => setGalleryLanguageForFiles(files, GALLERY_SHARED_LOCALE));
        menu.appendChild(sharedBtn);

        const clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'gallery-lang-option clear';
        clear.textContent = t('Unassigned');
        clear.addEventListener('click', () => setGalleryLanguageForFiles(files, null));
        menu.appendChild(clear);
    }

    document.body.appendChild(menu);
    const rect = anchor.getBoundingClientRect();
    const mw = Math.min(230, window.innerWidth - 16);
    menu.style.width = mw + 'px';
    menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, rect.left)) + 'px';
    menu.style.top = Math.max(8, Math.min(window.innerHeight - 300, rect.bottom + 4)) + 'px';
    setTimeout(() => {
        if (!menu.isConnected) return;
        const closeOnce = (ev) => {
            if (menu.contains(ev.target)) return;
            galleryCloseLabelMenu();
            document.removeEventListener('pointerdown', closeOnce, true);
        };
        document.addEventListener('pointerdown', closeOnce, true);
    }, 0);
}

const GALLERY_ALL_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>';
const GALLERY_LANGUAGE_OPTIONS_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/></svg>';
const GALLERY_FRAME_ICON_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/></svg>';
const GALLERY_EARTH_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.54 15H17a2 2 0 0 0-2 2v4.54"/><path d="M7 3.34V5a3 3 0 0 0 3 3 2 2 0 0 1 2 2 2 2 0 0 0 2 2 2 2 0 0 0 2-2 2 2 0 0 0 2-2h3.17"/><path d="M11 21.95V18a2 2 0 0 0-2-2 2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05"/><circle cx="12" cy="12" r="10"/></svg>';
const GALLERY_LOCALE_GLYPHS = {
    'en-US': 'EN', 'en-GB': 'EN', 'zh-Hans': '简', 'zh-Hant': '繁',
    'ja-JP': 'あ', 'ko-KR': '한', 'de-DE': 'DE', 'fr-FR': 'FR',
    'es-ES': 'ES', 'it-IT': 'IT', 'pt-BR': 'PT', 'nl-NL': 'NL',
    'ru-RU': 'RU', 'ar-SA': 'AR', 'hi-IN': 'HI', 'tr-TR': 'TR',
    'fi-FI': 'FI', 'th-TH': 'TH', 'vi-VN': 'VI', 'id-ID': 'ID'
};
const GALLERY_FILTER_SHORT_LABELS = {
    'en-US': 'EN', 'en-GB': 'EN', 'zh-Hans': '简', 'zh-Hant': '繁',
    'ja-JP': 'あ', 'ko-KR': '한', 'de-DE': 'DE', 'fr-FR': 'FR',
    'es-ES': 'ES', 'it-IT': 'IT', 'pt-BR': 'PT', 'nl-NL': 'NL',
    'ru-RU': 'RU', 'ar-SA': 'AR', 'hi-IN': 'HI', 'tr-TR': 'TR',
    'fi-FI': 'FI', 'th-TH': 'TH', 'vi-VN': 'VI', 'id-ID': 'ID'
};
function galleryFilterLanguageShortLabel(code) {
    if (GALLERY_FILTER_SHORT_LABELS[code]) return GALLERY_FILTER_SHORT_LABELS[code];
    const primary = String(code).split('-')[0].toLowerCase();
    if (primary === 'zh') return /hant/i.test(code) ? '繁' : '简';
    return primary.slice(0, 2).toUpperCase();
}
function galleryLocaleGlyph(locale) {
    if (!locale) return '?';
    if (GALLERY_LOCALE_GLYPHS[locale]) return GALLERY_LOCALE_GLYPHS[locale];
    // Unknown/custom BCP 47 locale: use its primary language subtag as a
    // compact square glyph rather than a country flag.
    const primary = String(locale).split('-')[0];
    return primary ? primary.slice(0, 2).toUpperCase() : '?';
}
function setGalleryCardLangIcon(el, f) {
    if (f.locale === GALLERY_SHARED_LOCALE) {
        el.textContent = '';
        el.innerHTML = GALLERY_EARTH_ICON_SVG;
        el.classList.add('is-earth');
    } else {
        el.classList.remove('is-earth');
        el.textContent = f.locale ? galleryLocaleGlyph(f.locale) : '?';
    }
}
function galleryCardLangName(f, pending) {
    const name = f.locale === GALLERY_SHARED_LOCALE ? t('Universal') : (f.locale ? getLanguageDisplayName(f.locale) : t('Unassigned'));
    return pending ? t('Needs review') + ' · ' + name : name;
}

function buildGalleryCard(f, pending) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'gallery-card' + (pending ? ' is-pending' : '') + (gallerySelectActiveForFile(f) && gallerySelectedKeys.has(galleryLabelKey(f)) ? ' selected' : '');
    card.dataset.landscape = f.w > f.h ? '1' : '0';
    card.dataset.aspect = String(f.w / f.h);
    card.dataset.tablet = (/^ipad-/.test(f.group || '') || f.group === 'iphone-duo') ? '1' : '0';
    card.dataset.duo = f.group === 'iphone-duo' ? (Math.min(f.w, f.h) < 1500 ? 'folded' : 'open') : '';
    card.dataset.group = f.group || '';
    card.dataset.sourceId = f.sourceId || '';
    card.dataset.rel = f.rel || '';
    card.setAttribute('aria-label', galleryCardTooltipParts(f).join(' · '));
    card.setAttribute('data-no-i18n', '');

    const thumb = document.createElement('span');
    thumb.className = 'gallery-card-thumb';
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = '';
    const url = galleryThumbUrl(f);
    if (galleryShowFrame && galleryFrameAssetFor(f)) {
        card.dataset.framed = '1';
        galleryFramedImage(f, 480).then(u => { if (u) img.src = u; });
    } else if (url) img.src = url;
    thumb.appendChild(img);
    if (f.w > f.h) thumb.classList.add('is-landscape');
    card.appendChild(thumb);

    if (gallerySelectActiveForFile(f) && !pending) {
        const chk = document.createElement('span');
        chk.className = 'gallery-card-check';
        chk.textContent = gallerySelectedKeys.has(galleryLabelKey(f)) ? '✓' : '';
        card.appendChild(chk);
    }

    const info = document.createElement('span');
    info.className = 'gallery-card-info';

    const langTag = document.createElement('span');
    langTag.className = 'gallery-card-lang ' + (f.labelState === 'ok' ? '' : f.labelState === 'pending' ? 'pending' : 'unassigned');
    setGalleryCardLangIcon(langTag, f);
    langTag.title = galleryCardLangName(f, pending);
    langTag.setAttribute('role', 'button');
    langTag.setAttribute('tabindex', '0');
    langTag.setAttribute('aria-label', langTag.title);
    langTag.addEventListener('click', (ev) => {
        ev.stopPropagation();
        showGalleryLabelMenu([f], langTag);
    });
    langTag.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        ev.stopPropagation(); ev.preventDefault();
        showGalleryLabelMenu([f], langTag);
    });
    info.appendChild(langTag);

    const infoText = document.createElement('span');
    infoText.className = 'gallery-card-info-text';
    const nm = document.createElement('span');
    nm.className = 'gallery-card-name';
    nm.textContent = f.name;
    infoText.appendChild(nm);
    info.appendChild(infoText);
    card.appendChild(info);
    card.addEventListener('pointerenter', () => showGalleryCardTooltip(card, f));
    card.addEventListener('pointerleave', hideGalleryCardTooltip);

    card.addEventListener('click', () => {
        // Look at the live state: a pending card can be confirmed in place,
        // and select mode can be toggled without rebuilding the card.
        hideGalleryCardTooltip();
        if (card.classList.contains('is-pending')) showGalleryLabelMenu([f], card);
        else if (gallerySelectActiveForFile(f)) toggleGallerySelection(f);
        else openGalleryLightbox(f);
    });
    return card;
}

function getGalleryCard(f, pending) {
    const key = galleryLabelKey(f);
    let card = _galleryCardCache.get(key);
    if (!card) {
        card = buildGalleryCard(f, pending);
        _galleryCardCache.set(key, card);
        return card;
    }
    // Reuse the live card (and its already-decoded <img>) when filtering
    // or changing a label. Only sync the small dynamic bits — never assign
    // img.src again, which was the cause of the whole grid flashing white.
    card.classList.toggle('is-pending', !!pending);
    card.classList.toggle('selected', gallerySelectActiveForFile(f) && gallerySelectedKeys.has(key));
    const tag = card.querySelector('.gallery-card-lang');
    if (tag) {
        tag.className = 'gallery-card-lang ' + (f.labelState === 'ok' ? '' : f.labelState === 'pending' ? 'pending' : 'unassigned');
        setGalleryCardLangIcon(tag, f);
        tag.title = galleryCardLangName(f, pending);
        tag.setAttribute('aria-label', tag.title);
    }
    let chk = card.querySelector('.gallery-card-check');
    if (gallerySelectActiveForFile(f) && !pending) {
        if (!chk) {
            chk = document.createElement('span');
            chk.className = 'gallery-card-check';
            card.appendChild(chk);
        }
        chk.textContent = gallerySelectedKeys.has(key) ? '✓' : '';
    } else if (chk) {
        chk.remove();
    }
    return card;
}

function renderGalleryGroups() {
    hideGalleryCardTooltip();
    const host = document.getElementById('gallery-groups');
    if (!host) return;
    host.innerHTML = '';

    const sourceCount = gallerySources().length;
    const all = galleryAllFiles();

    if (!sourceCount && !all.length) {
        const empty = document.createElement('div');
        empty.className = 'gallery-empty-state';
        empty.innerHTML = '<div class="gallery-empty-icon">🖼</div><h2>' + escapeHtmlText(t('Your Gallery is empty')) + '</h2>' +
            '<p>' + escapeHtmlText(t('Add a local folder of device captures. Its contents will be classified automatically.')) + '</p>';
        host.appendChild(empty);
        return;
    }
    if (!all.length) {
        const empty = document.createElement('div');
        empty.className = 'gallery-empty-state';
        empty.innerHTML = '<div class="gallery-empty-icon">🖼</div><h2>' + escapeHtmlText(t('No captures found')) + '</h2>' +
            '<p>' + escapeHtmlText(t('Folders are watched automatically. Add PNG, JPG, WEBP, GIF, HEIC or BMP files to them.')) + '</p>';
        host.appendChild(empty);
    }

    // Pending (content changed) images never mix with normal filter results.
    const pending = galleryPendingFiles();
    if (pending.length) {
        const sec = document.createElement('section');
        sec.className = 'gallery-pending-section';
        const h = document.createElement('h3');
        h.textContent = t('Needs review') + ' (' + pending.length + ')';
        sec.appendChild(h);
        const pg = document.createElement('div');
        pg.className = 'gallery-pending-grid';
        pending.forEach(f => pg.appendChild(getGalleryCard(f, true)));
        sec.appendChild(pg);
        host.appendChild(sec);
    }

    const allNormal = gallerySourceSizeFilteredFiles(all.filter(f => f.labelState !== 'pending'));
    const groups = galleryGroupsData(allNormal).filter(g => g.files.length > 0);
    const opts = galleryFilterOptions();
    for (const g of groups) {
        const section = document.createElement('section');
        section.className = 'gallery-group';
        section.dataset.group = g.id;

        const activeFilter = galleryGroupFilter(g.id);
        galleryGroupFilters.set(g.id, activeFilter);
        const collapsed = galleryCollapsedGroups.has(g.id);
        const head = document.createElement('div');
        head.className = 'gallery-group-head';

        // The category title itself is the collapse/expand control.
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'gallery-group-toggle';
        toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        toggle.title = t(collapsed ? 'Expand' : 'Collapse');
        toggle.setAttribute('aria-label', g.name + ' — ' + toggle.title);
        toggle.innerHTML = '<svg class="gallery-group-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
        const titleWrap = document.createElement('span');
        titleWrap.className = 'gallery-group-toggle-text';
        const title = document.createElement('span');
        title.className = 'gallery-group-title';
        title.textContent = g.name;
        titleWrap.appendChild(title);
        const collapsedMeta = document.createElement('span');
        collapsedMeta.className = 'gallery-group-collapsed-meta';
        collapsedMeta.textContent = t('{n} images', { n: g.files.length });
        titleWrap.appendChild(collapsedMeta);
        toggle.appendChild(titleWrap);
        head.appendChild(toggle);

        const toolbar = document.createElement('div');
        toolbar.className = 'gallery-group-toolbar';
        const filterHost = document.createElement('div');
        filterHost.className = 'gallery-language-filter';
        renderGalleryFilterBar(filterHost, g.files, activeFilter, (code) => {
            galleryGroupFilters.set(g.id, code);
            renderGalleryGroups();
        });
        toolbar.appendChild(filterHost);

        const end = document.createElement('div');
        end.className = 'gallery-library-toolbar-end';
        const frameBtn = document.createElement('button');
        frameBtn.type = 'button';
        frameBtn.className = 'gallery-icon-btn gallery-frame-toggle-btn';
        frameBtn.innerHTML = GALLERY_FRAME_ICON_SVG;
        frameBtn.setAttribute('aria-pressed', galleryShowFrame ? 'true' : 'false');
        frameBtn.title = t('Show device frame');
        frameBtn.setAttribute('aria-label', frameBtn.title);
        frameBtn.addEventListener('click', toggleGalleryShowFrame);
        end.appendChild(frameBtn);
        const selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = 'gallery-btn ghost gallery-select-btn';
        selectBtn.textContent = galleryGroupSelectActive(g.id) ? t('Done') : t('Select');
        selectBtn.addEventListener('click', () => setGallerySelectMode(!galleryGroupSelectActive(g.id), g.id));
        end.appendChild(selectBtn);
        toolbar.appendChild(end);
        head.appendChild(toolbar);
        section.appendChild(head);

        const visibleFiles = galleryNormalFilesFor(activeFilter, g.files);

        // Per-category selection bar (the old global bar, moved into each
        // category): shown while THIS category is in select mode.
        if (galleryGroupSelectActive(g.id)) {
            const selBar = document.createElement('div');
            selBar.className = 'gallery-selection-bar gallery-group-selection-bar';
            const groupKeys = new Set(g.files.map(f => galleryLabelKey(f)));
            let nSel = 0;
            for (const k of gallerySelectedKeys) if (groupKeys.has(k)) nSel++;
            const cnt = document.createElement('span');
            cnt.textContent = t('{n} selected', { n: nSel });
            selBar.appendChild(cnt);
            const addSelBtn = (label, fn, cls) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'gallery-btn ghost' + (cls ? ' ' + cls : '');
                b.textContent = t(label);
                b.addEventListener('click', fn);
                selBar.appendChild(b);
                return b;
            };
            const selFiles = g.files.filter(f => gallerySelectedKeys.has(galleryLabelKey(f)));
            const assignable = selFiles.filter(f => f.labelState !== 'pending');
            // Clear only makes sense when something actually has a label
            // (Unassigned = never assigned -> nothing to clear).
            const canClear = assignable.some(f => f.labelState !== 'unassigned');
            addSelBtn('Select all', () => {
                for (const f of visibleFiles) gallerySelectedKeys.add(galleryLabelKey(f));
                renderGalleryGroups();
            });
            const assignBtn = addSelBtn('Assign language', (e) => {
                if (!assignable.length) return;
                showGalleryLabelMenu(assignable, e.currentTarget, { assign: true });
            }, 'primary');
            assignBtn.disabled = !assignable.length;
            const clearBtn = addSelBtn('Clear assignment', async () => {
                if (!canClear) return;
                await setGalleryLanguageForFiles(assignable, null);
                renderGalleryGroups();
            });
            clearBtn.disabled = !canClear;
            addSelBtn('Done', () => setGallerySelectMode(false, g.id));
            section.appendChild(selBar);
        }

        // Collapsed category: quick look at up to 3 matching captures.
        // These live at the right end of the header row and are hidden in
        // the expanded state (where the full grid is shown instead).
        const previews = document.createElement('div');
        previews.className = 'gallery-group-collapsed-previews';
        previews.setAttribute('aria-hidden', 'true');
        for (const f of visibleFiles.slice(0, 3)) {
            const im = document.createElement('img');
            im.className = 'gallery-group-collapsed-thumb';
            im.alt = '';
            im.loading = 'lazy';
            const thumbUrl = galleryThumbUrl(f);
            if (thumbUrl) im.src = thumbUrl;
            if (galleryShowFrame && galleryFrameAssetFor(f)) {
                galleryFramedImage(f, 160).then(u => { if (u) im.src = u; });
            }
            previews.appendChild(im);
        }
        head.appendChild(previews);

        let grid = null;
        let empty = null;
        if (visibleFiles.length) {
            grid = document.createElement('div');
            grid.className = 'gallery-grid';
            grid.dataset.group = g.id;
            for (const f of visibleFiles) grid.appendChild(getGalleryCard(f, false));
            section.appendChild(grid);
        } else {
            empty = document.createElement('div');
            empty.className = 'gallery-group-empty';
            empty.textContent = t('No results in this filter');
            section.appendChild(empty);
        }
        if (collapsed) {
            section.classList.add('collapsed');
            if (grid) grid.hidden = true;
            if (empty) empty.hidden = true;
        }
        toggle.addEventListener('click', () => {
            if (galleryCollapsedGroups.has(g.id)) galleryCollapsedGroups.delete(g.id);
            else galleryCollapsedGroups.add(g.id);
            saveGalleryCollapsedGroups();
            const nowCollapsed = galleryCollapsedGroups.has(g.id);
            section.classList.toggle('collapsed', nowCollapsed);
            if (grid) grid.hidden = nowCollapsed;
            if (empty) empty.hidden = nowCollapsed;
            toggle.setAttribute('aria-expanded', nowCollapsed ? 'false' : 'true');
            toggle.title = t(nowCollapsed ? 'Expand' : 'Collapse');
            toggle.setAttribute('aria-label', g.name + ' — ' + toggle.title);
            if (!nowCollapsed && typeof layoutGalleryGrids === 'function') layoutGalleryGrids();
        });
        host.appendChild(section);
    }

    // Missing captures: keep the labels so a renamed / reconnected folder can
    // still match them. The reviewer can expand the list to see exactly which
    // files are missing and remove labels individually or in bulk.
    const invalidHost = document.getElementById('gallery-invalid-labels');
    if (invalidHost) {
        const inv = galleryMissingCaptureLabels();
        invalidHost.hidden = inv.length === 0;
        invalidHost.innerHTML = '';
        if (inv.length) {
            const details = document.createElement('details');
            details.className = 'gallery-missing-details';
            details.open = galleryMissingReviewOpen;
            const summary = document.createElement('summary');
            summary.textContent = t('{n} missing captures', { n: inv.length });
            details.appendChild(summary);
            details.addEventListener('toggle', () => { galleryMissingReviewOpen = details.open; });
            const body = document.createElement('div');
            body.className = 'gallery-missing-body';
            const note = document.createElement('p');
            note.className = 'gallery-missing-note';
            note.textContent = t('These captures have saved language labels, but their files are no longer in the watched folders. Reconnect the source folder or remove their labels.');
            body.appendChild(note);

            const list = document.createElement('div');
            list.className = 'gallery-missing-list';
            for (const it of inv) {
                const dir = (_galleryData?.dirs || []).find(d => d.sourceId === it.sourceId);
                const src = gallerySources().find(s => s.id === it.sourceId);
                const root = (dir && dir.path) || gallerySourceLocalPath(it.sourceId);
                const row = document.createElement('div');
                row.className = 'gallery-missing-row';
                const srcEl = document.createElement('span');
                srcEl.className = 'gallery-missing-source';
                srcEl.textContent = src ? src.name : t('Unknown source');
                const pathEl = document.createElement('span');
                pathEl.className = 'gallery-missing-path';
                pathEl.textContent = root ? galleryJoinRootPath(root, it.path) : it.path;
                pathEl.title = pathEl.textContent;
                const label = state.galleryLabels?.[it.sourceId]?.[it.path];
                if (label && label.locale) {
                    const lang = document.createElement('span');
                    lang.className = 'gallery-missing-lang';
                    lang.textContent = label.locale === GALLERY_SHARED_LOCALE ? t('Universal')
                        : getLanguageDisplayName(label.locale);
                    row.append(srcEl, pathEl, lang);
                } else {
                    row.append(srcEl, pathEl);
                }
                const rm = document.createElement('button');
                rm.type = 'button'; rm.className = 'gallery-missing-remove';
                rm.textContent = t('Remove label');
                rm.addEventListener('click', () => galleryRemoveMissingCaptureEntries([it]));
                row.appendChild(rm);
                list.appendChild(row);
            }
            body.appendChild(list);

            const actions = document.createElement('div');
            actions.className = 'gallery-missing-actions';
            const clean = document.createElement('button');
            clean.type = 'button'; clean.className = 'gallery-btn ghost';
            clean.textContent = t('Remove labels');
            clean.addEventListener('click', async () => {
                if (!confirm(t('Remove the saved language labels for these missing captures?'))) return;
                await galleryRemoveMissingCaptureEntries(inv);
            });
            actions.appendChild(clean);
            body.appendChild(actions);
            details.appendChild(body);
            invalidHost.appendChild(details);
        }
    }

    layoutGalleryGrids();
}

// Grid geometry for the orientation mosaic: a portrait capture spans
// 1 column × 2 rows, a landscape one spans 2 columns × 1 row (same cell
// area, so both orientations get the same visual weight). The cell sizes
// are derived from the current Gallery width so the portrait card keeps
// its former natural-height look. Spans are set in CSS; the grid uses the
// default sparse ROW auto-flow. That is the alignment algorithm: when a
// landscape span no longer fits in the remaining columns, auto-placement
// starts the next row from column 1 again — so stacked landscapes keep
// the same column pair (A/B then A/B) instead of drifting to B/C.
function layoutGalleryGrids() {
    const grids = document.querySelectorAll('#gallery-groups .gallery-grid');
    for (const grid of grids) {
        const width = grid.clientWidth;
        if (!width || !grid.querySelector('.gallery-card')) continue;
        const GAP = 8, MIN_CELL = 142, BAND_GAP = 8;
        const cols = Math.max(2, Math.floor((width + GAP) / (MIN_CELL + GAP)));
        const cellW = (width - GAP * (cols - 1)) / cols;
        // iPad groups use square cells (row height = column width), so the
        // 2×2 block — and therefore the shared corner radius — is square for
        // both landscape and portrait captures. iPhone groups keep 1.156×.
        const ipadGrid = !!grid.querySelector('.gallery-card[data-group^="ipad-"]');
        const cellH = ipadGrid ? cellW : Math.max(70, Math.round(cellW * 1.156));
        grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
        grid.style.gridAutoRows = cellH + 'px';

        // "Others" (unclassified captures): every image is a 1×1-cell
        // item. They flow normally in the same grid; the image is contained
        // in the cell so its long side touches the edge (see CSS).
        if (grid.dataset.group === 'other') {
            for (const c of grid.querySelectorAll('.gallery-card')) {
                c.style.gridColumn = 'span 1';
                c.style.gridRow = 'span 1';
            }
            grid.style.gridAutoFlow = 'row';
            grid.style.gridTemplateRows = '';
            continue;
        }

        // ---- 2-row band packer -------------------------------------
        // Bands are rows 1-2, 3-4, 5-6, … A portrait card is 1 column ×
        // 2 rows, so it may only START at an odd row (the top of a band).
        // A landscape card is 2 columns × 1 row and may only stack
        // vertically: two landscapes share the same two columns, one in
        // each row of the band. (Never place a landscape beside another
        // landscape — that is what caused the staggered mix-up.)
        const cards = Array.from(grid.querySelectorAll('.gallery-card'));
        const isLandscape = c => c.dataset.landscape === '1' && c.dataset.tablet !== '1';
        const isTablet = c => c.dataset.tablet === '1';
        const remaining = cards.slice();
        let bandTop = 0; // 0-based top row of the current band (rows 1,4,7,… incl. spacers)
        let bandsDone = 0;
        let safety = 0;
        while (remaining.length && safety++ < cards.length * 4 + 50) {
            let col = 0;
            let placed = 0;
            while (col < cols && remaining.length) {
                const first = remaining[0];
                if (!isLandscape(first) && !isTablet(first)) {
                    first.style.gridColumn = (col + 1) + ' / span 1';
                    first.style.gridRow = (bandTop + 1) + ' / span 2';
                    remaining.shift();
                    col += 1; placed += 1;
                    continue;
                }
                if (col + 2 > cols) {
                    // No 2-column span left in this band: a portrait needs
                    // only one column, so use it to finish the band rather
                    // than leaving a hole and pushing the wide card down.
                    const pIdx = remaining.findIndex(c => !isLandscape(c) && !isTablet(c));
                    if (pIdx >= 0) {
                        const p = remaining[pIdx];
                        p.style.gridColumn = (col + 1) + ' / span 1';
                        p.style.gridRow = (bandTop + 1) + ' / span 2';
                        remaining.splice(pIdx, 1);
                        col += 1; placed += 1;
                        continue;
                    }
                    break;
                }
                if (isTablet(first)) {
                    // iPad capture: one 2×2-cell block (same cell size as
                    // the iPhone grid), so it fills the whole band height.
                    // The image itself is object-fit: contain (see CSS) —
                    // its long side tops out at the block edge.
                    first.style.gridColumn = (col + 1) + ' / span 2';
                    first.style.gridRow = (bandTop + 1) + ' / span 2';
                    remaining.shift();
                    col += 2; placed += 1;
                    continue;
                }
                // Landscape: look for another landscape to put directly
                // underneath in the same two columns.
                let partnerAt = -1;
                for (let i = 1; i < remaining.length; i++) {
                    if (isLandscape(remaining[i])) { partnerAt = i; break; }
                }
                first.style.gridColumn = (col + 1) + ' / span 2';
                first.style.gridRow = (bandTop + 1) + ' / span 1';
                if (partnerAt >= 0) {
                    const partner = remaining[partnerAt];
                    partner.style.gridColumn = (col + 1) + ' / span 2';
                    partner.style.gridRow = (bandTop + 2) + ' / span 1';
                    remaining.splice(partnerAt, 1);
                }
                remaining.shift();
                col += 2; placed += 1;
            }
            if (!placed) break;
            bandsDone += 1;
            bandTop += 3; // 2 content rows + one small separator row
        }

        // Explicit track heights: each band is two cell rows, with an
        // extra small blank row BETWEEN bands (after rows 2, 4, 6, …).
        if (bandsDone > 0) {
            const tracks = [];
            for (let b = 0; b < bandsDone; b++) {
                tracks.push(cellH + 'px', cellH + 'px');
                if (b < bandsDone - 1) tracks.push(BAND_GAP + 'px');
            }
            // If the final band's second (even) row has no card at all,
            // drop that empty track. Otherwise it leaves a full cell-height
            // hole before the next category's label.
            const lastBandBottomRow = bandTop - 1;
            const bottomOccupied = cards.some(card => {
                const m = /^(\d+) \/ span (\d+)/.exec(card.style.gridRow || '');
                if (!m) return false;
                const start = Number(m[1]), span = Number(m[2]);
                return start <= lastBandBottomRow && start + span - 1 >= lastBandBottomRow;
            });
            if (!bottomOccupied) tracks.pop();
            grid.style.gridTemplateRows = tracks.join(' ');
        }

        // Landscape cards: shrink the whole card frame (not just the image
        // inside it) to the capture's true aspect, then centre it in its
        // two-column grid slot. The slot/row geometry is unchanged, so the
        // column-pair alignment is preserved.
        const infoH = grid.querySelector('.gallery-card-info')?.offsetHeight || 44;
        const imageH = cellH - 2 - infoH;

        // iPad thumbnail corners: the reference screenshot's screen corner
        // is ~22.7px on a 1050px-wide display = 2.16% of the square 2×2
        // block width. Same value for landscape and portrait now.
        const ipadRadius = Math.round((2 * cellW + GAP) * 0.0216 * 100) / 100;
        for (const card of grid.querySelectorAll('.gallery-card[data-group^="ipad-"]')) {
            card.style.setProperty('--gallery-radius', ipadRadius + 'px');
        }
        for (const card of grid.querySelectorAll('.gallery-card[data-landscape="1"]:not([data-tablet="1"]):not([data-group="other"])')) {
            const aspect = parseFloat(card.dataset.aspect) || 2;
            const maxW = 2 * cellW + GAP;
            // A little top/bottom cover crop is okay; don't leave the big
            // side margin around the landscape frame. Target only ~3px
            // of empty slot per side, then cap at the exact-aspect width
            // when that is already wider.
            const exactW = imageH * aspect + 2;
            const widthPx = Math.min(maxW, Math.max(exactW, maxW - 6));
            card.style.width = Math.round(widthPx * 100) / 100 + 'px';
        }
    }
}

function renderGallerySidebar() {
    const host = document.getElementById('gallery-side-dirs');
    if (!host) return;
    host.innerHTML = '';
    const dirs = _galleryData ? _galleryData.dirs : [];
    const projectCaptures = galleryProjectCaptureFiles();
    if (!dirs.length && !projectCaptures.length) {
        const d = document.createElement('div');
        d.className = 'gallery-side-empty';
        d.textContent = t('No folders added for this project yet.');
        host.appendChild(d);
    } else {
        dirs.forEach(d => host.appendChild(buildGalleryDirRow(d, true)));
        if (projectCaptures.length) {
            const note = document.createElement('div');
            note.className = 'gallery-side-empty';
            note.textContent = t('Project Captures') + ' · ' +
                t('{n} images', { n: projectCaptures.length });
            host.appendChild(note);
        }
    }
    const summary = document.getElementById('gallery-side-summary');
    if (summary) {
        const all = gallerySourceSizeFilteredFiles(galleryAllFiles());
        summary.textContent = dirs.length
            ? t('{dirs} folders · {n} images', { dirs: dirs.length, n: all.length })
            : t('{n} images', { n: all.length });
    }
    // also mirror the footer counts onto the toolbar pill
    const pill = document.getElementById('gallery-toolbar-count');
    if (pill) pill.textContent = t('{n} images', { n: gallerySourceSizeFilteredFiles(galleryAllFiles()).length });
}

function renderGalleryAll() {
    renderGalleryDirList();
    renderGalleryGroups();
    renderGallerySidebar();
    updateGalleryTreeEntryState();
    // The Screenshots workspace's Gallery (former Captures) sidebar reads
    // the same data / classification.
    if (typeof renderLibraryList === 'function') renderLibraryList();
}

function updateGalleryTreeEntryState() {
    for (const name of ['sources', 'images']) {
        const btn = document.getElementById('gallery-subnav-' + name);
        if (btn) {
            const active = !!galleryActive && gallerySubpage === name;
            btn.classList.toggle('active', active);
            if (active) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
        }
    }
    for (const name of METADATA_SUBPAGES) {
        const btn = document.getElementById('metadata-subnav-' + name);
        if (btn) {
            const active = !!galleryActive && gallerySubpage === name;
            btn.classList.toggle('active', active);
            if (active) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
        }
    }
    const imagesPage = document.getElementById('gallery-images-page');
    const sourcesPage = document.getElementById('gallery-sources-page');
    const metadataPage = document.getElementById('metadata-page');
    if (imagesPage) imagesPage.hidden = gallerySubpage !== 'images';
    if (sourcesPage) sourcesPage.hidden = gallerySubpage !== 'sources';
    if (metadataPage) metadataPage.hidden = !isMetadataSubpage(gallerySubpage);
    document.body.classList.toggle('metadata-mode', !!galleryActive && isMetadataSubpage(gallerySubpage));
    const imagesTitle = document.getElementById('gallery-images-title');
    const sourcesTitle = document.getElementById('gallery-sources-title');
    if (imagesTitle) imagesTitle.textContent = t('Images');
    if (sourcesTitle) sourcesTitle.textContent = t('Sources');
    const all = gallerySourceSizeFilteredFiles(galleryAllFiles()).length;
    const subCount = document.getElementById('gallery-subnav-images-count');
    if (subCount) subCount.textContent = String(all);
    const sourceSubCount = document.getElementById('gallery-subnav-sources-count');
    if (sourceSubCount) {
        const cachedSourceCount = new Set((_galleryData?.dirs || []).map(d => d.sourceId).filter(Boolean)).size;
        sourceSubCount.textContent = String(gallerySources().length || cachedSourceCount);
    }
    const imagesCount = document.getElementById('gallery-images-count');
    if (imagesCount) imagesCount.textContent = t('{n} images', { n: all });
    const sourcesCount = document.getElementById('gallery-sources-count');
    if (sourcesCount) sourcesCount.textContent = t('{n} sources · {m} images found', { n: gallerySources().length, m: all.toLocaleString() });
}

// Switching between the two Gallery subpages hides/shows the already-rendered
// pages (no re-render), so filters, expanded categories and DOM state survive.
// The centre column is its own scroll container, so keep one scroll offset per
// subpage and restore it when leaving/returning.
function setGallerySubpage(subpage) {
    if (subpage !== 'sources' && !isMetadataSubpage(subpage)) subpage = 'images';
    if (subpage === gallerySubpage) return;
    const scroller = document.querySelector('.canvas-area');
    if (galleryActive && scroller) gallerySubpageScroll[gallerySubpage] = scroller.scrollTop;
    gallerySubpage = subpage;
    updateGalleryTreeEntryState();
    if (isMetadataSubpage(subpage)) renderMetadataPage();
    if (galleryActive) {
        if (subpage === 'images' && typeof layoutGalleryGrids === 'function') layoutGalleryGrids();
        if (scroller) scroller.scrollTop = gallerySubpageScroll[subpage] || 0;
        if (typeof updatePanelHeader === 'function') updatePanelHeader(subpage);
    }
    syncLanguageWorkspace();
}

function setGalleryMode(on) {
    on = !!on;
    if (on && accountPageActive) setAccountPage(false);
    if (on === galleryActive) {
        if (on) { if (isMetadataSubpage(gallerySubpage)) renderMetadataPage(); else refreshGallery(); }
        return;
    }
    if (!on) {
        const scroller = document.querySelector('.canvas-area');
        if (scroller) gallerySubpageScroll[gallerySubpage] = scroller.scrollTop;
    }
    // Anchor the sidebar-resize pin while the canvas is still visible for
    // entering; for leaving, re-anchor after the layout is restored (the
    // canvas rect is 0×0 while it is display:none).
    if (on && typeof window.__resetCanvasPin === 'function') window.__resetCanvasPin();
    galleryActive = on;
    document.body.classList.toggle('gallery-mode', on);
    if (!on && typeof window.__resetCanvasPin === 'function') window.__resetCanvasPin();
    if (typeof updateScreenshotList === 'function') updateScreenshotList();
    if (on) {
        // Any canvas overlay belongs to the canvas view — close it.
        const pv = document.getElementById('preview-popover');
        if (pv && pv.classList.contains('open')) document.getElementById('preview-popover-close')?.click();
        document.getElementById('zoom-preset-menu')?.classList.remove('open');
        // The selection SVG is a body-level fixed overlay (outside
        // .canvas-area), so the gallery-mode CSS cannot hide it — WebKit
        // would keep painting its stale viewBox over the Gallery.
        hideCanvasSelectionOverlay();
        if (typeof updatePanelHeader === 'function') updatePanelHeader(gallerySubpage);
        // The grid was rendered while hidden (clientWidth 0), so apply the
        // cell geometry now that the page is visible.
        if (typeof layoutGalleryGrids === 'function') layoutGalleryGrids();
        // Show the gallery chrome (filter, folders, current cards) right
        // away; refreshGallery() can take a while over many captures and
        // must not leave a blank page until its scan resolves.
        renderGalleryAll();
        if (isMetadataSubpage(gallerySubpage)) renderMetadataPage();
        const scroller = document.querySelector('.canvas-area');
        if (scroller) scroller.scrollTop = gallerySubpageScroll[gallerySubpage] || 0;
        refreshGallery();
    } else {
        const activeTab = document.querySelector('.app-toolbar .tab.active')?.dataset.tab || 'background';
        if (typeof updatePanelHeader === 'function') updatePanelHeader(activeTab);
        // Repaint immediately when the canvas is shown again (its buffer
        // was hidden, not invalidated — this also refreshes the thumbnails).
        if (typeof updateCanvas === 'function') updateCanvas();
        if (typeof scheduleThumbnailRefresh === 'function') scheduleThumbnailRefresh(false);
        refreshGallery();
    }
    updateGalleryTreeEntryState();
    syncLanguageWorkspace();
}

async function galleryAddDirs() {
    if (!window.__TAURI__) return;
    let picked;
    try {
        picked = await window.__TAURI__.dialog.open({ multiple: true, directory: true, title: t('Add Gallery Folders') });
    } catch (e) {
        return;
    }
    const paths = (Array.isArray(picked) ? picked : picked ? [picked] : []).filter(Boolean);
    if (!paths.length) return;
    const existing = new Set(gallerySources().map(s => String(gallerySourceLocalPath(s.id) || '').replace(/[\\/]+$/, '')));
    let added = 0;
    for (const p of paths) {
        const norm = String(p).replace(/[\\/]+$/, '');
        if (existing.has(norm)) continue; // no duplicate Source path in one project
        existing.add(norm);
        const id = galleryGenUlid();
        state.gallerySources.push({ id, name: galleryDirName(p), recursive: false, skipDirs: [] });
        setGallerySourceLocalPath(id, p);
        if (!state.galleryLabels[id]) state.galleryLabels[id] = {};
        added++;
    }
    if (added) {
        saveState();
        if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
        await syncGalleryWatcher();
        await refreshGallery();
    }
}

// Auto-register the project's `<project>.asc` folder as a recursive Gallery
// Source (ASC downloads land there). `dir` is the absolute .asc path.
// Give the downloaded ASC screenshots the correct language label in
// Gallery → Images: files under screenshots/<locale>/... get that locale.
async function ascAssignGalleryLocalesForAscSource(dir) {
    if (!dir || !window.__TAURI__ || !window.__TAURI__.core || !window.__TAURI__.core.invoke) return 0;
    const norm = (p) => String(p || '').replace(/[\\/]+$/, '');
    const source = gallerySources().find(s => norm(gallerySourceLocalPath(s.id)) === norm(dir));
    if (!source) return 0;
    let files = [];
    try {
        files = await window.__TAURI__.core.invoke('list_directory_images', { path: dir, recursive: true, skipDirs: [] });
    } catch (e) { return 0; }
    if (!Array.isArray(files) || !files.length) return 0;
    if (!state.galleryLabels || typeof state.galleryLabels !== 'object') state.galleryLabels = {};
    if (!state.galleryLabels[source.id]) state.galleryLabels[source.id] = {};
    const labels = state.galleryLabels[source.id];
    let changed = 0;
    for (const f of files) {
        const rel = galleryNormalizeRel(dir, f);
        if (!rel) continue;
        const m = /^screenshots\/([^/]+)\/[^/]+\.(?:png|jpe?g|webp|gif)$/i.exec(rel);
        if (!m) continue;
        const locale = m[1];
        const cur = labels[rel];
        if (cur && cur.locale === locale) continue;
        labels[rel] = { locale };
        changed++;
    }
    if (changed) {
        saveState();
        if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    }
    return changed;
}

async function ensureAscDirGallerySource(dir) {
    if (!dir || !window.__TAURI__ || !window.__TAURI__.core || !window.__TAURI__.core.invoke) return false;
    let kind = 'missing';
    try { kind = await window.__TAURI__.core.invoke('path_kind', { path: dir }); } catch (e) { return false; }
    if (kind !== 'dir') return false;

    const norm = (p) => String(p || '').replace(/[\\/]+$/, '');
    const target = norm(dir);
    if (!Array.isArray(state.gallerySources)) state.gallerySources = [];
    const existing = gallerySources().find(s => norm(gallerySourceLocalPath(s.id)) === target);
    let changed = false;
    if (existing) {
        if (existing.recursive !== true) { existing.recursive = true; changed = true; }
    } else {
        const id = galleryGenUlid();
        state.gallerySources.push({ id, name: galleryDirName(dir), recursive: true, skipDirs: [] });
        setGallerySourceLocalPath(id, dir);
        if (!state.galleryLabels || typeof state.galleryLabels !== 'object') state.galleryLabels = {};
        if (!state.galleryLabels[id]) state.galleryLabels[id] = {};
        changed = true;
    }
    if (changed) {
        saveState();
        if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
        try { await syncGalleryWatcher(); } catch (e) { /* watcher optional */ }
    }
    let labelsChanged = 0;
    try { labelsChanged = await ascAssignGalleryLocalesForAscSource(dir); } catch (e) { /* ignore */ }
    if (changed || labelsChanged) {
        try { await refreshGallery(); } catch (e) { /* scan optional */ }
    }
    return !existing;
}

// On project load: if a sibling `<name>.asc` directory exists next to the
// .deer file, add it to Gallery Sources (recursive).
async function ensureAscDirGallerySourceForProject() {
    const meta = (typeof getProjectMeta === 'function') ? getProjectMeta() : null;
    if (!meta || !meta.filePath) return false;
    const dir = ascAssetDirForFilePath(meta.filePath);
    if (!dir) return false;
    return ensureAscDirGallerySource(dir);
}

async function galleryRelocateSource(sourceId) {
    const src = gallerySources().find(s => s.id === sourceId);
    if (!src || !window.__TAURI__?.dialog?.open) return;
    let picked;
    try {
        picked = await window.__TAURI__.dialog.open({
            multiple: false, directory: true, title: t('Locate source folder'),
            defaultPath: gallerySourceLocalPath(sourceId) || undefined
        });
    } catch (e) { return; }
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    setGallerySourceLocalPath(sourceId, path);
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    syncGalleryWatcher();
    refreshGallery();
}

async function galleryRemoveSource(sourceId) {
    if (!gallerySources().some(s => s.id === sourceId)) return;
    // Removing a source from Gallery is an explicit user action: its label
    // records must go too. Keep them only for externally missing folders so
    // a reconnected drive can still match its labels again.
    const prevLabels = JSON.parse(JSON.stringify(state.galleryLabels?.[sourceId] || {}));
    const labelPaths = Object.keys(prevLabels);
    if (labelPaths.length) {
        state.galleryLabels = state.galleryLabels || {};
        state.galleryLabels[sourceId] = {};
        let result = { ok: true };
        try {
            result = await persistGalleryLabelOperations(
                labelPaths.map(path => ({ sourceId, path, locale: null })),
                { [sourceId]: prevLabels }
            );
        } catch (e) {
            console.error('Gallery label removal failed:', e);
            result = { ok: false };
        }
        if (!result.ok) {
            state.galleryLabels[sourceId] = prevLabels;
            saveState();
            await showAppAlert(t('Gallery write conflict — the project labels changed externally. Reload the project and try again.'), 'error');
            return;
        }
    }
    state.gallerySources = gallerySources().filter(s => s.id !== sourceId);
    setGallerySourceLocalPath(sourceId, '');
    if (state.galleryLabels) delete state.galleryLabels[sourceId];
    gallerySelectedKeys.clear();
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    syncGalleryWatcher();
    refreshGallery();
}
function galleryRemoveDir() { /* superseded by galleryRemoveSource */ }

function galleryRenameSource(sourceId) {
    const src = gallerySources().find(s => s.id === sourceId);
    if (!src) return;
    const next = window.prompt(t('Source name'), src.name || '');
    if (next === null) return;
    const name = String(next).trim();
    if (!name) return;
    src.name = name;
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    renderGalleryAll();
}

async function galleryAddSkippedDirectory(sourceId) {
    const src = gallerySources().find(s => s.id === sourceId);
    if (!src || !src.recursive || !window.__TAURI__?.dialog?.open) return;
    const base = String(gallerySourceLocalPath(sourceId) || '').replace(/\\/g, '/').replace(/\/+$/, '');
    let picked;
    try {
        picked = await window.__TAURI__.dialog.open({
            multiple: false, directory: true, title: t('Choose a subdirectory to skip'),
            defaultPath: gallerySourceLocalPath(sourceId) || undefined
        });
    } catch (e) { return; }
    if (!picked) return;
    let rawPath = String(Array.isArray(picked) ? picked[0] : picked).replace(/\\/g, '/').replace(/\/+$/, '');
    if (base) {
        if (rawPath === base) {
            await showAppAlert(t('Select a subdirectory inside the source folder.'), 'error');
            return;
        }
        if (rawPath.toLowerCase().startsWith(base.toLowerCase() + '/')) rawPath = rawPath.slice(base.length + 1);
        else {
            await showAppAlert(t('The skipped directory must be inside this source folder.'), 'error');
            return;
        }
    }
    let p = galleryNormalizeSkipDir(rawPath);
    if (!p || p === '.') return;
    const list = gallerySourceSkipDirs(src);
    if (list.some(x => x.toLowerCase() === p.toLowerCase())) {
        await showAppAlert(t('This subdirectory is already skipped.'), 'info');
        return;
    }
    list.push(p);
    src.skipDirs = list;
    const scanned = _galleryData?.dirs?.find(d => d.sourceId === sourceId);
    if (scanned) scanned.skipDirs = list.slice();
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    renderGalleryDirList();
    refreshGallery();
}
function galleryRemoveSkippedDirectory(sourceId, path) {
    const src = gallerySources().find(s => s.id === sourceId);
    if (!src) return;
    src.skipDirs = gallerySourceSkipDirs(src).filter(p => p !== path);
    const scanned = _galleryData?.dirs?.find(d => d.sourceId === sourceId);
    if (scanned) scanned.skipDirs = src.skipDirs.slice();
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    renderGalleryDirList();
    refreshGallery();
}

function galleryToggleRecursive(sourceId) {
    const src = gallerySources().find(s => s.id === sourceId);
    if (!src) return;
    src.recursive = !src.recursive;
    // Keep the in-memory scan row in sync with the checkbox so the local
    // source card can re-render immediately. Otherwise Skipped Directories
    // would only appear after the potentially slow directory rescan.
    const scanned = _galleryData?.dirs?.find(d => d.sourceId === sourceId);
    if (scanned) scanned.recursive = !!src.recursive;
    saveState();
    if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    renderGalleryDirList();
    syncGalleryWatcher();
    refreshGallery();
}

async function syncGalleryWatcher() {
    if (!window.__TAURI__) return;
    const sources = gallerySources()
        .map(s => ({ path: gallerySourceLocalPath(s.id), recursive: !!s.recursive }))
        .filter(s => s.path);
    try {
        await window.__TAURI__.core.invoke('set_gallery_watch_dirs', { sources });
    } catch (e) {
        console.warn('Gallery watcher unavailable:', e);
    }
}

function initGalleryForCurrentProject() {
    materializeDuoFoldStates();
    _galleryData = null;
    gallerySelectedKeys.clear();
    gallerySelectGroups.clear();
    galleryGroupFilters.clear();
    gallerySourceSettingsOpen.clear();
    galleryLastScannedAt = 0;
    _galleryMissingSeq++;
    _galleryMissingCaptures = [];
    libraryLanguageFilter = 'current';
    gallerySubpage = 'images';
    gallerySubpageScroll.images = 0;
    gallerySubpageScroll.sources = 0;
    gallerySubpageScroll['app-info'] = 0;
    gallerySubpageScroll['store-listing'] = 0;
    gallerySubpageScroll.release = 0;
    metadataSelectedLocale = null;
    _languageWarning = { screenshots: false, metadata: false };
    _languageWorkspace = (typeof metadataWorkspaceActive === 'function' && metadataWorkspaceActive()) ? 'metadata' : 'screenshots';
    migrateGalleryDirsToSources();
    _galleryScanSeq++;
    // Show the previous scan immediately; the fresh scan replaces it when
    // it completes. This avoids a blank "0 images" flash on every launch.
    const cached = galleryReadScanCache();
    if (cached) {
        _galleryData = { dirs: cached.dirs };
        galleryLastScannedAt = cached.scannedAt || 0;
        _galleryMissingCaptures = cached.missing;
        updateGalleryTreeEntryState();
        renderGalleryAll();
    }
    syncGalleryWatcher();
    refreshGallery();
    if (galleryActive && typeof updatePanelHeader === 'function') updatePanelHeader('gallery');
}

function openGalleryLightbox(f) {
    const box = document.getElementById('gallery-lightbox');
    if (!box) return;
    const img = document.getElementById('gallery-lightbox-img');
    const title = document.getElementById('gallery-lightbox-name');
    const meta = document.getElementById('gallery-lightbox-meta');
    _galleryLightboxFile = f;
    img.src = galleryThumbUrl(f);
    img.alt = f.name || '';
    title.textContent = f.name || '';
    meta.textContent = (f.w && f.h ? `${f.w}×${f.h}` + ' · ' : '') + (f.__dir || f.path || '');
    if (galleryShowFrame && galleryFrameAssetFor(f)) {
        galleryFramedImage(f, 1400).then(u => {
            if (_galleryLightboxFile === f && box.classList.contains('open') && u) img.src = u;
        });
    }
    box.classList.add('open');
    box.setAttribute('aria-hidden', 'false');
}
function closeGalleryLightbox() {
    const box = document.getElementById('gallery-lightbox');
    if (!box) return;
    _galleryLightboxFile = null;
    box.classList.remove('open');
    box.setAttribute('aria-hidden', 'true');
    const img = document.getElementById('gallery-lightbox-img');
    if (img) img.removeAttribute('src');
}

function toggleGalleryShowFrame() {
    galleryShowFrame = !galleryShowFrame;
    try { localStorage.setItem('galleryShowDeviceFrame', galleryShowFrame ? '1' : '0'); } catch (e) { /* ignore */ }
    // Card nodes are cached to avoid image reload flashes on language
    // changes. The frame toggle changes the image itself, so rebuild these
    // nodes instead of silently reusing unframed thumbnails.
    _galleryCardCache.clear();
    renderGalleryGroups();
    if (_galleryLightboxFile) openGalleryLightbox(_galleryLightboxFile);
}

function setupGalleryUI() {
    document.getElementById('gallery-folders-toggle')?.addEventListener('click', () => {
        galleryFoldersCollapsed = !galleryFoldersCollapsed;
        applyGalleryFoldersCollapsed();
    });
    applyGalleryFoldersCollapsed();
    if (!window.__gallerySourceMenuCloseHandler) {
        window.__gallerySourceMenuCloseHandler = true;
        document.addEventListener('click', (e) => {
            document.querySelectorAll('details.gallery-source-more[open]').forEach(d => {
                if (!d.contains(e.target)) d.open = false;
            });
        });
    }
    document.getElementById('gallery-images-add-dir-btn')?.addEventListener('click', galleryAddDirs);
    document.getElementById('library-language-filter')?.addEventListener('change', (e) => {
        libraryLanguageFilter = e.target.value || 'current';
        renderLibraryList();
    });
    document.addEventListener('pointerdown', (e) => {
        if (!e.target.closest('.gallery-lang-menu') && !e.target.closest('.gallery-card-lang')) galleryCloseLabelMenu();
    }, true);
    document.getElementById('gallery-add-dir-btn')?.addEventListener('click', galleryAddDirs);
    document.getElementById('gallery-side-add-btn')?.addEventListener('click', galleryAddDirs);
    document.getElementById('gallery-refresh-btn')?.addEventListener('click', () => refreshGallery());
    document.getElementById('gallery-sidebar-refresh')?.addEventListener('click', () => refreshGallery());
    window.addEventListener('scroll', hideGalleryCardTooltip, true);
    window.addEventListener('resize', hideGalleryCardTooltip);
    document.getElementById('gallery-lightbox-close')?.addEventListener('click', closeGalleryLightbox);
    document.getElementById('gallery-lightbox')?.addEventListener('click', (e) => {
        if (e.target.id === 'gallery-lightbox' || e.target.classList.contains('gallery-lightbox-backdrop')) closeGalleryLightbox();
    });
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeGalleryLightbox();
    });
    // Clicking anywhere else in the LEFT sidebar (a screenshot / the
    // Screenshots section / etc.) leaves an alternate workspace and shows
    // the canvas again. The non-clickable Gallery/Metadata headings are
    // excluded so they stay inert.
    document.querySelector('.sidebar:not(.sidebar-right)')?.addEventListener('click', (e) => {
        if (!galleryActive) return;
        if (e.target.closest('#gallery-tree-entry, #metadata-tree-entry')) return;
        setGalleryMode(false);
    });

    // Recompute the mosaic cell geometry when the Gallery column width
    // changes (window resize / sidebar toggle). Skip no-op notifications.
    if (typeof ResizeObserver !== 'undefined') {
        let lastGalleryW = 0;
        const host = document.getElementById('gallery-groups');
        if (host) {
            new ResizeObserver(() => {
                if (!galleryActive) return;
                const w = host.clientWidth;
                if (w === lastGalleryW) return;
                lastGalleryW = w;
                layoutGalleryGrids();
            }).observe(host);
        }
    }

    // Mouse drag scrolls the Gallery page (the wheel/trackpad path is native
    // once the canvas-area wheel handler bails out in gallery mode). A drag
    // that actually moved must not also activate a card / checkbox.
    let galleryDrag = null;
    let galleryDragSwallowClick = false;
    document.getElementById('gallery-page')?.addEventListener('pointerdown', (e) => {
        if (!galleryActive || e.button !== 0) return;
        if (e.target.closest('input, label, select, textarea')) return;
        galleryDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    });
    window.addEventListener('pointermove', (e) => {
        if (!galleryDrag || e.pointerId !== galleryDrag.id) return;
        if (!galleryActive) { galleryDrag = null; return; }
        let dx = e.clientX - galleryDrag.lastX;
        let dy = e.clientY - galleryDrag.lastY;
        if (!galleryDrag.moved) {
            if (Math.hypot(e.clientX - galleryDrag.x, e.clientY - galleryDrag.y) < 3) return;
            dx = e.clientX - galleryDrag.x;
            dy = e.clientY - galleryDrag.y;
            galleryDrag.moved = true;
            document.body.classList.add('gallery-dragging');
        }
        galleryDrag.lastX = e.clientX;
        galleryDrag.lastY = e.clientY;
        const host = document.querySelector('.canvas-area');
        if (host) {
            host.scrollLeft -= dx;
            host.scrollTop -= dy;
        }
    });
    const endGalleryDrag = (e) => {
        if (!galleryDrag || e.pointerId !== galleryDrag.id) return;
        const moved = galleryDrag.moved;
        galleryDrag = null;
        document.body.classList.remove('gallery-dragging');
        if (moved) {
            galleryDragSwallowClick = true;
            setTimeout(() => { galleryDragSwallowClick = false; }, 0);
        }
    };
    window.addEventListener('pointerup', endGalleryDrag);
    window.addEventListener('pointercancel', endGalleryDrag);
    document.getElementById('gallery-page')?.addEventListener('click', (e) => {
        if (!galleryDragSwallowClick) return;
        e.preventDefault();
        e.stopPropagation();
    }, true);
}

// Collapsed state of library groups (ids), persisted across re-renders
// and sessions
const libraryCollapsedGroups = (() => {
    try {
        const raw = JSON.parse(localStorage.getItem('libraryCollapsedGroups') || '[]');
        return new Set(Array.isArray(raw) ? raw : []);
    } catch (e) { return new Set(); }
})();

function saveLibraryCollapsedGroups() {
    try {
        localStorage.setItem('libraryCollapsedGroups', JSON.stringify([...libraryCollapsedGroups]));
    } catch (e) { /* ignore */ }
}

function renderLibraryGroupHeader(name, count, isOther, groupId) {
    const header = document.createElement('div');
    const collapsed = groupId ? libraryCollapsedGroups.has(groupId) : false;
    header.className = 'library-group-header' + (isOther ? ' other' : '') + (collapsed ? ' collapsed' : '');
    header.innerHTML = `
        <svg class="library-group-chevron" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="9 6 15 12 9 18"/>
        </svg>
    `;
    const label = document.createElement('span');
    label.className = 'library-group-name';
    label.textContent = name;
    const meta = document.createElement('span');
    meta.className = 'library-group-count';
    meta.textContent = isOther ? t('Unmatched') : t('{n} files', { n: count });
    header.appendChild(label);
    header.appendChild(meta);

    if (groupId) {
        header.addEventListener('click', () => {
            if (libraryCollapsedGroups.has(groupId)) libraryCollapsedGroups.delete(groupId);
            else libraryCollapsedGroups.add(groupId);
            saveLibraryCollapsedGroups();
            // Toggle in place — no full re-render, keeps scroll position
            const groupEl = header.closest('.library-group');
            const nowCollapsed = libraryCollapsedGroups.has(groupId);
            header.classList.toggle('collapsed', nowCollapsed);
            if (groupEl) groupEl.classList.toggle('collapsed', nowCollapsed);
        });
    }
    return header;
}

function galleryLibraryFilteredFiles() {
    const all = gallerySourceSizeFilteredFiles(galleryAllFiles().filter(f => f.labelState !== 'pending'));
    if (libraryLanguageFilter === 'all') return all;
    if (libraryLanguageFilter === 'unassigned') return all.filter(f => f.labelState === 'unassigned');
    if (libraryLanguageFilter === 'shared') return all.filter(f => f.labelState === 'ok' && f.locale === GALLERY_SHARED_LOCALE);
    // default: current display language + unassigned + SHARED captures
    return all.filter(f => f.labelState === 'unassigned' ||
        (f.labelState === 'ok' && (f.locale === state.currentLanguage || f.locale === GALLERY_SHARED_LOCALE)));
}

function renderLibraryList() {
    const list = document.getElementById('library-list');
    const folderEl = document.getElementById('library-folder');
    if (!list) return;
    // Same source as the Gallery workspace, filtered independently for the
    // canvas sidebar (current language + unassigned by default).
    const dirs = gallerySources();
    const allFiles = galleryAllFiles();
    const files = galleryLibraryFilteredFiles();
    const sel = document.getElementById('library-language-filter');
    if (sel) {
        sel.innerHTML = '';
        const add = (value, label) => {
            const o = document.createElement('option');
            o.value = value; o.textContent = label; sel.appendChild(o);
        };
        add('current', t('Current language') + ' + ' + t('Unassigned'));
        add('all', t('All'));
        add('shared', t('Universal'));
        add('unassigned', t('Unassigned'));
        sel.value = libraryLanguageFilter;
    }
    if (folderEl) {
        folderEl.textContent = dirs.length
            ? t('{dirs} folders · {n} captures', { dirs: dirs.length, n: files.length })
            : (allFiles.length
                ? t('Project Captures') + ' · ' + t('{n} captures', { n: files.length })
                : t('No folders yet — open Gallery to add captures.'));
    }
    list.innerHTML = '';
    list.classList.toggle('grid-view', libraryView === 'grid');
    if (!dirs.length && !allFiles.length) {
        list.innerHTML = '<p class="library-empty">' + t('No screenshots folder configured.') + '</p>';
        return;
    }
    if (!allFiles.length) {
        list.innerHTML = '<p class="library-empty">' + t('No captures found') + '</p>';
        return;
    }
    if (!files.length) {
        list.innerHTML = '<p class="library-empty">' + t('No screenshots') + '</p>';
        return;
    }

    const buildItem = (f) => {
        const item = document.createElement('div');
        item.className = 'library-item';
        item.setAttribute('data-no-i18n', ''); // filenames are user data
        item.draggable = true;
        item.dataset.path = f.path;
        item.title = f.model ? `${f.name} · ${f.model}` : f.name;

        const thumbFrame = document.createElement('span');
        thumbFrame.className = 'library-thumb-frame';
        const thumb = document.createElement('img');
        thumb.className = 'library-thumb';
        thumb.draggable = false;
        if (isDuoFoldedThumbSize(f.w, f.h)) thumb.classList.add('duo-folded-thumb');
        if (f.w > f.h) thumb.classList.add('thumb-landscape');
        else if (f.h > f.w) thumb.classList.add('thumb-portrait');
        else if (f.w) thumb.classList.add('thumb-square');
        const name = document.createElement('span');
        name.className = 'library-name';
        name.textContent = f.name;

        thumbFrame.appendChild(thumb);
        item.appendChild(thumbFrame);
        item.appendChild(name);

        // Thumbnail (already loaded by the Gallery scan).
        (async () => {
            try {
                let url = galleryThumbUrl(f);
                if (!url) {
                    const bytes = await window.__TAURI__.core.invoke('read_binary_file', { path: f.path });
                    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
                    url = URL.createObjectURL(new Blob([view]));
                    _libraryThumbCache.set(f.path, url);
                    _libraryThumbStamp.set(f.path, f.modified + '|' + (f.size || 0));
                }
                thumb.src = url;
            } catch (e) {
                thumb.style.visibility = 'hidden';
            }
        })();

        item.addEventListener('dragstart', (e) => {
            e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setData('application/x-deerworks-file', f.path);
            e.dataTransfer.setData('text/plain', f.path);
            window.__libraryDragPath = f.path;
        });
        item.addEventListener('dragend', () => {
            window.__libraryDragPath = null;
            document.getElementById('canvas-wrapper')?.classList.remove('library-drop-active');
        });

        return item;
    };

    // Render non-empty groups in the Captures order, "other" last.
    for (const g of galleryGroupsData(files).filter(g => g.files.length > 0)) {
        const groupEl = document.createElement('div');
        groupEl.className = 'library-group' + (libraryCollapsedGroups.has(g.id) ? ' collapsed' : '');
        groupEl.dataset.group = g.id;
        groupEl.appendChild(renderLibraryGroupHeader(g.name, g.files.length, g.id === 'other', g.id));
        for (const f of g.files) groupEl.appendChild(buildItem(f));
        list.appendChild(groupEl);
    }
}

// Replace the current screenshot's image with the given data URL
async function replaceCurrentScreenshotWith(dataUrl, name) {
    const screenshot = state.screenshots[state.selectedIndex];
    if (!screenshot) return;
    const placement = getActivePlacement(screenshot);
    const img = await loadImageFromDataUrl(dataUrl);
    const lang = state.currentLanguage;
    if (placement) {
        // Assign through the pool: copies in on first reference, releases
        // the replaced capture (deleted from the next save at refcount 0)
        const cap = ensureCapture(lang, dataUrl, name, img);
        if (cap) assignPlacementCapture(screenshot, placement, lang, cap.id, dataUrl, name, img);
    } else {
        if (!screenshot.localizedImages) screenshot.localizedImages = {};
        screenshot.localizedImages[lang] = { image: img, src: dataUrl, name };
    }
    screenshot.image = img;
    updateScreenshotList();
    updateCanvas();
    saveState();
}

// ===== Watched screenshots folder ================================

// Append a screenshot to a specific device group (active or not)
function loadImageFromDataUrl(dataUrl) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(t('Could not decode image')));
        img.src = dataUrl;
    });
}

// ===== Project tree ===============================================
// Top-level sections (Previews / Screenshots / Meta Data) are static;
// only the device groups under Screenshots collapse.
const subsectionExpanded = {}; // key -> bool (device id or 'others')

// Cached so it survives being detached while collapsed
let _screenshotSectionEl = null;

// Fixed taxonomy under Screenshots: five device groups, one per model.
// The Dynamic Island / Face ID groups are defined at their Large display
// resolution (no Large/Medium split — medium sizes remain export targets
// in the export window); every other output size lives under "Others".
const PRIMARY_DEVICE_GROUPS = [
    { size: 'iphone-di-large', name: 'iPhone' },
    { size: 'iphone-duo', name: 'iPhone Duo' },
    { size: 'ipad-13', name: 'iPad' },
    { size: 'mac', name: 'Mac' },
    { size: 'apple-watch', name: 'Apple Watch' }
];

function isPrimaryModelSize(device) {
    return PRIMARY_DEVICE_GROUPS.some(g => g.size === device);
}

function groupShots(device) {
    return state.deviceGroups[device]?.screenshots || [];
}

// The Duo's folded/outer display has a flat hinge edge on the left and
// heavily rounded corners on the free (right) edge. Only the portrait
// folded screenshot gets this thumbnail silhouette.
function isDuoFoldedThumbSize(w, h) {
    return Number(w) === 1398 && Number(h) === 2034;
}

function shotCaptureLooksFoldedDuo(shot) {
    if (!shot) return false;
    for (const d of (shot.devices || [])) {
        // Frameless (including Decomposer) placements no longer have
        // deviceClass 'iphone-duo', but they still reference the same Duo
        // captures. Check their capture IDs too so the fold state isn't lost.
        for (const cid of Object.values(d.captures || {})) {
            const cap = getCaptureById(cid);
            const w = cap?.width || cap?.image?.width || 0;
            const h = cap?.height || cap?.image?.height || 0;
            if (isDuoFoldedThumbSize(w, h)) return true;
        }
    }
    // Legacy single-image screenshots (no device placements yet)
    const imgs = shot.localizedImages ? Object.values(shot.localizedImages) : [];
    for (const li of imgs) {
        if (li?.image && isDuoFoldedThumbSize(li.image.naturalWidth, li.image.naturalHeight)) return true;
    }
    return !!shot.image && isDuoFoldedThumbSize(shot.image.naturalWidth, shot.image.naturalHeight);
}

function shotIsDuoShot(shot) {
    if (!shot) return state.outputDevice === 'iphone-duo';
    // The screenshot stays a Duo screenshot even when its (only) placement is
    // switched to Frameless — otherwise the fold state is lost and the Duo
    // canvas flips to the unfolded dimensions.
    if (shot.deviceType === 'iphone-duo' || shot.deviceType === 'iPhone Duo') return true;
    if ((shot.devices || []).some(d => d.deviceClass === 'iphone-duo')) return true;
    const duoGroup = state.deviceGroups && state.deviceGroups['iphone-duo'];
    return !!(duoGroup && Array.isArray(duoGroup.screenshots) && duoGroup.screenshots.includes(shot));
}

function getDuoFoldedForShot(shot) {
    // Never let the global Duo group fallback bleed into iPhone/iPad/Mac
    // shots — Duo thumbnails have their own asymmetric corners.
    if (shot && !shotIsDuoShot(shot)) return false;
    if (shot && typeof shot.duoFolded === 'boolean') return shot.duoFolded;
    if (shot && shotCaptureLooksFoldedDuo(shot)) return true;
    const grp = state.deviceGroups && state.deviceGroups['iphone-duo'];
    return !!(grp && grp.duoFolded === true);
}

function materializeDuoFoldStates() {
    for (const [dev, group] of Object.entries(state.deviceGroups || {})) {
        if (dev !== 'iphone-duo') continue;
        for (const shot of (group.screenshots || [])) {
            if (typeof shot.duoFolded !== 'boolean') {
                shot.duoFolded = getDuoFoldedForShot(shot);
            } else if (shot.duoFolded === false && typeof group.duoFolded !== 'boolean' &&
                shot.orientation !== 'landscape' &&
                shotCaptureLooksFoldedDuo(shot)) {
                // Older builds persisted false before the image onload made
                // capture-size inference possible. A deliberate Unfolded
                // choice sets orientation to landscape, so portrait + folded
                // capture is safe to heal here.
                shot.duoFolded = true;
            }
        }
    }
}

function setDuoFolded(folded) {
    if (state.outputDevice !== 'iphone-duo') return;
    folded = !!folded;
    const shot = getCurrentScreenshot();
    const orientation = folded ? 'portrait' : 'landscape';
    if (shot) {
        shot.duoFolded = folded;
        shot.orientation = orientation;
    }
    const group = state.deviceGroups['iphone-duo'];
    if (group) {
        // Also update the group default so a newly added screenshot (and
        // other screenshots that inherit the group) get the right default.
        group.duoFolded = folded;
        group.orientation = orientation;
    }
    updateCanvasesAfterDuoFoldChange();
}

function updateCanvasesAfterDuoFoldChange() {
    // Canvas dims change (1398×2034 <-> 2007×2853), so every dependent
    // view needs a fresh layout: main canvas, wrappers, and all thumbs.
    const shot = getCurrentScreenshot();
    if (shot) _thumbCanvasCache.delete(shot);
    syncUIWithState();
    updateCanvas();
    updateScreenshotList();
    scheduleThumbnailRefresh(false);
    saveState();
}

function markDuoFoldedThumb(el, shot) {
    if (!el || (el.tagName !== 'IMG' && el.tagName !== 'CANVAS')) return;
    const apply = () => {
        el.classList.toggle('duo-thumb', !!shot && shotIsDuoShot(shot));
        if (el.tagName === 'IMG') {
            if (isDuoFoldedThumbSize(el.naturalWidth, el.naturalHeight)) el.classList.add('duo-folded-thumb');
            if (el.naturalWidth && el.naturalHeight) {
                el.classList.toggle('thumb-portrait', el.naturalHeight > el.naturalWidth);
                el.classList.toggle('thumb-landscape', el.naturalWidth > el.naturalHeight);
                el.classList.toggle('thumb-square', el.naturalWidth === el.naturalHeight);
            }
        } else {
            // The live canvas thumbnail has the device canvas dims (e.g.
            // 2007x2853), not the folded capture size. Ask the shot's
            // capture pool which Duo state it actually is.
            el.classList.toggle('duo-folded-thumb', !!shot && getDuoFoldedForShot(shot));
        }
    };
    if (el.tagName === 'IMG' && !(el.complete && el.naturalWidth)) {
        el.addEventListener('load', apply, { once: true });
    } else {
        apply();
    }
}

function subsectionIsExpanded(key) {
    const stored = subsectionExpanded[key];
    if (stored !== undefined) return stored;
    // Empty inactive groups start collapsed; the active group and groups
    // with screenshots start expanded. "Others" starts expanded only when
    // it actually has a non-empty group to show.
    if (key === 'others') {
        return Object.keys(state.deviceGroups).some(device =>
            !isPrimaryModelSize(device) && groupShots(device).length > 0);
    }
    return key === state.outputDevice || groupShots(key).length > 0;
}

function toggleSubsection(key) {
    subsectionExpanded[key] = !subsectionIsExpanded(key);
    updateProjectSelector();
}

// Context reset when the edited screenshot changes (list select, group
// switch): placements/elements/popouts/text-block selections all belong
// to the shot being replaced. Lived at the end of syncUIWithState until
// placement selection needed sync calls to keep its own selection.
function resetSelectionContext() {
    selectedDevice = false;
    selectedPlacementId = null;
    selectedTextBlock = null;
    selectedElementId = null;
    selectedPopoutId = null;
    updateElementsList();
    updateElementProperties();
    updatePopoutsList();
    updatePopoutProperties();
}

async function activateGroupAndSelect(device, index) {
    if (accountPageActive) setAccountPage(false);
    if (device !== state.outputDevice) {
        await switchDeviceGroup(device);
    }
    state.selectedIndex = index;
    resetSelectionContext();
    updateScreenshotList();
    syncUIWithState();
    updateGradientStopsUI();
    updateCanvas();
    updateProjectSelector();
}

// Display names for every output-size key. The size menu moved into the
// export window, so these live in code now: they label the "Others"
// accordion rows, the canvas status bar and the screenshot list title.
const DEVICE_NAMES = {
    'iphone-di-large': 'iPhone with Dynamic Island (large display)',
    'iphone-di-medium': 'iPhone with Dynamic Island (medium display)',
    'iphone-fid-large': 'iPhone with Face ID (large display)',
    'iphone-fid-medium': 'iPhone with Face ID (medium display)',
    'iphone-duo': 'iPhone Duo',
    'ipad-13': 'iPad (13" display)',
    'ipad-12.9': 'iPad Pro (2nd Gen) (12.9" display)',
    'ipad-11': 'iPad (11" display)',
    'macos-2880x1800': 'macOS (2880 × 1800)',
    'macos-2560x1600': 'macOS (2560 × 1600)',
    'macos-1440x900': 'macOS (1440 × 900)',
    'macos-1280x800': 'macOS (1280 × 800)',
    'android-phone': 'Android Phone',
    'android-phone-hd': 'Android Phone HD',
    'android-tablet-7': 'Android Tablet 7"',
    'android-tablet-10': 'Android Tablet 10"',
    'web-og': 'Open Graph',
    'web-twitter': 'Twitter/X Card',
    'web-hero': 'Website Hero',
    'web-feature': 'Feature Graphic',
    'mac': 'Mac',
    'apple-watch': 'Apple Watch',
    'custom': 'Custom Size'
};

// Device models that can be placed on the canvas (one size per model —
// Dynamic Island / Face ID use their Large definition resolution; medium
// sizes remain export targets). Android/web/custom are export targets,
// not canvas devices.
const PLACEABLE_DEVICES = [
    'iphone-di-large',
    'iphone-fid-large',
    'iphone-duo',
    'ipad-13',
    'ipad-11',
    'mac',
    'apple-watch',
    'macos-2560x1600'
];

// Picker copy: short model names (DEVICE_NAMES keeps the long full names
// for the status bar and Others labels)
const PLACEABLE_LABELS = {
    'iphone-di-large': 'iPhone with Dynamic Island',
    'iphone-fid-large': 'iPhone with Face ID',
    'iphone-duo': 'iPhone Duo',
    'ipad-13': 'iPad 13"',
    'ipad-11': 'iPad 11"',
    'mac': 'Mac',
    'apple-watch': 'Apple Watch',
    'macos-2560x1600': 'MacBook'
};

// Match a capture's pixel size to a placeable device. Exact match wins
// (either orientation); otherwise the closest aspect ratio.
function matchDeviceClassForCapture(width, height) {
    if (!width || !height) return null;

    // Known capture sizes resolve explicitly FIRST. Aspect matching alone
    // misleads here: a folded Duo capture (1398 × 2034) is aspect-closer
    // to iPad 11" than to the Duo itself.
    const knownCaptures = [
        [1398, 2034, 'iphone-duo'], [2034, 1398, 'iphone-duo'],
        [1878, 2670, 'iphone-duo'], [2670, 1878, 'iphone-duo'],
        [2007, 2853, 'iphone-duo'], [2853, 2007, 'iphone-duo'],
        [1320, 2868, 'iphone-di-large'], [2868, 1320, 'iphone-di-large'],
        [1206, 2622, 'iphone-di-medium'], [2622, 1206, 'iphone-di-medium'],
        [1284, 2778, 'iphone-fid-large'], [2778, 1284, 'iphone-fid-large'],
        [2064, 2752, 'ipad-13'], [2752, 2064, 'ipad-13'],
        [1668, 2388, 'ipad-11'], [2388, 1668, 'ipad-11'],
        [1668, 2420, 'ipad-11'], [2420, 1668, 'ipad-11'],
        [2560, 1600, 'macos-2560x1600'], [1600, 2560, 'macos-2560x1600'],
        [1280, 800, 'mac'], [800, 1280, 'mac'],
        [416, 496, 'apple-watch'], [496, 416, 'apple-watch']
    ];
    for (const [w, h, cls] of knownCaptures) {
        if (width === w && height === h) return cls;
    }

    // Otherwise: EXACT known device dimensions only (either orientation).
    // No aspect-ratio fallback — a resized / arbitrary capture must not be
    // guessed onto a device. Callers treat null as "no device frame".
    for (const key of Object.keys(deviceDimensions)) {
        const dd = deviceDimensions[key];
        if (!dd) continue;
        if ((dd.width === width && dd.height === height) ||
            (dd.width === height && dd.height === width)) return key;
    }
    return null;
}

function currentDeviceDisplayName() {
    if (state.outputDevice === 'custom') {
        const dims = getCanvasDimensions();
        return `${DEVICE_NAMES.custom} (${dims.width} × ${dims.height})`;
    }
    // Status bar / list title: short model names (iPhone, iPhone Duo,
    // iPad, Mac, Apple Watch) — no display-class qualifiers
    const primary = PRIMARY_DEVICE_GROUPS.find(g => g.size === state.outputDevice);
    if (primary) return primary.name;
    return DEVICE_NAMES[state.outputDevice] || state.outputDevice;
}

// Full-fidelity row for a screenshot in a NON-active device group: same
// thumbnail / drag handle / menu chrome as the active list. Any interaction
// (row or menu button) activates that group and selects the screenshot, so
// the regular handlers take over; drag-reorder stays with the active group.
function screenshotListTitle(shot) {
    if (!shot) return t('Blank Screen');
    const text = shot.text || {};
    const lang = text.currentHeadlineLang || state.currentLanguage || 'en-US';
    const headline = text.headlines && typeof text.headlines === 'object'
        ? (text.headlines[lang] || '')
        : (text.headline || '');
    const title = String(headline).replace(/\s+/g, ' ').trim();
    return title || shot.name || t('Blank Screen');
}

function updateScreenshotListTitles() {
    document.querySelectorAll('.screenshot-item').forEach(item => {
        const shot = item._screenshot;
        const nameEl = item.querySelector('.screenshot-name');
        if (!shot || !nameEl) return;
        const title = screenshotListTitle(shot);
        if (nameEl.textContent !== title) nameEl.textContent = title;
    });
}

function buildInactiveGroupItem(device, shot, index) {
    const item = document.createElement('div');
    item.className = 'screenshot-item';
    item._screenshot = shot;

    // Live thumbnail: same composition pipeline, this group's shot list
    const thumbHtml = `<span class="screenshot-thumb-frame"><canvas class="screenshot-thumb screenshot-thumb-canvas" width="132" height="286"></canvas></span>`;

    item.innerHTML = `
        <div class="drag-handle">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="9" cy="6" r="2"/><circle cx="15" cy="6" r="2"/>
                <circle cx="9" cy="12" r="2"/><circle cx="15" cy="12" r="2"/>
                <circle cx="9" cy="18" r="2"/><circle cx="15" cy="18" r="2"/>
            </svg>
        </div>
        ${thumbHtml}
        <div class="screenshot-info">
            <div class="screenshot-name" data-no-i18n>${escapeHtmlText(screenshotListTitle(shot))}</div>
                    </div>
        <div class="screenshot-menu-wrapper">
            <button class="screenshot-menu-btn" title="${t('More options')}">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="12" cy="5" r="2"/>
                    <circle cx="12" cy="12" r="2"/>
                    <circle cx="12" cy="19" r="2"/>
                </svg>
            </button>
        </div>
    `;

    const thumbCanvas2 = item.querySelector('.screenshot-thumb-canvas');
    if (thumbCanvas2) {
        thumbCanvas2._thumbIndex = index;
        thumbCanvas2._thumbSource = groupShots(device);
        const baseDims2 = device === 'custom'
            ? { width: state.customWidth || 1290, height: state.customHeight || 2796 }
            : { ...(baseDeviceDimensionsFor(device, shot) || deviceDimensions[device] || { width: 1290, height: 2796 }) };
        const shotOri = (shot.orientation === 'landscape' || shot.orientation === 'portrait')
            ? shot.orientation
            : (group.orientation || dimensionsOrientation(baseDims2));
        thumbCanvas2._thumbDims = orientedCanvasDimensions(baseDims2, shotOri);
        thumbCanvas2._thumbDevice = device;
        paintCachedThumb(thumbCanvas2, shot);
        // Fresh launch: no in-memory cache — paint the persisted thumb
        // immediately, then the live render replaces it once assets load
        hydrateThumbFromIdb(thumbCanvas2, thumbCacheKey(shot));
    }
    markDuoFoldedThumb(item.querySelector('.screenshot-thumb'), shot);

    item.addEventListener('click', (e) => {
        e.stopPropagation();
        activateGroupAndSelect(device, index);
    });

    const menuBtn = item.querySelector('.screenshot-menu-btn');
    menuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        // Activate the group, then open the freshly rendered row's menu
        activateGroupAndSelect(device, index).then(() => {
            const btn = document.querySelector(
                `#screenshot-list .screenshot-item[data-index="${index}"] .screenshot-menu-btn`);
            if (btn) btn.click();
        });
    });

    return item;
}

// Section header line icons (lucide paths)
const GROUP_ICONS = {
    panel: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><path d="M9 3v18"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    doc: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2h4v4h-4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    smartphone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    tablet: '<rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><line x1="12" x2="12.01" y1="18" y2="18"/>',
    laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9h16Z"/><path d="M2 19h20"/>',
    watch: '<circle cx="12" cy="12" r="6"/><polyline points="12 10 12 12 13 13"/><path d="m16.13 7.66-.81-4.05a2 2 0 0 0-2-1.61h-2.68a2 2 0 0 0-2 1.61l-.78 4.05"/><path d="m7.88 16.36.8 4a2 2 0 0 0 2 1.61h2.72a2 2 0 0 0 2-1.64l.78-4.05"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    folders: '<path d="M20 5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2.5a1.5 1.5 0 0 1 1.2.6l.6.8a1.5 1.5 0 0 0 1.2.6z"/><path d="M3 8.268a2 2 0 0 0-1 1.738V19a2 2 0 0 0 2 2h11a2 2 0 0 0 1.732-1"/>',
    images: '<path d="m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16"/><path d="M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2"/><circle cx="13" cy="7" r="1" fill="currentColor"/><rect x="8" y="2" width="14" height="14" rx="2"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    store: '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
    tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>'
};

function createTreeSection(wrap, title) {
    const section = document.createElement('section');
    section.className = 'tree-section';

    const header = document.createElement('h2');
    header.className = 'tree-section-title';
    header.textContent = title;
    section.appendChild(header);

    const body = document.createElement('div');
    body.className = 'tree-section-body';
    section.appendChild(body);

    wrap.appendChild(section);
    return body;
}

function deviceGroupIcon(device) {
    if (device === 'mac') return GROUP_ICONS.laptop;
    if (device === 'apple-watch') return GROUP_ICONS.watch;
    if (device.startsWith('ipad')) return GROUP_ICONS.tablet;
    if (device.startsWith('iphone')) return GROUP_ICONS.smartphone;
    return GROUP_ICONS.folder;
}

function addBlankScreenshotToDeviceGroup(device) {
    if (device && device !== state.outputDevice) switchDeviceGroup(device);
    createNewScreenshot(null, null, t('Blank Screen'), null, device || state.outputDevice);
    const added = state.screenshots[state.screenshots.length - 1];
    if (added) {
        if (state.outputDevice === 'iphone-duo') {
            const folded = getDuoFoldedForShot(added);
            added.duoFolded = folded;
            added.orientation = folded ? 'portrait' : 'landscape';
        } else {
            added.orientation = 'portrait';
        }
    }
    state.selectedIndex = state.screenshots.length - 1;
    updateScreenshotList();
    syncUIWithState();
    updateGradientStopsUI();
    updateCanvas();
    if (accountPageActive) setAccountPage(false);
}

// "+" menu on a device group: Blank Screenshot / From Gallery / Import from File
let _deviceAddMenuCleanup = null;
function closeDeviceAddMenu() {
    document.querySelectorAll('.device-add-menu').forEach(el => el.remove());
    if (_deviceAddMenuCleanup) { _deviceAddMenuCleanup(); _deviceAddMenuCleanup = null; }
}

function openDeviceAddMenu(device, anchor, name) {
    closeDeviceAddMenu();
    const menu = document.createElement('div');
    menu.className = 'device-add-menu';
    menu.setAttribute('role', 'menu');

    const addItem = (label, iconPath, action) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'device-add-menu-item';
        b.setAttribute('role', 'menuitem');
        b.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPath}</svg>`;
        const s = document.createElement('span');
        s.textContent = t(label);
        b.appendChild(s);
        b.addEventListener('click', action);
        menu.appendChild(b);
        return b;
    };
    addItem('Blank Screenshot', '<path d="M12 5v14"/><path d="M5 12h14"/>', () => {
        closeDeviceAddMenu();
        addBlankScreenshotToDeviceGroup(device);
    });
    addItem('From Gallery', '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>', () => {
        closeDeviceAddMenu();
        openGalleryPickModal(device);
    });
    addItem('Import from File', '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>', async () => {
        closeDeviceAddMenu();
        if (device !== state.outputDevice) switchDeviceGroup(device);
        await importScreenshotsFromTauri();
    });

    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    let left = Math.min(window.innerWidth - mw - 8, Math.max(8, r.right - mw + 4));
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';

    const onDown = (e) => {
        if (menu.contains(e.target) || anchor.contains(e.target)) return;
        closeDeviceAddMenu();
    };
    const onKey = (e) => { if (e.key === 'Escape') closeDeviceAddMenu(); };
    setTimeout(() => {
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', closeDeviceAddMenu);
        window.addEventListener('scroll', closeDeviceAddMenu, true);
    }, 0);
    _deviceAddMenuCleanup = () => {
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('resize', closeDeviceAddMenu);
        window.removeEventListener('scroll', closeDeviceAddMenu, true);
    };
}

// "From Gallery" picker: choose a capture from the project's Gallery and
// add it as a screenshot in the target device group.
let _galleryPickDevice = null;
function closeGalleryPickModal() {
    const modal = document.getElementById('gallery-pick-modal');
    if (modal) modal.classList.remove('visible');
    _galleryPickDevice = null;
}
async function openGalleryPickModal(device) {
    const modal = document.getElementById('gallery-pick-modal');
    const grid = document.getElementById('gallery-pick-grid');
    if (!modal || !grid) return;
    _galleryPickDevice = device;
    grid.innerHTML = '';
    const files = galleryAllFiles().filter(f => f.labelState !== 'pending');
    if (!files.length) {
        const empty = document.createElement('div');
        empty.className = 'gallery-pick-empty';
        empty.textContent = t('No images in the Gallery yet');
        grid.appendChild(empty);
    }
    for (const f of files) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'gallery-pick-item';
        item.title = f.name || '';
        const im = document.createElement('img');
        im.alt = '';
        im.loading = 'lazy';
        const cached = galleryThumbUrl(f);
        if (cached) im.src = cached;
        else {
            try {
                const bytes = await galleryReadFileBytes(f);
                const url = URL.createObjectURL(new Blob([bytes]));
                _libraryThumbCache.set(f.path, url);
                im.src = url;
            } catch (e) { /* ignore */ }
        }
        const cap = document.createElement('span');
        cap.className = 'gallery-pick-name';
        cap.textContent = f.name || '';
        item.append(im, cap);
        item.addEventListener('click', async () => {
            const target = _galleryPickDevice;
            closeGalleryPickModal();
            await addGalleryFileAsScreenshot(f, target);
        });
        grid.appendChild(item);
    }
    modal.classList.add('visible');
}

async function addGalleryFileAsScreenshot(f, device) {
    try {
        const bytes = await galleryReadFileBytes(f);
        const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(new Blob([bytes]));
        });
        const img = await loadImageFromDataUrl(dataUrl);
        if (device && device !== state.outputDevice) switchDeviceGroup(device);
        createNewScreenshot(img, dataUrl, f.name, state.currentLanguage, state.outputDevice);
        state.selectedIndex = state.screenshots.length - 1;
        updateScreenshotList();
        syncUIWithState();
        updateGradientStopsUI();
        updateCanvas();
    } catch (e) {
        console.error('From Gallery failed:', e);
    }
}

function createGroupHeader(device, name, count, expanded) {
    const header = document.createElement('div');
    header.className = 'subsection-row' +
        (device === state.outputDevice ? ' active-group' : '') +
        (count === 0 ? ' empty-group' : '');
    header.title = name;
    header.innerHTML = `
        <svg class="subsection-chevron${expanded ? ' open' : ''}" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="9 6 15 12 9 18"/>
        </svg>
        <svg class="subsection-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${deviceGroupIcon(device)}</svg>
        <span class="subsection-name"></span>
        <span class="subsection-count">${count}</span>${device === 'others' ? '' : `
        <button type="button" class="subsection-add-btn" title="${escapeHtmlText(t('Add screenshot'))}" aria-label="${escapeHtmlText(t('Add screenshot'))}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
        </button>`}`;
    const addBtn = header.querySelector('.subsection-add-btn');
    if (addBtn) {
        addBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openDeviceAddMenu(device, addBtn, name);
        });
    }
    const nameEl = header.querySelector('.subsection-name');
    const variant = name.match(/^(.*?)\s*(\([^)]*\))$/);
    if (variant) {
        nameEl.append(document.createTextNode(variant[1] + ' '));
        const variantEl = document.createElement('span');
        variantEl.className = 'subsection-variant';
        variantEl.textContent = variant[2];
        nameEl.appendChild(variantEl);
    } else {
        nameEl.textContent = name;
    }
    return header;
}

function renderDeviceGroup(parent, device, names, sectionEl) {
    const shots = groupShots(device);
    const expanded = subsectionIsExpanded(device);
    const name = names[device] || device;

    const header = createGroupHeader(device, name, sidebarDeviceCount(device), expanded);
    header.addEventListener('click', () => {
        // While the Account page is up, a device category card returns to
        // the canvas: another group also switches to it; the already-active
        // group just stops here (it would otherwise only collapse itself
        // and leave the account page open).
        const wasAccount = accountPageActive;
        if (wasAccount) setAccountPage(false);
        // Clicking a device category selects it even when it has no
        // screenshots yet. Only an already-active category toggles.
        if (device !== state.outputDevice) {
            subsectionExpanded[device] = true;
            switchDeviceGroup(device);
            return;
        }
        if (wasAccount) return;
        toggleSubsection(device);
    });
    parent.appendChild(header);

    if (!expanded) return;

    if (device === state.outputDevice && sectionEl && shots.length > 0) {
        // The full interactive list (with menus/drag) for the active group
        parent.appendChild(sectionEl);
        sectionEl.style.display = 'block';
        return;
    }

    // Other groups show the same full-fidelity rows (thumbnail, drag
    // handle, menu chrome); interacting with one activates that group
    // first. Empty groups render nothing under the header, so expanding
    // one never changes the tree height.
    if (shots.length === 0) return;
    const list = document.createElement('div');
    list.className = 'subsection-list';
    shots.forEach((shot, index) => {
        list.appendChild(buildInactiveGroupItem(device, shot, index));
    });
    parent.appendChild(list);
}

function metadataWorkspaceActive() {
    return !!galleryActive && isMetadataSubpage(gallerySubpage);
}

// Locales that came from App Store Connect metadata (separate from the
// screenshot projectLanguages list). Falls back to the project languages
// before any metadata has been imported.
function metadataAvailableLanguages() {
    const am = state.appMetadata || {};
    if (Array.isArray(am.ascLocales) && am.ascLocales.length) return am.ascLocales.slice();
    const out = [];
    const seen = new Set();
    const add = (l) => { if (typeof l === 'string' && l && !seen.has(l)) { seen.add(l); out.push(l); } };
    if (am.storeListings && typeof am.storeListings === 'object') Object.keys(am.storeListings).forEach(add);
    if (am.release && am.release.whatsNew && typeof am.release.whatsNew === 'object') Object.keys(am.release.whatsNew).forEach(add);
    return out.length ? out : metadataLocaleList();
}

function metadataDefaultLanguage(list) {
    const def = state.defaultLocale;
    if (list.includes(def)) return def;
    return list[0] || def || 'en-US';
}

function metadataLocaleForDisplay() {
    const list = metadataAvailableLanguages();
    if (!metadataSelectedLocale || !list.includes(metadataSelectedLocale)) {
        metadataSelectedLocale = list.includes(state.defaultLocale) ? state.defaultLocale : list[0];
    }
    return metadataSelectedLocale;
}

// When switching between the Screenshots workspace and the Metadata
// workspace, carry the selected language over when it exists in the target
// workspace; otherwise fall back to the default language and flag it with
// a warning colour.
function syncLanguageWorkspace() {
    const ws = metadataWorkspaceActive() ? 'metadata' : 'screenshots';
    if (ws === _languageWorkspace) {
        updateLanguageButton();
        return;
    }
    _languageWorkspace = ws;
    if (ws === 'metadata') {
        const langs = metadataAvailableLanguages();
        if (langs.includes(state.currentLanguage)) {
            metadataSelectedLocale = state.currentLanguage;
            _languageWarning.metadata = false;
        } else {
            metadataSelectedLocale = metadataDefaultLanguage(langs);
            _languageWarning.metadata = true;
        }
        renderMetadataPage();
    } else {
        const langs = (Array.isArray(state.projectLanguages) && state.projectLanguages.length)
            ? state.projectLanguages : ['en-US'];
        if (metadataSelectedLocale && langs.includes(metadataSelectedLocale)) {
            if (state.currentLanguage !== metadataSelectedLocale) switchGlobalLanguage(metadataSelectedLocale);
            _languageWarning.screenshots = false;
        } else {
            const def = langs.includes(state.defaultLocale) ? state.defaultLocale : langs[0];
            if (state.currentLanguage !== def) switchGlobalLanguage(def);
            _languageWarning.screenshots = true;
        }
    }
    updateLanguageMenu();
    updateLanguageButton();
}

function metadataStoreListingFor(locale) {
    const am = state.appMetadata;
    if (!am.storeListings || typeof am.storeListings !== 'object') am.storeListings = {};
    let sl = am.storeListings[locale];
    if (!sl || typeof sl !== 'object') sl = am.storeListings[locale] = {};
    for (const key of ['name', 'subtitle', 'description', 'keywords', 'promotionalText', 'supportUrl', 'marketingUrl']) {
        if (typeof sl[key] !== 'string') sl[key] = '';
    }
    return sl;
}

function metadataMakeField(control, labelText, id) {
    if (id) control.id = id;
    const field = document.createElement('div');
    field.className = 'metadata-field';
    const label = document.createElement('label');
    label.className = 'metadata-field-label';
    label.htmlFor = control.id;
    label.textContent = labelText;
    field.append(label, control);
    return field;
}

function metadataAddCharCount(fieldEl, control, limit) {
    const count = document.createElement('div');
    count.className = 'metadata-char-count';
    const upd = () => {
        const n = control.value.length;
        count.textContent = n + ' / ' + limit;
        count.classList.toggle('over', n > limit);
    };
    control.addEventListener('input', upd);
    upd();
    fieldEl.appendChild(count);
}

function metadataFactsBlock(pairs) {
    const box = document.createElement('div');
    box.className = 'metadata-facts';
    for (const [label, value] of pairs) {
        if (!value) continue;
        const row = document.createElement('div');
        row.className = 'metadata-fact';
        const l = document.createElement('span');
        l.className = 'metadata-fact-label';
        l.textContent = label;
        const v = document.createElement('span');
        v.className = 'metadata-fact-value';
        v.textContent = value;
        row.append(l, v);
        box.appendChild(row);
    }
    return box;
}

function renderMetadataPage() {
    if (!isMetadataSubpage(gallerySubpage)) return;
    const page = document.getElementById('metadata-page');
    if (!page) return;
    const title = document.getElementById('metadata-page-title');
    const titleKey = METADATA_SUBPAGE_TITLE_KEYS[gallerySubpage];
    if (title) title.textContent = t(titleKey || '');

    const am = state.appMetadata || (state.appMetadata = {});
    const localized = gallerySubpage !== 'app-info';
    let locale = null;
    if (localized) locale = metadataLocaleForDisplay();
    // Language switching lives in the top toolbar — same picker as Screenshots.
    updateLanguageButton();
    updateLanguageMenu();

    const host = document.getElementById('metadata-page-body');
    if (!host) return;
    host.innerHTML = '';
    const form = document.createElement('div');
    form.className = 'metadata-form';

    const ov = am.ascOverview || null;

    if (gallerySubpage === 'app-info') {
        if (ov) {
            const facts = metadataFactsBlock([
                [t('App Name'), ov.name || ''],
                [t('App Store ID'), ov.appId || ''],
                [t('Primary Language'), ov.primaryLocale ? getLanguageDisplayName(ov.primaryLocale) : ''],
                [t('Platforms'), (ov.platforms || []).map(p => ascAppPlatformLabel(p)).join(', ')],
                [t('App Version'), ov.version || ''],
                [t('App Store Status'), ov.state ? ascHumanState(ov.state) : '']
            ]);
            if (facts.children.length) form.appendChild(facts);
        }
        const info = am.appInfo || (am.appInfo = {});
        const defs = [
            ['bundleId', 'Bundle ID', 'com.example.app'],
            ['sku', 'SKU', ''],
            ['category', 'App Category', ''],
            ['secondaryCategory', 'Secondary Category', '']
        ];
        for (const [key, labelKey, placeholder] of defs) {
            const input = document.createElement('input');
            input.type = 'text';
            input.autocomplete = 'off';
            input.spellcheck = false;
            input.value = typeof info[key] === 'string' ? info[key] : '';
            if (placeholder) input.placeholder = placeholder;
            input.addEventListener('input', () => { info[key] = input.value; saveState(); });
            form.appendChild(metadataMakeField(input, t(labelKey), 'metadata-appinfo-' + key));
        }
    } else if (gallerySubpage === 'store-listing') {
        const sl = metadataStoreListingFor(locale);
        const defs = [
            ['name', 'App Name', 'App name', 'input', 30],
            ['subtitle', 'Subtitle', '30 characters max', 'input', 30],
            ['description', 'Description', 'App description', 'textarea', 4000],
            ['keywords', 'Keywords', 'keyword1,keyword2', 'input', 100],
            ['promotionalText', 'Promotional Text', 'Promotional text (170 characters max)', 'textarea', 170],
            ['supportUrl', 'Support URL', 'https://', 'input', 0],
            ['marketingUrl', 'Marketing URL', 'https://', 'input', 0]
        ];
        for (const [key, labelKey, placeholder, kind, limit] of defs) {
            const control = document.createElement(kind === 'textarea' ? 'textarea' : 'input');
            if (kind === 'textarea') control.rows = key === 'promotionalText' ? 3 : 7;
            else { control.type = 'text'; control.autocomplete = 'off'; control.spellcheck = false; }
            control.value = typeof sl[key] === 'string' ? sl[key] : '';
            control.placeholder = t(placeholder);
            control.addEventListener('input', () => {
                sl[key] = control.value;
                syncLegacyAppMetadataMirror();
                saveState();
            });
            const field = metadataMakeField(control, t(labelKey), 'metadata-store-' + key);
            form.appendChild(field);
            if (limit) metadataAddCharCount(field, control, limit);
        }
    } else if (gallerySubpage === 'release') {
        const rel = am.release || (am.release = { version: '', whatsNew: {} });
        if (!rel.whatsNew || typeof rel.whatsNew !== 'object') rel.whatsNew = {};
        if (typeof rel.version !== 'string') rel.version = typeof am.appVersion === 'string' ? am.appVersion : '';

        if (ov) {
            const facts = metadataFactsBlock([
                [t('Platform'), ov.platform ? ascAppPlatformLabel(ov.platform) : ''],
                [t('App Store Status'), ov.state ? ascHumanState(ov.state) : '']
            ]);
            if (facts.children.length) form.appendChild(facts);
        }

        const versionInput = document.createElement('input');
        versionInput.type = 'text';
        versionInput.autocomplete = 'off';
        versionInput.spellcheck = false;
        versionInput.value = rel.version;
        versionInput.placeholder = '1.0.0';
        versionInput.addEventListener('input', () => {
            rel.version = versionInput.value;
            syncLegacyAppMetadataMirror();
            saveState();
        });
        form.appendChild(metadataMakeField(versionInput, t('App Version'), 'metadata-release-version'));

        const notes = document.createElement('textarea');
        notes.rows = 7;
        notes.value = typeof rel.whatsNew[locale] === 'string' ? rel.whatsNew[locale] : '';
        notes.placeholder = t('Release notes');
        notes.addEventListener('input', () => {
            rel.whatsNew[locale] = notes.value;
            syncLegacyAppMetadataMirror();
            saveState();
        });
        const notesField = metadataMakeField(notes, t("What's new"), 'metadata-release-whatsnew');
        form.appendChild(notesField);
        metadataAddCharCount(notesField, notes, 4000);
    }

    host.appendChild(form);
}

function renderSubsections(wrap, sectionEl) {
    const names = DEVICE_NAMES;

    // --- Gallery heading: a non-selectable section label. Its child
    // entries Sources and Images are the actual navigation targets. ---
    const galleryEntry = document.createElement('div');
    galleryEntry.id = 'gallery-tree-entry';
    galleryEntry.className = 'tree-section-title gallery-tree-entry';
    galleryEntry.innerHTML = '<span class="gallery-tree-label"></span>';
    galleryEntry.querySelector('.gallery-tree-label').textContent = t('Gallery');
    wrap.appendChild(galleryEntry);

    const gallerySubnav = document.createElement('div');
    gallerySubnav.className = 'gallery-subnav';
    const makeSubnavIcon = (paths) => {
        const icon = document.createElement('span');
        icon.className = 'gallery-subnav-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
        return icon;
    };
    const sourcesNav = document.createElement('button');
    sourcesNav.type = 'button';
    sourcesNav.id = 'gallery-subnav-sources';
    sourcesNav.className = 'gallery-subnav-item';
    const sourcesNavLabel = document.createElement('span');
    sourcesNavLabel.className = 'gallery-subnav-label';
    sourcesNavLabel.textContent = t('Sources');
    const sourcesNavCount = document.createElement('span');
    sourcesNavCount.className = 'gallery-subnav-count';
    sourcesNavCount.id = 'gallery-subnav-sources-count';
    sourcesNavCount.textContent = String(gallerySources().length);
    sourcesNav.append(makeSubnavIcon(GROUP_ICONS.folders), sourcesNavLabel, sourcesNavCount);
    sourcesNav.addEventListener('click', (e) => {
        e.stopPropagation();
        if (galleryActive) setGallerySubpage('sources');
        else { gallerySubpage = 'sources'; setGalleryMode(true); }
    });
    const imagesNav = document.createElement('button');
    imagesNav.type = 'button';
    imagesNav.id = 'gallery-subnav-images';
    imagesNav.className = 'gallery-subnav-item';
    const imagesNavLabel = document.createElement('span');
    imagesNavLabel.className = 'gallery-subnav-label';
    imagesNavLabel.textContent = t('Images');
    const imagesNavCount = document.createElement('span');
    imagesNavCount.className = 'gallery-subnav-count';
    imagesNavCount.id = 'gallery-subnav-images-count';
    imagesNavCount.textContent = String(gallerySourceSizeFilteredFiles(galleryAllFiles()).length);
    imagesNav.append(makeSubnavIcon(GROUP_ICONS.images), imagesNavLabel, imagesNavCount);
    imagesNav.addEventListener('click', (e) => {
        e.stopPropagation();
        if (galleryActive) setGallerySubpage('images');
        else { gallerySubpage = 'images'; setGalleryMode(true); }
    });
    gallerySubnav.appendChild(sourcesNav);
    gallerySubnav.appendChild(imagesNav);
    wrap.appendChild(gallerySubnav);

    // --- Header & Search (reserved for a later version) ---
    const previewsBody = createTreeSection(wrap, t('Header & Search'));
    const previewsEmpty = document.createElement('div');
    previewsEmpty.className = 'tree-empty';
    previewsEmpty.textContent = t('Coming soon');
    previewsBody.appendChild(previewsEmpty);

    // --- App Previews & Screenshots ---
    const screenshotsBody = createTreeSection(wrap, t('App Previews & Screenshots'));
    // Clicking a top-level workspace title selects that workspace: the
    // Screenshots title brings the previous selection/canvas back from
    // another workspace (Gallery).
    const screenshotsTitleEl = screenshotsBody.previousElementSibling;
    if (screenshotsTitleEl) {
        screenshotsTitleEl.addEventListener('click', () => {
            if (galleryActive) setGalleryMode(false);
            else if (accountPageActive) setAccountPage(false);
        });
    }
    const groupList = document.createElement('div');
    groupList.className = 'tree-group-list';
    screenshotsBody.appendChild(groupList);

    PRIMARY_DEVICE_GROUPS.forEach(group => {
        renderDeviceGroup(groupList, group.size, { [group.size]: group.name }, sectionEl);
    });

    // --- Others: non-empty output sizes outside the five groups (empty
    // legacy keys — e.g. leftover Android groups — stay hidden) -----------
    const otherDevices = Object.keys(state.deviceGroups)
        .filter(device => !isPrimaryModelSize(device) && groupShots(device).length > 0);
    const menuOrder = Object.keys(names);
    otherDevices.sort((a, b) => {
        const aIndex = menuOrder.indexOf(a);
        const bIndex = menuOrder.indexOf(b);
        return (aIndex === -1 ? Number.MAX_SAFE_INTEGER : aIndex) -
            (bIndex === -1 ? Number.MAX_SAFE_INTEGER : bIndex);
    });

    const otherCount = otherDevices.reduce((total, device) => total + sidebarDeviceCount(device), 0);
    const othersExpanded = subsectionIsExpanded('others');
    const othersHeader = createGroupHeader('others', t('User Defined'), otherCount, othersExpanded);
    othersHeader.addEventListener('click', () => {
        if (accountPageActive) { setAccountPage(false); return; }
        toggleSubsection('others');
    });
    groupList.appendChild(othersHeader);

    if (othersExpanded && otherDevices.length > 0) {
        const othersList = document.createElement('div');
        othersList.className = 'tree-group-list others-device-list';
        otherDevices.forEach(device => {
            renderDeviceGroup(othersList, device, names, sectionEl);
        });
        groupList.appendChild(othersList);
    }

    // --- Metadata: independent workspace, after App Previews & Screenshots.
    // Clicking the heading itself does nothing; the subitems are the
    // navigation targets.
    const metadataBody = createTreeSection(wrap, t('Metadata'));
    const metadataTitleEl = metadataBody.previousElementSibling;
    if (metadataTitleEl) metadataTitleEl.id = 'metadata-tree-entry';
    const metadataSubnav = document.createElement('div');
    metadataSubnav.className = 'gallery-subnav metadata-subnav';
    const metadataNavDefs = [
        ['app-info', 'App Information', GROUP_ICONS.info],
        ['store-listing', 'Store Listing', GROUP_ICONS.store],
        ['release', 'Release', GROUP_ICONS.tag]
    ];
    for (const [subpage, titleKey, iconPaths] of metadataNavDefs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'metadata-subnav-' + subpage;
        btn.className = 'gallery-subnav-item';
        const label = document.createElement('span');
        label.className = 'gallery-subnav-label';
        label.textContent = t(titleKey);
        btn.append(makeSubnavIcon(iconPaths), label);
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (galleryActive) setGallerySubpage(subpage);
            else { gallerySubpage = subpage; setGalleryMode(true); }
        });
        metadataSubnav.appendChild(btn);
    }
    metadataBody.appendChild(metadataSubnav);
    updateGalleryTreeEntryState();

}

// Project avatar fallback: first letter/number of the name, or a custom
// project.icon when one is set by a future picker.
function projectIconText(project) {
    if (project && project.icon) return String(project.icon);
    const name = String(project?.name || '').trim();
    const match = name.match(/[\p{L}\p{N}]/u);
    return (match ? match[0] : '?').toUpperCase();
}

function updateProjectSelector() {
    const container = document.getElementById('project-tree');
    const selectorHost = document.getElementById('project-selector');
    if (!container || !selectorHost) return;

    // No project open: quiet empty state, selector hidden
    if (projects.length === 0) {
        _screenshotSectionEl = _screenshotSectionEl || document.getElementById('screenshot-section');
        if (_screenshotSectionEl?.parentElement) {
            _screenshotSectionEl.parentElement.removeChild(_screenshotSectionEl);
        }
        selectorHost.innerHTML = '';
        container.innerHTML = '';
        const empty = document.createElement('div');
        empty.className = 'projects-empty';
        empty.innerHTML = `
            <p class="projects-empty-title">${t('No project open')}</p>
            <p class="projects-empty-hint">${t('Create a new project or open an existing .deer file.')}</p>
            <button class="add-btn" id="empty-new-project-btn">${t('New Project')}</button>`;
        empty.querySelector('#empty-new-project-btn').addEventListener('click', () => {
            if (window.__TAURI__) {
                window.__TAURI__.core.invoke('open_new_project_window');
            }
        });
        container.appendChild(empty);
        return;
    }

    // Detach the screenshot section (holds the file input + list) before
    // clearing, otherwise innerHTML='' destroys it and its listeners.
    if (!_screenshotSectionEl) {
        _screenshotSectionEl = document.getElementById('screenshot-section');
    }
    const section = _screenshotSectionEl;
    if (section && section.parentElement) {
        section.parentElement.removeChild(section);
    }
    container.innerHTML = '';
    selectorHost.innerHTML = '';

    const current = projects.find(p => p.id === currentProjectId) || projects[0];

    // --- Project dropdown (top of the sidebar) -------------------------
    const btn = document.createElement('button');
    btn.className = 'project-selector-btn';
    btn.title = t('Select Project');
    btn.innerHTML = `
        <span class="project-selector-avatar" data-no-i18n aria-hidden="true"></span>
        <span class="project-selector-name" data-no-i18n></span>
        <svg class="project-selector-chevron lucide lucide-chevron-down" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="m6 9 6 6 6-6"/>
        </svg>`;
    btn.querySelector('.project-selector-name').textContent = current.name;
    const avatar = btn.querySelector('.project-selector-avatar');
    if (current.icon && String(current.icon).startsWith('data:image')) {
        avatar.textContent = '';
        avatar.style.backgroundImage = `url(${current.icon})`;
        avatar.style.backgroundSize = 'cover';
        avatar.style.backgroundPosition = 'center';
    } else {
        avatar.style.backgroundImage = '';
        avatar.textContent = projectIconText(current);
    }

    const menu = document.createElement('div');
    menu.className = 'project-selector-menu';

    projects.forEach(p => {
        const item = document.createElement('button');
        item.className = 'project-selector-item' + (p.id === current.id ? ' active' : '');
        item.dataset.projectId = p.id;
        item.innerHTML = `<span class="name" data-no-i18n></span>
            <svg class="check lucide lucide-check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M20 6 9 17l-5-5"/>
            </svg>`;
        item.querySelector('.name').textContent = p.id === current.id ? p.name + ' ' + t('(Current Project)') : p.name;
        if (p.id !== current.id) item.querySelector('.check').style.visibility = 'hidden';
        item.addEventListener('click', (e) => {
            e.stopPropagation();
            menu.classList.remove('open');
            if (p.id !== currentProjectId) switchProject(p.id);
        });
        menu.appendChild(item);
    });

    const divider = document.createElement('div');
    divider.className = 'project-selector-divider';
    menu.appendChild(divider);

    const renameBtn = document.createElement('button');
    renameBtn.className = 'project-selector-action';
    renameBtn.textContent = t('Rename…');
    renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.remove('open');
        openRenameProjectModal(current.id);
    });
    menu.appendChild(renameBtn);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'project-selector-action';
    closeBtn.textContent = t('Close');
    closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.remove('open');
        closeProject(current.id);
    });
    menu.appendChild(closeBtn);

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.toggle('open');
    });

    const selector = document.createElement('div');
    selector.className = 'project-selector';
    selector.appendChild(btn);
    selector.appendChild(menu);
    selectorHost.appendChild(selector);

    // --- Tree of the selected project ----------------------------------
    renderSubsections(container, section);
}

// Close the project dropdown when clicking elsewhere
document.addEventListener('click', () => {
    document.querySelectorAll('.project-selector-menu.open').forEach(m => m.classList.remove('open'));
});

// Upgrade gradients that still match the old app default (i.e. never
// customized by the user) to the new Pantone-toned default, so existing
// installations pick up the new colors too.
const LEGACY_DEFAULT_STOPS = [
    { color: '#667eea', position: 0 },
    { color: '#764ba2', position: 100 }
];
const PANTONE_DEFAULT_STOPS = [
    { color: '#A6B5DB', position: 0 },
    { color: '#7C899B', position: 100 }
];

function isLegacyDefaultGradient(stops) {
    if (!Array.isArray(stops) || stops.length !== 2) return false;
    return stops[0]?.color?.toLowerCase() === '#667eea' && stops[0]?.position === 0 &&
           stops[1]?.color?.toLowerCase() === '#764ba2' && stops[1]?.position === 100;
}

function migrateLegacyDefaultGradients() {
    let changed = false;
    const fix = (bg) => {
        if (bg?.type === 'gradient' && isLegacyDefaultGradient(bg.gradient?.stops)) {
            bg.gradient.stops = PANTONE_DEFAULT_STOPS.map(s => ({ ...s }));
            changed = true;
        }
    };
    fix(state.defaults?.background);
    state.screenshots?.forEach(s => fix(s.background));
    if (changed) {
        saveState();
        console.log('Migrated legacy default gradient colors to Pantone tones');
    }
}

// Initialize
async function init() {
    try {
        applySystemAccent();
        await openDatabase();
        await loadProjectsMeta();
        primeSidebarStartupCache();
        await loadState();
        _sidebarCountPreview = null;
        updateProjectSelector();
        migrateLegacyDefaultGradients();
        syncUIWithState();
        updateCanvas();
        // A persisted zoom is applied before the loaded canvas dimensions
        // exist — re-apply the supersampled buffer now that they do.
        if (typeof window.__refreshCanvasZoomQuality === 'function') window.__refreshCanvasZoomQuality();
        // Gallery directory watcher: re-scan (debounced) whenever the
        // backend reports a change in one of this project's folders.
        window.__TAURI__?.event.listen('gallery-changed', () => {
            clearTimeout(_galleryRefreshTimer);
            _galleryRefreshTimer = setTimeout(() => { refreshGallery(); }, 160);
        });
        // A .deer file was opened from Finder / double-clicked
        window.__TAURI__?.event.listen('open-project-file', (e) => {
            const p = e.payload?.path;
            if (p) openProjectAtPath(p);
        });
        // Tell the backend we can receive events, then pick up any file
        // that was opened while the app was still starting
        (async () => {
            try {
                if (!window.__TAURI__) return;
                await window.__TAURI__.core.invoke('frontend_ready');
                const pending = await window.__TAURI__.core.invoke('take_pending_open_file');
                if (pending) await openProjectAtPath(pending);
            } catch (e) {
                console.warn('Pending open file check failed:', e);
            }
        })();
        initGalleryForCurrentProject();
        try { await ensureAscDirGallerySourceForProject(); } catch (e) { /* ignore */ }
    } catch (e) {
        console.error('Initialization error:', e);
        // Continue with defaults
        syncUIWithState();
        updateCanvas();
    }
}

// Set up event listeners immediately (don't wait for async init)
// Re-render the UI that is built from JS after a UI-language switch.
// (Static HTML text is retranslated by I18n's DOM walker; these functions
// cover the innerHTML templates above.)
// ===== Left sidebar collapse ======================================
const SIDEBAR_COLLAPSED_KEY = 'sidebarCollapsed';

function updateSidebarToggleLabel() {
    const btn = document.getElementById('sidebar-toggle-btn');
    if (!btn) return;
    const collapsed = document.querySelector('.app-container')?.classList.contains('sidebar-collapsed');
    const label = collapsed ? t('Expand Sidebar') : t('Collapse Sidebar');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', String(!collapsed));
}

function setSidebarCollapsed(collapsed, persist = true) {
    const app = document.querySelector('.app-container');
    if (!app) return;
    app.classList.toggle('sidebar-collapsed', collapsed);
    updateSidebarToggleLabel();
    if (persist) {
        try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (e) { /* ignore */ }
    }
    // The canvas preview sizes itself from the available width
    requestAnimationFrame(() => {
        if (typeof updateCanvas === 'function') updateCanvas();
    });
}

// Keep macOS Live Text / Data Detectors out of image thumbnails. The app
// still handles right-clicks on screenshot rows with its own menu.
function setupThumbnailContextMenu() {
    window.addEventListener('contextmenu', (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
        if (target.closest('.screenshot-thumb, .screenshot-thumb-frame, .library-thumb, .library-thumb-frame')) {
            e.preventDefault();
        }
    }, true);
}

function setupSidebarToggle() {
    const btn = document.getElementById('sidebar-toggle-btn');
    if (btn) {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            // Drop hover/focus fill first: the button is about to move to the
            // opposite side, and it must not paint selected at the new spot.
            if (e.detail > 0) btn.blur();
            btn.classList.add('suppress-hover');
            requestAnimationFrame(() => {
                const app = document.querySelector('.app-container');
                setSidebarCollapsed(!app.classList.contains('sidebar-collapsed'));
                requestAnimationFrame(() => btn.classList.remove('suppress-hover'));
            });
        });
    }
    let collapsed = false;
    try { collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'; } catch (e) { /* ignore */ }
    setSidebarCollapsed(collapsed, false);
}

function onUiLanguageChanged() {
    updatePanelHeader(document.querySelector('.app-toolbar .tab.active')?.dataset.tab || 'background');
    updateProjectSelector();
    updateScreenshotList();
    syncUIWithState();
    updateElementsList();
    updatePopoutsList();
    updateLanguageMenu();
    renderLibraryList();
    if (isMetadataSubpage(gallerySubpage)) renderMetadataPage();
    if (galleryActive && typeof refreshGallery === 'function') refreshGallery();
    updateSidebarToggleLabel();
}

function initSync() {
    I18n.init({ onChange: onUiLanguageChanged });
    setupEventListeners();
    if (typeof setupGalleryUI === 'function') setupGalleryUI();
    setupSidebarToggle();
    setupThumbnailContextMenu();
    setupElementEventListeners();
    setupPopoutEventListeners();
    setupSliderResetButtons();
    enhanceInspectorRanges();
    applyAiRegionUi();
    initFontPicker();
    updateGradientStopsUI();
    updateCanvas();
    // Then load saved data asynchronously
    init();
}

// IndexedDB state saves are streamed in small chunks to a worker. The
// structured clone of the ~100MB record is what used to block the main thread
// for 100-170ms inside store.put(); the chunked postMessage keeps each task
// short and the worker owns the actual put.
let _stateSaveWorker = null;
let _stateSaveWorkerBroken = false;
let _stateSaveSeq = 0;
let _lastStateSavePromise = Promise.resolve(true);
const _stateSaveAckWaiters = new Map();

function getStateSaveWorker() {
    if (_stateSaveWorkerBroken || typeof Worker !== 'function') return null;
    if (_stateSaveWorker) return _stateSaveWorker;
    try {
        const worker = new Worker('state-save-worker.js');
        worker.onmessage = (event) => {
            const msg = event.data || {};
            if (msg.type !== 'state-saved' && msg.type !== 'state-save-error') return;
            const waiter = _stateSaveAckWaiters.get(msg.jobId);
            if (!waiter) return;
            _stateSaveAckWaiters.delete(msg.jobId);
            if (msg.type === 'state-saved') waiter.resolve(true);
            else {
                console.error('State save worker error:', msg.message);
                waiter.resolve(false);
            }
        };
        worker.onerror = (event) => {
            _stateSaveWorkerBroken = true;
            console.error('State save worker failed:', event.message || event);
            for (const waiter of _stateSaveAckWaiters.values()) waiter.resolve(false);
            _stateSaveAckWaiters.clear();
        };
        _stateSaveWorker = worker;
        return worker;
    } catch (e) {
        _stateSaveWorkerBroken = true;
        console.error('State save worker unavailable:', e);
        return null;
    }
}

function cancelOlderStateSaves(jobId) {
    for (const [id, waiter] of _stateSaveAckWaiters) {
        if (id === jobId) continue;
        _stateSaveAckWaiters.delete(id);
        waiter.resolve(false);
    }
}

async function streamStateSnapshotToWorker(worker, snapshot, jobId) {
    let resolveAck;
    const ack = new Promise((resolve) => { resolveAck = resolve; });
    _stateSaveAckWaiters.set(jobId, { resolve: resolveAck });
    cancelOlderStateSaves(jobId);

    const header = Object.assign({}, snapshot, { captures: [], deviceGroups: {} });
    for (const [dev, group] of Object.entries(snapshot.deviceGroups || {})) {
        header.deviceGroups[dev] = Object.assign({}, group, { screenshots: [] });
    }
    worker.postMessage({ type: 'begin', jobId, header });

    let sliceStart = performance.now();
    const yieldIfNeeded = async () => {
        if (performance.now() - sliceStart < 6) return;
        await new Promise((resolve) => setTimeout(resolve, 0));
        sliceStart = performance.now();
    };
    const cancelled = () => jobId !== _stateSaveSeq;

    for (const capture of (snapshot.captures || [])) {
        if (cancelled()) return false;
        worker.postMessage({ type: 'captures', jobId, items: [capture] });
        await yieldIfNeeded();
    }
    for (const [dev, group] of Object.entries(snapshot.deviceGroups || {})) {
        for (const shot of (group.screenshots || [])) {
            if (cancelled()) return false;
            worker.postMessage({ type: 'screenshots', jobId, dev, items: [shot] });
            await yieldIfNeeded();
        }
    }
    if (cancelled()) return false;
    worker.postMessage({ type: 'commit', jobId });
    return ack;
}

// Save state to IndexedDB for current project
function saveState() {
    if (!db || !currentProjectId) return Promise.resolve(false);
    // Resolve any Duo shots whose fold state was still unset (and heal stale
    // false values) before they reach IndexedDB or the contract serializer.
    if (typeof materializeDuoFoldStates === 'function') materializeDuoFoldStates();

    // Convert screenshots to base64 for storage, including per-screenshot settings and localized images
    const serializeScreenshots = (list) => list.map(s => {
        // Save localized images (without Image objects, just src/name)
        const localizedImages = {};
        if (s.localizedImages) {
            Object.keys(s.localizedImages).forEach(lang => {
                const langData = s.localizedImages[lang];
                if (langData?.src) {
                    localizedImages[lang] = {
                        src: langData.src,
                        name: langData.name
                    };
                }
            });
        }

        return {
            src: s.image?.src || '', // Legacy compatibility
            name: s.name,
            deviceType: s.deviceType,
            // Per-screenshot canvas orientation (v5): without this the
            // shot flips back to the group default on every reload.
            orientation: (s.orientation === 'landscape' || s.orientation === 'portrait')
                ? s.orientation : undefined,
            duoFolded: (typeof s.duoFolded === 'boolean') ? s.duoFolded : undefined,
            devices: (s.devices || []).map(d => ({
                id: d.id,
                deviceClass: d.deviceClass,
                autoResolved: d.autoResolved || false,
                renderMode: d.renderMode || 'model',
                fullscreen: d.fullscreen === true,
                lastModelClass: d.lastModelClass || undefined,
                captures: d.captures || {},
                screenshot: d.screenshot,
                popouts: d.popouts || []
            })),
            localizedImages: localizedImages,
            background: s.background,
            screenshot: s.screenshot,
            text: s.text,
            elements: (s.elements || []).map(el => ({
                ...el,
                image: undefined // Don't serialize Image objects
            })),
            popouts: s.popouts || [],
            overrides: s.overrides
        };
    });

    const deviceGroupsToSave = {};
    Object.keys(state.deviceGroups).forEach(dev => {
        deviceGroupsToSave[dev] = {
            screenshots: serializeScreenshots(state.deviceGroups[dev].screenshots),
            orientation: getGroupOrientation(dev),
            duoFolded: (typeof state.deviceGroups[dev].duoFolded === 'boolean') ? state.deviceGroups[dev].duoFolded : undefined
        };
    });

    const stateToSave = {
        id: currentProjectId,
        formatVersion: 5, // Version 5: capture pool + device placements
        captures: (state.captures || []).map(c => ({
            id: c.id, lang: c.lang, src: c.src, name: c.name,
            width: c.width, height: c.height
        })),
        deviceGroups: deviceGroupsToSave,
        activeDevice: state.outputDevice,
        selectedIndex: state.selectedIndex,
        outputDevice: state.outputDevice,
        customWidth: state.customWidth,
        customHeight: state.customHeight,
        appMetadata: state.appMetadata || JSON.parse(JSON.stringify(DEFAULT_APP_METADATA)),
        currentLanguage: state.currentLanguage,
        defaultLocale: state.defaultLocale || state.projectLanguages[0] || 'en-US',
        projectLanguages: state.projectLanguages,
        gallerySources: state.gallerySources || [],
        galleryLabels: state.galleryLabels || {},
        ascBinding: state.ascBinding || null,
        defaults: state.defaults,
        contractMap: state.contractMap || null
    };

    // Update screenshot count in project metadata
    const project = projects.find(p => p.id === currentProjectId);
    if (project) {
        project.screenshotCount = state.screenshots.length;
        saveProjectsMeta();
    }

    const worker = getStateSaveWorker();
    if (worker) {
        const jobId = ++_stateSaveSeq;
        const pending = streamStateSnapshotToWorker(worker, stateToSave, jobId)
            .then((ok) => {
                if (ok && jobId === _stateSaveSeq) scheduleProjectFileSave();
                return ok;
            })
            .catch((e) => {
                console.error('Error saving state:', e);
                return false;
            });
        _lastStateSavePromise = pending;
        return pending;
    }
    // Fallback for environments without workers: the old direct put.
    try {
        const transaction = db.transaction([PROJECTS_STORE], 'readwrite');
        const store = transaction.objectStore(PROJECTS_STORE);
        store.put(stateToSave);
        scheduleProjectFileSave();
        return Promise.resolve(true);
    } catch (e) {
        console.error('Error saving state:', e);
        return Promise.resolve(false);
    }
}

// Migrate 3D positions from old formula to new formula
// Old: xOffset = ((x-50)/50)*2, yOffset = -((y-50)/50)*3
// New: xOffset = ((x-50)/50)*(1-scale)*0.9, yOffset = -((y-50)/50)*(1-scale)*2
function migrate3DPosition(screenshotSettings) {
    if (!screenshotSettings?.use3D) return; // Only migrate 3D screenshots

    const scale = (screenshotSettings.scale || 70) / 100;
    const oldX = screenshotSettings.x ?? 50;
    const oldY = screenshotSettings.y ?? 50;

    // Convert old position to new position that produces same visual offset
    // newX = 50 + (oldX - 50) * oldFactor / newFactor
    const xFactor = 2 / ((1 - scale) * 0.9);
    const yFactor = 3 / ((1 - scale) * 2);

    screenshotSettings.x = Math.max(0, Math.min(100, 50 + (oldX - 50) * xFactor));
    screenshotSettings.y = Math.max(0, Math.min(100, 50 + (oldY - 50) * yFactor));
}

// Reconstruct Image objects for graphic/icon elements from saved data
function reconstructElementImages(elements) {
    if (!elements || !Array.isArray(elements)) return [];
    return elements.map(el => {
        const restored = { ...el };
        if (el.type === 'graphic' && el.src) {
            const img = new Image();
            img.src = el.src;
            restored.image = img;
        } else if (el.type === 'icon' && el.iconName) {
            // Async fetch; image will be null initially, then updateCanvas() when ready
            getLucideImage(el.iconName, el.iconColor || '#ffffff', el.iconStrokeWidth || 2)
                .then(img => {
                    restored.image = img;
                    updateCanvas();
                })
                .catch(e => console.error('Failed to reconstruct icon:', e));
        }
        return restored;
    });
}

// Load state from IndexedDB for current project
function loadState() {
    if (!db || !currentProjectId) return Promise.resolve();

    return new Promise((resolve) => {
        try {
            const transaction = db.transaction([PROJECTS_STORE], 'readonly');
            const store = transaction.objectStore(PROJECTS_STORE);
            const request = store.get(currentProjectId);

            request.onsuccess = () => {
                const parsed = request.result;
                if (parsed) {
                    // Normalize pre-v3 records into device groups (v3)
                    if (!parsed.deviceGroups && Array.isArray(parsed.screenshots)) {
                        const dev = parsed.outputDevice || 'iphone-di-large';
                        parsed.deviceGroups = { [dev]: { screenshots: parsed.screenshots } };
                        parsed.outputDevice = dev;
                    }
                    migrateRecordLocalesToBCP47(parsed);
                    // v4: position values became symmetric (-100..100,
                    // 0 = centered); old values used 50 = centered
                    if ((parsed.formatVersion || 0) < 4) {
                        const convertPos = (s) => {
                            if (!s) return;
                            if (typeof s.x === 'number') s.x = Math.max(-100, Math.min(100, s.x - 50));
                            if (typeof s.y === 'number') s.y = Math.max(-100, Math.min(100, s.y - 50));
                        };
                        Object.values(parsed.deviceGroups || {}).forEach(g =>
                            (g.screenshots || []).forEach(shot => convertPos(shot.screenshot)));
                        (parsed.screenshots || []).forEach(shot => convertPos(shot.screenshot));
                        convertPos(parsed.defaults?.screenshot);
                    }
                    if (parsed.deviceGroups) {
                        state.deviceGroups = parsed.deviceGroups;
                        state.activeDevice = parsed.outputDevice || Object.keys(parsed.deviceGroups)[0];
                        if (!state.deviceGroups[state.activeDevice]) {
                            state.deviceGroups[state.activeDevice] = { screenshots: [] };
                        }
                        // The legacy loading path below fills this array —
                        // it IS the active group's array (shared reference)
                        parsed.screenshots = state.deviceGroups[state.activeDevice].screenshots;
                        parsed.selectedIndex = 0;
                    }
                    // Check if this is an old-style project (no per-screenshot settings)
                    const isOldFormat = !parsed.defaults && (parsed.background || parsed.screenshot || parsed.text);
                    const hasScreenshotsWithoutSettings = parsed.screenshots?.some(s => !s.background && !s.screenshot && !s.text);
                    const needsMigration = isOldFormat || hasScreenshotsWithoutSettings;

                    // Check if we need to migrate 3D positions (formatVersion < 2)
                    const needs3DMigration = !parsed.formatVersion || parsed.formatVersion < 2;

                    // Load screenshots with their per-screenshot settings
                    state.screenshots = parsed.screenshots;

                    // Build migrated settings from old format if needed
                    let migratedBackground = state.defaults.background;
                    let migratedScreenshot = state.defaults.screenshot;
                    let migratedText = state.defaults.text;

                    if (isOldFormat) {
                        if (parsed.background) {
                            migratedBackground = {
                                type: parsed.background.type || 'gradient',
                                gradient: parsed.background.gradient || state.defaults.background.gradient,
                                solid: parsed.background.solid || state.defaults.background.solid,
                                image: null,
                                imageFit: parsed.background.imageFit || 'cover',
                                imageBlur: parsed.background.imageBlur || 0,
                                overlayColor: parsed.background.overlayColor || '#000000',
                                overlayOpacity: parsed.background.overlayOpacity || 0,
                                noise: parsed.background.noise || false,
                                noiseIntensity: parsed.background.noiseIntensity || 10
                            };
                        }
                        if (parsed.screenshot) {
                            migratedScreenshot = { ...state.defaults.screenshot, ...parsed.screenshot };
                        }
                        if (parsed.text) {
                            migratedText = { ...state.defaults.text, ...parsed.text };
                        }
                    }

                    if (parsed.screenshots && parsed.screenshots.length > 0) {
                        let loadedCount = 0;
                        const totalToLoad = parsed.screenshots.length;

                        parsed.screenshots.forEach((s, index) => {
                            // Check if we have new localized format or old single-image format
                            const hasLocalizedImages = s.localizedImages && Object.keys(s.localizedImages).length > 0;

                            if (!hasLocalizedImages && !s.src) {
                                // Blank screen (no image)
                                const screenshotSettings = s.screenshot || JSON.parse(JSON.stringify(migratedScreenshot));
                                if (needs3DMigration) {
                                    migrate3DPosition(screenshotSettings);
                                }
                                state.screenshots[index] = {
                                    image: null,
                                    name: s.name || t('Blank Screen'),
                                    deviceType: s.deviceType,
                                    orientation: s.orientation || undefined,
                                    duoFolded: (typeof s.duoFolded === 'boolean') ? s.duoFolded : undefined,
                                    devices: s.devices,
                                    localizedImages: {},
                                    background: s.background || JSON.parse(JSON.stringify(migratedBackground)),
                                    screenshot: screenshotSettings,
                                    text: s.text || JSON.parse(JSON.stringify(migratedText)),
                                    elements: reconstructElementImages(s.elements),
                                    popouts: s.popouts || [],
                                    overrides: s.overrides || {}
                                };
                                loadedCount++;
                                checkAllLoaded();
                            } else if (hasLocalizedImages) {
                                // New format: load all localized images
                                const langKeys = Object.keys(s.localizedImages);
                                let langLoadedCount = 0;
                                const localizedImages = {};

                                langKeys.forEach(lang => {
                                    const langData = s.localizedImages[lang];
                                    if (langData?.src) {
                                        const langImg = new Image();
                                        langImg.onload = () => {
                                            localizedImages[lang] = {
                                                image: langImg,
                                                src: langData.src,
                                                name: langData.name || s.name
                                            };
                                            langLoadedCount++;

                                            if (langLoadedCount === langKeys.length) {
                                                // All language versions loaded
                                                const firstLang = langKeys[0];
                                                const screenshotSettings = s.screenshot || JSON.parse(JSON.stringify(migratedScreenshot));
                                                if (needs3DMigration) {
                                                    migrate3DPosition(screenshotSettings);
                                                }
                                                state.screenshots[index] = {
                                                    image: localizedImages[firstLang]?.image, // Legacy compat
                                                    name: s.name,
                                                    deviceType: s.deviceType,
                                                    orientation: s.orientation || undefined,
                                                    duoFolded: (typeof s.duoFolded === 'boolean') ? s.duoFolded : undefined,
                                                    devices: s.devices,
                                                    localizedImages: localizedImages,
                                                    background: s.background || JSON.parse(JSON.stringify(migratedBackground)),
                                                    screenshot: screenshotSettings,
                                                    text: s.text || JSON.parse(JSON.stringify(migratedText)),
                                                    elements: reconstructElementImages(s.elements),
                                                    popouts: s.popouts || [],
                                                    overrides: s.overrides || {}
                                                };
                                                loadedCount++;
                                                checkAllLoaded();
                                            }
                                        };
                                        langImg.src = langData.src;
                                    } else {
                                        langLoadedCount++;
                                        if (langLoadedCount === langKeys.length) {
                                            loadedCount++;
                                            checkAllLoaded();
                                        }
                                    }
                                });
                            } else {
                                // Old format: migrate to localized images
                                const img = new Image();
                                img.onload = () => {
                                    // Detect language from filename, default to 'en'
                                    const detectedLang = typeof detectLanguageFromFilename === 'function'
                                        ? toBCP47Locale(detectLanguageFromFilename(s.name || ''))
                                        : 'en-US';

                                    const localizedImages = {};
                                    localizedImages[detectedLang] = {
                                        image: img,
                                        src: s.src,
                                        name: s.name
                                    };

                                    const screenshotSettings = s.screenshot || JSON.parse(JSON.stringify(migratedScreenshot));
                                    if (needs3DMigration) {
                                        migrate3DPosition(screenshotSettings);
                                    }
                                    state.screenshots[index] = {
                                        image: img,
                                        name: s.name,
                                        deviceType: s.deviceType,
                                        devices: s.devices,
                                        localizedImages: localizedImages,
                                        background: s.background || JSON.parse(JSON.stringify(migratedBackground)),
                                        screenshot: screenshotSettings,
                                        text: s.text || JSON.parse(JSON.stringify(migratedText)),
                                        elements: reconstructElementImages(s.elements),
                                        popouts: s.popouts || [],
                                        overrides: s.overrides || {}
                                    };
                                    loadedCount++;
                                    checkAllLoaded();
                                };
                                img.src = s.src;
                            }
                        });

                        function checkAllLoaded() {
                            if (loadedCount === totalToLoad) {
                                // The async loads above rebuilt the shot
                                // objects — (re)normalize now, on the final
                                // objects, before anything consumes them
                                normalizeCaptureStructures();
                                updateScreenshotList();
                                syncUIWithState();
                                updateGradientStopsUI();
                                updateCanvas();

                                if (needsMigration && parsed.screenshots.length > 0) {
                                    showMigrationPrompt();
                                }
                            }
                        }
                    } else {
                        // No screenshots - still need to update UI
                        state.screenshots = parsed.screenshots;
                        updateScreenshotList();
                        syncUIWithState();
                        updateGradientStopsUI();
                        updateCanvas();
                    }

                    state.selectedIndex = parsed.selectedIndex || 0;
                    state.outputDevice = parsed.outputDevice || state.activeDevice || 'iphone-di-large';
                    state.activeDevice = state.outputDevice;
                    state.customWidth = parsed.customWidth || 1320;
                    state.customHeight = parsed.customHeight || 2868;

                    // Load global language settings
                    state.currentLanguage = parsed.currentLanguage || 'en-US';
                    state.projectLanguages = parsed.projectLanguages || ['en-US'];
                    state.defaultLocale = parsed.defaultLocale || state.projectLanguages[0] || 'en-US';
                    state.gallerySources = Array.isArray(parsed.gallerySources) ? parsed.gallerySources : [];
                    state.galleryLabels = (parsed.galleryLabels && typeof parsed.galleryLabels === 'object') ? parsed.galleryLabels : {};

                    // App Store Connect binding (one-to-one, stored in the project file)
                    state.ascBinding = parsed.ascBinding || null;

                    // Contract package bookkeeping (stable ULIDs)
                    state.contractMap = parsed.contractMap || null;

                    // Restore the capture pool (v5); legacy records start empty
                    state.captures = parsed.captures || [];

                    // The localized screenshot Images are still loading in
                    // parallel here. Capture records already carry their
                    // pixel dimensions, so materialize the Duo fold state
                    // before the first canvas render (instead of later with
                    // no image objects and inferring unfolded incorrectly).
                    if (typeof materializeDuoFoldStates === 'function') materializeDuoFoldStates();

                    // Load defaults (new format) or use migrated settings
                    if (parsed.defaults) {
                        state.defaults = parsed.defaults;
                        state.appMetadata = Object.assign(
                            JSON.parse(JSON.stringify(DEFAULT_APP_METADATA)),
                            parsed.appMetadata || {}
                        );
                        // Ensure elements array exists (may be missing from older saves)
                        if (!state.defaults.elements) state.defaults.elements = [];
                        // Upgrade untouched 2D defaults (scale 70 / y 10 /
                        // radius 24) to the new values; projects whose
                        // defaults the user already customized keep theirs
                        const d = state.defaults.screenshot;
                        if (d && !d.use3D && d.scale === 70 && d.y === 10 && d.x === 0 && d.cornerRadius === 24) {
                            d.scale = 80;
                            d.y = 5;
                            d.cornerRadius = 32;
                        }
                    } else {
                        state.defaults.background = migratedBackground;
                        state.defaults.screenshot = migratedScreenshot;
                        state.defaults.text = migratedText;
                    }
                    normalizeAppMetadataInState();
                    // Rebuild device placements + capture slots on whatever
                    // record shape arrived (v5 straight load or legacy adapt)
                    normalizeCaptureStructures();
                    updateScreenshotList();
                    updateCanvas();
                } else {
                    // New project, reset to defaults
                    resetStateToDefaults();
                    updateScreenshotList();
                }
                // Startup race: the user may already have opened Gallery
                // while the state/images were still loading. Rescan once
                // the project state is ready instead of leaving the empty
                // page up until another manual refresh.
                if (galleryActive) setTimeout(() => { if (typeof refreshGallery === 'function') refreshGallery(); }, 0);
                if (isMetadataSubpage(gallerySubpage)) setTimeout(() => renderMetadataPage(), 0);
                resolve();
            };

            request.onerror = () => {
                console.error('Error loading state:', request.error);
                resolve();
            };
        } catch (e) {
            console.error('Error loading state:', e);
            resolve();
        }
    });
}

// Runtime normalization (v5): every screenshot exposes devices[] with
// per-language capture slots backed by the pool. Records saved by older
// builds are adapted here on load — nothing is rewritten on disk.
function normalizeCaptureStructures() {
    if (!Array.isArray(state.captures)) state.captures = [];

    // Pool images are lazily rebuilt (rendering reads the localizedImages
    // mirror until they finish loading, so no await is needed)
    state.captures.forEach(c => {
        if (!c.image) {
            c.image = new Image();
            // When the pixels arrive, every row thumb can finally render —
            // a selected-only pass would leave the other rows blank until
            // clicked (the startup blank-thumbnail bug)
            c.image.onload = () => scheduleThumbnailRefresh(false);
            c.image.src = c.src;
        }
    });

    Object.entries(state.deviceGroups).forEach(([dev, group]) => {
        const groupOrientation = group.orientation ||
            dimensionsOrientation(deviceDimensions[dev] || { width: 1290, height: 2796 });
        (group.screenshots || []).forEach(shot => {
            // Per-screenshot orientation (new); legacy records inherit the
            // group's orientation
            if (shot.orientation !== 'portrait' && shot.orientation !== 'landscape') {
                shot.orientation = groupOrientation;
            }
            // Default render mode per placement (legacy records have none)
            (shot.devices || []).forEach(d => {
                d.renderMode = d.renderMode ||
                    (d.deviceClass === 'none' ? 'surface' : 'model');
                // Heal placements that were switched away from Full Screen
                // before the settings were restored: drop the locked
                // full-bleed scale so a device type is not oversized.
                if (d.fullscreen && d.deviceClass !== 'none') ascRestoreAfterFullscreen(d);
            });
            if (!Array.isArray(shot.devices) || shot.devices.length === 0) {
                // Legacy shot: lift its settings/popouts into a placement
                // and register its localized images as capture slots
                const placement = {
                    id: newPlacementId(),
                    deviceClass: dev,
                    captures: {},
                    screenshot: shot.screenshot || JSON.parse(JSON.stringify(state.defaults.screenshot)),
                    popouts: shot.popouts || []
                };
                Object.entries(shot.localizedImages || {}).forEach(([lang, li]) => {
                    if (!li?.src) return;
                    let cap = state.captures.find(c => c.src === li.src);
                    if (cap) {
                        // The pool entry may still be decoding — adopt the
                        // fully-loaded mirror image
                        if ((!cap.image || !cap.image.complete) && li.image) {
                            cap.image = li.image;
                            cap.width = li.image.width;
                            cap.height = li.image.height;
                        }
                    } else {
                        cap = {
                            id: newCaptureId(),
                            lang,
                            src: li.src,
                            name: li.name || shot.name,
                            image: li.image || null,
                            width: li.image?.width || 0,
                            height: li.image?.height || 0
                        };
                        state.captures.push(cap);
                    }
                    placement.captures[lang] = cap.id;
                });
                shot.devices = [placement];
            }

            // Legacy-compat aliases: the rest of the codebase reads
            // shot.screenshot / shot.popouts directly
            shot.screenshot = shot.devices[0].screenshot;
            shot.popouts = shot.devices[0].popouts;
        });
    });

    // Second backfill pass for v5 records (devices were serialized, so no
    // synthesis ran): adopt loaded mirror images for pool entries whose
    // lazy image is still decoding
    Object.values(state.deviceGroups).forEach(group =>
        (group.screenshots || []).forEach(shot => {
            Object.entries(shot.localizedImages || {}).forEach(([lang, li]) => {
                if (!li?.src || !li.image) return;
                const cap = state.captures.find(c => c.src === li.src);
                if (cap && (!cap.image || !cap.image.complete)) {
                    cap.image = li.image;
                    cap.width = li.image.width;
                    cap.height = li.image.height;
                }
            });
        }));
}

// Show migration prompt for old-style projects
function showMigrationPrompt() {
    const modal = document.getElementById('migration-modal');
    if (modal) {
        modal.classList.add('visible');
    }
}

function hideMigrationPrompt() {
    const modal = document.getElementById('migration-modal');
    if (modal) {
        modal.classList.remove('visible');
    }
}

function convertProject() {
    // Project is already converted in memory, just save it
    saveState();
    hideMigrationPrompt();
}

document.getElementById('migration-keep-btn').addEventListener('click', hideMigrationPrompt);
document.getElementById('migration-convert-btn').addEventListener('click', convertProject);

// Reset state to defaults (without clearing storage)
const DEFAULT_APP_METADATA = {
    name: '',
    subtitle: '',
    description: '',
    whatsNew: '',
    keywords: '',
    appVersion: '1.0.0'
};

function metadataLocaleList() {
    const out = [];
    const seen = new Set();
    const add = (lang) => { if (typeof lang === 'string' && lang && !seen.has(lang)) { seen.add(lang); out.push(lang); } };
    (Array.isArray(state.projectLanguages) ? state.projectLanguages : []).forEach(add);
    if (state.defaultLocale) add(state.defaultLocale);
    if (!out.length) add('en-US');
    return out;
}

function normalizeAppMetadataInState() {
    const prev = (state.appMetadata && typeof state.appMetadata === 'object') ? state.appMetadata : {};
    const str = (v) => typeof v === 'string' ? v : (v == null ? '' : String(v));
    const locales = metadataLocaleList();
    const base = state.defaultLocale || locales[0] || 'en-US';

    const rawStores = (prev.storeListings && typeof prev.storeListings === 'object') ? prev.storeListings : null;
    const storeLocales = new Set(locales);
    if (rawStores) Object.keys(rawStores).forEach(l => { if (l) storeLocales.add(l); });
    const storeListings = {};
    for (const loc of storeLocales) {
        const cur = rawStores && rawStores[loc] && typeof rawStores[loc] === 'object' ? rawStores[loc] : null;
        const legacy = (loc === base) ? prev : null;
        storeListings[loc] = {
            name: cur ? str(cur.name) : str(legacy?.name),
            subtitle: cur ? str(cur.subtitle) : str(legacy?.subtitle),
            description: cur ? str(cur.description) : str(legacy?.description),
            keywords: cur ? str(cur.keywords) : str(legacy?.keywords),
            promotionalText: cur ? str(cur.promotionalText) : '',
            supportUrl: cur ? str(cur.supportUrl) : '',
            marketingUrl: cur ? str(cur.marketingUrl) : ''
        };
    }

    const rawRelease = (prev.release && typeof prev.release === 'object') ? prev.release : null;
    const rawNotes = rawRelease && rawRelease.whatsNew && typeof rawRelease.whatsNew === 'object' ? rawRelease.whatsNew : null;
    const notesLocales = new Set(locales);
    if (rawNotes) Object.keys(rawNotes).forEach(l => { if (l) notesLocales.add(l); });
    const whatsNew = {};
    for (const loc of notesLocales) {
        if (rawNotes && typeof rawNotes[loc] === 'string') whatsNew[loc] = rawNotes[loc];
        else if (loc === base && !rawNotes) whatsNew[loc] = str(prev.whatsNew);
        else whatsNew[loc] = '';
    }
    const version = rawRelease && typeof rawRelease.version === 'string'
        ? rawRelease.version : (typeof prev.appVersion === 'string' ? prev.appVersion : '1.0.0');

    const rawInfo = (prev.appInfo && typeof prev.appInfo === 'object') ? prev.appInfo : null;
    const appInfo = {
        bundleId: str(rawInfo ? rawInfo.bundleId : prev.bundleId),
        sku: str(rawInfo ? rawInfo.sku : prev.sku),
        category: str(rawInfo ? rawInfo.category : prev.category),
        secondaryCategory: str(rawInfo ? rawInfo.secondaryCategory : '')
    };

    state.appMetadata = Object.assign({}, prev, {
        appInfo, storeListings,
        release: Object.assign({}, rawRelease || {}, { version, whatsNew })
    });
    syncLegacyAppMetadataMirror();
}

function syncLegacyAppMetadataMirror() {
    const am = state.appMetadata;
    if (!am || typeof am !== 'object') return;
    const base = state.defaultLocale || (state.projectLanguages && state.projectLanguages[0]) || 'en-US';
    const sl = (am.storeListings && am.storeListings[base]) || {};
    am.name = typeof sl.name === 'string' ? sl.name : '';
    am.subtitle = typeof sl.subtitle === 'string' ? sl.subtitle : '';
    am.description = typeof sl.description === 'string' ? sl.description : '';
    am.keywords = typeof sl.keywords === 'string' ? sl.keywords : '';
    const rel = am.release || {};
    am.appVersion = typeof rel.version === 'string' ? rel.version : '1.0.0';
    am.whatsNew = (rel.whatsNew && typeof rel.whatsNew[base] === 'string') ? rel.whatsNew[base] : '';
}

function resetStateToDefaults() {
    state.appMetadata = JSON.parse(JSON.stringify(DEFAULT_APP_METADATA));
    state.deviceGroups = { 'iphone-di-large': { screenshots: [], orientation: 'portrait' } };
    state.screenshots = state.deviceGroups['iphone-di-large'].screenshots;
    state.captures = [];
    state.selectedIndex = 0;
    state.outputDevice = 'iphone-di-large';
    state.customWidth = 1320;
    state.customHeight = 2868;
    state.currentLanguage = 'en-US';
    state.projectLanguages = ['en-US'];
    state.defaultLocale = 'en-US';
    state.gallerySources = [];
    state.galleryLabels = {};
    state.ascBinding = null;
    state.defaults = {
        background: {
            type: 'gradient',
            gradient: {
                angle: 135,
                stops: [
                    { color: '#A6B5DB', position: 0 },
                    { color: '#7C899B', position: 100 }
                ]
            },
            solid: '#1a1a2e',
            image: null,
            imageFit: 'cover',
            imageBlur: 0,
            overlayColor: '#000000',
            overlayOpacity: 0,
            noise: false,
            noiseIntensity: 10
        },
        screenshot: {
            scale: 80,
            y: 5,
            x: 0,
            rotation: 0,
            perspective: 0,
            cornerRadius: 32,
            shadow: {
                enabled: true,
                color: '#000000',
                blur: 40,
                opacity: 30,
                x: 0,
                y: 20
            },
            frame: {
                enabled: false,
                color: '#1d1d1f',
                width: 12,
                opacity: 100
            }
        },
        text: {
            headlineEnabled: true,
            headlines: { 'en-US': '' },
            headlineLanguages: ['en-US'],
            currentHeadlineLang: 'en-US',
            headlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
            headlineSize: 100,
            headlineWeight: '600',
            headlineItalic: false,
            headlineUnderline: false,
            headlineStrikethrough: false,
            headlineColor: '#ffffff',
            perLanguageLayout: false,
            languageSettings: {
                'en-US': {
                    headlineSize: 100,
                    subheadlineSize: 50,
                    position: 'top',
                    offsetY: 12,
                    lineHeight: 110
                }
            },
            currentLayoutLang: 'en-US',
            position: 'top',
            offsetY: 12,
            lineHeight: 110,
            subheadlineEnabled: false,
            subheadlines: { 'en-US': '' },
            subheadlineLanguages: ['en-US'],
            currentSubheadlineLang: 'en-US',
            subheadlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
            subheadlineSize: 50,
            subheadlineWeight: '400',
            subheadlineItalic: false,
            subheadlineUnderline: false,
            subheadlineStrikethrough: false,
            subheadlineColor: '#ffffff',
            subheadlineOpacity: 70
        }
    };
    normalizeAppMetadataInState();
}

// Switch to a different project
async function switchProject(projectId) {
    if (!projectId || !projects.some(p => p.id === projectId)) return;
    if (galleryActive) setGalleryMode(false);
    // Save current project first
    await saveState();

    currentProjectId = projectId;
    saveProjectsMeta();

    // Reset and load new project
    resetStateToDefaults();
    await loadState();

    syncUIWithState();
    updateScreenshotList();
    updateGradientStopsUI();
    updateProjectSelector();
    updateCanvas();
    if (typeof window.__refreshCanvasZoomQuality === 'function') window.__refreshCanvasZoomQuality();
    if (typeof initGalleryForCurrentProject === 'function') initGalleryForCurrentProject();
    try { await ensureAscDirGallerySourceForProject(); } catch (e) { /* ignore */ }
}

// Create a new project
async function createProject(name) {
    const id = 'project_' + Date.now();
    projects.push({ id, name, screenshotCount: 0 });
    saveProjectsMeta();
    await switchProject(id);
    updateProjectSelector();
}

// Rename a project (defaults to the current one)
function renameProject(newName, projectId = currentProjectId) {
    const project = projects.find(p => p.id === projectId);
    if (project) {
        project.name = newName;
        saveProjectsMeta();
        updateProjectSelector();
    }
}

let _pendingProjectActionId = null;

function openRenameProjectModal(projectId = currentProjectId) {
    const project = projects.find(p => p.id === projectId);
    _pendingProjectActionId = projectId;
    document.getElementById('project-modal-title').textContent = t('Rename Project');
    document.getElementById('project-name-input').value = project ? project.name : '';
    document.getElementById('project-modal-confirm').textContent = t('Rename');
    document.getElementById('project-modal').dataset.mode = 'rename';
    document.getElementById('duplicate-from-group').style.display = 'none';
    document.getElementById('project-modal').classList.add('visible');
    document.getElementById('project-name-input').focus();
}

// Close a project: removes it from the sidebar list immediately (no
// confirmation). The .deer file stays on disk and can be reopened.
async function closeProject(projectId = currentProjectId) {
    const index = projects.findIndex(p => p.id === projectId);
    if (index === -1) return;

    const wasCurrent = projectId === currentProjectId;
    // The gallery's folder list is local app data keyed by the project id:
    // drop it together with the closed project.
    try {
        removeGalleryDirsForProject(projectId);
        if (wasCurrent && state.contractMap?.projectId) removeGalleryDirsForProject(state.contractMap.projectId);
    } catch (e) { /* ignore */ }
    projects.splice(index, 1);

    // Closing the last project leaves the app with no project open
    if (projects.length === 0) {
        currentProjectId = null;
        state.contractMap = null;
        saveProjectsMeta();
        resetStateToDefaults();
        updateProjectSelector();
        updateScreenshotList();
        syncUIWithState();
        updateGradientStopsUI();
        updateCanvas();
        if (galleryActive) setGalleryMode(false);
        syncGalleryWatcher();
        _galleryData = null;
        return;
    }

    saveProjectsMeta();
    if (wasCurrent) {
        await switchProject(projects[0].id);
    } else {
        updateProjectSelector();
    }
}

// Delete current project
async function duplicateProject(sourceProjectId, customName) {
    if (!db) return;

    const transaction = db.transaction([PROJECTS_STORE], 'readonly');
    const store = transaction.objectStore(PROJECTS_STORE);
    const request = store.get(sourceProjectId);

    return new Promise((resolve) => {
        request.onsuccess = async () => {
            const projectData = request.result;
            if (!projectData) {
                await showAppAlert(t('Could not read project data'), 'error');
                resolve();
                return;
            }

            const newId = 'project_' + Date.now();
            const sourceProject = projects.find(p => p.id === sourceProjectId);
            const newName = customName || (sourceProject ? sourceProject.name : 'Project') + t(' (Copy)');

            const clonedData = JSON.parse(JSON.stringify(projectData));
            clonedData.id = newId;
            // A duplicate is a new project: do NOT inherit the source's
            // locally stored gallery folders. A fresh contract projectId is
            // assigned on the next save (serializeProject fills it in).
            if (clonedData.contractMap) clonedData.contractMap.projectId = null;

            projects.push({ id: newId, name: newName, screenshotCount: clonedData.screenshots?.length || 0 });
            saveProjectsMeta();

            const writeTransaction = db.transaction([PROJECTS_STORE], 'readwrite');
            const writeStore = writeTransaction.objectStore(PROJECTS_STORE);
            writeStore.put(clonedData);

            writeTransaction.oncomplete = async () => {
                await switchProject(newId);
                updateProjectSelector();
                resolve();
            };
        };
    });
}

function duplicateScreenshot(index) {
    const original = state.screenshots[index];
    if (!original) return;

    const clone = JSON.parse(JSON.stringify({
        name: original.name,
        deviceType: original.deviceType,
        background: original.background,
        devices: original.devices, // capture slots keep the same pool ids
        screenshot: original.screenshot,
        text: original.text,
        overrides: original.overrides,
        duoFolded: original.duoFolded
    }));

    const nameParts = clone.name.split('.');
    if (nameParts.length > 1) {
        const ext = nameParts.pop();
        clone.name = nameParts.join('.') + t(' (Copy)') + '.' + ext;
    } else {
        clone.name = clone.name + t(' (Copy)');
    }

    // Fresh placement ids (slots intentionally reference the same pool
    // captures — refcount counts both copies)
    (clone.devices || []).forEach(d => { d.id = newPlacementId(); });
    // Legacy-compat aliases point at the cloned placement's live objects
    clone.screenshot = clone.devices?.[0]?.screenshot || clone.screenshot;
    clone.popouts = clone.devices?.[0]?.popouts || [];

    clone.localizedImages = {};
    if (original.localizedImages) {
        Object.keys(original.localizedImages).forEach(lang => {
            const langData = original.localizedImages[lang];
            if (langData?.src) {
                const img = new Image();
                img.src = langData.src;
                clone.localizedImages[lang] = {
                    image: img,
                    src: langData.src,
                    name: langData.name
                };
            }
        });
    }

    if (original.image?.src) {
        const img = new Image();
        img.src = original.image.src;
        clone.image = img;
    }

    state.screenshots.splice(index + 1, 0, clone);
    state.selectedIndex = index + 1;

    updateScreenshotList();
    syncUIWithState();
    updateGradientStopsUI();
    updateCanvas();
}

// Populate frame color swatches for the given device and highlight the active one
function updateFrameColorSwatches(deviceType, activeColorId) {
    const container = document.getElementById('frame-color-swatches');
    if (!container) return;

    const presets = typeof frameColorPresets !== 'undefined' ? frameColorPresets[deviceType] : null;
    if (!presets) {
        container.innerHTML = '';
        return;
    }

    // Default to first preset if none specified
    if (!activeColorId) activeColorId = presets[0].id;

    container.innerHTML = presets.map(p =>
        `<div class="frame-color-swatch${p.id === activeColorId ? ' active' : ''}" ` +
        `data-color-id="${p.id}" title="${p.label}" ` +
        `style="background: ${p.swatch}"></div>`
    ).join('');

    // Attach click handlers
    container.querySelectorAll('.frame-color-swatch').forEach(swatch => {
        swatch.addEventListener('click', () => {
            const colorId = swatch.dataset.colorId;
            container.querySelectorAll('.frame-color-swatch').forEach(s => s.classList.remove('active'));
            swatch.classList.add('active');

            setScreenshotSetting('frameColor', colorId);

            if (typeof setPhoneFrameColor === 'function') {
                setPhoneFrameColor(colorId, deviceType);
            }

            updateCanvas();
        });
    });
}

// Sync UI controls with current state
function updateFullscreenSidebarChrome() {
    const placement = getActivePlacement();
    const framelessFullscreen = !!placement &&
        placement.deviceClass === 'none' && placement.fullscreen === true;
    const lockedControls = [
        'position-presets-section', 'screenshot-scale-section', 'screenshot-y-section',
        'screenshot-x-section', 'shadow-toggle-section', 'shadow-options',
        'frame-toggle-section', 'frame-options',
        'divider-before-rotation', 'divider-before-shadow',
        'divider-before-2d-settings', 'divider-before-corner', 'divider-before-border',
        '2d-only-settings'
    ];
    for (const id of lockedControls) {
        const control = document.getElementById(id);
        if (control) control.hidden = framelessFullscreen;
    }
    const cta = document.getElementById('decomposition-sidebar-cta');
    if (cta) cta.hidden = !framelessFullscreen;
}

// Flatten the selected design canvas (not the DOM selection overlay) so the
// decomposition workspace can use the current design as its source image.
window.captureCurrentCanvasForDecomposition = function () {
    if (!Array.isArray(state.screenshots) || !state.screenshots.length) return null;
    const shot = state.screenshots[state.selectedIndex] || getCurrentScreenshot();
    if (!shot) return null;
    const index = state.screenshots.indexOf(shot);
    const dims = getCanvasDimensions();
    const offscreen = document.createElement('canvas');
    offscreen.width = dims.width;
    offscreen.height = dims.height;
    renderScreenshotToCanvas(index, offscreen, offscreen.getContext('2d'), dims, 1);
    return {
        dataUrl: offscreen.toDataURL('image/png'),
        name: shot.name || 'Current canvas'
    };
};

function syncUIWithState() {
    // Update language button
    updateLanguageButton();

    // Multi-device placement toolbar (label / capture slot / buttons)
    renderDevicePlacementList();

    // Get current screenshot's settings
    const bg = getBackground();
    const ss = getScreenshotSettings();
    const txt = getText();

    // Background type
    document.querySelectorAll('#bg-type-selector button').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === bg.type);
    });
    document.getElementById('gradient-options').style.display = bg.type === 'gradient' ? 'block' : 'none';
    document.getElementById('solid-options').style.display = bg.type === 'solid' ? 'block' : 'none';
    document.getElementById('image-options').style.display = bg.type === 'image' ? 'block' : 'none';

    // Gradient
    document.getElementById('gradient-angle').value = bg.gradient.angle;
    document.getElementById('gradient-angle-value').textContent = formatValue(bg.gradient.angle) + '°';
    updateGradientStopsUI();

    // Solid color
    document.getElementById('solid-color').value = bg.solid;
    document.getElementById('solid-color-hex').value = bg.solid;

    // Image background
    document.getElementById('bg-image-fit').value = bg.imageFit;
    document.getElementById('bg-blur').value = bg.imageBlur;
    document.getElementById('bg-blur-value').textContent = formatValue(bg.imageBlur) + 'px';
    document.getElementById('bg-overlay-color').value = bg.overlayColor;
    document.getElementById('bg-overlay-hex').value = bg.overlayColor;
    document.getElementById('bg-overlay-opacity').value = bg.overlayOpacity;
    document.getElementById('bg-overlay-opacity-value').textContent = formatValue(bg.overlayOpacity) + '%';

    // Noise
    document.getElementById('noise-toggle').classList.toggle('active', bg.noise);
    document.getElementById('noise-intensity').value = bg.noiseIntensity;
    document.getElementById('noise-intensity-value').textContent = formatValue(bg.noiseIntensity) + '%';

    // Screenshot settings
    document.getElementById('screenshot-scale').value = ss.scale;
    document.getElementById('screenshot-scale-value').textContent = formatValue(ss.scale) + '%';
    document.getElementById('screenshot-y').value = ss.y;
    document.getElementById('screenshot-y-value').textContent = formatValue(ss.y) + '%';
    document.getElementById('screenshot-x').value = ss.x;
    document.getElementById('screenshot-x-value').textContent = formatValue(ss.x) + '%';
    document.getElementById('corner-radius').value = ss.cornerRadius;
    document.getElementById('corner-radius-value').textContent = formatValue(ss.cornerRadius) + 'px';
    document.getElementById('screenshot-rotation').value = ss.rotation;
    document.getElementById('screenshot-rotation-value').textContent = formatValue(ss.rotation) + '°';
    document.getElementById('screenshot-perspective').value = ss.perspective;
    document.getElementById('screenshot-perspective-value').textContent = formatValue(ss.perspective);

    // Shadow
    document.getElementById('shadow-toggle').classList.toggle('active', ss.shadow.enabled);
    document.getElementById('shadow-color').value = ss.shadow.color;
    document.getElementById('shadow-color-hex').value = ss.shadow.color;
    document.getElementById('shadow-blur').value = ss.shadow.blur;
    document.getElementById('shadow-blur-value').textContent = formatValue(ss.shadow.blur) + 'px';
    document.getElementById('shadow-opacity').value = ss.shadow.opacity;
    document.getElementById('shadow-opacity-value').textContent = formatValue(ss.shadow.opacity) + '%';
    document.getElementById('shadow-x').value = ss.shadow.x;
    document.getElementById('shadow-x-value').textContent = formatValue(ss.shadow.x) + 'px';
    document.getElementById('shadow-y').value = ss.shadow.y;
    document.getElementById('shadow-y-value').textContent = formatValue(ss.shadow.y) + 'px';

    // Frame/Border
    document.getElementById('frame-toggle').classList.toggle('active', ss.frame.enabled);
    document.getElementById('frame-color').value = ss.frame.color;
    document.getElementById('frame-color-hex').value = ss.frame.color;
    document.getElementById('frame-width').value = ss.frame.width;
    document.getElementById('frame-width-value').textContent = formatValue(ss.frame.width) + 'px';
    document.getElementById('frame-opacity').value = ss.frame.opacity;
    document.getElementById('frame-opacity-value').textContent = formatValue(ss.frame.opacity) + '%';

    // Text
    const headlineLang = txt.currentHeadlineLang || 'en-US';
    const subheadlineLang = txt.currentSubheadlineLang || 'en-US';
    const layoutLang = getTextLayoutLanguage(txt);
    const headlineLayout = getEffectiveLayout(txt, headlineLang);
    const subheadlineLayout = getEffectiveLayout(txt, subheadlineLang);
    const layoutSettings = getEffectiveLayout(txt, layoutLang);
    const currentHeadline = txt.headlines ? (txt.headlines[headlineLang] || '') : (txt.headline || '');
    document.getElementById('headline-text').value = currentHeadline;
    document.getElementById('headline-font').value = txt.headlineFont;
    updateFontPickerPreview();
    document.getElementById('headline-size').value = headlineLayout.headlineSize;
    document.getElementById('headline-color').value = txt.headlineColor;
    document.getElementById('headline-weight').value = txt.headlineWeight;
    // Sync text style buttons
    document.querySelectorAll('#headline-style button').forEach(btn => {
        const style = btn.dataset.style;
        const key = 'headline' + style.charAt(0).toUpperCase() + style.slice(1);
        btn.classList.toggle('active', txt[key] || false);
    });
    // Per-block position sliders: values come from the block rects
    // (explicit x/y, or the computed fallback centre for legacy blocks)
    syncTextBlockPositionInputs();
    document.getElementById('line-height').value = layoutSettings.lineHeight;
    document.getElementById('line-height-value').textContent = formatValue(layoutSettings.lineHeight) + '%';
    const currentSubheadline = txt.subheadlines ? (txt.subheadlines[subheadlineLang] || '') : (txt.subheadline || '');
    document.getElementById('subheadline-text').value = currentSubheadline;
    document.getElementById('subheadline-font').value = txt.subheadlineFont || txt.headlineFont;
    document.getElementById('subheadline-size').value = subheadlineLayout.subheadlineSize;
    document.getElementById('subheadline-color').value = txt.subheadlineColor;
    document.getElementById('subheadline-opacity').value = txt.subheadlineOpacity;
    document.getElementById('subheadline-opacity-value').textContent = formatValue(txt.subheadlineOpacity) + '%';
    document.getElementById('subheadline-weight').value = txt.subheadlineWeight || '400';
    // Sync subheadline style buttons
    document.querySelectorAll('#subheadline-style button').forEach(btn => {
        const style = btn.dataset.style;
        const key = 'subheadline' + style.charAt(0).toUpperCase() + style.slice(1);
        btn.classList.toggle('active', txt[key] || false);
    });

    // Per-language layout toggle
    document.getElementById('per-language-layout-toggle').classList.toggle('active', txt.perLanguageLayout || false);

    // Headline/Subheadline toggles
    const headlineEnabled = txt.headlineEnabled !== false; // default true for backwards compatibility
    const subheadlineEnabled = txt.subheadlineEnabled || false;
    document.getElementById('headline-toggle').classList.toggle('active', headlineEnabled);
    document.getElementById('subheadline-toggle').classList.toggle('active', subheadlineEnabled);

    // Language UIs
    updateHeadlineLanguageUI();
    updateSubheadlineLanguageUI();

    // 3D mode: per-placement (kind derived from deviceClass at render
    // time — 'none' = frameless 2D, everything else renders its model)
    const use3D = ss.use3D || false;
    const device3D = ss.device3D || 'iphone';
    const rotation3D = ss.rotation3D || { x: 0, y: 0, z: 0 };
    updateFrameColorSwatches(device3D, ss.frameColor);
    document.getElementById('rotation-3d-options').style.display = use3D ? 'block' : 'none';
    document.getElementById('rotation-3d-x').value = rotation3D.x;
    document.getElementById('rotation-3d-x-value').textContent = formatValue(rotation3D.x) + '°';
    document.getElementById('rotation-3d-y').value = rotation3D.y;
    document.getElementById('rotation-3d-y-value').textContent = formatValue(rotation3D.y) + '°';
    document.getElementById('rotation-3d-z').value = rotation3D.z;
    document.getElementById('rotation-3d-z-value').textContent = formatValue(rotation3D.z) + '°';

    // Hide 2D-only settings in 3D mode, show 3D tip
    document.getElementById('2d-only-settings').style.display = use3D ? 'none' : 'block';
    document.getElementById('frame-color-section').style.display = use3D ? 'block' : 'none';
    document.getElementById('3d-tip').style.display = use3D ? 'flex' : 'none';

    // Show/hide 3D renderer and switch model if needed
    if (typeof showThreeJS === 'function') {
        showThreeJS(use3D);
    }
    if (use3D && typeof switchPhoneModel === 'function') {
        switchPhoneModel(device3D);
    }

    updateFullscreenSidebarChrome();

    // Selection context: cleared by resetSelectionContext() at the switch
    // points (list select / group switch) — NOT here, since placement
    // selection itself routes through syncUIWithState
}

// ===== Elements Tab UI =====

function updateElementsList() {
    const listEl = document.getElementById('elements-list');
    const emptyEl = document.getElementById('elements-empty');
    if (!listEl) return;

    const elements = getElements();

    // Remove old items (keep the empty message)
    listEl.querySelectorAll('.element-item').forEach(el => el.remove());

    if (elements.length === 0) {
        if (emptyEl) emptyEl.style.display = '';
        return;
    }

    if (emptyEl) emptyEl.style.display = 'none';

    elements.forEach(el => {
        const item = document.createElement('div');
        item.className = 'element-item' + (el.id === selectedElementId ? ' selected' : '');
        item.dataset.elementId = el.id;

        const layerLabels = {
            'behind-screenshot': 'Behind',
            'above-screenshot': 'Middle',
            'above-text': 'Front'
        };
        const layerText = layerLabels[el.layer] ? t(layerLabels[el.layer]) : el.layer;

        let thumbContent;
        if (el.type === 'graphic' && el.image) {
            thumbContent = `<img src="${el.image.src}" alt="${el.name}">`;
        } else if (el.type === 'emoji') {
            thumbContent = `<span class="emoji-thumb">${el.emoji}</span>`;
        } else if (el.type === 'icon' && el.image) {
            thumbContent = `<img src="${el.image.src}" alt="${el.name}" style="padding: 4px; filter: var(--icon-thumb-filter, none);">`;
        } else {
            thumbContent = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>
            </svg>`;
        }

        item.innerHTML = `
            <div class="element-item-thumb">${thumbContent}</div>
            <div class="element-item-info">
                <div class="element-item-name" data-no-i18n>${el.type === 'text' ? (getElementText(el) || t('Text')) : el.type === 'emoji' ? `${el.emoji} ${el.name}` : el.name}</div>
                <div class="element-item-layer">${layerText}</div>
            </div>
            <div class="element-item-actions">
                <button class="element-item-btn" data-action="move-up" title="${t('Move up')}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="18 15 12 9 6 15"/>
                    </svg>
                </button>
                <button class="element-item-btn" data-action="move-down" title="${t('Move down')}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 12 15 18 9"/>
                    </svg>
                </button>
                <button class="element-item-btn danger" data-action="delete" title="${t('Delete')}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M18 6L6 18M6 6l12 12"/>
                    </svg>
                </button>
            </div>
        `;

        // Click to select
        item.addEventListener('click', (e) => {
            if (e.target.closest('.element-item-btn')) return;
            selectedElementId = el.id;
            updateElementsList();
            updateElementProperties();
        });

        // Action buttons
        item.querySelectorAll('.element-item-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.dataset.action;
                if (action === 'delete') deleteElement(el.id);
                else if (action === 'move-up') moveElementLayer(el.id, 'up');
                else if (action === 'move-down') moveElementLayer(el.id, 'down');
            });
        });

        listEl.appendChild(item);
    });
}

function updateElementProperties() {
    const propsEl = document.getElementById('element-properties');
    if (!propsEl) return;

    const el = getSelectedElement();
    if (!el) {
        propsEl.style.display = 'none';
        return;
    }

    propsEl.style.display = '';
    const titleMap = { text: t('Text Element'), emoji: `${el.emoji} ${t('Emoji')}`, icon: t('Icon: {name}', { name: el.name }), graphic: el.name || t('Graphic') };
    document.getElementById('element-properties-title').textContent = titleMap[el.type] || el.name || t('Element');

    document.getElementById('element-layer').value = el.layer;
    document.getElementById('element-x').value = el.x;
    document.getElementById('element-x-value').textContent = formatValue(el.x) + '%';
    document.getElementById('element-y').value = el.y;
    document.getElementById('element-y-value').textContent = formatValue(el.y) + '%';
    document.getElementById('element-width').value = el.width;
    document.getElementById('element-width-value').textContent = formatValue(el.width) + '%';
    document.getElementById('element-rotation').value = el.rotation;
    document.getElementById('element-rotation-value').textContent = formatValue(el.rotation) + '°';
    document.getElementById('element-opacity').value = el.opacity;
    document.getElementById('element-opacity-value').textContent = formatValue(el.opacity) + '%';

    // Type-specific properties
    const textProps = document.getElementById('element-text-properties');
    const iconProps = document.getElementById('element-icon-properties');

    // Hide all type-specific panels first
    textProps.style.display = 'none';
    if (iconProps) iconProps.style.display = 'none';

    if (el.type === 'text') {
        textProps.style.display = '';
        document.getElementById('element-text-input').value = getElementText(el);
        document.getElementById('element-font').value = el.font;
        updateElementFontPickerPreview(el);
        document.getElementById('element-font-size').value = el.fontSize;
        document.getElementById('element-font-color').value = el.fontColor;
        document.getElementById('element-font-weight').value = el.fontWeight;
        document.getElementById('element-text-align').value =
            ['left', 'center', 'right'].includes(el.textAlign) ? el.textAlign : 'center';
        document.getElementById('element-line-height').value =
            (typeof el.lineHeight === 'number' && el.lineHeight > 0) ? el.lineHeight : 1.05;
        document.getElementById('element-italic-btn').classList.toggle('active', el.italic);
        document.getElementById('element-frame').value = el.frame || 'none';
        const frameOpts = document.getElementById('element-frame-options');
        frameOpts.style.display = el.frame && el.frame !== 'none' ? '' : 'none';
        if (el.frame && el.frame !== 'none') {
            document.getElementById('element-frame-color').value = el.frameColor;
            document.getElementById('element-frame-color-hex').value = el.frameColor;
            document.getElementById('element-frame-scale').value = el.frameScale;
            document.getElementById('element-frame-scale-value').textContent = formatValue(el.frameScale) + '%';
        }
    } else if (el.type === 'icon' && iconProps) {
        iconProps.style.display = '';
        document.getElementById('element-icon-color').value = el.iconColor || '#ffffff';
        document.getElementById('element-icon-color-hex').value = el.iconColor || '#ffffff';
        document.getElementById('element-icon-stroke-width').value = el.iconStrokeWidth || 2;
        document.getElementById('element-icon-stroke-width-value').textContent = el.iconStrokeWidth || 2;
        // Shadow
        const shadow = el.iconShadow || { enabled: false, color: '#000000', blur: 20, opacity: 40, x: 0, y: 10 };
        const shadowToggle = document.getElementById('element-icon-shadow-toggle');
        const shadowOpts = document.getElementById('element-icon-shadow-options');
        const shadowRow = shadowToggle?.closest('.toggle-row');
        if (shadowToggle) shadowToggle.classList.toggle('active', shadow.enabled);
        if (shadowRow) shadowRow.classList.toggle('collapsed', !shadow.enabled);
        if (shadowOpts) shadowOpts.style.display = shadow.enabled ? '' : 'none';
        document.getElementById('element-icon-shadow-color').value = shadow.color;
        document.getElementById('element-icon-shadow-color-hex').value = shadow.color;
        document.getElementById('element-icon-shadow-blur').value = shadow.blur;
        document.getElementById('element-icon-shadow-blur-value').textContent = shadow.blur + 'px';
        document.getElementById('element-icon-shadow-opacity').value = shadow.opacity;
        document.getElementById('element-icon-shadow-opacity-value').textContent = shadow.opacity + '%';
        document.getElementById('element-icon-shadow-x').value = shadow.x;
        document.getElementById('element-icon-shadow-x-value').textContent = shadow.x + 'px';
        document.getElementById('element-icon-shadow-y').value = shadow.y;
        document.getElementById('element-icon-shadow-y-value').textContent = shadow.y + 'px';
    }
}

function setupElementEventListeners() {
    // Add Graphic button
    const addGraphicBtn = document.getElementById('add-graphic-btn');
    const graphicInput = document.getElementById('element-graphic-input');
    if (addGraphicBtn && graphicInput) {
        addGraphicBtn.addEventListener('click', () => graphicInput.click());
        graphicInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (ev) => {
                const img = new Image();
                img.onload = () => {
                    addGraphicElement(img, ev.target.result, file.name);
                };
                img.src = ev.target.result;
            };
            reader.readAsDataURL(file);
            graphicInput.value = '';
        });
    }

    // Add Text button
    const addTextBtn = document.getElementById('add-text-element-btn');
    if (addTextBtn) {
        addTextBtn.addEventListener('click', () => addTextElement());
    }

    // Add Emoji button
    const addEmojiBtn = document.getElementById('add-emoji-btn');
    if (addEmojiBtn) {
        addEmojiBtn.addEventListener('click', () => showEmojiPicker());
    }

    // Add Icon button
    const addIconBtn = document.getElementById('add-icon-btn');
    if (addIconBtn) {
        addIconBtn.addEventListener('click', () => showIconPicker());
    }

    // Icon color picker
    const iconColor = document.getElementById('element-icon-color');
    const iconColorHex = document.getElementById('element-icon-color-hex');
    if (iconColor) {
        iconColor.addEventListener('input', () => {
            const el = getSelectedElement();
            if (el && el.type === 'icon') {
                el.iconColor = iconColor.value;
                if (iconColorHex) iconColorHex.value = iconColor.value;
                updateIconImage(el);
            }
        });
    }
    if (iconColorHex) {
        iconColorHex.addEventListener('change', () => {
            if (/^#[0-9a-fA-F]{6}$/.test(iconColorHex.value)) {
                const el = getSelectedElement();
                if (el && el.type === 'icon') {
                    el.iconColor = iconColorHex.value;
                    if (iconColor) iconColor.value = iconColorHex.value;
                    updateIconImage(el);
                }
            }
        });
    }

    // Icon stroke width
    const iconStroke = document.getElementById('element-icon-stroke-width');
    const iconStrokeVal = document.getElementById('element-icon-stroke-width-value');
    if (iconStroke) {
        iconStroke.addEventListener('input', () => {
            const val = parseFloat(iconStroke.value);
            if (iconStrokeVal) iconStrokeVal.textContent = val;
            const el = getSelectedElement();
            if (el && el.type === 'icon') {
                el.iconStrokeWidth = val;
                updateIconImage(el);
            }
        });
    }

    // Icon shadow toggle
    const iconShadowToggle = document.getElementById('element-icon-shadow-toggle');
    if (iconShadowToggle) {
        iconShadowToggle.addEventListener('click', () => {
            const el = getSelectedElement();
            if (!el || el.type !== 'icon') return;
            if (!el.iconShadow) el.iconShadow = { enabled: false, color: '#000000', blur: 20, opacity: 40, x: 0, y: 10 };
            el.iconShadow.enabled = !el.iconShadow.enabled;
            updateElementProperties();
            updateCanvas();
        });
    }

    // Icon shadow property helpers
    const bindIconShadow = (inputId, prop, suffix) => {
        const input = document.getElementById(inputId);
        const valEl = document.getElementById(inputId + '-value');
        if (!input) return;
        input.addEventListener('input', () => {
            const el = getSelectedElement();
            if (!el || el.type !== 'icon' || !el.iconShadow) return;
            el.iconShadow[prop] = parseFloat(input.value);
            if (valEl) valEl.textContent = input.value + suffix;
        });
        input.addEventListener('change', () => updateCanvas());
    };
    bindIconShadow('element-icon-shadow-blur', 'blur', 'px');
    bindIconShadow('element-icon-shadow-opacity', 'opacity', '%');
    bindIconShadow('element-icon-shadow-x', 'x', 'px');
    bindIconShadow('element-icon-shadow-y', 'y', 'px');

    // Icon shadow color
    const iconShadowColor = document.getElementById('element-icon-shadow-color');
    const iconShadowColorHex = document.getElementById('element-icon-shadow-color-hex');
    if (iconShadowColor) {
        iconShadowColor.addEventListener('input', () => {
            const el = getSelectedElement();
            if (el?.type === 'icon' && el.iconShadow) {
                el.iconShadow.color = iconShadowColor.value;
                if (iconShadowColorHex) iconShadowColorHex.value = iconShadowColor.value;
                updateCanvas();
            }
        });
    }
    if (iconShadowColorHex) {
        iconShadowColorHex.addEventListener('change', () => {
            if (/^#[0-9a-fA-F]{6}$/.test(iconShadowColorHex.value)) {
                const el = getSelectedElement();
                if (el?.type === 'icon' && el.iconShadow) {
                    el.iconShadow.color = iconShadowColorHex.value;
                    if (iconShadowColor) iconShadowColor.value = iconShadowColorHex.value;
                    updateCanvas();
                }
            }
        });
    }

    // Property sliders
    const bindSlider = (id, prop, suffix, parser) => {
        const input = document.getElementById(id);
        const valueEl = document.getElementById(id + '-value');
        if (!input) return;
        input.addEventListener('input', () => {
            const val = parser ? parser(input.value) : parseFloat(input.value);
            if (valueEl) valueEl.textContent = formatValue(val) + suffix;
            if (selectedElementId) setElementProperty(selectedElementId, prop, val);
        });
    };

    bindSlider('element-x', 'x', '%');
    bindSlider('element-y', 'y', '%');
    bindSlider('element-width', 'width', '%');
    bindSlider('element-rotation', 'rotation', '°');
    bindSlider('element-opacity', 'opacity', '%');
    bindSlider('element-font-size', 'fontSize', '', parseInt);
    bindSlider('element-frame-scale', 'frameScale', '%');

    // Layer dropdown
    const layerSelect = document.getElementById('element-layer');
    if (layerSelect) {
        layerSelect.addEventListener('change', () => {
            if (selectedElementId) {
                setElementProperty(selectedElementId, 'layer', layerSelect.value);
            }
        });
    }

    // Text input
    const textInput = document.getElementById('element-text-input');
    if (textInput) {
        textInput.addEventListener('input', () => {
            if (!selectedElementId) return;
            const el = getSelectedElement();
            if (!el) return;
            if (!el.texts) el.texts = {};
            el.texts[state.currentLanguage] = textInput.value;
            el.text = textInput.value; // sync for backwards compat
            scheduleCanvasRender();
            updateElementsList();
        });
    }

    // Font color
    const fontColor = document.getElementById('element-font-color');
    if (fontColor) {
        fontColor.addEventListener('input', () => {
            if (selectedElementId) setElementProperty(selectedElementId, 'fontColor', fontColor.value);
        });
    }

    // Font weight
    const fontWeight = document.getElementById('element-font-weight');
    if (fontWeight) {
        fontWeight.addEventListener('change', () => {
            if (selectedElementId) setElementProperty(selectedElementId, 'fontWeight', fontWeight.value);
        });
    }

    const textAlign = document.getElementById('element-text-align');
    if (textAlign) {
        textAlign.addEventListener('change', () => {
            if (selectedElementId) setElementProperty(selectedElementId, 'textAlign', textAlign.value);
        });
    }

    const lineHeight = document.getElementById('element-line-height');
    if (lineHeight) {
        lineHeight.addEventListener('change', () => {
            if (!selectedElementId) return;
            const value = parseFloat(lineHeight.value);
            if (!Number.isFinite(value)) return;
            const clamped = Math.min(3, Math.max(0.5, value));
            lineHeight.value = clamped;
            setElementProperty(selectedElementId, 'lineHeight', clamped);
        });
    }

    // Italic button
    const italicBtn = document.getElementById('element-italic-btn');
    if (italicBtn) {
        italicBtn.addEventListener('click', () => {
            const el = getSelectedElement();
            if (el) {
                setElementProperty(el.id, 'italic', !el.italic);
                italicBtn.classList.toggle('active', el.italic);
            }
        });
    }

    // Frame dropdown
    const frameSelect = document.getElementById('element-frame');
    if (frameSelect) {
        frameSelect.addEventListener('change', () => {
            if (selectedElementId) {
                setElementProperty(selectedElementId, 'frame', frameSelect.value);
                document.getElementById('element-frame-options').style.display =
                    frameSelect.value !== 'none' ? '' : 'none';
            }
        });
    }

    // Frame color
    const frameColor = document.getElementById('element-frame-color');
    const frameColorHex = document.getElementById('element-frame-color-hex');
    if (frameColor) {
        frameColor.addEventListener('input', () => {
            if (selectedElementId) {
                setElementProperty(selectedElementId, 'frameColor', frameColor.value);
                if (frameColorHex) frameColorHex.value = frameColor.value;
            }
        });
    }
    if (frameColorHex) {
        frameColorHex.addEventListener('change', () => {
            if (selectedElementId && /^#[0-9a-fA-F]{6}$/.test(frameColorHex.value)) {
                setElementProperty(selectedElementId, 'frameColor', frameColorHex.value);
                if (frameColor) frameColor.value = frameColorHex.value;
            }
        });
    }

    // Canvas drag interaction for elements
    setupElementCanvasDrag();
}

function setupElementCanvasDrag() {
    const canvasWrapper = document.getElementById('canvas-wrapper');
    const previewCanvas = document.getElementById('preview-canvas');
    if (!previewCanvas) return;

    // Snap guides state
    const SNAP_THRESHOLD = 1.5; // percentage units (of canvas width/height)
    let activeSnapGuides = { x: null, y: null }; // which guides are active

    function getCanvasCoords(e) {
        const rect = previewCanvas.getBoundingClientRect();
        // Map to LOGICAL canvas units (dims) — the buffer may be
        // supersampled (dims x k) but all hit tests/drag math run in dims
        const __dims = getCanvasDimensions();
        const scaleX = __dims.width / rect.width;
        const scaleY = __dims.height / rect.height;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return {
            x: (clientX - rect.left) * scaleX,
            y: (clientY - rect.top) * scaleY
        };
    }

    function snapToGuides(x, y) {
        const snapped = { x, y };
        activeSnapGuides = { x: null, y: null };

        // Snap to horizontal center (x = 50%)
        if (Math.abs(x - 50) < SNAP_THRESHOLD) {
            snapped.x = 50;
            activeSnapGuides.x = 50;
        }

        // Snap to vertical middle (y = 50%)
        if (Math.abs(y - 50) < SNAP_THRESHOLD) {
            snapped.y = 50;
            activeSnapGuides.y = 50;
        }

        return snapped;
    }

    function hitTestPopouts(canvasX, canvasY) {
        const popouts = getPopouts();
        const dims = getCanvasDimensions();
        const screenshot = getCurrentScreenshot();
        if (!screenshot) return null;
        const img = getScreenshotImage(screenshot);
        if (!img) return null;

        // Test in reverse order (topmost first)
        for (let i = popouts.length - 1; i >= 0; i--) {
            const p = popouts[i];
            const cx = dims.width * (p.x / 100);
            const cy = dims.height * (p.y / 100);
            const displayW = dims.width * (p.width / 100);
            const sw = (p.cropWidth / 100) * img.width;
            const sh = (p.cropHeight / 100) * img.height;
            const cropAspect = sh / sw;
            const displayH = displayW * cropAspect;
            const halfW = displayW / 2;
            const halfH = displayH / 2;

            const frame = { x: cx - halfW, y: cy - halfH, w: displayW, h: displayH, cx, cy, rotation: p.rotation || 0 };
            if (pointInFrame({ x: canvasX, y: canvasY }, frame)) {
                return p;
            }
        }
        return null;
    }

    function hitTestElements(canvasX, canvasY) {
        const elements = getElements();
        const dims = getCanvasDimensions();
        // Test in reverse order (topmost first)
        const layers = ['above-text', 'above-screenshot', 'behind-screenshot'];
        for (const layer of layers) {
            const layerEls = elements.filter(el => el.layer === layer).reverse();
            for (const el of layerEls) {
                const r = getElementRect(el, dims);
                if (pointInFrame({ x: canvasX, y: canvasY }, r)) {
                    return el;
                }
            }
        }
        return null;
    }

    function applyDragMove(coords) {
        const dx = coords.x - draggingElement.startX;
        const dy = coords.y - draggingElement.startY;
        const rawX = draggingElement.origX + (dx / draggingElement.dims.width) * 100;
        const rawY = draggingElement.origY + (dy / draggingElement.dims.height) * 100;

        const clamped = {
            x: Math.max(0, Math.min(100, rawX)),
            y: Math.max(0, Math.min(100, rawY))
        };
        const snapped = snapToGuides(clamped.x, clamped.y);

        if (draggingElement.isPopout) {
            const p = getPopouts().find(po => po.id === draggingElement.id);
            if (p) {
                p.x = snapped.x;
                p.y = snapped.y;
                updateCanvas();
                drawSnapGuides();
                updatePopoutProperties();
            }
        } else {
            const el = getElements().find(e => e.id === draggingElement.id);
            if (el) {
                el.x = snapped.x;
                el.y = snapped.y;
                updateCanvas();
                drawSnapGuides();
                updateElementProperties();
            }
        }
    }

    function clearDrag() {
        if (draggingElement) {
            draggingElement = null;
            activeSnapGuides = { x: null, y: null };
            canvasWrapper.classList.remove('element-dragging');
            previewCanvas.style.cursor = '';
            // Alignment guides live in the overlay now — hide them as
            // soon as the drag ends (updateCanvas alone won't: with no
            // device selected drawSnapGuides returns before hiding)
            if (typeof setSnapGuideVisibility === 'function') {
                setSnapGuideVisibility(false, false);
            }
            updateCanvas({ skipStateSave: true }); // redraw without guides
        }
        if (draggingTextBlock) {
            if (typeof setSnapGuideVisibility === 'function') {
                setSnapGuideVisibility(false, false);
            }
            draggingTextBlock = null;
        }
    }

    // ===== Selection resize + headline/subheadline body drag ============
    // resizingSelection: active handle drag on the current selection.
    //   device    → corner handles map to the scale setting (aspect locked,
    //               opposite corner stays fixed)
    //   textblock → corner handles scale headlineSize / subheadlineSize
    //               (vertical ratio; explicit x/y blocks anchor on their
    //               centre, legacy blocks on the layout-pinned edge)
    //   element   → corners zoom width+fontSize together (text) or width
    //               alone (emoji/icon/graphic); w/e handles change the wrap
    //               width of a text element and re-flow it
    //   popout    → corners scale its width (height follows the crop aspect)
    //   rotate    → screen-space 2D rotation around the frame centre
    // Corner/edge math is done in the frame's rotated local axes so handles
    // stay attached and the opposite corner stays fixed after rotation.
    let resizingSelection = null;
    let rotatingSelection = null;
    // draggingTextBlock lives at top level (next to draggingElement) so
    // drawSnapGuides can see it
    // Global probe for background tasks (e.g. the debounced thumbnail
    // refresh) that must NOT run while a UI drag owns the main thread.
    window.__isUiDragActive = () =>
        !!(resizingSelection || rotatingSelection || draggingTextBlock ||
           draggingElement || window.__threeDeviceDragging);

    function startSelectionResize(handle, coords) {
        if (handle === 'rotate') {
            startSelectionRotation(coords);
            return;
        }
        const dims = getCanvasDimensions();
        const rect = getSelectionRect();
        if (!rect || rect.w <= 0 || rect.h <= 0) return;
        const center = getFrameCenter(rect);
        const rotation = rect.rotation || 0;
        // Edge-mid handles anchor on the opposite edge's midpoint (the
        // other axis sign is 0 so that axis stays centred); corner
        // handles anchor on the opposite corner as before.
        const isEdge = handle === 'n' || handle === 's' || handle === 'e' || handle === 'w';
        // The anchor sits on the OPPOSITE edge's midpoint: e -> west edge
        // centre, w -> east, n -> south, s -> north
        const signX = isEdge
            ? (handle === 'w' ? 1 : (handle === 'e' ? -1 : 0))
            : (handle.includes('w') ? 1 : -1);
        const signY = isEdge
            ? (handle === 'n' ? 1 : (handle === 's' ? -1 : 0))
            : (handle.includes('n') ? 1 : -1);

        if (selectedDevice) {
            resizingSelection = {
                kind: 'device',
                handle,
                center,
                rotation,
                signX,
                signY,
                startScale: getScreenshotSettings().scale || 70,
                startW: rect.w,
                startH: rect.h,
                dims
            };
        } else if (selectedTextBlock) {
            const text = getTextSettings();
            const isHeadline = selectedTextBlock === 'headline';
            // An explicitly positioned block (independent x/y) grows around
            // its own centre. Legacy blocks keep the layout-pinned edge:
            // top when the text sits at the top, bottom when at the bottom;
            // the legacy subheadline always grows downward from its top edge.
            const layoutSettings = getEffectiveLayout(text, getTextLayoutLanguage(text));
            const independent = isHeadline
                ? (typeof layoutSettings.headlineX === 'number' &&
                   typeof layoutSettings.headlineY === 'number')
                : (typeof layoutSettings.subheadlineX === 'number' &&
                   typeof layoutSettings.subheadlineY === 'number');
            const anchorY = independent
                ? rect.cy
                : ((!isHeadline || layoutSettings.position === 'top') ? rect.y : rect.y + rect.h);
            resizingSelection = {
                kind: 'textblock',
                handle,
                blockKind: selectedTextBlock,
                center,
                rotation,
                anchorY,
                startCornerY: handle.includes('n') ? rect.y : rect.y + rect.h,
                startSize: isHeadline
                    ? getEffectiveLayout(text, text.currentHeadlineLang || 'en-US').headlineSize
                    : getEffectiveLayout(text, text.currentSubheadlineLang || 'en-US').subheadlineSize,
                startH: rect.h,
                lang: isHeadline
                    ? (text.currentHeadlineLang || 'en-US')
                    : (text.currentSubheadlineLang || 'en-US'),
                max: isHeadline ? 300 : 200
            };
        } else if (selectedPopoutId) {
            const p = getSelectedPopout();
            if (!p) return;
            resizingSelection = {
                kind: 'popout',
                handle,
                p,
                center,
                rotation,
                signX,
                signY,
                startWidth: p.width,
                startW: rect.w,
                startH: rect.h,
                dims
            };
        } else {
            const el = getSelectedElement();
            if (!el) return;
            resizingSelection = {
                kind: 'element',
                handle,
                el,
                center,
                rotation,
                signX,
                signY,
                startWidth: el.width,
                startFontSize: el.fontSize || 0,
                startW: rect.w,
                startH: rect.h,
                dims
            };
        }
        previewCanvas.style.cursor = getSelectionHandleCursor(handle, rotation);
    }

    function syncRotationInput(id, value) {
        const input = document.getElementById(id);
        if (input) input.value = value;
        const label = document.getElementById(id + '-value');
        if (label) label.textContent = formatValue(value) + '°';
    }

    function startSelectionRotation(coords) {
        const rect = getSelectionRect();
        if (!rect || rect.w <= 0 || rect.h <= 0) return;
        const center = getFrameCenter(rect);
        rotatingSelection = {
            center,
            startPointerAngle: Math.atan2(coords.y - center.y, coords.x - center.x) * 180 / Math.PI,
            startRotation: rect.rotation || 0,
            dims: getCanvasDimensions()
        };
        previewCanvas.style.cursor = 'grabbing';
    }

    function applySelectionRotation(coords, snap) {
        const r = rotatingSelection;
        if (!r) return;
        const pointerAngle = Math.atan2(coords.y - r.center.y, coords.x - r.center.x) * 180 / Math.PI;
        let next = r.startRotation + (pointerAngle - r.startPointerAngle);
        if (snap) next = Math.round(next / 15) * 15;
        next = normalizeRotationAngle(next);

        if (selectedDevice) {
            const ss = getScreenshotSettings();
            ss.rotation = next;
            syncRotationInput('screenshot-rotation', next);
        } else if (selectedTextBlock) {
            setTextBlockRotation(selectedTextBlock, next);
        } else if (selectedElementId) {
            const el = getSelectedElement();
            if (!el) return;
            el.rotation = next;
            syncRotationInput('element-rotation', next);
        } else if (selectedPopoutId) {
            const p = getSelectedPopout();
            if (!p) return;
            p.rotation = next;
            syncRotationInput('popout-rotation', next);
        } else {
            return;
        }
        updateCanvas();
    }

    function syncScreenshotSliders(ss) {
        const sync = (id, v) => {
            const input = document.getElementById(id);
            const label = document.getElementById(id + '-value');
            if (input) input.value = v;
            if (label) label.textContent = Math.round(v) + '%';
        };
        sync('screenshot-scale', ss.scale);
        sync('screenshot-x', ss.x);
        sync('screenshot-y', ss.y);
    }

    function applyHandleResize(coords) {
        const r = resizingSelection;
        if (!r) return;
        const dims = r.dims || getCanvasDimensions();
        const rotation = r.rotation || 0;
        const center = r.center || getFrameCenter(getSelectionRect() || { x: 0, y: 0, w: 0, h: 0 });

        if (r.kind === 'device') {
            const local = getFrameLocalPoint(coords, center, rotation);
            let ratioX, ratioY;
            if (r.handle === 'n' || r.handle === 's') {
                // Edge handles scale UNIFORMLY: the aspect ratio is locked,
                // the drag distance projects onto the handle's axis only
                ratioY = Math.abs(local.y - r.signY * r.startH / 2) / Math.max(r.startH, 1);
                ratioX = ratioY;
            } else if (r.handle === 'e' || r.handle === 'w') {
                ratioX = Math.abs(local.x - r.signX * r.startW / 2) / Math.max(r.startW, 1);
                ratioY = ratioX;
            } else {
                ratioX = Math.abs(local.x - r.signX * r.startW / 2) / Math.max(r.startW, 1);
                ratioY = Math.abs(local.y - r.signY * r.startH / 2) / Math.max(r.startH, 1);
            }
            const newScale = Math.min(150, Math.max(20, r.startScale * Math.max(ratioX, ratioY)));
            const applied = newScale / r.startScale;
            const imgW = r.startW * applied;
            const imgH = r.startH * applied;
            // Keep the opposite corner fixed in the rotated frame, then
            // invert the placement formula (travel is always along screen
            // axes, so this still works for a rotated plane).
            const anchor = getRotatedPoint(center, rotation, r.signX * r.startW / 2, r.signY * r.startH / 2);
            const [ox, oy] = rotateScreenVector(r.signX * imgW / 2, r.signY * imgH / 2, rotation);
            const newCx = anchor.x - ox;
            const newCy = anchor.y - oy;
            const moveX = (dims.width + imgW) / 2;
            const moveY = (dims.height + imgH) / 2;
            const ss = getScreenshotSettings();
            ss.scale = Math.round(newScale);
            ss.x = Math.max(-100, Math.min(100, ((newCx - dims.width / 2) / moveX) * 100));
            ss.y = Math.max(-100, Math.min(100, ((newCy - dims.height / 2) / moveY) * 100));
            syncScreenshotSliders(ss);
            updateCanvas();
            return;
        }

        if (r.kind === 'textblock') {
            let ratio;
            if (rotation) {
                // A rotated headline is not tied to an axis-aligned layout
                // edge; scale its font around the visible block centre.
                const local = getFrameLocalPoint(coords, center, rotation);
                ratio = Math.abs(local.y) / Math.max(r.startH / 2, 1);
            } else {
                // Vertical ratio only: the wrap width is layout-defined.
                ratio = Math.abs(coords.y - r.anchorY) /
                    Math.max(Math.abs(r.startCornerY - r.anchorY), 1);
            }
            const newSize = Math.min(r.max, Math.max(12, Math.round(r.startSize * ratio)));
            const key = r.blockKind === 'headline' ? 'headlineSize' : 'subheadlineSize';
            setTextLanguageValue(key, newSize, r.lang);
            const input = document.getElementById(r.blockKind === 'headline' ? 'headline-size' : 'subheadline-size');
            if (input) input.value = newSize;
            updateCanvas();
            return;
        }

        if (r.kind === 'popout') {
            const local = getFrameLocalPoint(coords, center, rotation);
            const ratioX = Math.abs(local.x - r.signX * r.startW / 2) / Math.max(r.startW, 1);
            const ratioY = Math.abs(local.y - r.signY * r.startH / 2) / Math.max(r.startH, 1);
            const ratio = Math.max(ratioX, ratioY);
            const p = r.p;
            p.width = Math.max(2, Math.min(100, r.startWidth * ratio));
            const newW = dims.width * p.width / 100;
            const newH = newW * (r.startH / r.startW);
            const anchor = getRotatedPoint(center, rotation, r.signX * r.startW / 2, r.signY * r.startH / 2);
            const [ox, oy] = rotateScreenVector(r.signX * newW / 2, r.signY * newH / 2, rotation);
            const newCx = anchor.x - ox;
            const newCy = anchor.y - oy;
            p.x = Math.max(0, Math.min(100, (newCx / dims.width) * 100));
            p.y = Math.max(0, Math.min(100, (newCy / dims.height) * 100));
            updatePopoutProperties();
            updateCanvas();
            return;
        }

        // Element
        const el = r.el;
        const isText = el.type === 'text';

        // Wrap-width side handles: keep the center, re-flow at the new width
        if (isText && (r.handle === 'w' || r.handle === 'e')) {
            const local = getFrameLocalPoint(coords, center, rotation);
            el.width = Math.max(2, Math.min(100,
                (Math.abs(local.x) * 2 / dims.width) * 100));
            updateElementProperties();
            updateCanvas();
            return;
        }

        // Corner handles
        const local = getFrameLocalPoint(coords, center, rotation);
        const ratioX = Math.abs(local.x - r.signX * r.startW / 2) / Math.max(r.startW, 1);
        const ratioY = Math.abs(local.y - r.signY * r.startH / 2) / Math.max(r.startH, 1);
        const ratio = Math.max(ratioX, ratioY);
        const widthPct = Math.max(2, Math.min(100, r.startWidth * ratio));
        el.width = widthPct;

        const newW = dims.width * widthPct / 100;
        let newH;
        if (isText) {
            // Zoom: width and font size scale together so the line breaks
            // stay stable; height is re-measured for the clamp edge cases
            el.fontSize = Math.max(12, Math.min(300, Math.round(r.startFontSize * ratio)));
            newH = measureElementTextHeight(el, newW);
        } else {
            // emoji/icon are square, graphics keep their aspect
            newH = newW * (r.startH / r.startW);
        }
        const anchor = getRotatedPoint(center, rotation, r.signX * r.startW / 2, r.signY * r.startH / 2);
        const [ox, oy] = rotateScreenVector(r.signX * newW / 2, r.signY * newH / 2, rotation);
        const newCx = anchor.x - ox;
        const newCy = anchor.y - oy;
        el.x = Math.max(0, Math.min(100, (newCx / dims.width) * 100));
        el.y = Math.max(0, Math.min(100, (newCy / dims.height) * 100));
        updateElementProperties();
        updateCanvas();
    }

    function startTextBlockMove(kind, coords, blocks) {
        // Fully independent positioning: the drag carries the BLOCK's own
        // centre (percent of the canvas) instead of the shared offsetY
        // anchor. The rect works for legacy blocks too — it IS the
        // computed fallback position until the first drag materializes it.
        const dims = getCanvasDimensions();
        const rect = kind === 'headline' ? blocks.headline : blocks.sub;
        draggingTextBlock = {
            kind,
            startX: coords.x,
            startY: coords.y,
            startCenterX: rect ? (rect.cx / dims.width) * 100 : 50,
            startCenterY: rect ? (rect.cy / dims.height) * 100 : 50,
            curX: null,
            curY: null
        };
        previewCanvas.style.cursor = 'grabbing';
    }

    function applyTextBlockMove(coords) {
        const r = draggingTextBlock;
        if (!r) return;
        const dims = getCanvasDimensions();
        // Two-axis move of the block centre (percent of the canvas),
        // clamped like element drags, with the shared 1.5% centre snap.
        const rawX = r.startCenterX + ((coords.x - r.startX) / dims.width) * 100;
        const rawY = r.startCenterY + ((coords.y - r.startY) / dims.height) * 100;
        const snapped = snapToGuides(
            Math.max(0, Math.min(100, rawX)),
            Math.max(0, Math.min(100, rawY))
        );
        const key = r.kind === 'headline' ? 'headline' : 'subheadline';
        setTextLanguageValue(key + 'X', snapped.x);
        setTextLanguageValue(key + 'Y', snapped.y);
        r.curX = snapped.x;
        r.curY = snapped.y;
        syncTextBlockPositionInputs();
        updateCanvas();
        drawSnapGuides();
    }

    // Claim helpers: exactly one of the four selection targets is active
    function clearObjectSelection() {
        selectedDevice = false;
        selectedTextBlock = null;
        selectedElementId = null;
        selectedPopoutId = null;
    }

    function refreshSelectionPanels() {
        updateElementsList();
        updateElementProperties();
        updatePopoutsList();
        updatePopoutProperties();
    }

    function selectTextBlock(kind, coords, blocks) {
        const changed = selectedTextBlock !== kind || selectedDevice ||
            selectedElementId || selectedPopoutId;
        clearObjectSelection();
        selectedTextBlock = kind;
        if (changed) {
            refreshSelectionPanels();
            updateCanvas({ skipStateSave: true });
        }
        startTextBlockMove(kind, coords, blocks);
        const textTab = document.querySelector('.app-toolbar .tab[data-tab="text"]');
        if (textTab && !textTab.classList.contains('active')) textTab.click();
    }

    // Double-click: jump the right sidebar to the matching panel — Text
    // for text content, Mockups for a device placement
    previewCanvas.addEventListener('dblclick', (e) => {
        const coords = getCanvasCoords(e);
        const dims = getCanvasDimensions();

        // Text elements -> Text tab; emoji/graphic/icon -> Elements tab
        const el = hitTestElements(coords.x, coords.y);
        if (el) {
            const tabName = el.type === 'text' ? 'text' : 'elements';
            const tab = document.querySelector(`.app-toolbar .tab[data-tab="${tabName}"]`);
            if (tab && !tab.classList.contains('active')) tab.click();
            return;
        }

        // Screenshot-level headline / subheadline -> Text tab
        const blocks = getTextBlockRects(dims);
        if ((blocks?.sub && pointInFrame(coords, blocks.sub)) ||
            (blocks?.headline && pointInFrame(coords, blocks.headline))) {
            document.querySelector('.app-toolbar .tab[data-tab="text"]')?.click();
            return;
        }

        // Device placements -> Mockups tab
        if (hitTestPlacementAt(coords.x, coords.y)) {
            document.querySelector('.app-toolbar .tab[data-tab="screenshot"]')?.click();
        }
    });

    previewCanvas.addEventListener('mousedown', (e) => {
        const coords = getCanvasCoords(e);
        const dims = getCanvasDimensions();

        // Resize handles of the active selection win over everything
        const handle = hitTestSelectionHandle(coords.x, coords.y);
        if (handle) {
            e.preventDefault();
            e.stopPropagation();
            startSelectionResize(handle, coords);
            return;
        }

        // Check popouts first (they render on top of elements above-screenshot)
        const popoutHit = hitTestPopouts(coords.x, coords.y);
        if (popoutHit) {
            e.preventDefault();
            e.stopPropagation();
            const needsRedraw = selectedPopoutId !== popoutHit.id || selectedDevice ||
                selectedTextBlock || selectedElementId !== null;
            clearObjectSelection();
            const dims2 = getCanvasDimensions();
            draggingElement = {
                id: popoutHit.id,
                startX: coords.x,
                startY: coords.y,
                origX: popoutHit.x,
                origY: popoutHit.y,
                dims: dims2,
                isPopout: true
            };
            selectedPopoutId = popoutHit.id;
            updatePopoutsList();
            updatePopoutProperties();
            updateElementsList();
            updateElementProperties();
            canvasWrapper.classList.add('element-dragging');
            if (needsRedraw) updateCanvas({ skipStateSave: true });

            const popoutsTab = document.querySelector('.tab[data-tab="popouts"]');
            if (popoutsTab && !popoutsTab.classList.contains('active')) {
                popoutsTab.click();
            }
            return;
        }

        const hit = hitTestElements(coords.x, coords.y);
        if (hit) {
            e.preventDefault();
            e.stopPropagation();
            const needsRedraw = selectedElementId !== hit.id || selectedDevice ||
                selectedTextBlock || selectedPopoutId !== null;
            clearObjectSelection();
            const dims2 = getCanvasDimensions();
            draggingElement = {
                id: hit.id,
                startX: coords.x,
                startY: coords.y,
                origX: hit.x,
                origY: hit.y,
                dims: dims2,
                isPopout: false
            };
            selectedElementId = hit.id;
            updateElementsList();
            updateElementProperties();
            updatePopoutsList();
            updatePopoutProperties();
            canvasWrapper.classList.add('element-dragging');
            if (needsRedraw) updateCanvas({ skipStateSave: true });

            const elementsTab = document.querySelector('.tab[data-tab="elements"]');
            if (elementsTab && !elementsTab.classList.contains('active')) {
                elementsTab.click();
            }
            return;
        }

        // Screenshot-level text blocks (below above-text elements, above
        // the device in z-order)
        const blocks = getTextBlockRects(dims);
        if (blocks?.sub && pointInFrame(coords, blocks.sub)) {
            e.preventDefault();
            e.stopPropagation();
            selectTextBlock('sub', coords, blocks);
            return;
        }
        if (blocks?.headline && pointInFrame(coords, blocks.headline)) {
            e.preventDefault();
            e.stopPropagation();
            selectTextBlock('headline', coords, blocks);
            return;
        }

        // Device placements: topmost first (array order = paint order).
        // Clicking one focuses it; the three.js pointer drag (which gated
        // its pointerdown on the same hit test) does the moving
        const hitPlacement = hitTestPlacementAt(coords.x, coords.y);
        if (hitPlacement) {
            e.preventDefault();
            selectCanvasPlacement(hitPlacement);
            return;
        }

        // Clicking anywhere else on the canvas never moves the device —
        // it just clears the selection
        e.preventDefault();
        clearCanvasSelection();
    });

    window.addEventListener('mousemove', (e) => {
        if (rotatingSelection) {
            e.preventDefault();
            applySelectionRotation(getCanvasCoords(e), e.shiftKey);
            return;
        }
        if (resizingSelection) {
            e.preventDefault();
            applyHandleResize(getCanvasCoords(e));
            return;
        }
        if (draggingTextBlock) {
            e.preventDefault();
            applyTextBlockMove(getCanvasCoords(e));
            return;
        }
        if (!draggingElement) {
            // Hover feedback. The three.js device drag owns the cursor
            // while it is active.
            if (window.__threeDeviceDragging) return;
            const coords = getCanvasCoords(e);
            let hover = false;
            let cursor = '';
            const handle = hitTestSelectionHandle(coords.x, coords.y);
            if (handle) {
                hover = true;
                cursor = getSelectionHandleCursor(handle, getSelectionRect()?.rotation || 0);
            } else {
                const dims = getCanvasDimensions();
                const popoutHit = hitTestPopouts(coords.x, coords.y);
                const hit = popoutHit ? null : hitTestElements(coords.x, coords.y);
                const blocks = getTextBlockRects(dims);
                const blockHit = !!blocks &&
                    ((blocks.headline && pointInFrame(coords, blocks.headline)) ||
                     (blocks.sub && pointInFrame(coords, blocks.sub)));
                const deviceRect = getDeviceRect(dims);
                const deviceHit = deviceRect && pointInFrame(coords, deviceRect);
                hover = !!(popoutHit || hit || blockHit || deviceHit);
                // Four-way arrow: anything draggable (device, text block,
                // element, popout) under the pointer. Inline cursor styles
                // are dead under the global `cursor: auto !important`
                // rule, so the wrapper class carries the cursor.
                if (hover) cursor = 'move';
            }
            previewCanvas.style.cursor = cursor;
            canvasWrapper.classList.toggle('cursor-move', hover && !handle);
            canvasWrapper.classList.toggle('element-hover', hover);
            return;
        }
        e.preventDefault();
        applyDragMove(getCanvasCoords(e));
    });

    window.addEventListener('mouseup', () => {
        if (resizingSelection) resizingSelection = null;
        if (rotatingSelection) rotatingSelection = null;
        clearDrag();
    });

    // Touch support
    previewCanvas.addEventListener('touchstart', (e) => {
        const coords = getCanvasCoords(e);
        const dims = getCanvasDimensions();

        const handle = hitTestSelectionHandle(coords.x, coords.y);
        if (handle) {
            e.preventDefault();
            startSelectionResize(handle, coords);
            return;
        }

        const popoutHit = hitTestPopouts(coords.x, coords.y);
        if (popoutHit) {
            e.preventDefault();
            clearObjectSelection();
            const dims2 = getCanvasDimensions();
            draggingElement = {
                id: popoutHit.id,
                startX: coords.x,
                startY: coords.y,
                origX: popoutHit.x,
                origY: popoutHit.y,
                dims: dims2,
                isPopout: true
            };
            selectedPopoutId = popoutHit.id;
            updatePopoutsList();
            updatePopoutProperties();
            updateElementsList();
            updateElementProperties();
            updateCanvas({ skipStateSave: true });
            return;
        }

        const hit = hitTestElements(coords.x, coords.y);
        if (hit) {
            e.preventDefault();
            clearObjectSelection();
            const dims2 = getCanvasDimensions();
            draggingElement = {
                id: hit.id,
                startX: coords.x,
                startY: coords.y,
                origX: hit.x,
                origY: hit.y,
                dims: dims2,
                isPopout: false
            };
            selectedElementId = hit.id;
            updateElementsList();
            updateElementProperties();
            updatePopoutsList();
            updatePopoutProperties();
            updateCanvas({ skipStateSave: true });
            return;
        }

        const blocks = getTextBlockRects(dims);
        if (blocks?.sub && pointInFrame(coords, blocks.sub)) {
            e.preventDefault();
            selectTextBlock('sub', coords, blocks);
            return;
        }
        if (blocks?.headline && pointInFrame(coords, blocks.headline)) {
            e.preventDefault();
            selectTextBlock('headline', coords, blocks);
            return;
        }

        // Device placements: selection only here — the move comes from the
        // three.js pointer handlers, which gate on the same hit test
        const hitPlacement = hitTestPlacementAt(coords.x, coords.y);
        if (hitPlacement) {
            selectCanvasPlacement(hitPlacement);
            return;
        }

        clearCanvasSelection();
    }, { passive: false });

    previewCanvas.addEventListener('touchmove', (e) => {
        const coords = getCanvasCoords(e);
        if (rotatingSelection) {
            e.preventDefault();
            applySelectionRotation(coords, false);
            return;
        }
        if (resizingSelection) {
            e.preventDefault();
            applyHandleResize(coords);
            return;
        }
        if (draggingTextBlock) {
            e.preventDefault();
            applyTextBlockMove(coords);
            return;
        }
        if (!draggingElement) return;
        e.preventDefault();
        applyDragMove(coords);
    }, { passive: false });

    previewCanvas.addEventListener('touchend', () => {
        resizingSelection = null;
        rotatingSelection = null;
        clearDrag();
    });

    // Selection handles live in the fixed SVG overlay above the canvas, so
    // handle clicks never reach the canvas listeners. Delegate them into
    // the same resize/move state machines; the drags keep running through
    // the window-level mousemove and the overlay's touchmove below.
    const selectionOverlay = document.getElementById('canvas-selection-overlay');
    if (selectionOverlay) {
        const startFromOverlay = (e) => {
            const handleEl = e.target.closest?.('[data-selection-handle]');
            if (!handleEl) return;
            e.preventDefault();
            e.stopPropagation();
            startSelectionResize(handleEl.getAttribute('data-selection-handle'), getCanvasCoords(e));
        };
        selectionOverlay.addEventListener('mousedown', startFromOverlay);
        selectionOverlay.addEventListener('touchstart', startFromOverlay, { passive: false });
        selectionOverlay.addEventListener('touchmove', (e) => {
            if (!rotatingSelection && !resizingSelection && !draggingTextBlock) return;
            e.preventDefault();
            const coords = getCanvasCoords(e);
            if (rotatingSelection) applySelectionRotation(coords, false);
            else if (resizingSelection) applyHandleResize(coords);
            else applyTextBlockMove(coords);
        }, { passive: false });
        selectionOverlay.addEventListener('touchend', () => {
            resizingSelection = null;
            rotatingSelection = null;
            clearDrag();
        });
    }

    // Drag-start for selection handles, at WINDOW level: SVG
    // hit-testing for overlay handles can be unreliable across WebKit
    // versions, so this works purely from geometry — whether the press
    // lands on the overlay, the canvas, or just outside the canvas near a
    // handle. Keep this outside the `selectionOverlay` guard so the
    // overlay still works if it is parsed after this script. (The
    // overlay/canvas listeners above stay as fallbacks; the
    // resizingSelection guard prevents double starts.)
    window.addEventListener('mousedown', (e) => {
        // Note: no __threeDeviceDragging recovery here — a real press ON
        // A HANDLE cannot coexist with a running 3D drag (the three.js
        // pointerdown excludes handles), and the drag flag is cleared
        // reliably by the pointer capture + window release fallbacks.
        if (rotatingSelection || resizingSelection || draggingTextBlock) return;
        if (e.target.closest?.('#placement-type-menu, #placement-picker, .placement-toolbar')) return;
        const coords = getCanvasCoords(e);
        const handle = hitTestSelectionHandle(coords.x, coords.y);
        if (!handle) return;
        e.preventDefault();
        startSelectionResize(handle, coords);
    });
    window.addEventListener('touchstart', (e) => {
        if (rotatingSelection || resizingSelection || draggingTextBlock || window.__threeDeviceDragging) return;
        if (e.touches?.length !== 1) return;
        const coords = getCanvasCoords(e);
        const handle = hitTestSelectionHandle(coords.x, coords.y);
        if (!handle) return;
        e.preventDefault();
        startSelectionResize(handle, coords);
    }, { passive: false });
}

// Draw snap guide lines over the canvas while a dragged object sits on the
// horizontal/vertical center. Covers element drags, popout drags and the
// three.js device drag (the latter calls in after its own updateCanvas).
function setSnapGuideVisibility(showX, showY) {
    if (!showX && !showY) hideSnapGuides();
}

function hideSnapGuides() {
    const overlay = document.getElementById('canvas-selection-overlay');
    if (!overlay) return;
    const g = overlay.querySelector('.active-guides');
    if (g) g.remove();
}

// Alignment guide targets: canvas edge margins (0 / 16pt), width
// fractions, and the center lines.
function computeDeviceGuides(rect, dims) {
    const tol = 5; // canvas pt
    const w = dims.width, h = dims.height;
    const left = rect.x, right = rect.x + rect.w;
    const top = rect.y, bottom = rect.y + rect.h;
    const cx = left + rect.w / 2;
    const cy = top + rect.h / 2;
    const guides = [];
    // Device center ↔ canvas center (center-to-center alignment, same
    // ±1.5% band as the snap)
    const centerTol = Math.max(5, w * 0.015);
    const centerTolH = Math.max(5, h * 0.015);
    if (Math.abs(cx - w / 2) <= centerTol) guides.push({ axis: 'v', pos: w / 2, label: '宽度中心线' });
    if (Math.abs(cy - h / 2) <= centerTolH) guides.push({ axis: 'h', pos: h / 2, label: '高度中心线' });
    const vTargets = [
        [0, '左边界'], [16, '16pt'],
        [w / 3, '1/3 宽度'], [w * 0.4, '40% 宽度'], [w / 2, '宽度中心线'],
        [w * 0.6, '60% 宽度'], [w * 2 / 3, '2/3 宽度'],
        [w - 16, '16pt'], [w, '右边界'],
    ];
    for (const [pos, label] of vTargets) {
        if (Math.abs(left - pos) <= tol || Math.abs(right - pos) <= tol) {
            guides.push({ axis: 'v', pos, label });
        }
    }
    const hTargets = [
        [0, '上边界'], [16, '16pt'], [h / 2, '高度中心线'],
        [h - 16, '16pt'], [h, '下边界'],
    ];
    for (const [pos, label] of hTargets) {
        if (Math.abs(top - pos) <= tol || Math.abs(bottom - pos) <= tol) {
            guides.push({ axis: 'h', pos, label });
        }
    }
    return guides;
}

const GUIDE_COLOR = '#ff2d78'; // hot pink — clearly distinct from the blue selection frame
const SVG_NS = 'http://www.w3.org/2000/svg';

function renderGuideList(overlay, dims, guides) {
    const old = overlay.querySelector('.active-guides');
    if (old) old.remove();
    if (!guides.length) return;
    const scale = selectionScreenScale(dims);
    const sw = Math.max(1, 1 / scale);
    const fs = 9 / scale;
    const pad = 6 / scale;
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'active-guides');
    for (const gd of guides) {
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('stroke', GUIDE_COLOR);
        line.setAttribute('stroke-width', sw);
        const labels = [];
        if (gd.axis === 'v') {
            line.setAttribute('x1', gd.pos); line.setAttribute('y1', 0);
            line.setAttribute('x2', gd.pos); line.setAttribute('y2', dims.height);
            // Labels OUTSIDE the canvas: above the top edge, below the bottom
            labels.push([gd.pos, -pad, 'middle', 'alphabetic']);
            labels.push([gd.pos, dims.height + fs * 1.1, 'middle', 'alphabetic']);
        } else {
            line.setAttribute('x1', 0); line.setAttribute('y1', gd.pos);
            line.setAttribute('x2', dims.width); line.setAttribute('y2', gd.pos);
            // Labels OUTSIDE the canvas: left of the left edge, right of the right
            labels.push([-pad, gd.pos, 'end', 'middle']);
            labels.push([dims.width + pad, gd.pos, 'start', 'middle']);
        }
        g.appendChild(line);
        for (const [tx, ty, anchor, baseline] of labels) {
            const t = document.createElementNS(SVG_NS, 'text');
            t.setAttribute('x', tx); t.setAttribute('y', ty);
            t.setAttribute('fill', GUIDE_COLOR);
            t.setAttribute('fill-opacity', '0.6');
            t.setAttribute('font-size', fs);
            t.setAttribute('text-anchor', anchor);
            t.setAttribute('dominant-baseline', baseline);
            t.textContent = gd.label;
            g.appendChild(t);
        }
    }
    overlay.appendChild(g);
}

function drawSnapGuides() {
    const dims = getCanvasDimensions();
    const overlay = document.getElementById('canvas-selection-overlay');
    if (!overlay || overlay.style.display === 'none') return;

    let guides = [];
    if (draggingElement) {
        const el = draggingElement.isPopout ? getSelectedPopout() : getSelectedElement();
        if (!el) return;
        const rect = draggingElement.isPopout
            ? getPopoutRect(el, dims)
            : getElementRect(el, dims);
        if (rect) guides = computeDeviceGuides(rect, dims);
    } else if (draggingTextBlock) {
        // Text-block drags use the same alignment guide targets as mockups.
        const r = draggingTextBlock;
        const blocks = getTextBlockRects(dims);
        const rect = blocks ? blocks[r.kind === 'headline' ? 'headline' : 'sub'] : null;
        if (rect) guides = computeDeviceGuides(rect, dims);
    } else if (selectedDevice && window.__threeDeviceDragging) {
        guides = computeDeviceGuides(getDeviceRect(dims), dims);
    } else {
        hideSnapGuides();
        return;
    }
    if (!guides.length) { hideSnapGuides(); return; }
    renderGuideList(overlay, dims, guides);
}

// ===== Canvas selection (device / text blocks / elements / popouts) ====
// Selection frame + resize handles drawn on the preview canvas only —
// exports and side previews render through their own pipeline, so the
// overlay never leaks into saved images.

function getFrameCenter(rect) {
    if (!rect) return { x: 0, y: 0 };
    return {
        x: Number.isFinite(rect.cx) ? rect.cx : rect.x + rect.w / 2,
        y: Number.isFinite(rect.cy) ? rect.cy : rect.y + rect.h / 2
    };
}

function rotateScreenVector(x, y, degrees) {
    const rad = degrees * Math.PI / 180;
    return [
        x * Math.cos(rad) - y * Math.sin(rad),
        x * Math.sin(rad) + y * Math.cos(rad)
    ];
}

// Transform a local point (relative to the frame centre) into canvas px.
function getFramePoint(rect, lx, ly) {
    const c = getFrameCenter(rect);
    const [rx, ry] = rotateScreenVector(lx, ly, rect.rotation || 0);
    return [c.x + rx, c.y + ry];
}

function getFrameLocalPoint(p, center, rotation) {
    const [x, y] = rotateScreenVector(p.x - center.x, p.y - center.y, -(rotation || 0));
    return { x, y };
}

function getRotatedPoint(center, rotation, lx, ly) {
    const [x, y] = rotateScreenVector(lx, ly, rotation || 0);
    return { x: center.x + x, y: center.y + y };
}

function normalizeRotationAngle(degrees) {
    let v = ((degrees % 360) + 360) % 360;
    if (v > 180) v -= 360;
    return Math.round(v * 10) / 10;
}

function pointInFrame(p, rect) {
    if (!rect || !(rect.w > 0) || !(rect.h > 0)) return false;
    const c = getFrameCenter(rect);
    const [rx, ry] = rotateScreenVector(p.x - c.x, p.y - c.y, -(rect.rotation || 0));
    return Math.abs(rx) <= rect.w / 2 && Math.abs(ry) <= rect.h / 2;
}

// Screen px per canvas unit at the current view (CSS scaling x canvas
// zoom). Overlay chrome is sized in SCREEN px via this, so zooming the
// view scales the canvas content only — the selection UI stays at a
// constant size and is repositioned for the new view instead.
function selectionScreenScale(dims) {
    const d = dims || getCanvasDimensions();
    return (canvas.getBoundingClientRect().width / d.width) || 1;
}

function getSelectionHandleSize(dims) {
    return Math.max(6 / selectionScreenScale(dims), 9 / selectionScreenScale(dims));
}

function getSelectionRotationOffset(dims) {
    return Math.max(26 / selectionScreenScale(dims), getSelectionHandleSize(dims) * 3);
}

// Bounding box of an element in canvas px. Text height is the measured
// wrap height (same math as drawElementsToContext), not the old crude
// fontSize*1.5 estimate.
function getElementRect(el, dims) {
    const cx = dims.width * (el.x / 100);
    const cy = dims.height * (el.y / 100);
    const w = dims.width * (el.width / 100);
    let h;
    if (el.type === 'emoji' || el.type === 'icon') {
        h = w; // square bounding box
    } else if (el.type === 'graphic' && el.image) {
        h = w * (el.image.height / el.image.width);
    } else {
        h = measureElementTextHeight(el, w);
    }
    return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, rotation: el.rotation || 0 };
}

function measureElementTextHeight(el, wrapW) {
    ctx.save();
    const fontStyle = el.italic ? 'italic' : 'normal';
    ctx.font = `${fontStyle} ${el.fontWeight} ${el.fontSize}px ${el.font}`;
    const lines = wrapText(ctx, getElementText(el), wrapW);
    ctx.restore();
    const lineHeight = el.fontSize * 1.05;
    return (lines.length - 1) * lineHeight + el.fontSize;
}

// Display rect of a popout (mirrors hitTestPopouts' geometry)
function getPopoutRect(p, dims) {
    const screenshot = getCurrentScreenshot();
    const img = screenshot ? getScreenshotImage(screenshot) : null;
    if (!img) return null;
    const cx = dims.width * (p.x / 100);
    const cy = dims.height * (p.y / 100);
    const displayW = dims.width * (p.width / 100);
    const sw = (p.cropWidth / 100) * img.width;
    const sh = (p.cropHeight / 100) * img.height;
    const displayH = displayW * (sh / sw);
    return { x: cx - displayW / 2, y: cy - displayH / 2, w: displayW, h: displayH, cx, cy, rotation: p.rotation || 0 };
}

// Device rect in canvas px. 2D mirrors drawScreenshotToContext's
// placement formula using the placement's capture aspect (deviceClass
// aspect while the placement has no capture); 3D asks the renderer for
// the projected shell rectangle (which follows Rotation X/Y/Z). A
// screen-space 2D rotation is attached on both paths. Null when nothing
// device-shaped is on the canvas (2D without a capture, model not ready).
// Which render pipeline a placement uses: 'model3d' (three.js model),
// 'surface' (2D frame PNG), or 'plain' (flat capture / placeholder).
// Device classes WITHOUT a three.js model config (e.g. 'mac', whose GLB
// has no deviceConfigs entry yet) fall back to the 2D frame so the
// rendered device and the selection frame always describe the same box.
// Device classes that have a real three.js model in deviceConfigs. Other
// classes (e.g. 'mac', whose GLB has no model config yet) fall back to the
// 2D frame pipeline in BOTH the renderer and the selection rect, so the
// device shown and its frame always describe the same box.
const DEVICE_CLASSES_WITH_3D = new Set([
    'iphone-di-large', 'iphone-di-medium', 'iphone-fid-large', 'iphone-fid-medium',
    'iphone-duo', 'ipad-11', 'ipad-13', 'ipad-12.9', 'mac', 'macos-2560x1600'
]);

function placementModelHas3D(shot, placement, pss) {
    if (!DEVICE_CLASSES_WITH_3D.has(placement.deviceClass)) return false;
    const modelType = (typeof window.__placementModelType === 'function')
        ? window.__placementModelType(shot, placement, pss)
        : (pss.device3D || 'iphone');
    if (!(typeof window.__has3DModelConfig === 'function')
        || !window.__has3DModelConfig(modelType)) return false;
    // A cached model that FAILED to load would freeze the device: the 3D
    // render early-returns forever and no scale/move change is visible.
    // Fall back to the 2D frame pipeline in that case.
    if (typeof window.__modelFailedToLoad === 'function'
        && window.__modelFailedToLoad(modelType)) return false;
    return true;
}

// Full Screen = a fixed, borderless capture that fills the whole canvas.
// Whatever is stored in placement.screenshot, these settings always win.
function ascFullscreenSettings(pss) {
    const s = Object.assign({}, pss || {});
    s.scale = 100; s.x = 0; s.y = 0; s.rotation = 0; s.perspective = 0; s.cornerRadius = 0;
    s.use3D = false; s.orientation = 'portrait';
    s.shadow = Object.assign({}, s.shadow || {}, { enabled: false });
    s.frame = Object.assign({}, s.frame || {}, { enabled: false });
    return s;
}

// True when the stored settings are exactly what Full Screen locks in
// (left behind by imports that saved the locked values).
function ascLooksLikeFullscreenSettings(ss) {
    return !!ss && ss.scale === 100 && !ss.x && !ss.y && !ss.rotation && !ss.perspective && !ss.cornerRadius &&
        ss.shadow && ss.shadow.enabled === false && ss.frame && ss.frame.enabled === false;
}

// Leaving Full Screen (toggle off or switching to a device type): put back
// normal editable settings if the stored values were the locked full-screen ones.
function ascRestoreAfterFullscreen(placement) {
    if (!placement) return;
    placement.fullscreen = false;
    if (ascLooksLikeFullscreenSettings(placement.screenshot)) {
        placement.screenshot = JSON.parse(JSON.stringify(state.defaults.screenshot));
    }
}

function placementEffectiveShotSettings(placement) {
    const pss = placement.screenshot || {};
    if (placement.deviceClass === 'none' && placement.fullscreen) return ascFullscreenSettings(pss);
    return pss;
}

function placementRenderPipeline(shot, placement, pss) {
    if (placement.deviceClass === 'none' || placement.deviceClass === 'auto') return 'plain';
    const mode = placement.renderMode || 'model';
    if (mode === 'model' && pss.use3D !== false &&
        placementModelHas3D(shot, placement, pss) &&
        typeof renderThreeJSForScreenshot === 'function' && phoneModelLoaded) {
        return 'model3d';
    }
    if (DEVICE_ASSETS[placement.deviceClass]?.surface2d) return 'surface';
    return 'plain';
}

function getDeviceRect(dims, placement) {
    placement = placement || getActivePlacement();
    if (!placement) return null;
    const ss = placementEffectiveShotSettings(placement);
    const shot = getCurrentScreenshot();
    const pipeline = placementRenderPipeline(shot, placement, ss);
    if (pipeline === 'model3d') {
        if (!phoneModelLoaded || typeof window.__get3DDeviceRect !== 'function') return null;
        const r = window.__get3DDeviceRect(dims, ss, getCurrentScreenshot(), placement);
        if (!r) return null;
        // Screen-space 2D rotation is applied on top of the projected 3D
        // bounds; the renderer rotates the rendered layer around the same
        // centre.
        r.rotation = ss.rotation || 0;
        if (!Number.isFinite(r.cx)) r.cx = r.x + r.w / 2;
        if (!Number.isFinite(r.cy)) r.cy = r.y + r.h / 2;
        return r;
    }
    // Surface rect: the 2D frame PNG's own aspect (screenOpening-based
    // when the manifest is loaded), the capture is stretched into its
    // screen aperture. Covers surface mode AND model mode for classes
    // without a three.js model.
    if (pipeline === 'surface') {
        // Same asset selection as the renderer — the Duo swaps its frame
        // (open/closed) by capture aspect, and the selection rect must
        // describe exactly the frame that was drawn.
        const asset = placementSurfaceFrameAsset(shot, placement);
        const meta = asset && deviceFrameMetaFor(asset.surface2d);
        const aspect = (meta?.image?.width && meta?.image?.height)
            ? meta.image.width / meta.image.height
            : (asset ? 0.6873 : null);
        if (!aspect) return null;
        const scale = Math.min(2, Math.max(0.05, (ss.scale || 80) / 100));
        // The frame is drawn in its NATURAL orientation, rotated ±90 only
        // when the requested orientation differs from the frame's natural
        // one — mirror drawPlacementSurface exactly.
        const frameNatural = aspect > 1 ? 'landscape' : 'portrait';
        const requested = ss.orientation ||
            (dims.width > dims.height ? 'landscape' : 'portrait');
        const needRotate = frameNatural !== requested;
        let w, h;
        if (!needRotate) {
            w = dims.width * scale;
            h = w / aspect;
            if (h > dims.height * scale) {
                h = dims.height * scale;
                w = h * aspect;
            }
        } else {
            // Rotated footprint — mirror drawPlacementSurface: the natural
            // (portrait) frame is rotated ±90°, so its natural height
            // becomes the footprint width, then the whole footprint is
            // fitted into the canvas. (The old dims.height-based math made
            // the selection rect much smaller than the drawn iPad frame.)
            let ph = dims.width * scale;   // natural-height side (becomes screen width)
            let pw = ph * aspect;           // natural-width side (becomes screen height)
            if (pw > dims.height * scale) {
                pw = dims.height * scale;
                ph = pw / aspect;
            }
            w = ph;
            h = pw;
        }
        const moveX = (dims.width + w) / 2;
        const moveY = (dims.height + h) / 2;
        const x = (dims.width - w) / 2 + ((ss.x || 0) / 100) * moveX;
        const y = (dims.height - h) / 2 + ((ss.y || 0) / 100) * moveY;
        return { x, y, w, h, cx: x + w / 2, cy: y + h / 2, rotation: ss.rotation || 0 };
    }

    const cap = getPlacementCaptureImage(getCurrentScreenshot(), placement);
    let aspect = null;
    if (cap?.width && cap?.height) {
        aspect = cap.height / cap.width;
    } else {
        // 'auto' placements before a capture lands: DI-like placeholder
        const dd = deviceDimensions[placement.deviceClass] || deviceDimensions['iphone-di-large'];
        if (dd) aspect = dd.height / dd.width;
    }
    if (!aspect) return null;
    const scale = (ss.scale || 70) / 100;
    let w = dims.width * scale;
    let h = w * aspect;
    if (h > dims.height * scale) {
        h = dims.height * scale;
        w = h / aspect;
    }
    const moveX = (dims.width + w) / 2;
    const moveY = (dims.height + h) / 2;
    const x = (dims.width - w) / 2 + ((ss.x || 0) / 100) * moveX;
    const y = (dims.height - h) / 2 + ((ss.y || 0) / 100) * moveY;
    return {
        x, y, w, h,
        cx: x + w / 2, cy: y + h / 2,
        rotation: ss.rotation || 0
    };
}

// The capture slot image for a placement: current language first, then the
// project's language order, then any assigned slot (mirrors
// getScreenshotImage's fallback chain but per placement)
function getPlacementCaptureImage(shot, placement, lang) {
    if (!shot || !placement) return null;
    lang = lang || state.currentLanguage;
    const slots = placement.captures || {};
    const order = [lang, ...state.projectLanguages.filter(l => l !== lang), ...Object.keys(slots)];
    for (const l of order) {
        const cap = getCaptureById(slots[l]);
        if (cap) {
            // The pool's lazy image may still be decoding right after a
            // load — prefer the fully-loaded mirror image for the draw
            if ((!cap.image || !cap.image.complete) && shot.localizedImages) {
                const li = Object.values(shot.localizedImages)
                    .find(li => li?.src === cap.src && li.image?.complete);
                if (li) return { ...cap, image: li.image };
            }
            return cap;
        }
    }
    return null;
}

// Dashed stand-in for a placement that has no capture assigned yet
function drawPlacementPlaceholder(context, dims, placement) {
    const rect = getDeviceRect(dims, placement);
    if (!rect) return;
    const scale = dims.width / 400;
    const center = getFrameCenter(rect);
    context.save();
    context.strokeStyle = 'rgba(128, 128, 128, 0.55)';
    context.lineWidth = Math.max(1, 1.5 * scale);
    context.setLineDash([10 * scale, 6 * scale]);
    if (rect.rotation) {
        context.translate(center.x, center.y);
        context.rotate(rect.rotation * Math.PI / 180);
        context.translate(-center.x, -center.y);
    }
    context.beginPath();
    context.roundRect(rect.x, rect.y, rect.w, rect.h, 24 * (rect.w / 400));
    context.stroke();
    context.restore();
}

// Rects of the screenshot-level headline / subheadline blocks, mirroring
// drawText's layout math exactly (wrap, lineHeight, top/bottom baselines).
// Also returns the layout position/offsetY the body drag writes back to.
// A block with explicit headlineX/Y / subheadlineX/Y (0-100 percent,
// block-centre anchored) is fully independent; blocks without them keep
// the legacy shared anchor (offsetY/position) so old projects render
// unchanged until they are dragged.
let _textBlockRectsMemoKey = null;
let _textBlockRectsMemo = null;
function computeTextBlockRects(text, dims) {
    const headlineEnabled = text.headlineEnabled !== false;
    const subheadlineEnabled = text.subheadlineEnabled || false;
    const headlineLang = text.currentHeadlineLang || 'en-US';
    const subheadlineLang = text.currentSubheadlineLang || 'en-US';
    const layoutLang = getTextLayoutLanguage(text);
    const headlineLayout = getEffectiveLayout(text, headlineLang);
    const subheadlineLayout = getEffectiveLayout(text, subheadlineLang);
    const layoutSettings = getEffectiveLayout(text, layoutLang);

    const headline = headlineEnabled && text.headlines ? (text.headlines[headlineLang] || '') : '';
    const subheadline = subheadlineEnabled && text.subheadlines ? (text.subheadlines[subheadlineLang] || '') : '';
    if (!headline && !subheadline) return null;

    // Hover hit-testing calls getTextBlockRects for every mousemove. Measuring
    // and wrapping both blocks each time creates enough temporary objects to
    // trigger periodic GC pauses in WKWebView. Cache on the complete layout
    // input signature (no TTL): any text/layout/dims edit produces a new key.
    // The returned rects are read-only to callers.
    const memoKey = [
        dims.width, dims.height,
        headlineEnabled ? 1 : 0, subheadlineEnabled ? 1 : 0,
        headlineLang, subheadlineLang, layoutLang, headline, subheadline,
        headlineLayout.headlineSize, subheadlineLayout.subheadlineSize,
        text.headlineItalic ? 1 : 0, text.headlineWeight, text.headlineFont,
        text.subheadlineItalic ? 1 : 0, text.subheadlineWeight, text.subheadlineFont || text.headlineFont,
        layoutSettings.position, layoutSettings.offsetY, layoutSettings.lineHeight,
        layoutSettings.headlineRotation || 0, layoutSettings.subheadlineRotation || 0,
        layoutSettings.headlineX, layoutSettings.headlineY,
        layoutSettings.subheadlineX, layoutSettings.subheadlineY
    ].join('\u0001');
    if (_textBlockRectsMemo && memoKey === _textBlockRectsMemoKey) return _textBlockRectsMemo;

    const padding = dims.width * 0.08;
    const textY = layoutSettings.position === 'top'
        ? dims.height * (layoutSettings.offsetY / 100)
        : dims.height * (1 - layoutSettings.offsetY / 100);

    const result = { position: layoutSettings.position, offsetY: layoutSettings.offsetY, headline: null, sub: null };
    let currentY = textY;

    const hasHeadlineXY = typeof layoutSettings.headlineX === 'number' &&
        typeof layoutSettings.headlineY === 'number';
    const hasSubXY = typeof layoutSettings.subheadlineX === 'number' &&
        typeof layoutSettings.subheadlineY === 'number';

    // Rotation belongs to the active layout language; keep the same value
    // on both blocks so the selection/hit geometry and drawing agree.
    const headlineRotation = layoutSettings.headlineRotation || 0;
    const subheadlineRotation = layoutSettings.subheadlineRotation || 0;

    if (headline) {
        ctx.save();
        const fontStyle = text.headlineItalic ? 'italic' : 'normal';
        ctx.font = `${fontStyle} ${text.headlineWeight} ${headlineLayout.headlineSize}px ${text.headlineFont}`;
        const lines = wrapText(ctx, headline, dims.width - padding * 2);
        ctx.restore();
        const lineHeight = headlineLayout.headlineSize * (layoutSettings.lineHeight / 100);
        const blockW = dims.width - padding * 2;
        const blockH = (lines.length - 1) * lineHeight + headlineLayout.headlineSize;
        if (hasHeadlineXY) {
            // Independent block: centre the measured box on its own x/y
            result.headline = {
                x: dims.width * layoutSettings.headlineX / 100 - blockW / 2,
                y: dims.height * layoutSettings.headlineY / 100 - blockH / 2,
                w: blockW, h: blockH, rotation: headlineRotation
            };
        } else if (layoutSettings.position === 'top') {
            // baseline 'top': first line's top edge sits at textY
            result.headline = { x: padding, y: textY, w: blockW, h: blockH, rotation: headlineRotation };
        } else {
            // baseline 'bottom': last line's bottom edge sits at textY
            result.headline = { x: padding, y: textY - blockH, w: blockW, h: blockH, rotation: headlineRotation };
        }
        result.headline.cx = result.headline.x + result.headline.w / 2;
        result.headline.cy = result.headline.y + result.headline.h / 2;
        // Where a legacy-stacked subheadline starts: the headline's drawn
        // bottom edge plus the inter-line "extra" gap. Equals the old
        // per-position formulas (textY + lines*lineHeight for top,
        // textY + lineHeight - fontSize for bottom) and also follows an
        // explicitly positioned headline.
        currentY = result.headline.y + blockH + (lineHeight - headlineLayout.headlineSize);
    }

    if (subheadline) {
        const subLineHeight = subheadlineLayout.subheadlineSize * 1.4;
        ctx.save();
        const subFontStyle = text.subheadlineItalic ? 'italic' : 'normal';
        const subWeight = text.subheadlineWeight || '400';
        ctx.font = `${subFontStyle} ${subWeight} ${subheadlineLayout.subheadlineSize}px ${text.subheadlineFont || text.headlineFont}`;
        const lines = wrapText(ctx, subheadline, dims.width - padding * 2);
        ctx.restore();
        const subW = dims.width - padding * 2;
        const blockH = (lines.length - 1) * subLineHeight + subheadlineLayout.subheadlineSize;
        if (hasSubXY) {
            // Independent block: centre the measured box on its own x/y
            result.sub = {
                x: dims.width * layoutSettings.subheadlineX / 100 - subW / 2,
                y: dims.height * layoutSettings.subheadlineY / 100 - blockH / 2,
                w: subW, h: blockH, rotation: subheadlineRotation
            };
        } else {
            // Subheadline always draws downward from currentY (top baseline)
            result.sub = { x: padding, y: currentY, w: subW, h: blockH, rotation: subheadlineRotation };
        }
        result.sub.cx = result.sub.x + result.sub.w / 2;
        result.sub.cy = result.sub.y + result.sub.h / 2;
    }

    _textBlockRectsMemoKey = memoKey;
    _textBlockRectsMemo = result;
    return result;
}

function getTextBlockRects(dims) {
    return computeTextBlockRects(getTextSettings(), dims);
}

// Sync the four per-block position sliders from the current block rects.
// Works for legacy blocks too — they show their computed fallback centre,
// and editing a slider materializes the explicit x/y for that block.
function syncTextBlockPositionInputs() {
    const dims = getCanvasDimensions();
    const blocks = getTextBlockRects(dims);
    const setPair = (prefix, rect) => {
        const cx = rect ? (rect.cx / dims.width) * 100 : 50;
        const cy = rect ? (rect.cy / dims.height) * 100 : 50;
        const ix = document.getElementById(prefix + '-pos-x');
        const iy = document.getElementById(prefix + '-pos-y');
        const vx = document.getElementById(prefix + '-pos-x-value');
        const vy = document.getElementById(prefix + '-pos-y-value');
        if (ix) ix.value = cx;
        if (iy) iy.value = cy;
        if (vx) vx.textContent = formatValue(cx) + '%';
        if (vy) vy.textContent = formatValue(cy) + '%';
    };
    setPair('headline', blocks?.headline);
    setPair('subheadline', blocks?.sub);
}

// Rect of whatever is currently selected (null when nothing/nothing visible)
function getSelectionRect() {
    const dims = getCanvasDimensions();
    if (selectedDevice) return getDeviceRect(dims);
    if (selectedTextBlock) {
        const blocks = getTextBlockRects(dims);
        return blocks ? blocks[selectedTextBlock] : null;
    }
    const el = getSelectedElement();
    if (el) return getElementRect(el, dims);
    const p = getSelectedPopout();
    if (p) return getPopoutRect(p, dims);
    return null;
}

// Device and text blocks are aspect-locked or fixed-width, so they only
// get corner resize handles; text elements additionally get side handles
// that change the wrap width (re-flow without changing the font size).
// Every selectable object also gets the rotate handle above its top edge.
function isFullscreenFramelessSelection() {
    if (!selectedDevice) return false;
    const placement = getActivePlacement();
    return !!(placement && placement.deviceClass === 'none' && placement.fullscreen);
}

function getSelectionHandles() {
    if (selectedElementId) {
        const el = getSelectedElement();
        if (el && el.type === 'text') return ['nw', 'ne', 'sw', 'se', 'w', 'e', 'rotate'];
    }
    // Surface render mode AND model mode without a three.js model (e.g.
    // Mac): the visible device is the flat 2D frame, so the frame rotates
    // on the canvas — rotate handle above it. Model placements rotate via
    // rotation3D — no rotate handle on their frame.
    if (selectedPopoutId) return ['nw', 'ne', 'sw', 'se', 'rotate'];
    const placement = getActivePlacement();
    // Frameless + Full Screen: no control points — only the blue frame.
    if (isFullscreenFramelessSelection()) return [];
    if (selectedDevice && placementRenderPipeline(getCurrentScreenshot(), placement, placement.screenshot) !== 'model3d') {
        return ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w', 'rotate'];
    }
    return ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'];
}

function getSelectionHandlePositions(rect, dims) {
    const halfW = rect.w / 2;
    const halfH = rect.h / 2;
    const pts = {
        nw: getFramePoint(rect, -halfW, -halfH),
        ne: getFramePoint(rect, halfW, -halfH),
        sw: getFramePoint(rect, -halfW, halfH),
        se: getFramePoint(rect, halfW, halfH),
        w: getFramePoint(rect, -halfW, 0),
        e: getFramePoint(rect, halfW, 0),
        n: getFramePoint(rect, 0, -halfH),
        s: getFramePoint(rect, 0, halfH),
        rotate: getFramePoint(rect, 0, -halfH - getSelectionRotationOffset(dims))
    };
    return pts;
}

function getSelectionBounds(rect, dims) {
    const pts = Object.values(getSelectionHandlePositions(rect, dims));
    const xs = pts.map(p => p[0]);
    const ys = pts.map(p => p[1]);
    const pad = getSelectionHandleSize(dims) * 1.6;
    return {
        x: Math.min(...xs) - pad,
        y: Math.min(...ys) - pad,
        w: Math.max(...xs) - Math.min(...xs) + pad * 2,
        h: Math.max(...ys) - Math.min(...ys) + pad * 2
    };
}

// Keep resize cursors pointing the same way as the rotated frame's local
// axes. CSS only exposes the four cardinal resize cursors, so snap each
// diagonal/side to the nearest of those at 45-degree steps.
function getSelectionHandleCursor(handle, rotation = 0) {
    if (handle === 'rotate') return 'grab';
    const r = ((rotation % 180) + 180) % 180;
    const verticalish = r > 45 && r < 135;
    if (handle === 'w' || handle === 'e') {
        return verticalish ? 'ns-resize' : 'ew-resize';
    }
    if (handle === 'n' || handle === 's') {
        return verticalish ? 'ew-resize' : 'ns-resize';
    }
    const nwseHandle = handle === 'nw' || handle === 'se';
    return (nwseHandle !== verticalish) ? 'nwse-resize' : 'nesw-resize';
}

// Handle hit test in canvas px; radius tracks the preview scale like the
// snap guides do (dims.width / 400 == preview width)
function hitTestSelectionHandle(canvasX, canvasY) {
    if (!selectedDevice && !selectedTextBlock && !selectedElementId && !selectedPopoutId) return null;
    const dims = getCanvasDimensions();
    const rect = getSelectionRect();
    if (!rect || rect.w <= 0 || rect.h <= 0) return null;
    const radius = 14 / selectionScreenScale(dims);
    const pts = getSelectionHandlePositions(rect, dims);
    let best = null;
    let bestDist = Infinity;
    for (const [id, [px, py]] of Object.entries(pts)) {
        if (!getSelectionHandles().includes(id)) continue;
        const d = Math.hypot(canvasX - px, canvasY - py);
        if (d <= radius && d < bestDist) {
            best = id;
            bestDist = d;
        }
    }
    return best;
}

// The selection SVG is a direct child of <body>, outside .canvas-area: the
// gallery/account-mode rule that hides the canvas and its children does not
// reach it. Hiding the canvas otherwise leaves this fixed overlay showing
// its last (canvas-coordinate) viewBox — WebKit still paints that, leaving
// the dashed selection frame over the Gallery. Hide it with the canvas view;
// updateCanvas() redraws it when the canvas comes back.
function hideCanvasSelectionOverlay() {
    const overlay = document.getElementById('canvas-selection-overlay');
    if (!overlay) return;
    overlay.style.display = 'none';
    overlay.innerHTML = '';
}

// Selection frame + handles render into a fixed-position SVG above the
// canvas (#canvas-selection-overlay) instead of onto the canvas itself:
// canvas content is clipped at the canvas bounds, so a device or element
// dragged past the edge would lose its frame and its outside handles.
// The SVG tracks the canvas rect (view zoom included) with a rAF loop for
// as long as it is visible. Exports render through their own pipeline and
// never see any of this.
function drawSelectionOverlay() {
    const overlay = document.getElementById('canvas-selection-overlay');
    if (!overlay) return;
    // Gallery/Account replace the canvas with a page of their own (the
    // canvas is display:none) — this SVG lives outside .canvas-area, so it
    // is hidden here instead of by the mode CSS.
    if (galleryActive || accountPageActive) {
        hideCanvasSelectionOverlay();
        return;
    }
    const dims = getCanvasDimensions();
    const rect = getSelectionRect();
    if (!rect || rect.w <= 0 || rect.h <= 0) {
        overlay.style.display = 'none';
        overlay.innerHTML = '';
        return;
    }

    const scale = selectionScreenScale(dims);
    const handleSize = getSelectionHandleSize(dims);
    const fullscreenFrameless = isFullscreenFramelessSelection();
    const frame = fullscreenFrameless
        ? { x: 0, y: 0, w: dims.width, h: dims.height, rotation: 0 }
        : rect;
    // A fullscreen frameless mockup fills the canvas itself: hug its edge,
    // match the canvas silhouette's corner radius, and use a heavier stroke
    // so the selected state stays readable without resize handles.
    let frameRadius = 0;
    let strokeW = Math.max(1, 1.5 / scale);
    if (fullscreenFrameless) {
        strokeW = Math.max(1, 3 / scale);
        const layoutWidth = parseFloat(canvas.style.width) ||
            (canvas.getBoundingClientRect().width / (canvasZoom || 1));
        const baseScale = (layoutWidth / dims.width) || scale;
        const cs = getComputedStyle(canvasWrapper);
        const cssRadii = ['borderTopLeftRadius', 'borderTopRightRadius',
            'borderBottomRightRadius', 'borderBottomLeftRadius']
            .map(k => parseFloat(cs[k]) || 0);
        frameRadius = Math.max(12, ...cssRadii) / baseScale;
    }
    const pts = getSelectionHandlePositions(rect, dims);
    const handleIds = getSelectionHandles();
    const sizeKey = handleSize.toFixed(2);
    const center = getFrameCenter(rect);
    const rotation = rect.rotation || 0;

    // Reuse the existing nodes when the handle set is unchanged: rebuilding
    // via innerHTML mid-drag would destroy the element a touch drag is
    // holding and cut its touchmove delivery
    let existing = overlay.querySelectorAll('.selection-handle');
    let frameEl = overlay.querySelector('.selection-frame');
    let rotateLineEl = overlay.querySelector('.selection-rotate-line');
    // The stub line above the top edge only exists when there is a rotate
    // handle to connect to (3D models have no rotate handle)
    const hasRotateHandle = handleIds.includes('rotate');
    const structureMatches = !!frameEl && (!!rotateLineEl === hasRotateHandle) &&
        overlay.dataset.handleSize === sizeKey &&
        existing.length === handleIds.length &&
        [...existing].every((el, i) => el.getAttribute('data-selection-handle') === handleIds[i]);

    if (!structureMatches) {
        overlay.dataset.handleSize = sizeKey;
        let svg = `<rect class="selection-frame" x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}"
            rx="${frameRadius}" ry="${frameRadius}"
            fill="none" stroke="rgba(10, 132, 255, 0.9)" stroke-width="${strokeW}"
            stroke-dasharray="${6 / scale} ${4 / scale}" pointer-events="none"/>`;
        if (hasRotateHandle) {
            svg += `<line class="selection-rotate-line" stroke="rgba(10, 132, 255, 0.65)"
                stroke-width="${Math.max(1, strokeW * 0.5)}" pointer-events="none"/>`;
        }
        for (const id of handleIds) {
            if (id === 'rotate') {
                const iconScale = (handleSize * 0.62) / 24;
                svg += `<g class="selection-handle selection-rotate-handle" data-selection-handle="rotate" transform="translate(${pts.rotate[0]} ${pts.rotate[1]})">
                    <circle r="${handleSize * 0.62}" fill="#ffffff" stroke="rgba(10, 132, 255, 0.9)" stroke-width="${strokeW}"/>
                    <g transform="translate(${-12 * iconScale} ${-12 * iconScale}) scale(${iconScale})"
                       fill="none" stroke="rgba(10, 132, 255, 0.95)" stroke-width="2.4"
                       stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/>
                        <path d="M21 3v5h-5"/>
                    </g>
                </g>`;
            } else {
                const [hx, hy] = pts[id];
                svg += `<rect class="selection-handle" data-selection-handle="${id}"
                    x="${hx - handleSize / 2}" y="${hy - handleSize / 2}"
                    width="${handleSize}" height="${handleSize}"
                    fill="#ffffff" stroke="rgba(10, 132, 255, 0.9)" stroke-width="${strokeW}"/>`;
            }
        }
        overlay.innerHTML = svg;
        existing = overlay.querySelectorAll('.selection-handle');
        frameEl = overlay.querySelector('.selection-frame');
        rotateLineEl = overlay.querySelector('.selection-rotate-line');
    }

    // Update frame geometry + rotation (+ stroke stays constant in
    // screen px as the view scales)
    frameEl.setAttribute('x', frame.x);
    frameEl.setAttribute('y', frame.y);
    frameEl.setAttribute('width', frame.w);
    frameEl.setAttribute('height', frame.h);
    frameEl.setAttribute('rx', frameRadius);
    frameEl.setAttribute('ry', frameRadius);
    frameEl.setAttribute('stroke-width', strokeW);
    frameEl.setAttribute('stroke-dasharray', fullscreenFrameless
        ? 'none'
        : `${6 * scale} ${4 * scale}`);
    if (rotation) {
        frameEl.setAttribute('transform', `rotate(${rotation} ${center.x} ${center.y})`);
    } else {
        frameEl.removeAttribute('transform');
    }

    // Connector from the top edge midpoint to the rotation knob
    if (rotateLineEl) {
        const topMid = getFramePoint(rect, 0, -rect.h / 2);
        rotateLineEl.setAttribute('x1', topMid[0]);
        rotateLineEl.setAttribute('y1', topMid[1]);
        rotateLineEl.setAttribute('x2', pts.rotate[0]);
        rotateLineEl.setAttribute('y2', pts.rotate[1]);
        rotateLineEl.setAttribute('stroke-width', Math.max(1, strokeW * 0.5));
    }

    handleIds.forEach((id, i) => {
        const el = existing[i];
        const [hx, hy] = pts[id];
        if (id === 'rotate') {
            el.setAttribute('transform', `translate(${hx} ${hy})`);
            el.querySelector('circle')?.setAttribute('stroke-width', strokeW);
        } else {
            el.setAttribute('x', hx - handleSize / 2);
            el.setAttribute('y', hy - handleSize / 2);
            el.setAttribute('width', handleSize);
            el.setAttribute('height', handleSize);
        }
        // The global `* { cursor: auto !important }` reset means the cursor
        // must be set as an important inline style on the actual handle.
        el.style.setProperty('cursor', getSelectionHandleCursor(id, rotation), 'important');
    });

    overlay.style.display = 'block'; // inline wins over the CSS display:none default
    positionSelectionOverlay();
    scheduleSelectionOverlaySync();
}

// Keep the SVG box glued to the canvas rect (screen px, view zoom and
// wrapper transforms included). The box must fully CONTAIN the selection
// rectangle: SVG content rendered outside the root box overflows visibly
// but no longer receives clicks, so the margins grow with the part of the
// selection that sits past the canvas edges.
function positionSelectionOverlay() {
    const overlay = document.getElementById('canvas-selection-overlay');
    if (!overlay || overlay.style.display === 'none') return;
    const dims = getCanvasDimensions();
    const rect = getSelectionRect();
    if (!rect || rect.w <= 0 || rect.h <= 0) {
        overlay.style.display = 'none';
        return;
    }
    const canvasRect = canvas.getBoundingClientRect();
    const screenScale = canvasRect.width / dims.width; // css px per canvas unit
    const handleMargin = Math.max(6, 9 * (dims.width / 400)) * 2;
    const bounds = getSelectionBounds(rect, dims);
    const marginX = Math.max(handleMargin,
        Math.max(0, -bounds.x), Math.max(0, bounds.x + bounds.w - dims.width));
    const marginY = Math.max(handleMargin,
        Math.max(0, -bounds.y), Math.max(0, bounds.y + bounds.h - dims.height));
    overlay.style.left = (canvasRect.left - marginX * screenScale) + 'px';
    overlay.style.top = (canvasRect.top - marginY * screenScale) + 'px';
    overlay.style.width = (canvasRect.width + 2 * marginX * screenScale) + 'px';
    overlay.style.height = (canvasRect.height + 2 * marginY * screenScale) + 'px';
    overlay.setAttribute('viewBox',
        `${-marginX} ${-marginY} ${dims.width + 2 * marginX} ${dims.height + 2 * marginY}`);
}

function scheduleSelectionOverlaySync() {
    if (_selectionOverlayRaf || _selectionOverlayDrawing) return;
    // Reconcile the SVG chrome once, on demand. (An earlier tick chain
    // re-armed a fresh closure after drawSelectionOverlay(), which reset
    // lastViewKey to '' — so its "view changed" check passed every frame
    // and the entire overlay + measured text geometry was rebuilt at 60fps.)
    _selectionOverlayRaf = requestAnimationFrame(() => {
        _selectionOverlayRaf = 0;
        const overlay = document.getElementById('canvas-selection-overlay');
        if (!overlay || overlay.style.display === 'none') return;
        _selectionOverlayDrawing = true;
        try {
            drawSelectionOverlay();
        } finally {
            _selectionOverlayDrawing = false;
        }
    });
}

// The overlay chrome is sized in screen pixels, so re-sync it when the
// view geometry changes. These events replace the old perpetual rAF poll.
window.addEventListener('scroll', () => scheduleSelectionOverlaySync(), true);
window.addEventListener('resize', () => scheduleSelectionOverlaySync());
if (typeof ResizeObserver === 'function') {
    const selectionOverlayViewObserver = new ResizeObserver(() => scheduleSelectionOverlaySync());
    selectionOverlayViewObserver.observe(canvas);
    const canvasArea = document.querySelector('.canvas-area');
    if (canvasArea) selectionOverlayViewObserver.observe(canvasArea);
}

// Selection state mutators shared by the mouse and touch handlers
function clearCanvasSelection() {
    if (!selectedDevice && !selectedTextBlock && !selectedElementId && !selectedPopoutId) return;
    selectedDevice = false;
    selectedPlacementId = null;
    selectedTextBlock = null;
    selectedElementId = null;
    selectedPopoutId = null;
    if (window.__centerSnapBand) {
        window.__centerSnapBand.x = false;
        window.__centerSnapBand.y = false;
    }
    updateElementsList();
    updateElementProperties();
    updatePopoutsList();
    updatePopoutProperties();
    // Focus falls back to the first placement — refresh the inspector
    syncUIWithState();
    updateCanvas({ skipStateSave: true });
    // Clicking the bare canvas ends object selection: bring the inspector
    // back to its Canvas (background) tab.
    const canvasTab = document.querySelector('.app-toolbar .tab[data-tab="background"]');
    if (canvasTab && !canvasTab.classList.contains('active')) canvasTab.click();
}

// Select (focus) a specific device placement: drives the inspector,
// drag/resize and the selection frame
function selectCanvasPlacement(placement) {
    if (!placement) return;
    const changed = selectedPlacementId !== placement.id ||
        !selectedDevice || selectedTextBlock || selectedElementId || selectedPopoutId;
    selectedDevice = true;
    selectedPlacementId = placement.id;
    selectedTextBlock = null;
    selectedElementId = null;
    selectedPopoutId = null;
    if (changed) {
        updateElementsList();
        updateElementProperties();
        updatePopoutsList();
        updatePopoutProperties();
        // The Device inspector now edits this placement — refresh sliders
        syncUIWithState();
        updateCanvas({ skipStateSave: true });
    }
    const mockupsTab = document.querySelector('.app-toolbar .tab[data-tab="screenshot"]');
    if (mockupsTab && !mockupsTab.classList.contains('active')) mockupsTab.click();
}

// Topmost-first placement hit test in canvas px (array order = paint
// order, so the LAST drawn placement wins)
function hitTestPlacementAt(canvasX, canvasY) {
    const shot = getCurrentScreenshot();
    const placements = shot?.devices || [];
    const dims = getCanvasDimensions();
    for (let i = placements.length - 1; i >= 0; i--) {
        const rect = getDeviceRect(dims, placements[i]);
        if (rect && pointInFrame({ x: canvasX, y: canvasY }, rect)) {
            return placements[i];
        }
    }
    return null;
}

// Client (window) coordinates → boolean, for the three.js pointer handler
window.__hitTestDevice = function (clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const dims = getCanvasDimensions();
    const cx = (clientX - rect.left) * dims.width / rect.width;
    const cy = (clientY - rect.top) * dims.height / rect.height;
    return !!hitTestPlacementAt(cx, cy);
};

// Client (window) coordinates → boolean, for the three.js pointer handler:
// true when the press lands on a screenshot-level text block (headline /
// subheadline). Those render above the device and are owned by app.js, so
// three.js must not turn the press into a canvas pan or a device drag.
window.__hitTestTextBlock = function (clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const dims = getCanvasDimensions();
    const cx = (clientX - rect.left) * dims.width / rect.width;
    const cy = (clientY - rect.top) * dims.height / rect.height;
    const blocks = getTextBlockRects(dims);
    if (!blocks) return false;
    const p = { x: cx, y: cy };
    return (blocks.headline && pointInFrame(p, blocks.headline)) ||
        (blocks.sub && pointInFrame(p, blocks.sub));
};

window.__hitTestSelectionHandle = function (clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const dims = getCanvasDimensions();
    const cx = (clientX - rect.left) * dims.width / rect.width;
    const cy = (clientY - rect.top) * dims.height / rect.height;
    return hitTestSelectionHandle(cx, cy);
};

// Snap the device center onto the canvas center (x/y = 0) when it is
// within 1.5% of the canvas size — the same proximity the element drag
// snaps with; called from the three.js drag handler before the slider
// sync, and mirrored by the guides in drawSnapGuides.
// Center guides + snap-on-release: while dragging, the device follows the
// mouse freely; entering the center band only SHOWS the guide lines (the
// band flags below). The actual snap happens once, on mouse-up — see
// three-renderer endCanvasDrag.
window.__centerSnapBand = { x: false, y: false };
window.__snapDeviceToCenter = function (ss) {
    const dims = getCanvasDimensions();
    const deviceRect = getDeviceRect(dims);
    if (!deviceRect) {
        window.__centerSnapBand.x = false;
        window.__centerSnapBand.y = false;
        return;
    }
    // ±1.5% of the canvas width — the center-to-center alignment band
    // (restored; ±5pt proved too tight for centering by hand)
    const tol = Math.max(5, dims.width * 0.015);
    window.__centerSnapBand.x =
        Math.abs(deviceRect.cx - dims.width / 2) <= tol;
    window.__centerSnapBand.y =
        Math.abs(deviceRect.cy - dims.height / 2) <= tol;
    window.__centerSnapBand.placementId =
        selectedPlacementId || (getActivePlacement()?.id ?? null);
};

// ===== Popouts Tab UI =====

function updatePopoutsList() {
    const listEl = document.getElementById('popouts-list');
    const emptyEl = document.getElementById('popouts-empty');
    const addBtn = document.getElementById('add-popout-btn');
    if (!listEl) return;

    const popouts = getPopouts();
    const screenshot = getCurrentScreenshot();
    const hasImage = screenshot && getScreenshotImage(screenshot);

    // Disable add button when no screenshot image
    if (addBtn) {
        addBtn.disabled = !hasImage;
        addBtn.style.opacity = hasImage ? '' : '0.4';
    }

    // Remove old items
    listEl.querySelectorAll('.popout-item').forEach(el => el.remove());

    if (popouts.length === 0) {
        if (emptyEl) emptyEl.style.display = '';
        return;
    }
    if (emptyEl) emptyEl.style.display = 'none';

    popouts.forEach((p, idx) => {
        const item = document.createElement('div');
        item.className = 'popout-item' + (p.id === selectedPopoutId ? ' selected' : '');
        item.dataset.popoutId = p.id;

        // Generate crop preview thumbnail
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = 28;
        thumbCanvas.height = 28;
        const thumbCtx = thumbCanvas.getContext('2d');
        const img = hasImage ? getScreenshotImage(screenshot) : null;
        if (img) {
            const sx = (p.cropX / 100) * img.width;
            const sy = (p.cropY / 100) * img.height;
            const sw = (p.cropWidth / 100) * img.width;
            const sh = (p.cropHeight / 100) * img.height;
            thumbCtx.drawImage(img, sx, sy, sw, sh, 0, 0, 28, 28);
        }

        item.innerHTML = `
            <div class="popout-item-thumb"></div>
            <div class="popout-item-info">
                <div class="popout-item-name">${t('Popout {n}', { n: idx + 1 })}</div>
                <div class="popout-item-crop">${Math.round(p.cropWidth)}% × ${Math.round(p.cropHeight)}%</div>
            </div>
            <div class="popout-item-actions">
                <button class="element-item-btn" data-action="move-up" title="${t('Move up')}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="18 15 12 9 6 15"/>
                    </svg>
                </button>
                <button class="element-item-btn" data-action="move-down" title="${t('Move down')}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 12 15 18 9"/>
                    </svg>
                </button>
                <button class="element-item-btn danger" data-action="delete" title="${t('Delete')}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M18 6L6 18M6 6l12 12"/>
                    </svg>
                </button>
            </div>
        `;

        // Insert thumbnail canvas
        const thumbHolder = item.querySelector('.popout-item-thumb');
        if (thumbHolder) thumbHolder.appendChild(thumbCanvas);

        item.addEventListener('click', (e) => {
            if (e.target.closest('.element-item-btn')) return;
            selectedPopoutId = p.id;
            updatePopoutsList();
            updatePopoutProperties();
        });

        item.querySelectorAll('.element-item-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.dataset.action;
                if (action === 'delete') deletePopout(p.id);
                else if (action === 'move-up') movePopout(p.id, 'up');
                else if (action === 'move-down') movePopout(p.id, 'down');
            });
        });

        listEl.appendChild(item);
    });
}

function updatePopoutProperties() {
    const propsEl = document.getElementById('popout-properties');
    if (!propsEl) return;

    const p = getSelectedPopout();
    if (!p) {
        propsEl.style.display = 'none';
        return;
    }
    propsEl.style.display = '';

    // Crop region
    document.getElementById('popout-crop-x').value = p.cropX;
    document.getElementById('popout-crop-x-value').textContent = formatValue(p.cropX) + '%';
    document.getElementById('popout-crop-y').value = p.cropY;
    document.getElementById('popout-crop-y-value').textContent = formatValue(p.cropY) + '%';
    document.getElementById('popout-crop-width').value = p.cropWidth;
    document.getElementById('popout-crop-width-value').textContent = formatValue(p.cropWidth) + '%';
    document.getElementById('popout-crop-height').value = p.cropHeight;
    document.getElementById('popout-crop-height-value').textContent = formatValue(p.cropHeight) + '%';

    // Display
    document.getElementById('popout-x').value = p.x;
    document.getElementById('popout-x-value').textContent = formatValue(p.x) + '%';
    document.getElementById('popout-y').value = p.y;
    document.getElementById('popout-y-value').textContent = formatValue(p.y) + '%';
    document.getElementById('popout-width').value = p.width;
    document.getElementById('popout-width-value').textContent = formatValue(p.width) + '%';
    document.getElementById('popout-rotation').value = p.rotation;
    document.getElementById('popout-rotation-value').textContent = formatValue(p.rotation) + '°';
    document.getElementById('popout-opacity').value = p.opacity;
    document.getElementById('popout-opacity-value').textContent = formatValue(p.opacity) + '%';
    document.getElementById('popout-corner-radius').value = p.cornerRadius;
    document.getElementById('popout-corner-radius-value').textContent = formatValue(p.cornerRadius) + 'px';

    // Shadow
    const shadow = p.shadow || { enabled: false, color: '#000000', blur: 30, opacity: 40, x: 0, y: 15 };
    document.getElementById('popout-shadow-toggle').classList.toggle('active', shadow.enabled);
    const shadowRow = document.getElementById('popout-shadow-toggle')?.closest('.toggle-row');
    if (shadowRow) shadowRow.classList.toggle('collapsed', !shadow.enabled);
    document.getElementById('popout-shadow-options').style.display = shadow.enabled ? '' : 'none';
    document.getElementById('popout-shadow-color').value = shadow.color;
    document.getElementById('popout-shadow-color-hex').value = shadow.color;
    document.getElementById('popout-shadow-blur').value = shadow.blur;
    document.getElementById('popout-shadow-blur-value').textContent = formatValue(shadow.blur) + 'px';
    document.getElementById('popout-shadow-opacity').value = shadow.opacity;
    document.getElementById('popout-shadow-opacity-value').textContent = formatValue(shadow.opacity) + '%';
    document.getElementById('popout-shadow-x').value = shadow.x;
    document.getElementById('popout-shadow-x-value').textContent = formatValue(shadow.x) + 'px';
    document.getElementById('popout-shadow-y').value = shadow.y;
    document.getElementById('popout-shadow-y-value').textContent = formatValue(shadow.y) + 'px';

    // Border
    const border = p.border || { enabled: false, color: '#ffffff', width: 3, opacity: 100 };
    document.getElementById('popout-border-toggle').classList.toggle('active', border.enabled);
    const borderRow = document.getElementById('popout-border-toggle')?.closest('.toggle-row');
    if (borderRow) borderRow.classList.toggle('collapsed', !border.enabled);
    document.getElementById('popout-border-options').style.display = border.enabled ? '' : 'none';
    document.getElementById('popout-border-color').value = border.color;
    document.getElementById('popout-border-color-hex').value = border.color;
    document.getElementById('popout-border-width').value = border.width;
    document.getElementById('popout-border-width-value').textContent = formatValue(border.width) + 'px';
    document.getElementById('popout-border-opacity').value = border.opacity;
    document.getElementById('popout-border-opacity-value').textContent = formatValue(border.opacity) + '%';

    // Update crop preview
    updateCropPreview();
}

// Compute image-fit layout within the crop preview canvas (letterboxed)
function getCropPreviewLayout(previewCanvas, img) {
    const w = previewCanvas.width;
    const h = previewCanvas.height;
    const imgAspect = img.width / img.height;
    const canvasAspect = w / h;
    let drawW, drawH, drawX, drawY;
    if (imgAspect > canvasAspect) {
        drawW = w;
        drawH = w / imgAspect;
        drawX = 0;
        drawY = (h - drawH) / 2;
    } else {
        drawH = h;
        drawW = h * imgAspect;
        drawX = (w - drawW) / 2;
        drawY = 0;
    }
    return { drawX, drawY, drawW, drawH };
}

function updateCropPreview() {
    const previewCanvas = document.getElementById('popout-crop-preview');
    if (!previewCanvas) return;
    const p = getSelectedPopout();
    const screenshot = getCurrentScreenshot();
    if (!p || !screenshot) return;
    const img = getScreenshotImage(screenshot);
    if (!img) return;

    // Resize canvas to match sidebar width while keeping image aspect
    const containerWidth = previewCanvas.parentElement?.clientWidth || 280;
    const imgAspect = img.width / img.height;
    const canvasW = containerWidth * 2; // 2x for retina
    const canvasH = Math.round(canvasW / imgAspect);
    previewCanvas.width = canvasW;
    previewCanvas.height = canvasH;
    previewCanvas.style.width = containerWidth + 'px';
    previewCanvas.style.height = Math.round(containerWidth / imgAspect) + 'px';

    const ctx2 = previewCanvas.getContext('2d');
    const layout = getCropPreviewLayout(previewCanvas, img);
    const { drawX, drawY, drawW, drawH } = layout;

    ctx2.clearRect(0, 0, canvasW, canvasH);

    // Draw full image
    ctx2.drawImage(img, drawX, drawY, drawW, drawH);

    // Dim overlay outside crop region
    const rx = drawX + (p.cropX / 100) * drawW;
    const ry = drawY + (p.cropY / 100) * drawH;
    const rw = (p.cropWidth / 100) * drawW;
    const rh = (p.cropHeight / 100) * drawH;

    ctx2.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx2.fillRect(0, 0, canvasW, canvasH);

    // Clear crop region to show undimmed image
    ctx2.save();
    ctx2.beginPath();
    ctx2.rect(rx, ry, rw, rh);
    ctx2.clip();
    ctx2.clearRect(rx, ry, rw, rh);
    ctx2.drawImage(img, drawX, drawY, drawW, drawH);
    ctx2.restore();

    // Crop border
    ctx2.strokeStyle = 'rgba(10, 132, 255, 0.9)';
    ctx2.lineWidth = 2;
    ctx2.strokeRect(rx, ry, rw, rh);

    // Corner handles (vector editor style)
    const handleSize = 8;
    const handles = [
        { x: rx, y: ry },                     // top-left
        { x: rx + rw, y: ry },                // top-right
        { x: rx, y: ry + rh },                // bottom-left
        { x: rx + rw, y: ry + rh },           // bottom-right
    ];
    // Edge midpoint handles
    const midHandles = [
        { x: rx + rw / 2, y: ry },            // top-center
        { x: rx + rw / 2, y: ry + rh },       // bottom-center
        { x: rx, y: ry + rh / 2 },            // left-center
        { x: rx + rw, y: ry + rh / 2 },       // right-center
    ];

    ctx2.fillStyle = '#ffffff';
    ctx2.strokeStyle = 'rgba(10, 132, 255, 1)';
    ctx2.lineWidth = 1.5;
    [...handles, ...midHandles].forEach(h => {
        ctx2.fillRect(h.x - handleSize / 2, h.y - handleSize / 2, handleSize, handleSize);
        ctx2.strokeRect(h.x - handleSize / 2, h.y - handleSize / 2, handleSize, handleSize);
    });
}

// ===== Interactive crop preview drag =====
let cropDragState = null;

function setupCropPreviewDrag() {
    const previewCanvas = document.getElementById('popout-crop-preview');
    if (!previewCanvas) return;

    function getCropCanvasCoords(e) {
        const rect = previewCanvas.getBoundingClientRect();
        const __dims = getCanvasDimensions();
        const scaleX = __dims.width / rect.width;
        const scaleY = __dims.height / rect.height;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return {
            x: (clientX - rect.left) * scaleX,
            y: (clientY - rect.top) * scaleY
        };
    }

    function hitTestCropHandle(coords) {
        const p = getSelectedPopout();
        const screenshot = getCurrentScreenshot();
        if (!p || !screenshot) return null;
        const img = getScreenshotImage(screenshot);
        if (!img) return null;

        const layout = getCropPreviewLayout(previewCanvas, img);
        const { drawX, drawY, drawW, drawH } = layout;
        const rx = drawX + (p.cropX / 100) * drawW;
        const ry = drawY + (p.cropY / 100) * drawH;
        const rw = (p.cropWidth / 100) * drawW;
        const rh = (p.cropHeight / 100) * drawH;

        const hitR = 12; // hit radius
        const tests = [
            { x: rx, y: ry, handle: 'top-left' },
            { x: rx + rw, y: ry, handle: 'top-right' },
            { x: rx, y: ry + rh, handle: 'bottom-left' },
            { x: rx + rw, y: ry + rh, handle: 'bottom-right' },
            { x: rx + rw / 2, y: ry, handle: 'top' },
            { x: rx + rw / 2, y: ry + rh, handle: 'bottom' },
            { x: rx, y: ry + rh / 2, handle: 'left' },
            { x: rx + rw, y: ry + rh / 2, handle: 'right' },
        ];
        for (const t of tests) {
            if (Math.abs(coords.x - t.x) < hitR && Math.abs(coords.y - t.y) < hitR) {
                return t.handle;
            }
        }
        // Check if inside the crop region (move)
        if (coords.x >= rx && coords.x <= rx + rw && coords.y >= ry && coords.y <= ry + rh) {
            return 'move';
        }
        return null;
    }

    function startCropDrag(e) {
        const coords = getCropCanvasCoords(e);
        const handle = hitTestCropHandle(coords);
        if (!handle) return;

        e.preventDefault();
        const p = getSelectedPopout();
        if (!p) return;
        cropDragState = {
            handle,
            startX: coords.x,
            startY: coords.y,
            origCropX: p.cropX,
            origCropY: p.cropY,
            origCropW: p.cropWidth,
            origCropH: p.cropHeight
        };
    }

    function moveCropDrag(e) {
        if (!cropDragState) {
            // Update cursor based on hover
            const coords = getCropCanvasCoords(e);
            const handle = hitTestCropHandle(coords);
            const cursorMap = {
                'top-left': 'nwse-resize', 'bottom-right': 'nwse-resize',
                'top-right': 'nesw-resize', 'bottom-left': 'nesw-resize',
                'top': 'ns-resize', 'bottom': 'ns-resize',
                'left': 'ew-resize', 'right': 'ew-resize',
                'move': 'move'
            };
            previewCanvas.style.cursor = cursorMap[handle] || 'default';
            return;
        }
        e.preventDefault();
        const coords = getCropCanvasCoords(e);
        const p = getSelectedPopout();
        const screenshot = getCurrentScreenshot();
        if (!p || !screenshot) return;
        const img = getScreenshotImage(screenshot);
        if (!img) return;

        const layout = getCropPreviewLayout(previewCanvas, img);
        const { drawW, drawH } = layout;

        // Convert pixel delta to percentage
        const dxPct = ((coords.x - cropDragState.startX) / drawW) * 100;
        const dyPct = ((coords.y - cropDragState.startY) / drawH) * 100;
        const h = cropDragState.handle;
        const orig = cropDragState;

        let newX = orig.origCropX, newY = orig.origCropY;
        let newW = orig.origCropW, newH = orig.origCropH;

        if (h === 'move') {
            newX = Math.max(0, Math.min(100 - newW, orig.origCropX + dxPct));
            newY = Math.max(0, Math.min(100 - newH, orig.origCropY + dyPct));
        } else {
            if (h.includes('left')) { newX = orig.origCropX + dxPct; newW = orig.origCropW - dxPct; }
            if (h.includes('right') || h === 'right') { newW = orig.origCropW + dxPct; }
            if (h.includes('top')) { newY = orig.origCropY + dyPct; newH = orig.origCropH - dyPct; }
            if (h.includes('bottom') || h === 'bottom') { newH = orig.origCropH + dyPct; }

            // Enforce minimums
            if (newW < 5) { if (h.includes('left')) newX = orig.origCropX + orig.origCropW - 5; newW = 5; }
            if (newH < 5) { if (h.includes('top')) newY = orig.origCropY + orig.origCropH - 5; newH = 5; }

            // Clamp to canvas bounds
            newX = Math.max(0, newX);
            newY = Math.max(0, newY);
            if (newX + newW > 100) newW = 100 - newX;
            if (newY + newH > 100) newH = 100 - newY;
        }

        p.cropX = newX;
        p.cropY = newY;
        p.cropWidth = newW;
        p.cropHeight = newH;
        updateCropPreview();
        updatePopoutProperties();
        updateCanvas();
    }

    function endCropDrag() {
        cropDragState = null;
    }

    previewCanvas.addEventListener('mousedown', startCropDrag);
    window.addEventListener('mousemove', moveCropDrag);
    window.addEventListener('mouseup', endCropDrag);
    previewCanvas.addEventListener('touchstart', startCropDrag, { passive: false });
    previewCanvas.addEventListener('touchmove', (e) => { if (cropDragState) moveCropDrag(e); }, { passive: false });
    previewCanvas.addEventListener('touchend', endCropDrag);
}

function setupPopoutEventListeners() {
    // Add Popout button
    const addBtn = document.getElementById('add-popout-btn');
    if (addBtn) {
        addBtn.addEventListener('click', () => addPopout());
    }

    // Crop sliders
    const bindPopoutSlider = (id, key, suffix) => {
        const input = document.getElementById(id);
        const valueEl = document.getElementById(id + '-value');
        if (!input) return;
        input.addEventListener('input', () => {
            const val = parseFloat(input.value);
            if (valueEl) valueEl.textContent = formatValue(val) + suffix;
            if (selectedPopoutId) setPopoutProperty(selectedPopoutId, key, val);
            if (key.startsWith('crop')) updateCropPreview();
        });
    };

    bindPopoutSlider('popout-crop-x', 'cropX', '%');
    bindPopoutSlider('popout-crop-y', 'cropY', '%');
    bindPopoutSlider('popout-crop-width', 'cropWidth', '%');
    bindPopoutSlider('popout-crop-height', 'cropHeight', '%');
    bindPopoutSlider('popout-x', 'x', '%');
    bindPopoutSlider('popout-y', 'y', '%');
    bindPopoutSlider('popout-width', 'width', '%');
    bindPopoutSlider('popout-rotation', 'rotation', '°');
    bindPopoutSlider('popout-opacity', 'opacity', '%');
    bindPopoutSlider('popout-corner-radius', 'cornerRadius', 'px');

    // Shadow toggle
    const shadowToggle = document.getElementById('popout-shadow-toggle');
    if (shadowToggle) {
        shadowToggle.addEventListener('click', () => {
            const p = getSelectedPopout();
            if (!p) return;
            p.shadow.enabled = !p.shadow.enabled;
            updatePopoutProperties();
            updateCanvas();
        });
    }

    // Shadow properties
    const bindPopoutShadow = (inputId, prop, suffix) => {
        const input = document.getElementById(inputId);
        const valEl = document.getElementById(inputId + '-value');
        if (!input) return;
        input.addEventListener('input', () => {
            const p = getSelectedPopout();
            if (!p) return;
            p.shadow[prop] = parseFloat(input.value);
            if (valEl) valEl.textContent = formatValue(parseFloat(input.value)) + suffix;
        });
        input.addEventListener('change', () => updateCanvas());
    };
    bindPopoutShadow('popout-shadow-blur', 'blur', 'px');
    bindPopoutShadow('popout-shadow-opacity', 'opacity', '%');
    bindPopoutShadow('popout-shadow-x', 'x', 'px');
    bindPopoutShadow('popout-shadow-y', 'y', 'px');

    // Shadow color
    const shadowColor = document.getElementById('popout-shadow-color');
    const shadowColorHex = document.getElementById('popout-shadow-color-hex');
    if (shadowColor) {
        shadowColor.addEventListener('input', () => {
            const p = getSelectedPopout();
            if (p) { p.shadow.color = shadowColor.value; if (shadowColorHex) shadowColorHex.value = shadowColor.value; updateCanvas(); }
        });
    }
    if (shadowColorHex) {
        shadowColorHex.addEventListener('change', () => {
            if (/^#[0-9a-fA-F]{6}$/.test(shadowColorHex.value)) {
                const p = getSelectedPopout();
                if (p) { p.shadow.color = shadowColorHex.value; if (shadowColor) shadowColor.value = shadowColorHex.value; updateCanvas(); }
            }
        });
    }

    // Border toggle
    const borderToggle = document.getElementById('popout-border-toggle');
    if (borderToggle) {
        borderToggle.addEventListener('click', () => {
            const p = getSelectedPopout();
            if (!p) return;
            p.border.enabled = !p.border.enabled;
            updatePopoutProperties();
            updateCanvas();
        });
    }

    // Border properties
    const bindPopoutBorder = (inputId, prop, suffix) => {
        const input = document.getElementById(inputId);
        const valEl = document.getElementById(inputId + '-value');
        if (!input) return;
        input.addEventListener('input', () => {
            const p = getSelectedPopout();
            if (!p) return;
            p.border[prop] = parseFloat(input.value);
            if (valEl) valEl.textContent = formatValue(parseFloat(input.value)) + suffix;
            updateCanvas();
        });
    };
    bindPopoutBorder('popout-border-width', 'width', 'px');
    bindPopoutBorder('popout-border-opacity', 'opacity', '%');

    // Border color
    const borderColor = document.getElementById('popout-border-color');
    const borderColorHex = document.getElementById('popout-border-color-hex');
    if (borderColor) {
        borderColor.addEventListener('input', () => {
            const p = getSelectedPopout();
            if (p) { p.border.color = borderColor.value; if (borderColorHex) borderColorHex.value = borderColor.value; updateCanvas(); }
        });
    }
    if (borderColorHex) {
        borderColorHex.addEventListener('change', () => {
            if (/^#[0-9a-fA-F]{6}$/.test(borderColorHex.value)) {
                const p = getSelectedPopout();
                if (p) { p.border.color = borderColorHex.value; if (borderColor) borderColor.value = borderColorHex.value; updateCanvas(); }
            }
        });
    }

    // Interactive crop preview drag handles
    setupCropPreviewDrag();
}

function setupEventListeners() {
    // Collapsible toggle rows
    document.querySelectorAll('.toggle-row.collapsible').forEach(row => {
        row.addEventListener('click', (e) => {
            // Don't collapse when clicking the toggle switch itself
            if (e.target.closest('.toggle')) return;

            const targetId = row.dataset.target;
            const target = document.getElementById(targetId);
            if (target) {
                row.classList.toggle('collapsed');
                target.style.display = row.classList.contains('collapsed') ? 'none' : 'block';
            }
        });
    });

    // File upload
    fileInput.addEventListener('change', (e) => handleFiles(e.target.files));

    // Add Screenshot button (and the empty-group centred CTA)
    const addBlank = () => addBlankScreenshotToDeviceGroup(state.outputDevice);
    document.getElementById('empty-create-btn')?.addEventListener('click', addBlank);

    // External file drags must never reach WKWebView's default handling
    // (it replaces the whole window with the dropped image). The drop zones
    // below cancel their own dragover/drop; this backs them up everywhere
    // else so a stray drop is simply ignored. Text/selection drags (no
    // 'Files' type) stay untouched.
    window.addEventListener('dragover', (e) => {
        if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
        if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });

    // Make the entire sidebar content area a drop zone
    const sidebarContent = screenshotList.closest('.sidebar-content');
    sidebarContent.addEventListener('dragover', (e) => {
        // Only handle file drops, not internal screenshot reordering
        if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            sidebarContent.classList.add('drop-active');
        }
    });
    sidebarContent.addEventListener('dragleave', (e) => {
        // Only remove class if leaving the area entirely
        if (!sidebarContent.contains(e.relatedTarget)) {
            sidebarContent.classList.remove('drop-active');
        }
    });
    sidebarContent.addEventListener('drop', (e) => {
        if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            sidebarContent.classList.remove('drop-active');
            handleFiles(e.dataTransfer.files);
        }
    });

    // Set as Default button (commented out)
    // document.getElementById('set-as-default-btn').addEventListener('click', () => {
    //     if (state.screenshots.length === 0) return;
    //     setCurrentScreenshotAsDefault();
    //     // Show brief confirmation
    //     const btn = document.getElementById('set-as-default-btn');
    //     const originalText = btn.textContent;
    //     btn.textContent = 'Saved!';
    //     btn.style.borderColor = 'var(--accent)';
    //     btn.style.color = 'var(--accent)';
    //     setTimeout(() => {
    //         btn.textContent = originalText;
    //         btn.style.borderColor = '';
    //         btn.style.color = '';
    //     }, 1500);
    // });

    document.getElementById('new-project-btn').addEventListener('click', () => {
        if (window.__TAURI__) {
            window.__TAURI__.core.invoke('open_new_project_window');
            return;
        }
        document.getElementById('project-modal-title').textContent = t('New Project');
        document.getElementById('project-name-input').value = '';
        document.getElementById('project-modal-confirm').textContent = t('Create');
        document.getElementById('project-modal').dataset.mode = 'new';

        const duplicateGroup = document.getElementById('duplicate-from-group');
        const duplicateSelect = document.getElementById('duplicate-from-select');
        if (projects.length > 0) {
            duplicateGroup.style.display = 'block';
            duplicateSelect.innerHTML = '<option value="">' + t('None (empty project)') + '</option>';
            projects.forEach(p => {
                const option = document.createElement('option');
                option.value = p.id;
                option.setAttribute('data-no-i18n', ''); // project names are user data
                option.textContent = p.name + (p.screenshotCount ? ` (${t('{n} screenshots', { n: p.screenshotCount })})` : '');
                duplicateSelect.appendChild(option);
            });
        } else {
            duplicateGroup.style.display = 'none';
        }

        document.getElementById('project-modal').classList.add('visible');
        document.getElementById('project-name-input').focus();
    });

    document.getElementById('duplicate-from-select').addEventListener('change', (e) => {
        const selectedId = e.target.value;
        if (selectedId) {
            const selectedProject = projects.find(p => p.id === selectedId);
            if (selectedProject) {
                document.getElementById('project-name-input').value = selectedProject.name + t(' (Copy)');
            }
        } else {
            document.getElementById('project-name-input').value = '';
        }
    });


    // Project modal buttons
    document.getElementById('project-modal-cancel').addEventListener('click', () => {
        document.getElementById('project-modal').classList.remove('visible');
    });

    document.getElementById('project-modal-confirm').addEventListener('click', async () => {
        const name = document.getElementById('project-name-input').value.trim();
        if (!name) {
            await showAppAlert(t('Please enter a project name'), 'info');
            return;
        }

        const mode = document.getElementById('project-modal').dataset.mode;
        if (mode === 'new') {
            const duplicateFromId = document.getElementById('duplicate-from-select').value;
            if (duplicateFromId) {
                await duplicateProject(duplicateFromId, name);
            } else {
                createProject(name);
            }
        } else if (mode === 'rename') {
            renameProject(name, _pendingProjectActionId || currentProjectId);
        }

        document.getElementById('project-modal').classList.remove('visible');
    });

    document.getElementById('project-name-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            document.getElementById('project-modal-confirm').click();
        }
    });

    // Export project backup
    // Apply style to all modal buttons
    document.getElementById('apply-style-cancel').addEventListener('click', () => {
        document.getElementById('apply-style-modal').classList.remove('visible');
    });

    document.getElementById('apply-style-confirm').addEventListener('click', () => {
        applyStyleToAll();
        document.getElementById('apply-style-modal').classList.remove('visible');
    });

    // Close modals on overlay click
    document.getElementById('project-modal').addEventListener('click', (e) => {
        if (e.target.id === 'project-modal') {
            document.getElementById('project-modal').classList.remove('visible');
        }
    });

    document.getElementById('apply-style-modal').addEventListener('click', (e) => {
        if (e.target.id === 'apply-style-modal') {
            document.getElementById('apply-style-modal').classList.remove('visible');
        }
    });

    // Language picker events
    document.getElementById('language-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const menu = document.getElementById('language-menu');
        menu.classList.toggle('visible');
        if (menu.classList.contains('visible')) {
            // Position menu below the button, right-aligned to the toolbar edge
            const rect = btn.getBoundingClientRect();
            menu.style.top = (rect.bottom + 4) + 'px';
            menu.style.left = Math.max(8, rect.right - menu.offsetWidth) + 'px';
            updateLanguageMenu();
        }
    });

    // Close language menu when clicking outside
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.language-picker')) {
            document.getElementById('language-menu').classList.remove('visible');
        }
    });

    // Preview strip popover: shows the popover-sized thumbnails produced by
    // refreshScreenshotThumbnails (shared cache) — opening is instant. Shots
    // without a cached thumb render on the spot, one per macrotask. Closes
    // on any click outside the popover and its toolbar button.
    const previewBtn = document.getElementById('preview-strip-btn');
    const previewPopover = document.getElementById('preview-popover');
    const previewStrip = document.getElementById('preview-popover-strip');
    let previewOpen = false;
    let previewRenderToken = 0;
    let previewScratch = null;

    function closePreviewPopover() {
        previewRenderToken += 1; // abort any in-flight fallback render
        if (!previewOpen) return;
        previewOpen = false;
        previewPopover.classList.remove('open');
        previewPopover.setAttribute('aria-hidden', 'true');
        previewBtn.setAttribute('aria-expanded', 'false');
    }

    function openPreviewPopover() {
        previewOpen = true;
        previewPopover.setAttribute('aria-hidden', 'false');
        previewBtn.setAttribute('aria-expanded', 'true');
        buildPreviewPopover();
        // Flush the new content's layout BEFORE adding the open class:
        // the closed transform is -100% of the panel height, and it must
        // resolve against the real (populated) height so the whole panel
        // slides in from above instead of only its last few pixels.
        void previewPopover.offsetHeight;
        previewPopover.classList.add('open');
        centerActivePreviewTile();
    }

    async function renderMissingPreviewThumb(miss) {
        if (miss.token !== previewRenderToken) return;
        if (!previewScratch ||
            previewScratch.width !== miss.dims.width || previewScratch.height !== miss.dims.height) {
            previewScratch = document.createElement('canvas');
            previewScratch.width = miss.dims.width;
            previewScratch.height = miss.dims.height;
        }
        try {
            renderScreenshotToCanvas(miss.index, previewScratch, previewScratch.getContext('2d'), miss.dims, 1);
            const stepped = downscaleCanvas(previewScratch, miss.tile.width, miss.tile.height);
            const tctx = miss.tile.getContext('2d');
            tctx.clearRect(0, 0, miss.tile.width, miss.tile.height);
            tctx.drawImage(stepped, 0, 0);
            _popoverThumbCache.set(miss.pkey, miss.tile);
        } catch (err) {
            console.warn('preview thumb failed for screenshot', miss.index, err);
        }
    }

    function buildPreviewPopover() {
        const dpr = Math.max(1, window.devicePixelRatio || 1);

        previewStrip.innerHTML = '';
        if (state.screenshots.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'preview-popover-empty';
            empty.textContent = t('No screenshots in this group yet');
            previewStrip.appendChild(empty);
            return;
        }

        const misses = [];
        state.screenshots.forEach((shot, i) => {
            // Each tile keeps ITS OWN orientation/aspect — never the
            // selected screenshot's dims (shots in one group can differ).
            const dims = shotThumbCanvasDimensions(shot);
            const { width: pw, height: ph } = popoverTileCssSize(dims);
            const duoRadii = state.outputDevice === 'iphone-duo'
                ? canvasCornerRadii('iphone-duo', dims, getDuoFoldedForShot(shot)) : null;

            const tile = document.createElement('div');
            tile.className = 'preview-tile' + (i === state.selectedIndex ? ' active' : '');
            if (duoRadii) {
                // Same silhouette as the canvas mask, scaled to tile CSS px.
                const f = pw / dims.width;
                tile.style.setProperty('--preview-tile-radius',
                    duoRadii.map(r => (r * f).toFixed(2) + 'px').join(' '));
            }
            tile.title = `${i + 1} · ${shot.name || `Screenshot ${i + 1}`}`;
            tile.dataset.index = i;
            const c = document.createElement('canvas');
            c.width = Math.round(pw * dpr);
            c.height = Math.round(ph * dpr);
            c.style.width = pw + 'px';
            c.style.height = ph + 'px';
            c.className = 'preview-tile-canvas';
            tile.appendChild(c);

            const pkey = 'pop|' + thumbCacheKey(shot);
            const cachedPv = _popoverThumbCache.get(pkey);
            if (cachedPv) {
                // Cache hit (produced with the sidebar thumbnails): instant.
                const cctx = c.getContext('2d');
                cctx.imageSmoothingEnabled = true;
                if ('imageSmoothingQuality' in cctx) cctx.imageSmoothingQuality = 'high';
                // Scale into THIS tile's box: the cached canvas may have
                // another pixel size (DPR changed since it was produced).
                cctx.drawImage(cachedPv, 0, 0, c.width, c.height);
            } else {
                // Brand-new shot: placeholder now, rendered progressively.
                misses.push({ tile: c, index: i, dims, pkey, token: previewRenderToken });
            }
            previewStrip.appendChild(tile);
        });

        if (misses.length) {
            (async () => {
                for (const miss of misses) {
                    if (miss.token !== previewRenderToken) return;
                    await renderMissingPreviewThumb(miss);
                    await new Promise(r => setTimeout(r, 0)); // keep the UI responsive
                }
            })();
        }

        // Tile click selects that screenshot (same path as the sidebar row).
        previewStrip.querySelectorAll('.preview-tile').forEach(tile => {
            tile.addEventListener('click', () => {
                const index = Number(tile.dataset.index);
                if (!Number.isInteger(index) || index < 0 || index >= state.screenshots.length) return;
                if (state.transferTarget !== null) return;
                state.selectedIndex = index;
                resetSelectionContext();
                updateScreenshotList(true);
                syncUIWithState();
                updateGradientStopsUI();
                const ss = getScreenshotSettings();
                if (ss.use3D && typeof updateScreenTexture === 'function') {
                    updateScreenTexture(getActivePlacement());
                }
                updateCanvas({ skipStateSave: true });
                previewStrip.querySelectorAll('.preview-tile').forEach((t, k) => {
                    t.classList.toggle('active', k === index);
                });
                centerActivePreviewTile();
            });
        });

        sizePreviewStripEdgePadding();
    }

    // Opening the preview window should put the CURRENT screenshot at the
    // horizontal centre of the strip. The edge padding above guarantees
    // every tile (even first/last) can reach the middle, so scroll by the
    // measured centre delta rather than assuming fixed tile widths.
    function centerActivePreviewTile() {
        const active = previewStrip.querySelector('.preview-tile.active');
        if (!active) return;
        const stripRect = previewStrip.getBoundingClientRect();
        const tileRect = active.getBoundingClientRect();
        const delta = (tileRect.left + tileRect.width / 2) -
            (stripRect.left + previewStrip.clientWidth / 2);
        if (Math.abs(delta) > 0.5) previewStrip.scrollLeft += delta;
    }

    // Center-mode edge padding: pad both ends so the first/last tile can
    // scroll all the way to the middle of the strip (their widths differ
    // between portrait and landscape, so compute per actual edge tile).
    function sizePreviewStripEdgePadding() {
        const tiles = previewStrip.querySelectorAll('.preview-tile');
        if (!tiles.length) {
            previewStrip.style.removeProperty('--preview-edge-left');
            previewStrip.style.removeProperty('--preview-edge-right');
            return;
        }
        const stripW = previewStrip.clientWidth;
        const firstW = tiles[0].getBoundingClientRect().width;
        const lastW = tiles[tiles.length - 1].getBoundingClientRect().width;
        // Round to whole CSS pixels: a .5px edge offset puts every tile on
        // a half-pixel boundary, where WebKit's rounded clip drops the
        // outer device-pixel row/column (same white seam as the odd tile
        // height above).
        previewStrip.style.setProperty('--preview-edge-left',
            Math.round(Math.max(0, (stripW - firstW) / 2)) + 'px');
        previewStrip.style.setProperty('--preview-edge-right',
            Math.round(Math.max(0, (stripW - lastW) / 2)) + 'px');
    }

    previewBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (previewOpen) {
            closePreviewPopover();
            return;
        }
        openPreviewPopover();
    });

    const previewCloseBtn = document.getElementById('preview-popover-close');
    if (previewCloseBtn) {
        previewCloseBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closePreviewPopover();
        });
    }

    // Gestures INSIDE the open popover belong to the thumbnail strip.
    // The canvas-area wheel/pointer pan handlers sit on an ancestor, so
    // without this the popup's wheel or drag would pan the canvas + dot
    // grid behind it instead of the preview row.
    previewPopover.addEventListener('wheel', (e) => {
        if (!previewOpen) return;
        e.preventDefault();
        e.stopPropagation();
        const unit = e.deltaMode === 1 ? 16 : 1; // line-mode deltas -> px
        // Trackpads report the horizontal swipe in deltaX; a mouse wheel
        // only reports deltaY. Take the dominant axis and feed it to the
        // horizontal strip.
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        previewStrip.scrollLeft += delta * unit;
    }, { passive: false });

    // Drag the row with the mouse (same idea as the canvas-pointer pan):
    // pointerdown on the popover, move scrolls the strip horizontally, and
    // a drag that moved never also selects a tile on pointerup/click.
    let previewDrag = null;
    let previewDragSwallowClick = false;
    previewPopover.addEventListener('pointerdown', (e) => {
        if (!previewOpen || e.button !== 0) return;
        if (e.target.closest('#preview-popover-close')) return;
        previewDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    });
    window.addEventListener('pointermove', (e) => {
        if (!previewDrag || e.pointerId !== previewDrag.id) return;
        if (!previewOpen) { previewDrag = null; return; }
        let dx = e.clientX - previewDrag.lastX;
        let dy = e.clientY - previewDrag.lastY;
        if (!previewDrag.moved) {
            if (Math.hypot(e.clientX - previewDrag.x, e.clientY - previewDrag.y) < 3) return;
            dx = e.clientX - previewDrag.x;
            dy = e.clientY - previewDrag.y;
            previewDrag.moved = true;
            previewPopover.classList.add('strip-dragging');
            document.body.classList.add('preview-strip-panning');
        }
        previewDrag.lastX = e.clientX;
        previewDrag.lastY = e.clientY;
        // The strip is one-dimensional: use whichever axis the drag is on.
        previewStrip.scrollLeft -= Math.abs(dx) >= Math.abs(dy) ? dx : dy;
    });
    const endPreviewDrag = (e) => {
        if (!previewDrag || e.pointerId !== previewDrag.id) return;
        const moved = previewDrag.moved;
        previewDrag = null;
        previewPopover.classList.remove('strip-dragging');
        document.body.classList.remove('preview-strip-panning');
        if (moved) {
            previewDragSwallowClick = true;
            setTimeout(() => { previewDragSwallowClick = false; }, 0);
        }
    };
    window.addEventListener('pointerup', endPreviewDrag);
    window.addEventListener('pointercancel', endPreviewDrag);
    previewPopover.addEventListener('click', (e) => {
        if (!previewDragSwallowClick) return;
        e.preventDefault();
        e.stopPropagation();
    }, true);

    document.addEventListener('click', (e) => {
        if (previewOpen && !e.target.closest('#preview-popover') && !e.target.closest('#preview-strip-btn')) {
            closePreviewPopover();
        }
    });
    // Close on pointerDOWN outside too: a click isn't dispatched when the
    // press turns into a drag (e.g. dragging screenshot cards to reorder in
    // the left sidebar), so the popover used to stay open for that gesture.
    // The toggle button is excluded so its own click handler can do the
    // open/close toggle (otherwise this would close and the click reopen).
    document.addEventListener('pointerdown', (e) => {
        if (!previewOpen) return;
        if (e.target.closest('#preview-popover') || e.target.closest('#preview-strip-btn')) return;
        closePreviewPopover();
    }, true);

    // Keep the center-mode padding in sync with the canvas-column width
    // (sidebar resize / window resize).
    if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => {
            if (previewOpen) {
                sizePreviewStripEdgePadding();
                centerActivePreviewTile();
            }
        }).observe(previewStrip);
    }

    // While the language menu is open, suspend the sidebar resize grips:
    // the popover overlaps the inspector divider, and hovering it must not
    // highlight the grip or start a drag. Observed so every open/close
    // path (button, outside click, item select, translate) stays in sync.
    {
        const langMenuEl = document.getElementById('language-menu');
        const syncLangMenuState = () => {
            document.body.classList.toggle('lang-menu-open', langMenuEl.classList.contains('visible'));
        };
        new MutationObserver(syncLangMenuState).observe(langMenuEl, {
            attributes: true,
            attributeFilter: ['class']
        });
    }

    // Edit Languages button
    document.getElementById('edit-languages-btn').addEventListener('click', () => {
        openLanguagesModal();
    });

    // Translate All button
    document.getElementById('translate-all-btn').addEventListener('click', () => {
        document.getElementById('language-menu').classList.remove('visible');
        translateAllText();
    });

    // Magical Titles button (in header)
    document.getElementById('magical-titles-btn').addEventListener('click', () => {
        dismissMagicalTitlesTooltip();
        showMagicalTitlesDialog();
    });

    // Magical Titles modal events
    document.getElementById('magical-titles-cancel').addEventListener('click', hideMagicalTitlesDialog);
    document.getElementById('magical-titles-confirm').addEventListener('click', generateMagicalTitles);
    document.getElementById('magical-titles-modal').addEventListener('click', (e) => {
        if (e.target.id === 'magical-titles-modal') hideMagicalTitlesDialog();
    });

    // Screenshot translations modal events
    document.getElementById('screenshot-translations-modal-close').addEventListener('click', closeScreenshotTranslationsModal);
    document.getElementById('screenshot-translations-modal-done').addEventListener('click', closeScreenshotTranslationsModal);
    document.getElementById('screenshot-translations-modal').addEventListener('click', (e) => {
        if (e.target.id === 'screenshot-translations-modal') closeScreenshotTranslationsModal();
    });
    document.getElementById('translation-file-input').addEventListener('change', handleTranslationFileSelect);

    // Export language modal events
    document.getElementById('export-current-only').addEventListener('click', () => {
        closeExportLanguageDialog('current');
    });
    document.getElementById('export-all-languages').addEventListener('click', () => {
        closeExportLanguageDialog('all');
    });
    document.getElementById('export-language-modal-cancel').addEventListener('click', () => {
        closeExportLanguageDialog(null);
    });
    document.getElementById('export-language-modal').addEventListener('click', (e) => {
        if (e.target.id === 'export-language-modal') closeExportLanguageDialog(null);
    });

    // Duplicate screenshot dialog
    initDuplicateDialogListeners();
    document.getElementById('duplicate-screenshot-modal').addEventListener('click', (e) => {
        if (e.target.id === 'duplicate-screenshot-modal') closeDuplicateDialog('ignore');
    });

    // Translate button events
    document.getElementById('translate-headline-btn').addEventListener('click', () => {
        openTranslateModal('headline');
    });

    document.getElementById('translate-subheadline-btn').addEventListener('click', () => {
        openTranslateModal('subheadline');
    });

    document.getElementById('translate-element-btn').addEventListener('click', () => {
        openTranslateModal('element');
    });

    document.getElementById('translate-source-lang').addEventListener('change', (e) => {
        updateTranslateSourcePreview();
    });

    document.getElementById('translate-modal-cancel').addEventListener('click', () => {
        document.getElementById('translate-modal').classList.remove('visible');
    });

    document.getElementById('translate-modal-apply').addEventListener('click', () => {
        applyTranslations();
        document.getElementById('translate-modal').classList.remove('visible');
    });

    document.getElementById('ai-translate-btn').addEventListener('click', () => {
        aiTranslateAll();
    });

    document.getElementById('translate-modal').addEventListener('click', (e) => {
        if (e.target.id === 'translate-modal') {
            document.getElementById('translate-modal').classList.remove('visible');
        }
    });

    // Settings lives in an independent window; sync the preferences it
    // writes to localStorage. storage events are not guaranteed across
    // separate WKWebViews, so also re-read when this window regains focus.
    function syncWindowPrefs() {
        const theme = localStorage.getItem('themePreference');
        if (theme) applyTheme(theme);
        applyStoredUiFontScale();
    }
    window.addEventListener('blur', () => {
        clearTimeout(_stateSaveTimer);
        saveState();
    });
    window.addEventListener('beforeunload', () => {
        clearTimeout(_stateSaveTimer);
        saveState();
    });

    window.addEventListener('storage', syncWindowPrefs);

    // The New Project window hands its request over via localStorage
    async function processPendingNewProject() {
        const raw = localStorage.getItem('pendingNewProject');
        if (!raw) return;
        localStorage.removeItem('pendingNewProject');
        try {
            const req = JSON.parse(raw);
            await createProjectFromFile(req.name, req.filePath, req.duplicateFrom, req.createdAt, req.projectIcon, req.ascBinding);
        } catch (e) {
            console.error('Pending new project failed:', e);
            await showAppAlert(t('Could not create the project: {msg}', { msg: e.message }), 'error');
        }
    }
    processPendingNewProject();

    // The languages window hands its result back the same way
    function processLanguagesWindowResult() {
        const raw = localStorage.getItem('__languagesWindowResult');
        if (!raw) return;
        localStorage.removeItem('__languagesWindowResult');
        applyLanguagesWindowResult(raw);
    }
    processLanguagesWindowResult();

    // The export window hands its size choice back the same way
    async function processExportRequest() {
        const raw = localStorage.getItem('__exportRequest');
        if (!raw) return;
        localStorage.removeItem('__exportRequest');
        try {
            const req = JSON.parse(raw);
            await exportAtSize(req);
        } catch (e) {
            console.error('Export request failed:', e);
            await showAppAlert(t('Save failed: {msg}', { msg: e.message }), 'error');
        }
    }
    processExportRequest();

    window.addEventListener('storage', (e) => {
        if (e.key === 'pendingNewProject' && e.newValue) processPendingNewProject();
        if (e.key === '__languagesWindowResult' && e.newValue) processLanguagesWindowResult();
        if (e.key === '__exportRequest' && e.newValue) processExportRequest();
    });

    let lastPolicyRefresh = 0;
    window.addEventListener('focus', () => {
        syncWindowPrefs();
        processPendingNewProject();
        processLanguagesWindowResult();
        processExportRequest();
        if (Date.now() - lastPolicyRefresh > 1000) {
            lastPolicyRefresh = Date.now();
            applyAiRegionUi();
        }
    });

    // ===== Center-canvas zoom (view aid, not exported) =================
    // Ctrl/⌘ + / -, Ctrl+wheel and the View ▸ Zoom menu items. Applied as
    // a CSS transform on the wrapper, so exports always stay full resolution.
    let canvasZoom = (() => {
        const v = parseFloat(localStorage.getItem('canvasZoom'));
        return Number.isFinite(v) ? Math.min(4, Math.max(0.25, v)) : 1;
    })();
    let canvasPanX = 0;
    let canvasPanY = 0;
    let _zoomSettleTimer = null;
    let _lastAppliedZoom = null;
    function applyCanvasZoom() {
        // Zoom/pan moves the canvas under the SVG selection chrome.
        if (typeof scheduleSelectionOverlaySync === 'function') scheduleSelectionOverlaySync();
        // The view transform goes on the whole preview strip, so the main
        // canvas AND the side previews zoom/pan together (the strip is the
        // shared positioning context for all five canvases)
        const strip = document.querySelector('.preview-strip');
        if (strip) {
            strip.style.transform = `translate(${canvasPanX}px, ${canvasPanY}px) scale(${canvasZoom})`;
            // The dot grid rides the same transform: the canvas stays
            // pinned to the grid while panning/zooming (transform-only,
            // so it never costs a repaint)
            const dots = document.getElementById('dot-grid');
            if (dots) {
                // Grid unit folding: the on-screen spacing (unit x zoom)
                // is kept inside [8, 32] px — crossing a threshold halves
                // / doubles the logical unit, which removes / inserts
                // intermediate dots. The dot SIZE never changes (absolute
                // px gradient stops), and the whole field rides the pan.
                let spacing = _gridUnit * canvasZoom;
                while (spacing >= 32) { _gridUnit /= 2; spacing /= 2; }
                while (spacing < 8) { _gridUnit *= 2; spacing *= 2; }
                dots.style.backgroundSize = `${spacing}px ${spacing}px`;
                dots.style.backgroundPosition = `${canvasPanX}px ${canvasPanY}px`;
            }
            // Only a ZOOM change needs the blurry fast path: panning keeps
            // the same display demand, so the existing raster stays sharp.
            const scaleChanged = _lastAppliedZoom !== null &&
                Math.abs(canvasZoom - _lastAppliedZoom) > 1e-6;
            _lastAppliedZoom = canvasZoom;
            if (!scaleChanged) {
                // A pure PAN also lands here (early return): the sidebar-resize
                // pin must follow the new position, otherwise the next sidebar
                // drag snaps the canvas back to the pre-pan spot.
                if (typeof window.__resetCanvasPin === 'function') window.__resetCanvasPin();
                return;
            }
            // Gesture path: GPU-only transform (no per-step re-raster).
            // ~220ms after the LAST zoom change, drop the hint so the
            // compositor re-rasters at the final scale — the capture
            // becomes crisp again while zooming stays smooth.
            strip.classList.add('view-zooming');
            clearTimeout(_zoomSettleTimer);
            _zoomSettleTimer = setTimeout(() => {
                strip.classList.remove('view-zooming');
                // Crispness at rest: size the canvas buffer to the zoomed
                // display demand (capped at 2x) and re-render once.
                syncCanvasZoomSuperSample();
            }, 220);
        }
        const wrapper = document.getElementById('canvas-wrapper');
        if (wrapper && wrapper.style.transform) wrapper.style.transform = '';
        // The empty-group overlay is UI chrome, not canvas content: counter
        // -scale it so its icon/text/button keep a constant size and stay
        // centred on the (zoomed) canvas.
        const emptyHost = document.getElementById('no-screenshot');
        if (emptyHost) {
            // Keep the CSS centering translate(-50%,-50%) — replacing the
            // whole transform dropped it and shifted the empty state
            // right/down whenever zoom != 1
            emptyHost.style.transform = `translate(-50%, -50%) scale(${1 / canvasZoom})`;
        }
        const level = document.getElementById('canvas-zoom-level-text');
        if (level) level.textContent = Math.round(canvasZoom * 100) + '%';
        try { localStorage.setItem('canvasZoom', String(canvasZoom)); } catch (e) { /* ignore */ }
        // keep the sidebar-resize pin in sync with deliberate zoom/pan
        if (typeof window.__resetCanvasPin === 'function') window.__resetCanvasPin();
    }
    // Buffer supersample needed at rest for the current zoom. Also called
    // after a persisted zoom / project is restored: applyCanvasZoom runs
    // before the canvas dimensions load, so its "zoom changed" branch never
    // fires at startup (a remembered 200% zoom came back with the 1x buffer).
    function syncCanvasZoomSuperSample() {
        try {
            const dims = getCanvasDimensions();
            const dpr = window.devicePixelRatio || 1;
            const cssW = parseFloat(canvas.style.width) || canvas.getBoundingClientRect().width;
            // 1.15 sharpness margin: the buffer must EXCEED the display
            // demand, otherwise the GPU upscale softens text and thin edges
            // (visible from ~1.5x zoom).
            const need = cssW * dpr * canvasZoom * 1.15;
            const want = Math.min(2, Math.max(1, Math.ceil(need / dims.width)));
            if (want !== _viewSuperSample) {
                _viewSuperSample = want;
                updateCanvas();
            }
        } catch (e) { /* keep the previous buffer on failure */ }
    }
    window.__refreshCanvasZoomQuality = syncCanvasZoomSuperSample;
    applyCanvasZoom();
    function setCanvasZoom(z, anchorX, anchorY) {
        const prev = canvasZoom;
        canvasZoom = Math.min(4, Math.max(0.25, z));
        // Zoom anchored at the pointer: the content point under the
        // cursor stays put while the scale changes. The strip's CSS
        // transform-origin is its center, so the screen-space center is
        // invariant and the pan needs (P - C) * (z_prev - z_new) of
        // compensation, with P the cursor in base (untransformed) px.
        if (anchorX != null && prev !== canvasZoom) {
            const strip = document.querySelector('.preview-strip');
            if (strip) {
                const r = strip.getBoundingClientRect();
                const cx = r.left + r.width / 2;
                const cy = r.top + r.height / 2;
                canvasPanX += ((anchorX - cx - canvasPanX) / prev) * (prev - canvasZoom);
                canvasPanY += ((anchorY - cy - canvasPanY) / prev) * (prev - canvasZoom);
            }
        }
        applyCanvasZoom();
    }
    // Ctrl+drag panning (called from the canvas pointer handlers while the
    // pointer is captured). Session-only: reloading recenters the canvas.
    window.appCanvasPanBy = (dx, dy) => {
        canvasPanX += dx;
        canvasPanY += dy;
        applyCanvasZoom();
    };
    window.appZoomIn = () => setCanvasZoom(canvasZoom * 1.15);
    window.appZoomOut = () => setCanvasZoom(canvasZoom / 1.15);
    // Panel resizes must not move the canvas: the strip is centre-anchored
    // on the canvas AREA, so track the area's centre and compensate the
    // pan by the centre delta. (Compensating only by width/2 assumed the
    // area's LEFT edge never moved — dragging the LEFT sidebar also shifts
    // the area's x, which made the canvas slide instead of staying put.)
    // Sidebar-resize pin: keep the canvas where it is on screen when the
    // canvas-area box changes (sidebar drag). Measures the CANVAS's own
    // rect — never the column width. The preview scale stays height-only;
    // this only compensates the flex-centering shift the layout applies.
    {
        const areaEl = document.querySelector('.canvas-area');
        if (areaEl && typeof ResizeObserver !== 'undefined') {
            const canvasCentre = () => {
                const r = canvas.getBoundingClientRect();
                return [r.left + r.width / 2, r.top + r.height / 2];
            };
            let pinned = canvasCentre();
            window.__resetCanvasPin = () => { pinned = canvasCentre(); };
            new ResizeObserver(() => {
                // Gallery replaces the canvas with its own page. While it is
                // active the canvas rect is 0×0; treating the area resize as
                // a centre change would throw canvasPan far off-screen (the
                // canvas then looked blank until Fit Window reset the pan).
                if (galleryActive || accountPageActive) return;
                const r = canvas.getBoundingClientRect();
                if (!r.width || !r.height) return;
                const cur = canvasCentre();
                const dx = pinned[0] - cur[0];
                const dy = pinned[1] - cur[1];
                if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
                canvasPanX += dx;
                canvasPanY += dy;
                applyCanvasZoom(); // also refreshes the pin
            }).observe(areaEl);
        }
    }
    window.appZoomReset = () => {
        canvasPanX = 0;
        canvasPanY = 0;
        setCanvasZoom(1);
    };

    // Zoom pill (bottom-left of the canvas area): − / presets / + / fit.
    // The percentage opens a preset list (25–200% + fit-to-screen) with a
    // checkmark on the active zoom.
    const pillOut = document.getElementById('canvas-zoom-out-btn');
    const pillIn = document.getElementById('canvas-zoom-in-btn');
    const pillLevel = document.getElementById('canvas-zoom-level');
    pillOut?.addEventListener('click', () => window.appZoomOut());
    pillIn?.addEventListener('click', () => window.appZoomIn());

    const zoomMenu = document.getElementById('zoom-preset-menu');
    const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2];

    function canvasFitZoom() {
        // updateCanvas already sizes the canvas CSS box to fit the area
        // (with a height cap) — "fit" is the multiplier that takes THAT
        // box to exactly fill the visible area again.
        const areaEl = document.querySelector('.canvas-area');
        const canvas = document.getElementById('preview-canvas');
        if (!areaEl || !canvas) return 1;
        const cs = getComputedStyle(areaEl);
        const availW = areaEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const availH = areaEl.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        const cssW = parseFloat(canvas.style.width) || canvas.offsetWidth;
        const cssH = parseFloat(canvas.style.height) || canvas.offsetHeight;
        if (!cssW || !cssH) return 1;
        const fit = Math.min(availW / cssW, availH / cssH);
        return Math.max(0.25, Math.min(4, fit));
    }

    function applyZoomPreset(z, fit) {
        if (fit) {
            canvasPanX = 0;
            canvasPanY = 0;
        }
        const areaEl = document.querySelector('.canvas-area');
        const r = areaEl?.getBoundingClientRect();
        setCanvasZoom(z, r ? r.left + r.width / 2 : null, r ? r.top + r.height / 2 : null);
        zoomMenu?.classList.remove('open');
    }

    function openZoomPresetMenu() {
        if (!zoomMenu) return;
        zoomMenu.innerHTML = '';
        const zoomOf = (z) => Math.abs(canvasZoom - z) < 0.005;
        ZOOM_PRESETS.forEach(z => {
            const opt = document.createElement('div');
            opt.className = 'picker-option' + (zoomOf(z) ? ' selected' : '');
            opt.innerHTML = `<span class="p-name"></span><span class="zoom-check">✓</span>`;
            opt.querySelector('.p-name').textContent = Math.round(z * 100) + '%';
            opt.querySelector('.zoom-check').style.visibility = zoomOf(z) ? 'visible' : 'hidden';
            opt.addEventListener('click', (e) => {
                e.stopPropagation();
                applyZoomPreset(z, false);
            });
            zoomMenu.appendChild(opt);
        });
        const fitOpt = document.createElement('div');
        fitOpt.className = 'picker-option';
        fitOpt.innerHTML = `<span class="p-name"></span>`;
        fitOpt.querySelector('.p-name').textContent = t('Fit Screen');
        fitOpt.addEventListener('click', (e) => {
            e.stopPropagation();
            applyZoomPreset(canvasFitZoom(), true);
        });
        zoomMenu.appendChild(fitOpt);

        zoomMenu.classList.add('open');
        const pill = document.getElementById('canvas-zoom-pill');
        const r = pill.getBoundingClientRect();
        const menuH = zoomMenu.offsetHeight;
        zoomMenu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 220 - 8)) + 'px';
        // open ABOVE the pill
        zoomMenu.style.bottom = (window.innerHeight - r.top + 6) + 'px';
        zoomMenu.style.top = 'auto';
        zoomMenu.style.width = '220px';
    }

    pillLevel?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (zoomMenu?.classList.contains('open')) {
            zoomMenu.classList.remove('open');
        } else {
            openZoomPresetMenu();
        }
    });
    document.addEventListener('click', (e) => {
        if (zoomMenu?.classList.contains('open') &&
            !e.target.closest('#zoom-preset-menu') && !e.target.closest('#canvas-zoom-level')) {
            zoomMenu.classList.remove('open');
        }
    });
    document.getElementById('canvas-zoom-fit-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        applyZoomPreset(canvasFitZoom(), true);
    });

    // Pressing the dot-grid area OUTSIDE the canvas pans too (with a grab
    // cursor). The canvas itself has its own pointer handlers.
    const areaEl = document.querySelector('.canvas-area');
    let _areaPanPos = null;
    areaEl?.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        // Gallery / Account have their own drag-to-scroll handlers.
        if (galleryActive || accountPageActive) return;
        if (e.target.closest('#canvas-wrapper, #canvas-zoom-pill, #zoom-preset-menu, #preview-popover')) return;
        _areaPanPos = { x: e.clientX, y: e.clientY };
        // The global `cursor: auto !important` swallows inline cursor
        // styles — the body class is the only thing that wins over it
        document.body.classList.add('canvas-panning');
    });
    window.addEventListener('pointermove', (e) => {
        if (!_areaPanPos) return;
        window.appCanvasPanBy(e.clientX - _areaPanPos.x, e.clientY - _areaPanPos.y);
        _areaPanPos = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('pointerup', () => {
        if (_areaPanPos) {
            _areaPanPos = null;
            document.body.classList.remove('canvas-panning');
        }
    });
    const canvasWheel = (e) => {
        // In Gallery the centre column is a normal scroll container: let the
        // wheel / trackpad two-finger gesture scroll it natively instead of
        // zooming/panning the (hidden) canvas. Same for the Account page.
        if (galleryActive || accountPageActive) return;
        // The popover's own wheel handler scrolls its thumbnail row.
        if (e.target.closest('#preview-popover')) return;
        // Ctrl/⌘ + wheel: zoom the canvas view. Bound on the whole canvas
        // area, so it works with the pointer anywhere in the centre column
        // (not just over the canvas itself).
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            setCanvasZoom(canvasZoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY);
            return;
        }
        // Plain wheel / two-finger scroll: pan the canvas view (content
        // follows the fingers; the dot grid rides along). Scrolling can no
        // longer change a mockup's scale — that lives in the inspector.
        e.preventDefault();
        e.stopPropagation();
        const unit = e.deltaMode === 1 ? 16 : 1; // line-mode deltas -> px
        canvasPanX -= e.deltaX * unit;
        canvasPanY -= e.deltaY * unit;
        applyCanvasZoom();
    };
    // One listener on the wrapper covers the three.js container via bubbling
    // One listener on the canvas area covers both the canvas and the rest
    // of the centre column (the handler scopes the plain-wheel path to the
    // canvas itself).
    document.querySelector('.canvas-area')?.addEventListener('wheel', canvasWheel, { passive: false });
    window.addEventListener('keydown', (e) => {
        if (!(e.metaKey || e.ctrlKey)) return;
        if (e.key === '=' || e.key === '+') { e.preventDefault(); window.appZoomIn(); }
        else if (e.key === '-') { e.preventDefault(); window.appZoomOut(); }
        else if (e.key === '0') { e.preventDefault(); window.appZoomReset(); }
    });
    applyCanvasZoom();

    // Library tab: render on activation; refresh button
    {
        const libraryTab = document.querySelector('.tab[data-tab="library"]');
        if (libraryTab) {
            libraryTab.addEventListener('click', () => renderLibraryList());
        }
        const refreshBtn = document.getElementById('library-refresh');
        if (refreshBtn) refreshBtn.addEventListener('click', () => refreshGallery());

        // View format toggle (list / grid), persisted
        const viewToggle = document.getElementById('library-view-toggle');
        if (viewToggle) {
            viewToggle.querySelectorAll('.view-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    libraryView = btn.dataset.view;
                    localStorage.setItem('libraryView', libraryView);
                    updatePanelHeader('library');
                    renderLibraryList();
                });
            });
        }

        // Keep the panel header in sync with tab switches
        document.querySelectorAll('.tab').forEach(tabBtn => {
            tabBtn.addEventListener('click', () => updatePanelHeader(tabBtn.dataset.tab));
        });
        updatePanelHeader(document.querySelector('.app-toolbar .tab.active')?.dataset.tab || 'background');

        // Drag from the library onto the device preview replaces the shot.
        // An external image (e.g. from Finder) dropped here does the same.
        const wrapper = document.getElementById('canvas-wrapper');
        if (wrapper) {
            const hasFile = (e) => Array.from(e.dataTransfer?.types || []).includes('application/x-deerworks-file');
            const hasExternalFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
            const setDropHighlight = (on) => {
                const empty = state.screenshots.length === 0;
                wrapper.classList.toggle('library-drop-active', on && !empty);
                document.getElementById('no-screenshot')
                    ?.classList.toggle('drop-active', on && empty);
            };
            wrapper.addEventListener('dragover', (e) => {
                if (!window.__libraryDragPath && !hasFile(e) && !hasExternalFiles(e)) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                setDropHighlight(true);
            });
            wrapper.addEventListener('dragleave', (e) => {
                if (!wrapper.contains(e.relatedTarget)) setDropHighlight(false);
            });
            wrapper.addEventListener('drop', async (e) => {
                setDropHighlight(false);
                const libraryPath = e.dataTransfer.getData('application/x-deerworks-file') || window.__libraryDragPath;
                window.__libraryDragPath = null;
                // Files carries real File objects only for external drags;
                // internal library drags arrive via the custom type above.
                const extFile = Array.from(e.dataTransfer?.files || [])
                    .find(f => f.type.startsWith('image/'));
                if (!libraryPath && !extFile) return;
                e.preventDefault();
                e.stopPropagation();
                window.__dropDebug = window.__dropDebug || [];
                const dbg = (msg, extra) => {
                    const rec = { at: new Date().toISOString(), msg, ...(extra || {}) };
                    window.__dropDebug.push(rec);
                    console.debug('[drop]', msg, extra || '');
                };
                dbg('drop received', {
                    group: state.outputDevice,
                    shots: state.screenshots.length,
                    hasLibraryPath: !!libraryPath,
                    hasExtFile: !!extFile,
                });
                try {
                    let dataUrl, name;
                    if (libraryPath) {
                        if (libraryPath.startsWith(GALLERY_PROJECT_CAPTURE_PATH_PREFIX)) {
                            const capture = state.captures.find(cap =>
                                cap.id === libraryPath.slice(GALLERY_PROJECT_CAPTURE_PATH_PREFIX.length));
                            if (!capture) return;
                            dataUrl = capture.src;
                            name = capture.name || t('Capture');
                            fileMeta = { modifiedMs: capture.mtimeMs ?? null };
                        } else {
                            const bytes = await window.__TAURI__.core.invoke('read_binary_file', { path: libraryPath });
                            const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
                            dataUrl = await new Promise((resolve, reject) => {
                                const reader = new FileReader();
                                reader.onloadend = () => resolve(reader.result);
                                reader.onerror = reject;
                                reader.readAsDataURL(new Blob([view]));
                            });
                            name = libraryPath.split(/[\\/]/).pop();
                            try {
                                const meta = await window.__TAURI__.core.invoke('file_meta', { path: libraryPath });
                                fileMeta = meta;
                            } catch (e2) { /* meta is optional */ }
                        }
                    } else {
                        fileMeta = extFile ? { modifiedMs: extFile.lastModified } : null;
                        dataUrl = await new Promise((resolve, reject) => {
                            const reader = new FileReader();
                            reader.onloadend = () => resolve(reader.result);
                            reader.onerror = reject;
                            reader.readAsDataURL(extFile);
                        });
                        name = extFile.name;
                    }
                    if (state.screenshots.length === 0) {
                        const img = await loadImageFromDataUrl(dataUrl);
                        createNewScreenshot(img, dataUrl, name, state.currentLanguage, 'iPhone');
                        state.selectedIndex = 0;
                        updateScreenshotList();
                        updateCanvas();
                        return;
                    }

                    // Drop ON a placement → assign to that placement's
                    // current-language slot; anywhere else → replace the
                    // focused placement's capture
                    const rect = canvas.getBoundingClientRect();
                    const dims = getCanvasDimensions();
                    const dropX = (e.clientX - rect.left) * dims.width / rect.width;
                    const dropY = (e.clientY - rect.top) * dims.height / rect.height;
                    const shot = getCurrentScreenshot();
                    const targetPlacement = hitTestPlacementAt(dropX, dropY) || getActivePlacement(shot);
                    if (!targetPlacement) {
                        dbg('no target placement', { dropX: Math.round(dropX), dropY: Math.round(dropY) });
                        showAppAlert(t('No device placement found for this capture.'), 'error');
                        return;
                    }
                    dbg('target placement', { deviceClass: targetPlacement.deviceClass });
                    const img = await loadImageFromDataUrl(dataUrl);
                    const cap = ensureCapture(state.currentLanguage, dataUrl, name, img);
                    if (cap) {
                        assignPlacementCapture(shot, targetPlacement, state.currentLanguage, cap.id, dataUrl, name, img);
                        if (fileMeta) {
                            const target = state.captures.find(cc => cc.id === cap.id);
                            if (target) target.mtimeMs = fileMeta.modifiedMs ?? null;
                        }
                        updateCanvas();
                        saveState();
                    }
                } catch (err) {
                    console.warn('Library drop failed:', err);
                    dbg('drop failed', { message: String((err && err.message) || err) });
                    showAppAlert(t('Drop failed: {msg}', { msg: String((err && err.message) || err) }), 'error');
                }
            });
        }
    }

    // Output size lives in the export window now; the sidebar only
    // switches the active group through the accordion
    initPlacementToolbar();
    const exportBtn = document.getElementById('export-project-btn');
    if (exportBtn) {
        exportBtn.addEventListener('click', openExportWindow);
    }

    // Tabs
    document.querySelectorAll('.tab').forEach(tab => {
        tab.addEventListener('click', () => {
            // A toolbar tab (Canvas / Mockups / Text …) always brings the
            // canvas workspace back from the Account page.
            if (accountPageActive) setAccountPage(false);
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            tab.classList.add('active');
            document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
            // Save active tab to localStorage
            localStorage.setItem('activeTab', tab.dataset.tab);
        });
    });

    // Restore active tab from localStorage
    const savedTab = localStorage.getItem('activeTab');
    if (savedTab) {
        const tabBtn = document.querySelector(`.tab[data-tab="${savedTab}"]`);
        if (tabBtn) {
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            tabBtn.classList.add('active');
            document.getElementById('tab-' + savedTab).classList.add('active');
            updatePanelHeader(savedTab);
        } else if (savedTab === 'library') {
            // The old Captures tab was replaced by the Gallery.
            localStorage.setItem('activeTab', 'background');
        }
    }

    // Canvas orientation selector (per device group)
    document.querySelectorAll('#canvas-orientation-selector button').forEach(btn => {
        btn.addEventListener('click', () => setCanvasOrientation(btn.dataset.orientation));
    });

    // iPhone Duo folded/unfolded canvas size (per screenshot)
    document.querySelectorAll('#duo-fold-selector button').forEach(btn => {
        btn.addEventListener('click', () => setDuoFolded(btn.dataset.duoFold === '1'));
    });

    // Background type selector
    document.querySelectorAll('#bg-type-selector button').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#bg-type-selector button').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            setBackground('type', btn.dataset.type);

            document.getElementById('gradient-options').style.display = btn.dataset.type === 'gradient' ? 'block' : 'none';
            document.getElementById('solid-options').style.display = btn.dataset.type === 'solid' ? 'block' : 'none';
            document.getElementById('image-options').style.display = btn.dataset.type === 'image' ? 'block' : 'none';

            updateCanvas();
        });
    });

    // Gradient preset dropdown toggle
    const presetDropdown = document.getElementById('gradient-preset-dropdown');
    const presetTrigger = document.getElementById('gradient-preset-trigger');
    presetTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        presetDropdown.classList.toggle('open');
    });

    // Close dropdown when clicking outside
    document.addEventListener('click', (e) => {
        if (!presetDropdown.contains(e.target)) {
            presetDropdown.classList.remove('open');
        }
    });

    // Position preset dropdown toggle
    const positionPresetDropdown = document.getElementById('position-preset-dropdown');
    const positionPresetTrigger = document.getElementById('position-preset-trigger');
    positionPresetTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        positionPresetDropdown.classList.toggle('open');
    });

    // Close position preset dropdown when clicking outside
    document.addEventListener('click', (e) => {
        if (!positionPresetDropdown.contains(e.target)) {
            positionPresetDropdown.classList.remove('open');
        }
    });

    // Close screenshot menus when clicking outside
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.screenshot-menu-wrapper')) {
            document.querySelectorAll('.screenshot-menu.open').forEach(m => {
                m.classList.remove('open', 'context-open');
                m.style.left = '';
                m.style.top = '';
            });
        }
    });

    // ===== Resizable sidebars (drag the edges) =====
    ['sidebar', 'sidebar-right'].forEach(cls => {
        const panel = document.querySelector('.' + cls);
        const handle = document.createElement('div');
        handle.className = 'resize-handle';
        handle.dataset.target = cls === 'sidebar' ? 'sidebar' : 'inspector';
        panel.appendChild(handle);
    });

    const SIDEBAR_LIMITS = { min: 200, max: 420 };
    const INSPECTOR_LIMITS = { min: 220, max: 440 };

    ['sidebarWidth', 'inspectorWidth'].forEach(key => {
        const saved = parseInt(localStorage.getItem(key), 10);
        if (!saved) return;
        const limits = key === 'sidebarWidth' ? SIDEBAR_LIMITS : INSPECTOR_LIMITS;
        const varName = key === 'sidebarWidth' ? '--sidebar-w' : '--inspector-w';
        document.documentElement.style.setProperty(varName, Math.min(limits.max, Math.max(limits.min, saved)) + 'px');
    });

    document.querySelectorAll('.resize-handle').forEach(handle => {
        handle.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const target = handle.dataset.target;
            const panel = target === 'sidebar' ? document.querySelector('.sidebar') : document.querySelector('.sidebar-right');
            const varName = target === 'sidebar' ? '--sidebar-w' : '--inspector-w';
            const storeKey = target === 'sidebar' ? 'sidebarWidth' : 'inspectorWidth';
            const limits = target === 'sidebar' ? SIDEBAR_LIMITS : INSPECTOR_LIMITS;
            const startX = e.clientX;
            const startW = panel.getBoundingClientRect().width;
            handle.classList.add('active');
            document.body.classList.add('resizing');
            const onMove = (ev) => {
                const delta = target === 'sidebar' ? ev.clientX - startX : startX - ev.clientX;
                const w = Math.min(limits.max, Math.max(limits.min, Math.round(startW + delta)));
                document.documentElement.style.setProperty(varName, w + 'px');
            };
            const onUp = () => {
                handle.classList.remove('active');
                document.body.classList.remove('resizing');
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                const w = parseInt(panel.getBoundingClientRect().width, 10);
                localStorage.setItem(storeKey, w);
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        });
    });

    // Escape also dismisses the context menu (standard macOS behavior)
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            document.querySelectorAll('.screenshot-menu.open').forEach(m => {
                m.classList.remove('open', 'context-open');
                m.style.left = '';
                m.style.top = '';
            });
        }
    });

    // Gradient presets
    document.querySelectorAll('.preset-swatch').forEach(swatch => {
        swatch.addEventListener('click', () => {
            document.querySelectorAll('.preset-swatch').forEach(s => s.classList.remove('selected'));
            swatch.classList.add('selected');

            // Parse gradient from preset
            const gradientStr = swatch.dataset.gradient;
            const angleMatch = gradientStr.match(/(\d+)deg/);
            const colorMatches = gradientStr.matchAll(/(#[a-fA-F0-9]{6})\s+(\d+)%/g);

            if (angleMatch) {
                const angle = parseInt(angleMatch[1]);
                setBackground('gradient.angle', angle);
                document.getElementById('gradient-angle').value = angle;
                document.getElementById('gradient-angle-value').textContent = formatValue(angle) + '°';
            }

            const stops = [];
            for (const match of colorMatches) {
                stops.push({ color: match[1], position: parseInt(match[2]) });
            }
            if (stops.length >= 2) {
                setBackground('gradient.stops', stops);
                updateGradientStopsUI();
            }

            updateCanvas();
        });
    });

    // Gradient angle
    document.getElementById('gradient-angle').addEventListener('input', (e) => {
        setBackground('gradient.angle', parseFloat(e.target.value));
        document.getElementById('gradient-angle-value').textContent = formatValue(e.target.value) + '°';
        // Deselect preset when manually changing angle
        document.querySelectorAll('.preset-swatch').forEach(s => s.classList.remove('selected'));
        updateCanvas();
    });

    // Add gradient stop
    document.getElementById('add-gradient-stop').addEventListener('click', () => {
        const bg = getBackground();
        const lastStop = bg.gradient.stops[bg.gradient.stops.length - 1];
        bg.gradient.stops.push({
            color: lastStop.color,
            position: Math.min(lastStop.position + 20, 100)
        });
        // Deselect preset when adding a stop
        document.querySelectorAll('.preset-swatch').forEach(s => s.classList.remove('selected'));
        updateGradientStopsUI();
        updateCanvas();
    });

    // Solid color
    document.getElementById('solid-color').addEventListener('input', (e) => {
        setBackground('solid', e.target.value);
        document.getElementById('solid-color-hex').value = e.target.value;
        updateCanvas();
    });
    document.getElementById('solid-color-hex').addEventListener('input', (e) => {
        if (/^#[0-9A-Fa-f]{6}$/.test(e.target.value)) {
            setBackground('solid', e.target.value);
            document.getElementById('solid-color').value = e.target.value;
            updateCanvas();
        }
    });

    // Background image
    const bgImageUpload = document.getElementById('bg-image-upload');
    const bgImageInput = document.getElementById('bg-image-input');
    bgImageUpload.addEventListener('click', () => bgImageInput.click());
    bgImageInput.addEventListener('change', (e) => {
        if (e.target.files[0]) {
            const reader = new FileReader();
            reader.onload = (event) => {
                const img = new Image();
                img.onload = () => {
                    setBackground('image', img);
                    document.getElementById('bg-image-preview').src = event.target.result;
                    document.getElementById('bg-image-preview').style.display = 'block';
                    updateCanvas();
                };
                img.src = event.target.result;
            };
            reader.readAsDataURL(e.target.files[0]);
        }
    });

    document.getElementById('bg-image-fit').addEventListener('change', (e) => {
        setBackground('imageFit', e.target.value);
        updateCanvas();
    });

    document.getElementById('bg-blur').addEventListener('input', (e) => {
        setBackground('imageBlur', parseFloat(e.target.value));
        document.getElementById('bg-blur-value').textContent = formatValue(e.target.value) + 'px';
        updateCanvas();
    });

    document.getElementById('bg-overlay-color').addEventListener('input', (e) => {
        setBackground('overlayColor', e.target.value);
        document.getElementById('bg-overlay-hex').value = e.target.value;
        updateCanvas();
    });

    document.getElementById('bg-overlay-opacity').addEventListener('input', (e) => {
        setBackground('overlayOpacity', parseFloat(e.target.value));
        document.getElementById('bg-overlay-opacity-value').textContent = formatValue(e.target.value) + '%';
        updateCanvas();
    });

    // Noise toggle
    document.getElementById('noise-toggle').addEventListener('click', function () {
        this.classList.toggle('active');
        const noiseEnabled = this.classList.contains('active');
        setBackground('noise', noiseEnabled);
        const row = this.closest('.toggle-row');
        if (noiseEnabled) {
            if (row) row.classList.remove('collapsed');
            document.getElementById('noise-options').style.display = 'block';
        } else {
            if (row) row.classList.add('collapsed');
            document.getElementById('noise-options').style.display = 'none';
        }
        updateCanvas();
    });

    document.getElementById('noise-intensity').addEventListener('input', (e) => {
        setBackground('noiseIntensity', parseFloat(e.target.value));
        document.getElementById('noise-intensity-value').textContent = formatValue(e.target.value) + '%';
        updateCanvas();
    });

    // Screenshot settings
    document.getElementById('screenshot-scale').addEventListener('input', (e) => {
        setScreenshotSetting('scale', parseFloat(e.target.value));
        document.getElementById('screenshot-scale-value').textContent = formatValue(e.target.value) + '%';
        updateCanvas();
    });

    document.getElementById('screenshot-y').addEventListener('input', (e) => {
        setScreenshotSetting('y', parseFloat(e.target.value));
        document.getElementById('screenshot-y-value').textContent = formatValue(e.target.value) + '%';
        updateCanvas();
    });

    document.getElementById('screenshot-x').addEventListener('input', (e) => {
        setScreenshotSetting('x', parseFloat(e.target.value));
        document.getElementById('screenshot-x-value').textContent = formatValue(e.target.value) + '%';
        updateCanvas();
    });

    document.getElementById('corner-radius').addEventListener('input', (e) => {
        setScreenshotSetting('cornerRadius', parseFloat(e.target.value));
        document.getElementById('corner-radius-value').textContent = formatValue(e.target.value) + 'px';
        updateCanvas();
    });

    document.getElementById('screenshot-rotation').addEventListener('input', (e) => {
        setScreenshotSetting('rotation', parseFloat(e.target.value));
        document.getElementById('screenshot-rotation-value').textContent = formatValue(e.target.value) + '°';
        updateCanvas();
    });

    document.getElementById('screenshot-perspective').addEventListener('input', (e) => {
        setScreenshotSetting('perspective', parseFloat(e.target.value));
        document.getElementById('screenshot-perspective-value').textContent = formatValue(e.target.value);
        updateCanvas();
    });

    // Shadow toggle
    document.getElementById('shadow-toggle').addEventListener('click', function () {
        this.classList.toggle('active');
        const shadowEnabled = this.classList.contains('active');
        setScreenshotSetting('shadow.enabled', shadowEnabled);
        const row = this.closest('.toggle-row');
        if (shadowEnabled) {
            if (row) row.classList.remove('collapsed');
            document.getElementById('shadow-options').style.display = 'block';
        } else {
            if (row) row.classList.add('collapsed');
            document.getElementById('shadow-options').style.display = 'none';
        }
        updateCanvas();
    });

    document.getElementById('shadow-color').addEventListener('input', (e) => {
        setScreenshotSetting('shadow.color', e.target.value);
        document.getElementById('shadow-color-hex').value = e.target.value;
        updateCanvas();
    });

    document.getElementById('shadow-blur').addEventListener('input', (e) => {
        setScreenshotSetting('shadow.blur', parseFloat(e.target.value));
        document.getElementById('shadow-blur-value').textContent = formatValue(e.target.value) + 'px';
    });

    document.getElementById('shadow-opacity').addEventListener('input', (e) => {
        setScreenshotSetting('shadow.opacity', parseFloat(e.target.value));
        document.getElementById('shadow-opacity-value').textContent = formatValue(e.target.value) + '%';
    });

    document.getElementById('shadow-x').addEventListener('input', (e) => {
        setScreenshotSetting('shadow.x', parseFloat(e.target.value));
        document.getElementById('shadow-x-value').textContent = formatValue(e.target.value) + 'px';
    });

    document.getElementById('shadow-y').addEventListener('input', (e) => {
        setScreenshotSetting('shadow.y', parseFloat(e.target.value));
        document.getElementById('shadow-y-value').textContent = formatValue(e.target.value) + 'px';
    });

    // Shadow sliders are expensive to repaint at every drag step; commit the
    // canvas update once when the slider releases (or an edited number blurs).
    ['shadow-blur', 'shadow-opacity', 'shadow-x', 'shadow-y'].forEach(id => {
        document.getElementById(id).addEventListener('change', () => updateCanvas());
    });

    // Frame toggle
    document.getElementById('frame-toggle').addEventListener('click', function () {
        this.classList.toggle('active');
        const frameEnabled = this.classList.contains('active');
        setScreenshotSetting('frame.enabled', frameEnabled);
        const row = this.closest('.toggle-row');
        if (frameEnabled) {
            if (row) row.classList.remove('collapsed');
            document.getElementById('frame-options').style.display = 'block';
        } else {
            if (row) row.classList.add('collapsed');
            document.getElementById('frame-options').style.display = 'none';
        }
        updateCanvas();
    });

    document.getElementById('frame-color').addEventListener('input', (e) => {
        setScreenshotSetting('frame.color', e.target.value);
        document.getElementById('frame-color-hex').value = e.target.value;
        updateCanvas();
    });

    document.getElementById('frame-color-hex').addEventListener('input', (e) => {
        if (/^#[0-9A-Fa-f]{6}$/.test(e.target.value)) {
            setScreenshotSetting('frame.color', e.target.value);
            document.getElementById('frame-color').value = e.target.value;
            updateCanvas();
        }
    });

    document.getElementById('frame-width').addEventListener('input', (e) => {
        setScreenshotSetting('frame.width', parseFloat(e.target.value));
        document.getElementById('frame-width-value').textContent = formatValue(e.target.value) + 'px';
        updateCanvas();
    });

    document.getElementById('frame-opacity').addEventListener('input', (e) => {
        setScreenshotSetting('frame.opacity', parseFloat(e.target.value));
        document.getElementById('frame-opacity-value').textContent = formatValue(e.target.value) + '%';
        updateCanvas();
    });

    // Per-language layout toggle
    document.getElementById('per-language-layout-toggle').addEventListener('click', function () {
        this.classList.toggle('active');
        const enabled = this.classList.contains('active');
        const text = getTextSettings();
        if (enabled && !text.perLanguageLayout) {
            // Seed all language settings from current global values
            const languages = new Set([...(text.headlineLanguages || ['en-US']), ...(text.subheadlineLanguages || ['en-US'])]);
            if (!text.languageSettings) text.languageSettings = {};
            languages.forEach(lang => {
                text.languageSettings[lang] = {
                    headlineSize: text.headlineSize || 100,
                    subheadlineSize: text.subheadlineSize || 50,
                    position: text.position || 'top',
                    offsetY: typeof text.offsetY === 'number' ? text.offsetY : 12,
                    lineHeight: text.lineHeight || 110,
                    headlineRotation: text.headlineRotation || 0,
                    subheadlineRotation: text.subheadlineRotation || 0,
                    // Explicit per-block positions ride along when set
                    headlineX: typeof text.headlineX === 'number' ? text.headlineX : undefined,
                    headlineY: typeof text.headlineY === 'number' ? text.headlineY : undefined,
                    subheadlineX: typeof text.subheadlineX === 'number' ? text.subheadlineX : undefined,
                    subheadlineY: typeof text.subheadlineY === 'number' ? text.subheadlineY : undefined
                };
            });
        }
        text.perLanguageLayout = enabled;
        updateCanvas();
    });

    // Headline toggle
    document.getElementById('headline-toggle').addEventListener('click', function () {
        this.classList.toggle('active');
        const enabled = this.classList.contains('active');
        setTextValue('headlineEnabled', enabled);
        const row = this.closest('.toggle-row');
        if (enabled) {
            if (row) row.classList.remove('collapsed');
            document.getElementById('headline-options').style.display = 'block';
        } else {
            if (row) row.classList.add('collapsed');
            document.getElementById('headline-options').style.display = 'none';
        }
        updateCanvas();
    });

    // Subheadline toggle
    document.getElementById('subheadline-toggle').addEventListener('click', function () {
        this.classList.toggle('active');
        const enabled = this.classList.contains('active');
        setTextValue('subheadlineEnabled', enabled);
        const row = this.closest('.toggle-row');
        if (enabled) {
            if (row) row.classList.remove('collapsed');
            document.getElementById('subheadline-options').style.display = 'block';
        } else {
            if (row) row.classList.add('collapsed');
            document.getElementById('subheadline-options').style.display = 'none';
        }
        updateCanvas();
    });

    // Text settings
    document.getElementById('headline-text').addEventListener('input', (e) => {
        const text = getTextSettings();
        if (!text.headlines) text.headlines = { 'en-US': '' };
        text.headlines[text.currentHeadlineLang || 'en-US'] = e.target.value;
        updateScreenshotListTitles();
        scheduleCanvasRender();
    });

    // Font picker is initialized separately via initFontPicker()

    document.getElementById('headline-size').addEventListener('input', (e) => {
        const text = getTextSettings();
        const lang = text.currentHeadlineLang || 'en-US';
        setTextLanguageValue('headlineSize', parseFloat(e.target.value) || 100, lang);
        updateCanvas();
    });

    document.getElementById('headline-color').addEventListener('input', (e) => {
        setTextValue('headlineColor', e.target.value);
        updateCanvas();
    });

    document.getElementById('headline-weight').addEventListener('change', (e) => {
        setTextValue('headlineWeight', e.target.value);
        updateCanvas();
    });

    // Text style buttons (italic, underline, strikethrough)
    document.querySelectorAll('#headline-style button').forEach(btn => {
        btn.addEventListener('click', () => {
            const style = btn.dataset.style;
            const key = 'headline' + style.charAt(0).toUpperCase() + style.slice(1);
            const text = getTextSettings();
            const newValue = !text[key];
            setTextValue(key, newValue);
            btn.classList.toggle('active', newValue);
            updateCanvas();
        });
    });

    // Per-block independent positions. The sliders write the explicit
    // per-language x/y fields (percent of the canvas, block centre);
    // legacy blocks show their computed fallback centre and materialize
    // the explicit value on first edit.
    const bindTextPositionInput = (id, prefix, axis) => {
        document.getElementById(id).addEventListener('input', (e) => {
            // Materialize BOTH axes at the current fallback centre first:
            // a first edit on a legacy block pins the untouched axis where
            // the block visually is, then the edited axis applies on top.
            // No-op once the block is already explicit.
            const dims = getCanvasDimensions();
            const blocks = getTextBlockRects(dims);
            const blockRect = prefix === 'headline' ? blocks?.headline : blocks?.sub;
            if (blockRect) {
                setTextLanguageValue(prefix + 'X', (blockRect.cx / dims.width) * 100);
                setTextLanguageValue(prefix + 'Y', (blockRect.cy / dims.height) * 100);
            }
            setTextLanguageValue(prefix + axis, parseFloat(e.target.value));
            syncTextBlockPositionInputs();
            updateCanvas();
        });
    };
    bindTextPositionInput('headline-pos-x', 'headline', 'X');
    bindTextPositionInput('headline-pos-y', 'headline', 'Y');
    bindTextPositionInput('subheadline-pos-x', 'subheadline', 'X');
    bindTextPositionInput('subheadline-pos-y', 'subheadline', 'Y');

    document.getElementById('line-height').addEventListener('input', (e) => {
        setTextLanguageValue('lineHeight', parseFloat(e.target.value));
        document.getElementById('line-height-value').textContent = formatValue(e.target.value) + '%';
        updateCanvas();
    });

    document.getElementById('subheadline-text').addEventListener('input', (e) => {
        const text = getTextSettings();
        if (!text.subheadlines) text.subheadlines = { 'en-US': '' };
        text.subheadlines[text.currentSubheadlineLang || 'en-US'] = e.target.value;
        scheduleCanvasRender();
    });

    document.getElementById('subheadline-size').addEventListener('input', (e) => {
        const text = getTextSettings();
        const lang = text.currentSubheadlineLang || 'en-US';
        setTextLanguageValue('subheadlineSize', parseFloat(e.target.value) || 50, lang);
        updateCanvas();
    });

    document.getElementById('subheadline-color').addEventListener('input', (e) => {
        setTextValue('subheadlineColor', e.target.value);
        updateCanvas();
    });

    document.getElementById('subheadline-opacity').addEventListener('input', (e) => {
        const value = parseFloat(e.target.value) || 70;
        setTextValue('subheadlineOpacity', value);
        document.getElementById('subheadline-opacity-value').textContent = formatValue(value) + '%';
        updateCanvas();
    });

    // Subheadline weight
    document.getElementById('subheadline-weight').addEventListener('change', (e) => {
        setTextValue('subheadlineWeight', e.target.value);
        updateCanvas();
    });

    // Subheadline style buttons (italic, underline, strikethrough)
    document.querySelectorAll('#subheadline-style button').forEach(btn => {
        btn.addEventListener('click', () => {
            const style = btn.dataset.style;
            const key = 'subheadline' + style.charAt(0).toUpperCase() + style.slice(1);
            const text = getTextSettings();
            const newValue = !text[key];
            setTextValue(key, newValue);
            btn.classList.toggle('active', newValue);
            updateCanvas();
        });
    });

    // Position presets
    document.querySelectorAll('.position-preset').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.position-preset').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            applyPositionPreset(btn.dataset.preset);
        });
    });

    // 3D rotation controls
    document.getElementById('rotation-3d-x').addEventListener('input', (e) => {
        const ss = getScreenshotSettings();
        if (!ss.rotation3D) ss.rotation3D = { x: 0, y: 0, z: 0 };
        ss.rotation3D.x = parseFloat(e.target.value);
        document.getElementById('rotation-3d-x-value').textContent = formatValue(e.target.value) + '°';
        if (typeof setThreeJSRotation === 'function') {
            setThreeJSRotation(ss.rotation3D.x, ss.rotation3D.y, ss.rotation3D.z);
        }
        updateCanvas(); // Keep export canvas in sync
    });

    document.getElementById('rotation-3d-y').addEventListener('input', (e) => {
        const ss = getScreenshotSettings();
        if (!ss.rotation3D) ss.rotation3D = { x: 0, y: 0, z: 0 };
        ss.rotation3D.y = parseFloat(e.target.value);
        document.getElementById('rotation-3d-y-value').textContent = formatValue(e.target.value) + '°';
        if (typeof setThreeJSRotation === 'function') {
            setThreeJSRotation(ss.rotation3D.x, ss.rotation3D.y, ss.rotation3D.z);
        }
        updateCanvas(); // Keep export canvas in sync
    });

    document.getElementById('rotation-3d-z').addEventListener('input', (e) => {
        const ss = getScreenshotSettings();
        if (!ss.rotation3D) ss.rotation3D = { x: 0, y: 0, z: 0 };
        ss.rotation3D.z = parseFloat(e.target.value);
        document.getElementById('rotation-3d-z-value').textContent = formatValue(e.target.value) + '°';
        if (typeof setThreeJSRotation === 'function') {
            setThreeJSRotation(ss.rotation3D.x, ss.rotation3D.y, ss.rotation3D.z);
        }
        updateCanvas(); // Keep export canvas in sync
    });
}

// Per-screenshot mode is now always active (all settings are per-screenshot)
function isPerScreenshotTextMode() {
    return true;
}

// Global language picker functions
function updateLanguageMenu() {
    const container = document.getElementById('language-menu-items');
    container.innerHTML = '';
    const meta = metadataWorkspaceActive();
    const langs = meta ? metadataAvailableLanguages() : state.projectLanguages;
    const current = meta ? (metadataSelectedLocale || metadataLocaleForDisplay()) : state.currentLanguage;

    langs.forEach(lang => {
        const btn = document.createElement('button');
        btn.className = 'language-menu-item' + (lang === current ? ' active' : '');
        btn.innerHTML = `<span class="name">${getLanguageDisplayName(lang)}</span>`;
        btn.onclick = () => {
            document.getElementById('language-menu').classList.remove('visible');
            if (meta) {
                metadataSelectedLocale = lang;
                _languageWarning.metadata = false;
                updateLanguageButton();
                updateLanguageMenu();
                renderMetadataPage();
                saveState();
            } else {
                _languageWarning.screenshots = false;
                switchGlobalLanguage(lang);
                updateLanguageButton();
            }
        };
        container.appendChild(btn);
    });
}

function updateLanguageButton() {
    // Text-only label (no flag), shown in the toolbar next to the tab pills
    const label = document.getElementById('language-btn-label');
    const meta = metadataWorkspaceActive();
    const lang = meta ? (metadataSelectedLocale || metadataLocaleForDisplay()) : state.currentLanguage;
    if (label) label.textContent = getLanguageDisplayName(lang);
    const btn = document.getElementById('language-btn');
    if (btn) {
        const warn = meta ? !!_languageWarning.metadata : !!_languageWarning.screenshots;
        btn.classList.toggle('language-warning', warn);
        btn.title = warn
            ? t('Not available here — showing the default language.')
            : t('Language');
    }
}

function switchGlobalLanguage(lang) {
    state.currentLanguage = lang;
    _languageWarning.screenshots = false;

    // Update all screenshots to use this language for display
    state.screenshots.forEach(screenshot => {
        screenshot.text.currentHeadlineLang = lang;
        screenshot.text.currentSubheadlineLang = lang;
    });

    // Update UI
    updateLanguageButton();
    syncUIWithState();
    updateCanvas();
    if (typeof renderLibraryList === 'function') renderLibraryList();
    saveState();
}

// Project Languages lives in its own window (like New Project). The main
// window hands over the current list and applies the returned result.
function openLanguagesModal() {
    document.getElementById('language-menu')?.classList.remove('visible');
    try {
        // Count screenshots that actually have a localized image per language
        // (used for the "3 screenshots / No screenshots" subtitle on cards).
        const languageCounts = {};
        for (const shot of (state.screenshots || [])) {
            const imgs = shot.localizedImages || {};
            for (const lang of Object.keys(imgs)) {
                if (imgs[lang] && imgs[lang].image) languageCounts[lang] = (languageCounts[lang] || 0) + 1;
            }
        }
        localStorage.setItem('__languagesWindowInit', JSON.stringify({
            languages: state.projectLanguages.slice(),
            current: state.currentLanguage,
            defaultLocale: state.defaultLocale || state.projectLanguages[0] || 'en-US',
            languageCounts
        }));
    } catch (e) { /* ignore */ }
    if (window.__TAURI__) {
        window.__TAURI__.core.invoke('open_languages_window');
    } else {
        // Browser preview: plain page window
        window.open('languages.html', 'project-languages',
            'width=580,height=780,resizable=no');
    }
}

// Apply the language list returned by the languages window: add the new
// entries, remove the dropped ones (keeping one language at minimum) and
// switch the current language if it disappeared.
function applyLanguagesWindowResult(raw) {
    let payload;
    try { payload = JSON.parse(raw); } catch (e) { return; }
    if (!payload || !Array.isArray(payload.languages) || payload.languages.length === 0) return;
    const next = payload.languages.filter(l => typeof l === 'string');
    const prev = state.projectLanguages.slice();

    next.filter(l => !prev.includes(l)).forEach(l => addProjectLanguage(l));
    prev.filter(l => !next.includes(l)).forEach(l => {
        if (state.projectLanguages.includes(l)) removeProjectLanguage(l);
    });

    const wanted = payload.current;
    if (wanted && state.projectLanguages.includes(wanted) && wanted !== state.currentLanguage) {
        switchGlobalLanguage(wanted);
    }
    if (typeof payload.defaultLocale === 'string') {
        const dl = toBCP47Locale(payload.defaultLocale);
        if (state.projectLanguages.includes(dl)) state.defaultLocale = dl;
    }
    if (!state.projectLanguages.includes(state.defaultLocale)) {
        state.defaultLocale = state.projectLanguages[0] || 'en-US';
    }
    normalizeAppMetadataInState();
    renderMetadataPage();
    updateLanguageMenu();
    saveState();
}

function addProjectLanguage(lang) {
    if (!lang || state.projectLanguages.includes(lang)) return;
    // The merged "English" add-menu entry is a no-op when the legacy
    // English (UK) variant is already in the project
    if (lang === 'en-US' && state.projectLanguages.includes('en-GB')) return;

    state.projectLanguages.push(lang);
    normalizeAppMetadataInState();

    // Add the language to all screenshots' text settings
    state.screenshots.forEach(screenshot => {
        if (!screenshot.text.headlineLanguages.includes(lang)) {
            screenshot.text.headlineLanguages.push(lang);
            if (!screenshot.text.headlines) screenshot.text.headlines = { 'en-US': '' };
            screenshot.text.headlines[lang] = '';
        }
        if (!screenshot.text.subheadlineLanguages.includes(lang)) {
            screenshot.text.subheadlineLanguages.push(lang);
            if (!screenshot.text.subheadlines) screenshot.text.subheadlines = { 'en-US': '' };
            screenshot.text.subheadlines[lang] = '';
        }
    });

    // Also update defaults
    if (!state.defaults.text.headlineLanguages.includes(lang)) {
        state.defaults.text.headlineLanguages.push(lang);
        if (!state.defaults.text.headlines) state.defaults.text.headlines = { 'en-US': '' };
        state.defaults.text.headlines[lang] = '';
    }
    if (!state.defaults.text.subheadlineLanguages.includes(lang)) {
        state.defaults.text.subheadlineLanguages.push(lang);
        if (!state.defaults.text.subheadlines) state.defaults.text.subheadlines = { 'en-US': '' };
        state.defaults.text.subheadlines[lang] = '';
    }

    updateLanguageMenu();
    saveState();
}

function removeProjectLanguage(lang) {
    if (state.projectLanguages.length <= 1) return; // Must have at least one language

    const index = state.projectLanguages.indexOf(lang);
    if (index > -1) {
        state.projectLanguages.splice(index, 1);

        // If removing the current language, switch to the first available
        if (state.currentLanguage === lang) {
            switchGlobalLanguage(state.projectLanguages[0]);
        }

        // Remove from all screenshots
        state.screenshots.forEach(screenshot => {
            const hIndex = screenshot.text.headlineLanguages.indexOf(lang);
            if (hIndex > -1) {
                screenshot.text.headlineLanguages.splice(hIndex, 1);
                delete screenshot.text.headlines[lang];
            }
            const sIndex = screenshot.text.subheadlineLanguages.indexOf(lang);
            if (sIndex > -1) {
                screenshot.text.subheadlineLanguages.splice(sIndex, 1);
                delete screenshot.text.subheadlines[lang];
            }
            if (screenshot.text.currentHeadlineLang === lang) {
                screenshot.text.currentHeadlineLang = state.projectLanguages[0];
            }
            if (screenshot.text.currentSubheadlineLang === lang) {
                screenshot.text.currentSubheadlineLang = state.projectLanguages[0];
            }
        });

        // Remove from defaults
        const dhIndex = state.defaults.text.headlineLanguages.indexOf(lang);
        if (dhIndex > -1) {
            state.defaults.text.headlineLanguages.splice(dhIndex, 1);
            delete state.defaults.text.headlines[lang];
        }
        const dsIndex = state.defaults.text.subheadlineLanguages.indexOf(lang);
        if (dsIndex > -1) {
            state.defaults.text.subheadlineLanguages.splice(dsIndex, 1);
            delete state.defaults.text.subheadlines[lang];
        }

        updateLanguageMenu();
        updateLanguageButton();
        syncUIWithState();
        saveState();
    }
}

// Language helper functions
function addHeadlineLanguage(lang, flag) {
    const text = getTextSettings();
    if (!text.headlineLanguages.includes(lang)) {
        text.headlineLanguages.push(lang);
        if (!text.headlines) text.headlines = { 'en-US': '' };
        text.headlines[lang] = '';
        updateHeadlineLanguageUI();
        switchHeadlineLanguage(lang);
        saveState();
    }
}

function addSubheadlineLanguage(lang, flag) {
    const text = getTextSettings();
    if (!text.subheadlineLanguages.includes(lang)) {
        text.subheadlineLanguages.push(lang);
        if (!text.subheadlines) text.subheadlines = { 'en-US': '' };
        text.subheadlines[lang] = '';
        updateSubheadlineLanguageUI();
        switchSubheadlineLanguage(lang);
        saveState();
    }
}

function removeHeadlineLanguage(lang) {
    const text = getTextSettings();
    if (lang === (state.defaultLocale || 'en-US')) return; // Can't remove default

    const index = text.headlineLanguages.indexOf(lang);
    if (index > -1) {
        text.headlineLanguages.splice(index, 1);
        delete text.headlines[lang];

        if (text.currentHeadlineLang === lang) {
            text.currentHeadlineLang = state.defaultLocale || text.headlineLanguages[0] || 'en-US';
        }

        updateHeadlineLanguageUI();
        switchHeadlineLanguage(text.currentHeadlineLang);
        saveState();
    }
}

function removeSubheadlineLanguage(lang) {
    const text = getTextSettings();
    if (lang === (state.defaultLocale || 'en-US')) return; // Can't remove default

    const index = text.subheadlineLanguages.indexOf(lang);
    if (index > -1) {
        text.subheadlineLanguages.splice(index, 1);
        delete text.subheadlines[lang];

        if (text.currentSubheadlineLang === lang) {
            text.currentSubheadlineLang = state.defaultLocale || text.subheadlineLanguages[0] || 'en-US';
        }

        updateSubheadlineLanguageUI();
        switchSubheadlineLanguage(text.currentSubheadlineLang);
        saveState();
    }
}

function switchHeadlineLanguage(lang) {
    const text = getTextSettings();
    text.currentHeadlineLang = lang;
    text.currentLayoutLang = lang;

    // Sync text inputs and layout controls for this language
    updateTextUI(text);
    updateCanvas();
}

function switchSubheadlineLanguage(lang) {
    const text = getTextSettings();
    text.currentSubheadlineLang = lang;
    text.currentLayoutLang = lang;

    // Sync text inputs and layout controls for this language
    updateTextUI(text);
    updateCanvas();
}

function updateHeadlineLanguageUI() {
    // Language flag UI removed - translations now managed through translate modal
}

function updateSubheadlineLanguageUI() {
    // Language flag UI removed - translations now managed through translate modal
}

// Translate modal functions
let currentTranslateTarget = null;

const languageNames = {
    'en-US': 'English (US)', 'en-GB': 'English (UK)', 'de-DE': 'German', 'fr-FR': 'French',
    'es-ES': 'Spanish', 'it-IT': 'Italian', 'pt-BR': 'Portuguese',
    'nl-NL': 'Dutch', 'ru-RU': 'Russian', 'ja-JP': 'Japanese', 'ko-KR': 'Korean',
    'zh-Hans': 'Chinese (Simplified)', 'zh-Hant': 'Chinese (Traditional)', 'ar-SA': 'Arabic',
    'hi-IN': 'Hindi', 'tr-TR': 'Turkish', 'fi-FI': 'Finnish', 'th-TH': 'Thai',
    'vi-VN': 'Vietnamese', 'id-ID': 'Indonesian'
};
// Removed from the add menu (and the map above): Portuguese (BR), Polish,
// Swedish, Danish, Norwegian, Ukrainian. en-gb stays for legacy projects
// that already contain it; new adds use the merged "English" entry.

// UI display name for a content language; zh-CN.js translates the English
// names above. AI prompts keep using languageNames so the model gets English.
function getLanguageDisplayName(lang) {
    const code = toBCP47Locale(lang);
    return t(languageNames[code] || String(code).toUpperCase());
}

function openTranslateModal(target) {
    currentTranslateTarget = target;
    const text = getTextSettings();
    const isHeadline = target === 'headline';
    const isElement = target === 'element';

    let languages, texts;
    if (isElement) {
        const el = getSelectedElement();
        if (!el || el.type !== 'text') return;
        document.getElementById('translate-target-type').textContent = t('Element Text');
        languages = state.projectLanguages;
        if (!el.texts) el.texts = {};
        texts = el.texts;
    } else {
        document.getElementById('translate-target-type').textContent = isHeadline ? t('Headline') : t('Subheadline');
        languages = isHeadline ? text.headlineLanguages : text.subheadlineLanguages;
        texts = isHeadline ? text.headlines : text.subheadlines;
    }

    // Populate source language dropdown (first language selected by default)
    const sourceSelect = document.getElementById('translate-source-lang');
    sourceSelect.innerHTML = '';
    languages.forEach((lang, index) => {
        const option = document.createElement('option');
        option.value = lang;
        option.textContent = getLanguageDisplayName(lang);
        if (index === 0) option.selected = true;
        sourceSelect.appendChild(option);
    });

    // Update source preview
    updateTranslateSourcePreview();

    // Populate target languages
    const targetsContainer = document.getElementById('translate-targets');
    targetsContainer.innerHTML = '';

    languages.forEach(lang => {
        const item = document.createElement('div');
        item.className = 'translate-target-item';
        item.dataset.lang = lang;
        item.innerHTML = `
            <div class="translate-target-header">
                <span>${getLanguageDisplayName(lang)}</span>
            </div>
            <textarea placeholder="${t('Enter {lang} translation...', { lang: getLanguageDisplayName(lang) })}">${texts[lang] || ''}</textarea>
        `;
        targetsContainer.appendChild(item);
    });

    document.getElementById('translate-modal').classList.add('visible');
}

function updateTranslateSourcePreview() {
    const sourceLang = document.getElementById('translate-source-lang').value;
    let sourceText;
    if (currentTranslateTarget === 'element') {
        const el = getSelectedElement();
        sourceText = el && el.texts ? (el.texts[sourceLang] || '') : '';
    } else {
        const text = getTextSettings();
        const isHeadline = currentTranslateTarget === 'headline';
        const texts = isHeadline ? text.headlines : text.subheadlines;
        sourceText = texts[sourceLang] || '';
    }

    document.getElementById('source-text-preview').textContent = sourceText || t('No text entered');
}

function applyTranslations() {
    const isElement = currentTranslateTarget === 'element';

    if (isElement) {
        const el = getSelectedElement();
        if (!el) return;
        if (!el.texts) el.texts = {};

        document.querySelectorAll('#translate-targets .translate-target-item').forEach(item => {
            const lang = item.dataset.lang;
            const textarea = item.querySelector('textarea');
            el.texts[lang] = textarea.value;
        });
        el.text = getElementText(el); // sync for backwards compat
        document.getElementById('element-text-input').value = getElementText(el);
    } else {
        const text = getTextSettings();
        const isHeadline = currentTranslateTarget === 'headline';
        const texts = isHeadline ? text.headlines : text.subheadlines;

        document.querySelectorAll('#translate-targets .translate-target-item').forEach(item => {
            const lang = item.dataset.lang;
            const textarea = item.querySelector('textarea');
            texts[lang] = textarea.value;
        });

        const currentLang = isHeadline ? text.currentHeadlineLang : text.currentSubheadlineLang;
        if (isHeadline) {
            document.getElementById('headline-text').value = texts[currentLang] || '';
        } else {
            document.getElementById('subheadline-text').value = texts[currentLang] || '';
            text.subheadlineEnabled = true;
            syncUIWithState();
        }
    }

    saveState();
    updateCanvas();
}

async function aiTranslateAll() {
    const sourceLang = document.getElementById('translate-source-lang').value;
    const isElement = currentTranslateTarget === 'element';
    let texts, languages, sourceText;
    if (isElement) {
        const el = getSelectedElement();
        if (!el) return;
        texts = el.texts || {};
        languages = state.projectLanguages;
        sourceText = texts[sourceLang] || '';
    } else {
        const text = getTextSettings();
        const isHeadline = currentTranslateTarget === 'headline';
        texts = isHeadline ? text.headlines : text.subheadlines;
        languages = isHeadline ? text.headlineLanguages : text.subheadlineLanguages;
        sourceText = texts[sourceLang] || '';
    }

    if (!sourceText.trim()) {
        setTranslateStatus(t('Please enter text in the source language first'), 'error');
        return;
    }

    // Get target languages (all except source)
    const targetLangs = languages.filter(lang => lang !== sourceLang);

    if (targetLangs.length === 0) {
        setTranslateStatus(t('Add more languages to translate to'), 'error');
        return;
    }

    // Get selected provider and API key
    const provider = getSelectedProvider();
    const providerConfig = llmProviders[provider];
    const apiKey = localStorage.getItem(providerConfig.storageKey);

    if (!apiKey) {
        setTranslateStatus(t('Add your LLM API key in Settings to use AI translation.'), 'error');
        return;
    }

    const btn = document.getElementById('ai-translate-btn');
    btn.disabled = true;
    btn.classList.add('loading');
    btn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 2v4m0 12v4m-8-10h4m12 0h4m-5.66-5.66l-2.83 2.83m-5.66 5.66l-2.83 2.83m14.14 0l-2.83-2.83M6.34 6.34L3.51 3.51"/>
        </svg>
        <span>${t('Translating...')}</span>
    `;

    setTranslateStatus(t('Translating to {n} language(s) with {provider}...', { n: targetLangs.length, provider: providerConfig.name }), '');

    // Mark all target items as translating
    targetLangs.forEach(lang => {
        const item = document.querySelector(`.translate-target-item[data-lang="${lang}"]`);
        if (item) item.classList.add('translating');
    });

    try {
        // Build the translation prompt
        const targetLangNames = targetLangs.map(lang => `${languageNames[lang]} (${lang})`).join(', ');

        const prompt = `You are a professional translator for App Store screenshot marketing copy. Translate the following text from ${languageNames[sourceLang]} to these languages: ${targetLangNames}.

The text is a short marketing headline/tagline for an app that must fit on a screenshot, so keep translations:
- SIMILAR LENGTH to the original - do NOT make it longer, as it must fit on screen
- Concise and punchy
- Marketing-focused and compelling
- Culturally appropriate for each target market
- Natural-sounding in each language

IMPORTANT: The translated text will be displayed on app screenshots with limited space. If the source text is short, the translation MUST also be short. Prioritize brevity over literal accuracy.

Source text (${languageNames[sourceLang]}):
"${sourceText}"

Respond ONLY with a valid JSON object mapping language codes to translations. Do not include any other text.
Example format:
{"de": "German translation", "fr": "French translation"}

Translate to these language codes: ${targetLangs.join(', ')}`;

        let responseText;

        if (provider === 'anthropic') {
            responseText = await translateWithAnthropic(apiKey, prompt);
        } else if (provider === 'openai') {
            responseText = await translateWithOpenAI(apiKey, prompt);
        } else if (provider === 'google') {
            responseText = await translateWithGoogle(apiKey, prompt);
        } else {
            responseText = await translateWithOpenAICompatible(apiKey, prompt);
        }

        // Clean up response - remove markdown code blocks if present
        responseText = responseText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

        const translations = JSON.parse(responseText);

        // Apply translations to the textareas
        let translatedCount = 0;
        targetLangs.forEach(lang => {
            if (translations[lang]) {
                const item = document.querySelector(`.translate-target-item[data-lang="${lang}"]`);
                if (item) {
                    const textarea = item.querySelector('textarea');
                    textarea.value = translations[lang];
                    translatedCount++;
                }
            }
        });

        setTranslateStatus(t('✓ Translated to {n} language(s)', { n: translatedCount }), 'success');

    } catch (error) {
        console.error('Translation error:', error);

        if (error.aiRegionBlocked) {
            setTranslateStatus(error.message.replace('AI_REGION_BLOCKED:', ''), 'error');
        } else if (error.message === 'Failed to fetch') {
            setTranslateStatus(t('Connection failed. Check your API key in Settings.'), 'error');
        } else if (error.message === 'AI_UNAVAILABLE' || error.message.includes('401') || error.message.includes('403')) {
            setTranslateStatus(t('Invalid API key. Update it in Settings (gear icon).'), 'error');
        } else {
            setTranslateStatus(t('Translation failed: {msg}', { msg: error.message }), 'error');
        }
    } finally {
        btn.disabled = false;
        btn.classList.remove('loading');
        btn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
            </svg>
            <span>${t('Auto-translate with AI')}</span>
        `;

        // Remove translating state
        document.querySelectorAll('.translate-target-item').forEach(item => {
            item.classList.remove('translating');
        });
    }
}

// Helper function to show styled alert modal
function showAppAlert(message, type = 'info') {
    return new Promise((resolve) => {
        const iconBg = type === 'error' ? 'rgba(255, 69, 58, 0.2)' :
            type === 'success' ? 'rgba(52, 199, 89, 0.2)' :
                'rgba(10, 132, 255, 0.2)';
        const iconColor = type === 'error' ? '#ff453a' :
            type === 'success' ? '#34c759' :
                'var(--accent)';
        const iconPath = type === 'error' ? '<path d="M12 9v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>' :
            type === 'success' ? '<path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>' :
                '<path d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>';

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay visible';
        overlay.innerHTML = `
            <div class="modal mac-alert">
                <div class="modal-icon" style="background: ${iconBg};">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: ${iconColor};">
                        ${iconPath}
                    </svg>
                </div>
                <p class="modal-message" style="margin: 16px 0;">${message}</p>
                <div class="modal-buttons">
                    <button class="modal-btn modal-btn-confirm" style="background: var(--accent);">${t('OK')}</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const okBtn = overlay.querySelector('.modal-btn-confirm');
        const close = () => {
            overlay.remove();
            resolve();
        };
        okBtn.addEventListener('click', close);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) close();
        });
    });
}

// Helper function to show styled confirm modal
function showAppConfirm(message, confirmText = t('Confirm'), cancelText = t('Cancel')) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay visible';
        overlay.innerHTML = `
            <div class="modal mac-alert">
                <div class="modal-icon" style="background: rgba(10, 132, 255, 0.2);">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--accent);">
                        <path d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                    </svg>
                </div>
                <p class="modal-message" style="margin: 16px 0; white-space: pre-line;">${message}</p>
                <div class="modal-buttons">
                    <button class="modal-btn modal-btn-cancel">${cancelText}</button>
                    <button class="modal-btn modal-btn-confirm" style="background: var(--accent);">${confirmText}</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const confirmBtn = overlay.querySelector('.modal-btn-confirm');
        const cancelBtn = overlay.querySelector('.modal-btn-cancel');

        confirmBtn.addEventListener('click', () => {
            overlay.remove();
            resolve(true);
        });
        cancelBtn.addEventListener('click', () => {
            overlay.remove();
            resolve(false);
        });
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                overlay.remove();
                resolve(false);
            }
        });
    });
}

// Show translate confirmation dialog with source language selector
function showTranslateConfirmDialog(providerName) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay visible';

        // Default to first project language
        const defaultLang = state.projectLanguages[0] || 'en-US';

        // Build language options
        const languageOptions = state.projectLanguages.map(lang => {
            const name = getLanguageDisplayName(lang);
            const selected = lang === defaultLang ? 'selected' : '';
            return `<option value="${lang}" ${selected}>${name}</option>`;
        }).join('');

        // Count texts for each language
        const getTextCount = (lang) => {
            let count = 0;
            state.screenshots.forEach(screenshot => {
                const text = screenshot.text || state.text;
                if (text.headlines?.[lang]?.trim()) count++;
                if (text.subheadlines?.[lang]?.trim()) count++;
            });
            return count;
        };

        const initialCount = getTextCount(defaultLang);
        const targetCount = state.projectLanguages.length - 1;

        overlay.innerHTML = `
            <div class="modal" style="max-width: 380px;">
                <div class="modal-icon" style="background: linear-gradient(135deg, rgba(102, 126, 234, 0.2) 0%, rgba(118, 75, 162, 0.2) 100%);">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: #764ba2;">
                        <path d="M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2v3M22 22l-5-10-5 10M14 18h6"/>
                    </svg>
                </div>
                <h3 class="modal-title">${t('Translate All Text')}</h3>
                <p class="modal-message" style="margin-bottom: 16px;">${t('Translate headlines and subheadlines from one language to all other project languages.')}</p>

                <div style="margin-bottom: 16px;">
                    <label style="display: block; font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--text-secondary); margin-bottom: 6px;">${t('Source Language')}</label>
                    <select id="translate-source-lang" style="width: 100%; padding: 10px 12px; background: var(--bg-tertiary); border: 1px solid var(--border); border-radius: 8px; color: var(--text-primary); font-size: calc(14px * var(--ui-font-scale, 1)); cursor: pointer;">
                        ${languageOptions}
                    </select>
                </div>

                <div style="background: var(--bg-tertiary); border-radius: 8px; padding: 12px; margin-bottom: 16px;">
                    <div style="display: flex; justify-content: space-between; font-size: calc(13px * var(--ui-font-scale, 1)); margin-bottom: 4px;">
                        <span style="color: var(--text-secondary);">${t('Texts to translate:')}</span>
                        <span id="translate-text-count" style="color: var(--text-primary); font-weight: 500;">${initialCount}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: calc(13px * var(--ui-font-scale, 1)); margin-bottom: 4px;">
                        <span style="color: var(--text-secondary);">${t('Target languages:')}</span>
                        <span style="color: var(--text-primary); font-weight: 500;">${targetCount}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: calc(13px * var(--ui-font-scale, 1));">
                        <span style="color: var(--text-secondary);">${t('Provider:')}</span>
                        <span style="color: var(--text-primary); font-weight: 500;">${providerName}</span>
                    </div>
                </div>

                <div class="modal-buttons">
                    <button class="modal-btn modal-btn-cancel" id="translate-cancel">${t('Cancel')}</button>
                    <button class="modal-btn modal-btn-confirm" id="translate-confirm" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);">${t('Translate')}</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const select = document.getElementById('translate-source-lang');
        const countEl = document.getElementById('translate-text-count');
        const confirmBtn = document.getElementById('translate-confirm');
        const cancelBtn = document.getElementById('translate-cancel');

        // Update count when language changes
        select.addEventListener('change', () => {
            const count = getTextCount(select.value);
            countEl.textContent = count;
            confirmBtn.disabled = count === 0;
            if (count === 0) {
                confirmBtn.style.opacity = '0.5';
            } else {
                confirmBtn.style.opacity = '1';
            }
        });

        // Initial state
        if (initialCount === 0) {
            confirmBtn.disabled = true;
            confirmBtn.style.opacity = '0.5';
        }

        confirmBtn.addEventListener('click', () => {
            overlay.remove();
            resolve(select.value);
        });

        cancelBtn.addEventListener('click', () => {
            overlay.remove();
            resolve(null);
        });

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                overlay.remove();
                resolve(null);
            }
        });
    });
}

// Translate all text (headlines + subheadlines) from selected source language to all other project languages
async function translateAllText() {
    if (state.projectLanguages.length < 2) {
        await showAppAlert(t('Add more languages to your project first (via the language menu).'), 'info');
        return;
    }

    // Get selected provider and API key
    const provider = getSelectedProvider();
    const providerConfig = llmProviders[provider];
    const apiKey = localStorage.getItem(providerConfig.storageKey);

    if (!apiKey) {
        await showAppAlert(t('Add your LLM API key in Settings to use AI translation.'), 'error');
        return;
    }

    // Show confirmation dialog with source language selector
    const sourceLang = await showTranslateConfirmDialog(providerConfig.name);
    if (!sourceLang) return; // User cancelled

    const targetLangs = state.projectLanguages.filter(lang => lang !== sourceLang);

    // Collect all texts that need translation
    const textsToTranslate = [];

    // Go through all screenshots and collect headlines/subheadlines
    state.screenshots.forEach((screenshot, index) => {
        const text = screenshot.text || state.text;

        // Headline
        const headline = text.headlines?.[sourceLang] || '';
        if (headline.trim()) {
            textsToTranslate.push({
                type: 'headline',
                screenshotIndex: index,
                text: headline
            });
        }

        // Subheadline
        const subheadline = text.subheadlines?.[sourceLang] || '';
        if (subheadline.trim()) {
            textsToTranslate.push({
                type: 'subheadline',
                screenshotIndex: index,
                text: subheadline
            });
        }
    });

    if (textsToTranslate.length === 0) {
        await showAppAlert(t('No text found in {lang}. Add headlines or subheadlines first.', { lang: getLanguageDisplayName(sourceLang) }), 'info');
        return;
    }

    // Create progress dialog with spinner
    const progressOverlay = document.createElement('div');
    progressOverlay.className = 'modal-overlay visible';
    progressOverlay.id = 'translate-progress-overlay';
    progressOverlay.innerHTML = `
        <div class="modal" style="text-align: center; min-width: 320px;">
            <div class="modal-icon" style="background: linear-gradient(135deg, rgba(102, 126, 234, 0.2) 0%, rgba(118, 75, 162, 0.2) 100%);">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: #764ba2; animation: spin 1s linear infinite;">
                    <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
                </svg>
            </div>
            <h3 class="modal-title">${t('Translating...')}</h3>
            <p class="modal-message" id="translate-progress-text">${t('Sending to AI...')}</p>
            <p class="modal-message" id="translate-progress-detail" style="font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-top: 8px;"></p>
        </div>
        <style>
            @keyframes spin {
                from { transform: rotate(0deg); }
                to { transform: rotate(360deg); }
            }
        </style>
    `;
    document.body.appendChild(progressOverlay);

    const progressText = document.getElementById('translate-progress-text');
    const progressDetail = document.getElementById('translate-progress-detail');

    // Helper to update status
    const updateStatus = (text, detail = '') => {
        if (progressText) progressText.textContent = text;
        if (progressDetail) progressDetail.textContent = detail;
    };

    updateStatus(t('Sending to AI...'), t('{n} texts to {m} languages using {provider}', { n: textsToTranslate.length, m: targetLangs.length, provider: providerConfig.name }));

    try {
        // Build a single prompt with all texts
        const targetLangNames = targetLangs.map(lang => `${languageNames[lang]} (${lang})`).join(', ');

        // Group texts by screenshot for context-aware prompt
        const screenshotGroups = {};
        textsToTranslate.forEach((item, i) => {
            if (!screenshotGroups[item.screenshotIndex]) {
                screenshotGroups[item.screenshotIndex] = { headline: null, subheadline: null, indices: {} };
            }
            screenshotGroups[item.screenshotIndex][item.type] = item.text;
            screenshotGroups[item.screenshotIndex].indices[item.type] = i;
        });

        // Build context-rich prompt showing screenshot groupings
        let contextualTexts = '';
        Object.keys(screenshotGroups).sort((a, b) => Number(a) - Number(b)).forEach(screenshotIdx => {
            const group = screenshotGroups[screenshotIdx];
            contextualTexts += `\nScreenshot ${Number(screenshotIdx) + 1}:\n`;
            if (group.headline !== null) {
                contextualTexts += `  [${group.indices.headline}] Headline: "${group.headline}"\n`;
            }
            if (group.subheadline !== null) {
                contextualTexts += `  [${group.indices.subheadline}] Subheadline: "${group.subheadline}"\n`;
            }
        });

        const prompt = `You are a professional translator for App Store screenshot marketing copy. Translate the following texts from ${languageNames[sourceLang]} to these languages: ${targetLangNames}.

CONTEXT: These are marketing texts for app store screenshots. Each screenshot has a headline and/or subheadline that work together as a pair. The subheadline typically elaborates on or supports the headline. When translating, ensure:
- Headlines and subheadlines on the same screenshot remain thematically consistent
- Translations across all screenshots maintain a cohesive marketing voice
- SIMILAR LENGTH to the originals - do NOT make translations longer, as they must fit on screen
- Marketing-focused and compelling language
- Culturally appropriate for each target market
- Natural-sounding in each language

IMPORTANT: The translated text will be displayed on app screenshots with limited space. If the source text is short, the translation MUST also be short. Prioritize brevity over literal accuracy.

Source texts (${languageNames[sourceLang]}):
${contextualTexts}

Respond ONLY with a valid JSON object. The structure should be:
{
  "0": {"de": "German translation", "fr": "French translation", ...},
  "1": {"de": "German translation", "fr": "French translation", ...}
}

Where the keys (0, 1, etc.) correspond to the text indices [N] shown above.
Translate to these language codes: ${targetLangs.join(', ')}`;

        let responseText;

        if (provider === 'anthropic') {
            responseText = await translateWithAnthropic(apiKey, prompt);
        } else if (provider === 'openai') {
            responseText = await translateWithOpenAI(apiKey, prompt);
        } else if (provider === 'google') {
            responseText = await translateWithGoogle(apiKey, prompt);
        } else {
            responseText = await translateWithOpenAICompatible(apiKey, prompt);
        }

        updateStatus(t('Processing response...'), t('Parsing translations'));

        // Clean up response - remove markdown code blocks and extract JSON
        responseText = responseText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

        // Try to extract JSON object if there's extra text
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
            responseText = jsonMatch[0];
        }

        console.log('Translation response:', responseText.substring(0, 500) + (responseText.length > 500 ? '...' : ''));

        let translations;
        try {
            translations = JSON.parse(responseText);
        } catch (parseError) {
            console.error('JSON parse error. Response was:', responseText);
            throw new Error('Failed to parse translation response. The AI may have returned incomplete text.');
        }

        updateStatus(t('Applying translations...'), t('Updating screenshots'));

        // Apply translations
        let appliedCount = 0;
        textsToTranslate.forEach((item, index) => {
            const itemTranslations = translations[index] || translations[String(index)];
            if (!itemTranslations) return;

            const screenshot = state.screenshots[item.screenshotIndex];
            const text = screenshot.text || state.text;

            targetLangs.forEach(lang => {
                if (itemTranslations[lang]) {
                    if (item.type === 'headline') {
                        if (!text.headlines) text.headlines = {};
                        text.headlines[lang] = itemTranslations[lang];
                    } else {
                        if (!text.subheadlines) text.subheadlines = {};
                        text.subheadlines[lang] = itemTranslations[lang];
                        // Enable subheadline display when translations are added
                        text.subheadlineEnabled = true;
                    }
                    appliedCount++;
                }
            });
        });

        // Update UI
        syncUIWithState();
        updateCanvas();
        saveState();

        // Remove progress overlay
        progressOverlay.remove();

        await showAppAlert(t('Successfully translated {n} text(s)!', { n: appliedCount }), 'success');

    } catch (error) {
        console.error('Translation error:', error);
        progressOverlay.remove();

        if (error.aiRegionBlocked) {
            await showAppAlert(error.message.replace('AI_REGION_BLOCKED:', ''), 'error');
        } else if (error.message === 'Failed to fetch') {
            await showAppAlert(t('Connection failed. Check your API key in Settings.'), 'error');
        } else if (error.message === 'AI_UNAVAILABLE' || error.message.includes('401') || error.message.includes('403')) {
            await showAppAlert(t('Invalid API key. Update it in Settings (gear icon).'), 'error');
        } else {
            await showAppAlert(t('Translation failed: {msg}', { msg: error.message }), 'error');
        }
    }
}

// Provider-specific translation functions
// OpenAI-compatible chat completions for DeepSeek / Z.ai / BigModel.cn /
// Qwen / MiniMax / Custom providers — they all share the same wire format.
async function translateWithOpenAICompatible(apiKey, prompt) {
    const provider = getSelectedProvider();
    await assertAiAllowed(getSelectedProvider());
    const config = llmProviders[provider];
    const model = getSelectedModel(provider);
    const baseUrl = (provider === 'custom'
        ? (localStorage.getItem(config.baseUrlStorageKey) || '').replace(/\/+$/, '')
        : config.baseUrl);
    if (!baseUrl) throw new Error('AI_UNAVAILABLE');

    const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: model,
            max_tokens: 16384,
            messages: [{ role: 'user', content: prompt }]
        })
    });

    if (!response.ok) {
        const status = response.status;
        const errorBody = await response.json().catch(() => ({}));
        console.error('LLM API Error:', { status, model, error: errorBody });
        if (status === 401 || status === 403) throw new Error('AI_UNAVAILABLE');
        throw new Error(`API request failed: ${status} - ${errorBody.error?.message || errorBody.message || 'Unknown error'}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '';
}

async function translateWithAnthropic(apiKey, prompt) {
    const model = getSelectedModel('anthropic');
    await assertAiAllowed('anthropic');
    const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
        },
        body: JSON.stringify({
            model: model,
            max_tokens: 4096,
            messages: [{ role: "user", content: prompt }]
        })
    });

    if (!response.ok) {
        const status = response.status;
        if (status === 401 || status === 403) throw new Error('AI_UNAVAILABLE');
        throw new Error(`API request failed: ${status}`);
    }

    const data = await response.json();
    return data.content[0].text;
}

async function translateWithOpenAI(apiKey, prompt) {
    const model = getSelectedModel('openai');
    await assertAiAllowed('openai');
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: model,
            max_completion_tokens: 16384,
            messages: [{ role: "user", content: prompt }]
        })
    });

    if (!response.ok) {
        const status = response.status;
        const errorBody = await response.json().catch(() => ({}));
        console.error('OpenAI API Error:', {
            status,
            model,
            error: errorBody
        });
        if (status === 401 || status === 403) throw new Error('AI_UNAVAILABLE');
        throw new Error(`API request failed: ${status} - ${errorBody.error?.message || 'Unknown error'}`);
    }

    const data = await response.json();
    return data.choices[0].message.content;
}

async function translateWithGoogle(apiKey, prompt) {
    const model = getSelectedModel('google');
    await assertAiAllowed('google');
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }]
        })
    });

    if (!response.ok) {
        const status = response.status;
        if (status === 401 || status === 403 || status === 400) throw new Error('AI_UNAVAILABLE');
        throw new Error(`API request failed: ${status}`);
    }

    const data = await response.json();
    return data.candidates[0].content.parts[0].text;
}

function setTranslateStatus(message, type) {
    const status = document.getElementById('ai-translate-status');
    status.textContent = message;
    status.className = 'ai-translate-status' + (type ? ' ' + type : '');
}

// Settings modal functions
// LLM configuration is in llm.js (llmProviders, getSelectedModel, getSelectedProvider)

// ===== AI region policy ==========================================
// AI availability is based on the user's App Store storefront:
//   CHN                -> no AIGC at all
//   EU / EEA (EU 27)   -> no China-based providers (EU/other models ok)
//   other              -> everything allowed
//   unavailable        -> fail closed (no AIGC)
// The storefront is queried on demand (it can change) and never stored.
const AI_CHINA_PROVIDERS = new Set(['deepseek', 'zai', 'bigmodel', 'qwen', 'minimax']);
const AI_EU_ALPHA3 = new Set([
    'AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA',
    'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD',
    'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE'
]);

async function getAiRegionPolicy() {
    let code = null;
    try {
        if (window.__TAURI__) {
            code = await window.__TAURI__.core.invoke('get_storefront_country');
        }
    } catch (e) {
        console.warn('Storefront lookup failed:', e);
        code = null;
    }
    if (!code) return { region: 'unknown', countryCode: null };
    const c = String(code).toUpperCase();
    if (c === 'CHN') return { region: 'china', countryCode: c };
    if (AI_EU_ALPHA3.has(c)) return { region: 'eu', countryCode: c };
    return { region: 'other', countryCode: c };
}

function aiProviderIsChinaBased(provider) {
    // Custom endpoints cannot be classified: fail closed in strict regions
    if (provider === 'custom') return null;
    return AI_CHINA_PROVIDERS.has(provider);
}

function policyAllowsProvider(policy, provider) {
    if (policy.region === 'china' || policy.region === 'unknown') return false;
    const isChina = aiProviderIsChinaBased(provider);
    if (policy.region === 'eu') return isChina === false;
    return true;
}

function aiRegionErrorMessage(policy) {
    if (policy.region === 'china') return t('AI features are unavailable in your App Store region.');
    if (policy.region === 'unknown') return t('Your App Store region could not be determined, so AI features are disabled.');
    if (policy.region === 'eu') return t('This AI provider is unavailable in your App Store region.');
    return t('This AI provider is unavailable.');
}

// Disable the AI entry points when the region forbids AIGC entirely
async function applyAiRegionUi() {
    const policy = await getAiRegionPolicy();
    const allowsAny = policy.region !== 'china' && policy.region !== 'unknown';
    const reason = aiRegionErrorMessage(policy);
    document.querySelectorAll('#magical-titles-btn, #ai-translate-btn, #translate-all-btn, .magic-translate-btn')
        .forEach(el => {
            el.disabled = !allowsAny;
            el.style.opacity = allowsAny ? '' : '0.4';
            if (!allowsAny) el.title = reason;
        });
    return policy;
}

// Single choke point used by every AI request path
async function assertAiAllowed(provider) {
    const policy = await getAiRegionPolicy();
    if (!policyAllowsProvider(policy, provider)) {
        const err = new Error('AI_REGION_BLOCKED:' + aiRegionErrorMessage(policy));
        err.aiRegionBlocked = true;
        throw err;
    }
    return policy;
}

// ===== macOS system accent color ==================================
// Buttons follow the user's System Settings highlight color; blue as
// the fallback. Applied per app theme (light/dark variants differ).
let SYSTEM_ACCENT = null; // { light, dark } hex

function lightenHex(hex, amt = 0.14) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.min(255, Math.round(v + 255 * amt));
    const r = ch((n >> 16) & 255);
    const g = ch((n >> 8) & 255);
    const b = ch(n & 255);
    return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

function hexToRgba(hex, alpha) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function updateAccentForTheme() {
    if (!SYSTEM_ACCENT) return;
    const theme = document.documentElement.dataset.theme ||
        (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const hex = theme === 'light' ? SYSTEM_ACCENT.light : SYSTEM_ACCENT.dark;
    const root = document.documentElement.style;
    root.setProperty('--accent', hex);
    root.setProperty('--accent-hover', lightenHex(hex));
    root.setProperty('--accent-subtle', hexToRgba(hex, 0.1));
    root.setProperty('--accent-subtle-strong', hexToRgba(hex, 0.18));
}

async function applySystemAccent() {
    try {
        if (!window.__TAURI__) return;
        SYSTEM_ACCENT = await window.__TAURI__.core.invoke('get_system_accent_color');
        updateAccentForTheme();
    } catch (e) {
        console.warn('System accent unavailable, keeping default blue:', e);
    }
}

// Theme management
function applyTheme(preference) {
    if (preference === 'light' || preference === 'dark') {
        document.documentElement.dataset.theme = preference;
    } else {
        delete document.documentElement.dataset.theme;
    }
    updateAccentForTheme();
    // Persist the *computed* theme: child windows (Settings/About) cannot
    // rely on prefers-color-scheme inside their WKWebView, so they read this
    const effective = document.documentElement.dataset.theme ||
        (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.style.colorScheme = effective;
    localStorage.setItem('effectiveTheme', effective);
    if (window.__TAURI__?.core?.invoke) {
        try { window.__TAURI__.core.invoke('set_native_theme', { theme: effective }).catch(() => {}); }
        catch (e) { /* ignore */ }
    }
}

// ===== App-wide UI font scale =====================================
const UI_FONT_SCALES = { small: 1, medium: 1.1, large: 1.25 };

function applyUiFontScale(level) {
    const scale = UI_FONT_SCALES[level] || 1;
    // Only text scales: zooming the whole web view breaks alignment with
    // native traffic lights and shrinks the usable layout.
    document.documentElement.style.zoom = '';
    document.documentElement.style.removeProperty('--ui-zoom');
    document.documentElement.style.setProperty('--ui-font-scale', scale);
}

function applyStoredUiFontScale() {
    applyUiFontScale(localStorage.getItem('uiFontScale') || 'small');
}

applyStoredUiFontScale();

function initTheme() {
    const saved = localStorage.getItem('themePreference') || 'auto';
    applyTheme(saved);
}

// Apply theme immediately (before async init)
initTheme();

function setTextValue(key, value) {
    setTextSetting(key, value);
}

function setTextLanguageValue(key, value, lang = null) {
    const text = getTextSettings();
    if (!text.perLanguageLayout) {
        // Global mode - write directly to text
        text[key] = value;
        return;
    }
    const targetLang = lang || getTextLayoutLanguage(text);
    const settings = getTextLanguageSettings(text, targetLang);
    settings[key] = value;
    text.currentLayoutLang = targetLang;
}

// On-canvas rotation writes to the ACTIVE layout language. In global layout
// mode that is the top-level text setting; with per-language layouts it is
// stored alongside that language's position/size values.
function setTextBlockRotation(kind, value) {
    const text = getTextSettings();
    // Selection uses the short kind ('headline' | 'sub'); layout fields are
    // headlineRotation / subheadlineRotation.
    const field = kind === 'headline' ? 'headlineRotation' : 'subheadlineRotation';
    setTextLanguageValue(field, value, getTextLayoutLanguage(text));
}

// Helper function to get text settings for current screenshot
function getTextSettings() {
    return getText();
}

// Load text UI from current screenshot's settings
function loadTextUIFromScreenshot() {
    updateTextUI(getText());
}

// Load text UI from default settings
function loadTextUIFromGlobal() {
    updateTextUI(state.defaults.text);
}

// Update all text UI elements
function updateTextUI(text) {
    const headlineLang = text.currentHeadlineLang || 'en-US';
    const subheadlineLang = text.currentSubheadlineLang || 'en-US';
    const layoutLang = getTextLayoutLanguage(text);
    const headlineLayout = getEffectiveLayout(text, headlineLang);
    const subheadlineLayout = getEffectiveLayout(text, subheadlineLang);
    const layoutSettings = getEffectiveLayout(text, layoutLang);
    const headlineText = text.headlines ? (text.headlines[headlineLang] || '') : (text.headline || '');
    const subheadlineText = text.subheadlines ? (text.subheadlines[subheadlineLang] || '') : (text.subheadline || '');

    document.getElementById('headline-text').value = headlineText;
    document.getElementById('headline-font').value = text.headlineFont;
    updateFontPickerPreview();
    document.getElementById('headline-size').value = headlineLayout.headlineSize;
    document.getElementById('headline-color').value = text.headlineColor;
    document.getElementById('headline-weight').value = text.headlineWeight;
    // Sync text style buttons
    document.querySelectorAll('#headline-style button').forEach(btn => {
        const style = btn.dataset.style;
        const key = 'headline' + style.charAt(0).toUpperCase() + style.slice(1);
        btn.classList.toggle('active', text[key] || false);
    });
    // Per-block position sliders: values come from the block rects
    // (explicit x/y, or the computed fallback centre for legacy blocks)
    syncTextBlockPositionInputs();
    document.getElementById('line-height').value = layoutSettings.lineHeight;
    document.getElementById('line-height-value').textContent = formatValue(layoutSettings.lineHeight) + '%';
    document.getElementById('subheadline-text').value = subheadlineText;
    document.getElementById('subheadline-font').value = text.subheadlineFont || text.headlineFont;
    document.getElementById('subheadline-size').value = subheadlineLayout.subheadlineSize;
    document.getElementById('subheadline-color').value = text.subheadlineColor;
    document.getElementById('subheadline-opacity').value = text.subheadlineOpacity;
    document.getElementById('subheadline-opacity-value').textContent = formatValue(text.subheadlineOpacity) + '%';
    document.getElementById('subheadline-weight').value = text.subheadlineWeight || '400';
    // Sync subheadline style buttons
    document.querySelectorAll('#subheadline-style button').forEach(btn => {
        const style = btn.dataset.style;
        const key = 'subheadline' + style.charAt(0).toUpperCase() + style.slice(1);
        btn.classList.toggle('active', text[key] || false);
    });
}

function applyPositionPreset(preset) {
    // Per-mode payloads: Frameless uses the 2D transform parameters,
    // iPhone/Android map the same looks onto the 3D rotation
    const frameless = {
        'centered': { scale: 70, x: 0, y: 0, rotation: 0, perspective: 0 },
        'bleed-bottom': { scale: 85, x: 0, y: 70, rotation: 0, perspective: 0 },
        'bleed-top': { scale: 85, x: 0, y: -70, rotation: 0, perspective: 0 },
        'float-center': { scale: 60, x: 0, y: 0, rotation: 0, perspective: 0 },
        'tilt-left': { scale: 65, x: 0, y: 10, rotation: -8, perspective: 0 },
        'tilt-right': { scale: 65, x: 0, y: 10, rotation: 8, perspective: 0 },
        'perspective': { scale: 65, x: 0, y: 0, rotation: 0, perspective: 15 },
        'float-bottom': { scale: 55, x: 0, y: 20, rotation: 0, perspective: 0 }
    };
    const threeD = {
        'centered': { scale: 70, x: 0, y: 0, rotation3D: { x: 0, y: 0, z: 0 } },
        'bleed-bottom': { scale: 85, x: 0, y: 70, rotation3D: { x: 0, y: 0, z: 0 } },
        'bleed-top': { scale: 85, x: 0, y: -70, rotation3D: { x: 0, y: 0, z: 0 } },
        'float-center': { scale: 60, x: 0, y: 0, rotation3D: { x: 0, y: 0, z: 0 } },
        'tilt-left': { scale: 65, x: -12, y: 0, rotation3D: { x: 0, y: -18, z: 0 } },
        'tilt-right': { scale: 65, x: 12, y: 0, rotation3D: { x: 0, y: 18, z: 0 } },
        'perspective': { scale: 65, x: 0, y: 0, rotation3D: { x: 15, y: 0, z: 0 } },
        'float-bottom': { scale: 55, x: 0, y: 30, rotation3D: { x: 12, y: 0, z: 0 } }
    };

    const ss = getScreenshotSettings();
    const use3D = ss?.use3D || false;
    const p = (use3D ? threeD : frameless)[preset];
    if (!p) return;

    setScreenshotSetting('scale', p.scale);
    setScreenshotSetting('x', p.x);
    setScreenshotSetting('y', p.y);
    if (use3D) {
        setScreenshotSetting('rotation3D', { ...p.rotation3D });
        setScreenshotSetting('rotation', 0);
        setScreenshotSetting('perspective', 0);
    } else {
        setScreenshotSetting('rotation', p.rotation);
        setScreenshotSetting('perspective', p.perspective);
        setScreenshotSetting('rotation3D', { x: 0, y: 0, z: 0 });
    }

    // Update UI controls
    document.getElementById('screenshot-scale').value = p.scale;
    document.getElementById('screenshot-scale-value').textContent = formatValue(p.scale) + '%';
    document.getElementById('screenshot-x').value = p.x;
    document.getElementById('screenshot-x-value').textContent = formatValue(p.x) + '%';
    document.getElementById('screenshot-y').value = p.y;
    document.getElementById('screenshot-y-value').textContent = formatValue(p.y) + '%';
    document.getElementById('screenshot-rotation').value = ss.rotation;
    document.getElementById('screenshot-rotation-value').textContent = formatValue(ss.rotation) + '°';
    document.getElementById('screenshot-perspective').value = ss.perspective;
    document.getElementById('screenshot-perspective-value').textContent = formatValue(ss.perspective);
    const r3 = ss.rotation3D || { x: 0, y: 0, z: 0 };
    document.getElementById('rotation-3d-x').value = r3.x;
    document.getElementById('rotation-3d-x-value').textContent = formatValue(r3.x) + '°';
    document.getElementById('rotation-3d-y').value = r3.y;
    document.getElementById('rotation-3d-y-value').textContent = formatValue(r3.y) + '°';
    document.getElementById('rotation-3d-z').value = r3.z;
    document.getElementById('rotation-3d-z-value').textContent = formatValue(r3.z) + '°';

    updateCanvas();
}

function handleFiles(files) {
    // Process files sequentially to handle duplicates one at a time
    processFilesSequentially(Array.from(files).filter(f => f.type.startsWith('image/')));
}

// Handle files from desktop app (receives array of {dataUrl, name})
function handleFilesFromDesktop(filesData) {
    processDesktopFilesSequentially(filesData);
}

async function processDesktopFilesSequentially(filesData) {
    for (const fileData of filesData) {
        await processDesktopImageFile(fileData);
    }
}

// Import screenshots via Tauri native file dialog
async function importScreenshotsFromTauri() {
    if (!window.__TAURI__) return;
    try {
        const selected = await window.__TAURI__.dialog.open({
            multiple: true,
            filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }]
        });
        if (!selected) return;
        const paths = Array.isArray(selected) ? selected : [selected];
        for (const filePath of paths) {
            const bytes = await window.__TAURI__.fs.readFile(filePath);
            const blob = new Blob([bytes]);
            const dataUrl = await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.readAsDataURL(blob);
            });
            const name = filePath.split(/[\\/]/).pop();
            await handleFilesFromDesktop([{ dataUrl, name }]);
        }
    } catch (err) {
        console.error('Tauri import error:', err);
    }
}

async function processDesktopImageFile(fileData) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = async () => {
            // Detect device type based on dimensions
            const deviceType = detectDeviceTypeFromDimensions(img.width, img.height);

            // Detect language from filename
            const detectedLang = toBCP47Locale(detectLanguageFromFilename(fileData.name));

            // Check if this is a localized version of an existing screenshot
            const existingIndex = findScreenshotByBaseFilename(fileData.name);

            if (existingIndex !== -1) {
                // Found a screenshot with matching base filename
                const existingScreenshot = state.screenshots[existingIndex];
                const hasExistingLangImage = existingScreenshot.localizedImages?.[detectedLang]?.image;

                if (hasExistingLangImage) {
                    // There's already an image for this language - show dialog
                    const choice = await showDuplicateDialog({
                        existingIndex: existingIndex,
                        detectedLang: detectedLang,
                        newImage: img,
                        newSrc: fileData.dataUrl,
                        newName: fileData.name
                    });

                    if (choice === 'replace') {
                        addLocalizedImage(existingIndex, detectedLang, img, fileData.dataUrl, fileData.name);
                    } else if (choice === 'create') {
                        createNewScreenshot(img, fileData.dataUrl, fileData.name, detectedLang, deviceType);
                    }
                } else {
                    // No image for this language yet - just add it silently
                    addLocalizedImage(existingIndex, detectedLang, img, fileData.dataUrl, fileData.name);
                }
            } else {
                createNewScreenshot(img, fileData.dataUrl, fileData.name, detectedLang, deviceType);
            }

            // Update 3D texture if in 3D mode
            const ss = getScreenshotSettings();
            if (ss.use3D && typeof updateScreenTexture === 'function') {
                updateScreenTexture(getActivePlacement());
            }
            updateCanvas();
            resolve();
        };
        img.src = fileData.dataUrl;
    });
}

async function processFilesSequentially(files) {
    for (const file of files) {
        await processImageFile(file);
    }
}

async function processImageFile(file) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = async (e) => {
            const img = new Image();
            img.onload = async () => {
                // Detect device type based on dimensions
                const deviceType = detectDeviceTypeFromDimensions(img.width, img.height);

                // Detect language from filename
                const detectedLang = toBCP47Locale(detectLanguageFromFilename(file.name));

                // Check if this is a localized version of an existing screenshot
                const existingIndex = findScreenshotByBaseFilename(file.name);

                if (existingIndex !== -1) {
                    // Found a screenshot with matching base filename
                    const existingScreenshot = state.screenshots[existingIndex];
                    const hasExistingLangImage = existingScreenshot.localizedImages?.[detectedLang]?.image;

                    if (hasExistingLangImage) {
                        // There's already an image for this language - show dialog
                        const choice = await showDuplicateDialog({
                            existingIndex: existingIndex,
                            detectedLang: detectedLang,
                            newImage: img,
                            newSrc: e.target.result,
                            newName: file.name
                        });

                        if (choice === 'replace') {
                            addLocalizedImage(existingIndex, detectedLang, img, e.target.result, file.name);
                        } else if (choice === 'create') {
                            createNewScreenshot(img, e.target.result, file.name, detectedLang, deviceType);
                        }
                        // 'ignore' does nothing
                    } else {
                        // No image for this language yet - just add it silently
                        addLocalizedImage(existingIndex, detectedLang, img, e.target.result, file.name);
                    }
                } else {
                    // No duplicate - create new screenshot
                    createNewScreenshot(img, e.target.result, file.name, detectedLang, deviceType);
                }

                // Update 3D texture if in 3D mode
                const ss = getScreenshotSettings();
                if (ss.use3D && typeof updateScreenTexture === 'function') {
                    updateScreenTexture(getActivePlacement());
                }
                updateCanvas();
                resolve();
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

function createNewScreenshot(img, src, name, lang, deviceType) {
    const placement = createPlacement(state.outputDevice);
    let shotOrientation = getGroupOrientation();
    if (state.outputDevice === 'iphone-duo') {
        // Duo defaults: folded capture -> portrait, unfolded capture -> landscape.
        shotOrientation = (img && isDuoFoldedThumbSize(img.width, img.height)) ? 'portrait' : 'landscape';
    }
    const localizedImages = {};
    if (img && src) {
        const cap = ensureCapture(lang || 'en-US', src, name, img);
        if (cap) placement.captures[lang || 'en-US'] = cap.id;
        localizedImages[lang || 'en-US'] = {
            image: img,
            src: src,
            name: name
        };
    }

    // Auto-add language to project if not already present
    if (lang && !state.projectLanguages.includes(lang)) {
        addProjectLanguage(lang);
    }

    const textDefaults = normalizeTextSettings(state.defaults.text);
    state.defaults.text = textDefaults;

    // Each screenshot gets its own copy of all settings from defaults
    state.screenshots.push({
        image: img || null, // Keep for legacy compatibility
        name: name || t('Blank Screen'),
        deviceType: deviceType,
        orientation: shotOrientation, // Per-screenshot canvas orientation
        devices: [placement],
        localizedImages: localizedImages,
        background: JSON.parse(JSON.stringify(state.defaults.background)),
        screenshot: placement.screenshot, // Legacy compat alias (same object)
        text: JSON.parse(JSON.stringify(textDefaults)),
        elements: JSON.parse(JSON.stringify(state.defaults.elements || [])),
        popouts: placement.popouts, // Legacy compat alias (same array)
        // Legacy overrides for backwards compatibility
        overrides: {}
    });

    updateScreenshotList();
    if (state.screenshots.length === 1) {
        state.selectedIndex = 0;
        // Show Magical Titles tooltip hint for first screenshot
        setTimeout(() => showMagicalTitlesTooltip(), 500);
    }
}

let draggedScreenshotIndex = null;

// Live sidebar thumbnails: every row's canvas mirrors what the centre
// canvas composites (background, device placements, 3D models, text) via
// renderScreenshotToCanvas. Refreshes are debounced so canvas drags don't
// re-render thumbnails every frame.
function scheduleThumbnailRefresh(selectedOnly = false) {
    if (_thumbRefreshTimer) {
        // A full pass was requested while this timer is pending → run all
        // rows. A selected-only request keeps the pending (possibly full)
        // plan as it is.
        if (!selectedOnly) _thumbRefreshSelectedOnly = false;
        return;
    }
    _thumbRefreshSelectedOnly = !!selectedOnly;
    _thumbRefreshTimer = setTimeout(() => {
        _thumbRefreshTimer = null;
        // A drag owns the main thread and the shared three.js state —
        // re-rendering thumbnails mid-drag (full-res 3D composites per
        // row) both stutters the drag and can jolt the device pose.
        if (typeof window.__isUiDragActive === 'function' && window.__isUiDragActive()) {
            const again = _thumbRefreshSelectedOnly;
            _thumbRefreshSelectedOnly = false;
            scheduleThumbnailRefresh(again);
            return;
        }
        const selectedOnlyRun = _thumbRefreshSelectedOnly;
        _thumbRefreshSelectedOnly = false;
        refreshScreenshotThumbnails(selectedOnlyRun);
    }, 350);
}

// Per-shot cached thumbnail canvas: rebuilt rows blit from it instantly,
// so selecting another card never flashes the thumbnails.
const _thumbCanvasCache = new WeakMap();

// Popover-sized thumbnails for the preview strip, produced ALONGSIDE the
// sidebar thumbnails (refreshScreenshotThumbnails) so opening the popover
// is instant — no per-click full-res rendering. Keyed 'pop|'+thumbCacheKey.
const POPOVER_THUMB_H = 240;
// Must match `.preview-popover-strip { gap: 6px }` in styles.css.
const POPOVER_THUMB_GAP = 6;
const _popoverThumbCache = new Map();

// CSS size of one preview-strip tile for the given shot canvas dims.
// Portrait tiles keep the full 240px height. Landscape tiles are scaled
// down so their long edge equals three portrait short edges + two gaps —
// one landscape tile lines up with three portrait tiles side by side.
function popoverTileCssSize(dims) {
    const portraitShort = Math.max(60,
        Math.round(POPOVER_THUMB_H * Math.min(dims.width, dims.height) / Math.max(dims.width, dims.height)));
    if (dims.width <= dims.height) {
        return { width: portraitShort, height: POPOVER_THUMB_H };
    }
    const width = 3 * portraitShort + 2 * POPOVER_THUMB_GAP;
    let height = Math.max(1, Math.round(width * dims.height / dims.width));
    // Keep the height even: the strip centers tiles in a 240px row, so an
    // odd height puts the top edge on a half CSS pixel. WebKit snaps its
    // rounded clip to whole CSS pixels and then clips the top device-pixel
    // row, leaving a white seam just inside the ring.
    if (height > 1) height += height % 2;
    return { width, height };
}

function downscaleCanvas(src, tw, th) {
    // High-ratio single-step drawImage downscales look soft; halving in
    // steps keeps thumbnails crisp.
    let cur = src;
    let cw = cur.width;
    let ch = cur.height;
    while (cw / 2 >= tw && ch / 2 >= th && cw > 2 && ch > 2) {
        const half = document.createElement('canvas');
        half.width = Math.max(tw, Math.floor(cw / 2));
        half.height = Math.max(th, Math.floor(ch / 2));
        const hctx = half.getContext('2d');
        hctx.imageSmoothingEnabled = true;
        hctx.imageSmoothingQuality = 'high';
        hctx.drawImage(cur, 0, 0, half.width, half.height);
        cur = half;
        cw = half.width;
        ch = half.height;
    }
    const out = document.createElement('canvas');
    out.width = tw;
    out.height = th;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(cur, 0, 0, tw, th);
    return out;
}

function stashPopoverThumb(keyBase, srcCanvas, dims) {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const { width: pw, height: ph } = popoverTileCssSize(dims);
    const pkey = 'pop|' + keyBase;
    let pcv = _popoverThumbCache.get(pkey);
    if (!pcv) {
        pcv = document.createElement('canvas');
        pcv.width = Math.round(pw * dpr);
        pcv.height = Math.round(ph * dpr);
        _popoverThumbCache.set(pkey, pcv);
    }
    const stepped = downscaleCanvas(srcCanvas, pcv.width, pcv.height);
    const pctx = pcv.getContext('2d');
    pctx.clearRect(0, 0, pcv.width, pcv.height);
    pctx.drawImage(stepped, 0, 0);
}

// --- Persisted thumbnails (IndexedDB 'thumbs' store) -------------------
// The full-pipeline render needs capture images + frame PNGs, which load
// ASYNC after a fresh launch — the first render pass ran too early and
// the rows stayed blank until clicked. Persisting the last good thumb
// per shot lets the next launch paint instantly.
function thumbCacheKey(shot) {
    if (!shot) return null;
    // shot.orientation is part of the key: flipping the canvas orientation
    // must invalidate the cached (and IndexedDB) thumbnail.
    const parts = (shot.devices || []).map(d => {
        const caps = d.captures ? Object.values(d.captures).join('+') : '-';
        const s = d.screenshot || {};
        return `${caps}|${d.renderMode || 'model'}|${d.deviceClass || ''}|${s.orientation || ''}|${Math.round(s.scale || 0)}|${Math.round(s.rotation || 0)}`;
    });
    return `v1|${shot.orientation || ''}|duo:${getDuoFoldedForShot(shot) ? 'F' : 'U'}|${shot.id || shot.name || 'shot'}|${parts.join(';')}`;
}

function idbSaveThumb(key, dataUrl) {
    if (!db || !key || !dataUrl) return;
    try {
        const tx = db.transaction(THUMBS_STORE, 'readwrite');
        // The store uses out-of-line keys: the key is the second argument
        tx.objectStore(THUMBS_STORE).put({ key, data: dataUrl }, key);
    } catch (e) { /* best-effort */ }
}

function idbLoadThumb(key) {
    return new Promise((resolve) => {
        if (!db || !key) return resolve(null);
        try {
            const tx = db.transaction(THUMBS_STORE, 'readonly');
            const req = tx.objectStore(THUMBS_STORE).get(key);
            req.onsuccess = () => resolve((req.result && req.result.data) || null);
            req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
    });
}

// Paint a persisted thumb into a row canvas once it arrives (guarded by
// key + liveness so a rebuilt row can't be overwritten by stale data)
function hydrateThumbFromIdb(cv, key) {
    if (!cv || !key) return;
    cv._thumbKey = key;
    idbLoadThumb(key).then(data => {
        if (!data || !cv.isConnected || cv._thumbKey !== key) return;
        const im = new Image();
        im.onload = () => {
            if (!cv.isConnected || cv._thumbKey !== key) return;
            cv.width = im.width;
            cv.height = im.height;
            const c2 = cv.getContext('2d');
            c2.drawImage(im, 0, 0);
        };
        im.src = data;
    });
}

function cachedThumbCanvas(shot, dims) {
    let cv = _thumbCanvasCache.get(shot);
    const wantW = 132;
    const wantH = Math.max(1, Math.round(132 * dims.height / dims.width));
    if (!cv) {
        cv = document.createElement('canvas');
        cv.width = wantW;
        cv.height = wantH;
        _thumbCanvasCache.set(shot, cv);
    } else if (cv.width !== wantW || cv.height !== wantH) {
        // Orientation flipped: resizing also clears the stale painting.
        cv.width = wantW;
        cv.height = wantH;
    }
    return cv;
}

function refreshScreenshotThumbnails(selectedOnly = false) {
    const thumbs = document.querySelectorAll('.screenshot-thumb-canvas');
    if (!thumbs.length) return;
    const off = document.createElement('canvas');
    const offCtx = off.getContext('2d');
    const main = document.getElementById('preview-canvas');
    thumbs.forEach(cv => {
        try {
            const src = cv._thumbSource || state.screenshots;
            const idx = cv._thumbIndex;
            const dims = cv._thumbDims;
            const shot = src[idx];
            if (idx == null || !shot || !dims) return;
            const key = thumbCacheKey(shot);
            cv._thumbKey = key;
            const isActive = !cv._thumbSource && idx === state.selectedIndex;
            // Live path for the SELECTED row: copy straight from the main
            // canvas — it already holds the exact composition, so this is
            // a cheap drawImage with no extra 3D render.
            if (selectedOnly !== false && isActive && main.width > 0) {
                const w = cachedThumbCanvas(shot, dims).width;
                const h = cachedThumbCanvas(shot, dims).height;
                cv.width = w; cv.height = h;
                const c2 = cv.getContext('2d');
                c2.imageSmoothingEnabled = true;
                if ('imageSmoothingQuality' in c2) c2.imageSmoothingQuality = 'high';
                c2.drawImage(main, 0, 0, w, h);
                stashPopoverThumb(key, main, dims); // preview strip cache
                idbSaveThumb(key, cv.toDataURL('image/png'));
                return;
            }
            if (selectedOnly === true && !isActive) return; // not this row
            // Full pipeline render (real content change on this row)
            renderScreenshotToCanvas(idx, off, offCtx, dims, 1, src, cv._thumbDevice);
            stashPopoverThumb(key, off, dims);    // preview strip cache
            const cached = cachedThumbCanvas(shot, dims);
            const cc = cached.getContext('2d');
            cc.imageSmoothingEnabled = true;
            if ('imageSmoothingQuality' in cc) cc.imageSmoothingQuality = 'high';
            cc.clearRect(0, 0, cached.width, cached.height);
            cc.drawImage(off, 0, 0, cached.width, cached.height);
            cv.width = cached.width;
            cv.height = cached.height;
            const c2 = cv.getContext('2d');
            c2.imageSmoothingEnabled = true;
            if ('imageSmoothingQuality' in c2) c2.imageSmoothingQuality = 'high';
            c2.drawImage(cached, 0, 0);
            idbSaveThumb(key, cv.toDataURL('image/png'));
        } catch (e) { /* keep the previous frame on transient failures */ }
    });
}

// Rebuilt rows restore the last rendered thumb synchronously — no flash.
function paintCachedThumb(cv, shot) {
    if (!cv || !shot) return;
    const cached = _thumbCanvasCache.get(shot);
    if (!cached) return;
    cv.width = cached.width;
    cv.height = cached.height;
    const c2 = cv.getContext('2d');
    c2.drawImage(cached, 0, 0);
}

function updateScreenshotList(selectionOnlyRefresh = false) {
    screenshotList.innerHTML = '';
    // Group-aware list title, e.g. "Screenshots · iPad 13""
    const titleEl = document.getElementById('screenshots-title');
    if (titleEl) {
        const devName = currentDeviceDisplayName();
        titleEl.textContent = devName ? t('Screenshots') + ' · ' + devName : t('Screenshots');
    }
    const isEmpty = state.screenshots.length === 0;
    noScreenshot.style.display = isEmpty ? 'block' : 'none';
    if (typeof updateCanvasEmptyState === 'function') updateCanvasEmptyState();

    // Disable right sidebar and the export window entry when no screenshots
    const rightSidebar = document.querySelector('.sidebar-right');
    if (rightSidebar) rightSidebar.classList.toggle('disabled', isEmpty);
    const exportBtn = document.getElementById('export-project-btn');
    if (exportBtn) { exportBtn.disabled = isEmpty; exportBtn.style.opacity = isEmpty ? '0.4' : ''; exportBtn.style.pointerEvents = isEmpty ? 'none' : ''; }

    // Show transfer mode hint if active
    if (state.transferTarget !== null && state.screenshots.length > 1) {
        const hint = document.createElement('div');
        hint.className = 'transfer-hint';
        hint.innerHTML = `
            <span>${t('Select a screenshot to copy style from')}</span>
            <button class="transfer-cancel">${t('Cancel')}</button>
        `;
        hint.querySelector('.transfer-cancel').addEventListener('click', cancelTransfer);
        screenshotList.appendChild(hint);
    }

    // A pure selection change only needs the active row refreshed from the
    // main canvas (scheduled by updateCanvas); full 3D re-renders of every
    // row are expensive.
    if (!selectionOnlyRefresh) scheduleThumbnailRefresh();

    state.screenshots.forEach((screenshot, index) => {
        const item = document.createElement('div');
        item._screenshot = screenshot;
        const isTransferTarget = state.transferTarget === index;
        const isTransferMode = state.transferTarget !== null;
        item.className = 'screenshot-item' +
            (index === state.selectedIndex && !galleryActive ? ' selected' : '') +
            (isTransferTarget ? ' transfer-target' : '') +
            (isTransferMode && !isTransferTarget ? ' transfer-source-option' : '');

        // Enable drag and drop (disabled in transfer mode)
        if (!isTransferMode) {
            item.draggable = true;
            item.dataset.index = index;
        }

        // Show different UI in transfer mode
        const buttonsHtml = isTransferMode ? '' : `
            <div class="screenshot-menu-wrapper">
                <button class="screenshot-menu-btn" data-index="${index}" title="${t('More options')}">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <circle cx="12" cy="5" r="2"/>
                        <circle cx="12" cy="12" r="2"/>
                        <circle cx="12" cy="19" r="2"/>
                    </svg>
                </button>
                <div class="screenshot-menu" data-index="${index}">
                    <button class="screenshot-menu-item screenshot-translations" data-index="${index}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2v3M22 22l-5-10-5 10M14 18h6"/>
                        </svg>
                        ${t('Manage Translations...')}
                    </button>
                    <button class="screenshot-menu-item screenshot-replace" data-index="${index}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
                            <polyline points="17 8 12 3 7 8"/>
                            <line x1="12" y1="3" x2="12" y2="15"/>
                        </svg>
                        ${t('Replace Screenshot...')}
                    </button>
                    <button class="screenshot-menu-item screenshot-transfer" data-index="${index}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="9" y="9" width="13" height="13" rx="2"/>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                        </svg>
                        ${t('Copy style from...')}
                    </button>
                    <button class="screenshot-menu-item screenshot-apply-all" data-index="${index}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="9" y="9" width="13" height="13" rx="2"/>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                            <path d="M14 14l2 2 4-4"/>
                        </svg>
                        ${t('Apply style to all...')}
                    </button>
                    <button class="screenshot-menu-item screenshot-duplicate" data-index="${index}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="9" y="9" width="13" height="13" rx="2"/>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                        </svg>
                        ${t('Duplicate')}
                    </button>
                    <button class="screenshot-menu-item screenshot-delete danger" data-index="${index}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M18 6L6 18M6 6l12 12"/>
                        </svg>
                        ${t('Remove')}
                    </button>
                </div>
            </div>
        `;

        // Live thumbnail: a canvas that mirrors the centre composition
        const thumbHtml = `<span class="screenshot-thumb-frame"><canvas class="screenshot-thumb screenshot-thumb-canvas" width="132" height="286"></canvas></span>`;

        item.innerHTML = `
            <div class="drag-handle">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="9" cy="6" r="2"/><circle cx="15" cy="6" r="2"/>
                    <circle cx="9" cy="12" r="2"/><circle cx="15" cy="12" r="2"/>
                    <circle cx="9" cy="18" r="2"/><circle cx="15" cy="18" r="2"/>
                </svg>
            </div>
            ${thumbHtml}
            <div class="screenshot-info">
                <div class="screenshot-name" data-no-i18n>${escapeHtmlText(screenshotListTitle(screenshot))}</div>
            </div>
            ${buttonsHtml}
        `;

        const thumbCanvas = item.querySelector('.screenshot-thumb-canvas');
        if (thumbCanvas) {
            thumbCanvas._thumbIndex = index;
            // Per-screenshot oriented dims (not the selected shot's!)
            thumbCanvas._thumbDims = shotThumbCanvasDimensions(screenshot);
            thumbCanvas._thumbDevice = state.outputDevice;
            paintCachedThumb(thumbCanvas, screenshot);  // already per-shot oriented
            hydrateThumbFromIdb(thumbCanvas, thumbCacheKey(screenshot));
        }
        markDuoFoldedThumb(item.querySelector('.screenshot-thumb'), screenshot);

        // Drag and drop handlers
        item.addEventListener('dragstart', (e) => {
            draggedScreenshotIndex = index;
            item.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
        });

        item.addEventListener('dragend', () => {
            item.classList.remove('dragging');
            draggedScreenshotIndex = null;
            // Remove all drag-over states
            document.querySelectorAll('.screenshot-item.drag-insert-after, .screenshot-item.drag-insert-before').forEach(el => {
                el.classList.remove('drag-insert-after', 'drag-insert-before');
            });
        });

        item.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (draggedScreenshotIndex !== null && draggedScreenshotIndex !== index) {
                // Determine if cursor is in top or bottom half
                const rect = item.getBoundingClientRect();
                const midpoint = rect.top + rect.height / 2;
                const isAbove = e.clientY < midpoint;

                // Clear all indicators first
                document.querySelectorAll('.screenshot-item.drag-insert-after, .screenshot-item.drag-insert-before').forEach(el => {
                    el.classList.remove('drag-insert-after', 'drag-insert-before');
                });

                // Show line on the item AFTER which the drop will occur
                if (isAbove && index === 0) {
                    // Dropping before the first item - show line above it
                    item.classList.add('drag-insert-before');
                } else if (isAbove && index > 0) {
                    // Dropping before this item = after the previous item
                    const items = screenshotList.querySelectorAll('.screenshot-item');
                    const prevItem = items[index - 1];
                    if (prevItem && !prevItem.classList.contains('dragging')) {
                        prevItem.classList.add('drag-insert-after');
                    }
                } else if (!isAbove) {
                    // Dropping after this item
                    item.classList.add('drag-insert-after');
                }
            }
        });

        item.addEventListener('dragleave', () => {
            // Don't remove here - let dragover on other items handle it
        });

        item.addEventListener('drop', (e) => {
            e.preventDefault();

            // Determine drop position based on cursor
            const rect = item.getBoundingClientRect();
            const midpoint = rect.top + rect.height / 2;
            const dropAbove = e.clientY < midpoint;

            document.querySelectorAll('.screenshot-item.drag-insert-after, .screenshot-item.drag-insert-before').forEach(el => {
                el.classList.remove('drag-insert-after', 'drag-insert-before');
            });

            if (draggedScreenshotIndex !== null && draggedScreenshotIndex !== index) {
                // Calculate target index based on drop position
                let targetIndex = dropAbove ? index : index + 1;

                // Adjust if dragging from before the target
                if (draggedScreenshotIndex < targetIndex) {
                    targetIndex--;
                }

                // Reorder screenshots
                const draggedItem = state.screenshots[draggedScreenshotIndex];
                state.screenshots.splice(draggedScreenshotIndex, 1);
                state.screenshots.splice(targetIndex, 0, draggedItem);

                // Update selected index to follow the selected item
                if (state.selectedIndex === draggedScreenshotIndex) {
                    state.selectedIndex = targetIndex;
                } else if (draggedScreenshotIndex < state.selectedIndex && targetIndex >= state.selectedIndex) {
                    state.selectedIndex--;
                } else if (draggedScreenshotIndex > state.selectedIndex && targetIndex <= state.selectedIndex) {
                    state.selectedIndex++;
                }

                updateScreenshotList();
                updateCanvas();
            }
        });

        item.addEventListener('click', (e) => {
            if (e.target.closest('.screenshot-menu-wrapper') || e.target.closest('.drag-handle')) {
                return;
            }

            // Handle transfer mode click
            if (state.transferTarget !== null) {
                if (index !== state.transferTarget) {
                    // Transfer style from clicked screenshot to target
                    transferStyle(index, state.transferTarget);
                }
                return;
            }

            // Normal selection — also leaves the Account page (a screenshot
            // card click should show that screenshot on the canvas).
            if (accountPageActive) setAccountPage(false);
            state.selectedIndex = index;
            resetSelectionContext();
            updateScreenshotList(true);
            // Sync all UI with current screenshot's settings
            syncUIWithState();
            updateGradientStopsUI();
            // Update 3D texture if in 3D mode
            const ss = getScreenshotSettings();
            if (ss.use3D && typeof updateScreenTexture === 'function') {
                updateScreenTexture(getActivePlacement());
            }
            updateCanvas({ skipStateSave: true });
        });

        // Menu button handler
        const menuBtn = item.querySelector('.screenshot-menu-btn');
        const menu = item.querySelector('.screenshot-menu');
        if (menuBtn && menu) {
            menuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                // Close all other menus first
                document.querySelectorAll('.screenshot-menu.open').forEach(m => {
                    if (m !== menu) {
                        m.classList.remove('open', 'context-open');
                        m.style.left = '';
                        m.style.top = '';
                    }
                });
                const willOpen = !menu.classList.contains('open');
                menu.classList.remove('context-open');
                menu.style.left = '';
                menu.style.top = '';
                if (willOpen) {
                    // Fixed coordinates: overlays everything, never clipped
                    // or covered by the sidebar's later siblings
                    menu.classList.add('context-open');
                    const r = menuBtn.getBoundingClientRect();
                    const menuW = menu.offsetWidth || 210;
                    const left = Math.max(8, r.right - menuW);
                    let top = r.bottom + 4;
                    const h = menu.offsetHeight;
                    if (top + h > window.innerHeight - 8) {
                        top = Math.max(8, r.top - h - 4);
                    }
                    menu.style.left = left + 'px';
                    menu.style.top = top + 'px';
                }
                menu.classList.toggle('open');
            });

            // Right-click opens the same menu as a macOS context menu at the cursor
            item.addEventListener('contextmenu', (e) => {
                if (isTransferMode || !menu) return;
                e.preventDefault();
                // Close all other menus first
                document.querySelectorAll('.screenshot-menu.open').forEach(m => {
                    if (m !== menu) {
                        m.classList.remove('open', 'context-open');
                        m.style.left = '';
                        m.style.top = '';
                    }
                });
                menu.classList.add('context-open');
                // Position at the cursor, clamped to the viewport
                const x = Math.max(8, Math.min(e.clientX, window.innerWidth - 228));
                const y = Math.max(8, Math.min(e.clientY, window.innerHeight - 210));
                menu.style.left = x + 'px';
                menu.style.top = y + 'px';
                menu.classList.add('open');
            });
        }

        // Manage Translations button handler
        const translationsBtn = item.querySelector('.screenshot-translations');
        if (translationsBtn) {
            translationsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu?.classList.remove('open');
                openScreenshotTranslationsModal(index);
            });
        }

        // Replace button handler
        const replaceBtn = item.querySelector('.screenshot-replace');
        if (replaceBtn) {
            replaceBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu?.classList.remove('open');
                replaceScreenshot(index);
            });
        }

        // Transfer button handler
        const transferBtn = item.querySelector('.screenshot-transfer');
        if (transferBtn) {
            transferBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu?.classList.remove('open');
                state.transferTarget = index;
                updateScreenshotList();
            });
        }

        // Apply style to all button handler
        const applyAllBtn = item.querySelector('.screenshot-apply-all');
        if (applyAllBtn) {
            applyAllBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu?.classList.remove('open');
                showApplyStyleModal(index);
            });
        }

        const duplicateBtn = item.querySelector('.screenshot-duplicate');
        if (duplicateBtn) {
            duplicateBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu?.classList.remove('open');
                duplicateScreenshot(index);
            });
        }

        // Delete button handler
        const deleteBtn = item.querySelector('.screenshot-delete');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                menu?.classList.remove('open');
                // Release the shot's capture references first so pool
                // entries with no remaining placement are dropped
                const shot = state.screenshots[index];
                const slotIds = new Set();
                (shot?.devices || []).forEach(d =>
                    Object.values(d.captures || {}).forEach(cid => slotIds.add(cid)));
                state.screenshots.splice(index, 1);
                slotIds.forEach(releaseCapture);
                if (state.selectedIndex >= state.screenshots.length) {
                    state.selectedIndex = Math.max(0, state.screenshots.length - 1);
                }
                updateScreenshotList();
                syncUIWithState();
                updateGradientStopsUI();
                updateCanvas();
            });
        }

        screenshotList.appendChild(item);
    });

    // Hide add buttons during transfer mode
    const addButtonsContainer = document.querySelector('.sidebar-add-buttons');
    if (addButtonsContainer) {
        addButtonsContainer.style.display = state.transferTarget === null ? '' : 'none';
    }

    // Update project selector to reflect current screenshot count
    updateProjectSelector();
    gallerySaveSidebarCountsCache();
}

function cancelTransfer() {
    state.transferTarget = null;
    updateScreenshotList();
}

function transferStyle(sourceIndex, targetIndex) {
    const source = state.screenshots[sourceIndex];
    const target = state.screenshots[targetIndex];

    if (!source || !target) {
        state.transferTarget = null;
        updateScreenshotList();
        return;
    }

    // Deep copy background settings
    target.background = JSON.parse(JSON.stringify(source.background));
    // Handle background image separately (not JSON serializable)
    if (source.background.image) {
        target.background.image = source.background.image;
    }

    // Deep copy screenshot settings into the placement (alias kept in sync)
    const targetPlacement = getActivePlacement(target);
    if (targetPlacement) {
        targetPlacement.screenshot = JSON.parse(JSON.stringify(source.screenshot));
        target.screenshot = targetPlacement.screenshot;
    } else {
        target.screenshot = JSON.parse(JSON.stringify(source.screenshot));
    }

    // Copy text styling but preserve actual text content
    const targetHeadlines = target.text.headlines;
    const targetSubheadlines = target.text.subheadlines;
    target.text = JSON.parse(JSON.stringify(source.text));
    // Restore original text content
    target.text.headlines = targetHeadlines;
    target.text.subheadlines = targetSubheadlines;

    // Deep copy elements (reconstruct Image objects for graphics and icons)
    target.elements = (source.elements || []).map(el => {
        const copy = JSON.parse(JSON.stringify({ ...el, image: undefined }));
        if (el.type === 'graphic' && el.image) {
            copy.image = el.image;
        } else if (el.type === 'icon' && el.image) {
            copy.image = el.image;
        }
        copy.id = crypto.randomUUID();
        return copy;
    });

    // Explicitly skip popouts — crop regions are specific to each screenshot's source image

    // Reset transfer mode
    state.transferTarget = null;

    // Update UI
    updateScreenshotList();
    syncUIWithState();
    updateGradientStopsUI();
    updateCanvas();
}

// Track which screenshot to apply style from
let applyStyleSourceIndex = null;

function showApplyStyleModal(sourceIndex) {
    applyStyleSourceIndex = sourceIndex;
    document.getElementById('apply-style-modal').classList.add('visible');
}

function applyStyleToAll() {
    if (applyStyleSourceIndex === null) return;

    const source = state.screenshots[applyStyleSourceIndex];
    if (!source) {
        applyStyleSourceIndex = null;
        return;
    }

    // Apply style to all other screenshots
    state.screenshots.forEach((target, index) => {
        if (index === applyStyleSourceIndex) return; // Skip source

        // Deep copy background settings
        target.background = JSON.parse(JSON.stringify(source.background));
        // Handle background image separately (not JSON serializable)
        if (source.background.image) {
            target.background.image = source.background.image;
        }

        // Deep copy screenshot settings into the placement (alias kept in sync)
        const targetPlacement = getActivePlacement(target);
        if (targetPlacement) {
            targetPlacement.screenshot = JSON.parse(JSON.stringify(source.screenshot));
            target.screenshot = targetPlacement.screenshot;
        } else {
            target.screenshot = JSON.parse(JSON.stringify(source.screenshot));
        }

        // Copy text styling but preserve actual text content
        const targetHeadlines = target.text.headlines;
        const targetSubheadlines = target.text.subheadlines;
        target.text = JSON.parse(JSON.stringify(source.text));
        // Restore original text content
        target.text.headlines = targetHeadlines;
        target.text.subheadlines = targetSubheadlines;

        // Deep copy elements
        target.elements = (source.elements || []).map(el => {
            const copy = JSON.parse(JSON.stringify({ ...el, image: undefined }));
            if (el.type === 'graphic' && el.image) {
                copy.image = el.image;
            }
            copy.id = crypto.randomUUID();
            return copy;
        });

        // Explicitly skip popouts — crop regions are specific to each screenshot's source image
    });

    applyStyleSourceIndex = null;

    // Update UI
    updateScreenshotList();
    syncUIWithState();
    updateGradientStopsUI();
    updateCanvas();
}

// Replace screenshot image via file picker
function replaceScreenshot(index) {
    const screenshot = state.screenshots[index];
    if (!screenshot) return;

    // Create a hidden file input
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';
    document.body.appendChild(fileInput);

    fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) {
            document.body.removeChild(fileInput);
            return;
        }

        const reader = new FileReader();
        reader.onload = (event) => {
            const img = new Image();
            img.onload = () => {
                // Get the current language
                const lang = state.currentLanguage;

                // Update the localized image for the current language
                if (!screenshot.localizedImages) {
                    screenshot.localizedImages = {};
                }

                screenshot.localizedImages[lang] = {
                    image: img,
                    src: event.target.result,
                    name: file.name
                };

                // Also update legacy image field for compatibility
                screenshot.image = img;

                // Update displays
                updateScreenshotList();
                updateCanvas();
                saveState();
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(file);

        document.body.removeChild(fileInput);
    });

    // Trigger file dialog
    fileInput.click();
}

function updateGradientStopsUI() {
    const container = document.getElementById('gradient-stops');
    container.innerHTML = '';

    const bg = getBackground();
    bg.gradient.stops.forEach((stop, index) => {
        const div = document.createElement('div');
        div.className = 'gradient-stop';
        div.innerHTML = `
            <input type="color" value="${stop.color}" data-stop="${index}">
            <input type="number" value="${stop.position}" min="0" max="100" data-stop="${index}">
            <span>%</span>
            ${index > 1 ? `<button class="screenshot-delete" data-stop="${index}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
            </button>` : ''}
        `;

        div.querySelector('input[type="color"]').addEventListener('input', (e) => {
            const currentBg = getBackground();
            currentBg.gradient.stops[index].color = e.target.value;
            // Deselect preset when manually changing colors
            document.querySelectorAll('.preset-swatch').forEach(s => s.classList.remove('selected'));
            updateCanvas();
        });

        div.querySelector('input[type="number"]').addEventListener('input', (e) => {
            const currentBg = getBackground();
            currentBg.gradient.stops[index].position = parseInt(e.target.value);
            // Deselect preset when manually changing positions
            document.querySelectorAll('.preset-swatch').forEach(s => s.classList.remove('selected'));
            updateCanvas();
        });

        const deleteBtn = div.querySelector('.screenshot-delete');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => {
                const currentBg = getBackground();
                currentBg.gradient.stops.splice(index, 1);
                // Deselect preset when deleting a stop
                document.querySelectorAll('.preset-swatch').forEach(s => s.classList.remove('selected'));
                updateGradientStopsUI();
                updateCanvas();
            });
        }

        container.appendChild(div);
    });
}

function baseDeviceDimensionsFor(device, shot) {
    if (device === 'custom') return { width: state.customWidth, height: state.customHeight };
    if (device === 'iphone-duo') {
        // The canvas must equal the App Store screenshot size for the Duo
        // screen (ASC upload is validated against it): 1398×2034 folded,
        // 2853×2007 unfolded. (Was the frame's outer 1574×2194 / 2247×3093
        // which is NOT an accepted upload size.)
        return getDuoFoldedForShot(shot)
            ? { width: 1398, height: 2034 }
            : { width: 2853, height: 2007 };
    }
    return deviceDimensions[device];
}

function dimensionsOrientation(dims) {
    return dims && dims.width > dims.height ? 'landscape' : 'portrait';
}

// Canvas orientation is per device group. Groups saved before orientation
// existed (or package groups without one) keep their natural orientation;
// newly created groups explicitly start in portrait.
function getGroupOrientation(device = state.outputDevice) {
    const stored = state.deviceGroups?.[device]?.orientation;
    if (stored === 'portrait' || stored === 'landscape') return stored;
    if (device === 'iphone-duo') return getDuoFoldedForShot(getCurrentScreenshot()) ? 'portrait' : 'landscape';
    const base = baseDeviceDimensionsFor(device) || deviceDimensions['iphone-di-large'];
    return dimensionsOrientation(base);
}

function getCanvasOrientation() {
    // Per-screenshot orientation: each screenshot carries its own; the
    // group orientation is the fallback/default
    const shot = getCurrentScreenshot();
    if (shot && (shot.orientation === 'portrait' || shot.orientation === 'landscape')) {
        return shot.orientation;
    }
    return getGroupOrientation();
}

function orientedCanvasDimensions(baseDims, orientation) {
    if (!baseDims) return baseDims;
    if (orientation !== dimensionsOrientation(baseDims)) {
        return { width: baseDims.height, height: baseDims.width };
    }
    return baseDims;
}

// Canvas silhouette (Duo only): the folded canvas keeps the hinge edge
// (left) nearly square with a heavily rounded free edge (right); the
// unfolded canvas rounds all four corners. Applied as an alpha mask after
// drawing, so canvas view, thumbnails and exports share the shape.
function canvasCornerRadii(device, dims, foldedOverride) {
    if (device !== 'iphone-duo') return null;
    // Radii measured from Apple's iPhone Duo product-bezel screen aperture:
    //   folded:   hinge corner 24px + free-edge corner 176px @ 1398px short edge
    //   unfolded: 162px all four @ 2007px short edge
    // They scale with the canvas SHORT edge so the silhouette stays physically
    // correct at any canvas size (the old fixed 161px was tuned for the
    // 1574px frame-outer canvas and became too small on the 1398px screen-size
    // canvas).
    const short = Math.min(dims.width, dims.height);
    // Prefer the shot's own Duo fold state when the caller has it — the
    // dims heuristic was the fragile part (it flipped back to the symmetric
    // "unfolded" silhouette after the canvas moved to 1398×2034).
    // Fallback (exports/thumbnails without a shot): folded is the small one.
    const folded = (typeof foldedOverride === 'boolean')
        ? foldedOverride
        : short < 1900;
    if (!folded) {
        const r = Math.round(short * 0.0807);
        return [r, r, r, r];
    }
    const r = Math.round(short * 0.1259);
    const small = Math.round(short * 0.0172);
    if (dims.width > dims.height) return [small, small, r, r]; // rotated folded
    return [small, r, r, small];
}

function applyCanvasCornerMask(ctx, device, dims, foldedOverride) {
    const radii = canvasCornerRadii(device, dims, foldedOverride);
    if (!radii) return;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.beginPath();
    ctx.roundRect(0, 0, dims.width, dims.height, radii);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
}

function getCanvasDimensions() {
    return orientedCanvasDimensions(baseDeviceDimensionsFor(state.outputDevice, getCurrentScreenshot()), getCanvasOrientation());
}

// Per-shot canvas dims (its own orientation, not the selected shot's) used
// by the sidebar rows and the preview-strip tiles alike, so both agree
// with the thumbnail cache rendered for that shot.
function shotThumbCanvasDimensions(shot) {
    const base = baseDeviceDimensionsFor(state.outputDevice, shot) ||
        { width: 1290, height: 2796 };
    const ori = shot && (shot.orientation === 'portrait' || shot.orientation === 'landscape')
        ? shot.orientation
        : getGroupOrientation();
    return orientedCanvasDimensions(base, ori);
}

function setCanvasOrientation(orientation) {
    if (orientation !== 'portrait' && orientation !== 'landscape') return;
    const shot = getCurrentScreenshot();
    if (shot) {
        // Per-screenshot: only THIS screenshot flips
        if ((shot.orientation || getGroupOrientation()) === orientation) return;
        shot.orientation = orientation;
        updateCanvas();
        renderDevicePlacementList();
        // Sidebar rows: rebuild so each row's thumb dims reflect its own
        // shot orientation
        updateScreenshotList();
        scheduleThumbnailRefresh(false);
        saveState();
        return;
    }
    // No screenshots yet: remember as the group default for new ones
    const group = state.deviceGroups[state.outputDevice];
    if (!group) return;
    if (group.orientation === orientation) return;
    group.orientation = orientation;
    saveState();
}

function updateCanvasOrientationUI() {
    const selector = document.getElementById('canvas-orientation-selector');
    if (!selector) return;
    const orientation = getCanvasOrientation();
    selector.querySelectorAll('button[data-orientation]').forEach(btn => {
        const active = btn.dataset.orientation === orientation;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function updateDuoFoldUI() {
    const control = document.getElementById('duo-fold-control');
    if (!control) return;
    const isDuo = state.outputDevice === 'iphone-duo';
    control.style.display = isDuo ? '' : 'none';
    if (!isDuo) return;
    const folded = getDuoFoldedForShot(getCurrentScreenshot());
    document.querySelectorAll('#duo-fold-selector button').forEach(btn => {
        const active = (btn.dataset.duoFold === '1') === folded;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function scheduleStateSave() {
    clearTimeout(_stateSaveTimer);
    _stateSaveTimer = setTimeout(() => {
        // Holding a drag pauses pointermove events, but the 250ms debounce
        // can still fire mid-drag and put a ~150ms full-state save on the
        // main thread. Keep deferring until the drag ends; clearDrag() calls
        // updateCanvas(), which re-arms this timer on release.
        if (typeof window.__isUiDragActive === 'function' && window.__isUiDragActive()) {
            scheduleStateSave();
            return;
        }
        saveState();
    }, 250);
}

// Canvas buffer supersample for view zoom: at zoom > 1 the display needs
// more device px than the 1x buffer holds; rendering the buffer k-times
// larger keeps the zoomed view at native resolution (the two scales —
// placement scale inside the canvas and view zoom — are NOT two image
// resamples; only the buffer ceiling matters for sharpness).
let _viewSuperSample = 1;
// Snapshot of the last-drawn background (keyed by background config +
// buffer size): device drags reuse it instead of re-filling the gradient
// and re-running the per-pixel noise pass every frame.
let _bgCache = null;

// Typing fires an input event per keystroke; a full-canvas render per
// keystroke makes typing lag. State updates immediately — only the canvas
// draw is debounced until the keystrokes settle.
let _typingRenderTimer = null;
function scheduleCanvasRender(delay = 200) {
    clearTimeout(_typingRenderTimer);
    _typingRenderTimer = setTimeout(() => {
        _typingRenderTimer = null;
        updateCanvas();
    }, delay);
}


function updateCanvas(options) {
    // Pure view changes (for example selecting another screenshot) do not
    // modify project content. Their callers can skip the very expensive
    // full-state/IndexedDB/package save for that single pass.
    if (!options || options.skipStateSave !== true) {
        scheduleStateSave(); // Persist shortly after the interaction settles
    }
    const dims = getCanvasDimensions();
    // Draft mode: while a UI drag owns the pointer, render at 1x even if
    // the view is supersampled — every drag frame repainted the whole
    // supersampled buffer. The settle render after the drag restores it.
    const k = (typeof window.__isUiDragActive === 'function' && window.__isUiDragActive())
        ? 1 : _viewSuperSample;
    if (canvas.width !== dims.width * k || canvas.height !== dims.height * k) {
        canvas.width = dims.width * k;
        canvas.height = dims.height * k;
    }
    // All draw calls below use dims-unit coordinates; scale the context so
    // they land on the supersampled buffer at native quality.
    ctx.setTransform(k, 0, 0, k, 0, 0);
    // High-quality image resampling: the capture is a bitmap and zoomed
    // previews scale it up (the default 'low' filter leaves text soft).
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';

    // Keep the canvas status bar device name in sync (derived from state —
    // the size dropdown moved into the export window)
    const statusDevice = document.getElementById('statusbar-device');
    if (statusDevice) {
        statusDevice.textContent = workspaceStatusLabel();
    }
    updateCanvasOrientationUI();
    updateDuoFoldUI();
    updateMockupAddButton();

    // Scale for preview — fit the actually available canvas-area height
    // (the old fixed 400×700 cap overflowed the area and left a blank
    // band above the canvas, since the strip is vertically centered)
    // Scale derives from the HEIGHT cap only: dragging the left/right
    // sidebar borders changes the centre column's width, and a width cap
    // would rescale (and shift) the canvas on every panel drag. The user
    // controls size through zoom; if the canvas is wider than the column,
    // it is simply clipped by the sidebars.
    let maxPreviewHeight = 700;
    const areaEl = document.querySelector('.canvas-area');
    if (areaEl) {
        const cs = getComputedStyle(areaEl);
        const availH = areaEl.clientHeight -
            parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        maxPreviewHeight = Math.max(320, Math.min(700, availH - 4));
    }
    // Fit ONCE per canvas size (dims change with orientation / device /
    // size), then FREEZE it: dragging the left/right sidebar borders
    // changes the column width, and re-fitting every time made the canvas
    // grow/shrink during the drag. With a frozen fit the canvas simply gets
    // The base fit is normalized to the LONGEST side: portrait iPhone
    // (1320×2868) and landscape iPhone (2868×1320) both get a 700px long
    // edge at 100% (322×700 / 700×322). So a landscape canvas's 100% WIDTH
    // equals a portrait canvas's 100% HEIGHT.
    // Still independent of the centre column width (sidebar drags must not
    // rescale the canvas). The only place allowed to look at the column
    // width is the explicit "Fit Window" zoom preset (canvasFitZoom).
    // Duo fold/unfold share one 100% display scale: use the folded display's
    // long edge (2034) as the basis for both states. Otherwise normalizing
    // each canvas's own longest edge to 700 made unfolded the same *area*
    // as folded despite its 2x source dimensions.
    const scaleBasis = state.outputDevice === 'iphone-duo'
        ? 2194
        : Math.max(dims.width, dims.height);
    // At 100%, Duo is shown at 80% of the previous fitted size. The same
    // basis for folded/unfolded keeps their display area ratio at ~2×.
    const scale = (maxPreviewHeight / scaleBasis) * (state.outputDevice === 'iphone-duo' ? 0.8 : 1);
    canvas.style.width = (dims.width * scale) + 'px';
    canvas.style.height = (dims.height * scale) + 'px';
    // The wrapper paints the drop shadow, so its border-radius must follow
    // the same per-corner silhouette as the bitmap mask. A fixed 8px
    // radius leaves a small-corner shadow ghost behind Duo's cut corners.
    const duoFoldedForCanvas = state.outputDevice === 'iphone-duo'
        ? getDuoFoldedForShot(getCurrentScreenshot()) : undefined;
    if (canvasWrapper) {
        const wr = canvasCornerRadii(state.outputDevice, dims, duoFoldedForCanvas);
        canvasWrapper.classList.toggle('duo-canvas', !!wr);
        canvasWrapper.style.borderRadius = wr
            ? wr.map(r => (r * scale).toFixed(2) + 'px').join(' ')
            : '';
    }
    // A dims change (orientation / device / size) re-anchors the pin to
    // the new layout; sidebar drags don't change dims so the pin holds.
    const dimsPinKey = dims.width + 'x' + dims.height;
    if (window.__canvasPinKey !== dimsPinKey) {
        window.__canvasPinKey = dimsPinKey;
        if (typeof window.__resetCanvasPin === 'function') window.__resetCanvasPin();
    }

    // Keep the center snap guides in sync with the band state on every
    // render — guides drawn mid-drag must hide once the device leaves the
    // band (or after the drag ends away from it).
    if (typeof drawSnapGuides === 'function' && selectedDevice) {
        drawSnapGuides();
    }

    // Draw background (cached: the gradient/noise rarely changes, and
    // redrawing them per frame — a full-buffer gradient fill plus a
    // per-pixel noise pass — dominated drag frames)
    const bgKey = JSON.stringify(getBackground()) + '|' +
        dims.width + 'x' + dims.height + '|' + k;
    if (!_bgCache || _bgCache.key !== bgKey || _bgCache.canvas.width !== canvas.width) {
        drawBackground();

        // Draw noise overlay on background if enabled
        if (getBackground().noise) {
            drawNoise();
        }
        if (!_bgCache) _bgCache = { key: '', canvas: document.createElement('canvas') };
        _bgCache.canvas.width = canvas.width;
        _bgCache.canvas.height = canvas.height;
        const bcc = _bgCache.canvas.getContext('2d');
        bcc.drawImage(canvas, 0, 0);
        _bgCache.key = bgKey;
    } else {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(_bgCache.canvas, 0, 0);
        ctx.restore();
    }

    // Elements behind screenshot
    drawElements(ctx, dims, 'behind-screenshot');

    // Draw device placements (2D screenshot / 3D phone model / empty
    // placeholder). Array order = paint order, so later placements sit on
    // top. Model cross-fade blends the whole device layer while switching.
    const canvasShot = getCurrentScreenshot();
    const placements = canvasShot?.devices || [];
    if (typeof isModelCrossFading === 'function' && isModelCrossFading()
        && typeof renderModelCrossFade === 'function' && phoneModelLoaded) {
        renderModelCrossFade(canvas, dims.width, dims.height, k);
    } else {
        placements.forEach(placement => {
            const pss = placement.screenshot;
            const cap = getPlacementCaptureImage(canvasShot, placement);
            // 'none' = frameless (flat capture); unresolved 'auto' waits
            // for its capture before a model exists
            const pipeline = placementRenderPipeline(canvasShot, placement, pss);
            if (pipeline === 'model3d') {
                // While a UI drag owns the pointer we still draw the
                // full-resolution 3D frame (the renderer now keeps its
                // target size, so this is ~1-2ms), but skip the expensive
                // shadow pass. The settle render after the drag restores
                // shadow/quality.
                const dragging = typeof window.__isUiDragActive === 'function' && window.__isUiDragActive();
                const shadow = pss.shadow;
                if (!dragging && shadow && shadow.enabled && shadow.opacity > 0) {
                    // Render the 3D layer at the SAME k supersample as the
                    // main canvas buffer: drawing a dims-resolution 3D
                    // image into the k-scaled context upscaled it and made
                    // the device blurry whenever the view was zoomed.
                    const tmp = document.createElement('canvas');
                    tmp.width = dims.width * k;
                    tmp.height = dims.height * k;
                    tmp.getContext('2d').setTransform(k, 0, 0, k, 0, 0);
                    renderThreeJSForScreenshot(tmp, dims.width, dims.height, state.selectedIndex, placement, k);
                    ctx.save();
                    ctx.shadowColor = shadow.color + Math.round((shadow.opacity / 100) * 255).toString(16).padStart(2, '0');
                    ctx.shadowBlur = shadow.blur;
                    ctx.shadowOffsetX = shadow.x;
                    ctx.shadowOffsetY = shadow.y;
                    ctx.drawImage(tmp, 0, 0, dims.width, dims.height);
                    ctx.restore();
                } else {
                    // Once the WebGL render target is cached on its last
                    // size, a full-resolution 3D frame is only ~1-2ms. The
                    // old half-resolution drag canvas forced a renderer
                    // setSize (and GPU buffer realloc) between drag and
                    // settle, which cost far more than it saved.
                    renderThreeJSForScreenshot(canvas, dims.width, dims.height, state.selectedIndex, placement, k);
                }
            } else if (pipeline === 'surface' && cap?.image?.complete) {
                // Surface: capture stretched into the 2D frame PNG (also
                // covers model mode for classes without a three.js model,
                // so the device and its selection frame always agree)
                drawPlacementSurface(ctx, dims, canvasShot, placement, cap.image);
            } else if (cap?.image?.complete) {
                drawScreenshotToContext(ctx, dims, cap.image, placementEffectiveShotSettings(placement), { duoShape: placementCaptureDuoShape(placement, cap.image) });
            } else {
                drawPlacementPlaceholder(ctx, dims, placement);
            }
        });
    }

    // Elements above screenshot but behind text
    drawElements(ctx, dims, 'above-screenshot');

    // Draw popouts (cropped regions from source image)
    drawPopouts(ctx, dims);

    // Draw text
    drawText();

    // Elements above text
    drawElements(ctx, dims, 'above-text');

    updateCanvasEmptyState();

    // Duo canvas silhouette (alpha mask on everything drawn so far)
    applyCanvasCornerMask(ctx, state.outputDevice, dims, duoFoldedForCanvas);

    // Selection frame + handles (preview only, never exported)
    drawSelectionOverlay();

    // Sidebar thumbnails mirror the centre composition (debounced). View
    // zooms never re-render anything; content changes refresh only the
    // SELECTED row (a cheap copy of the drawn canvas) — other rows keep
    // their cached thumbs until their own content actually changes.
    updateScreenshotListTitles();
    scheduleThumbnailRefresh(true);
}

// Dashed placeholder showing where the screenshot would sit when the
// current group has none: same scale/position math as drawScreenshot.
// An empty group shows no canvas at all: the drawing surface hides and a
// centred "no screenshot pages yet" state takes over the middle column
// (see #no-screenshot in index.html).
function updateCanvasEmptyState() {
    const empty = state.screenshots.length === 0;
    const host = document.getElementById('no-screenshot');
    if (host) host.style.display = empty ? 'block' : 'none';
    canvas.style.visibility = empty ? 'hidden' : 'visible';
    const three = document.getElementById('threejs-container');
    if (three && empty) three.style.visibility = 'hidden';
    else if (three) three.style.visibility = 'visible';
    // Empty group: the wrapper loses its card look (shadow) and a thin
    // dashed rounded outline marks the canvas area instead
    canvasWrapper.classList.toggle('canvas-empty', empty);
    if (empty) {
        const text = document.getElementById('empty-group-text');
        if (text) text.textContent = t('No screenshots for {type} yet', { type: currentGroupTypeLabel() });
    }
}

// Short group type label for the empty-state copy: iPhone / iPhone Duo /
// iPad / Mac / Apple Watch / Android Phone / ...
function currentGroupTypeLabel() {
    const dev = state.outputDevice;
    const primary = PRIMARY_DEVICE_GROUPS.find(g => g.size === dev);
    if (primary) return primary.name;
    return DEVICE_NAMES[dev] || dev;
}

function renderScreenshotToCanvas(index, targetCanvas, targetCtx, dims, previewScale, source, device) {
    const screenshot = (source || state.screenshots)[index];
    if (!screenshot) return;

    // Set canvas size (this also clears the canvas)
    targetCanvas.width = dims.width;
    targetCanvas.height = dims.height;
    targetCanvas.style.width = (dims.width * previewScale) + 'px';
    targetCanvas.style.height = (dims.height * previewScale) + 'px';

    // Clear canvas explicitly
    targetCtx.clearRect(0, 0, dims.width, dims.height);

    // Draw background for this screenshot
    const bg = screenshot.background;
    drawBackgroundToContext(targetCtx, dims, bg);

    // Draw noise if enabled
    if (bg.noise) {
        drawNoiseToContext(targetCtx, dims, bg.noiseIntensity);
    }

    const elements = screenshot.elements || [];

    // Elements behind screenshot
    drawElementsToContext(targetCtx, dims, elements, 'behind-screenshot');

    // Draw device placements (2D screenshot / 3D model / empty placeholder).
    // Array order = paint order. 3D placements composite their own drop
    // shadow here so exported PNGs match the live preview.
    (screenshot.devices || []).forEach(placement => {
        const pss = placement.screenshot;
        const cap = getPlacementCaptureImage(screenshot, placement);
        const pipeline = placementRenderPipeline(screenshot, placement, pss);
        if (pipeline === 'model3d') {
            const shadow = pss.shadow;
            if (shadow && shadow.enabled && shadow.opacity > 0) {
                const tmp = document.createElement('canvas');
                tmp.width = dims.width;
                tmp.height = dims.height;
                renderThreeJSForScreenshot(tmp, dims.width, dims.height, index, placement, 2);
                targetCtx.save();
                targetCtx.shadowColor = shadow.color + Math.round((shadow.opacity / 100) * 255).toString(16).padStart(2, '0');
                targetCtx.shadowBlur = shadow.blur;
                targetCtx.shadowOffsetX = shadow.x;
                targetCtx.shadowOffsetY = shadow.y;
                targetCtx.drawImage(tmp, 0, 0);
                targetCtx.restore();
            } else {
                renderThreeJSForScreenshot(targetCanvas, dims.width, dims.height, index, placement, 2);
            }
        } else if (pipeline === 'surface' && cap?.image?.complete) {
            // Surface: capture stretched into the 2D frame PNG
            drawPlacementSurface(targetCtx, dims, screenshot, placement, cap.image);
        } else if (cap?.image?.complete) {
            drawScreenshotToContext(targetCtx, dims, cap.image, placementEffectiveShotSettings(placement), { duoShape: placementCaptureDuoShape(placement, cap.image) });
        } else {
            drawPlacementPlaceholder(targetCtx, dims, placement);
        }
    });

    // Elements above screenshot
    drawElementsToContext(targetCtx, dims, elements, 'above-screenshot');

    // Draw popouts (per placement — each crops from its own capture)
    (screenshot.devices || []).forEach(placement => {
        const cap = getPlacementCaptureImage(screenshot, placement);
        drawPopoutsToContext(targetCtx, dims, placement.popouts || [], cap?.image || null, placement.screenshot);
    });

    // Draw text
    const txt = screenshot.text;
    drawTextToContext(targetCtx, dims, txt);

    // Elements above text
    drawElementsToContext(targetCtx, dims, elements, 'above-text');
    // Duo canvas silhouette (alpha mask on everything drawn so far)
    applyCanvasCornerMask(targetCtx, device || state.outputDevice, dims,
        (device || state.outputDevice) === 'iphone-duo' ? getDuoFoldedForShot(screenshot) : undefined);
}

function drawBackgroundToContext(context, dims, bg) {
    if (bg.type === 'gradient') {
        const angle = bg.gradient.angle * Math.PI / 180;
        const x1 = dims.width / 2 - Math.cos(angle) * dims.width;
        const y1 = dims.height / 2 - Math.sin(angle) * dims.height;
        const x2 = dims.width / 2 + Math.cos(angle) * dims.width;
        const y2 = dims.height / 2 + Math.sin(angle) * dims.height;

        const gradient = context.createLinearGradient(x1, y1, x2, y2);
        bg.gradient.stops.forEach(stop => {
            gradient.addColorStop(stop.position / 100, stop.color);
        });

        context.fillStyle = gradient;
        context.fillRect(0, 0, dims.width, dims.height);
    } else if (bg.type === 'solid') {
        context.fillStyle = bg.solid;
        context.fillRect(0, 0, dims.width, dims.height);
    } else if (bg.type === 'image' && bg.image) {
        const img = bg.image;
        let sx = 0, sy = 0, sw = img.width, sh = img.height;
        let dx = 0, dy = 0, dw = dims.width, dh = dims.height;

        if (bg.imageFit === 'cover') {
            const imgRatio = img.width / img.height;
            const canvasRatio = dims.width / dims.height;

            if (imgRatio > canvasRatio) {
                sw = img.height * canvasRatio;
                sx = (img.width - sw) / 2;
            } else {
                sh = img.width / canvasRatio;
                sy = (img.height - sh) / 2;
            }
        } else if (bg.imageFit === 'contain') {
            const imgRatio = img.width / img.height;
            const canvasRatio = dims.width / dims.height;

            if (imgRatio > canvasRatio) {
                dh = dims.width / imgRatio;
                dy = (dims.height - dh) / 2;
            } else {
                dw = dims.height * imgRatio;
                dx = (dims.width - dw) / 2;
            }

            context.fillStyle = '#000';
            context.fillRect(0, 0, dims.width, dims.height);
        }

        if (bg.imageBlur > 0) {
            context.filter = `blur(${bg.imageBlur}px)`;
        }

        context.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
        context.filter = 'none';

        if (bg.overlayOpacity > 0) {
            context.fillStyle = bg.overlayColor;
            context.globalAlpha = bg.overlayOpacity / 100;
            context.fillRect(0, 0, dims.width, dims.height);
            context.globalAlpha = 1;
        }
    }
}

function drawNoiseToContext(context, dims, intensity) {
    // Device-pixel space (putImageData ignores transforms)
    const imageData = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
    const data = imageData.data;
    const noiseAmount = intensity / 100;

    for (let i = 0; i < data.length; i += 4) {
        const noise = (Math.random() - 0.5) * 255 * noiseAmount;
        data[i] = Math.max(0, Math.min(255, data[i] + noise));
        data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + noise));
        data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + noise));
    }

    const prevT = context.getTransform();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.putImageData(imageData, 0, 0);
    context.setTransform(prevT);
}

// ===== Trapezoid perspective (Canvas 2D) ==========================
// Affine transforms can only produce a parallelogram, so a perspective
// tilt is drawn as horizontal slices whose width interpolates from a
// narrower far edge to the full near edge (straight-edge trapezoid).
function perspectiveTrapezoidPoints(x, y, w, h, amount) {
    const k = (Math.abs(amount) / 100) * 0.5;   // far-edge narrowing at amount 100
    const inset = (k * w) / 2;
    const farTop = amount > 0;                  // + = top is the far edge
    if (farTop) {
        return {
            pts: [[x + inset, y], [x + w - inset, y], [x + w, y + h], [x, y + h]],
            farTop
        };
    }
    return {
        pts: [[x, y], [x + w, y], [x + w - inset, y + h], [x + inset, y + h]],
        farTop
    };
}

function trapezoidPath(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
}

function drawPerspectiveSlices(ctx, img, x, y, w, h, k, farTop) {
    const slices = 32;
    const sliceH = h / slices;
    const srcSliceH = img.height / slices;
    for (let i = 0; i < slices; i++) {
        const vMid = (i + 0.5) / slices;
        const narrow = k * (farTop ? (1 - vMid) : vMid); // 0 at the near edge
        const widthV = w * (1 - narrow);
        const xV = x + (w - widthV) / 2;
        const yV = y + sliceH * i;
        // +1px overlap hides seams between adjacent slices
        ctx.drawImage(img, 0, srcSliceH * i, img.width, srcSliceH, xV, yV - 0.5, widthV, sliceH + 1);
    }
}

// Physical iPhone Duo screen silhouette for a frameless capture:
//  - folded (1398×2034): two small hinge corners + two large free-edge corners
//  - unfolded (2853×2007): all four corners equally rounded (like the tablet
//    screen of the real open Duo; measured from the frame's aperture)
// The placement's own cornerRadius setting must NOT reshape this — the Duo
// screen's real outline wins.
function placementCaptureDuoShape(placement, img) {
    if (!placement || placement.deviceClass !== 'none') return null;
    const w = (img && (img.naturalWidth || img.width)) || 0;
    const h = (img && (img.naturalHeight || img.height)) || 0;
    if ((w === 1398 && h === 2034) || (w === 2034 && h === 1398)) return 'folded';
    if ((w === 2853 && h === 2007) || (w === 2007 && h === 2853)) return 'unfolded';
    return null;
}

function drawScreenshotToContext(context, dims, img, settings, opts) {
    if (!img) return;

    const scale = settings.scale / 100;
    let imgWidth = dims.width * scale;
    let imgHeight = (img.height / img.width) * imgWidth;

    if (imgHeight > dims.height * scale) {
        imgHeight = dims.height * scale;
        imgWidth = (img.width / img.height) * imgHeight;
    }

    // Symmetric travel: 0% centered, -100% = image right edge on the
    // canvas left edge, +100% = image left edge on the canvas right edge
    const moveX = (dims.width + imgWidth) / 2;
    const moveY = (dims.height + imgHeight) / 2;
    const x = (dims.width - imgWidth) / 2 + (settings.x / 100) * moveX;
    const y = (dims.height - imgHeight) / 2 + (settings.y / 100) * moveY;
    const centerX = x + imgWidth / 2;
    const centerY = y + imgHeight / 2;

    context.save();

    // Apply transformations
    context.translate(centerX, centerY);

    // Apply rotation
    if (settings.rotation !== 0) {
        context.rotate(settings.rotation * Math.PI / 180);
    }

    // Perspective uses slice-drawn trapezoid geometry instead of the old
    // shear transform (which could only ever produce a parallelogram)
    const trap = settings.perspective !== 0
        ? perspectiveTrapezoidPoints(x, y, imgWidth, imgHeight, settings.perspective)
        : null;
    const k = trap ? (Math.abs(settings.perspective) / 100) * 0.5 : 0;

    context.translate(-centerX, -centerY);

    // Scale corner radius with image size
    let radius = (settings.cornerRadius || 0) * (imgWidth / 400);
    // A frameless placement holding a Duo capture takes the real Duo screen
    // silhouette (same radii as the Duo canvas mask) instead of the user's
    // cornerRadius setting: folded = two small hinge corners + two large
    // free-edge corners; unfolded = four equal corners.
    if (opts && opts.duoShape) {
        const folded = opts.duoShape === 'folded';
        // canvasCornerRadii already scales with the image's short edge.
        const rr = canvasCornerRadii('iphone-duo', { width: imgWidth, height: imgHeight }, folded);
        if (rr) radius = rr;
    }

    // Draw shadow first (needs a filled shape, not clipped)
    if (settings.shadow && settings.shadow.enabled) {
        const shadowOpacity = settings.shadow.opacity / 100;
        const shadowColor = settings.shadow.color + Math.round(shadowOpacity * 255).toString(16).padStart(2, '0');
        context.shadowColor = shadowColor;
        context.shadowBlur = settings.shadow.blur;
        context.shadowOffsetX = settings.shadow.x;
        context.shadowOffsetY = settings.shadow.y;

        // Draw filled shape for shadow (trapezoid or rounded rect)
        context.fillStyle = '#000';
        context.beginPath();
        if (trap) {
            trapezoidPath(context, trap.pts);
        } else {
            context.roundRect(x, y, imgWidth, imgHeight, radius);
        }
        context.fill();

        // Reset shadow before drawing image
        context.shadowColor = 'transparent';
        context.shadowBlur = 0;
        context.shadowOffsetX = 0;
        context.shadowOffsetY = 0;
    }

    // Clip and draw image
    context.beginPath();
    if (trap) {
        // Corner radius does not combine with the trapezoid silhouette
        trapezoidPath(context, trap.pts);
        context.clip();
        drawPerspectiveSlices(context, img, x, y, imgWidth, imgHeight, k, trap.farTop);
    } else {
        context.roundRect(x, y, imgWidth, imgHeight, radius);
        context.clip();
        context.drawImage(img, x, y, imgWidth, imgHeight);
    }

    context.restore();

    // Draw device frame if enabled
    if (settings.frame && settings.frame.enabled) {
        context.save();
        context.translate(centerX, centerY);
        if (settings.rotation !== 0) {
            context.rotate(settings.rotation * Math.PI / 180);
        }
        if (settings.perspective !== 0) {
            context.transform(1, settings.perspective * 0.01, 0, 1, 0, 0);
        }
        context.translate(-centerX, -centerY);
        drawDeviceFrameToContext(context, x, y, imgWidth, imgHeight, settings);
        context.restore();
    }

    // Capture rect (also used to align Surface-mode overlays)
    return { x, y, w: imgWidth, h: imgHeight, cx: centerX, cy: centerY,
        rotation: settings.rotation || 0 };
}

function drawDeviceFrameToContext(context, x, y, width, height, settings) {
    const frameColor = settings.frame.color;
    const frameWidth = settings.frame.width * (width / 400);
    const frameOpacity = settings.frame.opacity / 100;
    const radius = (settings.cornerRadius || 0) * (width / 400) + frameWidth;

    context.globalAlpha = frameOpacity;
    context.strokeStyle = frameColor;
    context.lineWidth = frameWidth;
    context.beginPath();
    context.roundRect(x - frameWidth / 2, y - frameWidth / 2, width + frameWidth, height + frameWidth, radius);
    context.stroke();
    context.globalAlpha = 1;
}

// Rotate a canvas context around the visual centre of a text block. The
// block geometry already comes from computeTextBlockRects(), so drawing and
// selection/hit-testing share the same centre and angle.
function rotateContextAroundTextBlock(context, block) {
    if (!block || !block.rotation) return;
    const cx = Number.isFinite(block.cx) ? block.cx : block.x + block.w / 2;
    const cy = Number.isFinite(block.cy) ? block.cy : block.y + block.h / 2;
    context.translate(cx, cy);
    context.rotate(block.rotation * Math.PI / 180);
    context.translate(-cx, -cy);
}

function drawTextToContext(context, dims, txt) {
    // Check enabled states (default headline to true for backwards compatibility)
    const headlineEnabled = txt.headlineEnabled !== false;
    const subheadlineEnabled = txt.subheadlineEnabled || false;

    const headlineLang = txt.currentHeadlineLang || 'en-US';
    const subheadlineLang = txt.currentSubheadlineLang || 'en-US';
    const layoutLang = getTextLayoutLanguage(txt);
    const headlineLayout = getEffectiveLayout(txt, headlineLang);
    const subheadlineLayout = getEffectiveLayout(txt, subheadlineLang);
    const layoutSettings = getEffectiveLayout(txt, layoutLang);
    // Only used for each block's rotation centre; drawing below keeps its
    // original line/baseline math and simply wraps it in a rotation.
    const textBlocks = computeTextBlockRects(txt, dims);

    const headline = headlineEnabled && txt.headlines ? (txt.headlines[headlineLang] || '') : '';
    const subheadline = subheadlineEnabled && txt.subheadlines ? (txt.subheadlines[subheadlineLang] || '') : '';

    if (!headline && !subheadline) return;

    // Fully independent per-block positions (see computeTextBlockRects).
    // Explicit blocks draw from their own rect (top edge, centre x);
    // legacy blocks keep the shared offsetY/position anchor below.
    const hasHeadlineXY = typeof layoutSettings.headlineX === 'number' &&
        typeof layoutSettings.headlineY === 'number';
    const hasSubXY = typeof layoutSettings.subheadlineX === 'number' &&
        typeof layoutSettings.subheadlineY === 'number';

    const padding = dims.width * 0.08;
    const textY = layoutSettings.position === 'top'
        ? dims.height * (layoutSettings.offsetY / 100)
        : dims.height * (1 - layoutSettings.offsetY / 100);

    context.textAlign = 'center';
    context.textBaseline = layoutSettings.position === 'top' ? 'top' : 'bottom';

    let currentY = textY;

    // Draw headline
    if (headline) {
        const fontStyle = txt.headlineItalic ? 'italic' : 'normal';
        context.font = `${fontStyle} ${txt.headlineWeight} ${headlineLayout.headlineSize}px ${txt.headlineFont}`;
        context.fillStyle = txt.headlineColor;

        context.save();
        rotateContextAroundTextBlock(context, textBlocks?.headline);

        const lines = wrapText(context, headline, dims.width - padding * 2);
        const lineHeight = headlineLayout.headlineSize * (layoutSettings.lineHeight / 100);

        // Explicit block: first line's top edge is the rect's top edge
        // (same wrap measurement, so lines match the selection frame)
        const topAnchored = hasHeadlineXY || layoutSettings.position === 'top';
        if (hasHeadlineXY) {
            currentY = textBlocks.headline.y;
            context.textBaseline = 'top';
        } else if (layoutSettings.position === 'bottom') {
            // For bottom positioning, offset currentY so lines draw correctly
            currentY -= (lines.length - 1) * lineHeight;
        }

        const textCX = hasHeadlineXY ? textBlocks.headline.cx : dims.width / 2;
        let lastLineY;
        lines.forEach((line, i) => {
            const y = currentY + i * lineHeight;
            lastLineY = y;
            context.fillText(line, textCX, y);

            // Calculate text metrics for decorations
            const textWidth = context.measureText(line).width;
            const fontSize = headlineLayout.headlineSize;
            const lineThickness = Math.max(2, fontSize * 0.05);
            const x = textCX - textWidth / 2;

            // Draw underline
            if (txt.headlineUnderline) {
                const underlineY = topAnchored
                    ? y + fontSize * 0.9
                    : y + fontSize * 0.1;
                context.fillRect(x, underlineY, textWidth, lineThickness);
            }

            // Draw strikethrough
            if (txt.headlineStrikethrough) {
                const strikeY = topAnchored
                    ? y + fontSize * 0.4
                    : y - fontSize * 0.4;
                context.fillRect(x, strikeY, textWidth, lineThickness);
            }
        });

        // Track where a legacy-stacked subheadline should start (below the
        // bottom edge of the headline; the gap is the "extra" spacing beyond
        // the text itself). An explicit headline still cascades — the sub
        // follows until it gets its own explicit position too.
        const gap = lineHeight - headlineLayout.headlineSize;
        currentY = topAnchored
            ? lastLineY + headlineLayout.headlineSize + gap
            : lastLineY + gap;
        context.restore();
    }

    // Draw subheadline (legacy: below the headline; explicit: anywhere)
    if (subheadline) {
        const subFontStyle = txt.subheadlineItalic ? 'italic' : 'normal';
        const subWeight = txt.subheadlineWeight || '400';
        context.font = `${subFontStyle} ${subWeight} ${subheadlineLayout.subheadlineSize}px ${txt.subheadlineFont || txt.headlineFont}`;
        context.fillStyle = hexToRgba(txt.subheadlineColor, txt.subheadlineOpacity / 100);

        context.save();
        rotateContextAroundTextBlock(context, textBlocks?.sub);

        const lines = wrapText(context, subheadline, dims.width - padding * 2);
        const subLineHeight = subheadlineLayout.subheadlineSize * 1.4;

        // Legacy: subheadline starts after the headline with the gap
        // determined by the headline lineHeight. Explicit: it draws from
        // its own rect, wherever that is.
        let subY = currentY;
        let subCX = dims.width / 2;
        if (hasSubXY) {
            subY = textBlocks.sub.y;
            subCX = textBlocks.sub.cx;
        }
        // For bottom position, switch to 'top' baseline so a legacy
        // subheadline draws downward
        if (hasSubXY || layoutSettings.position === 'bottom') {
            context.textBaseline = 'top';
        }

        lines.forEach((line, i) => {
            const y = subY + i * subLineHeight;
            context.fillText(line, subCX, y);

            // Calculate text metrics for decorations
            const textWidth = context.measureText(line).width;
            const fontSize = subheadlineLayout.subheadlineSize;
            const lineThickness = Math.max(2, fontSize * 0.05);
            const x = subCX - textWidth / 2;

            // Draw underline (using 'top' baseline for subheadline)
            if (txt.subheadlineUnderline) {
                const underlineY = y + fontSize * 0.9;
                context.fillRect(x, underlineY, textWidth, lineThickness);
            }

            // Draw strikethrough
            if (txt.subheadlineStrikethrough) {
                const strikeY = y + fontSize * 0.4;
                context.fillRect(x, strikeY, textWidth, lineThickness);
            }
        });

        // Restore baseline if we changed it
        if (layoutSettings.position === 'bottom') {
            context.textBaseline = 'bottom';
        }
        context.restore();
    }
}

// Draw elements for the current screenshot at a specific layer
function drawElements(context, dims, layer) {
    const elements = getElements();
    drawElementsToContext(context, dims, elements, layer);
}

// Draw elements to any context (for side previews and export)
function drawElementsToContext(context, dims, elements, layer) {
    const filtered = elements.filter(el => el.layer === layer);
    filtered.forEach(el => {
        context.save();
        context.globalAlpha = el.opacity / 100;

        const cx = dims.width * (el.x / 100);
        const cy = dims.height * (el.y / 100);
        const elWidth = dims.width * (el.width / 100);

        context.translate(cx, cy);
        if (el.rotation !== 0) {
            context.rotate(el.rotation * Math.PI / 180);
        }

        if (el.type === 'emoji' && el.emoji) {
            const emojiSize = elWidth * 0.85;
            context.font = `${emojiSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
            context.textAlign = 'center';
            context.textBaseline = 'middle';
            context.fillText(el.emoji, 0, 0);
        } else if (el.type === 'icon' && el.image) {
            // Shadow
            if (el.iconShadow?.enabled) {
                const s = el.iconShadow;
                const hex = s.color || '#000000';
                const r = parseInt(hex.slice(1,3), 16);
                const g = parseInt(hex.slice(3,5), 16);
                const b = parseInt(hex.slice(5,7), 16);
                context.shadowColor = `rgba(${r},${g},${b},${(s.opacity || 0) / 100})`;
                context.shadowBlur = s.blur || 0;
                context.shadowOffsetX = s.x || 0;
                context.shadowOffsetY = s.y || 0;
            }
            // Icons are square (1:1)
            context.drawImage(el.image, -elWidth / 2, -elWidth / 2, elWidth, elWidth);
            // Reset shadow
            if (el.iconShadow?.enabled) {
                context.shadowColor = 'transparent';
                context.shadowBlur = 0;
                context.shadowOffsetX = 0;
                context.shadowOffsetY = 0;
            }
        } else if (el.type === 'graphic' && el.image) {
            const aspect = el.image.height / el.image.width;
            const elHeight = elWidth * aspect;
            context.drawImage(el.image, -elWidth / 2, -elHeight / 2, elWidth, elHeight);
        } else if (el.type === 'text') {
            const elText = getElementText(el);
            if (!elText) { context.restore(); return; }
            const fontStyle = el.italic ? 'italic' : 'normal';
            context.font = `${fontStyle} ${el.fontWeight} ${el.fontSize}px ${el.font}`;
            context.fillStyle = el.fontColor;
            const align = ['left', 'center', 'right'].includes(el.textAlign) ? el.textAlign : 'center';
            context.textAlign = align;
            context.textBaseline = 'middle';

            // Word-wrap text within element width (respects manual line breaks)
            const lines = wrapText(context, elText, elWidth);
            const lineHeightFactor = (typeof el.lineHeight === 'number' && el.lineHeight > 0)
                ? el.lineHeight : 1.05;
            const lineHeight = el.fontSize * lineHeightFactor;
            const totalHeight = (lines.length - 1) * lineHeight + el.fontSize;

            // Draw frame behind text if enabled
            if (el.frame && el.frame !== 'none') {
                drawElementFrame(context, el, dims, elWidth, totalHeight);
            }

            // Draw text lines
            const startY = -(totalHeight / 2) + el.fontSize / 2;
            const lineX = align === 'left' ? -elWidth / 2 : align === 'right' ? elWidth / 2 : 0;
            lines.forEach((line, i) => {
                context.fillText(line, lineX, startY + i * lineHeight);
            });
        }

        context.restore();
    });
}

// ===== Popout rendering =====
function drawPopouts(context, dims) {
    const screenshot = getCurrentScreenshot();
    if (!screenshot) return;
    // Each placement's popouts crop from its own capture
    (screenshot.devices || []).forEach(placement => {
        const cap = getPlacementCaptureImage(screenshot, placement);
        drawPopoutsToContext(context, dims, placement.popouts || [], cap?.image || null, placement.screenshot);
    });
}

function drawPopoutsToContext(context, dims, popouts, img, screenshotSettings) {
    if (!img || !popouts || popouts.length === 0) return;

    popouts.forEach(p => {
        context.save();
        context.globalAlpha = p.opacity / 100;

        // Crop from source image (percentages -> pixels)
        const sx = (p.cropX / 100) * img.width;
        const sy = (p.cropY / 100) * img.height;
        const sw = (p.cropWidth / 100) * img.width;
        const sh = (p.cropHeight / 100) * img.height;

        // Display position and size (percentages -> canvas pixels)
        const displayW = dims.width * (p.width / 100);
        const cropAspect = sh / sw;
        const displayH = displayW * cropAspect;
        const cx = dims.width * (p.x / 100);
        const cy = dims.height * (p.y / 100);

        context.translate(cx, cy);

        // Apply popout's own rotation only (no 3D transform inheritance)
        if (p.rotation !== 0) {
            context.rotate(p.rotation * Math.PI / 180);
        }

        const halfW = displayW / 2;
        const halfH = displayH / 2;
        const radius = p.cornerRadius * (displayW / 300);

        // Draw shadow
        if (p.shadow && p.shadow.enabled) {
            const shadowOpacity = p.shadow.opacity / 100;
            const hex = p.shadow.color || '#000000';
            const r = parseInt(hex.slice(1, 3), 16);
            const g = parseInt(hex.slice(3, 5), 16);
            const b = parseInt(hex.slice(5, 7), 16);
            context.shadowColor = `rgba(${r},${g},${b},${shadowOpacity})`;
            context.shadowBlur = p.shadow.blur;
            context.shadowOffsetX = p.shadow.x;
            context.shadowOffsetY = p.shadow.y;

            context.fillStyle = '#000';
            context.beginPath();
            context.roundRect(-halfW, -halfH, displayW, displayH, radius);
            context.fill();

            context.shadowColor = 'transparent';
            context.shadowBlur = 0;
            context.shadowOffsetX = 0;
            context.shadowOffsetY = 0;
        }

        // Draw border behind the image
        if (p.border && p.border.enabled) {
            const bw = p.border.width;
            context.save();
            context.globalAlpha = (p.opacity / 100) * (p.border.opacity / 100);
            context.fillStyle = p.border.color;
            context.beginPath();
            context.roundRect(-halfW - bw, -halfH - bw, displayW + bw * 2, displayH + bw * 2, radius + bw);
            context.fill();
            context.restore();
        }

        // Clip and draw cropped image
        context.beginPath();
        context.roundRect(-halfW, -halfH, displayW, displayH, radius);
        context.clip();
        context.drawImage(img, sx, sy, sw, sh, -halfW, -halfH, displayW, displayH);

        context.restore();
    });
}

// Draw decorative frames around text elements
function drawElementFrame(context, el, dims, textWidth, textHeight) {
    const scale = el.frameScale / 100;
    const padding = el.fontSize * 0.4 * scale;
    // Measure the widest line (using wrapText to match rendering)
    const elWidth = dims.width * (el.width / 100);
    const lines = wrapText(context, getElementText(el), elWidth);
    const maxLineW = Math.max(...lines.map(l => context.measureText(l).width));
    const frameW = maxLineW + padding * 2;
    const frameH = textHeight + padding * 2;

    context.save();
    context.strokeStyle = el.frameColor;
    context.fillStyle = 'none';
    context.lineWidth = Math.max(2, el.fontSize * 0.04) * scale;

    const isLaurel = el.frame.startsWith('laurel-');
    const hasStar = el.frame.endsWith('-star');

    if (isLaurel) {
        const variant = el.frame.includes('detailed') ? 'laurel-detailed-left' : 'laurel-simple-left';
        drawLaurelSVG(context, variant, frameW, frameH, scale, el.frameColor);
        if (hasStar) {
            drawStar(context, 0, -frameH / 2 - el.fontSize * 0.2 * scale, el.fontSize * 0.3 * scale, el.frameColor);
        }
    } else if (el.frame === 'badge-circle') {
        context.beginPath();
        const radius = Math.max(frameW, frameH) / 2 + padding * 0.5;
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.stroke();
    } else if (el.frame === 'badge-ribbon') {
        const sw = frameW + padding;
        const sh = frameH + padding * 1.5;
        context.beginPath();
        context.moveTo(-sw / 2, -sh / 2);
        context.lineTo(sw / 2, -sh / 2);
        context.lineTo(sw / 2, sh / 2 - padding);
        context.lineTo(0, sh / 2);
        context.lineTo(-sw / 2, sh / 2 - padding);
        context.closePath();
        context.stroke();
    }

    context.restore();
}

// Draw laurel wreath using SVG image — left branch + mirrored right branch
function drawLaurelSVG(context, variant, w, h, scale, color) {
    const img = laurelImages[variant];
    if (!img || !img.complete || !img.naturalWidth) return;

    // Scale SVG branch to match the frame height
    const branchH = h * 1.1 * scale;
    const aspect = img.naturalWidth / img.naturalHeight;
    const branchW = branchH * aspect;

    // The SVG is black fill — use a temp canvas to recolor it
    const tmp = document.createElement('canvas');
    tmp.width = Math.ceil(branchW);
    tmp.height = Math.ceil(branchH);
    const tctx = tmp.getContext('2d');

    // Draw the SVG scaled into the temp canvas
    tctx.drawImage(img, 0, 0, branchW, branchH);

    // Recolor: draw color on top using source-in composite
    tctx.globalCompositeOperation = 'source-in';
    tctx.fillStyle = color;
    tctx.fillRect(0, 0, branchW, branchH);

    // Position: left branch sits to the left of the text area
    const gap = 2 * scale;
    const leftX = -w / 2 - branchW - gap;
    const topY = -branchH / 2;

    // Draw left branch
    context.drawImage(tmp, leftX, topY, branchW, branchH);

    // Draw right branch (mirrored horizontally)
    context.save();
    context.scale(-1, 1);
    context.drawImage(tmp, leftX, topY, branchW, branchH);
    context.restore();
}

// Draw a 5-point star
function drawStar(context, cx, cy, size, color) {
    context.save();
    context.fillStyle = color;
    context.beginPath();
    for (let i = 0; i < 5; i++) {
        const outer = (i * 2 * Math.PI / 5) - Math.PI / 2;
        const inner = outer + Math.PI / 5;
        const ox = cx + Math.cos(outer) * size;
        const oy = cy + Math.sin(outer) * size;
        const ix = cx + Math.cos(inner) * size * 0.4;
        const iy = cy + Math.sin(inner) * size * 0.4;
        if (i === 0) context.moveTo(ox, oy);
        else context.lineTo(ox, oy);
        context.lineTo(ix, iy);
    }
    context.closePath();
    context.fill();
    context.restore();
}

function drawBackground() {
    const dims = getCanvasDimensions();
    const bg = getBackground();

    if (bg.type === 'gradient') {
        const angle = bg.gradient.angle * Math.PI / 180;
        const x1 = dims.width / 2 - Math.cos(angle) * dims.width;
        const y1 = dims.height / 2 - Math.sin(angle) * dims.height;
        const x2 = dims.width / 2 + Math.cos(angle) * dims.width;
        const y2 = dims.height / 2 + Math.sin(angle) * dims.height;

        const gradient = ctx.createLinearGradient(x1, y1, x2, y2);
        bg.gradient.stops.forEach(stop => {
            gradient.addColorStop(stop.position / 100, stop.color);
        });

        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, dims.width, dims.height);
    } else if (bg.type === 'solid') {
        ctx.fillStyle = bg.solid;
        ctx.fillRect(0, 0, dims.width, dims.height);
    } else if (bg.type === 'image' && bg.image) {
        const img = bg.image;
        let sx = 0, sy = 0, sw = img.width, sh = img.height;
        let dx = 0, dy = 0, dw = dims.width, dh = dims.height;

        if (bg.imageFit === 'cover') {
            const imgRatio = img.width / img.height;
            const canvasRatio = dims.width / dims.height;

            if (imgRatio > canvasRatio) {
                sw = img.height * canvasRatio;
                sx = (img.width - sw) / 2;
            } else {
                sh = img.width / canvasRatio;
                sy = (img.height - sh) / 2;
            }
        } else if (bg.imageFit === 'contain') {
            const imgRatio = img.width / img.height;
            const canvasRatio = dims.width / dims.height;

            if (imgRatio > canvasRatio) {
                dh = dims.width / imgRatio;
                dy = (dims.height - dh) / 2;
            } else {
                dw = dims.height * imgRatio;
                dx = (dims.width - dw) / 2;
            }

            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, dims.width, dims.height);
        }

        if (bg.imageBlur > 0) {
            ctx.filter = `blur(${bg.imageBlur}px)`;
        }

        ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
        ctx.filter = 'none';

        // Overlay
        if (bg.overlayOpacity > 0) {
            ctx.fillStyle = bg.overlayColor;
            ctx.globalAlpha = bg.overlayOpacity / 100;
            ctx.fillRect(0, 0, dims.width, dims.height);
            ctx.globalAlpha = 1;
        }
    }
}

function drawText() {
    // One drawing path for the live canvas and every export/side-preview
    // target: drawTextToContext() already implements wrapping, line
    // decorations and per-block rotation. Keeping a second copy here is what
    // previously let the preview diverge from exports.
    drawTextToContext(ctx, getCanvasDimensions(), getTextSettings());
}

function drawNoise() {
    const dims = getCanvasDimensions();
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    const intensity = getBackground().noiseIntensity / 100 * 50;

    for (let i = 0; i < data.length; i += 4) {
        const noise = (Math.random() - 0.5) * intensity;
        data[i] = Math.min(255, Math.max(0, data[i] + noise));
        data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + noise));
        data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + noise));
    }

    const prevT = ctx.getTransform();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.putImageData(imageData, 0, 0);
    ctx.setTransform(prevT);
}

function roundRect(ctx, x, y, width, height, radius) {
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
}

function wrapText(ctx, text, maxWidth) {
    const lines = [];
    const rawLines = String(text).split(/\r?\n/);

    rawLines.forEach((rawLine) => {
        if (rawLine === '') {
            lines.push('');
            return;
        }

        const words = rawLine.split(' ');
        let currentLine = '';

        words.forEach(word => {
            const testLine = currentLine + (currentLine ? ' ' : '') + word;
            const metrics = ctx.measureText(testLine);

            if (metrics.width > maxWidth && currentLine) {
                lines.push(currentLine);
                currentLine = word;
            } else {
                currentLine = testLine;
            }
        });

        if (currentLine) {
            lines.push(currentLine);
        }

    });

    return lines;
}

function hexToRgba(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ===== Device groups ==============================================
// A project holds one screenshot set per output device type. Switching
// the output device switches the set; state.screenshots always refs the
// active set so the rest of the code keeps working unchanged.
function switchDeviceGroup(device) {
    if (accountPageActive) setAccountPage(false);
    if (!device || device === state.outputDevice) return;
    resetSelectionContext();
    saveState();
    state.outputDevice = device;
    if (!state.deviceGroups[device]) {
        // New groups start in the device's natural orientation (phones
        // portrait, Mac landscape) — the user can flip it per group after
        state.deviceGroups[device] = {
            screenshots: [],
            // Duo opens in its unfolded (landscape) canvas by default.
            orientation: device === 'iphone-duo' ? 'landscape' : dimensionsOrientation(baseDeviceDimensionsFor(device))
        };
    }
    state.screenshots = state.deviceGroups[device].screenshots;
    state.selectedIndex = 0;
    rebuildScreenshotImages();
    syncUIWithState();
    updateScreenshotList();
    updateGradientStopsUI();
    updateCanvas();
    updateProjectSelector();
}

// Rebuild in-memory Image objects from data URLs after switching groups
function rebuildScreenshotImages() {
    state.screenshots.forEach((s, idx) => {
        if (s.localizedImages && Object.keys(s.localizedImages).length > 0) {
            Object.keys(s.localizedImages).forEach(lang => {
                const d = s.localizedImages[lang];
                if (d?.src) {
                    const img = new Image();
                    img.onload = () => {
                        if (lang === state.currentLanguage) updateCanvas();
                        scheduleThumbnailRefresh(false);
                    };
                    img.src = d.src;
                    d.image = img;
                }
            });
        } else if (s.src) {
            const img = new Image();
            img.onload = () => {
                if (idx === state.selectedIndex) updateCanvas();
                scheduleThumbnailRefresh(false);
            };
            img.src = s.src;
            s.image = img;
        } else {
            s.image = null;
        }
        if (s.elements?.length) s.elements = reconstructElementImages(s.elements);
        if (s.popouts?.length) s.popouts.forEach(p => {
            if (p.src && (!p.image || p.image.src !== p.src)) {
                const img = new Image();
                img.onload = () => updateCanvas();
                img.src = p.src;
                p.image = img;
            }
        });
    });
}

// ===== Per-project export/import ==================================
// Export writes only the current project in a deerworks-project format
// envelope; import creates a new project from it and opens it.
// Save a blob to disk. In the desktop app (Tauri) this opens the native save
// dialog and writes the file directly — the WKWebView used on macOS does not
// support <a download>. In the browser it falls back to a normal download.
async function saveBlob(blob, filename) {    if (window.__TAURI__ && window.__TAURI__.dialog && window.__TAURI__.fs) {
        try {
            const ext = (filename.split('.').pop() || '').toLowerCase();
            const path = await window.__TAURI__.dialog.save({
                defaultPath: filename,
                filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : []
            });
            if (!path) return false; // user cancelled the dialog
            const data = new Uint8Array(await blob.arrayBuffer());
            await window.__TAURI__.fs.writeFile(path, data);
            return true;
        } catch (e) {
            console.error('Native save failed:', e);
            await showAppAlert(t('Save failed: {msg}', { msg: e.message }), 'error');
            return false;
        }
    }
    const link = document.createElement('a');
    link.download = filename;
    link.href = URL.createObjectURL(blob);
    link.click();
    URL.revokeObjectURL(link.href);
    return true;
}

// ===== Export =====================================================
// The export window (export.html) picks the target resolution; the
// sidebar categories only define the layout. Rendering at a different
// resolution multiplies every absolute-pixel setting by
// targetWidth / authoringWidth — percent positions/sizes convert
// proportionally on both axes by themselves.

// Multiply (or divide, with 1/k) the fields that carry absolute pixels.
// Everything else in the model is percent/degrees or already normalized
// against the rendered size (cornerRadius, frame width). Device settings
// and popouts live per placement — every placement scales together.
function scaleShotAbsoluteValues(shot, k) {
    const num = v => typeof v === 'number' ? v * k : v;
    const txt = shot.text;
    txt.headlineSize = num(txt.headlineSize);
    txt.subheadlineSize = num(txt.subheadlineSize);
    if (txt.languageSettings) {
        Object.values(txt.languageSettings).forEach(l => {
            l.headlineSize = num(l.headlineSize);
            l.subheadlineSize = num(l.subheadlineSize);
        });
    }
    (shot.elements || []).forEach(el => {
        el.fontSize = num(el.fontSize);
        if (el.iconShadow) {
            el.iconShadow.blur = num(el.iconShadow.blur);
            el.iconShadow.x = num(el.iconShadow.x);
            el.iconShadow.y = num(el.iconShadow.y);
        }
    });
    (shot.devices || []).forEach(p => {
        const ss = p.screenshot;
        if (ss.shadow) {
            ss.shadow.blur = num(ss.shadow.blur);
            ss.shadow.x = num(ss.shadow.x);
            ss.shadow.y = num(ss.shadow.y);
        }
        (p.popouts || []).forEach(po => {
            if (po.shadow) {
                po.shadow.blur = num(po.shadow.blur);
                po.shadow.x = num(po.shadow.x);
                po.shadow.y = num(po.shadow.y);
            }
            if (po.border) po.border.width = num(po.border.width);
        });
    });
    if (shot.background && typeof shot.background.imageBlur === 'number') {
        shot.background.imageBlur = num(shot.background.imageBlur);
    }
}

// Render one screenshot offscreen at `dims` for `lang`, with absolute
// values scaled by pxScale. Temporarily applies the scaled values and
// language to the live shot (the 3D path and localized images read
// state), renders through the fully parameterized pipeline, then
// restores everything.
async function renderShotToBlob(index, lang, dims, pxScale) {
    const shot = state.screenshots[index];
    if (!shot) return null;
    const prevLang = state.currentLanguage;
    const prevHeadline = shot.text.currentHeadlineLang;
    const prevSub = shot.text.currentSubheadlineLang;
    const prevLayout = shot.text.currentLayoutLang;

    state.currentLanguage = lang;
    shot.text.currentHeadlineLang = lang;
    shot.text.currentSubheadlineLang = lang;
    // Layout (per-language positions/sizes) must follow the export
    // language too, or the export draws with whatever layout language
    // happened to be active in the editor
    shot.text.currentLayoutLang = lang;
    scaleShotAbsoluteValues(shot, pxScale);

    try {
        // Settle any device cross-fade, then supersample the 3D layer so
        // shallow edges stay smooth in the exported PNG
        if (typeof isModelCrossFading === 'function' && isModelCrossFading()) finishCrossFade();
        if (typeof setThreeRenderSupersample === 'function') setThreeRenderSupersample(2);

        const off = document.createElement('canvas');
        renderScreenshotToCanvas(index, off, off.getContext('2d'), dims, 1);

        if (typeof setThreeRenderSupersample === 'function') setThreeRenderSupersample(1);

        const dataUrl = off.toDataURL('image/png');
        return await (await fetch(dataUrl)).blob();
    } finally {
        scaleShotAbsoluteValues(shot, 1 / pxScale);
        state.currentLanguage = prevLang;
        shot.text.currentHeadlineLang = prevHeadline;
        shot.text.currentSubheadlineLang = prevSub;
        shot.text.currentLayoutLang = prevLayout;
    }
}

async function blobToPngBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result).replace(/^data:image\/png;base64,/, ''));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

// Entry point for requests handed over by the export window
async function exportAtSize(req) {
    if (state.screenshots.length === 0) {
        await showAppAlert(t('Please upload a screenshot first'), 'info');
        return;
    }
    const sourceDims = getCanvasDimensions();
    let targetDims = req.device === 'custom'
        ? { width: req.customWidth || 1290, height: req.customHeight || 2796 }
        : (deviceDimensions[req.device] || sourceDims);
    if (req.device !== 'custom') {
        // Fixed device targets follow the active canvas orientation. The
        // export window swaps its displayed dimensions the same way.
        targetDims = orientedCanvasDimensions(targetDims, dimensionsOrientation(sourceDims));
    }
    const pxScale = targetDims.width / sourceDims.width;

    if (req.mode === 'current') {
        const blob = await renderShotToBlob(state.selectedIndex, state.currentLanguage, targetDims, pxScale);
        if (blob) await saveBlob(blob, `screenshot-${state.selectedIndex + 1}.png`);
    } else {
        if (state.projectLanguages.length > 1) {
            showExportLanguageDialog(async (choice) => {
                if (choice === 'current') {
                    await exportAllForLanguage(state.currentLanguage, targetDims, pxScale, req.device);
                } else if (choice === 'all') {
                    await exportAllLanguagesAtSize(targetDims, pxScale, req.device);
                }
            });
        } else {
            await exportAllForLanguage(state.currentLanguage, targetDims, pxScale, req.device);
        }
    }
}

// Show export progress modal
function showExportProgress(status, detail, percent) {
    const modal = document.getElementById('export-progress-modal');
    const statusEl = document.getElementById('export-progress-status');
    const detailEl = document.getElementById('export-progress-detail');
    const fillEl = document.getElementById('export-progress-fill');

    if (modal) modal.classList.add('visible');
    if (statusEl) statusEl.textContent = status;
    if (detailEl) detailEl.textContent = detail || '';
    if (fillEl) fillEl.style.width = `${percent}%`;
}

// Hide export progress modal
function hideExportProgress() {
    const modal = document.getElementById('export-progress-modal');
    if (modal) modal.classList.remove('visible');
}

async function yieldToUi() {
    await new Promise(resolve => setTimeout(resolve, 10));
}

// Export all screenshots of the active group for one language, at dims
async function exportAllForLanguage(lang, dims = getCanvasDimensions(), pxScale = 1, deviceTag = state.outputDevice) {
    const zip = new JSZip();
    const total = state.screenshots.length;
    const langName = getLanguageDisplayName(lang);
    showExportProgress(t('Exporting...'), t('Preparing {lang} screenshots', { lang: langName }), 0);

    for (let i = 0; i < total; i++) {
        const percent = Math.round(((i + 1) / total) * 90); // Reserve 10% for ZIP generation
        showExportProgress(t('Exporting...'), t('Screenshot {i} of {total}', { i: i + 1, total }), percent);
        await yieldToUi();

        const blob = await renderShotToBlob(i, lang, dims, pxScale);
        if (!blob) continue;
        zip.file(`screenshot-${i + 1}.png`, await blobToPngBase64(blob), { base64: true });
    }

    showExportProgress(t('Generating ZIP...'), '', 95);
    const content = await zip.generateAsync({ type: 'blob' });
    showExportProgress(t('Complete!'), '', 100);
    await new Promise(resolve => setTimeout(resolve, 1500));
    hideExportProgress();

    await saveBlob(content, `screenshots_${deviceTag}_${lang}.zip`);
}

// Export every screenshot for every language (per-language folders), at dims
async function exportAllLanguagesAtSize(dims, pxScale, deviceTag) {
    const zip = new JSZip();
    const totalLangs = state.projectLanguages.length;
    const totalScreenshots = state.screenshots.length;
    const totalItems = totalLangs * totalScreenshots;
    let completedItems = 0;

    showExportProgress(t('Exporting...'), t('Preparing all languages'), 0);

    for (const lang of state.projectLanguages) {
        const langName = getLanguageDisplayName(lang);
        for (let i = 0; i < totalScreenshots; i++) {
            completedItems++;
            const percent = Math.round((completedItems / totalItems) * 90); // Reserve 10% for ZIP
            showExportProgress(t('Exporting...'), t('{lang}: Screenshot {i} of {total}', { lang: langName, i: i + 1, total: totalScreenshots }), percent);
            await yieldToUi();

            const blob = await renderShotToBlob(i, lang, dims, pxScale);
            if (!blob) continue;
            // Use language code as folder name
            zip.file(`${lang}/screenshot-${i + 1}.png`, await blobToPngBase64(blob), { base64: true });
        }
    }

    showExportProgress(t('Generating ZIP...'), '', 95);
    const content = await zip.generateAsync({ type: 'blob' });
    showExportProgress(t('Complete!'), '', 100);
    await new Promise(resolve => setTimeout(resolve, 1500));
    hideExportProgress();

    await saveBlob(content, `screenshots_${deviceTag}_all-languages.zip`);
}

// Open the export dialog window. The init payload preselects the current
// definition size and enables/disables the actions.
function openExportWindow() {
    try {
        const canvasDims = getCanvasDimensions();
        localStorage.setItem('__exportWindowInit', JSON.stringify({
            device: state.outputDevice,
            customWidth: state.outputDevice === 'custom' ? canvasDims.width : state.customWidth,
            customHeight: state.outputDevice === 'custom' ? canvasDims.height : state.customHeight,
            orientation: getCanvasOrientation(),
            hasScreenshots: state.screenshots.length > 0
        }));
    } catch (e) { /* localStorage unavailable */ }
    if (window.__TAURI__) {
        window.__TAURI__.core.invoke('open_export_window')
            .catch(err => console.error('Export window failed:', err));
    } else {
        window.open('export.html', 'export', 'width=480,height=420');
    }
}

// ===== Emoji Picker (inline dropdown) =====

let emojiPickerInitialized = false;

function showEmojiPicker() {
    const picker = document.getElementById('emoji-picker');
    const iconPicker = document.getElementById('icon-picker');
    if (!picker) return;

    // Close icon picker if open
    if (iconPicker) iconPicker.style.display = 'none';

    // Toggle
    if (picker.style.display !== 'none') {
        picker.style.display = 'none';
        return;
    }

    picker.style.display = '';
    const searchInput = document.getElementById('emoji-search');
    if (searchInput) {
        searchInput.value = '';
        setTimeout(() => searchInput.focus(), 50);
    }

    // Reset to popular category
    document.querySelectorAll('#emoji-categories .picker-cat').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.category === 'popular');
    });
    renderEmojiGrid('popular');

    if (!emojiPickerInitialized) {
        emojiPickerInitialized = true;

        // Category tabs
        document.querySelectorAll('#emoji-categories .picker-cat').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#emoji-categories .picker-cat').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const searchVal = document.getElementById('emoji-search').value.trim();
                if (searchVal) {
                    renderEmojiSearchResults(searchVal);
                } else {
                    renderEmojiGrid(btn.dataset.category);
                }
            });
        });

        // Search
        if (searchInput) {
            searchInput.addEventListener('input', () => {
                const val = searchInput.value.trim().toLowerCase();
                if (val) {
                    renderEmojiSearchResults(val);
                } else {
                    const active = document.querySelector('#emoji-categories .picker-cat.active');
                    renderEmojiGrid(active?.dataset.category || 'popular');
                }
            });
        }
    }
}

function renderEmojiGrid(category) {
    const grid = document.getElementById('emoji-grid');
    if (!grid || typeof EMOJI_DATA === 'undefined') return;
    const emojis = EMOJI_DATA[category] || [];
    grid.innerHTML = emojis.map(e =>
        `<div class="picker-grid-item emoji-grid-item" data-emoji="${e.emoji}" data-name="${e.name}" title="${e.name}">${e.emoji}</div>`
    ).join('');
    wireEmojiClicks(grid);
}

function renderEmojiSearchResults(query) {
    const grid = document.getElementById('emoji-grid');
    if (!grid || typeof EMOJI_DATA === 'undefined') return;
    const results = [];
    for (const cat of Object.values(EMOJI_DATA)) {
        for (const e of cat) {
            if (e.name.toLowerCase().includes(query) ||
                e.keywords.some(k => k.includes(query))) {
                if (!results.find(r => r.emoji === e.emoji)) results.push(e);
            }
        }
    }
    grid.innerHTML = results.map(e =>
        `<div class="picker-grid-item emoji-grid-item" data-emoji="${e.emoji}" data-name="${e.name}" title="${e.name}">${e.emoji}</div>`
    ).join('');
    wireEmojiClicks(grid);
}

function wireEmojiClicks(grid) {
    grid.querySelectorAll('.emoji-grid-item').forEach(item => {
        item.onclick = () => {
            addEmojiElement(item.dataset.emoji, item.dataset.name);
            document.getElementById('emoji-picker').style.display = 'none';
        };
    });
}

// ===== Icon Picker (inline dropdown) =====

let iconPickerInitialized = false;
let iconSearchTimeout = null;

const iconImageObserver = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            const item = entry.target;
            const name = item.dataset.iconName;
            if (name && !item.dataset.loaded) {
                item.dataset.loaded = 'true';
                loadIconPreview(item, name);
            }
            iconImageObserver.unobserve(item);
        }
    });
}, { root: document.getElementById('icon-grid'), rootMargin: '50px' }) : null;

async function loadIconPreview(item, name) {
    try {
        const svgText = await fetchLucideSVG(name);
        const colorized = colorizeLucideSVG(svgText, 'currentColor', 2);
        item.innerHTML = colorized;
        const svg = item.querySelector('svg');
        if (svg) {
            svg.style.width = '20px';
            svg.style.height = '20px';
        }
    } catch (e) {
        item.innerHTML = `<span style="font-size: calc(9px * var(--ui-font-scale, 1)); color: var(--text-tertiary);">${name}</span>`;
    }
}

function showIconPicker() {
    const picker = document.getElementById('icon-picker');
    const emojiPicker = document.getElementById('emoji-picker');
    if (!picker) return;

    // Close emoji picker if open
    if (emojiPicker) emojiPicker.style.display = 'none';

    // Toggle
    if (picker.style.display !== 'none') {
        picker.style.display = 'none';
        return;
    }

    picker.style.display = '';
    const searchInput = document.getElementById('icon-search');
    if (searchInput) {
        searchInput.value = '';
        setTimeout(() => searchInput.focus(), 50);
    }

    // Reset to popular category
    document.querySelectorAll('#icon-categories .picker-cat').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.category === 'popular');
    });
    renderIconGrid('popular');

    if (!iconPickerInitialized) {
        iconPickerInitialized = true;

        // Category tabs
        document.querySelectorAll('#icon-categories .picker-cat').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#icon-categories .picker-cat').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const searchVal = document.getElementById('icon-search').value.trim();
                if (searchVal) {
                    renderIconSearchResults(searchVal);
                } else {
                    renderIconGrid(btn.dataset.category);
                }
            });
        });

        // Debounced search
        if (searchInput) {
            searchInput.addEventListener('input', () => {
                clearTimeout(iconSearchTimeout);
                iconSearchTimeout = setTimeout(() => {
                    const val = searchInput.value.trim().toLowerCase();
                    if (val) {
                        renderIconSearchResults(val);
                    } else {
                        const active = document.querySelector('#icon-categories .picker-cat.active');
                        renderIconGrid(active?.dataset.category || 'popular');
                    }
                }, 200);
            });
        }
    }
}

function renderIconGrid(category) {
    const grid = document.getElementById('icon-grid');
    if (!grid) return;
    const icons = category === 'popular' ? (typeof LUCIDE_POPULAR !== 'undefined' ? LUCIDE_POPULAR : []) :
                                            (typeof LUCIDE_ALL !== 'undefined' ? LUCIDE_ALL : []);
    grid.innerHTML = icons.map(name =>
        `<div class="picker-grid-item icon-grid-item" data-icon-name="${name}" title="${name}"><div class="icon-placeholder"></div></div>`
    ).join('');
    wireIconClicks(grid);
    if (iconImageObserver) {
        grid.querySelectorAll('.icon-grid-item').forEach(item => {
            iconImageObserver.observe(item);
        });
    }
}

function renderIconSearchResults(query) {
    const grid = document.getElementById('icon-grid');
    if (!grid) return;
    const allIcons = typeof LUCIDE_ALL !== 'undefined' ? LUCIDE_ALL : [];
    const results = allIcons.filter(name => name.includes(query));
    grid.innerHTML = results.map(name =>
        `<div class="picker-grid-item icon-grid-item" data-icon-name="${name}" title="${name}"><div class="icon-placeholder"></div></div>`
    ).join('');
    wireIconClicks(grid);
    if (iconImageObserver) {
        grid.querySelectorAll('.icon-grid-item').forEach(item => {
            iconImageObserver.observe(item);
        });
    }
}

function wireIconClicks(grid) {
    grid.querySelectorAll('.icon-grid-item').forEach(item => {
        item.onclick = () => {
            addIconElement(item.dataset.iconName);
            document.getElementById('icon-picker').style.display = 'none';
        };
    });
}

// Initialize the app
initSync();

// ===== App Store Connect account (bottom-left login button) =====
// Stores the API key credentials locally (localStorage) and verifies them
// with a client-signed ES256 JWT (WebCrypto, the .p8 key never leaves the
// app) against the App Store Connect API.
function initAppStoreConnect() {
    const STORE_KEY = 'deerworks.appStoreConnect';
    const btn = document.getElementById('sidebar-account-btn');
    const modal = document.getElementById('asc-modal');
    if (!btn || !modal) return;
    const labelEl = document.getElementById('sidebar-account-label');
    const fileLabel = document.getElementById('asc-file-label');
    const apiKeyNameInput = document.getElementById('asc-api-key-name');
    const afterFileEl = document.getElementById('asc-after-file');
    const issuerHint = document.getElementById('asc-issuer-hint');
    const issuerRow = document.getElementById('asc-issuer-row');
    const issuerInput = document.getElementById('asc-issuer-id');
    const typeCards = Array.from(modal.querySelectorAll('.asc-seg-btn'));
    const stepVisit = document.getElementById('asc-step-visit');
    const stepIssuer = document.getElementById('asc-step-issuer');
    const statusEl = document.getElementById('asc-status');
    const verifyBtn = document.getElementById('asc-verify-btn');
    const selectBtn = document.getElementById('asc-select-file-btn');
    const closeBtn = document.getElementById('asc-close-btn');
    if (!issuerInput || !verifyBtn) return;

    let asc = {};
    try { asc = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') || {}; }
    catch (e) { asc = {}; }
    if (typeof asc !== 'object') asc = {};
    // Older records were all Team keys (they carried an Issuer ID).
    if (asc.keyType !== 'individual') asc.keyType = 'team';
    // Two distinct concepts: `apiKeyName` is the (local, user-entered) name
    // you gave the key in App Store Connect — Account Holder is a separate
    // ASC account fact shown on the account page. The legacy `accountName`
    // conflated the two; drop it.
    let ascMigrated = false;
    if (typeof asc.apiKeyName !== 'string') { asc.apiKeyName = ''; ascMigrated = true; }
    if ('accountName' in asc) { delete asc.accountName; ascMigrated = true; }

    function persist() {
        try { localStorage.setItem(STORE_KEY, JSON.stringify(asc)); } catch (e) { /* ignore */ }
    }
    function paintButton() {
        if (asc.verified) {
            const keyName = String(asc.apiKeyName || '').trim();
            labelEl.textContent = keyName || 'App Store Connect';
            btn.classList.add('verified');
            btn.title = keyName
                ? t('App Store Connect account') + ': ' + keyName
                : t('App Store Connect account');
        } else {
            labelEl.textContent = t('Sign in');
            btn.classList.remove('verified');
            btn.title = t('Sign in with an App Store Connect API key');
        }
    }
    function setStatus(text, cls) {
        statusEl.textContent = text;
        statusEl.className = 'asc-status' + (cls ? ' ' + cls : '');
    }

    // Anchored on the AuthKey_<KEYID>.p8 file name Apple uses on download.
    function detectKeyIdFromName(name) {
        const base = String(name || '').split(/[\\/]/).pop().replace(/\.p8$/i, '');
        let m = base.match(/^AuthKey[_-](.+)$/i);
        if (m && m[1]) return m[1];
        m = base.match(/[_-]([A-Za-z0-9]{6,})$/);
        if (m) return m[1];
        return '';
    }

    function ascIssuerValid(v) {
        return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(String(v || '').trim());
    }
    function updateConnectEnabled() {
        const keyOk = !!asc.privateKey && !!asc.keyId;
        const issuerOk = asc.keyType === 'individual' || ascIssuerValid(asc.issuerId);
        verifyBtn.disabled = !(keyOk && issuerOk);
    }
    function updateIssuerHint() {
        if (!issuerHint) return;
        issuerHint.hidden = !(asc.keyType !== 'individual' && asc.issuerId && !ascIssuerValid(asc.issuerId));
    }

    function paintForm() {
        const hasKey = !!asc.privateKey;
        // Everything except the file picker only appears once a key file
        // has been chosen.
        if (afterFileEl) afterFileEl.hidden = !hasKey;
        fileLabel.textContent = hasKey
            ? t('Loaded {name}', { name: asc.privateKeyName || 'AuthKey.p8' })
            : t('Load the downloaded AuthKey file.');
        if (stepVisit) stepVisit.hidden = hasKey;
        if (stepIssuer) stepIssuer.hidden = !hasKey || asc.keyType === 'individual';
        if (apiKeyNameInput) apiKeyNameInput.value = asc.apiKeyName || '';
        if (asc.keyType !== 'individual') asc.keyType = 'team';
        // The Connect button lives in the footer and only shows once a key
        // file has been chosen.
        verifyBtn.hidden = !hasKey;
        for (const c of typeCards) c.classList.toggle('active', c.dataset.keytype === asc.keyType);
        issuerRow.hidden = asc.keyType === 'individual';
        issuerInput.value = asc.issuerId || '';
        updateIssuerHint();
        if (asc.verified) setStatus(t('Connected'), 'ok');
        else setStatus('');
        updateConnectEnabled();
    }

    // --- ES256 signing without WebKit's strict PKCS#8 import ---------------
    // An App Store Connect .p8 is a PKCS#8 EC key that carries BOTH the
    // optional ECParameters and the public key. WebKit's SubtleCrypto
    // rejects exactly that shape with "Data provided to an operation does
    // not meet requirements". So parse the EC private scalar ourselves,
    // derive the public point Q = d*G and import via JWK (accepted by
    // WebKit, Chromium and Node alike).
    const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
    const P256_GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
    const P256_GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;
    const p256mod = (v) => ((v % P256_P) + P256_P) % P256_P;
    function p256Inv(a) {
        let t = 0n, nt = 1n, r = P256_P, nr = a;
        while (nr !== 0n) {
            const q = r / nr;
            [t, nt] = [nt, t - q * nt];
            [r, nr] = [nr, r - q * nr];
        }
        return t < 0n ? t + P256_P : t;
    }
    function p256Add(a, b) {
        if (!a) return b;
        if (!b) return a;
        if (a[0] === b[0]) {
            if ((a[1] + b[1]) % P256_P === 0n) return null;
            const l = p256mod((3n * a[0] * a[0] - 3n) * p256Inv(2n * a[1]));
            const x = p256mod(l * l - 2n * a[0]);
            return [x, p256mod(l * (a[0] - x) - a[1])];
        }
        const l = p256mod((b[1] - a[1]) * p256Inv(p256mod(b[0] - a[0])));
        const x = p256mod(l * l - a[0] - b[0]);
        return [x, p256mod(l * (a[0] - x) - a[1])];
    }
    function p256Mul(k, pt) {
        let r = null, a = pt;
        while (k > 0n) {
            if (k & 1n) r = p256Add(r, a);
            a = p256Add(a, a);
            k >>= 1n;
        }
        return r;
    }
    function p256Bytes(v) {
        const out = new Uint8Array(32);
        for (let i = 31; i >= 0; i--) { out[i] = Number(v & 255n); v >>= 8n; }
        return out;
    }
    function p256ScalarFromP8(pem) {
        const b64 = String(pem).replace(/-----BEGIN [^-]+-----/g, '')
            .replace(/-----END [^-]+-----/g, '').replace(/\s+/g, '');
        const der = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const read = (pos) => {
            const tag = der[pos++];
            let len = der[pos++];
            if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = (len << 8) | der[pos++]; }
            return { tag, start: pos, len, end: pos + len };
        };
        const top = read(0);                       // PrivateKeyInfo SEQUENCE
        let p = top.start;
        p = read(p).end;                           // version
        p = read(p).end;                           // AlgorithmIdentifier
        const oct = read(p);                       // privateKey OCTET STRING
        const ec = read(oct.start);                // ECPrivateKey SEQUENCE
        let q = ec.start;
        q = read(q).end;                           // version
        const priv = read(q);                      // privateKey OCTET STRING
        return der.subarray(priv.start, priv.end);
    }
    const b64u = (buf) => {
        const bytes = new Uint8Array(buf);
        let s = '';
        for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };

    async function buildJwt(creds) {
        const c = creds || asc;
        const d = p256ScalarFromP8(c.privateKey);
        let dB = 0n;
        for (const byte of d) dB = (dB << 8n) + BigInt(byte);
        const Q = p256Mul(dB, [P256_GX, P256_GY]);
        const jwk = {
            kty: 'EC', crv: 'P-256',
            d: b64u(p256Bytes(dB)),
            x: b64u(p256Bytes(Q[0])),
            y: b64u(p256Bytes(Q[1]))
        };
        const key = await crypto.subtle.importKey('jwk', jwk,
            { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
        const enc = new TextEncoder();
        const now = Math.floor(Date.now() / 1000);
        const h = b64u(enc.encode(JSON.stringify({ alg: 'ES256', kid: c.keyId, typ: 'JWT' })));
        // Apple: Team API keys sign with `iss` (the Issuer ID); Individual
        // API keys have no issuer — their payload uses sub: "user".
        const claims = c.keyType === 'individual'
            ? { sub: 'user', iat: now, exp: now + 900, aud: 'appstoreconnect-v1' }
            : { iss: c.issuerId, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' };
        const p = b64u(enc.encode(JSON.stringify(claims)));
        const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(h + '.' + p));
        return h + '.' + p + '.' + b64u(sig);
    }

    let pickingKeyFile = false;
    async function pickKeyFile() {
        // Guard against double-invocation (fast double click / click while
        // the native panel is still opening) — a second dialog request could
        // be dropped, making Choose feel unresponsive.
        if (pickingKeyFile) return;
        pickingKeyFile = true;
        selectBtn.disabled = true;
        try {
            let text = '', name = '';
            if (window.__TAURI__?.dialog?.open) {
                const f = await window.__TAURI__.dialog.open({
                    multiple: false,
                    title: t('Select the .p8 private key file'),
                    filters: [{ name: 'Private Key', extensions: ['p8'] }]
                });
                if (!f) return;
                const path = Array.isArray(f) ? f[0] : f;
                text = await window.__TAURI__.core.invoke('read_project_file', { path });
                name = String(path).split(/[\\/]/).pop();
            } else {
                // Plain-browser fallback (no Tauri).
                await new Promise((resolve) => {
                    const inp = document.createElement('input');
                    inp.type = 'file';
                    inp.accept = '.p8';
                    inp.onchange = () => {
                        const file = inp.files && inp.files[0];
                        if (!file) { resolve(); return; }
                        const rd = new FileReader();
                        rd.onload = () => { text = String(rd.result || ''); name = file.name; resolve(); };
                        rd.readAsText(file);
                    };
                    inp.click();
                });
                if (!name) return;
            }
            asc.privateKey = text;
            asc.privateKeyName = name;
            const detected = detectKeyIdFromName(name);
            if (detected) asc.keyId = detected;
            asc.verified = false;
            // A previously saved Team Issuer ID is kept (and reused for a new
            // key of the same account) — the user does not need to retype it.
            persist();
            paintForm();
            setStatus('');
        } catch (e) {
            setStatus(t('Could not read the key file: {msg}', { msg: e.message || e }), 'err');
        } finally {
            pickingKeyFile = false;
            selectBtn.disabled = false;
        }
    }

    apiKeyNameInput?.addEventListener('input', () => {
        asc.apiKeyName = apiKeyNameInput.value.trim();
        persist();
        paintButton();
    });

    async function verify() {
        if (apiKeyNameInput) asc.apiKeyName = apiKeyNameInput.value.trim() || 'DeerWorksUser';
        if (asc.keyType !== 'individual') asc.issuerId = issuerInput.value.trim();
        persist();
        if (!asc.privateKey) { setStatus(t('Import a .p8 private key file first.'), 'err'); return; }
        if (!asc.keyId) {
            setStatus(t('Could not detect the Key ID from the file name. Rename the file to AuthKey_<Key ID>.p8.'), 'err');
            return;
        }
        if (asc.keyType !== 'individual' && !asc.issuerId) {
            setStatus(t('Enter the Issuer ID for a Team API Key.'), 'err');
            return;
        }
        verifyBtn.disabled = true;
        setStatus(t('Connecting…'), '');
        try {
            const jwt = await buildJwt(asc);
            const res = await window.__TAURI__.core.invoke('appstore_connect_get', { jwt, path: '/v1/apps?limit=1' });
            if (res && res.status === 200) {
                asc.verified = true;
                asc.verifiedAt = new Date().toISOString();
                persist();
                paintButton();
                setStatus(t('Connected'), 'ok');
                setTimeout(() => {
                    closeModal();
                    // After signing in, go straight to the account/user page.
                    if (typeof setAccountPage === 'function' && !accountPageActive) setAccountPage(true);
                }, 500);
            } else {
                asc.verified = false;
                persist();
                paintButton();
                let detail = '';
                try { detail = JSON.parse(res.body).errors[0].detail || ''; } catch (e) { /* ignore */ }
                setStatus(t('Verification failed (HTTP {code})', { code: res ? res.status : 0 }) +
                    (detail ? ' — ' + detail : ''), 'err');
            }
        } catch (e) {
            asc.verified = false;
            persist();
            paintButton();
            setStatus(t('Verification failed: {msg}', { msg: e.message || e }), 'err');
        }
        updateConnectEnabled();
    }

    function openModal() { paintForm(); modal.classList.add('visible'); }
    function closeModal() { modal.classList.remove('visible'); }
    function cancelLogin() {
        // Cancel discards the .p8 chosen in this attempt: the next sign-in
        // starts over and asks to select the key file again.
        asc.privateKey = '';
        asc.privateKeyName = '';
        asc.keyId = '';
        asc.verified = false;
        persist();
        setStatus('');
        paintForm();
        paintButton();
        closeModal();
    }

    btn.addEventListener('click', () => {
        // Signed in -> the account page; otherwise the API key login dialog.
        if (asc.verified && typeof setAccountPage === 'function') setAccountPage(true);
        else openModal();
    });
    closeBtn?.addEventListener('click', cancelLogin);
    modal.addEventListener('click', (e) => { if (e.target === modal) cancelLogin(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('visible')) cancelLogin();
    });

    for (const card of typeCards) {
        card.addEventListener('click', () => {
            asc.keyType = card.dataset.keytype === 'individual' ? 'individual' : 'team';
            asc.verified = false;
            persist();
            paintForm();
            setStatus('');
        });
    }
    issuerInput.addEventListener('input', () => {
        asc.issuerId = issuerInput.value.trim();
        asc.verified = false;
        persist();
        updateIssuerHint();
        updateConnectEnabled();
    });
    selectBtn?.addEventListener('click', pickKeyFile);
    verifyBtn.addEventListener('click', verify);

    if (ascMigrated) persist();
    paintButton();
    paintForm();

    // Expose the signing helpers for the account page (ASC API client).
    window.DeerWorksASC = {
        getCreds() {
            try {
                const c = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') || {};
                if (c.keyType !== 'individual') c.keyType = 'team';
                return c;
            } catch (e) { return {}; }
        },
        buildJwt,
        setApiKeyName(name) {
            asc.apiKeyName = String(name || '').trim();
            persist();
            paintButton();
            if (typeof accountPageActive !== 'undefined' && accountPageActive) renderAccountPage();
        },
        signOut() {
            asc = {};
            try { localStorage.removeItem(STORE_KEY); localStorage.removeItem(ASC_ACCOUNT_CACHE_KEY); } catch (e) { /* ignore */ }
            _ascAccount = null;
            paintForm();
            paintButton();
            closeModal();
            if (typeof setAccountPage === 'function') setAccountPage(false);
        },
        refresh() { try { asc = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') || {}; } catch (e) { asc = {}; } paintButton(); paintForm(); }
    };
}
initAppStoreConnect();

// ---- App Store Connect API client used by the account page ----
let _ascJwtCache = null;
async function ascGetJwt() {
    const api = window.DeerWorksASC;
    if (!api) throw new Error('App Store Connect is not initialised');
    const creds = api.getCreds();
    const key = (creds.keyId || '') + '|' + (creds.issuerId || '');
    const now = Date.now();
    if (_ascJwtCache && _ascJwtCache.key === key && _ascJwtCache.exp > now + 60000) return _ascJwtCache.jwt;
    const jwt = await api.buildJwt(creds);
    _ascJwtCache = { jwt, key, exp: now + 8 * 60 * 1000 };
    return jwt;
}
async function ascApiGet(path) {
    // Optional progress observer for the ASC import dialog (one tick per
    // actual HTTP request, incl. every pagination page).
    const tr = _ascImportTracker;
    if (tr) tr.begin(path);
    try {
        const jwt = await ascGetJwt();
        const res = await window.__TAURI__.core.invoke('appstore_connect_get', { jwt, path });
        let json = null;
        try { json = JSON.parse(res.body || 'null'); } catch (e) { json = null; }
        if (!res || res.status >= 400) {
            const first = json && json.errors && json.errors[0];
            const detail = first ? (first.detail || first.title || '') : '';
            const err = new Error(detail || ('HTTP ' + (res ? res.status : 0)));
            err.status = res ? res.status : 0;
            throw err;
        }
        if (tr) tr.end(path, true);
        return json || {};
    } catch (e) {
        if (tr) tr.end(path, false);
        throw e;
    }
}

function ascPathFromLink(link) {
    try {
        const u = new URL(String(link), 'https://api.appstoreconnect.apple.com');
        return u.pathname + u.search;
    } catch (e) { return null; }
}

// GET a list endpoint, following links.next pagination. Every page is a
// real request (counted by the import progress observer).
async function ascApiGetPaged(path) {
    const out = { data: [], included: [], meta: {} };
    let next = path, pages = 0;
    while (next && pages < 50) {
        const j = await ascApiGet(next);
        if (Array.isArray(j.data)) out.data.push(...j.data);
        if (Array.isArray(j.included)) out.included.push(...j.included);
        if (j.meta) out.meta = j.meta;
        next = (j.links && j.links.next) ? ascPathFromLink(j.links.next) : null;
        pages++;
    }
    return out;
}


// From Gallery picker modal wiring
(function setupGalleryPickModal() {
    const modal = document.getElementById('gallery-pick-modal');
    if (!modal) return;
    document.getElementById('gallery-pick-cancel')?.addEventListener('click', closeGalleryPickModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeGalleryPickModal(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('visible')) closeGalleryPickModal();
    });
})();

// ===== Account page (App Store Connect) =====
// Full-page account view opened from the bottom-left button when signed in:
// user info, team members, the ASC app list, DeerWorks project bindings and
// the ASC → Metadata download (diff preview before overwrite).
let _ascAccount = null;
const _ascIconUrls = new Map();     // appId -> object URL
let _ascDownloadCtx = null;
let _ascImportTracker = null;   // progress observer during an ASC import
let _ascImportRun = 0;          // token: bumped on cancel/close to invalidate stale runs

// Last fetched account snapshot (ASC apps + team users) so the account page
// paints instantly when re-opened / after a restart — the network refresh
// then happens in the background and replaces it when it lands.
const ASC_ACCOUNT_CACHE_KEY = 'deerworks.ascAccountCache.v1';
function ascSaveAccountCache(st) {
    try {
        localStorage.setItem(ASC_ACCOUNT_CACHE_KEY, JSON.stringify({
            fetchedAt: st.fetchedAt, apps: st.apps, users: st.users, usersError: st.usersError,
            projects: st.projects
        }));
    } catch (e) { /* ignore */ }
}
function ascReadAccountCache() {
    try {
        const j = JSON.parse(localStorage.getItem(ASC_ACCOUNT_CACHE_KEY) || 'null');
        if (j && Array.isArray(j.apps)) return j;
    } catch (e) { /* ignore */ }
    return null;
}

function ascAccountState() {
    if (!_ascAccount) {
        _ascAccount = { loading: false, loaded: false, error: '', apps: [], users: [], usersError: '', projects: [], fetchedAt: 0 };
        const cached = ascReadAccountCache();
        if (cached) {
            _ascAccount.apps = cached.apps;
            _ascAccount.users = cached.users || [];
            _ascAccount.usersError = cached.usersError || '';
            _ascAccount.fetchedAt = cached.fetchedAt || 0;
            _ascAccount.projects = Array.isArray(cached.projects) ? cached.projects : [];
            _ascAccount.loaded = true;
        }
    }
    return _ascAccount;
}

function setAccountPage(on) {
    on = !!on;
    if (on === accountPageActive) { if (on) renderAccountPage(); return; }
    accountPageActive = on;
    document.body.classList.toggle('account-mode', on);
    const page = document.getElementById('account-page');
    if (page) page.setAttribute('aria-hidden', on ? 'false' : 'true');
    const sd = document.getElementById('statusbar-device');
    if (sd) sd.textContent = workspaceStatusLabel();
    if (on) {
        // The body-level selection SVG is hidden with the canvas by
        // drawSelectionOverlay(), but do it immediately so the account
        // page never paints a leftover frame from the editor.
        hideCanvasSelectionOverlay();
        // Paint first (cached snapshot), then refresh from ASC in the
        // background — the cached list stays visible while updating.
        renderAccountPage();
        if (galleryActive && typeof setGalleryMode === 'function') setGalleryMode(false);
        loadAccountData(true);
    } else if (typeof drawSelectionOverlay === 'function') {
        // Back to the canvas: selection chrome was hidden while the account
        // page replaced the canvas — repaint it (callers don't always
        // trigger updateCanvas on this path).
        drawSelectionOverlay();
    }
}

function ascMaskIssuer(s) {
    s = String(s || '');
    if (s.length <= 14) return s;
    return s.slice(0, 8) + '…' + s.slice(-4);
}

function ascBuildField(label, value, cls, copyText) {
    const wrap = document.createElement('div');
    wrap.className = 'account-field';
    const l = document.createElement('div');
    l.className = 'account-field-label';
    l.textContent = label;
    const row = document.createElement('div');
    row.className = 'account-field-valrow';
    const v = document.createElement('div');
    v.className = 'account-field-value' + (cls ? ' ' + cls : '');
    v.textContent = value;
    row.appendChild(v);
    if (copyText) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'account-field-copy';
        btn.title = t('Copy');
        btn.setAttribute('aria-label', t('Copy') + ' ' + label);
        const copyIcon = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
        const checkIcon = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
        btn.innerHTML = copyIcon;
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            try {
                await navigator.clipboard.writeText(String(copyText));
                btn.innerHTML = checkIcon;
                btn.classList.add('copied');
                clearTimeout(btn._resetTimer);
                btn._resetTimer = setTimeout(() => {
                    btn.innerHTML = copyIcon;
                    btn.classList.remove('copied');
                }, 1200);
            } catch (err) { /* ignore */ }
        });
        row.appendChild(btn);
    }
    wrap.append(l, row);
    return wrap;
}

let _ascTeamExpanded = false;

function ascDateLocale() {
    // Date formatting follows the UI language, not the macOS system locale.
    const lang = (window.I18n && window.I18n.getLang && window.I18n.getLang()) || 'en';
    return lang === 'en' ? 'en-US' : lang;
}

function renderAccountPage() {
    if (!accountPageActive) return;
    const st = ascAccountState();
    const creds = (window.DeerWorksASC && window.DeerWorksASC.getCreds()) || {};

    const titleEl = document.getElementById('account-title');
    if (titleEl) titleEl.textContent = String(creds.apiKeyName || '').trim() || t('Account');

    const tags = document.getElementById('account-head-tags');
    if (tags) {
        tags.innerHTML = '';
        const vt = document.createElement('span');
        vt.className = 'account-verified-tag' + (creds.verified ? ' ok' : '');
        const dot = document.createElement('span');
        dot.className = 'account-conn-dot' + (creds.verified ? ' ok' : '');
        vt.append(dot, document.createTextNode(creds.verified ? t('Connection Verified') : t('Connection not verified')));
        const kt = document.createElement('span');
        kt.className = 'account-keytype-tag';
        kt.textContent = creds.keyType === 'individual' ? t('Individual API Key') : t('Team API Key');
        tags.append(vt, kt);
    }

    // "Updated …" sits in the header, left of the Refresh button.
    const updEl = document.getElementById('account-updated');
    if (updEl) {
        const bits = [];
        if (st.fetchedAt) {
            bits.push(t('Updated {date}', {
                date: new Date(st.fetchedAt).toLocaleDateString(ascDateLocale(), { month: 'short', day: 'numeric', year: 'numeric' })
            }));
        }
        if (st.loading) bits.push(t('Updating…'));
        updEl.textContent = bits.join(' · ');
    }

    const grid = document.getElementById('account-overview-grid');
    if (grid) {
        grid.innerHTML = '';
        const holder = (st.users || []).find(u => Array.isArray(u.roles) && u.roles.includes('ACCOUNT_HOLDER'))
            || (st.users || []).find(u => Array.isArray(u.roles) && u.roles.includes('ADMIN'))
            || (st.users || [])[0] || null;
        const holderName = holder
            ? (((holder.firstName || '') + ' ' + (holder.lastName || '')).trim() || holder.username || '')
            : '';
        grid.appendChild(ascBuildField(t('Account Holder'), holderName || '—', holderName ? '' : 'muted', holderName || ''));
        grid.appendChild(ascBuildField('Key ID', creds.keyId || '—', '', creds.keyId || ''));
        if (creds.keyType !== 'individual') {
            const issuerField = ascBuildField('Issuer ID', ascMaskIssuer(creds.issuerId) || '—', '', creds.issuerId || '');
            grid.appendChild(issuerField);
        }
    }

    // Team Members — collapsed by default.
    const teamToggle = document.getElementById('account-team-toggle');
    const teamLabel = document.getElementById('account-team-toggle-label');
    const teamHint = document.getElementById('account-team-hint');
    const teamBody = document.getElementById('account-team-body');
    const nUsers = (st.users || []).length;
    if (teamLabel) {
        teamLabel.textContent = t('Team Members') + ' · ' + (nUsers === 1 ? t('1 member') : t('{n} members', { n: nUsers }));
    }
    if (teamToggle) {
        teamToggle.classList.toggle('open', _ascTeamExpanded);
        teamToggle.setAttribute('aria-expanded', _ascTeamExpanded ? 'true' : 'false');
    }
    if (teamHint) {
        if (_ascTeamExpanded) teamHint.textContent = '';
        else if (st.usersError) teamHint.textContent = t('Could not read team members: {msg}', { msg: st.usersError });
        else teamHint.textContent = t('Expand to view account users and roles.');
    }
    if (teamBody) {
        teamBody.hidden = !_ascTeamExpanded;
        teamBody.innerHTML = '';
        if (_ascTeamExpanded) {
            if (st.usersError) {
                const n = document.createElement('div');
                n.className = 'account-note';
                n.textContent = t('Could not read team members: {msg}', { msg: st.usersError });
                teamBody.appendChild(n);
            } else if (!st.users.length) {
                const n = document.createElement('div');
                n.className = 'account-note';
                n.textContent = st.loading ? t('Loading…') : t('No team members returned');
                teamBody.appendChild(n);
            } else {
                const table = document.createElement('table');
                table.className = 'account-users-table';
                const thead = document.createElement('thead');
                const hr = document.createElement('tr');
                for (const h of [t('Name'), t('Email'), t('Roles')]) {
                    const th = document.createElement('th'); th.textContent = h; hr.appendChild(th);
                }
                thead.appendChild(hr); table.appendChild(thead);
                const tb = document.createElement('tbody');
                for (const u of st.users) {
                    const tr = document.createElement('tr');
                    const nm = ((u.firstName || '') + ' ' + (u.lastName || '')).trim();
                    const td1 = document.createElement('td'); td1.textContent = nm || '—';
                    const td2 = document.createElement('td'); td2.textContent = u.username || '—';
                    const td3 = document.createElement('td'); td3.className = 'muted';
                    td3.textContent = (u.roles || []).join(', ') || '—';
                    tr.append(td1, td2, td3); tb.appendChild(tr);
                }
                table.appendChild(tb);
                teamBody.appendChild(table);
            }
        }
    }

    ascRenderAppList();
}

function ascAppPlatformLabel(p) {
    if (p === 'IOS') return 'iOS';
    if (p === 'MAC_OS') return 'macOS';
    if (p === 'TV_OS') return 'tvOS';
    if (p === 'VISION_OS') return 'visionOS';
    return p || '';
}
function ascHumanState(s) {
    const t0 = String(s || '').toLowerCase().replace(/_/g, ' ');
    return t0 ? t0.charAt(0).toUpperCase() + t0.slice(1) : '';
}
function ascNorm(v) { return String(v || '').trim().toLowerCase(); }

function ascEffectiveBinding(app) {
    const st = ascAccountState();
    const manualMatches = st.projects.filter(p => p.ascBinding && p.ascBinding.appId === app.id);
    if (manualMatches.length) {
        const current = manualMatches.find(p => p.id === currentProjectId);
        return { project: current || manualMatches[0], auto: false };
    }
    const nb = ascNorm(app.bundleId), ns = ascNorm(app.sku);
    if (nb) {
        const hit = st.projects.find(p => ascNorm(p.bundleId) === nb);
        if (hit) return { project: hit, auto: true };
    }
    if (ns) {
        const hit = st.projects.find(p => ascNorm(p.sku) === ns);
        if (hit) return { project: hit, auto: true };
    }
    return null;
}

async function ascLoadAppIcon(app, img) {
    if (!app.iconUrl) { img.style.visibility = 'hidden'; return; }
    const cached = _ascIconUrls.get(app.id);
    if (cached) { img.src = cached; return; }
    try {
        const bytes = await window.__TAURI__.core.invoke('appstore_fetch_asset', { url: app.iconUrl });
        const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const url = URL.createObjectURL(new Blob([view]));
        _ascIconUrls.set(app.id, url);
        img.src = url;
    } catch (e) { img.style.visibility = 'hidden'; }
}

function ascBindOptionLabel(p) {
    return p.id === currentProjectId ? p.name + ' ' + t('(Current Project)') : p.name;
}

function ascBuildBindDropdown(app, bound) {
    const st = ascAccountState();
    const proj = document.createElement('div');
    proj.className = 'account-app-project';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'account-bind-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (bound && bound.auto) btn.title = t('Auto-matched by Bundle ID / SKU');

    const label = document.createElement('span');
    label.className = 'account-bind-btn-label';
    const chosen = bound ? st.projects.find(p => p.id === bound.project.id) : null;
    label.textContent = chosen ? ascBindOptionLabel(chosen) : (bound && bound.project ? bound.project.name : t('Not linked'));
    const chev = document.createElement('span');
    chev.className = 'account-bind-chevron';
    chev.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    btn.append(label, chev);

    const menu = document.createElement('div');
    menu.className = 'account-bind-menu';
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;

    const addItem = (text, value, selected) => {
        const it = document.createElement('button');
        it.type = 'button';
        it.className = 'account-bind-item' + (selected ? ' selected' : '');
        it.setAttribute('role', 'option');
        it.setAttribute('aria-selected', selected ? 'true' : 'false');
        it.textContent = text;
        it.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            menu.hidden = true;
            btn.setAttribute('aria-expanded', 'false');
            const cur = bound ? bound.project.id : '';
            if (value === cur) return;
            await ascHandleBindChange(app, value);
        });
        menu.appendChild(it);
        return it;
    };

    addItem(t('Not linked'), '', !bound);
    const sep = document.createElement('div');
    sep.className = 'account-bind-sep';
    sep.setAttribute('aria-hidden', 'true');
    menu.appendChild(sep);
    for (const p of st.projects) addItem(ascBindOptionLabel(p), p.id, !!bound && bound.project.id === p.id);

    btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const opening = menu.hidden;
        document.querySelectorAll('.account-bind-menu').forEach(m => { m.hidden = true; });
        document.querySelectorAll('.account-bind-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
        menu.hidden = !opening;
        btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
    });

    proj.append(btn, menu);
    return proj;
}

function ascPlatformStates(app) {
    const order = { IOS: 0, MAC_OS: 1, TV_OS: 2, VISION_OS: 3 };
    const sortFn = (a, b) => (order[a.platform] ?? 9) - (order[b.platform] ?? 9);
    if (Array.isArray(app.platformStates) && app.platformStates.length) return app.platformStates.slice().sort(sortFn);
    // Fallback for older cached data: derive the newest state per platform.
    const out = [], seen = new Set();
    const vs = (app.versions || []).slice().sort((a, b) => String(b.createdDate || '').localeCompare(String(a.createdDate || '')));
    for (const v of vs) {
        if (!v.platform || seen.has(v.platform)) continue;
        seen.add(v.platform);
        out.push({ platform: v.platform, state: v.appStoreState || v.appVersionState || '', versionString: v.versionString || '' });
    }
    if (!out.length && app.platform) out.push({ platform: app.platform, state: app.state || '', versionString: app.versionString || '' });
    return out.sort(sortFn);
}

function buildAscAppRow(app) {
    const st = ascAccountState();
    const bound = ascEffectiveBinding(app);
    const row = document.createElement('div');
    row.className = 'account-app-row';

    // App Identity
    const ident = document.createElement('div');
    ident.className = 'account-app-identity';
    const img = document.createElement('img');
    img.className = 'account-app-icon';
    img.alt = '';
    ascLoadAppIcon(app, img);
    const text = document.createElement('div');
    text.className = 'account-app-text';
    const nm = document.createElement('div');
    nm.className = 'account-app-name';
    nm.textContent = app.name || app.bundleId || app.id;
    const meta = document.createElement('div');
    meta.className = 'account-app-meta';
    meta.textContent = [app.bundleId, app.versionString].filter(Boolean).join(' · ');
    text.append(nm, meta);
    ident.append(img, text);
    row.appendChild(ident);

    // Platform & Status (secondary, low-contrast information) — one block
    // per platform, each showing that platform's newest version state.
    const stat = document.createElement('div');
    stat.className = 'account-app-status';
    for (const ps of ascPlatformStates(app)) {
        const block = document.createElement('div');
        block.className = 'account-app-platform-state';
        const pf = document.createElement('span');
        pf.className = 'account-app-platform';
        pf.textContent = ascAppPlatformLabel(ps.platform);
        const stt = document.createElement('span');
        stt.className = 'account-app-state state-' + String(ps.state || '').toLowerCase().replace(/_/g, '-');
        stt.textContent = ascHumanState(ps.state);
        block.append(pf, stt);
        stat.appendChild(block);
    }
    row.appendChild(stat);

    // DeerWorks Project — custom dropdown (so we can separate "Not linked"
    // from the project list with a divider line).
    row.appendChild(ascBuildBindDropdown(app, bound));

    // Action
    const act = document.createElement('div');
    act.className = 'account-app-action';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'asc-btn account-app-action-btn';
    if (bound) {
        btn.textContent = t('Sync Data');
        btn.addEventListener('click', () => ascStartDownload(app));
    } else {
        btn.textContent = t('Create Project');
        btn.addEventListener('click', () => ascCreateProjectForApp(app));
    }
    act.appendChild(btn);
    row.appendChild(act);
    return row;
}

function ascRenderAppList() {
    const st = ascAccountState();
    const host = document.getElementById('account-apps-list');
    if (!host) return;
    const subEl = document.getElementById('account-apps-sub');
    if (subEl) subEl.textContent = t('{n} in App Store Connect', { n: st.apps.length });
    host.innerHTML = '';
    // Only show the loading placeholder when there is nothing cached yet;
    // a background refresh keeps the previous list on screen.
    if (st.loading && !st.apps.length) {
        const d = document.createElement('div'); d.className = 'account-apps-empty';
        d.textContent = t('Loading…');
        host.appendChild(d);
        return;
    }
    if (st.error) {
        const d = document.createElement('div'); d.className = 'account-error';
        d.textContent = st.error;
        host.appendChild(d);
        if (!st.apps.length) return;
    }
    if (!st.apps.length) {
        const d = document.createElement('div'); d.className = 'account-apps-empty';
        d.textContent = t('No apps found for this App Store Connect account');
        host.appendChild(d);
        return;
    }
    const q = String(document.getElementById('account-app-search')?.value || '').trim().toLowerCase();
    const plat = document.getElementById('account-app-platform')?.value || 'all';
    const apps = st.apps.filter(a => {
        if (plat !== 'all' && !(a.platforms || []).includes(plat)) return false;
        if (!q) return true;
        return ((a.name || '') + ' ' + (a.bundleId || '') + ' ' + (a.sku || '')).toLowerCase().includes(q);
    });
    if (!apps.length) {
        const d = document.createElement('div'); d.className = 'account-apps-empty';
        d.textContent = t('No apps match the search');
        host.appendChild(d);
        return;
    }
    for (const a of apps) host.appendChild(buildAscAppRow(a));
}

function ascLoadProjectSummaries() {
    return new Promise((resolve) => {
        const out = [];
        try {
            const tx = db.transaction([PROJECTS_STORE], 'readonly');
            const req = tx.objectStore(PROJECTS_STORE).openCursor();
            req.onsuccess = (e) => {
                const cur = e.target.result;
                if (!cur) { resolve(out); return; }
                const rec = cur.value || {};
                const info = (rec.appMetadata && rec.appMetadata.appInfo) || {};
                const id = rec.id || cur.key;
                const meta = (Array.isArray(projects) ? projects : []).find(p => p.id === id);
                // Only projects that exist in the project list (meta) are
                // selectable — the projects store can hold orphaned records
                // from deleted projects.
                if (!meta) { cur.continue(); return; }
                out.push({
                    id,
                    name: meta.name || rec.name || 'Project',
                    bundleId: info.bundleId || '',
                    sku: info.sku || '',
                    ascBinding: rec.ascBinding || null
                });
                cur.continue();
            };
            req.onerror = () => resolve(out);
        } catch (e) { resolve(out); }
    });
}

function ascReadRecord(projectId) {
    return new Promise((resolve) => {
        try {
            const tx = db.transaction([PROJECTS_STORE], 'readonly');
            const req = tx.objectStore(PROJECTS_STORE).get(projectId);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
    });
}
function ascWriteRecord(rec) {
    return new Promise((resolve) => {
        try {
            const tx = db.transaction([PROJECTS_STORE], 'readwrite');
            tx.objectStore(PROJECTS_STORE).put(rec);
            tx.oncomplete = resolve; tx.onerror = resolve;
        } catch (e) { resolve(); }
    });
}

async function ascWriteProjectBinding(projectId, binding) {
    const rec = await ascReadRecord(projectId);
    if (!rec) return;
    rec.ascBinding = binding || null;
    await ascWriteRecord(rec);
    if (projectId === currentProjectId) {
        state.ascBinding = binding || null;
        if (typeof scheduleProjectFileSave === 'function') scheduleProjectFileSave();
    }
}

async function ascClearOtherBindingsForApp(appId, exceptProjectId) {
    if (!appId) return;
    try {
        const recs = await new Promise((resolve) => {
            const out = [];
            const tx = db.transaction([PROJECTS_STORE], 'readonly');
            const req = tx.objectStore(PROJECTS_STORE).openCursor();
            req.onsuccess = (e) => {
                const cur = e.target.result;
                if (!cur) { resolve(out); return; }
                out.push(cur.value);
                cur.continue();
            };
            req.onerror = () => resolve(out);
        });
        for (const rec of recs) {
            if (rec && rec.id !== exceptProjectId && rec.ascBinding && rec.ascBinding.appId === appId) {
                rec.ascBinding = null;
                await ascWriteRecord(rec);
            }
        }
    } catch (e) { /* ignore */ }
}

async function ascHandleBindChange(app, projectId) {
    const st = ascAccountState();
    // one-to-one: clear any other project manually bound to this app
    for (const p of st.projects) {
        if (p.ascBinding && p.ascBinding.appId === app.id && p.id !== projectId) {
            await ascWriteProjectBinding(p.id, null);
            p.ascBinding = null;
        }
    }
    if (projectId) {
        const binding = { appId: app.id, bundleId: app.bundleId || '', sku: app.sku || '', name: app.name || '' };
        await ascWriteProjectBinding(projectId, binding);
        await ascClearOtherBindingsForApp(app.id, projectId);
        const p = st.projects.find(x => x.id === projectId);
        if (p) p.ascBinding = binding;
    }
    // Keep the instant-paint snapshot's project bindings in sync.
    ascSaveAccountCache(st);
    renderAccountPage();
}

function ascImageUrl(asset) {
    if (!asset || !asset.templateUrl) return '';
    return String(asset.templateUrl)
        .replace('{w}', String(asset.width || 1024))
        .replace('{h}', String(asset.height || 1024))
        .replace('{f}', 'png');
}

async function ascFetchApps() {
    const out = await ascApiGet('/v1/apps?limit=200&include=appStoreIcon');
    const icons = new Map((out.included || []).filter(x => x.type === 'buildIcons').map(x => [x.id, x]));
    const apps = (out.data || []).map(a => {
        const rel = a.relationships && a.relationships.appStoreIcon && a.relationships.appStoreIcon.data;
        const ic = rel ? icons.get(rel.id) : null;
        const asset = ic && ic.attributes && ic.attributes.iconAsset;
        return {
            id: a.id, name: a.attributes.name || '', bundleId: a.attributes.bundleId || '',
            sku: a.attributes.sku || '', primaryLocale: a.attributes.primaryLocale || '',
            iconUrl: asset ? ascImageUrl(asset) : '',
            platform: '', state: '', versionString: '', latestVersionId: '', versions: [], platforms: []
        };
    });
    await Promise.all(apps.map(async (app) => {
        try {
            const v = await ascApiGet('/v1/apps/' + encodeURIComponent(app.id) +
                '/appStoreVersions?limit=200&fields[appStoreVersions]=platform,versionString,appStoreState,appVersionState,createdDate');
            const vs = (v.data || []).map(x => Object.assign({ id: x.id }, x.attributes || {}));
            vs.sort((a, b) => String(b.createdDate || '').localeCompare(String(a.createdDate || '')));
            app.versions = vs;
            const latest = vs[0];
            if (latest) {
                app.platform = latest.platform || '';
                app.state = latest.appStoreState || latest.appVersionState || '';
                app.versionString = latest.versionString || '';
                app.latestVersionId = latest.id;
            }
            app.platforms = Array.from(new Set(vs.map(x => x.platform).filter(Boolean)));
            // Newest version *per platform* (an app can have an iOS version
            // and a macOS version in different states).
            const platMap = new Map();
            for (const v of vs) {
                if (!v.platform || platMap.has(v.platform)) continue;
                platMap.set(v.platform, {
                    platform: v.platform,
                    state: v.appStoreState || v.appVersionState || '',
                    versionString: v.versionString || ''
                });
            }
            const platOrder = { IOS: 0, MAC_OS: 1, TV_OS: 2, VISION_OS: 3 };
            app.platformStates = Array.from(platMap.values()).sort(
                (a, b) => (platOrder[a.platform] ?? 9) - (platOrder[b.platform] ?? 9));
        } catch (e) { app.versionError = e.message; }
    }));
    return apps;
}

async function ascFetchUsers() {
    const out = await ascApiGet('/v1/users?limit=50');
    return (out.data || []).map(u => ({
        id: u.id,
        firstName: (u.attributes && u.attributes.firstName) || '',
        lastName: (u.attributes && u.attributes.lastName) || '',
        username: (u.attributes && u.attributes.username) || '',
        roles: (u.attributes && u.attributes.roles) || []
    }));
}

async function loadAccountData(force) {
    const st = ascAccountState();
    if (st.loading) return;
    if (st.loaded && !force) { renderAccountPage(); return; }
    st.loading = true;
    st.error = '';
    // Project bindings live in local IndexedDB — load them first so the
    // linked/unlinked state paints immediately, before the network refresh.
    try {
        const ps = await ascLoadProjectSummaries();
        if (ps.length || !st.projects.length) st.projects = ps;
    } catch (e) { /* ignore */ }
    renderAccountPage();
    try {
        st.apps = await ascFetchApps();
        try { st.users = await ascFetchUsers(); st.usersError = ''; }
        catch (e) { st.users = []; st.usersError = e.message || String(e); }
        st.projects = await ascLoadProjectSummaries();
        // Heal legacy duplicate bindings: an ASC app may be bound to only
        // one DeerWorks project — keep the open project's binding if any.
        try {
            const byApp = new Map();
            for (const p of st.projects) {
                const aid = p.ascBinding && p.ascBinding.appId;
                if (!aid) continue;
                if (!byApp.has(aid)) byApp.set(aid, []);
                byApp.get(aid).push(p);
            }
            for (const list of byApp.values()) {
                if (list.length < 2) continue;
                const keep = list.find(p => p.id === currentProjectId) || list[0];
                for (const p of list) {
                    if (p === keep) continue;
                    await ascWriteProjectBinding(p.id, null);
                    p.ascBinding = null;
                }
            }
        } catch (e) { /* ignore */ }
        st.loaded = true;
        st.fetchedAt = Date.now();
        ascSaveAccountCache(st);
        _ascJwtCache = null;   // token is short-lived; next load signs a fresh one
    } catch (e) {
        st.error = e.message || String(e);
        st.loaded = false;
    }
    st.loading = false;
    renderAccountPage();
}

// ---- ASC → Metadata download (diff preview first) ----
function ascAssetDirForFilePath(filePath) {
    if (!filePath) return '';
    const clean = String(filePath).replace(/[\\/]+$/, '');
    const slash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    const dir = slash >= 0 ? clean.slice(0, slash) : '';
    let base = slash >= 0 ? clean.slice(slash + 1) : clean;
    base = base.replace(/\.(deer|deerworks|shotsuno)$/i, '');
    return (dir ? dir + '/' : '') + base + '.asc';
}

async function ascFetchAppBundle(app, onPhase) {
    const phase = (p) => { try { if (onPhase) onPhase(p); } catch (e) { /* ignore */ } };
    let versions = (app.versions || []).slice();
    if (!versions.length) {
        // The list load may have failed to get this app's versions (e.g. a
        // transient request error) — try once more on demand.
        try {
            const v = await ascApiGetPaged('/v1/apps/' + encodeURIComponent(app.id) +
                '/appStoreVersions?limit=200&fields[appStoreVersions]=platform,versionString,appStoreState,appVersionState,createdDate');
            versions = (v.data || []).map(x => Object.assign({ id: x.id }, x.attributes || {}));
            app.versions = versions;
            app.versionError = null;
        } catch (e) { app.versionError = e.message || String(e); }
    }
    versions.sort((a, b) =>
        String(b.createdDate || '').localeCompare(String(a.createdDate || '')));
    const latest = versions[0];
    if (!latest) {
        throw new Error(t('No App Store version found for this app') +
            (app.versionError ? ' (' + app.versionError + ')' : ''));
    }

    phase('appinfo');
    const infoJson = await ascApiGetPaged('/v1/apps/' + encodeURIComponent(app.id) + '/appInfos?limit=10&include=primaryCategory,secondaryCategory');
    const infoList = infoJson.data || [];
    const appInfo = infoList[0] || null;
    let infoLocs = [], category = '', secondaryCategory = '';
    // There can be several appInfos (e.g. one per platform state) — take the
    // categories from the first one that actually has them.
    for (const ai of infoList) {
        if (!category) {
            const cat = ai.relationships && ai.relationships.primaryCategory && ai.relationships.primaryCategory.data;
            if (cat) category = cat.id;
        }
        if (!secondaryCategory) {
            const cat2 = ai.relationships && ai.relationships.secondaryCategory && ai.relationships.secondaryCategory.data;
            if (cat2) secondaryCategory = cat2.id;
        }
    }
    if (appInfo) {
        const il = await ascApiGetPaged('/v1/appInfos/' + encodeURIComponent(appInfo.id) + '/appInfoLocalizations?limit=200');
        infoLocs = (il.data || []).map(d => ({
            locale: d.attributes.locale,
            name: d.attributes.name || '',
            subtitle: d.attributes.subtitle || ''
        }));
    }

    phase('localizations');
    const locJson = await ascApiGetPaged('/v1/appStoreVersions/' + encodeURIComponent(latest.id) + '/appStoreVersionLocalizations?limit=200');
    const vLocs = (locJson.data || []).map(d => ({
        id: d.id, locale: d.attributes.locale,
        description: d.attributes.description || '',
        keywords: d.attributes.keywords || '',
        whatsNew: d.attributes.whatsNew || '',
        promotionalText: d.attributes.promotionalText || '',
        supportUrl: d.attributes.supportUrl || '',
        marketingUrl: d.attributes.marketingUrl || ''
    }));

    phase('screenshots');
    const fetchScreenshotsForLocs = async (locs) => {
        const shots = [];
        for (const loc of locs) {
            try {
                const s = await ascApiGetPaged('/v1/appStoreVersionLocalizations/' + encodeURIComponent(loc.id) +
                    '/appScreenshotSets?limit=50&include=appScreenshots');
                const shotsById = new Map((s.included || []).filter(x => x.type === 'appScreenshots').map(x => [x.id, x]));
                for (const set of (s.data || [])) {
                    const ids = (set.relationships && set.relationships.appScreenshots && set.relationships.appScreenshots.data) || [];
                    let n = 0;
                    for (const ref of ids) {
                        const shot = shotsById.get(ref.id);
                        if (!shot) continue;
                        const asset = shot.attributes && shot.attributes.imageAsset;
                        if (!asset) continue;
                        n++;
                        shots.push({
                            locale: loc.locale,
                            displayType: set.attributes.screenshotDisplayType || '',
                            fileName: shot.attributes.fileName || '',
                            url: ascImageUrl(asset),
                            index: n
                        });
                    }
                }
            } catch (e) { /* empty or forbidden screenshot set */ }
        }
        return shots;
    };

    let screenshots = await fetchScreenshotsForLocs(vLocs);
    let screenshotsVersion = null;
    if (!screenshots.length) {
        // The newest version may not have screenshots yet (e.g. a brand-new
        // macOS version in PREPARE_FOR_SUBMISSION). Fall back to the most
        // recent older version that does have App Store screenshot sets.
        for (const v of versions.slice(1, 15)) {
            try {
                const lj = await ascApiGetPaged('/v1/appStoreVersions/' + encodeURIComponent(v.id) + '/appStoreVersionLocalizations?limit=200');
                const locs = (lj.data || []).map(d => ({ id: d.id, locale: d.attributes.locale }));
                const shots = await fetchScreenshotsForLocs(locs);
                if (shots.length) { screenshots = shots; screenshotsVersion = v; break; }
            } catch (e) { /* try the next version */ }
        }
    }

    return {
        app,
        version: { id: latest.id, versionString: latest.versionString || '', platform: latest.platform || '' },
        screenshotsVersion: screenshotsVersion
            ? { versionString: screenshotsVersion.versionString || '', platform: screenshotsVersion.platform || '' }
            : null,
        category,
        secondaryCategory,
        infoLocalizations: infoLocs,
        versionLocalizations: vLocs,
        screenshots,
        iconUrl: app.iconUrl || ''
    };
}

function ascBundleLocales(bundle) {
    return Array.from(new Set([
        ...(bundle.infoLocalizations || []).map(x => x.locale),
        ...(bundle.versionLocalizations || []).map(x => x.locale)
    ].filter(Boolean)));
}

function ascBuildMetadataDiff(am, languages, bundle, stats) {
    const changes = [];
    const add = (label, oldVal, newVal, locale) => {
        const o = String(oldVal == null ? '' : oldVal), n = String(newVal == null ? '' : newVal);
        const changed = o !== n;
        if (stats) {
            if (changed) { if (o === '') stats.added++; else stats.updated++; }
            else stats.unchanged++;
            if (stats.all) stats.all.push({ label, oldVal: o, newVal: n, locale: locale || '', changed });
        }
        if (changed) changes.push({ label, oldVal: o, newVal: n, locale: locale || '' });
    };
    am.appInfo = am.appInfo || {};
    am.storeListings = am.storeListings || {};
    add(t('Bundle ID'), am.appInfo.bundleId, bundle.app.bundleId);
    add(t('SKU'), am.appInfo.sku, bundle.app.sku);
    add(t('App Category'), am.appInfo.category, bundle.category);
    add(t('Secondary Category'), am.appInfo.secondaryCategory, bundle.secondaryCategory || '');

    const infoByLocale = new Map((bundle.infoLocalizations || []).map(x => [x.locale, x]));
    const verByLocale = new Map((bundle.versionLocalizations || []).map(x => [x.locale, x]));
    const locales = ascBundleLocales(bundle);
    for (const loc of locales) {
        const sl = am.storeListings[loc] || {};
        const info = infoByLocale.get(loc), v = verByLocale.get(loc);
        if (info) {
            add(t('App Name'), sl.name, info.name, loc);
            add(t('Subtitle'), sl.subtitle, info.subtitle, loc);
        }
        if (v) {
            add(t('Description'), sl.description, v.description, loc);
            add(t('Keywords'), sl.keywords, v.keywords, loc);
            add(t('Promotional Text'), sl.promotionalText, v.promotionalText || '', loc);
            add(t('Support URL'), sl.supportUrl, v.supportUrl || '', loc);
            add(t('Marketing URL'), sl.marketingUrl, v.marketingUrl || '', loc);
        }
        if (v) add(t("What's new"), (am.release && am.release.whatsNew && am.release.whatsNew[loc]) || '', v.whatsNew, loc);
    }
    add(t('App Version'), (am.release && am.release.version) || '', bundle.version.versionString);
    return changes;
}

function ascApplyBundleToMetadata(am, languages, bundle) {
    am.appInfo = am.appInfo || {};
    am.storeListings = am.storeListings || {};
    am.release = am.release || { version: '', whatsNew: {} };
    if (!am.release.whatsNew) am.release.whatsNew = {};
    if (bundle.app.bundleId) am.appInfo.bundleId = bundle.app.bundleId;
    if (bundle.app.sku) am.appInfo.sku = bundle.app.sku;
    if (bundle.category) am.appInfo.category = bundle.category;
    if (bundle.secondaryCategory !== undefined) am.appInfo.secondaryCategory = bundle.secondaryCategory || '';
    for (const info of (bundle.infoLocalizations || [])) {
        const sl = am.storeListings[info.locale] || (am.storeListings[info.locale] = {});
        sl.name = info.name || '';
        sl.subtitle = info.subtitle || '';
    }
    for (const v of (bundle.versionLocalizations || [])) {
        const sl = am.storeListings[v.locale] || (am.storeListings[v.locale] = {});
        sl.description = v.description || '';
        sl.keywords = v.keywords || '';
        sl.promotionalText = v.promotionalText || '';
        sl.supportUrl = v.supportUrl || '';
        sl.marketingUrl = v.marketingUrl || '';
        if (v.whatsNew) am.release.whatsNew[v.locale] = v.whatsNew;
    }
    if (bundle.version.versionString) am.release.version = bundle.version.versionString;

    // Metadata locales are a separate list from the screenshot languages:
    // importing metadata must not add languages to projectLanguages.
    const metaLocales = ascBundleLocales(bundle);
    if (metaLocales.length) am.ascLocales = metaLocales;

    // Small read-only summary shown on the Metadata pages.
    const platformState = (bundle.app.platformStates || []).find(p => p.platform === bundle.version.platform);
    am.ascOverview = {
        appId: bundle.app.id || '',
        name: bundle.app.name || '',
        primaryLocale: bundle.app.primaryLocale || '',
        platforms: (bundle.app.platforms || []).slice(),
        version: bundle.version.versionString || '',
        platform: bundle.version.platform || '',
        state: (platformState && platformState.state) || bundle.app.state || '',
        screenshotsVersion: bundle.screenshotsVersion ? (bundle.screenshotsVersion.versionString || '') : ''
    };
}

function closeAscDownloadModal() {
    document.getElementById('asc-download-modal')?.classList.remove('visible');
    _ascDownloadCtx = null;
    _ascImportTracker = null;
    _ascImportRun++;   // invalidate any in-flight import run
}

function ascDiffRow(change) {
    const row = document.createElement('div');
    row.className = 'asc-diff-row';
    const l = document.createElement('div');
    l.className = 'asc-diff-label';
    l.textContent = change.label;
    row.appendChild(l);
    const mk = (cls, tag, val) => {
        const line = document.createElement('div');
        line.className = 'asc-diff-line ' + cls;
        const tEl = document.createElement('span');
        tEl.className = 'tag';
        tEl.textContent = tag;
        const v = document.createElement('span');
        v.className = 'val';
        v.textContent = val;
        line.append(tEl, v);
        return line;
    };
    if (change.oldVal !== '') row.appendChild(mk('old', '−', change.oldVal));
    row.appendChild(mk('new', '+', change.newVal));
    return row;
}

function ascReviewRow(item) {
    if (item.changed) return ascDiffRow(item);
    const row = document.createElement('div');
    row.className = 'asc-diff-row asc-diff-unchanged';
    const l = document.createElement('div');
    l.className = 'asc-diff-label';
    l.textContent = item.label;
    row.appendChild(l);
    const line = document.createElement('div');
    line.className = 'asc-diff-line';
    const tEl = document.createElement('span');
    tEl.className = 'tag';
    tEl.textContent = '=';
    const v = document.createElement('span');
    v.className = 'val';
    v.textContent = item.newVal;
    line.append(tEl, v);
    row.appendChild(line);
    return row;
}

// ---- ASC import dialog: staged progress panel ------------------------

const ASC_IMPORT_TASK_ORDER = ['appinfo', 'localizations', 'screenshots'];

function ascImportTaskLabel(id) {
    if (id === 'appinfo') return t('App information');
    if (id === 'localizations') return t('Localizations');
    return t('Screenshots and previews');
}

function ascImportUi() {
    return {
        progress: document.getElementById('asc-import-progress'),
        stage: document.getElementById('asc-import-stage'),
        count: document.getElementById('asc-import-count'),
        bar: document.getElementById('asc-import-bar'),
        fill: document.getElementById('asc-import-bar-fill'),
        desc: document.getElementById('asc-import-desc'),
        tasks: document.getElementById('asc-import-tasks'),
        changes: document.getElementById('asc-download-changes'),
        status: document.getElementById('asc-download-status'),
        apply: document.getElementById('asc-download-apply'),
        cancel: document.getElementById('asc-download-cancel')
    };
}

// The bar reflects *actual* request completion (done / started requests).
// Before the first request has been counted it is indeterminate.
function ascImportSetBar(ui, done, total, indeterminate) {
    if (!ui.bar) return;
    ui.bar.classList.toggle('indeterminate', !!indeterminate);
    if (!indeterminate && total > 0) {
        const pct = Math.max(0, Math.min(100, Math.round(done / total * 100)));
        if (ui.fill) ui.fill.style.width = pct + '%';
        ui.bar.setAttribute('aria-valuenow', String(pct));
        if (ui.count) ui.count.textContent = done + ' of ' + total;
    } else {
        if (ui.fill) ui.fill.style.width = '';
        ui.bar.removeAttribute('aria-valuenow');
        if (ui.count) ui.count.textContent = '';
    }
}

function ascImportRenderFetchProgress(tr) {
    if (!tr || tr.run !== _ascImportRun) return;
    const ui = ascImportUi();
    if (!ui.stage) return;
    ui.stage.textContent = t('Fetching app information');
    ui.desc.textContent = t('Downloading app metadata and localization information…');
    ascImportSetBar(ui, tr.done, tr.total, tr.total === 0);
    if (ui.tasks) {
        ui.tasks.innerHTML = '';
        for (const id of ASC_IMPORT_TASK_ORDER) {
            const li = document.createElement('li');
            const status = tr.tasks[id] || 'waiting';
            li.className = 'asc-import-task ' + status;
            const nm = document.createElement('span');
            nm.className = 'asc-import-task-name';
            nm.textContent = ascImportTaskLabel(id);
            const st = document.createElement('span');
            st.className = 'asc-import-task-status';
            st.textContent = status === 'done' ? t('Completed')
                : status === 'active' ? t('In progress')
                : status === 'failed' ? t('Failed') : t('Waiting');
            li.append(nm, st);
            ui.tasks.appendChild(li);
        }
    }
}

function ascImportTrackerNew(run) {
    const tr = { run, total: 0, done: 0, failed: 0, task: 'appinfo' };
    tr.tasks = { appinfo: 'active', localizations: 'waiting', screenshots: 'waiting' };
    tr.setPhase = (phaseId) => {
        const idx = ASC_IMPORT_TASK_ORDER.indexOf(phaseId);
        if (idx < 0) return;
        tr.task = phaseId;
        ASC_IMPORT_TASK_ORDER.forEach((id, i) => {
            tr.tasks[id] = i < idx ? 'done' : i === idx ? 'active' : 'waiting';
        });
        ascImportRenderFetchProgress(tr);
    };
    tr.begin = () => { tr.total++; ascImportRenderFetchProgress(tr); };
    tr.end = (path, ok) => { tr.done++; if (!ok) tr.failed++; ascImportRenderFetchProgress(tr); };
    return tr;
}

// Does the local asset folder already contain every file this bundle would
// write? Used to decide whether the Assets block counts as a change.
function ascAssetTargets(bundle, dir) {
    const out = [];
    if (bundle.iconUrl) out.push({ kind: 'icon', path: dir + '/icon.png', url: bundle.iconUrl });
    for (const shot of bundle.screenshots) {
        const safeType = String(shot.displayType || 'screenshot').replace(/[^A-Za-z0-9_]/g, '_');
        out.push({ kind: 'shot', path: dir + '/screenshots/' + shot.locale + '/' + safeType + '_' + shot.index + '.png', url: shot.url });
    }
    return out;
}

async function ascAssetStatus(bundle, dir) {
    if (!dir || !window.__TAURI__ || !window.__TAURI__.core || !window.__TAURI__.core.invoke) {
        return { checked: false, total: 0, missing: 0, missingPaths: null };
    }
    const targets = ascAssetTargets(bundle, dir);
    const missingPaths = [];
    for (const tgt of targets) {
        try {
            const ok = await window.__TAURI__.core.invoke('path_is_file', { path: tgt.path });
            if (!ok) missingPaths.push(tgt.path);
        } catch (e) { missingPaths.push(tgt.path); }
    }
    return { checked: true, total: targets.length, missing: missingPaths.length, missingPaths };
}

function ascImportRenderReady(ui, bundle, projectId, stats) {
    ui.changes.innerHTML = '';
    const changes = _ascDownloadCtx ? _ascDownloadCtx.changes : [];
    const all = (_ascDownloadCtx && Array.isArray(_ascDownloadCtx.all) && _ascDownloadCtx.all.length)
        ? _ascDownloadCtx.all : changes;

    const common = all.filter(c => !c.locale);
    const locales = [];
    for (const c of all) if (c.locale && locales.indexOf(c.locale) < 0) locales.push(c.locale);

    let showAll = true;
    const preferred = metadataSelectedLocale || state.currentLanguage;
    let active = locales.indexOf(preferred) >= 0 ? preferred : locales[0];

    const review = document.createElement('div');
    review.className = 'asc-import-review';
    const reviewBody = document.createElement('div');
    reviewBody.className = 'asc-import-review-scroll';
    review.appendChild(reviewBody);

    // Toggle: show all compared fields, or only the fields that changed.
    const toolbar = document.createElement('div');
    toolbar.className = 'asc-review-toolbar';
    const toggle = document.createElement('div');
    toggle.className = 'asc-review-toggle';
    const btnAll = document.createElement('button');
    btnAll.type = 'button';
    btnAll.textContent = t('All fields');
    const btnDiff = document.createElement('button');
    btnDiff.type = 'button';
    btnDiff.textContent = t('Changes only');
    btnAll.addEventListener('click', () => { showAll = true; paint(); });
    btnDiff.addEventListener('click', () => { showAll = false; paint(); });
    toggle.append(btnAll, btnDiff);
    toolbar.appendChild(toggle);
    ui.changes.append(toolbar, review);

    function paint() {
        reviewBody.innerHTML = '';
        btnAll.classList.toggle('active', showAll);
        btnDiff.classList.toggle('active', !showAll);
        btnAll.setAttribute('aria-pressed', showAll ? 'true' : 'false');
        btnDiff.setAttribute('aria-pressed', showAll ? 'false' : 'true');

        if (!changes.length) {
            const d = document.createElement('div');
            d.className = 'asc-diff-empty';
            d.textContent = t('No changes — Metadata is already up to date.');
            reviewBody.appendChild(d);
        }

        const visibleCommon = common.filter(c => showAll || c.changed);
        if (visibleCommon.length) {
            const title = document.createElement('div');
            title.className = 'asc-import-group-title';
            title.textContent = t('General');
            reviewBody.appendChild(title);
            const group = document.createElement('div');
            group.className = 'asc-import-group';
            for (const c of visibleCommon) group.appendChild(ascReviewRow(c));
            reviewBody.appendChild(group);
        }

        // In "Changes only" mode, hide language tabs that have no changed field.
        const visibleLocales = showAll
            ? locales
            : locales.filter(loc => all.some(c => c.locale === loc && c.changed));
        if (visibleLocales.length) {
            if (visibleLocales.indexOf(active) < 0) active = visibleLocales[0];
            const title = document.createElement('div');
            title.className = 'asc-import-group-title';
            title.textContent = t('Localizations');
            reviewBody.appendChild(title);

            const seg = document.createElement('div');
            seg.className = 'asc-locale-seg';
            seg.setAttribute('role', 'tablist');
            for (const loc of visibleLocales) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'asc-locale-seg-btn';
                btn.dataset.locale = loc;
                btn.textContent = loc;
                btn.addEventListener('click', () => { active = loc; paint(); });
                seg.appendChild(btn);
            }
            reviewBody.appendChild(seg);

            const body = document.createElement('div');
            body.className = 'asc-import-group asc-import-locale-body';
            for (const c of all) {
                if (c.locale === active && (showAll || c.changed)) body.appendChild(ascReviewRow(c));
            }
            reviewBody.appendChild(body);
            for (const btn of seg.children) btn.classList.toggle('active', btn.dataset.locale === active);
        }

        // Assets are only a "change" when some target file is still missing.
        const assetStatus = _ascDownloadCtx && _ascDownloadCtx.assets;
        const assetChanged = !(assetStatus && assetStatus.checked && assetStatus.missing === 0);
        if (!showAll && !assetChanged) return;

        // Asset summary row (icon + screenshots → folder next to the project).
        const meta = (Array.isArray(projects) ? projects : []).find(p => p.id === projectId);
        const dir = ascAssetDirForFilePath(meta && meta.filePath);
        const assetRow = document.createElement('div');
        assetRow.className = 'asc-diff-row';
        const al = document.createElement('div');
        al.className = 'asc-diff-label asc-import-group-title asc-import-assets-title';
        al.textContent = t('Assets');
        assetRow.appendChild(al);
        const addLine = (txt) => {
            const line = document.createElement('div');
            line.className = 'asc-diff-line new';
            const v = document.createElement('span');
            v.className = 'val';
            v.textContent = txt;
            line.appendChild(v);
            assetRow.appendChild(line);
        };
        addLine(t('App icon → {path}', { path: (dir || '<project folder>') + '/icon.png' }));
        addLine(t('{n} App Store screenshots → {path}', { n: bundle.screenshots.length, path: (dir || '<project folder>') + '/screenshots' }) +
            (bundle.screenshotsVersion ? ' (' + t('from version {v}', { v: bundle.screenshotsVersion.versionString || '' }) + ')' : ''));
        reviewBody.appendChild(assetRow);
    }

    paint();
}

async function ascStartDownload(app) {
    const bound = ascEffectiveBinding(app);
    if (!bound) return;
    const modal = document.getElementById('asc-download-modal');
    const title = document.getElementById('asc-download-title');
    const sub = document.getElementById('asc-download-sub');
    const ui = ascImportUi();
    if (!modal || !ui.progress) return;

    const run = ++_ascImportRun;
    _ascDownloadCtx = null;
    _ascImportTracker = null;

    title.textContent = t('Import App Store Connect Data');
    sub.textContent = '';
    const subApp = document.createElement('span');
    subApp.className = 'asc-import-sub-app';
    subApp.textContent = app.name || '';
    const subArrow = document.createElement('span');
    subArrow.className = 'asc-import-sub-arrow';
    subArrow.textContent = '↔';
    const subProject = document.createElement('span');
    subProject.className = 'asc-import-sub-project';
    subProject.textContent = bound.project.name || '';
    sub.append(subApp, subArrow, subProject);
    ui.changes.innerHTML = '';
    ui.status.textContent = '';
    ui.apply.hidden = true;
    ui.apply.disabled = true;
    ui.apply.textContent = t('Apply changes');
    ui.cancel.hidden = false;
    ui.progress.hidden = false;
    ui.tasks.innerHTML = '';
    ui.desc.textContent = '';
    ui.stage.textContent = '';
    ui.count.textContent = '';

    const tr = ascImportTrackerNew(run);
    _ascImportTracker = tr;
    ui.bar.classList.remove('failed');
    ascImportRenderFetchProgress(tr);
    modal.classList.add('visible');

    try {
        // ---- Stage 1: fetching data from App Store Connect -------------
        const bundle = await ascFetchAppBundle(app, tr.setPhase);
        if (run !== _ascImportRun) return;
        _ascImportTracker = null;

        // ---- Stage 2: comparing with the DeerWorks project -------------
        ui.stage.textContent = t('Comparing changes');
        ui.desc.textContent = t('Comparing fetched data with the existing DeerWorks project…');
        ui.tasks.innerHTML = '';
        ascImportSetBar(ui, 0, 0, true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (run !== _ascImportRun) return;

        const projectId = bound.project.id;
        let am, languages;
        if (projectId === currentProjectId) {
            am = state.appMetadata;
            languages = state.projectLanguages;
        } else {
            const rec = await ascReadRecord(projectId);
            am = (rec && rec.appMetadata) || {};
            languages = (rec && rec.projectLanguages) || ['en-US'];
        }
        const stats = { added: 0, updated: 0, unchanged: 0, all: [] };
        const changes = ascBuildMetadataDiff(am, languages, bundle, stats);
        _ascDownloadCtx = { app, bundle, projectId, changes, all: stats.all };
        const assetMeta = (Array.isArray(projects) ? projects : []).find(p => p.id === projectId);
        try { _ascDownloadCtx.assets = await ascAssetStatus(bundle, ascAssetDirForFilePath(assetMeta && assetMeta.filePath)); }
        catch (e) { _ascDownloadCtx.assets = null; }

        // ---- Stage 3: ready to apply -----------------------------------
        ui.stage.textContent = t('Ready to apply');
        ui.desc.textContent = t('{added} added · {updated} updated · {unchanged} unchanged', {
            added: stats.added, updated: stats.updated, unchanged: stats.unchanged });
        ui.count.textContent = '';
        ui.bar.classList.remove('indeterminate');
        if (ui.fill) ui.fill.style.width = '100%';

        ascImportRenderReady(ui, bundle, projectId, stats);
        ui.apply.hidden = false;
        ui.apply.disabled = false;
    } catch (e) {
        if (run !== _ascImportRun) return;
        _ascImportTracker = null;
        tr.tasks[tr.task] = 'failed';
        ascImportRenderFetchProgress(tr);
        ui.bar.classList.add('failed');
        ui.stage.textContent = t('Fetch failed');
        ui.desc.textContent = e.message || String(e);
        ui.changes.innerHTML = '';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'asc-import-retry';
        retry.textContent = t('Retry');
        retry.addEventListener('click', () => ascStartDownload(app));
        ui.changes.appendChild(retry);
        ui.apply.hidden = true;
        ui.apply.disabled = true;
    }
}

function ascDeviceGroupForDisplayType(displayType) {
    const t0 = String(displayType || '').toUpperCase();
    if (t0.includes('IPHONE')) return 'iphone-di-large';
    if (t0.includes('IPAD')) return 'ipad-13';
    if (t0.includes('DESKTOP') || t0.includes('MAC')) return 'mac';
    if (t0.includes('WATCH')) return 'apple-watch';
    return null;
}

function ascDataUrlFromBytes(bytes) {
    return new Promise((resolve, reject) => {
        const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => reject(fr.error || new Error('read failed'));
        fr.readAsDataURL(new Blob([view], { type: 'image/png' }));
    });
}

function ascImageFromDataUrl(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('image decode failed'));
        img.src = src;
    });
}

// Mirror the downloaded App Store screenshots into the DeerWorks Screenshots
// list: device group by display type, same index across locales merged into
// one screenshot entry whose localizedImages hold each locale's image.
// iPhone Duo App Store screenshot sizes
function ascIsDuoDimensions(w, h) {
    return (w === 1398 && h === 2034) || (w === 2034 && h === 1398) ||
           (w === 2853 && h === 2007) || (w === 2007 && h === 2853);
}

async function ascImportAscScreenshots(bundle, dir, app) {
    if (!dir || !window.__TAURI__ || !bundle || !Array.isArray(bundle.screenshots)) return 0;
    const am = state.appMetadata || (state.appMetadata = {});
    if (!am.ascShotImports || typeof am.ascShotImports !== 'object') am.ascShotImports = {};

    const groups = new Map();  // displayType -> Map(index -> {locale: shot})
    for (const s of bundle.screenshots) {
        if (!s.displayType || !s.locale) continue;
        if (!groups.has(s.displayType)) groups.set(s.displayType, new Map());
        const byIndex = groups.get(s.displayType);
        const idx = Number(s.index) || 0;
        if (!byIndex.has(idx)) byIndex.set(idx, {});
        byIndex.get(idx)[s.locale] = s;
    }

    let imported = 0;
    for (const [displayType, byIndex] of groups) {
        const device = ascDeviceGroupForDisplayType(displayType);
        if (!device) continue;
        const done = Array.isArray(am.ascShotImports[displayType]) ? am.ascShotImports[displayType] : (am.ascShotImports[displayType] = []);
        const indices = Array.from(byIndex.keys()).sort((a, b) => a - b);
        const safeType = String(displayType).replace(/[^A-Za-z0-9_]/g, '_');
        for (const idx of indices) {
            if (done.indexOf(idx) !== -1) continue;
            const byLocale = byIndex.get(idx);
            const localizedImages = {};
            let firstImg = null, firstSrc = '', firstName = '';
            for (const loc of Object.keys(byLocale)) {
                try {
                    const path = dir + '/screenshots/' + loc + '/' + safeType + '_' + idx + '.png';
                    const bytes = await window.__TAURI__.core.invoke('read_binary_file', { path });
                    const src = await ascDataUrlFromBytes(bytes);
                    const img = await ascImageFromDataUrl(src);
                    const name = byLocale[loc].fileName || ('App Store Screenshot ' + idx);
                    localizedImages[loc] = { image: img, src, name };
                    if (!firstImg) { firstImg = img; firstSrc = src; firstName = name; }
                } catch (e) { /* skip a missing / undecodable file */ }
            }
            if (!firstImg) continue;

            // iPhone Duo-sized images belong to the iPhone Duo group, not
            // the regular iPhone group.
            let targetDevice = device;
            if (ascIsDuoDimensions(firstImg.width, firstImg.height)) targetDevice = 'iphone-duo';
            if (!state.deviceGroups[targetDevice]) {
                state.deviceGroups[targetDevice] = {
                    screenshots: [],
                    orientation: dimensionsOrientation(baseDeviceDimensionsFor(targetDevice))
                };
            }

            // ASC screenshots land in a Frameless placement with the
            // fixed, borderless Full Screen option enabled.
            const placement = createPlacement('none');
            placement.fullscreen = true;
            for (const loc of Object.keys(localizedImages)) {
                const li = localizedImages[loc];
                const cap = ensureCapture(loc, li.src, li.name, li.image);
                if (cap) placement.captures[loc] = cap.id;
            }
            const textDefaults = normalizeTextSettings(state.defaults.text);
            const shot = {
                image: firstImg,
                name: firstName || ('App Store Screenshot ' + idx),
                deviceType: targetDevice,
                orientation: (firstImg.width > firstImg.height) ? 'landscape' : 'portrait',
                devices: [placement],
                localizedImages,
                background: JSON.parse(JSON.stringify(state.defaults.background)),
                screenshot: placement.screenshot,
                text: JSON.parse(JSON.stringify(textDefaults)),
                elements: JSON.parse(JSON.stringify(state.defaults.elements || [])),
                popouts: placement.popouts,
                overrides: {}
            };
            state.deviceGroups[targetDevice].screenshots.push(shot);
            done.push(idx);
            imported++;
        }
    }

    if (imported) {
        // Like any localized import: the locales present in the screenshots
        // become project languages.
        const langs = new Set();
        for (const s of bundle.screenshots) if (s.locale) langs.add(s.locale);
        for (const loc of langs) if (!state.projectLanguages.includes(loc)) addProjectLanguage(loc);

        updateScreenshotList();
        syncUIWithState();
        updateGradientStopsUI();
        updateCanvas();
        saveState();
    }
    return imported;
}

async function ascApplyDownload() {
    const ctx = _ascDownloadCtx;
    if (!ctx) return;
    const ui = ascImportUi();
    const applyBtn = ui.apply;
    const status = ui.status;
    applyBtn.disabled = true;
    status.textContent = '';

    // Own progress state for applying (metadata write + real asset downloads).
    const meta = (Array.isArray(projects) ? projects : []).find(p => p.id === ctx.projectId);
    const dir = ascAssetDirForFilePath(meta && meta.filePath);
    const canDownload = !!(dir && window.__TAURI__);
    // Only download assets that are actually missing: a metadata-only apply
    // must not re-download every screenshot.
    let toDownload = [];
    if (canDownload) {
        const known = ctx.assets && ctx.assets.checked && Array.isArray(ctx.assets.missingPaths);
        toDownload = ascAssetTargets(ctx.bundle, dir).filter(t =>
            !known || ctx.assets.missingPaths.indexOf(t.path) >= 0);
    }
    const totalSteps = 1 + toDownload.length;
    let doneSteps = 0;
    ui.stage.textContent = t('Applying changes');
    ui.desc.textContent = t('Writing metadata and downloading assets…');
    ui.tasks.innerHTML = '';
    ui.progress.hidden = false;
    ascImportSetBar(ui, doneSteps, totalSteps, false);

    try {
        if (ctx.projectId === currentProjectId) {
            ascApplyBundleToMetadata(state.appMetadata, state.projectLanguages, ctx.bundle);
            syncLegacyAppMetadataMirror();
            saveState();
            if (typeof isMetadataSubpage === 'function' && isMetadataSubpage(gallerySubpage)) renderMetadataPage();
        } else {
            const rec = await ascReadRecord(ctx.projectId);
            if (rec) {
                rec.appMetadata = rec.appMetadata || {};
                rec.projectLanguages = rec.projectLanguages || ['en-US'];
                ascApplyBundleToMetadata(rec.appMetadata, rec.projectLanguages, ctx.bundle);
                await ascWriteRecord(rec);
            }
            // Show the updated project: switch to the bound one after apply.
            try {
                await switchProject(ctx.projectId);
                setAccountPage(false);
            } catch (e) { /* ignore */ }
        }
        doneSteps++;
        ascImportSetBar(ui, doneSteps, totalSteps, false);

        // Download only the missing app icon / App Store screenshots next to
        // the .deer file (already-present files are left untouched).
        let downloaded = 0, failed = 0;
        for (const tgt of toDownload) {
            try {
                await window.__TAURI__.core.invoke('appstore_download_file', { url: tgt.url, path: tgt.path });
                downloaded++;
                if (tgt.kind === 'icon') await ascAdoptProjectIcon(ctx.projectId, ctx.bundle);
            } catch (e) { failed++; }
            doneSteps++;
            ascImportSetBar(ui, doneSteps, totalSteps, false);
        }
        // Make the downloaded App Store screenshots visible in the project's
        // Screenshots list (device groups + localized images per locale).
        if (dir) {
            try { await ascImportAscScreenshots(ctx.bundle, dir, ctx.app); }
            catch (e) { console.warn('ASC screenshot import failed', e); }
            try { await ensureAscDirGallerySource(dir); }
            catch (e) { /* ignore */ }
        }

        status.textContent = t('Applied. Saved {n} asset files.', { n: downloaded }) +
            (failed ? ' ' + t('{n} failed.', { n: failed }) : '') +
            (dir ? ' ' + dir : '');
        if (failed === 0) {
            setTimeout(() => { if (_ascDownloadCtx === ctx) closeAscDownloadModal(); }, 1500);
        } else {
            applyBtn.disabled = false;
        }
    } catch (e) {
        status.textContent = e.message || String(e);
        applyBtn.disabled = false;
    }
}

// After the ASC app icon has been downloaded: if the DeerWorks project has no
// icon of its own (its avatar falls back to the first letter), adopt the ASC
// app icon as the project icon.
async function ascAdoptProjectIcon(projectId, bundle) {
    const proj = (Array.isArray(projects) ? projects : []).find(p => p.id === projectId);
    if (!proj || proj.icon || !bundle || !bundle.iconUrl) return;
    if (!window.__TAURI__) return;
    try {
        const bytes = await window.__TAURI__.core.invoke('appstore_fetch_asset', { url: bundle.iconUrl });
        const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const dataUrl = await new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => resolve(String(fr.result || ''));
            fr.onerror = () => reject(fr.error || new Error('read failed'));
            fr.readAsDataURL(new Blob([view], { type: 'image/png' }));
        });
        if (!dataUrl.startsWith('data:image')) return;
        proj.icon = dataUrl;
        saveProjectsMeta();
        updateProjectSelector();
    } catch (e) { /* non-fatal: the downloaded icon.png still exists */ }
}

async function ascCreateProjectForApp(app) {
    const prefill = {
        name: app.name || 'My App Screenshots',
        ascBinding: { appId: app.id, bundleId: app.bundleId || '', sku: app.sku || '', name: app.name || '' }
    };
    try { localStorage.setItem('pendingNewProjectPrefill', JSON.stringify(prefill)); } catch (e) { /* ignore */ }
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) {
        try { await window.__TAURI__.core.invoke('open_new_project_window'); } catch (e) { /* ignore */ }
    }
}

// Account page events (wire once at startup).
(function setupAccountPageUI() {
    const page = document.getElementById('account-page');
    if (!page) return;
    document.getElementById('account-refresh-btn')?.addEventListener('click', () => { loadAccountData(true); });
    document.getElementById('account-signout-btn')?.addEventListener('click', () => {
        if (window.DeerWorksASC) window.DeerWorksASC.signOut();
    });
    document.getElementById('account-app-search')?.addEventListener('input', () => ascRenderAppList());
    document.getElementById('account-app-platform')?.addEventListener('change', () => ascRenderAppList());
    document.getElementById('account-team-toggle')?.addEventListener('click', () => {
        _ascTeamExpanded = !_ascTeamExpanded;
        renderAccountPage();
    });
    document.getElementById('asc-download-cancel')?.addEventListener('click', closeAscDownloadModal);
    document.getElementById('asc-download-modal')?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget) closeAscDownloadModal();
    });
    document.addEventListener('keydown', (e) => {
        const m = document.getElementById('asc-download-modal');
        if (e.key === 'Escape' && m && m.classList.contains('visible')) closeAscDownloadModal();
    });
    document.getElementById('asc-download-apply')?.addEventListener('click', ascApplyDownload);

    // Close the Link project dropdown on an outside click / Escape.
    document.addEventListener('click', (e) => {
        if (e.target.closest('.account-bind-menu') || e.target.closest('.account-bind-btn')) return;
        document.querySelectorAll('.account-bind-menu').forEach(m => { m.hidden = true; });
        document.querySelectorAll('.account-bind-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        document.querySelectorAll('.account-bind-menu').forEach(m => { m.hidden = true; });
        document.querySelectorAll('.account-bind-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
    });

    // Mouse drag scrolls the Account page (same behaviour as the Gallery page).
    let acctDrag = null;
    let acctDragSwallowClick = false;
    document.getElementById('account-page')?.addEventListener('pointerdown', (e) => {
        if (!accountPageActive || e.button !== 0) return;
        if (e.target.closest('input, select, textarea, button, a, label, option')) return;
        acctDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    });
    window.addEventListener('pointermove', (e) => {
        if (!acctDrag || e.pointerId !== acctDrag.id) return;
        if (!accountPageActive) { acctDrag = null; return; }
        let dx = e.clientX - acctDrag.lastX;
        let dy = e.clientY - acctDrag.lastY;
        if (!acctDrag.moved) {
            if (Math.hypot(e.clientX - acctDrag.x, e.clientY - acctDrag.y) < 3) return;
            dx = e.clientX - acctDrag.x;
            dy = e.clientY - acctDrag.y;
            acctDrag.moved = true;
            document.body.classList.add('account-dragging');
        }
        acctDrag.lastX = e.clientX;
        acctDrag.lastY = e.clientY;
        const host = document.querySelector('.canvas-area');
        if (host) { host.scrollLeft -= dx; host.scrollTop -= dy; }
    });
    const endAcctDrag = (e) => {
        if (!acctDrag || e.pointerId !== acctDrag.id) return;
        const moved = acctDrag.moved;
        acctDrag = null;
        document.body.classList.remove('account-dragging');
        if (moved) {
            acctDragSwallowClick = true;
            setTimeout(() => { acctDragSwallowClick = false; }, 0);
        }
    };
    window.addEventListener('pointerup', endAcctDrag);
    window.addEventListener('pointercancel', endAcctDrag);
    document.getElementById('account-page')?.addEventListener('click', (e) => {
        if (!acctDragSwallowClick) return;
        e.preventDefault();
        e.stopPropagation();
    }, true);
})();
