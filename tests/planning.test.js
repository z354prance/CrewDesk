'use strict';
// Spreading lunches and breaks in Schedules, time off that starts at the shift's hours, and earlier weeks in Team status history.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const monday = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; })();
const dayN = (n) => { const d = new Date(monday); d.setDate(d.getDate() + n); return dayOf(d); };
const overlap = (a, b) => a.start < b.end && b.start < a.end;

test('planning', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule', wk = dayN(7), d1 = dayN(7), d2 = dayN(8);
  await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
  await W.tay.get('/api/teams/' + A + '/status');   // the team's statuses (Available, Break, Lunch…) are made the first time it's opened
  const types = (await W.tay.get(base + '?week=' + wk)).json.types, T = (n) => types.find((x) => x.name === n).id;
  const shift = (u, day, blocks) => W.tay.put(base + '/day', { userId: W.ids[u], day, start: 480, end: 990, blocks: blocks || [{ type: T('Available'), start: 480, end: 990 }] });

  await t.test('Spread breaks: a lunch and two breaks in each shift, never everyone off at once', async () => {
    for (const u of ['lani', 'jake']) { await shift(u, d1); await shift(u, d2); }
    const body = { week: wk, days: [d1, d2], lunch: 30, brk: 15, breaks: 2 };
    for (const c of [W.lani, W.dina, W.max, W.admin]) assert.strictEqual((await c.post(base + '/spread', body)).status, 403, 'only the team’s manager changes the schedule');
    const r = (await W.tay.post(base + '/spread', body)).json;
    assert.strictEqual(r.changed, 4); assert.strictEqual(r.people, 2); assert.strictEqual(r.before.length, 4);
    const m = (await W.tay.get(base + '?week=' + wk)).json;
    for (const day of [d1, d2]) {
      const offs = {};
      for (const u of ['lani', 'jake']) {
        const x = m.draft[W.ids[u]][day], l = x.blocks.filter((k) => k.type === T('Lunch')), b = x.blocks.filter((k) => k.type === T('Break'));
        assert.strictEqual(l.length, 1); assert.strictEqual(l[0].end - l[0].start, 30);
        assert.strictEqual(b.length, 2); assert.ok(b.every((k) => k.end - k.start === 15));
        assert.ok(b[0].end <= l[0].start && b[1].start >= l[0].end, 'one break before lunch, one after');
        assert.ok(x.blocks.every((k) => k.start >= 480 && k.end <= 990), 'inside the shift');
        offs[u] = l.concat(b);
      }
      for (const a of offs.lani) for (const b of offs.jake) assert.ok(!overlap(a, b), 'Lani and Jake are never off at the same time');
    }
    assert.deepStrictEqual(m.pub, {}, 'the draft only: nothing published');
    assert.strictEqual(m.breakLengths.break, 15);
  });

  await t.test('running it again keeps what’s there; Undo puts the days back', async () => {
    const again = (await W.tay.post(base + '/spread', { week: wk, days: [d1], lunch: 30, brk: 15, breaks: 2 })).json;
    assert.strictEqual(again.changed, 0, 'everyone already has their lunch and breaks');
    const redo = (await W.tay.post(base + '/spread', { week: wk, days: [d1], lunch: 60, brk: 15, breaks: 1, replace: true })).json;
    assert.strictEqual(redo.changed, 2);
    const x = (await W.tay.get(base + '?week=' + wk)).json.draft[W.ids.lani][d1];
    assert.strictEqual(x.blocks.filter((k) => k.type === T('Lunch'))[0].end - x.blocks.filter((k) => k.type === T('Lunch'))[0].start, 60);
    assert.strictEqual(x.blocks.filter((k) => k.type === T('Break')).length, 1);
    assert.strictEqual((await W.lani.post(base + '/restore', { rows: redo.before })).status, 403);
    assert.strictEqual((await W.tay.post(base + '/restore', { rows: redo.before })).json.restored, 2);
    const y = (await W.tay.get(base + '?week=' + wk)).json.draft[W.ids.lani][d1];
    assert.strictEqual(y.blocks.filter((k) => k.type === T('Break')).length, 2, 'back as it was');
    assert.match((await W.tay.post(base + '/spread', { week: wk, days: [d1], lunch: 0, brk: 15, breaks: 0 })).json.error, /lunch or breaks/);
    assert.match((await W.tay.post(base + '/spread', { week: wk, days: [], lunch: 30, brk: 15, breaks: 2 })).json.error, /at least one day/);
  });

  await t.test('a short shift gets one break and no lunch', async () => {
    await W.tay.put(base + '/day', { userId: W.ids.lani, day: dayN(9), start: 480, end: 720, blocks: [] });
    await W.tay.post(base + '/spread', { week: wk, days: [dayN(9)], lunch: 30, brk: 15, breaks: 2 });
    const x = (await W.tay.get(base + '?week=' + wk)).json.draft[W.ids.lani][dayN(9)];
    assert.deepStrictEqual(x.blocks.map((k) => k.type), [T('Break')]);
  });

  await t.test('time off: the hours of the published shift (lunch not counted), only for the agent and their leads', async () => {
    await W.tay.put(base + '/day', { userId: W.ids.lani, day: d1, start: 480, end: 990, blocks: [{ type: T('Available'), start: 480, end: 720 }, { type: T('Lunch'), start: 720, end: 750 }, { type: T('Available'), start: 750, end: 990 }] });
    await W.tay.put(base + '/day', { userId: W.ids.lani, day: d2, off: true });
    const url = (pid) => '/api/people/' + pid + '/shifts?from=' + d1 + '&to=' + d2;
    assert.deepStrictEqual((await W.lani.get(url(W.ids.laniPerson))).json.days, {}, 'nothing until it’s published');
    await W.tay.post(base + '/publish', { week: wk });
    const want = { [d1]: 8, [d2]: 0 };
    assert.deepStrictEqual((await W.lani.get(url(W.ids.laniPerson))).json.days, want, 'their own');
    assert.deepStrictEqual((await W.tay.get(url(W.ids.laniPerson))).json.days, want, 'their manager');
    assert.deepStrictEqual((await W.dina.get(url(W.ids.laniPerson))).json.days, want, 'their director');
    assert.strictEqual((await W.jake.get(url(W.ids.laniPerson))).status, 403, 'not a teammate');
    for (const c of [W.olive, W.max, W.admin]) assert.strictEqual((await c.get(url(W.ids.laniPerson))).status, 403);
    await W.dina.post('/api/director/teams', { name: 'Team C', ownerId: W.ids.max });   // Max manages a team in the department, so he can cover Team A
    assert.strictEqual((await W.tay.post('/api/teams/' + A + '/shares', { userId: W.ids.max, level: 'full', until: null })).status, 200);
    assert.strictEqual((await W.max.get('/api/teams/' + A)).status, 200, 'Max covers the team');
    assert.deepStrictEqual((await W.max.get(url(W.ids.laniPerson))).json.days, {}, 'a manager covering never gets the schedule');
    assert.strictEqual((await W.lani.get('/api/people/' + W.ids.laniPerson + '/shifts?from=' + d2 + '&to=' + d1)).status, 400);
    await W.tay.put('/api/teams/' + A + '/modules', { schedules: false });
    assert.deepStrictEqual((await W.lani.get(url(W.ids.laniPerson))).json.days, {}, 'Schedules off: nothing');
    await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
  });

  await t.test('Team status history: earlier weeks', async () => {
    const h = '/api/teams/' + A + '/status/history?range=week';
    const now = (await W.tay.get(h)).json, last = (await W.tay.get(h + '&back=1')).json;
    assert.strictEqual(now.back, 0); assert.strictEqual(last.back, 1);
    assert.strictEqual(dayOf(new Date(now.from)), dayN(0)); assert.strictEqual(dayOf(new Date(last.from)), dayN(-7), 'the Monday before (whatever the clocks did)');
    assert.strictEqual(last.to, now.from, 'ends where this week starts');
    assert.strictEqual((await W.tay.get(h + '&back=500')).json.back, 56, 'a year back at most');
    const mine = (await W.lani.get(h + '&back=1')).json; assert.strictEqual(mine.mine, true); assert.ok(mine.people.every((p) => p.name === 'Lani K'), 'an agent sees only their own');
    for (const c of [W.olive, W.admin]) assert.strictEqual((await c.get(h + '&back=1')).status, 403);
  });
});
