import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const versionInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
const OUT_DIR = path.join(ROOT, 'public/downloads');
const FILE_NAME = `RJSP-PDF-Reader-Build-Kit-v${versionInfo.version}.zip`;
const OUT_ZIP = path.join(OUT_DIR, FILE_NAME);
const MANIFEST_PUBLIC = path.join(OUT_DIR, 'build-kit-manifest.json');
const MANIFEST_SRC_DIR = path.join(ROOT, 'src/data');
const MANIFEST_SRC = path.join(MANIFEST_SRC_DIR, 'buildKitInfo.json');
const DIST_DOWNLOADS = path.join(ROOT, 'dist/downloads');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(MANIFEST_SRC_DIR, { recursive: true });
if (fs.existsSync(OUT_ZIP)) fs.unlinkSync(OUT_ZIP);

// Ensure pdfjs offline resources (including wasm & image_decoders) exist before zipping
for (const folder of ['cmaps', 'standard_fonts', 'iccs', 'wasm', 'image_decoders']) {
  const src = path.join(ROOT, 'node_modules/pdfjs-dist', folder);
  const dest = path.join(ROOT, 'public/pdfjs', folder);
  if (fs.existsSync(src) && !fs.existsSync(dest)) {
    fs.cpSync(src, dest, { recursive: true, force: true });
  }
}

// Package complete Build Kit cleanly using Python zipfile (excludes node_modules, .git, .playwright-cli, downloads)
const pyScript = `
import json, os, zipfile

root = ${JSON.stringify(ROOT)}
out_zip = ${JSON.stringify(OUT_ZIP)}

include_files = [
    'package.json',
    'package-lock.json',
    'bun.lock',
    'version.json',
    'index.html',
    'metadata.json',
    'tsconfig.json',
    'vite.config.ts',
    'server.ts',
    'README.md',
    'FEATURES.md',
    'SHORTCUTS.md',
]

include_dirs = [
    'src',
    'desktop',
    'build-kit',
    'dist',
    'public/pdfjs',
    'public/samples',
]

public_root_files = [
    'public/icon.svg',
    'public/icon-256.png',
    'public/favicon.ico',
]

file_count = 0
uncompressed = 0

with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    seen = set()
    for rel in include_files + public_root_files:
        full = os.path.join(root, rel)
        if os.path.isfile(full) and rel not in seen:
            seen.add(rel)
            zf.write(full, os.path.join('RJSP-PDF-Reader-Build-Kit', rel))
            file_count += 1
            uncompressed += os.path.getsize(full)

    for d in include_dirs:
        full_dir = os.path.join(root, d)
        if not os.path.isdir(full_dir):
            continue
        for dirpath, dirnames, filenames in os.walk(full_dir):
            dirnames[:] = sorted([
                dn for dn in dirnames
                if dn not in ('node_modules', '.git', '.playwright-cli', 'downloads', 'release')
            ])
            for fn in sorted(filenames):
                fp = os.path.join(dirpath, fn)
                rel = os.path.relpath(fp, root)
                if rel in seen:
                    continue
                seen.add(rel)
                zf.write(fp, os.path.join('RJSP-PDF-Reader-Build-Kit', rel))
                file_count += 1
                uncompressed += os.path.getsize(fp)

# Integrity check: read back and verify CRC
with zipfile.ZipFile(out_zip, 'r') as zf:
    bad = zf.testzip()
    if bad is not None:
        raise RuntimeError(f"ZIP CRC error in {bad}")

print(json.dumps({"fileCount": file_count, "uncompressedBytes": uncompressed}))
`;

const statsRaw = execFileSync('python3', ['-c', pyScript], { encoding: 'utf8' }).trim();
const stats = JSON.parse(statsRaw.split('\n').pop() || '{}');

const zipBytes = fs.readFileSync(OUT_ZIP);
if (zipBytes.length < 100_000) {
  throw new Error(`Build Kit archive unexpectedly small (${zipBytes.length} bytes).`);
}
if (zipBytes[0] !== 0x50 || zipBytes[1] !== 0x4b || zipBytes[2] !== 0x03 || zipBytes[3] !== 0x04) {
  throw new Error('Build Kit archive failed PK ZIP magic header check.');
}

const sha256 = crypto.createHash('sha256').update(zipBytes).digest('hex');

const manifest = {
  fileName: FILE_NAME,
  version: versionInfo.version,
  build: versionInfo.build,
  byteLength: zipBytes.length,
  uncompressedBytes: stats.uncompressedBytes ?? 0,
  fileCount: stats.fileCount ?? 0,
  sha256,
  builtAt: new Date().toISOString(),
  contents: [
    'src/ (shared React + TypeScript UI & PDF engine)',
    'dist/ (compiled production frontend & bundled offline fonts)',
    'desktop/ (Electron Windows wrapper & NSIS/Portable builder config)',
    'build-kit/ (Windows .bat/.ps1 build scripts & multi-res .ico icons)',
    'public/pdfjs/ (offline CMaps, standard fonts, ICC profiles, WASM decoders)',
    'public/samples/ (sample PDFs) & documentation (README, FEATURES, SHORTCUTS)',
  ],
};

fs.writeFileSync(MANIFEST_PUBLIC, JSON.stringify(manifest, null, 2), 'utf8');
fs.writeFileSync(MANIFEST_SRC, JSON.stringify(manifest, null, 2), 'utf8');

// Mirror into dist/downloads if dist already exists so runtime server & static dist always match
if (fs.existsSync(path.join(ROOT, 'dist'))) {
  fs.mkdirSync(DIST_DOWNLOADS, { recursive: true });
  fs.copyFileSync(OUT_ZIP, path.join(DIST_DOWNLOADS, FILE_NAME));
  fs.copyFileSync(MANIFEST_PUBLIC, path.join(DIST_DOWNLOADS, 'build-kit-manifest.json'));
}

console.log(
  `Packaged ${FILE_NAME}: ${(zipBytes.length / (1024 * 1024)).toFixed(2)} MB (${zipBytes.length} bytes), ${manifest.fileCount} files, SHA-256 ${sha256.slice(0, 12)}...`
);
