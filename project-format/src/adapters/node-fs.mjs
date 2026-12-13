// Node host fs adapter. The contract engine never touches node:fs
// directly — hosts inject an adapter so the same implementation runs in
// Node (tests) and in WKWebView over Tauri commands (contract-engine.js).
//
// Adapter contract:
//   join(a, b) -> string            path composition
//   dirname(p) -> string
//   async listDir(p) -> [{name, isDir}]   deterministic (sorted)
//   async readText(p) -> string
//   async readBytes(p) -> Uint8Array
//   async isFile(p) -> boolean      false when missing
//   async realpath(p) -> string     throws when missing
//   async digestHex(bytes) -> string   sha256 hex

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const nodeFsAdapter = {
    join: (...parts) => path.join(...parts),
    dirname: (p) => path.dirname(p),
    async listDir(p) {
        return fs.readdirSync(p, { withFileTypes: true })
            .sort((a, b) => a.name < b.name ? -1 : 1)
            .map(e => ({ name: e.name, isDir: e.isDirectory() }));
    },
    async readText(p) {
        return fs.readFileSync(p, 'utf8');
    },
    async readBytes(p) {
        return fs.readFileSync(p);
    },
    async isFile(p) {
        try {
            return fs.statSync(p).isFile();
        } catch {
            return false;
        }
    },
    async realpath(p) {
        return fs.realpathSync(p);
    },
    async digestHex(bytes) {
        return crypto.createHash('sha256').update(bytes).digest('hex');
    }
};
