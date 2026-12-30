import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const versionInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
const OUT_DIR = path.join(ROOT, 'public/downloads');
const OUT_ZIP = path.join(OUT_DIR, `RJSP-PDF-Reader-Build-Kit-v${versionInfo.version}.zip`);

fs.mkdirSync(OUT_DIR, { recursive: true });
if (fs.existsSync(OUT_ZIP)) fs.unlinkSync(OUT_ZIP);

// Collect all Build Kit files cleanly using Python zipfile (always available on container)
const pyScript = `
import os, zipfile

root = ${JSON.stringify(ROOT)}
out_zip = ${JSON.stringify(OUT_ZIP)}

include_files = [
    'package.json',
    'package-lock.json',
    'version.json',
    'index.html',
    'metadata.json',
    'tsconfig.json',
    'vite.config.ts',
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

with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for rel in include_files + public_root_files:
        full = os.path.join(root, rel)
        if os.path.isfile(full):
            zf.write(full, os.path.join('RJSP-PDF-Reader-Build-Kit', rel))

    for d in include_dirs:
        full_dir = os.path.join(root, d)
        if not os.path.isdir(full_dir):
            continue
        for dirpath, dirnames, filenames in os.walk(full_dir):
            dirnames[:] = [dn for dn in dirnames if dn not in ('node_modules', '.git', '.playwright-cli', 'downloads')]
            for fn in filenames:
                fp = os.path.join(dirpath, fn)
                rel = os.path.relpath(fp, root)
                zf.write(fp, os.path.join('RJSP-PDF-Reader-Build-Kit', rel))

print(f"Packaged {out_zip} ({os.path.getsize(out_zip)} bytes)")
`;

execFileSync('python3', ['-c', pyScript], { stdio: 'inherit' });
