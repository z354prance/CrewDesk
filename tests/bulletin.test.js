'use strict';
// Bulletin: announcements with "read by", polls, quick links, and a new agent's onboarding checklist. Who posts, who sees, admins never.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');

const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

test('bulletin: announcements, read by, who posts and who sees', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), { teams, dept } = s;
  const tA = 't' + teams.A, tB = 't' + teams.B, d = 'd' + dept;

  assert.equal((await s.admin.get('/api/bulletin')).status, 403, 'admins never see the bulletin');
  assert.equal((await s.admin.post('/api/bulletin', { kind: 'announce', scope: tA, title: 'Hi' })).status, 403);
  assert.equal((await s.lani.post('/api/bulletin', { kind: 'announce', scope: tA, title: 'Hi' })).status, 403, 'agents don’t post');
  assert.equal((await s.max.post('/api/bulletin', { kind: 'announce', scope: tA, title: 'Hi' })).status, 403, 'another team’s manager');
  assert.equal((await s.max.post('/api/bulletin', { kind: 'announce', scope: d, title: 'Hi' })).status, 403, 'a manager outside the department');
  assert.equal((await s.tay.post('/api/bulletin', { kind: 'announce', scope: tA, title: '' })).status, 400);

  const tayCan = (await s.tay.get('/api/bulletin')).json.canPost.map((c) => c.scope).sort();
  assert.deepEqual(tayCan, [d, tA].sort(), 'Tay posts to her team and her department');
  const id = (await s.tay.post('/api/bulletin', { kind: 'announce', scope: tA, title: 'New macros are live', body: 'Check the shared folder.' })).json.id;
  assert.ok(id);

  // who sees it
  const lani = (await s.lani.get('/api/bulletin')).json.posts.find((p) => p.id === id);
  assert.equal(lani.read, false); assert.equal(lani.readBy, undefined, 'agents don’t see who read it');
  assert.ok((await s.dina.get('/api/bulletin')).json.posts.some((p) => p.id === id), 'the team’s director sees it');
  assert.ok(!(await s.olive.get('/api/bulletin')).json.posts.some((p) => p.id === id), 'another team doesn’t');
  assert.ok(!(await s.max.get('/api/bulletin')).json.posts.some((p) => p.id === id));
  assert.equal((await s.olive.post('/api/bulletin/' + id + '/read')).status, 404);

  // read by
  let tay = (await s.tay.get('/api/bulletin')).json.posts.find((p) => p.id === id);
  assert.deepEqual(tay.readBy.map((r) => r.read), [false, false, false], 'Dina, Jake and Lani, none read yet');
  assert.equal((await s.lani.post('/api/bulletin/' + id + '/read')).status, 200);
  tay = (await s.tay.get('/api/bulletin')).json.posts.find((p) => p.id === id);
  assert.equal(tay.readBy.find((r) => r.name === 'Lani K').read, true);
  assert.equal((await s.lani.get('/api/bulletin')).json.posts.find((p) => p.id === id).read, true);

  // editing and removing: the poster or the team's leads
  assert.equal((await s.lani.patch('/api/bulletin/' + id, { title: 'x' })).status, 404);
  assert.equal((await s.dina.patch('/api/bulletin/' + id, { title: 'New macros are live!' })).status, 200, 'the director can edit');
  // a department-wide one reaches team A's agents but not team B (no department)
  const did = (await s.dina.post('/api/bulletin', { kind: 'announce', scope: d, title: 'Holiday hours', until: day(3) })).json.id;
  assert.ok((await s.jake.get('/api/bulletin')).json.posts.some((p) => p.id === did));
  assert.ok(!(await s.olive.get('/api/bulletin')).json.posts.some((p) => p.id === did));
  assert.equal((await s.dina.post('/api/bulletin', { kind: 'announce', scope: d, title: 'Old', until: day(-1) })).status, 400);
  assert.equal((await s.max.post('/api/bulletin', { kind: 'announce', scope: tB, title: 'B only' })).status, 200);
  assert.equal((await s.tay.del('/api/bulletin/' + id)).status, 200);
  assert.ok(!(await s.lani.get('/api/bulletin')).json.posts.some((p) => p.id === id));
});

test('bulletin: polls count votes without saying who', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), tA = 't' + s.teams.A;
  assert.equal((await s.tay.post('/api/bulletin', { kind: 'poll', scope: tA, title: 'Lunch?', options: ['Tacos'] })).status, 400, 'two answers at least');
  const id = (await s.tay.post('/api/bulletin', { kind: 'poll', scope: tA, title: 'Team lunch?', options: ['Tacos', 'Pizza', ''] })).json.id;
  let l = (await s.lani.get('/api/bulletin')).json.posts.find((p) => p.id === id);
  assert.deepEqual(l.options, ['Tacos', 'Pizza']); assert.equal(l.results, undefined, 'agents see results when it closes');
  assert.equal((await s.lani.put('/api/bulletin/' + id + '/vote', { choice: 5 })).status, 400);
  assert.equal((await s.lani.put('/api/bulletin/' + id + '/vote', { choice: 0 })).status, 200);
  assert.equal((await s.jake.put('/api/bulletin/' + id + '/vote', { choice: 1 })).status, 200);
  assert.equal((await s.jake.put('/api/bulletin/' + id + '/vote', { choice: 0 })).status, 200, 'people can change their vote');
  assert.equal((await s.olive.put('/api/bulletin/' + id + '/vote', { choice: 0 })).status, 404);
  assert.equal((await s.admin.put('/api/bulletin/' + id + '/vote', { choice: 0 })).status, 404);
  const tay = (await s.tay.get('/api/bulletin')).json.posts.find((p) => p.id === id);
  assert.deepEqual(tay.results, [2, 0]); assert.equal(tay.voters, 2);
  assert.ok(!JSON.stringify(tay).includes('Lani K'), 'no names on a poll');
  assert.equal((await s.tay.patch('/api/bulletin/' + id, { options: ['A', 'B'] })).status, 400, 'answers lock once people vote');
  assert.equal((await s.lani.patch('/api/bulletin/' + id, { close: true })).status, 404);
  assert.equal((await s.tay.patch('/api/bulletin/' + id, { close: true })).status, 200);
  l = (await s.lani.get('/api/bulletin')).json.posts.find((p) => p.id === id);
  assert.equal(l.closed, true); assert.deepEqual(l.results, [2, 0]); assert.equal(l.myChoice, 0);
  assert.equal((await s.lani.put('/api/bulletin/' + id + '/vote', { choice: 1 })).status, 400, 'closed');
});

test('bulletin: quick links and search', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), tA = 't' + s.teams.A;
  assert.equal((await s.tay.post('/api/bulletin', { kind: 'link', scope: tA, title: 'Ticket queue', url: 'javascript:alert(1)' })).status, 400, 'web addresses only');
  const a = (await s.tay.post('/api/bulletin', { kind: 'link', scope: tA, title: 'Ticket queue', url: 'https://example.com/queue' })).json.id;
  const b = (await s.tay.post('/api/bulletin', { kind: 'link', scope: tA, title: 'Wiki', url: 'https://example.com/wiki' })).json.id;
  let links = (await s.lani.get('/api/bulletin')).json.posts.filter((p) => p.kind === 'link').map((p) => p.id);
  assert.deepEqual(links, [a, b]);
  assert.equal((await s.lani.post('/api/bulletin/links/order', { ids: [b, a] })).status, 403);
  assert.equal((await s.tay.post('/api/bulletin/links/order', { ids: [b, a] })).status, 200);
  links = (await s.lani.get('/api/bulletin')).json.posts.filter((p) => p.kind === 'link').map((p) => p.id);
  assert.deepEqual(links, [b, a]);
  const g = (await s.lani.get('/api/search?q=queue')).json.groups.find((x) => x.kind === 'links');
  assert.equal(g.items[0].url, 'https://example.com/queue');
  assert.ok(!(await s.olive.get('/api/search?q=queue')).json.groups.some((x) => x.kind === 'links'), 'other teams don’t find it');
});

test('onboarding: a new agent’s checklist', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), { ids } = s;
  assert.equal((await s.lani.put('/api/onboarding/' + ids.jake, { items: ['x'] })).status, 404, 'agents can’t see each other’s');
  assert.equal((await s.max.put('/api/onboarding/' + ids.jake, { items: ['x'] })).status, 404, 'another team’s manager');
  assert.equal((await s.admin.get('/api/onboarding/' + ids.jake)).status, 404, 'admins never');
  assert.equal((await s.admin.get('/api/onboarding')).status, 403);
  assert.equal((await s.tay.put('/api/onboarding/' + ids.jake, { items: [] })).status, 400);
  let r = (await s.tay.put('/api/onboarding/' + ids.jake, { items: ['Set up your headset', 'Shadow a shift', 'Read the macros'] })).json;
  assert.equal(r.list.items.length, 3);
  // the agent sees and ticks theirs
  const mine = (await s.jake.get('/api/onboarding')).json.mine;
  assert.equal(mine.items.length, 3); assert.equal(mine.done, 0);
  assert.equal((await s.jake.get('/api/onboarding/' + ids.jake)).json.canEdit, false);
  assert.equal((await s.jake.put('/api/onboarding/' + ids.jake, { items: ['nope'] })).status, 403, 'the agent ticks but doesn’t rewrite');
  r = (await s.jake.patch('/api/onboarding/' + ids.jake + '/items/' + mine.items[0].id, { done: true })).json;
  assert.equal(r.list.done, 1); assert.equal(r.list.items[0].doneBy, 'Jake P');
  // leads see progress; the director too
  assert.equal((await s.tay.get('/api/onboarding')).json.people[0].list.done, 1);
  assert.equal((await s.dina.get('/api/onboarding')).json.people.length, 1);
  assert.equal((await s.max.get('/api/onboarding')).json.people.length, 0);
  // editing keeps ticks
  r = (await s.tay.put('/api/onboarding/' + ids.jake, { items: ['Set up your headset', 'Shadow two shifts', 'Read the macros'] })).json;
  assert.equal(r.list.items[0].done, true); assert.equal(r.list.done, 1);
  for (const i of r.list.items.slice(1)) await s.jake.patch('/api/onboarding/' + ids.jake + '/items/' + i.id, { done: true });
  assert.equal((await s.tay.get('/api/onboarding')).json.people.length, 0, 'done lists drop off leads’ Home');
  // never in the audit log as text
  const log = JSON.stringify((await s.admin.get('/api/admin/audit')).json || {});
  assert.ok(!log.includes('headset') && !log.includes('macros are'));
});
