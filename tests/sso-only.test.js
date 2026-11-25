'use strict';
// "Linked accounts sign in only through single sign-on": an admin switch. A linked account that isn't an admin can't
// sign in with its CrewDesk password, and can't unlink itself to get it back; admins keep their password; accounts that
// aren't linked keep theirs; calendar app passwords keep working; turning single sign-on off brings every password back.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');

test('only through single sign-on', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  // single sign-on set up (no trip to a provider is needed for any of this), and three accounts linked to it
  sql("INSERT OR REPLACE INTO app_settings(key,value) VALUES('sso_on','1'),('sso_issuer','http://127.0.0.1:9/realms/test'),('sso_client_id','crewdesk'),('sso_label','Sign in with Company')");
  const adminId = sql("SELECT id FROM users WHERE username='admin'")[0].id;
  for (const [id, as] of [[I.lani, 'lani.k'], [I.tay, 'tay.r'], [adminId, 'ada.a']]) sql('INSERT INTO sso_links(issuer,sub,user_id,username,created) VALUES(?,?,?,?,?)', 'http://127.0.0.1:9/realms/test', 'sub-' + id, id, as, Date.now());
  const login = (username, password = W.PW) => new Client(srv.url).post('/api/login', { username, password });

  await t.test('off by default: everyone signs in with their password', async () => {
    for (const u of ['lani', 'tay', 'jake']) assert.equal((await login(u)).status, 200, u);
    assert.equal((await W.admin.get('/api/admin/sso')).json.only, false);
  });

  await t.test('only an admin turns it on, and only with single sign-on on', async () => {
    assert.equal((await W.tay.put('/api/admin/sso/only', { on: true })).status, 403);
    sql("UPDATE app_settings SET value='0' WHERE key='sso_on'");
    assert.equal((await W.admin.put('/api/admin/sso/only', { on: true })).status, 400, 'single sign-on is off');
    sql("UPDATE app_settings SET value='1' WHERE key='sso_on'");
    const r = await W.admin.put('/api/admin/sso/only', { on: true }); assert.equal(r.status, 200); assert.equal(r.json.only, true);
  });

  await t.test('linked accounts can’t use their password; admins and accounts not linked yet can', async () => {
    for (const u of ['lani', 'tay']) {
      const r = await login(u); assert.equal(r.status, 403, u); assert.match(r.json.error, /Sign in with Company/); assert.equal(r.json.sso, true);
    }
    assert.equal((await login('lani', 'wrong-password-1')).status, 401, 'a wrong password still just says it doesn’t match');
    assert.equal((await login('admin', 'correcthorse1')).status, 200, 'admins keep their password');
    assert.equal((await login('jake')).status, 200, 'not linked yet');
  });

  await t.test('a linked person can’t unlink themselves to get their password back; an admin can', async () => {
    const me = (await W.lani.get('/api/me/sso')).json; assert.equal(me.only, true);
    assert.equal((await W.lani.del('/api/me/sso')).status, 400);
    assert.equal((await W.admin.get('/api/me/sso')).json.only, false, 'not for admins');
    assert.equal((await W.admin.del('/api/admin/sso/links/' + I.tay)).status, 200);
    assert.equal((await login('tay')).status, 200, 'unlinked by an admin: the password works again');
  });

  await t.test('calendar app passwords keep working', async () => {
    const pw = (await W.lani.post('/api/me/dav', {})).json; assert.ok(pw && pw.password, JSON.stringify(pw));
    const r = await fetch(srv.url + '/dav/', { method: 'PROPFIND', headers: { Authorization: 'Basic ' + Buffer.from('lani:' + pw.password).toString('base64'), Depth: '0' } });
    assert.ok([200, 207].includes(r.status), String(r.status));
  });

  await t.test('turning single sign-on off brings every password back', async () => {
    sql("UPDATE app_settings SET value='0' WHERE key='sso_on'");
    assert.equal((await login('lani')).status, 200);
    sql("UPDATE app_settings SET value='1' WHERE key='sso_on'");
    assert.equal((await W.admin.put('/api/admin/sso/only', { on: false })).status, 200);
    assert.equal((await login('lani')).status, 200);
    assert.ok(sql("SELECT COUNT(*) n FROM audit WHERE action='settings.sso_only'")[0].n >= 2);
  });
});
