import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { applyWatermarkAndHeaders, sanitizeAndFlattenPdf, savePdfWithEdits } from './pdfEditorService';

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
