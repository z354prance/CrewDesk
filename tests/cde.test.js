'use strict';
// The encrypted file format (server/cde.js): every size round-trips, any part can be read on its own, and a wrong key,
// a changed byte, a swapped or missing piece, or a copy cut short is refused. The recovery key catches typos.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const C = require('../server/cde.js');

const key = crypto.randomBytes(32), other = crypto.randomBytes(32), CH = C.CH;
async function run(stream, input, sizes = [7, 1000, 70000]) {   // feeds the input in uneven bits, collects the output
  const parts = []; let i = 0, at = 0; while (at < input.length) { const n = sizes[i++ % sizes.length]; parts.push(input.subarray(at, at + n)); at += n; }
  const out = []; await pipeline(Readable.from(parts.length ? parts : [Buffer.alloc(0)]), stream, async function* (src) { for await (const d of src) out.push(d); });
  return Buffer.concat(out);
}
const enc = (plain, k = key) => run(new C.Encrypt(k), plain);
const dec = (box, k = key) => run(new C.Decrypt(k), box);

test('every size round-trips, and is as big as encSize says', async () => {
  for (const n of [0, 1, 15, CH - 1, CH, CH + 1, 2 * CH, 3 * CH + 5]) {
    const plain = crypto.randomBytes(n), box = await enc(plain);
    assert.strictEqual(box.length, C.encSize(n), 'size ' + n);
    assert.ok(C.isEncrypted(box)); assert.strictEqual(C.idOf(box), C.keyId(key).toString('hex'));
    assert.ok((await dec(box)).equals(plain), 'size ' + n);
  }
});

test('in memory: the same format both ways, and plainSize reads the size back', async () => {
  for (const n of [0, 1, CH - 1, CH, CH + 1, 3 * CH, 3 * CH + 5]) {
    const plain = crypto.randomBytes(n), box = C.encryptSync(key, plain);
    assert.strictEqual(box.length, C.encSize(n)); assert.strictEqual(C.plainSize(box.length), n);
    assert.ok(C.decryptSync(key, box).equals(plain)); assert.ok((await dec(box)).equals(plain)); assert.ok(C.decryptSync(key, await enc(plain)).equals(plain));
  }
  const box = C.encryptSync(key, crypto.randomBytes(2 * CH + 3));
  assert.throws(() => C.decryptSync(other, box), (e) => e.code === 'wrong_key');
  assert.throws(() => C.decryptSync(key, box.subarray(0, C.HEAD + CH + C.TAG)), (e) => e.code === 'damaged');
  const flip = Buffer.from(box); flip[C.HEAD + 10] ^= 1; assert.throws(() => C.decryptSync(key, flip), (e) => e.code === 'damaged');
});

test('the same contents encrypt differently each time', async () => {
  const p = Buffer.from('same text'); assert.ok(!(await enc(p)).equals(await enc(p)));
});

test('a wrong key, a changed byte, a swapped, missing or cut-off piece are all refused', async () => {
  const plain = crypto.randomBytes(3 * CH + 100), box = await enc(plain), P = CH + C.TAG, H = C.HEAD;
  await assert.rejects(dec(box, other), (e) => e.code === 'wrong_key');
  const flip = Buffer.from(box); flip[H + 5000] ^= 1; await assert.rejects(dec(flip), (e) => e.code === 'damaged');
  const swap = Buffer.concat([box.subarray(0, H), box.subarray(H + P, H + 2 * P), box.subarray(H, H + P), box.subarray(H + 2 * P)]); await assert.rejects(dec(swap), (e) => e.code === 'damaged');
  const drop = Buffer.concat([box.subarray(0, H + P), box.subarray(H + 2 * P)]); await assert.rejects(dec(drop), (e) => e.code === 'damaged');
  await assert.rejects(dec(box.subarray(0, H + 3 * P)), (e) => e.code === 'damaged', 'cut off right after a full piece: the last one is missing its mark');
  await assert.rejects(dec(box.subarray(0, box.length - 1)), (e) => e.code === 'damaged');
  await assert.rejects(dec(box.subarray(0, 20)), (e) => e.code === 'damaged');
  await assert.rejects(dec(Buffer.from('just a plain file, not encrypted at all')), (e) => e.code === 'not_encrypted');
  const head = Buffer.from(box.subarray(0, H)); head[20] ^= 1;   // a changed salt makes another file key
  await assert.rejects(dec(Buffer.concat([head, box.subarray(H)])), (e) => e.code === 'damaged');
});

test('any part reads on its own, from just the bytes rangePlan names', async () => {
  for (const size of [1, CH, 3 * CH + 777]) {
    const plain = crypto.randomBytes(size), box = await enc(plain), k = C.readHeader(box.subarray(0, C.HEAD), key);
    const cases = [[0, 0], [0, size - 1], [size - 1, size - 1]].concat(size > CH ? [[CH - 3, CH + 3], [CH, 2 * CH - 1], [5, 2 * CH + 9], [2 * CH + 1, size - 1]] : []);
    for (const [a, b] of cases) {
      const p = C.rangePlan(size, a, b), part = box.subarray(p.from, p.to + 1);
      assert.ok(p.to < box.length, 'the plan stays inside the copy');
      const got = await run(new C.RangeDecrypt(k, size, a, b), part, [13, 4096]);
      assert.ok(got.equals(plain.subarray(a, b + 1)), size + ': ' + a + '-' + b);
    }
    // a server that sends everything from the start of the asked range onward: still only the asked bytes
    const p = C.rangePlan(size, 0, 0); assert.ok((await run(new C.RangeDecrypt(k, size, 0, 0), box.subarray(p.from))).equals(plain.subarray(0, 1)));
    // and Skip handles one that ignores the range altogether
    const skipped = await run(new C.Skip(p.from), box); assert.ok(skipped.equals(box.subarray(p.from)));
  }
  const box = await enc(crypto.randomBytes(2 * CH)), k = C.readHeader(box.subarray(0, C.HEAD), key), p = C.rangePlan(2 * CH, 0, 2 * CH - 1);
  await assert.rejects(run(new C.RangeDecrypt(k, 2 * CH, 0, 2 * CH - 1), box.subarray(p.from, p.to)), (e) => e.code === 'damaged', 'a range cut short');
});

test('the recovery key: round-trips, forgives case, spaces and look-alike letters, catches typos', () => {
  for (let i = 0; i < 50; i++) {
    const k = crypto.randomBytes(32), t = C.recoveryText(k);
    assert.match(t, /^CDK1(-[0-9A-HJKMNP-TV-Z]{4}){14}$/);
    assert.ok(C.parseRecovery(t).equals(k));
    assert.ok(C.parseRecovery(' ' + t.toLowerCase().replace(/-/g, ' ') + ' ').equals(k));
    assert.ok(C.parseRecovery(t.replace(/^CDK1-/, '').replace(/0/g, 'O').replace(/1/g, 'l')).equals(k));
    const pos = 5 + Math.floor(Math.random() * 60), ch = t[pos];
    if (ch !== '-') { const wrong = t.slice(0, pos) + (ch === 'A' ? 'B' : 'A') + t.slice(pos + 1); assert.throws(() => C.parseRecovery(wrong), (e) => e.code === 'typo', wrong); }
  }
  assert.throws(() => C.parseRecovery('CDK1-ABCD'), (e) => e.code === 'typo');
  assert.throws(() => C.parseRecovery(''), (e) => e.code === 'typo');
});
