'use strict';
// Encryption on CrewDesk's own disk (crewdesk271): with Encryption on, Files' contents, pictures and their nightly backups
// are kept as <name>.enc; what's already there is converted in the background (each checked first) and back again when
// it's turned off. People see no difference: downloads, ranges and pictures read the same. Health checks encrypted
// backups, and a downloaded backup with encrypted copies imports on another server with the recovery key.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');
const CDE = require('../server/cde.js');

const PW = 'correcthorse1', E = '/api/admin/encryption';
const until = async (fn, ms = 30000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 150)); } };
const up = (c, sp, name, data) => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name), Buffer.from(data), { 'Content-Type': 'application/octet-stream' });
const PNG = Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8CFC0F01F0005000201E2D9E6B50000000049454E44AE426082', 'hex');
const PNGURL = 'data:image/png;base64,' + PNG.toString('base64');
// every regular file under a folder, with its path relative to it
const walk = (dir, pre = '') => { let out = []; let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch {} for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) out = out.concat(walk(p, pre + e.name + '/')); else if (e.isFile()) out.push({ rel: pre + e.name, full: p }); } return out; };
const ours = (srv) => [...walk(path.join(srv.dir, 'files'), 'files/'), ...walk(path.join(srv.dir, 'images'), 'images/'), ...walk(path.join(srv.dir, 'backups')).filter((f) => /\/(files|images)\//.test(f.rel)).map((f) => ({ ...f, rel: 'backups/' + f.rel }))];
const here = async (W) => (await W.admin.get(E)).json.here;
const sum = (h, k) => h.files[k] + h.pictures[k] + h.backups[k];

test('Files and pictures on this disk', async (t) => {
  const a = await startServer({ FILES_ALLOW_LOCAL: 'true' }), b = await startServer({ FILES_ALLOW_LOCAL: 'true' }); let b2 = null;
  t.after(async () => { if (b2) await b2.stop(); await a.stop(); await b.stop(); });
  const W = await seed(a.url), B = await seed(b.url);
  await W.tay.put('/api/teams/' + W.teams.A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams[0].id, secret = 'TOP SECRET handbook text, kept on this disk';
  const big = Buffer.concat([Buffer.from(secret), crypto.randomBytes(150 * 1024 + 77)]);
  const f1 = (await up(W.tay, S, 'handbook.txt', secret)).json.item.id;
  const f2 = (await W.tay.req('POST', '/api/files/space/' + S + '/upload?name=big.bin', big, { 'Content-Type': 'application/octet-stream' })).json.item.id;
  const pic = (await W.lani.post('/api/notes/images', { data: PNGURL })).json.url;
  // last night's backup, as the nightly job makes it: pictures hard-linked, Files' contents copied
  const day = new Date().toLocaleDateString('en-CA'), bdir = path.join(a.dir, 'backups', day);
  fs.mkdirSync(path.join(bdir, 'images'), { recursive: true }); fs.mkdirSync(path.join(bdir, 'files'), { recursive: true });
  { const live = new DatabaseSync(path.join(a.dir, 'absence.db')); live.exec("VACUUM INTO '" + path.join(bdir, 'crewdesk.db') + "'"); live.close(); }
  for (const f of fs.readdirSync(path.join(a.dir, 'images'))) fs.linkSync(path.join(a.dir, 'images', f), path.join(bdir, 'images', f));
  for (const f of fs.readdirSync(path.join(a.dir, 'files'))) if (/^[0-9a-f]{64}$/.test(f)) fs.copyFileSync(path.join(a.dir, 'files', f), path.join(bdir, 'files', f));

  await t.test('off: everything stays plain, and the card says nothing is waiting', async () => {
    const h = await here(W); assert.strictEqual(sum(h, 'encrypted'), 0); assert.ok(h.files.plain >= 2 && h.pictures.plain >= 1 && h.backups.plain >= 3, JSON.stringify(h));
    assert.ok(ours(a).some((f) => fs.readFileSync(f.full).includes(Buffer.from(secret))));
    for (const c of [W.tay, W.dina, W.lani]) assert.strictEqual((await c.get(E)).status, 403, 'admins only');
  });

  let rk;
  await t.test('turned on: what’s already here is encrypted in the background, live copies and backups', async () => {
    rk = (await W.admin.post(E, { on: true, password: PW })).json.recoveryKey; assert.ok(rk);
    const h = await until(async () => { const x = await here(W); return sum(x, 'plain') === 0 ? x : null; });
    assert.ok(h.files.encrypted >= 2 && h.pictures.encrypted >= 1 && h.backups.encrypted >= 3, JSON.stringify(h));
    const all = ours(a); assert.ok(all.length >= 6);
    for (const f of all) {
      assert.match(f.rel, /\.enc$/, f.rel + ' is an encrypted copy');
      const bytes = fs.readFileSync(f.full); assert.ok(CDE.isEncrypted(bytes), f.rel);
      assert.ok(!bytes.includes(Buffer.from(secret)) && !bytes.includes(PNG.subarray(0, 16)), f.rel + ' shows nothing readable');
    }
    // a backup picture is the same file as the live one (no second copy on disk)
    const li = fs.readdirSync(path.join(a.dir, 'images')).find((f) => f.endsWith('.enc'));
    assert.strictEqual(fs.statSync(path.join(bdir, 'images', li)).ino, fs.statSync(path.join(a.dir, 'images', li)).ino);
    assert.ok(!all.some((f) => /\.tmp$|\.plain-/.test(f.rel)), 'no temporary copies left');
  });

  await t.test('people see no difference: downloads, ranges and pictures', async () => {
    assert.strictEqual((await W.lani.get('/api/files/node/' + f1 + '/download')).text, secret);
    const whole = await fetch(a.url + '/api/files/node/' + f2 + '/download', { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.strictEqual(+whole.headers.get('content-length'), big.length);
    assert.ok(Buffer.from(await whole.arrayBuffer()).equals(big));
    for (const [x, y] of [[0, 9], [65530, 65545], [big.length - 20, big.length - 1]]) {
      const r = await fetch(a.url + '/api/files/node/' + f2 + '/download', { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker', Range: 'bytes=' + x + '-' + y } });
      assert.strictEqual(r.status, 206); assert.ok(Buffer.from(await r.arrayBuffer()).equals(big.subarray(x, y + 1)), x + '-' + y);
    }
    const p = await fetch(a.url + pic, { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.strictEqual(p.status, 200); assert.ok(Buffer.from(await p.arrayBuffer()).equals(PNG));
    const other = await fetch(a.url + pic, { headers: { Cookie: W.tay.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.notStrictEqual(other.status, 200, 'planner pictures stay owner-only');
  });

  await t.test('new pictures are written encrypted, new uploads are encrypted within seconds', async () => {
    const before = new Set(fs.readdirSync(path.join(a.dir, 'images')));
    const url2 = (await W.lani.post('/api/notes/images', { data: 'data:image/png;base64,' + Buffer.concat([PNG, Buffer.from('x')]).toString('base64') })).json.url;
    const added = fs.readdirSync(path.join(a.dir, 'images')).filter((f) => !before.has(f));
    assert.ok(added.length === 1 && added[0].endsWith('.enc'), JSON.stringify(added));
    assert.strictEqual((await fetch(a.url + url2, { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker' } })).status, 200);
    const f3 = (await up(W.tay, S, 'new.txt', 'freshly uploaded secret')).json.item.id;
    const sha = crypto.createHash('sha256').update('freshly uploaded secret').digest('hex');
    await until(() => fs.existsSync(path.join(a.dir, 'files', sha + '.enc')) && !fs.existsSync(path.join(a.dir, 'files', sha)));
    assert.strictEqual((await W.tay.get('/api/files/node/' + f3 + '/download')).text, 'freshly uploaded secret');
  });

  await t.test('Health checks encrypted backups by opening them', async () => {
    const r = (await W.admin.post('/api/admin/health/check')).json; assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    const enc = fs.readdirSync(path.join(bdir, 'files')).find((f) => f.endsWith('.enc')), full = path.join(bdir, 'files', enc);
    const bytes = fs.readFileSync(full); fs.writeFileSync(full + '.keep', bytes);
    bytes[bytes.length - 30] ^= 1; fs.writeFileSync(full + '.bad', bytes); fs.renameSync(full + '.bad', full);   // (a new file: the backup copy may be the live one, hard-linked)
    const bad = (await W.admin.post('/api/admin/health/check')).json; assert.strictEqual(bad.ok, false); assert.match(bad.problems.join(' '), /failed their integrity check/);
    fs.renameSync(full + '.keep', full);
  });

  let copy;
  await t.test('Download a backup carries the encrypted copies, and is encrypted itself', async () => {
    const r = await fetch(a.url + '/api/admin/backup', { headers: { Cookie: W.admin.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.strictEqual(r.status, 200); assert.match(r.headers.get('content-disposition'), /\.tar\.enc"/);
    copy = Buffer.from(await r.arrayBuffer()); assert.ok(!copy.includes(Buffer.from(secret)));
    const plain = []; const { Readable } = require('node:stream');
    for await (const d of Readable.from([copy]).pipe(new CDE.Decrypt(CDE.parseRecovery(rk)))) plain.push(d);
    const tar = Buffer.concat(plain); assert.ok(tar.includes(Buffer.from('.enc')), 'the copies inside are the encrypted ones'); assert.ok(!tar.includes(Buffer.from(secret)));
  });

  await t.test('it imports on another server with the recovery key, and the files read the same', async () => {
    const H = { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from(PW).toString('base64'), 'X-Recovery-Key': Buffer.from(rk).toString('base64') };
    const r = await B.admin.req('POST', '/api/admin/restore', copy, H); assert.strictEqual(r.status, 200, r.text);
    for (let i = 0; i < 100; i++) { try { await fetch(b.url + '/healthz'); } catch { break; } await new Promise((ok) => setTimeout(ok, 30)); }
    b2 = await startServer({ DATA_DIR: b.dir, KEY_DIR: b.dir + '-keys', FILES_ALLOW_LOCAL: 'true' });
    const tay = await new Client(b2.url).login('tay', W.PW);
    assert.strictEqual((await tay.get('/api/files/node/' + f1 + '/download')).text, secret);
    const lani = await new Client(b2.url).login('lani', W.PW);
    const p = await fetch(b2.url + pic, { headers: { Cookie: lani.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.ok(Buffer.from(await p.arrayBuffer()).equals(PNG));
  });

  await t.test('turned off: every copy is turned back, checked first', async () => {
    await W.admin.post(E, { on: false, password: PW });
    let last; const h = await until(async () => { const x = last = await here(W); return sum(x, 'encrypted') === 0 ? x : null; }).catch(() => assert.fail(JSON.stringify(last) + ' ' + JSON.stringify(ours(a).filter((f) => f.rel.endsWith('.enc')).map((f) => f.rel))));
    assert.ok(h.files.plain >= 3 && h.backups.plain >= 3, JSON.stringify(h));
    assert.ok(!ours(a).some((f) => f.rel.endsWith('.enc')));
    assert.strictEqual((await W.lani.get('/api/files/node/' + f1 + '/download')).text, secret);
    const p = await fetch(a.url + pic, { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.ok(Buffer.from(await p.arrayBuffer()).equals(PNG));
    assert.strictEqual((await W.admin.post('/api/admin/health/check')).json.ok, true);
  });
});
