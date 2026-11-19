'use strict';
// Gaps closed after the Nov 18 review: a director taking someone who waits to be placed elsewhere, the 1x1 rule when a move
// happens in two steps (off a team, then onto one), an admin linking a sign-in to someone's attendance record, Messages
// sending earlier messages to someone who joined later, and the 24-hour limit on Undo while someone waits to be placed.
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, seed, Client, day } = require('./helpers');

test('moves in two steps, waiting people, admin links and late joiners', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept, PW = W.PW, I = W.ids;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const cora = await mkUser('Cora Coach', 'cora', 'manager'), erin = await mkUser('Erin East', 'erin', 'manager'), drew = await mkUser('Drew Dale', 'drew', 'director');
  const zed = await mkUser('Zed Zone', 'zed', 'manager'), yuri = await mkUser('Yuri Yates', 'yuri', 'director');
  const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: cora.id, departmentId: D })).json.id;
  const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales', directorId: drew.id })).json.id;
  const E = (await W.admin.post('/api/admin/teams', { name: 'Team E', ownerId: erin.id, departmentId: D2 })).json.id;
  const D3 = (await W.admin.post('/api/admin/departments', { name: 'Billing', directorId: yuri.id })).json.id;
  const Z = (await W.admin.post('/api/admin/teams', { name: 'Team Z', ownerId: zed.id, departmentId: D3 })).json.id;
  const jp = I.jakePerson, lp = I.laniPerson;
  const start = async (agentId, text) => { const id = (await W.tay.post('/api/oneones', { agentId })).json.id; await W.tay.put('/api/oneones/' + id + '/day', { date: day(-7), html: '<p>' + text + '</p>', version: 0 }); return id; };
  const thJ = await start(I.jake, 'Jake goals'), thL = await start(I.lani, 'Lani goals');

  await t.test('someone waiting to be placed is only placed by that department (or an admin)', async () => {
    const id = (await W.tay.post('/api/people/' + jp + '/transfer', { deptId: D2 })).json.id;
    assert.equal((await yuri.s.post('/api/people/' + jp + '/move', { teamId: Z })).status, 400, 'another department’s director');
    assert.equal((await W.dina.post('/api/people/' + jp + '/move', { teamId: A })).status, 400, 'the director they came from');
    assert.equal((await yuri.s.get('/api/people/' + jp)).status, 403);
    assert.equal((await drew.s.get('/api/moves/waiting')).json.waiting.length, 1, 'still waiting');
    assert.equal((await drew.s.post('/api/people/' + jp + '/move', { teamId: E })).status, 200, 'their own director may');
    assert.deepEqual((await drew.s.get('/api/moves/waiting')).json.waiting, []);
    assert.equal((await W.tay.post('/api/moves/' + id + '/undo')).status, 400, 'placed: no taking back');
    assert.equal((await erin.s.get('/api/moves/notices')).json.items.some((x) => x.kind === 'joined' && x.person === jp), true);
    assert.equal((await W.tay.get('/api/oneones/' + thJ)).status, 403); assert.equal((await erin.s.get('/api/people/' + jp)).status, 200);
  });

  await t.test('off a team, then onto one in another department: only the agent keeps the 1x1', async () => {
    assert.equal((await W.admin.post('/api/people/' + lp + '/move', { teamId: null })).status, 200);
    assert.equal((await W.tay.get('/api/oneones/' + thL)).status, 200, 'nothing changes while they’re on no team');
    assert.equal((await W.admin.post('/api/people/' + lp + '/move', { teamId: E })).status, 200);
    assert.equal((await W.tay.get('/api/oneones/' + thL)).status, 403, 'the old manager');
    assert.ok(!(await erin.s.get('/api/oneones')).json.threads.some((x) => x.with.id === I.lani), 'the new manager');
    const mine = (await W.lani.get('/api/oneones/mine')).json; assert.ok(mine.entries.some((e) => /Lani goals/.test(e.html)), 'the agent still reads it');
    const arch = mine.threads.find((x) => x.archive); assert.ok(arch);
    for (const c of [drew.s, W.dina, erin.s, W.admin]) assert.equal((await c.get('/api/oneones/' + arch.id)).status, 403);
  });

  await t.test('off a team, then onto another in the same department: the new manager gets the 1x1', async () => {
    const kim = await mkUser('Kim Kay', 'kim', 'agent', A), kp = (await kim.s.get('/api/me')).json.user.personId, th = await start(kim.id, 'Kim goals');
    assert.equal((await W.dina.post('/api/people/' + kp + '/move', { teamId: null })).status, 200);
    assert.equal((await cora.s.post('/api/people/' + kp + '/claim', { teamId: C })).status, 200);
    assert.equal((await W.tay.get('/api/oneones/' + th)).status, 403);
    const got = (await cora.s.get('/api/oneones')).json.threads.find((x) => x.with.id === kim.id); assert.ok(got, 'handed to the receiving manager');
    const e = (await cora.s.get('/api/oneones/' + got.id)).json.entries.find((x) => x.date === day(-7)); assert.ok(e && e.handed && /Kim goals/.test(e.html));
    assert.equal((await W.dina.get('/api/oneones/' + got.id)).status, 200, 'the director still reads');
  });

  await t.test('off a team and back on the same one: nothing changes', async () => {
    const ned = await mkUser('Ned Nash', 'ned', 'agent', A), np = (await ned.s.get('/api/me')).json.user.personId, th = await start(ned.id, 'Ned goals');
    await W.admin.post('/api/people/' + np + '/move', { teamId: null }); await W.admin.post('/api/people/' + np + '/move', { teamId: A });
    const T = (await W.tay.get('/api/oneones/' + th)).json; assert.ok(T.entries.some((x) => /Ned goals/.test(x.html) && !x.handed));
    assert.equal((await W.tay.put('/api/oneones/' + th + '/day', { date: day(0), html: '<p>Welcome back</p>', version: 0 })).status, 200);
  });

  await t.test('Undo while waiting to be placed: 24 hours', async () => {
    const pat = await mkUser('Pat Pine', 'pat', 'agent', A), pp = (await pat.s.get('/api/me')).json.user.personId;
    const id = (await W.tay.post('/api/people/' + pp + '/transfer', { deptId: D2 })).json.id;
    const { DatabaseSync } = require('node:sqlite'), path = require('node:path'), db = new DatabaseSync(path.join(srv.dir, 'absence.db'));
    db.prepare('UPDATE person_moves SET at=at-? WHERE id=?').run(23 * 3600e3, id);
    assert.equal((await W.tay.post('/api/moves/' + id + '/undo')).status, 200, 'inside a day');
    const id2 = (await W.tay.post('/api/people/' + pp + '/transfer', { deptId: D2 })).json.id;
    db.prepare('UPDATE person_moves SET at=at-? WHERE id=?').run(25 * 3600e3, id2); db.close();
    assert.equal((await W.tay.post('/api/moves/' + id2 + '/undo')).status, 400, 'after a day it’s the other department’s to place');
    assert.equal((await drew.s.get('/api/moves/waiting')).json.waiting.length, 1);
  });

  await t.test('an admin can’t reach attendance by linking a sign-in to a record', async () => {
    const op = I.olivePerson, me = (await W.admin.get('/api/me')).json.user.id;
    assert.equal((await W.admin.patch('/api/admin/users/' + me, { personId: op })).status, 400, 'their own account');
    assert.equal((await W.admin.get('/api/people/' + op)).status, 403);
    assert.equal((await W.admin.patch('/api/admin/users/' + I.max, { personId: op })).status, 400, 'a record that already has a sign-in');
    assert.equal((await W.admin.post('/api/admin/users', { name: 'Second Olive', username: 'olive2', role: 'agent', personId: op })).status, 400);
    assert.equal((await W.admin.post('/api/admin/users', { name: 'Able Admin', username: 'able', role: 'admin', personId: op })).status, 400);
    assert.equal((await W.admin.patch('/api/admin/users/' + I.olive, { personId: op })).status, 200, 'their own record again is fine');
  });

  await t.test('Messages: someone added later is never sent what came before', async () => {
    const a = await mkUser('Quin Quill', 'quin', 'agent', A), b = await mkUser('Rae Rowe', 'rae', 'agent', A), c = await mkUser('Sam Shaw', 'sam', 'agent', A);
    const cid = (await W.tay.post('/api/messages/convs', { userIds: [a.id, b.id], title: 'Huddle' })).json.id;
    const mid = (await W.tay.post('/api/messages/convs/' + cid + '/messages', { body: 'before Sam joined' })).json.message.id;
    assert.equal((await W.tay.post('/api/messages/convs/' + cid + '/members', { userIds: [c.id] })).status, 200);
    const listen = (cl) => { const got = [], u = new URL(srv.url + '/api/messages/stream'); const req = http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { Cookie: cl.cookie } }, (res) => res.on('data', (d) => got.push(String(d)))); return { got, req }; };
    const late = listen(c.s), early = listen(b.s); await new Promise((r) => setTimeout(r, 300));
    await a.s.put('/api/messages/convs/' + cid + '/messages/' + mid + '/react', { kind: 'like' });
    await W.tay.patch('/api/messages/convs/' + cid + '/messages/' + mid, { body: 'before Sam joined, edited' });
    const after = (await W.tay.post('/api/messages/convs/' + cid + '/messages', { body: 'hello Sam' })).json.message.id; assert.ok(after > mid);
    await new Promise((r) => setTimeout(r, 300)); late.req.destroy(); early.req.destroy();
    assert.ok(!/before Sam joined/.test(late.got.join('')), 'not the earlier message'); assert.ok(/hello Sam/.test(late.got.join('')), 'new messages still arrive');
    assert.ok(/before Sam joined, edited/.test(early.got.join('')), 'people who were there still get the change');
  });
});
