'use strict';
// Admin recovery codes only ever work for an admin who is still active, and never turn a turned-off account back on;
// turning an admin off, or taking the admin role away, deletes their codes. A username nobody has "locks" after 5 wrong
// tries just like a real one, so the locked reply never confirms that a username exists.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');

test('recovery codes and sign-in lockout', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  const mkAdmin = async (username) => {
    const c = await W.admin.post('/api/admin/users', { name: 'Robin ' + username, username, role: 'admin' }); assert.equal(c.status, 200, c.text);
    const s = await new Client(srv.url).login(username, c.json.tempPassword); await s.post('/api/me/password', { current: c.json.tempPassword, password: W.PW });
    return { id: c.json.id, s };
  };
  const codesOf = (id) => sql('SELECT COUNT(*) n FROM recovery_codes WHERE user_id=?', id)[0].n;
  const recover = (username, code) => new Client(srv.url).post('/api/recover', { username, code, password: 'brandnewpass42' });

  await t.test('a turned-off admin can’t use recovery codes to get back in', async () => {
    const r = await mkAdmin('robin');
    const codes = (await r.s.post('/api/me/recovery', { password: W.PW })).json.codes; assert.equal(codes.length, 10);
    assert.equal((await W.admin.patch('/api/admin/users/' + r.id, { disabled: true })).status, 200);
    assert.equal(codesOf(r.id), 0, 'turning them off deletes their codes');
    // codes left over from before this rule (put back by hand): still refused, and the account stays off
    sql('INSERT INTO recovery_codes(user_id,code_hash,created_at) VALUES(?,?,?)', r.id, crypto.createHash('sha256').update(codes[0].replace(/-/g, '')).digest('hex'), Date.now());
    assert.equal((await recover('robin', codes[0])).status, 401);
    assert.equal(sql('SELECT disabled FROM users WHERE id=?', r.id)[0].disabled, 1);
  });

  await t.test('an active admin’s code still works', async () => {
    const r = await mkAdmin('sky');
    const codes = (await r.s.post('/api/me/recovery', { password: W.PW })).json.codes;
    assert.equal((await recover('sky', codes[1])).status, 200);
  });

  await t.test('taking the admin role away deletes their codes', async () => {
    const r = await mkAdmin('remy');
    await r.s.post('/api/me/recovery', { password: W.PW }); assert.equal(codesOf(r.id), 10);
    assert.equal((await W.admin.patch('/api/admin/users/' + r.id, { role: 'manager' })).status, 200);
    assert.equal(codesOf(r.id), 0);
  });

  await t.test('an unknown username locks after 5 tries, like a real one', async () => {
    for (const name of ['nobody-here', 'jake']) {
      const tries = []; for (let i = 0; i < 6; i++) tries.push((await new Client(srv.url).post('/api/login', { username: name, password: 'wrong-password-' + i })).status);
      assert.deepEqual(tries, [401, 401, 401, 401, 423, 423], name);
    }
  });
});
