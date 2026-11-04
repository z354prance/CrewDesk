'use strict';
// Files, stage 4: Nextcloud as plain storage (the move there and back, each copy checked) and virus scanning (clamd).
// A small fake Nextcloud (WebDAV) and a fake clamd run inside this test.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const { startServer, seed } = require('./helpers');
const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), path = require('node:path');

function fakeNextcloud(user, pass) {
  const files = new Map(), dirs = new Set();
  const srv = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from(user + ':' + pass).toString('base64')) { res.writeHead(401); return res.end(); }
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/+$/, '');
    const body = []; req.on('data', (c) => body.push(c)); req.on('end', () => {
      if (req.method === 'MKCOL') { if (dirs.has(p)) { res.writeHead(405); return res.end(); } dirs.add(p); res.writeHead(201); return res.end(); }
      if (req.method === 'PUT') { files.set(p, Buffer.concat(body)); res.writeHead(201); return res.end(); }
      if (req.method === 'DELETE') { files.delete(p); res.writeHead(204); return res.end(); }
      if (req.method === 'PROPFIND') { const f = files.get(p); if (!f) { res.writeHead(404); return res.end(); } res.writeHead(207, { 'Content-Type': 'application/xml' }); return res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:getcontentlength>' + f.length + '</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>'); }
      if (req.method === 'GET') {
        const f = files.get(p); if (!f) { res.writeHead(404); return res.end(); }
        const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || ''); if (m) { res.writeHead(206); return res.end(f.subarray(+m[1], +m[2] + 1)); }
        res.writeHead(200); return res.end(f);
      }
      res.writeHead(405); res.end();
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ files, url: 'http://127.0.0.1:' + srv.address().port, close: () => srv.close() })));
}
function fakeClamd() {
  const srv = net.createServer((s) => {
    let buf = Buffer.alloc(0), mode = null, data = Buffer.alloc(0);
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!mode) { const i = buf.indexOf(0); if (i < 0) return; mode = buf.subarray(0, i).toString(); buf = buf.subarray(i + 1); if (mode === 'zPING') return s.end('PONG\0'); }
      while (buf.length >= 4) { const n = buf.readUInt32BE(0); if (n === 0) return s.end(/EICAR/.test(data.toString()) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0'); if (buf.length < 4 + n) return; data = Buffer.concat([data, buf.subarray(4, 4 + n)]); buf = buf.subarray(4 + n); }
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ address: '127.0.0.1:' + srv.address().port, close: () => srv.close() })));
}
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); } };

test('files storage and scanning', async (t) => {
  const nc = await fakeNextcloud('crewdesk', 'app-pass'), av = await fakeClamd();
  const srv = await startServer({ FILES_ALLOW_LOCAL: 'true' }); t.after(() => { srv.stop(); nc.close(); av.close(); });
  const W = await seed(srv.url), A = W.teams.A;
  const up = (c, sp, name, data, qs = '') => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name) + qs, Buffer.from(data), { 'Content-Type': 'application/octet-stream' });
  await W.tay.put('/api/teams/' + A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams[0].id;
  const f1 = (await up(W.tay, S, 'one.txt', 'the first file')).json.item.id, folder = (await W.tay.post('/api/files/space/' + S + '/folder', { name: 'Builds' })).json.item.id;
  await up(W.tay, S, 'site.zip', 'PK zip bytes', '&parent=' + folder);
  const db = () => new DatabaseSync(path.join(srv.dir, fs.readdirSync(srv.dir).find((f) => f.endsWith('.db'))));
  const filesDir = path.join(srv.dir, 'files');
  const storage = () => W.admin.get('/api/admin/files/storage').then((r) => r.json);

  await t.test('only admins connect, and a wrong password is caught before anything changes', async () => {
    assert.strictEqual((await W.tay.post('/api/admin/files/storage/nextcloud', { url: nc.url, username: 'crewdesk', password: 'app-pass' })).status, 403);
    const r = await W.admin.post('/api/admin/files/storage/nextcloud', { url: nc.url, username: 'crewdesk', password: 'nope' });
    assert.strictEqual(r.status, 400); assert.match(r.json.error, /didn’t accept/);
    assert.strictEqual((await storage()).backend, 'local');
  });

  await t.test('connecting moves every file to Nextcloud, checked, keeping local copies for now', async () => {
    const r = await W.admin.post('/api/admin/files/storage/nextcloud', { url: nc.url, username: 'crewdesk', password: 'app-pass', folder: 'Crewdesk' });
    assert.strictEqual(r.status, 200, r.text);
    const st = await until(async () => { const s = await storage(); return s.waiting === 0 && s.onNextcloud === 2 ? s : null; });
    assert.strictEqual(st.backend, 'nc'); assert.ok(st.graceUntil > Date.now() + 29 * 864e5);
    assert.ok([...nc.files.keys()].every((k) => /^\/remote\.php\/dav\/files\/crewdesk\/Crewdesk\/[0-9a-f]{2}\/[0-9a-f]{64}$/.test(k)), [...nc.files.keys()].join(','));
    assert.ok([...nc.files.values()].some((b) => b.toString() === 'the first file'));
    assert.strictEqual(fs.readdirSync(filesDir).filter((f) => /^[0-9a-f]{64}$/.test(f)).length, 2, 'local copies stay during the grace period');
    const c = await W.admin.get('/api/admin/files'); assert.ok(!/one\.txt|site\.zip/.test(c.text), 'admins still see no names');
  });

  await t.test('after the grace period, files come from Nextcloud, ranges and zips too', async () => {
    const d = db(); d.prepare('UPDATE file_blobs SET local_until=1').run(); d.close();
    await W.admin.post('/api/admin/files/storage/retry');
    await until(() => fs.readdirSync(filesDir).filter((f) => /^[0-9a-f]{64}$/.test(f)).length === 0);
    assert.strictEqual((await W.lani.get('/api/files/node/' + f1 + '/download')).text, 'the first file');
    assert.strictEqual((await W.lani.req('GET', '/api/files/node/' + f1 + '/download', undefined, { Range: 'bytes=4-8' })).text, 'first');
    const z = await W.lani.get('/api/files/node/' + folder + '/zip'); assert.ok(z.text.includes('PK zip bytes'));
    const f3 = (await up(W.lani, S, 'new.txt', 'straight to nextcloud')).json.item;
    await until(() => [...nc.files.values()].some((b) => b.toString() === 'straight to nextcloud'));
    assert.strictEqual((await W.lani.get('/api/files/node/' + f3.id + '/download')).text, 'straight to nextcloud');
  });

  await t.test('switching back brings every file home, checked by its SHA-256; a damaged copy is reported, not saved', async () => {
    const bad = [...nc.files.entries()].find(([, b]) => b.toString() === 'PK zip bytes'); nc.files.set(bad[0], Buffer.from('PK zip bytez'));
    await W.admin.post('/api/admin/files/storage/local');
    // wait for the damaged one to have been tried too: the good ones can land first while it's still waiting its turn
    const st = await until(async () => { const s = await storage(); return s.local === 2 && s.retrying + s.failed.length > 0 ? s : null; }, 15000);
    assert.strictEqual(st.backend, 'local');
    assert.strictEqual((await W.lani.get('/api/files/node/' + f1 + '/download')).text, 'the first file');
    assert.strictEqual(st.local, 2, 'the damaged copy isn’t saved');
    assert.strictEqual((await W.admin.post('/api/admin/files/storage/forget')).status, 400, 'can’t forget Nextcloud while a file is only there');
  });

  await t.test('virus scanning: flagged uploads are set aside, never saved', async () => {
    assert.strictEqual((await W.tay.put('/api/admin/files/scan', { address: av.address })).status, 403);
    const st = (await W.admin.put('/api/admin/files/scan', { address: av.address })).json; assert.strictEqual(st.ok, true);
    assert.strictEqual((await up(W.lani, S, 'fine.txt', 'hello')).status, 200);
    const r = await up(W.lani, S, 'bad.com.txt', 'X5O!P%@AP EICAR-STANDARD-ANTIVIRUS-TEST-FILE');
    assert.strictEqual(r.status, 422); assert.match(r.json.error, /looks harmful/);
    assert.ok(!(await W.lani.get('/api/files/space/' + S)).json.items.some((x) => x.name === 'bad.com.txt'));
    const qr = (await W.admin.get('/api/admin/files/scan')).json.quarantine;
    assert.strictEqual(qr.length, 1); assert.match(qr[0].finding, /Eicar/); assert.ok(!JSON.stringify(qr).includes('bad.com'), 'no names');
    await W.admin.del('/api/admin/files/scan/quarantine/' + qr[0].id);
    assert.strictEqual((await W.admin.get('/api/admin/files/scan')).json.quarantine.length, 0);
  });

  await t.test('when the scanner is down, uploads go through or wait, as the admin chose', async () => {
    await W.admin.put('/api/admin/files/scan', { address: '127.0.0.1:1', onDown: 'allow' });
    assert.strictEqual((await up(W.lani, S, 'a2.txt', 'x')).status, 200);
    await W.admin.put('/api/admin/files/scan', { address: '127.0.0.1:1', onDown: 'refuse' });
    assert.strictEqual((await up(W.lani, S, 'a3.txt', 'x')).status, 503);
    await W.admin.put('/api/admin/files/scan', { address: '' });
    assert.strictEqual((await up(W.lani, S, 'a4.txt', 'x')).status, 200, 'off again');
  });
});
