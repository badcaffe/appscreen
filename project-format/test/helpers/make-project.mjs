// Test helper: builds a minimal but semantically valid .shotsuno project in
// a temp directory. Individual tests mutate one aspect to trigger a rule.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ULID = {
    project: '01ARZ3NDEKTSV4RRFFQ69G5FAA',
    design: '01ARZ3NDEKTSV4RRFFQ69G5FAB',
    variant: '01ARZ3NDEKTSV4RRFFQ69G5FAC',
    assetFrame: '01ARZ3NDEKTSV4RRFFQ69G5FAD',
    assetBg: '01ARZ3NDEKTSV4RRFFQ69G5FAJ',
    capture: '01ARZ3NDEKTSV4RRFFQ69G5FAE',
    strings: '01ARZ3NDEKTSV4RRFFQ69G5FAF',
    set: '01ARZ3NDEKTSV4RRFFQ69G5FAG',
    item: '01ARZ3NDEKTSV4RRFFQ69G5FAH',
    item2: '01ARZ3NDEKTSV4RRFFQ69G5FAK'
};

const SHA = 'aa'.repeat(32);

// The element frame aspect (1150/2498 = 0.4604) matches the iphone-6.9
// registry aspect (1320/2868 = 0.4603) within the 1% tolerance.
const captureElement = {
    id: 'screen_main',
    type: 'capture',
    frame: { x: 70, y: 298, width: 1150, height: 2498 },
    slotId: 'main_screen',
    fit: 'contain'
};

const textElement = {
    id: 'headline',
    type: 'text',
    frame: { x: 70, y: 60, width: 1150, height: 200 },
    content: { kind: 'textBinding', key: 'headline' },
    style: { fontRole: 'headline', textAlign: 'center' }
};

export function baseProject() {
    return {
        'manifest.json': {
            format: 'com.shotsuno.project',
            formatVersion: 1,
            projectId: ULID.project,
            createdAt: '2026-12-13T00:00:00Z',
            defaultLocale: 'en-US'
        },
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json': {
            id: ULID.design,
            name: 'Hero',
            baseDeviceClass: 'iphone-6.9',
            supportedDeviceClasses: ['iphone-6.9', 'ipad-13'],
            referenceWidth: 1290,
            referenceHeight: 2796,
            background: { source: 'own', color: '#101820' },
            elements: [structuredClone(textElement), structuredClone(captureElement)]
        },
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json': {
            id: ULID.variant,
            designRef: ULID.design,
            deviceClass: 'ipad-13',
            referenceWidth: 2064,
            referenceHeight: 2752,
            addedElements: [],
            overrides: {}
        },
        'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json': {
            id: ULID.capture,
            source: {
                type: 'simulator',
                deviceClass: 'iphone-6.9',
                locale: 'en-US',
                capturedAt: '2026-12-13T00:00:00Z'
            },
            image: { path: 'image.png', sha256: SHA }
        },
        'Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAD/asset.json': {
            id: ULID.assetFrame,
            kind: 'deviceFrame',
            image: { path: 'frame.png', sha256: SHA },
            screen: { x: 88, y: 212, width: 1144, height: 2484, cornerRadius: 60 }
        },
        'Typography/typography.json': {
            roles: {
                headline: {
                    font: { source: 'system', family: 'SF Pro Display', weight: 700 },
                    fontSize: 88,
                    lineHeight: 1.0
                }
            }
        },
        'Localizations/en-US/strings.json': {
            id: ULID.strings,
            locale: 'en-US',
            strings: { headline: 'Your app, beautifully presented' }
        },
        'Localizations/en-US/typography-overrides.json': {
            locale: 'en-US',
            roles: {}
        },
        'ScreenshotSets/default-en-US.json': {
            id: ULID.set,
            name: 'Default',
            locale: 'en-US',
            deviceClass: 'iphone-6.9',
            purpose: 'default',
            stringsRef: ULID.strings,
            items: [{
                id: ULID.item,
                designRef: ULID.design,
                order: 0,
                slotBindings: { main_screen: ULID.capture }
            }]
        }
    };
}

/** Mutate one document (found by exact key) via a callback. */
export function patchProject(files, key, mutate) {
    const next = structuredClone(files);
    next[key] = mutate(structuredClone(next[key]));
    return next;
}

export function writeProject(files, root = null) {
    const dir = root || fs.mkdtempSync(path.join(os.tmpdir(), 'shotsuno-test-'));
    for (const [rel, doc] of Object.entries(files)) {
        const abs = path.join(dir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, JSON.stringify(doc, null, 2));
    }
    return dir;
}

export function rmProject(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
}
