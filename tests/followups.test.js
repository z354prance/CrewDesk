'use strict';
// 1x1 follow-ups (only the thread's manager writes; the agent and the director read; never admins) and the team notes' daily template.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('1x1 follow-ups and the daily template', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W, A = W.teams.A;
  const th = (await W.tay.post('/api/oneones', { agentId: ids.lani })).json.id, fu = '/api/oneones/' + th + '/followups';
  let first;

  await t.test('the manager adds them; the agent and the director read them; nobody else sees them', async () => {
    assert.match((await W.tay.post(fu, { text: '   ' })).json.error, /Write the follow-up/);
    const r = (await W.tay.post(fu, { text: 'Check the refund queue numbers' })).json.followups;
    assert.strictEqual(r.length, 1); first = r[0].id;
    await W.tay.post(fu, { text: 'Shadow a callback shift' });
    for (const c of [W.lani, W.dina]) {
      const g = (await c.get('/api/oneones/' + th)).json;
      assert.deepStrictEqual(g.followups.map((f) => f.text), ['Check the refund queue numbers', 'Shadow a callback shift']);
      assert.strictEqual(g.thread.followups, 2);
      assert.strictEqual((await c.post(fu, { text: 'mine' })).status, 403, 'read-only');
      assert.strictEqual((await c.patch(fu + '/' + first, { done: true })).status, 403);
    }
    for (const c of [W.jake, W.max, W.olive, W.admin]) {
      assert.strictEqual((await c.get('/api/oneones/' + th)).status, 403);
      assert.strictEqual((await c.post(fu, { text: 'x' })).status, 403);
    }
    assert.strictEqual((await W.tay.get('/api/oneones')).json.threads.find((x) => x.id === th).followups, 2, 'the count for Home');
  });

  await t.test('ticking off and removing, both undoable; open ones stay first', async () => {
    let r = (await W.tay.patch(fu + '/' + first, { done: true })).json.followups;
    assert.deepStrictEqual(r.map((f) => [f.text, !!f.done]), [['Shadow a callback shift', false], ['Check the refund queue numbers', true]]);
    assert.strictEqual((await W.tay.get('/api/oneones')).json.threads.find((x) => x.id === th).followups, 1);
    r = (await W.tay.patch(fu + '/' + first, { done: false })).json.followups; assert.ok(r.every((f) => !f.done));
    r = (await W.tay.patch(fu + '/' + first, { removed: true })).json.followups; assert.strictEqual(r.length, 1);
    r = (await W.tay.patch(fu + '/' + first, { removed: false })).json.followups; assert.strictEqual(r.length, 2, 'Undo puts it back');
    assert.strictEqual((await W.tay.patch('/api/oneones/' + th + '/followups/99999', { done: true })).status, 403);
  });

  await t.test('search finds them for the people in the 1x1 only; the audit log never has the text', async () => {
    const s = (c) => c.get('/api/search?q=refund').then((r) => (r.json.groups.find((g) => g.kind === 'oneones') || { items: [] }).items);
    assert.strictEqual((await s(W.lani)).length, 1); assert.match((await s(W.lani))[0].snippet, /Follow-up: Check the refund/);
    assert.strictEqual((await s(W.jake)).length, 0);
    assert.strictEqual((await s(W.admin)).length, 0);
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
    assert.ok(!/refund|callback|followup/i.test(log), 'admins don’t see 1x1 follow-ups at all');
  });

  await t.test('a team backup carries the manager’s follow-ups', async () => {
    const b = JSON.parse((await W.tay.get('/api/teams/' + A + '/backup')).text);
    const one = b.oneones.find((x) => x.followups && x.followups.length);
    assert.ok(one); assert.deepStrictEqual(one.followups.map((f) => f.text).sort(), ['Check the refund queue numbers', 'Shadow a callback shift']);
    // restoring it: what's already there isn't doubled, and a removed one comes back
    await W.tay.patch(fu + '/' + first, { removed: true });
    const r = await W.tay.req('POST', '/api/teams/' + A + '/backup', JSON.stringify(b), { 'Content-Type': 'application/json' });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual((await W.tay.get('/api/oneones/' + th)).json.followups.map((f) => f.text).sort(), ['Check the refund queue numbers', 'Shadow a callback shift']);
  });

  await t.test('daily template: the team’s manager sets it; new days start from it; note takers get it but don’t change it', async () => {
    const tp = '/api/teams/' + A + '/notes/template', day = (c) => c.get('/api/teams/' + A + '/notes/day?date=2026-11-02');
    for (const c of [W.lani, W.max, W.admin]) assert.strictEqual((await c.put(tp, { html: '<h3>Wins</h3>' })).status, 403);
    const r = (await W.tay.put(tp, { html: '<h3>Wins</h3><p>__</p><script>alert(1)</script>' })).json;
    assert.ok(r.template && !/script/.test(r.template.html), 'cleaned like any note');
    const g = (await day(W.tay)).json; assert.match(g.template.html, /Wins/); assert.strictEqual(g.canTemplate, true);
    assert.strictEqual((await day(W.dina)).json.canTemplate, true, 'the director can too');
    await W.tay.put('/api/teams/' + A + '/note-takers', { userIds: [ids.lani] });
    const l = (await day(W.lani)).json; assert.match(l.template.html, /Wins/); assert.strictEqual(l.canTemplate, false);
    assert.strictEqual((await day(W.jake)).status, 403, 'not a note taker: no editor at all');
    assert.strictEqual((await W.tay.put(tp, { html: '<p> </p>' })).json.template, null, 'empty removes it');
    assert.strictEqual((await day(W.tay)).json.template, null);
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json); assert.ok(!/template/.test(log), 'hidden from the admin’s log');
  });
});
