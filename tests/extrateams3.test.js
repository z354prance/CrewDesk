'use strict';
// Cross-trained agents, phase 3: the home team plans the schedule. An extra team sees the agent's published shifts as
// read-only rows (in its own time zone), time off only as "Off", never the draft; its agents see them when the team can
// see the schedule.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

const pad = (n) => String(n).padStart(2, '0'), dayOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const monday = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; })();
const dayN = (n) => { const d = new Date(monday); d.setDate(d.getDate() + n); return dayOf(d); };

test('extra teams: Schedules', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept, wk = dayN(0), d1 = dayN(1), d2 = dayN(2), d3 = dayN(3);
  const c = (await W.admin.post('/api/admin/users', { name: 'Cora Coach', username: 'cora', role: 'manager' })).json;
  const cora = await new Client(srv.url).login('cora', c.tempPassword); await cora.post('/api/me/password', { current: c.tempPassword, password: W.PW });
  const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: c.id, departmentId: D })).json.id;
  await W.tay.put('/api/teams/' + A + '/modules', { schedules: true }); await cora.put('/api/teams/' + C + '/modules', { schedules: true });
  const sa = '/api/teams/' + A + '/schedule', sc = '/api/teams/' + C + '/schedule';
  await W.tay.put(sa + '/day', { userId: W.ids.lani, day: d1, start: 480, end: 1020, blocks: [] });
  await W.tay.put(sa + '/day', { userId: W.ids.jake, day: d1, start: 540, end: 1080, blocks: [] });
  await W.tay.post(sa + '/publish', { week: wk });
  await W.tay.put(sa + '/day', { userId: W.ids.lani, day: d2, start: 600, end: 900, blocks: [] });   // draft only
  await W.tay.post('/api/people/' + W.ids.laniPerson + '/entries', { date: d3, hours: 4, cat: 'planned', type: 'PTO', note: 'dentist downtown' });
  assert.strictEqual((await W.dina.post('/api/people/' + W.ids.laniPerson + '/extra-teams', { teamId: C })).status, 200);

  await t.test('the extra team’s manager sees her published shifts, read-only', async () => {
    const d = (await cora.get(sc + '?week=' + wk)).json;
    assert.deepStrictEqual(d.extras.map((x) => [x.name, x.home]), [['Lani K', 'Team A']]);
    assert.strictEqual(d.extraPub[W.ids.lani][d1].start, 480); assert.strictEqual(d.extraPub[W.ids.lani][d2], undefined, 'never the draft');
    assert.deepStrictEqual(d.extraOff[W.ids.lani][d3], [{ off: true }]);
    const js = JSON.stringify(d); assert.ok(!js.includes('dentist') && !js.includes('PTO'), 'no type, hours or notes');
    assert.ok(!d.agents.some((x) => x.id === W.ids.lani), 'not one of the rows she plans');
    assert.ok(!js.includes('Jake'), 'nobody else from Team A');
    assert.strictEqual((await cora.put(sc + '/day', { userId: W.ids.lani, day: d1, start: 600, end: 900, blocks: [] })).status, 400, 'only her home team plans her');
  });

  await t.test('in the extra team’s own time zone', async () => {
    await cora.put(sc + '/tz', { tz: 'America/New_York' });
    assert.strictEqual((await cora.get(sc + '?week=' + wk)).json.extraPub[W.ids.lani][d1].start, 540, '8am Chicago is 9am New York');
  });

  await t.test('her extra team’s schedule opens for her only when the team can see the schedule', async () => {
    assert.strictEqual((await W.lani.get(sc + '?week=' + wk)).status, 403);
    assert.ok(!(await W.lani.get('/api/schedules')).json.teams.some((x) => x.id === C));
    await cora.put(sc + '/teamview', { on: true });
    const d = (await W.lani.get(sc + '?week=' + wk)).json;
    assert.strictEqual(d.role, 'agent'); assert.ok(Object.values(d.mine).some((x) => x && x.start === 540), 'her own shifts, from her home team');
    const me = d.whole.agents.find((x) => x.id === W.ids.lani); assert.strictEqual(me.home, 'Team A');
    assert.ok(!JSON.stringify(d).includes('dentist'));
    assert.strictEqual((await W.jake.get(sc + '?week=' + wk)).status, 403, 'not on Team C');
  });

  await t.test('her home team still plans and publishes her as before', async () => {
    const d = (await W.tay.get(sa + '?week=' + wk)).json;
    assert.ok(d.agents.some((x) => x.id === W.ids.lani)); assert.deepStrictEqual(d.extras, []);
    assert.strictEqual((await W.lani.get(sa + '?week=' + wk)).json.mine[d1].start, 480);
  });
});
