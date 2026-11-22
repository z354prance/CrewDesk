'use strict';
// Checklists: everyone's own (planner data: owner-only, never in the audit log), with schedules.
// The tests run on a fixed clock: today at 10am Chicago.
const test = require('node:test'), assert = require('node:assert');
const path = require('node:path'), { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

test('checklists', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const sql = (fn) => { const d = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return fn(d); } finally { d.close(); } };
  const all = async (c) => (await c.get('/api/checklists')).json, one = async (c, id) => (await all(c)).lists.find((l) => l.id === id);
  const today = (await all(W.jake)).today, dowToday = new Date(today + 'T00:00:00Z').getUTCDay();
  const add = async (c, name, sched, items) => (await c.post('/api/checklists', { name, sched, items })).json.list;

  await t.test('everyone has them, and only the owner ever reads or changes one', async () => {
    assert.equal(today, day(0));
    for (const c of [W.jake, W.tay, W.dina, W.admin]) assert.deepEqual((await all(c)).lists, []);
    const l = await add(W.jake, 'Opening', { kind: 'any' }, ['Check voicemail', 'Open the queue', '  ', 'Read the bulletin']);
    assert.deepEqual(l.items.map((i) => i.text), ['Check voicemail', 'Open the queue', 'Read the bulletin']); assert.equal(l.due, true);
    for (const c of [W.tay, W.dina, W.admin, W.lani, W.max]) {
      assert.deepEqual((await all(c)).lists, [], 'never in someone else’s list');
      assert.equal((await c.put('/api/checklists/' + l.id, { name: 'Mine now' })).status, 403);
      assert.equal((await c.post('/api/checklists/' + l.id + '/tick', { itemId: l.items[0].id, on: true })).status, 403);
      assert.equal((await c.post('/api/checklists/' + l.id + '/reset')).status, 403);
      assert.equal((await c.del('/api/checklists/' + l.id)).status, 403);
      assert.equal((await c.post('/api/checklists/' + l.id + '/restore')).status, 403);
    }
    assert.equal((await one(W.jake, l.id)).name, 'Opening');
    assert.equal((await add(W.admin, 'Admin’s own', { kind: 'any' }, ['Backups'])).total, 1, 'an admin has their own too');
    assert.equal((await W.jake.post('/api/checklists', { name: ' ', items: ['x'] })).status, 400);
  });

  await t.test('moving through a list, starting over, editing keeps ticks, delete with undo', async () => {
    const l = (await all(W.jake)).lists[0], tick = (i, on) => W.jake.post('/api/checklists/' + l.id + '/tick', { itemId: l.items[i].id, on });
    let v = (await tick(0, true)).json.list; assert.deepEqual([v.done, v.total, v.complete], [1, 3, false]);
    await tick(1, true); v = (await tick(2, true)).json.list; assert.equal(v.complete, true);
    v = (await tick(2, false)).json.list; assert.equal(v.done, 2);
    // reorder, rename one, add one: the two that stayed keep their ticks
    v = (await W.jake.put('/api/checklists/' + l.id, { items: ['Open the queue', 'Check voicemail', 'Read today’s bulletin', 'Coffee'] })).json.list;
    assert.deepEqual(v.items.map((i) => [i.text, i.done]), [['Open the queue', true], ['Check voicemail', true], ['Read today’s bulletin', false], ['Coffee', false]]);
    v = (await W.jake.post('/api/checklists/' + l.id + '/reset')).json.list; assert.equal(v.done, 0, 'start over');
    v = (await W.jake.post('/api/checklists/' + l.id + '/reset', { undo: true })).json.list; assert.equal(v.done, 2, 'undo brings the run back');
    v = (await W.jake.put('/api/checklists/' + l.id, { paused: true })).json.list; assert.deepEqual([v.paused, v.due], [true, false]);
    await W.jake.put('/api/checklists/' + l.id, { paused: false });
    assert.equal((await W.jake.del('/api/checklists/' + l.id)).status, 200); assert.equal(await one(W.jake, l.id), undefined);
    assert.equal((await W.jake.put('/api/checklists/' + l.id, { name: 'x' })).status, 404);
    assert.equal((await W.jake.post('/api/checklists/' + l.id + '/restore')).json.list.done, 2);
  });

  await t.test('schedules: weekdays, every other week, monthly, one time, start and end, due by', async () => {
    const on = await add(W.lani, 'Daily', { kind: 'days', days: [0, 1, 2, 3, 4, 5, 6], due: '09:00' }, ['A', 'B']);
    assert.deepEqual([on.due, on.late, on.streak], [true, true, 0], '10am is past 9am');
    assert.equal((await add(W.lani, 'Later', { kind: 'days', days: [dowToday], due: '17:30' }, ['A'])).late, false);
    const off = await add(W.lani, 'Not today', { kind: 'days', days: [(dowToday + 1) % 7] }, ['A']);
    assert.deepEqual([off.due, off.next], [false, day(1)]);
    assert.equal((await W.lani.post('/api/checklists/' + off.id + '/tick', { itemId: off.items[0].id, on: true })).status, 400, 'not for today');
    // every 2 weeks, anchored on its start: this week when it started today or two weeks ago, not when it started last week
    assert.equal((await add(W.lani, 'Biweekly', { kind: 'days', days: [dowToday], every: 2, start: day(-14) }, ['A'])).due, true);
    const alt = await add(W.lani, 'Other week', { kind: 'days', days: [dowToday], every: 2, start: day(-7) }, ['A']); assert.deepEqual([alt.due, alt.next], [false, day(7)]);
    assert.equal((await add(W.lani, 'Not started', { kind: 'days', days: [dowToday], start: day(7) }, ['A'])).due, false);
    const ended = await add(W.lani, 'Ended', { kind: 'days', days: [0, 1, 2, 3, 4, 5, 6], end: day(-1) }, ['A']); assert.deepEqual([ended.due, ended.ended], [false, true]);
    assert.equal((await add(W.lani, 'Monthly', { kind: 'month', dom: +today.slice(8) }, ['A'])).due, true);
    const last = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).getUTCDate();
    assert.equal((await add(W.lani, 'Month end', { kind: 'month', dom: 'last' }, ['A'])).due, +today.slice(8) === last);
    assert.equal((await add(W.lani, 'The 31st', { kind: 'month', dom: 31 }, ['A'])).due, +today.slice(8) === last, 'a short month uses its last day');
    // one time
    const soon = await add(W.lani, 'Trip', { kind: 'once', date: day(3) }, ['Pack']); assert.deepEqual([soon.due, soon.next], [false, day(3)]);
    const over = await add(W.lani, 'Overdue', { kind: 'once', date: day(-2) }, ['Do it']); assert.deepEqual([over.due, over.overdue, over.late], [true, true, true]);
    const done = (await W.lani.post('/api/checklists/' + over.id + '/tick', { itemId: over.items[0].id, on: true })).json.list; assert.deepEqual([done.complete, done.due, done.late, done.finished], [true, true, false, null], 'stays on Today the day it’s finished');
    sql((d) => d.prepare("UPDATE cl_ticks SET at=at-? WHERE period='once'").run(2 * 864e5));
    const fin = await one(W.lani, over.id); assert.deepEqual([fin.due, fin.finished], [false, day(-2)]);
    for (const bad of [{ kind: 'days', days: [] }, { kind: 'days', days: [1], every: 9 }, { kind: 'month', dom: 32 }, { kind: 'once', date: '2026-02-30' }, { kind: 'days', days: [1], due: '25:00' }, { kind: 'days', days: [1], start: day(3), end: day(1) }])
      assert.equal((await W.lani.post('/api/checklists', { name: 'Bad', sched: bad, items: ['A'] })).status, 400, JSON.stringify(bad));
  });

  await t.test('a repeating list starts each day unticked, with its history and a streak', async () => {
    const l = (await all(W.lani)).lists.find((x) => x.name === 'Daily'), ids = l.items.map((i) => i.id);
    sql((d) => { d.prepare('UPDATE cl_lists SET created_at=created_at-? WHERE id=?').run(10 * 864e5, l.id);
      const ins = d.prepare('INSERT INTO cl_ticks(item_id,period,at) VALUES(?,?,?)'); for (const n of [-1, -2]) for (const i of ids) ins.run(i, day(n), Date.now()); ins.run(ids[0], day(-3), Date.now()); });
    let v = await one(W.lani, l.id); assert.deepEqual([v.done, v.streak], [0, 2], 'yesterday’s ticks don’t carry over');
    assert.deepEqual(v.history.slice(-3).map((h) => [h.day, h.done]), [[day(-3), 1], [day(-2), 2], [day(-1), 2]]); assert.equal(v.history.length, 10, 'back to the day it was made');
    for (const i of ids) v = (await W.lani.post('/api/checklists/' + l.id + '/tick', { itemId: i, on: true })).json.list;
    assert.deepEqual([v.complete, v.late, v.streak, v.next], [true, false, 3, day(1)]);
  });

  await t.test('never in the audit log; in Download my data; gone with the account', async () => {
    const rows = sql((d) => d.prepare('SELECT * FROM audit').all()); assert.ok(!/checklist|voicemail|Opening|Daily/i.test(JSON.stringify(rows)));
    const ex = JSON.parse((await W.jake.get('/api/me/export')).text); assert.deepEqual(ex.checklists.map((c) => [c.name, c.schedule.kind, c.items.length]), [['Opening', 'any', 4]]);
    assert.ok(!JSON.stringify(JSON.parse((await W.tay.get('/api/me/export')).text).checklists).includes('Opening'));
  });
});
