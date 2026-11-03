'use strict';
// Sharing a team with another manager: who can share, the three levels, end dates, agents read-only, 1x1s never.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('team sharing', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W, A = W.teams.A;
  // Max also runs Team C in Dina's department (so he's a manager there), with an agent, Cara. Nia runs Team D, outside it.
  const C = (await W.dina.post('/api/director/teams', { name: 'Team C', ownerId: ids.max })).json.id;
  const mk = async (name, username, role, teamId) => { const r = await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' }); const c = await new Client(srv.url).login(username, r.json.tempPassword); await c.post('/api/me/password', { current: r.json.tempPassword, password: W.PW }); ids[username] = r.json.id; return c; };
  const cara = await mk('Cara C', 'cara', 'agent', C), nia = await mk('Nia N', 'nia', 'manager');
  const D = (await W.admin.post('/api/admin/teams', { name: 'Team D', ownerId: ids.nia })).json.id, dan = await mk('Dan D', 'dan', 'agent', D);
  await W.tay.put('/api/teams/' + A + '/notes/day', { date: '2026-10-28', html: '<p>Huddle</p>', force: true });
  const share = (who, body) => W[who].post('/api/teams/' + A + '/shares', body);
  const notesOf = (c) => c.get('/api/teams/' + A + '/notes');

  await t.test('only the team’s manager or director can share it; never admins', async () => {
    assert.strictEqual((await W.admin.get('/api/teams/' + A + '/shares')).status, 403);
    assert.strictEqual((await share('admin', { userId: ids.max, level: 'notes' })).status, 403);
    assert.strictEqual((await W.admin.post('/api/teams/' + A + '/access', { userId: ids.max, level: 'edit' })).status, 404, 'the old admin sharing is gone');
    assert.strictEqual((await share('max', { userId: ids.max, level: 'notes' })).status, 403);
    assert.strictEqual((await share('lani', { userId: ids.max, level: 'notes' })).status, 403);
    assert.ok(!('access' in (await W.admin.get('/api/admin/teams')).json.teams[0]), 'admins don’t even see who it’s shared with');
  });

  await t.test('only managers in the same department can be chosen', async () => {
    const c = (await W.tay.get('/api/teams/' + A + '/shares')).json.candidates.map((x) => x.name);
    assert.deepStrictEqual(c, ['Max Manager']);
    assert.strictEqual((await share('tay', { userId: ids.nia, level: 'notes' })).status, 400);
    assert.strictEqual((await share('tay', { userId: ids.dina, level: 'notes' })).status, 400, 'not directors');
  });

  await t.test('team notes level: read and write the notes, nothing else', async () => {
    assert.strictEqual((await share('tay', { userId: ids.max, level: 'notes', until: null })).status, 200);
    assert.strictEqual((await notesOf(W.max)).status, 200);
    assert.strictEqual((await W.max.put('/api/teams/' + A + '/notes/day', { date: '2026-10-29', html: '<p>Max covering</p>', force: true })).status, 200);
    assert.strictEqual((await W.max.get('/api/teams/' + A)).status, 403, 'no attendance');
    assert.ok(!(await W.max.get('/api/teams')).json.teams.some((x) => x.id === A));
    assert.strictEqual((await W.max.put('/api/teams/' + A + '/note-takers', { userIds: [] })).status, 403, 'no team settings');
    const mine = (await W.max.get('/api/team-notes')).json.teams.find((x) => x.id === A);
    assert.deepStrictEqual([mine.shared.level, mine.shared.until], ['notes', null]);
    assert.deepStrictEqual((await W.max.get('/api/shares/mine')).json.shares.map((s) => s.name), ['Team A']);
  });

  await t.test('their agents read along only when the sharing manager allows it', async () => {
    assert.strictEqual((await notesOf(cara)).status, 403);
    await W.tay.patch('/api/teams/' + A + '/shares/' + ids.max, { agents: true });
    assert.strictEqual((await notesOf(cara)).status, 200);
    assert.strictEqual((await cara.put('/api/teams/' + A + '/notes/day', { date: '2026-10-30', html: '<p>x</p>', force: true })).status, 403, 'read-only');
    assert.ok((await cara.get('/api/team-notes')).json.teams.find((x) => x.id === A).shared.readOnly);
    assert.strictEqual((await notesOf(dan)).status, 403, 'not agents of other managers');
  });

  await t.test('notes and attendance (view), then full cover; 1x1s are never part of it', async () => {
    await W.tay.patch('/api/teams/' + A + '/shares/' + ids.max, { level: 'attview' });
    assert.strictEqual((await W.max.get('/api/teams/' + A)).status, 200);
    const entry = { date: '2026-10-05', hours: 8, cat: 'absent', type: 'Sick' };
    assert.strictEqual((await W.max.post('/api/people/' + ids.laniPerson + '/entries', entry)).status, 403);
    await W.tay.patch('/api/teams/' + A + '/shares/' + ids.max, { level: 'full' });
    assert.strictEqual((await W.max.post('/api/people/' + ids.laniPerson + '/entries', entry)).status, 200);
    assert.ok(!(await W.max.get('/api/oneones')).json.canStart.some((a) => a.id === ids.lani), 'can’t start 1x1s with the team’s agents');
    assert.strictEqual((await W.max.post('/api/oneones', { agentId: ids.lani })).status, 400);
    assert.strictEqual((await W.max.get('/api/teams/' + A + '/shares')).status, 403, 'and can’t share it on');
  });

  await t.test('covering ends on its date; end dates can’t be in the past', async () => {
    assert.strictEqual((await W.tay.patch('/api/teams/' + A + '/shares/' + ids.max, { until: '2020-01-01' })).status, 400);
    const today = new Date().toLocaleDateString('en-CA');
    await W.tay.patch('/api/teams/' + A + '/shares/' + ids.max, { level: 'notes', until: today });
    assert.strictEqual((await W.max.get('/api/team-notes')).json.teams.find((x) => x.id === A).shared.until, today, 'covering through today');
    const { DatabaseSync } = require('node:sqlite'), fs = require('node:fs'), path = require('node:path');
    const db = new DatabaseSync(path.join(srv.dir, fs.readdirSync(srv.dir).find((f) => f.endsWith('.db'))));
    db.prepare("UPDATE team_access SET until='2026-01-01' WHERE user_id=?").run(ids.max); db.close();   // as if the date had passed
    assert.strictEqual((await notesOf(W.max)).status, 403);
    assert.ok(!(await W.max.get('/api/team-notes')).json.teams.some((x) => x.id === A));
  });

  await t.test('the director can share too, and stopping takes it away', async () => {
    assert.strictEqual((await share('dina', { userId: ids.max, level: 'notes', until: null })).status, 200);
    assert.strictEqual((await notesOf(W.max)).status, 200);
    assert.strictEqual((await W.dina.get('/api/teams/' + D + '/shares')).status, 403, 'not a team in her department');
    await W.dina.del('/api/teams/' + A + '/shares/' + ids.max);
    assert.strictEqual((await notesOf(W.max)).status, 403);
  });

  await t.test('a share ends when that person stops being a manager; what they wrote stays', async () => {
    await share('tay', { userId: ids.max, level: 'notes', until: null });
    await W.admin.patch('/api/admin/users/' + ids.max, { role: 'agent' });
    await W.admin.patch('/api/admin/users/' + ids.max, { role: 'manager' });
    assert.strictEqual((await notesOf(W.max)).status, 403, 'not given back by becoming a manager again');
    const n = (await notesOf(W.tay)).json.notes.find((x) => x.date === '2026-10-29');
    assert.ok(n && /Max covering/.test(n.html) && n.contributors.includes('Max Manager'));
  });
});
