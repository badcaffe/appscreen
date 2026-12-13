# Decision baseline carried into v1

- One `.shotsuno` project represents one App.
- `manifest.formatVersion` is the sole project-format version; v1 is `1`.
- Persistent object IDs are global ULIDs; element and slot IDs are logical IDs.
- Design declares `baseDeviceClass`, `supportedDeviceClasses`, reference canvas dimensions, and `background.source`.
- Non-base supported device classes require an explicit Variant; no silent Base Design fallback.
- Typography roles support system fonts only in v1. Locale overrides are separate files and include their locale.
- Resolver is pure data merge; it does not measure text, resolve font files, or render pixels.
- Variant-added elements are text/image/shape only; no group, capture, or deviceFrame additions.
- Variant and SetItem overrides are partial, recursive object merges; arrays replace; null and identity fields are forbidden.
- Element array order is Z-order. No independent z-index.
- Set explicitly references a complete strings resource; no implicit locale/string fallback. Locale mismatch is a warning.
- `background.source=own` and `background.source=set` have mutually exclusive Set/SetItem requirements.
- Capture/Asset image paths are relative to their own JSON directory and are path-traversal restricted.
- Unknown files warn; unknown schema fields reject; future extensions use `extensions`.
- v1 omits app metadata.json/app.json and group elements.
- Release snapshots/Submitted/RenderInputs are outside this first schema-and-resolver phase.
