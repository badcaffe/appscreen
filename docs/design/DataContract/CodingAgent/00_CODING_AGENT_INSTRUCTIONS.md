# Shots Uno — Data Contract v1 Implementation Task

You are the coding agent working in the existing Shots Uno repository.

## Objective

Implement the revised **Shots Uno Data Contract v1** in the repository. Treat `01_Data_Contract_v1_Decision_Baseline.md` in this package as the authoritative decision baseline.

This is an implementation task, not a redesign task. Do not silently reinterpret or weaken the data model.

## Before changing code

1. Inspect the repository structure and identify the current:
   - JSON Schemas
   - TypeScript types
   - contract documentation / README
   - project loader and filesystem abstraction
   - Project Validator
   - Resolver
   - test fixtures and test runners
2. Map each existing file or subsystem to the relevant D1–D15 and S1–S11 decisions.
3. Check the decision baseline for internal contradictions or implementation ambiguities.
4. If a rule is genuinely contradictory, impossible to implement, or underspecified in a way that affects persisted data, stop before changing that rule. Report:
   - the exact decision and clause
   - the conflicting clauses or missing definition
   - a concrete minimal resolution
   - compatibility or migration impact
5. Do not ask for confirmation on decisions already explicitly settled in the baseline. Do not reopen settled product decisions merely because another design is possible.

## Implementation requirements

### A. One source of truth

- Keep JSON Schema, TypeScript types, and contract documentation synchronized.
- Prefer generating derived artifacts from one canonical source where practical.
- Do not hand-maintain duplicated definitions if the repository already has a generation pipeline.
- Preserve the project's JavaScript/TypeScript stack. Do not introduce a Flutter/Dart implementation.
- Do not introduce runtime network dependencies for validation.

### B. Schema

- Rebuild the v1 schemas to match the decision baseline.
- Use discriminated element variants (`oneOf` with a `type` `const`).
- Each element type must define its own required and forbidden fields.
- Reject unknown fields except within explicitly defined `extensions` objects.
- Use `$ref` for shared definitions.
- Implement partial Override schemas; do not require full nested objects for patches.
- Ensure `null` is not accepted as an implicit deletion instruction.
- Use only the project-level `manifest.formatVersion` for the project format version. `$schema` may be included as an editor hint; it is not a version field.
- Configure Ajv strict validation consistently in development, CI, and runtime. Register `ajv-formats` if date-time formats are used, and use standalone precompilation where required by the existing Tauri/CSP architecture.

### C. Semantic validation and Resolver boundaries

Implement each rule in exactly one authoritative layer.

- **Schema validation:** individual document structure, types, enums, formats, required fields, and forbidden fields.
- **Pre-resolution semantic validation:** project-wide ID uniqueness; reference existence and reference type; Set-level references; device registry and device support; required slot bindings; unique SetItem order; background relationships; duplicate slot IDs; declared image geometry checks; Locale and Capture compatibility warnings.
- **Resolver:** apply Variant and SetItem overrides; check override targets; check added-element ID conflicts and insertion anchors; apply the deterministic insertion algorithm; enforce immutable identity/reference fields; produce resolved Design.
- **Post-resolution validation:** validate merged elements against their discriminated element schemas; check resolved asset references, text keys, font roles, and effective font-size constraints.
- **Filesystem integrity validation:** file existence, SHA-256, actual image dimensions, canonical path checks, `realpath`, symlink escape, case-folding collisions, and Unicode normalization collisions.

The Project Validator must call the Resolver for each relevant SetItem. Do not implement a second, divergent merge algorithm in the Project Validator.

The Resolver may rely on successful pre-resolution validation for project reference existence and type. Do not duplicate those checks inside Resolver.

### D. Resolver behavior

- Base Design is the baseline.
- The `baseDeviceClass` uses Base Design directly and must not have a Variant.
- Every other supported device class requires exactly one Variant. No silent fallback.
- Apply partial object overrides recursively.
- Arrays are replaced as whole values.
- Do not use `null` for deletion.
- SetItem cannot add, remove, or reorder elements.
- Variant-added elements are inserted using the exact algorithm in D4 of the decision baseline.
- Insertion anchors may reference Base Design elements only. They may not reference added elements or elements from another Variant.
- Preserve deterministic output for identical input data.

### E. Typography

- Typography Roles own font source/family/weight and base layout metrics.
- v1 supports `source: "system"` only; do not implement bundled fonts in v1.
- Apply precedence in this order, from lower to higher priority:
  1. project Typography Role
  2. Locale Typography Override
  3. element-level style overrides after Variant and SetItem merging
- Resolver must not resolve installed fonts, measure text, or invent default font sizes.
- Build Render Inputs is responsible for resolving actual system font identity and recording environment details.
- Enforce the units, ranges, `overflow: "shrink"`, and `minFontSize` rules in D2.

### F. IDs and paths

- Persisted project objects use ULIDs with the exact pattern in D3.
- Enforce global uniqueness across the project in semantic validation.
- Element IDs and slot IDs use the separate logical-name pattern in D3.
- Capture and Asset image paths are relative to the directory containing their respective JSON document.
- Reject unsafe path segments and verify resolved paths remain inside the project package.

### G. Examples and tests

Create a complete, internally consistent example project with:
- a valid manifest and project ID
- at least one Design using a base device class
- at least one non-base device Variant
- iPhone and iPad coverage
- at least one Screenshot Set using `zh-Hans`
- complete Strings resources for all referenced keys
- Typography and Locale Typography Override examples
- Capture and Asset objects with valid IDs and real SHA-256 values
- SetItem bindings and ordering
- examples covering both `background.source: "own"` and `"set"` where appropriate

Create an `invalid/` fixture set for the approximately 50 known negative cases. Each case must include an `expected.json` describing the expected error code and JSON path. Add cases for every new boundary introduced by D1–D4 and D8, including:
- invalid/missing base device class
- missing or duplicate Variant
- invalid ULID and duplicate project-wide IDs
- invalid font metrics and unresolved font size
- `minFontSize` greater than the effective starting font size
- invalid insertion anchors and deterministic insertion order
- partial Override acceptance
- forbidden Override fields and null values
- invalid post-merge element shape
- invalid background combinations
- duplicate slot IDs and duplicate order values
- path traversal and symlink escape

Tests must distinguish Schema failures, semantic failures, Resolver failures, post-resolution failures, and filesystem-integrity failures.

## Document Package work

The Document Package Spike is independent of this Data Contract implementation. Do not block contract work on it, and do not silently claim that Tauri package behavior has been verified. If the repository includes the Spike, report its results separately.

## Required execution sequence

1. Repository audit and decision-to-code mapping.
2. Report any blocking contradictions or underspecified persisted-data rules.
3. Implement canonical contract definitions and generated artifacts.
4. Rebuild schemas and TypeScript types.
5. Implement/update semantic validation.
6. Implement/update Resolver.
7. Rebuild valid example project.
8. Build invalid fixtures and expected diagnostics.
9. Run Ajv strict validation and all test suites.
10. Update documentation and provide an implementation report.

## Acceptance criteria

Do not mark the task complete unless all applicable criteria are met:

- Ajv strict mode compiles and validates the schemas.
- Valid example project passes the complete project validator, not just per-file Schema validation.
- Every invalid fixture fails at the intended layer with the intended stable error code and JSON path.
- Resolver tests prove deterministic insertion order and partial Override behavior.
- No stale fields or old semantics remain in examples or documentation.
- TypeScript types agree with the Schema.
- Filesystem tests cover path traversal, symlink escape, hash mismatch, missing files, and image dimension mismatch.
- Test results are actual command output, not estimates.
- No unsupported claim is made about pixel-identical rendering across macOS versions.

## Final report

When finished, report:

1. Repository audit summary.
2. Files created, modified, and removed.
3. D1–D15 implementation status.
4. S1–S11 implementation status.
5. Schema/Ajv strict-mode results.
6. Complete valid-project validation results.
7. Invalid-fixture results, including total passed/failed.
8. Resolver test results.
9. Filesystem-integrity test results.
10. Known limitations and unresolved issues.
11. Exact commands used to run the tests.

Do not claim success for any test that was not executed.
  
  
## Source of Truth and Priority

The following documents are provided:

1. Decision Baseline
   - The authoritative source for all finalized design decisions.
   - Takes precedence over any conflicting schema definitions.

2. Existing v1 Schema
   - The current schema implementation draft.
   - Use it as the starting point rather than rebuilding from scratch.
   - Review and update it to fully comply with the Decision Baseline.
   - Do not preserve existing definitions merely for compatibility
     if they conflict with finalized decisions.

3. Delivery Checklist
   - Defines the required deliverables and acceptance criteria.

If the existing schema conflicts with the Decision Baseline,
the Decision Baseline always wins.

Do not silently resolve ambiguities.
Report any unresolved conflicts before making assumptions.