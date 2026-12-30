import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  type PDFObject,
  type PDFRef,
} from 'pdf-lib';

// ISO 32000-1 Table 3.19 Standard Security Handler padding string (32 bytes)
const PDF_PASSWORD_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

export interface PdfPermissionsOptions {
  allowPrint: boolean;
  allowCopy: boolean;
  allowModify: boolean;
  allowAnnotate: boolean;
}

export interface EncryptPdfOptions {
  userPassword: string;
  ownerPassword?: string;
  permissions: PdfPermissionsOptions;
  /** Optional 16-byte seed for deterministic unit testing */
  fileId?: Uint8Array;
}

// ---------------------------------------------------------------------------
// Pure TypeScript MD5 (RFC 1321) — zero external dependencies, 100% offline
// ---------------------------------------------------------------------------
const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

export function md5Bytes(input: Uint8Array): Uint8Array {
  const origLen = input.length;
  const bitLen = origLen * 8;
  const paddedLen = (((origLen + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[origLen] = 0x80;

  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const s = MD5_SHIFTS[i];
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

// ---------------------------------------------------------------------------
// Pure TypeScript RC4 Stream Cipher (symmetric encrypt / decrypt)
// ---------------------------------------------------------------------------
export function rc4Crypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;

  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
  }

  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + S[i]) & 0xff;
    const tmp = S[i];
    S[i] = S[j];
    S[j] = tmp;
    const t = (S[i] + S[j]) & 0xff;
    out[k] = data[k] ^ S[t];
  }
  return out;
}

// ---------------------------------------------------------------------------
// ISO 32000-1 Standard Security Handler (V=2, R=3, 128-bit RC4)
// ---------------------------------------------------------------------------
function padPassword(password: string): Uint8Array {
  const raw = new Uint8Array(password.length);
  for (let i = 0; i < password.length; i++) {
    raw[i] = password.charCodeAt(i) & 0xff;
  }
  const out = new Uint8Array(32);
  const copyLen = Math.min(32, raw.length);
  out.set(raw.subarray(0, copyLen), 0);
  if (copyLen < 32) {
    out.set(PDF_PASSWORD_PADDING.subarray(0, 32 - copyLen), copyLen);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function bytesToHexUpper(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, '0').toUpperCase();
  }
  return s;
}

function computeOwnerValue(ownerPassword: string, userPassword: string): Uint8Array {
  const ownerPadded = padPassword(ownerPassword || userPassword);
  let hash = md5Bytes(ownerPadded);
  for (let i = 0; i < 50; i++) {
    hash = md5Bytes(hash);
  }
  const rc4Key = hash.subarray(0, 16);
  let result = rc4Crypt(rc4Key, padPassword(userPassword));
  const stepKey = new Uint8Array(16);
  for (let i = 1; i <= 19; i++) {
    for (let j = 0; j < 16; j++) stepKey[j] = rc4Key[j] ^ i;
    result = rc4Crypt(stepKey, result);
  }
  return result;
}

function computeEncryptionKey(
  userPassword: string,
  ownerValue: Uint8Array,
  permissions: number,
  fileId: Uint8Array
): Uint8Array {
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, permissions, true);
  let hash = md5Bytes(concatBytes(padPassword(userPassword), ownerValue, pBytes, fileId));
  for (let i = 0; i < 50; i++) {
    hash = md5Bytes(hash.subarray(0, 16));
  }
  return hash.subarray(0, 16);
}

function computeUserValue(encKey: Uint8Array, fileId: Uint8Array): Uint8Array {
  const digest = md5Bytes(concatBytes(PDF_PASSWORD_PADDING, fileId));
  let result = rc4Crypt(encKey, digest);
  const stepKey = new Uint8Array(16);
  for (let i = 1; i <= 19; i++) {
    for (let j = 0; j < 16; j++) stepKey[j] = encKey[j] ^ i;
    result = rc4Crypt(stepKey, result);
  }
  const out = new Uint8Array(32);
  out.set(result, 0);
  return out;
}

function deriveObjectKey(encKey: Uint8Array, objNum: number, genNum: number): Uint8Array {
  const suffix = new Uint8Array([
    objNum & 0xff,
    (objNum >> 8) & 0xff,
    (objNum >> 16) & 0xff,
    genNum & 0xff,
    (genNum >> 8) & 0xff,
  ]);
  const digest = md5Bytes(concatBytes(encKey, suffix));
  return digest.subarray(0, Math.min(16, encKey.length + 5));
}

export function computePdfPermissionsBitmask(perms: PdfPermissionsOptions): number {
  // Bits 7-8 set (0xC0), bits 13-32 set (0xFFFFF000); bits 1-2 must be 0 per ISO 32000-1 Table 22
  let p = 0xfffff0c0 | 0;
  if (perms.allowPrint) {
    p |= (1 << 2) | (1 << 11); // Bit 3 (print) + Bit 12 (high-res print)
  }
  if (perms.allowModify) {
    p |= (1 << 3) | (1 << 10); // Bit 4 (modify contents) + Bit 11 (assemble)
  }
  if (perms.allowCopy) {
    p |= (1 << 4) | (1 << 9); // Bit 5 (copy) + Bit 10 (accessibility extract)
  }
  if (perms.allowAnnotate) {
    p |= (1 << 5) | (1 << 8); // Bit 6 (annotations) + Bit 9 (fill forms)
  }
  return p | 0;
}

function generateFileId(): Uint8Array {
  const id = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(id);
  } else {
    for (let i = 0; i < 16; i++) {
      id[i] = Math.floor(Math.random() * 256);
    }
  }
  return id;
}

function encryptNestedObject(obj: PDFObject, objKey: Uint8Array): PDFObject {
  if (obj instanceof PDFString) {
    return PDFHexString.of(bytesToHexUpper(rc4Crypt(objKey, obj.asBytes())));
  }
  if (obj instanceof PDFHexString) {
    return PDFHexString.of(bytesToHexUpper(rc4Crypt(objKey, obj.asBytes())));
  }
  if (obj instanceof PDFArray) {
    const size = obj.size();
    for (let i = 0; i < size; i++) {
      const child = obj.get(i);
      const next = encryptNestedObject(child, objKey);
      if (next !== child) {
        obj.set(i, next);
      }
    }
    return obj;
  }
  if (obj instanceof PDFDict) {
    const entries = obj.entries();
    for (const [k, v] of entries) {
      const next = encryptNestedObject(v, objKey);
      if (next !== v) {
        obj.set(k, next);
      }
    }
    return obj;
  }
  return obj;
}

/**
 * Encrypts a PDF buffer using ISO 32000-1 Standard Security Handler (V=2, R=3, 128-bit RC4).
 * Works 100% offline in both browser and Electron/Node environments.
 */
export async function encryptPdfBytes(
  sourceBytes: Uint8Array,
  options: EncryptPdfOptions
): Promise<Uint8Array> {
  if (!options.userPassword && !options.ownerPassword) {
    throw new Error('Enter at least a User Password or Owner Password to encrypt the PDF.');
  }

  // First normalize PDF to classic indirect objects (no compressed object streams)
  const srcDoc = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const normalizedBytes = await srcDoc.save({
    useObjectStreams: false,
    updateFieldAppearances: false,
  });

  const pdfDoc = await PDFDocument.load(normalizedBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const fileId = options.fileId && options.fileId.length === 16 ? options.fileId : generateFileId();
  const permissions = computePdfPermissionsBitmask(options.permissions);
  const ownerPassword = options.ownerPassword?.trim() || options.userPassword;
  const ownerValue = computeOwnerValue(ownerPassword, options.userPassword);
  const encKey = computeEncryptionKey(options.userPassword, ownerValue, permissions, fileId);
  const userValue = computeUserValue(encKey, fileId);

  // Remove any stale Encrypt reference before encrypting all live objects
  delete pdfDoc.context.trailerInfo.Encrypt;

  // Encrypt every indirect object's strings & stream bytes using Algorithm 1
  const indirectObjects: Array<[PDFRef, PDFObject]> = pdfDoc.context.enumerateIndirectObjects();
  for (const [ref, obj] of indirectObjects) {
    const objKey = deriveObjectKey(encKey, ref.objectNumber, ref.generationNumber);
    if (obj instanceof PDFRawStream) {
      const encStreamBytes = rc4Crypt(objKey, obj.contents);
      encryptNestedObject(obj.dict, objKey);
      const updatedStream = PDFRawStream.of(obj.dict, encStreamBytes);
      pdfDoc.context.assign(ref, updatedStream);
    } else {
      const updated = encryptNestedObject(obj, objKey);
      if (updated !== obj) {
        pdfDoc.context.assign(ref, updated);
      }
    }
  }

  // Register unencrypted /Encrypt dictionary and /ID array in the trailer
  const encryptDict = pdfDoc.context.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(permissions),
    O: PDFHexString.of(bytesToHexUpper(ownerValue)),
    U: PDFHexString.of(bytesToHexUpper(userValue)),
  });
  const encryptRef = pdfDoc.context.register(encryptDict);
  const idHex = PDFHexString.of(bytesToHexUpper(fileId));
  const idArray = pdfDoc.context.obj([idHex, idHex]);

  pdfDoc.context.trailerInfo.Encrypt = encryptRef;
  pdfDoc.context.trailerInfo.ID = idArray;

  return pdfDoc.save({
    useObjectStreams: false,
    updateFieldAppearances: false,
  });
}

/**
 * Fast byte-level check to verify whether a PDF buffer declares a trailer /Encrypt dictionary.
 */
export function isPdfEncryptedBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 32) return false;
  const tailLen = Math.min(bytes.length, 4096);
  const tailText = new TextDecoder('latin1').decode(bytes.subarray(bytes.length - tailLen));
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(tailText)) return true;
  if (/\/Encrypt\s*<</.test(tailText)) return true;
  return false;
}

function bytesEqual(a: Uint8Array, b: Uint8Array, len = a.length): boolean {
  if (a.length < len || b.length < len) return false;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function readPdfStringBytes(obj: PDFObject | undefined): Uint8Array | null {
  if (obj instanceof PDFString) return obj.asBytes();
  if (obj instanceof PDFHexString) return obj.asBytes();
  return null;
}

function computeEncryptionKeyV12(
  paddedUserPassword: Uint8Array,
  ownerValue: Uint8Array,
  permissions: number,
  fileId: Uint8Array,
  revision: number,
  keyLengthBytes: number
): Uint8Array {
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, permissions, true);
  let hash = md5Bytes(concatBytes(paddedUserPassword, ownerValue, pBytes, fileId));
  if (revision >= 3) {
    for (let i = 0; i < 50; i++) {
      hash = md5Bytes(hash.subarray(0, keyLengthBytes));
    }
  }
  return hash.subarray(0, keyLengthBytes);
}

function verifyUserPasswordR23(
  paddedUserPassword: Uint8Array,
  ownerValue: Uint8Array,
  userValue: Uint8Array,
  permissions: number,
  fileId: Uint8Array,
  revision: number,
  keyLengthBytes: number
): Uint8Array | null {
  const encKey = computeEncryptionKeyV12(
    paddedUserPassword,
    ownerValue,
    permissions,
    fileId,
    revision,
    keyLengthBytes
  );
  if (revision === 2) {
    const expectedU = rc4Crypt(encKey, PDF_PASSWORD_PADDING);
    return bytesEqual(expectedU, userValue, 32) ? encKey : null;
  }
  // Revision 3: Algorithm 5
  const digest = md5Bytes(concatBytes(PDF_PASSWORD_PADDING, fileId));
  let result = rc4Crypt(encKey, digest);
  const stepKey = new Uint8Array(encKey.length);
  for (let i = 1; i <= 19; i++) {
    for (let j = 0; j < encKey.length; j++) stepKey[j] = encKey[j] ^ i;
    result = rc4Crypt(stepKey, result);
  }
  return bytesEqual(result, userValue, 16) ? encKey : null;
}

function recoverUserPasswordFromOwner(
  ownerPassword: string,
  ownerValue: Uint8Array,
  revision: number,
  keyLengthBytes: number
): Uint8Array {
  let hash = md5Bytes(padPassword(ownerPassword));
  if (revision >= 3) {
    for (let i = 0; i < 50; i++) {
      hash = md5Bytes(hash);
    }
  }
  const rc4Key = hash.subarray(0, keyLengthBytes);
  let result: Uint8Array = ownerValue.slice(0, 32);
  if (revision === 2) {
    return rc4Crypt(rc4Key, result);
  }
  const stepKey = new Uint8Array(keyLengthBytes);
  for (let i = 19; i >= 0; i--) {
    for (let j = 0; j < keyLengthBytes; j++) stepKey[j] = rc4Key[j] ^ i;
    result = rc4Crypt(stepKey, result);
  }
  return result;
}

function decryptNestedObject(obj: PDFObject, objKey: Uint8Array): PDFObject {
  // RC4 is symmetric, so encrypt/decrypt perform the exact same XOR transform
  return encryptNestedObject(obj, objKey);
}

/**
 * Decrypts a password-protected PDF using ISO 32000-1 Standard Security Handler
 * (V=1/R=2 40-bit RC4 and V=2/R=3 128-bit RC4) and returns an unprotected PDF buffer.
 * Supports either the User (open) password or the Owner (permissions) password.
 */
export async function decryptPdfBytes(
  sourceBytes: Uint8Array,
  password: string
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const encryptRaw = pdfDoc.context.trailerInfo.Encrypt;
  if (!encryptRaw) {
    // Already unprotected — return clean normalized bytes
    return pdfDoc.save({ useObjectStreams: true, updateFieldAppearances: false });
  }

  const encryptRef = pdfDoc.context.trailerInfo.Encrypt as PDFRef;
  const encryptDict = pdfDoc.context.lookup(encryptRaw);
  if (!(encryptDict instanceof PDFDict)) {
    throw new Error('Unsupported PDF encryption dictionary format.');
  }

  const filterObj = encryptDict.get(PDFName.of('Filter'));
  if (filterObj instanceof PDFName && filterObj.decodeText() !== 'Standard') {
    throw new Error(`Unsupported security filter: ${filterObj.decodeText()}`);
  }

  const vObj = encryptDict.get(PDFName.of('V'));
  const rObj = encryptDict.get(PDFName.of('R'));
  const lenObj = encryptDict.get(PDFName.of('Length'));
  const pObj = encryptDict.get(PDFName.of('P'));

  const V = vObj instanceof PDFNumber ? vObj.asNumber() : 1;
  const R = rObj instanceof PDFNumber ? rObj.asNumber() : 2;
  if ((V !== 1 && V !== 2) || (R !== 2 && R !== 3)) {
    throw new Error(
      `This PDF uses encryption V=${V}, R=${R}. Offline decryption currently supports standard 40-bit and 128-bit RC4 PDFs.`
    );
  }

  const bitLen = lenObj instanceof PDFNumber ? lenObj.asNumber() : V === 1 ? 40 : 128;
  const keyLengthBytes = Math.min(16, Math.max(5, Math.floor(bitLen / 8)));
  const permissions = pObj instanceof PDFNumber ? pObj.asNumber() | 0 : 0;

  const ownerValue = readPdfStringBytes(encryptDict.get(PDFName.of('O')));
  const userValue = readPdfStringBytes(encryptDict.get(PDFName.of('U')));
  if (!ownerValue || !userValue) {
    throw new Error('PDF encryption dictionary is missing /O or /U entries.');
  }

  const idRaw = pdfDoc.context.lookup(pdfDoc.context.trailerInfo.ID);
  const fileId =
    idRaw instanceof PDFArray && idRaw.size() > 0
      ? readPdfStringBytes(idRaw.get(0)) ?? new Uint8Array(0)
      : new Uint8Array(0);

  // Attempt user password first (also handles empty user password)
  let encKey = verifyUserPasswordR23(
    padPassword(password),
    ownerValue,
    userValue,
    permissions,
    fileId,
    R,
    keyLengthBytes
  );

  // Fallback: attempt owner password (Algorithm 7 -> Algorithm 4/5)
  if (!encKey) {
    const recoveredUser = recoverUserPasswordFromOwner(password, ownerValue, R, keyLengthBytes);
    encKey = verifyUserPasswordR23(
      recoveredUser,
      ownerValue,
      userValue,
      permissions,
      fileId,
      R,
      keyLengthBytes
    );
  }

  if (!encKey) {
    throw new Error('Incorrect password. Please enter the valid User or Owner password.');
  }

  // Decrypt every indirect object except the /Encrypt dictionary itself
  const indirectObjects: Array<[PDFRef, PDFObject]> = pdfDoc.context.enumerateIndirectObjects();
  for (const [ref, obj] of indirectObjects) {
    if (encryptRef && ref.objectNumber === encryptRef.objectNumber && ref.generationNumber === encryptRef.generationNumber) {
      continue;
    }
    const objKey = deriveObjectKey(encKey, ref.objectNumber, ref.generationNumber);
    if (obj instanceof PDFRawStream) {
      const decStreamBytes = rc4Crypt(objKey, obj.contents);
      decryptNestedObject(obj.dict, objKey);
      pdfDoc.context.assign(ref, PDFRawStream.of(obj.dict, decStreamBytes));
    } else {
      const updated = decryptNestedObject(obj, objKey);
      if (updated !== obj) {
        pdfDoc.context.assign(ref, updated);
      }
    }
  }

  // Remove /Encrypt from trailer and delete the encrypt object if indirect
  delete pdfDoc.context.trailerInfo.Encrypt;
  if (encryptRef && typeof encryptRef.objectNumber === 'number') {
    pdfDoc.context.delete(encryptRef);
  }

  return pdfDoc.save({
    useObjectStreams: true,
    updateFieldAppearances: false,
  });
}
