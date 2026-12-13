// Node host wrapper around the shared Ajv factory (S8): loads the
// authoritative schema documents from docs/design/DataContract/v1/schemas.
// The browser bundle embeds the same documents and uses the same factory.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { createContractAjv } from './ajv-factory.mjs';

// Authoritative schemas: docs/design/DataContract/v1/schemas (single source of truth, S9)
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA_DIR = path.resolve(HERE, '../../docs/design/DataContract/v1/schemas');

export function listSchemaFiles() {
    return fs.readdirSync(SCHEMA_DIR).filter(f => f.endsWith('.schema.json')).sort();
}

function loadSchemaDocuments() {
    const documents = {};
    for (const file of listSchemaFiles()) {
        documents[file] = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, file), 'utf8'));
    }
    return documents;
}

let cached = null;

function getFactory() {
    if (!cached) {
        cached = createContractAjv(Ajv2020, addFormats, loadSchemaDocuments());
    }
    return cached;
}

export function getAjv() {
    return getFactory().ajv;
}

export function getValidator(schemaFile) {
    return getFactory().getValidator(schemaFile);
}

export function validateAgainstSchemaFile(schemaFile, instance) {
    return getFactory().validateAgainstSchemaFile(schemaFile, instance);
}
