'use strict';
// Adherence in Home's Last week: off by default; only the team's manager turns it on, per team.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('adherence on Home is the manager’s choice', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/schedule';
  await W.tay.put('/api/teams/' + A + '/modules', { schedules: true });
  assert.strictEqual((await W.tay.get(base)).json.homeAdh, false, 'off by default');
  assert.strictEqual((await W.tay.get(base + '/adherence?range=week')).json.onHome, false);
  for (const c of [W.lani, W.jake, W.dina, W.max, W.olive, W.admin]) assert.strictEqual((await c.put(base + '/homeadh', { on: true })).status, 403);
  assert.strictEqual((await W.tay.put(base + '/homeadh', { on: true })).json.homeAdh, true);
  assert.strictEqual((await W.tay.get(base)).json.homeAdh, true);
  assert.strictEqual((await W.dina.get(base + '/adherence?range=week')).json.onHome, true, 'the director sees it on their Home too');
  assert.strictEqual((await W.lani.get(base + '/adherence?range=week')).status, 403, 'agents never get adherence');
  await W.tay.put(base + '/homeadh', { on: false });
  assert.strictEqual((await W.tay.get(base + '/adherence?range=week')).json.onHome, false);
});
