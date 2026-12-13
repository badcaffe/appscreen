# Validation contract

1. **Schema validation** — Draft 2020-12 structural checks with Ajv strict mode and `ajv-formats`.
2. **Pre-resolution semantic validation** — global ULID uniqueness; device registry membership; `baseDeviceClass` membership; explicit Variant requirement for each non-base device class; duplicate slot IDs; duplicate SetItem order; reference existence/type; locale canonicalization and directory agreement; Variant insertion anchors; background source coupling; asset-kind compatibility.
3. **Resolver** — Base Design → device Variant → SetItem; recursively merge objects, replace arrays; never mutate source documents.
4. **Post-resolution validation** — revalidate element union and style; validate text binding keys; enforce typography role resolution and shrink/minFontSize rules.
5. **Filesystem integrity** — resolve safe relative paths; check file existence, actual SHA-256, image dimensions; validate deviceFrame screen bounds and transparency; check referenced objects.

## Required stable error codes
`ELEMENT_INSERT_TARGET_NOT_FOUND`, `DUPLICATE_SLOT_ID`, `DUPLICATE_ORDER`, `BASE_DEVICE_CLASS_INVALID`, `UNKNOWN_DEVICE_CLASS`, `BACKGROUND_SOURCE_MISMATCH`, `OVERRIDE_RESULT_INVALID`, `FONT_SIZE_UNRESOLVED`, `FONT_SIZE_RANGE_INVALID`, `REFERENCE_TYPE_MISMATCH`, `TYPOGRAPHY_LOCALE_MISMATCH`.

## Warnings
`STRINGS_LOCALE_MISMATCH`, `CAPTURE_LOCALE_MISMATCH`, `CAPTURE_ASPECT_MISMATCH`, `CAPTURE_DEVICE_MISMATCH`.

## Known limitations in this package
The JSON Schemas encode structural constraints, but do not by themselves enforce all D1–D15/S1–S11 cross-document semantics. In particular, JSON Schema cannot prove global uniqueness across files, check a device registry, validate file bytes/hashes, or implement resolver insertion semantics. The Core Engine must implement those rules. The sample binary assets are placeholders.
