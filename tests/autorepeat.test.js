'use strict';
// Schedules › Auto repeat (Nov 16): the manager's repeating week fills the next week each Saturday (never sooner), only on days
// nobody has planned, published, with the usual notices. Changing a repeated day changes just that day unless the manager asks
// for the repeating week too.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const add = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return dayOf(d); };
const DAY = 864e5, BASE = +process.env.CREWDESK_CLOCK_OFFSET || 0, idx = (new Date().getDay() + 6) % 7;   // today, Monday = 0
// a server whose "today" is a given weekday of this week (10am Chicago), and that week's Monday
async function serverOn(dow) {
  const shift = dow - idx, srv = await startServer({ CREWDESK_CLOCK_OFFSET: String(BASE + shift * DAY) });
  return { srv, mon: add(dayOf(new Date()), -idx) };
}
async function setUp(srv) {
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule';
  assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { schedules: true })).status, 200);
  // no company holidays, so these tests fill the same days in any week of the year (the holiday test adds its own)
  for (const h of (await W.admin.get('/api/holidays')).json.holidays) assert.strictEqual((await W.admin.del('/api/admin/holidays/' + h.id)).status, 200);
  return { W, A, base };
}
const shift = (start, end) => ({ start, end, blocks: [] });

test('auto repeat on a Saturday', async (t) => {
  const { srv, mon } = await serverOn(5); t.after(() => srv.stop());
  const { W, base } = await setUp(srv), next = add(mon, 7), db = () => new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
  const L = W.ids.lani, J = W.ids.jake;

  await t.test('only the manager turns it on, and only with a planned week', async () => {
    for (const who of ['lani', 'dina', 'admin', 'max']) assert.strictEqual((await W[who].put(base + '/repeat', { on: true, week: mon })).status, 403, who);
    assert.match((await W.tay.put(base + '/repeat', { on: true, week: mon })).json.error, /Plan this week first/);
  });

  await t.test('turned on on a Saturday: next week fills right away, around what was planned ahead', async () => {
    for (let i = 0; i < 5; i++) { await W.tay.put(base + '/day', { userId: L, day: add(mon, i), ...shift(480, 1020) }); await W.tay.put(base + '/day', { userId: J, day: add(mon, i), ...shift(540, 1080) }); }
    await W.tay.put(base + '/day', { userId: L, day: add(mon, 5), off: true });
    await W.tay.post(base + '/publish', { week: mon });
    await W.tay.put(base + '/day', { userId: J, day: add(next, 1), ...shift(600, 1140) });   // planned ahead by hand, not published
    const r = await W.tay.put(base + '/repeat', { on: true, week: mon }); assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.repeat.on, true); assert.strictEqual(r.json.repeat.people, 2);
    const g = (await W.tay.get(base + '?week=' + next)).json;
    assert.strictEqual(g.published, true, 'published by itself');
    assert.deepStrictEqual(Object.keys(g.pub[L]).sort(), [0, 1, 2, 3, 4, 5].map((i) => add(next, i)), 'Lani: Monday–Friday and her Saturday off');
    assert.strictEqual(g.pub[L][add(next, 5)].off, true);
    assert.strictEqual(g.draft[J][add(next, 1)].start, 600, 'what the manager planned ahead stays');
    assert.ok(!g.pub[J][add(next, 1)], 'and isn’t published for them');
    assert.strictEqual(g.pub[J][add(next, 0)].start, 540);
    assert.strictEqual(g.auto[L][add(next, 2)], true, 'repeated days are marked');
    assert.ok(!(g.auto[J] || {})[add(next, 1)]);
    assert.strictEqual(g.repeat.next, add(next, 7), 'the week after is next'); assert.strictEqual(g.repeat.fillsOn, add(next, 5));
  });

  await t.test('agents see it as a published week, with the usual note and calendar', async () => {
    const m = (await W.lani.get(base + '?week=' + next)).json;
    assert.strictEqual(m.published, true); assert.strictEqual(m.mine[add(next, 0)].start, 480);
    assert.ok(!('auto' in m) && !('repeat' in m), 'agents never get the repeating week');
    const n = (await W.lani.get('/api/schedules/notices')).json.notices; assert.ok(n.some((x) => x.week === next), 'a note on Home');
    const ev = db(); try { assert.ok(ev.prepare("SELECT COUNT(*) c FROM cal_events WHERE user_id=? AND source LIKE 'schedule:%' AND date>=?").get(L, next).c >= 5, 'shifts in her calendar'); } finally { ev.close(); }
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
    assert.ok(!/480|1020/.test(log.match(/schedule\.repeat[^}]*}/g) ? log.match(/schedule\.repeat[^}]*}/g).join() : ''), 'no shifts in the log');
  });

  await t.test('changing a repeated day: just that day by default', async () => {
    assert.strictEqual((await W.tay.put(base + '/day', { userId: L, day: add(next, 2), ...shift(600, 1140) })).status, 200);
    const g = (await W.tay.get(base + '?week=' + next)).json;
    assert.ok(!(g.auto[L] || {})[add(next, 2)], 'no longer a repeated day'); assert.strictEqual(g.dirty, true);
    const rp = db(); try { assert.strictEqual(rp.prepare('SELECT start FROM sc_repeat WHERE user_id=? AND dow=2').get(L).start, 480, 'the repeating week is unchanged'); } finally { rp.close(); }
  });

  await t.test('or the repeating week too, which only the manager can ask for', async () => {
    assert.strictEqual((await W.dina.put(base + '/day', { userId: L, day: add(next, 3), ...shift(420, 960), repeat: true })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/day', { userId: L, day: add(next, 3), ...shift(420, 960), repeat: true })).status, 200);
    assert.strictEqual((await W.tay.put(base + '/day', { userId: L, day: add(next, 4), clear: true, repeat: true })).status, 200);
    const rp = db(); try {
      assert.strictEqual(rp.prepare('SELECT start FROM sc_repeat WHERE user_id=? AND dow=3').get(L).start, 420);
      assert.strictEqual(rp.prepare('SELECT 1 FROM sc_repeat WHERE user_id=? AND dow=4').get(L), undefined, 'cleared from the repeating week');
    } finally { rp.close(); }
  });

  await t.test('a week fills once: a cleared repeated day doesn’t come back', async () => {
    await W.tay.put(base + '/day', { userId: J, day: add(next, 3), clear: true }); await W.tay.post(base + '/publish', { week: next });
    const g = (await W.tay.get(base + '?week=' + next)).json;
    assert.ok(!g.pub[J][add(next, 3)] && !g.draft[J][add(next, 3)]);
  });

  await t.test('turning it off keeps filled weeks; Undo brings it back as it was', async () => {
    assert.strictEqual((await W.tay.put(base + '/repeat', { on: false })).json.repeat.on, false);
    assert.strictEqual((await W.tay.get(base + '?week=' + next)).json.pub[L][add(next, 0)].start, 480);
    const r = (await W.tay.put(base + '/repeat', { on: true, keep: true })).json.repeat;
    assert.strictEqual(r.on, true); assert.strictEqual(r.from, mon); assert.strictEqual(r.next, add(next, 7));
    const rp = db(); try { assert.strictEqual(rp.prepare('SELECT start FROM sc_repeat WHERE user_id=? AND dow=3').get(L).start, 420, 'kept its changes'); } finally { rp.close(); }
  });

});

test('auto repeat on a weekday: next week waits for Saturday', async (t) => {
  const { srv, mon } = await serverOn(2); t.after(() => srv.stop());
  const { W, base } = await setUp(srv), next = add(mon, 7), L = W.ids.lani;
  for (let i = 0; i < 5; i++) await W.tay.put(base + '/day', { userId: L, day: add(mon, i), ...shift(480, 1020) });
  const r = (await W.tay.put(base + '/repeat', { on: true, week: mon })).json.repeat;
  assert.strictEqual(r.next, next); assert.strictEqual(r.fillsOn, add(mon, 5), 'fills on Saturday');
  const g = (await W.tay.get(base + '?week=' + next)).json;
  assert.deepStrictEqual(g.pub, {}); assert.deepStrictEqual(g.draft, {}); assert.strictEqual(g.published, false);
  const cur = (await W.tay.get(base + '?week=' + mon)).json;
  assert.deepStrictEqual(Object.keys(cur.auto), [], 'this week isn’t touched either');
});

test('auto repeat leaves company holidays empty', async (t) => {
  const { srv, mon } = await serverOn(5); t.after(() => srv.stop());
  const { W, base } = await setUp(srv), next = add(mon, 7), L = W.ids.lani, hol = add(next, 3);   // next Thursday
  assert.strictEqual((await W.admin.post('/api/admin/holidays', { name: 'Founders Day', kind: 'once', date: hol, hours: 8 })).status, 200);
  for (let i = 0; i < 5; i++) await W.tay.put(base + '/day', { userId: L, day: add(mon, i), ...shift(480, 1020) });
  await W.tay.post(base + '/publish', { week: mon });
  assert.strictEqual((await W.tay.put(base + '/repeat', { on: true, week: mon })).status, 200);
  const g = (await W.tay.get(base + '?week=' + next)).json;
  assert.deepStrictEqual(Object.keys(g.pub[L]).sort(), [0, 1, 2, 4].map((i) => add(next, i)), 'Monday to Friday, without the holiday');
  assert.ok(!(g.draft[L] || {})[hol], 'nothing in the draft either');
  assert.deepStrictEqual(g.holidays, { [hol]: 'Founders Day' }, 'the grid names the holiday');
  assert.deepStrictEqual((await W.tay.get(base + '?week=' + mon)).json.holidays, {}, 'none this week');
  // the manager can still plan the holiday by hand
  assert.strictEqual((await W.tay.put(base + '/day', { userId: L, day: hol, ...shift(480, 720) })).status, 200);
  assert.strictEqual((await W.tay.get(base + '?week=' + next)).json.draft[L][hol].start, 480);
  assert.ok(!('holidays' in (await W.lani.get(base + '?week=' + next)).json), 'the agent’s own week is unchanged');
});
