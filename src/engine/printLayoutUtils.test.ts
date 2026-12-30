import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, createZipArchive } from './zipWriter';
import {
  buildBookletSpreads,
  buildExportImageFileName,
  chunkIntoSheets,
  computePosterTileGrid,
  computeSheetCellRects,
  fitPageInCell,
  formatExtractedTextAsMarkdown,
  formatExtractedTextAsPlain,
  getNUpGrid,
  resolvePrintPages,
  shouldAutoRotatePage,
} from './printLayoutUtils';

test('crc32 matches standard IEEE 802.3 vector', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('createZipArchive produces valid PKZIP headers and entry payload', () => {
  const a = new TextEncoder().encode('hello');
  const b = new TextEncoder().encode('world!');
  const zip = createZipArchive([
    { name: 'dir/page_01.txt', data: a },
    { name: 'page_02.txt', data: b },
  ]);

  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Local file header signature
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // EOCD signature at tail
  const eocdOffset = zip.byteLength - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
  assert.equal(view.getUint16(eocdOffset + 10, true), 2);
  // Verify first entry uncompressed size and CRC32
  assert.equal(view.getUint32(14, true), crc32(a));
  assert.equal(view.getUint32(22, true), a.length);
  // Verify filename present
  const decoded = new TextDecoder().decode(zip);
  assert.ok(decoded.includes('dir/page_01.txt'));
  assert.ok(decoded.includes('page_02.txt'));
});

test('resolvePrintPages supports all, current, custom, odd/even, and reverse', () => {
  assert.deepEqual(
    resolvePrintPages({
      totalPages: 6,
      mode: 'all',
      currentPage: 2,
      customRange: '',
      subset: 'odd',
      reverse: false,
    }),
    [1, 3, 5]
  );
  assert.deepEqual(
    resolvePrintPages({
      totalPages: 6,
      mode: 'all',
      currentPage: 2,
      customRange: '',
      subset: 'even',
      reverse: true,
    }),
    [6, 4, 2]
  );
  assert.deepEqual(
    resolvePrintPages({
      totalPages: 10,
      mode: 'custom',
      currentPage: 1,
      customRange: '2-5, 8',
      subset: 'all',
      reverse: false,
    }),
    [2, 3, 4, 5, 8]
  );
  assert.deepEqual(
    resolvePrintPages({
      totalPages: 5,
      mode: 'current',
      currentPage: 4,
      customRange: '',
      subset: 'all',
      reverse: false,
    }),
    [4]
  );
});

test('getNUpGrid, chunkIntoSheets, computeSheetCellRects, and fitPageInCell compute clean layouts', () => {
  assert.deepEqual(getNUpGrid(2, 'landscape'), { cols: 2, rows: 1 });
  assert.deepEqual(getNUpGrid(4, 'portrait'), { cols: 2, rows: 2 });
  assert.deepEqual(getNUpGrid(6, 'landscape'), { cols: 3, rows: 2 });
  assert.deepEqual(chunkIntoSheets([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);

  const cells = computeSheetCellRects({
    sheetWidth: 612,
    sheetHeight: 792,
    nUp: 4,
    orientation: 'portrait',
    marginPt: 20,
    gapPt: 10,
  });
  assert.equal(cells.length, 4);
  assert.equal(cells[0].x, 20);
  assert.equal(cells[0].y, 20);
  assert.ok(cells[1].x > cells[0].x + cells[0].width);
  assert.ok(cells[2].y > cells[0].y + cells[0].height);

  const fitted = fitPageInCell(600, 800, 300, 300, 'fit');
  assert.equal(fitted.height, 300);
  assert.equal(fitted.width, 225);
  assert.ok(fitted.xOffset > 0);
});

test('buildExportImageFileName and text formatters produce clean output', () => {
  assert.equal(
    buildExportImageFileName('My Report (Final).pdf', 3, 120, 'jpeg'),
    'My_Report_Final_page_003.jpg'
  );
  assert.equal(
    buildExportImageFileName('Notes.pdf', 1, 5, 'png'),
    'Notes_page_01.png'
  );
  const plain = formatExtractedTextAsPlain([{ pageNumber: 1, text: 'Alpha' }]);
  assert.ok(plain.includes('--- Page 1 ---'));
  const md = formatExtractedTextAsMarkdown([{ pageNumber: 1, text: 'Beta' }], 'Guide.pdf');
  assert.ok(md.startsWith('# Guide'));
  assert.ok(md.includes('## Page 1'));
});

test('buildBookletSpreads computes exact 4-page and 8-page Left-bound imposition', () => {
  const four = buildBookletSpreads({
    pages: [1, 2, 3, 4],
    subset: 'both',
    binding: 'left',
  });
  assert.equal(four.totalSheets, 1);
  assert.equal(four.paddedCount, 4);
  assert.deepEqual(
    four.spreads.map((s) => [s.side, s.leftPage, s.rightPage]),
    [
      ['front', 4, 1],
      ['back', 2, 3],
    ]
  );

  const eight = buildBookletSpreads({
    pages: [1, 2, 3, 4, 5, 6, 7, 8],
    subset: 'both',
    binding: 'left',
  });
  assert.equal(eight.totalSheets, 2);
  assert.deepEqual(
    eight.spreads.map((s) => [s.sheetNumber, s.side, s.leftPage, s.rightPage]),
    [
      [1, 'front', 8, 1],
      [1, 'back', 2, 7],
      [2, 'front', 6, 3],
      [2, 'back', 4, 5],
    ]
  );
});

test('buildBookletSpreads pads 5-page PDF to 8 slots, supports Right binding, subsets, and sheet ranges', () => {
  const five = buildBookletSpreads({
    pages: [1, 2, 3, 4, 5],
    subset: 'both',
    binding: 'left',
  });
  assert.equal(five.totalSheets, 2);
  assert.equal(five.paddedCount, 8);
  assert.deepEqual(
    five.spreads.map((s) => [s.side, s.leftPage, s.rightPage]),
    [
      ['front', null, 1],
      ['back', 2, null],
      ['front', null, 3],
      ['back', 4, 5],
    ]
  );

  const rtl = buildBookletSpreads({
    pages: [1, 2, 3, 4],
    subset: 'both',
    binding: 'right',
  });
  assert.deepEqual(
    rtl.spreads.map((s) => [s.side, s.leftPage, s.rightPage]),
    [
      ['front', 1, 4],
      ['back', 3, 2],
    ]
  );

  const frontsOnly = buildBookletSpreads({
    pages: [1, 2, 3, 4, 5, 6, 7, 8],
    subset: 'front',
    binding: 'left',
    sheetFrom: 2,
    sheetTo: 2,
  });
  assert.deepEqual(
    frontsOnly.spreads.map((s) => [s.sheetNumber, s.side, s.leftPage, s.rightPage]),
    [[2, 'front', 6, 3]]
  );
});

test('shouldAutoRotatePage detects landscape/portrait mismatch accurately', () => {
  assert.equal(shouldAutoRotatePage(792, 612, 396, 612), true);
  assert.equal(shouldAutoRotatePage(612, 792, 396, 612), false);
});

test('computePosterTileGrid computes scaled multi-sheet grid, overlap offsets, and tileOnlyLargePages', () => {
  const plan = computePosterTileGrid({
    pageWidth: 612,
    pageHeight: 792,
    sheetWidth: 612,
    sheetHeight: 792,
    marginPt: 18,
    tileScalePercent: 200,
    overlapPt: 36,
    tileOnlyLargePages: false,
  });

  assert.equal(plan.scaledWidth, 1224);
  assert.equal(plan.scaledHeight, 1584);
  assert.ok(plan.cols >= 2 && plan.rows >= 2);
  assert.equal(plan.tiles.length, plan.rows * plan.cols);
  assert.equal(plan.tiles[0].row, 1);
  assert.equal(plan.tiles[0].col, 1);
  assert.equal(plan.tiles[0].srcX, 0);
  // Step X accounts for printable width minus 36pt overlap
  assert.equal(plan.tiles[1].srcX, plan.printableWidth - 36);

  // tileOnlyLargePages keeps a 100% page that fits inside printable area as a single tile
  const single = computePosterTileGrid({
    pageWidth: 500,
    pageHeight: 650,
    sheetWidth: 612,
    sheetHeight: 792,
    marginPt: 18,
    tileScalePercent: 100,
    overlapPt: 18,
    tileOnlyLargePages: true,
  });
  assert.equal(single.rows, 1);
  assert.equal(single.cols, 1);
  assert.equal(single.tiles.length, 1);
});


