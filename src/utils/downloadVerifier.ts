import buildKitInfo from '../data/buildKitInfo.json';

export interface BuildKitManifest {
  fileName: string;
  version: string;
  build: string;
  byteLength: number;
  uncompressedBytes: number;
  fileCount: number;
  sha256: string;
  builtAt: string;
  contents: string[];
}

export const BUILD_KIT_MANIFEST: BuildKitManifest = buildKitInfo;

export const MIN_BUILD_KIT_BYTES = 100_000;

export function hasZipMagicHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export function looksLikeHtmlPayload(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 256);
  let head = '';
  for (let i = 0; i < sampleLen; i++) {
    head += String.fromCharCode(bytes[i]);
  }
  const normalized = head.trimStart().toLowerCase();
  return (
    normalized.startsWith('<!doctype') ||
    normalized.startsWith('<html') ||
    normalized.startsWith('<!--')
  );
}

export function formatArchiveSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateBuildKitArchive(
  bytes: Uint8Array,
  expectedMinBytes = MIN_BUILD_KIT_BYTES
): { ok: true } | { ok: false; reason: string } {
  if (bytes.length === 0) {
    return { ok: false, reason: 'Received an empty response (0 bytes).' };
  }
  if (looksLikeHtmlPayload(bytes)) {
    return {
      ok: false,
      reason: `Server returned an HTML page (${formatArchiveSize(bytes.length)}) instead of the ZIP archive.`,
    };
  }
  if (!hasZipMagicHeader(bytes)) {
    return {
      ok: false,
      reason: `Response is not a valid ZIP archive (${formatArchiveSize(bytes.length)}).`,
    };
  }
  if (bytes.length < expectedMinBytes) {
    return {
      ok: false,
      reason: `Archive is incomplete (${formatArchiveSize(bytes.length)}, expected at least ${formatArchiveSize(expectedMinBytes)}).`,
    };
  }
  return { ok: true };
}

export interface BuildKitDownloadResult {
  blob: Blob;
  byteLength: number;
  sourceUrl: string;
  fileName: string;
}

export async function fetchVerifiedBuildKit(
  manifest: BuildKitManifest = BUILD_KIT_MANIFEST,
  onProgress?: (loadedBytes: number, totalBytes: number) => void
): Promise<BuildKitDownloadResult> {
  const candidates = [
    './api/build-kit',
    `/api/build-kit`,
    `./downloads/${manifest.fileName}`,
    `/downloads/${manifest.fileName}`,
  ];

  const expectedTotal = manifest.byteLength || 0;
  const minAccepted = Math.max(MIN_BUILD_KIT_BYTES, Math.floor(expectedTotal * 0.85));
  const errors: string[] = [];

  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/zip, application/octet-stream;q=0.9, */*;q=0.1',
        },
      });

      if (!res.ok) {
        errors.push(`${url} returned HTTP ${res.status}`);
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        errors.push(`${url} returned text/html instead of a ZIP file`);
        continue;
      }

      const headerLen = Number.parseInt(res.headers.get('content-length') || '0', 10);
      const total = headerLen > 0 ? headerLen : expectedTotal;

      let bytes: Uint8Array;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            onProgress?.(loaded, total);
          }
        }
        bytes = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
      } else {
        const buf = await res.arrayBuffer();
        bytes = new Uint8Array(buf);
        onProgress?.(bytes.byteLength, total);
      }

      const check = validateBuildKitArchive(bytes, minAccepted);
      if (!check.ok) {
        errors.push(`${url}: ${check.reason}`);
        continue;
      }

      return {
        blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' }),
        byteLength: bytes.byteLength,
        sourceUrl: url,
        fileName: manifest.fileName,
      };
    } catch (err: any) {
      errors.push(`${url}: ${err?.message || 'network error'}`);
    }
  }

  throw new Error(
    `Unable to verify the Build Kit ZIP download (${errors[0] || 'unknown error'}).`
  );
}
