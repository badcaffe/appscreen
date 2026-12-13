// In-memory fs adapter over a flat project file map. Used by the browser
// bundle to validate a package before writing it to disk (and by tests).
// `files` maps POSIX project-relative paths to a text string, a plain
// object (JSON document, stringified transparently) or a Uint8Array
// (images).
//
// digestHex uses the async Web Crypto API, which exists in Node >= 19 and
// in browsers/WKWebView, keeping the adapter portable to both hosts.

import { posixJoin, posixDirname } from '../posix-path.mjs';


export function createMemoryAdapter(rootDir, files) {
    const map = new Map(); // normalized POSIX relPath -> string | Uint8Array
    for (const [rel, content] of Object.entries(files || {})) {
        map.set(rel.replace(/^\.\//, ''), content);
    }

    function toRel(p) {
        let rel = p;
        if (rootDir && rel.startsWith(rootDir)) {
            rel = rel.slice(rootDir.length);
        }
        return rel.replace(/^\/+/, '');
    }

    return {
        join: (a, b) => posixJoin(a, b),
        dirname: (p) => posixDirname(p),
        async listDir(p) {
            const prefix = toRel(p) === '' ? '' : toRel(p) + '/';
            const names = new Map(); // name -> isDir
            for (const rel of map.keys()) {
                if (!rel.startsWith(prefix)) continue;
                const rest = rel.slice(prefix.length);
                if (rest === '') continue;
                const slash = rest.indexOf('/');
                if (slash === -1) names.set(rest, false);
                else names.set(rest.slice(0, slash), true);
            }
            return [...names.entries()]
                .sort((a, b) => a[0] < b[0] ? -1 : 1)
                .map(([name, isDir]) => ({ name, isDir }));
        },
        async readText(p) {
            const c = map.get(toRel(p));
            if (c === undefined) throw new Error(`no such file: ${toRel(p)}`);
            return typeof c === 'string' ? c : JSON.stringify(c);
        },
        async readBytes(p) {
            const c = map.get(toRel(p));
            if (c === undefined) throw new Error(`no such file: ${toRel(p)}`);
            if (typeof c === 'string') return new TextEncoder().encode(c);
            return c;
        },
        async isFile(p) {
            return map.has(toRel(p));
        },
        async realpath(p) {
            if (map.has(toRel(p)) || map.has(toRel(p) + '/manifest.json')) return p;
            // Directories are implicit; accept them if any child exists.
            const prefix = toRel(p) === '' ? '' : toRel(p) + '/';
            for (const rel of map.keys()) {
                if (rel.startsWith(prefix)) return p;
            }
            throw new Error(`no such path: ${p}`);
        },
        async digestHex(bytes) {
            const subtle = globalThis.crypto.subtle;
            const digest = await subtle.digest('SHA-256', bytes);
            return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
        }
    };
}
