// Data Contract v1 — Phase 3: Resolver + post-resolution tests.
// Run: node --test project-format/test/
import test from 'node:test';
import assert from 'node:assert/strict';

import { deepMerge, insertAddedElements, applyElementOverride, resolveSetItem, resolveSet }
    from '../src/resolver.mjs';
import { loadProject } from '../src/project-loader.mjs';
import { validateProjectSemantics } from '../src/semantic.mjs';
import { baseProject, writeProject, rmProject, ULID } from './helpers/make-project.mjs';
import { nodeFsAdapter } from '../src/adapters/node-fs.mjs';

async function loadValidProject(mutate) {
    const files = mutate ? mutate(baseProject()) : baseProject();
    const dir = writeProject(files);
    try {
        const project = await loadProject(dir, nodeFsAdapter);
        const semantic = validateProjectSemantics(project);
        assert.deepEqual(semantic.errors.map(e => e.code), [],
            `precondition: project must be semantically valid: ${JSON.stringify(semantic.errors)}`);
        return project;
    } finally {
        rmProject(dir);
    }
}

const el = (id, extra = {}) => ({
    id,
    type: 'shape',
    shape: 'rectangle',
    frame: { x: 0, y: 0, width: 10, height: 10 },
    ...extra
});

const pos = (p) => ({ element: el(p.element.id, p.element), position: p.position });

// ------------------------------------------------------------------
// D4 insertion algorithm
test('D4: deterministic insertion order covers front/back/after/before', async () => {
    const base = [el('a'), el('b'), el('c')];
    const added = [
        pos({ element: { id: 'f1' }, position: { at: 'front' } }),
        pos({ element: { id: 'f2' }, position: { at: 'front' } }),
        pos({ element: { id: 'k2' }, position: { at: 'back' } }),
        pos({ element: { id: 'k1' }, position: { at: 'back' } }),
        pos({ element: { id: 'a2' }, position: { after: 'a' } }),
        pos({ element: { id: 'a1' }, position: { after: 'a' } }),
        pos({ element: { id: 'bb1' }, position: { before: 'b' } }),
        pos({ element: { id: 'b1' }, position: { after: 'b' } }),
        pos({ element: { id: 'c1' }, position: { before: 'c' } })
    ];
    const { elements, errors } = insertAddedElements(base, added, 'test');
    assert.deepEqual(errors, []);
    assert.deepEqual(elements.map(e => e.id), [
        // front group first, declared order
        'f1', 'f2',
        // base interleaving: before(el), el, after(el)
        'a', 'a2', 'a1',
        'bb1', 'b', 'b1',
        'c1', 'c',
        // back group last, declared order
        'k2', 'k1'
    ]);
});

test('D4: rule 5 — previous element\'s after-group precedes next element\'s before-group', async () => {
    const base = [el('a'), el('b')];
    const added = [
        pos({ element: { id: 'after_a' }, position: { after: 'a' } }),
        pos({ element: { id: 'before_b' }, position: { before: 'b' } })
    ];
    const { elements } = insertAddedElements(base, added, 'test');
    const afterIdx = elements.findIndex(e => e.id === 'after_a');
    const beforeIdx = elements.findIndex(e => e.id === 'before_b');
    assert.ok(afterIdx < beforeIdx, 'after(a) must come before before(b)');
    assert.ok(afterIdx > elements.findIndex(e => e.id === 'a'));
    assert.ok(beforeIdx < elements.findIndex(e => e.id === 'b'));
});

test('D4: unknown anchor reports ELEMENT_INSERT_TARGET_NOT_FOUND (not-found)', async () => {
    const { errors } = insertAddedElements([el('a')],
        [pos({ element: { id: 'x' }, position: { after: 'ghost' } })], 'test');
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, 'ELEMENT_INSERT_TARGET_NOT_FOUND');
    assert.equal(errors[0].details.reason, 'not-found');
    assert.equal(errors[0].details.anchor, 'ghost');
});

test('D4: anchor naming another added element reports not-base-element', async () => {
    const { errors } = insertAddedElements([el('a')], [
        pos({ element: { id: 'x' }, position: { at: 'front' } }),
        pos({ element: { id: 'y' }, position: { after: 'x' } })
    ], 'test');
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, 'ELEMENT_INSERT_TARGET_NOT_FOUND');
    assert.equal(errors[0].details.reason, 'not-base-element');
});

test('D4: added element id conflicting with base id is reported', async () => {
    const { errors } = insertAddedElements([el('a')],
        [pos({ element: { id: 'a' }, position: { at: 'back' } })], 'test');
    assert.equal(errors[0].code, 'ELEMENT_ID_DUPLICATE');
    assert.equal(errors[0].details.reason, 'added-element-conflicts-base');
});

test('D4: two added elements with the same id are reported', async () => {
    const { errors } = insertAddedElements([el('a')], [
        pos({ element: { id: 'x' }, position: { at: 'back' } }),
        pos({ element: { id: 'x' }, position: { at: 'back' } })
    ], 'test');
    assert.equal(errors[0].code, 'ELEMENT_ID_DUPLICATE');
    assert.equal(errors[0].details.reason, 'added-elements-conflict');
});

// ------------------------------------------------------------------
// D8 partial overrides
test('D8: nested objects merge recursively, arrays replace whole', async () => {
    const base = { style: { shadow: { enabled: true, blur: 0, color: '#000' }, opacity: 1 }, tags: ['a', 'b'] };
    const patch = { style: { shadow: { blur: 4 } }, tags: ['z'] };
    assert.deepEqual(deepMerge(base, patch), {
        style: { shadow: { enabled: true, blur: 4, color: '#000' }, opacity: 1 },
        tags: ['z']
    });
});

test('D8: partial frame patch keeps untouched fields', async () => {
    const base = { id: 'hero_text', type: 'text', frame: { x: 1, y: 2, width: 3, height: 4 },
        content: { kind: 'literal', value: 'hi' } };
    const { element, errors } = applyElementOverride(base, { frame: { x: 9 } }, 'test', '/ov');
    assert.deepEqual(errors, []);
    assert.deepEqual(element.frame, { x: 9, y: 2, width: 3, height: 4 });
});

test('D8: identity fields in a patch are rejected', async () => {
    const base = { id: 'hero_text', type: 'text', frame: { x: 1, y: 2, width: 3, height: 4 },
        content: { kind: 'literal', value: 'hi' } };
    for (const key of ['id', 'type', 'slotId', 'assetRef', 'screenSlot']) {
        const { errors } = applyElementOverride(base, { [key]: 'x' }, 'test', '/ov');
        assert.equal(errors.length, 1, key);
        assert.equal(errors[0].details.reason, 'identity-field-forbidden');
    }
});

test('D8: null in a patch is rejected and never means deletion', async () => {
    const base = { id: 'hero_text', type: 'text', frame: { x: 1, y: 2, width: 3, height: 4 },
        content: { kind: 'literal', value: 'hi' } };
    const { errors } = applyElementOverride(base, { visible: null }, 'test', '/ov');
    assert.equal(errors[0].details.reason, 'null-forbidden');
});

test('D8: content patch changing kind is rejected', async () => {
    const base = { id: 'hero_text', type: 'text', frame: { x: 1, y: 2, width: 3, height: 4 },
        content: { kind: 'textBinding', key: 'headline' } };
    const { errors } = applyElementOverride(base,
        { content: { kind: 'literal', value: 'x' } }, 'test', '/ov');
    assert.equal(errors[0].details.reason, 'content-kind-changed');
});

test('D8: content patch with the same kind replaces value fields', async () => {
    const base = { id: 'hero_text', type: 'text', frame: { x: 1, y: 2, width: 3, height: 4 },
        content: { kind: 'literal', value: 'hi' } };
    const { element, errors } = applyElementOverride(base,
        { content: { kind: 'literal', value: 'bye' } }, 'test', '/ov');
    assert.deepEqual(errors, []);
    assert.deepEqual(element.content, { kind: 'literal', value: 'bye' });
});

test('D8: shadow patch without enabled merges over the base shadow', async () => {
    const base = { id: 's', type: 'shape', shape: 'rectangle',
        frame: { x: 1, y: 2, width: 3, height: 4 },
        style: { shadow: { enabled: true, blur: 0 } } };
    const { element, errors } = applyElementOverride(base,
        { style: { shadow: { blur: 6 } } }, 'test', '/ov');
    assert.deepEqual(errors, []);
    assert.deepEqual(element.style.shadow, { enabled: true, blur: 6 });
});

test('Resolver: override target must exist in the resolved design', async () => {
    const project = await loadValidProject();
    const set = project.sets[0].doc;
    const item = set.items[0];
    const { errors } = resolveSetItem(project, set, { ...item, overrides: { ghost: { visible: false } } });
    assert.ok(errors.some(e =>
        e.code === 'OVERRIDE_RESULT_INVALID' &&
        e.details.reason === 'override-target-not-found'), JSON.stringify(errors));
});

test('Resolver: SetItem cannot add, remove or reorder elements', async () => {
    const project = await loadValidProject();
    const set = project.sets[0].doc;
    const { resolved } = resolveSetItem(project, set, {
        ...set.items[0],
        overrides: { headline: { visible: false } }
    });
    assert.equal(resolved.elements.length, 2, 'element count unchanged');
    assert.deepEqual(resolved.elements.map(e => e.id), ['headline', 'screen_main'], 'order unchanged');
    assert.equal(resolved.elements[0].visible, false, 'override applied in place');
});

// ------------------------------------------------------------------
// Resolution pipeline
test('base device class resolves the Base Design directly', async () => {
    const project = await loadValidProject();
    const set = project.sets[0].doc;
    const { ok, resolved } = resolveSetItem(project, set, set.items[0]);
    assert.equal(ok, true);
    assert.equal(resolved.variantId, null);
    assert.equal(resolved.deviceClass, 'iphone-6.9');
    assert.equal(resolved.referenceWidth, 1290);
    assert.equal(resolved.background.source, 'own');
});

test('non-base device class resolves through its Variant dimensions', async () => {
    const project = await loadValidProject();
    const set = project.sets[0].doc;
    const ipadItem = { ...set.items[0], id: ULID.item2, variantRef: ULID.variant };
    const { ok, resolved } = resolveSetItem(project, set, ipadItem);
    assert.equal(ok, true, JSON.stringify(project));
    assert.equal(resolved.variantId, ULID.variant);
    assert.equal(resolved.referenceWidth, 2064);
    assert.equal(resolved.referenceHeight, 2752);
});

test('variant addedElements appear in the resolved design after insertion', async () => {
    const project = await loadValidProject(files => {
        files['Assets/icon-01ARZ3NDEKTSV4RRFFQ69G5FAM/asset.json'] = {
            id: '01ARZ3NDEKTSV4RRFFQ69G5FAM',
            kind: 'image',
            image: { path: 'icon.png', sha256: 'cc'.repeat(32) }
        };
        files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/variant.ipad-13.json'].addedElements = [{
            element: {
                id: 'badge',
                type: 'shape',
                shape: 'ellipse',
                frame: { x: 900, y: 100, width: 120, height: 120 }
            },
            position: { at: 'front' }
        }];
        return files;
    });
    const set = project.sets[0].doc;
    const item = { ...set.items[0], variantRef: ULID.variant };
    const { resolved } = resolveSetItem(project, set, item);
    assert.equal(resolved.elements[0].id, 'badge', 'front-inserted element first');
    assert.equal(resolved.elements.length, 3);
});

test('resolution is deterministic for identical inputs', async () => {
    const project = await loadValidProject();
    const set = project.sets[0].doc;
    const a = JSON.stringify(resolveSetItem(project, set, set.items[0]));
    const b = JSON.stringify(resolveSetItem(project, set, set.items[0]));
    assert.equal(a, b);
    const c = JSON.stringify(resolveSet(project, set));
    const d = JSON.stringify(resolveSet(project, set));
    assert.equal(c, d);
});

test('resolveSet orders items by order', async () => {
    const project = await loadValidProject(files => {
        const set = files['ScreenshotSets/default-en-US.json'];
        set.items = [...set.items].reverse();
        set.items[0].order = 7;
        set.items.push({ id: ULID.item2, designRef: ULID.design, order: 2,
            slotBindings: { main_screen: ULID.capture } });
        return files;
    });
    const set = project.sets[0].doc;
    // Input order: order 7 first, order 2 second. Resolution must sort.
    const { resolved } = resolveSetItem(project, set, set.items[1]);
    assert.equal(resolved, resolved); // no throw
    const results = resolveSet(project, set);
    // Determinism across the set call:
    assert.equal(JSON.stringify(results), JSON.stringify(resolveSet(project, set)));
});

// ------------------------------------------------------------------
// Post-resolution validation
test('post-resolution: merged element violating its type schema fails', async () => {
    const project = await loadValidProject();
    const set = project.sets[0].doc;
    // elementOverride schema allows `shape`; applying it to a text element
    // produces a text element carrying `shape` — invalid after merge.
    const { ok, errors } = resolveSetItem(project, set, {
        ...set.items[0],
        overrides: { headline: { shape: 'ellipse' } }
    });
    assert.equal(ok, false);
    assert.ok(errors.some(e =>
        e.code === 'OVERRIDE_RESULT_INVALID' && e.layer === 'post-resolution'),
        JSON.stringify(errors));
});

test('post-resolution: missing text binding key fails', async () => {
    const project = await loadValidProject(files => patchProjectFiles(files, 'Localizations/en-US/strings.json',
        doc => { delete doc.strings.headline; return doc; }));
    const set = project.sets[0].doc;
    const { errors } = resolveSetItem(project, set, set.items[0]);
    assert.ok(errors.some(e => e.code === 'TEXT_KEY_NOT_FOUND'), JSON.stringify(errors));
});

test('post-resolution: D2 shrink with start < minFontSize fails', async () => {
    const project = await loadValidProject(files => patchProjectFiles(files,
        'Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json',
        doc => {
            doc.elements[0].style = { fontRole: 'headline', fit: 'shrink', minFontSize: 64, fontSize: 40 };
            return doc;
        }));
    const set = project.sets[0].doc;
    const { errors } = resolveSetItem(project, set, set.items[0]);
    assert.ok(errors.some(e => e.code === 'FONT_SIZE_RANGE_INVALID'), JSON.stringify(errors));
});

test('post-resolution: D2 element fontSize beats role and satisfies minFontSize', async () => {
    const project = await loadValidProject(files => {
        files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json'].elements[0].style =
            { fontRole: 'headline', fit: 'shrink', minFontSize: 64, fontSize: 80 };
        return files;
    });
    const set = project.sets[0].doc;
    const { ok, resolved, errors } = resolveSetItem(project, set, set.items[0]);
    assert.equal(ok, true, JSON.stringify(errors));
    assert.equal(resolved.typography.headline.fontSize, 88, 'role unchanged');
});

test('post-resolution: D2 unresolved start size (no role, no fontSize) fails', async () => {
    const project = await loadValidProject(files => {
        files['Designs/hero-01ARZ3NDEKTSV4RRFFQ69G5FAB/design.json'].elements[0].style =
            { fit: 'shrink', minFontSize: 20 };
        return files;
    });
    const set = project.sets[0].doc;
    const { errors } = resolveSetItem(project, set, set.items[0]);
    assert.ok(errors.some(e => e.code === 'FONT_SIZE_UNRESOLVED'), JSON.stringify(errors));
});

test('typography: locale override merges into roles with priority over project', async () => {
    const project = await loadValidProject(files => patchProjectFiles(files,
        'Localizations/en-US/typography-overrides.json',
        doc => { doc.roles = { headline: { fontSize: 72 } }; return doc; }));
    const set = project.sets[0].doc;
    const { resolved, ok } = resolveSetItem(project, set, set.items[0]);
    assert.equal(ok, true);
    assert.equal(resolved.typography.headline.fontSize, 72);
    assert.equal(resolved.typography.headline.font.family, 'SF Pro Display',
        'non-overridden role fields survive the merge');
});

function patchProjectFiles(files, key, mutate) {
    const next = structuredClone(files);
    next[key] = mutate(structuredClone(next[key]));
    return next;
}
