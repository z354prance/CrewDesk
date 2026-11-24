'use strict';
// Save as draft in Team, Department and Leadership notes: a draft is kept on the server for its author alone until they
// post it. Nobody else sees it (other writers, the team, a director, admins), posting removes it, and it's dropped once its
// author can no longer write those notes.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, day } = require('./helpers');

test('note drafts', async (t) => {
  const s = await startServer(); t.after(() => s.stop());
  const W = await seed(s.url), { ids } = W, A = W.teams.A, D = W.dept, TODAY = day(0), Y = day(-1), Y2 = day(-2);
  const team = '/api/teams/' + A, dept = '/api/departments/' + D, lead = '/api/leadnotes/' + D;
  await W.tay.put(team + '/note-takers', { userIds: [ids.lani] });
  const dayOf = (c, base, date) => c.get(base + '/notes/day?date=' + date);
  const listOf = (c, base) => c.get(base + '/notes');

  await t.test('team notes: a draft is only ever its author’s', async () => {
    const r = await W.lani.put(team + '/notes/draft', { date: TODAY, html: '<p>Lani’s half-written notes</p>', base: null });
    assert.strictEqual(r.status, 200, r.text);
    assert.match((await dayOf(W.lani, team, TODAY)).json.draft.html, /half-written/);
    assert.deepStrictEqual((await listOf(W.lani, team)).json.drafts.map((x) => x.date), [TODAY]);
    // not posted: the team sees no notes for the day, and other writers see no draft
    for (const c of [W.tay, W.jake, W.lani]) assert.ok(!(await listOf(c, team)).json.notes.some((n) => n.date === TODAY));
    assert.strictEqual((await dayOf(W.tay, team, TODAY)).json.draft, null, 'the manager doesn’t see the note taker’s draft');
    assert.deepStrictEqual((await listOf(W.tay, team)).json.drafts, []);
    assert.deepStrictEqual((await listOf(W.jake, team)).json.drafts, [], 'a reader has none');
    // the director reads the team’s notes but never anyone’s draft
    const dd = await listOf(W.dina, team); if (dd.status === 200) assert.ok(!JSON.stringify(dd.json).includes('half-written'));
  });

  await t.test('only people who write the notes can save a draft; never admins', async () => {
    for (const [who, c] of [['jake (reads only)', W.jake], ['olive (another team)', W.olive], ['max (another team)', W.max], ['admin', W.admin]])
      assert.strictEqual((await c.put(team + '/notes/draft', { date: Y, html: '<p>x</p>' })).status, 403, who);
    assert.strictEqual((await W.tay.put(team + '/notes/draft', { date: Y, html: '<p> </p>' })).status, 400, 'empty');
    assert.strictEqual((await W.tay.put(team + '/notes/draft', { date: 'soon', html: '<p>x</p>' })).status, 400, 'bad date');
  });

  await t.test('two writers keep separate drafts of the same day', async () => {
    await W.tay.put(team + '/notes/draft', { date: TODAY, html: '<p>Tay’s version</p>' });
    assert.match((await dayOf(W.tay, team, TODAY)).json.draft.html, /Tay’s version/);
    assert.match((await dayOf(W.lani, team, TODAY)).json.draft.html, /half-written/);
  });

  await t.test('posting publishes it and removes only the poster’s draft', async () => {
    const r = await W.lani.put(team + '/notes/day', { date: TODAY, html: '<p>Lani’s finished notes</p>' });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual((await dayOf(W.lani, team, TODAY)).json.draft, null);
    assert.ok((await listOf(W.jake, team)).json.notes.some((n) => n.date === TODAY && /finished/.test(n.html)));
    const tay = (await dayOf(W.tay, team, TODAY)).json;
    assert.match(tay.draft.html, /Tay’s version/, 'Tay’s own draft stays');
    assert.strictEqual(tay.draft.base, null, 'it started before anything was posted, so posting it shows the conflict');
    assert.strictEqual((await W.tay.put(team + '/notes/day', { date: TODAY, html: tay.draft.html, version: tay.draft.base })).status, 409);
  });

  await t.test('discard returns the draft for Undo, and saving it again puts it back', async () => {
    const was = (await W.tay.del(team + '/notes/draft?date=' + TODAY)).json.draft;
    assert.match(was.html, /Tay’s version/);
    assert.strictEqual((await dayOf(W.tay, team, TODAY)).json.draft, null);
    assert.strictEqual((await W.tay.put(team + '/notes/draft', { date: TODAY, html: was.html, base: was.base })).status, 200);
    assert.match((await dayOf(W.tay, team, TODAY)).json.draft.html, /Tay’s version/);
    await W.tay.del(team + '/notes/draft?date=' + TODAY);
  });

  await t.test('moving a day’s notes takes the mover’s draft along', async () => {
    await W.tay.put(team + '/notes/day', { date: Y2, html: '<p>Two days ago</p>', force: true });
    const v = (await dayOf(W.tay, team, Y2)).json.note.version;
    await W.tay.put(team + '/notes/draft', { date: Y2, html: '<p>Two days ago, with more</p>', base: v });
    const m = await W.tay.post(team + '/notes/move', { from: Y2, to: Y, version: v }); assert.strictEqual(m.status, 200, m.text);
    assert.strictEqual((await dayOf(W.tay, team, Y2)).json.draft, null);
    const there = (await dayOf(W.tay, team, Y)).json;
    assert.match(there.draft.html, /with more/);
    assert.strictEqual(there.draft.base, there.note.version, 'still based on the notes it was written over');
  });

  await t.test('a draft goes once its author can’t write those notes any more', async () => {
    await W.lani.put(team + '/notes/draft', { date: Y, html: '<p>Lani again</p>' });
    await W.tay.put(team + '/note-takers', { userIds: [] });
    await listOf(W.jake, team);   // anyone opening the notes sweeps drafts nobody can reach
    await W.tay.put(team + '/note-takers', { userIds: [ids.lani] });
    assert.strictEqual((await dayOf(W.lani, team, Y)).json.draft, null, 'not back when they’re a note taker again');
  });

  await t.test('department notes: a manager’s draft is theirs alone; agents can’t draft', async () => {
    assert.strictEqual((await W.tay.put(dept + '/notes/draft', { date: TODAY, html: '<p>All-hands outline</p>' })).status, 200);
    assert.match((await dayOf(W.tay, dept, TODAY)).json.draft.html, /outline/);
    assert.deepStrictEqual((await listOf(W.tay, dept)).json.drafts.map((x) => x.date), [TODAY]);
    assert.strictEqual((await dayOf(W.dina, dept, TODAY)).json.draft, null, 'the director doesn’t see it');
    assert.ok(!(await listOf(W.lani, dept)).json.notes.some((n) => n.date === TODAY), 'agents see nothing posted');
    for (const [who, c] of [['lani', W.lani], ['admin', W.admin], ['max (outside)', W.max]]) assert.strictEqual((await c.put(dept + '/notes/draft', { date: TODAY, html: '<p>x</p>' })).status, 403, who);
    assert.strictEqual((await W.tay.put(dept + '/notes/day', { date: TODAY, html: '<p>All-hands, posted</p>', force: true })).status, 200);
    assert.strictEqual((await dayOf(W.tay, dept, TODAY)).json.draft, null);
  });

  await t.test('leadership notes: the director’s draft is theirs alone; agents and admins can’t', async () => {
    assert.strictEqual((await W.dina.put(lead + '/notes/draft', { date: TODAY, html: '<p>Leads only, still thinking</p>' })).status, 200);
    assert.match((await dayOf(W.dina, lead, TODAY)).json.draft.html, /still thinking/);
    assert.strictEqual((await dayOf(W.tay, lead, TODAY)).json.draft, null, 'the department’s manager doesn’t see it');
    for (const [who, c] of [['lani', W.lani], ['admin', W.admin], ['max (outside)', W.max]]) assert.strictEqual((await c.put(lead + '/notes/draft', { date: TODAY, html: '<p>x</p>' })).status, 403, who);
    assert.strictEqual((await W.dina.del(lead + '/notes/draft?date=' + TODAY)).status, 200);
    assert.deepStrictEqual((await listOf(W.dina, lead)).json.drafts, []);
  });

  await t.test('drafts never reach the audit log', async () => {
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
    for (const w of ['half-written', 'Tay’s version', 'outline', 'still thinking', 'with more']) assert.ok(!log.includes(w), w);
    assert.ok(!/draft/i.test(log.replace(/"drafts?":/g, '')), 'no draft events');
  });
});
