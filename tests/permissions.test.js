'use strict';
// Who can see what: admins see no team data, directors see their department, managers their teams, agents themselves.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('permissions', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { A, B } = W.teams, { ids } = W;

  await t.test('admins run the back end but see no team data', async () => {
    assert.deepStrictEqual((await W.admin.get('/api/teams')).json.teams, []);
    assert.strictEqual((await W.admin.get('/api/teams/' + A)).status, 403);
    assert.strictEqual((await W.admin.get('/api/people/' + ids.laniPerson)).status, 403);
    assert.strictEqual((await W.admin.get('/api/teams/' + A + '/notes')).status, 403);
    assert.strictEqual((await W.admin.get('/api/admin/users')).status, 200);
    assert.strictEqual((await W.admin.get('/api/admin/teams')).status, 200);
    const o = (await W.admin.get('/api/admin/overview')).json;
    assert.strictEqual(o.teams.total, 2);
  });

  await t.test("the admin's activity log leaves out attendance changes", async () => {
    await W.tay.post('/api/people/' + ids.laniPerson + '/entries', { date: '2026-10-05', hours: 8, cat: 'absent', type: 'Sick' });
    const acts = (await W.admin.get('/api/admin/audit')).json.history.map((h) => h.action);
    assert.ok(!acts.some((a) => a.startsWith('entry.')), acts.join(','));
  });

  await t.test('a director sees the teams in their department, and only those', async () => {
    const teams = (await W.dina.get('/api/teams')).json.teams;
    assert.deepStrictEqual(teams.map((x) => [x.id, x.level]), [[A, 'director']]);
    assert.strictEqual((await W.dina.get('/api/teams/' + B)).status, 403);
    assert.strictEqual((await W.dina.get('/api/people/' + ids.laniPerson)).status, 200);
    assert.strictEqual((await W.dina.get('/api/people/' + ids.olivePerson)).status, 403);
  });

  await t.test('moving a team out of the department takes the access away', async () => {
    await W.admin.patch('/api/teams/' + A, { departmentId: null });
    assert.deepStrictEqual((await W.dina.get('/api/teams')).json.teams, []);
    await W.admin.patch('/api/teams/' + A, { departmentId: W.dept });
    assert.strictEqual((await W.dina.get('/api/teams')).json.teams.length, 1);
  });

  await t.test('a manager sees their own team, not others', async () => {
    assert.deepStrictEqual((await W.tay.get('/api/teams')).json.teams.map((x) => [x.id, x.level]), [[A, 'owner']]);
    assert.strictEqual((await W.tay.get('/api/teams/' + B)).status, 403);
    assert.strictEqual((await W.tay.get('/api/people/' + ids.olivePerson)).status, 403);
  });

  await t.test('an agent sees their own record only', async () => {
    assert.strictEqual((await W.lani.get('/api/people/' + ids.laniPerson)).status, 200);
    assert.strictEqual((await W.lani.get('/api/people/' + ids.jakePerson)).status, 403);
    assert.deepStrictEqual((await W.lani.get('/api/teams')).json.teams, []);
    assert.strictEqual((await W.lani.get('/api/admin/users')).status, 403);
  });

  await t.test("a manager's own record is left out of the team roster (not deleted)", async () => {
    const pid = (await W.admin.post('/api/admin/users', { name: 'Tay Two', username: 'tay2', role: 'agent', teamId: A, createPerson: true })).json.id;
    let names = (await W.tay.get('/api/teams/' + A)).json.people.map((p) => p.name);
    assert.ok(names.includes('Tay Two'));
    await W.admin.patch('/api/admin/users/' + pid, { role: 'manager' });
    names = (await W.tay.get('/api/teams/' + A)).json.people.map((p) => p.name);
    assert.ok(!names.includes('Tay Two'));
    await W.admin.patch('/api/admin/users/' + pid, { role: 'agent' });
    names = (await W.tay.get('/api/teams/' + A)).json.people.map((p) => p.name);
    assert.ok(names.includes('Tay Two'), 'back as an agent, the record comes back');
  });

  await t.test('a director can promote an agent to manager but not touch another department', async () => {
    assert.strictEqual((await W.dina.post('/api/director/users/' + ids.jake + '/role', { role: 'manager' })).status, 200);
    assert.strictEqual((await W.dina.post('/api/director/users/' + ids.jake + '/role', { role: 'agent' })).status, 200);
    assert.strictEqual((await W.dina.post('/api/director/users/' + ids.max + '/role', { role: 'agent' })).status, 400, 'Max runs a team outside her department');
    assert.strictEqual((await W.dina.post('/api/people/' + ids.olivePerson + '/move', { teamId: A })).status, 403);
  });
});
