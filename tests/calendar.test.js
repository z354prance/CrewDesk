'use strict';
// The personal planner. (Connected calendars, other calendars shown inside CrewDesk, were removed on Nov 24, 2026.)
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('planner calendar', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);

  await t.test('an overnight weekly shift repeats on its days and ends the next morning', async () => {
    const r = await W.lani.post('/api/cal/events', { title: 'Night shift', date: '2026-10-01', start_time: '22:00', end_time: '06:30', repeat: 'weekly', weekdays: [1, 2, 3, 4, 5] });
    assert.strictEqual(r.status, 200, r.text);
    const ev = (await W.lani.get('/api/cal?from=2026-11-02&to=2026-11-08')).json.events.filter((e) => e.title === 'Night shift');
    assert.deepStrictEqual(ev.map((e) => e.occurs), ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']);
    assert.strictEqual(ev[0].end_time, '06:30');
  });

  await t.test("someone's planner is theirs alone", async () => {
    const ev = (await W.tay.get('/api/cal?from=2026-11-02&to=2026-11-08')).json.events;
    assert.ok(!ev.some((e) => e.title === 'Night shift'));
  });

  await t.test('other calendars can’t be connected any more (removed Nov 24); CrewDesk’s own calendar still syncs out', async () => {
    for (const [m, p] of [['GET', '/api/extcal'], ['POST', '/api/extcal/discover'], ['POST', '/api/extcal']]) assert.strictEqual((await W.lani.req(m, p, m === 'GET' ? undefined : { url: 'https://cal.example.com/', username: 'x', password: 'y' })).status, 404, p);
    assert.strictEqual((await W.lani.post('/api/me/dav')).status, 200, 'calendar app sync is still there');
  });

  await t.test('signed-out requests are refused', async () => {
    assert.strictEqual((await new Client(srv.url).get('/api/cal?from=2026-11-02&to=2026-11-08')).status, 401);
  });
});

test('meeting links on events', async (t) => {
  const { startServer, seed } = require('./helpers');
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  assert.equal((await W.lani.post('/api/cal/events', { title: 'Standup', date: '2026-12-01', start_time: '09:00', link: 'javascript:alert(1)' })).status, 400, 'only http and https');
  assert.equal((await W.lani.post('/api/cal/events', { title: 'Standup', date: '2026-12-01', start_time: '09:00', link: 'meet.example' })).status, 400, 'a whole link');
  const r = await W.lani.post('/api/cal/events', { title: 'Standup', date: '2026-12-01', start_time: '09:00', end_time: '09:15', link: 'https://meet.example.com/j/123?pwd=abc' });
  assert.equal(r.status, 200, r.text);
  const ev = (await W.lani.get('/api/cal?from=2026-12-01&to=2026-12-01')).json.events.find((e) => e.title === 'Standup');
  assert.equal(ev.link, 'https://meet.example.com/j/123?pwd=abc');
  const ics = (await W.lani.get('/api/cal/export')).text;
  assert.match(ics, /\r?\nURL:https:\/\/meet\.example\.com\/j\/123\?pwd=abc\r?\n/, 'calendar apps get it as the event’s URL');
  assert.equal((await W.lani.patch('/api/cal/events/' + ev.id, { link: '' })).status, 200);
  assert.equal((await W.lani.get('/api/cal?from=2026-12-01&to=2026-12-01')).json.events.find((e) => e.id === ev.id).link, '', 'cleared');
});
