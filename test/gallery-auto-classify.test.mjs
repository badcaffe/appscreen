import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const zh = fs.readFileSync(new URL('../locales/zh-CN.js', import.meta.url), 'utf8');

function fn(name, nextMarker) {
    const start = app.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `${name} exists`);
    const end = nextMarker ? app.indexOf(nextMarker, start) : app.length;
    return app.slice(start, end > start ? end : app.length);
}

test('a small Auto Classify pill bar sits right after the language filter pills', () => {
    const groups = fn('renderGalleryGroups', '\nfunction layoutGalleryGrids');
    const afterFilter = groups.slice(groups.indexOf("toolbar.appendChild(filterHost);"));
    assert.match(afterFilter, /const autoHost = document\.createElement\('div'\);/);
    assert.match(afterFilter, /autoHost\.className = 'gallery-auto-classify';/);
    assert.match(afterFilter, /autoBtn\.dataset\.groupId = g\.id;/);
    assert.match(afterFilter, /autoIcon\.innerHTML = GALLERY_AUTO_CLASSIFY_ICON_SVG;/);
    assert.match(afterFilter, /autoText\.textContent = t\('Auto Assign Language'\)/);
    assert.match(afterFilter, /toolbar\.appendChild\(autoHost\)/);
    assert.match(afterFilter, /if \(_galleryAutoClassifyState\.busy\) return;/);
    assert.match(afterFilter, /autoBtn\.disabled = _galleryAutoClassifyState\.busy;/);
    assert.match(app, /const GALLERY_AUTO_CLASSIFY_ICON_SVG = '<svg width="14" height="14"/);
});

test('auto classify gates on Vision readiness and project languages', () => {
    const flow = fn('autoClassifyGalleryGroupLanguage', '\nfunction paintMetadataReleaseList');
    assert.match(flow, /if \(_galleryAutoClassifyState\.busy\) return;/);
    assert.match(flow, /const vision = window\.DeerWorksVision;/);
    assert.match(flow, /vision\.isReady\(\)\) \{/);
    assert.match(flow, /t\('Vision OCR is not ready yet\. Try again in a moment\.'\)/);
    assert.match(flow, /candidates = Array\.isArray\(state\.projectLanguages\)/);
    assert.match(flow, /t\('Add project languages first — there is nothing to classify into\.'\)/);
    assert.match(flow, /core\.visionOcrLanguagesForLocales\(candidates\)/);
});

test('only Unassigned images are OCRd sequentially and get their strongest language', () => {
    const flow = fn('autoClassifyGalleryGroupLanguage', '\nfunction paintMetadataReleaseList');
    assert.match(flow, /targets = \(files \|\| \[\]\)\.filter\(f => f && f\.labelState === 'unassigned'\)/);
    assert.match(flow, /galleryReadFileBytes\(f\)/);
    assert.match(flow, /vision\.recognizeText\(/);
    assert.match(flow, /galleryLanguageSuggestionsFromOcr\(result, candidates\)\[0\] \|\| null/);
    assert.match(flow, /byLocale\.set\(key, \[\]\)/);
    assert.match(flow, /byLocale\.get\(key\)\.push\(f\)/);
    // The null batch (no verdict) is skipped: unassigned targets simply stay
    // Unassigned. Already assigned images are never touched.
    assert.match(flow, /for \(const \[loc, fs\] of byLocale\) \{\s*\n\s*\/\/ Targets are Unassigned images only;[\s\S]{0,160}if \(!loc\) continue;\s*\n\s*await setGalleryLanguageForFiles\(fs, loc\);/);
    // A read/OCR failure leaves the image as it was (Unassigned).
    assert.match(flow, /catch \(e\) \{[\s\S]{0,200}leave the image/);
    assert.match(flow, /_galleryAutoClassifyState\.busy = false;/);
    assert.match(flow, /renderGalleryGroups\(\);/);
});

test('progress is painted onto the live button via its group id', () => {
    const flow = fn('autoClassifyGalleryGroupLanguage', '\nfunction paintMetadataReleaseList');
    assert.match(flow, /\.gallery-auto-classify-btn\[data-group-id="/);
    assert.match(flow, /\.gallery-auto-classify-text/);
    assert.match(flow, /t\('Classifying \{done\}\/\{total\}…', \{/);
    const groups = fn('renderGalleryGroups', '\nfunction layoutGalleryGrids');
    assert.match(groups, /autoBtn\.dataset\.groupId = g\.id;/);
    assert.match(groups, /'gallery-auto-classify-text'/);
});

test('OCR suggestions are ordered strongest language first', () => {
    const sugg = fn('galleryLanguageSuggestionsFromOcr', '\n// OCR the clicked image');
    assert.match(sugg, /\.sort\(\(a, b\) => \(weights\.get\(b\) \|\| 0\) - \(weights\.get\(a\) \|\| 0\)\)/);
});

test('the Auto Classify pill bar and button are styled like the filter capsule', () => {
    assert.match(css, /\.gallery-auto-classify\s*\{[^{}]*border-radius:\s*999px[^{}]*background:\s*var\(--bg-secondary\)/);
    assert.match(css, /\.gallery-auto-classify-btn\s*\{[^{}]*border-radius:\s*999px/);
    assert.match(css, /\.gallery-auto-classify-btn:disabled\s*\{[^{}]*opacity:\s*\.45/);
});

test('Auto Assign Language translations exist', () => {
    assert.match(zh, /'Auto Assign Language': '自动指定语言'/);
    assert.match(zh, /'Classifying \{done\}\/\{total\}…': '分类中 \{done\}\/\{total\}…'/);
    assert.match(zh, /'Vision OCR is not ready yet. Try again in a moment.': 'Vision OCR 尚未就绪，请稍后再试。'/);
    assert.match(zh, /'Add project languages first — there is nothing to classify into.': '请先添加项目语言，否则没有可分类的目标。'/);
    assert.ok(zh.includes('根据图片上的文字自动进行语言分类；无法判断的保持“未指定”。'));
    assert.ok(!zh.includes('Auto Classify'), 'old button label is gone');
    assert.ok(!zh.includes('OCR 识别此分类下的所有图片'), 'implementation-detail tooltip is gone');
});
