'use strict';
// Outage board: who can turn it on, run it, read it and report to it; setting and resolving states with reasons and instructions,
// timelines, Undo, planned maintenance that ends on its own, reports that become outages, the Outage team, history kept for 7/14/30
// days, the nightly clean-up, search, the department backup, the admin's switch and the admin's log. Synthetic names only.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, ROOT } = require('./helpers');

const zday = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(ms));
const tomorrow = () => zday(Date.now() + 864e5);

test('the nightly clean-up keeps what the history setting says', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE departments(id INTEGER PRIMARY KEY); CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE teams(id INTEGER PRIMARY KEY); INSERT INTO departments VALUES(1),(2); INSERT INTO users VALUES(1);');
  const q = (sql) => { const s = db.prepare(sql); return { run: (...a) => s.run(...a), get: (...a) => s.get(...a), all: (...a) => s.all(...a) }; };
  const T = Date.now(), D = 864e5;
  const o = require(path.join(ROOT, 'server', 'outage.js'))({ db, q, now: () => T, route() {}, bad() {}, deny() {}, HttpError: Error, audit() {}, tx: (f) => f(), MSG: () => ({}), userTz: () => 'America/Chicago', getSetting: () => '1' });
  db.exec('INSERT INTO ob_dept(department_id,keep_days,on_at) VALUES(1,7,0),(2,30,0)');
  db.exec("INSERT INTO ob_services(id,department_id,name,created_at) VALUES(1,1,'Email',0),(2,2,'Phone',0)");
  const inc = (id, svc, ago) => { db.prepare("INSERT INTO ob_incidents(id,service_id,state,starts_at,resolved_at,created_at) VALUES(?,?,'down',?,?,0)").run(id, svc, T - ago * D - 3600e3, T - ago * D); db.prepare("INSERT INTO ob_updates(incident_id,at,kind) VALUES(?,?,'start')").run(id, T - ago * D); };
  inc(1, 1, 3); inc(2, 1, 9); inc(3, 2, 9); inc(4, 2, 40);
  db.prepare("INSERT INTO ob_incidents(id,service_id,state,starts_at,created_at) VALUES(5,1,'down',?,0)").run(T - 20 * D);   // still open: never pruned
  assert.strictEqual(o.prune() >= 2, true);
  assert.deepStrictEqual(db.prepare('SELECT id FROM ob_incidents ORDER BY id').all().map((r) => r.id), [1, 3, 5], '7 days keeps the 3-day-old one; 30 days keeps the 9-day-old one; the open one stays');
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM ob_updates WHERE incident_id IN (2,4)').get().c, 0, 'their updates go with them');
});

test('the outage board', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), D = W.dept, base = '/api/outage/' + D;
  const { admin, tay, max, dina, lani, jake, olive } = W;
  const db = () => new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
  const board = async (c) => (await c.get(base)).json;
  let hosting, email, phone;

  await t.test('it starts off, and admins and other departments never get in', async () => {
    assert.strictEqual((await lani.get(base)).status, 404, 'off: nothing to read');
    assert.deepStrictEqual((await lani.get('/api/outage')).json.boards, []);
    assert.strictEqual((await admin.get(base)).status, 403, 'never admins');
    assert.deepStrictEqual((await admin.get('/api/outage')).json.boards, []);
    assert.strictEqual((await olive.get(base)).status, 403, 'another department’s people');
    assert.deepStrictEqual((await tay.get('/api/outage/modules')).json.departments.map((d) => [d.id, d.on]), [[D, false]]);
    assert.deepStrictEqual((await max.get('/api/outage/modules')).json.departments, [], 'a manager outside the department has nothing to switch');
    assert.strictEqual((await tay.get('/api/teams/' + W.teams.A + '/modules')).json.department, D, 'the team’s Modules window knows its department, to offer the board there');
    assert.strictEqual((await max.get('/api/teams/' + W.teams.B + '/modules')).json.department, null, 'a team outside a department has none');
  });

  await t.test('the director or a manager who owns a team in the department turns it on', async () => {
    for (const c of [lani, olive, max, admin]) assert.strictEqual((await c.put(base + '/module', { on: true })).status, 403);
    assert.strictEqual((await tay.put(base + '/module', { on: true })).status, 200);
    assert.strictEqual((await dina.get('/api/outage/modules')).json.departments[0].on, true);
    const b = await board(lani); assert.strictEqual(b.role, 'viewer'); assert.strictEqual(b.run, false); assert.deepStrictEqual(b.services, []);
    assert.strictEqual((await olive.get(base)).status, 403, 'still not for another department');
  });

  await t.test('leads and the Outage team define services; everyone else only reads', async () => {
    assert.strictEqual((await lani.post(base + '/services', { name: 'Hosting' })).status, 403);
    for (const n of ['Hosting', 'Email', 'Phone']) { const r = await tay.post(base + '/services', { name: n, icon: n === 'Phone' ? 'phonein' : n === 'Email' ? 'mail' : 'globe', instructions: n === 'Phone' ? 'Use the backup line.' : '' }); assert.strictEqual(r.status, 200, r.text); }
    assert.match((await tay.post(base + '/services', { name: 'hosting' })).json.error, /already a service/);
    assert.strictEqual((await tay.post(base + '/services', { name: '' })).status, 400);
    const sv = (await board(jake)).services; assert.deepStrictEqual(sv.map((s) => s.name), ['Hosting', 'Email', 'Phone']);
    [hosting, email, phone] = sv.map((s) => s.id);
    assert.strictEqual(sv[2].icon, 'phonein'); assert.ok(sv.every((s) => s.state === 'up'));
    assert.strictEqual((await tay.post(base + '/services', { name: 'Chat', icon: '<script>' })).json.service.icon, 'globe', 'an unknown icon becomes the default');
  });

  await t.test('the Outage team: agents of this department only, by person or by team', async () => {
    assert.strictEqual((await tay.put(base + '/crew', { users: [W.ids.olive] })).status, 400, 'olive is on another team, in no department');
    assert.strictEqual((await tay.put(base + '/crew', { users: [], teams: [W.teams.B] })).status, 400, 'a team outside the department');
    assert.strictEqual((await lani.put(base + '/crew', { users: [W.ids.lani] })).status, 403, 'only leads choose the team');
    assert.strictEqual((await tay.put(base + '/crew', { users: [W.ids.lani] })).status, 200);
    const b = await board(lani); assert.strictEqual(b.role, 'crew'); assert.strictEqual(b.run, true); assert.strictEqual(b.lead, false);
    assert.strictEqual((await board(jake)).role, 'viewer');
    const lead = await board(tay); assert.deepStrictEqual(lead.crew.users.map((u) => u.name), ['Lani K']); assert.ok(lead.people.some((p) => p.name === 'Jake P'));
    assert.strictEqual((await board(lani)).people, undefined, 'the crew doesn’t get the people list');
    // a whole team works too
    assert.strictEqual((await tay.put(base + '/crew', { users: [], teams: [W.teams.A] })).status, 200);
    assert.strictEqual((await board(jake)).role, 'crew', 'agents on a chosen team are the crew');
    assert.strictEqual((await tay.put(base + '/crew', { users: [W.ids.lani], teams: [] })).status, 200);
    assert.strictEqual((await board(jake)).role, 'viewer');
  });

  await t.test('setting a service down, an update, and back up', async () => {
    assert.strictEqual((await jake.post('/api/outage/services/' + hosting + '/set', { state: 'down', what: 'x' })).status, 403, 'agents who aren’t the crew can’t');
    assert.strictEqual((await tay.post('/api/outage/services/' + hosting + '/set', { state: 'down' })).status, 400, 'a reason is needed');
    const r = await tay.post('/api/outage/services/' + hosting + '/set', { state: 'down', what: 'The data center lost power.', todo: 'Tell customers we are working on it.' });
    assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.service.state, 'down'); assert.strictEqual(r.json.service.incident.by, 'Tay Rivers');
    const seen = (await board(jake)).services[0]; assert.strictEqual(seen.state, 'down'); assert.strictEqual(seen.incident.todo, 'Tell customers we are working on it.'); assert.strictEqual(seen.incident.updates.length, 1);
    assert.match((await tay.post('/api/outage/services/' + hosting + '/set', { state: 'maintenance', what: 'x', endDay: tomorrow(), endTime: '9:00' })).json.error, /down right now/);
    const inc = seen.incident.id;
    assert.strictEqual((await lani.post('/api/outage/incidents/' + inc + '/update', { what: 'Power is back; servers are restarting.' })).status, 200, 'the Outage team posts updates');
    assert.strictEqual((await tay.post('/api/outage/services/' + hosting + '/set', { state: 'degraded', what: 'Most sites are loading again.' })).json.service.state, 'degraded', 'Down to Degraded is an update, not a second outage');
    const mid = (await board(jake)).services[0].incident; assert.strictEqual(mid.updates.length, 3); assert.deepStrictEqual(mid.updates.map((u) => u.by), ['Tay Rivers', 'Lani K', 'Tay Rivers']);
    assert.strictEqual((await jake.post('/api/outage/services/' + hosting + '/set', { state: 'up' })).status, 403);
    const up = await lani.post('/api/outage/services/' + hosting + '/set', { state: 'up', what: 'All sites are back.' });
    assert.strictEqual(up.json.service.state, 'up'); assert.strictEqual(up.json.service.incident, null);
    assert.match((await tay.post('/api/outage/services/' + hosting + '/set', { state: 'up' })).json.error, /already up/);
    const h = (await board(jake)).history; assert.strictEqual(h.length, 1); assert.strictEqual(h[0].name, 'Hosting'); assert.strictEqual(h[0].state, 'down', 'history shows how bad it got');
    assert.strictEqual(h[0].updates.length, 4); assert.strictEqual(h[0].updates.at(-1).what, 'All sites are back.'); assert.strictEqual(h[0].canUndo, false, 'agents can’t undo');
    const lead = (await board(tay)).history[0]; assert.strictEqual(lead.canUndo, true);
  });

  await t.test('Undo puts a resolved outage back, once', async () => {
    const h = (await board(tay)).history[0];
    const r = await tay.post('/api/outage/incidents/' + h.id + '/reopen'); assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.service.state, 'degraded');
    assert.strictEqual((await board(tay)).history.length, 0);
    assert.strictEqual((await board(tay)).services[0].incident.updates.length, 3, 'the resolve line is gone with it');
    assert.strictEqual((await lani.post('/api/outage/services/' + hosting + '/set', { state: 'up', what: 'Fixed for good.' })).status, 200);
    db().prepare('UPDATE ob_incidents SET resolved_at=resolved_at-?').run(11 * 60e3);
    assert.match((await tay.post('/api/outage/incidents/' + h.id + '/reopen')).json.error, /can’t be undone/, 'after 10 minutes it stays resolved');
  });

  await t.test('"I got a call about this": everyone in the department counts calls; only the total shows', async () => {
    const r = await tay.post('/api/outage/services/' + hosting + '/set', { state: 'down', what: 'Sites are down again.' }); assert.strictEqual(r.status, 200, r.text);
    const inc = r.json.service.incident.id, url = '/api/outage/incidents/' + inc + '/call';
    assert.strictEqual((await jake.post(url)).json.calls, 1);
    assert.strictEqual((await jake.post(url)).json.calls, 1, 'a double click counts once');
    db().prepare('UPDATE ob_calls SET at=at-?').run(10e3);
    assert.strictEqual((await jake.post(url)).json.calls, 2);
    assert.strictEqual((await dina.post(url)).json.calls, 3, 'the director too');
    for (const c of [olive, admin]) assert.strictEqual((await c.post(url)).status, 403, 'not another department, never an admin');
    const seen = (await board(lani)).services[0].incident; assert.strictEqual(seen.calls, 3);
    assert.ok(!JSON.stringify(await board(lani)).includes('user_id'), 'never who');
    assert.strictEqual((await lani.get('/api/outage')).json.boards[0].active[0].calls, 3, 'on the Home card too');
    assert.strictEqual((await jake.post(url + '/undo')).json.calls, 2, 'Undo takes back your own last one');
    assert.strictEqual((await lani.post(url + '/undo')).json.calls, 2, 'nobody else’s');
    await tay.put(base + '/settings', { summaries: true });
    await tay.post('/api/outage/services/' + hosting + '/set', { state: 'up', what: 'Back.' });
    assert.match((await jake.post(url)).json.error, /over/, 'only while it’s going on');
    assert.strictEqual((await tay.get('/api/outage/incidents/' + inc + '/summary')).json.calls, 2, 'the summary has the total');
    await tay.put(base + '/settings', { summaries: false });
  });

  await t.test('maintenance: planned for later, running now, and ending on its own', async () => {
    const bad1 = await tay.post('/api/outage/services/' + email + '/set', { state: 'maintenance', what: 'Mail upgrade', startDay: tomorrow(), startTime: '02:00', endDay: tomorrow(), endTime: '01:00' });
    assert.match(bad1.json.error, /end after it starts/);
    assert.match((await tay.post('/api/outage/services/' + email + '/set', { state: 'maintenance', what: 'Mail upgrade', startDay: tomorrow(), startTime: '02:00' })).json.error, /when the maintenance ends/);
    const ok = await tay.post('/api/outage/services/' + email + '/set', { state: 'maintenance', what: 'Mail upgrade', todo: 'Use the web mail link.', startDay: tomorrow(), startTime: '02:00', endDay: tomorrow(), endTime: '04:00' });
    assert.strictEqual(ok.status, 200, ok.text); assert.strictEqual(ok.json.kind, 'planned'); assert.strictEqual(ok.json.service.state, 'up', 'still up until it starts');
    assert.strictEqual(ok.json.service.incident.planned, true);
    const sm = (await jake.get('/api/outage')).json.boards[0]; assert.strictEqual(sm.active.length, 0); assert.strictEqual(sm.planned[0].name, 'Email');
    assert.match((await tay.post('/api/outage/services/' + email + '/set', { state: 'down', what: 'x' })).json.error, /maintenance planned/);
    assert.strictEqual((await tay.post('/api/outage/services/' + email + '/set', { state: 'up', what: 'Postponed.' })).json.kind, 'cancelled', 'Up on a planned one cancels it');
    const now = await tay.post('/api/outage/services/' + email + '/set', { state: 'maintenance', what: 'Quick patch', endDay: tomorrow(), endTime: '23:00' });
    assert.strictEqual(now.json.kind, 'started'); assert.strictEqual(now.json.service.state, 'maintenance');
    assert.strictEqual((await jake.get('/api/outage')).json.boards[0].active[0].state, 'maintenance');
    db().prepare('UPDATE ob_incidents SET ends_at=? WHERE id=?').run(Date.now() - 5000, now.json.service.incident.id);   // its end time passes
    const after = await board(jake); assert.strictEqual(after.services[1].state, 'up', 'it ended on schedule');
    const h = after.history.find((x) => x.name === 'Email' && !x.cancelled); assert.ok(h); assert.strictEqual(h.state, 'maintenance'); assert.strictEqual(h.updates.find((u) => u.kind === 'resolve').by, null, 'nobody resolved it: the clock did');
    assert.ok(after.history.some((x) => x.cancelled), 'the cancelled one is in history, marked');
  });

  await t.test('services can be removed (with Undo) and reordered', async () => {
    await tay.post('/api/outage/services/' + phone + '/set', { state: 'down', what: 'No dial tone.' });
    assert.match((await tay.del('/api/outage/services/' + phone)).json.error, /Up first/);
    await tay.post('/api/outage/services/' + phone + '/set', { state: 'up' });
    assert.strictEqual((await tay.del('/api/outage/services/' + phone)).status, 200);
    assert.ok(!(await board(jake)).services.some((s) => s.id === phone));
    assert.deepStrictEqual((await board(tay)).retired.map((s) => s.id), [phone]);
    assert.strictEqual((await tay.post('/api/outage/services/' + phone + '/restore')).status, 200);
    const all = (await board(tay)).services.map((s) => s.id);
    await tay.post(base + '/order', { ids: [...all].reverse() });
    assert.deepStrictEqual((await board(jake)).services.map((s) => s.id), [...all].reverse());
    assert.strictEqual((await jake.del('/api/outage/services/' + phone)).status, 403);
  });

  await t.test('Report an issue: off until a lead turns it on', async () => {
    assert.strictEqual((await jake.post(base + '/reports', { service: hosting, note: 'Sites are slow' })).status, 403);
    assert.strictEqual((await lani.put(base + '/settings', { reports: true })).status, 403, 'only leads');
    assert.strictEqual((await tay.put(base + '/settings', { reports: true })).status, 200);
    assert.strictEqual((await jake.post(base + '/reports', { service: hosting, note: 'Sites are slow' })).status, 200);
    assert.match((await jake.post(base + '/reports', { service: hosting })).json.error, /already reported/);
    assert.strictEqual((await olive.post(base + '/reports', { service: hosting })).status, 403, 'only this department');
    assert.strictEqual((await tay.post(base + '/reports', { service: 999999 })).status, 400);
    assert.strictEqual((await lani.post(base + '/reports', { service: hosting, note: 'Same here' })).status, 200, 'the crew can report too');
    const mine = (await board(jake)).myReports; assert.strictEqual(mine.length, 1); assert.strictEqual(mine[0].state, 'open');
    assert.strictEqual((await board(jake)).reportsOpen, undefined, 'an agent never sees other people’s reports');
    const g = (await board(tay)).reportsOpen; assert.strictEqual(g.length, 1); assert.strictEqual(g[0].count, 2); assert.deepStrictEqual(g[0].items.map((i) => i.by).sort(), ['Jake P', 'Lani K']);
    assert.strictEqual((await jake.get('/api/outage')).json.boards[0].reports, 0, 'the count is for people who can act');
    assert.strictEqual((await tay.get('/api/outage')).json.boards[0].reports, 2);
  });

  await t.test('a report is seen, then turned into an outage', async () => {
    const g = (await board(tay)).reportsOpen[0];
    assert.strictEqual((await jake.post(base + '/reports/handle', { ids: g.ids, action: 'seen' })).status, 403);
    assert.strictEqual((await lani.post(base + '/reports/handle', { ids: g.ids, action: 'seen' })).status, 200);
    assert.strictEqual((await board(jake)).myReports[0].state, 'seen');
    assert.strictEqual((await board(tay)).reportsOpen[0].seen, true);
    assert.match((await tay.post(base + '/reports/handle', { ids: g.ids, action: 'outage', state: 'maintenance', what: 'x' })).json.error, /Degraded or Down/);
    const r = await tay.post(base + '/reports/handle', { ids: g.ids, action: 'outage', state: 'degraded', what: 'Sites are slow for some customers.', todo: 'Offer a callback.' });
    assert.strictEqual(r.status, 200, r.text);
    const b = await board(jake); assert.strictEqual(b.services.find((s) => s.id === hosting).state, 'degraded'); assert.strictEqual(b.services.find((s) => s.id === hosting).incident.fromReport, true);
    assert.strictEqual(b.myReports[0].state, 'outage');
    const lead = await board(tay); assert.strictEqual(lead.reportsOpen.length, 0); assert.strictEqual(lead.reportsDone.length, 2);
    assert.strictEqual((await tay.post(base + '/reports/handle', { ids: g.ids, action: 'dismiss' })).status, 404, 'handled reports are gone from the queue');
    await lani.post('/api/outage/services/' + hosting + '/set', { state: 'up', what: 'Resolved.' });
    await jake.post(base + '/reports', { note: 'The phone app looks odd' });
    const one = (await board(tay)).reportsOpen[0]; assert.strictEqual(one.service, null);
    assert.match((await tay.post(base + '/reports/handle', { ids: one.ids, action: 'outage', state: 'down', what: 'x' })).json.error, /Pick a service/);
    assert.strictEqual((await tay.post(base + '/reports/handle', { ids: one.ids, action: 'dismiss' })).status, 200);
    assert.strictEqual((await board(jake)).myReports[0].state, 'dismissed');
  });

  await t.test('history length is a setting: 7, 14 or 30 days', async () => {
    assert.match((await tay.put(base + '/settings', { keepDays: 10 })).json.error, /7, 14 or 30/);
    assert.strictEqual((await tay.put(base + '/settings', { keepDays: 14 })).json.keepDays, 14);
    db().prepare('UPDATE ob_incidents SET resolved_at=?, starts_at=? WHERE id=(SELECT MAX(id) FROM ob_incidents)').run(Date.now() - 10 * 864e5, Date.now() - 10 * 864e5 - 3600e3);
    const names = (await board(jake)).history.length;
    assert.strictEqual((await tay.put(base + '/settings', { keepDays: 7 })).json.keepDays, 7);
    assert.strictEqual((await board(jake)).history.length, names - 1, 'a 10-day-old outage is in a 14-day history, not a 7-day one');
  });

  await t.test('the Home summary and the search box show only what each person can read', async () => {
    await lani.post('/api/outage/services/' + email + '/set', { state: 'down', what: 'Mail is not sending.', todo: 'Use the web link.' });
    const s = (await jake.get('/api/outage')).json.boards[0]; assert.strictEqual(s.name, 'Support'); assert.strictEqual(s.active[0].name, 'Email'); assert.strictEqual(s.active[0].todo, 'Use the web link.'); assert.strictEqual(s.role, 'viewer');
    const d = (await dina.get('/api/outage')).json.boards[0]; assert.strictEqual(d.role, 'lead');
    assert.deepStrictEqual((await olive.get('/api/outage')).json.boards, []);
    const hit = (await jake.get('/api/search?q=Ema')).json.groups.find((g) => g.kind === 'outage'); assert.strictEqual(hit.items[0].name, 'Email'); assert.strictEqual(hit.items[0].state, 'down');
    assert.ok(!(await olive.get('/api/search?q=Ema')).json.groups.some((g) => g.kind === 'outage'));
    assert.ok(!(await admin.get('/api/search?q=Ema')).json.groups.some((g) => g.kind === 'outage'));
    await lani.post('/api/outage/services/' + email + '/set', { state: 'up' });
  });

  await t.test('moving someone out of the department takes the board away', async () => {
    assert.strictEqual((await board(lani)).role, 'crew');
    assert.strictEqual((await admin.post('/api/people/' + W.ids.laniPerson + '/move', { teamId: W.teams.B })).status, 200);
    assert.strictEqual((await lani.get(base)).status, 403, 'even as the Outage team');
    assert.strictEqual((await lani.post('/api/outage/services/' + email + '/set', { state: 'down', what: 'x' })).status, 403);
    await admin.post('/api/people/' + W.ids.laniPerson + '/move', { teamId: W.teams.A });
    assert.strictEqual((await board(lani)).role, 'crew', 'and back again');
  });

  await t.test('a department backup carries the services, never the outages', async () => {
    const f = (await dina.get('/api/departments/' + D + '/backup')).json;
    assert.deepStrictEqual(f.outage.services.map((s) => s.name).sort(), ['Chat', 'Email', 'Hosting', 'Phone']); assert.strictEqual(f.outage.on, true);
    assert.ok(!JSON.stringify(f.outage).includes('Mail is not sending'));
    f.outage.services.push({ name: 'VPN', icon: 'lock', instructions: 'Call IT.' });
    const dry = (await dina.req('POST', '/api/departments/' + D + '/backup?dry=1', JSON.stringify(f), { 'Content-Type': 'application/json' })).json;
    assert.strictEqual(dry.outage.add, 1); assert.strictEqual(dry.outage.skip, 4);
    assert.strictEqual((await board(jake)).services.length, 4, 'a dry run changes nothing');
    await dina.req('POST', '/api/departments/' + D + '/backup', JSON.stringify(f), { 'Content-Type': 'application/json' });
    assert.ok((await board(jake)).services.some((s) => s.name === 'VPN'));
  });

  await t.test('off hides it and keeps everything; an admin can turn it off for everyone', async () => {
    assert.strictEqual((await tay.put(base + '/module', { on: false })).status, 200);
    assert.strictEqual((await jake.get(base)).status, 404); assert.deepStrictEqual((await jake.get('/api/outage')).json.boards, []);
    assert.strictEqual((await tay.put(base + '/module', { on: true })).status, 200);
    assert.ok((await board(jake)).services.length >= 4, 'everything was kept');
    const mods = (await admin.get('/api/admin/modules')).json.modules.find((m) => m.id === 'outage'); assert.ok(mods); assert.strictEqual(mods.teams, 1);
    assert.ok(!(await admin.get('/api/admin/teams/' + W.teams.A + '/modules')).json.modules.some((m) => m.id === 'outage'), 'it isn’t a team module');
    assert.strictEqual((await tay.put('/api/teams/' + W.teams.A + '/modules', { outage: true })).status, 400);
    await admin.put('/api/admin/modules', { module: 'outage', allowed: false });
    assert.strictEqual((await jake.get(base)).status, 404);
    assert.match((await tay.put(base + '/module', { on: true })).json.error, /turned the outage board off/);
    await admin.put('/api/admin/modules', { module: 'outage', allowed: true });
    assert.strictEqual((await jake.get(base)).status, 200);
  });

  await t.test('the admin’s activity log never shows it', async () => {
    const h = (await admin.get('/api/admin/audit')).json.history;
    assert.ok(!h.some((x) => String(x.action).startsWith('outage.')));
    const dbh = db().prepare("SELECT action, detail FROM audit WHERE action LIKE 'outage.%'").all();
    assert.ok(dbh.length > 10, 'it is logged');
    assert.ok(!dbh.some((r) => /Hosting|Email|Mail is not|Jake|Lani|Tay/.test(r.detail || '')), 'with no names or text');
  });
});
