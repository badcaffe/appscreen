// Phase 1 structural cases: boundaries introduced by the schema rebuild
// (S1 discriminated elements, D4 insert position, D9 background, D8 partial
// overrides, D2 minFontSize coupling, deviceFrame screen requirement).
// Each case: { name, schemaFile, instance } — valid cases must pass, invalid
// cases must be rejected (optionally with an expected Ajv keyword).

export const ULID = {
    project: '01ARZ3NDEKTSV4RRFFQ69G5FAA',
    design: '01ARZ3NDEKTSV4RRFFQ69G5FAB',
    variant: '01ARZ3NDEKTSV4RRFFQ69G5FAC',
    asset: '01ARZ3NDEKTSV4RRFFQ69G5FAD',
    capture: '01ARZ3NDEKTSV4RRFFQ69G5FAE',
    strings: '01ARZ3NDEKTSV4RRFFQ69G5FAF',
    set: '01ARZ3NDEKTSV4RRFFQ69G5FAG',
    item: '01ARZ3NDEKTSV4RRFFQ69G5FAH',
    assetBg: '01ARZ3NDEKTSV4RRFFQ69G5FAJ'
};

const textElement = {
    id: 'headline',
    type: 'text',
    frame: { x: 80, y: 120, width: 1130, height: 180 },
    content: { kind: 'textBinding', key: 'headline' },
    style: { fontRole: 'headline', textAlign: 'center' }
};

const shapeElement = {
    id: 'badge',
    type: 'shape',
    shape: 'rectangle',
    frame: { x: 0, y: 0, width: 100, height: 100 }
};

function designDoc(overrides = {}) {
    return {
        id: ULID.design,
        name: 'Base',
        baseDeviceClass: 'iphone-6.9',
        supportedDeviceClasses: ['iphone-6.9'],
        referenceWidth: 1290,
        referenceHeight: 2796,
        background: { source: 'own', color: '#101820' },
        elements: [structuredClone(textElement)],
        ...overrides
    };
}

function variantDoc(addedElements, overrides = {}) {
    return {
        id: ULID.variant,
        designRef: ULID.design,
        deviceClass: 'ipad-13',
        referenceWidth: 2064,
        referenceHeight: 2752,
        addedElements,
        overrides
    };
}

function setDoc(items) {
    return {
        id: ULID.set,
        name: 'Set',
        locale: 'en-US',
        deviceClass: 'iphone-6.9',
        purpose: 'default',
        stringsRef: ULID.strings,
        items
    };
}

const baseItem = {
    id: ULID.item,
    designRef: ULID.design,
    order: 0
};

export const validCases = [
    {
        name: 'design-own-background-with-assetref-and-fit',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            background: { source: 'own', assetRef: ULID.asset, fit: 'cover' }
        })
    },
    {
        name: 'design-set-background-minimal',
        schemaFile: 'design.schema.json',
        instance: designDoc({ background: { source: 'set' } })
    },
    {
        name: 'variant-position-front',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{ element: shapeElement, position: { at: 'front' } }])
    },
    {
        name: 'variant-position-back',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{ element: shapeElement, position: { at: 'back' } }])
    },
    {
        name: 'variant-position-after-anchor',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{ element: shapeElement, position: { after: 'headline' } }])
    },
    {
        name: 'variant-position-before-anchor',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{ element: shapeElement, position: { before: 'headline' } }])
    },
    {
        name: 'element-extensions-allowed',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{ ...structuredClone(textElement), extensions: { vendor: { tag: 'x' } } }]
        })
    },
    {
        name: 'style-extensions-allowed',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                ...structuredClone(textElement),
                style: { fontRole: 'headline', extensions: { vendor: true } }
            }]
        })
    },
    {
        name: 'override-partial-frame-patch',
        schemaFile: 'screenshot-set.schema.json',
        instance: setDoc([{ ...baseItem, overrides: { headline: { frame: { x: 5 } } } }])
    },
    {
        name: 'override-partial-shadow-patch-without-enabled',
        schemaFile: 'screenshot-set.schema.json',
        instance: setDoc([{ ...baseItem, overrides: { headline: { style: { shadow: { blur: 4 } } } } }])
    },
    {
        name: 'override-full-shadow-with-enabled',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([], {
            headline: { style: { shadow: { enabled: true, blur: 2 } } }
        })
    },
    {
        name: 'style-minfontsize-with-shrink',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                ...structuredClone(textElement),
                style: { fontRole: 'headline', fit: 'shrink', minFontSize: 32 }
            }]
        })
    },
    {
        name: 'asset-deviceframe-with-screen',
        schemaFile: 'asset.schema.json',
        instance: {
            id: ULID.asset,
            kind: 'deviceFrame',
            image: { path: 'image.png', sha256: 'a'.repeat(64) },
            screen: { x: 100, y: 120, width: 1000, height: 2200, cornerRadius: 80 }
        }
    },
    {
        name: 'setitem-extensions-allowed',
        schemaFile: 'screenshot-set.schema.json',
        instance: setDoc([{ ...baseItem, extensions: { note: 'n' } }])
    }
];

export const invalidCases = [
    {
        name: 'element-text-with-assetref (S1/S3 forbidden cross-type field)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{ ...structuredClone(textElement), assetRef: ULID.asset }]
        }),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'element-capture-with-content (S1/S3)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                id: 'shot', type: 'capture',
                frame: { x: 0, y: 0, width: 10, height: 10 },
                slotId: 'main_screen',
                content: { kind: 'literal', value: 'x' }
            }]
        }),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'element-image-with-slotid (S1/S3)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                id: 'pic', type: 'image',
                frame: { x: 0, y: 0, width: 10, height: 10 },
                assetRef: ULID.asset,
                slotId: 'main_screen'
            }]
        }),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'element-unknown-field (D12)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{ ...structuredClone(textElement), glow: true }]
        }),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'element-deviceframe-with-shape (S1/S3)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                id: 'frame_el', type: 'deviceFrame',
                frame: { x: 0, y: 0, width: 10, height: 10 },
                assetRef: ULID.asset,
                screenSlot: 'device_screen',
                shape: 'rectangle'
            }]
        }),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'background-own-color-and-assetref (D9 xor)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            background: { source: 'own', color: '#000000', assetRef: ULID.asset }
        }),
        expect: { keyword: 'not' }
    },
    {
        name: 'background-own-fit-without-assetref (D9)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            background: { source: 'own', color: '#000000', fit: 'contain' }
        }),
        expect: { keyword: 'required' }
    },
    {
        name: 'background-set-with-color (D9)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            background: { source: 'set', color: '#000000' }
        }),
        expect: { keyword: 'not' }
    },
    {
        name: 'variant-position-at-with-extra-key (D4)',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{ element: shapeElement, position: { at: 'front', after: 'headline' } }]),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'variant-position-empty (D4)',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{ element: shapeElement, position: {} }]),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'variant-added-deviceframe (D4 text/image/shape only)',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{
            element: {
                id: 'frame_el', type: 'deviceFrame',
                frame: { x: 0, y: 0, width: 10, height: 10 },
                assetRef: ULID.asset,
                screenSlot: 'device_screen'
            },
            position: { at: 'back' }
        }]),
        expect: { keyword: 'oneOf' }
    },
    {
        name: 'variant-added-element-without-position (D4)',
        schemaFile: 'variant.schema.json',
        instance: variantDoc([{ element: shapeElement }]),
        expect: { keyword: 'required' }
    },
    {
        name: 'asset-image-with-screen (deviceFrame-only field)',
        schemaFile: 'asset.schema.json',
        instance: {
            id: ULID.asset,
            kind: 'image',
            image: { path: 'image.png', sha256: 'a'.repeat(64) },
            screen: { x: 0, y: 0, width: 10, height: 10, cornerRadius: 0 }
        },
        expect: { keyword: 'not' }
    },
    {
        name: 'style-minfontsize-without-shrink-fit (D2)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                ...structuredClone(textElement),
                style: { fontRole: 'headline', fit: 'clip', minFontSize: 10 }
            }]
        }),
        expect: { keyword: 'const' }
    },
    {
        name: 'style-minfontsize-without-fit (D2)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                ...structuredClone(textElement),
                style: { fontRole: 'headline', minFontSize: 10 }
            }]
        }),
        expect: { keyword: 'required' }
    },
    {
        name: 'style-shrink-without-minfontsize (D2 required when shrink)',
        schemaFile: 'design.schema.json',
        instance: designDoc({
            elements: [{
                ...structuredClone(textElement),
                style: { fontRole: 'headline', fit: 'shrink' }
            }]
        }),
        expect: { keyword: 'required' }
    },
    {
        name: 'set-top-level-overrides-removed (baseline §3)',
        schemaFile: 'screenshot-set.schema.json',
        instance: { ...setDoc([baseItem]), overrides: {} },
        expect: { keyword: 'additionalProperties' }
    },
    {
        name: 'setitem-override-null-value (D8)',
        schemaFile: 'screenshot-set.schema.json',
        instance: setDoc([{ ...baseItem, overrides: { headline: null } }]),
        expect: { keyword: 'type' }
    },
    {
        name: 'setitem-override-identity-field (D8)',
        schemaFile: 'screenshot-set.schema.json',
        instance: setDoc([{ ...baseItem, overrides: { headline: { id: 'other' } } }]),
        expect: { keyword: 'additionalProperties' }
    },
    {
        name: 'override-unknown-style-field (S2)',
        schemaFile: 'screenshot-set.schema.json',
        instance: setDoc([{ ...baseItem, overrides: { headline: { style: { glow: 1 } } } }]),
        expect: { keyword: 'additionalProperties' }
    },
    {
        name: 'typography-role-key-not-logical-id',
        schemaFile: 'typography.schema.json',
        instance: {
            roles: {
                'Title-1': {
                    font: { source: 'system', family: 'SF Pro', weight: 400 },
                    fontSize: 32
                }
            }
        },
        expect: { keyword: 'propertyNames' }
    },
    {
        name: 'typography-override-empty-family',
        schemaFile: 'typography-overrides.schema.json',
        instance: {
            locale: 'zh-Hans',
            roles: { headline: { font: { family: '', weight: 400 } } }
        },
        expect: { keyword: 'minLength' }
    }
];
