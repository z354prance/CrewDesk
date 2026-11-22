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
    // Take back on the sending manager's Home, and nobody else's
    const sent = async (c) => (await c.get('/api/moves/notices')).json.items.filter((x) => x.kind === 'sent');
    const mine = await sent(W.tay); assert.equal(mine.length, 1); assert.equal(mine[0].id, id); assert.equal(mine[0].name, 'Pat Pine'); assert.equal(mine[0].department, 'Sales'); assert.ok(mine[0].until > Date.now() - 86400e3);
    for (const c of [cora.s, erin.s, drew.s, W.dina, pat.s, W.admin]) assert.deepEqual(await sent(c), []);
    const { DatabaseSync } = require('node:sqlite'), path = require('node:path'), db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'));
    db.prepare('UPDATE person_moves SET at=at-? WHERE id=?').run(23 * 3600e3, id);
    assert.equal((await W.tay.post('/api/moves/' + id + '/undo')).status, 200, 'inside a day');
    assert.deepEqual(await sent(W.tay), [], 'taken back: nothing left to take back');
    const id2 = (await W.tay.post('/api/people/' + pp + '/transfer', { deptId: D2 })).json.id;
    db.prepare('UPDATE person_moves SET at=at-? WHERE id=?').run(25 * 3600e3, id2); db.close();
    assert.equal((await W.tay.post('/api/moves/' + id2 + '/undo')).status, 400, 'after a day it’s the other department’s to place');
    assert.deepEqual(await sent(W.tay), [], 'no Take back after a day');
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

test('a team with no manager, the caller’s address and old shares', async (t) => {
  const srv = await startServer({ TRUST_PROXY_HOPS: '1' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept, PW = W.PW, I = W.ids;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const cora = await mkUser('Cora Coach', 'cora', 'manager'), erin = await mkUser('Erin East', 'erin', 'manager'), drew = await mkUser('Drew Dale', 'drew', 'director');
  const N = (await W.admin.post('/api/admin/teams', { name: 'Team N', departmentId: D })).json.id;   // no manager yet
  const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales', directorId: drew.id })).json.id;
  const E = (await W.admin.post('/api/admin/teams', { name: 'Team E', ownerId: erin.id, departmentId: D2 })).json.id;
  const start = async (agentId, text) => { const id = (await W.tay.post('/api/oneones', { agentId })).json.id; await W.tay.put('/api/oneones/' + id + '/day', { date: day(-7), html: '<p>' + text + '</p>', version: 0 }); return id; };
  const jp = I.jakePerson, lp = I.laniPerson, thJ = await start(I.jake, 'Jake goals'), thL = await start(I.lani, 'Lani goals');

  await t.test('moved to a team with no manager: the agent holds the 1x1, nobody writes', async () => {
    const mv = (await W.tay.post('/api/people/' + jp + '/transfer', { teamId: N })).json.id; assert.ok(mv);
    assert.equal((await W.tay.get('/api/oneones/' + thJ)).status, 403, 'the old manager no longer sees it');
    assert.ok(!(await W.tay.get('/api/oneones')).json.threads.some((x) => x.with.id === I.jake));
    assert.deepEqual((await W.tay.get('/api/oneones/with/' + I.jake)).json.threads, []);
    assert.equal((await W.tay.put('/api/oneones/' + thJ + '/day', { date: day(0), html: '<p>More</p>', version: 0 })).status, 403);
    assert.ok((await W.jake.get('/api/oneones/mine')).json.entries.some((e) => /Jake goals/.test(e.html)), 'the agent reads it');
    assert.equal((await W.dina.get('/api/oneones/' + thJ)).status, 200, 'the director still reads'); assert.equal((await W.admin.get('/api/oneones/' + thJ)).status, 403);
    assert.equal((await W.jake.get('/api/moves/notices')).json.items.find((x) => x.kind === 'moved').oneone, 'held');
    // Undo puts it back with the manager; then move again for the rest
    assert.equal((await W.tay.post('/api/moves/' + mv + '/undo')).status, 200); assert.equal((await W.tay.get('/api/oneones/' + thJ)).status, 200);
    assert.equal((await W.tay.post('/api/people/' + jp + '/transfer', { teamId: N })).status, 200);
  });
  await t.test('when that team gets a manager, the history reaches them', async () => {
    assert.equal((await W.admin.patch('/api/teams/' + N, { ownerId: cora.id })).status, 200);
    const got = (await cora.s.get('/api/oneones')).json.threads.find((x) => x.with.id === I.jake); assert.ok(got, 'the new manager has it');
    const e = (await cora.s.get('/api/oneones/' + got.id)).json.entries.find((x) => x.date === day(-7)); assert.ok(e && e.handed && /Jake goals/.test(e.html));
    assert.equal((await cora.s.put('/api/oneones/' + got.id + '/day', { date: day(0), html: '<p>Welcome</p>', version: 0 })).status, 200);
    assert.equal((await W.tay.get('/api/oneones/' + got.id)).status, 403);
  });
  await t.test('held, then on to another department: only the agent keeps it', async () => {
    const N2 = (await W.admin.post('/api/admin/teams', { name: 'Team N2', departmentId: D })).json.id;
    assert.equal((await W.tay.post('/api/people/' + lp + '/transfer', { teamId: N2 })).status, 200);
    assert.equal((await W.admin.post('/api/people/' + lp + '/move', { teamId: E })).status, 200);
    assert.equal((await W.tay.get('/api/oneones/' + thL)).status, 403);
    for (const c of [erin.s, cora.s]) assert.ok(!(await c.get('/api/oneones')).json.threads.some((x) => x.with.id === I.lani));
    const mine = (await W.lani.get('/api/oneones/mine')).json; assert.ok(mine.threads.some((x) => x.archive)); assert.ok(mine.entries.some((e) => /Lani goals/.test(e.html)));
    const arch = mine.threads.find((x) => x.archive); for (const c of [drew.s, W.dina]) assert.equal((await c.get('/api/oneones/' + arch.id)).status, 403);
  });

  await t.test('the caller’s address is the one the proxy added, not one they sent', async () => {
    // 100 wrong sign-ins from one network are the limit. Each try claims a different address first; the proxy's own entry is last.
    const tryIt = (n) => new Client(srv.url).req('POST', '/api/login', { username: 'nobody' + n, password: 'wrong-password-' + n }, { 'X-Forwarded-For': '203.0.113.' + (n % 250) + ', 198.51.100.7' });
    for (let i = 0; i < 100; i++) assert.equal((await tryIt(i)).status, 401);
    assert.equal((await tryIt(999)).status, 429, 'counted as one network, whatever address they claimed');
    assert.equal((await new Client(srv.url).req('POST', '/api/login', { username: 'nobody', password: 'wrong-password' }, { 'X-Forwarded-For': '198.51.100.8' })).status, 401, 'another network is not affected');
  });
  await t.test('a My files share stops when the two no longer work together', async () => {
    const olive = W.olive;   // on Team B, outside the department
    const ann = await mkUser('Ann Ash', 'ann', 'agent', A), bo = await mkUser('Bo Birch', 'bo', 'agent', A), bp = (await bo.s.get('/api/me')).json.user.personId;
    assert.equal((await ann.s.post('/api/files/me/enable', { on: true })).status, 200);
    const space = (await ann.s.get('/api/files')).json.me.id;
    const f = (await ann.s.post('/api/files/space/' + space + '/folder', { name: 'Shared stuff' })).json.item.id;
    assert.equal((await ann.s.put('/api/files/node/' + f + '/access', { people: [{ id: bo.id, can: 'view' }] })).status, 200);
    assert.equal((await bo.s.get('/api/files/shared')).json.items.length, 1); assert.equal((await bo.s.get('/api/files/space/' + space + '?folder=' + f)).status, 200);
    assert.equal((await W.admin.post('/api/people/' + bp + '/move', { teamId: E })).status, 200);   // another department
    assert.deepEqual((await bo.s.get('/api/files/shared')).json.items, []); assert.equal((await bo.s.get('/api/files/space/' + space + '?folder=' + f)).status, 403);
    assert.equal((await W.admin.post('/api/people/' + bp + '/move', { teamId: A })).status, 200);   // coworkers again: it works again
    assert.equal((await bo.s.get('/api/files/shared')).json.items.length, 1);
    assert.equal((await W.admin.patch('/api/admin/users/' + bo.id, { role: 'admin' })).status, 200);
    assert.equal((await bo.s.get('/api/files/space/' + space + '?folder=' + f)).status, 403, 'never an admin');
    assert.ok(olive);
  });
});
