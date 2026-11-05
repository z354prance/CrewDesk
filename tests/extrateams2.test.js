'use strict';
// Cross-trained agents, phase 2: an agent on an extra team shows on its Team status board and Today board with their one
// status (from their home team), works its Website builds, and their status pauses and resumes builds on every team.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('extra teams: Team status and Website builds', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept;
  const c = (await W.admin.post('/api/admin/users', { name: 'Cora Coach', username: 'cora', role: 'manager' })).json;
  const cora = await new Client(srv.url).login('cora', c.tempPassword); await cora.post('/api/me/password', { current: c.tempPassword, password: W.PW });
  const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: c.id, departmentId: D })).json.id;
  await W.tay.put('/api/teams/' + A + '/modules', { status: true });
  await cora.put('/api/teams/' + C + '/modules', { status: true });
  await W.admin.put('/api/admin/teams/' + C + '/modules', { module: 'builds', on: true });
  await W.tay.put('/api/teams/' + A + '/status/options', { breakLimit: 20 });
  await cora.put('/api/teams/' + C + '/status/options', { breakLimit: 5 });
  assert.strictEqual((await W.dina.post('/api/people/' + W.ids.laniPerson + '/extra-teams', { teamId: C })).status, 200);
  const me = async (cl) => (await cl.get('/api/status/me')).json;
  const pick = async (cl, n) => { const m = await me(cl); return cl.put('/api/status/me', { typeId: m.types.find((x) => x.name === n).id }); };
  const boardC = async (cl) => (await cl.get('/api/teams/' + C + '/status')).json;
  const bb = '/api/teams/' + C + '/builds';

  await t.test('her one status comes from her home team', async () => {
    const m = await me(W.lani); assert.strictEqual(m.team, A);
    await pick(W.lani, 'Available');
    const b = await boardC(cora), p = b.people.find((x) => x.id === W.ids.lani);
    assert.ok(p, 'she’s on Team C’s board'); assert.strictEqual(p.status.name, 'Available'); assert.strictEqual(p.home, 'Team A');
    assert.strictEqual(p.limits.break, 20, 'her home team’s break limit');
    assert.strictEqual(b.counts.find((x) => x.base === 'available').count, 1, 'counted with Team C’s Available');
    assert.ok(!(await W.tay.get('/api/teams/' + A + '/status')).json.people.find((x) => x.id === W.ids.lani).home, 'no tag on her home board');
  });

  await t.test('she sees Team C’s board; other agents and admins don’t', async () => {
    const b = await boardC(W.lani); assert.strictEqual(b.role, 'agent'); assert.ok(b.people.some((x) => x.me));
    assert.strictEqual((await W.jake.get('/api/teams/' + C + '/status')).status, 403);
    assert.strictEqual((await W.admin.get('/api/teams/' + C + '/status')).status, 403);
    assert.ok((await W.lani.get('/api/status/teams')).json.teams.some((x) => x.id === C && x.role === 'agent'));
  });

  let id;
  await t.test('she works Team C’s builds, and Team C’s manager can assign her one', async () => {
    const d = (await cora.get(bb)).json; assert.ok(d.agents.some((x) => x.id === W.ids.lani), 'she’s in the list');
    const typeId = (await W.lani.get(bb)).json.types[0].id;
    const r = await W.lani.post(bb, { site: 'cross-site.com', typeId }); assert.strictEqual(r.status, 200, r.text); id = r.json.id;
    assert.strictEqual((await W.lani.get(bb + '/' + id)).json.running, true);
    assert.strictEqual((await W.jake.get(bb)).status, 403, 'not on Team C');
  });

  await t.test('her status pauses and resumes builds on her extra team', async () => {
    await pick(W.lani, 'Break');
    const d = (await W.lani.get(bb + '/' + id)).json; assert.strictEqual(d.running, false); assert.strictEqual(d.timeline.at(-1).reason, 'status:Break');
    await pick(W.lani, 'Available'); assert.strictEqual((await W.lani.get(bb + '/' + id)).json.running, true);
  });

  await t.test('off the extra team, she’s off its board', async () => {
    await W.dina.del('/api/people/' + W.ids.laniPerson + '/extra-teams/' + C);
    assert.ok(!(await boardC(cora)).people.some((x) => x.id === W.ids.lani));
    assert.strictEqual((await W.lani.get('/api/teams/' + C + '/status')).status, 403);
    assert.strictEqual((await me(W.lani)).team, A, 'her own status is untouched');
  });
});
