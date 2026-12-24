// Off-main-thread .deer package serialization and validation.
//
// Reading the record from IndexedDB, ContractMapping.serializeProject (which
// used to block the UI for ~300ms), validation and base64 payload building
// all happen here. The main thread only pulls small file batches and awaits
// the Tauri writes, yielding between batches so input stays responsive.
'use strict';

self.window = self;
importScripts('vendor/ajv-bundle.js', 'contract-engine.js', 'contract-mapping.js');

const DB_NAME = 'AppStoreScreenshotGenerator';
const DB_VERSION = 3;
const PROJECTS_STORE = 'projects';
const MAX_BATCH_CHARS = 2_000_000;

let dbPromise = null;
let job = null;

function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('deer-save-worker: open failed'));
    });
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
}

function getRecord(db, id) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([PROJECTS_STORE], 'readonly');
        const req = tx.objectStore(PROJECTS_STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error || new Error('deer-save-worker: record read failed'));
    });
}

function putRecord(db, record) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([PROJECTS_STORE], 'readwrite');
        tx.objectStore(PROJECTS_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('deer-save-worker: record write failed'));
        tx.onabort = () => reject(tx.error || new Error('deer-save-worker: record write aborted'));
    });
}

function base64FromBytes(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(bin);
}

function base64FromText(text) {
    return base64FromBytes(new TextEncoder().encode(text));
}

function plainErrors(list) {
    return (list || []).map((e) => ({
        code: e.code, layer: e.layer, path: e.path, message: e.message,
        severity: e.severity
    }));
}

self.onmessage = async (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'serialize') {
        const id = msg.id;
        try {
            const db = await openDb();
            const record = await getRecord(db, msg.projectId);
            if (!record) throw new Error('Project record could not be loaded');
            if (msg.meta?.name) record.name = msg.meta.name;

            const { docs, binaries, contractMap } = await self.ContractMapping.serializeProject(record, msg.meta);
            record.contractMap = contractMap;

            const mem = self.DeerWorksEngine.createMemoryAdapter('mem', Object.assign({}, docs, binaries));
            const result = await self.DeerWorksEngine.validateProject('mem', mem);
            if (result.errors.length > 0) {
                self.postMessage({
                    type: 'deer-error', id, validation: true,
                    errors: plainErrors(result.errors), warnings: plainErrors(result.warnings)
                });
                return;
            }

            const files = [];
            for (const [rel, doc] of Object.entries(docs)) {
                files.push({ relPath: rel, contentsBase64: base64FromText(JSON.stringify(doc, null, 2) + '\n') });
            }
            for (const [rel, bytes] of Object.entries(binaries)) {
                files.push({ relPath: rel, contentsBase64: base64FromBytes(bytes) });
            }
            contractMap.savedFiles = files.map((f) => f.relPath);
            job = { id, projectId: msg.projectId, record, db, contractMap, files, index: 0 };
            self.postMessage({
                type: 'deer-ready', id, projectId: msg.projectId,
                contractMap, rels: contractMap.savedFiles.slice(), fileCount: files.length,
                warnings: plainErrors(result.warnings)
            });
        } catch (err) {
            self.postMessage({ type: 'deer-error', id, message: String(err && err.stack || err) });
        }
        return;
    }

    if (msg.type === 'next') {
        if (!job || job.id !== msg.id) {
            self.postMessage({ type: 'deer-error', id: msg.id, message: 'deer-save-worker: no active job' });
            return;
        }
        const batch = [];
        let chars = 0;
        while (job.index < job.files.length) {
            const next = job.files[job.index];
            if (batch.length && chars + next.contentsBase64.length > MAX_BATCH_CHARS) break;
            batch.push(next);
            chars += next.contentsBase64.length;
            job.index++;
        }
        const done = job.index >= job.files.length;
        self.postMessage({ type: 'deer-batch', id: job.id, files: batch, done });
        return;
    }

    if (msg.type === 'finalize') {
        if (!job || job.id !== msg.id) {
            self.postMessage({ type: 'deer-error', id: msg.id, message: 'deer-save-worker: no active job' });
            return;
        }
        try {
            // The UI stayed interactive while serialization ran, so the
            // record in IndexedDB may already be newer than our snapshot.
            // Merge only the contract map into the LATEST record (single
            // readwrite transaction) instead of overwriting newer edits.
            await new Promise((resolve, reject) => {
                const tx = job.db.transaction([PROJECTS_STORE], 'readwrite');
                const store = tx.objectStore(PROJECTS_STORE);
                const req = store.get(job.projectId);
                req.onsuccess = () => {
                    const latest = req.result;
                    if (!latest) {
                        reject(new Error('deer-save-worker: project record disappeared'));
                        return;
                    }
                    latest.contractMap = job.contractMap;
                    store.put(latest);
                };
                req.onerror = () => reject(req.error || new Error('deer-save-worker: record read failed'));
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error || new Error('deer-save-worker: record write failed'));
                tx.onabort = () => reject(tx.error || new Error('deer-save-worker: record write aborted'));
            });
            self.postMessage({ type: 'deer-finalized', id: job.id });
            job = null;
        } catch (err) {
            self.postMessage({ type: 'deer-error', id: msg.id, message: String(err && err.stack || err) });
        }
    }
};
