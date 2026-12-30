import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument, PasswordResponses } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  computePdfPermissionsBitmask,
  decryptPdfBytes,
  detectPdfEncryptionInfo,
  encryptPdfBytes,
  isPdfEncryptedBytes,
  md5Bytes,
  rc4Crypt,
} from './pdfSecurityService';
import {
  aesCbcDecrypt,
  aesCbcEncrypt,
  aesEcbEncrypt,
  sha256,
  sha384,
  sha512,
} from './pdfCrypto';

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
    algorithm: 'rc4-128',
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
    algorithm: 'rc4-128',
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

test('pdfCrypto matches FIPS 180-4 SHA and FIPS 197 AES test vectors', () => {
  const enc = new TextEncoder();
  const abc = enc.encode('abc');

  assert.equal(
    toHex(sha256(abc)),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
  assert.equal(
    toHex(sha384(abc)),
    'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7'
  );
  assert.equal(
    toHex(sha512(abc)),
    'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'
  );

  // FIPS 197 Appendix C.1 AES-128
  const k128 = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f]);
  const pt = new Uint8Array([0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
  assert.equal(toHex(aesEcbEncrypt(k128, pt)), '69c4e0d86a7b0430d8cdb78070b4c55a');

  // FIPS 197 Appendix C.3 AES-256
  const k256 = new Uint8Array([
    0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f,
    0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f,
  ]);
  assert.equal(toHex(aesEcbEncrypt(k256, pt)), '8ea2b7ca516745bfeafc49904b496089');

  // AES-256-CBC round-trip with PKCS#7 padding
  const iv = new Uint8Array(16).fill(7);
  const message = enc.encode('ISO 32000-2 AES-256-CBC PDF encryption check!');
  const ct = aesCbcEncrypt(k256, iv, message, true);
  assert.equal(new TextDecoder().decode(aesCbcDecrypt(k256, iv, ct, true)), 'ISO 32000-2 AES-256-CBC PDF encryption check!');
});

test('encryptPdfBytes defaults to AES-256 (V=5, R=6) enforced by pdfjs-dist and unlocks cleanly', async () => {
  const doc = await PDFDocument.create();
  doc.setTitle('AES-256 Confidential Report');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('AES-256 Secured Document Body', {
    x: 72,
    y: 700,
    size: 16,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });
  const plainBytes = await doc.save();

  const encrypted = await encryptPdfBytes(plainBytes, {
    userPassword: 'User@2026!',
    ownerPassword: 'Owner#2026!',
    permissions: {
      allowPrint: true,
      allowCopy: false,
      allowModify: false,
      allowAnnotate: true,
    },
  });

  assert.equal(isPdfEncryptedBytes(encrypted), true);
  const info = await detectPdfEncryptionInfo(encrypted);
  assert.equal(info.isEncrypted, true);
  assert.equal(info.version, 5);
  assert.equal(info.revision, 6);
  assert.equal(info.keyLengthBits, 256);

  // Verify pdfjs-dist rejects wrong password
  let wrongRejected = false;
  try {
    const task = getDocument({ data: encrypted.slice(), password: 'bad', useWorkerFetch: false });
    task.onPassword = (_u: any, reason: number) => {
      if (reason === PasswordResponses.INCORRECT_PASSWORD) wrongRejected = true;
      void task.destroy();
    };
    await task.promise;
  } catch {
    // Expected
  }
  assert.equal(wrongRejected, true);

  // Verify pdfjs-dist opens with User password
  const userTask = getDocument({ data: encrypted.slice(), password: 'User@2026!', useWorkerFetch: false });
  const userPdf = await userTask.promise;
  const userText = (await (await userPdf.getPage(1)).getTextContent()).items
    .map((it: any) => it.str || '')
    .join(' ');
  assert.ok(userText.includes('AES-256 Secured Document Body'));
  await userTask.destroy();

  // Verify pdfjs-dist opens with Owner password
  const ownerTask = getDocument({ data: encrypted.slice(), password: 'Owner#2026!', useWorkerFetch: false });
  const ownerPdf = await ownerTask.promise;
  assert.equal(ownerPdf.numPages, 1);
  await ownerTask.destroy();

  // Verify decryptPdfBytes rejects wrong password and unlocks with both User & Owner
  await assert.rejects(() => decryptPdfBytes(encrypted, 'wrong'), /Incorrect password/);

  const unlockedUser = await decryptPdfBytes(encrypted, 'User@2026!');
  assert.equal(isPdfEncryptedBytes(unlockedUser), false);
  const loadedUser = await PDFDocument.load(unlockedUser);
  assert.equal(loadedUser.getTitle(), 'AES-256 Confidential Report');

  const unlockedOwner = await decryptPdfBytes(encrypted, 'Owner#2026!');
  assert.equal(isPdfEncryptedBytes(unlockedOwner), false);
  const noPwTask = getDocument({ data: unlockedOwner.slice(), useWorkerFetch: false });
  const noPwPdf = await noPwTask.promise;
  const plainText = (await (await noPwPdf.getPage(1)).getTextContent()).items
    .map((it: any) => it.str || '')
    .join(' ');
  assert.ok(plainText.includes('AES-256 Secured Document Body'));
  await noPwTask.destroy();
});
