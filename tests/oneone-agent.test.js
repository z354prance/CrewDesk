'use strict';
// The agent's own words in their 1x1: topics for the next 1x1, one entry per day, one response per CARE review. Only the agent
// writes; it can't be changed after the Undo moment. The 1x1 rule decides who reads it (the manager, the director read-only, a
// shadow the agent let in); never admins, other agents or other managers. Nothing it says goes in the audit log.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

test('the agent’s entries in a 1x1', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids;
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, base = '/api/oneones/' + th;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  const notes = async (date, html) => { const cur = (await W.tay.get(base + '/day?date=' + date)).json.note; const r = await W.tay.put(base + '/day', { date, html, version: cur ? cur.version : 0 }); assert.equal(r.status, 200, r.text); };

  await t.test('topics for the next 1x1 wait at the top, then join the day the manager writes', async () => {
    const r = await W.jake.post(base + '/agent', { kind: 'next', text: 'Talk about the new billing queue' });
    assert.equal(r.status, 200, r.text); assert.equal(r.json.entry.undo, true);
    assert.equal((await W.jake.post(base + '/agent', { kind: 'next', text: 'More' })).status, 400, 'one at a time');
    const m = (await W.tay.get(base)).json; assert.equal(m.agentNext.text, 'Talk about the new billing queue'); assert.equal(m.agentNext.unseen, true);
    assert.equal(m.thread.unread, 1, 'new to the manager');
    assert.equal((await W.dina.get(base)).json.agentNext.text, 'Talk about the new billing queue', 'the director reads it');
    for (const c of [W.lani, W.max, W.admin]) assert.equal((await c.get(base)).status, 403);
    // only the agent writes
    for (const c of [W.tay, W.dina, W.lani]) assert.notEqual((await c.post(base + '/agent', { kind: 'next', text: 'x' })).status, 200);
    // the manager writes notes for an earlier day: not that one
    await notes(day(-5), '<p>Older notes</p>');
    assert.ok((await W.tay.get(base)).json.agentNext, 'still waiting');
    await notes(day(0), '<p>Today we talked billing.</p>');
    const after = (await W.tay.get(base)).json; assert.equal(after.agentNext, null);
    const today = after.entries.find((e) => e.date === day(0)); assert.equal(today.agent.text, 'Talk about the new billing queue'); assert.equal(today.agent.before, true);
    await W.tay.post(base + '/seen', { ids: [], agent: [today.agent.id] });
    assert.equal((await W.tay.get(base)).json.thread.unread, 0, 'seen');
    assert.equal((await W.jake.post(base + '/agent', { kind: 'day', date: day(0), text: 'Thanks' })).status, 400, 'one per day');
  });

  await t.test('a response to a day’s notes; never changed after the Undo moment', async () => {
    assert.equal((await W.jake.post(base + '/agent', { kind: 'day', date: day(-3), text: 'Hi' })).status, 400, 'no notes that day');
    const r = await W.jake.post(base + '/agent', { kind: 'day', date: day(-5), text: 'I’ll work on hold times.' }); assert.equal(r.status, 200, r.text);
    const id = r.json.entry.id;
    assert.equal((await W.tay.del(base + '/agent/' + id)).status, 400, 'not the manager');
    assert.equal((await W.jake.del(base + '/agent/' + id)).status, 200, 'Undo right away');
    const again = await W.jake.post(base + '/agent', { kind: 'day', date: day(-5), text: 'I’ll work on hold times.' }); assert.equal(again.status, 200);
    sql('UPDATE oneone_agent SET created_at=created_at-? WHERE id=?', 10 * 60e3, again.json.entry.id);
    assert.equal((await W.jake.del(base + '/agent/' + again.json.entry.id)).status, 400, 'once posted, it stays');
    const mine = (await W.jake.get('/api/oneones/mine')).json, e = mine.entries.find((x) => x.date === day(-5));
    assert.equal(e.agent.text, 'I’ll work on hold times.'); assert.equal(e.agent.undo, undefined);
    // moving the day takes it along
    const cur = (await W.tay.get(base)).json.entries.find((x) => x.date === day(-5));
    assert.equal((await W.tay.post(base + '/move', { from: day(-5), to: day(-4), version: cur.version })).status, 200);
    assert.equal((await W.tay.get(base)).json.entries.find((x) => x.date === day(-4)).agent.text, 'I’ll work on hold times.');
  });

  await t.test('one response to a finished CARE review', async () => {
    const d = day(-2), all = { date: d, kind: 'chat', done: true, letters: { c: { level: 2 }, a: { level: 3 }, r: { level: 2 }, e: { level: 3 } } };
    assert.equal((await W.jake.post(base + '/agent', { kind: 'care', date: d, text: 'Fair' })).status, 400, 'no review yet');
    assert.equal((await W.tay.put(base + '/care', { ...all, done: false })).status, 200);
    assert.equal((await W.jake.post(base + '/agent', { kind: 'care', date: d, text: 'Fair' })).status, 400, 'not a draft');
    assert.equal((await W.tay.put(base + '/care', all)).status, 200);
    assert.equal((await W.jake.post(base + '/agent', { kind: 'care', date: d, text: 'Fair, I rushed the close.' })).status, 200);
    assert.equal((await W.jake.post(base + '/agent', { kind: 'care', date: d, text: 'Again' })).status, 400);
    const e = (await W.dina.get(base)).json.entries.find((x) => x.date === d); assert.equal(e.agentCare.text, 'Fair, I rushed the close.');
  });

  await t.test('nothing it says is in the audit log', async () => {
    assert.ok(!sql("SELECT detail FROM audit WHERE action LIKE 'oneone.agent%'").some((a) => /billing|hold times|rushed/.test(a.detail)));
    assert.ok(sql("SELECT 1 FROM audit WHERE action='oneone.agent_added'").length >= 3);
  });

  await t.test('a move to another team in the department: it goes to the new manager as history; waiting topics too', async () => {
    assert.equal((await W.jake.post(base + '/agent', { kind: 'next', text: 'Schedule for January' })).status, 200);
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });
    const mv = await W.tay.post('/api/people/' + I.jakePerson + '/transfer', { teamId: W.teams.B, note: 'Moving' }); assert.equal(mv.status, 200, mv.text);
    const nt = (await W.max.get('/api/oneones')).json.threads.find((x) => x.with.id === I.jake);
    const g = (await W.max.get('/api/oneones/' + nt.id)).json;
    assert.equal(g.agentNext.text, 'Schedule for January'); assert.equal(g.entries.find((x) => x.date === day(-4)).agent.handed, true);
    assert.equal((await W.tay.get(base)).status, 403, 'the old manager no longer reads it');
    // the days from before the move keep their writer (the old manager), for the agent and the new manager alike
    const tayName = (await W.tay.get('/api/me')).json.user.name;
    const mine = (await W.jake.get('/api/oneones/mine')).json.entries.find((x) => x.date === day(-4));
    assert.equal(mine.contributors[0], tayName); assert.equal(mine.handed, true);
    assert.equal(g.entries.find((x) => x.date === day(-4)).contributors[0], tayName);
    assert.equal((await W.jake.post('/api/oneones/' + nt.id + '/agent', { kind: 'care', date: day(-2), text: 'x' })).status, 400, 'history can’t get a response now');
  });
});
