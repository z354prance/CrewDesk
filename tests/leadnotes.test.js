'use strict';
// Leadership notes: a department's director and the managers who own a team in it keep dated meeting notes together.
// Agents (even in the department), managers outside it and admins never see them. Department notes stay separate.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('leadership notes', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { ids } = W, D = W.dept;
  // Max also runs Team C inside the department; Nia runs a team outside it
  await W.dina.post('/api/director/teams', { name: 'Team C', ownerId: ids.max });
  const r0 = await W.admin.post('/api/admin/users', { name: 'Nia N', username: 'nia', role: 'manager' });
  const nia = await new Client(srv.url).login('nia', r0.json.tempPassword); await nia.post('/api/me/password', { current: r0.json.tempPassword, password: 'correcthorse9' });
  await W.admin.post('/api/admin/teams', { name: 'Team D', ownerId: ids.nia });
  const base = '/api/leadnotes/' + D;
  const put = (c, date, html) => c.put(base + '/notes/day', { date, html, force: true });
  const read = (c) => c.get(base + '/notes');
  const outsiders = [['lani (agent in the department)', W.lani], ['jake', W.jake], ['olive', W.olive], ['nia (manager outside)', nia], ['admin', W.admin]];

  await t.test('the director and the department’s managers read and write', async () => {
    assert.strictEqual((await put(W.dina, '2026-11-02', '<p>Staffing plan for December</p>')).status, 200);
    assert.strictEqual((await put(W.tay, '2026-11-02', '<p>Staffing plan for December, plus Tay’s numbers</p>')).status, 200);
    assert.strictEqual((await put(W.max, '2026-11-09', '<p>Coverage for the holidays: <span class="mention" data-user="' + ids.dina + '">@Dina Director</span> to approve</p>')).status, 200);
    for (const c of [W.dina, W.tay, W.max]) {
      const r = await read(c); assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.json.notes.map((n) => n.date), ['2026-11-09', '2026-11-02']);
      assert.strictEqual(r.json.kind, 'lead');
    }
    assert.deepStrictEqual((await W.tay.get('/api/lead-notes')).json.departments.map((d) => d.name), ['Support']);
    const names = (await read(W.dina)).json.members.map((m) => m.name).sort();
    assert.deepStrictEqual(names, ['Dina Director', 'Max Manager', 'Tay Rivers'], 'members are the leaders only');
  });

  await t.test('agents, managers outside the department and admins never see them', async () => {
    for (const [who, c] of outsiders) {
      assert.strictEqual((await read(c)).status, 403, who);
      assert.strictEqual((await put(c, '2026-11-10', '<p>x</p>')).status, 403, who);
      assert.deepStrictEqual((await c.get('/api/lead-notes')).json.departments, [], who);
      assert.strictEqual((await c.put(base + '/board', { blurb: '<p>x</p>' })).status, 403, who);
    }
  });

  await t.test('they stay out of Department notes, and an agent can’t be @mentioned in them', async () => {
    assert.ok(!(await W.lani.get('/api/departments/' + D + '/notes')).json.notes.some((n) => /Staffing|Coverage/.test(n.text || n.html)));
    await put(W.tay, '2026-11-03', '<p>Ask <span class="mention" data-user="' + ids.lani + '">@Lani K</span> about it</p>');
    const n = (await read(W.tay)).json.notes.find((x) => x.date === '2026-11-03');
    assert.ok(!n.html.includes('data-user="' + ids.lani + '"'), 'the mention is dropped: ' + n.html);
    assert.strictEqual((await W.lani.get('/api/notes-unread')).json.team.mention, false, 'and nothing reaches the agent');
  });

  await t.test('pictures are for the leaders only', async () => {
    const up = await W.tay.post(base + '/images', { data: PNG }); assert.strictEqual(up.status, 200, up.text);
    assert.match(up.json.url, /^\/api\/leadnotes\/\d+\/images\/\d+$/);
    assert.strictEqual((await W.dina.get(up.json.url)).status, 200);
    for (const [who, c] of outsiders) assert.strictEqual((await c.get(up.json.url)).status, 403, who);
  });

  await t.test('search finds them for the leaders only', async () => {
    const g = async (c) => ((await c.get('/api/search?q=Staffing')).json.groups.find((x) => x.kind === 'leadNotes') || { items: [] }).items;
    assert.strictEqual((await g(W.max)).length, 1);
    for (const [who, c] of outsiders) assert.strictEqual((await g(c)).length, 0, who);
  });

  await t.test('removing days works with Undo; the admin’s log has neither text nor these actions', async () => {
    const days = (await W.tay.get(base + '/notes/days')).json.days, id = days.find((d) => d.date === '2026-11-03').id;
    assert.strictEqual((await W.lani.get(base + '/notes/days')).status, 403);
    const r = await W.tay.post(base + '/notes/remove', { ids: [id] }); assert.strictEqual(r.json.removed, 1);
    assert.ok(!(await read(W.tay)).json.notes.some((n) => n.date === '2026-11-03'));
    assert.strictEqual((await W.tay.post(base + '/notes/restore', { batch: r.json.batch })).json.restored, 1);
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
    assert.ok(!/lead\.notes|Staffing|Coverage/.test(log));
  });
});
