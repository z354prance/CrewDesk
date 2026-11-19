'use strict';
// The personal planner, connected calendars' safety checks, and the repeat-rule expander.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');
const http = require('node:http');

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

  await t.test('connected calendars refuse addresses that point at the server itself', async () => {
    for (const url of ['http://127.0.0.1:5232/', 'http://localhost/', 'http://[::1]/', 'http://169.254.169.254/', 'file:///etc/passwd']) {
      const r = await W.lani.post('/api/extcal/discover', { url, username: 'x', password: 'y' });
      assert.strictEqual(r.status, 400, url + ' ' + r.text);
    }
  });

  await t.test('signed-out requests are refused', async () => {
    assert.strictEqual((await new Client(srv.url).get('/api/cal?from=2026-11-02&to=2026-11-08')).status, 401);
  });
});

test('repeat rules (connected calendars)', () => {
  const noop = () => {}, q = () => ({ all: () => [], get: () => null, run: noop });
  const m = require('../server/extcal.js')({ db: { exec: noop, prepare: q }, q, now: Date.now, route: noop, bad: noop, deny: noop, HttpError: Error, DATA_DIR: require('node:os').tmpdir(), ics: {}, audit: noop, getSetting: () => '[]', setSetting: noop, str: (v) => v, isDate: () => true, rateLimit: noop });
  const E = m._test.expandDates, st = (y, mo, d) => ({ y, mo, d });
  assert.deepStrictEqual(E(st(2026, 10, 5), 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5', '2026-10-01', '2026-12-31'), ['2026-10-05', '2026-10-07', '2026-10-12', '2026-10-14', '2026-10-19']);
  assert.deepStrictEqual(E(st(2026, 1, 30), 'FREQ=MONTHLY;BYDAY=-1FR', '2026-09-01', '2026-12-31'), ['2026-09-25', '2026-10-30', '2026-11-27', '2026-12-25']);
  assert.deepStrictEqual(E(st(2020, 11, 26), 'FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', '2025-01-01', '2027-12-31'), ['2025-11-27', '2026-11-26', '2027-11-25']);
  assert.deepStrictEqual(E(st(2026, 1, 31), 'FREQ=MONTHLY', '2026-01-01', '2026-06-30'), ['2026-01-31', '2026-03-31', '2026-05-31']);
});

test('connected calendars only rewrite their events when something changed', async (t) => {
  let title = 'Standup';
  const day = new Date().toLocaleDateString('en-CA').replace(/-/g, '');
  const cal = http.createServer((req, res) => {
    const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:e1\r\nDTSTART:' + day + 'T150000Z\r\nDTEND:' + day + 'T153000Z\r\nSUMMARY:' + title + '\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/cal/e1.ics</d:href><d:propstat><d:prop><c:calendar-data>' + ics + '</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>');
  });
  await new Promise((ok) => cal.listen(0, '127.0.0.1', ok)); t.after(() => cal.close());
  const srv = await startServer({ CALDAV_ALLOW_LOCAL: 'true' }); t.after(() => srv.stop());
  const W = await seed(srv.url), url = 'http://127.0.0.1:' + cal.address().port + '/cal/';
  const r = await W.lani.post('/api/extcal', { username: 'x', password: 'y', calendars: [{ url, name: 'Work', color: '#2F5BEA' }] });
  assert.strictEqual(r.status, 200, r.text); const id = r.json.results[0].id;
  const today = new Date().toLocaleDateString('en-CA'), ev = async () => (await W.lani.get('/api/cal?from=' + today + '&to=' + today)).json.events.filter((e) => e.ext);
  assert.strictEqual((await ev()).length, 1);
  // count writes to the saved events from the outside (the test's own throwaway database)
  const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), path = require('node:path');
  const db = new DatabaseSync(path.join(srv.dir, fs.readdirSync(srv.dir).find((f) => f.endsWith('.db'))));
  db.exec('CREATE TABLE IF NOT EXISTS t_writes(n INTEGER); INSERT INTO t_writes VALUES(0); CREATE TRIGGER t_ext AFTER INSERT ON ext_events BEGIN UPDATE t_writes SET n=n+1; END;');
  const writes = () => db.prepare('SELECT n FROM t_writes').get().n;
  await W.lani.post('/api/extcal/' + id + '/sync');
  assert.strictEqual(writes(), 0, 'unchanged: nothing rewritten');
  title = 'Standup (moved)'; await W.lani.post('/api/extcal/' + id + '/sync');
  assert.strictEqual(writes(), 1, 'changed: rewritten');
  assert.strictEqual((await ev())[0].title, 'Standup (moved)');
  db.close();
});

test('connected calendars: a redirect to another server never gets the password', async (t) => {
  const seen = { other: [], hops: 0 };
  const other = http.createServer((req, res) => { seen.other.push(req.headers.authorization || 'none'); res.writeHead(207); res.end('<x/>'); });
  await new Promise((ok) => other.listen(0, '127.0.0.1', ok)); t.after(() => other.close());
  const cal = http.createServer((req, res) => {
    if (req.url.startsWith('/away')) { res.writeHead(302, { Location: 'http://localhost:' + other.address().port + '/dav/' }); return res.end(); }   // another host name
    if (req.url.startsWith('/moved')) { seen.hops++; res.writeHead(301, { Location: '/cal/' }); return res.end(); }   // the same server
    res.writeHead(207, { 'Content-Type': 'application/xml' }); res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>');
  });
  await new Promise((ok) => cal.listen(0, '127.0.0.1', ok)); t.after(() => cal.close());
  const srv = await startServer({ CALDAV_ALLOW_LOCAL: 'true' }); t.after(() => srv.stop());
  const W = await seed(srv.url), base = 'http://127.0.0.1:' + cal.address().port;
  const away = await W.lani.post('/api/extcal', { username: 'x', password: 'y', calendars: [{ url: base + '/away/', name: 'Away', color: '#2F5BEA' }] });
  assert.match(JSON.stringify(away.json), /different server/); assert.deepStrictEqual(seen.other, [], 'the other server was never contacted');
  const moved = await W.lani.post('/api/extcal', { username: 'x', password: 'y', calendars: [{ url: base + '/moved/', name: 'Moved', color: '#2F5BEA' }] });
  assert.strictEqual(moved.status, 200, moved.text); assert.ok(moved.json.results[0].id, 'a redirect on the same server is followed'); assert.ok(seen.hops >= 1);
});
