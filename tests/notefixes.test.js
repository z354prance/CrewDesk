'use strict';
// Fixes from Nov 16: a pasted password with a space or line breaks around it still signs in, and changing the date of
// saved notes moves them (team notes, department notes, 1x1s) instead of starting a new day.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('pasted passwords and moving notes to another date', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, { A } = W.teams, D = W.dept;
  const login = (username, password) => new Client(srv.url).post('/api/login', { username, password });

  await t.test('a temporary password pasted with a space and line breaks signs in', async () => {
    const r = await W.tay.post('/api/users/' + I.lani + '/temp-password'); assert.strictEqual(r.status, 200, r.text);
    const temp = r.json.tempPassword;
    const c = new Client(srv.url), s = await c.post('/api/login', { username: 'lani', password: temp + ' \r\n\r\n' });
    assert.strictEqual(s.status, 200, s.text); assert.strictEqual(s.json.next, 'change-password');
    const ch = await c.post('/api/me/password', { current: ' ' + temp + '\n', password: W.PW });
    assert.strictEqual(ch.status, 200, ch.text);
    W.lani = await new Client(srv.url).login('lani', W.PW);
  });

  await t.test('a wrong password is still wrong, with or without spaces', async () => {
    assert.strictEqual((await login('lani', 'not-it-at-all ')).status, 401);
    assert.strictEqual((await login('lani', ' \n')).status, 401);
    assert.strictEqual((await login('lani', W.PW + 'x\n')).status, 401);
    assert.strictEqual((await login('lani', W.PW)).status, 200);
  });

  const tn = (c, body) => c.post('/api/teams/' + A + '/notes/move', body);
  const tday = (c, date, html) => c.put('/api/teams/' + A + '/notes/day', { date, html, force: true });
  const tlist = async () => (await W.tay.get('/api/teams/' + A + '/notes?around=2026-10-20')).json.notes;

  await t.test('team notes: changing the date moves the same note', async () => {
    const saved = (await tday(W.tay, '2026-10-20', '<p>Huddle notes</p>')).json.note;
    const r = await tn(W.tay, { from: '2026-10-20', to: '2026-10-21', version: saved.version });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.note.id, saved.id, 'the same note, not a new one');
    assert.strictEqual(r.json.note.version, saved.version + 1);
    const l = await tlist();
    assert.ok(l.some((n) => n.date === '2026-10-21' && n.id === saved.id && n.html.includes('Huddle notes')));
    assert.ok(!l.some((n) => n.date === '2026-10-20'), 'nothing left on the old day');
  });

  await t.test('team notes: refused onto a day with notes, or when someone saved meanwhile', async () => {
    await tday(W.tay, '2026-10-22', '<p>Other day</p>');
    const cur = (await W.tay.get('/api/teams/' + A + '/notes/day?date=2026-10-21')).json.note;
    const taken = await tn(W.tay, { from: '2026-10-21', to: '2026-10-22', version: cur.version });
    assert.strictEqual(taken.status, 409); assert.strictEqual(taken.json.taken, true); assert.match(taken.json.error, /Thu, Oct 22/);
    const stale = await tn(W.tay, { from: '2026-10-21', to: '2026-10-23', version: cur.version - 1 });
    assert.strictEqual(stale.status, 409); assert.ok(!stale.json.taken);
    assert.strictEqual((await tn(W.tay, { from: '2026-10-21', to: '2026-10-21' })).status, 400);
    assert.strictEqual((await tn(W.tay, { from: '2026-10-19', to: '2026-10-24' })).status, 404, 'nothing on that day');
    assert.strictEqual((await tn(W.tay, { from: '2026-10-21', to: 'soon' })).status, 400);
  });

  await t.test('team notes: an empty day in the way is cleared', async () => {
    await tday(W.tay, '2026-10-23', '');
    const r = await tn(W.tay, { from: '2026-10-21', to: '2026-10-23' }); assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.note.date, '2026-10-23');
  });

  await t.test('team notes: only people who write them can move them', async () => {
    for (const who of ['lani', 'olive', 'max', 'admin']) assert.strictEqual((await tn(W[who], { from: '2026-10-23', to: '2026-10-24' })).status, 403, who);
    const dirSaves = (await tday(W.dina, '2026-10-30', '<p>x</p>')).status;
    assert.strictEqual((await tn(W.dina, { from: '2026-10-30', to: '2026-10-31' })).status, dirSaves, 'the director moves exactly when they can save');
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json);
    assert.ok(!log.includes('notes_moved'), 'hidden from the admin’s log');
  });

  await t.test('1x1s: the manager moves an entry; the agent, director and admins can’t', async () => {
    const th = (await W.tay.post('/api/oneones', { agentId: I.lani })).json.id;
    const e = (await W.tay.put('/api/oneones/' + th + '/day', { date: '2026-10-15', html: '<p>Goals for the month</p>', force: true })).json.entry;
    const mv = (c, body) => c.post('/api/oneones/' + th + '/move', body);
    for (const who of ['lani', 'dina', 'admin', 'max']) assert.strictEqual((await mv(W[who], { from: '2026-10-15', to: '2026-10-16' })).status, 403, who);
    const r = await mv(W.tay, { from: '2026-10-15', to: '2026-10-16', version: e.version }); assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.entry.id, e.id);
    const list = (await W.lani.get('/api/oneones/' + th)).json.entries;
    assert.deepStrictEqual(list.map((x) => x.date), ['2026-10-16']);
    const audit = JSON.stringify((await W.tay.get('/api/me/activity')).json || '');
    assert.ok(!audit.includes('Goals for the month'), 'no 1x1 contents in the log');
  });

  await t.test('department notes: its managers and director move them; agents can’t', async () => {
    const put = (c, date, html) => c.put('/api/departments/' + D + '/notes/day', { date, html, force: true });
    const mv = (c, body) => c.post('/api/departments/' + D + '/notes/move', body);
    assert.strictEqual((await put(W.dina, '2026-10-05', '<p>Monthly meeting</p>')).status, 200);
    assert.strictEqual((await mv(W.lani, { from: '2026-10-05', to: '2026-10-06' })).status, 403);
    assert.strictEqual((await mv(W.admin, { from: '2026-10-05', to: '2026-10-06' })).status, 403);
    const r = await mv(W.tay, { from: '2026-10-05', to: '2026-10-06' }); assert.strictEqual(r.status, 200, r.text);
    const notes = (await W.lani.get('/api/departments/' + D + '/notes')).json.notes;
    assert.deepStrictEqual(notes.map((n) => n.date), ['2026-10-06']);
  });
});
