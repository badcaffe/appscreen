// D10 — device classes are defined by this engine built-in registry.
// Unknown classes are rejected (UNKNOWN_DEVICE_CLASS). Dimensions are the
// native screenshot pixel sizes used for aspect compatibility warnings.
// The registry unifies the app's output-size keys (deviceDimensions in
// app.js) with the canonical App Store classes used by the example project.

export const DEVICE_REGISTRY = Object.freeze({
    // Canonical App Store classes (contract examples/docs)
    'iphone-5.5': { width: 1242, height: 2208 },
    'iphone-6.5': { width: 1242, height: 2688 },
    'iphone-6.9': { width: 1320, height: 2868 },
    'ipad-11': { width: 1668, height: 2388 },
    'ipad-13': { width: 2064, height: 2752 },
    // App output-size keys (app.js deviceDimensions)
    'iphone-di-large': { width: 1320, height: 2868 },
    'iphone-di-medium': { width: 1206, height: 2622 },
    'iphone-fid-large': { width: 1284, height: 2778 },
    'iphone-fid-medium': { width: 1170, height: 2532 },
    'iphone-duo': { width: 2007, height: 2853 },
    'ipad-12.9': { width: 2048, height: 2732 },
    'android-phone': { width: 1080, height: 1920 },
    'android-phone-hd': { width: 1440, height: 2560 },
    'android-tablet-7': { width: 1200, height: 1920 },
    'android-tablet-10': { width: 1600, height: 2560 },
    'macos-2880x1800': { width: 2880, height: 1800 },
    'macos-2560x1600': { width: 2560, height: 1600 },
    'macos-1440x900': { width: 1440, height: 900 },
    'macos-1280x800': { width: 1280, height: 800 },
    'web-og': { width: 1200, height: 630 },
    'web-twitter': { width: 1200, height: 675 },
    'web-hero': { width: 1920, height: 1080 },
    'web-feature': { width: 1024, height: 500 },
    // Mac (ASC 1280x800) and Apple Watch 46mm.
    'mac': { width: 2560, height: 1600 },
    'apple-watch': { width: 416, height: 496 },
    // User-defined canvas size; dimensions come from the project extensions.
    'custom': { width: 0, height: 0 }
});

export function deviceClassExists(deviceClass) {
    return Object.hasOwn(DEVICE_REGISTRY, deviceClass);
}

export function deviceDimensions(deviceClass) {
    return DEVICE_REGISTRY[deviceClass] ?? null;
}

export function deviceAspect(deviceClass) {
    const d = DEVICE_REGISTRY[deviceClass];
    return d ? d.width / d.height : null;
}
