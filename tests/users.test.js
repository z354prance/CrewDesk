'use strict';
// Admins deleting accounts for good: confirmation, what goes with the account and what stays.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('deleting accounts', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W, A = W.teams.A;
  await W.tay.post('/api/people/' + ids.laniPerson + '/entries', { date: '2026-10-09', hours: 8, cat: 'absent', type: 'Sick' });
  await W.tay.post('/api/people/' + ids.jakePerson + '/entries', { date: '2026-10-10', hours: 4, cat: 'planned', type: 'Vacation' });
  const th = (await W.tay.post('/api/oneones', { agentId: ids.lani })).json.id;
  await W.tay.put('/api/oneones/' + th + '/day', { date: '2026-10-22', html: '<p>Goals</p>', force: true });
  const del = (who, id, body) => W[who].post('/api/admin/users/' + id + '/delete', body);

  await t.test('only admins, never themselves, and only after typing the username', async () => {
    assert.strictEqual((await del('tay', ids.jake, { confirm: 'jake' })).status, 403);
    assert.strictEqual((await W.tay.get('/api/admin/users/' + ids.jake + '/delete')).status, 403);
    assert.strictEqual((await del('admin', ids.jake, { confirm: 'nope' })).status, 400);
    const me = (await W.admin.get('/api/me')).json.user.id;
    assert.match((await del('admin', me, { confirm: 'admin' })).json.error, /own account/);
  });

  await t.test('the preview says what goes with it, without any contents', async () => {
    const p = (await W.admin.get('/api/admin/users/' + ids.tay + '/delete')).json;
    assert.deepStrictEqual([p.teams, p.oneones, p.record], [['Team A'], 1, null]);
    const l = (await W.admin.get('/api/admin/users/' + ids.lani + '/delete')).json;
    assert.deepStrictEqual(l.record, { team: 'Team A' });
    assert.ok(!JSON.stringify(l).includes('Goals') && !JSON.stringify(l).includes('Sick'));
  });

  await t.test('deleting an agent keeps their attendance record on the team unless asked to erase it', async () => {
    assert.strictEqual((await del('admin', ids.lani, { confirm: 'LANI' })).json.recordKept, true);
    const roster = (await W.tay.get('/api/teams/' + A)).json.people;
    const lani = roster.find((p) => p.name === 'Lani K');
    assert.ok(lani && !lani.username && lani.entries.length === 1, 'record and entries stay, without a sign-in');
    assert.strictEqual((await W.lani.get('/api/me')).status, 401, 'signed out');
    assert.strictEqual((await W.tay.get('/api/oneones')).json.threads.length, 0, 'the 1x1 is gone for both');
    assert.strictEqual((await del('admin', ids.jake, { confirm: 'jake', record: true })).json.recordKept, false);
    assert.ok(!(await W.tay.get('/api/teams/' + A)).json.people.some((p) => p.name === 'Jake P'), 'erased');
  });

  await t.test('deleting a manager or director leaves their team and department in place', async () => {
    await del('admin', ids.tay, { confirm: 'tay' });
    await del('admin', ids.dina, { confirm: 'dina' });
    const at = (await W.admin.get('/api/admin/teams')).json;
    const team = at.teams.find((x) => x.id === A);
    assert.ok(team, 'the team stays'); assert.ok(!team.owner_id && !team.owner, 'with no manager');
    const dep = (at.departments || []).find((d) => d.id === W.dept);
    assert.ok(dep && !dep.director_id, 'the department stays, without a director');
  });

  await t.test('the username can be used again, and the activity log records the deletion', async () => {
    const r = await W.admin.post('/api/admin/users', { name: 'New Jake', username: 'jake', role: 'agent' });
    assert.strictEqual(r.status, 200, r.text);
    const acts = (await W.admin.get('/api/admin/audit')).json.history.filter((h) => h.action === 'user.deleted');
    assert.strictEqual(acts.length, 4);
  });
});

test('sign-in limits suit an office behind one address', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { Client } = require('./helpers');
  for (let i = 0; i < 40; i++) assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'jake', password: W.PW })).status, 200, 'sign-in ' + (i + 1));
  let last;
  for (let i = 0; i < 101; i++) last = await new Client(srv.url).post('/api/login', { username: 'nobody' + i, password: 'wrong-password' });
  assert.strictEqual(last.status, 429, 'lots of wrong sign-ins from one address are stopped');
  assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'jake', password: W.PW })).status, 429, 'for a while, even right ones');
});
