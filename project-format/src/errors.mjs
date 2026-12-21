// Stable diagnostic codes for Data Contract v1.
// Baseline §9 fixes the initial set; v1 is unpublished so codes are only
// ever ADDED, never renamed (documented in REVISIONS.md).

export const ERROR_CODES = Object.freeze([
    // Schema layer (Ajv) — schema violations are surfaced with their own
    // Ajv diagnostics; the codes below belong to the engine layers.

    // Loader
    'DOCUMENT_PARSE_FAILED',
    'MANIFEST_MISSING',

    // Pre-resolution semantics
    'DUPLICATE_ID',
    'REFERENCE_NOT_FOUND',
    'REFERENCE_TYPE_MISMATCH',
    'UNKNOWN_DEVICE_CLASS',
    'BASE_DEVICE_CLASS_INVALID',
    'MISSING_VARIANT',
    'DUPLICATE_VARIANT',
    'ELEMENT_ID_DUPLICATE',
    'DUPLICATE_SLOT_ID',
    'UNKNOWN_SLOT_BINDING',
    'REQUIRED_SLOT_UNBOUND',
    'DUPLICATE_ORDER',
    'BACKGROUND_SOURCE_MISMATCH',
    'BACKGROUND_WINDOW_INVALID',
    'TYPOGRAPHY_LOCALE_MISMATCH',
    'TYPOGRAPHY_OVERRIDE_DUPLICATE',
    'UNKNOWN_FONT_ROLE',
    'LOCALE_CASE_CONFLICT',
    'STRINGS_LOCALE_DIR_MISMATCH',

    // Resolver
    'ELEMENT_INSERT_TARGET_NOT_FOUND',
    'OVERRIDE_RESULT_INVALID',
    'FONT_SIZE_UNRESOLVED',
    'FONT_SIZE_RANGE_INVALID',

    // Filesystem integrity
    'FILE_MISSING',
    'FILE_HASH_MISMATCH',
    'FILE_DIMENSION_MISMATCH',
    'PATH_ESCAPES_PROJECT',
    'PATH_CASE_COLLISION',
    'PATH_NORMALIZATION_COLLISION',
    'ASSET_SCREEN_OUT_OF_BOUNDS',
    'GALLERY_SOURCE_ID_DUPLICATE',
    'GALLERY_LABEL_SOURCE_MISMATCH',
    'GALLERY_LABEL_PATH_INVALID',
    'GALLERY_LABEL_PATH_DUPLICATE'
]);

export const WARNING_CODES = Object.freeze([
    'STRINGS_LOCALE_MISMATCH',
    'CAPTURE_LOCALE_MISMATCH',
    'CAPTURE_ASPECT_MISMATCH',
    'CAPTURE_DEVICE_MISMATCH',
    'SET_BACKGROUND_UNUSED',
    'UNKNOWN_FILE',
    'GALLERY_LABEL_SOURCE_MISSING'
]);

/**
 * Build a diagnostic. `layer` is one of: 'schema' | 'semantic' | 'resolver'
 * | 'post-resolution' | 'filesystem'.
 */
export function diagnostic(kind, code, layer, message, { file, path, details } = {}) {
    return { severity: kind, code, layer, message, file: file ?? null, path: path ?? null, details: details ?? null };
}

export const error = (code, layer, message, loc) => diagnostic('error', code, layer, message, loc);
export const warning = (code, layer, message, loc) => diagnostic('warning', code, layer, message, loc);

/** Compose a stable location: project-relative file + JSON Pointer. */
export const loc = (file, path = null, details = null) => ({ file, path, details });
