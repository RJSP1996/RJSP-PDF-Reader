import type { RecentFileEntry } from '../types/pdf';

const DB_NAME = 'rjsp_pdf_recent_cache_v1';
const DB_VERSION = 1;
const META_STORE = 'meta';
const BLOB_STORE = 'blobs';

export const DEFAULT_RECENT_CACHE_QUOTA_MB = 100;
export const MB = 1024 * 1024;

export interface CachedRecentMeta extends RecentFileEntry {
  key: string;
  cachedBytes: number;
  isCached: boolean;
  thumbnailDataUrl?: string;
}

export interface RecentCacheStats {
  count: number;
  cachedCount: number;
  totalBytes: number;
  quotaBytes: number;
  browserUsageBytes?: number;
  browserQuotaBytes?: number;
}

export interface EvictionCandidate {
  key: string;
  cachedBytes: number;
  lastOpenedAt: string;
}

export interface EvictionPlan {
  shouldStoreBytes: boolean;
  reason?: 'too_large' | 'quota_exceeded';
  evictBlobKeys: string[];
  removeMetaKeys: string[];
  projectedTotalBytes: number;
}

export function makeRecentDocKey(fileName: string, filePath?: string): string {
  const normalizedPath = filePath?.trim();
  if (normalizedPath) {
    return `path:${normalizedPath}`;
  }
  return `name:${fileName.trim().toLowerCase()}`;
}

export function getMaxSingleFileBytes(quotaBytes: number): number {
  return Math.max(5 * MB, Math.min(50 * MB, Math.floor(quotaBytes * 0.6)));
}

/**
 * Pure LRU eviction planner for IndexedDB recent file storage.
 * Ensures total cached PDF bytes stay within `quotaBytes` and metadata count
 * stays within `maxEntries`, while skipping raw byte storage for oversized files
 * instead of wiping out smaller recently-opened documents.
 */
export function planCacheEviction(
  existing: EvictionCandidate[],
  incomingKey: string,
  incomingByteSize: number,
  quotaBytes: number,
  maxEntries: number
): EvictionPlan {
  const safeQuota = Math.max(1 * MB, quotaBytes);
  const safeMaxEntries = Math.max(1, Math.round(maxEntries));
  const others = existing
    .filter((item) => item.key !== incomingKey)
    .sort((a, b) => {
      const ta = Date.parse(a.lastOpenedAt) || 0;
      const tb = Date.parse(b.lastOpenedAt) || 0;
      return tb - ta; // newest first
    });

  const removeMetaKeys: string[] = [];
  const keptMeta: EvictionCandidate[] = [];
  for (let i = 0; i < others.length; i++) {
    if (i < safeMaxEntries - 1) {
      keptMeta.push(others[i]);
    } else {
      removeMetaKeys.push(others[i].key);
    }
  }

  const evictBlobKeys: string[] = [...removeMetaKeys];
  const maxSingle = getMaxSingleFileBytes(safeQuota);
  const canStoreIncoming = incomingByteSize > 0 && incomingByteSize <= maxSingle;

  if (!canStoreIncoming) {
    let total = 0;
    const survivors: EvictionCandidate[] = [];
    for (const item of keptMeta) {
      if (item.cachedBytes <= 0) continue;
      if (total + item.cachedBytes <= safeQuota) {
        total += item.cachedBytes;
        survivors.push(item);
      } else {
        evictBlobKeys.push(item.key);
      }
    }
    return {
      shouldStoreBytes: false,
      reason: incomingByteSize > maxSingle ? 'too_large' : 'quota_exceeded',
      evictBlobKeys,
      removeMetaKeys,
      projectedTotalBytes: total,
    };
  }

  // Reserve room for the incoming PDF bytes, then keep newest existing blobs that fit.
  let total = incomingByteSize;
  for (const item of keptMeta) {
    if (item.cachedBytes <= 0) continue;
    if (total + item.cachedBytes <= safeQuota) {
      total += item.cachedBytes;
    } else {
      evictBlobKeys.push(item.key);
    }
  }

  return {
    shouldStoreBytes: true,
    evictBlobKeys,
    removeMetaKeys,
    projectedTotalBytes: total,
  };
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!hasIndexedDb()) {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB cache.'));
    };
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

function sortNewestFirst<T extends { lastOpenedAt: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (Date.parse(b.lastOpenedAt) || 0) - (Date.parse(a.lastOpenedAt) || 0));
}

export async function listCachedRecentMeta(): Promise<CachedRecentMeta[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openDb();
    const tx = db.transaction(META_STORE, 'readonly');
    const items = await idbRequest(tx.objectStore(META_STORE).getAll());
    await idbTxDone(tx);
    return sortNewestFirst((items as CachedRecentMeta[]) || []);
  } catch {
    return [];
  }
}

export interface PutCachedResult {
  items: CachedRecentMeta[];
  storedBytes: boolean;
  skipReason?: 'too_large' | 'quota_exceeded' | 'unavailable';
  stats: RecentCacheStats;
}

export async function putCachedRecentPdf(
  entry: RecentFileEntry,
  bytes: Uint8Array | null,
  thumbnailDataUrl: string | undefined,
  options: { quotaMb?: number; maxEntries?: number } = {}
): Promise<PutCachedResult> {
  const quotaBytes = Math.max(25, Math.min(500, options.quotaMb ?? DEFAULT_RECENT_CACHE_QUOTA_MB)) * MB;
  const maxEntries = Math.max(3, Math.min(30, Math.round(options.maxEntries ?? 12)));
  const key = entry.cacheKey || makeRecentDocKey(entry.fileName, entry.filePath);

  if (!hasIndexedDb()) {
    return {
      items: [],
      storedBytes: false,
      skipReason: 'unavailable',
      stats: { count: 0, cachedCount: 0, totalBytes: 0, quotaBytes },
    };
  }

  try {
    const db = await openDb();
    const existing = await listCachedRecentMeta();
    const prev = existing.find((item) => item.key === key);
    const incomingSize = bytes ? bytes.byteLength : 0;

    const plan = planCacheEviction(existing, key, incomingSize, quotaBytes, maxEntries);
    const shouldStore = Boolean(bytes && plan.shouldStoreBytes);

    const record: CachedRecentMeta = {
      ...entry,
      key,
      cacheKey: key,
      thumbnailDataUrl: thumbnailDataUrl ?? prev?.thumbnailDataUrl,
      cachedBytes: shouldStore ? incomingSize : 0,
      isCached: shouldStore,
    };

    const writeOnce = async (storeBlob: boolean, extraEvictKeys: string[] = []) => {
      const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
      const metaStore = tx.objectStore(META_STORE);
      const blobStore = tx.objectStore(BLOB_STORE);

      for (const rmKey of plan.removeMetaKeys) {
        metaStore.delete(rmKey);
      }

      const evictSet = new Set([...plan.evictBlobKeys, ...extraEvictKeys]);
      for (const evKey of evictSet) {
        blobStore.delete(evKey);
        if (!plan.removeMetaKeys.includes(evKey) && evKey !== key) {
          const old = existing.find((item) => item.key === evKey);
          if (old && old.isCached) {
            metaStore.put({ ...old, isCached: false, cachedBytes: 0 });
          }
        }
      }

      if (storeBlob && bytes) {
        const bufferCopy = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ) as ArrayBuffer;
        blobStore.put(bufferCopy, key);
        metaStore.put(record);
      } else {
        blobStore.delete(key);
        metaStore.put({ ...record, isCached: false, cachedBytes: 0 });
      }

      await idbTxDone(tx);
    };

    try {
      await writeOnce(shouldStore);
    } catch (err: any) {
      if (shouldStore && (err?.name === 'QuotaExceededError' || err?.code === 22)) {
        // Retry once by evicting all older cached PDFs; if still full, store metadata/thumbnail only.
        const allOtherKeys = existing.filter((item) => item.key !== key).map((item) => item.key);
        try {
          await writeOnce(true, allOtherKeys);
        } catch {
          await writeOnce(false, allOtherKeys);
          const items = await listCachedRecentMeta();
          return {
            items,
            storedBytes: false,
            skipReason: 'quota_exceeded',
            stats: await getRecentCacheStats(quotaBytes),
          };
        }
      } else {
        throw err;
      }
    }

    const items = await listCachedRecentMeta();
    const stats = await getRecentCacheStats(quotaBytes);
    return {
      items,
      storedBytes: shouldStore,
      skipReason: shouldStore ? undefined : plan.reason,
      stats,
    };
  } catch {
    return {
      items: [],
      storedBytes: false,
      skipReason: 'unavailable',
      stats: { count: 0, cachedCount: 0, totalBytes: 0, quotaBytes },
    };
  }
}

export async function getCachedRecentPdfBytes(key: string): Promise<{
  bytes: Uint8Array;
  meta: CachedRecentMeta | null;
} | null> {
  if (!hasIndexedDb()) return null;
  try {
    const db = await openDb();
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    const metaStore = tx.objectStore(META_STORE);
    const blobStore = tx.objectStore(BLOB_STORE);

    const [blob, meta] = await Promise.all([
      idbRequest(blobStore.get(key)) as Promise<ArrayBuffer | undefined>,
      idbRequest(metaStore.get(key)) as Promise<CachedRecentMeta | undefined>,
    ]);

    if (!blob) {
      if (meta && meta.isCached) {
        metaStore.put({ ...meta, isCached: false, cachedBytes: 0 });
      }
      await idbTxDone(tx);
      return null;
    }

    const updatedMeta: CachedRecentMeta | null = meta
      ? { ...meta, lastOpenedAt: new Date().toISOString(), isCached: true, cachedBytes: blob.byteLength }
      : null;
    if (updatedMeta) {
      metaStore.put(updatedMeta);
    }
    await idbTxDone(tx);

    return {
      bytes: new Uint8Array(blob),
      meta: updatedMeta,
    };
  } catch {
    return null;
  }
}

export async function updateCachedRecentLastPage(key: string, page: number): Promise<void> {
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    const tx = db.transaction(META_STORE, 'readwrite');
    const store = tx.objectStore(META_STORE);
    const existing = (await idbRequest(store.get(key))) as CachedRecentMeta | undefined;
    if (existing && existing.lastPage !== page) {
      store.put({ ...existing, lastPage: page });
    }
    await idbTxDone(tx);
  } catch {
    // Ignore non-critical page sync failures
  }
}

export async function removeCachedRecentFile(key: string): Promise<void> {
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    tx.objectStore(META_STORE).delete(key);
    tx.objectStore(BLOB_STORE).delete(key);
    await idbTxDone(tx);
  } catch {
    // Ignore
  }
}

export async function clearRecentFilesCache(keepMeta = true): Promise<void> {
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    const metaStore = tx.objectStore(META_STORE);
    const blobStore = tx.objectStore(BLOB_STORE);
    blobStore.clear();
    if (keepMeta) {
      const all = (await idbRequest(metaStore.getAll())) as CachedRecentMeta[];
      for (const item of all || []) {
        metaStore.put({ ...item, isCached: false, cachedBytes: 0 });
      }
    } else {
      metaStore.clear();
    }
    await idbTxDone(tx);
  } catch {
    // Ignore
  }
}

export async function getRecentCacheStats(quotaBytes = DEFAULT_RECENT_CACHE_QUOTA_MB * MB): Promise<RecentCacheStats> {
  const items = await listCachedRecentMeta();
  let cachedCount = 0;
  let totalBytes = 0;
  for (const item of items) {
    if (item.isCached && item.cachedBytes > 0) {
      cachedCount++;
      totalBytes += item.cachedBytes;
    }
  }

  let browserUsageBytes: number | undefined;
  let browserQuotaBytes: number | undefined;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') browserUsageBytes = est.usage;
      if (typeof est.quota === 'number') browserQuotaBytes = est.quota;
    } catch {
      // Optional browser API
    }
  }

  return {
    count: items.length,
    cachedCount,
    totalBytes,
    quotaBytes,
    browserUsageBytes,
    browserQuotaBytes,
  };
}
