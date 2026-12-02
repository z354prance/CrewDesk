'use strict';
// Team modules (turned on per team by its manager or director) and the Shared notes module.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('team modules and shared notes', async (t) => {
  const s1 = await startServer(), s2 = await startServer(); t.after(() => { s1.stop(); s2.stop(); });
  const W = await seed(s1.url), V = await seed(s2.url), { ids } = W, A = W.teams.A, B = W.teams.B;
  const base = '/api/teams/' + A + '/shared-notes';

  await t.test('off until the team turns it on; only its manager or director can', async () => {
    assert.strictEqual((await W.tay.get(base)).status, 403);
    assert.deepStrictEqual((await W.lani.get('/api/shared-notes')).json.teams, []);
    for (const [who, c] of [['lani', W.lani], ['max', W.max], ['admin', W.admin]]) assert.strictEqual((await c.put('/api/teams/' + A + '/modules', { sharednotes: true })).status, 403, who);
    assert.strictEqual((await W.dina.get('/api/teams/' + A + '/modules')).status, 200, 'the director can');
    assert.deepStrictEqual((await W.tay.get('/api/modules/teams')).json.teams.map((x) => x.name), ['Team A'], 'Choose modules lists the teams she runs');
    assert.ok((await W.dina.get('/api/modules/teams')).json.teams.some((x) => x.name === 'Team A'), 'and the ones a director oversees');
    for (const c of [W.lani, W.admin]) assert.deepStrictEqual((await c.get('/api/modules/teams')).json.teams, []);
    const r = await W.tay.put('/api/teams/' + A + '/modules', { sharednotes: true });
    assert.strictEqual(r.json.modules.find((m) => m.id === 'sharednotes').on, true);
    assert.strictEqual((await W.tay.put('/api/teams/' + A + '/modules', { bogus: true })).status, 400);
  });

  let nid, fid;
  await t.test('the manager writes; the team and director read; others and admins don’t', async () => {
    fid = (await W.tay.post(base + '/folders', { name: 'Procedures' })).json.id;
    assert.strictEqual((await W.tay.post(base + '/folders', { name: 'procedures' })).status, 400, 'no duplicate names');
    nid = (await W.tay.post(base, { title: 'Refund steps', body: '# Refunds\n- check the order', folderId: fid })).json.id;
    for (const c of [W.lani, W.jake, W.dina]) { const r = await c.get(base); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.notes[0].title, 'Refund steps'); assert.strictEqual(r.json.notes[0].folderId, fid); }
    for (const [who, c] of [['olive', W.olive], ['max', W.max], ['admin', W.admin]]) assert.strictEqual((await c.get(base)).status, 403, who);
    assert.strictEqual((await W.dina.post(base, { title: 'x', body: 'x' })).status, 403, 'the director only reads');
    // anyone on the team starts notes, and changes or deletes only the ones they started
    const own = (await W.lani.post(base, { title: 'My tips', body: 'x', folderId: fid })).json.id;
    let d = (await W.lani.get(base)).json; assert.strictEqual(d.canCreate, true); assert.strictEqual(d.canWrite, false);
    assert.deepStrictEqual(d.notes.map((n) => [n.title, n.canEdit]).sort(), [['My tips', true], ['Refund steps', false]]);
    assert.strictEqual((await W.lani.patch(base + '/' + nid, { body: 'x' })).status, 403, 'not someone else’s');
    assert.strictEqual((await W.lani.del(base + '/' + nid)).status, 403);
    assert.strictEqual((await W.lani.patch(base + '/' + own, { body: 'better', pinned: true, template: true })).status, 200);
    d = (await W.lani.get(base)).json; const mine = d.notes.find((n) => n.id === own);
    assert.deepStrictEqual([mine.body, mine.pinned, mine.template], ['better', false, false], 'pins and templates are for the writers');
    assert.strictEqual((await W.jake.patch(base + '/' + own, { body: 'y' })).status, 403, 'a teammate can’t change it');
    assert.strictEqual((await W.lani.post(base + '/folders', { name: 'Mine' })).status, 403, 'folders are for the writers');
    assert.strictEqual((await W.lani.get(base + '/bin')).status, 403, 'and the recycle bin');
    const gone = (await W.lani.del(base + '/' + own)).json;
    assert.strictEqual((await W.jake.post(base + '/bin/' + gone.bin + '/restore', {})).status, 403, 'only the one who deleted it puts it back');
    assert.strictEqual((await W.lani.post(base + '/bin/' + gone.bin + '/restore', {})).status, 200, 'Undo');
    assert.strictEqual((await W.tay.patch(base + '/' + own, { body: 'fixed' })).status, 200, 'the manager changes any note');
    assert.strictEqual((await W.tay.del(base + '/' + own)).status, 200);
    assert.deepStrictEqual((await W.lani.get('/api/shared-notes')).json.teams.map((x) => x.name), ['Team A']);
    assert.ok(!('agents' in (await W.lani.get(base)).json), 'agents don’t get the writer list');
  });

  await t.test('agents the manager picks can write too', async () => {
    assert.strictEqual((await W.tay.put(base + '/writers', { userIds: [ids.olive] })).status, 400, 'only agents on the team');
    await W.tay.put(base + '/writers', { userIds: [ids.lani] });
    assert.strictEqual((await W.lani.patch(base + '/' + nid, { body: '# Refunds\n- check the order\n- note it', pinned: true })).status, 200);
    const n = (await W.jake.get(base)).json.notes[0];
    assert.ok(n.pinned && /note it/.test(n.body) && n.editedBy === 'Lani K');
    assert.strictEqual((await W.jake.patch(base + '/' + nid, { body: 'x' })).status, 403);
  });

  await t.test('deleting a folder keeps its notes', async () => {
    await W.tay.del(base + '/folders/' + fid);
    const d = (await W.tay.get(base)).json;
    assert.deepStrictEqual([d.folders.length, d.notes.length, d.notes[0].folderId], [0, 1, null]);
    assert.strictEqual((await W.tay.patch(base + '/' + nid, { folderId: 999 })).status, 400);
  });

  await t.test('turning it off hides it and keeps the notes', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { sharednotes: false });
    assert.match((await W.lani.get(base)).json.error, /turned off/);
    await W.dina.put('/api/teams/' + A + '/modules', { sharednotes: true });
    assert.strictEqual((await W.lani.get(base)).json.notes.length, 1, 'all still there');
  });

  await t.test('an admin can turn a module off for every team, and sees counts only', async () => {
    const m = (await W.admin.get('/api/admin/modules')).json.modules.find((x) => x.id === 'sharednotes');
    assert.deepStrictEqual([m.allowed, m.teams], [true, 1]);
    assert.strictEqual((await W.tay.get('/api/admin/modules')).status, 403);
    await W.admin.put('/api/admin/modules', { module: 'sharednotes', allowed: false });
    assert.strictEqual((await W.lani.get(base)).status, 403);
    assert.ok(!(await W.tay.get('/api/teams/' + A + '/modules')).json.modules.some((m) => m.id === 'sharednotes'), 'no longer offered');
    await W.admin.put('/api/admin/modules', { module: 'sharednotes', allowed: true });
    assert.strictEqual((await W.lani.get(base)).status, 200);
    const acts = (await W.admin.get('/api/admin/audit')).json.history.map((h) => h.action);
    assert.ok(!acts.some((a) => a.startsWith('snotes.')), acts.join(','));
  });

  await t.test('they’re part of the team backup, and restore turns the module on', async () => {
    const f = (await W.tay.get('/api/teams/' + A + '/backup?parts=notes')).json;
    assert.strictEqual(f.sharedNotes.notes.length, 1);
    const post = (dry) => V.tay.req('POST', '/api/teams/' + V.teams.A + '/backup?parts=notes&dry=' + dry, JSON.stringify(f), { 'Content-Type': 'text/plain' });
    assert.strictEqual((await post(1)).json.sharedNotes.add, 1);
    await post(0);
    const d = (await V.lani.get('/api/teams/' + V.teams.A + '/shared-notes')).json;
    assert.strictEqual(d.notes[0].title, 'Refund steps');
    assert.strictEqual((await post(0)).json.sharedNotes.add, 0, 'nothing twice');
  });

  await t.test('importing from a document makes one note per date, titled and filed by that date', async () => {
    const r = await W.tay.post(base + '/import', { entries: [{ date: '2026-09-14', body: '## Kickoff\n- goals' }, { date: '2026-10-29', body: 'Refunds' }] });
    assert.deepStrictEqual([r.json.added, r.json.skipped], [2, 0]);
    const n = (await W.lani.get(base)).json.notes.find((x) => x.title === 'Mon, Sep 14, 2026');
    assert.ok(n && /Kickoff/.test(n.body), 'titled with its date');
    const d = new Date(n.createdAt); assert.deepStrictEqual([d.getFullYear(), d.getMonth(), d.getDate()], [2026, 8, 14], 'filed under its month');
    assert.strictEqual((await W.tay.post(base + '/import', { entries: [{ date: '2026-09-14', body: 'again' }] })).json.skipped, 1, 'safe to run twice');
    assert.strictEqual((await W.jake.post(base + '/import', { entries: [{ date: '2026-09-15', body: 'x' }] })).status, 403, 'writers only');
    assert.strictEqual((await W.tay.post(base + '/import', { entries: [{ date: 'soon', body: 'x' }] })).status, 400);
  });

  await t.test('another team’s notes stay separate', async () => {
    await W.max.put('/api/teams/' + B + '/modules', { sharednotes: true });
    assert.deepStrictEqual((await W.max.get('/api/teams/' + B + '/shared-notes')).json.notes, []);
    assert.strictEqual((await W.max.patch(base + '/' + nid, { body: 'x' })).status, 403);
    assert.strictEqual((await W.max.patch('/api/teams/' + B + '/shared-notes/' + nid, { body: 'x' })).status, 403, 'not through his own team');
  });
});
