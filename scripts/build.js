#!/usr/bin/env node
// Build script — no external dependencies required.
// Usage:
//   node scripts/build.js          → build only
//   node scripts/build.js --pack   → build + create .zip files

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PACK = process.argv.includes('--pack');

// ── PNG icon generation (pure Node.js, no canvas dependency) ───────────────

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c;
    }
    return t;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len  = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeB   = Buffer.from(type, 'ascii');
    const crcBuf  = Buffer.concat([typeB, data]);
    const crcVal  = Buffer.alloc(4);
    crcVal.writeUInt32BE(crc32(crcBuf), 0);
    return Buffer.concat([len, typeB, data, crcVal]);
}

function makePng(size, r, g, b) {
    const sig  = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB

    // Build raw pixel rows: filter-byte(0) + R G B per pixel
    const row = Buffer.alloc(1 + size * 3);
    row[0] = 0;
    for (let x = 0; x < size; x++) {
        row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b;
    }
    const raw  = Buffer.concat(Array.from({ length: size }, () => row));
    const idat = zlib.deflateSync(raw);

    return Buffer.concat([
        sig,
        chunk('IHDR', ihdr),
        chunk('IDAT', idat),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

// ── File copying utilities ─────────────────────────────────────────────────

function copyDir(src, dest, excludes = []) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        if (excludes.includes(entry.name)) continue;
        const srcPath  = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDir(srcPath, destPath, excludes);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

// ── Zip utilities (for --pack) ─────────────────────────────────────────────

function zipDir(dir, outFile) {
    // Simple zip using Node's child_process + system zip
    const { execSync } = require('child_process');
    const rel = path.relative(path.dirname(dir), dir);
    try {
        execSync(`cd "${path.dirname(dir)}" && zip -r "${outFile}" "${rel}"`, { stdio: 'pipe' });
        console.log(`  Packed → ${outFile}`);
    } catch (e) {
        console.error('  zip failed (is "zip" installed?)', e.message);
    }
}

// ── Build ──────────────────────────────────────────────────────────────────

const EXCLUDE_FROM_COPY = [
    'dist', 'node_modules', 'scripts', '.git', '.gitignore',
    'package.json', 'manifest.firefox.json',
];

function build(browser) {
    const dest = path.join(DIST, browser);
    console.log(`Building ${browser} → ${dest}`);

    // Copy everything except excluded items
    copyDir(ROOT, dest, EXCLUDE_FROM_COPY);

    // Generate icons (house-blue: rgb(37, 99, 235))
    const iconsDir = path.join(dest, 'icons');
    fs.mkdirSync(iconsDir, { recursive: true });
    for (const size of [16, 48, 128]) {
        fs.writeFileSync(path.join(iconsDir, `icon-${size}.png`), makePng(size, 37, 99, 235));
    }
    console.log('  Icons generated');

    // For Firefox: merge manifest.firefox.json into manifest.json
    if (browser === 'firefox') {
        const base    = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
        const overlay = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.firefox.json'), 'utf8'));
        const merged  = deepMerge(base, overlay);
        fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(merged, null, 2));
        console.log('  Firefox manifest merged');
    }

    if (PACK) {
        const zipName = path.join(DIST, `luan-immo-${browser}.zip`);
        if (fs.existsSync(zipName)) fs.unlinkSync(zipName);
        zipDir(dest, zipName);
    }

    console.log(`  Done\n`);
}

function deepMerge(target, source) {
    const out = { ...target };
    for (const [k, v] of Object.entries(source)) {
        out[k] = (v && typeof v === 'object' && !Array.isArray(v) && target[k])
            ? deepMerge(target[k], v)
            : v;
    }
    return out;
}

// ── Main ───────────────────────────────────────────────────────────────────

fs.rmSync(DIST, { recursive: true, force: true });
build('chrome');
build('firefox');
console.log('Build complete.');
if (PACK) console.log(`Packages in ${DIST}/`);
