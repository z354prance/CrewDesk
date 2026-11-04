'use strict';
// Search across everything: each kind of result only reaches people who can already open it.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('search everything', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { A, B } = W.teams, today = new Date().toLocaleDateString('en-CA');
  await W.tay.put('/api/teams/' + A + '/notes/day', { date: today, html: '<p>Quarterly zebra review on Friday</p>', force: true });
  await W.max.put('/api/teams/' + B + '/notes/day', { date: today, html: '<p>Team B zebra stuff</p>', force: true });
  await W.dina.put('/api/departments/' + W.dept + '/notes/day', { date: today, html: '<p>Department zebra all-hands</p>', force: true });
  const th = (await W.tay.post('/api/oneones', { agentId: W.ids.lani })).json.id;
  await W.tay.put('/api/oneones/' + th + '/day', { date: today, html: '<p>Private zebra goals</p>', force: true });
  await W.lani.post('/api/notes', { title: 'My zebra list', body: 'just mine' });
  await W.lani.post('/api/cal/events', { title: 'Zebra dentist', date: today });
  await W.tay.put('/api/teams/' + A + '/modules', { files: true, sharednotes: true });
  await W.tay.post('/api/teams/' + A + '/shared-notes', { title: 'Zebra handbook', body: 'How we do things' });
  const S = (await W.tay.get('/api/files')).json.teams[0].id;
  await W.tay.req('POST', '/api/files/space/' + S + '/upload?name=zebra-plan.pdf', Buffer.from('%PDF-1.4 x'), { 'Content-Type': 'application/octet-stream' });

  const find = async (c, q = 'zebra') => { const r = await c.get('/api/search?q=' + encodeURIComponent(q)); assert.strictEqual(r.status, 200, r.text); return Object.fromEntries(r.json.groups.map((g) => [g.kind, g.items])); };
  const lani = await find(W.lani);
  assert.strictEqual(lani.teamNotes.length, 1, 'her own team’s notes, not team B’s'); assert.match(lani.teamNotes[0].snippet, /zebra/);
  assert.strictEqual(lani.deptNotes.length, 1); assert.strictEqual(lani.oneones.length, 1); assert.strictEqual(lani.notes.length, 1); assert.strictEqual(lani.events.length, 1);
  assert.strictEqual(lani.shared.length, 1); assert.strictEqual(lani.files.length, 1);
  const jake = await find(W.jake);
  assert.ok(!jake.oneones, 'someone else’s 1x1 never shows'); assert.ok(!jake.notes && !jake.events, 'nor anyone else’s planner'); assert.strictEqual(jake.teamNotes.length, 1);
  const olive = await find(W.olive);
  assert.deepStrictEqual(olive.teamNotes.map((x) => x.where), ['Team B']); assert.ok(!olive.shared && !olive.files && !olive.oneones && !olive.deptNotes, 'nothing from team A or its department');
  const dina = await find(W.dina);
  assert.strictEqual(dina.oneones.length, 1, 'the director reads 1x1s in her department'); assert.match(dina.oneones[0].where, /Tay Rivers and Lani K/);
  const max = await find(W.max); assert.ok(!max.oneones); assert.deepStrictEqual(max.teamNotes.map((x) => x.where), ['Team B']);
  assert.deepStrictEqual(await find(W.admin), {}, 'admins never get team data');
  assert.deepStrictEqual((await W.lani.get('/api/search?q=z')).json.groups, [], 'two letters at least');
  assert.strictEqual((await find(W.lani, '100%_')).teamNotes, undefined, 'wildcards are taken literally');
});
