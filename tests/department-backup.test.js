'use strict';
// A director's department backup: every team in the department plus the director's own 1x1s with each manager.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const upload = (c, p, text) => c.req('POST', p, text, { 'Content-Type': 'text/plain; charset=utf-8' });

test('department backup', async (t) => {
  const s1 = await startServer(), s2 = await startServer(), s3 = await startServer(); t.after(() => { s1.stop(); s2.stop(); s3.stop(); });
  const A = await seed(s1.url), B = await seed(s2.url), C = await seed(s3.url);
  // on the first CrewDesk, Dina's department has Team A (Tay) and Team C (Max); she holds 1x1s with both managers
  const TC = (await A.dina.post('/api/director/teams', { name: 'Team C', ownerId: A.ids.max })).json.id;
  await A.dina.put('/api/teams/' + TC + '/notes/day', { date: '2026-10-27', html: '<p>Team C kickoff</p>', force: true });
  await A.tay.put('/api/teams/' + A.teams.A + '/notes/day', { date: '2026-10-28', html: '<p>Team A huddle</p>', force: true });
  await A.tay.post('/api/people/' + A.ids.laniPerson + '/entries', { date: '2026-10-09', hours: 8, cat: 'absent', type: 'Sick' });
  const agentTh = (await A.tay.post('/api/oneones', { agentId: A.ids.lani })).json.id;
  await A.tay.put('/api/oneones/' + agentTh + '/day', { date: '2026-10-22', html: '<p>Agent private</p>', force: true });
  for (const [who, day] of [['tay', '2026-10-20'], ['max', '2026-10-21']]) {
    const th = (await A.dina.post('/api/oneones', { agentId: A.ids[who] })).json.id;
    await A.dina.put('/api/oneones/' + th + '/day', { date: day, html: '<p>Coaching ' + who + '</p>', force: true });
  }
  let file;

  await t.test('only the department’s director can download it', async () => {
    for (const who of ['admin', 'tay', 'max', 'lani']) assert.strictEqual((await A[who].get('/api/departments/' + A.dept + '/backup')).status, 403, who);
    const r = await A.dina.get('/api/departments/' + A.dept + '/backup');
    assert.strictEqual(r.status, 200); assert.match(r.headers.get('content-disposition'), /crewdesk-department-support-/);
    file = r.json;
    assert.strictEqual(file.crewdesk, 'department-export');
    assert.deepStrictEqual(file.teams.map((x) => [x.team.name, x.manager && x.manager.username, x.oneones.length]), [['Team A', 'tay', 1], ['Team C', 'max', 1]]);
    assert.ok(!JSON.stringify(file).includes('Agent private'), 'agents’ 1x1s stay with their manager');
  });

  await t.test('restoring matches Team A, creates Team C with its manager, and brings back the 1x1s', async () => {
    const text = JSON.stringify(file);
    assert.strictEqual((await upload(B.tay, '/api/departments/' + B.dept + '/backup?dry=1', text)).status, 403);
    assert.strictEqual((await upload(B.dina, '/api/teams/' + B.teams.A + '/backup?dry=1', text)).status, 400, 'a department file isn’t a team file');
    const dry = (await upload(B.dina, '/api/departments/' + B.dept + '/backup?dry=1', text)).json;
    assert.deepStrictEqual(dry.teams.map((x) => [x.from, x.create, x.manager, x.result.notes.add, x.result.oneones.add]), [['Team A', false, 'Tay Rivers', 1, 1], ['Team C', true, 'Max Manager', 1, 1]]);
    assert.strictEqual((await B.dina.get('/api/director')).json.teams.length, 1, 'a preview creates nothing');
    const r = (await upload(B.dina, '/api/departments/' + B.dept + '/backup?dry=0', text)).json;
    assert.strictEqual(r.teams[0].result.attendance.add, 1);
    const teams = (await B.dina.get('/api/director')).json.teams;
    assert.deepStrictEqual(teams.map((x) => [x.name, x.owner]).sort(), [['Team A', 'Tay Rivers'], ['Team C', 'Max Manager']]);
    const tc = teams.find((x) => x.name === 'Team C');
    assert.match((await B.max.get('/api/teams/' + tc.id + '/notes')).json.notes[0].html, /kickoff/);
    for (const who of ['tay', 'max']) {
      const th = (await B[who].get('/api/oneones')).json.threads.find((x) => x.with.role === 'director');
      assert.ok(th, who + ' sees the 1x1 with the director');
      assert.match((await B[who].get('/api/oneones/' + th.id)).json.entries[0].html, new RegExp('Coaching ' + who));
    }
    const again = (await upload(B.dina, '/api/departments/' + B.dept + '/backup?dry=0', text)).json;
    assert.deepStrictEqual(again.teams.map((x) => [x.create, x.result.attendance.add, x.result.notes.add, x.result.oneones.add]), [[false, 0, 0, 0], [false, 0, 0, 0]], 'nothing twice');
  });

  await t.test('a team name already used outside the department is left alone; teams can be picked', async () => {
    await C.admin.post('/api/admin/teams', { name: 'Team C' });
    const dry = (await upload(C.dina, '/api/departments/' + C.dept + '/backup?dry=1', JSON.stringify(file))).json;
    assert.deepStrictEqual(dry.teams.map((x) => [x.from, x.conflict]), [['Team A', false], ['Team C', true]]);
    const r = (await upload(C.dina, '/api/departments/' + C.dept + '/backup?dry=0&teams=Team%2520A', JSON.stringify(file))).json;
    assert.deepStrictEqual(r.teams.map((x) => [x.from, x.skipped]), [['Team A', false], ['Team C', true]]);
    assert.ok(r.teams[1].conflict && !r.teams[1].result, 'the conflicting team got nothing');
    assert.strictEqual(r.teams[0].result.notes.add, 1);
    const only = (await upload(C.dina, '/api/departments/' + C.dept + '/backup?dry=1&teams=Team%2520C', JSON.stringify(file))).json;
    assert.ok(only.teams[0].skipped);
  });
});
