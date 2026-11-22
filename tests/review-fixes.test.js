'use strict';
// Fixes from the line-by-line review of Schedules, Team status, Website builds, team backups and CalDAV:
//  - a manager's shadow (an agent) sees teammates' time off on the schedule as agents would: pre-planned type and hours,
//    anything else just "Off", never an absence's type
//  - a shadow given the Today board doesn't read the notes on teammates' status days
//  - a team backup restores schedules and status history only for people on the team, with shift times checked
//  - CalDAV: too many wrong passwords locks the address out even for the right one; a bad address is a 400, not a 500
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');
const path = require('node:path'), { DatabaseSync } = require('node:sqlite');

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const today = day(0);
const mondayOf = (s) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('en-CA'); };

test('review fixes', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;
  const sh = (mods) => W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.lani, { on: true, mods });
  await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
  const wk = mondayOf(today), sb = '/api/teams/' + A + '/schedule?week=' + wk;
  // Jake: absent (Sick) today, pre-planned (Vacation) tomorrow when it's in the same week, else yesterday
  const other = mondayOf(day(1)) === wk ? day(1) : day(-1);
  assert.equal((await W.tay.post('/api/people/' + W.ids.jakePerson + '/entries', { date: today, hours: 8, cat: 'absent', type: 'Sick', note: 'Doctor' })).status, 200);
  assert.equal((await W.tay.post('/api/people/' + W.ids.jakePerson + '/entries', { date: other, hours: 4, cat: 'planned', type: 'Vacation' })).status, 200);

  await t.test('a shadow sees teammates’ time off on the schedule as agents would', async () => {
    const mgr = (await W.tay.get(sb)).json.timeoff[W.ids.jake];
    assert.equal(mgr[today][0].type, 'Sick', 'the manager sees what it is');
    assert.equal((await sh({ schedules: { level: 'read' } })).status, 200);
    const g = (await W.lani.get(sb)).json; assert.equal(g.role, 'shadow');
    const mine = g.timeoff[W.ids.jake];
    assert.deepEqual(mine[today], [{ date: today, cat: 'off' }], 'an absence is just Off');
    assert.deepEqual(mine[other], [{ date: other, cat: 'planned', type: 'Vacation', hours: 4 }], 'pre-planned keeps its type and hours');
    assert.ok(!JSON.stringify(g).includes('Sick') && !JSON.stringify(g).includes('Doctor'));
    // a shadow given only the Today board reads the lead's week the same way
    assert.equal((await sh({ today: { level: 'read' } })).status, 200);
    const l = (await W.lani.get(sb + '&lead=1')).json;
    assert.deepEqual(l.timeoff[W.ids.jake][today], [{ date: today, cat: 'off' }]);
    assert.ok(!JSON.stringify(l).includes('Sick'));
  });

  await t.test('a Today shadow doesn’t read the notes on teammates’ status days', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { status: true });
    await W.jake.get('/api/status/me');   // Jake has a status, so his days show
    const note = await W.tay.post('/api/teams/' + A + '/status/day-notes', { date: today, text: 'Left early for an appointment', person: W.ids.jake });
    assert.equal(note.status, 200, note.text);
    const hist = (c) => c.get('/api/teams/' + A + '/status/history?range=week&person=' + W.ids.jake);
    const m = (await hist(W.tay)).json;
    assert.ok(m.days.some((d) => d.notes.some((n) => n.text.includes('appointment'))), 'the manager reads it');
    assert.equal(m.people.find((p) => p.id === W.ids.jake).notes, 1);
    const s = await hist(W.lani); assert.equal(s.status, 200);
    assert.ok(s.json.days.length, 'the shadow still sees the history');
    assert.ok(s.json.days.every((d) => !d.notes.length), 'but not the notes');
    assert.equal(s.json.people.find((p) => p.id === W.ids.jake).notes, 0);
    assert.ok(!s.text.includes('appointment'));
    // the agent's own days: still their own notes
    assert.equal((await W.jake.post('/api/teams/' + A + '/status/day-notes', { date: today, text: 'Queue was slow' })).status, 200);
    const j = (await W.jake.get('/api/teams/' + A + '/status/history?range=week')).json;
    assert.ok(j.days.some((d) => d.notes.some((n) => n.text === 'Queue was slow')));
  });

  await t.test('a team backup restores schedules and status history only for people on the team, with times checked', async () => {
    const un = async (c) => (await c.get('/api/me')).json.user.username;
    const jake = await un(W.jake), olive = await un(W.olive);   // Olive is on Team B
    const d1 = day(14), d2 = day(15), d3 = day(16);
    const file = { crewdesk: 'team-export', version: 1, team: { name: 'Team A' }, people: [],
      schedules: { on: true, days: [
        { user: jake, day: d1, layer: 'draft', start: 480, end: 960, blocks: [] },     // fine
        { user: jake, day: d2, layer: 'draft', start: 481, end: 99999, blocks: [] },   // not a real shift: left out
        { user: olive, day: d3, layer: 'pub', start: 480, end: 960, blocks: [] },     // not on this team: left out
      ], weeks: [], defaults: [{ user: olive, dow: 0, start: 480, end: 960, blocks: [] }] },
      teamStatus: { on: true, types: [{ key: 1, name: 'Available', base: 'available', color: '#16A34A' }],
        log: [{ user: jake, type: 1, from: Date.now() - 864e5 * 3, to: Date.now() - 864e5 * 3 + 3600e3 }, { user: olive, type: 1, from: Date.now() - 864e5 * 3, to: Date.now() - 864e5 * 3 + 3600e3 }] } };
    const r = await W.tay.req('POST', '/api/teams/' + A + '/backup?parts=builds', JSON.stringify(file), { 'Content-Type': 'application/json' });
    assert.equal(r.status, 200, r.text);
    const g = (await W.tay.get('/api/teams/' + A + '/schedule?week=' + mondayOf(d1))).json, all = JSON.stringify((await W.tay.get('/api/teams/' + A + '/schedule?week=' + mondayOf(d3))).json);
    assert.deepEqual(g.draft[W.ids.jake][d1], { start: 480, end: 960, off: false, blocks: [] });
    assert.ok(all.length > 0);
    // what's stored (the schedule page only lists the team's own people, so look at the rows themselves)
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'), { readOnly: true });
    try {
      const rows = db.prepare('SELECT user_id, day FROM sc_days WHERE team_id=?').all(A);
      assert.ok(rows.some((r) => r.user_id === W.ids.jake && r.day === d1));
      assert.ok(!rows.some((r) => r.day === d2), 'a shift that isn’t real is left out');
      assert.ok(!rows.some((r) => r.user_id === W.ids.olive), 'nobody from another team');
      assert.equal(db.prepare('SELECT COUNT(*) c FROM sc_defaults WHERE team_id=? AND user_id=?').get(A, W.ids.olive).c, 0);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM st_log WHERE team_id=? AND user_id=?').get(A, W.ids.olive).c, 0);
    } finally { db.close(); }
    // the backup shows only Team A's agents: Olive's restored history would show as someone who left
    const h = (await W.tay.get('/api/teams/' + A + '/status/history?range=last30')).json;
    assert.ok(!h.people.some((p) => p.id === W.ids.olive), 'no status history for someone on another team');
    assert.ok(h.people.some((p) => p.id === W.ids.jake));
  });

  await t.test('CalDAV: the lockout holds even for the right password; a bad address is a 400', async () => {
    const pw = (await W.lani.post('/api/me/dav')).json.password, user = (await W.lani.get('/api/me')).json.user.username;
    const dav = (p, pass, method = 'PROPFIND') => fetch(srv.url + p, { method, headers: { Authorization: 'Basic ' + Buffer.from(user + ':' + pass).toString('base64'), Depth: '0' } });
    assert.equal((await dav('/dav/', pw)).status, 207, 'signs in');
    assert.equal((await dav('/dav/calendars/' + user + '/%E0%A4%A/', pw, 'GET')).status, 400, 'a malformed address');
    let last; for (let i = 0; i < 31; i++) last = (await dav('/dav/', 'wrong-' + i)).status;
    assert.equal(last, 429);
    assert.equal((await dav('/dav/', pw)).status, 429, 'locked out: the right password doesn’t get in either');
  });
});
