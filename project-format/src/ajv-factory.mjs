// Pure Ajv factory shared by the Node harness and the browser bundle (S8:
// dev, CI and runtime use the same configuration). Hosts supply the Ajv
// constructor, the formats plugin and the schema documents; this module
// owns registration, options and the validate API.

export const BASE_ID = 'https://schemas.deerworks.com/v1/';

/**
 * @param {Function} Ajv2020Ctor the Ajv2020 class
 * @param {Function} addFormats ajv-formats plugin
 * @param {Record<string, object>} schemaDocuments schema file name -> schema object
 */
export function createContractAjv(Ajv2020Ctor, addFormats, schemaDocuments) {
    const ajv = new Ajv2020Ctor({
        strict: true,
        allErrors: true,
        validateFormats: true,
        // Schemas are registered by $id below; compile() must not re-register
        addUsedSchema: false
    });
    addFormats(ajv);
    const fileNames = Object.keys(schemaDocuments).sort();
    for (const file of fileNames) {
        const schema = schemaDocuments[file];
        ajv.addSchema(schema, schema.$id);
    }

    /** Compiled validator for a schema file name (e.g. "design.schema.json"). */
    function getValidator(schemaFile) {
        const v = ajv.getSchema(BASE_ID + schemaFile);
        if (!v) throw new Error(`schema not registered: ${schemaFile}`);
        return v;
    }

    /**
     * Validate `instance` against the schema file named by `schemaFile`.
     * Returns { valid, errors } with real Ajv diagnostics.
     */
    function validateAgainstSchemaFile(schemaFile, instance) {
        const validate = getValidator(schemaFile);
        const ok = validate(instance);
        return { valid: ok, errors: ok ? [] : validate.errors };
    }

    return { ajv, fileNames, getValidator, validateAgainstSchemaFile };
}

/** Sub-schema validator lookup shared with the Resolver (element revalidation). */
export function elementValidatorPointer(type) {
    return `${BASE_ID}common.schema.json#/$defs/${type}Element`;
}
