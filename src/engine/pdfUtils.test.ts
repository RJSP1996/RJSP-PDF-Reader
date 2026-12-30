import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPageRows,
  clampWindowBounds,
  clampZoom,
  computeBoundingRect,
  computeFitScale,
  computeVisiblePageWindow,
  exportAnnotationsToMarkdown,
  formatFileSize,
  hexToRgbNorm,
  mergeLineRects,
  parsePageRange,
  searchPagesText,
  stepZoom,
} from './pdfUtils';

test('zoom clamping respects 25% to 6400% range', () => {
  assert.equal(clampZoom(0.05), 0.25);
  assert.equal(clampZoom(100), 64.0);
  assert.equal(clampZoom(1.5), 1.5);
  assert.equal(clampZoom(Number.NaN), 1.0);
});

test('stepZoom moves smoothly through zoom levels', () => {
  assert.equal(stepZoom(1.0, 'in'), 1.1);
  assert.equal(stepZoom(1.0, 'out'), 0.9);
  assert.equal(stepZoom(64.0, 'in'), 64.0);
  assert.equal(stepZoom(0.25, 'out'), 0.25);
});

test('computeFitScale calculates fit-width and fit-page accurately', () => {
  const fitW = computeFitScale('fit-width', 1048, 800, 612, 792, 'continuous');
  // (1048 - 48) / 612 = 1000 / 612 ≈ 1.634
  assert.ok(fitW > 1.6 && fitW < 1.65);

  const fitP = computeFitScale('fit-page', 1048, 840, 612, 792, 'single');
  // min(1000/612, 800/792) = 1.01
  assert.ok(fitP >= 1.0 && fitP <= 1.02);

  const actual = computeFitScale('actual', 1048, 840, 612, 792, 'single');
  assert.equal(actual, 1.0);
});

test('buildPageRows arranges continuous, single, two-page, and cover spreads', () => {
  assert.deepEqual(buildPageRows(5, 'single', 3), [[3]]);
  assert.deepEqual(buildPageRows(3, 'continuous', 1), [[1], [2], [3]]);
  assert.deepEqual(buildPageRows(5, 'two-page', 1), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(buildPageRows(5, 'two-page-cover', 1), [[1], [2, 3], [4, 5]]);
});

test('computeVisiblePageWindow limits rendered pages for memory efficiency', () => {
  const win = computeVisiblePageWindow(10, 500, 2);
  assert.deepEqual([...win], [8, 9, 10, 11, 12]);

  const startWin = computeVisiblePageWindow(1, 500, 2);
  assert.deepEqual([...startWin], [1, 2, 3]);
});

test('parsePageRange supports single pages, ranges, reverse ranges, and rejects invalid', () => {
  assert.deepEqual(parsePageRange('1, 3-5, 2', 10), [1, 3, 4, 5, 2]);
  assert.throws(() => parsePageRange('1, 99', 10));
  assert.throws(() => parsePageRange('abc', 10));
});

test('searchPagesText finds all matches with case sensitivity support', () => {
  const pages = [
    { pageNumber: 1, text: 'RJSP PDF Reader supports offline PDF editing.' },
    { pageNumber: 2, text: 'Offline pdf rendering is fast.' },
  ];
  const insensitive = searchPagesText(pages, 'pdf', false);
  assert.equal(insensitive.length, 3);

  const sensitive = searchPagesText(pages, 'PDF', true);
  assert.equal(sensitive.length, 2);
  assert.equal(sensitive[0].pageNumber, 1);
});

test('hexToRgbNorm and formatFileSize format cleanly', () => {
  const rgb = hexToRgbNorm('#FF0080');
  assert.equal(rgb.r, 1);
  assert.equal(rgb.g, 0);
  assert.ok(Math.abs(rgb.b - 128 / 255) < 0.001);
  assert.equal(formatFileSize(1536), '1.5 KB');
});

test('clampWindowBounds keeps desktop window inside active monitor work area', () => {
  const clamped = clampWindowBounds(
    { x: 4000, y: -200, width: 1280, height: 800 },
    { x: 0, y: 0, width: 1920, height: 1040 }
  );
  assert.deepEqual(clamped, { x: 640, y: 0, width: 1280, height: 800 });
});

test('mergeLineRects merges adjacent fragments on the same line and keeps separate lines distinct', () => {
  const merged = mergeLineRects([
    { x: 0.1, y: 0.2, width: 0.15, height: 0.02 },
    { x: 0.255, y: 0.201, width: 0.2, height: 0.02 },
    { x: 0.1, y: 0.24, width: 0.3, height: 0.02 },
  ]);
  assert.equal(merged.length, 2);
  assert.ok(Math.abs(merged[0].width - 0.355) < 1e-6);
  const bounds = computeBoundingRect(merged);
  assert.ok(Math.abs(bounds.x - 0.1) < 1e-6);
  assert.ok(Math.abs(bounds.height - 0.06) < 1e-6);
});

test('exportAnnotationsToMarkdown formats grouped page annotations cleanly', () => {
  const md = exportAnnotationsToMarkdown('Contract.pdf', 3, [
    {
      id: 'a2',
      pageNumber: 3,
      type: 'stamp',
      color: '#10b981',
      opacity: 0.9,
      strokeWidth: 2,
      x: 0.2,
      y: 0.2,
      width: 0.2,
      height: 0.08,
      stampLabel: 'APPROVED',
      stampSubtext: 'Dec 30, 2026',
      author: 'RJSP',
      createdAt: '2026-12-30T00:00:00.000Z',
    },
    {
      id: 'a1',
      pageNumber: 1,
      type: 'note',
      color: '#facc15',
      opacity: 0.9,
      strokeWidth: 2,
      x: 0.1,
      y: 0.1,
      width: 0.03,
      height: 0.03,
      text: 'Verify section 4',
      author: 'RJSP',
      createdAt: '2026-12-30T00:00:00.000Z',
    },
  ]);
  assert.ok(md.includes('# Annotation Summary: Contract.pdf'));
  assert.ok(md.includes('## Page 1'));
  assert.ok(md.includes('**[NOTE]** Verify section 4'));
  assert.ok(md.includes('## Page 3'));
  assert.ok(md.includes('**[STAMP: APPROVED (Dec 30, 2026)]**'));
});
