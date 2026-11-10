'use strict';
// Cross-trained agents: up to two extra teams in the home team’s department, set by the home team’s manager or director, or an admin.
// An extra team gives the agent a seat on it (team notes, the team channel, Files, Shared notes) but never gives that
// team's manager the agent's attendance, record or 1x1s.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('extra teams', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, D = W.dept, PW = W.PW;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  // Team C and Team F are in Support with Team A; Team E is in another department with its own director
  const cora = await mkUser('Cora Coach', 'cora', 'manager'), fern = await mkUser('Fern Field', 'fern', 'manager');
  const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: cora.id, departmentId: D })).json.id;
  const F = (await W.admin.post('/api/admin/teams', { name: 'Team F', ownerId: fern.id, departmentId: D })).json.id;
  const G = (await W.admin.post('/api/admin/teams', { name: 'Team G', departmentId: D })).json.id;
  const drew = await mkUser('Drew Dale', 'drew', 'director');
  const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales', directorId: drew.id })).json.id;
  const E = (await W.admin.post('/api/admin/teams', { name: 'Team E', departmentId: D2 })).json.id;
  const ext = (pid) => '/api/people/' + pid + '/extra-teams', lp = W.ids.laniPerson;

  await t.test('only the home team’s manager and director, and admins, add extra teams', async () => {
    for (const [who, c] of [['lani', W.lani], ['cora', cora.s], ['max', W.max], ['drew', drew.s]]) assert.strictEqual((await c.post(ext(lp), { teamId: C })).status, 403, who);
    const r = await W.dina.post(ext(lp), { teamId: C }); assert.strictEqual(r.status, 200, r.text);
    const p = (await W.dina.get('/api/people/' + lp)).json.person;
    assert.deepStrictEqual(p.extraTeams.map((x) => x.name), ['Team C']); assert.strictEqual(p.canExtras, true);
    assert.ok(p.extraOptions.some((x) => x.id === F) && !p.extraOptions.some((x) => x.id === C || x.id === A || x.id === E));
    const tp = (await W.tay.get('/api/people/' + lp)).json.person;
    assert.strictEqual(tp.canExtras, true, 'the home team’s manager sets them too'); assert.ok(tp.extraOptions.some((x) => x.id === F));
  });

  await t.test('same department only, never the home team, two at most', async () => {
    assert.strictEqual((await W.admin.post(ext(lp), { teamId: E })).status, 400, 'another department');
    assert.strictEqual((await W.admin.post(ext(lp), { teamId: B })).status, 400, 'no department');
    assert.strictEqual((await W.admin.post(ext(lp), { teamId: A })).status, 400, 'their home team');
    assert.strictEqual((await W.admin.post(ext(lp), { teamId: F })).status, 200, 'an admin adds one too');
    const r = await W.admin.post(ext(lp), { teamId: G }); assert.strictEqual(r.status, 400); assert.match(r.json.error, /two extra teams/);
    assert.strictEqual((await W.dina.post(ext(W.ids.olivePerson), { teamId: C })).status, 403, 'not her agent');
    assert.strictEqual((await W.admin.post(ext(W.ids.olivePerson), { teamId: C })).status, 400, 'Team B has no department');
  });

  await t.test('the agent gets the extra team’s notes, channel, Files and Shared notes', async () => {
    const notes = (await W.lani.get('/api/team-notes')).json.teams.map((x) => x.id).sort(); assert.deepStrictEqual(notes, [A, C, F].sort());
    assert.strictEqual((await W.lani.get('/api/teams/' + C + '/notes')).status, 200);
    assert.strictEqual((await W.lani.get('/api/teams/' + G + '/notes')).status, 403);
    const convs = (await W.lani.get('/api/messages')).json.convs;
    assert.ok(convs.some((c) => c.kind === 'team' && c.team === C), 'Team C’s channel');
    await cora.s.put('/api/teams/' + C + '/modules', { files: true, sharednotes: true });
    assert.ok((await W.lani.get('/api/files')).json.teams.some((x) => x.team === C), 'Team C’s files');
    assert.ok((await W.lani.get('/api/shared-notes')).json.teams.some((x) => x.id === C), 'Team C’s shared notes');
    assert.ok(!(await W.jake.get('/api/team-notes')).json.teams.some((x) => x.id === C), 'Jake isn’t on Team C');
  });

  await t.test('the extra team’s manager sees the agent on the roster, never their record', async () => {
    const tm = (await cora.s.get('/api/teams/' + C)).json;
    assert.deepStrictEqual(tm.extras.map((x) => [x.name, x.home]), [['Lani K', 'Team A']]);
    assert.ok(!tm.people.some((x) => x.id === lp), 'not in attendance'); assert.strictEqual(tm.extraCands, null, 'only directors add');
    assert.strictEqual((await cora.s.get('/api/people/' + lp)).status, 403);
    assert.strictEqual((await cora.s.post('/api/people/' + lp + '/entries', { date: '2026-01-05', hours: 8, cat: 'absent', type: 'Sick' })).status, 403);
    const dc = (await W.dina.get('/api/teams/' + C)).json.extraCands.map((x) => x.name); assert.ok(dc.includes('Jake P') && !dc.includes('Lani K'));
  });

  await t.test('admins see who’s on which team, never the team’s data', async () => {
    const at = (await W.admin.get('/api/admin/teams')).json, c = at.teams.find((x) => x.id === C);
    assert.deepStrictEqual(c.extras.map((x) => x.name), ['Lani K']); assert.strictEqual(at.maxExtra, 2);
    assert.strictEqual(at.teams.find((x) => x.id === A).people.find((x) => x.id === lp).extraCount, 2);
    for (const p of ['/api/teams/' + C, '/api/teams/' + C + '/notes', '/api/people/' + lp]) assert.strictEqual((await W.admin.get(p)).status, 403, p);
    assert.strictEqual((await W.admin.get('/api/messages')).json.on, false);
  });

  await t.test('removing an extra team takes them off it right away', async () => {
    assert.strictEqual((await cora.s.del(ext(lp) + '/' + F)).status, 403);
    assert.strictEqual((await W.dina.del(ext(lp) + '/' + F)).status, 200);
    assert.ok(!(await W.lani.get('/api/team-notes')).json.teams.some((x) => x.id === F));
    assert.ok(!(await W.lani.get('/api/messages')).json.convs.some((c) => c.kind === 'team' && c.team === F), 'out of the channel');
  });

  await t.test('moves and department changes drop extra teams that no longer fit', async () => {
    await W.dina.post(ext(W.ids.jakePerson), { teamId: C });
    const r = (await W.dina.post('/api/people/' + W.ids.jakePerson + '/move', { teamId: C })).json;
    assert.strictEqual(r.extrasRemoved, 1, 'Team C became Jake’s home team');
    const m = (await W.admin.patch('/api/teams/' + C, { departmentId: D2 })).json;
    assert.strictEqual(m.extrasRemoved, 1, 'Lani’s Team C left her department');
    assert.deepStrictEqual((await W.dina.get('/api/people/' + lp)).json.person.extraTeams, []);
    assert.ok(!(await W.lani.get('/api/team-notes')).json.teams.some((x) => x.id === C));
  });

});
