'use strict';
// Team status: agents set their own; the team sees everyone's; history for managers (agents see their own); automatic
// Offline; Website builds paused and resumed by the status.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('team status', async (t) => {
  const srv = await startServer({ STATUS_IDLE_MS: '1500' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/status';
  const me = async (c) => (await c.get('/api/status/me')).json;
  const pick = async (c, name) => { const m = await me(c); const ty = m.types.find((x) => x.name === name); assert.ok(ty, name); return (await c.put('/api/status/me', { typeId: ty.id })).json; };

  await t.test('a team module the manager turns on', async () => {
    assert.strictEqual((await me(W.lani)).on, false);
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { status: true })).status, 200);
    const m = await me(W.lani); assert.strictEqual(m.on, true); assert.strictEqual(m.current.name, 'Offline', 'everyone starts Offline until they pick');
    assert.deepStrictEqual(m.types.map((x) => x.name), ['Available', 'Away', 'Break', 'Lunch', 'Offline']);
    assert.strictEqual((await me(W.olive)).on, false, 'team B doesn’t have it');
  });

  await t.test('agents set their own; everyone on the team sees everyone', async () => {
    assert.strictEqual((await pick(W.jake, 'Lunch')).current.name, 'Lunch');
    assert.strictEqual((await W.tay.put('/api/status/me', { typeId: 1 })).status, 403, 'managers don’t have a status');
    const b = (await W.lani.get(base)).json; assert.strictEqual(b.people.find((p) => p.name === 'Jake P').status.name, 'Lunch');
    assert.strictEqual(b.counts.find((c) => c.name === 'Lunch').count, 1);
    assert.strictEqual((await W.tay.get(base)).status, 200); assert.strictEqual((await W.dina.get(base)).status, 200);
    for (const c of [W.olive, W.max, W.admin]) assert.strictEqual((await c.get(base)).status, 403);
  });

  await t.test('the manager adds the team’s own statuses; the five built-in ones stay', async () => {
    assert.strictEqual((await W.lani.post(base + '/types', { name: 'Builds' })).status, 403);
    for (const [n, c] of [['Builds', '#2F5BEA'], ['Email', '#0EA5E9'], ['Callbacks', '#F97316']]) assert.strictEqual((await W.tay.post(base + '/types', { name: n, color: c })).status, 200);
    assert.match((await W.tay.post(base + '/types', { name: 'email' })).json.error, /already/);
    const st = (await W.tay.get(base + '/settings')).json, avail = st.types.find((x) => x.base === 'available');
    assert.match((await W.tay.patch(base + '/types/' + avail.id, { name: 'Here' })).json.error, /built-in/);
    assert.strictEqual(st.buildType, st.types.find((x) => x.name === 'Builds').id, 'the one named Builds by default');
    assert.deepStrictEqual((await me(W.lani)).types.map((x) => x.name), ['Available', 'Away', 'Break', 'Lunch', 'Builds', 'Email', 'Callbacks', 'Offline'], 'new ones go above Offline');
    // the manager puts them in any order, built-in ones too
    const all = (await W.tay.get(base + '/settings')).json.types.filter((x) => !x.retired), by = (n) => all.find((x) => x.name === n).id;
    const want = ['Available', 'Builds', 'Email', 'Callbacks', 'Away', 'Break', 'Lunch', 'Offline'];
    assert.match((await W.tay.put(base + '/types/order', { ids: want.slice(1).map(by) })).json.error, /every status/);
    assert.strictEqual((await W.lani.put(base + '/types/order', { ids: want.map(by) })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/types/order', { ids: want.map(by) })).status, 200);
    assert.deepStrictEqual((await me(W.lani)).types.map((x) => x.name), want);
    await pick(W.lani, 'Callbacks');
    await W.tay.patch(base + '/types/' + st.types.find((x) => x.name === 'Callbacks').id, { retired: true });
    assert.strictEqual((await me(W.lani)).current.name, 'Available', 'anyone on a removed status goes to Available');
  });

  await t.test('history: the team for managers, your own for agents', async () => {
    await wait(50); await pick(W.lani, 'Email'); await wait(50); await pick(W.lani, 'Break');
    const h = (await W.tay.get(base + '/history?range=day')).json; assert.ok(h.people.length >= 2);
    assert.ok(h.people.find((p) => p.name === 'Lani K').by.length >= 2);
    const mine = (await W.lani.get(base + '/history?range=day')).json; assert.strictEqual(mine.mine, true);
    assert.deepStrictEqual(mine.people.map((p) => p.name), ['Lani K']); assert.ok(mine.days && mine.days.length === 1);
    assert.strictEqual((await W.lani.get(base + '/history?range=day&person=' + W.ids.jake)).json.people.length, 1, 'never someone else’s');
  });

  await t.test('with Website builds: building sets Builds, stepping away pauses, coming back resumes', async () => {
    await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true });
    const bb = '/api/teams/' + A + '/builds', ty = (await W.lani.get(bb)).json.types[0].id;
    const id = (await W.lani.post(bb, { site: 'status-site.com', typeId: ty })).json.id;
    assert.strictEqual((await me(W.lani)).current.name, 'Builds');
    await pick(W.lani, 'Lunch');
    let d = (await W.lani.get(bb + '/' + id)).json; assert.strictEqual(d.running, false); assert.strictEqual(d.timeline.at(-1).reason, 'status:Lunch');
    await pick(W.lani, 'Available');
    d = (await W.lani.get(bb + '/' + id)).json; assert.strictEqual(d.running, true, 'running again');
    // a build they paused themselves stays paused
    await W.lani.post(bb + '/' + id + '/pause'); await pick(W.lani, 'Break'); await pick(W.lani, 'Available');
    assert.strictEqual((await W.lani.get(bb + '/' + id)).json.running, false);
    await W.lani.post(bb + '/' + id + '/resume'); assert.strictEqual((await me(W.lani)).current.name, 'Builds', 'resuming puts them on Builds');
  });

  await t.test('Offline by itself: signing out, or no page for a while; it stays Offline until they pick', async () => {
    const bb = '/api/teams/' + A + '/builds', id = (await W.lani.get(bb)).json.builds[0].id;
    await wait(4000);   // no check-ins: the idle limit is 1.5 seconds here
    let b = (await W.tay.get(base)).json; assert.strictEqual(b.people.find((p) => p.name === 'Lani K').status.name, 'Offline');
    assert.strictEqual((await W.lani.get(bb + '/' + id)).json.running, false, 'Offline paused the build');
    const m = (await W.lani.post('/api/status/ping')).json; assert.strictEqual(m.current.name, 'Offline', 'coming back doesn’t pick for them');
    assert.strictEqual((await W.lani.get(bb + '/' + id)).json.running, false);
    await pick(W.lani, 'Available'); assert.strictEqual((await W.lani.get(bb + '/' + id)).json.running, true, 'picking Available resumed it');
    await W.jake.post('/api/logout');
    b = (await W.tay.get(base)).json; assert.strictEqual(b.people.find((p) => p.name === 'Jake P').status.name, 'Offline');
    const j = await new Client(srv.url).login('jake', W.PW); assert.strictEqual((await me(j)).current.name, 'Offline', 'signing in starts Offline');
  });

  await t.test('break and lunch limits: the manager sets them, the board shows them', async () => {
    assert.deepStrictEqual((await W.tay.get(base)).json.limits, { break: 15, lunch: 30 }, 'starts at 15 and 30 minutes');
    assert.strictEqual((await W.lani.put(base + '/options', { breakLimit: 20 })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/options', { breakLimit: 500 })).status, 400);
    assert.strictEqual((await W.tay.put(base + '/options', { breakLimit: 20, lunchLimit: 0 })).status, 200);
    assert.deepStrictEqual((await W.lani.get(base)).json.limits, { break: 20, lunch: 0 });
    assert.deepStrictEqual((await W.tay.get(base + '/settings')).json.limits, { break: 20, lunch: 0 });
    assert.ok((await W.tay.get(base)).json.now > 0, 'the board says what time it is, for the counters');
  });

  await t.test('Home can count Break and Lunch across the whole department, and say who', async () => {
    const B = W.teams.B; await W.max.put('/api/teams/' + B + '/modules', { status: true });
    assert.match((await W.max.put('/api/teams/' + B + '/status/options', { deptBreaks: true })).json.error, /department/, 'team B has no department yet');
    await W.admin.patch('/api/teams/' + B, { departmentId: W.dept });
    await pick(W.olive, 'Lunch'); await pick(W.lani, 'Lunch');
    assert.strictEqual((await W.lani.get(base)).json.dept, null, 'off to start');
    assert.strictEqual((await W.lani.put(base + '/options', { deptBreaks: true })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/options', { deptBreaks: true })).status, 200);
    const d = (await W.lani.get(base)).json; assert.strictEqual(d.dept.lunch, 2, 'Lani and Olive'); assert.strictEqual(d.dept.name, 'Support');
    assert.ok(!d.people.some((p) => p.name === 'Olive O'), 'the board is still just the team');
    // who, for the hover list: first name and team, Break and Lunch only (decided Nov 11)
    assert.deepStrictEqual(d.dept.who.lunch.map((x) => x.name + '/' + x.team).sort(), ['Lani/Team A', 'Olive/Team B']);
    assert.deepStrictEqual(d.dept.who.break, []);
    assert.ok(d.dept.who.lunch.every((x) => x.since > 0 && Object.keys(x).sort().join() === 'name,since,team'), 'nothing else about them');
    assert.strictEqual((await W.admin.get(base)).status, 403, 'never admins');
    // leave a team out of the count (one that takes its breaks separately); your own team always counts
    const st = (await W.tay.get(base + '/settings')).json; assert.deepStrictEqual(st.deptTeams.map((t) => [t.name, t.counted]), [['Team A', true], ['Team B', true]]);
    assert.strictEqual((await W.lani.put(base + '/options', { deptSkip: [B] })).status, 403);
    await W.tay.put(base + '/options', { deptSkip: [B, A, 99999] });
    const e = (await W.lani.get(base)).json.dept; assert.strictEqual(e.lunch, 1, 'just Lani now'); assert.strictEqual(e.skipped, 1);
    assert.deepStrictEqual(e.who.lunch.map((x) => x.name), ['Lani'], 'a team left out of the count is left out of the names too');
    assert.deepStrictEqual((await W.tay.get(base + '/settings')).json.deptTeams.map((t) => t.counted), [true, false]);
    await W.tay.put(base + '/options', { deptSkip: [] }); assert.strictEqual((await W.lani.get(base)).json.dept.lunch, 2);
    assert.ok((await W.tay.get(base + '/settings')).json.buildType, 'the build status is kept');
  });

  await t.test('a reminder to change status: Remind after per status (decided Nov 13), Break and Lunch use their limits', async () => {
    const st = (await W.tay.get(base + '/settings')).json, by = (n) => st.types.find((x) => x.name === n);
    assert.strictEqual(by('Email').remind, 30, '30 minutes to start'); assert.strictEqual(by('Away').remind, 30, 'Away too');
    for (const n of ['Available', 'Offline', 'Break', 'Lunch']) assert.strictEqual(by(n).remind, null, n + ' has no Remind after of its own');
    // who changes it: the team's manager only (never an agent, the director or an admin)
    for (const c of [W.lani, W.dina, W.admin]) assert.strictEqual((await c.patch(base + '/types/' + by('Email').id, { remind: 30 })).status, 403);
    assert.strictEqual((await W.tay.patch(base + '/types/' + by('Email').id, { remind: 500 })).status, 400);
    for (const n of ['Available', 'Offline', 'Break', 'Lunch']) assert.strictEqual((await W.tay.patch(base + '/types/' + by(n).id, { remind: 30 })).status, 400, n);
    assert.strictEqual((await W.tay.patch(base + '/types/' + by('Email').id, { remind: 30 })).status, 200);
    assert.strictEqual((await W.tay.get(base + '/settings')).json.types.find((x) => x.name === 'Email').remind, 30);
    // a status the team added reminds only once switched on (off to start, Nov 13); Away and the built-in ones have no switch
    assert.strictEqual(by('Email').remindOn, false, 'off to start'); assert.strictEqual(by('Away').remindOn, undefined);
    assert.strictEqual((await pick(W.lani, 'Email')).current.remind, undefined, 'off: no reminder');
    assert.strictEqual((await W.lani.patch(base + '/types/' + by('Email').id, { remindOn: true })).status, 403);
    assert.strictEqual((await W.tay.patch(base + '/types/' + by('Away').id, { remindOn: false })).status, 400, 'Away has no switch');
    assert.strictEqual((await W.tay.patch(base + '/types/' + by('Email').id, { remindOn: true })).status, 200);
    assert.strictEqual((await W.tay.get(base + '/settings')).json.types.find((x) => x.name === 'Email').remindOn, true);
    // the agent's own status says when their tab reminds them
    assert.strictEqual((await pick(W.lani, 'Email')).current.remind, 30);
    assert.strictEqual((await pick(W.lani, 'Builds')).current.remind, undefined, 'Builds is still off');
    assert.strictEqual((await pick(W.lani, 'Away')).current.remind, 30, 'Away reminds by its minutes');
    assert.strictEqual((await pick(W.lani, 'Break')).current.remind, 20, 'Break: its limit (set to 20 above)');
    assert.strictEqual((await pick(W.lani, 'Lunch')).current.remind, undefined, 'Lunch with no limit never reminds');
    assert.strictEqual((await pick(W.lani, 'Available')).current.remind, undefined, 'Available never reminds');
    await W.tay.patch(base + '/types/' + by('Email').id, { remind: 0 });
    assert.strictEqual((await pick(W.lani, 'Email')).current.remind, undefined, '0 means never');
    await pick(W.lani, 'Available');
  });

  await t.test('the admin’s log never shows team status', async () => {
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json.history).includes('status.'));
  });
});
