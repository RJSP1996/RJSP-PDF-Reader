import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument, PasswordResponses } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  computePdfPermissionsBitmask,
  decryptPdfBytes,
  encryptPdfBytes,
  isPdfEncryptedBytes,
  md5Bytes,
  rc4Crypt,
} from './pdfSecurityService';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

test('md5Bytes matches RFC 1321 test vectors', () => {
  const enc = new TextEncoder();
  assert.equal(toHex(md5Bytes(enc.encode(''))), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(toHex(md5Bytes(enc.encode('abc'))), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(
    toHex(md5Bytes(enc.encode('message digest'))),
    'f96b697d7cb7938d525a2f31aaf161d0'
  );
});

test('rc4Crypt is symmetric for encrypt and decrypt', () => {
  const enc = new TextEncoder();
  const key = enc.encode('rjsp-secret-key');
  const plain = enc.encode('Hello 128-bit RC4 PDF Security!');
  const cipher = rc4Crypt(key, plain);
  assert.notEqual(toHex(cipher), toHex(plain));
  const decrypted = rc4Crypt(key, cipher);
  assert.equal(new TextDecoder().decode(decrypted), 'Hello 128-bit RC4 PDF Security!');
});

test('computePdfPermissionsBitmask sets ISO 32000-1 Table 22 bits accurately', () => {
  const none = computePdfPermissionsBitmask({
    allowPrint: false,
    allowCopy: false,
    allowModify: false,
    allowAnnotate: false,
  });
  assert.equal(none, -3904);

  const all = computePdfPermissionsBitmask({
    allowPrint: true,
    allowCopy: true,
    allowModify: true,
    allowAnnotate: true,
  });
  assert.equal(all, -4);

  const printOnly = computePdfPermissionsBitmask({
    allowPrint: true,
    allowCopy: false,
    allowModify: false,
    allowAnnotate: false,
  });
  assert.equal(printOnly & (1 << 2), 1 << 2);
  assert.equal(printOnly & (1 << 4), 0);
});

test('encryptPdfBytes creates a real RC4-128 PDF enforced by pdfjs-dist', async () => {
  const doc = await PDFDocument.create();
  doc.setTitle('Confidential Financial Brief');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Top Secret Quarterly Numbers', {
    x: 72,
    y: 700,
    size: 16,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });
  const plainBytes = await doc.save();
  assert.equal(isPdfEncryptedBytes(plainBytes), false);

  const encrypted = await encryptPdfBytes(plainBytes, {
    userPassword: 'user123',
    ownerPassword: 'owner456',
    permissions: {
      allowPrint: true,
      allowCopy: false,
      allowModify: false,
      allowAnnotate: true,
    },
    fileId: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
  });

  assert.equal(isPdfEncryptedBytes(encrypted), true);

  // 1. Opening without password must trigger NEED_PASSWORD
  let neededPassword = false;
  try {
    const task = getDocument({ data: encrypted.slice(), useWorkerFetch: false });
    task.onPassword = (_update: any, reason: number) => {
      if (reason === PasswordResponses.NEED_PASSWORD) {
        neededPassword = true;
      }
      void task.destroy();
    };
    await task.promise;
  } catch {
    // Expected abort after password prompt callback
  }
  assert.equal(neededPassword, true);

  // 2. Opening with wrong password must trigger INCORRECT_PASSWORD
  let wrongRejected = false;
  try {
    const task = getDocument({ data: encrypted.slice(), password: 'wrong', useWorkerFetch: false });
    task.onPassword = (_update: any, reason: number) => {
      if (reason === PasswordResponses.INCORRECT_PASSWORD) {
        wrongRejected = true;
      }
      void task.destroy();
    };
    await task.promise;
  } catch {
    // Expected abort after incorrect password
  }
  assert.equal(wrongRejected, true);

  // 3. Opening with correct user password must decrypt text cleanly
  const userTask = getDocument({ data: encrypted.slice(), password: 'user123', useWorkerFetch: false });
  const userPdf = await userTask.promise;
  assert.equal(userPdf.numPages, 1);
  const p1 = await userPdf.getPage(1);
  const content = await p1.getTextContent();
  const extracted = content.items.map((it: any) => it.str || '').join(' ');
  assert.ok(extracted.includes('Top Secret Quarterly Numbers'));
  await userTask.destroy();

  // 4. Opening with owner password must also decrypt cleanly
  const ownerTask = getDocument({ data: encrypted.slice(), password: 'owner456', useWorkerFetch: false });
  const ownerPdf = await ownerTask.promise;
  assert.equal(ownerPdf.numPages, 1);
  await ownerTask.destroy();
});

test('decryptPdfBytes unlocks RC4-128 PDF with user or owner password and rejects wrong password', async () => {
  const doc = await PDFDocument.create();
  doc.setTitle('Protected Contract');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Signed Agreement Ready To Unlock', {
    x: 64,
    y: 700,
    size: 14,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });
  const plainBytes = await doc.save();

  const encrypted = await encryptPdfBytes(plainBytes, {
    userPassword: 'open-pw',
    ownerPassword: 'admin-pw',
    permissions: {
      allowPrint: true,
      allowCopy: false,
      allowModify: false,
      allowAnnotate: false,
    },
    fileId: new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 6]),
  });
  assert.equal(isPdfEncryptedBytes(encrypted), true);

  // Wrong password must reject
  await assert.rejects(() => decryptPdfBytes(encrypted, 'nope'), /Incorrect password/);

  // Unlock with User password
  const unlockedByUser = await decryptPdfBytes(encrypted, 'open-pw');
  assert.equal(isPdfEncryptedBytes(unlockedByUser), false);
  const userLoaded = await PDFDocument.load(unlockedByUser);
  assert.equal(userLoaded.getTitle(), 'Protected Contract');

  // Verify pdfjs-dist reads unlocked PDF without any password prompt
  const noPwTask = getDocument({ data: unlockedByUser.slice(), useWorkerFetch: false });
  const noPwPdf = await noPwTask.promise;
  assert.equal(noPwPdf.numPages, 1);
  const textContent = await (await noPwPdf.getPage(1)).getTextContent();
  const fullText = textContent.items.map((it: any) => it.str || '').join(' ');
  assert.ok(fullText.includes('Signed Agreement Ready To Unlock'));
  await noPwTask.destroy();

  // Unlock with Owner password
  const unlockedByOwner = await decryptPdfBytes(encrypted, 'admin-pw');
  assert.equal(isPdfEncryptedBytes(unlockedByOwner), false);
  const ownerLoaded = await PDFDocument.load(unlockedByOwner);
  assert.equal(ownerLoaded.getTitle(), 'Protected Contract');
});
