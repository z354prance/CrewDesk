'use strict';
// Team status › History › day by day: each day as a timeline of status changes (what, from when, for how long).
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('a day in status history is a timeline of changes, in order, with how long each lasted', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/status';
  assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { status: true })).status, 200);
  const types = (await W.lani.get('/api/status/me')).json.types, T = (n) => types.find((x) => x.name === n).id, name = (id) => types.find((x) => x.id === id).name;
  // a morning for Lani, written into the log: Offline before she starts and after she leaves, and a gap in the middle
  const d0 = new Date(); d0.setHours(0, 0, 0, 0); const at = (h, m) => { const d = new Date(d0); d.setHours(h, m, 0, 0); return d.getTime(); };   // the clock time, so the day the clocks change works too
  const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); db.exec('PRAGMA busy_timeout=5000');
  try {
    db.prepare('DELETE FROM st_log WHERE user_id=?').run(W.ids.lani);
    const rows = [[0, 0, 'Offline'], [7, 0, 'Available'], [8, 30, 'Break'], [8, 45, 'Available'], [9, 0, 'Available'], [9, 10, 'Offline'], [9, 25, 'Available'], [9, 40, 'Lunch'], [9, 55, 'Offline']];
    rows.forEach(([h, m, n], i) => { const nx = rows[i + 1]; db.prepare('INSERT INTO st_log(user_id,team_id,type_id,from_at,to_at) VALUES(?,?,?,?,?)').run(W.ids.lani, A, T(n), at(h, m), nx ? at(nx[0], nx[1]) : null); });
  } finally { db.close(); }
  const dayOf = (h) => h.days[h.days.length - 1];
  const mgr = (await W.tay.get(base + '/history?range=day&person=' + W.ids.lani)).json, spans = dayOf(mgr).spans;
  assert.deepEqual(spans.map((s) => [name(s.id), (s.to - s.from) / 60e3]), [['Available', 90], ['Break', 15], ['Available', 25], ['Offline', 15], ['Available', 15], ['Lunch', 15]],
    'in order; the same status twice in a row is one stretch; Offline stays only in the middle');
  assert.equal(spans[0].from, at(7, 0)); assert.ok(spans.every((s) => !s.open), 'she’s Offline now, so nothing is still running');
  assert.equal(dayOf(mgr).by.reduce((n, x) => n + x.ms, 0), 160 * 60e3, 'the totals are unchanged');

  await t.test('the status they’re still on is marked, and runs to now', async () => {
    assert.equal((await W.lani.put('/api/status/me', { typeId: T('Available') })).status, 200);
    const s = dayOf((await W.lani.get(base + '/history?range=day')).json).spans, last = s[s.length - 1];
    assert.equal(name(last.id), 'Available'); assert.equal(last.open, true); assert.ok(last.to <= Date.now() + 1000);
    assert.equal(name(s[s.length - 2].id), 'Offline', 'the Offline before it is now a gap in the day');
  });

  await t.test('only for the people who already see that person’s days', async () => {
    assert.ok(dayOf((await W.dina.get(base + '/history?range=day&person=' + W.ids.lani)).json).spans.length, 'the director');
    const jake = (await W.jake.get(base + '/history?range=day&person=' + W.ids.lani)).json;
    assert.deepEqual(jake.people.map((p) => p.name), ['Jake P']); assert.deepEqual(dayOf(jake).spans, [], 'a teammate only ever gets their own (empty) day');
    for (const c of [W.admin, W.max, W.olive]) assert.equal((await c.get(base + '/history?range=day&person=' + W.ids.lani)).status, 403);
  });
});
