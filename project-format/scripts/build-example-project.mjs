// Generates the authoritative complete example project (S10 / instruction G)
// at docs/design/DataContract/v1/examples/MyApp.shotsuno/ with real PNG
// images and real SHA-256 hashes. Deterministic: reruns produce identical
// output. Run: node project-format/scripts/build-example-project.mjs

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makePng } from '../test/helpers/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../docs/design/DataContract/v1/examples/MyApp.shotsuno');

const ULID = {
    project: '01ARZ3NDEKTSV4RRFFQ69G5FAA',
    designHero: '01ARZ3NDEKTSV4RRFFQ69G5FAB',
    designFeature: '01ARZ3NDEKTSV4RRFFQ69G5FAC',
    variantIpad: '01ARZ3NDEKTSV4RRFFQ69G5FAD',
    assetFrame: '01ARZ3NDEKTSV4RRFFQ69G5FAE',
    assetBg: '01ARZ3NDEKTSV4RRFFQ69G5FAF',
    assetIcon: '01ARZ3NDEKTSV4RRFFQ69G5FAG',
    captureEn: '01ARZ3NDEKTSV4RRFFQ69G5FAH',
    captureZh: '01ARZ3NDEKTSV4RRFFQ69G5FAJ',
    captureIpad: '01ARZ3NDEKTSV4RRFFQ69G5FAK',
    stringsEn: '01ARZ3NDEKTSV4RRFFQ69G5FAM',
    stringsZh: '01ARZ3NDEKTSV4RRFFQ69G5FAN',
    setEn: '01ARZ3NDEKTSV4RRFFQ69G5FAP',
    setZh: '01ARZ3NDEKTSV4RRFFQ69G5FAR',
    setIpad: '01ARZ3NDEKTSV4RRFFQ69G5FAT',
    itemEn0: '01ARZ3NDEKTSV4RRFFQ69G5FAZ',
    itemEn1: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    itemZh: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
    itemIpad: '01ARZ3NDEKTSV4RRFFQ69G5FAY'
};

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const JSON_DOCS = {
    'manifest.json': {
        format: 'com.shotsuno.project',
        formatVersion: 1,
        projectId: ULID.project,
        createdAt: '2026-12-13T00:00:00Z',
        defaultLocale: 'en-US'
    },

    'Typography/typography.json': {
        roles: {
            headline: {
                font: { source: 'system', family: 'SF Pro Display', weight: 700 },
                fontSize: 88,
                lineHeight: 1.0
            },
            caption: {
                font: { source: 'system', family: 'SF Pro Text', weight: 400 },
                fontSize: 28,
                lineHeight: 1.2,
                letterSpacing: 0.01
            }
        }
    },

    'Localizations/en-US/strings.json': {
        id: ULID.stringsEn,
        locale: 'en-US',
        strings: {
            headline: 'Your app, beautifully presented',
            feature_headline: 'Every feature, one screen'
        }
    },
    'Localizations/en-US/typography-overrides.json': {
        locale: 'en-US',
        roles: {}
    },

    'Localizations/zh-Hans/strings.json': {
        id: ULID.stringsZh,
        locale: 'zh-Hans',
        strings: {
            headline: '你的应用,精致呈现',
            feature_headline: '所有功能,一屏尽览'
        }
    },
    'Localizations/zh-Hans/typography-overrides.json': {
        locale: 'zh-Hans',
        roles: {
            // Chinese headlines run wider: tighten the role size.
            headline: { fontSize: 72 }
        }
    },

    // Base Design: iPhone 6.9" reference canvas. background.source "own".
    'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json': {
        id: ULID.designHero,
        name: 'Hero Screenshot',
        baseDeviceClass: 'iphone-6.9',
        supportedDeviceClasses: ['iphone-6.9', 'ipad-13'],
        referenceWidth: 1290,
        referenceHeight: 2796,
        background: { source: 'own', color: '#101820' },
        elements: [
            {
                id: 'headline',
                type: 'text',
                frame: { x: 70, y: 60, width: 1150, height: 200 },
                content: { kind: 'textBinding', key: 'headline' },
                style: { fontRole: 'headline', textAlign: 'center', fit: 'shrink', minFontSize: 48 }
            },
            {
                id: 'screen_main',
                type: 'capture',
                frame: { x: 70, y: 298, width: 1150, height: 2498 },
                slotId: 'main_screen',
                fit: 'contain'
            }
        ]
    },

    // Device Variant (D1): iPad 13" must have exactly one Variant.
    // addedElements exercise the D4 anchors; overrides exercise partial merge.
    'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json': {
        id: ULID.variantIpad,
        designRef: ULID.designHero,
        deviceClass: 'ipad-13',
        referenceWidth: 2064,
        referenceHeight: 2752,
        addedElements: [
            {
                element: {
                    id: 'badge',
                    type: 'shape',
                    shape: 'ellipse',
                    frame: { x: 1730, y: 120, width: 250, height: 250 },
                    style: { fill: '#FF9F0A', opacity: 0.9 }
                },
                position: { at: 'front' }
            },
            {
                element: {
                    id: 'icon',
                    type: 'image',
                    frame: { x: 870, y: 420, width: 320, height: 320 },
                    assetRef: ULID.assetIcon,
                    fit: 'contain'
                },
                position: { after: 'headline' }
            }
        ],
        overrides: {
            // Partial frame patch: y/height stay from the Base Design.
            screen_main: { frame: { x: 96, y: 100, width: 1872, height: 2496 } }
        }
    },

    // Second Base Design: background.source "set" (D9 set-mode coverage).
    'Designs/feature-01ARZ3NDEKTSV4RRFFQ69G5FAC/design.json': {
        id: ULID.designFeature,
        name: 'Feature Screenshot',
        baseDeviceClass: 'iphone-6.9',
        supportedDeviceClasses: ['iphone-6.9'],
        referenceWidth: 1290,
        referenceHeight: 2796,
        background: { source: 'set' },
        elements: [
            {
                id: 'feature_headline',
                type: 'text',
                frame: { x: 70, y: 60, width: 1150, height: 200 },
                content: { kind: 'textBinding', key: 'feature_headline' },
                style: { fontRole: 'headline', textAlign: 'center' }
            },
            {
                id: 'feature_shot',
                type: 'capture',
                frame: { x: 70, y: 298, width: 1150, height: 2498 },
                slotId: 'feature_screen',
                fit: 'contain'
            }
        ]
    },

    'Captures/home-en-01ARZ3NDEKTSV4RRFFQ69G5FAH/capture.json': {
        id: ULID.captureEn,
        source: {
            type: 'simulator',
            deviceClass: 'iphone-6.9',
            device: 'iPhone 16 Pro Max Simulator',
            osVersion: '18.2',
            appBuild: '142',
            locale: 'en-US',
            capturedAt: '2026-12-13T00:00:00Z'
        },
        image: { path: 'img/screen.png', sha256: null }
    },
    'Captures/home-zh-01ARZ3NDEKTSV4RRFFQ69G5FAJ/capture.json': {
        id: ULID.captureZh,
        source: {
            type: 'device',
            deviceClass: 'iphone-6.9',
            device: 'iPhone 16 Pro',
            osVersion: '18.2',
            appBuild: '142',
            locale: 'zh-Hans',
            capturedAt: '2026-12-13T00:00:00Z'
        },
        image: { path: 'img/screen.png', sha256: null }
    },
    'Captures/home-ipad-01ARZ3NDEKTSV4RRFFQ69G5FAK/capture.json': {
        id: ULID.captureIpad,
        source: {
            type: 'simulator',
            deviceClass: 'ipad-13',
            device: 'iPad Pro 13-inch Simulator',
            osVersion: '18.2',
            appBuild: '142',
            locale: 'en-US',
            capturedAt: '2026-12-13T00:00:00Z'
        },
        image: { path: 'img/screen.png', sha256: null }
    },

    'Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAE/asset.json': {
        id: ULID.assetFrame,
        kind: 'deviceFrame',
        image: { path: 'frame.png', sha256: null },
        screen: { x: 24, y: 48, width: 252, height: 504, cornerRadius: 40 }
    },
    'Assets/bg-01ARZ3NDEKTSV4RRFFQ69G5FAF/asset.json': {
        id: ULID.assetBg,
        kind: 'background',
        image: { path: 'bg.png', sha256: null }
    },
    'Assets/icon-01ARZ3NDEKTSV4RRFFQ69G5FAG/asset.json': {
        id: ULID.assetIcon,
        kind: 'image',
        image: { path: 'icon.png', sha256: null }
    },

    'ScreenshotSets/default-en-US-01ARZ3NDEKTSV4RRFFQ69G5FAP.json': {
        id: ULID.setEn,
        name: 'Default English',
        locale: 'en-US',
        deviceClass: 'iphone-6.9',
        purpose: 'default',
        stringsRef: ULID.stringsEn,
        items: [
            {
                id: ULID.itemEn0,
                designRef: ULID.designHero,
                order: 0,
                slotBindings: { main_screen: ULID.captureEn }
            },
            {
                id: ULID.itemEn1,
                designRef: ULID.designHero,
                order: 1,
                slotBindings: { main_screen: ULID.captureEn },
                overrides: {
                    headline: { style: { fontSize: 64 } },
                    screen_main: { visible: false }
                }
            }
        ]
    },

    // zh-Hans set over the set-background design (D9): explicit
    // setBackground + explicit backgroundWindow per item (no defaults).
    'ScreenshotSets/cpp-zh-Hans-01ARZ3NDEKTSV4RRFFQ69G5FAR.json': {
        id: ULID.setZh,
        name: 'Custom Product Page (简体中文)',
        locale: 'zh-Hans',
        deviceClass: 'iphone-6.9',
        purpose: 'cpp',
        stringsRef: ULID.stringsZh,
        setBackground: ULID.assetBg,
        items: [
            {
                id: ULID.itemZh,
                designRef: ULID.designFeature,
                order: 0,
                slotBindings: { feature_screen: ULID.captureZh },
                backgroundWindow: { x: 0.04, y: 0.03, width: 0.46, height: 0.92 }
            }
        ]
    },

    // iPad coverage: the non-base device class resolves through its Variant.
    'ScreenshotSets/ipad-en-US-01ARZ3NDEKTSV4RRFFQ69G5FAT.json': {
        id: ULID.setIpad,
        name: 'iPad English',
        locale: 'en-US',
        deviceClass: 'ipad-13',
        purpose: 'default',
        stringsRef: ULID.stringsEn,
        items: [
            {
                id: ULID.itemIpad,
                designRef: ULID.designHero,
                variantRef: ULID.variantIpad,
                order: 0,
                slotBindings: { main_screen: ULID.captureIpad }
            }
        ]
    }
};

const BINARIES = {
    'Captures/home-en-01ARZ3NDEKTSV4RRFFQ69G5FAH/img/screen.png': makePng(1179, 2556),
    'Captures/home-zh-01ARZ3NDEKTSV4RRFFQ69G5FAJ/img/screen.png': makePng(1179, 2556),
    'Captures/home-ipad-01ARZ3NDEKTSV4RRFFQ69G5FAK/img/screen.png': makePng(1668, 2224),
    'Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAE/frame.png': makePng(300, 600),
    'Assets/bg-01ARZ3NDEKTSV4RRFFQ69G5FAF/bg.png': makePng(100, 100),
    'Assets/icon-01ARZ3NDEKTSV4RRFFQ69G5FAG/icon.png': makePng(48, 48)
};

// Fill in real hashes. Binary layout: <Collection>/<dir>/<image path>.
for (const [rel, buf] of Object.entries(BINARIES)) {
    const parts = rel.split('/');
    const docRel = `${parts.slice(0, 2).join('/')}/${parts[0] === 'Captures' ? 'capture.json' : 'asset.json'}`;
    const doc = JSON_DOCS[docRel];
    if (!doc) throw new Error(`no doc for binary ${rel} -> ${docRel}`);
    doc.image.sha256 = sha256(buf);
}

// Regenerate the tree from scratch.
fs.rmSync(ROOT, { recursive: true, force: true });
for (const [rel, doc] of Object.entries(JSON_DOCS)) {
    const abs = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JSON.stringify(doc, null, 2) + '\n');
}
for (const [rel, buf] of Object.entries(BINARIES)) {
    const abs = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
}
console.log(`example project written: ${ROOT}`);
console.log(`  ${Object.keys(JSON_DOCS).length} JSON documents, ${Object.keys(BINARIES).length} images`);
