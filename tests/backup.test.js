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

  await t.test('importing needs the admin password again', async () => {
    const r = await W.admin.req('POST', '/api/admin/restore', new Uint8Array([1, 2, 3]), { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': Buffer.from('wrong').toString('base64') });
    assert.strictEqual(r.status, 403);
  });
});
