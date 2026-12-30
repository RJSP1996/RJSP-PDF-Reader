import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MB,
  getMaxSingleFileBytes,
  makeRecentDocKey,
  planCacheEviction,
} from './recentFilesCache';

test('makeRecentDocKey prefers trimmed filePath and normalizes fileName case', () => {
  assert.equal(makeRecentDocKey('Report.pdf', '  C:\\Docs\\Report.pdf  '), 'path:C:\\Docs\\Report.pdf');
  assert.equal(makeRecentDocKey('  My Report.PDF '), 'name:my report.pdf');
  assert.equal(makeRecentDocKey('my report.pdf'), 'name:my report.pdf');
});

test('planCacheEviction stores incoming file without eviction when within quota', () => {
  const plan = planCacheEviction(
    [
      { key: 'name:a.pdf', cachedBytes: 10 * MB, lastOpenedAt: '2026-12-01T10:00:00Z' },
      { key: 'name:b.pdf', cachedBytes: 15 * MB, lastOpenedAt: '2026-12-02T10:00:00Z' },
    ],
    'name:c.pdf',
    20 * MB,
    100 * MB,
    12
  );

  assert.equal(plan.shouldStoreBytes, true);
  assert.deepEqual(plan.evictBlobKeys, []);
  assert.deepEqual(plan.removeMetaKeys, []);
  assert.equal(plan.projectedTotalBytes, 45 * MB);
});

test('planCacheEviction evicts oldest cached blobs first when quota would be exceeded', () => {
  const plan = planCacheEviction(
    [
      { key: 'name:oldest.pdf', cachedBytes: 25 * MB, lastOpenedAt: '2026-12-01T10:00:00Z' },
      { key: 'name:middle.pdf', cachedBytes: 20 * MB, lastOpenedAt: '2026-12-02T10:00:00Z' },
      { key: 'name:newest.pdf', cachedBytes: 15 * MB, lastOpenedAt: '2026-12-03T10:00:00Z' },
    ],
    'name:incoming.pdf',
    20 * MB,
    60 * MB,
    12
  );

  assert.equal(plan.shouldStoreBytes, true);
  assert.deepEqual(plan.evictBlobKeys, ['name:oldest.pdf']);
  assert.deepEqual(plan.removeMetaKeys, []);
  assert.equal(plan.projectedTotalBytes, 55 * MB);
});

test('planCacheEviction skips storing oversized single PDF without wiping smaller entries', () => {
  const quota = 50 * MB;
  const maxSingle = getMaxSingleFileBytes(quota);
  const plan = planCacheEviction(
    [
      { key: 'name:small1.pdf', cachedBytes: 8 * MB, lastOpenedAt: '2026-12-01T10:00:00Z' },
      { key: 'name:small2.pdf', cachedBytes: 12 * MB, lastOpenedAt: '2026-12-02T10:00:00Z' },
    ],
    'name:huge.pdf',
    maxSingle + 1,
    quota,
    12
  );

  assert.equal(plan.shouldStoreBytes, false);
  assert.equal(plan.reason, 'too_large');
  assert.deepEqual(plan.evictBlobKeys, []);
  assert.equal(plan.projectedTotalBytes, 20 * MB);
});

test('planCacheEviction removes metadata and blobs beyond maxEntries', () => {
  const plan = planCacheEviction(
    [
      { key: 'name:1.pdf', cachedBytes: 1 * MB, lastOpenedAt: '2026-12-01T00:00:00Z' },
      { key: 'name:2.pdf', cachedBytes: 1 * MB, lastOpenedAt: '2026-12-02T00:00:00Z' },
      { key: 'name:3.pdf', cachedBytes: 1 * MB, lastOpenedAt: '2026-12-03T00:00:00Z' },
    ],
    'name:4.pdf',
    1 * MB,
    50 * MB,
    3
  );

  assert.equal(plan.shouldStoreBytes, true);
  assert.deepEqual(plan.removeMetaKeys, ['name:1.pdf']);
  assert.deepEqual(plan.evictBlobKeys, ['name:1.pdf']);
  assert.equal(plan.projectedTotalBytes, 3 * MB);
});

test('planCacheEviction replaces existing key without double counting its previous size', () => {
  const plan = planCacheEviction(
    [
      { key: 'name:same.pdf', cachedBytes: 30 * MB, lastOpenedAt: '2026-12-01T00:00:00Z' },
      { key: 'name:other.pdf', cachedBytes: 20 * MB, lastOpenedAt: '2026-12-02T00:00:00Z' },
    ],
    'name:same.pdf',
    25 * MB,
    50 * MB,
    12
  );

  assert.equal(plan.shouldStoreBytes, true);
  assert.deepEqual(plan.evictBlobKeys, []);
  assert.equal(plan.projectedTotalBytes, 45 * MB);
});
