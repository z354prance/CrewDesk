'use strict';
// Moving an agent (decided Nov 18): the team's own manager moves an agent inside the department, or sends them to another
// department to be placed by its leads. Attendance follows; the 1x1 history goes to the receiving manager inside the
// department and stays with the agent alone across departments; Undo puts it all back.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client, day } = require('./helpers');

test('moving an agent to another team or department', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept, PW = W.PW, I = W.ids;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const cora = await mkUser('Cora Coach', 'cora', 'manager'), erin = await mkUser('Erin East', 'erin', 'manager'), drew = await mkUser('Drew Dale', 'drew', 'director');
  const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: cora.id, departmentId: D })).json.id;
  const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales', directorId: drew.id })).json.id;
  const E = (await W.admin.post('/api/admin/teams', { name: 'Team E', ownerId: erin.id, departmentId: D2 })).json.id;
  const jp = I.jakePerson, today = day(0);
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id;
  await W.tay.put('/api/oneones/' + th + '/day', { date: day(-7), html: '<p>Goals for the quarter</p>', version: 0 });
  await W.tay.post('/api/oneones/' + th + '/followups', { text: 'Send the checklist' });
  const review = (date, done) => ({ date, kind: 'call', done, letters: { c: { level: 3 }, a: { level: 2 }, r: { level: 2 }, e: { level: 3 } } });
  assert.equal((await W.tay.put('/api/oneones/' + th + '/care', review(day(-7), true))).status, 200);
  assert.equal((await W.tay.put('/api/oneones/' + th + '/care', review(day(-1), false))).status, 200);   // a draft: Tay's alone
  await W.tay.post('/api/people/' + jp + '/entries', { date: day(-3), category: 'sick', hours: 8 }).catch(() => null);

  await t.test('who can move: only the team’s own manager, only where it makes sense', async () => {
    for (const [who, c] of [['jake', W.jake], ['cora', cora.s], ['dina', W.dina], ['admin', W.admin], ['max', W.max]]) {
      assert.equal((await c.get('/api/people/' + jp + '/move-options')).status, 403, who); assert.equal((await c.post('/api/people/' + jp + '/transfer', { teamId: C })).status, 403, who); }
    const o = (await W.tay.get('/api/people/' + jp + '/move-options')).json;
    assert.deepEqual(o.teams.map((x) => x.name), ['Team C']); assert.deepEqual(o.depts.map((x) => x.name), ['Sales']);
    assert.equal((await W.tay.post('/api/people/' + jp + '/transfer', { teamId: E })).status, 400, 'a team in another department isn’t a transfer');
    assert.equal((await W.tay.post('/api/people/' + jp + '/transfer', { teamId: A })).status, 400);
    assert.equal((await W.tay.post('/api/people/' + jp + '/transfer', { deptId: D })).status, 400);
  });

  let moveId;
  await t.test('inside the department: immediate, the 1x1 history goes to the receiving manager', async () => {
    const r = await W.tay.post('/api/people/' + jp + '/transfer', { teamId: C, note: 'Great with billing calls' }); assert.equal(r.status, 200, r.text); moveId = r.json.id;
    assert.equal((await cora.s.get('/api/people/' + jp)).status, 200, 'attendance follows the agent'); assert.equal((await W.tay.get('/api/people/' + jp)).status, 403);
    assert.equal((await W.tay.get('/api/oneones/' + th)).status, 403, 'the old manager no longer sees it');
    assert.ok(!(await W.tay.get('/api/oneones')).json.threads.some((x) => x.with.id === I.jake));
    const mine = (await cora.s.get('/api/oneones')).json.threads.find((x) => x.with.id === I.jake); assert.ok(mine, 'the receiving manager has the 1x1');
    const T = (await cora.s.get('/api/oneones/' + mine.id)).json, e = T.entries.find((x) => x.date === day(-7));
    assert.ok(e && e.handed && /Goals for the quarter/.test(e.html)); assert.ok(e.contributors.length === 1 && e.contributors[0] !== 'Cora Coach');
    assert.ok(e.care && e.care.handed && e.care.final === 2.5, 'finished CARE reviews come along'); assert.equal(T.entries.some((x) => x.date === day(-1)), false, 'the old manager’s draft doesn’t');
    assert.equal(T.followups.length, 1); assert.equal(mine.unread, 0);
    // earlier days are read-only for the new manager; new days are theirs
    assert.equal((await cora.s.put('/api/oneones/' + mine.id + '/day', { date: day(-7), html: '<p>Changed</p>', version: e.version })).status, 400);
    assert.equal((await cora.s.del('/api/oneones/' + mine.id + '/entries/' + e.id)).status, 400);
    assert.equal((await cora.s.put('/api/oneones/' + mine.id + '/care', review(day(-7), true))).status, 400); assert.equal((await cora.s.del('/api/oneones/' + mine.id + '/care?date=' + day(-7))).status, 400);
    assert.equal((await cora.s.del('/api/oneones/' + mine.id)).status, 400, 'and the 1x1 can’t be deleted');
    assert.equal((await cora.s.put('/api/oneones/' + mine.id + '/day', { date: today, html: '<p>Welcome</p>', version: 0 })).status, 200);
    // the director still reads; the agent reads it all; admins never
    assert.equal((await W.dina.get('/api/oneones/' + mine.id)).status, 200); assert.equal((await W.jake.get('/api/oneones/' + mine.id)).json.entries.length, 2); assert.equal((await W.admin.get('/api/oneones/' + mine.id)).status, 403);
  });

  await t.test('notices: the receiving manager and the agent', async () => {
    const m = (await cora.s.get('/api/moves/notices')).json.items; assert.equal(m.length, 1);
    assert.deepEqual([m[0].kind, m[0].name, m[0].from, m[0].note, m[0].history], ['joined', 'Jake P', 'Team A (Support)', 'Great with billing calls', true]);
    const a = (await W.jake.get('/api/moves/notices')).json.items; assert.deepEqual([a[0].kind, a[0].team, a[0].manager, a[0].oneone], ['moved', 'Team C', 'Cora Coach', 'manager']);
    assert.deepEqual((await W.tay.get('/api/moves/notices')).json.items, []); assert.deepEqual((await W.admin.get('/api/moves/notices')).json.items, []);
    assert.equal((await W.lani.post('/api/moves/' + moveId + '/seen')).status, 403);
    await cora.s.post('/api/moves/' + moveId + '/seen'); assert.deepEqual((await cora.s.get('/api/moves/notices')).json.items, []);
    assert.equal((await W.jake.get('/api/moves/notices')).json.items.length, 1); await W.jake.post('/api/moves/' + moveId + '/seen'); assert.deepEqual((await W.jake.get('/api/moves/notices')).json.items, []);
  });

  await t.test('Undo puts everything back, and only for whoever moved them', async () => {
    assert.equal((await cora.s.post('/api/moves/' + moveId + '/undo')).status, 403);
    assert.equal((await W.tay.post('/api/moves/' + moveId + '/undo')).status, 200);
    assert.equal((await W.tay.get('/api/people/' + jp)).status, 200); assert.equal((await cora.s.get('/api/people/' + jp)).status, 403);
    const T = (await W.tay.get('/api/oneones/' + th)).json; assert.equal(T.entries.length, 2, 'the day and the draft’s day'); assert.ok(!T.entries.some((x) => x.handed));
    assert.ok(T.entries.find((x) => x.date === day(-1)).care.draft, 'the draft is back'); assert.equal(T.followups.length, 1);
    assert.ok(!(await cora.s.get('/api/oneones')).json.threads.some((x) => x.with.id === I.jake));
    assert.equal((await W.tay.put('/api/oneones/' + th + '/day', { date: day(-7), html: '<p>Goals, edited</p>', version: T.entries.find((x) => x.date === day(-7)).version })).status, 200, 'and it’s theirs to edit again');
    assert.equal((await W.tay.post('/api/moves/' + moveId + '/undo')).status, 403, 'once');
  });

  await t.test('another department: waiting to be placed, placed by its leads, only the agent keeps the 1x1', async () => {
    const r = await W.tay.post('/api/people/' + jp + '/transfer', { deptId: D2, note: 'Moving to Sales' }); assert.equal(r.status, 200, r.text); const id = r.json.id;
    assert.equal((await W.jake.get('/api/moves/notices')).json.items[0].kind, 'placing');
    for (const [who, c] of [['tay', W.tay], ['dina', W.dina], ['cora', cora.s], ['admin', W.admin], ['jake', W.jake]]) assert.deepEqual((await c.get('/api/moves/waiting')).json.waiting, [], who);
    for (const c of [erin.s, drew.s]) { const w = (await c.get('/api/moves/waiting')).json.waiting; assert.equal(w.length, 1);
      assert.deepEqual(Object.keys(w[0]).sort(), ['at', 'department', 'from', 'id', 'name', 'note', 'teams']); assert.deepEqual([w[0].name, w[0].from, w[0].note], ['Jake P', 'Team A (Support)', 'Moving to Sales']); }
    assert.equal((await erin.s.get('/api/moves/notices')).json.items.find((x) => x.kind === 'waiting').count, 1);
    // not a sign-up anyone can claim onto their own team
    for (const c of [W.tay, cora.s, erin.s, W.max]) assert.ok(!(await c.get('/api/unassigned')).json.people.some((x) => x.id === jp));
    assert.equal((await cora.s.post('/api/people/' + jp + '/claim', { teamId: C })).status, 400);
    // taking them back while they wait works well past ten minutes' worth of rules; then send again
    assert.equal((await W.tay.post('/api/moves/' + id + '/undo')).status, 200); assert.equal((await W.tay.get('/api/oneones/' + th)).status, 200);
    const id2 = (await W.tay.post('/api/people/' + jp + '/transfer', { deptId: D2 })).json.id;
    assert.equal((await W.tay.get('/api/oneones/' + th)).status, 403); assert.equal((await W.dina.get('/api/oneones/' + th)).status, 403);
    assert.equal((await cora.s.post('/api/moves/' + id2 + '/place', { teamId: E })).status, 403); assert.equal((await erin.s.post('/api/moves/' + id2 + '/place', { teamId: A })).status, 400);
    assert.equal((await drew.s.post('/api/moves/' + id2 + '/place', { teamId: E })).status, 200);
    assert.equal((await W.tay.post('/api/moves/' + id2 + '/undo')).status, 400, 'placed: no taking back');
    assert.equal((await erin.s.get('/api/people/' + jp)).status, 200, 'attendance follows'); assert.equal((await W.tay.get('/api/people/' + jp)).status, 403);
    assert.deepEqual((await erin.s.get('/api/moves/notices')).json.items.map((x) => [x.kind, x.history]), [['joined', false]]);
    assert.deepEqual((await W.jake.get('/api/moves/notices')).json.items.map((x) => [x.kind, x.team, x.oneone]), [['moved', 'Team E', 'you']]);
    // the 1x1: the agent alone
    const L = (await W.jake.get('/api/oneones')).json.threads; assert.equal(L.length, 1); assert.ok(L[0].archive); const aid = L[0].id;
    assert.equal((await W.jake.get('/api/oneones/' + aid)).json.entries.filter((x) => x.html).length, 1);
    for (const [who, c] of [['tay', W.tay], ['erin', erin.s], ['drew', drew.s], ['dina', W.dina], ['admin', W.admin]]) assert.equal((await c.get('/api/oneones/' + aid)).status, 403, who);
    assert.ok((await W.jake.put('/api/oneones/' + aid + '/day', { date: today, html: '<p>x</p>', version: 0 })).status >= 400, 'nobody writes in it, the agent included');
    assert.equal((await W.jake.del('/api/oneones/' + aid)).status, 403);
    const mine = (await W.jake.get('/api/oneones/mine')).json; assert.ok(mine.entries.some((x) => /Goals/.test(x.html)));
    // the new manager starts fresh
    const nt = (await erin.s.post('/api/oneones', { agentId: I.jake })).json.id; assert.equal((await erin.s.get('/api/oneones/' + nt)).json.entries.length, 0);
  });

  await t.test('what else changes: shifts from today, Crosstrain levels across departments; Undo restores them', async () => {
    const { DatabaseSync } = require('node:sqlite'), path = require('node:path'), db = () => new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
    const op = I.olivePerson; assert.equal((await W.admin.post('/api/people/' + op + '/move', { teamId: A })).status, 200);   // Olive joins Team A
    { const d = db(); for (const dy of [day(-2), day(0), day(3)]) d.prepare("INSERT INTO sc_days(team_id,user_id,day,layer,start,end,updated_at) VALUES(?,?,?,'pub',540,1020,0)").run(A, I.olive, dy);
      d.prepare('INSERT INTO xt_skills(department_id,name,created_at) VALUES(?,?,0)').run(D, 'Billing'); const sk = d.prepare('SELECT id FROM xt_skills').get().id; d.prepare('INSERT INTO xt_levels(skill_id,person_id,level,set_at) VALUES(?,?,2,0)').run(sk, op); d.close(); }
    const count = (sql, ...a) => { const d = db(); try { return d.prepare(sql).get(...a).n; } finally { d.close(); } };
    const id = (await W.tay.post('/api/people/' + op + '/transfer', { teamId: C })).json.id;
    assert.equal(count('SELECT COUNT(*) n FROM sc_days WHERE team_id=? AND user_id=?', A, I.olive), 1, 'only the past day stays on the old schedule'); assert.equal(count('SELECT COUNT(*) n FROM xt_levels WHERE person_id=?', op), 1, 'levels stay inside the department');
    assert.equal((await W.tay.post('/api/moves/' + id + '/undo')).status, 200); assert.equal(count('SELECT COUNT(*) n FROM sc_days WHERE team_id=? AND user_id=?', A, I.olive), 3);
    const id2 = (await W.tay.post('/api/people/' + op + '/transfer', { deptId: D2 })).json.id; assert.equal(count('SELECT COUNT(*) n FROM xt_levels WHERE person_id=?', op), 0, 'and go when the department changes');
    assert.equal((await W.tay.post('/api/moves/' + id2 + '/undo')).status, 200); assert.equal(count('SELECT COUNT(*) n FROM xt_levels WHERE person_id=?', op), 1);
  });

  await t.test('a director’s move between teams follows the same 1x1 rule', async () => {
    const lth = (await W.tay.post('/api/oneones', { agentId: I.lani })).json.id; await W.tay.put('/api/oneones/' + lth + '/day', { date: day(-2), html: '<p>Lani notes</p>', version: 0 });
    assert.equal((await W.dina.post('/api/people/' + I.laniPerson + '/move', { teamId: C })).status, 200);
    assert.equal((await W.tay.get('/api/oneones/' + lth)).status, 403);
    const mine = (await cora.s.get('/api/oneones')).json.threads.find((x) => x.with.id === I.lani); assert.ok(mine); assert.ok((await cora.s.get('/api/oneones/' + mine.id)).json.entries[0].handed);
  });
});
