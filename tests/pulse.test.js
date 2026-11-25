'use strict';
// Team pulse: the team's own manager sends it (by hand or every week), the team's agents answer once from Home, answers
// carry no names and can't be changed, the director sees only each team's scores, and nobody else sees anything.
const test = require('node:test'), assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite'), path = require('node:path');
const { startServer, seed, day } = require('./helpers');

test('Team pulse', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, P = '/api/teams/' + A + '/pulse';
  const withDb = (fn) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return fn(db); } finally { db.close(); } };
  const sql = (s, ...a) => withDb((db) => db.prepare(s).run(...a)), all = (s, ...a) => withDb((db) => db.prepare(s).all(...a));

  await t.test('only the team’s own manager sends it and sees the page', async () => {
    assert.equal((await W.tay.get(P)).status, 200);
    for (const who of ['admin', 'dina', 'max', 'lani', 'olive']) {
      assert.equal((await W[who].get(P)).status, 403, who + ' reads');
      assert.equal((await W[who].post(P + '/send')).status, 403, who + ' sends');
      assert.equal((await W[who].put(P + '/schedule', { weekday: 5, minute: 840 })).status, 403, who + ' schedules');
    }
    // a manager the team is fully shared with: no
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });
    assert.equal((await W.tay.post('/api/teams/' + A + '/shares', { userId: W.ids.max, level: 'full' })).status, 200);
    assert.equal((await W.max.get(P)).status, 403, 'a full share');
    assert.equal((await W.max.post(P + '/send')).status, 403, 'a full share sends');
    await W.tay.del('/api/teams/' + A + '/shares/' + W.ids.max);
    // a shadow with Read-write on Team overview: no
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.lani, { on: true, mods: { attendance: { level: 'write' } } })).status, 200);
    assert.equal((await W.lani.get(P)).status, 403, 'a shadow');
    await W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.lani, { on: false });
  });

  let pid;
  await t.test('sending asks the team’s agents; they answer once, and names never show', async () => {
    assert.deepEqual((await W.lani.get('/api/pulse/mine')).json.open, [], 'nothing open yet');
    const pg = (await W.tay.post(P + '/send')).json;
    assert.equal(pg.pulses.length, 1); assert.equal(pg.latest.asked, 2); assert.equal(pg.latest.answered, 0); assert.equal(pg.latest.open, true);
    pid = pg.latest.id;
    const mine = (await W.lani.get('/api/pulse/mine')).json.open;
    assert.equal(mine.length, 1); assert.equal(mine[0].id, pid); assert.equal(mine[0].from, 'Tay Rivers');
    assert.deepEqual((await W.olive.get('/api/pulse/mine')).json.open, [], 'another team’s agent isn’t asked');
    assert.deepEqual((await W.tay.get('/api/pulse/mine')).json.open, [], 'managers aren’t asked');
    assert.equal((await W.olive.post('/api/pulse/' + pid + '/answer', { score: 1 })).status, 403, 'someone not asked');

    // checks on what's sent
    assert.equal((await W.lani.post('/api/pulse/' + pid + '/answer', {})).status, 400, 'an empty answer');
    assert.equal((await W.lani.post('/api/pulse/' + pid + '/answer', { score: 7 })).status, 400, 'out of range');
    assert.equal((await W.lani.post('/api/pulse/' + pid + '/answer', { well: 'x'.repeat(1001) })).status, 400, 'too long');

    assert.equal((await W.lani.post('/api/pulse/' + pid + '/answer', { score: 4, well: 'The new macro saved time.', bad: 'Phones were short Thursday.', know: '' })).status, 200);
    assert.equal((await W.lani.post('/api/pulse/' + pid + '/answer', { score: 1 })).status, 403, 'answers are final: no second answer');
    assert.equal((await W.lani.post('/api/pulse/' + pid + '/skip')).status, 403, 'nor a skip after');
    assert.deepEqual((await W.lani.get('/api/pulse/mine')).json.open, [], 'the strip goes away');
    assert.equal((await W.jake.post('/api/pulse/' + pid + '/skip')).status, 200, 'Not this week');
    assert.equal((await W.jake.post('/api/pulse/' + pid + '/answer', { score: 2 })).status, 403, 'nothing after a skip');
    assert.equal((await W.jake.post('/api/pulse/' + pid + '/unskip')).status, 200, 'Undo puts it back');
    assert.equal((await W.jake.get('/api/pulse/mine')).json.open.length, 1);
    assert.equal((await W.lani.post('/api/pulse/' + pid + '/unskip')).status, 403, 'not after answering');
    assert.equal((await W.jake.post('/api/pulse/' + pid + '/skip')).status, 200);

    const pg2 = (await W.tay.get(P)).json.latest;
    assert.equal(pg2.answered, 1); assert.equal(pg2.skipped, 1); assert.equal(pg2.avg, 4); assert.deepEqual(pg2.dist, [0, 0, 0, 1, 0]);
    assert.deepEqual(pg2.answers.well, ['The new macro saved time.']); assert.deepEqual(pg2.answers.know, []);
    const text = JSON.stringify(pg2);
    assert.ok(!/Lani|lani|"by"|userId/.test(text), 'no names with the answers');
    // the store itself: the answer has no person and no time
    const cols = all('PRAGMA table_info(pulse_answers)').map((c) => c.name);
    assert.deepEqual(cols.sort(), ['bad', 'id', 'know', 'pulse_id', 'score', 'well']);
    // nothing of it in the audit log, and the admin's log has none of pulse.*
    const audit = all("SELECT action, detail FROM audit WHERE action LIKE 'pulse.%'");
    assert.deepEqual(audit.map((a) => a.action), ['pulse.sent']);
    assert.ok(!audit.some((a) => /macro|Phones/.test(a.detail)));
    assert.ok(!(await W.admin.get('/api/admin/audit')).json.history.some((h) => /^pulse\./.test(h.action)), 'hidden from the admin’s log');
    assert.equal((await W.tay.get(P + '/' + pid)).json.id, pid);
    assert.equal((await W.max.get('/api/teams/' + W.teams.B + '/pulse/' + pid)).status, 403, 'another team’s pulse, through your own team');
  });

  await t.test('a pulse closes after 7 days or when the next is sent', async () => {
    const two = (await W.tay.post(P + '/send')).json;
    assert.equal(two.pulses.length, 2); assert.equal(two.pulses[1].open, false, 'the first closed');
    assert.equal((await W.lani.get('/api/pulse/mine')).json.open.length, 1, 'asked again');
    assert.equal((await W.jake.post('/api/pulse/' + pid + '/answer', { score: 3 })).status, 403, 'the old one can’t be answered');
    sql('UPDATE pulses SET closes_at=? WHERE id=?', Date.now() - 1000, two.latest.id);
    assert.deepEqual((await W.lani.get('/api/pulse/mine')).json.open, [], 'closed after its week');
    assert.equal((await W.lani.post('/api/pulse/' + two.latest.id + '/answer', { score: 3 })).status, 400);
  });

  await t.test('the director sees each team’s scores, never the answers', async () => {
    const d = (await W.dina.get('/api/director/pulse')).json.teams;
    assert.equal(d.length, 1); assert.equal(d[0].id, A); assert.equal(d[0].trend.length, 2);
    assert.equal(d[0].trend[0].avg, 4);
    assert.ok(!/macro|Phones|answers/.test(JSON.stringify(d)), 'no written answers');
    for (const who of ['tay', 'lani', 'admin']) assert.equal((await W[who].get('/api/director/pulse')).status, 403, who);
  });

  await t.test('the weekly schedule sends once on its day, never for a time from before it was set', async () => {
    const wd = new Date(day() + 'T12:00:00Z').getUTCDay(), before = all('SELECT COUNT(*) n FROM pulses')[0].n;
    assert.equal((await W.tay.put(P + '/schedule', { weekday: wd, minute: 9 * 60 + 30 })).json.schedule.weekday, wd);
    assert.equal((await W.tay.put(P + '/schedule', { weekday: 9 })).status, 400);
    assert.equal((await W.tay.put(P + '/schedule', { weekday: 1, minute: 845 })).status, 400);
    await W.tay.put(P + '/schedule', { weekday: wd, minute: 9 * 60 });   // 9am today, set at 10am: not sent
    await W.tay.get(P);
    assert.equal(all('SELECT COUNT(*) n FROM pulses')[0].n, before, 'a time already past when it was set isn’t sent');
    sql('UPDATE pulse_settings SET set_at=?, last_day=NULL WHERE team_id=?', Date.now() - 3 * 86400e3, A);   // as if it had been set days ago
    const pg = (await W.lani.get('/api/pulse/mine')).json;   // any page load runs the schedule
    assert.equal(pg.open.length, 1);
    await W.tay.get(P); await W.dina.get('/api/director/pulse');
    const ps = all('SELECT how FROM pulses ORDER BY id');
    assert.equal(ps.length, before + 1, 'sent once'); assert.equal(ps.at(-1).how, 'schedule');
    const page = (await W.tay.get(P)).json;
    assert.ok(page.next > Date.now(), 'the next one is next week'); assert.equal(page.latest.how, 'schedule');
    assert.equal((await W.tay.put(P + '/schedule', { weekday: null })).json.schedule, null, 'off');
  });

  await t.test('team backups: the team’s own manager only', async () => {
    const file = (await W.tay.get('/api/teams/' + A + '/backup?parts=notes')).json;
    assert.ok(Array.isArray(file.pulse) && file.pulse.length >= 3);
    assert.ok(file.pulse.some((p) => p.answers.some((a) => a.well === 'The new macro saved time.')));
    assert.ok(!JSON.stringify(file.pulse).includes('Lani'));
    const dir = (await W.dina.get('/api/teams/' + A + '/backup?parts=notes')).json;
    assert.equal(dir.pulse, undefined, 'never in a director’s backup');
    const n = file.pulse.length;
    sql('DELETE FROM pulses WHERE team_id=?', A);
    const send = (dry) => W.tay.req('POST', '/api/teams/' + A + '/backup?parts=notes&dry=' + (dry ? 1 : 0), JSON.stringify(file), { 'Content-Type': 'text/plain' });
    assert.equal((await send(true)).json.pulse.add, n);
    assert.equal((await send(false)).status, 200);
    const back = (await W.tay.get(P)).json;
    assert.equal(back.pulses.length, n); assert.ok(back.pulses.every((p) => !p.open), 'restored pulses are closed');
    assert.ok(back.pulses.some((p) => p.answered === 1 && p.avg === 4));
    assert.equal((await send(false)).json.pulse.skip, n, 'not added twice');
  });
});
