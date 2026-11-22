'use strict';
// The admin's activity log never shows what a team does: Manager shadow, the Bulletin, new-agent checklists, PTO limits.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');

test('the admin’s activity log leaves out Manager shadow, Bulletin, checklists and PTO limits', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, today = (await W.tay.get('/api/teams/' + A + '/notes')).json.today;
  assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.lani, { on: true, mods: { notes: { level: 'write', drafts: false }, attendance: { level: 'write' } } })).status, 200);
  assert.equal((await W.lani.put('/api/teams/' + A + '/notes/day', { date: today, html: '<p>Written by the shadow</p>', version: 0 })).status, 200);
  assert.equal((await W.lani.post('/api/people/' + W.ids.jakePerson + '/entries', { date: today, hours: 4, cat: 'absent', type: 'Sick' })).status, 200);
  assert.equal((await W.tay.post('/api/bulletin', { kind: 'announce', scope: 't' + A, title: 'Hello team' })).status, 200);
  assert.equal((await W.tay.put('/api/pto/limits', { scope: 'team', id: A, people: 2 })).status, 200);
  const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'), { readOnly: true }); let all; try { all = db.prepare('SELECT action FROM audit').all().map((r) => r.action); } finally { db.close(); }
  for (const a of ['shadow.turned_on', 'shadow.notes', 'shadow.attendance', 'pto.limit']) assert.ok(all.includes(a), a + ' is still recorded');
  assert.ok(all.some((a) => a.startsWith('bulletin.')), 'the post is still recorded');
  const hidden = /^(shadow|bulletin|onboarding|pto)\./;
  const log = (await W.admin.get('/api/admin/audit')).json.history, home = (await W.admin.get('/api/admin/overview')).json.activity;
  assert.deepEqual(log.filter((x) => hidden.test(x.action)).map((x) => x.action), [], 'not in the activity log');
  assert.deepEqual(home.filter((x) => hidden.test(x.action)).map((x) => x.action), [], 'not on the admin’s Home');
  assert.ok(log.some((x) => x.action === 'user.created'), 'account changes are still there');
});

test('someone who signed up and isn’t on a team yet can’t connect a calendar', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), x = new Client(srv.url);
  assert.equal((await x.post('/api/signup', { first: 'Nobody', last: 'Yet', username: 'nobody', password: 'correcthorse77' })).status, 200);
  for (const [p, b] of [['/api/extcal/discover', { url: 'https://cal.example.com/', username: 'a', password: 'b' }], ['/api/extcal', { url: 'https://cal.example.com/', username: 'a', password: 'b', calendars: [{ href: '/x/', name: 'X' }] }]]) {
    const r = await x.post(p, b); assert.equal(r.status, 403, p); assert.match(r.json.error, /once you’re on a team/);
  }
  assert.equal((await x.get('/api/extcal')).status, 200, 'the (empty) list still opens');
  // on a team, or a manager, director or admin: past this check (the address itself is refused next)
  for (const c of [W.lani, W.tay, W.dina, W.admin]) assert.equal((await c.post('/api/extcal/discover', { url: 'http://127.0.0.1:9/', username: 'a', password: 'b' })).status, 400);
  const me = (await x.get('/api/me')).json.user;
  assert.equal((await W.tay.post('/api/people/' + me.personId + '/claim', { teamId: W.teams.A })).status, 200);
  assert.equal((await x.post('/api/extcal/discover', { url: 'http://127.0.0.1:9/', username: 'a', password: 'b' })).status, 400, 'once a manager adds them, it’s theirs to use');
});
