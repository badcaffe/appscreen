import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '');

function declarations(body) {
    return stripComments(body || '');
}

test('select component styles preserve the shared non-repeating chevron', () => {
    const decomposition = css.match(
        /\.decomposition-group-style-grid select,\s*\.decomposition-group-style-grid input\[type="number"\]\s*\{([^{}]*)\}/);
    assert.ok(decomposition, 'decomposition style-grid select rule exists');
    assert.match(declarations(decomposition[1]), /(?:^|;)\s*background-color\s*:/);
    assert.doesNotMatch(declarations(decomposition[1]),
        /(?:^|;)\s*background\s*:/, 'must not use the background shorthand');
    const decompositionSelect = css.match(/\n\.decomposition-group-style-grid select\s*\{([^{}]*)\}/);
    assert.ok(decompositionSelect, 'decomposition select has its own select layout rule');
    assert.match(declarations(decompositionSelect[1]), /background-repeat\s*:\s*no-repeat/);
    assert.match(declarations(decompositionSelect[1]), /padding-right\s*:/);

    const styleGroup = css.match(/\n\.text-style-group select\s*\{([^{}]*)\}/);
    assert.ok(styleGroup, 'text-style-group select rule exists');
    const styleGroupDeclarations = declarations(styleGroup[1]);
    assert.match(styleGroupDeclarations, /(?:^|;)\s*background-color\s*:/);
    assert.doesNotMatch(styleGroupDeclarations,
        /(?:^|;)\s*background\s*:/, 'must not use the background shorthand');
    assert.match(styleGroupDeclarations, /background-repeat\s*:\s*no-repeat/);
});
