// Shared sample app record for mapping/package round-trip tests.
export const RED_1X1_PNG = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 0x90, 0x77, 0x53, 0xde,
    0, 0, 0, 10, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00,
    0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4,
    0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
]);

export function buildSampleRecord() {
    const pngDataURL = `data:image/png;base64,${RED_1X1_PNG.toString('base64')}`;
    return {
        id: 'project_legacy_1',
        formatVersion: 4,
        deviceGroups: {
            'iphone-di-large': {
                screenshots: [
                    {
                        name: 'Hero',
                        deviceType: 'iphone-di-large',
                        localizedImages: {
                            'en': { src: pngDataURL, name: 'Hero' },
                            'zh-Hans': { src: pngDataURL, name: 'Hero zh' }
                        },
                        background: {
                            type: 'gradient',
                            gradient: { angle: 135, stops: [{ color: '#A6B5DB', position: 0 }, { color: '#7C899B', position: 100 }] },
                            solid: '#1a1a2e',
                            image: null,
                            imageFit: 'cover',
                            imageBlur: 0,
                            overlayColor: '#000000',
                            overlayOpacity: 0,
                            noise: false,
                            noiseIntensity: 10
                        },
                        screenshot: { scale: 82, y: 6, x: 0, rotation: 0, perspective: 0, cornerRadius: 32, use3D: false, device3D: 'iphone', rotation3D: { x: 0, y: 0, z: 0 }, shadow: { enabled: true, color: '#000000', blur: 40, opacity: 30, x: 0, y: 20 }, frame: { enabled: false, color: '#1d1d1f', width: 12, opacity: 100 } },
                        text: {
                            headlineEnabled: true,
                            headlines: { 'en': 'Beautiful app', 'zh-Hans': '漂亮的应用' },
                            headlineLanguages: ['en', 'zh-Hans'],
                            currentHeadlineLang: 'en',
                            headlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
                            headlineSize: 100,
                            headlineWeight: '600',
                            headlineItalic: false,
                            headlineUnderline: false,
                            headlineStrikethrough: false,
                            headlineColor: '#ffffff',
                            perLanguageLayout: false,
                            languageSettings: { 'en': { headlineSize: 100, subheadlineSize: 50, position: 'top', offsetY: 12, lineHeight: 110 } },
                            currentLayoutLang: 'en',
                            position: 'top',
                            offsetY: 12,
                            lineHeight: 110,
                            subheadlineEnabled: true,
                            subheadlines: { 'en': 'Get it now', 'zh-Hans': '立即下载' },
                            subheadlineLanguages: ['en', 'zh-Hans'],
                            currentSubheadlineLang: 'en',
                            subheadlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
                            subheadlineSize: 50,
                            subheadlineWeight: '400',
                            subheadlineItalic: false,
                            subheadlineUnderline: false,
                            subheadlineStrikethrough: false,
                            subheadlineColor: '#ffffff',
                            subheadlineOpacity: 70
                        },
                        elements: [
                            {
                                id: 'el-graphic-1', type: 'graphic',
                                x: 30, y: 60, width: 18, rotation: 0, opacity: 90,
                                layer: 'above-text', image: null, src: pngDataURL,
                                name: 'Badge', text: '', font: '', fontSize: 60,
                                fontWeight: '600', fontColor: '#ffffff', italic: false,
                                frame: 'none', frameColor: '#ffffff', frameScale: 100
                            },
                            {
                                id: 'el-text-1', type: 'text',
                                x: 70, y: 80, width: 30, rotation: 0, opacity: 100,
                                layer: 'above-text', image: null, src: null,
                                name: 'CTA', text: 'Try free',
                                texts: { 'en': 'Try free', 'zh-Hans': '免费试用' },
                                font: '', fontSize: 48, fontWeight: '700',
                                fontColor: '#ffffff', italic: false,
                                frame: 'none', frameColor: '#ffffff', frameScale: 100
                            }
                        ],
                        popouts: [
                            { id: 'pop-1', cropX: 25, cropY: 25, cropWidth: 30, cropHeight: 30, x: 70, y: 30, width: 30, rotation: 0, opacity: 100, cornerRadius: 12, shadow: { enabled: true, color: '#000000', blur: 30, opacity: 40, x: 0, y: 15 }, border: { enabled: true, color: '#ffffff', width: 3, opacity: 100 } }
                        ],
                        overrides: { note: 'style-transfer' }
                    }
                ]
            }
        },
        activeDevice: 'iphone-di-large',
        selectedIndex: 0,
        outputDevice: 'iphone-di-large',
        customWidth: 1290,
        customHeight: 2796,
        appMetadata: { name: 'My App', subtitle: 'Great', description: 'desc', whatsNew: '', keywords: '', appVersion: '1.0' },
        currentLanguage: 'en',
        projectLanguages: ['en', 'zh-Hans'],
        defaults: {
            background: {
                type: 'gradient',
                gradient: { angle: 135, stops: [{ color: '#A6B5DB', position: 0 }, { color: '#7C899B', position: 100 }] },
                solid: '#1a1a2e', image: null, imageFit: 'cover', imageBlur: 0,
                overlayColor: '#000000', overlayOpacity: 0, noise: false, noiseIntensity: 10
            },
            screenshot: { scale: 80, y: 5, x: 0, rotation: 0, perspective: 0, cornerRadius: 32, use3D: false, device3D: 'iphone', rotation3D: { x: 0, y: 0, z: 0 }, shadow: { enabled: true, color: '#000000', blur: 40, opacity: 30, x: 0, y: 20 }, frame: { enabled: false, color: '#1d1d1f', width: 12, opacity: 100 } },
            text: {
                headlineEnabled: true, headlines: { en: '' }, headlineLanguages: ['en'],
                currentHeadlineLang: 'en',
                headlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
                headlineSize: 100, headlineWeight: '600', headlineItalic: false,
                headlineUnderline: false, headlineStrikethrough: false, headlineColor: '#ffffff',
                perLanguageLayout: false,
                languageSettings: { en: { headlineSize: 100, subheadlineSize: 50, position: 'top', offsetY: 12, lineHeight: 110 } },
                currentLayoutLang: 'en', position: 'top', offsetY: 12, lineHeight: 110,
                subheadlineEnabled: false, subheadlines: { en: '' }, subheadlineLanguages: ['en'],
                currentSubheadlineLang: 'en',
                subheadlineFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Display'",
                subheadlineSize: 50, subheadlineWeight: '400', subheadlineItalic: false,
                subheadlineUnderline: false, subheadlineStrikethrough: false, subheadlineColor: '#ffffff',
                subheadlineOpacity: 70
            },
            elements: [],
            popouts: []
        }
    };
}
