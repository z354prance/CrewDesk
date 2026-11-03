'use strict';
// 1x1s: private to the manager and agent, readable (not writable) by the agent's director, never by admins.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('1x1s', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W;
  const th = (await W.tay.post('/api/oneones', { agentId: ids.lani })).json.id;
  const day = { date: '2026-10-22', html: '<p>Goals: answer rate 95%</p>', force: true };

  await t.test('the manager writes; the agent reads but cannot write', async () => {
    assert.strictEqual((await W.tay.put('/api/oneones/' + th + '/day', day)).status, 200);
    assert.strictEqual((await W.lani.get('/api/oneones/' + th)).json.entries.length, 1);
    assert.strictEqual((await W.lani.put('/api/oneones/' + th + '/day', day)).status, 403);
  });

  await t.test("the agent's director reads it, read-only", async () => {
    const r = await W.dina.get('/api/oneones/' + th);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.thread.role, 'director');
    assert.strictEqual((await W.dina.put('/api/oneones/' + th + '/day', day)).status, 403);
    assert.strictEqual((await W.dina.del('/api/oneones/' + th)).status, 403);
    assert.strictEqual((await W.dina.get('/api/oneones/with/' + ids.lani)).json.threads.length, 1);
  });

  await t.test('nobody else can open it, admins included', async () => {
    for (const who of ['admin', 'max', 'jake', 'olive']) assert.strictEqual((await W[who].get('/api/oneones/' + th)).status, 403, who);
  });

  await t.test('directors hold 1x1s with their managers, not with agents', async () => {
    const can = (await W.dina.get('/api/oneones')).json.canStart.map((a) => a.id);
    assert.deepStrictEqual(can, [ids.tay]);
    assert.strictEqual((await W.dina.post('/api/oneones', { agentId: ids.lani })).status, 400);
    const d = (await W.dina.post('/api/oneones', { agentId: ids.tay })).json.id;
    assert.strictEqual((await W.dina.put('/api/oneones/' + d + '/day', day)).status, 200);
    const mine = (await W.tay.get('/api/oneones')).json.threads.find((x) => x.id === d);
    assert.strictEqual(mine.with.role, 'director');
    assert.strictEqual((await W.tay.put('/api/oneones/' + d + '/day', day)).status, 403, 'the manager reads the director’s notes');
  });

  await t.test('1x1 contents never reach the activity log', async () => {
    const all = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
    assert.ok(!all.includes('answer rate'));
  });

  await t.test("the director's weekly status counts the 1x1", async () => {
    const st = (await W.dina.get('/api/director/status')).json.teams[0];
    const lani = st.oo.agents.find((a) => a.id === ids.lani);
    assert.ok(lani && lani.threadId === th);
  });
});
