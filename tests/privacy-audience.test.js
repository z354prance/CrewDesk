'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');
test('promotion to admin removes former team-note and 1x1 access', async (t) => {
  const s = await startServer(); t.after(() => s.stop()); const W = await seed(s.url);
  const th = (await W.tay.post('/api/oneones', { agentId: W.ids.lani })).json.id;
  await W.tay.put('/api/oneones/' + th + '/day', { date: '2026-11-05', html: '<p>Private promotion sentinel</p>' });
  await W.tay.put('/api/teams/' + W.teams.A + '/notes/day', { date: '2026-11-05', html: '<p>Team sentinel</p>' });
  assert.equal((await W.lani.get('/api/oneones/' + th)).status, 200);
  await W.admin.patch('/api/admin/users/' + W.ids.lani, { role: 'admin' });
  assert.equal((await W.lani.get('/api/oneones/' + th)).status, 403);
  assert.equal((await W.lani.get('/api/teams/' + W.teams.A + '/notes')).status, 403);
  assert.deepEqual((await W.lani.get('/api/oneones')).json.threads, []);
  assert.deepEqual((await W.lani.get('/api/team-notes')).json.teams, []);
  const unread = (await W.lani.get('/api/notes-unread')).json; assert.equal(unread.team.count, 0); assert.equal(unread.oneone, 0);
  const search = await W.lani.get('/api/search?q=sentinel'); assert.ok(!JSON.stringify(search.json).includes('Private promotion sentinel'));
});
test('1x1 audience lists current readers and only the writer can edit', async (t) => {
  const s = await startServer(); t.after(() => s.stop()); const W = await seed(s.url);
  const th = (await W.tay.post('/api/oneones', { agentId: W.ids.lani })).json.id, base = '/api/oneones/' + th;
  for (const c of [W.tay, W.lani, W.dina]) {
    const r = await c.get(base); assert.equal(r.status, 200);
    assert.deepEqual(r.json.visibility.map((p) => p.id).sort((a,b) => a-b), [W.ids.tay, W.ids.lani, W.ids.dina].sort((a,b) => a-b));
    assert.deepEqual(r.json.visibility.filter((p) => p.canWrite).map((p) => p.id), [W.ids.tay]);
  }
  for (const c of [W.admin, W.max, W.olive]) { const r = await c.get(base); assert.equal(r.status, 403); assert.ok(!r.json.visibility); }
  await W.admin.patch('/api/teams/' + W.teams.A, { ownerId: W.ids.max });
  // The thread stays with its original writer; a new manager does not inherit it.
  assert.equal((await W.max.get(base)).status, 403);
  assert.ok((await W.lani.get(base)).json.visibility.some((p) => p.id === W.ids.tay && p.canWrite));
  await W.admin.post('/api/people/' + W.ids.laniPerson + '/move', { teamId: W.teams.B });
  const moved = (await W.lani.get(base)).json.visibility; assert.ok(!moved.some((p) => p.id === W.ids.dina));
  assert.equal((await W.dina.get(base)).status, 403);
});
test('a director-manager 1x1 has only its two participants', async (t) => {
  const s = await startServer(); t.after(() => s.stop()); const W = await seed(s.url);
  const th = (await W.dina.post('/api/oneones', { agentId: W.ids.tay })).json.id;
  const r = await W.tay.get('/api/oneones/' + th);
  assert.deepEqual(r.json.visibility.map((p) => p.id).sort((a,b) => a-b), [W.ids.dina, W.ids.tay].sort((a,b) => a-b));
  await W.admin.patch('/api/admin/users/' + W.ids.dina, { role: 'admin' });
  assert.equal((await W.dina.get('/api/oneones/' + th)).status, 403);
  assert.deepEqual((await W.dina.get('/api/oneones/with/' + W.ids.tay)).json.threads, []);
  assert.deepEqual((await W.dina.get('/api/oneones')).json.threads, []);
});
