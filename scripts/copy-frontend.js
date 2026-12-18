const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Keep the contract engine bundle fresh for release builds (cheap + deterministic).
const build = spawnSync(process.execPath, [path.join(__dirname, 'build-contract-engine.mjs')], { stdio: 'inherit' });
if (build.status !== 0) {
    console.error('contract engine bundle build failed');
    process.exit(build.status ?? 1);
}

const src = process.cwd();
const dest = path.join(src, 'frontend-dist');
const exclude = new Set([
    'src-tauri', 'node_modules', '.git', 'dist', '.github',
    '.claude', 'frontend-dist', 'scripts', '.DS_Store'
]);

function copyDir(srcDir, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (exclude.has(entry.name)) continue;
        const s = path.join(srcDir, entry.name);
        const d = path.join(destDir, entry.name);
        if (entry.isDirectory()) {
            copyDir(s, d);
        } else {
            fs.copyFileSync(s, d);
        }
    }
}

// Clean and recreate
if (fs.existsSync(dest)) {
    fs.rmSync(dest, { recursive: true });
}
copyDir(src, dest);

// Clean stale dmg staging files left by failed runs — they make the
// next dmg bundling fail.
const dmgDir = path.join(src, 'src-tauri', 'target', 'release', 'bundle', 'dmg');
if (fs.existsSync(dmgDir)) {
    for (const f of fs.readdirSync(dmgDir)) {
        if (f.startsWith('rw.') && f.endsWith('.dmg')) {
            fs.rmSync(path.join(dmgDir, f), { force: true });
        }
    }
}

// Force a rebuild of the app crate so Tauri re-embeds the frontend assets.
// Incremental cargo builds otherwise *randomly* keep serving stale embedded
// assets, which renders as a blank window (observed repeatedly). Cleaning
// only the app crate keeps all dependency caches, so this adds ~1 min.
const { execSync } = require('child_process');
const os = require('os');
const cargoCandidates = [
    process.env.CARGO,
    path.join(os.homedir(), '.cargo', 'bin', 'cargo'),
    path.join(os.homedir(), '.rustup', 'toolchains', 'stable-aarch64-apple-darwin', 'bin', 'cargo'),
];
const cargo = cargoCandidates.find(c => c && fs.existsSync(c));
if (cargo) {
    try {
        execSync(`"${cargo}" clean -p deerworks --manifest-path "${path.join(src, 'src-tauri', 'Cargo.toml')}"`, { stdio: 'ignore' });
        console.log('Cleaned deerworks crate to force asset re-embedding');
    } catch (e) {
        console.warn('cargo clean -p failed, falling back to touching build.rs:', e.message);
        fs.utimesSync(path.join(src, 'src-tauri', 'build.rs'), new Date(), new Date());
    }
} else {
    console.warn('cargo not found — run npm run tauri:build with cargo on PATH');
}
console.log('Frontend assets copied to frontend-dist/');
