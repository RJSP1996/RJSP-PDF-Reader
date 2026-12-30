import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatArchiveSize,
  hasZipMagicHeader,
  looksLikeHtmlPayload,
  validateBuildKitArchive,
} from './downloadVerifier';

test('hasZipMagicHeader detects PK local file header correctly', () => {
  const validZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  assert.equal(hasZipMagicHeader(validZip), true);

  const invalid = new Uint8Array([0x3c, 0x21, 0x64, 0x6f]);
  assert.equal(hasZipMagicHeader(invalid), false);
});

test('looksLikeHtmlPayload detects HTML fallback pages', () => {
  const htmlBytes = new TextEncoder().encode('<!doctype html><html><head><title>Login</title>');
  assert.equal(looksLikeHtmlPayload(htmlBytes), true);

  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
  assert.equal(looksLikeHtmlPayload(zipBytes), false);
});

test('validateBuildKitArchive rejects 10.7KB HTML error fallback and truncated zips', () => {
  const html10k = new Uint8Array(10_956);
  const prefix = new TextEncoder().encode('<!DOCTYPE html><html>');
  html10k.set(prefix, 0);
  const htmlCheck = validateBuildKitArchive(html10k, 5_000_000);
  assert.equal(htmlCheck.ok, false);
  if (!htmlCheck.ok) {
    assert.match(htmlCheck.reason, /HTML page/i);
  }

  const tinyZip = new Uint8Array(10_956);
  tinyZip.set([0x50, 0x4b, 0x03, 0x04], 0);
  const tinyCheck = validateBuildKitArchive(tinyZip, 5_000_000);
  assert.equal(tinyCheck.ok, false);
  if (!tinyCheck.ok) {
    assert.match(tinyCheck.reason, /incomplete/i);
  }
});

test('validateBuildKitArchive accepts real complete Build Kit zip bytes', () => {
  const fullZip = new Uint8Array(6_200_000);
  fullZip.set([0x50, 0x4b, 0x03, 0x04], 0);
  const res = validateBuildKitArchive(fullZip, 5_000_000);
  assert.deepEqual(res, { ok: true });
});

test('formatArchiveSize formats bytes cleanly', () => {
  assert.equal(formatArchiveSize(10_956), '10.7 KB');
  assert.equal(formatArchiveSize(6_203_403), '5.92 MB');
});
