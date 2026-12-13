// S11: every negative fixture ships an expected.json declaring the layer,
// error keyword and JSON path. This script freezes the CURRENT intended
// diagnostics for the 47 schema-layer fixtures; the e2e suite asserts live
// behavior against these files (regression guard).
// Run: node project-format/scripts/generate-fixture-expectations.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAgainstSchemaFile, SCHEMA_DIR } from '../src/ajv.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.resolve(SCHEMA_DIR, '../fixtures/invalid');

let written = 0;
for (const file of fs.readdirSync(FIXTURE_DIR).filter(f => f.endsWith('.json') && !f.endsWith('.expected.json'))) {
    const { schema, instance } = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, file), 'utf8'));
    const { valid, errors } = validateAgainstSchemaFile(schema, instance);
    if (valid) {
        console.error(`UNEXPECTED VALID: ${file} — not frozen, fix the schema first`);
        process.exitCode = 1;
        continue;
    }
    const first = errors[0];
    const expected = {
        fixture: file,
        layer: 'schema',
        schemaFile: schema,
        keyword: first.keyword,
        instancePath: first.instancePath || '/'
    };
    fs.writeFileSync(path.join(FIXTURE_DIR, file.replace(/\.json$/, '.expected.json')),
        JSON.stringify(expected, null, 2) + '\n');
    written++;
}
console.log(`frozen ${written} expectation files in ${FIXTURE_DIR}`);
