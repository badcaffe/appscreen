import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const root = new URL('.', import.meta.url).pathname;
const schemaDir = path.join(root, 'schemas');
const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  validateFormats: true,
  // Schemas are pre-registered by $id below; compile() must not re-register
  addUsedSchema: false
});
addFormats(ajv);
for (const file of fs.readdirSync(schemaDir).filter(x => x.endsWith('.schema.json'))) {
  const schema = JSON.parse(fs.readFileSync(path.join(schemaDir, file), 'utf8'));
  ajv.addSchema(schema, schema.$id);
}
for (const file of fs.readdirSync(schemaDir).filter(x => x.endsWith('.schema.json'))) {
  const schema = JSON.parse(fs.readFileSync(path.join(schemaDir, file), 'utf8'));
  try { ajv.compile(schema); console.log(`OK ${file}`); }
  catch (e) { console.error(`FAIL ${file}: ${e.message}`); process.exitCode = 1; }
}
