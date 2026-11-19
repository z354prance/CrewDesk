'use strict';
// Backup & restore from Account: a person's own calendar, notes and absences; a manager's whole team
// (roster, attendance, team notes, their 1x1s, pictures). Importing adds what's missing and never changes anything.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, day } = require('./helpers');
const GOAL_DUE = day(200);   // a goal's target date has to be ahead, whatever day the tests run as

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const upload = (c, p, text) => c.req('POST', p, text, { 'Content-Type': 'text/plain; charset=utf-8' });

test('backup & restore', async (t) => {
  const s1 = await startServer(), s2 = await startServer(); t.after(() => { s1.stop(); s2.stop(); });
  const A = await seed(s1.url), B = await seed(s2.url);

  // ---------- personal ----------
  await A.lani.post('/api/cal/events', { title: 'Night shift', date: '2026-10-05', start_time: '22:00', end_time: '06:30', repeat: 'weekly', weekdays: [1, 3], exceptions: ['2026-10-07'], alerts: [{ minutes: 15, sound: 'chime' }] }).then((r) => assert.strictEqual(r.status, 200, r.text));
  await A.lani.post('/api/cal/events', { title: '=SUM(A1) dentist', date: '2026-11-12' });
  await A.lani.post('/api/notes', { title: 'Goals', body: 'Answer rate 95%', date: '2026-10-20' });
  await A.lani.post('/api/people/' + A.ids.laniPerson + '/entries', { date: '2026-10-09', hours: 8, cat: 'absent', type: 'Sick', note: 'flu' });
  let mine;

  await t.test('my export has my events, notes and absences, and nobody else’s', async () => {
    const r = await A.lani.get('/api/me/export');
    assert.strictEqual(r.status, 200); assert.match(r.headers.get('content-disposition'), /attachment; filename="crewdesk-my-data-/);
    mine = r.json;
    assert.deepStrictEqual([mine.events.length, mine.notes.length, mine.absences.length], [2, 1, 1]);
    assert.ok(!JSON.stringify((await A.jake.get('/api/me/export')).json).includes('Night shift'));
  });

  await t.test('calendar file and spreadsheet downloads', async () => {
    const ics = await A.lani.get('/api/cal/export?format=ics');
    assert.match(ics.text, /BEGIN:VCALENDAR[\s\S]*SUMMARY:Night shift[\s\S]*RRULE:FREQ=WEEKLY;BYDAY=MO,WE[\s\S]*END:VCALENDAR/);
    assert.strictEqual((ics.text.match(/BEGIN:VTIMEZONE/g) || []).length, 1, 'one time zone block for the whole file');
    const csv = await A.lani.get('/api/cal/export?format=csv');
    assert.match(csv.text, /^﻿?Title,Category,Start date/);
    assert.ok(csv.text.includes("'=SUM(A1) dentist"), 'spreadsheet formulas are neutralized');
    assert.ok(csv.text.includes('Night shift,Planner,2026-10-05,22:00,2026-10-06,06:30,No,Weekly on Mon, Wed') || csv.text.includes('"Weekly on Mon, Wed"'));
  });

  await t.test('importing my file on another CrewDesk: preview, add, and a second run adds nothing', async () => {
    const text = JSON.stringify(mine);
    const dry = (await upload(B.lani, '/api/me/import?dry=1', text)).json;
    assert.deepStrictEqual([dry.events.add, dry.notes.add, dry.absences.add, dry.absences.allowed], [2, 1, 1, true]);
    assert.strictEqual((await B.lani.get('/api/me/export')).json.events.length, 0, 'a preview changes nothing');
    const r = (await upload(B.lani, '/api/me/import?dry=0', text)).json;
    assert.deepStrictEqual([r.events.add, r.notes.add, r.absences.add], [2, 1, 1]);
    const ev = (await B.lani.get('/api/cal?from=2026-10-05&to=2026-10-11')).json.events.filter((e) => e.title === 'Night shift').map((e) => e.occurs);
    assert.deepStrictEqual(ev, ['2026-10-05'], 'the skipped day stays skipped (Mon 5th only; Wed 7th was skipped)');
    const again = (await upload(B.lani, '/api/me/import?dry=0', text)).json;
    assert.deepStrictEqual([again.events.add, again.events.skip, again.notes.skip, again.absences.skip], [0, 2, 1, 1]);
  });

  await t.test('a calendar file from another app imports into a chosen category', async () => {
    const ics = (await A.lani.get('/api/cal/export?format=ics')).text;
    const cats = (await B.jake.get('/api/cal/categories')).json.categories;
    const r = (await upload(B.jake, '/api/me/import?dry=0&cat=' + cats[0].id, ics)).json;
    assert.strictEqual(r.kind, 'ics'); assert.strictEqual(r.events.add, 2);
  });

  await t.test('managers have no attendance to import; junk files are refused', async () => {
    const r = (await upload(B.tay, '/api/me/import?dry=1', JSON.stringify(mine))).json;
    assert.strictEqual(r.absences.allowed, false); assert.strictEqual(r.absences.add, 0);
    assert.strictEqual((await upload(B.tay, '/api/me/import?dry=1', 'hello')).status, 400);
    assert.strictEqual((await upload(B.tay, '/api/me/import?dry=1', '{"crewdesk":"team-export"}')).status, 400);
  });

  // ---------- team ----------
  const TA = A.teams.A;
  const pic = (await A.tay.post('/api/teams/' + TA + '/images', { data: 'data:image/png;base64,' + PNG })).json.url;
  await A.tay.put('/api/teams/' + TA + '/notes/day', { date: '2026-10-28', html: '<p>Huddle <img src="' + pic + '"></p>', force: true });
  const th = (await A.tay.post('/api/oneones', { agentId: A.ids.lani })).json.id;
  const opic = (await A.tay.post('/api/oneones/' + th + '/images', { data: 'data:image/png;base64,' + PNG })).json.url;
  await A.tay.put('/api/oneones/' + th + '/day', { date: '2026-10-22', html: '<p>Private goal talk <img src="' + opic + '"></p>', force: true });
  await A.tay.put('/api/oneones/' + th + '/care', { date: '2026-10-22', kind: 'email', done: true, letters: { c: { level: 3, picked: [0], comment: 'Warm reply' }, a: { level: 2 }, r: { level: 2 }, e: { level: 3 } } });   // a CARE review rides with the 1x1
  await A.tay.post('/api/teams/' + TA + '/people', { name: 'Nora NoLogin' });
  await A.tay.post('/api/people/' + A.ids.jakePerson + '/entries', { date: '2026-10-14', hours: 4, cat: 'planned', type: 'Vacation' });
  await A.admin.post('/api/people/' + A.ids.olivePerson + '/move', { teamId: TA });   // on team A here, on team B on the other server
  { const th = (await A.tay.get('/api/oneones')).json.threads[0].id, g = (await A.tay.post('/api/oneones/' + th + '/goals', { title: 'Own the refunds queue', due: GOAL_DUE })).json.goals[0].id;   // a goal rides with the 1x1
    await A.tay.post('/api/oneones/' + th + '/goals/' + g + '/notes', { text: 'Started on it' }); }
  let teamFile;

  await t.test('only someone who manages the team can download it; never admins', async () => {
    for (const who of ['admin', 'max', 'lani']) assert.strictEqual((await A[who].get('/api/teams/' + TA + '/backup')).status, 403, who);
    const r = await A.tay.get('/api/teams/' + TA + '/backup');
    assert.strictEqual(r.status, 200); teamFile = r.json;
    assert.deepStrictEqual(teamFile.people.map((p) => p.name).sort(), ['Jake P', 'Lani K', 'Nora NoLogin', 'Olive O']);
    assert.strictEqual(teamFile.notes.length, 1); assert.match(teamFile.notes[0].html, /crewdesk-picture:p\d+/);
    assert.strictEqual(teamFile.oneones.length, 1); assert.strictEqual(Object.keys(teamFile.pictures).length, 2);
    const d = (await A.dina.get('/api/teams/' + TA + '/backup')).json;   // the director can back up the team, without anyone's 1x1s
    assert.deepStrictEqual(d.oneones, [], 'the director can back up the team, without the agents’ 1x1s');
  });

  await t.test('restoring on another CrewDesk matches people and brings everything back', async () => {
    const TB = B.teams.A, text = JSON.stringify(teamFile);
    assert.strictEqual((await upload(B.admin, '/api/teams/' + TB + '/backup?dry=1', text)).status, 403);
    assert.strictEqual((await upload(B.max, '/api/teams/' + TB + '/backup?dry=1', text)).status, 403);
    const dry = (await upload(B.tay, '/api/teams/' + TB + '/backup?dry=1', text)).json;
    assert.deepStrictEqual(dry.people, { matched: 2, unassigned: 0, created: 1, elsewhere: 1 });
    assert.deepStrictEqual(dry.elsewhere, ['Olive O']);
    assert.deepStrictEqual([dry.attendance.add, dry.attendance.skip, dry.notes.add, dry.oneones.add], [1, 1, 1, 1], 'Jake’s day is new; Lani’s sick day is already here');
    const r = (await upload(B.tay, '/api/teams/' + TB + '/backup?dry=0', text)).json;
    assert.deepStrictEqual([r.attendance.add, r.notes.add, r.oneones.add], [1, 1, 1]);

    const roster = (await B.tay.get('/api/teams/' + TB)).json.people.map((p) => p.name);
    assert.ok(roster.includes('Nora NoLogin') && !roster.includes('Olive O'));
    const note = (await B.lani.get('/api/teams/' + TB + '/notes')).json.notes.find((n) => n.date === '2026-10-28');
    const src = note.html.match(/src="([^"]+)"/)[1];
    assert.match(src, new RegExp('^/api/teams/' + TB + '/images/\\d+$'));
    assert.strictEqual((await B.lani.get(src)).status, 200, 'the picture came across');
    const mine = (await B.lani.get('/api/oneones')).json.threads;
    assert.strictEqual(mine.length, 1);
    const e = (await B.lani.get('/api/oneones/' + mine[0].id)).json.entries[0];
    assert.match(e.html, /Private goal talk/);
    assert.deepStrictEqual([e.care.kind, e.care.final, e.care.letters[0].comment, e.care.letters[0].levelName], ['email', 2.5, 'Warm reply', 'Definitely'], 'the CARE review came with the 1x1');
    assert.strictEqual((await B.lani.get(e.html.match(/src="([^"]+)"/)[1])).status, 200);
    const goals = async () => (await B.lani.get('/api/oneones/' + mine[0].id)).json.goals.map((g) => [g.title, g.due, g.state, g.notes.map((n) => n.text).join()]);
    assert.deepStrictEqual(await goals(), [['Own the refunds queue', GOAL_DUE, 'open', 'Started on it']], 'the goal and its progress note came with the 1x1');

    const again = (await upload(B.tay, '/api/teams/' + TB + '/backup?dry=0', text)).json;
    assert.deepStrictEqual([again.attendance.add, again.notes.add, again.oneones.add, again.people.created], [0, 0, 0, 0], 'nothing twice');
    assert.strictEqual((await goals()).length, 1, 'the goal isn’t added twice');
  });

  await t.test('importing never overwrites a day that already has notes', async () => {
    const TB = B.teams.A, f = JSON.parse(JSON.stringify(teamFile)); f.notes[0].html = '<p>Different</p>';
    const r = (await upload(B.tay, '/api/teams/' + TB + '/backup?dry=0&parts=notes', JSON.stringify(f))).json;
    assert.deepStrictEqual([r.notes.add, r.notes.skip], [0, 1]);
    assert.match((await B.tay.get('/api/teams/' + TB + '/notes')).json.notes.find((n) => n.date === '2026-10-28').html, /Huddle/);
  });

  await t.test('the activity log gets counts, never 1x1 or note contents, and admins don’t see team backups', async () => {
    const all = JSON.stringify((await B.tay.get('/api/teams/' + B.teams.A + '/history').catch(() => ({ json: {} }))).json || {}) + JSON.stringify((await B.admin.get('/api/admin/audit')).json);
    assert.ok(!all.includes('Private goal'));
    assert.ok(!(await B.admin.get('/api/admin/audit')).json.history.some((h) => h.action.startsWith('team.data_')));
  });

  await t.test('a director’s team backup carries their 1x1s with the team’s manager, and restores them', async () => {
    const dth = (await A.dina.post('/api/oneones', { agentId: A.ids.tay })).json.id;
    const dpic = (await A.dina.post('/api/oneones/' + dth + '/images', { data: 'data:image/png;base64,' + PNG })).json.url;
    await A.dina.put('/api/oneones/' + dth + '/day', { date: '2026-10-21', html: '<p>Coaching Tay <img src="' + dpic + '"></p>', force: true });
    const f = (await A.dina.get('/api/teams/' + TA + '/backup')).json;
    assert.deepStrictEqual(f.manager, { name: 'Tay Rivers', username: 'tay' });
    assert.strictEqual(f.oneones.length, 1); assert.strictEqual(f.oneones[0].person, 'manager');
    assert.ok(!JSON.stringify(f).includes('Private goal talk'), 'agents’ 1x1s stay with their manager');
    const text = JSON.stringify(f);
    const asTay = (await upload(B.tay, '/api/teams/' + B.teams.A + '/backup?dry=1', text)).json;
    assert.deepStrictEqual([asTay.oneones.add, asTay.oneones.skip], [0, 1], 'the manager can’t restore the director’s 1x1s');
    const dry = (await upload(B.dina, '/api/teams/' + B.teams.A + '/backup?dry=1&parts=oneones', text)).json;
    assert.deepStrictEqual(dry.oneones.manager, { from: 'Tay Rivers', matched: true, here: 'Tay Rivers' });
    const r = (await upload(B.dina, '/api/teams/' + B.teams.A + '/backup?dry=0&parts=oneones', text)).json;
    assert.strictEqual(r.oneones.add, 1);
    const th = (await B.tay.get('/api/oneones')).json.threads.find((x) => x.with.role === 'director');
    assert.ok(th, 'Tay sees the 1x1 with their director');
    const e = (await B.tay.get('/api/oneones/' + th.id)).json.entries[0];
    assert.match(e.html, /Coaching Tay/);
    assert.strictEqual((await B.tay.get(e.html.match(/src="([^"]+)"/)[1])).status, 200);
    assert.strictEqual((await B.dina.get('/api/teams/' + B.teams.B + '/backup')).status, 403, 'not a team in her department');
    assert.strictEqual((await upload(B.dina, '/api/teams/' + B.teams.A + '/backup?dry=0&parts=oneones', text)).json.oneones.add, 0, 'nothing twice');
  });

  await t.test('a fake picture in a file is dropped', async () => {
    const f = JSON.parse(JSON.stringify(teamFile)), k = Object.keys(f.pictures)[0];
    f.pictures[k] = { mime: 'image/png', data: Buffer.from('<svg onload=alert(1)>').toString('base64') };
    f.notes[0].date = '2026-10-30';
    await upload(B.tay, '/api/teams/' + B.teams.A + '/backup?dry=0&parts=notes', JSON.stringify(f));
    const n = (await B.tay.get('/api/teams/' + B.teams.A + '/notes')).json.notes.find((x) => x.date === '2026-10-30');
    assert.ok(n && !/<img/.test(n.html), n && n.html);
  });
});
