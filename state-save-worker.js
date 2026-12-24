// Off-main-thread IndexedDB persistence for the current project state.
//
// The main thread streams a snapshot in small capture/screenshot messages.
// Keeping the actual store.put() here moves the expensive structured clone
// (~100MB, measured 100-170ms) and the write out of the UI thread.
'use strict';

const DB_NAME = 'AppStoreScreenshotGenerator';
const DB_VERSION = 3;
const PROJECTS_STORE = 'projects';

let dbPromise = null;
let current = null;
let writeQueue = Promise.resolve();

function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('state-save-worker: open failed'));
    });
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
}

function queueWrite(jobId) {
    const record = current.record;
    writeQueue = writeQueue.then(async () => {
        const db = await openDb();
        await new Promise((resolve, reject) => {
            let tx;
            try {
                tx = db.transaction([PROJECTS_STORE], 'readwrite');
                tx.objectStore(PROJECTS_STORE).put(record);
            } catch (err) {
                reject(err);
                return;
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('state-save-worker: write failed'));
            tx.onabort = () => reject(tx.error || new Error('state-save-worker: write aborted'));
        });
        self.postMessage({ type: 'state-saved', jobId });
    }).catch((err) => {
        self.postMessage({ type: 'state-save-error', jobId, message: String(err && err.message || err) });
    });
}

self.onmessage = (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'begin') {
        const record = msg.header;
        record.captures = [];
        record.deviceGroups = record.deviceGroups || {};
        for (const dev of Object.keys(record.deviceGroups)) {
            record.deviceGroups[dev].screenshots = [];
        }
        current = { jobId: msg.jobId, record };
        return;
    }

    if (!current || msg.jobId !== current.jobId) return;

    if (msg.type === 'captures') {
        for (const capture of msg.items || []) current.record.captures.push(capture);
        return;
    }

    if (msg.type === 'screenshots') {
        const group = current.record.deviceGroups[msg.dev];
        if (!group) return;
        for (const shot of msg.items || []) group.screenshots.push(shot);
        return;
    }

    if (msg.type === 'commit') {
        queueWrite(msg.jobId);
    }
};
