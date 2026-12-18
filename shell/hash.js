/* The <hash> in /<system>/<hash>: a fingerprint of the files a system runs.

   The same files always give the same fingerprint, on any computer, so a link
   names exactly what it runs. Nothing is stored yet; when storage is added,
   the fingerprint becomes the key the files are stored under.

   Each system turns its package into a list of { name, bytes } (its
   "canonical" form: what it actually runs, in a fixed layout). This file hashes
   that list. Changing anything below changes every link, so the format has a
   version number, and tests/shell.test.js pins a known value.

   Format v1, hashed with SHA-256:
     "emulator.sh package v1\n" + systemId + "\n"
     then for each file, sorted by name:  name + "\n" + byteLength + "\n" + bytes + "\n"
   The first 16 bytes of the digest are written in lowercase base32 (RFC 4648,
   no padding): 26 characters from a-z and 2-7.

   Browsers only offer their own SHA-256 (crypto.subtle) on secure pages:
   https, or http://localhost. Anywhere else this file uses its own copy,
   which gives exactly the same result. */
(function () {
  'use strict';
  const Emu = window.Emu = window.Emu || {};
  const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
  const LENGTH = 26;

  // SHA-256 in plain JavaScript (FIPS 180-4), for pages where crypto.subtle is missing
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);
  function sha256js(data) {
    const len = data.length;
    const total = Math.ceil((len + 9) / 64) * 64;
    const buf = new Uint8Array(total);
    buf.set(data);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, Math.floor(len / 0x20000000));      // message length in bits, high word
    dv.setUint32(total - 4, (len * 8) >>> 0);                   // and low word
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
    return out;
  }
  async function sha256(data) {
    const subtle = typeof crypto !== 'undefined' && crypto.subtle;
    if (subtle && !Emu.forceBuiltInSha256) return new Uint8Array(await subtle.digest('SHA-256', data));
    return sha256js(data);
  }

  function base32(bytes) {
    let out = '', bits = 0, value = 0;
    for (const b of bytes) {
      value = (value << 8) | b; bits += 8;
      while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
    return out;
  }

  async function fingerprint(systemId, entries) {
    const enc = new TextEncoder();
    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].name === sorted[i - 1].name) throw new Error('Two files are both called ' + sorted[i].name + '.');
    }
    const parts = [enc.encode('emulator.sh package v1\n' + systemId + '\n')];
    for (const e of sorted) {
      parts.push(enc.encode(e.name + '\n' + e.bytes.length + '\n'), e.bytes, enc.encode('\n'));
    }
    let size = 0;
    for (const p of parts) size += p.length;
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    const digest = await sha256(all);
    return base32(digest.subarray(0, 16)).slice(0, LENGTH);
  }

  Emu.fingerprint = fingerprint;
  Emu.sha256 = sha256;
  Emu.isFingerprint = s => typeof s === 'string' && s.length === LENGTH && /^[a-z2-7]+$/.test(s);
})();
