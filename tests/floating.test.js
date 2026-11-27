'use strict';
// Floating breaks and lunch (Schedules, team-wide): agents take their breaks and lunch when they need to, within an
// allowance for each shift and a lunch window. Also the lunch default going from 60 to 30 minutes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const monday = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; })();
const wk = dayOf(monday);
// the tests' clock is 10am Chicago, the test server's zone; "today" is that day there
const today = (() => { const p = {}; for (const x of new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())) p[x.type] = x.value; return p.year + '-' + p.month + '-' + p.day; })();
const at = (h, m) => Date.now() + ((h - 10) * 60 + (m || 0)) * 60e3;   // a clock time today, Chicago

test('floating breaks and lunch', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule', sb = '/api/teams/' + A + '/status';
  await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
  await W.tay.get(sb + '/settings');   // Team status sets up its built-in statuses
  const types = (await W.tay.get(base + '?week=' + wk)).json.types, T = (n) => types.find((x) => x.name === n).id;

  await t.test('lunch starts at 30 minutes now', async () => {
    assert.deepStrictEqual((await W.tay.get(sb + '/settings')).json.limits, { break: 15, lunch: 30 });
    assert.deepStrictEqual((await W.tay.get(base + '?week=' + wk)).json.breakLengths, { break: 15, lunch: 30 });
  });

  await t.test('only the team’s manager turns it on', async () => {
    const f = (await W.tay.get(base + '?week=' + wk)).json.floating;
    assert.deepStrictEqual(f, { on: false, breaks: 2, lunchAfter: 120, lunchBefore: 120 }, 'off, with 2 breaks and a window 2 hours from each end');
    for (const c of [W.lani, W.dina, W.max, W.admin]) assert.strictEqual((await c.put(base + '/floating', { on: true })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/floating', { on: true, breaks: 5 })).status, 400);
    assert.strictEqual((await W.tay.put(base + '/floating', { on: true, lunchAfter: 50 })).status, 400, '15-minute steps');
    assert.strictEqual((await W.tay.put(base + '/floating', { on: true, lunchAfter: 300 })).status, 400);
    const r = await W.tay.put(base + '/floating', { on: true });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.floating.on, true);
    assert.strictEqual((await W.lani.get(base + '?week=' + wk)).json.floating.on, true, 'agents are told it’s on');
    assert.strictEqual((await W.dina.get(base + '?week=' + wk)).json.floating.on, true, 'the director reads it');
  });

  await t.test('Spread breaks is off while it’s on', async () => {
    await W.tay.put(base + '/day', { userId: W.ids.lani, day: today, start: 420, end: 960, blocks: [{ type: T('Available'), start: 420, end: 960 }] });
    const r = await W.tay.post(base + '/spread', { week: wk, days: [today], lunch: 30, brk: 15, breaks: 2 });
    assert.strictEqual(r.status, 400); assert.match(r.json.error, /Floating/);
  });

  await t.test('the allowance: lunch only on 6 hours or more, one break under 6, none under 3', async () => {
    // Lani 7am–4pm (9 hours) with a planned Lunch block that floating ignores; Jake 8am–12pm (4 hours)
    await W.tay.put(base + '/day', { userId: W.ids.lani, day: today, start: 420, end: 960, blocks: [{ type: T('Available'), start: 420, end: 600 }, { type: T('Lunch'), start: 600, end: 630 }, { type: T('Available'), start: 630, end: 960 }] });
    await W.tay.put(base + '/day', { userId: W.ids.jake, day: today, start: 480, end: 720, blocks: [{ type: T('Available'), start: 480, end: 720 }] });
    await W.tay.post(base + '/publish', { week: wk });
    const l = (await W.lani.get('/api/status/me')).json.breaks;
    assert.strictEqual(l.breaks, 2); assert.strictEqual(l.lunch, true); assert.strictEqual(l.used, 0);
    assert.strictEqual(l.left, '2 breaks and lunch left'); assert.strictEqual(l.window, '9am–2pm', 'not in the first or last 2 hours');
    const j = (await W.jake.get('/api/status/me')).json.breaks;
    assert.strictEqual(j.breaks, 1); assert.strictEqual(j.lunch, false); assert.strictEqual(j.left, '1 break left'); assert.strictEqual(j.window, null);
  });

  await t.test('planned Break and Lunch blocks aren’t used while it’s on', async () => {
    // it's 10am: Lani's plan says Lunch until 10:30, but with floating on she's just on shift
    const p = (await W.tay.get(sb)).json.people.find((x) => x.name === 'Lani K');
    assert.ok(!p.scheduled.name, 'not "Lunch"'); assert.match(p.scheduled.label, /On shift until 4pm/);
    const ev = (await W.lani.get('/api/cal?from=' + today + '&to=' + today)).json.events.find((e) => e.title === 'Work shift');
    assert.ok(!/Lunch$/m.test(ev.details.split('\n').filter((x) => /–/.test(x) && !/when you need/.test(x)).join('\n')), 'no planned lunch in her Calendar');
    assert.match(ev.details, /2 breaks and lunch \(between 9am and 2pm\), when you need them/);
    assert.deepStrictEqual(JSON.parse(ev.shift_blocks), [], 'the week view marks no planned lunch either');
    const sh = (await W.lani.get('/api/people/' + W.ids.laniPerson + '/shifts?from=' + today)).json.days;
    assert.strictEqual(sh[today], 8.5, '9 hours less a 30-minute lunch');
  });

  await t.test('what’s been taken: the board shows the lead and the agent, never other agents', async () => {
    // Lani had lunch 8–8:30 (before her window) and a break 8:45–9
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
    const id = (n) => db.prepare('SELECT id FROM st_types WHERE team_id=? AND name=?').get(A, n).id;
    db.prepare('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)').run(W.ids.lani, A, id('Lunch'), at(8), at(8, 30));
    db.prepare('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)').run(W.ids.lani, A, id('Break'), at(8, 45), at(9));
    db.close();
    const b = (await W.tay.get(sb)).json.people.find((x) => x.name === 'Lani K').breaks;
    assert.strictEqual(b.used, 1); assert.strictEqual(b.lunchTaken, true); assert.strictEqual(b.outside, true);
    assert.strictEqual(b.label, '1 of 2 breaks, lunch taken outside 9am–2pm');
    assert.strictEqual((await W.dina.get(sb)).json.people.find((x) => x.name === 'Lani K').breaks.used, 1, 'the director sees it');
    assert.strictEqual((await W.lani.get(sb)).json.people.find((x) => x.name === 'Lani K').breaks.left, '1 break left', 'she sees her own');
    assert.strictEqual((await W.lani.get(sb)).json.people.find((x) => x.name === 'Jake P').breaks, null, 'but not Jake’s');
    assert.strictEqual((await W.lani.get(base + '?week=' + wk)).json.breaks.left, '1 break left', 'on her schedule too');
  });

  await t.test('scheduled vs actual: breaks and lunch within the allowance count as on plan', async () => {
    // 7am–10am planned on Available (the Lunch block is ignored): 3 hours; 15 minutes of break and 30 of lunch count
    const p = (await W.tay.get(base + '/adherence?range=day&day=' + today)).json.people.find((x) => x.name === 'Lani K');
    assert.strictEqual(Math.round(p.planned / 60e3), 180); assert.strictEqual(p.onPlan, 45 * 60e3); assert.strictEqual(p.pct, 25);
    assert.ok(!p.by.find((x) => x.id === T('Lunch')).scheduled, 'Lunch isn’t scheduled time');
    await W.tay.put(base + '/floating', { on: false });
    const q = (await W.tay.get(base + '/adherence?range=day&day=' + today)).json.people.find((x) => x.name === 'Lani K');
    assert.strictEqual(q.onPlan, 0, 'turned off: the planned blocks count again'); assert.strictEqual(Math.round(q.planned / 60e3), 180);
    assert.strictEqual((await W.lani.get('/api/status/me')).json.breaks, null, 'and nothing to show the agent');
    assert.strictEqual((await W.tay.get(sb)).json.people.find((x) => x.name === 'Lani K').scheduled.name, 'Lunch', 'her planned 10am lunch is back');
  });

  await t.test('the lunch window can be changed; one too small for lunch means the whole shift', async () => {
    await W.tay.put(base + '/floating', { on: true, lunchAfter: 60, lunchBefore: 180 });
    assert.strictEqual((await W.lani.get('/api/status/me')).json.breaks.window, '8am–1pm');
    await W.tay.put(base + '/floating', { lunchAfter: 240, lunchBefore: 240 });
    assert.strictEqual((await W.lani.get('/api/status/me')).json.breaks.window, '11am–12pm');
    await W.tay.put(sb + '/options', { lunchLimit: 90 });   // an hour's window can't fit a 90-minute lunch
    assert.strictEqual((await W.lani.get('/api/status/me')).json.breaks.window, '7am–4pm');
    await W.tay.put(sb + '/options', { lunchLimit: 30 });
    await W.tay.put(base + '/floating', { breaks: 0, lunchAfter: 120, lunchBefore: 120 });
    const b = (await W.lani.get('/api/status/me')).json.breaks; assert.strictEqual(b.breaks, 0); assert.strictEqual(b.label, 'lunch taken outside 9am–2pm');
  });

  await t.test('team backups carry the setting', async () => {
    const f = (await W.tay.get('/api/teams/' + A + '/backup?parts=builds')).json.schedules.floating;
    assert.deepStrictEqual(f, { on: true, breaks: 0, lunchAfter: 120, lunchBefore: 120 });
  });

  await t.test('the admin’s log never shows it', async () => {
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json.history).includes('schedule.'));
  });
});

test('teams on a 60-minute lunch move to 30, once', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), sbA = '/api/teams/' + W.teams.A + '/status', sbB = '/api/teams/' + W.teams.B + '/status';
  await W.tay.put('/api/teams/' + W.teams.A + '/modules', { status: true }); await W.max.put('/api/teams/' + W.teams.B + '/modules', { status: true });
  await W.tay.put(sbA + '/options', { lunchLimit: 60 }); await W.max.put(sbB + '/options', { lunchLimit: 45 });
  // a copy of the database from before the change: limits as saved, and the switch not done yet
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-lunch-')), db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
  db.exec("DELETE FROM app_settings WHERE key='st_lunch30'"); db.exec("VACUUM INTO '" + path.join(dir, 'crewdesk.db').replace(/'/g, "''") + "'"); db.close();
  for (const f of ['secret.key']) if (fs.existsSync(path.join(srv.dir, f))) fs.copyFileSync(path.join(srv.dir, f), path.join(dir, f));
  const s2 = await startServer({ TZ: 'America/Chicago', DATA_DIR: dir }); t.after(async () => { await s2.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const lim = () => { const d = new DatabaseSync(path.join(dir, 'crewdesk.db'), { readOnly: true }); const r = Object.fromEntries(d.prepare('SELECT team_id, lunch_limit FROM st_settings').all().map((x) => [x.team_id, x.lunch_limit])); d.close(); return r; };
  assert.strictEqual(lim()[W.teams.A], 30, 'Team A was on 60: now 30');
  assert.strictEqual(lim()[W.teams.B], 45, 'Team B chose 45: kept');
  // a manager who picks 60 again keeps it: the switch happens only once
  const d = new DatabaseSync(path.join(dir, 'crewdesk.db')), dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-lunch-'));
  d.prepare('UPDATE st_settings SET lunch_limit=60 WHERE team_id=?').run(W.teams.A); d.exec("VACUUM INTO '" + path.join(dir3, 'crewdesk.db').replace(/'/g, "''") + "'"); d.close();
  const s3 = await startServer({ TZ: 'America/Chicago', DATA_DIR: dir3 }); t.after(async () => { await s3.stop(); fs.rmSync(dir3, { recursive: true, force: true }); });
  const d3 = new DatabaseSync(path.join(dir3, 'crewdesk.db'), { readOnly: true });
  assert.strictEqual(d3.prepare('SELECT lunch_limit l FROM st_settings WHERE team_id=?').get(W.teams.A).l, 60); d3.close();
});
