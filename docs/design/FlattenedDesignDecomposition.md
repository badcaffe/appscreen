# Flattened Design Decomposition — implementation notes

Status: first usable slice (automatic screen extraction with manual fallback). This records the decisions
that were confirmed before implementation and the choices made where the
original design left room for interpretation.

## Confirmed boundaries

- macOS only. Apple Vision is called through a native Tauri command.
- The result must become ordinary, editable editor state, not a preview-only
  layer or a separate data model.
- OCR observations, candidate regions, confidence and manual review state are
  memory-only. Nothing is written until the user chooses **Create editable
  design**.
- Gallery original matching is not part of this feature.

## Chosen conventions

- **Design canvas:** the current device group's canvas dimensions. A source
  poster is contained (uniform scale, centred, never cropped) in that canvas.
  The resulting position/size relation is what the editable design keeps.
- **Text language:** the editor's current content language. OCR recognition
  languages are only a recognition hint and never change the Set or Strings
  locale. Text elements are bound to the current language's Strings through
  the existing save path.
- **Rectification:** a four-corner Capture is homography-corrected for its
  *pixels*. Its editable placement is the axis-aligned bounding area (with the
  rectified image contained inside); tilted placement is deliberately not
  promised in this slice.
- **Background:** simple solid / two-stop linear gradient fitted from pixels
  outside the reviewed captures and text. Failure falls back to a solid
  colour. No inpainting, texture synthesis or original-frame extraction.
- **State shape:** no new v1 core fields. The final design is an ordinary
  screenshot with frameless Capture placements and text elements. The app's
  existing `extensions.deerworks` data carries placement settings; the
  contract-facing Design emits one Capture element per slot and SetItem
  `slotBindings` for all of them. `textAlign` and `lineHeight` are app text
  element fields, rendered by the editor and preserved by extension state.

## Dependency boundaries

- `decomposition-core.js` is DOM-free (geometry, OCR grouping, homography,
  background fitting, text-colour sampling) and is covered by `node:test`.
- `decomposition.js` owns the transient workspace and appends ordinary
  screenshot state in one hand-off function.
- `src-tauri/src/vision_ocr.m` exposes one narrow C ABI: image bytes +
  language identifiers in, line observations out. No UI/file/project logic is
  native.
- `contract-mapping.js` serializes frameless multi-Capture designs into one
  Capture element + slot binding per placement, and restores them on open.

## Included in this slice

- Import a flattened image; zoom/fit the canvas; drag rectangular or
  four-corner screens; move/resize captures; set a rounded mask; add and
  remove any number of captures.
- The source work area extends 25% of the source dimensions past every edge.
  Capture handles can be dragged into that area while remaining reachable.
  Missing source pixels inside a capture are filled neutral gray `#808080`
  in rect/quad captures and their thumbnails. The editing backdrop is an
  infinite low-contrast engineering grid (32px minor / 160px major lines,
  `#F5F6F8` base, subtle white centre glow), with no dot grid. The work-area
  boundary is invisible.
- The left canvas follows the Screenshots workspace gesture conventions:
  Ctrl/⌘+wheel zooms around the pointer, plain wheel pans, and dragging blank
  canvas — including backdrop outside the image — pans. Its bottom-left zoom
  pill is the Screenshots −/percentage/+ /fit control, with the same 25–200%
  preset menu. Zoom is fit-relative (100% = fit). The dialog is 1200×860 (or
  the available viewport). The old image-info strip above the footer is gone,
  and a successful auto-extraction reports only `Extracted.`. The footer is
  slightly taller with extra button margin, and panning shows a grabbing hand
  cursor during the gesture.
- Closing or cancelling the Decomposer discards the in-memory captures and
  text immediately; there is no discard confirmation dialog.
- The Mockups inspector exposes **Decompose** only for a frameless Full Screen
  mockup. Clicking it renders the current design canvas (without editor
  overlays) at its canonical resolution and preloads that PNG as the
  Decomposition source, then runs the normal screen/OCR analysis.
- Tauri debug builds additionally show a **Load File…** action at the top
  right of the Decomposer to replace the current source image through the
  normal import/recognition flow. The action is gated by `is_dev_build` and
  stays hidden in Release builds and the plain-browser preview.
- Import automatically runs Apple Vision rectangle detection on the whole
  image. Vision's raw candidates are filtered through the existing DeerWorks
  device ratios, device-frame containers are replaced by their inner screen,
  cards/icons inside a screen are rejected, and near-duplicate boxes collapse.
  The extracted screens are shown as thumbnails before the user is asked to do
  anything. Manual marking remains available for correction/fallback.
- Screening thresholds deliberately discard small matches: Vision's
  `minimumSize` is 0.12 and candidates below 12% of the image area are ignored
  (five 6–9% photo cards inside a phone screen are not Captures).
  When the poster's own aspect ratio is a known device ratio, candidates that
  match it are preferred over inner panels that resemble a different device
  class; separate screens of another ratio elsewhere remain eligible.
- Candidate geometry is validated as a possibly tilted rectangle: whole-screen
  rotation up to 30° is accepted when the top edge is perpendicular to both
  sides and the sides are parallel (within 8°). This accepts the blood-pressure
  poster's ~3° rotation while rejecting the arbitrary trapezoid/off-image
  candidate from b.png. A bottom edge hidden behind a sticker/label is allowed;
  the colour-profile pass recovers its real boundary. Near-duplicate scoring
  uses the same bounding-box area for both overlap and union.
- A tightly cropped source may let the screen occupy up to 92% of the image.
  After selection, nearly axis-aligned candidates get a short colour-profile
  edge snap: a thin gray screen outline is trimmed inward, and a Vision box
  slightly inside the content is expanded outward to the same boundary. The
  snap only accepts a sharp contrast jump when walking outward, so a card
  outline or divider a short way inside the screen no longer replaces the
  real screen edge. For
  alignment, the candidate is rectified. Its corner radius is measured from
  the actual rounded boundary (walking the same quadratic corner curve that
  the renderer uses). Rotated candidates stay quads and are trimmed along their
  own top/left axes: when a phone frame has an outer bezel and an inner screen
  edge, the inner screen edge is selected. Their corner radius uses the
  device-class estimate until the user adjusts it.
  When a rectangular Capture is manually resized (for example the top edge is
  raised after detection), the corner radius is measured again against the
  new bounds so the rounded crop mask still matches the visible screen corner.
  A radius set with the slider is treated as a manual override and is kept
  across later resizes.
  A screen clipped by one image edge (its visible box no longer matches a
  device aspect) is extended using the whole image's aspect ratio, and pixels
  outside the source image are filled neutral gray in the extracted Capture.
- Apple Vision OCR on the unmodified source using all project languages,
  mapped onto Vision's supported BCP-47 recognition tags (for example
  en-GB → en-US, pt-PT → pt-BR). The OCR-language picker is gone; OCR always
  checks every mapped project language. Optional fallback to the Latin-only
  fast recogniser when the accurate engine's setup fails and all requested
  languages are supported by it.
- Vision's automatic language detection stays on: turning it off also loses
  real Traditional Chinese text. Status-bar icons that OCR turns into short
  kana-containing tokens (for example `三分ー` / `三の`) are discarded when the
  project languages do not include Japanese. A second geometry check drops
  short single-candidate CJK tokens whose OCR box is wider than 1.2× its
  glyph-height budget (for example the charging icons read as `三分④`);
  normal CJK text from the sample set stays below 1.05×.
- After a successful screen extraction, OCR runs automatically on the whole
  image. Detected lines are auto-assigned to four visible sections: Main Title
  (height ≥ 80% of the largest outside line), Subheadline (≥ 45%), Supporting
  Text (boundary-crossing blocks merge into this section), and Inside-Device
  Text. Main Title and Subheadline stay visible even when empty; Supporting
  appears only when found. The first three sections are fixed-open. The
  separate read-only Inside-Device Text section is collapsed by default and each
  row has a copy-text icon button. Copying briefly shows `Copied` to the left
  of that icon for one second.
- The role sections replace the old separate OCR-lines and Editable-text-blocks
  lists: each outside role directly hosts its editable block(s) with the
  inline text, font/size/colour. Supporting Text keeps split and remove
  controls. Main Title and Subheadline are single merged blocks: every
  detected group of that role becomes one field with newlines between its
  lines, the right-side count badge becomes an × clear button, and there is
  no separate Split/Remove footer for them. Boundary lines are editable
  together with Supporting Text. The eight small OCR-review buttons,
  summaries, hints and target-locale strip were removed. An editing block's
  style controls sit below its textarea in a separate gray-bordered wrapper,
  not around the textarea itself. The active textarea has a transparent
  background rather than a gray fill.
- On Create Editable Design, Main Title and Subheadline become the
  screenshot-level `headline` / `subheadline` fields in the right-hand Text
  tab (with their detected font, size, weight, colour and vertical layout).
  They are not created as Elements text blocks. Supporting Text and Boundary Text
  remain Elements. The new screenshot is appended and selected automatically;
  the left screenshot-list row is titled by the current-language headline
  (falling back to its screenshot name only when the headline is empty).
- Initial font size is height-estimated, then capped against the Canvas-
  measured width of each OCR line. CJK headings without spaces cannot wrap,
  so this prevents a wide title such as 数步开外，依然清晰 from overflowing its
  original box; shorter-fragment subtitles that already fit are unchanged.
- Automatic grouping compares each line to the line directly above it: the
  line height must be within 20% and (when the colour sampler can estimate it)
  ink coverage within 35%. A large/bold headline and a smaller supporting line
  therefore remain separate blocks unless the user explicitly merges them.
- Design assembly, normal editor selection, save/reload, and contract package
  serialization/validation.

## Output location

- During review the found screens are only in memory, in the Capture list of
  the workspace (right-hand **Captures** tab, shown as thumbnails).
- Clicking **Create editable design** materializes the full-resolution Capture
  PNGs and adds them to the project's Capture pool and to the screenshot's
  frameless placements. In a saved `.deer` package they live at
  `Captures/<capture-dir>/img/screen.png` next to `capture.json`.
- The same project Captures are exposed in **Gallery → Images** as virtual
  `Project Captures` images, grouped by resolution like any other Gallery
  capture. They need no external Source folder; their thumbnails read the
  pool's image data directly, while labels, hashing, the Gallery picker and
  drag-to-screenshot all use the in-memory Capture.
- A frameless placement's `fullscreen` flag is stored with the IndexedDB
  placement record and in the `.deer` extension's `framelessPlacements`
  entries, so Full Screen survives closing and reopening the project.

## Deliberately not in this slice

- Automatic detection scoring/calibration on a broad real-world corpus and
  unsupported-perspective prompts.
- Geometric fitting to the screen's curved corner contour during detection
  (corner radius is only estimated after a rectangular candidate is chosen).
- Completing a screen clipped by two adjacent image edges at once (the two
  missing dimensions are under-determined without a known device size).
- Device outer-contour detection and occlusion-mask export.
- Gallery original insertion or quality warnings tied to a Gallery asset.
- Perspective placement, rotated text bounding boxes, multi-language OCR
  crossing, or automatic translation.
- Complex background recovery, text/shape effects not represented by the
  editor.

## Verification

- `node --test project-format/test/*.test.mjs test/*.test.mjs` (223 tests at
  time of writing), including a frameless multi-Capture serialize → validate →
  deserialize round trip.
- Browser-driven flow against the real editor: import, auto-detect two screens
  and show their thumbnails, automatically sweep the whole image with Vision,
  hide inside-capture lines, then create the design, render it, reload from
  IndexedDB, and validate the generated v1 package in-page. Manual rectangle,
  four-corner, resize/move, merge/split/manual-text paths are also exercised.
- A clipped-at-the-boundary poster was exercised separately: the visible part
  is recognized, extended to the image aspect ratio, gray-padded, added as a
  Capture, and validated in the generated package.
- Native smoke check of the Vision bridge for English and Simplified Chinese.
