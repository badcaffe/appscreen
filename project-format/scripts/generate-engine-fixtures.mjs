// Generates per-case engine-layer negative fixtures (complements the 47
// schema-layer fixtures in docs/design/DataContract/v1/fixtures/invalid).
// Each case file declares its expected diagnostic (severity/layer/code/
// pathPrefix) and a deterministic mutation recipe against the shared fs
// base project. Run: node project-format/scripts/generate-engine-fixtures.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../test/fixtures/engine-invalid');

const K = {
    manifest: 'manifest.json',
    design: 'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
    variant: 'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json',
    capture: 'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json',
    asset: 'Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAD/asset.json',
    strings: 'Localizations/en-US/strings.json',
    typoOverrides: 'Localizations/en-US/typography-overrides.json',
    set: 'ScreenshotSets/default-en-US.json',
    captureBinary: 'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png'
};

const ULID = {
    design: '01ARZ3NDEKTSV4RRFFQ69G5FAB',
    variant: '01ARZ3NDEKTSV4RRFFQ69G5FAC',
    assetFrame: '01ARZ3NDEKTSV4RRFFQ69G5FAD',
    capture: '01ARZ3NDEKTSV4RRFFQ69G5FAE',
    item: '01ARZ3NDEKTSV4RRFFQ69G5FAH',
    item2: '01ARZ3NDEKTSV4RRFFQ69G5FAK'
};

const headlineWith = (style) => ([
    { id: 'headline', type: 'text', frame: { x: 70, y: 60, width: 1150, height: 200 },
        content: { kind: 'textBinding', key: 'headline' }, style },
    { id: 'screen_main', type: 'capture', frame: { x: 70, y: 298, width: 1150, height: 2498 },
        slotId: 'main_screen', fit: 'contain' }
]);

const ipadItem = {
    id: ULID.item2, designRef: ULID.design, variantRef: ULID.variant, order: 0,
    slotBindings: { main_screen: ULID.capture }
};

// Switch the Set to the iPad variant resolution path (semantically clean),
// so Resolver/post-resolution fixtures exercise the intended layer.
const useVariant = [
    { op: 'patch', file: K.set, patch: { deviceClass: 'ipad-13', items: [ipadItem] } }
];

const CASES = [
    {
        name: 'schema-format-version-2',
        description: 'D11: only formatVersion 1 is accepted',
        mutations: [{ op: 'patch', file: K.manifest, patch: { formatVersion: 2 } }],
        expect: { severity: 'error', layer: 'schema', code: 'SCHEMA_INVALID' }
    },
    {
        name: 'semantic-duplicate-id',
        description: 'D3: ULID reused across a capture and an asset',
        mutations: [{ op: 'patch', file: K.capture, patch: { id: ULID.assetFrame } }],
        expect: { severity: 'error', layer: 'semantic', code: 'DUPLICATE_ID' }
    },
    {
        name: 'semantic-missing-variant',
        description: 'D1: supported class without a Variant',
        mutations: [{ op: 'deleteFile', file: K.variant }],
        expect: { severity: 'error', layer: 'semantic', code: 'MISSING_VARIANT' }
    },
    {
        name: 'semantic-silent-fallback',
        description: 'D1: item without variantRef on a non-base device class',
        mutations: [{ op: 'patch', file: K.set, patch: { deviceClass: 'iphone-6.5' } }],
        expect: { severity: 'error', layer: 'semantic', code: 'MISSING_VARIANT', pathPrefix: '/items/0/variantRef' }
    },
    {
        name: 'semantic-duplicate-order',
        description: 'D14: SetItem order values must be unique within a Set',
        mutations: [{
            op: 'patch', file: K.set,
            patch: { items: [
                { id: ULID.item, designRef: ULID.design, order: 0, slotBindings: { main_screen: ULID.capture } },
                { id: ULID.item2, designRef: ULID.design, order: 0, slotBindings: { main_screen: ULID.capture } }
            ] }
        }],
        expect: { severity: 'error', layer: 'semantic', code: 'DUPLICATE_ORDER', pathPrefix: '/items/1/order' }
    },
    {
        name: 'semantic-background-set-without-setbackground',
        description: 'D9: set-mode design requires setBackground and explicit windows',
        mutations: [{
            op: 'patch', file: K.design,
            // Whole-object replace: merge-patching only `source` would leave
            // `color` behind and fail at the schema layer instead.
            patch: {
                background: { source: 'set' }
            },
            replaceKeys: ['background']
        }],
        expect: { severity: 'error', layer: 'semantic', code: 'BACKGROUND_SOURCE_MISMATCH' }
    },
    {
        name: 'semantic-unbound-slot',
        description: 'Slots of the resolved design must be bound in each SetItem',
        mutations: [{
            op: 'patch', file: K.set,
            patch: { items: [{ id: ULID.item, designRef: ULID.design, order: 0 }] }
        }],
        expect: { severity: 'error', layer: 'semantic', code: 'REQUIRED_SLOT_UNBOUND' }
    },
    {
        name: 'semantic-unknown-slot-binding',
        description: 'slotBindings keys must match design slots',
        mutations: [{
            op: 'patch', file: K.set,
            patch: { items: [{ id: ULID.item, designRef: ULID.design, order: 0,
                slotBindings: { nope: ULID.capture } }] }
        }],
        expect: { severity: 'error', layer: 'semantic', code: 'UNKNOWN_SLOT_BINDING', pathPrefix: '/items/0/slotBindings/nope' }
    },
    {
        name: 'semantic-typography-locale-dir-mismatch',
        description: 'D15: override locale must match its directory',
        mutations: [{ op: 'patch', file: K.typoOverrides, patch: { locale: 'fr-FR' } }],
        expect: { severity: 'error', layer: 'semantic', code: 'TYPOGRAPHY_LOCALE_MISMATCH' }
    },
    {
        name: 'semantic-unknown-font-role',
        description: 'D2: elements may only reference declared Typography Roles',
        mutations: [{
            op: 'patch', file: K.design,
            patch: { elements: headlineWith({ fontRole: 'ghost', textAlign: 'center' }) }
        }],
        expect: { severity: 'error', layer: 'semantic', code: 'UNKNOWN_FONT_ROLE' }
    },
    {
        name: 'warning-capture-locale-mismatch',
        description: 'D7-family: capture locale differing from the Set warns',
        mutations: [{ op: 'patch', file: K.capture, patch: { source: { locale: 'zh-Hans' } } }],
        expect: { severity: 'warning', layer: 'semantic', code: 'CAPTURE_LOCALE_MISMATCH' }
    },
    {
        name: 'warning-capture-aspect-mismatch',
        description: 'Capture aspect is compared against the merged frame post-resolution',
        mutations: [{ op: 'patch', file: K.capture, patch: { source: { deviceClass: 'ipad-13' } } }],
        expect: { severity: 'warning', layer: 'post-resolution', code: 'CAPTURE_ASPECT_MISMATCH' }
    },
    {
        name: 'resolver-insert-anchor-not-found',
        description: 'D4: anchors must be Base Design elements',
        mutations: [
            ...useVariant,
            {
                op: 'patch', file: K.variant,
                patch: { addedElements: [{
                    element: { id: 'badge', type: 'shape', shape: 'ellipse',
                        frame: { x: 0, y: 0, width: 100, height: 100 } },
                    position: { after: 'ghost' }
                }] }
            }
        ],
        expect: { severity: 'error', layer: 'resolver', code: 'ELEMENT_INSERT_TARGET_NOT_FOUND' }
    },
    {
        name: 'resolver-override-target-missing',
        description: 'Variant override targets must exist in the resolved design',
        mutations: [
            ...useVariant,
            { op: 'patch', file: K.variant, patch: { overrides: { ghost: { visible: false } } } }
        ],
        expect: { severity: 'error', layer: 'resolver', code: 'OVERRIDE_RESULT_INVALID' }
    },
    {
        name: 'postres-override-result-invalid-shape',
        description: 'D8: merged elements are revalidated against their type schema',
        mutations: [{
            op: 'patch', file: K.set,
            patch: { items: [{ id: ULID.item, designRef: ULID.design, order: 0,
                slotBindings: { main_screen: ULID.capture },
                overrides: { headline: { shape: 'ellipse' } } }] }
        }],
        expect: { severity: 'error', layer: 'post-resolution', code: 'OVERRIDE_RESULT_INVALID' }
    },
    {
        name: 'postres-text-key-missing',
        description: 'D7: binding keys must exist in the referenced Strings resource',
        // Replace the strings map wholesale (an empty map would violate
        // strings.schema minProperties and stop at the schema layer).
        mutations: [{
            op: 'patch', file: K.strings,
            patch: { strings: { other_key: 'unused copy' } },
            replaceKeys: ['strings']
        }],
        expect: { severity: 'error', layer: 'post-resolution', code: 'TEXT_KEY_NOT_FOUND' }
    },
    {
        name: 'postres-font-size-range-invalid',
        description: 'D2: starting font size below minFontSize is rejected',
        mutations: [{
            op: 'patch', file: K.design,
            patch: { elements: headlineWith({
                fontRole: 'headline', textAlign: 'center', fit: 'shrink', minFontSize: 64, fontSize: 40 }) }
        }],
        expect: { severity: 'error', layer: 'post-resolution', code: 'FONT_SIZE_RANGE_INVALID' }
    },
    {
        name: 'postres-font-size-unresolved',
        description: 'D2: shrink without a resolvable starting size is rejected',
        mutations: [{
            op: 'patch', file: K.design,
            patch: { elements: headlineWith({ fit: 'shrink', minFontSize: 20 }) }
        }],
        expect: { severity: 'error', layer: 'post-resolution', code: 'FONT_SIZE_UNRESOLVED' }
    },
    {
        name: 'fs-file-missing',
        description: 'Referenced image files must exist',
        mutations: [{ op: 'deleteBinary', rel: K.captureBinary }],
        expect: { severity: 'error', layer: 'filesystem', code: 'FILE_MISSING' }
    },
    {
        name: 'fs-hash-mismatch',
        description: 'Actual SHA-256 must match the declared hash',
        mutations: [{ op: 'corruptBinary', rel: K.captureBinary }],
        expect: { severity: 'error', layer: 'filesystem', code: 'FILE_HASH_MISMATCH' }
    },
    {
        name: 'fs-screen-out-of-bounds',
        description: 'deviceFrame screen opening must fit the real image',
        mutations: [{
            op: 'patch', file: K.asset,
            patch: { screen: { x: 150, y: 350, width: 100, height: 100, cornerRadius: 0 } }
        }],
        expect: { severity: 'error', layer: 'filesystem', code: 'ASSET_SCREEN_OUT_OF_BOUNDS' }
    },
    {
        name: 'fs-path-escape',
        description: 'D6: a schema-clean path must not resolve outside the package via symlink',
        // Path traversal itself is rejected by the imageFile pattern at the
        // schema layer; the filesystem-layer escape is the symlink case.
        mutations: [
            { op: 'symlinkOutside', rel: K.captureBinary, name: 'screen.png' }
        ],
        expect: { severity: 'error', layer: 'filesystem', code: 'PATH_ESCAPES_PROJECT' }
    },
    {
        name: 'fs-case-collision',
        description: 'A declared path may not rely on case-insensitive matching',
        mutations: [
            { op: 'moveBinary', from: K.captureBinary, to: 'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/screen.png' },
            { op: 'patch', file: K.capture, patch: { image: { path: 'Screen.png' } } }
        ],
        expect: { severity: 'error', layer: 'filesystem', code: 'PATH_CASE_COLLISION' }
    }
];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const c of CASES) {
    fs.writeFileSync(path.join(OUT, `${c.name}.json`), JSON.stringify(c, null, 2) + '\n');
}
console.log(`wrote ${CASES.length} engine fixtures to ${OUT}`);
