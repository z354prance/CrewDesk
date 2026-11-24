'use strict';
// Agent metrics: who sees and imports (managers and full shares import, the director reads, never agents, other managers,
// partial shares or admins), reading the By Agent export (week from the file name, Sunday–Saturday warning, the Average row,
// blanks and "1,101"; the Standards export isn't imported), Who's who remembered, replace + Undo, remove, backups, the year's
// limit and the admin's log. Synthetic names and numbers only.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { startServer, seed, ROOT } = require('./helpers');

const HEAD = 'employee_name,manager,tasks_completed,tasks_per_agent_per_day,avg_minutes_to_complete,median_minutes_to_complete,tasks_completed_email,avg_minutes_to_complete_email,median_minutes_to_complete_email,tasks_completed_sms,avg_minutes_to_complete_sms,median_minutes_to_complete_sms,tasks_completed_voicemail,avg_minutes_to_complete_voicemail,median_minutes_to_complete_voicemail,tasks_completed_outbound_call,avg_minutes_to_complete_outbound_call,median_minutes_to_complete_outbound_call,outbound_calls_placed,tasks_completed_inbound_call,tasks_completed_livechat,tasks_completed_callback,avg_minutes_to_complete_callback,median_minutes_to_complete_callback,avg_seconds_to_reply_livechat,median_seconds_to_reply_livechat,pct_replied_in_standard_livechat';
const row = (name, mgr, tasks, tpd, avg, med) => [name, mgr, tasks, tpd, avg, med, tasks - 2, avg, med, 0, '', '', 2, 50, 60, 0, '', '', 0, 0, 0, 0, '', '', '"1,101"', 93, ''].join(',');
const agents = (rows) => '﻿' + HEAD + '\r\n' + ['​Average,,42,8,307,53'.split(',').concat(Array(21).fill('')).join(',')].concat(rows).join('\r\n');
const STD = (cur, prev, range = '2026-11-01 to 2026-11-07,2026-10-25 to 2026-10-31') => '﻿Metric,Standard,Current,Previous\r\nRange,,' + range + '\r\n% Closed in Standard,100%,' + cur + '%,' + prev + '%\r\n% Closed in 1 Hr - Email,Not a Standard,56%,65%\r\n% Closed in 5 Min - SMS,100%,,';
const AG = 'Comms_Active_Agents_Drill-2026-11-01_2026-11-07.csv', SF = 'Comms_Main_Standards-2026-11-01_2026-11-07.csv';

test('reading the files', () => {
  const M = require(path.join(ROOT, 'server', 'metrics.js'));
  const fake = { db: { exec() {} }, q: () => ({ all: () => [], get: () => null, run: () => ({}) }), now: Date.now, route() {}, tx: (f) => f(), MODS: {} };
  const T = M(fake)._test;
  const a = T.readFile({ name: AG, text: agents([row('Quinn Zephyr', 'Tay Rivers', 71, 14, 271, 40)]) }); T.weekOf(a);
  assert.strictEqual(a.kind, 'agents'); assert.strictEqual(a.week, '2026-11-01'); assert.strictEqual(a.to, '2026-11-07'); assert.deepStrictEqual(a.warn, []);
  assert.strictEqual(a.avg.tasks_completed, 42, 'the zero-width Average row is the report average');
  assert.strictEqual(a.people[0].data.avg_seconds_to_reply_livechat, 1101, '"1,101" is a number');
  assert.strictEqual(a.people[0].data.tasks_completed_sms, 0); assert.strictEqual(a.people[0].data.avg_minutes_to_complete_sms, null, 'blank is no data, not zero');
  assert.match(T.readFile({ name: SF, text: STD(38, 47) }).error, /By Agent export/, 'the Standards export isn’t imported');
  const two = T.readFile({ name: 'Comms_Active_Agents_Drill-2026-11-01_2026-11-14.csv', text: agents([]) }); T.weekOf(two);
  assert.match(two.warn[0], /not one Sunday-to-Saturday week/);
  const renamed = T.readFile({ name: 'mine.csv', text: agents([]) }); T.weekOf(renamed);
  assert.strictEqual(renamed.week, undefined, 'no dates: the manager picks'); T.weekOf(renamed, '2026-11-04'); assert.strictEqual(renamed.week, '2026-11-01', 'a picked day goes to its Sunday');
  assert.match(T.readFile({ name: 'x.csv', text: 'a,b\n1,2' }).error, /doesn’t look like/);
});

test('agent metrics', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, base = '/api/teams/' + A + '/metrics';
  const files = (...f) => ({ files: f });
  const fileA = { name: AG, text: agents([row('Lanie K', 'Tay Rivers', 71, 14, 271, 40), row('Jake P', 'Tay Rivers', 40, 8, 120, 30), row('Zed Nobody', 'Tay Rivers', 5, 1, 10, 9)]) };

  await t.test('the team’s manager or its director turns it on; it starts off', async () => {
    assert.strictEqual((await W.tay.get(base)).status, 403);
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { metrics: true })).status, 200);
    assert.strictEqual((await W.tay.get(base)).status, 200);
  });

  await t.test('who sees and imports', async () => {
    for (const c of [W.lani, W.jake, W.olive, W.max, W.admin]) { assert.strictEqual((await c.get(base)).status, 403); assert.strictEqual((await c.post(base + '/preview', files(fileA))).status, 403); }
    assert.strictEqual((await W.dina.get(base)).json.canImport, false, 'the director reads');
    assert.strictEqual((await W.dina.post(base + '/preview', files(fileA))).status, 403, 'and doesn’t import');
    assert.deepStrictEqual((await W.lani.get('/api/metrics')).json.teams, []);
    assert.deepStrictEqual((await W.admin.get('/api/metrics')).json.teams, []);
    // a manager the team is shared with: "notes and attendance" doesn't open it, full cover does (and imports)
    await W.admin.patch('/api/teams/' + B, { departmentId: W.dept });
    assert.strictEqual((await W.tay.post('/api/teams/' + A + '/shares', { userId: W.ids.max, level: 'attview' })).status, 200);
    assert.strictEqual((await W.max.get(base)).status, 403);
    await W.tay.post('/api/teams/' + A + '/shares', { userId: W.ids.max, level: 'full' });
    const m = (await W.max.get(base)).json; assert.strictEqual(m.role, 'share'); assert.strictEqual(m.canImport, true);
    await W.tay.del('/api/teams/' + A + '/shares/' + W.ids.max);
    assert.strictEqual((await W.max.get(base)).status, 403);
  });

  await t.test('preview: kinds, weeks, Who’s who', async () => {
    const p = (await W.tay.post(base + '/preview', files(fileA))).json.files;
    assert.deepStrictEqual(p.map((f) => [f.kind, f.week, f.to, f.replaces]), [['agents', '2026-11-01', '2026-11-07', false]]);
    const n = Object.fromEntries(p[0].names.map((x) => [x.name, x]));
    assert.ok(n['Jake P'].sure && n['Jake P'].id === W.ids.jakePerson, 'the same name goes straight through');
    assert.ok(!n['Lanie K'].sure && n['Lanie K'].id === W.ids.laniPerson, 'a likely match to check');
    assert.ok(!n['Zed Nobody'].sure && n['Zed Nobody'].id == null);
    assert.deepStrictEqual(p[0].people.map((x) => x.name), ['Jake P', 'Lani K'], 'only the team’s agents to pick from');
    assert.strictEqual((await W.tay.post(base + '/preview', files(fileA, fileA))).status, 400, 'one file at a time');
    assert.match((await W.tay.post(base + '/import', files({ name: SF, text: STD(38, 47) }))).json.error, /By Agent export/);
    const r = (await W.tay.post(base + '/preview', files({ name: 'renamed.csv', text: fileA.text }))).json.files[0]; assert.ok(r.needWeek);
    assert.strictEqual((await W.tay.post(base + '/import', files({ name: 'renamed.csv', text: fileA.text }))).status, 400, 'a week is needed');
  });

  let undo;
  await t.test('import: names remembered', async () => {
    const r1 = await W.tay.post(base + '/import', files({ name: 'Comms_Active_Agents_Drill-2026-10-25_2026-10-31.csv', text: agents([row('Jake P', 'Tay Rivers', 30, 6, 100, 20)]) }));
    assert.strictEqual(r1.status, 200, r1.text);
    const r = await W.tay.post(base + '/import', { ...files(fileA), map: { 'lanie k': W.ids.laniPerson, 'zed nobody': null } });
    assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.agents, 2); undo = r.json.undo;
    const d = (await W.tay.get(base)).json;
    assert.strictEqual(d.week, '2026-11-01'); assert.deepStrictEqual(d.weeks.map((w) => w.week), ['2026-11-01', '2026-10-25']);
    assert.deepStrictEqual(d.agents.rows.map((x) => x.name), ['Jake P', 'Lani K'], 'shown by their CrewDesk names');
    assert.strictEqual(d.agents.avg.median_minutes_to_complete, 53);
    assert.deepStrictEqual(d.agents.rows[0].prev, { tpd: 6, med: 20 }, 'the week before, for the arrows');
    assert.strictEqual(d.standards, undefined);
    const again = (await W.tay.post(base + '/preview', files(fileA))).json.files[0];
    assert.ok(again.replaces); assert.ok(again.names.every((x) => x.sure), 'choices are remembered'); assert.strictEqual(again.names.find((x) => x.name === 'Zed Nobody').id, null);
    assert.deepStrictEqual((await W.dina.get(base)).json.agents.rows.length, 2, 'the director reads it');
  });

  await t.test('replace and Undo; remove and Undo', async () => {
    const r = await W.tay.post(base + '/import', files({ name: AG, text: agents([row('Jake P', 'Tay Rivers', 99, 20, 10, 5)]) }));
    assert.strictEqual((await W.tay.get(base)).json.agents.rows.length, 1);
    assert.strictEqual((await W.max.post(base + '/undo/' + r.json.undo)).status, 403);
    assert.strictEqual((await W.tay.post(base + '/undo/' + r.json.undo)).status, 200);
    assert.strictEqual((await W.tay.get(base)).json.agents.rows.length, 2, 'the week as it was');
    const rm = await W.tay.post(base + '/remove', { week: '2026-11-01' }); assert.strictEqual(rm.status, 200);
    assert.strictEqual((await W.tay.get(base)).json.week, '2026-10-25', 'the week before is still there');
    await W.tay.post(base + '/undo/' + rm.json.undo);
    assert.strictEqual((await W.tay.get(base)).json.week, '2026-11-01');
    assert.ok(undo);
  });

  await t.test('Home and the department view', async () => {
    const d = (await W.dina.get('/api/metrics')).json.teams; assert.strictEqual(d.length, 1);
    assert.strictEqual(d[0].dept, 'Support'); assert.strictEqual(d[0].latest.tpd, 8); assert.strictEqual(d[0].latest.median, 53); assert.strictEqual(d[0].latest.tasks, 111);
    assert.deepStrictEqual(d[0].latest.movers, [{ name: 'Jake P', d: 2 }]);
    assert.strictEqual(d[0].role, 'director');
  });

  await t.test('Week’s numbers for the notes editors: an agent’s own weeks and a team’s totals', async () => {
    const A = W.teams.A, r = await W.tay.get('/api/metrics/weeks?user=' + W.ids.jake); assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.kind, 'agent'); const w = r.json.weeks[0]; assert.ok(w.week && w.tasks != null && w.perDay != null && w.median != null, JSON.stringify(w));
    assert.ok(Object.keys(w.ch).length && Object.keys(w.ch).every((k) => ['email', 'sms', 'voicemail', 'outbound', 'inbound', 'livechat', 'callback'].includes(k)), JSON.stringify(w.ch));
    assert.ok(r.json.weeks.length >= 2 && r.json.weeks[0].week > r.json.weeks[1].week, 'newest first');
    assert.ok(!/avg|average/i.test(JSON.stringify(r.json)), 'never the report average');
    const tm = await W.tay.get('/api/metrics/weeks?team=' + A); assert.strictEqual(tm.status, 200, tm.text); assert.strictEqual(tm.json.kind, 'team'); assert.strictEqual(tm.json.name, 'Team A');
    assert.strictEqual(tm.json.weeks[0].tasks, 111); assert.ok(tm.json.weeks[0].agents >= 2);
    assert.strictEqual(Object.values(tm.json.weeks[0].ch).reduce((x, y) => x + y, 0) <= 111, true); assert.ok(!/Jake|Lani|perDay|median/.test(JSON.stringify(tm.json)), 'totals only: no names, nothing per agent');
    for (const qs of ['user=' + W.ids.jake, 'team=' + A]) { assert.strictEqual((await W.dina.get('/api/metrics/weeks?' + qs)).status, 200, 'the director reads');
      for (const c of [W.jake, W.lani, W.max, W.admin]) assert.strictEqual((await c.get('/api/metrics/weeks?' + qs)).status, 403, qs); }
    assert.strictEqual((await W.tay.get('/api/metrics/weeks?user=' + W.ids.tay)).status, 403, 'agents only');
    assert.strictEqual((await W.max.get('/api/metrics/weeks?user=' + W.ids.olive)).status, 403, 'Agent metrics is off for that team');
    assert.strictEqual((await W.max.get('/api/metrics/weeks?team=' + W.teams.B)).status, 403); assert.strictEqual((await W.tay.get('/api/metrics/weeks')).status, 403);
    // the pills survive the notes sanitizer, and nothing else sneaks through on their class
    const html = '<h4>Small heading</h4><p><span class="stat stat-ch-email">Email <b>40</b></span> <span class="stat stat-ch-nope evil">x</span></p>';
    const th = (await W.tay.post('/api/oneones', { agentId: W.ids.jake })).json.id; await W.tay.put('/api/oneones/' + th + '/day', { date: '2026-01-05', html, version: 0 });
    const got = (await W.tay.get('/api/oneones/' + th)).json.entries.find((e) => e.date === '2026-01-05').html;
    assert.ok(got.includes('<h4>Small heading</h4>') && got.includes('class="stat stat-ch-email"') && got.includes('class="stat"') && !/nope|evil/.test(got), got);    // in a 1x1 it goes in as a table by channel (a total row, then the median time); all of it survives the sanitizer
    const tbl = '<p><strong>Week of Nov 15 – Nov 21</strong></p><table><thead><tr><th>Channel</th><th>Tasks</th><th>A day</th><th>Share</th></tr></thead><tbody>' +
      '<tr><td><span class="stat stat-ch-email">Email</span></td><td>41</td><td>8.2</td><td>55%</td></tr><tr><td><strong>Total</strong></td><td><strong>75</strong></td><td><strong>15</strong></td><td></td></tr></tbody></table><p>Median time to finish a task: <strong>1 hr 6 min</strong></p>';
    await W.tay.put('/api/oneones/' + th + '/day', { date: '2026-01-06', html: tbl, version: 0 });
    const kept = (await W.tay.get('/api/oneones/' + th)).json.entries.find((e) => e.date === '2026-01-06').html;
    for (const bit of ['<table>', '<thead>', '<th>Share</th>', '<span class="stat stat-ch-email">Email</span>', '<td>55%</td>', '<strong>Total</strong>', 'Median time to finish a task']) assert.ok(kept.includes(bit), bit + ' in ' + kept);
  });

  await t.test('My metrics: each agent sees only their own row, when the team turns it on', async () => {
    const mine = async (c, qs = '') => (await c.get('/api/me/metrics' + qs)).json;
    assert.deepStrictEqual((await mine(W.lani)).teams, [], 'off to start');
    assert.strictEqual((await mine(W.lani)).me, null);
    assert.strictEqual((await W.lani.put('/api/teams/' + A + '/modules', { mymetrics: true })).status, 403, 'agents can’t turn it on');
    const page = (await W.tay.get(base)).json; assert.deepStrictEqual([page.mine, page.canMine], [false, true], 'the switch is on the Agent metrics page');
    assert.ok(!(await W.tay.get('/api/teams/' + A + '/modules')).json.modules.some((m) => m.id === 'mymetrics'), 'not in the Modules list');
    assert.ok(!(await W.admin.get('/api/admin/modules')).json.modules.some((m) => m.id === 'mymetrics'), 'nor the admin’s');
    assert.strictEqual((await W.dina.get(base)).json.canMine, true, 'the director can switch it too');
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { mymetrics: true })).status, 200);
    assert.strictEqual((await W.tay.get(base)).json.mine, true);
    const l = await mine(W.lani);
    assert.deepStrictEqual(l.teams.map((x) => x.id), [A]);
    assert.strictEqual(l.me.data.tasks_completed, 71, 'Lani’s own row'); assert.ok(l.me.trend.length >= 1);
    const txt = JSON.stringify(l);
    assert.ok(!txt.includes('Jake') && !txt.includes('"avg"') && !txt.includes('agents'), 'no other names, no report average');
    assert.strictEqual((await mine(W.jake)).me.data.tasks_completed, (await W.tay.get(base)).json.agents.rows.find((r) => r.name === 'Jake P').data.tasks_completed, 'Jake sees his');
    assert.deepStrictEqual((await mine(W.lani, '?list=1')).teams.map((x) => x.id), [A]);
    assert.strictEqual((await W.lani.get(base)).status, 403, 'still not the team’s page');
    for (const c of [W.olive, W.tay, W.dina, W.admin]) assert.deepStrictEqual((await mine(c)).teams, [], 'only agents on the team');
    assert.strictEqual((await mine(W.lani, '?team=' + B)).team.id, A, 'can’t ask for another team');
    await W.tay.put('/api/teams/' + A + '/modules', { mymetrics: false });
    assert.deepStrictEqual((await mine(W.lani)).teams, [], 'gone when it’s turned off');
    // it lives inside Agent metrics: needs it on, and goes off with it
    await W.tay.put('/api/teams/' + A + '/modules', { mymetrics: true });
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { metrics: false })).status, 200);
    assert.deepStrictEqual((await mine(W.lani)).teams, [], 'Agent metrics off turns it off');
    assert.match((await W.tay.put('/api/teams/' + A + '/modules', { mymetrics: true })).json.error, /Turn on Agent metrics first/);
    await W.tay.put('/api/teams/' + A + '/modules', { metrics: true });
    assert.deepStrictEqual((await mine(W.lani)).teams, [], 'and stays off when Agent metrics comes back');
  });

  await t.test('backups carry it; the admin’s log never shows it', async () => {
    const f = await W.tay.get('/api/teams/' + A + '/backup?parts=builds'); assert.strictEqual(f.status, 200);
    assert.ok(f.json.metrics && f.json.metrics.weeks.length === 2 && f.json.metrics.rows.some((r) => r.username === 'lani'));
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json.history).includes('metrics.'), 'hidden from admins');
    // restored onto a team that has none: every week comes back, matched by username
    const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: W.ids.max })).json.id;
    const up = (dry) => W.max.req('POST', '/api/teams/' + C + '/backup?parts=builds&dry=' + dry, f.text, { 'Content-Type': 'text/plain' });
    assert.strictEqual((await up(1)).json.metrics.add, 2);
    assert.strictEqual((await up(0)).status, 200);
    const c = (await W.max.get('/api/teams/' + C + '/metrics')).json;
    assert.strictEqual(c.weeks.length, 2, 'turned on, every week back'); assert.deepStrictEqual(c.agents.rows, [], 'agents who aren’t on the team are left out'); assert.ok(c.agents.avg);
    assert.strictEqual((await up(1)).json.metrics.skip, 2, 'never twice');
  });

});

test('a year of weeks is kept', () => {
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:'), q = (s) => db.prepare(s);
  db.exec('CREATE TABLE teams(id INTEGER PRIMARY KEY, name TEXT, department_id INTEGER); INSERT INTO teams(id,name) VALUES(1,\'T\')');
  const M = require(path.join(ROOT, 'server', 'metrics.js'))({ db, q, now: Date.now, route() {}, tx: (f) => f(), MODS: {} });
  const old = new Date(Date.now() - 400 * 86400e3).toLocaleDateString('en-CA'), recent = new Date(Date.now() - 300 * 86400e3).toLocaleDateString('en-CA');
  for (const w of [old, recent]) { q('INSERT INTO mx_weeks(team_id,week,kind,wto,at) VALUES(1,?,\'standards\',?,0)').run(w, w); q('INSERT INTO mx_std(team_id,week,pos,metric,value) VALUES(1,?,0,\'m\',1)').run(w); }
  assert.strictEqual(M.prune(), 1);
  assert.deepStrictEqual(q('SELECT week FROM mx_std').all().map((r) => r.week), [recent]);
});
