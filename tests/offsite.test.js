'use strict';
// Off-site copies on Nextcloud: admins only, the backup as one .tar Import takes, each file up once, the keep rule there,
// and Files' contents come back, checked by their SHA-256.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs'), path = require('node:path');
const { startServer, seed } = require('./helpers');

function fakeNextcloud(user, pass) {
  const files = new Map(), dirs = new Set();
  const srv = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from(user + ':' + pass).toString('base64')) { res.writeHead(401); return res.end(); }
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/+$/, '');
    const body = []; req.on('data', (c) => body.push(c)); req.on('end', () => {
      if (req.method === 'MKCOL') { if (dirs.has(p)) { res.writeHead(405); return res.end(); } dirs.add(p); res.writeHead(201); return res.end(); }
      if (req.method === 'PUT') { files.set(p, Buffer.concat(body)); res.writeHead(201); return res.end(); }
      if (req.method === 'DELETE') { files.delete(p); res.writeHead(204); return res.end(); }
      if (req.method === 'PROPFIND') {
        if (req.headers.depth === '1') {
          const kids = [...files.keys()].filter((k) => path.posix.dirname(k) === p);
          res.writeHead(207, { 'Content-Type': 'application/xml' });
          return res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' + kids.map((k) => '<d:response><d:href>' + encodeURI(k) + '</d:href></d:response>').join('') + '</d:multistatus>');
        }
        const f = files.get(p); if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(207, { 'Content-Type': 'application/xml' }); return res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:getcontentlength>' + f.length + '</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>');
      }
      if (req.method === 'GET') { const f = files.get(p); if (!f) { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end(f); }
      res.writeHead(405); res.end();
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ files, url: 'http://127.0.0.1:' + srv.address().port, close: () => srv.close() })));
}
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); } };

test('off-site copies', async (t) => {
  const nc = await fakeNextcloud('crewdesk', 'app-pass');
  const srv = await startServer({ FILES_ALLOW_LOCAL: 'true' }); t.after(() => { srv.stop(); nc.close(); });
  const W = await seed(srv.url);
  await W.tay.put('/api/teams/' + W.teams.A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams[0].id;
  const secret = 'TOP SECRET handbook text', up = await W.tay.req('POST', '/api/files/space/' + S + '/upload?name=handbook.txt', Buffer.from(secret), { 'Content-Type': 'application/octet-stream' });
  const fileId = up.json.item.id;
  // tonight's backup, as the nightly job makes it
  const day = new Date().toLocaleDateString('en-CA'), bdir = path.join(srv.dir, 'backups', day), dbFile = path.join(srv.dir, fs.readdirSync(srv.dir).find((f) => f.endsWith('.db')));
  const { DatabaseSync } = require('node:sqlite'); fs.mkdirSync(path.join(bdir, 'images'), { recursive: true });
  const live = new DatabaseSync(dbFile); live.exec("VACUUM INTO '" + path.join(bdir, 'crewdesk.db') + "'"); live.close();
  const on = { on: true, url: nc.url, username: 'crewdesk', password: 'app-pass', folder: 'Crewdesk backups' };

  await t.test('only admins turn it on, with a working connection', async () => {
    assert.strictEqual((await W.tay.put('/api/admin/offsite', on)).status, 403);
    assert.match((await W.admin.put('/api/admin/offsite', { ...on, password: 'nope' })).json.error, /didn’t accept/);
    const r = await W.admin.put('/api/admin/offsite', on); assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.on, true);
    assert.ok(!r.text.includes('app-pass'), 'the password never comes back');
  });

  let first;
  await t.test('a copy goes up: the backup as one .tar, each file once', async () => {
    first = (await W.admin.post('/api/admin/offsite/run')).json.ran;
    assert.strictEqual(first.ok, true, JSON.stringify(first)); assert.strictEqual(first.files, 1);
    const keys = [...nc.files.keys()];
    assert.ok(keys.some((k) => k.endsWith('/Crewdesk backups/crewdesk-' + day + '.tar')), keys.join());
    const f = keys.find((k) => /\/Crewdesk backups\/files\/[0-9a-f]{64}$/.test(k)); assert.ok(f);
    assert.strictEqual(nc.files.get(f).toString(), secret, 'files go up as they are');
    // copies beyond the keep rule (one for each of the 6 newest months) are removed there
    for (const m of ['01', '02', '03', '04', '05', '06', '07']) nc.files.set('/remote.php/dav/files/crewdesk/Crewdesk backups/crewdesk-2020-' + m + '-01.tar', Buffer.from('old'));
    const again = (await W.admin.post('/api/admin/offsite/run')).json.ran;
    assert.strictEqual(again.ok, true); assert.strictEqual(again.files, 0, 'files already there aren’t sent again');
    const has = (m) => nc.files.has('/remote.php/dav/files/crewdesk/Crewdesk backups/crewdesk-2020-' + m + '-01.tar');
    assert.ok(!has('01') && !has('02') && has('03') && has('07'), 'the same keep rule as the backups here');
    const h = (await W.admin.get('/api/admin/health')).json; assert.strictEqual(h.offsite.on, true); assert.match(h.offsite.text, /copied/);
  });

  await t.test('Files’ contents come back from the off-site copy, checked', async () => {
    const shaFile = fs.readdirSync(path.join(srv.dir, 'files')).find((f) => /^[0-9a-f]{64}$/.test(f));
    fs.rmSync(path.join(srv.dir, 'files', shaFile));   // lost, as on a new machine
    assert.notStrictEqual((await W.tay.get('/api/files/node/' + fileId + '/download')).status, 200);
    const bad = await W.admin.post('/api/admin/offsite/restore-files', { url: nc.url, username: 'crewdesk', password: 'app-pass', folder: 'Wrong folder' });
    assert.strictEqual(bad.status, 400); assert.match(bad.json.error, /folder/);
    const r = await W.admin.post('/api/admin/offsite/restore-files', { url: nc.url, username: 'crewdesk', password: 'app-pass', folder: 'Crewdesk backups' });
    assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.total, 1);
    await until(async () => (await W.admin.get('/api/admin/offsite')).json.restoring.running === false);
    assert.strictEqual((await W.tay.get('/api/files/node/' + fileId + '/download')).text, secret);
  });

  await t.test('Import takes the off-site copy as it is', async () => {
    const copy = [...nc.files.entries()].find(([k]) => k.endsWith('-' + day + '.tar'))[1];
    const r = await W.admin.req('POST', '/api/admin/restore', copy, { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from('correcthorse1').toString('base64') });
    assert.strictEqual(r.status, 200, r.text); assert.ok(r.json.summary.users >= 7);   // the server restarts to finish; that's the end of this test
  });
});
