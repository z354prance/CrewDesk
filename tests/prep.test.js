'use strict';
// The 1x1 prep view (crewdesk278): a manager's page of what's happened since their last 1x1 with an agent. The agent's own
// manager, and the director read-only; never the agent, another manager (even one the team is shared with), teammates or
// admins, and never a director's 1x1 with a manager. Only what's new since the last 1x1. Time over Break and Lunch limits
// only once the team's manager turns it on. Opening it logs nothing.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

test('1x1 prep', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept, I = W.ids;
  const sql = (s, ...a) => { const d = new DatabaseSync(path.join(srv.dir, 'absence.db')); try { return s.trim().toUpperCase().startsWith('SELECT') ? d.prepare(s).all(...a) : d.prepare(s).run(...a); } finally { d.close(); } };
  const NOW = Date.now() + Number(process.env.CREWDESK_CLOCK_OFFSET || 0), H = 36e5;
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, P = '/api/oneones/' + th + '/prep';

  // the last 1x1: ten days ago. An older CARE review, and one since.
  await W.tay.put('/api/oneones/' + th + '/day', { date: day(-10), html: '<p>Talked about billing.</p>' });
  const care = (date, lv) => W.tay.put('/api/oneones/' + th + '/care', { date, kind: 'call', done: true, letters: { c: { level: lv[0] }, a: { level: lv[1] }, r: { level: lv[2] }, e: { level: lv[3] } } });
  assert.equal((await care(day(-12), [3, 3, 3, 3])).status, 200); assert.equal((await care(day(-2), [3, 1, 2, 3])).status, 200);
  await W.tay.post('/api/oneones/' + th + '/followups', { text: 'Shadow a billing call' });
  const fu2 = (await W.tay.post('/api/oneones/' + th + '/followups', { text: 'Read the refund guide' })).json.followups.find((f) => f.text === 'Read the refund guide');
  await W.tay.patch('/api/oneones/' + th + '/followups/' + fu2.id, { done: true });
  const g = (await W.tay.post('/api/oneones/' + th + '/goals', { title: 'Handle billing calls alone', due: day(3) })).json.goals[0];
  await W.tay.post('/api/oneones/' + th + '/goals/' + g.id + '/notes', { text: 'Two in a row without help' });

  await t.test('who opens it: the agent’s own manager, and the director read-only', async () => {
    const m = await W.tay.get(P); assert.equal(m.status, 200, m.text); assert.equal(m.json.write, true); assert.equal(m.json.agent.name, 'Jake P');
    const d = await W.dina.get(P); assert.equal(d.status, 200); assert.equal(d.json.write, false); assert.equal(d.json.canSettings, false);
    for (const c of [W.jake, W.lani, W.max, W.olive, W.admin]) assert.equal((await c.get(P)).status, 403);
  });

  await t.test('a manager the team is shared with doesn’t get it', async () => {
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: D });
    const r = await W.tay.post('/api/teams/' + A + '/shares', { userId: I.max, level: 'full' });
    assert.ok([200, 201].includes(r.status), r.text);
    assert.equal((await W.max.get(P)).status, 403);
  });

  await t.test('only what’s new since the last 1x1', async () => {
    const p = (await W.tay.get(P)).json;
    assert.equal(p.last, day(-10)); assert.equal(p.from, day(-10));
    assert.deepEqual(p.followups.open.map((f) => f.text), ['Shadow a billing call']); assert.deepEqual(p.followups.done.map((f) => f.text), ['Read the refund guide']);
    assert.deepEqual(p.goals.map((x) => [x.title, x.due, x.soon, x.late, x.note && x.note.text]), [['Handle billing calls alone', day(3), true, false, 'Two in a row without help']]);
    assert.deepEqual(p.care.map((r) => [r.date, r.final, r.low && r.low.key, r.low && r.low.level]), [[day(-2), 2.25, 'A', 1]], 'not the review from before the last 1x1');
    assert.equal(p.overlimits, null, 'off until the manager turns it on'); assert.equal(p.metrics, null); assert.equal(p.anniversary, null); assert.deepEqual(p.crosstrain, []);
    assert.equal(p.agent.personId, I.jakePerson, 'the browser works out attendance from the record the same people read');
  });

  await t.test('Crosstrain levels set since, a work anniversary, the latest metrics week', async () => {
    const sk = (await W.dina.post('/api/crosstrain/' + D + '/skills', { name: 'Billing' })).json.id;
    assert.equal((await W.tay.put('/api/crosstrain/skills/' + sk + '/people/' + I.jakePerson, { level: 2 })).status, 200);
    const yr = +day(0).slice(0, 4) - 3, md = day(12).slice(5); assert.equal((await W.tay.put('/api/cards/started/' + I.jake, { started: yr + '-' + md })).status, 200);
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { metrics: true })).status, 200);
    const wk = (n) => day(-7 * n - 14);
    for (const [n, d] of [[0, { tasks_completed: 112, tasks_per_agent_per_day: 22.4, median_minutes_to_complete: 14 }], [1, { tasks_completed: 98, tasks_per_agent_per_day: 19.6, median_minutes_to_complete: 16 }]]) {
      sql("INSERT INTO mx_weeks(team_id,week,kind,wto,filled,at) VALUES(?,?,'agents',?,1,?)", A, wk(n), wk(n), NOW);
      sql('INSERT INTO mx_rows(team_id,week,rkey,person_id,data) VALUES(?,?,?,?,?)', A, wk(n), 'p' + I.jakePerson, I.jakePerson, JSON.stringify(d));
    }
    const p = (await W.tay.get(P)).json;
    assert.deepEqual(p.crosstrain.map((x) => [x.skill, x.level]), [['Billing', 'Trained']]);
    assert.deepEqual(p.anniversary, { on: day(12), years: 3 });
    assert.deepEqual([p.metrics.week, p.metrics.cur.tasks, p.metrics.prev.tpd], [wk(0), 112, 19.6]);
    const dd = (await W.dina.get(P)).json; assert.deepEqual(dd.metrics, p.metrics, 'the director reads it too');
  });

  await t.test('time over Break and Lunch limits: only once the team’s manager turns it on', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { status: true })).status, 200);
    await W.jake.get('/api/teams/' + A + '/status');   // (the board sets up its statuses the first time it's opened)
    const ty = (base) => sql('SELECT id FROM st_types WHERE team_id=? AND base=?', A, base)[0].id;
    const at = NOW - 2 * 24 * H;
    sql('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)', I.jake, A, ty('lunch'), at, at + 45 * 60e3);
    sql('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)', I.jake, A, ty('break'), at + 3 * H, at + 3 * H + 10 * 60e3);
    sql('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)', I.jake, A, ty('lunch'), NOW - 20 * 24 * H, NOW - 20 * 24 * H + 50 * 60e3);
    assert.equal((await W.tay.get(P)).json.canSettings, true); assert.equal((await W.tay.get(P)).json.overlimits, null);
    for (const c of [W.dina, W.jake, W.max, W.admin]) assert.equal((await c.put(P + '/settings', { overlimits: true })).status, 403);
    assert.equal((await W.tay.put(P + '/settings', { overlimits: 'yes' })).status, 400);
    assert.equal((await W.tay.put(P + '/settings', { overlimits: true })).status, 200);
    const p = (await W.tay.get(P)).json;
    assert.deepEqual(p.overlimits.map((o) => [o.kind, o.mins, o.limit]), [['Lunch', 45, 30]], 'the 10-minute break is under its limit; the long lunch was before the last 1x1');
    assert.deepEqual((await W.dina.get(P)).json.overlimits, p.overlimits, 'the director reads it once it’s on');
    await W.tay.put(P + '/settings', { overlimits: false }); assert.equal((await W.tay.get(P)).json.overlimits, null);
  });

  await t.test('no 1x1 yet: the last 30 days; never a director’s 1x1 with a manager', async () => {
    const th2 = (await W.tay.post('/api/oneones', { agentId: I.lani })).json.id, p = (await W.tay.get('/api/oneones/' + th2 + '/prep')).json;
    assert.equal(p.last, null); assert.equal(p.from, day(-30));
    const peer = (await W.dina.post('/api/oneones', { agentId: I.tay })).json.id;
    assert.ok(peer);
    for (const c of [W.dina, W.tay]) assert.equal((await c.get('/api/oneones/' + peer + '/prep')).status, 403);
  });

  await t.test('opening it logs nothing; only the setting is logged', async () => {
    const acts = sql("SELECT action FROM audit WHERE action LIKE 'prep.%'").map((r) => r.action);
    assert.deepEqual([...new Set(acts)], ['prep.settings']);
  });
});
