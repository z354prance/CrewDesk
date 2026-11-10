'use strict';
// Nov 2026 backlog, phase 3 (part 1): each person's own timers, managers' shared status, and team and department events.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('backlog phase 3: timers, managers’ status, team events', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, D = W.dept, PW = W.PW;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const today = (await W.tay.get('/api/teams/' + A + '/notes')).json.today;

  await t.test('timers are each person’s own: several at once, start, pause, reset', async () => {
    assert.deepStrictEqual((await W.lani.get('/api/me/timers')).json.timers, []);
    assert.strictEqual((await W.lani.post('/api/me/timers', { name: 'Break', secs: 2 })).status, 400, 'at least 5 seconds');
    let r = (await W.lani.post('/api/me/timers', { name: ' Break ', secs: 900, start: true })).json;
    assert.strictEqual(r.timers.length, 1); const a = r.timers[0]; assert.strictEqual(a.name, 'Break'); assert.ok(a.endsAt > r.now && a.endsAt <= r.now + 900e3 && a.leftMs === null, 'running');
    r = (await W.lani.post('/api/me/timers', { secs: 60 })).json; const b = r.timers[1]; assert.strictEqual(b.name, 'Timer'); assert.strictEqual(b.endsAt, null); assert.strictEqual(b.leftMs, 60000);
    r = (await W.lani.patch('/api/me/timers/' + a.id, { action: 'pause' })).json; assert.strictEqual(r.timers[0].endsAt, null); assert.ok(r.timers[0].leftMs > 890e3 && r.timers[0].leftMs <= 900e3);
    r = (await W.lani.patch('/api/me/timers/' + a.id, { action: 'start' })).json; assert.ok(r.timers[0].endsAt, 'resumes with what was left');
    r = (await W.lani.patch('/api/me/timers/' + a.id, { action: 'reset' })).json; assert.strictEqual(r.timers[0].leftMs, 900000);
    r = (await W.lani.patch('/api/me/timers/' + a.id, { name: 'Lunch', secs: 1800 })).json; assert.deepStrictEqual([r.timers[0].name, r.timers[0].secs, r.timers[0].leftMs], ['Lunch', 1800, 1800000]);
    // nobody else's: not another agent, the manager, the director or an admin
    for (const c of [W.jake, W.tay, W.dina, W.admin]) { assert.deepStrictEqual((await c.get('/api/me/timers')).json.timers, []); assert.strictEqual((await c.patch('/api/me/timers/' + a.id, { action: 'start' })).status, 403); assert.strictEqual((await c.del('/api/me/timers/' + a.id)).json.timers.length, 0); }
    assert.strictEqual((await W.lani.get('/api/me/timers')).json.timers.length, 2, 'still there');
    for (let i = 0; i < 10; i++) await W.lani.post('/api/me/timers', { secs: 30 });
    assert.match((await W.lani.post('/api/me/timers', { secs: 30 })).json.error, /up to 12/);
    assert.strictEqual((await W.lani.del('/api/me/timers/' + b.id)).json.timers.length, 11);
  });

  await t.test('a manager shares their status with their agents and director, and nobody else', async () => {
    const seen = async (c) => (await c.get('/api/presence/managers')).json.managers;
    assert.deepStrictEqual(await W.tay.get('/api/presence/me').then((r) => [r.json.on, r.json.shared, r.json.current]), [true, false, null]);
    for (const c of [W.lani, W.dina, W.admin]) { assert.strictEqual((await c.get('/api/presence/me')).json.on, false); assert.strictEqual((await c.put('/api/presence/me', { shared: true })).status, 403); }
    assert.deepStrictEqual(await seen(W.lani), [], 'nothing until the manager shares');
    assert.match((await W.tay.put('/api/presence/me', { state: 'available' })).json.error, /sharing/);
    const on = (await W.tay.put('/api/presence/me', { shared: true })).json; assert.strictEqual(on.current.state, 'offline', 'starts Offline');
    assert.strictEqual((await W.tay.put('/api/presence/me', { state: 'busy' })).status, 400);
    assert.strictEqual((await W.tay.put('/api/presence/me', { state: 'available' })).json.current.name, 'Available');
    const l = await seen(W.lani); assert.deepStrictEqual(l.map((m) => [m.name, m.state, m.teams]), [['Tay Rivers', 'available', ['Team A']]]);
    assert.strictEqual((await seen(W.dina)).length, 1, 'the director of Tay’s team');
    assert.deepStrictEqual(await seen(W.olive), [], 'not another team’s agent');
    assert.deepStrictEqual(await seen(W.max), [], 'not another manager');
    assert.deepStrictEqual(await seen(W.admin), [], 'never admins');
    // signing in again starts Offline, like agents
    await new Client(srv.url).login('tay', PW);
    assert.strictEqual((await seen(W.lani))[0].state, 'offline');
    await W.tay.put('/api/presence/me', { state: 'away' });
    await W.tay.put('/api/presence/me', { shared: false });
    assert.deepStrictEqual(await seen(W.lani), [], 'gone when they stop sharing');
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json).includes('manager_shared'));
  });

  await t.test('team and department events land on the right calendars, read-only', async () => {
    const cal = async (c) => (await c.get('/api/cal?from=' + today + '&to=' + today)).json, mine = async (c) => (await cal(c)).events.filter((e) => e.shared);
    assert.deepStrictEqual((await cal(W.tay)).scopes, [{ scope: 'team', id: A, name: 'Team A' }]);
    assert.deepStrictEqual((await cal(W.dina)).scopes.map((s) => s.scope + s.id), ['dept' + D, 'team' + A]);
    for (const c of [W.lani, W.admin]) assert.deepStrictEqual((await cal(c)).scopes, []);
    const ev = { title: 'Team lunch', date: today, start_time: '12:00', end_time: '13:00', details: 'Bring nothing.' };
    for (const [who, c, s] of [['lani', W.lani, { scope: 'team', scopeId: A }], ['max', W.max, { scope: 'team', scopeId: A }], ['tay dept', W.tay, { scope: 'dept', scopeId: D }], ['admin', W.admin, { scope: 'team', scopeId: A }], ['dina B', W.dina, { scope: 'team', scopeId: B }]])
      assert.strictEqual((await c.post('/api/cal/team-events', { ...ev, ...s })).status, 403, who);
    const id = (await W.tay.post('/api/cal/team-events', { ...ev, scope: 'team', scopeId: A })).json.id; assert.match(id, /^t\d+$/);
    const dId = (await W.dina.post('/api/cal/team-events', { title: 'All hands', date: today, scope: 'dept', scopeId: D })).json.id;
    const le = await mine(W.lani); assert.deepStrictEqual(le.map((e) => [e.title, e.cal, e.shared, e.canEdit, e.start_time]).sort(), [['All hands', 'Support', 'dept', false, null], ['Team lunch', 'Team A', 'team', false, '12:00']]);
    assert.strictEqual(le.find((e) => e.title === 'Team lunch').by, 'Tay Rivers');
    assert.deepStrictEqual((await mine(W.tay)).map((e) => [e.title, e.canEdit]).sort(), [['All hands', false], ['Team lunch', true]]);
    assert.deepStrictEqual((await mine(W.dina)).map((e) => [e.title, e.canEdit]).sort(), [['All hands', true], ['Team lunch', true]], 'the director can change both');
    for (const c of [W.olive, W.max, W.admin]) assert.deepStrictEqual(await mine(c), [], 'another team, another manager, an admin');
    // it never becomes anyone's own event
    assert.ok(!(await cal(W.lani)).events.some((e) => !e.ext && e.title === 'Team lunch'));
    const n = id.slice(1);
    for (const c of [W.lani, W.max, W.admin]) { assert.strictEqual((await c.patch('/api/cal/team-events/' + n, { title: 'x' })).status, 403); assert.strictEqual((await c.del('/api/cal/team-events/' + n)).status, 403); }
    assert.strictEqual((await W.tay.patch('/api/cal/team-events/' + dId.slice(1), { title: 'x' })).status, 403, 'a manager can’t change the department’s');
    assert.strictEqual((await W.tay.patch('/api/cal/team-events/' + n, { title: 'Team lunch (moved)', start_time: '12:30', end_time: '13:30', repeat: 'weekly' })).status, 200);
    const after = (await mine(W.jake)).find((e) => e.id === id); assert.deepStrictEqual([after.title, after.start_time, after.repeat], ['Team lunch (moved)', '12:30', 'weekly']);
    // an agent on Team A as an extra team sees it too
    const cora = await mkUser('Cora Coach', 'cora', 'manager'); const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: cora.id, departmentId: D })).json.id;
    const pat = await mkUser('Pat Extra', 'pat', 'agent', C);
    assert.deepStrictEqual((await mine(pat.s)).map((e) => e.title), ['All hands'], 'the department’s, through Team C');
    const pp = (await pat.s.get('/api/me')).json.user.personId; await cora.s.post('/api/people/' + pp + '/extra-teams', { teamId: A });
    assert.strictEqual((await mine(pat.s)).length, 2);
    // removing it, and Undo
    assert.strictEqual((await W.tay.del('/api/cal/team-events/' + n)).status, 200); assert.ok(!(await mine(W.lani)).some((e) => e.id === id));
    assert.strictEqual((await W.lani.post('/api/cal/team-events/' + n + '/restore')).status, 403);
    assert.strictEqual((await W.tay.post('/api/cal/team-events/' + n + '/restore')).status, 200); assert.ok((await mine(W.lani)).some((e) => e.id === id));
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json); assert.ok(!log.includes('teamevent') && !log.includes('Team lunch'), 'never in the admin’s log');
  });
});
