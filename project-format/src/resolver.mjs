// Resolver (baseline §9 layer 3) + post-resolution validation (layer 4).
//
// Layer 3 (Resolver): Base Design -> device Variant -> SetItem.
//   - Partial overrides merged recursively; arrays replaced whole; no null.
//   - Immutable identity/reference fields cannot be overridden.
//   - D4 deterministic insertion of Variant addedElements.
//   - The Resolver relies on pre-resolution semantic validation for
//     project-wide reference existence/type and device/variant coverage
//     and does NOT duplicate those checks.
//
// Layer 4 (post-resolution): merged elements are revalidated against
//   their discriminated element schemas; text binding keys, font roles
//   and effective font-size constraints (D2) are checked.
//
// All functions are pure: same inputs produce identical outputs (no clock,
// no randomness, no mutation of inputs).

import { error } from './errors.mjs';
import { getAjv } from './ajv.mjs';

const FORBIDDEN_OVERRIDE_KEYS = Object.freeze([
    'id', 'type', 'slotId', 'assetRef', 'screenSlot'
]);

const canonicalLocale = (l) => l.toLowerCase();
const isPlainObject = (v) =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * D8 merge: recursive for plain objects; whole replacement for arrays and
 * scalars. `null` is never treated as deletion (schema already rejects it;
 * the resolver reports it defensively).
 */
export function deepMerge(base, patch) {
    if (patch === undefined) return base;
    if (!isPlainObject(base) || !isPlainObject(patch)) return structuredClone(patch);
    const out = { ...base };
    for (const [key, value] of Object.entries(patch)) {
        out[key] = deepMerge(base[key], value);
    }
    return out;
}

function collectNullPaths(value, prefix = '', out = []) {
    if (value === null) out.push(prefix || '/');
    else if (isPlainObject(value)) {
        for (const [k, v] of Object.entries(value)) {
            collectNullPaths(v, `${prefix}/${k}`, out);
        }
    }
    return out;
}

/**
 * Apply one Partial Override to an element. Returns a list of diagnostics
 * (empty when the patch is legal). The element itself is not mutated.
 */
export function applyElementOverride(element, patch, file, pointerPrefix) {
    const errs = [];

    for (const key of FORBIDDEN_OVERRIDE_KEYS) {
        if (key in patch) {
            errs.push(error('OVERRIDE_RESULT_INVALID', 'resolver',
                `override must not set immutable field "${key}" (D8)`,
                { file, path: `${pointerPrefix}/${key}`, details: { reason: 'identity-field-forbidden', field: key } }));
        }
    }
    const nullPaths = collectNullPaths(patch);
    for (const p of nullPaths) {
        errs.push(error('OVERRIDE_RESULT_INVALID', 'resolver',
            `override must not contain null (D8)`,
            { file, path: `${pointerPrefix}${p}`, details: { reason: 'null-forbidden', path: p } }));
    }
    if (patch.content && element.content &&
        patch.content.kind !== undefined &&
        patch.content.kind !== element.content.kind) {
        errs.push(error('OVERRIDE_RESULT_INVALID', 'resolver',
            `content patch must not change kind "${element.content.kind}" -> "${patch.content.kind}" (D8)`,
            { file, path: `${pointerPrefix}/content/kind`, details: { reason: 'content-kind-changed' } }));
    }

    return { element: deepMerge(element, patch), errors: errs };
}

/**
 * D4 deterministic insertion (baseline §5). Anchors may reference Base
 * Design elements only. Order: front, then per base element
 * [before(el), el, after(el)], then back; same anchor + position keeps
 * declared order.
 */
export function insertAddedElements(baseElements, addedElements, file) {
    const errs = [];
    const baseIds = new Set(baseElements.map(e => e.id));
    const addedIds = new Set();
    const front = [];
    const back = [];
    const afterByAnchor = new Map();
    const beforeByAnchor = new Map();

    for (const { element, position } of addedElements) {
        if (baseIds.has(element.id) || addedIds.has(element.id)) {
            errs.push(error('ELEMENT_ID_DUPLICATE', 'resolver',
                `added element id "${element.id}" conflicts with an existing element id`,
                { file, path: '/addedElements', details: {
                    reason: baseIds.has(element.id)
                        ? 'added-element-conflicts-base'
                        : 'added-elements-conflict',
                    id: element.id
                } }));
            continue;
        }
        addedIds.add(element.id);

        if ('at' in position) {
            (position.at === 'front' ? front : back).push(element);
            continue;
        }
        const anchor = 'after' in position ? position.after : position.before;
        if (!baseIds.has(anchor)) {
            errs.push(error('ELEMENT_INSERT_TARGET_NOT_FOUND', 'resolver',
                `insertion anchor "${anchor}" is not a Base Design element (D4)`,
                { file, path: '/addedElements', details: {
                    anchor,
                    reason: addedIds.has(anchor) ? 'not-base-element' : 'not-found'
                } }));
            continue;
        }
        const map = 'after' in position ? afterByAnchor : beforeByAnchor;
        if (!map.has(anchor)) map.set(anchor, []);
        map.get(anchor).push(element);
    }

    const out = [...front];
    for (const el of baseElements) {
        out.push(...(beforeByAnchor.get(el.id) ?? []));
        out.push(el);
        out.push(...(afterByAnchor.get(el.id) ?? []));
    }
    out.push(...back);
    return { elements: out, errors: errs };
}

/**
 * D2 typography resolution: project roles <- Locale Typography Override
 * (recursive merge per D8). The element-level style priority is inherent
 * in the merged elements (variants and SetItems are merged before this
 * layer's consumers read style.fontSize).
 */
export function resolveTypography(project, set) {
    const roles = structuredClone(project.typography?.roles ?? {});
    const override = project.typographyOverrides.find(
        o => canonicalLocale(o.doc.locale) === canonicalLocale(set.locale));
    if (override) {
        for (const [role, patch] of Object.entries(override.doc.roles ?? {})) {
            if (role in roles) roles[role] = deepMerge(roles[role], patch);
            // Overrides for undeclared roles are rejected pre-resolution
            // (UNKNOWN_FONT_ROLE); here they are ignored defensively.
        }
    }
    return roles;
}

const ELEMENT_VALIDATORS = new Map();

function elementValidator(type) {
    if (!ELEMENT_VALIDATORS.has(type)) {
        const ajv = getAjv();
        const v = ajv.getSchema(`https://schemas.deerworks.com/v1/common.schema.json#/$defs/${type}Element`);
        if (!v) throw new Error(`no element schema for type ${type}`);
        ELEMENT_VALIDATORS.set(type, v);
    }
    return ELEMENT_VALIDATORS.get(type);
}

/**
 * Post-resolution checks (§9 layer 4) on one merged element.
 */
function postResolveElement(el, { typography, stringsDoc, file, pointer }) {
    const errs = [];

    // 1. Revalidate the merged element against its type schema (D8).
    const validate = elementValidator(el.type);
    if (!validate(el)) {
        errs.push(error('OVERRIDE_RESULT_INVALID', 'post-resolution',
            `merged element does not satisfy the ${el.type} element schema`,
            { file, path: pointer, details: { reason: 'schema', ajvErrors: validate.errors?.slice(0, 5) } }));
    }

    // 2. Text binding keys must exist in the Set's Strings resource (D7).
    if (el.type === 'text' && el.content?.kind === 'textBinding') {
        if (!stringsDoc || !(el.content.key in stringsDoc.strings)) {
            errs.push(error('TEXT_KEY_NOT_FOUND', 'post-resolution',
                `text binding key "${el.content.key}" is missing from the Strings resource`,
                { file, path: `${pointer}/content/key`, details: { key: el.content.key } }));
        }
    }

    // 3. Font roles must resolve after the Locale Override merge (D2).
    const role = el.style?.fontRole;
    if (role !== undefined && !(role in typography)) {
        errs.push(error('UNKNOWN_FONT_ROLE', 'post-resolution',
            `element fontRole "${role}" does not resolve against project + locale typography`,
            { file, path: `${pointer}/style/fontRole`, details: { role } }));
    }

    // 4. Effective font-size constraints (D2). minFontSize presence with
    //    shrink is enforced by the schema revalidation above.
    if (el.type === 'text' && el.style?.fit === 'shrink' && el.style?.minFontSize !== undefined) {
        let start = el.style.fontSize;
        if (start === undefined && role !== undefined) {
            start = typography[role]?.fontSize;
        }
        if (start === undefined) {
            errs.push(error('FONT_SIZE_UNRESOLVED', 'post-resolution',
                `cannot determine the starting font size for shrink (no element fontSize and no resolvable role fontSize)`,
                { file, path: `${pointer}/style`, details: { fontRole: role ?? null } }));
        } else if (start < el.style.minFontSize) {
            errs.push(error('FONT_SIZE_RANGE_INVALID', 'post-resolution',
                `starting font size ${start} is smaller than minFontSize ${el.style.minFontSize} (D2)`,
                { file, path: `${pointer}/style/minFontSize`,
                    details: { startFontSize: start, minFontSize: el.style.minFontSize } }));
        }
    }

    return errs;
}

/**
 * Resolve one SetItem: Base Design -> Variant -> SetItem overrides.
 * `project` is a loaded project (post-semantic); `set`/`item` are raw docs.
 */
export function resolveSetItem(project, set, item) {
    const errors = [];
    const file = `ScreenshotSets (item ${item.id})`;

    const designEntry = project.designs.find(d => d.doc.id === item.designRef);
    // Pre-resolution validation guarantees existence; fail hard if violated.
    if (!designEntry) throw new Error(`resolver precondition violated: design ${item.designRef} not found`);
    const design = designEntry.doc;

    let variant = null;
    if (item.variantRef !== undefined) {
        variant = project.variants.find(v => v.doc.id === item.variantRef)?.doc ?? null;
        if (!variant) throw new Error(`resolver precondition violated: variant ${item.variantRef} not found`);
    } else if (design.baseDeviceClass !== set.deviceClass) {
        throw new Error('resolver precondition violated: silent fallback to Base Design');
    }

    // 1. Elements: base -> variant (D4 insertion + variant overrides).
    //    Work on a deep clone — the resolver never mutates source documents.
    let elements;
    if (variant) {
        const inserted = insertAddedElements(
            structuredClone(design.elements), variant.addedElements ?? [], file);
        elements = inserted.elements;
        errors.push(...inserted.errors);
        for (const [elementId, patch] of Object.entries(variant.overrides ?? {})) {
            const target = elements.find(e => e.id === elementId);
            if (!target) {
                errors.push(error('OVERRIDE_RESULT_INVALID', 'resolver',
                    `Variant override target "${elementId}" does not exist in the resolved design`,
                    { file, path: `/overrides/${elementId}`, details: { reason: 'override-target-not-found' } }));
                continue;
            }
            const applied = applyElementOverride(target, patch, file, `/overrides/${elementId}`);
            errors.push(...applied.errors);
            Object.assign(target, applied.element);
        }
    } else {
        elements = structuredClone(design.elements);
    }

    // 2. SetItem overrides (same machinery; targets exist in resolved design).
    for (const [elementId, patch] of Object.entries(item.overrides ?? {})) {
        const target = elements.find(e => e.id === elementId);
        if (!target) {
            errors.push(error('OVERRIDE_RESULT_INVALID', 'resolver',
                `SetItem override target "${elementId}" does not exist in the resolved design`,
                { file, path: `/overrides/${elementId}`, details: { reason: 'override-target-not-found' } }));
            continue;
        }
        const applied = applyElementOverride(target, patch, file, `/overrides/${elementId}`);
        errors.push(...applied.errors);
        Object.assign(target, applied.element);
    }

    // 3. Typography: roles <- locale override (element style already merged).
    const typography = resolveTypography(project, set);
    const stringsEntry = project.strings.find(s => s.doc.id === set.stringsRef);
    const stringsDoc = stringsEntry ? stringsEntry.doc : null;

    // 4. Post-resolution validation of every merged element.
    elements.forEach((el, i) => {
        errors.push(...postResolveElement(el, {
            typography,
            stringsDoc,
            file,
            pointer: `/elements/${i}`
        }));
    });

    const dims = variant
        ? { referenceWidth: variant.referenceWidth, referenceHeight: variant.referenceHeight }
        : { referenceWidth: design.referenceWidth, referenceHeight: design.referenceHeight };

    return {
        ok: errors.length === 0,
        errors,
        resolved: {
            designId: design.id,
            designName: design.name,
            variantId: variant ? variant.id : null,
            deviceClass: set.deviceClass,
            ...dims,
            background: structuredClone(design.background),
            elements,
            slotBindings: structuredClone(item.slotBindings ?? {}),
            backgroundWindow: item.backgroundWindow ? structuredClone(item.backgroundWindow) : null,
            typography,
            strings: stringsDoc ? structuredClone(stringsDoc.strings) : {}
        }
    };
}

/** Resolve every SetItem of a Set in order (D14). */
export function resolveSet(project, set) {
    const items = [...set.items].sort((a, b) => a.order - b.order);
    return items.map(item => resolveSetItem(project, set, item));
}
