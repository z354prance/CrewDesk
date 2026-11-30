'use strict';
// Files (module): who sees and changes what at each level, uploads and their limits, versions, the recycle bin,
// what happens when a team goes, backups, and admins seeing sizes only.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('files', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W, A = W.teams.A, B = W.teams.B;
  const up = (c, sp, name, data, qs = '') => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name) + qs, Buffer.from(data), { 'Content-Type': 'application/octet-stream' });
  const teamSpace = async (c) => (await c.get('/api/files')).json.teams.find((x) => x.team === A);
  let S, fileId;

  await t.test('team files are off until the team turns the Files module on', async () => {
    assert.strictEqual(await teamSpace(W.tay), undefined);
    await W.tay.put('/api/teams/' + A + '/modules', { files: true });
    S = (await teamSpace(W.tay)).id;
    const d = (await W.tay.get('/api/files/space/' + S)).json;
    assert.deepStrictEqual(d.items, [], 'no starter folders');
    assert.strictEqual(d.space.quota, 10 * 1024 ** 3);
  });

  await t.test('the team sees and adds; agents change only their own; the director reads; others and admins don’t', async () => {
    const f = (await W.tay.post('/api/files/space/' + S + '/folder', { name: 'Procedures' })).json.item;
    fileId = (await up(W.tay, S, 'Refunds.pdf', '%PDF-1.4 hello', '&parent=' + f.id)).json.item.id;
    const mine = (await up(W.lani, S, 'notes.txt', 'lani was here')).json.item;
    assert.strictEqual((await W.jake.get('/api/files/space/' + S)).status, 200);
    assert.strictEqual((await W.jake.patch('/api/files/node/' + mine.id, { name: 'x.txt' })).status, 403, 'not someone else’s');
    assert.strictEqual((await W.lani.patch('/api/files/node/' + mine.id, { name: 'lani.txt' })).status, 200, 'their own');
    assert.strictEqual((await W.dina.get('/api/files/space/' + S)).status, 200);
    assert.strictEqual((await up(W.dina, S, 'd.txt', 'x')).status, 403, 'the director only reads');
    for (const [who, c] of [['olive', W.olive], ['max', W.max], ['admin', W.admin]]) {
      assert.strictEqual((await c.get('/api/files/space/' + S)).status, 403, who);
      assert.strictEqual((await c.get('/api/files/node/' + fileId + '/download')).status, 403, who);
    }
  });

  await t.test('uploads: blocked types, the size limit and the space limit', async () => {
    const r = await up(W.lani, S, 'setup.EXE', 'MZ');
    assert.strictEqual(r.status, 400); assert.match(r.json.error, /blocked/);
    await W.admin.patch('/api/admin/files', { maxFile: 1024 ** 2 });
    assert.strictEqual((await up(W.lani, S, 'big.bin', Buffer.alloc(1024 ** 2 + 10))).status, 413);
    await W.admin.patch('/api/admin/files', { maxFile: 200 * 1024 ** 2 });
    assert.strictEqual((await up(W.lani, S, 'build.zip', 'PK\u0003\u0004 zip')).status, 200, 'zips are fine');
    await W.admin.patch('/api/admin/files', { blocked: 'exe, zip' });
    assert.strictEqual((await up(W.lani, S, 'site.zip', 'PK')).status, 400, 'the admin controls the list');
    await W.admin.patch('/api/admin/files', { blocked: 'exe,bat,js' });
    assert.strictEqual((await W.admin.patch('/api/admin/files', { blocked: '<script>' })).status, 400);
  });

  await t.test('the same name keeps the old one as a version, which can be restored', async () => {
    const d = (await W.tay.get('/api/files/space/' + S + '?folder=' + (await W.tay.get('/api/files/space/' + S)).json.items.find((x) => x.name === 'Procedures').id)).json;
    const r = await up(W.tay, S, 'Refunds.pdf', '%PDF-1.4 version two', '&parent=' + d.folder.id);
    assert.strictEqual(r.json.replaced, true);
    const v = (await W.tay.get('/api/files/node/' + fileId + '/versions')).json;
    assert.strictEqual(v.versions.length, 1);
    assert.strictEqual((await W.tay.get('/api/files/node/' + fileId + '/download')).text, '%PDF-1.4 version two');
    await W.tay.post('/api/files/node/' + fileId + '/versions/' + v.versions[0].id + '/restore');
    assert.strictEqual((await W.tay.get('/api/files/node/' + fileId + '/download')).text, '%PDF-1.4 hello');
  });

  await t.test('nothing stored ever runs inside CrewDesk', async () => {
    const h = (await up(W.lani, S, 'page.html', '<script>alert(1)</script>')).json.item;
    const r = await W.lani.get('/api/files/node/' + h.id + '/download?inline=1');
    assert.strictEqual(r.headers.get('content-type'), 'application/octet-stream');
    assert.match(r.headers.get('content-disposition'), /^attachment/);
    assert.match(r.headers.get('content-security-policy'), /sandbox/);
    assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
    const p = await W.lani.get('/api/files/node/' + fileId + '/download?inline=1');
    assert.strictEqual(p.headers.get('content-type'), 'application/pdf');
  });

  await t.test('the recycle bin: agents restore their own; the manager and director empty it', async () => {
    const mine = (await W.lani.get('/api/files/space/' + S)).json.items.find((x) => x.name === 'lani.txt');
    await W.lani.del('/api/files/node/' + mine.id);
    assert.strictEqual((await W.lani.get('/api/files/space/' + S + '/bin')).json.items.length, 1);
    assert.strictEqual((await W.lani.post('/api/files/space/' + S + '/bin/empty')).status, 403);
    await W.lani.post('/api/files/node/' + mine.id + '/restore');
    await W.lani.del('/api/files/node/' + mine.id);
    assert.strictEqual((await W.dina.post('/api/files/space/' + S + '/bin/empty')).status, 200, 'the director empties a team’s bin');
    assert.strictEqual((await W.lani.get('/api/files/space/' + S + '/bin')).json.items.length, 0);
  });

  await t.test('My files are private, and turned on by each person', async () => {
    assert.strictEqual((await W.jake.get('/api/files')).json.me.enabled, false);
    const me = (await W.jake.post('/api/files/me/enable', { on: true })).json.me;
    assert.strictEqual(me.quota, 2 * 1024 ** 3);
    const f = (await up(W.jake, me.id, 'private.txt', 'mine')).json.item;
    for (const c of [W.tay, W.dina, W.admin, W.lani]) assert.strictEqual((await c.get('/api/files/node/' + f.id + '/download')).status, 403);
    assert.strictEqual((await W.admin.post('/api/files/me/enable', { on: true })).status, 403, 'admins don’t get My files');
  });

  let D;
  await t.test('department files: the director runs them and picks which teams read them', async () => {
    D = (await W.dina.get('/api/files')).json.depts.find((d) => d.department === W.dept).id;
    assert.ok(D, 'the director always has the department’s files');
    assert.strictEqual((await W.tay.get('/api/files/space/' + D)).status, 403, 'teams don’t see them until the director turns them on for the team');
    const r = await W.tay.put('/api/teams/' + W.teams.A + '/modules', { deptfiles: true });
    assert.strictEqual(r.status, 403, 'a manager can’t'); assert.match(r.json.error, /director/);
    assert.strictEqual((await W.tay.get('/api/teams/' + W.teams.A + '/modules')).json.modules.find((m) => m.id === 'deptfiles').locked, true);
    assert.ok(!(await W.max.get('/api/teams/' + W.teams.B + '/modules')).json.modules.some((m) => m.id === 'deptfiles'), 'only teams in a department have it');
    assert.strictEqual((await W.dina.put('/api/teams/' + W.teams.A + '/modules', { deptfiles: true })).status, 200);
    assert.strictEqual((await W.dina.get('/api/files/space/' + D)).json.space.quota, 20 * 1024 ** 3);
    await up(W.dina, D, 'Handbook.txt', 'hello');
    for (const c of [W.tay, W.lani]) { assert.strictEqual((await c.get('/api/files/space/' + D)).json.items.length, 1); assert.strictEqual((await up(c, D, 'x.txt', 'x')).status, 403); }
    for (const c of [W.olive, W.max, W.admin]) assert.strictEqual((await c.get('/api/files/space/' + D)).status, 403);
  });

  await t.test('admins see sizes only, and file actions stay out of their log', async () => {
    const r = await W.admin.get('/api/admin/files');
    assert.ok(r.json.spaces.length >= 3);
    assert.ok(!/Refunds|Procedures|private|Handbook/.test(r.text), 'no names');
    const acts = (await W.admin.get('/api/admin/audit')).json.history.map((h) => h.action);
    assert.ok(!acts.some((a) => a.startsWith('files.')), acts.join(','));
  });

  await t.test('backups carry the files', async () => {
    const r = await W.admin.get('/api/admin/backup');
    assert.match(r.text, /files\/[0-9a-f]{64}/);
    assert.ok(r.text.includes('%PDF-1.4 hello'));
  });

  await t.test('a deleted team’s files become a folder in its department’s files', async () => {
    await W.admin.del('/api/admin/teams/' + A);
    const d = (await W.dina.get('/api/files/space/' + D)).json;
    const folder = d.items.find((x) => x.name === 'Team A' && x.kind === 'folder');
    assert.ok(folder, d.items.map((x) => x.name).join(','));
    const inside = (await W.dina.get('/api/files/space/' + D + '?folder=' + folder.id)).json.items.map((x) => x.name);
    assert.ok(inside.includes('Procedures'), inside.join(','));
    assert.strictEqual((await W.dina.get('/api/files/node/' + fileId + '/download')).text, '%PDF-1.4 hello');
  });

  await t.test('a team with no department: its files wait in a recycle bin', async () => {
    await W.max.put('/api/teams/' + B + '/modules', { files: true });
    const sb = (await W.max.get('/api/files')).json.teams.find((x) => x.team === B).id;
    await up(W.max, sb, 'b.txt', 'bee');
    await W.admin.del('/api/admin/teams/' + B);
    assert.strictEqual((await W.max.get('/api/files/space/' + sb)).status, 403);
    const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), path = require('node:path');
    const db = new DatabaseSync(path.join(srv.dir, fs.readdirSync(srv.dir).find((f) => f.endsWith('.db'))), { readOnly: true });
    const n = db.prepare("SELECT COUNT(*) c FROM file_nodes WHERE space_id=? AND deleted_at IS NOT NULL").get(sb).c; db.close();
    assert.strictEqual(n, 1, 'kept in the bin for now');
  });
  void Client; void ids;
});

test('a director turns modules on and off one team at a time', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { A, B } = W.teams;
  await W.admin.patch('/api/teams/' + B, { departmentId: W.dept });
  for (const id of [A, B]) assert.strictEqual((await W.dina.put('/api/teams/' + id + '/modules', { files: true, sharednotes: true, deptfiles: true })).status, 200);
  const D = (await W.dina.get('/api/files')).json.depts.find((d) => d.department === W.dept).id;
  await W.dina.put('/api/teams/' + A + '/modules', { files: false, sharednotes: false, deptfiles: false });
  const on = async (id) => Object.fromEntries((await W.dina.get('/api/teams/' + id + '/modules')).json.modules.map((m) => [m.id, m.on]));
  assert.deepStrictEqual(await on(A), { sharednotes: false, files: false, deptfiles: false, status: false, schedules: false, metrics: false, games: false, commitments: false, tasks: false, builds: false });
  assert.deepStrictEqual(await on(B), { sharednotes: true, files: true, deptfiles: true, status: false, schedules: false, metrics: false, games: false, commitments: false, tasks: false, builds: false }, 'the other team is untouched');
  assert.strictEqual((await W.lani.get('/api/files/space/' + D)).status, 403, 'team A no longer sees department files');
  assert.strictEqual((await W.olive.get('/api/files/space/' + D)).status, 200, 'team B still does');
  assert.strictEqual((await W.dina.get('/api/files/space/' + D)).status, 200, 'the director always does');
});
