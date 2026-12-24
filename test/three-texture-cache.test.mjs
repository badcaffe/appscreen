// Regression guard for the periodic GC stall during rapid canvas selections:
// every 3D redraw used to allocate a full-canvas rounded screenshot texture
// and dispose it again. The texture must be reused when the image, corner
// radius and device type are unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../three-renderer.js', import.meta.url), 'utf8');

function extractFunction(name) {
    const match = new RegExp('\\nfunction ' + name + '\\(').exec(source);
    assert.ok(match, `function ${name}() not found`);
    const brace = source.indexOf('{', match.index);
    let depth = 0;
    for (let i = brace; i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(match.index, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}()`);
}

test('rounded screenshot textures are cached per image, corner radius and device type', () => {
    assert.match(source, /let _roundedScreenTexture = null;/);
    const cacheFn = extractFunction('getRoundedScreenTexture');
    assert.match(cacheFn, /cached\.image === image && cached\.src === src/);
    assert.match(cacheFn, /cached\.cornerRadius === cornerRadius && cached\.deviceType === deviceType/);
    assert.match(cacheFn, /return cached\.texture;/);
    assert.match(cacheFn, /_roundedScreenTexture = \{ image, src, cornerRadius, deviceType, texture \};/);
});

test('the 3D screenshot renderer uses the shared texture without re-uploading it', () => {
    const renderFn = extractFunction('renderThreeJSForScreenshot');
    assert.match(renderFn, /getRoundedScreenTexture\(screenshotImage, cornerRadius, screenshotDeviceType\)/);
    assert.doesNotMatch(renderFn, /createRoundedScreenImage\(screenshotImage/);
    assert.match(renderFn, /newMaterial\.__deerSharedTexture = true/);
    assert.match(renderFn, /if \(!screenPlaneToUse\.material\.__deerSharedTexture\) \{[\s\S]*?\.dispose\(\)/);
});
