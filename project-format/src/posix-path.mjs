// POSIX path helpers shared by the portable engine modules (the browser
// bundle has no node:path; Tauri roots use '/' separators).

export function posixJoin(a, b) {
    if (!a || a === '.') return b;
    return a.endsWith('/') ? a + b : a + '/' + b;
}

export function posixDirname(p) {
    const i = p.lastIndexOf('/');
    return i <= 0 ? '.' : p.slice(0, i);
}

export function posixBasename(p) {
    const i = p.lastIndexOf('/');
    return i === -1 ? p : p.slice(i + 1);
}

export function posixNormalize(p) {
    const out = [];
    for (const part of p.split('/')) {
        if (part === '' || part === '.') continue;
        out.push(part);
    }
    return out.join('/');
}
