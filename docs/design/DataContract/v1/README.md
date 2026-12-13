# Shots Uno Data Contract v1 — Rebuilt

This package is a fresh rebuild from the agreed D1–D15 and S1–S11 decision baseline. It is not a patch of the earlier `shotsuno-v1-schema-draft.zip`.

## Contents
- `schemas/`: JSON Schema Draft 2020-12 files — the single source of truth (S9). Rebuilt against the decision baseline; see `REVISIONS.md` for the change list, including the maintainer ruling that `screen` is required for `kind: "deviceFrame"` assets.
- `examples/MyApp.shotsuno/`: complete, internally consistent example project (S10) — iPhone/iPad coverage with a real `ipad-13` Variant, `zh-Hans` Set with Strings + Typography Override, both `background.source: "own"` and `"set"` with `setBackground` + `backgroundWindow`, real PNG files with real SHA-256 hashes. Regenerate with `node project-format/scripts/build-example-project.mjs`.
- `fixtures/invalid/`: 47 schema-layer negative instances; each has an `expected.json` sidecar freezing the intended diagnostic (S11).
- `DECISIONS.md`: decisions carried into this rebuild.
- `VALIDATION.md`: required validation layers and known limits.
- `validate-schema.mjs`: Ajv 2020 strict-mode compile harness (`npm run test:contract`).

## Engine implementation
The validation engine (loader, semantic validator, Resolver, post-resolution
checks, filesystem integrity, orchestrator) lives in `project-format/` — see
its README. Engine-layer negative fixtures (semantic/resolver/post-resolution/
filesystem) live in `project-format/test/fixtures/engine-invalid/`, each
declaring its expected diagnostic.

## Validate
Requires Node.js and `ajv`, `ajv-formats`, and `ajv/dist/2020`. Run everything with `npm test` from the repository root.

