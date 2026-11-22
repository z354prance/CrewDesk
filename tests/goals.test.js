'use strict';
// Goals in an agent's 1x1: the thread's manager sets them (five open at most) and adds progress notes; the agent and the
// director read; a shadow the agent let in adds progress notes (labeled) and nothing else; never admins, other managers
// or teammates; nothing but the action in the log; they go with the 1x1 on a move.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client, day } = require('./helpers');

test('goals in a 1x1', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept, PW = W.PW, I = W.ids;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, G = '/api/oneones/' + th + '/goals';
  const goalsOf = async (c) => (await c.get('/api/oneones/' + th)).json.goals;

  await t.test('nothing shows until the manager sets one', async () => {
    assert.deepEqual(await goalsOf(W.tay), []); assert.deepEqual((await W.jake.get('/api/oneones/mine')).json.threads[0].goals, []);
  });

  let gid;
  await t.test('only the 1x1’s manager sets, changes, finishes and drops a goal', async () => {
    for (const c of [W.jake, W.dina, W.lani, W.max, W.admin, W.olive]) assert.equal((await c.post(G, { title: 'Sneak', due: day(30) })).status, 403);
    assert.equal((await W.tay.post(G, { title: '', due: day(30) })).status, 400); assert.equal((await W.tay.post(G, { title: 'No date' })).status, 400);
    assert.equal((await W.tay.post(G, { title: 'Yesterday', due: day(-1) })).status, 400, 'a target date from today on');
    const r = await W.tay.post(G, { title: 'Handle billing calls alone', due: day(30), detail: 'Three in a row without a transfer' }); assert.equal(r.status, 200);
    gid = r.json.goals[0].id; assert.deepEqual([r.json.goals[0].title, r.json.goals[0].due, r.json.goals[0].state, r.json.goals[0].notes.length], ['Handle billing calls alone', day(30), 'open', 0]);
    for (const c of [W.jake, W.dina, W.lani, W.max, W.admin]) { assert.equal((await c.patch(G + '/' + gid, { state: 'done' })).status, 403); assert.equal((await c.patch(G + '/' + gid, { title: 'Changed' })).status, 403); assert.equal((await c.patch(G + '/' + gid, { removed: true })).status, 403); }
    assert.equal((await W.tay.patch(G + '/' + gid, { due: day(45) })).json.goals[0].due, day(45));
  });

  await t.test('who reads it', async () => {
    assert.equal((await goalsOf(W.jake))[0].title, 'Handle billing calls alone'); assert.equal((await goalsOf(W.dina)).length, 1, 'the director reads');
    assert.equal((await W.jake.get('/api/oneones/mine')).json.threads[0].goals.length, 1);
    for (const c of [W.lani, W.max, W.admin, W.olive]) assert.equal((await c.get('/api/oneones/' + th)).status, 403);
  });

  await t.test('progress notes: the manager, never the agent or the director', async () => {
    const r = await W.tay.post(G + '/' + gid + '/notes', { text: 'First call went well' }); assert.equal(r.status, 200);
    const n = r.json.goals[0].notes[0]; assert.deepEqual([n.text, n.by, !!n.shadow], ['First call went well', 'Tay Rivers', false]);
    for (const c of [W.jake, W.dina, W.lani, W.admin]) { assert.equal((await c.post(G + '/' + gid + '/notes', { text: 'Me too' })).status, 403); assert.equal((await c.patch(G + '/' + gid + '/notes/' + n.id, { removed: true })).status, 403); }
    assert.equal((await W.tay.post(G + '/' + gid + '/notes', { text: ' ' })).status, 400);
    assert.equal((await W.tay.patch(G + '/' + gid + '/notes/' + n.id, { removed: true })).json.goals[0].notes.length, 0);
    assert.equal((await W.tay.patch(G + '/' + gid + '/notes/' + n.id, { removed: false })).json.goals[0].notes.length, 1, 'Undo');
  });

  await t.test('a shadow the agent let in adds progress notes, labeled, and nothing else', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + I.lani, { on: true, mods: { oneones: { level: 'write' } } })).status, 200);
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: I.lani })).status, 200);
    assert.equal((await W.lani.post(G + '/' + gid + '/notes', { text: 'Too early' })).status, 403, 'not before the agent says yes');
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow', { shadowId: I.lani, days: 7 })).status, 200);
    assert.equal((await goalsOf(W.lani)).length, 1, 'reads the goals');
    const r = await W.lani.post(G + '/' + gid + '/notes', { text: 'Sat in on a call' }); assert.equal(r.status, 200);
    const n = r.json.goals[0].notes.find((x) => x.text === 'Sat in on a call'); assert.deepEqual([n.by, n.shadow, n.mine], ['Lani K', true, true]);
    assert.equal((await goalsOf(W.jake))[0].notes.find((x) => x.text === 'Sat in on a call').shadow, true, 'everyone sees the label');
    assert.equal((await W.lani.post(G, { title: 'My own goal', due: day(10) })).status, 403);
    for (const b of [{ state: 'done' }, { title: 'Renamed' }, { removed: true }]) assert.equal((await W.lani.patch(G + '/' + gid, b)).status, 403);
    const tays = (await goalsOf(W.tay))[0].notes.find((x) => x.text === 'First call went well');
    assert.equal((await W.lani.patch(G + '/' + gid + '/notes/' + tays.id, { removed: true })).status, 403, 'only their own note');
    assert.equal((await W.lani.patch(G + '/' + gid + '/notes/' + n.id, { removed: true })).status, 200); assert.equal((await W.lani.patch(G + '/' + gid + '/notes/' + n.id, { removed: false })).status, 200);
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow/stop', { shadowId: I.lani })).status < 500, true);
  });

  await t.test('five open at most; done, dropped and reopened', async () => {
    for (let i = 2; i <= 5; i++) assert.equal((await W.tay.post(G, { title: 'Goal ' + i, due: day(60 + i) })).status, 200);
    assert.equal((await W.tay.post(G, { title: 'Goal 6', due: day(70) })).status, 400);
    let gs = (await W.tay.patch(G + '/' + gid, { state: 'done' })).json.goals; assert.equal(gs.find((g) => g.id === gid).state, 'done'); assert.ok(gs.find((g) => g.id === gid).ended);
    assert.equal((await W.tay.post(G + '/' + gid + '/notes', { text: 'After the end' })).status, 400, 'not on a finished goal');
    assert.equal((await W.tay.post(G, { title: 'Goal 6', due: day(70) })).status, 200, 'room again');
    assert.equal((await W.tay.patch(G + '/' + gid, { state: 'open' })).status, 400, 'reopening counts too');
    const six = (await goalsOf(W.tay)).find((g) => g.title === 'Goal 6').id;
    assert.equal((await W.tay.patch(G + '/' + six, { state: 'dropped' })).json.goals.find((g) => g.id === six).state, 'dropped');
    assert.equal((await W.tay.patch(G + '/' + gid, { state: 'open' })).json.goals.find((g) => g.id === gid).state, 'open');
    assert.equal((await W.tay.patch(G + '/' + six, { removed: true })).json.goals.some((g) => g.id === six), false);
    assert.equal((await goalsOf(W.jake)).filter((g) => g.state === 'open').length, 5);
  });

  await t.test('the 1x1s page tells the manager about goals close to the date or past it; nothing is on Home', async () => {
    const mine = async () => (await W.tay.get('/api/oneones')).json.threads.find((x) => x.id === th).goalsDue;
    assert.deepEqual(await mine(), [], 'none within a week');
    assert.equal((await W.tay.patch(G + '/' + gid, { due: day(3) })).status, 200); assert.deepEqual(await mine(), [{ due: day(3), late: false }]);
    assert.equal((await W.tay.patch(G + '/' + gid, { due: day(-2) })).status, 200); assert.deepEqual(await mine(), [{ due: day(-2), late: true }]);
    assert.equal((await W.jake.get('/api/oneones/mine')).json.threads.some((x) => x.goalsDue), false, 'not on the agent’s side');
    for (const c of [W.jake, W.tay]) assert.equal((await c.get('/api/oneones/goals-mine')).status, 404, 'no Home feed for goals');
    assert.equal((await W.dina.get('/api/oneones')).json.threads.some((x) => x.goalsDue), false, 'only the manager who set them');
  });

  await t.test('never in a director’s 1x1 with a manager', async () => {
    const p = (await W.dina.post('/api/oneones', { agentId: I.tay })).json.id;
    assert.equal((await W.dina.post('/api/oneones/' + p + '/goals', { title: 'For a manager', due: day(20) })).status, 403);
    assert.deepEqual((await W.dina.get('/api/oneones/' + p)).json.goals, []);
  });

  await t.test('nothing but the action is logged, and admins don’t see even that', async () => {
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(require('node:path').join(srv.dir, 'crewdesk.db'));
    const rows = db.prepare("SELECT * FROM audit WHERE action LIKE 'oneone.goal%'").all(); db.close();
    assert.ok(rows.length > 5); for (const r of rows) { assert.ok(!/billing|call|Goal \d|Jake|Lani/i.test(JSON.stringify(r)), 'no titles, text or names'); assert.equal(r.person_id, null); }
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json).includes('oneone.goal'));
  });

  await t.test('goals go with the 1x1 on a move', async () => {
    const cora = await mkUser('Cora Coach', 'cora', 'manager'), erin = await mkUser('Erin East', 'erin', 'manager'), drew = await mkUser('Drew Dale', 'drew', 'director');
    const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: cora.id, departmentId: D })).json.id;
    const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales', directorId: drew.id })).json.id;
    await W.admin.post('/api/admin/teams', { name: 'Team E', ownerId: erin.id, departmentId: D2 });
    const mv = (await W.tay.post('/api/people/' + I.jakePerson + '/transfer', { teamId: C })).json.id;
    assert.equal((await W.tay.get('/api/oneones/' + th)).status, 403);
    const nt = (await cora.s.get('/api/oneones')).json.threads.find((x) => x.with.id === I.jake).id, NG = '/api/oneones/' + nt + '/goals';
    let gs = (await cora.s.get('/api/oneones/' + nt)).json.goals; assert.equal(gs.filter((g) => g.state === 'open').length, 5, 'the new manager takes over the open goals');
    assert.equal(gs.find((g) => g.id === gid).notes.length, 2, 'with their progress notes');
    assert.equal((await cora.s.post(NG + '/' + gid + '/notes', { text: 'Picked up here' })).status, 200); assert.equal((await cora.s.patch(NG + '/' + gid, { state: 'done' })).status, 200);
    assert.equal((await W.tay.post('/api/moves/' + mv + '/undo')).status, 200, 'Undo');
    gs = await goalsOf(W.tay); assert.equal(gs.filter((g) => g.state === 'open').length, 5); assert.equal(gs.find((g) => g.id === gid).notes.length, 2, 'as it was before the move');
    // another department: only the agent keeps reading them
    assert.equal((await W.tay.post('/api/people/' + I.jakePerson + '/transfer', { deptId: D2 })).status, 200);
    const M = (await W.jake.get('/api/oneones/mine')).json, arch = M.threads.find((x) => x.archive); assert.ok(arch); assert.equal(arch.goals.length, 5);
    for (const c of [W.tay, W.dina, drew.s, erin.s, W.admin]) assert.equal((await c.get('/api/oneones/' + arch.id)).status, 403);
    assert.equal((await W.jake.post('/api/oneones/' + arch.id + '/goals', { title: 'Mine', due: day(9) })).status, 403);
  });
});
