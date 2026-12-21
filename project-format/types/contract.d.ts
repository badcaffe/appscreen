// Data Contract v1 — TypeScript contract types.
// Hand-maintained to mirror docs/design/DataContract/v1/schemas (S9).
// The repository has no TS compiler or generation pipeline; sync with the
// JSON Schemas is a documented manual responsibility (see REVISIONS.md).
// Ranges/enums below intentionally match the schema constraints.

// ---------------------------------------------------------------- IDs

/** Crockford Base32 ULID, pattern ^[0-7][0-9A-HJKMNP-TV-Z]{25}$ (D3). */
export type Ulid = string;
/** Logical element/slot/role id, pattern ^[a-z][a-z0-9_]{1,63}$ (D3). */
export type LogicalId = string;
/** Canonical BCP 47 casing, e.g. "en-US", "zh-Hans" (S5). */
export type Locale = string;

// ---------------------------------------------------------------- common

export interface Point { x: number; y: number }

export interface Rect {
    x: number;
    y: number;
    width: number;   // > 0
    height: number;  // > 0
}

/** Partial frame patch — every field optional (D8 recursive merge). */
export interface PatchRect extends Partial<Rect> {}

export interface ImageFile {
    /** Segments [A-Za-z0-9._-]+ only; relative to the JSON document (D6). */
    path: string;
    /** Lowercase hex, 64 chars; verified against file bytes. */
    sha256: string;
}

export interface LiteralContent {
    kind: 'literal';
    value: string;
}

export interface BindingContent {
    kind: 'textBinding';
    key: LogicalId;
}

export type TextContent = LiteralContent | BindingContent;

export interface Stroke {
    color?: string;
    width?: number; // >= 0
}

export interface Shadow {
    enabled: boolean; // explicit on/off (D8)
    color?: string;
    blur?: number;    // >= 0
    offsetX?: number;
    offsetY?: number;
}

/** Partial shadow patch; merging must still yield a full Shadow (D8). */
export type ShadowPatch = Partial<Shadow>;

/** Full element style. minFontSize ⇔ fit === "shrink" (D2). */
export interface Style {
    opacity?: number;         // [0, 1]
    fill?: string;
    stroke?: Stroke;
    cornerRadius?: number;    // >= 0
    shadow?: Shadow;
    fontRole?: LogicalId;
    fontSize?: number;        // (0, 1024]
    lineHeight?: number;      // [0.5, 3]
    letterSpacing?: number;   // [-0.2, 1] em
    fit?: 'shrink' | 'clip' | 'error';
    minFontSize?: number;     // (0, 1024]; only legal with fit "shrink"
    textAlign?: 'left' | 'center' | 'right';
    verticalAlign?: 'top' | 'middle' | 'bottom';
    blendMode?: 'normal' | 'multiply' | 'screen' | 'overlay';
    extensions?: Record<string, unknown>;
}

/** Partial style patch (D8); cross-field rules checked post-resolution. */
export type StylePatch = Omit<Style, 'shadow'> & { shadow?: ShadowPatch };

/**
 * D8 Partial Override shared by Variant.elementOverrides and
 * SetItem.overrides. Identity/reference fields (id, type, slotId,
 * assetRef, screenSlot) are forbidden; null is forbidden; content patches
 * must not change kind; merged elements are revalidated (OVERRIDE_RESULT_INVALID).
 */
export interface ElementOverride {
    frame?: PatchRect;
    visible?: boolean;
    style?: StylePatch;
    content?: TextContent;
    fit?: 'cover' | 'contain' | 'fill';
    shape?: 'rectangle' | 'ellipse' | 'line';
    extensions?: Record<string, unknown>;
}

// ---------------------------------------------------------------- elements (S1)

interface ElementBase {
    id: LogicalId;
    frame: Rect;
    visible?: boolean;
    style?: Style;
    extensions?: Record<string, unknown>;
}

export interface TextElement extends ElementBase {
    type: 'text';
    content: TextContent;
}

export interface ImageElement extends ElementBase {
    type: 'image';
    assetRef: Ulid;
    fit?: 'cover' | 'contain' | 'fill';
}

export interface CaptureElement extends ElementBase {
    type: 'capture';
    slotId: LogicalId;
    screenSlot?: Rect;
    fit?: 'cover' | 'contain' | 'fill';
}

export interface ShapeElement extends ElementBase {
    type: 'shape';
    shape: 'rectangle' | 'ellipse' | 'line';
}

export interface DeviceFrameElement extends ElementBase {
    type: 'deviceFrame';
    assetRef: Ulid;
    screenSlot: LogicalId;
}

/** Discriminated element union (S1). Array order is Z-order. */
export type Element =
    | TextElement
    | ImageElement
    | CaptureElement
    | ShapeElement
    | DeviceFrameElement;

/** D4 insertion position. Anchors reference Base Design elements only. */
export type InsertPosition =
    | { after: LogicalId }
    | { before: LogicalId }
    | { at: 'front' | 'back' };

// ---------------------------------------------------------------- background (D9)

export interface Background {
    source: 'own' | 'set';
    /** own mode: color XOR assetRef; fit only with assetRef. */
    color?: string;
    assetRef?: Ulid;
    fit?: 'cover' | 'contain' | 'fill';
}

// ---------------------------------------------------------------- documents

export interface Manifest {
    format: 'com.deerworks.project';
    /** The only project-format version field (D11); v1 is 1. */
    formatVersion: 1;
    projectId: Ulid;
    createdAt: string; // date-time
    defaultLocale: Locale;
    extensions?: Record<string, unknown>;
}

export interface Design {
    id: Ulid;
    name: string;
    baseDeviceClass: string;
    supportedDeviceClasses: string[];
    referenceWidth: number;
    referenceHeight: number;
    background: Background;
    /** Array order is Z-order; no independent z-index. */
    elements: Element[];
    extensions?: Record<string, unknown>;
}

export interface AddedElement {
    element: TextElement | ImageElement | ShapeElement; // D4: no capture/deviceFrame
    position: InsertPosition;
}

export interface Variant {
    id: Ulid;
    designRef: Ulid;
    deviceClass: string;
    referenceWidth: number;
    referenceHeight: number;
    addedElements: AddedElement[];
    /** elementId -> partial override (D8). */
    overrides: Record<LogicalId, ElementOverride>;
    extensions?: Record<string, unknown>;
}

export interface CaptureSource {
    type: 'simulator' | 'device' | 'import';
    deviceClass: string;
    device?: string;
    osVersion?: string;
    appBuild?: string;
    locale: Locale;
    capturedAt: string; // date-time
}

/** Immutable object (§3); changes require a new id. */
export interface Capture {
    id: Ulid;
    source: CaptureSource;
    image: ImageFile;
    extensions?: Record<string, unknown>;
}

export interface ScreenGeometry {
    x: number;      // >= 0
    y: number;      // >= 0
    width: number;  // > 0, asset pixel units
    height: number; // > 0
    cornerRadius: number; // >= 0
}

/** Immutable object (§3); changes require a new id. */
export interface Asset {
    id: Ulid;
    kind: 'image' | 'background' | 'deviceFrame';
    image: ImageFile;
    /** Required for kind "deviceFrame", forbidden otherwise. */
    screen?: ScreenGeometry;
    extensions?: Record<string, unknown>;
}

export interface StringsResource {
    id: Ulid;
    locale: Locale;
    /** key -> copy; keys are logical ids; no fallback chain (D7). */
    strings: Record<LogicalId, string>;
    extensions?: Record<string, unknown>;
}

export interface FontSpec {
    source: 'system'; // v1: system fonts only (D2)
    family: string;
    weight: number;   // integer [1, 1000]
}

/** Full Typography Role (D2). fontSize required. */
export interface TypographyRole {
    font: FontSpec;
    fontSize: number;       // (0, 1024]
    lineHeight?: number;    // [0.5, 3]
    letterSpacing?: number; // [-0.2, 1]
}

export interface Typography {
    roles: Record<LogicalId, TypographyRole>;
    extensions?: Record<string, unknown>;
}

/** Partial role patch (D15); may not create roles. */
export interface TypographyRolePatch {
    font?: Partial<FontSpec>;
    fontSize?: number;
    lineHeight?: number;
    letterSpacing?: number;
}

export interface TypographyOverrides {
    locale: Locale; // must match the containing directory (D15)
    roles: Record<LogicalId, TypographyRolePatch>;
    extensions?: Record<string, unknown>;
}

export interface BackgroundWindow {
    /** Normalized 0–1 against the shared background image; sums ≤ 1 + 1e-9. */
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface SetItem {
    id: Ulid;
    designRef: Ulid;
    variantRef?: Ulid;
    /** Integer, unique within the Set (D14). */
    order: number;
    /** slot/screenSlot -> Capture. */
    slotBindings?: Record<LogicalId, Ulid>;
    overrides?: Record<LogicalId, ElementOverride>;
    /** Required iff the item's Design uses background.source "set" (D9). */
    backgroundWindow?: BackgroundWindow;
    extensions?: Record<string, unknown>;
}

export interface ScreenshotSet {
    id: Ulid;
    name: string;
    locale: Locale;
    deviceClass: string;
    purpose: 'default' | 'cpp';
    stringsRef: Ulid;
    /** Must reference an Asset with kind "background" when present (D9). */
    setBackground?: Ulid;
    items: SetItem[];
    extensions?: Record<string, unknown>;
}

// ---------------------------------------------------------------- Gallery v2.1 (optional)

export interface GallerySourceSizeFilter {
    minWidth?: number;
    maxWidth?: number;
    minHeight?: number;
    maxHeight?: number;
}

export interface GallerySource {
    /** ULID, unique within the project. */
    id: Ulid;
    name: string;
    /** Default false in the app; path scan depth follows this flag. */
    recursive: boolean;
    /** Optional image-dimension filter for this source. */
    sizeFilter?: GallerySourceSizeFilter;
    /** Optional source-relative directories excluded from recursive scans. */
    skipDirs?: string[];
}

export interface GallerySourcesDocument {
    sources: GallerySource[];
}

export interface GalleryLabelItem {
    /** Source-relative, NFC-normalised logical path, "/" separators. */
    path: string;
    locale: Locale;
    /** Lowercase hex SHA-256; absent means not verified yet. */
    contentHash?: string;
}

export interface GalleryLabelDocument {
    sourceId: Ulid;
    items: GalleryLabelItem[];
}

// ---------------------------------------------------------------- resolved output

/** Typography after project roles <- Locale Override merge (D2). */
export type ResolvedTypography = Record<LogicalId, TypographyRole>;

/** Resolver output for one SetItem (pure, deterministic). */
export interface ResolvedDesign {
    designId: Ulid;
    designName: string;
    variantId: Ulid | null;
    deviceClass: string;
    referenceWidth: number;
    referenceHeight: number;
    background: Background;
    /** Base + variant-added elements, merged, in D4 deterministic Z-order. */
    elements: Element[];
    slotBindings: Record<LogicalId, Ulid>;
    backgroundWindow: BackgroundWindow | null;
    typography: ResolvedTypography;
    strings: Record<LogicalId, string>;
}

// ---------------------------------------------------------------- device registry (D10)

export interface DeviceDimensions { width: number; height: number }
export interface DeviceRegistry {
    readonly [deviceClass: string]: DeviceDimensions;
}
