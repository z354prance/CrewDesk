'use strict';
// Managers on the schedule: the team's manager plans their own shifts (a row at the top of the grid). The director sees
// it; agents see it only with "Agents see: the whole team" on. A manager of several teams keeps one schedule, planned on
// their first team and read-only on the others. Managers stay out of coverage, adherence and late starts.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('managers on the schedule', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, ids = W.ids, base = '/api/teams/' + A + '/schedule';
  assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { schedules: true })).status, 200);
  const wk = (await W.tay.get(base)).json.week, mon = wk;

  await t.test('the manager has their own row and plans it like an agent’s', async () => {
    const g = (await W.tay.get(base)).json;
    assert.strictEqual(g.agents[0].id, ids.tay); assert.strictEqual(g.agents[0].mgr, true);
    assert.ok(g.agents.slice(1).every((x) => !x.mgr));
    assert.strictEqual((await W.tay.put(base + '/day', { userId: ids.tay, day: mon, start: 480, end: 1020, blocks: [] })).status, 200);
    assert.strictEqual((await W.tay.put(base + '/day', { userId: ids.lani, day: mon, start: 540, end: 1080, blocks: [] })).status, 200);
    assert.strictEqual((await W.tay.post(base + '/publish', { week: wk })).status, 200);
    const p = (await W.tay.get(base)).json.pub;
    assert.strictEqual(p[ids.tay][mon].start, 480);
    // a day off is just a day off on their row
    assert.strictEqual((await W.tay.put(base + '/day', { userId: ids.tay, day: (await W.tay.get(base)).json.days[1], off: true })).status, 200);
  });

  await t.test('nobody else edits it', async () => {
    for (const c of [W.lani, W.max, W.dina, W.admin]) assert.ok([403, 404].includes((await c.put(base + '/day', { userId: ids.tay, day: mon, start: 0, end: 60 })).status));
  });

  await t.test('the director sees it; agents only with the whole-team view on', async () => {
    const d = (await W.dina.get(base)).json; assert.strictEqual(d.pub[ids.tay][mon].start, 480);
    let l = (await W.lani.get(base)).json;
    assert.strictEqual(l.whole, null); assert.ok(!l.mine[mon] || l.mine[mon].start === 540, 'only her own shift');
    assert.ok(!JSON.stringify(l).includes('"' + ids.tay + '":'), 'nothing of the manager’s');
    await W.tay.put(base + '/teamview', { on: true });
    l = (await W.lani.get(base)).json;
    const m = l.whole.agents.find((x) => x.id === ids.tay); assert.ok(m && m.mgr);
    assert.strictEqual(l.whole.pub[ids.tay][mon].start, 480);
  });

  await t.test('no notice, and out of adherence and late starts', async () => {
    assert.deepStrictEqual((await W.tay.get('/api/schedules/notices')).json.notices, []);
    const adh = (await W.tay.get(base + '/adherence')).json;
    assert.ok(!adh.people.some((x) => x.id === ids.tay));
    assert.ok(!(await W.dina.get('/api/schedules/late')).json.late.some((x) => x.userId === ids.tay));
  });

  await t.test('a manager of two teams keeps one schedule, read-only on the second', async () => {
    const C = (await W.dina.post('/api/director/teams', { name: 'Team C', ownerId: ids.tay })).json.id;
    await W.tay.put('/api/teams/' + C + '/modules', { schedules: true });
    const g = (await W.tay.get('/api/teams/' + C + '/schedule')).json;
    assert.ok(!g.agents.some((x) => x.id === ids.tay), 'not planned here');
    const x = g.extras.find((e) => e.id === ids.tay); assert.ok(x && x.mgr && x.home === 'Team A');
    assert.strictEqual(g.extraPub[ids.tay][mon].start, 480, 'shown from Team A');
    assert.strictEqual((await W.tay.put('/api/teams/' + C + '/schedule/day', { userId: ids.tay, day: mon, start: 0, end: 60 })).status, 400);
  });
});
