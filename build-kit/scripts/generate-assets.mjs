import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ROOT = process.cwd();
const SVG_SRC = path.join(ROOT, 'build-kit/icons/rjsp-pdf-reader.svg');
const PNG_DIR = path.join(ROOT, 'build-kit/icons/png');
const ICO_DEST = path.join(ROOT, 'build-kit/icons/rjsp-pdf-reader.ico');
const PUBLIC_FAVICON = path.join(ROOT, 'public/favicon.ico');
const PUBLIC_ICON_256 = path.join(ROOT, 'public/icon-256.png');
const VERSION_META = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
const APP_VERSION = VERSION_META.version || '1.1.1';

fs.mkdirSync(PNG_DIR, { recursive: true });
fs.mkdirSync(path.join(ROOT, 'public/samples'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'public/pdfjs'), { recursive: true });

// 1. Copy pdfjs-dist offline resources (cmaps, standard_fonts, iccs, wasm, image_decoders)
for (const folder of ['cmaps', 'standard_fonts', 'iccs', 'wasm', 'image_decoders']) {
  const src = path.join(ROOT, 'node_modules/pdfjs-dist', folder);
  const dest = path.join(ROOT, 'public/pdfjs', folder);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dest, { recursive: true, force: true });
  }
}

// 2. Render crisp 512x512 master PNG icon with transparent background via ImageMagick
const master512 = path.join(PNG_DIR, 'icon-512.png');
execSync(
  [
    'convert -size 512x512 xc:none',
    // Dark charcoal squircle base + inner bevel rim
    '-fill "#232730" -stroke "#404857" -strokewidth 5 -draw "roundrectangle 24,24 488,488 106,106"',
    // Subtle top highlight sheen on squircle
    '-fill "rgba(255,255,255,0.03)" -stroke none -draw "roundrectangle 30,30 482,250 100,100"',
    // Soft drop shadow behind document sheet
    '-fill "rgba(0,0,0,0.42)" -draw "roundrectangle 146,94 378,434 12,12"',
    // Crisp alabaster document sheet
    '-fill "#F2F4F8" -stroke "#CFD6E2" -strokewidth 2 -draw "polygon 148,84 298,84 372,158 372,424 148,424"',
    // Folded corner triangle
    '-fill "#C8D0DD" -stroke none -draw "polygon 298,84 372,158 298,158"',
    // Crimson-coral bookmark ribbon
    '-fill "#DE4736" -draw "polygon 180,84 232,84 232,208 206,186 180,208"',
    // Document typography bars
    '-fill "#2E3440" -draw "roundrectangle 180,238 332,252 6,6"',
    '-fill "#7D8798" -draw "roundrectangle 180,268 332,278 5,5"',
    '-fill "#9BA4B4" -draw "roundrectangle 180,292 298,302 5,5"',
    // Bottom dark PDF badge plate
    '-fill "#21252E" -draw "roundrectangle 172,334 340,392 12,12"',
    // Clean geometric PDF label
    '-fill "#F5F7FA" -font DejaVu-Sans-Bold -pointsize 38 -gravity Center -annotate +0+107 "PDF"',
    `-strip "${master512}"`,
  ].join(' '),
  { stdio: 'inherit' }
);

const sizes = [16, 24, 32, 48, 64, 128, 256];
for (const size of sizes) {
  const outPng = path.join(PNG_DIR, `icon-${size}.png`);
  execSync(
    `convert "${master512}" -filter Lanczos -resize ${size}x${size} -strip "${outPng}"`,
    { stdio: 'inherit' }
  );
}
fs.copyFileSync(path.join(PNG_DIR, 'icon-256.png'), PUBLIC_ICON_256);

// 3. Build a hybrid multi-resolution Windows ICO (32-bit BGRA BMP DIB for 16..128 + PNG for 256)
// This guarantees compatibility across NSIS (makensis), rcedit, Windows 7/10/11, taskbar, and shortcuts.
function pngToBmpDibEntry(size, pngFile) {
  const rawBgra = execSync(
    `convert "${pngFile}" -alpha on -background none -depth 8 bgra:-`,
    { maxBuffer: 16 * 1024 * 1024 }
  );
  const xorBytes = size * size * 4;
  if (rawBgra.length !== xorBytes) {
    throw new Error(`Unexpected BGRA byte length for ${size}x${size}: got ${rawBgra.length}, expected ${xorBytes}`);
  }
  // 1-bit AND mask rows padded to 4-byte boundary
  const maskRowBytes = Math.ceil(size / 32) * 4;
  const maskBytes = maskRowBytes * size;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); // biSize
  header.writeInt32LE(size, 4); // biWidth
  header.writeInt32LE(size * 2, 8); // biHeight (doubled for XOR + AND mask)
  header.writeUInt16LE(1, 12); // biPlanes
  header.writeUInt16LE(32, 14); // biBitCount
  header.writeUInt32LE(0, 16); // biCompression = BI_RGB
  header.writeUInt32LE(xorBytes + maskBytes, 20); // biSizeImage

  // Flip rows vertically (BMP is bottom-up) and build 1-bit transparency mask
  const xorBuf = Buffer.alloc(xorBytes);
  const maskBuf = Buffer.alloc(maskBytes);
  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * size * 4;
    const dstRow = y * size * 4;
    rawBgra.copy(xorBuf, dstRow, srcRow, srcRow + size * 4);
    for (let x = 0; x < size; x++) {
      const alpha = rawBgra[srcRow + x * 4 + 3];
      if (alpha === 0) {
        const byteIdx = y * maskRowBytes + (x >> 3);
        maskBuf[byteIdx] |= 0x80 >> (x & 7);
      }
    }
  }
  return Buffer.concat([header, xorBuf, maskBuf]);
}

function buildMultiResIco(pngPaths, outPath) {
  const entries = pngPaths.map(({ size, file }) => ({
    size,
    data: size >= 256 ? fs.readFileSync(file) : pngToBmpDibEntry(size, file),
  }));
  const headerSize = 6 + entries.length * 16;
  const totalSize = headerSize + entries.reduce((sum, e) => sum + e.data.length, 0);
  const buf = Buffer.alloc(totalSize);

  // ICONDIR header: reserved=0, type=1 (ICO), count=entries.length
  buf.writeUInt16LE(0, 0);
  buf.writeUInt16LE(1, 2);
  buf.writeUInt16LE(entries.length, 4);

  let offset = headerSize;
  entries.forEach((entry, idx) => {
    const dirPos = 6 + idx * 16;
    const dim = entry.size >= 256 ? 0 : entry.size;
    buf.writeUInt8(dim, dirPos + 0); // Width
    buf.writeUInt8(dim, dirPos + 1); // Height
    buf.writeUInt8(0, dirPos + 2); // ColorCount
    buf.writeUInt8(0, dirPos + 3); // Reserved
    buf.writeUInt16LE(1, dirPos + 4); // Planes
    buf.writeUInt16LE(32, dirPos + 6); // BitCount
    buf.writeUInt32LE(entry.data.length, dirPos + 8); // BytesInRes
    buf.writeUInt32LE(offset, dirPos + 12); // ImageOffset
    entry.data.copy(buf, offset);
    offset += entry.data.length;
  });

  fs.writeFileSync(outPath, buf);
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256].map((size) => ({
  size,
  file: path.join(PNG_DIR, `icon-${size}.png`),
}));
buildMultiResIco(icoSizes, ICO_DEST);
fs.copyFileSync(ICO_DEST, PUBLIC_FAVICON);

// 4. Generate offline sample PDFs with pdf-lib
async function createTechnicalManualPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('RJSP PDF Reader — Architecture & Field Manual');
  doc.setAuthor('RJSP (Rodney Jan S. Parian)');
  doc.setSubject('Offline Desktop PDF Rendering, Annotation, and Document Management Guide');
  doc.setKeywords(['RJSP', 'PDF Reader', 'Offline', 'Windows', 'Annotations', 'Architecture']);
  doc.setCreator(`RJSP PDF Reader v${APP_VERSION}`);
  doc.setProducer('RJSP Local PDF Engine');

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  const pagesData = [
    {
      chapter: '01 · Overview',
      title: 'RJSP PDF Reader Architecture',
      subtitle: '100% Offline Windows Desktop PDF Engine & Document Suite',
      paragraphs: [
        'RJSP PDF Reader is engineered by Rodney Jan S. Parian for high-speed offline reading, technical review, annotation, and local PDF manipulation without cloud dependencies, telemetry, or internet connectivity.',
        'Every document is decoded locally using a memory-managed worker pipeline. Visible pages and immediate neighbors are rendered asynchronously on demand while off-screen canvases are recycled automatically to keep RAM usage minimal even on 1,000+ page technical manuals.',
        'Key Capabilities Included in This Release:',
        '• Multi-tab document workspace with Continuous, Single Page, Two-Page, and Two-Page Cover layouts.',
        '• Precision zoom from 25% to 6400%, Fit Page, Fit Width, Actual Size, and 90-degree page rotation.',
        '• Full-document text search with case-sensitive matching, next/previous navigation, and live match highlighting.',
        '• Native PDF annotation suite: Highlight, Underline, Strikethrough, Sticky Notes, Freehand Pencil, Rectangle, Circle, Arrow, Line, and Text Comments — all exportable directly into the saved PDF file.',
      ],
      table: [
        ['Subsystem', 'Execution Mode', 'Target Metric'],
        ['PDF Decoder & Rasterizer', 'Local WebAssembly / Worker', '< 45ms per page'],
        ['Annotation Serialization', 'In-Memory PDF Stream (pdf-lib)', '100% Offline'],
        ['Document Search Index', 'Client-side Text Extraction', 'Instant Match Jump'],
        ['Display Scaling Engine', 'DPI-Aware Vector Layout', '100% – 200% Windows DPI'],
      ],
    },
    {
      chapter: '02 · Navigation & View Modes',
      title: 'Reading Modes & Precision Zoom',
      subtitle: 'Adaptive Workspace for HD, Full HD, 2K, and 4K Monitors',
      paragraphs: [
        'RJSP PDF Reader dynamically adapts its workspace panels, thumbnail rail, and page canvas scale to your active monitor resolution and Windows display scaling setting.',
        'Use the main toolbar or keyboard shortcuts to switch instantaneously between Single Page view for focused proofreading, Continuous Scroll for rapid skimming, Two-Page Spread for side-by-side comparison, or Two-Page Cover mode for bound publications.',
        'Mouse wheel zoom (Ctrl + Scroll) centers cleanly around your viewport, while Fit Width (Ctrl + 2) and Fit Page (Ctrl + 0) recalculate automatically whenever you resize the window or toggle sidebars.',
        'Bookmarks, nested Document Outlines, Page Thumbnails, and Embedded Attachments remain accessible in the collapsible Left Sidebar without crowding the reading canvas.',
      ],
      table: [
        ['Shortcut', 'Action', 'Category'],
        ['Ctrl + O / Ctrl + S', 'Open PDF / Save Modified PDF', 'File Operations'],
        ['Ctrl + F', 'Find Words & Phrases Across Document', 'Search'],
        ['Ctrl + 0 / 1 / 2', 'Fit Page / Actual Size / Fit Width', 'Zoom'],
        ['Ctrl + Tab', 'Cycle Next Open Document Tab', 'Workspace'],
        ['F11 / Esc', 'Toggle Full Screen Reading Mode', 'Window'],
      ],
    },
    {
      chapter: '03 · Annotation Suite',
      title: 'Markup, Comments & Drawing Tools',
      subtitle: 'Non-Destructive Local Editing Saved Directly Into PDF Files',
      paragraphs: [
        'Review engineering schematics, academic papers, or legal contracts completely offline. Select any annotation tool from the secondary Annotation Bar or Right Inspector Panel.',
        'Markup tools (Highlight, Underline, Strikethrough) support customizable colors and opacity levels. Vector drawing tools (Freehand Pencil, Rectangle, Circle, Arrow, Line) snap cleanly onto page coordinates and remain scaled accurately at any zoom level.',
        'Sticky Notes and Text Comments store author metadata, timestamps, and editable body notes. When you click Save or Save As, RJSP PDF Reader writes your annotations directly into the PDF page streams and embedded metadata so they reopen cleanly across compliant PDF viewers.',
        'Try it right now: Select the Highlight or Sticky Note tool above, mark any paragraph on this page, and click Save to export an updated PDF.',
      ],
      table: [
        ['Tool', 'Behavior', 'PDF Export Fidelity'],
        ['Highlight / Underline', 'Translucent vector color overlay', 'Native PDF blend stream'],
        ['Sticky Note & Text Box', 'Anchored comment marker + popover', 'Embedded text & callout'],
        ['Freehand & Shapes', 'Resolution-independent vector paths', 'Exact PDF path primitives'],
      ],
    },
    {
      chapter: '04 · Page & File Management',
      title: 'Organize, Merge, Split & Export',
      subtitle: 'Built-In Local PDF Toolkit With Zero External Uploads',
      paragraphs: [
        'Unlike lightweight viewers that require online subscriptions for basic page tasks, RJSP PDF Reader includes a built-in local Page Organizer and Document Toolkit.',
        'Inside the Page & File Tools workspace you can reorder pages, rotate individual pages, delete unwanted sheets, extract a custom page range into a new PDF, split a large document into separate files, or merge multiple PDFs into a unified packet.',
        'You can also create a brand-new PDF from local PNG, JPEG, or plain-text files, inspect full document properties, optimize file structure, and export individual pages as high-resolution PNG or JPEG images.',
        'Original source files are never overwritten silently — Save As and dirty-state close prompts safeguard every edit.',
      ],
      table: [
        ['Operation', 'Local Engine', 'Original File Safety'],
        ['Merge & Split PDFs', 'pdf-lib Stream Assembler', 'Outputs new file'],
        ['Extract / Delete / Reorder', 'Page Tree Rebuilder', 'Prompts before overwrite'],
        ['Export Pages as PNG/JPEG', 'Offscreen High-DPI Rasterizer', '2x Crisp Export'],
      ],
    },
    {
      chapter: '05 · Offline Packaging & Reliability',
      title: 'Windows Deployment & Error Recovery',
      subtitle: 'Installer (.exe), Portable Edition & Fault-Tolerant Architecture',
      paragraphs: [
        'RJSP PDF Reader is distributed in two standalone Windows formats: a 64-bit Offline Installer (.exe) with Start Menu, Desktop shortcut, and .pdf file association support, and a zero-install Portable Edition that runs directly from any local folder or USB drive.',
        'Every font family, PDF worker, CMap table, and icon asset is bundled inside the application package. No internet connection is ever required or attempted.',
        'Password-protected documents trigger an interactive local decryption prompt, while corrupted or malformed PDFs are caught gracefully with clear recovery diagnostics so a single bad file never crashes other open tabs.',
        `Project: RJSP PDF Reader v${APP_VERSION} — Designed and Engineered by RJSP (Rodney Jan S. Parian).`,
      ],
      table: [
        ['Distribution', 'Storage Mode', 'Admin Rights'],
        ['Windows Installer (.exe)', 'Per-user or Program Files + AppData', 'Optional'],
        ['Portable Edition (.exe)', 'Self-contained executable folder', 'Not Required'],
      ],
    },
  ];

  for (let i = 0; i < pagesData.length; i++) {
    const p = pagesData[i];
    const page = doc.addPage([612, 792]); // US Letter
    const { width, height } = page.getSize();

    // Subtle top accent bar
    page.drawRectangle({ x: 48, y: height - 48, width: width - 96, height: 3, color: rgb(0.88, 0.3, 0.23) });

    // Chapter kicker
    page.drawText(p.chapter.toUpperCase(), {
      x: 48,
      y: height - 74,
      size: 9,
      font: fontBold,
      color: rgb(0.82, 0.28, 0.22),
    });

    // Title
    page.drawText(p.title, {
      x: 48,
      y: height - 102,
      size: 22,
      font: fontBold,
      color: rgb(0.11, 0.13, 0.17),
    });

    // Subtitle
    page.drawText(p.subtitle, {
      x: 48,
      y: height - 124,
      size: 11.5,
      font: fontRegular,
      color: rgb(0.36, 0.4, 0.48),
    });

    // Hairline divider
    page.drawLine({
      start: { x: 48, y: height - 138 },
      end: { x: width - 48, y: height - 138 },
      thickness: 0.75,
      color: rgb(0.84, 0.86, 0.9),
    });

    // Paragraphs with clean manual wrapping
    let cursorY = height - 166;
    const maxChars = 84;
    for (const para of p.paragraphs) {
      const words = para.split(' ');
      let line = '';
      const lines = [];
      for (const word of words) {
        if ((line + ' ' + word).trim().length > maxChars) {
          lines.push(line.trim());
          line = word;
        } else {
          line = (line + ' ' + word).trim();
        }
      }
      if (line) lines.push(line.trim());

      for (const l of lines) {
        page.drawText(l, {
          x: 48,
          y: cursorY,
          size: 10.5,
          font: fontRegular,
          color: rgb(0.18, 0.2, 0.25),
        });
        cursorY -= 16;
      }
      cursorY -= 8;
    }

    // Structured specification table
    cursorY -= 10;
    const colWidths = [175, 200, 141];
    const rowHeight = 24;
    for (let r = 0; r < p.table.length; r++) {
      const isHeader = r === 0;
      const rowY = cursorY - r * rowHeight;
      page.drawRectangle({
        x: 48,
        y: rowY - 6,
        width: colWidths.reduce((a, b) => a + b, 0),
        height: rowHeight,
        color: isHeader ? rgb(0.16, 0.18, 0.23) : r % 2 === 0 ? rgb(0.96, 0.97, 0.98) : rgb(1, 1, 1),
        borderColor: rgb(0.85, 0.87, 0.91),
        borderWidth: 0.6,
      });

      let cellX = 56;
      for (let c = 0; c < p.table[r].length; c++) {
        page.drawText(p.table[r][c], {
          x: cellX,
          y: rowY + 2,
          size: isHeader ? 9.5 : 9,
          font: isHeader ? fontBold : c === 2 ? fontMono : fontRegular,
          color: isHeader ? rgb(0.96, 0.97, 0.98) : rgb(0.2, 0.23, 0.29),
        });
        cellX += colWidths[c];
      }
    }

    // Footer
    page.drawLine({
      start: { x: 48, y: 54 },
      end: { x: width - 48, y: 54 },
      thickness: 0.5,
      color: rgb(0.85, 0.87, 0.9),
    });
    page.drawText(`RJSP PDF Reader v${APP_VERSION} · Rodney Jan S. Parian`, {
      x: 48,
      y: 36,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.45, 0.49, 0.56),
    });
    page.drawText(`Page ${i + 1} of ${pagesData.length}`, {
      x: width - 108,
      y: 36,
      size: 8.5,
      font: fontMono,
      color: rgb(0.45, 0.49, 0.56),
    });
  }

  const bytes = await doc.save();
  fs.writeFileSync(path.join(ROOT, 'public/samples/RJSP_Technical_Manual.pdf'), bytes);
}

async function createEngineeringReportPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Quarterly Engineering Benchmark Report');
  doc.setAuthor('RJSP Systems Lab');
  doc.setSubject('PDF Rendering Latency & Memory Benchmark');
  doc.setCreator(`RJSP PDF Reader v${APP_VERSION}`);

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  const sections = [
    {
      title: 'Q4 Offline Rendering Benchmarks',
      summary:
        'Summary of native local rendering performance across 500-page engineering CAD specifications and multi-layer vector blueprints using virtualized page containers.',
      metrics: [
        { label: 'Cold Startup Latency', val: 88, unit: '180 ms' },
        { label: 'First Page Paint', val: 94, unit: '34 ms' },
        { label: 'Idle Memory Footprint', val: 78, unit: '64 MB' },
        { label: 'Text Search Throughput', val: 96, unit: '1,200 pgs/s' },
      ],
    },
    {
      title: 'Memory Recycling & Cache Efficiency',
      summary:
        'Canvas bitmaps outside the active viewport window (+/- 2 pages) are released back to the pool automatically, preventing heap growth during long reading sessions.',
      metrics: [
        { label: 'Active Viewport Cache Hit', val: 97, unit: '97.4%' },
        { label: 'Thumbnail Worker Queue', val: 85, unit: '12 ms/thumb' },
        { label: 'Save Stream Overhead', val: 91, unit: '< 25 ms' },
      ],
    },
    {
      title: 'Multi-Monitor & DPI Validation',
      summary:
        'Verified across 1366x768 HD, 1920x1080 Full HD, 2560x1440 QHD, and 3840x2160 4K displays at 100%, 125%, 150%, and 200% Windows scaling factors.',
      metrics: [
        { label: '100% DPI Crispness', val: 100, unit: 'Pass' },
        { label: '150% DPI Reflow', val: 100, unit: 'Pass' },
        { label: '200% 4K Scaling', val: 100, unit: 'Pass' },
      ],
    },
  ];

  sections.forEach((sec, idx) => {
    const page = doc.addPage([612, 792]);
    const { width, height } = page.getSize();
    page.drawRectangle({ x: 0, y: height - 96, width, height: 96, color: rgb(0.14, 0.16, 0.21) });
    page.drawText('RJSP ENGINEERING BENCHMARK', {
      x: 48,
      y: height - 36,
      size: 9,
      font: fontBold,
      color: rgb(0.92, 0.36, 0.29),
    });
    page.drawText(sec.title, {
      x: 48,
      y: height - 66,
      size: 20,
      font: fontBold,
      color: rgb(0.97, 0.98, 0.99),
    });

    page.drawText(sec.summary, {
      x: 48,
      y: height - 134,
      size: 11,
      font: fontRegular,
      color: rgb(0.22, 0.25, 0.31),
      maxWidth: width - 96,
      lineHeight: 16,
    });

    let y = height - 210;
    for (const m of sec.metrics) {
      page.drawText(m.label, {
        x: 48,
        y,
        size: 10.5,
        font: fontBold,
        color: rgb(0.15, 0.18, 0.23),
      });
      page.drawText(m.unit, {
        x: width - 120,
        y,
        size: 10.5,
        font: fontMono,
        color: rgb(0.82, 0.28, 0.22),
      });
      page.drawRectangle({
        x: 48,
        y: y - 16,
        width: width - 96,
        height: 8,
        color: rgb(0.91, 0.93, 0.95),
      });
      page.drawRectangle({
        x: 48,
        y: y - 16,
        width: ((width - 96) * m.val) / 100,
        height: 8,
        color: rgb(0.22, 0.34, 0.56),
      });
      y -= 52;
    }

    page.drawText(`Document 2 · Page ${idx + 1} of ${sections.length}`, {
      x: 48,
      y: 36,
      size: 9,
      font: fontMono,
      color: rgb(0.45, 0.49, 0.56),
    });
  });

  const bytes = await doc.save();
  fs.writeFileSync(path.join(ROOT, 'public/samples/Quarterly_Engineering_Report.pdf'), bytes);
}

await createTechnicalManualPdf();
await createEngineeringReportPdf();
console.log('Generated icons, offline PDF.js assets, and sample PDFs successfully.');
