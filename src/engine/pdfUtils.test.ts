import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPageRows,
  clampWindowBounds,
  clampZoom,
  compareDocumentPages,
  computeBoundingRect,
  computeFitScale,
  computePixelDiffImageData,
  computeSnapshotPixelRect,
  computeVisiblePageWindow,
  exportAnnotationsToCsv,
  exportAnnotationsToMarkdown,
  filterAndSortReviewAnnotations,
  flattenOutlineNodes,
  formatCompareReportMarkdown,
  formatDocumentTextExport,
  formatFileSize,
  formatPagePaperSize,
  hexToRgbNorm,
  mergeLineRects,
  parseImportedAnnotationsJson,
  parsePageRange,
  sanitizeSafeExternalUrl,
  searchPagesText,
  stepZoom,
  stripRjspStateMarker,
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

test('parseImportedAnnotationsJson validates, clamps coordinates/pages, and rejects malformed payloads', () => {
  const payload = JSON.stringify({
    app: 'RJSP PDF Reader',
    annotations: [
      {
        id: 'imp-1',
        pageNumber: 99,
        type: 'highlight',
        color: '#facc15',
        opacity: 1.5,
        strokeWidth: 2,
        x: -0.2,
        y: 0.4,
        width: 0.3,
        height: 0.05,
        text: 'Clamped highlight',
      },
      {
        id: 'bad-type',
        pageNumber: 1,
        type: 'unknown-type',
        x: 0.1,
        y: 0.1,
        width: 0.1,
        height: 0.1,
      },
    ],
  });

  const parsed = parseImportedAnnotationsJson(payload, 5);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].pageNumber, 5);
  assert.equal(parsed[0].x, 0);
  assert.equal(parsed[0].opacity, 1);
  assert.equal(parsed[0].text, 'Clamped highlight');

  assert.throws(() => parseImportedAnnotationsJson('{not json', 5));
  assert.throws(() => parseImportedAnnotationsJson('{"foo":"bar"}', 5));
});

test('sanitizeSafeExternalUrl allows only http, https, and mailto protocols', () => {
  assert.equal(sanitizeSafeExternalUrl('https://example.com/docs?q=1'), 'https://example.com/docs?q=1');
  assert.equal(sanitizeSafeExternalUrl('http://localhost:3000'), 'http://localhost:3000/');
  assert.equal(sanitizeSafeExternalUrl('mailto:user@example.com'), 'mailto:user@example.com');
  assert.equal(sanitizeSafeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeExternalUrl('file:///etc/passwd'), null);
  assert.equal(sanitizeSafeExternalUrl('not a valid url'), null);
});

test('formatDocumentTextExport formats ordered plain text and Markdown exports', () => {
  const pages = [
    { pageNumber: 2, text: 'Second page content' },
    { pageNumber: 1, text: 'First page content' },
  ];
  const txt = formatDocumentTextExport('Report.pdf', pages, 'txt');
  assert.ok(txt.includes('Report.pdf'));
  assert.ok(txt.indexOf('Page 1') < txt.indexOf('Page 2'));
  assert.ok(txt.includes('First page content'));

  const md = formatDocumentTextExport('Report.pdf', pages, 'md');
  assert.ok(md.includes('# Report.pdf'));
  assert.ok(md.includes('## Page 1'));
  assert.ok(md.includes('Second page content'));
});

test('parseImportedAnnotationsJson preserves rich text box formatting fields', () => {
  const payload = JSON.stringify([
    {
      id: 'rt-1',
      pageNumber: 1,
      type: 'text',
      color: '#1e293b',
      opacity: 0.95,
      strokeWidth: 1,
      x: 0.1,
      y: 0.2,
      width: 0.3,
      height: 0.1,
      text: 'Formatted heading',
      fontFamily: 'Times New Roman',
      fontSize: 18,
      fontBold: true,
      fontItalic: true,
      textAlign: 'center',
      backgroundColor: '#fef08a',
    },
  ]);

  const parsed = parseImportedAnnotationsJson(payload, 3);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].fontFamily, 'Times New Roman');
  assert.equal(parsed[0].fontSize, 18);
  assert.equal(parsed[0].fontBold, true);
  assert.equal(parsed[0].fontItalic, true);
  assert.equal(parsed[0].textAlign, 'center');
  assert.equal(parsed[0].backgroundColor, '#fef08a');
});

test('compareDocumentPages classifies identical, modified, added-only, and removed-only pages', () => {
  const left = [
    { pageNumber: 1, text: 'Alpha beta gamma' },
    { pageNumber: 2, text: 'Old release notes draft' },
    { pageNumber: 3, text: 'Legacy appendix removed later' },
  ];
  const right = [
    { pageNumber: 1, text: 'Alpha beta gamma' },
    { pageNumber: 2, text: 'New release notes final' },
    { pageNumber: 3, text: 'Legacy appendix removed later' },
    { pageNumber: 4, text: 'Extra summary page' },
  ];

  const diffs = compareDocumentPages(left, right);
  assert.equal(diffs.length, 4);
  assert.equal(diffs[0].status, 'identical');
  assert.equal(diffs[0].similarity, 100);
  assert.equal(diffs[1].status, 'modified');
  assert.ok(diffs[1].addedSample.includes('New'));
  assert.ok(diffs[1].removedSample.includes('Old'));
  assert.equal(diffs[2].status, 'identical');
  assert.equal(diffs[3].status, 'added-only');

  const removedOnly = compareDocumentPages(
    [
      { pageNumber: 1, text: 'Same' },
      { pageNumber: 2, text: 'Deleted page text' },
    ],
    [{ pageNumber: 1, text: 'Same' }]
  );
  assert.equal(removedOnly[1].status, 'removed-only');

  const md = formatCompareReportMarkdown('v1.pdf', 'v2.pdf', diffs);
  assert.ok(md.includes('# PDF Comparison Report'));
  assert.ok(md.includes('**Page 2** (modified)'));
  assert.ok(md.includes('**Page 4** (added-only)'));
});

test('stripRjspStateMarker removes embedded RJSP state payload from subject', () => {
  assert.equal(stripRjspStateMarker('Clean Title RJSP_STATE_V1:{"a":1}'), 'Clean Title');
  assert.equal(stripRjspStateMarker('RJSP_STATE_V1:{"a":1}'), '');
  assert.equal(stripRjspStateMarker('Plain subject'), 'Plain subject');
  assert.equal(stripRjspStateMarker(undefined), '');
});

test('flattenOutlineNodes flattens nested outlines and clamps page numbers', () => {
  const flat = flattenOutlineNodes(
    [
      {
        id: '1',
        title: 'Part I',
        pageNumber: 0,
        children: [{ id: '1a', title: 'Subchapter A', pageNumber: 99, children: [] }],
      },
      { id: '2', title: 'Part II', pageNumber: 3, children: [] },
    ],
    5
  );
  assert.equal(flat.length, 3);
  assert.deepEqual(
    flat.map((x) => [x.title, x.pageNumber]),
    [
      ['Part I', 1],
      ['Subchapter A', 5],
      ['Part II', 3],
    ]
  );
});

test('computePixelDiffImageData detects identical, added ink, removed ink, and color shifts', () => {
  // 4 pixels: identical white, added black ink, removed black ink, red->blue shift
  const left = new Uint8ClampedArray([
    255, 255, 255, 255,
    255, 255, 255, 255,
    0, 0, 0, 255,
    200, 30, 30, 255,
  ]);
  const right = new Uint8ClampedArray([
    255, 255, 255, 255,
    0, 0, 0, 255,
    255, 255, 255, 255,
    30, 30, 200, 255,
  ]);

  const same = computePixelDiffImageData(left, left, 2, 2, 28);
  assert.equal(same.changedPixels, 0);
  assert.equal(same.changePercent, 0);

  const res = computePixelDiffImageData(left, right, 2, 2, 28);
  assert.equal(res.totalPixels, 4);
  assert.equal(res.changedPixels, 3);
  assert.equal(res.changePercent, 75);
  // Pixel 1 (added ink) => emerald (16,185,129)
  assert.deepEqual(Array.from(res.diffRgba.slice(4, 7)), [16, 185, 129]);
  // Pixel 2 (removed ink) => rose (244,63,94)
  assert.deepEqual(Array.from(res.diffRgba.slice(8, 11)), [244, 63, 94]);
  // Pixel 3 (color shift) => amber (245,158,11)
  assert.deepEqual(Array.from(res.diffRgba.slice(12, 15)), [245, 158, 11]);
});

test('computeSnapshotPixelRect converts normalized marquee to clamped pixel bounds', () => {
  const rect = computeSnapshotPixelRect({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, 800, 1000);
  assert.deepEqual(rect, { sx: 200, sy: 500, sw: 400, sh: 250 });

  const clamped = computeSnapshotPixelRect({ x: 0.9, y: 0.95, width: 0.5, height: 0.5 }, 400, 400);
  assert.equal(clamped.sx, 360);
  assert.equal(clamped.sw, 40);
  assert.equal(clamped.sy, 380);
  assert.equal(clamped.sh, 20);
});

test('exportAnnotationsToCsv quotes RFC 4180 fields, includes status, resolved flag, and replies', () => {
  const csv = exportAnnotationsToCsv('Review, Q4.pdf', [
    {
      id: 'c2',
      pageNumber: 2,
      type: 'note',
      color: '#facc15',
      opacity: 0.9,
      strokeWidth: 2,
      x: 0.1,
      y: 0.2,
      width: 0.03,
      height: 0.03,
      text: 'Check "clause 4", please',
      author: 'Alice',
      status: 'accepted',
      resolved: true,
      replies: [
        { id: 'r1', author: 'Bob', text: 'Updated in draft', createdAt: '2026-12-30T01:00:00.000Z' },
      ],
      createdAt: '2026-12-30T00:00:00.000Z',
    },
    {
      id: 'c1',
      pageNumber: 1,
      type: 'stamp',
      color: '#16a34a',
      opacity: 0.9,
      strokeWidth: 2,
      x: 0.4,
      y: 0.1,
      width: 0.2,
      height: 0.08,
      stampLabel: 'APPROVED',
      author: 'Carol',
      createdAt: '2026-12-29T00:00:00.000Z',
    },
  ]);

  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'Document,Page,Type,Author,Status,Resolved,Created,Text,Replies');
  assert.ok(lines[1].startsWith('"Review, Q4.pdf",1,stamp,Carol,open,No,'));
  assert.ok(lines[1].includes('Stamp: APPROVED'));
  assert.ok(lines[2].includes('"Check ""clause 4"", please"'));
  assert.ok(lines[2].includes('accepted,Yes,'));
  assert.ok(lines[2].includes('Bob: Updated in draft'));
});

test('filterAndSortReviewAnnotations filters by type, status, reply text, and sorts cleanly', () => {
  const list = [
    {
      id: '1',
      pageNumber: 3,
      type: 'note' as const,
      color: '#facc15',
      opacity: 0.9,
      strokeWidth: 2,
      x: 0.1,
      y: 0.1,
      width: 0.03,
      height: 0.03,
      text: 'Verify budget figure',
      author: 'Alice',
      status: 'open' as const,
      resolved: false,
      replies: [{ id: 'r1', author: 'Dan', text: 'Escalated to finance', createdAt: '2026-12-30T05:00:00.000Z' }],
      createdAt: '2026-12-28T00:00:00.000Z',
    },
    {
      id: '2',
      pageNumber: 1,
      type: 'highlight' as const,
      color: '#34d399',
      opacity: 0.5,
      strokeWidth: 2,
      x: 0.2,
      y: 0.2,
      width: 0.3,
      height: 0.04,
      text: 'Key deliverable',
      author: 'Bob',
      status: 'completed' as const,
      resolved: true,
      createdAt: '2026-12-30T02:00:00.000Z',
    },
    {
      id: '3',
      pageNumber: 2,
      type: 'arrow' as const,
      color: '#ef4444',
      opacity: 0.9,
      strokeWidth: 2,
      x: 0.2,
      y: 0.3,
      width: 0.2,
      height: 0.1,
      author: 'Alice',
      status: 'open' as const,
      resolved: false,
      createdAt: '2026-12-29T00:00:00.000Z',
    },
  ];

  // Reply text search
  const byReply = filterAndSortReviewAnnotations(list, {
    query: 'escalated',
    typeFilter: 'all',
    statusFilter: 'all',
    sortOrder: 'page',
  });
  assert.deepEqual(byReply.map((a) => a.id), ['1']);

  // Resolved filter
  const resolved = filterAndSortReviewAnnotations(list, {
    query: '',
    typeFilter: 'markup',
    statusFilter: 'resolved',
    sortOrder: 'page',
  });
  assert.deepEqual(resolved.map((a) => a.id), ['2']);

  // Newest sort on unresolved
  const unresolvedNewest = filterAndSortReviewAnnotations(list, {
    query: '',
    typeFilter: 'all',
    statusFilter: 'unresolved',
    sortOrder: 'newest',
  });
  assert.deepEqual(unresolvedNewest.map((a) => a.id), ['3', '1']);

  // Type sort
  const byType = filterAndSortReviewAnnotations(list, {
    query: '',
    typeFilter: 'all',
    statusFilter: 'all',
    sortOrder: 'type',
  });
  assert.deepEqual(byType.map((a) => a.type), ['arrow', 'highlight', 'note']);
});

test('parseImportedAnnotationsJson preserves resolved flag, status, and replies', () => {
  const payload = JSON.stringify({
    annotations: [
      {
        id: 'rev-1',
        pageNumber: 2,
        type: 'note',
        color: '#facc15',
        opacity: 0.9,
        strokeWidth: 2,
        x: 0.1,
        y: 0.1,
        width: 0.03,
        height: 0.03,
        text: 'Thread parent',
        resolved: true,
        status: 'completed',
        replies: [
          { id: 'rep-a', author: 'Sam', text: '  Fixed typo  ', createdAt: '2026-12-30T03:00:00.000Z' },
          { id: 'rep-empty', author: 'Sam', text: '   ' },
        ],
      },
      {
        id: 'rev-2',
        pageNumber: 1,
        type: 'note',
        x: 0.1,
        y: 0.1,
        width: 0.03,
        height: 0.03,
        status: 'bogus-status',
      },
    ],
  });

  const parsed = parseImportedAnnotationsJson(payload, 4);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].resolved, true);
  assert.equal(parsed[0].status, 'completed');
  assert.equal(parsed[0].replies?.length, 1);
  assert.equal(parsed[0].replies?.[0].text, 'Fixed typo');
  assert.equal(parsed[0].replies?.[0].author, 'Sam');
  assert.equal(parsed[1].status, undefined);
});

test('formatPagePaperSize detects Letter, A4, landscape rotation, and custom sizes', () => {
  const letter = formatPagePaperSize(612, 792, 0);
  assert.equal(letter.name, 'Letter');
  assert.equal(letter.orientation, 'Portrait');
  assert.equal(letter.label, 'Letter · 8.5 × 11 in');

  const letterRot = formatPagePaperSize(612, 792, 90);
  assert.equal(letterRot.name, 'Letter');
  assert.equal(letterRot.orientation, 'Landscape');
  assert.equal(letterRot.label, 'Letter · 11 × 8.5 in');

  const a4 = formatPagePaperSize(595.28, 841.89, 0);
  assert.equal(a4.name, 'A4');
  assert.equal(a4.label, 'A4 · 210 × 297 mm');

  const a4Land = formatPagePaperSize(595.28, 841.89, 270);
  assert.equal(a4Land.name, 'A4');
  assert.equal(a4Land.orientation, 'Landscape');
  assert.equal(a4Land.label, 'A4 · 297 × 210 mm');

  const custom = formatPagePaperSize(360, 360, 0);
  assert.equal(custom.name, null);
  assert.equal(custom.orientation, 'Square');
  assert.equal(custom.label, '5 × 5 in');
});



