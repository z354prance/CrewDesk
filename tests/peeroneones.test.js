'use strict';
// A director's 1x1 with a manager (Nov 16): the manager adds their own notes to each session (also before the director writes),
// edits them any time, and works the follow-ups. Only the two of them; manager/agent 1x1s are unchanged.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('manager notes in a director’s 1x1', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids;
  const dt = (await W.dina.post('/api/oneones', { agentId: I.tay })).json.id;   // the director's 1x1 with Tay (a manager)
  const at = (await W.tay.post('/api/oneones', { agentId: I.lani })).json.id;   // Tay's 1x1 with Lani (an agent)
  const P = '/api/oneones/' + dt;

  await t.test('only the manager in a director’s 1x1 writes their own notes', async () => {
    for (const who of ['dina', 'lani', 'max', 'admin', 'jake']) assert.strictEqual((await W[who].put(P + '/mynotes', { date: '2026-11-10', html: '<p>x</p>' })).status, 403, who);
    assert.strictEqual((await W.lani.put('/api/oneones/' + at + '/mynotes', { date: '2026-11-10', html: '<p>x</p>' })).status, 403, 'never in a manager/agent 1x1');
    const th = (await W.tay.get(P)).json.thread; assert.strictEqual(th.peer, true); assert.strictEqual(th.role, 'agent');
    assert.strictEqual((await W.tay.get('/api/oneones/' + at)).json.thread.peer, false);
  });

  await t.test('prep before the director writes, then a response after', async () => {
    const r = await W.tay.put(P + '/mynotes', { date: '2026-11-12', html: '<p>Want to talk about hiring</p>' }); assert.strictEqual(r.status, 200, r.text);
    let d = (await W.dina.get(P)).json;
    const e = d.entries.find((x) => x.date === '2026-11-12');
    assert.ok(e && !e.html && e.notes.html.includes('hiring'), 'a prep-only day shows');
    assert.strictEqual(e.notes.unseen, true); assert.strictEqual(d.thread.unread, 1, 'counts as unread for the director');
    await W.dina.put(P + '/day', { date: '2026-11-12', html: '<p>Agreed on two hires</p>', force: true });
    d = (await W.dina.get(P)).json;
    const e2 = d.entries.find((x) => x.date === '2026-11-12');
    assert.ok(e2.html.includes('two hires') && e2.notes.html.includes('hiring'), 'both on the same day');
    assert.strictEqual((await W.dina.post(P + '/seen', { ids: [], notes: [e2.notes.id] })).status, 200);
    assert.strictEqual((await W.dina.get(P)).json.thread.unread, 0);
    const v = (await W.tay.get(P + '/mynotes?date=2026-11-12')).json.note.version;
    const ed = await W.tay.put(P + '/mynotes', { date: '2026-11-12', html: '<p>Want to talk about hiring. Follow-up: posting goes up Friday.</p>', version: v });
    assert.strictEqual(ed.status, 200, 'edit any time');
    assert.strictEqual((await W.tay.put(P + '/mynotes', { date: '2026-11-12', html: '<p>old</p>', version: v })).status, 409, 'a stale save is caught');
    assert.strictEqual((await W.dina.get(P)).json.thread.unread, 1, 'an edit is new again for the director');
    const tay = (await W.tay.get(P)).json.entries.find((x) => x.date === '2026-11-12');
    assert.strictEqual(tay.html.includes('two hires'), true, 'the manager reads the director’s notes');
  });

  await t.test('the director’s notes stay the director’s', async () => {
    assert.strictEqual((await W.tay.put(P + '/day', { date: '2026-11-12', html: '<p>changed</p>', force: true })).status, 403);
    assert.strictEqual((await W.tay.get(P + '/day?date=2026-11-12')).status, 403);
  });

  await t.test('emptying the notes removes them; moving them to another date', async () => {
    await W.tay.put(P + '/mynotes', { date: '2026-11-13', html: '<p>Draft agenda</p>' });
    const mv = await W.tay.post(P + '/mynotes/move', { from: '2026-11-13', to: '2026-11-19' }); assert.strictEqual(mv.status, 200, mv.text);
    assert.strictEqual((await W.tay.get(P + '/mynotes?date=2026-11-19')).json.note.html.includes('agenda'), true);
    assert.strictEqual((await W.tay.put(P + '/mynotes', { date: '2026-11-19', html: '<p><br></p>' })).status, 200);
    assert.ok(!(await W.dina.get(P)).json.entries.some((x) => x.date === '2026-11-19'));
  });

  await t.test('follow-ups: both add and tick off; the manager removes only their own', async () => {
    const a = await W.tay.post(P + '/followups', { text: 'Send the hiring plan' }); assert.strictEqual(a.status, 200, a.text);
    const b = await W.dina.post(P + '/followups', { text: 'Review Q4 goals' });
    const list = b.json.followups, mine = list.find((f) => f.text === 'Send the hiring plan'), hers = list.find((f) => f.text === 'Review Q4 goals');
    assert.strictEqual(mine.by, 'Tay Rivers'); assert.strictEqual(mine.mine, 'manager'); assert.strictEqual(hers.mine, 'director');
    assert.strictEqual((await W.tay.patch(P + '/followups/' + hers.id, { done: true })).status, 200, 'ticks off the director’s');
    assert.strictEqual((await W.tay.patch(P + '/followups/' + hers.id, { removed: true })).status, 403);
    assert.strictEqual((await W.tay.patch(P + '/followups/' + hers.id, { text: 'nope' })).status, 403);
    assert.strictEqual((await W.tay.patch(P + '/followups/' + mine.id, { removed: true })).status, 200);
    assert.strictEqual((await W.dina.patch(P + '/followups/' + hers.id, { done: false })).status, 200);
  });

  await t.test('manager/agent 1x1s are unchanged: the agent still only reads', async () => {
    assert.strictEqual((await W.lani.post('/api/oneones/' + at + '/followups', { text: 'x' })).status, 403);
    const fl = (await W.tay.get('/api/oneones/' + at)).json.followups; assert.ok(fl.every((f) => !('by' in f)));
  });

  await t.test('never admins; nothing written in the log', async () => {
    assert.strictEqual((await W.admin.get(P)).status, 403);
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json || '');
    assert.ok(!/hiring|agenda|Q4 goals/.test(log));
  });

  await t.test('deleting the 1x1 takes the manager’s notes with it', async () => {
    assert.strictEqual((await W.dina.del(P)).status, 200);
    const again = (await W.dina.post('/api/oneones', { agentId: I.tay })).json.id;
    assert.deepStrictEqual((await W.tay.get('/api/oneones/' + again)).json.entries, []);
  });
});
