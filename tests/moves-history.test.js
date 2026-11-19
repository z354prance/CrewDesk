'use strict';
// Roadmap items shipped Nov 19: the director's Moves history (who moved where, when and by whom; never a note; never a
// manager, agent or admin), how long someone has waited to be placed, the label on a held 1x1, and Health's
// "What CrewDesk sees".
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client, day } = require('./helpers');

test('moves history, waiting since, a held 1x1’s label', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), D = W.dept, PW = W.PW, I = W.ids, B = W.teams.B;
  const mkUser = async (name, username, role) => { const c = (await W.admin.post('/api/admin/users', { name, username, role })).json; const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW }); return { id: c.id, s }; };
  const erin = await mkUser('Erin East', 'erin', 'manager'), drew = await mkUser('Drew Dale', 'drew', 'director');
  const N = (await W.admin.post('/api/admin/teams', { name: 'Team N', departmentId: D })).json.id;   // no manager yet
  const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales', directorId: drew.id })).json.id;
  const E = (await W.admin.post('/api/admin/teams', { name: 'Team E', ownerId: erin.id, departmentId: D2 })).json.id;
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id; await W.tay.put('/api/oneones/' + th + '/day', { date: day(-7), html: '<p>Jake goals</p>', version: 0 });
  const hist = async (c) => (await c.get('/api/moves/history')).json.moves;

  await t.test('a held 1x1 says so, to the agent and the director', async () => {
    let mine = (await W.jake.get('/api/oneones/mine')).json.threads; assert.equal(mine[0].held, undefined);
    assert.equal((await W.tay.post('/api/people/' + I.jakePerson + '/transfer', { teamId: N, note: 'a private note about the move' })).status, 200);
    mine = (await W.jake.get('/api/oneones/mine')).json.threads; assert.equal(mine.length, 1); assert.equal(mine[0].held, true); assert.equal(mine[0].with.name, 'Tay Rivers');
    const dv = (await W.dina.get('/api/oneones/with/' + I.jake)).json.threads; assert.equal(dv.length, 1); assert.equal(dv[0].held, true);
    await W.admin.patch('/api/admin/teams/' + N, { ownerId: erin.id }).catch(() => {});
  });

  await t.test('the director sees who moved where, when and by whom; never the note', async () => {
    const mv1 = (await W.tay.post('/api/people/' + I.laniPerson + '/transfer', { deptId: D2 })).json.id; assert.equal((await W.tay.post('/api/moves/' + mv1 + '/undo')).status, 200);   // sent, then taken back
    assert.equal((await W.tay.post('/api/people/' + I.laniPerson + '/transfer', { deptId: D2, note: 'another private note' })).status, 200);   // out of the department, waiting
    const h = await hist(W.dina); assert.equal(h.length, 3, JSON.stringify(h)); assert.ok(!JSON.stringify(h).includes('private note'));
    const by = Object.fromEntries(h.filter((m) => !m.undoneAt).map((m) => [m.name, m]));
    assert.deepEqual([by['Jake P'].from, by['Jake P'].to, by['Jake P'].by, by['Jake P'].out], ['Team A', 'Team N', 'Tay Rivers', false]);
    assert.deepEqual([by['Lani K'].from, by['Lani K'].to, by['Lani K'].out, by['Lani K'].waiting], ['Team A', 'Sales', true, false]);
    const back = h.find((m) => m.undoneAt); assert.deepEqual([back.name, back.to, back.undoneAt >= back.at], ['Lani K', 'Sales', true], 'a take-back shows');
    assert.ok(h.every((m) => m.at > 0 && Object.keys(m).every((k) => ['id', 'name', 'at', 'by', 'from', 'to', 'out', 'waiting', 'placedAt', 'placedBy', 'undoneAt'].includes(k))));
  });

  await t.test('the other department’s director sees the arrival, and not the team someone leaves for', async () => {
    let h = await hist(drew.s); assert.deepEqual(h.map((m) => [m.name, !!m.undoneAt]), [['Lani K', false], ['Lani K', true]]);
    const l = h[0]; assert.match(l.from, /^Team A \(.+\)$/); assert.deepEqual([l.to, l.waiting, l.out, h[1].waiting], [null, true, false, false]);
    const w = (await erin.s.get('/api/moves/notices')).json.items.find((x) => x.kind === 'waiting'); assert.equal(w.count, 1); assert.ok(w.since > 0 && w.since === l.at, 'waiting since the day they were sent');
    assert.equal((await erin.s.post('/api/moves/' + l.id + '/place', { teamId: E })).status, 200);
    h = await hist(drew.s); const placed = h[0]; assert.deepEqual([placed.to, placed.placedBy, placed.waiting], ['Team E', 'Erin East', false]);
    const out = (await hist(W.dina))[0]; assert.equal(out.to, 'Sales', 'the department they left for, not the team'); assert.equal(out.placedBy, undefined); assert.ok(!JSON.stringify(out).includes('Team E'));
  });

  await t.test('only a director: never managers, agents or admins', async () => {
    for (const c of [W.tay, W.max, erin.s, W.jake, W.lani, W.admin]) assert.equal((await c.get('/api/moves/history')).status, 403);
    assert.ok(B);
  });
});

test('Health: what CrewDesk sees of the admin’s own request', async (t) => {
  const srv = await startServer({ TRUST_PROXY_HOPS: '2' }); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const plain = (await W.admin.get('/api/admin/health')).json.seen; assert.equal(plain.forwarded, ''); assert.equal(plain.hops, 2); assert.equal(plain.trust, true); assert.equal(plain.address, plain.socket);
  const r = await W.admin.req('GET', '/api/admin/health', undefined, { 'X-Forwarded-For': '203.0.113.7, 198.51.100.2, 10.0.0.5', 'X-Forwarded-Proto': 'https' });
  assert.deepEqual([r.json.seen.address, r.json.seen.forwarded, r.json.seen.proto], ['198.51.100.2', '203.0.113.7, 198.51.100.2, 10.0.0.5', 'https'], 'two hops back, as sign-in limits use it');
  for (const c of [W.tay, W.dina, W.jake]) assert.equal((await c.get('/api/admin/health')).status, 403);
});
