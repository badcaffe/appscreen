// Data Contract v1 — Phase 2: pre-resolution semantic validation tests.
// Run: node --test project-format/test/
import test from 'node:test';
import assert from 'node:assert/strict';

import { loadProject } from '../src/project-loader.mjs';
import { validateProjectSemantics } from '../src/semantic.mjs';
import { baseProject, patchProject, writeProject, rmProject, ULID } from './helpers/make-project.mjs';
import { nodeFsAdapter } from '../src/adapters/node-fs.mjs';

// Run semantic validation over a mutated project; returns { errors, warnings }.
async function validate(mutate) {
    const files = mutate(baseProject());
    const dir = writeProject(files);
    try {
        const project = await loadProject(dir, nodeFsAdapter);
        return { project, ...validateProjectSemantics(project) };
    } finally {
        rmProject(dir);
    }
}

function codesOf(diagnostics) {
    return diagnostics.map(d => d.code);
}

test('base project passes semantic validation without errors or warnings', async () => {
    const { errors, warnings } = await validate(files => files);
    assert.deepEqual(errors, [], JSON.stringify(errors));
    assert.deepEqual(warnings, [], JSON.stringify(warnings));
});

test('D3: duplicate ULID across objects is rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json',
        doc => { doc.id = ULID.assetFrame; return doc; }));
    assert.ok(codesOf(errors).includes('DUPLICATE_ID'), JSON.stringify(codesOf(errors)));
});

test('D3: projectId colliding with an object id is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'manifest.json',
        doc => { doc.projectId = ULID.capture; return doc; }));
    assert.ok(codesOf(errors).includes('DUPLICATE_ID'));
});

test('reference to missing strings resource is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { doc.stringsRef = '01ARZ3NDEKTSV4RRFFQ69G5FZZ'; return doc; }));
    assert.ok(codesOf(errors).includes('REFERENCE_NOT_FOUND'));
});

test('stringsRef pointing at a capture is a reference type mismatch', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { doc.stringsRef = ULID.capture; return doc; }));
    assert.ok(codesOf(errors).includes('REFERENCE_TYPE_MISMATCH'));
});

test('slot binding pointing at an asset is a reference type mismatch', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { doc.items[0].slotBindings = { main_screen: ULID.assetFrame }; return doc; }));
    assert.ok(codesOf(errors).includes('REFERENCE_TYPE_MISMATCH'));
});

test('D10: unknown device class in design is rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
        doc => { doc.supportedDeviceClasses = ['iphone-6.9', 'pixel-9']; return doc; }));
    assert.ok(codesOf(errors).includes('UNKNOWN_DEVICE_CLASS'));
});

test('D10: unknown device class in variant is rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json',
        doc => { doc.deviceClass = 'galaxy-s25'; return doc; }));
    assert.ok(codesOf(errors).includes('UNKNOWN_DEVICE_CLASS'));
});

test('D1: baseDeviceClass missing from supportedDeviceClasses is rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
        doc => { doc.baseDeviceClass = 'ipad-13'; return doc; }));
    assert.ok(codesOf(errors).includes('BASE_DEVICE_CLASS_INVALID'));
});

test('D1: supported class without Variant is rejected', async () => {
    const { errors } = await validate(files => {
        delete files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json'];
        return files;
    });
    assert.ok(codesOf(errors).includes('MISSING_VARIANT'));
});

test('D1: two Variants for the same class are rejected', async () => {
    const { errors } = await validate(files => {
        files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13-alt.json'] =
            structuredClone(files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json']);
        return files;
    });
    assert.ok(codesOf(errors).includes('DUPLICATE_VARIANT'), JSON.stringify(codesOf(errors)));
});

test('D1: a Variant for the base device class is rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json',
        doc => { doc.deviceClass = 'iphone-6.9'; return doc; }));
    assert.ok(codesOf(errors).includes('BASE_DEVICE_CLASS_INVALID'));
});

test('D1: SetItem without variantRef on a non-base device class is rejected', async () => {
    const { errors } = await validate(files => {
        // iphone-6.5 set: item has no variantRef and design base is iphone-6.9.
        const set = files['ScreenshotSets/default-en-US.json'];
        set.deviceClass = 'iphone-6.5';
        return files;
    });
    // The variant is for ipad-13, so iphone-6.5 item without variantRef
    // would silently render the Base Design.
    assert.ok(codesOf(errors).includes('MISSING_VARIANT'), JSON.stringify(codesOf(errors)));
});

test('S7: duplicate slot IDs within a design are rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
        doc => {
            doc.elements[1].frame = { x: 70, y: 298, width: 500, height: 1000 };
            doc.elements.push({
                id: 'screen_alt',
                type: 'capture',
                frame: { x: 700, y: 298, width: 500, height: 1000 },
                slotId: 'main_screen'
            });
            return doc;
        }));
    assert.ok(codesOf(errors).includes('DUPLICATE_SLOT_ID'));
});

test('duplicate element IDs within a design are rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
        doc => { doc.elements[1].id = 'headline'; return doc; }));
    assert.ok(codesOf(errors).includes('ELEMENT_ID_DUPLICATE'));
});

test('D14: duplicate SetItem order is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => {
            doc.items.push({
                id: ULID.item2, designRef: ULID.design, order: 0,
                slotBindings: { main_screen: ULID.capture }
            });
            return doc;
        }));
    assert.ok(codesOf(errors).includes('DUPLICATE_ORDER'));
});

test('D9: design background "set" without setBackground is rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
        doc => { doc.background = { source: 'set' }; return doc; }));
    assert.ok(codesOf(errors).includes('BACKGROUND_SOURCE_MISMATCH'), JSON.stringify(codesOf(errors)));
});

test('D9: set-background design without backgroundWindow is rejected', async () => {
    const { errors } = await validate(files => {
        const next = patchProject(files,
            'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
            doc => { doc.background = { source: 'set' }; return doc; });
        next['Assets/bg-01ARZ3NDEKTSV4RRFFQ69G5FAJ/asset.json'] = {
            id: ULID.assetBg,
            kind: 'background',
            image: { path: 'bg.png', sha256: 'bb'.repeat(32) }
        };
        next['ScreenshotSets/default-en-US.json'] = patchDoc(
            next['ScreenshotSets/default-en-US.json'],
            doc => { doc.setBackground = ULID.assetBg; return doc; });
        return next;
    });
    assert.ok(codesOf(errors).includes('BACKGROUND_SOURCE_MISMATCH'));
    assert.ok(codesOf(errors).every(c => c === 'BACKGROUND_SOURCE_MISMATCH'),
        'only the missing-window error expected');
});

test('D9: own-background design with SetItem backgroundWindow is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { doc.items[0].backgroundWindow = { x: 0, y: 0, width: 0.5, height: 0.5 }; return doc; }));
    assert.ok(codesOf(errors).includes('BACKGROUND_SOURCE_MISMATCH'));
});

test('D9: setBackground referencing a deviceFrame asset is a type mismatch', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { doc.setBackground = ULID.assetFrame; return doc; }));
    assert.ok(codesOf(errors).includes('REFERENCE_TYPE_MISMATCH'));
});

test('D9: backgroundWindow exceeding bounds (tolerance 1e-9) is rejected', async () => {
    const files = baseProject();
    // Switch design to set-mode + provide background asset so the window is legal otherwise.
    files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json'].background = { source: 'set' };
    files['Assets/bg-01ARZ3NDEKTSV4RRFFQ69G5FAJ/asset.json'] = {
        id: ULID.assetBg, kind: 'background',
        image: { path: 'bg.png', sha256: 'bb'.repeat(32) }
    };
    files['ScreenshotSets/default-en-US.json'].setBackground = ULID.assetBg;
    files['ScreenshotSets/default-en-US.json'].items[0].backgroundWindow =
        { x: 0.6, y: 0, width: 0.5, height: 0.5 }; // x+w = 1.1 > 1
    const dir = writeProject(files);
    try {
        const result = validateProjectSemantics(await loadProject(dir, nodeFsAdapter));
        assert.ok(result.errors.some(e => e.code === 'BACKGROUND_WINDOW_INVALID'),
            JSON.stringify(result.errors));
    } finally {
        rmProject(dir);
    }
});

test('D9: backgroundWindow within 1e-9 tolerance is accepted', async () => {
    const files = baseProject();
    files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json'].background = { source: 'set' };
    files['Assets/bg-01ARZ3NDEKTSV4RRFFQ69G5FAJ/asset.json'] = {
        id: ULID.assetBg, kind: 'background',
        image: { path: 'bg.png', sha256: 'bb'.repeat(32) }
    };
    files['ScreenshotSets/default-en-US.json'].setBackground = ULID.assetBg;
    files['ScreenshotSets/default-en-US.json'].items[0].backgroundWindow =
        { x: 0.5, y: 0.5, width: 0.5 + 5e-10, height: 0.5 }; // x+w = 1+5e-10 ≤ 1+1e-9
    const dir = writeProject(files);
    try {
        const result = validateProjectSemantics(await loadProject(dir, nodeFsAdapter));
        assert.deepEqual(result.errors.map(e => e.code), [], JSON.stringify(result.errors));
    } finally {
        rmProject(dir);
    }
});

test('D9: setBackground with own-design item produces a warning, not an error', async () => {
    const files = baseProject();
    files['Assets/bg-01ARZ3NDEKTSV4RRFFQ69G5FAJ/asset.json'] = {
        id: ULID.assetBg, kind: 'background',
        image: { path: 'bg.png', sha256: 'bb'.repeat(32) }
    };
    files['ScreenshotSets/default-en-US.json'].setBackground = ULID.assetBg;
    const dir = writeProject(files);
    try {
        const result = validateProjectSemantics(await loadProject(dir, nodeFsAdapter));
        assert.deepEqual(result.errors.map(e => e.code), [], JSON.stringify(result.errors));
        assert.ok(result.warnings.some(w => w.code === 'SET_BACKGROUND_UNUSED'),
            JSON.stringify(result.warnings));
    } finally {
        rmProject(dir);
    }
});

test('unbound slot is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { delete doc.items[0].slotBindings; return doc; }));
    assert.ok(codesOf(errors).includes('REQUIRED_SLOT_UNBOUND'));
});

test('unknown slot binding key is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { doc.items[0].slotBindings = { nope: ULID.capture }; return doc; }));
    assert.ok(codesOf(errors).includes('UNKNOWN_SLOT_BINDING'));
});

test('D7: set/strings locale mismatch warns', async () => {
    const { warnings } = await validate(files => patchProject(files, 'ScreenshotSets/default-en-US.json',
        doc => { doc.locale = 'de-DE'; return doc; }));
    assert.ok(warnings.some(w => w.code === 'STRINGS_LOCALE_MISMATCH'), JSON.stringify(warnings));
});

test('capture locale mismatch warns', async () => {
    const { warnings } = await validate(files => patchProject(files,
        'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json',
        doc => { doc.source.locale = 'zh-Hans'; return doc; }));
    assert.ok(warnings.some(w => w.code === 'CAPTURE_LOCALE_MISMATCH'), JSON.stringify(warnings));
});

test('capture device class mismatch warns', async () => {
    const { warnings } = await validate(files => patchProject(files,
        'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json',
        doc => { doc.source.deviceClass = 'ipad-13'; return doc; }));
    const codes = warnings.map(w => w.code);
    assert.ok(codes.includes('CAPTURE_DEVICE_MISMATCH'), JSON.stringify(codes));
});

// CAPTURE_ASPECT_MISMATCH requires the merged element frame and is checked
// post-resolution by the orchestrator — covered in end-to-end.test.mjs.

test('D15: typography override locale vs directory mismatch is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'Localizations/en-US/typography-overrides.json',
        doc => { doc.locale = 'fr-FR'; return doc; }));
    assert.ok(codesOf(errors).includes('TYPOGRAPHY_LOCALE_MISMATCH'));
});

// Synthetic projects bypass the filesystem: macOS volumes are case-insensitive,
// so case-differing locale directories cannot coexist on disk. The checker
// logic is exercised directly instead (real on-disk collisions are a
// filesystem-integrity concern, Phase 4).
test('D15: two typography override files for one locale are rejected', async () => {
    const result = validateProjectSemantics({
        manifest: null,
        designs: [], variants: [], captures: [], assets: [],
        typography: { roles: { headline: { font: { source: 'system', family: 'SF Pro', weight: 700 }, fontSize: 88 } } },
        typographyOverrides: [
            { file: 'Localizations/de-DE/typography-overrides.json', localeDir: 'de-DE', doc: { locale: 'de-DE', roles: { headline: { fontSize: 72 } } } },
            { file: 'Localizations/de-de/typography-overrides.json', localeDir: 'de-de', doc: { locale: 'de-de', roles: { headline: { fontSize: 64 } } } }
        ],
        strings: [], sets: [], unknownFiles: [], loadErrors: []
    });
    const codes = result.errors.map(e => e.code);
    assert.ok(codes.includes('TYPOGRAPHY_OVERRIDE_DUPLICATE'), JSON.stringify(codes));
    assert.ok(codes.includes('LOCALE_CASE_CONFLICT'), JSON.stringify(codes));
});

test('D2: locale override inventing a role is rejected', async () => {
    const { errors } = await validate(files => patchProject(files, 'Localizations/en-US/typography-overrides.json',
        doc => { doc.roles = { subtitle: { fontSize: 40 } }; return doc; }));
    assert.ok(codesOf(errors).includes('UNKNOWN_FONT_ROLE'));
});

test('D2: element referencing an undeclared role is rejected', async () => {
    const { errors } = await validate(files => patchProject(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
        doc => { doc.elements[0].style.fontRole = 'ghost'; return doc; }));
    assert.ok(codesOf(errors).includes('UNKNOWN_FONT_ROLE'));
});

test('S5: strings locale differing only by case is rejected', async () => {
    const files = baseProject();
    files['Localizations/en-us/strings.json'] = {
        id: '01ARZ3NDEKTSV4RRFFQ69G5FAM',
        locale: 'en-us',
        strings: { headline: 'X' }
    };
    const dir = writeProject(files);
    try {
        const result = validateProjectSemantics(await loadProject(dir, nodeFsAdapter));
        assert.ok(result.errors.some(e => e.code === 'LOCALE_CASE_CONFLICT'),
            JSON.stringify(result.errors.map(e => e.code)));
    } finally {
        rmProject(dir);
    }
});

test('S5: locale directories differing only by case are rejected', async () => {
    const result = validateProjectSemantics({
        manifest: null,
        designs: [], variants: [], captures: [], assets: [],
        typography: null,
        typographyOverrides: [],
        strings: [
            { file: 'Localizations/de-DE/strings.json', localeDir: 'de-DE', doc: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAM', locale: 'de-DE', strings: { headline: 'Hallo' } } },
            { file: 'Localizations/de-de/strings.json', localeDir: 'de-de', doc: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAN', locale: 'de-de', strings: { headline: 'Hallo' } } }
        ],
        sets: [], unknownFiles: [], loadErrors: []
    });
    const codes = result.errors.map(e => e.code);
    assert.ok(codes.includes('LOCALE_CASE_CONFLICT'), JSON.stringify(codes));
});

test('D12: unknown files produce warnings', async () => {
    const files = baseProject();
    files['notes.txt'] = 'hello';
    files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/scratch.json'] = { junk: true };
    const dir = writeProject(files);
    try {
        const project = await loadProject(dir, nodeFsAdapter);
        const result = validateProjectSemantics(project);
        const unknownWarnings = result.warnings.filter(w => w.code === 'UNKNOWN_FILE');
        assert.deepEqual(unknownWarnings.map(w => w.file).sort(),
            ['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/scratch.json', 'notes.txt']);
    } finally {
        rmProject(dir);
    }
});

function patchDoc(doc, mutate) {
    const next = structuredClone(doc);
    return mutate(next);
}
