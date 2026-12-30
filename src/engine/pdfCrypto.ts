/**
 * Pure TypeScript cryptographic primitives for ISO 32000-2 / PDF 2.0 AES-256 (V=5, R=6).
 * Zero external dependencies — works 100% offline in browsers, Electron, and Node.js.
 *
 * Includes:
 * - SHA-256, SHA-384, SHA-512 (FIPS 180-4)
 * - AES-128 / AES-256 block cipher, ECB, and CBC with optional PKCS#7 padding (FIPS 197)
 */

// ---------------------------------------------------------------------------
// SHA-256 (FIPS 180-4)
// ---------------------------------------------------------------------------
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256(data: Uint8Array): Uint8Array {
  const len = data.length;
  const bitLen = len * 8;
  const paddedLen = (((len + 9) + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, h0, false);
  ov.setUint32(4, h1, false);
  ov.setUint32(8, h2, false);
  ov.setUint32(12, h3, false);
  ov.setUint32(16, h4, false);
  ov.setUint32(20, h5, false);
  ov.setUint32(24, h6, false);
  ov.setUint32(28, h7, false);
  return out;
}

// ---------------------------------------------------------------------------
// SHA-384 / SHA-512 (FIPS 180-4, using BigInt 64-bit math)
// ---------------------------------------------------------------------------
const M64 = 0xffffffffffffffffn;

const SHA512_K = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | (x << (64n - n))) & M64;
}

function sha512Core(data: Uint8Array, init: bigint[], outBytes: number): Uint8Array {
  const len = data.length;
  const bitLen = BigInt(len) * 8n;
  const paddedLen = Math.ceil((len + 17) / 128) * 128;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setBigUint64(paddedLen - 16, bitLen >> 64n, false);
  view.setBigUint64(paddedLen - 8, bitLen & M64, false);

  let [h0, h1, h2, h3, h4, h5, h6, h7] = init;
  const w = new Array<bigint>(80);

  for (let offset = 0; offset < paddedLen; offset += 128) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getBigUint64(offset + i * 8, false);
    }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(w[i - 15], 1n) ^ rotr64(w[i - 15], 8n) ^ (w[i - 15] >> 7n);
      const s1 = rotr64(w[i - 2], 19n) ^ rotr64(w[i - 2], 61n) ^ (w[i - 2] >> 6n);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & M64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & M64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[i] + w[i]) & M64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & M64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & M64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & M64;
    }

    h0 = (h0 + a) & M64;
    h1 = (h1 + b) & M64;
    h2 = (h2 + c) & M64;
    h3 = (h3 + d) & M64;
    h4 = (h4 + e) & M64;
    h5 = (h5 + f) & M64;
    h6 = (h6 + g) & M64;
    h7 = (h7 + h) & M64;
  }

  const full = new Uint8Array(64);
  const ov = new DataView(full.buffer);
  ov.setBigUint64(0, h0, false);
  ov.setBigUint64(8, h1, false);
  ov.setBigUint64(16, h2, false);
  ov.setBigUint64(24, h3, false);
  ov.setBigUint64(32, h4, false);
  ov.setBigUint64(40, h5, false);
  ov.setBigUint64(48, h6, false);
  ov.setBigUint64(56, h7, false);
  return full.slice(0, outBytes);
}

export function sha512(data: Uint8Array): Uint8Array {
  return sha512Core(
    data,
    [
      0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
      0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
    ],
    64
  );
}

export function sha384(data: Uint8Array): Uint8Array {
  return sha512Core(
    data,
    [
      0xcbbb9d5dc1059ed8n, 0x629a292a367cd507n, 0x9159015a3070dd17n, 0x152fecd8f70e5939n,
      0x67332667ffc00b31n, 0x8eb44a8768581511n, 0xdb0c2e0d64f98fa7n, 0x47b5481dbefa4fa4n,
    ],
    48
  );
}

// ---------------------------------------------------------------------------
// AES-128 & AES-256 (FIPS 197)
// ---------------------------------------------------------------------------
const AES_SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const AES_INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  AES_INV_SBOX[AES_SBOX[i]] = i;
}

const AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function xtime(a: number): number {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
}

function gfMul(a: number, b: number): number {
  let res = 0;
  let x = a;
  let y = b;
  for (let i = 0; i < 8; i++) {
    if (y & 1) res ^= x;
    x = xtime(x);
    y >>= 1;
  }
  return res;
}

function expandAesKey(key: Uint8Array): { roundKeys: Uint8Array; rounds: number } {
  const nk = key.length / 4; // 4 (AES-128) or 8 (AES-256)
  if (nk !== 4 && nk !== 8) {
    throw new Error(`Unsupported AES key length: ${key.length * 8} bits`);
  }
  const nr = nk + 6; // 10 or 14
  const totalBytes = 16 * (nr + 1);
  const rk = new Uint8Array(totalBytes);
  rk.set(key);

  const tmp = new Uint8Array(4);
  let bytesGenerated = key.length;
  let rconIdx = 0;

  while (bytesGenerated < totalBytes) {
    tmp[0] = rk[bytesGenerated - 4];
    tmp[1] = rk[bytesGenerated - 3];
    tmp[2] = rk[bytesGenerated - 2];
    tmp[3] = rk[bytesGenerated - 1];

    const wordIdx = bytesGenerated / 4;
    if (wordIdx % nk === 0) {
      const t = tmp[0];
      tmp[0] = AES_SBOX[tmp[1]] ^ AES_RCON[rconIdx++];
      tmp[1] = AES_SBOX[tmp[2]];
      tmp[2] = AES_SBOX[tmp[3]];
      tmp[3] = AES_SBOX[t];
    } else if (nk === 8 && wordIdx % nk === 4) {
      tmp[0] = AES_SBOX[tmp[0]];
      tmp[1] = AES_SBOX[tmp[1]];
      tmp[2] = AES_SBOX[tmp[2]];
      tmp[3] = AES_SBOX[tmp[3]];
    }

    for (let i = 0; i < 4; i++) {
      rk[bytesGenerated + i] = rk[bytesGenerated - key.length + i] ^ tmp[i];
    }
    bytesGenerated += 4;
  }

  return { roundKeys: rk, rounds: nr };
}

function aesEncryptBlock(
  input: Uint8Array,
  inOffset: number,
  out: Uint8Array,
  outOffset: number,
  rk: Uint8Array,
  rounds: number
): void {
  const s = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] = input[inOffset + i] ^ rk[i];

  for (let round = 1; round < rounds; round++) {
    // SubBytes + ShiftRows
    const t0 = AES_SBOX[s[0]];
    const t1 = AES_SBOX[s[5]];
    const t2 = AES_SBOX[s[10]];
    const t3 = AES_SBOX[s[15]];
    const t4 = AES_SBOX[s[4]];
    const t5 = AES_SBOX[s[9]];
    const t6 = AES_SBOX[s[14]];
    const t7 = AES_SBOX[s[3]];
    const t8 = AES_SBOX[s[8]];
    const t9 = AES_SBOX[s[13]];
    const t10 = AES_SBOX[s[2]];
    const t11 = AES_SBOX[s[7]];
    const t12 = AES_SBOX[s[12]];
    const t13 = AES_SBOX[s[1]];
    const t14 = AES_SBOX[s[6]];
    const t15 = AES_SBOX[s[11]];

    // MixColumns + AddRoundKey
    const kOff = round * 16;
    let x = t0 ^ t1 ^ t2 ^ t3;
    s[0] = t0 ^ x ^ xtime(t0 ^ t1) ^ rk[kOff + 0];
    s[1] = t1 ^ x ^ xtime(t1 ^ t2) ^ rk[kOff + 1];
    s[2] = t2 ^ x ^ xtime(t2 ^ t3) ^ rk[kOff + 2];
    s[3] = t3 ^ x ^ xtime(t3 ^ t0) ^ rk[kOff + 3];

    x = t4 ^ t5 ^ t6 ^ t7;
    s[4] = t4 ^ x ^ xtime(t4 ^ t5) ^ rk[kOff + 4];
    s[5] = t5 ^ x ^ xtime(t5 ^ t6) ^ rk[kOff + 5];
    s[6] = t6 ^ x ^ xtime(t6 ^ t7) ^ rk[kOff + 6];
    s[7] = t7 ^ x ^ xtime(t7 ^ t4) ^ rk[kOff + 7];

    x = t8 ^ t9 ^ t10 ^ t11;
    s[8] = t8 ^ x ^ xtime(t8 ^ t9) ^ rk[kOff + 8];
    s[9] = t9 ^ x ^ xtime(t9 ^ t10) ^ rk[kOff + 9];
    s[10] = t10 ^ x ^ xtime(t10 ^ t11) ^ rk[kOff + 10];
    s[11] = t11 ^ x ^ xtime(t11 ^ t8) ^ rk[kOff + 11];

    x = t12 ^ t13 ^ t14 ^ t15;
    s[12] = t12 ^ x ^ xtime(t12 ^ t13) ^ rk[kOff + 12];
    s[13] = t13 ^ x ^ xtime(t13 ^ t14) ^ rk[kOff + 13];
    s[14] = t14 ^ x ^ xtime(t14 ^ t15) ^ rk[kOff + 14];
    s[15] = t15 ^ x ^ xtime(t15 ^ t12) ^ rk[kOff + 15];
  }

  // Final round (no MixColumns)
  const fOff = rounds * 16;
  out[outOffset + 0] = AES_SBOX[s[0]] ^ rk[fOff + 0];
  out[outOffset + 1] = AES_SBOX[s[5]] ^ rk[fOff + 1];
  out[outOffset + 2] = AES_SBOX[s[10]] ^ rk[fOff + 2];
  out[outOffset + 3] = AES_SBOX[s[15]] ^ rk[fOff + 3];
  out[outOffset + 4] = AES_SBOX[s[4]] ^ rk[fOff + 4];
  out[outOffset + 5] = AES_SBOX[s[9]] ^ rk[fOff + 5];
  out[outOffset + 6] = AES_SBOX[s[14]] ^ rk[fOff + 6];
  out[outOffset + 7] = AES_SBOX[s[3]] ^ rk[fOff + 7];
  out[outOffset + 8] = AES_SBOX[s[8]] ^ rk[fOff + 8];
  out[outOffset + 9] = AES_SBOX[s[13]] ^ rk[fOff + 9];
  out[outOffset + 10] = AES_SBOX[s[2]] ^ rk[fOff + 10];
  out[outOffset + 11] = AES_SBOX[s[7]] ^ rk[fOff + 11];
  out[outOffset + 12] = AES_SBOX[s[12]] ^ rk[fOff + 12];
  out[outOffset + 13] = AES_SBOX[s[1]] ^ rk[fOff + 13];
  out[outOffset + 14] = AES_SBOX[s[6]] ^ rk[fOff + 14];
  out[outOffset + 15] = AES_SBOX[s[11]] ^ rk[fOff + 15];
}

function aesDecryptBlock(
  input: Uint8Array,
  inOffset: number,
  out: Uint8Array,
  outOffset: number,
  rk: Uint8Array,
  rounds: number
): void {
  const s = new Uint8Array(16);
  const fOff = rounds * 16;
  for (let i = 0; i < 16; i++) s[i] = input[inOffset + i] ^ rk[fOff + i];

  for (let round = rounds - 1; round >= 1; round--) {
    // InvShiftRows + InvSubBytes
    const t0 = AES_INV_SBOX[s[0]];
    const t1 = AES_INV_SBOX[s[13]];
    const t2 = AES_INV_SBOX[s[10]];
    const t3 = AES_INV_SBOX[s[7]];
    const t4 = AES_INV_SBOX[s[4]];
    const t5 = AES_INV_SBOX[s[1]];
    const t6 = AES_INV_SBOX[s[14]];
    const t7 = AES_INV_SBOX[s[11]];
    const t8 = AES_INV_SBOX[s[8]];
    const t9 = AES_INV_SBOX[s[5]];
    const t10 = AES_INV_SBOX[s[2]];
    const t11 = AES_INV_SBOX[s[15]];
    const t12 = AES_INV_SBOX[s[12]];
    const t13 = AES_INV_SBOX[s[9]];
    const t14 = AES_INV_SBOX[s[6]];
    const t15 = AES_INV_SBOX[s[3]];

    // AddRoundKey
    const kOff = round * 16;
    const a0 = t0 ^ rk[kOff + 0];
    const a1 = t1 ^ rk[kOff + 1];
    const a2 = t2 ^ rk[kOff + 2];
    const a3 = t3 ^ rk[kOff + 3];
    const a4 = t4 ^ rk[kOff + 4];
    const a5 = t5 ^ rk[kOff + 5];
    const a6 = t6 ^ rk[kOff + 6];
    const a7 = t7 ^ rk[kOff + 7];
    const a8 = t8 ^ rk[kOff + 8];
    const a9 = t9 ^ rk[kOff + 9];
    const a10 = t10 ^ rk[kOff + 10];
    const a11 = t11 ^ rk[kOff + 11];
    const a12 = t12 ^ rk[kOff + 12];
    const a13 = t13 ^ rk[kOff + 13];
    const a14 = t14 ^ rk[kOff + 14];
    const a15 = t15 ^ rk[kOff + 15];

    // InvMixColumns
    s[0] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
    s[1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
    s[2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
    s[3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);

    s[4] = gfMul(a4, 14) ^ gfMul(a5, 11) ^ gfMul(a6, 13) ^ gfMul(a7, 9);
    s[5] = gfMul(a4, 9) ^ gfMul(a5, 14) ^ gfMul(a6, 11) ^ gfMul(a7, 13);
    s[6] = gfMul(a4, 13) ^ gfMul(a5, 9) ^ gfMul(a6, 14) ^ gfMul(a7, 11);
    s[7] = gfMul(a4, 11) ^ gfMul(a5, 13) ^ gfMul(a6, 9) ^ gfMul(a7, 14);

    s[8] = gfMul(a8, 14) ^ gfMul(a9, 11) ^ gfMul(a10, 13) ^ gfMul(a11, 9);
    s[9] = gfMul(a8, 9) ^ gfMul(a9, 14) ^ gfMul(a10, 11) ^ gfMul(a11, 13);
    s[10] = gfMul(a8, 13) ^ gfMul(a9, 9) ^ gfMul(a10, 14) ^ gfMul(a11, 11);
    s[11] = gfMul(a8, 11) ^ gfMul(a9, 13) ^ gfMul(a10, 9) ^ gfMul(a11, 14);

    s[12] = gfMul(a12, 14) ^ gfMul(a13, 11) ^ gfMul(a14, 13) ^ gfMul(a15, 9);
    s[13] = gfMul(a12, 9) ^ gfMul(a13, 14) ^ gfMul(a14, 11) ^ gfMul(a15, 13);
    s[14] = gfMul(a12, 13) ^ gfMul(a13, 9) ^ gfMul(a14, 14) ^ gfMul(a15, 11);
    s[15] = gfMul(a12, 11) ^ gfMul(a13, 13) ^ gfMul(a14, 9) ^ gfMul(a15, 14);
  }

  out[outOffset + 0] = AES_INV_SBOX[s[0]] ^ rk[0];
  out[outOffset + 1] = AES_INV_SBOX[s[13]] ^ rk[1];
  out[outOffset + 2] = AES_INV_SBOX[s[10]] ^ rk[2];
  out[outOffset + 3] = AES_INV_SBOX[s[7]] ^ rk[3];
  out[outOffset + 4] = AES_INV_SBOX[s[4]] ^ rk[4];
  out[outOffset + 5] = AES_INV_SBOX[s[1]] ^ rk[5];
  out[outOffset + 6] = AES_INV_SBOX[s[14]] ^ rk[6];
  out[outOffset + 7] = AES_INV_SBOX[s[11]] ^ rk[7];
  out[outOffset + 8] = AES_INV_SBOX[s[8]] ^ rk[8];
  out[outOffset + 9] = AES_INV_SBOX[s[5]] ^ rk[9];
  out[outOffset + 10] = AES_INV_SBOX[s[2]] ^ rk[10];
  out[outOffset + 11] = AES_INV_SBOX[s[15]] ^ rk[11];
  out[outOffset + 12] = AES_INV_SBOX[s[12]] ^ rk[12];
  out[outOffset + 13] = AES_INV_SBOX[s[9]] ^ rk[13];
  out[outOffset + 14] = AES_INV_SBOX[s[6]] ^ rk[14];
  out[outOffset + 15] = AES_INV_SBOX[s[3]] ^ rk[15];
}

export function aesEcbEncrypt(key: Uint8Array, plaintext: Uint8Array): Uint8Array {
  if (plaintext.length % 16 !== 0) {
    throw new Error('AES-ECB plaintext must be a multiple of 16 bytes.');
  }
  const { roundKeys, rounds } = expandAesKey(key);
  const out = new Uint8Array(plaintext.length);
  for (let i = 0; i < plaintext.length; i += 16) {
    aesEncryptBlock(plaintext, i, out, i, roundKeys, rounds);
  }
  return out;
}

export function aesCbcEncrypt(
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
  pkcs7Pad: boolean
): Uint8Array {
  if (iv.length !== 16) throw new Error('AES-CBC IV must be 16 bytes.');
  const { roundKeys, rounds } = expandAesKey(key);

  let data = plaintext;
  if (pkcs7Pad) {
    const padLen = 16 - (plaintext.length % 16);
    const padded = new Uint8Array(plaintext.length + padLen);
    padded.set(plaintext);
    padded.fill(padLen, plaintext.length);
    data = padded;
  } else if (plaintext.length % 16 !== 0) {
    throw new Error('Unpadded AES-CBC plaintext must be a multiple of 16 bytes.');
  }

  const out = new Uint8Array(data.length);
  const block = new Uint8Array(16);
  let prev = iv;

  for (let i = 0; i < data.length; i += 16) {
    for (let j = 0; j < 16; j++) block[j] = data[i + j] ^ prev[j];
    aesEncryptBlock(block, 0, out, i, roundKeys, rounds);
    prev = out.subarray(i, i + 16);
  }
  return out;
}

export function aesCbcDecrypt(
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  pkcs7Unpad: boolean
): Uint8Array {
  if (iv.length !== 16) throw new Error('AES-CBC IV must be 16 bytes.');
  if (ciphertext.length === 0) return new Uint8Array(0);
  if (ciphertext.length % 16 !== 0) {
    throw new Error('AES-CBC ciphertext must be a multiple of 16 bytes.');
  }
  const { roundKeys, rounds } = expandAesKey(key);
  const out = new Uint8Array(ciphertext.length);
  let prev = iv;

  for (let i = 0; i < ciphertext.length; i += 16) {
    aesDecryptBlock(ciphertext, i, out, i, roundKeys, rounds);
    for (let j = 0; j < 16; j++) out[i + j] ^= prev[j];
    prev = ciphertext.subarray(i, i + 16);
  }

  if (!pkcs7Unpad) return out;

  const padLen = out[out.length - 1];
  if (padLen < 1 || padLen > 16 || padLen > out.length) {
    throw new Error('Invalid PKCS#7 padding in decrypted PDF data.');
  }
  for (let i = out.length - padLen; i < out.length; i++) {
    if (out[i] !== padLen) {
      throw new Error('Corrupted PKCS#7 padding in decrypted PDF data.');
    }
  }
  return out.subarray(0, out.length - padLen);
}
