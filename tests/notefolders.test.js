'use strict';
// Personal notes folders: private to their owner, deleting one keeps its notes, and they travel in Backup & restore.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('personal notes folders', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const fid = (await W.lani.post('/api/notes/folders', { name: 'Training' })).json.id;
  assert.strictEqual((await W.lani.post('/api/notes/folders', { name: 'training' })).status, 400, 'no duplicate names');
  const nid = (await W.lani.post('/api/notes', { title: 'Scripts', body: 'hello', folderId: fid })).json.note.id;
  assert.strictEqual((await W.lani.get('/api/notes')).json.notes[0].folder_id, fid);

  await t.test('nobody else sees or uses them', async () => {
    assert.deepStrictEqual((await W.jake.get('/api/notes/folders')).json.folders, []);
    assert.strictEqual((await W.jake.post('/api/notes', { title: 'x', body: 'x', folderId: fid })).status, 400);
    assert.strictEqual((await W.jake.patch('/api/notes/folders/' + fid, { name: 'Mine' })).status, 403);
    assert.strictEqual((await W.jake.del('/api/notes/folders/' + fid)).status, 403);
  });

  await t.test('they travel in the personal backup', async () => {
    const f = (await W.lani.get('/api/me/export')).json;
    assert.strictEqual(f.notes.find((n) => n.title === 'Scripts').folder, 'Training');
    await W.jake.req('POST', '/api/me/import?dry=0', JSON.stringify(f), { 'Content-Type': 'text/plain' });
    const jf = (await W.jake.get('/api/notes/folders')).json.folders;
    assert.deepStrictEqual(jf.map((x) => x.name), ['Training']);
    assert.strictEqual((await W.jake.get('/api/notes')).json.notes.find((n) => n.title === 'Scripts').folder_id, jf[0].id);
  });

  await t.test('renaming works, and deleting a folder keeps its notes', async () => {
    assert.strictEqual((await W.lani.patch('/api/notes/folders/' + fid, { name: 'Onboarding' })).status, 200);
    await W.lani.patch('/api/notes/' + nid, { folderId: null }); await W.lani.patch('/api/notes/' + nid, { folderId: fid });
    await W.lani.del('/api/notes/folders/' + fid);
    const n = (await W.lani.get('/api/notes')).json.notes.find((x) => x.id === nid);
    assert.ok(n && n.folder_id === null && n.body === 'hello');
  });
});
