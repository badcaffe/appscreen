// Browser fs adapter over Tauri commands (contract-engine.js). Mirrors the
// adapter contract of src/adapters/node-fs.mjs so the same engine code
// validates packages in WKWebView and in Node tests.
//
// Commands used (src-tauri/src/lib.rs):
//   list_dir(path) -> [{name, isDir}]
//   read_project_file(path) -> string
//   read_binary_file(path) -> ArrayBuffer
//   path_is_file(path) -> boolean
//   canonicalize_path(path) -> string

export function createTauriAdapter(rootDir, invoke) {
    const call = invoke || ((cmd, args) => window.__TAURI__.core.invoke(cmd, args));

    return {
        join: (a, b) => a.endsWith('/') ? a + b : a + '/' + b,
        dirname: (p) => {
            const i = p.lastIndexOf('/');
            return i <= 0 ? '/' : p.slice(0, i);
        },
        async listDir(p) {
            return await call('list_dir', { path: p });
        },
        async readText(p) {
            return await call('read_project_file', { path: p });
        },
        async readBytes(p) {
            return new Uint8Array(await call('read_binary_file', { path: p }));
        },
        async isFile(p) {
            return await call('path_is_file', { path: p });
        },
        async realpath(p) {
            return await call('canonicalize_path', { path: p });
        },
        async digestHex(bytes) {
            const digest = await crypto.subtle.digest('SHA-256', bytes);
            return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
        }
    };
}
