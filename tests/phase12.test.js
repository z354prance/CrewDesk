'use strict';
// Nov 2026 backlog, phases 1 and 2: removing several days of notes with Undo, the Break and Lunch countdown, notes on a
// status day, fixed-height Home cards, managers setting extra teams, and a manager starting their own team.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('backlog phases 1 and 2', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, D = W.dept, PW = W.PW;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const today = (await W.tay.get('/api/teams/' + A + '/notes')).json.today, yr = +today.slice(0, 4);

  await t.test('team notes: several days removed at once, by whoever manages the notes, with Undo', async () => {
    const base = '/api/teams/' + A + '/notes', dates = [today, (yr + 1) + '-01-05', (yr + 1) + '-01-06', (yr + 1) + '-01-07'];
    for (const d of dates) assert.strictEqual((await W.tay.put(base + '/day', { date: d, html: '<p>Notes for ' + d + '</p>' })).status, 200);
    const mine = (await W.tay.get(base + '/days')).json;
    assert.deepStrictEqual(mine.days.map((x) => x.date), dates.slice().sort().reverse()); assert.match(mine.days[0].snip, /Notes for/);
    const fut = mine.days.filter((x) => x.date > mine.today).map((x) => x.id); assert.strictEqual(fut.length, 3);
    for (const [who, c] of [['lani', W.lani], ['max', W.max], ['admin', W.admin]]) {
      assert.strictEqual((await c.get(base + '/days')).status, 403, who + ' list'); assert.strictEqual((await c.post(base + '/remove', { ids: fut })).status, 403, who + ' remove');
    }
    assert.strictEqual((await W.tay.post(base + '/remove', { ids: [] })).status, 400);
    // a reaction and a "seen" come back with the day
    const keep = mine.days.find((x) => x.date === dates[1]).id;
    await W.lani.post(base + '/seen', { ids: [keep] }); assert.strictEqual((await W.lani.post(base + '/' + keep + '/react', { emoji: '👍' })).status, 200);
    const r = (await W.tay.post(base + '/remove', { ids: fut.concat(999999) })).json; assert.strictEqual(r.removed, 3); assert.ok(r.batch);
    assert.deepStrictEqual((await W.tay.get(base + '/days')).json.days.map((x) => x.date), [today]);
    assert.strictEqual((await W.lani.post(base + '/restore', { batch: r.batch })).status, 403, 'agents can’t undo it');
    assert.strictEqual((await W.max.post(base + '/restore', { batch: r.batch })).status, 403);
    // one of the days gets written again before the Undo: that one is left alone
    await W.tay.put(base + '/day', { date: dates[3], html: '<p>Written again</p>' });
    const u = (await W.tay.post(base + '/restore', { batch: r.batch })).json; assert.deepStrictEqual(u, { restored: 2, skipped: 1 });
    const back = (await W.tay.get(base + '/days')).json.days; assert.strictEqual(back.length, 4);
    const note = (await W.tay.get(base + '?around=' + dates[1])).json.notes.find((n) => n.date === dates[1]);
    assert.ok(note.reactions.some((x) => x.emoji === '👍'), 'reactions come back'); assert.ok(note.seenCount >= 1, 'and who had seen it');
    assert.strictEqual((await W.tay.post(base + '/restore', { batch: r.batch })).status, 400, 'an Undo works once');
    // the activity log holds a count, never dates or text, and the admin's log doesn't show it at all
    const log = (await W.admin.get('/api/admin/audit')).json; assert.ok(!JSON.stringify(log).includes('notes_removed'));
  });

  await t.test('department notes: the same, for its managers and director', async () => {
    const base = '/api/departments/' + D + '/notes';
    for (const d of [today, (yr + 1) + '-02-02']) assert.strictEqual((await W.dina.put(base + '/day', { date: d, html: '<p>Meeting ' + d + '</p>' })).status, 200);
    const days = (await W.tay.get(base + '/days')).json.days; assert.strictEqual(days.length, 2);
    for (const c of [W.lani, W.max, W.admin]) assert.strictEqual((await c.post(base + '/remove', { ids: days.map((x) => x.id) })).status, 403);
    const r = (await W.dina.post(base + '/remove', { ids: [days[0].id] })).json; assert.strictEqual(r.removed, 1);
    // a batch only undoes where it was made
    assert.strictEqual((await W.tay.post('/api/teams/' + A + '/notes/restore', { batch: r.batch })).status, 400);
    assert.strictEqual((await W.tay.post(base + '/restore', { batch: r.batch })).json.restored, 1);
  });

  await t.test('Break and Lunch come with the team’s limit, for the countdown', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { status: true });
    const me = async (c) => (await c.get('/api/status/me')).json, pick = async (c, name) => { const m = await me(c); return (await c.put('/api/status/me', { typeId: m.types.find((x) => x.name === name).id })).json; };
    const b = await pick(W.lani, 'Break'); assert.strictEqual(b.current.limit, 15); assert.ok(b.now >= b.current.since);
    assert.strictEqual((await pick(W.lani, 'Lunch')).current.limit, 30);
    assert.strictEqual((await pick(W.lani, 'Available')).current.limit, undefined, 'nothing to count down otherwise');
  });

  await t.test('notes on a status day: the agent’s own days, or the manager’s on any of the team’s; the director reads', async () => {
    const base = '/api/teams/' + A + '/status', hist = async (c, p) => (await c.get(base + '/history?range=week' + (p ? '&person=' + p : ''))).json;
    const h = await hist(W.lani); assert.strictEqual(h.canNote, true); const day = h.days[h.days.length - 1].date; assert.strictEqual(day, today);
    const add = (c, body) => c.post(base + '/day-notes', body);
    assert.strictEqual((await add(W.lani, { date: day, text: '  ' })).status, 400);
    assert.strictEqual((await add(W.lani, { date: (yr + 1) + '-01-05', text: 'Too early' })).status, 400, 'not a day that hasn’t happened');
    const mine = (await add(W.lani, { date: day, text: 'A long call ran into my lunch.', person: W.ids.jake })).json;
    assert.strictEqual(mine.notes.length, 1); assert.strictEqual(mine.notes[0].mine, true);
    assert.strictEqual((await hist(W.jake)).days.pop().notes.length, 0, 'an agent’s note goes on their own day, whatever they send');
    assert.strictEqual((await add(W.tay, { date: day, text: 'Approved: the outage call.', person: W.ids.lani })).json.notes.length, 2);
    for (const [who, c] of [['dina', W.dina], ['max', W.max], ['olive', W.olive], ['admin', W.admin]]) assert.strictEqual((await add(c, { date: day, text: 'x', person: W.ids.lani })).status, 403, who);
    assert.strictEqual((await add(W.tay, { date: day, text: 'x', person: W.ids.olive })).status, 403, 'only this team’s agents');
    // who reads them: the agent, the manager and the director
    const seen = (await hist(W.lani)).days.pop().notes; assert.deepStrictEqual(seen.map((n) => [n.by, n.mine]), [['Lani K', true], ['Tay Rivers', false]]);
    const dv = await hist(W.dina, W.ids.lani); assert.strictEqual(dv.days.pop().notes.length, 2); assert.strictEqual(dv.canNote, false);
    assert.strictEqual((await hist(W.tay)).people.find((p) => p.name === 'Lani K').notes, 2);
    for (const c of [W.max, W.olive, W.admin]) assert.strictEqual((await c.get(base + '/history')).status, 403);
    // each person removes only their own, and Undo puts it back
    const [ln, tn] = seen;
    assert.strictEqual((await W.lani.post(base + '/day-notes/' + tn.id + '/remove', {})).status, 403);
    assert.strictEqual((await W.tay.post(base + '/day-notes/' + ln.id + '/remove', {})).status, 403);
    assert.strictEqual((await W.lani.post(base + '/day-notes/' + ln.id + '/remove', {})).json.notes.length, 1);
    assert.strictEqual((await W.lani.post(base + '/day-notes/' + ln.id + '/remove', { undo: true })).json.notes.length, 2);
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json); assert.ok(!log.includes('day_note') && !log.includes('outage'), 'never in the admin’s log');
  });

  await t.test('Home cards can be kept at a fixed height', async () => {
    const r = await W.lani.put('/api/me/prefs', { home: { order: ['attention'], short: ['attention', 'Bad Key'], tall: ['status'] } });
    assert.deepStrictEqual(r.json.prefs.home, { order: ['attention'], hidden: [], half: [], full: [], added: [], short: ['attention'], tall: ['status'], fold: [], open: [], size: {}, mode: 'scroll', pages: [{ id: 'home' }], on: {} });
  });

  await t.test('managers set extra teams for their own agents; the home team stays with directors and admins', async () => {
    const cora = await mkUser('Cora Coach', 'cora', 'manager'), fern = await mkUser('Fern Field', 'fern', 'manager');
    const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: cora.id, departmentId: D })).json.id;
    const F = (await W.admin.post('/api/admin/teams', { name: 'Team F', ownerId: fern.id, departmentId: D })).json.id;
    const G = (await W.admin.post('/api/admin/teams', { name: 'Team G', departmentId: D })).json.id;
    const ext = (pid) => '/api/people/' + pid + '/extra-teams', lp = W.ids.laniPerson;
    assert.strictEqual((await cora.s.post(ext(lp), { teamId: C })).status, 403, 'another team’s manager can’t pull an agent onto their team');
    assert.strictEqual((await W.tay.post(ext(lp), { teamId: C })).status, 200, 'the home team’s manager adds');
    assert.strictEqual((await W.tay.post(ext(lp), { teamId: B })).status, 400, 'same department only');
    assert.strictEqual((await W.tay.post(ext(lp), { teamId: F })).status, 200);
    assert.match((await W.tay.post(ext(lp), { teamId: G })).json.error, /two extra teams/, 'still two at most');
    assert.strictEqual((await W.tay.post(ext(W.ids.olivePerson), { teamId: C })).status, 403, 'not their agent');
    // a manager the team is only shared with doesn't set them
    await W.tay.put('/api/teams/' + A + '/shares', { userId: cora.id, level: 'full' }).catch(() => null);
    assert.strictEqual((await cora.s.post(ext(W.ids.jakePerson), { teamId: C })).status, 403, 'not through a share');
    // an extra team's manager takes the agent off their own team, nothing else
    assert.strictEqual((await cora.s.get('/api/teams/' + C)).json.extraRemove, true);
    assert.strictEqual((await cora.s.del(ext(lp) + '/' + F)).status, 403, 'not someone else’s team');
    assert.strictEqual((await cora.s.del(ext(lp) + '/' + C)).status, 200);
    assert.deepStrictEqual((await W.tay.get('/api/people/' + lp)).json.person.extraTeams.map((x) => x.name), ['Team F']);
    assert.strictEqual((await W.tay.del(ext(lp) + '/' + F)).status, 200, 'the home team’s manager removes');
    // the home team itself: never a manager
    assert.strictEqual((await W.tay.post('/api/people/' + lp + '/move', { teamId: C })).status, 403, 'a manager can’t move an agent to another home team');
    assert.strictEqual((await W.dina.get('/api/people/' + lp)).json.person.team.id, A);
    assert.strictEqual((await W.admin.get('/api/people/' + lp)).status, 403, 'admins still never see the record');
  });

  await t.test('a manager without a team starts their own; the rest stays with the director and admins', async () => {
    // Nia was an agent on Team A (Support) and was promoted
    const nia = await mkUser('Nia New', 'nia', 'agent', A);
    assert.strictEqual((await W.admin.patch('/api/admin/users/' + nia.id, { role: 'manager' })).status, 200);
    assert.deepStrictEqual((await nia.s.get('/api/manager/new-team')).json, { can: true, department: 'Support' });
    for (const [who, c] of [['lani', W.lani], ['dina', W.dina], ['admin', W.admin]]) assert.strictEqual((await c.post('/api/manager/teams', { name: 'Team X' })).status, 403, who);
    assert.match((await W.tay.post('/api/manager/teams', { name: 'Team X' })).json.error, /already run a team/);
    assert.match((await nia.s.post('/api/manager/teams', { name: 'Team A' })).json.error, /already exists/);
    const r = (await nia.s.post('/api/manager/teams', { name: 'Team N' })).json; assert.ok(r.id); assert.strictEqual(r.department, 'Support');
    const tm = (await nia.s.get('/api/teams')).json.teams.find((x) => x.id === r.id); assert.strictEqual(tm.level, 'owner');
    assert.ok((await W.dina.get('/api/teams')).json.teams.some((x) => x.id === r.id), 'its director oversees it right away');
    assert.strictEqual((await nia.s.get('/api/manager/new-team')).json.can, false);
    assert.strictEqual((await nia.s.post('/api/manager/teams', { name: 'Team N2' })).status, 400, 'one team this way');
    // where the team sits and whether it exists aren't the manager's
    assert.strictEqual((await nia.s.patch('/api/teams/' + r.id, { departmentId: null })).status, 403);
    assert.strictEqual((await nia.s.del('/api/admin/teams/' + r.id)).status, 403);
    // a manager who came from nowhere gets a team without a department
    const zed = await mkUser('Zed Zero', 'zed', 'manager');
    assert.deepStrictEqual((await zed.s.get('/api/manager/new-team')).json, { can: true, department: null });
    assert.strictEqual((await zed.s.post('/api/manager/teams', { name: 'Team Z' })).json.department, null);
  });
});
