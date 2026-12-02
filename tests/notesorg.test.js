'use strict';
// Personal and shared notes: folders that nest, moving notes and folders (one or many), and pictures kept like team notes'
// pictures (not in Files), including backups.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

const PNG = 'data:image/png;base64,' + Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8CFC0F01F0005000201E2D9E6B50000000049454E44AE426082', 'hex').toString('base64');

test('notes: folders, moving, pictures', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;

  await t.test('personal folders nest, five deep at most, and never inside themselves', async () => {
    const mk = async (name, parent) => (await W.lani.post('/api/notes/folders', { name, parent })).json.id;
    const coach = await mk('Coaching'), y26 = await mk('2026', coach), q4 = await mk('Q4', y26);
    assert.deepStrictEqual((await W.lani.get('/api/notes/folders')).json.folders.map((f) => [f.name, f.parent]), [['2026', coach], ['Coaching', null], ['Q4', y26]]);
    assert.match((await W.lani.post('/api/notes/folders', { name: '2026', parent: coach })).json.error, /already a folder/);
    assert.strictEqual((await W.lani.post('/api/notes/folders', { name: '2026' })).status, 200, 'the same name in another place is fine');
    assert.match((await W.lani.post('/api/notes/folders', { name: 'a/b' })).json.error, /\//);
    assert.match((await W.lani.patch('/api/notes/folders/' + coach, { parent: q4 })).json.error, /inside itself/);
    const d4 = await mk('D4', q4), d5 = await mk('D5', d4); assert.match((await W.lani.post('/api/notes/folders', { name: 'D6', parent: d5 })).json.error, /5 deep/);
    assert.strictEqual((await W.jake.post('/api/notes/folders', { name: 'x', parent: coach })).status, 400, 'not someone else’s folder');
    assert.strictEqual((await W.jake.patch('/api/notes/folders/' + coach, { name: 'Mine' })).status, 403);
  });

  await t.test('notes move one or many at once; deleting a folder moves its notes and folders up', async () => {
    const F = (await W.lani.get('/api/notes/folders')).json.folders, id = (n) => F.find((f) => f.name === n && (n !== '2026' || f.parent)).id;
    const notes = []; for (const title of ['One', 'Two', 'Three']) notes.push((await W.lani.post('/api/notes', { title, body: 'x', folderId: id('Q4') })).json.note);
    const before = notes[0].updated_at;
    assert.strictEqual((await W.lani.post('/api/notes/move', { moves: notes.slice(0, 2).map((n) => ({ id: n.id, folderId: id('Coaching') })) })).json.moved, 2);
    const after = (await W.lani.get('/api/notes')).json.notes; assert.strictEqual(after.find((n) => n.id === notes[0].id).folder_id, id('Coaching')); assert.strictEqual(after.find((n) => n.id === notes[0].id).updated_at, before, 'moving isn’t editing');
    assert.strictEqual((await W.jake.post('/api/notes/move', { moves: [{ id: notes[2].id, folderId: null }] })).json.moved, 0, 'nobody else’s notes move');
    assert.strictEqual((await W.lani.post('/api/notes/move', { moves: [{ id: notes[2].id, folderId: 999999 }] })).status, 400);
    // delete 2026: Q4 (and its note) move up into Coaching
    assert.strictEqual((await W.lani.del('/api/notes/folders/' + id('2026'))).json.parent, id('Coaching'));
    const F2 = (await W.lani.get('/api/notes/folders')).json.folders; assert.strictEqual(F2.find((f) => f.name === 'Q4').parent, id('Coaching'));
    assert.strictEqual((await W.lani.get('/api/notes')).json.notes.find((n) => n.id === notes[2].id).folder_id, id('Q4'));
  });

  await t.test('personal note pictures: only their owner sees them, and they survive the night', async () => {
    assert.strictEqual((await W.lani.post('/api/notes/images', { data: 'data:image/png;base64,AAAA' })).status, 400);
    const url = (await W.lani.post('/api/notes/images', { data: PNG })).json.url; assert.match(url, /^\/api\/notes\/images\/\d+$/);
    await W.lani.post('/api/notes', { title: 'Pic', body: 'Look ![picture](' + url + ')' });
    const r = await W.lani.req('GET', url); assert.strictEqual(r.status, 200); assert.strictEqual(r.headers.get('content-type'), 'image/png');
    for (const c of [W.jake, W.tay, W.dina, W.admin]) assert.strictEqual((await c.req('GET', url)).status, 404, 'nobody else');
  });

  await t.test('personal backups carry folders as paths and pictures inside the file', async () => {
    const r = await W.lani.req('GET', '/api/me/export'), data = JSON.parse(r.text);
    const pic = data.notes.find((n) => n.title === 'Pic'); assert.match(pic.body, /crewdesk-picture:p\d+/); assert.ok(Object.keys(data.pictures).length >= 1);
    assert.strictEqual(data.notes.find((n) => n.title === 'Three').folder, 'Coaching / Q4');
    // on another account: the folders are made and the picture is saved for that person
    const imp = await W.jake.req('POST', '/api/me/import', JSON.stringify(data), { 'Content-Type': 'application/json' }); assert.strictEqual(imp.status, 200, imp.text);
    const jf = (await W.jake.get('/api/notes/folders')).json.folders; assert.ok(jf.some((f) => f.name === 'Q4' && jf.find((p) => p.id === f.parent).name === 'Coaching'));
    const jp = (await W.jake.get('/api/notes')).json.notes.find((n) => n.title === 'Pic'), jurl = jp.body.match(/\/api\/notes\/images\/\d+/)[0];
    assert.strictEqual((await W.jake.req('GET', jurl)).status, 200); assert.strictEqual((await W.lani.req('GET', jurl)).status, 404);
    assert.strictEqual((await W.jake.req('POST', '/api/me/import', JSON.stringify(data), { 'Content-Type': 'application/json' })).json.notes.add, 0, 'a second import adds nothing');
  });

  await t.test('shared notes: nesting, moving and pictures for the team', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { sharednotes: true });
    const base = '/api/teams/' + A + '/shared-notes';
    const top = (await W.tay.post(base + '/folders', { name: 'Procedures' })).json.id, sub = (await W.tay.post(base + '/folders', { name: 'Billing', parent: top })).json.id;
    assert.strictEqual((await W.lani.post(base + '/folders', { name: 'x' })).status, 403, 'only writers');
    const n = (await W.tay.post(base, { title: 'Refunds', body: 'x' })).json.id;
    assert.strictEqual((await W.lani.post(base + '/move', { moves: [{ id: n, folderId: sub }] })).status, 403);
    assert.strictEqual((await W.tay.post(base + '/move', { moves: [{ id: n, folderId: sub }] })).json.moved, 1);
    assert.deepStrictEqual((await W.lani.get(base)).json.folders.map((f) => [f.name, f.parent]), [['Billing', top], ['Procedures', null]]);
    const url = (await W.tay.post(base + '/images', { data: PNG })).json.url; assert.match(url, /\/shared-notes\/images\/\d+$/);
    assert.strictEqual((await W.lani.post(base + '/images', { data: PNG })).status, 200, 'anyone on the team adds pictures to their own notes');
    assert.strictEqual((await W.dina.post(base + '/images', { data: PNG })).status, 403, 'readers don’t add pictures');
    await W.tay.patch(base + '/' + n, { body: 'See ![picture](' + url + ')' });
    for (const c of [W.lani, W.jake, W.tay, W.dina]) assert.strictEqual((await c.req('GET', url)).status, 200);
    for (const c of [W.olive, W.max, W.admin]) assert.strictEqual((await c.req('GET', url)).status, 403);
    // a team backup carries the folder path and the picture
    const bk = JSON.parse((await W.tay.req('GET', '/api/teams/' + A + '/backup?parts=notes')).text);
    const sn = bk.sharedNotes.notes.find((x) => x.title === 'Refunds'); assert.strictEqual(sn.folder, 'Procedures / Billing'); assert.match(sn.body, /crewdesk-picture:p\d+/);
    assert.ok(bk.pictures[sn.body.match(/crewdesk-picture:(p\d+)/)[1]]);
  });
});
