'use strict';
// Temporary passwords are good for 7 days: after that they no longer sign in, and the person gets a new one.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');
const WEEK = 7 * 86400e3;

test('a temporary password stops working after 7 days', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-tempexpiry-')); let srv = await startServer({ DATA_DIR: dir });
  t.after(async () => { await srv.stop(); if (path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(dir, { recursive: true, force: true }); });
  const W = await seed(srv.url), I = W.ids;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(dir, 'crewdesk.db')); try { db.exec('PRAGMA busy_timeout=5000'); return s.trim().toUpperCase().startsWith('SELECT') ? db.prepare(s).get(...a) : db.prepare(s).run(...a); } finally { db.close(); } };
  const until = (id) => sql('SELECT must_change, temp_until FROM users WHERE id=?', id);
  const login = (username, password) => new Client(srv.url).post('/api/login', { username, password });
  const expire = (id) => sql('UPDATE users SET temp_until=? WHERE id=?', Date.now() - 1000, id);

  await t.test('each way of giving one sets the 7 days, and says so', async () => {
    const a = await W.tay.post('/api/users/' + I.lani + '/temp-password'); assert.equal(a.status, 200, a.text); assert.equal(a.json.tempDays, 7);
    const b = await W.admin.post('/api/admin/users/' + I.jake + '/reset-password'); assert.equal(b.status, 200, b.text); assert.equal(b.json.tempDays, 7);
    const c = await W.admin.post('/api/admin/users', { name: 'Nia New', username: 'nia', role: 'agent', teamId: W.teams.A, createPerson: true }); assert.equal(c.status, 200, c.text); assert.equal(c.json.tempDays, 7);
    for (const id of [I.lani, I.jake, c.json.id]) { const u = until(id); assert.equal(u.must_change, 1); assert.ok(Math.abs(u.temp_until - (Date.now() + WEEK)) < 5 * 60e3, 'a week from now'); }
    assert.equal(until(I.olive).temp_until, null, 'someone with their own password has no end date');
    I.nia = c.json.id; W.temp = { lani: a.json.tempPassword, jake: b.json.tempPassword, nia: c.json.tempPassword };
  });

  await t.test('in time: it signs in, and choosing a password clears the end date', async () => {
    const s = new Client(srv.url); assert.equal((await s.post('/api/login', { username: 'lani', password: W.temp.lani })).json.next, 'change-password');
    assert.equal((await s.post('/api/me/password', { current: W.temp.lani, password: 'my-own-password-1' })).status, 200);
    assert.deepEqual({ ...until(I.lani) }, { must_change: 0, temp_until: null });
    assert.equal((await login('lani', 'my-own-password-1')).status, 200);
  });

  await t.test('past it: no sign-in, with what to do next; a wrong password still just says it doesn’t match', async () => {
    expire(I.jake);
    const r = await login('jake', W.temp.jake); assert.equal(r.status, 403); assert.match(r.json.error, /temporary password has expired/); assert.match(r.json.error, /manager, director or an admin/);
    assert.equal((await login('jake', 'not-the-password')).status, 401, 'nothing about the expiry without the password');
    assert.equal((await W.admin.get('/api/admin/users')).json.users.find((u) => u.id === I.jake).tempExpired, true, 'Users & roles shows it');
    assert.equal((await W.admin.get('/api/admin/users')).json.users.find((u) => u.id === I.nia).tempExpired, false);
    assert.ok(!('temp_until' in (await W.admin.get('/api/admin/users')).json.users[0]));
  });

  await t.test('a sign-in left open past the week can’t set the password either', async () => {
    const s = new Client(srv.url); assert.equal((await s.post('/api/login', { username: 'nia', password: W.temp.nia })).status, 200);
    expire(I.nia);
    const r = await s.post('/api/me/password', { current: W.temp.nia, password: 'my-own-password-2' }); assert.equal(r.status, 403); assert.match(r.json.error, /expired/);
  });

  await t.test('a new temporary password starts a new week', async () => {
    const r = await W.tay.post('/api/users/' + I.jake + '/temp-password'); assert.equal(r.status, 200, r.text);
    assert.ok(until(I.jake).temp_until > Date.now() + WEEK - 5 * 60e3);
    assert.equal((await login('jake', r.json.tempPassword)).status, 200);
  });

  await t.test('upgrading: temporary passwords given before this get a week from the upgrade, once', async () => {
    await srv.stop();
    sql('UPDATE users SET temp_until=NULL'); sql("DELETE FROM app_settings WHERE key='temp_expiry'");
    srv = await startServer({ DATA_DIR: dir });
    const u = until(I.nia); assert.ok(Math.abs(u.temp_until - (Date.now() + WEEK)) < 5 * 60e3, 'still waiting on a temporary password: a week from now');
    assert.equal(until(I.lani).temp_until, null, 'own password: untouched');
    sql('UPDATE users SET temp_until=NULL WHERE id=?', I.nia); await srv.stop(); srv = await startServer({ DATA_DIR: dir });
    assert.equal(until(I.nia).temp_until, null, 'only once');
  });
});
