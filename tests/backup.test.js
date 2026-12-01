'use strict';
// Backups: admins can download one; importing needs the admin's password; nobody else can do either.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('backups', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);

  await t.test('the download is a tar with the database in it', async () => {
    const r = await fetch(srv.url + '/api/admin/backup', { headers: { Cookie: W.admin.cookie } });
    assert.strictEqual(r.status, 200);
    const buf = Buffer.from(await r.arrayBuffer());
    assert.strictEqual(buf.subarray(0, 11).toString(), 'crewdesk.db');
  });

  await t.test('only admins can download or import', async () => {
    const r = await fetch(srv.url + '/api/admin/backup', { headers: { Cookie: W.tay.cookie } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual((await W.tay.req('POST', '/api/admin/restore', new Uint8Array([1, 2, 3]), { 'Content-Type': 'application/octet-stream' })).status, 403);
  });

  await t.test('Back up now: admins only, its own folder that tonight’s backup won’t replace', async () => {
    assert.strictEqual((await W.tay.post('/api/admin/backup/now', {})).status, 403);
    assert.strictEqual((await W.dina.post('/api/admin/backup/now', {})).status, 403);
    const r = await W.admin.post('/api/admin/backup/now', {}); assert.strictEqual(r.status, 200);
    assert.match(r.json.name, /^\d{4}-\d{2}-\d{2}-\d{4}$/);
    const st = (await W.admin.get('/api/admin/storage')).json;
    assert.strictEqual(st.backups[0].name, r.json.name, 'listed first, newest');
    assert.strictEqual(st.backups[0].date, r.json.name.slice(0, 10));
    const h = (await W.admin.get('/api/admin/audit')).json.history;
    assert.ok(h.some((x) => x.action === 'admin.backup_made'), 'in the activity log');
  });

  await t.test('a hand-made backup can be removed by an admin, with Undo; nightly ones can’t', async () => {
    const fs = require('node:fs'), path = require('node:path'), bdir = path.join(srv.dir, 'backups');
    const name = (await W.admin.get('/api/admin/storage')).json.backups.find((b) => b.manual).name;
    fs.mkdirSync(path.join(bdir, '2026-11-20'), { recursive: true });   // stands in for a nightly backup
    assert.strictEqual((await W.tay.post('/api/admin/backup/remove', { name })).status, 403);
    for (const bad of ['2026-11-20', '../crewdesk.db', '2026-11-20-1000/../../x', '']) assert.strictEqual((await W.admin.post('/api/admin/backup/remove', { name: bad })).status, 400, bad);
    const r = await W.admin.post('/api/admin/backup/remove', { name }); assert.strictEqual(r.status, 200);
    assert.ok(!fs.existsSync(path.join(bdir, name)) && fs.existsSync(path.join(bdir, r.json.undo)), 'set aside for Undo');
    assert.ok(!(await W.admin.get('/api/admin/storage')).json.backups.some((b) => b.name === name), 'no longer listed');
    assert.strictEqual((await W.tay.post('/api/admin/backup/restore-removed', { undo: r.json.undo })).status, 403);
    assert.strictEqual((await W.admin.post('/api/admin/backup/restore-removed', { undo: '../../crewdesk.db' })).status, 400);
    assert.strictEqual((await W.admin.post('/api/admin/backup/restore-removed', { undo: r.json.undo })).status, 200);
    assert.ok(fs.existsSync(path.join(bdir, name)), 'Undo puts it back');
    assert.ok(fs.existsSync(path.join(bdir, '2026-11-20')), 'the nightly one was never touched');
    const h = (await W.admin.get('/api/admin/audit')).json.history.map((x) => x.action);
    assert.ok(h.includes('admin.backup_removed') && h.includes('admin.backup_put_back'));
  });

  await t.test('importing needs the admin password again', async () => {
    const r = await W.admin.req('POST', '/api/admin/restore', new Uint8Array([1, 2, 3]), { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from('wrong').toString('base64') });
    assert.strictEqual(r.status, 403);
  });
});
