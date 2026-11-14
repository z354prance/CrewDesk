'use strict';
// The recycle bin also keeps deleted folders: Restore brings the folder back with the notes and folders that are still where the delete left them.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('deleted folders go to the recycle bin and come back', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/shared-notes';
  const { admin, tay, lani, jake, ids } = W;
  const notes = async () => (await lani.get('/api/notes')).json.notes, folders = async () => (await lani.get('/api/notes/folders')).json.folders;

  await t.test('personal: delete keeps the folder, restore re-attaches what is still there', async () => {
    const top = (await lani.post('/api/notes/folders', { name: 'Work' })).json.id;
    const sub = (await lani.post('/api/notes/folders', { name: 'Plans', parent: top })).json.id;
    const a = (await lani.post('/api/notes', { title: 'A', body: 'a', folderId: top })).json.note.id;
    const b = (await lani.post('/api/notes', { title: 'B', body: 'b', folderId: top })).json.note.id;
    const del = (await lani.del('/api/notes/folders/' + top)).json;
    assert.ok(del.bin > 0, 'the delete says where it went');
    assert.ok(!(await folders()).some((f) => f.id === top));
    const bin = (await lani.get('/api/notes/bin')).json.items.find((x) => x.id === del.bin);
    assert.ok(bin.folder && bin.title === 'Work' && /2 notes/.test(bin.snippet) && /1 folder/.test(bin.snippet));
    assert.strictEqual((await lani.get('/api/notes')).json.bin, 1);
    // B is moved elsewhere afterwards: restore must not pull it back
    const other = (await lani.post('/api/notes/folders', { name: 'Elsewhere' })).json.id;
    await lani.post('/api/notes/move', { moves: [{ id: b, folderId: other }] });
    for (const c of [jake, tay, admin]) assert.strictEqual((await c.post('/api/notes/bin/' + del.bin + '/restore')).status, 403);
    const r = (await lani.post('/api/notes/bin/' + del.bin + '/restore')).json;
    assert.ok(r.folder && r.notes === 1 && r.folders === 1);
    const fs = await folders(), nn = await notes(), back = fs.find((f) => f.id === r.id);
    assert.ok(back && back.name === 'Work');
    assert.strictEqual(fs.find((f) => f.id === sub).parent, r.id, 'the subfolder is back inside');
    assert.strictEqual(nn.find((n) => n.id === a).folder_id, r.id);
    assert.strictEqual(nn.find((n) => n.id === b).folder_id, other, 'a note moved since stays put');
    assert.strictEqual((await lani.get('/api/notes/bin')).json.items.length, 0);
  });

  await t.test('personal: an empty folder is not kept; a name clash and a missing parent are handled', async () => {
    const e = (await lani.post('/api/notes/folders', { name: 'Empty one' })).json.id;
    assert.strictEqual((await lani.del('/api/notes/folders/' + e)).json.bin, 0);
    const p = (await lani.post('/api/notes/folders', { name: 'Outer' })).json.id;
    const c = (await lani.post('/api/notes/folders', { name: 'Inner', parent: p })).json.id;
    await lani.post('/api/notes', { title: 'X', body: 'x', folderId: c });
    const d = (await lani.del('/api/notes/folders/' + c)).json.bin; assert.ok(d);
    await lani.post('/api/notes/folders', { name: 'Inner', parent: p });   // same name now taken
    const r1 = (await lani.post('/api/notes/bin/' + d + '/restore')).json; assert.strictEqual(r1.title, 'Inner (2)');
    const c2 = (await folders()).find((f) => f.name === 'Inner (2)'); await lani.post('/api/notes', { title: 'Y', body: 'y', folderId: c2.id });
    const d2 = (await lani.del('/api/notes/folders/' + c2.id)).json.bin; await lani.del('/api/notes/folders/' + p);   // its parent is gone too
    const r2 = (await lani.post('/api/notes/bin/' + d2 + '/restore')).json;
    assert.strictEqual((await folders()).find((f) => f.id === r2.id).parent, null, 'goes to the top when its folder is gone');
  });

  await t.test('shared: writers restore, only the manager deletes for good, admins see nothing', async () => {
    assert.strictEqual((await tay.put('/api/teams/' + A + '/modules', { sharednotes: true })).status, 200);
    assert.strictEqual((await tay.put(base + '/writers', { userIds: [ids.lani] })).status, 200);
    const f = (await lani.post(base + '/folders', { name: 'Shared stuff' })).json.id;
    await lani.post(base, { title: 'Team note', body: 'hello', folderId: f });
    const del = (await lani.del(base + '/folders/' + f)).json; assert.ok(del.bin);
    const bin = (await lani.get(base + '/bin')).json; assert.ok(bin.items.some((x) => x.folder && x.title === 'Shared stuff'));
    assert.strictEqual((await lani.del(base + '/bin/' + del.bin)).status, 403, 'only the manager deletes for good');
    for (const c of [jake, admin]) assert.strictEqual((await c.post(base + '/bin/' + del.bin + '/restore')).status, 403);
    const r = (await lani.post(base + '/bin/' + del.bin + '/restore')).json; assert.ok(r.folder && r.notes === 1);
    const list = (await lani.get(base + '/folders')).json.folders || (await lani.get(base)).json.folders;
    assert.ok(list.some((x) => x.name === 'Shared stuff'));
  });
});
