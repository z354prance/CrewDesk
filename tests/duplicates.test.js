'use strict';
// A sign-up that looks like a record already on a roster (a nickname, a first name): the manager links them.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('duplicate sign-ups', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;
  await W.admin.patch('/api/admin/settings', { signup: true });
  const rec = (await W.tay.post('/api/teams/' + A + '/people', { name: 'Jacob Perez' })).json;
  const recId = rec.id || (rec.person && rec.person.id);
  await W.tay.post('/api/people/' + recId + '/entries', { date: '2026-10-01', hours: 8, cat: 'absent', type: 'Sick' });
  const s = new Client(srv.url); await s.post('/api/signup', { first: 'Jake', last: 'Perez', username: 'jperez', password: 'longenoughpw1' });
  const u = (await W.tay.get('/api/unassigned')).json.people.find((p) => p.username === 'jperez');
  assert.deepStrictEqual(u.matches.map((m) => m.name), ['Jacob Perez'], 'Jake = Jacob, same last name');
  assert.deepStrictEqual((await W.max.get('/api/unassigned')).json.people.find((p) => p.username === 'jperez').matches, [], 'only records on your own teams');
  assert.strictEqual((await W.max.post('/api/people/' + recId + '/link', { fromId: u.id })).status, 403);
  const r = await W.tay.post('/api/people/' + recId + '/link', { fromId: u.id }); assert.strictEqual(r.status, 200);
  const me = (await s.get('/api/me')).json.user; assert.strictEqual(me.personId, recId); assert.strictEqual(me.name, 'Jacob Perez', 'the record’s name');
  assert.strictEqual((await s.get('/api/people/' + recId)).json.entries.length, 1, 'they see the history on their record');
  assert.strictEqual((await W.tay.post('/api/people/' + recId + '/link', { fromId: u.id })).status, 400, 'once only');
});
