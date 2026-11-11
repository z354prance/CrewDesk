'use strict';
// Schedules: the manager can let the team see the whole published schedule. Agents then see everyone's published week
// (never the draft) and their time off: pre-planned with its type and hours, anything else just "Off", never notes.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const monday = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; })();
const dayN = (n) => { const d = new Date(monday); d.setDate(d.getDate() + n); return dayOf(d); };

test('the team can see the schedule', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule', wk = dayN(0), d1 = dayN(1), d2 = dayN(2), d3 = dayN(3);
  await W.tay.put('/api/teams/' + A + '/modules', { schedules: true }); await W.tay.get('/api/teams/' + A + '/status/settings');
  // Lani and Jake each have a published Tuesday; Jake's Wednesday is only in the draft
  await W.tay.put(base + '/day', { userId: W.ids.lani, day: d1, start: 480, end: 1020, blocks: [] });
  await W.tay.put(base + '/day', { userId: W.ids.jake, day: d1, start: 540, end: 1080, blocks: [] });
  await W.tay.post(base + '/publish', { week: wk });
  await W.tay.put(base + '/day', { userId: W.ids.jake, day: d2, start: 600, end: 900, blocks: [] });
  // Jake's time off: PTO with a note, and a sick day
  await W.tay.post('/api/people/' + W.ids.jakePerson + '/entries', { date: d3, hours: 4, cat: 'planned', type: 'PTO', note: 'dentist downtown' });
  await W.tay.post('/api/people/' + W.ids.jakePerson + '/entries', { date: d2, hours: 8, cat: 'absent', type: 'Sick', note: 'flu' });

  await t.test('off to start: agents get only their own', async () => {
    const m = (await W.tay.get(base + '?week=' + wk)).json; assert.strictEqual(m.teamView, false);
    const l = (await W.lani.get(base + '?week=' + wk)).json; assert.strictEqual(l.whole, null); assert.ok(!JSON.stringify(l).includes('Jake'));
  });

  await t.test('only the team’s manager turns it on', async () => {
    for (const c of [W.lani, W.jake, W.dina, W.max, W.olive, W.admin]) assert.strictEqual((await c.put(base + '/teamview', { on: true })).status, 403);
    assert.strictEqual((await W.tay.put(base + '/teamview', { on: true })).json.teamView, true);
    assert.strictEqual((await W.tay.get(base + '?week=' + wk)).json.teamView, true);
    assert.strictEqual((await W.dina.get(base + '?week=' + wk)).json.teamView, true, 'the director sees it’s on');
  });

  await t.test('agents see everyone’s published week, never the draft', async () => {
    const w = (await W.lani.get(base + '?week=' + wk)).json.whole;
    assert.deepStrictEqual(w.agents.map((g) => g.name), ['Tay Rivers', 'Jake P', 'Lani K']);   // the manager's own row first (crewdesk171)
    assert.deepStrictEqual(w.agents.map((g) => !!g.mgr), [true, false, false]);
    assert.strictEqual(w.pub[W.ids.jake][d1].start, 540, 'Jake’s published Tuesday');
    assert.ok(!w.pub[W.ids.jake][d2], 'not his draft Wednesday');
    assert.strictEqual(w.pub[W.ids.lani][d1].start, 480, 'and her own');
    assert.ok(!('draft' in w), 'no draft at all');
  });

  await t.test('time off: pre-planned with type and hours, anything else just Off, never notes', async () => {
    const w = (await W.lani.get(base + '?week=' + wk)).json.whole, s = JSON.stringify(w);
    assert.deepStrictEqual(w.timeoff[W.ids.jake][d3], [{ planned: true, type: 'PTO', hours: 4 }]);
    assert.deepStrictEqual(w.timeoff[W.ids.jake][d2], [{ off: true }]);
    assert.ok(!s.includes('Sick') && !s.includes('flu') && !s.includes('dentist'), 'no sick type, no notes');
  });

  await t.test('never other teams, shares or admins', async () => {
    assert.strictEqual((await W.olive.get(base + '?week=' + wk)).status, 403);
    assert.strictEqual((await W.admin.get(base + '?week=' + wk)).status, 403);
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });   // shares go to managers in the same department
    assert.strictEqual((await W.tay.post('/api/teams/' + A + '/shares', { userId: W.ids.max, level: 'full', until: null })).status, 200);
    assert.strictEqual((await W.max.get(base + '?week=' + wk)).status, 403, 'a manager it’s shared with doesn’t get the schedule');
  });

  await t.test('turned off again: agents see only their own', async () => {
    await W.tay.put(base + '/teamview', { on: false });
    assert.strictEqual((await W.jake.get(base + '?week=' + wk)).json.whole, null);
  });

  await t.test('team backups carry it; the admin’s log never shows it', async () => {
    await W.tay.put(base + '/teamview', { on: true });
    assert.strictEqual((await W.tay.get('/api/teams/' + A + '/backup?parts=builds')).json.schedules.teamView, true);
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json.history).includes('schedule.'));
  });
});
