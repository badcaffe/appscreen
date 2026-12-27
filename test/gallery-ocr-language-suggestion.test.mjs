import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const decomposition = fs.readFileSync(new URL('../decomposition.js', import.meta.url), 'utf8');
const native = fs.readFileSync(new URL('../src-tauri/src/vision_ocr.m', import.meta.url), 'utf8');
const buildRs = fs.readFileSync(new URL('../src-tauri/build.rs', import.meta.url), 'utf8');

test('unassigned images no longer get the defaultLocale guess as a suggestion', () => {
    assert.ok(!app.includes("files.length === 1 && f0.labelState === 'unassigned' && loc === state.defaultLocale"));
    assert.ok(app.includes('async function addGalleryOcrLanguageSuggestions('));
    // The suggestion is added after the menu is mounted, only for a single unassigned file.
    assert.match(app, /if \(files\.length === 1 && f0\.labelState === 'unassigned'\) \{\s*void addGalleryOcrLanguageSuggestions\(menu, f0, suggestionButtons\);/);
});

test('language suggestions wait for the Vision prewarm and never trigger OCR when it is not ready', () => {
    const start = app.indexOf('async function addGalleryOcrLanguageSuggestions(');
    const end = app.indexOf('\nfunction showGalleryLabelMenu(', start);
    const body = app.slice(start, end);
    assert.match(body, /const vision = window\.DeerWorksVision;/);
    assert.match(body, /vision\.isReady\(\)\) return;/);
    assert.match(body, /result = await vision\.recognizeText\(/);
    assert.match(body, /galleryReadFileBytes\(f\)/);
    assert.match(body, /galleryLanguageSuggestionsFromOcr\(result, candidates\)/);
});

test('the default-locale heuristic is replaced by per-observation OCR language detection', () => {
    const start = app.indexOf('function galleryLanguageSuggestionsFromOcr(');
    const end = app.indexOf('\n// OCR the clicked image', start);
    const body = app.slice(start, end);
    assert.match(body, /obs\.language/);
    assert.match(body, /obs\.languageConfidence/);
    assert.match(body, /total \* 0\.25/);
    assert.match(app, /function galleryLocaleForDetectedLanguage\(/);
});

test('decomposition exposes Vision readiness only after a successful warmup', () => {
    assert.match(decomposition, /let _visionReady = false;/);
    assert.match(decomposition, /\.then\(\(\) => \{ _visionReady = true; return true; \}\)/);
    assert.match(decomposition, /window\.DeerWorksVision = \{/);
    assert.match(decomposition, /isReady\(\) \{ return _visionReady; \}/);
    assert.match(decomposition, /recognizeText\(imageBase64, languages\)/);
    assert.match(decomposition, /_visionReady = true;\s*\n\s*session\.ocrBusy = false;/);
});

test('the native OCR bridge tags observations with a Natural Language language guess', () => {
    assert.match(native, /#import <NaturalLanguage\/NaturalLanguage\.h>/);
    assert.match(native, /NLLanguageRecognizer/);
    assert.match(native, /languageHypothesesWithMaximum/);
    assert.match(native, /@"language": detectedLanguage/);
    assert.match(native, /@"languageConfidence": @\(detectedLanguageConfidence\)/);
    assert.match(buildRs, /framework=NaturalLanguage/);
});
