'use strict';
// A person's own team comes first in every list of teams a page opens from (Today, Team status, Team notes, Shared notes,
// Website builds, Agent metrics, My metrics, Games, Files, the Crosstrain Matrix), so an agent on an extra team lands
// on their home team, and a manager lands on their own team before one shared with them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { startServer, seed, Client } = require('./helpers');

test('the home team comes first', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept;
  // "Aardvark Desk" sorts before Team A, so by name alone Lani's extra team would come first
  const c = (await W.admin.post('/api/admin/users', { name: 'Cora Coach', username: 'cora', role: 'manager' })).json;
  const cora = await new Client(srv.url).login('cora', c.tempPassword); await cora.post('/api/me/password', { current: c.tempPassword, password: W.PW });
  const X = (await W.admin.post('/api/admin/teams', { name: 'Aardvark Desk', ownerId: c.id, departmentId: D })).json.id;
  const all = { status: true, schedules: true, sharednotes: true, metrics: true, games: true, files: true };
  await W.tay.put('/api/teams/' + A + '/modules', all); await W.tay.put('/api/teams/' + A + '/modules', { mymetrics: true });
  await cora.put('/api/teams/' + X + '/modules', all); await cora.put('/api/teams/' + X + '/modules', { mymetrics: true });
  for (const t2 of [A, X]) await W.admin.put('/api/admin/teams/' + t2 + '/modules', { module: 'builds', on: true });
  assert.strictEqual((await W.dina.post('/api/people/' + W.ids.laniPerson + '/extra-teams', { teamId: X })).status, 200);
  const first = async (cl, url, pick = (j) => j.teams) => { const l = pick((await cl.get(url)).json); assert.ok(l.length >= 2, url + ' lists both teams'); return l[0].id; };

  await t.test('an agent on an extra team: their home team first everywhere', async () => {
    for (const url of ['/api/status/teams', '/api/team-notes', '/api/shared-notes', '/api/builds', '/api/me/metrics?list=1', '/api/play'])
      assert.strictEqual(await first(W.lani, url), A, url);
    const files = (await W.lani.get('/api/files')).json.teams; assert.strictEqual(files.length, 2); assert.match(files[0].name, /Team A/, 'Files');
  });

  await t.test('a manager: their own team before a team shared with them or one they only see', async () => {
    assert.strictEqual((await cora.post('/api/teams/' + X + '/shares', { userId: W.ids.tay, level: 'full' })).status, 200);
    assert.strictEqual(await first(W.tay, '/api/team-notes'), A, 'Team notes');
    assert.strictEqual(await first(W.tay, '/api/crosstrain', (j) => j.depts[0].teams), A, 'Crosstrain Matrix');
    assert.strictEqual(await first(cora, '/api/crosstrain', (j) => j.depts[0].teams), X, 'and the other manager’s own team first for them');
  });

  await t.test('Team notes no longer reopens the last team from an earlier visit', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'app-notes.js'), 'utf8');
    assert.ok(!js.includes("'at.tnTeam'"), 'nothing stored across visits');
  });
});
