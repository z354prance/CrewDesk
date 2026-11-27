'use strict';
// Encryption of what CrewDesk sends away: the key outside the data folder and its recovery key, admins
// only and behind their password; Files' copies on Nextcloud and the off-site copies encrypted, the plain ones already
// there converted and checked first, and back again when it's turned off; a missing key never sends anything plain and
// never deletes anything; an encrypted backup imports on another server with its recovery key.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');
const CDE = require('../server/cde.js');

const PW = 'correcthorse1', E = '/api/admin/encryption';
const until = async (fn, ms = 15000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); } };

// a small Nextcloud: WebDAV with Range (unless told to ignore it)
function fakeNextcloud(user, pass) {
  const files = new Map(), dirs = new Set(), opt = { ignoreRange: false };
  const srv = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from(user + ':' + pass).toString('base64')) { res.writeHead(401); return res.end(); }
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/+$/, '');
    const body = []; req.on('data', (c) => body.push(c)); req.on('end', () => {
      if (req.method === 'MKCOL') { if (dirs.has(p)) { res.writeHead(405); return res.end(); } dirs.add(p); res.writeHead(201); return res.end(); }
      if (req.method === 'PUT') { files.set(p, Buffer.concat(body)); res.writeHead(201); return res.end(); }
      if (req.method === 'DELETE') { const had = files.delete(p); res.writeHead(had ? 204 : 404); return res.end(); }
      if (req.method === 'PROPFIND') {
        if (req.headers.depth === '1') {
          const kids = [...files.keys()].filter((k) => path.posix.dirname(k) === p);
          res.writeHead(207, { 'Content-Type': 'application/xml' });
          return res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' + kids.map((k) => '<d:response><d:href>' + encodeURI(k) + '</d:href></d:response>').join('') + '</d:multistatus>');
        }
        const f = files.get(p); if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(207, { 'Content-Type': 'application/xml' }); return res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:getcontentlength>' + f.length + '</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>');
      }
      if (req.method === 'GET') {
        const f = files.get(p); if (!f) { res.writeHead(404); return res.end(); }
        const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
        if (m && !opt.ignoreRange) { const a = +m[1], b = Math.min(+m[2], f.length - 1); res.writeHead(206, { 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }); return res.end(f.subarray(a, b + 1)); }
        res.writeHead(200); return res.end(f);
      }
      res.writeHead(405); res.end();
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ files, opt, url: 'http://127.0.0.1:' + srv.address().port, close: () => srv.close() })));
}
const hasText = (map, text) => [...map.values()].some((b) => b.includes(Buffer.from(text)));
const up = (c, sp, name, data) => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name), Buffer.from(data), { 'Content-Type': 'application/octet-stream' });
const keyFile = (srv) => path.join(srv.dir + '-keys', 'crewdesk.key');
const sql = (srv, s, ...a) => { const d = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return d.prepare(s).all(...a); } finally { d.close(); } };

test('the key and the switch', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);

  await t.test('admins only, and only with their password', async () => {
    for (const c of [W.tay, W.dina, W.lani]) {
      assert.strictEqual((await c.get(E)).status, 403);
      assert.strictEqual((await c.post(E, { on: true, password: 'correcthorse9' })).status, 403);
      assert.strictEqual((await c.post(E + '/recovery-key', { password: 'correcthorse9' })).status, 403);
    }
    const i = (await W.admin.get(E)).json;
    assert.deepStrictEqual([i.on, i.state, i.keyHere, i.placeProblem], [false, 'off', false, null]);
    assert.strictEqual((await W.admin.post(E, { on: true, password: 'wrong' })).status, 403);
    assert.ok(!fs.existsSync(keyFile(srv)), 'nothing made without the password');
  });

  let rk;
  await t.test('turning on makes the key in its own folder and shows the recovery key once', async () => {
    const r = await W.admin.post(E, { on: true, password: PW });
    assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.state, 'on');
    rk = r.json.recoveryKey; assert.match(rk, /^CDK1(-[0-9A-Z]{4}){14}$/);
    assert.strictEqual(fs.readFileSync(keyFile(srv), 'utf8').trim(), rk);
    assert.strictEqual(fs.statSync(keyFile(srv)).mode & 0o777, 0o600);
    assert.ok(!fs.readdirSync(srv.dir).some((f) => /key/.test(f) && f !== 'secret.key'), 'not in the data folder');
    const again = await W.admin.post(E, { on: true, password: PW }); assert.strictEqual(again.json.recoveryKey, undefined, 'only when it’s new');
    assert.strictEqual((await W.admin.post(E + '/recovery-key', { password: 'wrong' })).status, 403);
    assert.strictEqual((await W.admin.post(E + '/recovery-key', { password: PW })).json.recoveryKey, rk);
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
    assert.ok(log.includes('encryption.key_shown') && log.includes('settings.encryption'));
    assert.ok(!log.includes(rk.slice(5, 20)), 'the key never goes in the log');
    assert.deepStrictEqual((await W.admin.get('/api/admin/health')).json.alerts.filter((x) => /key/.test(x.text)), []);
  });

  await t.test('a missing key: an alert, and the recovery key puts it back (the right one only)', async () => {
    fs.renameSync(keyFile(srv), keyFile(srv) + '.away');
    assert.strictEqual((await W.admin.get(E)).json.state, 'missing');
    const h = (await W.admin.get('/api/admin/health')).json.alerts; assert.ok(h.some((a) => a.level === 'bad' && /can’t find its key/.test(a.text)), JSON.stringify(h));
    assert.strictEqual((await W.admin.post(E, { on: false, password: PW })).status, 400, 'can’t turn off without the key: nothing could be turned back');
    assert.match((await W.admin.post(E + '/use-key', { recoveryKey: CDE.recoveryText(crypto.randomBytes(32)), password: PW })).json.error, /not the one/);
    assert.match((await W.admin.post(E + '/use-key', { recoveryKey: rk.replace(/-(\w)/, (m, c) => '-' + (c === 'A' ? 'B' : 'A')), password: PW })).json.error, /typo/);
    assert.strictEqual((await W.admin.post(E + '/use-key', { recoveryKey: rk, password: 'wrong' })).status, 403);
    const r = await W.admin.post(E + '/use-key', { recoveryKey: rk.toLowerCase().replace(/-/g, ' '), password: PW });
    assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.state, 'on');
    assert.deepStrictEqual((await W.admin.get('/api/admin/health')).json.alerts.filter((x) => /key/.test(x.text)), []);
  });

  await t.test('a different key in the folder is never overwritten silently', async () => {
    const other = CDE.recoveryText(crypto.randomBytes(32)); fs.writeFileSync(keyFile(srv), other + '\n');
    assert.strictEqual((await W.admin.get(E)).json.state, 'wrong');
    assert.ok((await W.admin.get('/api/admin/health')).json.alerts.some((a) => /isn’t the one/.test(a.text)));
    assert.strictEqual((await W.admin.post(E + '/use-key', { recoveryKey: rk, password: PW })).json.state, 'on');
    const kept = fs.readdirSync(srv.dir + '-keys').filter((f) => f.startsWith('crewdesk.key.replaced-'));
    assert.strictEqual(kept.length, 1); assert.strictEqual(fs.readFileSync(path.join(srv.dir + '-keys', kept[0]), 'utf8').trim(), other, 'the other key is kept beside it');
  });

  await t.test('off, then on again: the same key, no new recovery key', async () => {
    assert.strictEqual((await W.admin.post(E, { on: false, password: PW })).json.state, 'off');
    assert.ok(fs.existsSync(keyFile(srv)), 'the key is never deleted');
    const r = await W.admin.post(E, { on: true, password: PW }); assert.strictEqual(r.json.state, 'on'); assert.strictEqual(r.json.recoveryKey, undefined);
    assert.strictEqual((await W.admin.post(E + '/recovery-key', { password: PW })).json.recoveryKey, rk);
  });
});

test('the keys folder can’t be inside the data folder', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-test-enc-'));
  const srv = await startServer({ DATA_DIR: dir, KEY_DIR: path.join(dir, 'keys') }); t.after(async () => { await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const W = await seed(srv.url);
  assert.match((await W.admin.get(E)).json.placeProblem, /inside the data folder/);
  const r = await W.admin.post(E, { on: true, password: PW }); assert.strictEqual(r.status, 400); assert.match(r.json.error, /inside the data folder/);
  assert.strictEqual((await W.admin.get(E)).json.on, false);
});

test('Files kept on Nextcloud', async (t) => {
  const nc = await fakeNextcloud('crewdesk', 'app-pass');
  const srv = await startServer({ FILES_ALLOW_LOCAL: 'true' }); t.after(() => { srv.stop(); nc.close(); });
  const W = await seed(srv.url), A = W.teams.A;
  await W.tay.put('/api/teams/' + A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams[0].id;
  const big = crypto.randomBytes(200 * 1024 + 123);
  const f1 = (await up(W.tay, S, 'one.txt', 'the first file')).json.item.id;
  const f2 = (await W.tay.req('POST', '/api/files/space/' + S + '/upload?name=big.bin', big, { 'Content-Type': 'application/octet-stream' })).json.item.id;
  const storage = () => W.admin.get('/api/admin/files/storage').then((r) => r.json);
  const remote = () => [...nc.files.keys()].filter((k) => /\/Crewdesk\/[0-9a-f]{2}\//.test(k));
  const filesDir = path.join(srv.dir, 'files');

  await t.test('before encryption: plain copies, as today', async () => {
    assert.strictEqual((await W.admin.post('/api/admin/files/storage/nextcloud', { url: nc.url, username: 'crewdesk', password: 'app-pass', folder: 'Crewdesk' })).status, 200);
    await until(async () => (await storage()).onNextcloud === 2);
    assert.ok(hasText(nc.files, 'the first file')); assert.ok(remote().every((k) => !k.endsWith('.enc')));
  });

  await t.test('turned on: each plain copy there becomes an encrypted one, checked, then the plain one goes', async () => {
    assert.strictEqual((await W.admin.post(E, { on: true, password: PW })).status, 200);
    const st = await until(async () => { const s = await storage(); return s.encrypted === 2 && s.plainThere === 0 ? s : null; });
    assert.strictEqual(st.onNextcloud, 2);
    assert.strictEqual(remote().length, 2); assert.ok(remote().every((k) => /\/[0-9a-f]{64}\.enc$/.test(k)), remote().join());
    assert.ok(!hasText(nc.files, 'the first file')); assert.ok(remote().every((k) => CDE.isEncrypted(nc.files.get(k))));
    assert.strictEqual((await W.admin.get(E)).json.nextcloud.encrypted, 2);
  });

  await t.test('only on Nextcloud: whole files and any part of them read back right', async () => {
    sql(srv, 'UPDATE file_blobs SET local_until=1'); await W.admin.post('/api/admin/files/storage/retry');
    await until(() => fs.readdirSync(filesDir).filter((f) => /^[0-9a-f]{64}$/.test(f)).length === 0);
    assert.strictEqual((await W.lani.get('/api/files/node/' + f1 + '/download')).text, 'the first file');
    const whole = await fetch(srv.url + '/api/files/node/' + f2 + '/download', { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.ok(Buffer.from(await whole.arrayBuffer()).equals(big));
    for (const ignore of [false, true]) {
      nc.opt.ignoreRange = ignore;
      for (const [a, b] of [[4, 8], [65530, 65545], [131000, 205000], [big.length - 3, big.length - 1]]) {
        const r = await fetch(srv.url + '/api/files/node/' + f2 + '/download', { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker', Range: 'bytes=' + a + '-' + b } });
        assert.strictEqual(r.status, 206); assert.ok(Buffer.from(await r.arrayBuffer()).equals(big.subarray(a, b + 1)), a + '-' + b + (ignore ? ' (whole copy sent)' : ''));
      }
    }
    nc.opt.ignoreRange = false;
    assert.strictEqual((await W.lani.req('GET', '/api/files/node/' + f1 + '/download', undefined, { Range: 'bytes=4-8' })).text, 'first');
  });

  await t.test('new uploads go up encrypted', async () => {
    const f3 = (await up(W.lani, S, 'new.txt', 'straight up, sealed')).json.item.id;
    await until(async () => (await storage()).encrypted === 3);
    assert.ok(!hasText(nc.files, 'straight up, sealed'));
    assert.strictEqual((await W.lani.get('/api/files/node/' + f3 + '/download')).text, 'straight up, sealed');
  });

  await t.test('the key goes missing: nothing goes up plain, nothing is deleted, and it all comes back with the key', async () => {
    const before = new Map(nc.files);
    fs.renameSync(keyFile(srv), keyFile(srv) + '.away');
    const r = await W.lani.get('/api/files/node/' + f1 + '/download');
    assert.strictEqual(r.status, 503); assert.match(r.json.error, /can’t find its key/);
    const f4 = (await up(W.lani, S, 'waiting.txt', 'held back until the key is back')).json.item.id;
    await W.admin.post('/api/admin/files/storage/retry'); await new Promise((ok) => setTimeout(ok, 1500));
    assert.ok(!hasText(nc.files, 'held back until the key is back'), 'not sent plain');
    assert.deepStrictEqual([...nc.files.keys()].sort(), [...before.keys()].sort(), 'nothing removed or added there');
    const st = await storage(); assert.strictEqual(st.encryptionPaused, true); assert.ok(st.waiting >= 1);
    assert.strictEqual((await W.lani.get('/api/files/node/' + f4 + '/download')).text, 'held back until the key is back', 'the copy here still works');
    fs.renameSync(keyFile(srv) + '.away', keyFile(srv)); await W.admin.post('/api/admin/files/storage/retry');
    await until(async () => (await storage()).encrypted === 4);
    assert.ok(!hasText(nc.files, 'held back until the key is back'));
    assert.strictEqual((await W.lani.get('/api/files/node/' + f1 + '/download')).text, 'the first file');
  });

  await t.test('a damaged encrypted copy is never handed over as if it were fine', async () => {
    const k = remote().find((x) => nc.files.get(x).length === CDE.encSize(big.length)), good = nc.files.get(k), bad = Buffer.from(good); bad[CDE.HEAD + 70000] ^= 1; nc.files.set(k, bad);
    const r = await fetch(srv.url + '/api/files/node/' + f2 + '/download', { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    let got = Buffer.alloc(0); try { got = Buffer.from(await r.arrayBuffer()); } catch {}
    assert.ok(!got.equals(big), 'cut off, not passed as whole'); assert.ok(got.length < big.length);
    nc.files.set(k, good);
  });

  await t.test('turned off: every copy there is turned back into a plain one', async () => {
    assert.strictEqual((await W.admin.post(E, { on: false, password: PW })).status, 200);
    await until(async () => { const s = await storage(); return s.encrypted === 0 && s.plainThere === 4; });
    assert.ok(remote().every((k) => !k.endsWith('.enc')), remote().join()); assert.ok(hasText(nc.files, 'the first file'));
    assert.strictEqual((await W.lani.get('/api/files/node/' + f1 + '/download')).text, 'the first file');
    const whole = await fetch(srv.url + '/api/files/node/' + f2 + '/download', { headers: { Cookie: W.lani.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.ok(Buffer.from(await whole.arrayBuffer()).equals(big));
  });
});

test('off-site copies and downloaded backups', async (t) => {
  const nc = await fakeNextcloud('crewdesk', 'app-pass');
  const a = await startServer({ FILES_ALLOW_LOCAL: 'true' }), b = await startServer({ FILES_ALLOW_LOCAL: 'true' }); let b2 = null;
  t.after(async () => { if (b2) await b2.stop(); await a.stop(); await b.stop(); nc.close(); });
  const W = await seed(a.url), B = await seed(b.url);
  await W.tay.put('/api/teams/' + W.teams.A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams[0].id, secret = 'TOP SECRET handbook text';
  const fileId = (await up(W.tay, S, 'handbook.txt', secret)).json.item.id, sha = crypto.createHash('sha256').update(secret).digest('hex');
  // tonight's backup, as the nightly job makes it, and an older copy already off-site from before encryption
  const day = new Date().toLocaleDateString('en-CA'), bdir = path.join(a.dir, 'backups', day);
  fs.mkdirSync(path.join(bdir, 'images'), { recursive: true });
  { const live = new DatabaseSync(path.join(a.dir, 'crewdesk.db')); live.exec("VACUUM INTO '" + path.join(bdir, 'crewdesk.db') + "'"); live.close(); }
  const there = (name) => nc.files.get('/remote.php/dav/files/crewdesk/Crewdesk backups/' + name);
  const names = () => [...nc.files.keys()].map((k) => k.replace('/remote.php/dav/files/crewdesk/Crewdesk backups/', '')).sort();
  const yday = new Date(Date.now() - 864e5).toLocaleDateString('en-CA');
  assert.strictEqual((await W.admin.put('/api/admin/offsite', { on: true, url: nc.url, username: 'crewdesk', password: 'app-pass', folder: 'Crewdesk backups' })).status, 200);
  assert.strictEqual((await W.admin.post('/api/admin/offsite/run')).json.ran.ok, true);
  nc.files.set('/remote.php/dav/files/crewdesk/Crewdesk backups/crewdesk-' + yday + '.tar', there('crewdesk-' + day + '.tar'));
  assert.deepStrictEqual(names(), ['crewdesk-' + day + '.tar', 'crewdesk-' + yday + '.tar', 'files/' + sha].sort());

  let rk;
  await t.test('turned on: tonight’s copy goes up encrypted, and the earlier ones are converted, checked first', async () => {
    rk = (await W.admin.post(E, { on: true, password: PW })).json.recoveryKey;
    { const live = new DatabaseSync(path.join(a.dir, 'crewdesk.db')); fs.rmSync(path.join(bdir, 'crewdesk.db')); live.exec("VACUUM INTO '" + path.join(bdir, 'crewdesk.db') + "'"); live.close(); }   // tonight's backup, made with encryption on
    const ran = (await W.admin.post('/api/admin/offsite/run')).json.ran;
    assert.strictEqual(ran.ok, true, JSON.stringify(ran)); assert.strictEqual(ran.encrypted, true); assert.ok(ran.converted >= 2, JSON.stringify(ran));
    assert.deepStrictEqual(names(), ['crewdesk-' + day + '.tar.enc', 'crewdesk-' + yday + '.tar.enc', 'files/' + sha + '.enc'].sort());
    assert.ok(!hasText(nc.files, secret)); assert.ok([...nc.files.values()].every((v) => CDE.isEncrypted(v)));
    assert.deepStrictEqual(sql(a, 'SELECT enc FROM offsite_blobs').map((r) => r.enc), [1]);
    assert.match((await W.admin.get('/api/admin/offsite')).json.text, /Encrypted\./);
  });

  await t.test('Download a backup is encrypted too', async () => {
    const r = await fetch(a.url + '/api/admin/backup', { headers: { Cookie: W.admin.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.strictEqual(r.status, 200); assert.match(r.headers.get('content-disposition'), /\.tar\.enc"/);
    const bytes = Buffer.from(await r.arrayBuffer()); assert.ok(CDE.isEncrypted(bytes)); assert.ok(!bytes.includes(Buffer.from(secret)));
    const plain = []; const { Readable } = require('node:stream');
    for await (const d of Readable.from([bytes]).pipe(new CDE.Decrypt(CDE.parseRecovery(rk)))) plain.push(d);
    assert.ok(Buffer.concat(plain).includes(Buffer.from(secret)), 'the recovery key opens it');
  });

  await t.test('on another server, Import asks for the recovery key, checks it, and installs it', async () => {
    const copy = there('crewdesk-' + day + '.tar.enc'), H = (extra = {}) => ({ 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from(PW).toString('base64'), ...extra });
    const rkH = (k) => ({ 'X-Recovery-Key': Buffer.from(k).toString('base64') });
    let r = await B.admin.req('POST', '/api/admin/restore', copy, H()); assert.strictEqual(r.status, 400); assert.strictEqual(r.json.needsKey, true); assert.match(r.json.error, /recovery key/);
    r = await B.admin.req('POST', '/api/admin/restore', copy, H(rkH(CDE.recoveryText(crypto.randomBytes(32))))); assert.strictEqual(r.status, 400); assert.match(r.json.error, /doesn’t match this backup/);
    r = await B.admin.req('POST', '/api/admin/restore', copy, H(rkH('CDK1-ABCD-EFGH'))); assert.strictEqual(r.status, 400); assert.match(r.json.error, /isn’t complete/);
    assert.ok(!fs.existsSync(keyFile(b)), 'nothing installed by a failed try');
    r = await B.admin.req('POST', '/api/admin/restore', copy, H(rkH(rk))); assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.summary.keyInstalled, true);
    assert.strictEqual(fs.readFileSync(keyFile(b), 'utf8').trim(), rk);
    let exited = false; for (let i = 0; i < 100; i++) { try { await fetch(b.url + '/healthz'); } catch { exited = true; break; } await new Promise((ok) => setTimeout(ok, 30)); }
    assert.ok(exited, 'it restarts to finish');
    b2 = await startServer({ DATA_DIR: b.dir, KEY_DIR: b.dir + '-keys', FILES_ALLOW_LOCAL: 'true' });
    const admin = new Client(b2.url); admin.cookie = B.admin.cookie;
    assert.strictEqual((await admin.get(E)).json.state, 'on', 'the restored data and the installed key agree');
    // the off-site tar has no Files in it: they come back from the encrypted copies there, each checked
    const rs = await admin.post('/api/admin/offsite/restore-files', { url: nc.url, username: 'crewdesk', password: 'app-pass', folder: 'Crewdesk backups' });
    assert.strictEqual(rs.status, 200, rs.text);
    await until(async () => { const o = (await admin.get('/api/admin/offsite')).json.restoring; return o && !o.running; });
    assert.strictEqual((await admin.get('/api/admin/offsite')).json.restoring.done, 1);
    const tay = await new Client(b2.url).login('tay', W.PW);
    assert.strictEqual((await tay.get('/api/files/node/' + fileId + '/download')).text, secret);
  });

  await t.test('a missing key: the nightly copy sends nothing, and downloads wait for the key', async () => {
    fs.renameSync(keyFile(a), keyFile(a) + '.away'); const before = names();
    const ran = (await W.admin.post('/api/admin/offsite/run')).json.ran; assert.strictEqual(ran.ok, false); assert.match(ran.error, /can’t find its key/);
    assert.deepStrictEqual(names(), before);
    const d = await W.admin.get('/api/admin/backup'); assert.strictEqual(d.status, 409); assert.match(d.json.error, /can’t find its key/);
    fs.renameSync(keyFile(a) + '.away', keyFile(a));
  });

  await t.test('turned off: the copies there are turned back into plain ones', async () => {
    assert.strictEqual((await W.admin.post(E, { on: false, password: PW })).status, 200);
    const ran = (await W.admin.post('/api/admin/offsite/run')).json.ran; assert.strictEqual(ran.ok, true, JSON.stringify(ran));
    assert.deepStrictEqual(names(), ['crewdesk-' + day + '.tar', 'crewdesk-' + yday + '.tar', 'files/' + sha].sort());
    assert.ok(there('files/' + sha).equals(Buffer.from(secret)));
    // the copies on this disk are turned back in the background a moment after the switch; until then a download is still
    // (rightly) encrypted, so wait for that before checking it's plain
    const encHere = () => ['files', 'images'].some((d) => { try { return fs.readdirSync(path.join(a.dir, d)).some((n) => n.endsWith('.enc')); } catch { return false; } });
    await until(() => !encHere());
    const r = await fetch(a.url + '/api/admin/backup', { headers: { Cookie: W.admin.cookie, 'X-Requested-With': 'AbsenceTracker' } });
    assert.match(r.headers.get('content-disposition'), /\.tar"/); assert.ok(!CDE.isEncrypted(Buffer.from(await r.arrayBuffer())));
  });
});
