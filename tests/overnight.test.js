'use strict';
// Overnight shifts (decided Nov 13): an end time at or before the start is the next morning. Stored on the day the shift
// starts (minutes past 1440), up to 16 hours, all its hours counted on that day; Team status, late starts, the Calendar,
// scheduled vs actual and the time-off hours follow it past midnight.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const dayN = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dayOf(d); };
const today = dayN(0), yesterday = dayN(-1), tomorrow = dayN(1);   // the tests' clock: 10am Chicago
// real hours from 8pm last night: 16 to noon and 14 to 10am, an hour off on the two clock-change nights of the year
const at = (day, h) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, h).getTime(); };
const TO_NOON = (at(today, 12) - at(yesterday, 20)) / 3600e3, TO_TEN = (at(today, 10) - at(yesterday, 20)) / 3600e3;

test('overnight shifts', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule';
  await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
  await W.tay.post('/api/teams/' + A + '/status/types', { name: 'Builds', color: '#2F5BEA' });
  const types = (await W.tay.get(base + '?week=' + today)).json.types, T = (n) => types.find((x) => x.name === n).id;
  const put = (o) => W.tay.put(base + '/day', o), draft = async (uid, day) => ((await W.tay.get(base + '?week=' + day)).json.draft[uid] || {})[day];

  await t.test('an end time before the start is the next morning; blocks after midnight too', async () => {
    const r = await put({ userId: W.ids.lani, day: tomorrow, start: 1320, end: 360, blocks: [{ type: T('Builds'), start: 1320, end: 120 }, { type: T('Lunch'), start: 120, end: 150 }, { type: T('Builds'), start: 150, end: 360 }] });
    assert.strictEqual(r.status, 200, r.text);
    const d = await draft(W.ids.lani, tomorrow);
    assert.deepStrictEqual([d.start, d.end], [1320, 1800], '10pm–6am, kept on the day it starts');
    assert.deepStrictEqual(d.blocks.map((k) => [k.start, k.end]), [[1320, 1560], [1560, 1590], [1590, 1800]]);
  });

  await t.test('up to 16 hours once it runs past midnight; same-day shifts as before', async () => {
    assert.match((await put({ userId: W.ids.lani, day: tomorrow, start: 1200, end: 780, blocks: [] })).json.error, /16 hours/, '8pm–1pm is 17 hours');
    assert.match((await put({ userId: W.ids.lani, day: tomorrow, start: 600, end: 600, blocks: [] })).json.error, /16 hours/);
    assert.strictEqual((await put({ userId: W.ids.jake, day: tomorrow, start: 0, end: 1440, blocks: [] })).status, 200, 'an all-day shift is still fine');
    assert.match((await put({ userId: W.ids.lani, day: tomorrow, start: 1320, end: 360, blocks: [{ type: T('Builds'), start: 360, end: 420 }] })).json.error, /fit inside/);
  });

  await t.test('last night’s shift: Team status, late starts, the Calendar, hours and adherence follow it', async () => {
    // 8pm yesterday to noon today (16 hours): at 10am she's still on it
    assert.strictEqual((await put({ userId: W.ids.lani, day: yesterday, start: 1200, end: 720, blocks: [{ type: T('Builds'), start: 1200, end: 2160 }] })).status, 200);
    for (const wk of new Set([yesterday, today])) assert.strictEqual((await W.tay.post(base + '/publish', { week: wk })).status, 200);
    const p = (await W.tay.get('/api/teams/' + A + '/status')).json.people.find((x) => x.name === 'Lani K');
    assert.strictEqual(p.scheduled.name, 'Builds', 'scheduled for Builds right now, on last night’s shift'); assert.match(p.scheduled.label, /until 12pm/);
    assert.ok((await W.tay.get('/api/schedules/late')).json.late.some((x) => x.name === 'Lani K'), 'still Offline since 8pm: not started');
    const ev = (await W.lani.get('/api/cal?from=' + yesterday + '&to=' + today)).json.events.find((e) => e.title === 'Work shift');
    assert.deepStrictEqual([ev.date, ev.start_time, ev.end_time], [yesterday, '20:00', '12:00'], 'one event, into the next day');
    const h = (await W.tay.get('/api/people/' + W.ids.laniPerson + '/shifts?from=' + yesterday + '&to=' + today)).json.days;
    assert.strictEqual(h[yesterday], TO_NOON, 'all 16 hours on the day it starts'); assert.strictEqual(h[today], undefined);
    const a = (await W.tay.get(base + '/adherence?range=day&day=' + yesterday)).json.people.find((x) => x.name === 'Lani K');
    assert.ok(Math.abs(a.planned - TO_TEN * 3600e3) < 60e3, 'scheduled so far: 8pm to 10am');
    await W.lani.put('/api/status/me', { typeId: T('Builds') });
    assert.ok(!(await W.tay.get('/api/schedules/late')).json.late.some((x) => x.name === 'Lani K'), 'gone once she starts');
  });

  await t.test('Set to Offline starts at the end of a shift that has ended', async () => {
    await put({ userId: W.ids.jake, day: today, start: 300, end: 480, blocks: [] });   // 5am–8am, over by 10am
    await W.tay.post(base + '/publish', { week: today });
    const m = (await W.jake.get('/api/status/me')).json; await W.jake.put('/api/status/me', { typeId: m.types.find((x) => x.name === 'Available').id });
    const p = (await W.tay.get('/api/teams/' + A + '/status')).json.people.find((x) => x.name === 'Jake P');
    assert.strictEqual(new Date(p.force.shiftEnd).getHours(), 8);
  });
});
