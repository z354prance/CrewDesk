'use strict';
// The notes recycle bin: Personal notes and Shared notes wait 30 days after a delete, can be put back (into their folder when it's still
// there), and go for good only when someone deletes them or the time is up. Who sees which bin. Synthetic names only.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('the bin keeps notes, puts them back, caps itself and clears out after 30 days', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE teams(id INTEGER PRIMARY KEY);' +
    'CREATE TABLE note_folders(id INTEGER PRIMARY KEY, user_id INTEGER); CREATE TABLE snote_folders(id INTEGER PRIMARY KEY, team_id INTEGER);' +
    'CREATE TABLE notes(id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, folder_id INTEGER, pinned INTEGER);' +
    'CREATE TABLE snotes(id INTEGER PRIMARY KEY, team_id INTEGER, title TEXT, body TEXT, folder_id INTEGER);' +
    'INSERT INTO users VALUES(1,\'Ann\'); INSERT INTO teams VALUES(1); INSERT INTO note_folders VALUES(5,1);');
  let T = 1e12; const DAY = 864e5;
  const q = (sql) => db.prepare(sql);
  const nb = require('../server/notebin.js')({ db, q, now: () => T, route() {}, bad: (m) => { throw new Error(m); }, deny: () => { throw new Error('denied'); }, tx: (fn) => fn() });
  const sc = { kind: 'p', user_id: 1 };
  assert.strictEqual(nb.keep(sc, { id: 1, user_id: 1, title: '  ', body: '' }, 1), 0, 'an empty note isn’t kept');
  nb.keep(sc, { id: 7, user_id: 1, title: 'Plan', body: '# Hello **world**', folder_id: 5, pinned: 1 }, 1);
  nb.keep(sc, { id: 8, user_id: 1, title: 'Gone folder', body: 'x', folder_id: 99, pinned: 0 }, 1);
  assert.strictEqual(nb.count(sc), 2);
  const l = nb.list(sc); assert.deepStrictEqual(l.items.map((i) => i.title), ['Gone folder', 'Plan'], 'newest first'); assert.strictEqual(l.days, 30);
  assert.strictEqual(l.items[1].snippet, 'Hello world');
  const back = nb.restore(sc, l.items[1].id);
  assert.strictEqual(back.id, 7, 'it keeps its old id when that’s free');
  assert.deepStrictEqual({ ...db.prepare('SELECT folder_id, pinned, body FROM notes WHERE id=7').get() }, { folder_id: 5, pinned: 1, body: '# Hello **world**' });
  nb.restore(sc, l.items[0].id);
  assert.strictEqual(db.prepare('SELECT folder_id FROM notes WHERE title=\'Gone folder\'').get().folder_id, null, 'a deleted folder puts it at the top');
  assert.throws(() => nb.restore(sc, l.items[0].id), /denied/, 'it can only come back once');
  assert.throws(() => nb.restore({ kind: 'p', user_id: 2 }, nb.keep(sc, { id: 9, user_id: 1, title: 'Mine', body: 'b' }, 1)), /denied/, 'someone else’s bin is out of reach');
  for (let i = 0; i < 510; i++) { T += 1; nb.keep(sc, { id: 1000 + i, user_id: 1, title: 'n' + i, body: 'b' }, 1); }
  assert.strictEqual(nb.count(sc), 500, 'the bin holds 500 and drops the oldest');
  T += 31 * DAY; assert.strictEqual(nb.prune(), 500); assert.strictEqual(nb.count(sc), 0, 'after 30 days they’re gone for good');
  nb.keep(sc, { id: 3, user_id: 1, title: 'Linked', body: 'b' }, 1); db.prepare('DELETE FROM users WHERE id=1').run();
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM note_bin').get().c, 0, 'a removed person’s bin goes with them');
});

test('the notes recycle bin through the app', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/shared-notes';
  const { admin, tay, max, lani, jake, ids } = W, TAYNAME = (await tay.get('/api/me')).json.user.name;

  await t.test('personal notes: delete moves a note to your bin, and only you see it', async () => {
    const f = (await lani.post('/api/notes/folders', { name: 'Work' })).json.id;
    const n = (await lani.post('/api/notes', { title: 'Call list', body: 'Ring back <b>Sam</b>', folderId: f })).json.note;
    const blank = (await lani.post('/api/notes', { title: '', body: '' })).json.note;
    assert.strictEqual((await lani.del('/api/notes/' + n.id)).status, 200); assert.strictEqual((await lani.del('/api/notes/' + blank.id)).status, 200);
    assert.ok(!(await lani.get('/api/notes')).json.notes.some((x) => x.id === n.id), 'it’s off the list');
    assert.strictEqual((await lani.get('/api/notes')).json.bin, 1, 'the list says how many wait in the bin; an empty note was never kept');
    const bin = (await lani.get('/api/notes/bin')).json; assert.strictEqual(bin.items.length, 1); assert.strictEqual(bin.items[0].title, 'Call list'); assert.strictEqual(bin.days, 30);
    for (const c of [jake, tay, admin]) { assert.strictEqual((await c.get('/api/notes/bin')).json.items.length, 0, 'nobody else has it'); assert.strictEqual((await c.post('/api/notes/bin/' + bin.items[0].id + '/restore')).status, 403); assert.strictEqual((await c.del('/api/notes/bin/' + bin.items[0].id)).status, 403); }
    const r = (await lani.post('/api/notes/bin/' + bin.items[0].id + '/restore')).json;
    const back = (await lani.get('/api/notes')).json.notes.find((x) => x.id === r.id);
    assert.ok(back && back.title === 'Call list' && back.folder_id === f && back.body.includes('Sam'), 'back with its text and folder');
    assert.strictEqual((await lani.get('/api/notes/bin')).json.items.length, 0);
    await lani.del('/api/notes/' + r.id); await lani.post('/api/notes', { title: 'Second', body: 'b' }).then((x) => lani.del('/api/notes/' + x.json.note.id));
    assert.strictEqual((await lani.get('/api/notes/bin')).json.items.length, 2);
    assert.strictEqual((await lani.del('/api/notes/bin/' + (await lani.get('/api/notes/bin')).json.items[0].id)).status, 200, 'delete for good');
    assert.strictEqual((await lani.del('/api/notes/bin')).json.removed, 1, 'empty the bin');
    assert.strictEqual((await lani.get('/api/notes/bin')).json.items.length, 0);
  });

  await t.test('shared notes: writers see the team’s bin and put notes back; the manager deletes for good', async () => {
    assert.strictEqual((await tay.put('/api/teams/' + A + '/modules', { sharednotes: true })).status, 200);
    assert.strictEqual((await tay.put(base + '/writers', { userIds: [ids.lani] })).status, 200);
    const mk = async (title) => (await tay.post(base, { title, body: 'Team text for ' + title })).json.id;
    const a = await mk('Handoff steps'), b = await mk('Old script');
    assert.strictEqual((await jake.del(base + '/' + a)).status, 403, 'a reader can’t delete');
    assert.strictEqual((await lani.del(base + '/' + a)).status, 200, 'a writer can');
    assert.strictEqual((await tay.del(base + '/' + b)).status, 200);
    assert.ok(!(await tay.get(base)).json.notes.some((n) => n.id === a || n.id === b));
    assert.strictEqual((await tay.get(base)).json.bin, 2); assert.strictEqual((await lani.get(base)).json.bin, 2); assert.strictEqual((await jake.get(base)).json.bin, 0, 'a reader isn’t told');
    for (const c of [jake, max, admin]) assert.strictEqual((await c.get(base + '/bin')).status, 403, 'readers, other teams and admins never see it');
    const bin = (await lani.get(base + '/bin')).json; assert.deepStrictEqual(bin.items.map((x) => [x.title, x.by]).sort(), [['Handoff steps', 'Lani K'], ['Old script', TAYNAME]]);
    assert.strictEqual(bin.canEmpty, false); assert.strictEqual((await tay.get(base + '/bin')).json.canEmpty, true);
    const first = bin.items.find((i) => i.title === 'Handoff steps').id, second = bin.items.find((i) => i.title === 'Old script').id;
    assert.strictEqual((await lani.del(base + '/bin/' + second)).status, 403, 'a writer can’t delete for good');
    assert.strictEqual((await lani.del(base + '/bin')).status, 403);
    const r = (await lani.post(base + '/bin/' + first + '/restore')).json;
    const n = (await jake.get(base)).json.notes.find((x) => x.id === r.id); assert.ok(n && n.body === 'Team text for Handoff steps', 'the whole team sees it again');
    assert.strictEqual((await max.post(base + '/bin/' + second + '/restore')).status, 403);
    assert.strictEqual((await tay.del(base + '/bin/' + second)).status, 200); assert.strictEqual((await tay.get(base + '/bin')).json.items.length, 0);
    const c = await mk('Last one'); await tay.del(base + '/' + c); assert.strictEqual((await tay.del(base + '/bin')).json.removed, 1);
  });

  await t.test('the activity log names no title or text, and admins see no bin', async () => {
    const log = JSON.stringify((await admin.get('/api/admin/audit')).json);
    assert.ok(!/Handoff|Old script|Call list|Team text/.test(log));
    const teamLog = JSON.stringify((await tay.get('/api/teams/' + A + '/history')).json || {});
    assert.ok(!/Handoff|Old script|Team text/.test(teamLog), 'nor the team’s history');
  });
});
