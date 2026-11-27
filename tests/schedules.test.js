'use strict';
// Schedules: the manager plans and publishes; agents see only their own published week; it feeds Team status, Website
// builds' working hours, the agent's Calendar, and scheduled vs actual time.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const monday = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; })();
const dayN = (n) => { const d = new Date(monday); d.setDate(d.getDate() + n); return dayOf(d); };
const today = dayOf(new Date());

test('schedules', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule', wk = dayN(0);
  let types;

  await t.test('a team module; turning it on brings Team status with it', async () => {
    assert.strictEqual((await W.tay.get(base)).status, 403);
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { schedules: true })).status, 200);
    const mods = (await W.tay.get('/api/teams/' + A + '/modules')).json.modules;
    assert.ok(mods.find((m) => m.id === 'status').on && mods.find((m) => m.id === 'status').locked, 'Team status stays on while Schedules is');
    await W.tay.post('/api/teams/' + A + '/status/types', { name: 'Builds', color: '#2F5BEA' });
    types = (await W.tay.get(base + '?week=' + wk)).json.types;
    assert.deepStrictEqual(types.map((x) => x.name), ['Available', 'Away', 'Break', 'Lunch', 'Builds'], 'activities are the team’s statuses, without Offline');
  });
  const T = (n) => types.find((x) => x.name === n).id;

  await t.test('the manager plans a draft; agents see nothing until it’s published', async () => {
    const day = { userId: W.ids.lani, day: today, start: 0, end: 1440, blocks: [{ type: T('Builds'), start: 0, end: 720 }, { type: T('Lunch'), start: 720, end: 780 }, { type: T('Builds'), start: 780, end: 1440 }] };
    assert.strictEqual((await W.lani.put(base + '/day', day)).status, 403);
    assert.match((await W.tay.put(base + '/day', { ...day, blocks: [{ type: T('Builds'), start: 0, end: 800 }, { type: T('Lunch'), start: 700, end: 760 }] })).json.error, /overlap/);
    assert.match((await W.tay.put(base + '/day', { ...day, start: 480, end: 1020 })).json.error, /fit inside/);
    assert.strictEqual((await W.tay.put(base + '/day', day)).status, 200, 'all day, so the test works at any hour');
    assert.strictEqual((await W.tay.put(base + '/day', { userId: W.ids.jake, day: today, off: true })).status, 200);
    assert.match((await W.tay.put(base + '/day', { userId: W.ids.olive, day: today, off: true })).json.error, /agent on this team/);
    const m = (await W.tay.get(base + '?week=' + wk)).json; assert.strictEqual(m.published, false); assert.strictEqual(m.dirty, true);
    assert.strictEqual(m.draft[W.ids.lani][today].blocks.length, 3);
    const l = (await W.lani.get(base + '?week=' + wk)).json; assert.strictEqual(l.published, false); assert.deepStrictEqual(l.mine, {});
    assert.ok(!('draft' in l) && !('agents' in l), 'agents never get the team’s plan');
    assert.strictEqual((await W.dina.get(base + '?week=' + wk)).status, 200, 'the director reads');
    assert.strictEqual((await W.dina.put(base + '/day', day)).status, 403);
    for (const c of [W.olive, W.max, W.admin]) assert.strictEqual((await c.get(base + '?week=' + wk)).status, 403);
  });

  await t.test('publish: agents see only their own; a note on Home; their Calendar gets the shift', async () => {
    assert.strictEqual((await W.tay.post(base + '/publish', { week: wk })).status, 200);
    const l = (await W.lani.get(base + '?week=' + wk)).json; assert.strictEqual(l.published, true);
    assert.deepStrictEqual(Object.keys(l.mine), [today]);
    const j = (await W.jake.get(base + '?week=' + wk)).json; assert.strictEqual(j.mine[today].off, true); assert.ok(!j.mine[W.ids.lani]);
    const n = (await W.lani.get('/api/schedules/notices')).json.notices; assert.strictEqual(n.length, 1); assert.strictEqual(n[0].kind, 'new');
    const cal = (await W.lani.get('/api/cal?from=' + today + '&to=' + today)).json; const ev = cal.events.find((e) => e.title === 'Work shift');
    assert.ok(ev, 'in their calendar'); assert.ok(cal.categories.some((c) => c.name === 'Work schedule'));
    assert.match(ev.details, /Lunch/);
    // the week view marks lunch and breaks inside the shift: minutes from its start, never the work blocks
    assert.match(ev.source, /^schedule:/);
    assert.deepStrictEqual(JSON.parse(ev.shift_blocks), [{ at: 720, len: 60, kind: 'lunch', name: 'Lunch' }]);
    assert.ok(!(await W.jake.get('/api/cal?from=' + today + '&to=' + today)).json.events.some((e) => e.title === 'Work shift'), 'nobody else’s Calendar gets it');
    assert.strictEqual((await W.tay.get(base + '?week=' + wk)).json.dirty, false);
  });

  await t.test('a change after publishing is marked, and says which day', async () => {
    await W.tay.put(base + '/day', { userId: W.ids.lani, day: today, start: 0, end: 1440, blocks: [{ type: T('Builds'), start: 0, end: 1440 }] });
    assert.strictEqual((await W.tay.get(base + '?week=' + wk)).json.dirty, true);
    assert.strictEqual(Object.keys((await W.lani.get(base + '?week=' + wk)).json.mine[today].blocks).length, 3, 'agents still see what was published');
    await W.tay.post(base + '/publish', { week: wk });
    const n = (await W.lani.get('/api/schedules/notices')).json.notices; assert.strictEqual(n[0].kind, 'changed'); assert.deepStrictEqual(n[0].days, [today]);
    assert.deepStrictEqual((await W.lani.get(base + '?week=' + wk)).json.changed, [today]);
    assert.strictEqual((await W.jake.get('/api/schedules/notices')).json.notices.length, 1, 'Jake’s day didn’t change: only his first note');
    await W.lani.post('/api/schedules/notices/seen', { ids: n.map((x) => x.id) }); assert.strictEqual((await W.lani.get('/api/schedules/notices')).json.notices.length, 0);
    const cal = (await W.lani.get('/api/cal?from=' + today + '&to=' + today)).json; assert.strictEqual(cal.events.filter((e) => e.title === 'Work shift').length, 1, 'replaced, not doubled');
  });

  await t.test('Team status shows what they’re scheduled for, to the manager and to themselves', async () => {
    const sb = '/api/teams/' + A + '/status';
    assert.strictEqual((await W.tay.get(sb)).json.people.find((p) => p.name === 'Lani K').scheduled.name, 'Builds');
    assert.strictEqual((await W.lani.get(sb)).json.people.find((p) => p.name === 'Lani K').scheduled.name, 'Builds');
    assert.strictEqual((await W.lani.get(sb)).json.people.find((p) => p.name === 'Jake P').scheduled, null, 'not someone else’s');
    assert.strictEqual((await W.tay.get(sb)).json.people.find((p) => p.name === 'Jake P').scheduled.off, true);
  });

  await t.test('scheduled vs actual', async () => {
    const m = (await W.lani.get('/api/status/me')).json; await W.lani.put('/api/status/me', { typeId: m.types.find((x) => x.name === 'Builds').id });
    await new Promise((r) => setTimeout(r, 300));
    assert.strictEqual((await W.lani.get(base + '/adherence')).status, 403);
    const a = (await W.tay.get(base + '/adherence?range=day&day=' + today)).json, lani = a.people.find((p) => p.name === 'Lani K');
    assert.ok(lani.planned > 0); assert.ok(lani.onPlan > 0, 'time on Builds while scheduled for Builds counts');
    assert.ok(lani.by.find((x) => x.id === T('Builds')).scheduled > 0);
  });

  await t.test('late starts: the manager sees who was due and is still Offline', async () => {
    // the tests' clock says 10am: Jake is due at 8am and hasn't picked a status
    await W.tay.put(base + '/day', { userId: W.ids.jake, day: today, start: 480, end: 1020, blocks: [] });
    await W.tay.post(base + '/publish', { week: wk });
    const l = (await W.tay.get('/api/schedules/late')).json.late;
    assert.deepStrictEqual(l.map((x) => x.name), ['Jake P'], 'Lani is on Builds, so only Jake');
    assert.strictEqual(new Date(l[0].startAt).getHours(), 8);
    assert.deepStrictEqual((await W.dina.get('/api/schedules/late')).json.late.map((x) => x.name), ['Jake P'], 'the director too');
    assert.deepStrictEqual((await W.jake.get('/api/schedules/late')).json.late, [], 'never agents');
    const m = (await W.jake.get('/api/status/me')).json; await W.jake.put('/api/status/me', { typeId: m.types.find((x) => x.name === 'Available').id });
    assert.deepStrictEqual((await W.tay.get('/api/schedules/late')).json.late, [], 'gone once he picks a status');
    await W.tay.put(base + '/day', { userId: W.ids.jake, day: today, off: true }); await W.tay.post(base + '/publish', { week: wk });
    await W.jake.put('/api/status/me', { typeId: m.types.find((x) => x.name === 'Offline').id });
  });

  await t.test('Website builds counts working time on published shifts', async () => {
    await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true });
    const bb = '/api/teams/' + A + '/builds';
    await W.tay.put(bb + '/hours', { userId: 0, days: Array(7).fill(null) });   // the builds settings say nobody works...
    const id = (await W.jake.post(bb, { site: 'sched-site.com', typeId: (await W.jake.get(bb)).json.types[0].id })).json.id;
    await new Promise((r) => setTimeout(r, 1200));
    assert.strictEqual((await W.jake.get(bb + '/' + id)).json.workMs, 0, '...and Jake’s published day is a day off');
    const lid = (await W.lani.post(bb, { site: 'sched-two.com', typeId: (await W.lani.get(bb)).json.types[0].id })).json.id;
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok((await W.lani.get(bb + '/' + lid)).json.workMs > 500, 'Lani’s published shift covers right now');
  });

  await t.test('fill a week from last week or the default week', async () => {
    const next = dayN(7);
    await W.tay.post(base + '/default', { userId: W.ids.lani, week: wk });
    const r = (await W.tay.post(base + '/fill', { week: next, from: 'default' })).json; assert.ok(r.filled >= 1);
    const n = (await W.tay.get(base + '?week=' + next)).json; assert.ok(n.draft[W.ids.lani][dayN(7 + (new Date().getDay() + 6) % 7)], 'same weekday next week');
    assert.ok((await W.tay.post(base + '/fill', { week: dayN(14), from: 'lastweek' })).json.filled >= 1, 'from the week before');
    assert.strictEqual((await W.tay.post(base + '/fill', { week: dayN(14), from: 'lastweek' })).json.filled, 0, 'days that already have something are kept');
  });

  await t.test('time zones: the team plans in one; agents and the board see their own', async () => {
    assert.strictEqual((await W.lani.put(base + '/tz', { tz: 'America/Los_Angeles' })).status, 403, 'only the manager');
    assert.strictEqual((await W.tay.put(base + '/tz', { tz: 'Mars/Base' })).status, 400);
    assert.strictEqual((await W.tay.put(base + '/tz', { tz: 'America/Los_Angeles' })).status, 200);
    const nx = dayN(21);
    await W.tay.put(base + '/day', { userId: W.ids.lani, day: nx, start: 480, end: 1020, blocks: [{ type: T('Builds'), start: 480, end: 1020 }] });   // 8am–5pm Pacific
    assert.strictEqual((await W.lani.put('/api/me/prefs', { tz: 'America/New_York' })).status, 200);
    await W.tay.post(base + '/publish', { week: nx });
    const l = (await W.lani.get(base + '?week=' + nx)).json; assert.strictEqual(l.tz, 'America/Los_Angeles'); assert.strictEqual(l.myTz, 'America/New_York');
    assert.deepStrictEqual(l.mine[nx].start, 480, 'stored as planned, in the team’s zone');
    const m = (await W.tay.get(base + '?week=' + nx)).json; assert.strictEqual(m.agents.find((g) => g.id === W.ids.lani).tz, 'America/New_York');
    // the server runs in Chicago here: an 8am Pacific shift is 10am–7pm in CrewDesk's own calendar time
    const ev = (await W.lani.get('/api/cal?from=' + nx + '&to=' + nx)).json.events.find((e) => e.title === 'Work shift');
    assert.strictEqual(ev.start_time, '11:00', 'in her Calendar at 11am, her own time'); assert.match(ev.details, /11am–8pm Builds/, 'block times in her own zone (Eastern)');
    assert.strictEqual((await W.lani.put('/api/me/prefs', { devTz: 'Asia/Manila' })).json.prefs.devTz, 'Asia/Manila');
    assert.strictEqual((await W.lani.put('/api/me/prefs', { tz: 'Nope/Zone' })).status, 400);
  });

  await t.test('shift templates, several days at once, and copying a week', async () => {
    const wk2 = dayN(28), d = (n) => dayN(28 + n);
    assert.strictEqual((await W.lani.post(base + '/templates', { name: 'Early', start: 360, end: 870, blocks: [] })).status, 403);
    assert.match((await W.tay.post(base + '/templates', { name: '', start: 360, end: 870 })).json.error, /name/);
    let TP = (await W.tay.post(base + '/templates', { name: 'Early', start: 360, end: 870, blocks: [{ type: T('Builds'), start: 360, end: 600 }, { type: T('Lunch'), start: 600, end: 630 }] })).json.templates;
    assert.strictEqual(TP.length, 1); assert.strictEqual(TP[0].blocks.length, 2);
    TP = (await W.tay.post(base + '/templates', { name: 'early', start: 420, end: 900, blocks: [] })).json.templates; assert.strictEqual(TP.length, 1, 'same name: replaced'); assert.strictEqual(TP[0].start, 420);
    const cells = [0, 1, 2].map((n) => ({ userId: W.ids.lani, day: d(n) })).concat([{ userId: W.ids.olive, day: d(0) }]);
    assert.strictEqual((await W.tay.post(base + '/apply', { template: TP[0].id, cells })).json.changed, 3, 'only agents on the team');
    let m = (await W.tay.get(base + '?week=' + wk2)).json; assert.strictEqual(m.draft[W.ids.lani][d(2)].start, 420);
    assert.strictEqual((await W.tay.post(base + '/apply', { off: true, cells: [{ userId: W.ids.lani, day: d(2) }] })).json.changed, 1);
    assert.strictEqual((await W.tay.post(base + '/copyweek', { from: W.ids.lani, to: [W.ids.jake], week: wk2 })).json.copied, 1);
    m = (await W.tay.get(base + '?week=' + wk2)).json; assert.strictEqual(m.draft[W.ids.jake][d(0)].start, 420); assert.strictEqual(m.draft[W.ids.jake][d(2)].off, true);
    assert.strictEqual((await W.tay.post(base + '/apply', { clear: true, cells: [{ userId: W.ids.jake, day: d(0) }] })).json.changed, 1);
    assert.ok(!(await W.tay.get(base + '?week=' + wk2)).json.draft[W.ids.jake][d(0)]);
    assert.deepStrictEqual((await W.tay.del(base + '/templates/' + TP[0].id)).json.templates, []);
  });

  await t.test('the admin’s log never shows schedules', async () => {
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json.history).includes('schedule.'));
  });
});
