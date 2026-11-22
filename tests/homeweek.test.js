'use strict';
// Home's "Last week" card: managers and directors only, their own teams, counts and dates only.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('last week on Home', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;
  const mon = (() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7); return d.toLocaleDateString('en-CA'); })();
  const day = (n) => { const d = new Date(mon + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
  await W.tay.put('/api/teams/' + A + '/notes/day', { date: day(1), html: '<p>Tuesday huddle</p>', force: true });
  const th = (await W.tay.post('/api/oneones', { agentId: W.ids.lani })).json.id;
  await W.tay.put('/api/oneones/' + th + '/day', { date: day(2), html: '<p>Private talk</p>', force: true });
  await W.tay.post('/api/oneones', { agentId: W.ids.jake });

  const r = (await W.tay.get('/api/home/week?from=' + mon)).json;
  assert.strictEqual(r.to, day(6));
  assert.deepStrictEqual(r.teams.map((x) => x.name), ['Team A'], 'only the teams they run');
  assert.deepStrictEqual(r.teams[0].notes, [day(1)]);
  assert.deepStrictEqual(r.oneones.map((o) => [o.name, o.met]), [['Jake P', false], ['Lani K', true]]);
  assert.ok(!JSON.stringify(r).includes('Private talk') && !JSON.stringify(r).includes('huddle'), 'no text, just dates');
  assert.deepStrictEqual((await W.dina.get('/api/home/week?from=' + mon)).json.teams.map((x) => x.name), ['Team A'], 'directors: the teams they oversee');
  assert.deepStrictEqual((await W.max.get('/api/home/week?from=' + mon)).json.teams.map((x) => x.name), ['Team B']);
  for (const c of [W.lani, W.admin]) assert.deepStrictEqual((await c.get('/api/home/week?from=' + mon)).json, { teams: [], oneones: [] });
  assert.strictEqual((await W.tay.get('/api/home/week?from=nope')).status, 400);

  // follow-ups left open for two weeks or more: a count for the thread's manager, never the text
  await W.tay.post('/api/oneones/' + th + '/followups', { text: 'Review the callback script' });
  await W.tay.post('/api/oneones/' + th + '/followups', { text: 'Fresh one' });
  assert.strictEqual((await W.tay.get('/api/home/week?from=' + mon)).json.oneones.find((o) => o.name === 'Lani K').oldFollowups, 0, 'new ones don’t count');
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(require('node:path').join(srv.dir, 'crewdesk.db'));
  db.prepare("UPDATE oneone_followups SET created_at=? WHERE text='Review the callback script'").run(Date.now() - 15 * 86400e3); db.close();
  const r2 = (await W.tay.get('/api/home/week?from=' + mon)).json;
  assert.strictEqual(r2.oneones.find((o) => o.name === 'Lani K').oldFollowups, 1);
  assert.ok(!JSON.stringify(r2).includes('callback'), 'no follow-up text');
  assert.ok(!(await W.dina.get('/api/home/week?from=' + mon)).json.oneones.some((o) => o.name === 'Lani K'), 'the director only sees their own 1x1s here');
});
