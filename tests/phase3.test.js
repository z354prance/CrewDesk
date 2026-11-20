'use strict';
// Nov 2026 backlog, phase 3 (part 1): each person's own timers, managers' shared status, and team and department events.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client, day } = require('./helpers');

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

  await t.test('a manager shares their status with everyone in their department, and nobody else', async () => {
    const seen = async (c) => (await c.get('/api/presence/managers')).json.managers;
    assert.deepStrictEqual(await W.tay.get('/api/presence/me').then((r) => [r.json.on, r.json.shared, r.json.current]), [true, false, null]);
    for (const c of [W.lani, W.dina, W.admin]) { assert.strictEqual((await c.get('/api/presence/me')).json.on, false); assert.strictEqual((await c.put('/api/presence/me', { shared: true })).status, 403); }
    assert.deepStrictEqual(await seen(W.lani), [], 'nothing until the manager shares');
    assert.match((await W.tay.put('/api/presence/me', { state: 'available' })).json.error, /sharing/);
    const on = (await W.tay.put('/api/presence/me', { shared: true })).json; assert.strictEqual(on.current.state, 'offline', 'starts Offline');
    assert.strictEqual((await W.tay.put('/api/presence/me', { state: 'busy' })).status, 400);
    assert.strictEqual((await W.tay.put('/api/presence/me', { state: 'available' })).json.current.name, 'Available');
    const l = await seen(W.lani); assert.deepStrictEqual(l.map((m) => [m.name, m.state, m.teams, m.mine]), [['Tay Rivers', 'available', ['Team A'], true]]);
    assert.strictEqual((await seen(W.dina)).length, 1, 'the director of Tay’s department');
    assert.deepStrictEqual((await seen(W.tay)).map((m) => [m.name, m.me]), [['Tay Rivers', true]], 'and Tay sees themself');
    assert.deepStrictEqual(await seen(W.olive), [], 'not a team outside the department');
    assert.deepStrictEqual(await seen(W.max), [], 'not a manager outside the department');
    assert.deepStrictEqual(await seen(W.admin), [], 'never admins');
    // another team in the same department: its manager and agents see Tay too, and Tay sees them
    const cami = await mkUser('Cami Cole', 'cami', 'manager'), K = (await W.admin.post('/api/admin/teams', { name: 'Team K', ownerId: cami.id, departmentId: D })).json.id, kip = await mkUser('Kip K', 'kip', 'agent', K);
    await cami.s.put('/api/presence/me', { shared: true }); await cami.s.put('/api/presence/me', { state: 'away' });
    assert.deepStrictEqual((await seen(kip.s)).map((m) => [m.name, m.mine]), [['Cami Cole', true], ['Tay Rivers', false]], 'their own manager first, then the rest of the department');
    assert.deepStrictEqual((await seen(cami.s)).map((m) => [m.name, m.me]), [['Tay Rivers', false], ['Cami Cole', true]]);
    assert.strictEqual((await seen(W.lani)).length, 2); assert.strictEqual((await seen(W.dina)).length, 2);
    // on an extra team: that team's manager is listed, but only the home team's manager is theirs (starred, first)
    assert.strictEqual((await W.tay.post('/api/people/' + W.ids.laniPerson + '/extra-teams', { teamId: K })).status, 200);
    assert.deepStrictEqual((await seen(W.lani)).map((m) => [m.name, m.mine, !!m.extra]), [['Tay Rivers', true, false], ['Cami Cole', false, true]], 'the extra team’s manager is marked as that');
    assert.ok(!(await seen(kip.s)).some((m) => m.extra), 'nobody else’s');
    assert.strictEqual((await W.tay.del('/api/people/' + W.ids.laniPerson + '/extra-teams/' + K)).status, 200);
    assert.deepStrictEqual(await seen(W.olive), [], 'still not outside the department');
    await cami.s.put('/api/presence/me', { shared: false });
    // signing in again starts Offline, like agents
    await new Client(srv.url).login('tay', PW);
    assert.strictEqual((await seen(W.lani))[0].state, 'offline');
    await W.tay.put('/api/presence/me', { state: 'away' });
    await W.tay.put('/api/presence/me', { shared: false });
    assert.deepStrictEqual(await seen(W.lani), [], 'gone when they stop sharing');
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json).includes('manager_shared'));
  });

  await t.test('a manager’s Break, Lunch and Meeting, with their own Break and Lunch limits', async () => {
    assert.deepStrictEqual((await W.tay.get('/api/presence/me')).json.limits, { break: 15, lunch: 30 }, '15 and 30 minutes to start');
    const on = (await W.tay.put('/api/presence/me', { shared: true, breakMin: 10, lunchMin: 45 })).json;
    assert.deepStrictEqual([on.shared, on.limits], [true, { break: 10, lunch: 45 }], 'set when sharing is turned on');
    assert.deepStrictEqual(on.states.map((x) => x.state), ['available', 'away', 'break', 'lunch', 'meeting', 'offline']);
    let r = (await W.tay.put('/api/presence/me', { state: 'break' })).json.current; assert.deepStrictEqual([r.name, r.limit], ['Break', 10]);
    r = (await W.tay.put('/api/presence/me', { state: 'lunch' })).json.current; assert.deepStrictEqual([r.name, r.limit], ['Lunch', 45]);
    r = (await W.tay.put('/api/presence/me', { state: 'meeting' })).json.current; assert.deepStrictEqual([r.name, r.limit], ['Meeting', null], 'no countdown in a meeting');
    assert.strictEqual((await W.lani.get('/api/presence/managers')).json.managers[0].state, 'meeting', 'agents see it');
    assert.match((await W.tay.put('/api/presence/me', { breakMin: 20 })).json.error, /Stop sharing and share again/, 'only set when sharing is turned on');
    assert.deepStrictEqual((await W.tay.get('/api/presence/me')).json.limits, { break: 10, lunch: 45 });
    assert.strictEqual((await W.lani.put('/api/presence/me', { shared: true, breakMin: 20 })).status, 403, 'only managers');
    await W.tay.put('/api/presence/me', { shared: false });
    assert.deepStrictEqual((await W.tay.get('/api/presence/me')).json.limits, { break: 10, lunch: 45 }, 'kept for next time');
    assert.strictEqual((await W.tay.put('/api/presence/me', { shared: true, breakMin: 0 })).status, 400);
    assert.strictEqual((await W.tay.put('/api/presence/me', { shared: true, lunchMin: 500 })).status, 400);
    assert.strictEqual((await W.tay.get('/api/presence/me')).json.shared, false, 'a bad time doesn’t turn sharing on');
    assert.deepStrictEqual((await W.tay.put('/api/presence/me', { shared: true, breakMin: 20 })).json.limits, { break: 20, lunch: 45 }, 'sharing again changes them');
    await W.tay.put('/api/presence/me', { shared: false });
  });

  await t.test('team and department events land on the right calendars, read-only', async () => {
    const cal = async (c) => (await c.get('/api/cal?from=' + today + '&to=' + today)).json, mine = async (c) => (await cal(c)).events.filter((e) => e.shared);
    assert.deepStrictEqual((await cal(W.tay)).scopes, [{ scope: 'dept', id: D, name: 'Support' }, { scope: 'team', id: A, name: 'Team A' }], 'a manager posts to their department too');
    assert.deepStrictEqual((await cal(W.dina)).scopes.filter((s) => s.scope === 'dept' || s.id === A).map((s) => s.scope + s.id), ['dept' + D, 'team' + A]);
    for (const c of [W.lani, W.admin]) assert.deepStrictEqual((await cal(c)).scopes, []);
    const ev = { title: 'Team lunch', date: today, start_time: '12:00', end_time: '13:00', details: 'Bring nothing.' };
    for (const [who, c, s] of [['lani', W.lani, { scope: 'team', scopeId: A }], ['max', W.max, { scope: 'team', scopeId: A }], ['admin', W.admin, { scope: 'team', scopeId: A }], ['dina B', W.dina, { scope: 'team', scopeId: B }]])
      assert.strictEqual((await c.post('/api/cal/team-events', { ...ev, ...s })).status, 403, who);
    const id = (await W.tay.post('/api/cal/team-events', { ...ev, scope: 'team', scopeId: A })).json.id; assert.match(id, /^t\d+$/);
    const dId = (await W.dina.post('/api/cal/team-events', { title: 'All hands', date: today, scope: 'dept', scopeId: D })).json.id;
    const tDept = (await W.tay.post('/api/cal/team-events', { title: 'Support social', date: today, scope: 'dept', scopeId: D })).json.id;
    assert.ok((await mine(W.dina)).find((e) => e.id === tDept).canEdit, 'the director changes any of the department’s');
    assert.strictEqual((await W.max.post('/api/cal/team-events', { title: 'x', date: today, scope: 'dept', scopeId: D })).status, 403, 'not a manager outside the department');
    assert.strictEqual((await W.olive.get('/api/cal?from=' + today + '&to=' + today)).json.events.filter((e) => e.shared).length, 0);
    assert.strictEqual((await W.tay.del('/api/cal/team-events/' + tDept.slice(1))).status, 200, 'a manager removes their own department event');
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

test('backlog phase 3: 1x1s from every team’s manager, one line for the agent, the director’s nested view', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept, PW = W.PW;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const cora = await mkUser('Cora Coach', 'cora', 'manager'); const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: cora.id, departmentId: D })).json.id;
  const today = (await W.tay.get('/api/teams/' + A + '/notes')).json.today;
  const earlier = day(-14);   // a 1x1 from before this week, on any day of the month
  const start = async (c, agentId) => (await c.post('/api/oneones', { agentId })).json.id, write = (c, id, html, date) => c.put('/api/oneones/' + id + '/day', { date: date || today, html });

  await t.test('an extra team’s manager can hold 1x1s with a cross-skilled agent, listed apart from their own agents', async () => {
    assert.strictEqual((await cora.s.post('/api/oneones', { agentId: W.ids.lani })).status, 400, 'not while Lani isn’t on Team C');
    assert.strictEqual((await W.tay.post('/api/people/' + W.ids.laniPerson + '/extra-teams', { teamId: C })).status, 200);
    const cs = (await cora.s.get('/api/oneones')).json.canStart; assert.deepStrictEqual(cs.map((a) => [a.name, a.team, a.cross, a.home]), [['Lani K', 'Team C', true, 'Team A']]);
    assert.ok((await W.tay.get('/api/oneones')).json.canStart.every((a) => !a.cross), 'on her home team she isn’t cross-skilled');
    assert.strictEqual((await W.max.post('/api/oneones', { agentId: W.ids.lani })).status, 400, 'still nobody else');
  });

  let tTay, tCora;
  await t.test('each 1x1 stays between the manager who wrote it, the agent and the director', async () => {
    tTay = await start(W.tay, W.ids.lani); tCora = await start(cora.s, W.ids.lani); assert.notStrictEqual(tTay, tCora);
    assert.strictEqual((await write(W.tay, tTay, '<p>Home team goals for the quarter.</p>')).status, 200);
    assert.strictEqual((await write(cora.s, tCora, '<p>Chat queue coaching.</p>', earlier)).status, 200);
    await cora.s.post('/api/oneones/' + tCora + '/followups', { text: 'Shadow a chat shift' });
    assert.strictEqual((await W.tay.get('/api/oneones/' + tCora)).status, 403, 'the home manager can’t read the other manager’s');
    assert.strictEqual((await cora.s.get('/api/oneones/' + tTay)).status, 403, 'and the other way round');
    assert.strictEqual((await write(W.tay, tCora, '<p>x</p>')).status, 403);
    for (const c of [W.jake, W.max, W.admin]) { assert.strictEqual((await c.get('/api/oneones/' + tCora)).status, 403); }
    for (const id of [tTay, tCora]) { assert.strictEqual((await W.dina.get('/api/oneones/' + id)).json.thread.role, 'director'); assert.strictEqual((await write(W.dina, id, '<p>x</p>')).status, 403, 'the director reads'); }
    assert.deepStrictEqual((await W.tay.get('/api/oneones/with/' + W.ids.lani)).json.threads.map((x) => x.id), [tTay], 'on the agent’s page a manager only finds their own');
  });

  await t.test('the agent reads all of them as one line, newest first, tagged with the manager', async () => {
    const m = (await W.lani.get('/api/oneones/mine')).json;
    assert.deepStrictEqual(m.threads.map((x) => [x.with.name, x.team, x.home]), [['Tay Rivers', 'Team A', true], ['Cora Coach', 'Team C', false]]);
    assert.deepStrictEqual(m.entries.map((e) => [e.thread, e.date]), [[tTay, today], [tCora, earlier]].sort((a, b) => b[1].localeCompare(a[1])));
    assert.deepStrictEqual(m.threads[1].followups.map((f) => f.text), ['Shadow a chat shift']);
    assert.deepStrictEqual((await W.lani.get('/api/oneones/mine?q=coaching')).json.entries.map((e) => e.thread), [tCora]);
    assert.strictEqual((await write(W.lani, tTay, '<p>x</p>')).status, 403, 'still read-only for the agent');
    assert.deepStrictEqual((await W.jake.get('/api/oneones/mine')).json, { today, threads: [], entries: [] });
    assert.strictEqual((await W.admin.get('/api/oneones/mine')).status, 403);
  });

  await t.test('a director opens a team: their own 1x1 with its manager, then that manager’s 1x1s with the team', async () => {
    for (const c of [W.tay, W.lani, W.admin]) assert.strictEqual((await c.get('/api/director/oneones')).status, 403);
    const mine = await start(W.dina, W.ids.tay); await write(W.dina, mine, '<p>Staffing plan.</p>');
    const d = (await W.dina.get('/api/director/oneones')).json; assert.deepStrictEqual(d.teams.map((x) => x.name), ['Team A', 'Team C']);
    const a = d.teams[0], c = d.teams[1];
    assert.deepStrictEqual([a.manager.name, a.mine.id, a.mine.status], ['Tay Rivers', mine, 'done']);
    assert.deepStrictEqual(a.agents.map((x) => [x.name, x.cross, x.threadId, x.status]), [['Jake P', false, null, 'none'], ['Lani K', false, tTay, 'done']]);
    assert.strictEqual(c.mine, null, 'no 1x1 with Cora yet');
    assert.deepStrictEqual(c.agents.map((x) => [x.name, x.cross, x.home, x.threadId, x.status]), [['Lani K', true, 'Team A', tCora, 'due']], 'Cora’s 1x1 with the cross-skilled agent, not Tay’s');
    assert.ok(!JSON.stringify(d).includes('Staffing') && !JSON.stringify(d).includes('coaching'), 'no contents in the overview');
    // a manager never reads the director's 1x1 with another manager
    assert.strictEqual((await cora.s.get('/api/oneones/' + mine)).status, 403);
  });
});

test('backlog phase 3: pictures in notes are files, seen only by who can open them', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;
  const png = Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8CFC0F01F0005000201E2D9E6B50000000049454E44AE426082', 'hex');
  const up = (c, sp, name) => c.req('POST', '/api/files/space/' + sp + '/upload?name=' + encodeURIComponent(name) + '&path=' + encodeURIComponent('Note pictures'), png, { 'Content-Type': 'application/octet-stream' });
  const show = (c, id) => c.req('GET', '/api/files/node/' + id + '/download?inline=1');

  await t.test('a personal note’s picture goes to My files › Note pictures, for its owner only', async () => {
    const F = (await W.lani.post('/api/files/me/enable', { on: true })).json; assert.ok(F.me.id);
    const r = await up(W.lani, F.me.id, 'Picture 1.png'); assert.strictEqual(r.status, 200, r.text);
    const id = r.json.item.id, src = '![Picture 1](/api/files/node/' + id + '/download?inline=1)';
    const folder = (await W.lani.get('/api/files/space/' + F.me.id)).json.items.find((x) => x.kind === 'folder'); assert.strictEqual(folder.name, 'Note pictures');
    const n = (await W.lani.post('/api/notes', { title: 'With a picture', body: 'Before\n' + src + '\nAfter' })).json.note; assert.ok(n.body.includes(src));
    const s = await show(W.lani, id); assert.strictEqual(s.status, 200); assert.strictEqual(s.headers.get('content-type'), 'image/png'); assert.match(s.headers.get('content-security-policy'), /sandbox/);
    for (const c of [W.jake, W.tay, W.dina, W.admin]) assert.strictEqual((await show(c, id)).status, 403, 'nobody else');
  });

  await t.test('a shared note’s picture goes to the team’s Files, for the team', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { sharednotes: true, files: true });
    const sp = (await W.lani.get('/api/files')).json.teams.find((x) => x.team === A);
    const id = (await up(W.lani, sp.id, 'Picture 2.png')).json.item.id;
    for (const c of [W.lani, W.jake, W.tay, W.dina]) assert.strictEqual((await show(c, id)).status, 200);
    for (const c of [W.olive, W.max, W.admin]) assert.strictEqual((await show(c, id)).status, 403);
  });
});
