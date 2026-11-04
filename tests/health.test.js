'use strict';
// The admin's Health page: admins only, the version is for admins only, and the restore check catches a bad backup.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { startServer, seed, Client } = require('./helpers');

test('health', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);

  await t.test('only admins see it, and only admins get the version', async () => {
    for (const c of [W.tay, W.dina, W.lani]) {
      assert.strictEqual((await c.get('/api/admin/health')).status, 403);
      const me = (await c.get('/api/me')).json.user; assert.strictEqual(me.admin, undefined, 'no version or warnings for ' + me.username);
    }
    assert.strictEqual((await new Client(srv.url).get('/api/admin/health')).status, 401);
    const setup = (await new Client(srv.url).get('/api/setup')).text; assert.ok(!/version/i.test(setup));
    const me = (await W.admin.get('/api/me')).json.user; assert.ok(me.admin && me.admin.version, 'admins see the version');
    const h = (await W.admin.get('/api/admin/health')).json;
    assert.ok(h.disk && h.disk.total > 0 && ['ok', 'warn', 'bad'].includes(h.disk.level));
    assert.ok(!h.alerts.some((a) => /backup/i.test(a.text)), 'a brand-new install isn’t warned about backups before its first night');
  });

  await t.test('the restore check passes on a good backup and catches a damaged one', async () => {
    let r = (await W.admin.post('/api/admin/health/check')).json;
    assert.strictEqual(r.ok, false); assert.match(r.problems.join(' '), /no backups/);
    const day = new Date().toLocaleDateString('en-CA');
    // make tonight's backup the way the nightly job does: a compact copy of the database
    const dir = path.join(srv.dir, 'backups', day);
    const { DatabaseSync } = require('node:sqlite');
    fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
    const live = new DatabaseSync(path.join(srv.dir, fs.readdirSync(srv.dir).find((f) => f.endsWith('.db'))));
    live.exec("VACUUM INTO '" + path.join(dir, 'crewdesk.db') + "'"); live.close();
    r = (await W.admin.post('/api/admin/health/check')).json;
    assert.strictEqual(r.ok, true, JSON.stringify(r)); assert.strictEqual(r.backup, day); assert.ok(r.counts.users >= 7);
    assert.ok(!(await W.admin.get('/api/admin/health')).json.alerts.some((a) => /backup/i.test(a.text)), 'no backup warnings now');
    // damage it: a cut-short database file
    const f = path.join(dir, 'crewdesk.db'), buf = fs.readFileSync(f); fs.writeFileSync(f, buf.subarray(0, Math.floor(buf.length / 2)));
    r = (await W.admin.post('/api/admin/health/check')).json;
    assert.strictEqual(r.ok, false); assert.ok(r.problems.length);
    const me = (await W.admin.get('/api/me')).json.user; assert.ok(me.admin.alerts.some((a) => /restore check/.test(a.text)), 'admins get a banner');
    assert.ok(!fs.readdirSync(srv.dir).some((n) => n.startsWith('.check-')), 'the throwaway copy is gone');
  });
});
