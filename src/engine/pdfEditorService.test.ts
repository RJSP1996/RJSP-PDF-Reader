import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  addAcroFormFieldsToPdf,
  applyWatermarkAndHeaders,
  buildBookletPrintPdf,
  buildCommentsSummaryPdf,
  buildNUpPrintPdf,
  buildPosterPrintPdf,
  createPdfFromLocalFiles,
  cropPdfPages,
  rebuildPdfWithOrder,
  sanitizeAndFlattenPdf,
  savePdfWithEdits,
  updatePdfMetadataAndOutline,
} from './pdfEditorService';

test('savePdfWithEdits persists AcroForm values, multi-line text, and rubber stamps', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();

  const nameField = form.createTextField('applicant_name');
  nameField.addToPage(page, { x: 50, y: 700, width: 200, height: 24 });

  const agreeBox = form.createCheckBox('agree_terms');
  agreeBox.addToPage(page, { x: 50, y: 660, width: 16, height: 16 });

  const roleSelect = form.createDropdown('role_select');
  roleSelect.addOptions(['Reviewer', 'Approver']);
  roleSelect.addToPage(page, { x: 50, y: 620, width: 160, height: 24 });

  const sourceBytes = await doc.save();

  const saved = await savePdfWithEdits(sourceBytes, {
    annotations: [
      {
        id: 'txt-1',
        pageNumber: 1,
        type: 'text',
        color: '#1e293b',
        opacity: 0.95,
        strokeWidth: 2,
        x: 0.1,
        y: 0.3,
        width: 0.3,
        height: 0.1,
        text: 'Line one\nLine two',
        author: 'Test User',
        createdAt: '2026-12-30T00:00:00.000Z',
      },
      {
        id: 'stamp-1',
        pageNumber: 1,
        type: 'stamp',
        color: '#16a34a',
        opacity: 0.92,
        strokeWidth: 2,
        x: 0.35,
        y: 0.2,
        width: 0.28,
        height: 0.08,
        stampLabel: 'APPROVED',
        stampSubtext: 'RJSP Reader · Dec 30, 2026',
        author: 'Test User',
        createdAt: '2026-12-30T00:00:00.000Z',
      },
    ],
    bookmarks: [],
    pageRotations: {},
    formValues: {
      applicant_name: 'Rodney Parian',
      agree_terms: true,
      role_select: 'Approver',
    },
  });

  const reloaded = await PDFDocument.load(saved);
  const reloadedForm = reloaded.getForm();
  assert.equal(reloadedForm.getTextField('applicant_name').getText(), 'Rodney Parian');
  assert.equal(reloadedForm.getCheckBox('agree_terms').isChecked(), true);
  assert.deepEqual(reloadedForm.getDropdown('role_select').getSelected(), ['Approver']);
  assert.ok(reloaded.getSubject()?.includes('RJSP_STATE_V1:'));
});

test('applyWatermarkAndHeaders applies watermark, header/footer, and page numbers cleanly', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  doc.addPage([612, 792]);
  const sourceBytes = await doc.save();

  const stamped = await applyWatermarkAndHeaders(sourceBytes, {
    watermarkText: 'CONFIDENTIAL',
    watermarkColor: '#e11d48',
    watermarkOpacity: 0.25,
    watermarkSize: 48,
    watermarkAngle: 45,
    headerText: 'Engineering Review',
    footerText: 'Internal Only',
    headerFooterAlign: 'center',
    addPageNumbers: true,
    pageNumberFormat: 'page-of',
    pageNumberPosition: 'bottom-right',
    targetPages: [1, 2],
  });

  const reloaded = await PDFDocument.load(stamped);
  assert.equal(reloaded.getPageCount(), 2);
  assert.ok(stamped.byteLength > sourceBytes.byteLength);
});

test('sanitizeAndFlattenPdf scrubs metadata, flattens forms/annots, and applies redactions', async () => {
  const doc = await PDFDocument.create();
  doc.setTitle('Secret Report');
  doc.setAuthor('Jane Doe');
  doc.setCreator('Custom Tool');
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  const f = form.createTextField('ssn');
  f.addToPage(page, { x: 40, y: 700, width: 140, height: 20 });
  const sourceBytes = await doc.save();

  const cleaned = await sanitizeAndFlattenPdf(sourceBytes, {
    annotations: [
      {
        id: 'red-1',
        pageNumber: 1,
        type: 'redact',
        color: '#111827',
        opacity: 1,
        strokeWidth: 2,
        x: 0.1,
        y: 0.1,
        width: 0.25,
        height: 0.05,
        text: 'Redacted SSN',
        author: 'Test',
        createdAt: '2026-12-30T00:00:00.000Z',
      },
    ],
    formValues: { ssn: '123-45-6789' },
    applyRedactions: true,
    flattenAnnotationsAndForms: true,
    scrubMetadata: true,
    removeAttachments: true,
  });

  const reloaded = await PDFDocument.load(cleaned, { updateMetadata: false });
  assert.equal(reloaded.getTitle() || '', '');
  assert.equal(reloaded.getAuthor() || '', '');
  assert.equal(reloaded.getSubject() || '', '');
  assert.equal(reloaded.getCreator() || '', '');
  assert.equal(reloaded.getForm().getFields().length, 0);
  assert.equal(reloaded.getPage(0).node.Annots(), undefined);
});

test('savePdfWithEdits embeds PNG image annotations and rebuildPdfWithOrder handles blank & duplicated pages', async () => {
  const doc = await PDFDocument.create();
  const p1 = doc.addPage([612, 792]);
  p1.drawText('Original Page 1', { x: 72, y: 700, size: 16 });
  const sourceBytes = await doc.save();

  // 1x1 transparent/colored PNG data URL
  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  const savedWithImage = await savePdfWithEdits(sourceBytes, {
    annotations: [
      {
        id: 'img-test-1',
        pageNumber: 1,
        type: 'image',
        color: '#111827',
        opacity: 0.9,
        strokeWidth: 1,
        x: 0.2,
        y: 0.25,
        width: 0.3,
        height: 0.2,
        imageDataUrl: tinyPngDataUrl,
        text: 'Inserted image',
        author: 'Test',
        createdAt: '2026-12-30T00:00:00.000Z',
      },
    ],
    bookmarks: [],
    pageRotations: {},
    formValues: {},
  });

  assert.ok(savedWithImage.byteLength > sourceBytes.byteLength);

  const rebuilt = await rebuildPdfWithOrder(savedWithImage, [
    { pageNumber: 1, rotationDelta: 0 },
    { pageNumber: 'blank', rotationDelta: 90, blankSize: { width: 612, height: 792 } },
    { pageNumber: 1, rotationDelta: 180 },
  ]);

  const reloaded = await PDFDocument.load(rebuilt);
  assert.equal(reloaded.getPageCount(), 3);
  assert.equal(reloaded.getPage(1).getRotation().angle, 90);
  assert.equal(reloaded.getPage(2).getRotation().angle, 180);
});

test('cropPdfPages updates CropBox and MediaBox for targeted and rotated pages', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  doc.addPage([600, 800]);
  const sourceBytes = await doc.save();

  const cropped = await cropPdfPages(sourceBytes, {
    cropRect: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
    targetPages: [2],
  });

  const reloaded = await PDFDocument.load(cropped);
  const p1Box = reloaded.getPage(0).getCropBox();
  const p2Box = reloaded.getPage(1).getCropBox();
  assert.equal(Math.round(p1Box.width), 600);
  assert.equal(Math.round(p1Box.height), 800);
  assert.equal(Math.round(p2Box.width), 300);
  assert.equal(Math.round(p2Box.height), 400);
  assert.equal(Math.round(p2Box.x), 60);
  assert.equal(Math.round(p2Box.y), 320);
});

test('createPdfFromLocalFiles supports custom font family & optional TrueType bytes via fontkit', async () => {
  let sampleTtf: Uint8Array | undefined;
  const candidatePaths = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  ];
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      sampleTtf = new Uint8Array(fs.readFileSync(p));
      break;
    }
  }

  const created = await createPdfFromLocalFiles(
    [
      {
        name: 'notes.txt',
        type: 'text/plain',
        bytes: new TextEncoder().encode('Line 1 custom font\nLine 2 verified'),
      },
    ],
    {
      fontFamily: sampleTtf ? 'System Sans' : 'Times New Roman',
      fontBytes: sampleTtf,
    }
  );

  const reloaded = await PDFDocument.load(created);
  assert.equal(reloaded.getPageCount(), 1);
  assert.ok(created.byteLength > 200);
});

test('savePdfWithEdits renders rich text boxes with size, bold, italic, align, and fill', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const sourceBytes = await doc.save();

  const saved = await savePdfWithEdits(sourceBytes, {
    annotations: [
      {
        id: 'rich-txt-1',
        pageNumber: 1,
        type: 'text',
        color: '#dc2626',
        opacity: 0.95,
        strokeWidth: 1,
        x: 0.12,
        y: 0.2,
        width: 0.5,
        height: 0.14,
        text: 'Executive summary callout line that wraps cleanly across lines.',
        fontFamily: 'Times New Roman',
        fontSize: 16,
        fontBold: true,
        fontItalic: true,
        textAlign: 'center',
        backgroundColor: '#fef08a',
        author: 'Tester',
        createdAt: '2026-12-30T00:00:00.000Z',
      },
    ],
    bookmarks: [],
    pageRotations: {},
    formValues: {},
  });

  const reloaded = await PDFDocument.load(saved);
  const subject = reloaded.getSubject() || '';
  assert.ok(subject.includes('"fontSize":16'));
  assert.ok(subject.includes('"fontBold":true'));
  assert.ok(subject.includes('"fontItalic":true'));
  assert.ok(subject.includes('"textAlign":"center"'));
  assert.ok(subject.includes('"backgroundColor":"#fef08a"'));
  assert.ok(reloaded.getPage(0).node.Annots() !== undefined);
});

test('updatePdfMetadataAndOutline updates info fields, preserves RJSP state, and writes PDF outline bookmarks', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  doc.addPage([612, 792]);
  doc.setSubject('Old Subject RJSP_STATE_V1:{"annotations":[],"bookmarks":[]}');
  const initial = await doc.save();

  const updated = await updatePdfMetadataAndOutline(initial, {
    metadata: {
      title: 'Annual Engineering Handbook',
      author: 'RJSP Team',
      subject: 'Updated Subject',
      keywords: 'engineering, pdf, offline',
      creator: 'RJSP PDF Reader',
      producer: 'RJSP Engine',
    },
    outline: [
      { id: 'o1', title: 'Chapter 1: Overview', pageNumber: 1 },
      { id: 'o2', title: 'Chapter 2: Details', pageNumber: 2 },
    ],
  });

  const reloaded = await PDFDocument.load(updated, { updateMetadata: false });
  assert.equal(reloaded.getTitle(), 'Annual Engineering Handbook');
  assert.equal(reloaded.getAuthor(), 'RJSP Team');
  assert.ok((reloaded.getSubject() || '').startsWith('Updated Subject'));
  assert.ok((reloaded.getSubject() || '').includes('RJSP_STATE_V1:'));
  assert.equal(reloaded.getKeywords(), 'engineering pdf offline');
  assert.equal(reloaded.getCreator(), 'RJSP PDF Reader');
  assert.equal(reloaded.getProducer(), 'RJSP Engine');

  // Confirm pdfjs-dist parses the generated /Outlines tree
  const task = getDocument({ data: updated.slice(), useWorkerFetch: false });
  const pdf = await task.promise;
  const outline = await pdf.getOutline();
  assert.equal(outline?.length, 2);
  assert.equal(outline?.[0]?.title, 'Chapter 1: Overview');
  assert.equal(outline?.[1]?.title, 'Chapter 2: Details');
  await task.destroy();
});

test('addAcroFormFieldsToPdf creates fillable text, multiline, checkbox, and dropdown fields', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const initial = await doc.save();

  const withFields = await addAcroFormFieldsToPdf(initial, [
    {
      id: 'f1',
      fieldType: 'text',
      name: 'full_name',
      pageNumber: 1,
      x: 0.1,
      y: 0.1,
      width: 0.4,
      height: 0.05,
      defaultValue: 'Rodney',
    },
    {
      id: 'f2',
      fieldType: 'text',
      name: 'notes',
      pageNumber: 1,
      x: 0.1,
      y: 0.2,
      width: 0.5,
      height: 0.12,
      multiline: true,
    },
    {
      id: 'f3',
      fieldType: 'checkbox',
      name: 'accept_terms',
      pageNumber: 1,
      x: 0.1,
      y: 0.36,
      width: 0.04,
      height: 0.03,
      checked: true,
    },
    {
      id: 'f4',
      fieldType: 'dropdown',
      name: 'region',
      pageNumber: 1,
      x: 0.1,
      y: 0.42,
      width: 0.35,
      height: 0.05,
      options: ['APAC', 'EMEA', 'AMER'],
      defaultValue: 'EMEA',
    },
  ]);

  const reloaded = await PDFDocument.load(withFields);
  const form = reloaded.getForm();
  assert.equal(form.getFields().length, 4);
  assert.equal(form.getTextField('full_name').getText(), 'Rodney');
  assert.equal(form.getTextField('notes').isMultiline(), true);
  assert.equal(form.getCheckBox('accept_terms').isChecked(), true);
  assert.deepEqual(form.getDropdown('region').getOptions(), ['APAC', 'EMEA', 'AMER']);
  assert.deepEqual(form.getDropdown('region').getSelected(), ['EMEA']);
});

test('buildNUpPrintPdf lays out 5 source pages across 3 landscape 2-up sheets', async () => {
  const src = await PDFDocument.create();
  for (let i = 0; i < 5; i++) {
    const p = src.addPage([612, 792]);
    p.drawText(`Page ${i + 1}`, { x: 40, y: 720, size: 18 });
  }
  const srcBytes = await src.save();

  const outBytes = await buildNUpPrintPdf(srcBytes, {
    pageNumbers: [1, 2, 3, 4, 5],
    nUp: 2,
    paper: 'letter',
    orientation: 'landscape',
    margins: 'small',
    scaleMode: 'fit',
    drawBorders: true,
  });

  const outDoc = await PDFDocument.load(outBytes);
  assert.equal(outDoc.getPageCount(), 3);
  const { width, height } = outDoc.getPage(0).getSize();
  assert.equal(Math.round(width), 792);
  assert.equal(Math.round(height), 612);
});

test('buildBookletPrintPdf creates saddle-stitch landscape spreads for both and front-only subsets', async () => {
  const src = await PDFDocument.create();
  for (let i = 0; i < 5; i++) {
    const p = src.addPage([612, 792]);
    p.drawText(`Page ${i + 1}`, { x: 40, y: 720, size: 18 });
  }
  const srcBytes = await src.save();

  const bothBytes = await buildBookletPrintPdf(srcBytes, {
    pageNumbers: [1, 2, 3, 4, 5],
    subset: 'both',
    binding: 'left',
    paper: 'letter',
    margins: 'small',
    autoRotate: true,
    drawBorders: true,
    showFoldLine: true,
  });
  const bothDoc = await PDFDocument.load(bothBytes);
  assert.equal(bothDoc.getPageCount(), 4);
  const { width, height } = bothDoc.getPage(0).getSize();
  assert.equal(Math.round(width), 792);
  assert.equal(Math.round(height), 612);

  const frontBytes = await buildBookletPrintPdf(srcBytes, {
    pageNumbers: [1, 2, 3, 4, 5],
    subset: 'front',
    binding: 'right',
    paper: 'a4',
    margins: 'none',
    autoRotate: true,
    drawBorders: false,
    showFoldLine: false,
  });
  const frontDoc = await PDFDocument.load(frontBytes);
  assert.equal(frontDoc.getPageCount(), 2);
});

test('buildCommentsSummaryPdf produces a valid formatted summary PDF with replies and resolved status', async () => {
  const bytes = await buildCommentsSummaryPdf('DesignSpec — v2.pdf', 12, [
    {
      id: 'sum-1',
      pageNumber: 2,
      type: 'note',
      color: '#facc15',
      opacity: 0.9,
      strokeWidth: 2,
      x: 0.1,
      y: 0.15,
      width: 0.03,
      height: 0.03,
      text: 'Verify thermal rating before final sign-off.',
      author: 'Elena',
      status: 'accepted',
      resolved: true,
      replies: [
        {
          id: 'r-1',
          author: 'Marcus',
          text: 'Confirmed 85C nominal in section 4.2.',
          createdAt: '2026-12-30T10:00:00.000Z',
        },
      ],
      createdAt: '2026-12-30T09:00:00.000Z',
    },
  ]);

  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
  assert.ok(bytes.byteLength > 800);

  // Confirm empty comments case also produces a clean 1-page PDF
  const emptyBytes = await buildCommentsSummaryPdf('Empty.pdf', 3, []);
  const emptyDoc = await PDFDocument.load(emptyBytes);
  assert.equal(emptyDoc.getPageCount(), 1);
});

test('buildPosterPrintPdf tiles a Letter page at 200% scale with cut marks and labels', async () => {
  const src = await PDFDocument.create();
  const p = src.addPage([612, 792]);
  p.drawText('Large Blueprint Poster', { x: 80, y: 400, size: 32 });
  const srcBytes = await src.save();

  const posterBytes = await buildPosterPrintPdf(srcBytes, {
    pageNumbers: [1],
    paper: 'letter',
    orientation: 'portrait',
    margins: 'small',
    tileScalePercent: 200,
    overlapInches: 0.25,
    cutMarks: true,
    labels: true,
    tileOnlyLargePages: false,
    fileName: 'Blueprint.pdf',
  });

  const outDoc = await PDFDocument.load(posterBytes);
  assert.ok(outDoc.getPageCount() >= 4);
  const { width, height } = outDoc.getPage(0).getSize();
  assert.equal(Math.round(width), 612);
  assert.equal(Math.round(height), 792);
});




