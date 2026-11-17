'use strict';
// Department notes: the department's managers and director write, its agents read, nobody else (admins included).
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client, day } = require('./helpers');
// meeting dates relative to today, so they stay inside the "unread" window whenever the tests run
const AUG = day(-106), SEP = day(-71), OCT = day(-47), NOV = day(-15), NOV2 = day(-14);

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('department notes', async (t) => {
  const s1 = await startServer(), s2 = await startServer(); t.after(() => { s1.stop(); s2.stop(); });
  const W = await seed(s1.url), V = await seed(s2.url), { ids } = W, D = W.dept;
  // Max also runs Team C inside the department (Team B, with Olive, stays outside it); Nia runs Team D outside it
  const C = (await W.dina.post('/api/director/teams', { name: 'Team C', ownerId: ids.max })).json.id;
  const mk = async (name, username, role, teamId) => { const r = await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' }); const c = await new Client(s1.url).login(username, r.json.tempPassword); await c.post('/api/me/password', { current: r.json.tempPassword, password: W.PW }); ids[username] = r.json.id; return c; };
  const cara = await mk('Cara C', 'cara', 'agent', C), nia = await mk('Nia N', 'nia', 'manager');
  await W.admin.post('/api/admin/teams', { name: 'Team D', ownerId: ids.nia });
  const put = (c, date, html) => c.put('/api/departments/' + D + '/notes/day', { date, html, force: true });
  const read = (c) => c.get('/api/departments/' + D + '/notes');

  await t.test('every manager in the department and its director write; nobody else does', async () => {
    assert.strictEqual((await put(W.tay, OCT, '<p>October all-hands</p>')).status, 200);
    assert.strictEqual((await put(W.max, OCT, '<p>October all-hands, with Max’s part: <span class="mention" data-user="' + ids.lani + '">@Lani K</span> wins</p>')).status, 200, 'same meeting, another manager');
    assert.strictEqual((await put(W.dina, NOV, '<p>November all-hands</p>')).status, 200);
    for (const [who, c] of [['nia', nia], ['lani', W.lani], ['cara', cara], ['admin', W.admin]]) assert.strictEqual((await put(c, NOV2, '<p>x</p>')).status, 403, who);
    const n = (await read(W.tay)).json.notes.find((x) => x.date === OCT);
    assert.deepStrictEqual(n.contributors, ['Tay Rivers', 'Max Manager']);
  });

  await t.test('agents in the department read; agents and managers outside it, and admins, don’t', async () => {
    for (const c of [W.lani, W.jake, cara]) assert.strictEqual((await read(c)).status, 200);
    for (const [who, c] of [['olive', W.olive], ['nia', nia], ['admin', W.admin]]) assert.strictEqual((await read(c)).status, 403, who);
    assert.deepStrictEqual((await W.lani.get('/api/dept-notes')).json.departments.map((d) => d.name), ['Support']);
    assert.deepStrictEqual((await W.olive.get('/api/dept-notes')).json.departments, []);
    assert.deepStrictEqual((await W.admin.get('/api/dept-notes')).json.departments, []);
  });

  await t.test('any of its managers changes the header and imports; agents can’t', async () => {
    assert.strictEqual((await W.max.put('/api/departments/' + D + '/board', { blurb: '<p>Monthly all-hands, first Monday</p>' })).status, 200);
    assert.strictEqual((await W.lani.put('/api/departments/' + D + '/board', { blurb: '<p>x</p>' })).status, 403);
    assert.match((await read(W.lani)).json.board.blurb, /first Monday/);
    const r = await W.tay.post('/api/departments/' + D + '/notes/import', { mode: 'skip', entries: [{ date: SEP, html: '<p>September all-hands</p>' }, { date: OCT, html: '<p>dupe</p>' }] });
    assert.deepStrictEqual([r.json.added, r.json.skipped], [1, 1]);
    assert.strictEqual((await W.lani.post('/api/departments/' + D + '/notes/import', { entries: [{ date: AUG, html: '<p>x</p>' }] })).status, 403);
  });

  await t.test('department notes count toward the Team notes badge until read', async () => {
    const before = (await W.lani.get('/api/notes-unread')).json.team.count;
    const notes = (await read(W.lani)).json.notes, unseen = notes.filter((n) => n.unseen);
    assert.ok(unseen.length >= 2 && before >= unseen.length, before + ' / ' + unseen.length);
    assert.ok(unseen.some((n) => n.mentionsMe), 'the @mention reached Lani');
    await W.lani.post('/api/departments/' + D + '/notes/seen', { ids: unseen.map((n) => n.id) });
    assert.strictEqual((await W.lani.get('/api/notes-unread')).json.team.count, before - unseen.length);
  });

  await t.test('pictures are visible to the department only, and survive picture cleanup', async () => {
    const url = (await W.tay.post('/api/departments/' + D + '/images', { data: 'data:image/png;base64,' + PNG })).json.url;
    await put(W.tay, NOV, '<p>November all-hands <img src="' + url + '"></p>');
    assert.strictEqual((await cara.get(url)).status, 200);
    assert.strictEqual((await W.olive.get(url)).status, 403);
    await W.admin.post('/api/admin/storage/cleanup');
    assert.strictEqual((await cara.get(url)).status, 200, 'still there');
  });

  await t.test('the activity log for admins leaves them out', async () => {
    const acts = (await W.admin.get('/api/admin/audit')).json.history.map((h) => h.action);
    assert.ok(!acts.some((a) => a.startsWith('dept.notes')), acts.join(','));
  });

  await t.test('the director’s department backup carries them, pictures and all', async () => {
    const f = (await W.dina.get('/api/departments/' + D + '/backup')).json;
    assert.strictEqual(f.deptNotes.length, 3);
    const r = (await V.dina.req('POST', '/api/departments/' + V.dept + '/backup?dry=0', JSON.stringify(f), { 'Content-Type': 'text/plain' })).json;
    assert.strictEqual(r.deptNotes.add, 3);
    const n = (await V.lani.get('/api/departments/' + V.dept + '/notes')).json.notes.find((x) => x.date === NOV);
    const src = n.html.match(/src="([^"]+)"/)[1];
    assert.match(src, new RegExp('^/api/departments/' + V.dept + '/images/\\d+$'));
    assert.strictEqual((await V.lani.get(src)).status, 200);
    assert.strictEqual((await V.dina.req('POST', '/api/departments/' + V.dept + '/backup?dry=0', JSON.stringify(f), { 'Content-Type': 'text/plain' })).json.deptNotes.add, 0, 'nothing twice');
  });
});
