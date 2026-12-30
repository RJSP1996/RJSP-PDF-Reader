import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function readBuildKitManifest(): { fileName: string; byteLength: number; [key: string]: unknown } | null {
  const candidates = [
    path.join(ROOT, 'public/downloads/build-kit-manifest.json'),
    path.join(ROOT, 'dist/downloads/build-kit-manifest.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch {
        // Continue to next candidate
      }
    }
  }
  return null;
}

function resolveBuildKitZipPath(fileName: string): string | null {
  const safeName = path.basename(fileName);
  const candidates = [
    path.join(ROOT, 'public/downloads', safeName),
    path.join(ROOT, 'dist/downloads', safeName),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      return p;
    }
  }
  return null;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // Manifest endpoint for exact Build Kit metadata & checksum
  app.get('/api/build-kit/manifest', (_req, res) => {
    const manifest = readBuildKitManifest();
    if (!manifest) {
      res.status(404).json({ error: 'Build Kit manifest not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(manifest);
  });

  // Verified binary download endpoint — guarantees real ZIP headers & never falls back to index.html
  app.get('/api/build-kit', (_req, res) => {
    const manifest = readBuildKitManifest();
    const fileName = manifest?.fileName || 'RJSP-PDF-Reader-Build-Kit-v1.9.0.zip';
    const zipPath = resolveBuildKitZipPath(fileName);
    if (!zipPath) {
      res.status(404).json({ error: `Build Kit archive "${fileName}" not found on server.` });
      return;
    }
    const stat = fs.statSync(zipPath);
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(fileName)}"`);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const stream = fs.createReadStream(zipPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to stream Build Kit archive.' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  // Explicit MIME & 404 guard for /downloads/* so missing files never return SPA HTML
  app.get('/downloads/:file', (req, res) => {
    const safeName = path.basename(String(req.params.file || ''));
    const fullPath = resolveBuildKitZipPath(safeName);
    if (!fullPath) {
      res.status(404).json({ error: `Download "${safeName}" not found.` });
      return;
    }
    const stat = fs.statSync(fullPath);
    const isZip = safeName.toLowerCase().endsWith('.zip');
    res.setHeader('Content-Type', isZip ? 'application/zip' : 'application/json; charset=utf-8');
    if (isZip) {
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    }
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(fullPath).pipe(res);
  });

  // Return JSON 404 for unknown /api/* routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (isProduction) {
    const distDir = path.join(ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RJSP PDF Reader server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
