'use strict';
// CrewDesk's encrypted file format, "CDE1" (crewdesk270). No CrewDesk state here: just the format, so it can be tested
// on its own and used by anything that keeps or sends bytes (server/encryption.js has the key and the settings).
//
//   header, 32 bytes:  "CDENC1\n\0" · the key's id (8 bytes) · a random salt (16 bytes)
//   then the contents in pieces of 64 KiB, each sealed with AES-256-GCM (+16 bytes):
//     - under a key made for this file alone: HKDF-SHA256 of the main key and the salt
//     - the piece's number is its nonce, and the last piece is marked as last (the authenticated data)
//   so pieces can't be swapped, dropped or cut off without it being noticed, and any piece can be read on its own:
//   piece i starts at 32 + i * (64 KiB + 16). Empty contents are one empty last piece.
// The key's id lets CrewDesk say "this needs a different key" instead of "this is damaged".
const crypto = require('node:crypto'), fs = require('node:fs');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const MAGIC = Buffer.from('CDENC1\n\0', 'latin1'), HEAD = 32, CH = 64 * 1024, TAG = 16;

class CdeError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const damaged = () => new CdeError('damaged', 'The encrypted copy is damaged or incomplete.');

const keyId = (key) => crypto.createHash('sha256').update('crewdesk key id\0').update(key).digest().subarray(0, 8);
const subkey = (key, salt) => Buffer.from(crypto.hkdfSync('sha256', key, salt, 'crewdesk cde1', 32));
const nonce = (i) => { const n = Buffer.alloc(12); n.writeBigUInt64BE(BigInt(i), 4); return n; };
const pieces = (size) => Math.max(1, Math.ceil(size / CH));
const encSize = (size) => HEAD + size + TAG * pieces(size);
const isEncrypted = (buf) => !!buf && buf.length >= 8 && buf.subarray(0, 8).equals(MAGIC);
const idOf = (buf) => (isEncrypted(buf) && buf.length >= 16 ? buf.subarray(8, 16).toString('hex') : null);   // which key a copy needs

function seal(k, i, last, plain) {
  const c = crypto.createCipheriv('aes-256-gcm', k, nonce(i)); c.setAAD(Buffer.from([last ? 1 : 0]));
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}
function unseal(k, i, last, box) {
  if (box.length < TAG) throw damaged();
  const d = crypto.createDecipheriv('aes-256-gcm', k, nonce(i)); d.setAAD(Buffer.from([last ? 1 : 0])); d.setAuthTag(box.subarray(box.length - TAG));
  try { return Buffer.concat([d.update(box.subarray(0, box.length - TAG)), d.final()]); } catch { throw damaged(); }
}
function newHeader(key) { const salt = crypto.randomBytes(16); return { head: Buffer.concat([MAGIC, keyId(key), salt]), k: subkey(key, salt) }; }
// the file's own key, from its header; refuses a copy made with another key
function readHeader(head, key) {
  if (!isEncrypted(head) || head.length < HEAD) throw new CdeError('not_encrypted', 'That isn’t an encrypted CrewDesk copy.');
  if (!head.subarray(8, 16).equals(keyId(key))) throw new CdeError('wrong_key', 'That copy was encrypted with a different key.');
  return subkey(key, head.subarray(16, HEAD));
}

// plain in, encrypted out (any length; the last piece is only known at the end, so one piece is held back)
class Encrypt extends Transform {
  constructor(key) { super(); const h = newHeader(key); this.k = h.k; this.i = 0; this.buf = Buffer.alloc(0); this.push(h.head); }
  _transform(d, _e, cb) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.buf.length > CH) { this.push(seal(this.k, this.i++, false, this.buf.subarray(0, CH))); this.buf = this.buf.subarray(CH); }
    cb();
  }
  _flush(cb) { this.push(seal(this.k, this.i++, true, this.buf)); this.buf = null; cb(); }
}
// encrypted in, plain out; fails on a wrong key, a damaged piece or a copy cut short
class Decrypt extends Transform {
  constructor(key) { super(); this.key = key; this.k = null; this.i = 0; this.buf = Buffer.alloc(0); }
  _transform(d, _e, cb) {
    try {
      this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
      if (!this.k) { if (this.buf.length < HEAD) return cb(); this.k = readHeader(this.buf.subarray(0, HEAD), this.key); this.buf = this.buf.subarray(HEAD); }
      while (this.buf.length > CH + TAG) { this.push(unseal(this.k, this.i++, false, this.buf.subarray(0, CH + TAG))); this.buf = this.buf.subarray(CH + TAG); }
      cb();
    } catch (e) { cb(e); }
  }
  _flush(cb) { try { if (!this.k) throw damaged(); this.push(unseal(this.k, this.i++, true, this.buf)); cb(); } catch (e) { cb(e); } }
}
// part of the contents without reading the rest: which encrypted bytes hold plain bytes start..end (inclusive)
function rangePlan(size, start, end) {
  const n = pieces(size), a = Math.floor(start / CH), b = Math.floor(end / CH), len = (i) => (i === n - 1 ? size - i * CH : CH);
  return { n, a, b, from: HEAD + a * (CH + TAG), to: HEAD + b * (CH + TAG) + len(b) + TAG - 1, len };
}
// those encrypted bytes in (after the header was read with readHeader), plain bytes start..end out
class RangeDecrypt extends Transform {
  constructor(k, size, start, end) { super(); this.k = k; this.p = rangePlan(size, start, end); this.i = this.p.a; this.lo = start; this.hi = end; this.buf = Buffer.alloc(0); }
  _transform(d, _e, cb) {
    try {
      this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
      while (this.i <= this.p.b) {
        const want = this.p.len(this.i) + TAG; if (this.buf.length < want) break;
        const plain = unseal(this.k, this.i, this.i === this.p.n - 1, this.buf.subarray(0, want)), at = this.i * CH;
        this.push(plain.subarray(Math.max(0, this.lo - at), Math.min(plain.length, this.hi - at + 1)));
        this.buf = this.buf.subarray(want); this.i++;
      }
      cb();
    } catch (e) { cb(e); }
  }
  _flush(cb) { cb(this.i <= this.p.b ? damaged() : null); }
}
// drops the first n bytes (a server that sent the whole copy when asked for part of it)
class Skip extends Transform {
  constructor(n) { super(); this.n = n; }
  _transform(d, _e, cb) { if (this.n >= d.length) { this.n -= d.length; return cb(); } const out = this.n ? d.subarray(this.n) : d; this.n = 0; cb(null, out); }
}

// whole contents in memory (pictures): the same format as the streams above
function encryptSync(key, plain) {
  const h = newHeader(key), n = pieces(plain.length), out = [h.head];
  for (let i = 0; i < n; i++) out.push(seal(h.k, i, i === n - 1, plain.subarray(i * CH, Math.min(plain.length, (i + 1) * CH))));
  return Buffer.concat(out);
}
function decryptSync(key, box) {
  const k = readHeader(box.subarray(0, HEAD), key), body = box.length - HEAD; if (body < TAG) throw damaged();
  const n = Math.ceil(body / (CH + TAG)), out = [];
  for (let i = 0; i < n; i++) { const a = HEAD + i * (CH + TAG); out.push(unseal(k, i, i === n - 1, box.subarray(a, Math.min(box.length, a + CH + TAG)))); }
  return Buffer.concat(out);
}
// the plain size of an encrypted copy, from its size alone
const plainSize = (encBytes) => { const body = encBytes - HEAD, n = Math.max(1, Math.ceil(body / (CH + TAG))); return body - TAG * n; };
async function encryptFile(key, src, dest) { await pipeline(fs.createReadStream(src), new Encrypt(key), fs.createWriteStream(dest, { mode: 0o600 })); }
// a plain stream to an encrypted file, returning the SHA-256 and size of what went in
async function encryptStreamToFile(key, src, dest) {
  const h = crypto.createHash('sha256'); let size = 0;
  const tap = new Transform({ transform(d, _e, cb) { h.update(d); size += d.length; cb(null, d); } });
  await pipeline(src, tap, new Encrypt(key), fs.createWriteStream(dest, { mode: 0o600 }));
  return { sha: h.digest('hex'), size };
}
// an encrypted stream to a plain file (or to nowhere: dest null), returning the SHA-256 and size of the contents
async function decryptStreamToFile(key, src, dest) {
  const h = crypto.createHash('sha256'); let size = 0;
  const tap = new Transform({ transform(d, _e, cb) { h.update(d); size += d.length; cb(null, dest ? d : undefined); } });
  if (dest) await pipeline(src, new Decrypt(key), tap, fs.createWriteStream(dest)); else { await pipeline(src, new Decrypt(key), tap); }
  return { sha: h.digest('hex'), size };
}
function headOfFile(file) { const b = Buffer.alloc(HEAD), fd = fs.openSync(file, 'r'); try { const n = fs.readSync(fd, b, 0, HEAD, 0); return b.subarray(0, n); } finally { fs.closeSync(fd); } }

// ---------- the recovery key: the main key written out for a person to keep ----------
// 32 bytes as 52 letters and digits (Crockford's base32: no I, L, O or U, so it reads aloud and types easily), plus
// 4 more that catch a typo, in groups of four: CDK1-XXXX-XXXX-...
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function b32(buf) { let bits = 0, v = 0, out = ''; for (const x of buf) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) out += B32[(v << (5 - bits)) & 31]; return out; }
const check = (key) => b32(crypto.createHash('sha256').update('crewdesk recovery\0').update(key).digest().subarray(0, 3)).slice(0, 4);
function recoveryText(key) { const s = b32(key) + check(key); return 'CDK1-' + s.match(/.{1,4}/g).join('-'); }
function parseRecovery(text) {
  let s = String(text || '').toUpperCase().replace(/^\s*CDK1/, '').replace(/[^0-9A-Z]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (s.length !== 56 || /U/.test(s)) throw new CdeError('typo', 'That recovery key isn’t complete. It has 14 groups of four after CDK1.');
  let bits = 0, v = 0; const out = [];
  for (const ch of s.slice(0, 52)) { v = ((v << 5) | B32.indexOf(ch)) & 0xffff; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  const key = Buffer.from(out.slice(0, 32));
  if (key.length !== 32 || check(key) !== s.slice(52)) throw new CdeError('typo', 'That recovery key has a typo in it. Check each group of four.');
  return key;
}

module.exports = { MAGIC, HEAD, CH, TAG, CdeError, keyId, encSize, plainSize, pieces, encryptSync, decryptSync, isEncrypted, idOf, readHeader, Encrypt, Decrypt, RangeDecrypt, Skip, rangePlan,
  encryptFile, encryptStreamToFile, decryptStreamToFile, headOfFile, recoveryText, parseRecovery };
