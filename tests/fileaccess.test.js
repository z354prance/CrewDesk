'use strict';
// Files, stage 2: folder settings (who sees, who adds) in team and department files, and sharing from My files.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('file access', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W, A = W.teams.A;
  const up = (c, sp, name, data, qs = '') => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name) + qs, Buffer.from(data), { 'Content-Type': 'application/octet-stream' });
  const names = async (c, sp, folder) => { const r = await c.get('/api/files/space/' + sp + (folder ? '?folder=' + folder : '')); return r.status === 200 ? r.json.items.map((x) => x.name) : r.status; };
  await W.tay.put('/api/teams/' + A + '/modules', { files: true });
  const S = (await W.tay.get('/api/files')).json.teams.find((x) => x.team === A).id;
  const mk = async (c, sp, name, parent) => (await c.post('/api/files/space/' + sp + '/folder', { name, parent })).json.item.id;
  const set = (c, id, b) => c.put('/api/files/node/' + id + '/access', b);

  await t.test('team folders: managers only, chosen people, and who adds', async () => {
    const hr = await mk(W.tay, S, 'Reviews'), pick = await mk(W.tay, S, 'Lani only'), forms = await mk(W.tay, S, 'Forms');
    await up(W.tay, S, 'review.txt', 'secret', '&parent=' + hr);
    assert.strictEqual((await set(W.lani, hr, { view: 'managers' })).status, 403, 'agents can’t change settings');
    assert.strictEqual((await set(W.tay, hr, { view: 'managers' })).status, 200);
    await set(W.tay, pick, { view: 'people', people: [{ id: ids.lani }] });
    await set(W.tay, forms, { adds: 'lead' });
    assert.deepStrictEqual(await names(W.jake, S), ['Forms'], 'Jake sees only the open folder');
    assert.deepStrictEqual((await names(W.lani, S)).sort(), ['Forms', 'Lani only']);
    assert.strictEqual(await names(W.jake, S, hr), 403, 'not by going straight to it either');
    const fid = (await W.tay.get('/api/files/space/' + S + '?folder=' + hr)).json.items[0].id;
    assert.strictEqual((await W.jake.get('/api/files/node/' + fid + '/download')).status, 403);
    assert.strictEqual((await W.jake.get('/api/files/space/' + S + '?q=review')).json.items.length, 0, 'search doesn’t show it');
    assert.strictEqual((await W.dina.get('/api/files/node/' + fid + '/download')).text, 'secret', 'the director sees everything');
    assert.strictEqual((await up(W.lani, S, 'x.txt', 'x', '&parent=' + forms)).status, 403, 'only the manager adds to Forms');
    assert.strictEqual((await up(W.lani, S, 'mine.txt', 'x', '&parent=' + pick)).status, 200);
    assert.strictEqual((await set(W.tay, pick, { view: 'people', people: [{ id: ids.olive }] })).status, 400, 'only people on the team');
    const sub = await mk(W.tay, S, 'Inside', hr);
    assert.strictEqual(await names(W.lani, S, sub), 403, 'folders inside follow their folder');
    const mv = (await W.jake.get('/api/files/space/' + S + '/folders')).json.folders.map((f) => f.path);
    assert.ok(!mv.some((p) => /Reviews|Lani only|Forms/.test(p)), 'Move lists only folders they can add to: ' + mv.join(','));
  });

  await t.test('department folders: everyone reads by default, the director chooses more', async () => {
    await W.dina.put('/api/teams/' + W.teams.A + '/modules', { deptfiles: true });
    const D = (await W.dina.get('/api/files')).json.depts.find((d) => d.department === W.dept).id;
    const open = await mk(W.dina, D, 'Open'), mgr = await mk(W.dina, D, 'Managers');
    await set(W.dina, open, { adds: 'team' }); await set(W.dina, mgr, { view: 'managers' });
    assert.strictEqual((await up(W.lani, D, 'a.txt', 'x', '&parent=' + open)).status, 200, 'an opened folder takes uploads');
    assert.strictEqual((await up(W.lani, D, 'b.txt', 'x')).status, 403, 'the top is the director’s');
    assert.deepStrictEqual((await names(W.lani, D)), ['Open']);
    assert.deepStrictEqual((await names(W.tay, D)).sort(), ['Managers', 'Open'], 'the department’s managers see theirs');
    assert.strictEqual((await set(W.tay, mgr, { view: 'team' })).status, 403);
  });

  await t.test('sharing from My files: only with coworkers, as look or change', async () => {
    const me = (await W.lani.post('/api/files/me/enable', { on: true })).json.me.id;
    const f = await mk(W.lani, me, 'Ideas'); await up(W.lani, me, 'plan.txt', 'v1', '&parent=' + f);
    assert.strictEqual((await set(W.lani, f, { people: [{ id: ids.olive, can: 'view' }] })).status, 400, 'not someone she doesn’t work with');
    assert.strictEqual((await set(W.lani, f, { people: [{ id: ids.admin || 1, can: 'view' }] })).status, 400, 'never admins');
    await set(W.lani, f, { people: [{ id: ids.jake, can: 'view' }, { id: ids.tay, can: 'edit' }] });
    assert.deepStrictEqual((await W.jake.get('/api/files/shared')).json.items.map((x) => x.name), ['Ideas']);
    assert.strictEqual((await W.jake.get('/api/files')).json.shared, 1);
    assert.deepStrictEqual(await names(W.jake, me, f), ['plan.txt']);
    assert.strictEqual(await names(W.jake, me), 403, 'not the rest of her files');
    assert.strictEqual((await up(W.jake, me, 'j.txt', 'x', '&parent=' + f)).status, 403, 'look only');
    assert.strictEqual((await up(W.tay, me, 'tay.txt', 'x', '&parent=' + f)).status, 200, 'change');
    assert.strictEqual((await W.tay.patch('/api/files/node/' + f, { name: 'Mine now' })).status, 403, 'the shared folder itself stays hers');
    assert.strictEqual((await set(W.tay, f, { people: [] })).status, 403, 'only she changes who it’s shared with');
    for (const c of [W.olive, W.dina, W.admin]) assert.strictEqual(await names(c, me, f), 403);
    await set(W.lani, f, { people: [] });
    assert.strictEqual(await names(W.jake, me, f), 403, 'unsharing takes it away');
  });
});
