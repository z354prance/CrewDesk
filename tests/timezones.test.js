'use strict';
// Time zones in the planner: everyone sees their calendar in their own zone, events keep the moment they were made for,
// and calendar files and phones get each event's zone.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('time zones in the planner', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), L = W.lani, get = async (d) => (await L.get('/api/cal?from=' + d + '&to=' + d)).json.events;
  let id;

  await t.test('an event is made in your own zone, and moves when your zone changes', async () => {
    await L.put('/api/me/prefs', { tz: 'America/New_York' });
    id = (await L.post('/api/cal/events', { title: 'Dentist', date: '2026-12-10', start_time: '09:00', end_time: '10:00' })).json.event.id;
    assert.strictEqual((await get('2026-12-10'))[0].start_time, '09:00', 'as typed');
    await L.put('/api/me/prefs', { tz: 'America/Los_Angeles' });
    const e = (await get('2026-12-10'))[0]; assert.strictEqual(e.start_time, '06:00', 'the same moment, in Pacific time'); assert.strictEqual(e.end_time, '07:00');
  });

  await t.test('crossing midnight moves the day', async () => {
    await L.put('/api/me/prefs', { tz: 'Pacific/Auckland' });
    assert.strictEqual((await get('2026-12-10')).length, 0);
    const e = (await get('2026-12-11'))[0]; assert.strictEqual(e.start_time, '03:00'); assert.strictEqual(e.occurs, '2026-12-11');
  });

  await t.test('changing it puts it in your zone, as you see it', async () => {
    await L.patch('/api/cal/events/' + id, { title: 'Dentist (moved)' });
    await L.put('/api/me/prefs', { tz: null, devTz: 'America/Chicago' });
    const e = (await get('2026-12-10'))[0]; assert.strictEqual(e.title, 'Dentist (moved)'); assert.strictEqual(e.start_time, '08:00', 'still 9am New York');
  });

  await t.test('repeating events move one by one, and skipped days follow', async () => {
    await L.put('/api/me/prefs', { tz: 'Asia/Manila' });   // no daylight saving there
    const r = (await L.post('/api/cal/events', { title: 'Standup', date: '2026-10-26', start_time: '09:00', end_time: '09:15', repeat: 'weekly', weekdays: [1] })).json.event;
    await L.put('/api/me/prefs', { tz: 'America/Chicago' });
    const before = (await get('2026-10-25')).find((e) => e.title === 'Standup'), after = (await get('2026-11-01')).find((e) => e.title === 'Standup');
    assert.strictEqual(before.start_time, '20:00', 'Sunday evening while Chicago is on daylight time');
    assert.strictEqual(after.start_time, '19:00', 'an hour earlier once it isn’t');
    await L.patch('/api/cal/events/' + r.id, { exceptions: ['2026-11-08'] });   // skip the one Chicago sees on Sun Nov 8
    assert.ok(!(await get('2026-11-08')).some((e) => e.title === 'Standup'));
    assert.ok((await get('2026-11-15')).some((e) => e.title === 'Standup'));
  });

  await t.test('calendar files carry each event’s zone', async () => {
    await L.put('/api/me/prefs', { tz: 'Europe/Berlin' });
    await L.post('/api/cal/events', { title: 'Berlin call', date: '2026-12-01', start_time: '15:00' });
    const ics = (await L.get('/api/cal/export?format=ics')).text;
    assert.match(ics, /TZID:Europe\/Berlin/); assert.match(ics, /DTSTART;TZID=Europe\/Berlin:20261201T150000/);
    assert.match(ics, /TZID:America\/Chicago/, 'and older events keep CrewDesk’s own');
  });
});
