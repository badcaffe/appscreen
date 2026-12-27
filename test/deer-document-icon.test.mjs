import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const script = fs.readFileSync(new URL('tools/render-doc-icon.py', root), 'utf8');
const config = JSON.parse(fs.readFileSync(new URL('src-tauri/tauri.conf.json', root), 'utf8'));
const plist = fs.readFileSync(new URL('src-tauri/DeerWorks-InfoPlist.plist', root), 'utf8');

test('the .deer document icon composites the DeerWorks mark onto the macOS document icon', () => {
    assert.match(script, /img" \/ "deerworks-doc\.png"/);
    assert.match(script, /GenericDocumentIcon\.icns/);
    assert.match(script, /canvas\.alpha_composite\(template\)/);
    assert.match(script, /canvas\.alpha_composite\(glyph,/);
});

test('the generated .deer document icon is a 1024px ICNS referenced by the app bundle', () => {
    const source = fs.readFileSync(new URL('tools/DeerWorksDoc-source.png', root));
    assert.equal(source.readUInt32BE(16), 1024);
    assert.equal(source.readUInt32BE(20), 1024);

    const icns = fs.readFileSync(new URL('src-tauri/icons/DeerWorksDoc.icns', root));
    assert.equal(icns.subarray(0, 4).toString('ascii'), 'icns');
    assert.equal(config.bundle.resources['icons/DeerWorksDoc.icns'], 'DeerWorksDoc.icns');
    assert.match(plist, /<key>UTTypeIconFile<\/key>\s*<string>DeerWorksDoc\.icns<\/string>/);
});
