'use strict';
// Arranging notes: drag a note up or down the list in Personal notes and Shared notes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');

test('notes keep the order someone arranged them in', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), titles = (r) => r.json.notes.map((n) => n.title);

  // personal notes: newest first until arranged, pinned always first, new notes start at the top
  const id = {}; for (const x of ['One', 'Two', 'Three']) id[x] = (await W.lani.post('/api/notes', { title: x, body: '' })).json.note.id;
  assert.deepEqual(titles(await W.lani.get('/api/notes')), ['Three', 'Two', 'One']);
  assert.equal((await W.lani.post('/api/notes/order', { ids: [id.One, id.Three, id.Two] })).json.arranged, 3);
  assert.deepEqual(titles(await W.lani.get('/api/notes')), ['One', 'Three', 'Two']);
  await W.lani.patch('/api/notes/' + id.Two, { body: 'edited' });
  assert.deepEqual(titles(await W.lani.get('/api/notes')), ['One', 'Three', 'Two'], 'editing doesn’t move an arranged note');
  const four = (await W.lani.post('/api/notes', { title: 'Four', body: '' })).json.note.id;
  assert.deepEqual(titles(await W.lani.get('/api/notes')), ['Four', 'One', 'Three', 'Two'], 'a new note starts at the top');
  await W.lani.patch('/api/notes/' + id.Two, { pinned: true });
  assert.deepEqual(titles(await W.lani.get('/api/notes')), ['Two', 'Four', 'One', 'Three'], 'pinned first');
  assert.equal((await W.jake.post('/api/notes/order', { ids: [four, id.One] })).json.arranged, 0, 'someone else’s notes are ignored');
  assert.deepEqual(titles(await W.lani.get('/api/notes')), ['Two', 'Four', 'One', 'Three']);
  assert.equal((await W.lani.post('/api/notes/order', { ids: [] })).status, 400);

  // shared notes: whoever writes them arranges them for everyone; readers can't
  await W.tay.put('/api/teams/' + W.teams.A + '/modules', { sharednotes: true });
  const base = '/api/teams/' + W.teams.A + '/shared-notes', sid = {};
  for (const x of ['Refunds', 'Billing', 'Escalations']) sid[x] = (await W.tay.post(base, { title: x, body: 'x' })).json.id;
  assert.equal((await W.lani.get(base)).json.arranged, false);
  assert.equal((await W.lani.post(base + '/order', { ids: [sid.Refunds] })).status, 403, 'readers don’t arrange');
  assert.equal((await W.olive.post(base + '/order', { ids: [sid.Refunds] })).status, 403);
  assert.equal((await W.tay.post(base + '/order', { ids: [sid.Refunds, sid.Escalations, sid.Billing] })).status, 200);
  const r = (await W.lani.get(base)).json; assert.equal(r.arranged, true);
  assert.deepEqual(r.notes.map((n) => n.title), ['Refunds', 'Escalations', 'Billing'], 'everyone sees that order');

  // folders: drag above or below another (taking its parent), or into one; the order sticks
  const fid = {}, names = async (c, url) => { const fs = (await c.get(url)).json.folders, out = [];   // the tree as the pane shows it
    const walk = (p, pre) => fs.filter((f) => (f.parent || null) === p).forEach((f) => { out.push(pre + f.name); walk(f.id, f.name + '>'); }); walk(null, ''); return out; };
  for (const x of ['Alpha', 'Beta', 'Gamma']) fid[x] = (await W.lani.post('/api/notes/folders', { name: x })).json.id;
  assert.deepEqual(await names(W.lani, '/api/notes/folders'), ['Alpha', 'Beta', 'Gamma'], 'by name until arranged');
  assert.equal((await W.lani.patch('/api/notes/folders/' + fid.Gamma, { target: fid.Alpha, after: false })).status, 200);
  assert.deepEqual(await names(W.lani, '/api/notes/folders'), ['Gamma', 'Alpha', 'Beta'], 'Gamma above Alpha');
  await W.lani.patch('/api/notes/folders/' + fid.Beta, { parent: fid.Gamma, atEnd: true });
  assert.deepEqual(await names(W.lani, '/api/notes/folders'), ['Gamma', 'Gamma>Beta', 'Alpha'], 'Beta inside Gamma');
  assert.equal((await W.lani.patch('/api/notes/folders/' + fid.Gamma, { target: fid.Beta })).status, 400, 'not next to something inside itself');
  await W.lani.patch('/api/notes/folders/' + fid.Beta, { target: fid.Alpha, after: true });
  assert.deepEqual(await names(W.lani, '/api/notes/folders'), ['Gamma', 'Alpha', 'Beta'], 'back out, below Alpha');
  assert.equal((await W.jake.patch('/api/notes/folders/' + fid.Beta, { target: fid.Alpha })).status, 403, 'someone else’s folders');
  const sf = {}; for (const x of ['Procedures', 'Billing']) sf[x] = (await W.tay.post(base + '/folders', { name: x })).json.id;
  assert.equal((await W.lani.patch(base + '/folders/' + sf.Procedures, { target: sf.Billing })).status, 403, 'readers don’t rearrange shared folders');
  assert.equal((await W.tay.patch(base + '/folders/' + sf.Procedures, { target: sf.Billing, after: false })).status, 200);
  assert.deepEqual((await W.lani.get(base)).json.folders.map((f) => f.name), ['Procedures', 'Billing'], 'everyone sees the order');
});
