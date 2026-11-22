'use strict';
// Schedules, Nov 22:
//  - Auto repeat leaves a day with a full day of pre-planned time off empty (part of a day still gets the shift)
//  - the change history of a published week: what changed, when, by whom (a shadow labeled). The manager's and the
//    director's only
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const add = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return dayOf(d); };
const DAY = 864e5, BASE = +process.env.CREWDESK_CLOCK_OFFSET || 0, idx = (new Date().getDay() + 6) % 7;
const shift = (start, end, blocks) => ({ start, end, blocks: blocks || [] });

test('schedules: time off and auto repeat, change history', async (t) => {
  // a Saturday, so turning on auto repeat fills next week right away
  const srv = await startServer({ CREWDESK_CLOCK_OFFSET: String(BASE + (5 - idx) * DAY) }); t.after(() => srv.stop());
  const mon = add(dayOf(new Date()), -idx), next = add(mon, 7);
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule', L = W.ids.lani, J = W.ids.jake;
  assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { schedules: true, status: true })).status, 200);
  for (const h of (await W.admin.get('/api/holidays')).json.holidays) await W.admin.del('/api/admin/holidays/' + h.id);
  await W.jake.get('/api/teams/' + A + '/status');   // the board sets up its statuses (Lunch among them) the first time it's opened
  const lunch = (await W.tay.get(base + '?week=' + mon)).json.types.find((x) => x.base === 'lunch');

  await t.test('auto repeat skips a full day of pre-planned time off', async () => {
    for (let i = 0; i < 5; i++) for (const u of [L, J]) await W.tay.put(base + '/day', { userId: u, day: add(mon, i), ...shift(480, 1020, [{ type: lunch.id, start: 720, end: 780 }]) });
    // next week: Lani has 8 hours of Vacation on Tuesday (her shift is 8 hours of work: the hour of Lunch doesn't count),
    // Jake 4 hours on Tuesday
    assert.equal((await W.tay.post('/api/people/' + W.ids.laniPerson + '/entries', { date: add(next, 1), hours: 8, cat: 'planned', type: 'Vacation' })).status, 200);
    assert.equal((await W.tay.post('/api/people/' + W.ids.jakePerson + '/entries', { date: add(next, 1), hours: 4, cat: 'planned', type: 'Vacation' })).status, 200);
    assert.equal((await W.tay.put(base + '/repeat', { on: true, week: mon })).status, 200);
    const g = (await W.tay.get(base + '?week=' + next)).json;
    assert.ok(!g.pub[L][add(next, 1)] && !g.draft[L][add(next, 1)], 'a full day off stays empty');
    assert.equal(g.pub[L][add(next, 2)].start, 480, 'the other days fill');
    assert.equal(g.pub[J][add(next, 1)].start, 480, 'part of a day off still gets the shift');
  });

  await t.test('change history of a published week: the manager’s and director’s, a shadow labeled', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + L, { on: true, mods: { schedules: { level: 'write', drafts: false } } })).status, 200);
    assert.equal((await W.tay.post(base + '/publish', { week: mon })).status, 200);
    let h = (await W.tay.get(base + '/changes?week=' + mon)).json;
    assert.equal(h.groups.length, 1); assert.equal(h.groups[0].kind, 'first');
    // the shadow (Lani, read-write, no drafts) changes Jake's Friday and publishes
    assert.equal((await W.lani.put(base + '/day', { userId: J, day: add(mon, 4), ...shift(540, 1080) })).status, 200);
    assert.equal((await W.lani.post(base + '/publish', { week: mon })).status, 200);
    h = (await W.tay.get(base + '/changes?week=' + mon)).json;
    assert.equal(h.groups.length, 2); const g0 = h.groups[0];
    assert.equal(g0.kind, 'publish'); assert.equal(g0.byShadow, true);
    assert.equal(g0.items.length, 1); assert.equal(g0.items[0].day, add(mon, 4)); assert.equal(g0.items[0].before.start, 480); assert.equal(g0.items[0].after.start, 540); assert.equal(g0.items[0].shadow, true);
    assert.equal((await W.dina.get(base + '/changes?week=' + mon)).status, 200, 'the director reads it');
    for (const who of ['lani', 'jake', 'max', 'olive', 'admin']) assert.ok([403, 404].includes((await W[who].get(base + '/changes?week=' + mon)).status), who);
    assert.equal((await W.tay.get(base + '?week=' + mon)).json.history, true);
    // auto repeat's fill of next week is in next week's history
    const n = (await W.tay.get(base + '/changes?week=' + next)).json; assert.equal(n.groups[0].kind, 'repeat');
  });
});
