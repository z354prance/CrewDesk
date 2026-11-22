'use strict';
// Single sign-on against a stand-in Keycloak: linking, new accounts, roles staying in CrewDesk, token checks, sign-out.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');

// a tiny OpenID Connect provider shaped like Keycloak's realm endpoints
async function fakeKeycloak() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
  const codes = new Map(), P = { secret: 's3cret', clientId: 'crewdesk', tamper: null };
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const base = P.issuer;
    if (url.pathname === '/realms/test/.well-known/openid-configuration') return send(200, { issuer: base, authorization_endpoint: base + '/protocol/openid-connect/auth', token_endpoint: base + '/protocol/openid-connect/token', jwks_uri: base + '/protocol/openid-connect/certs', end_session_endpoint: base + '/protocol/openid-connect/logout' });
    if (url.pathname === '/realms/test/protocol/openid-connect/certs') return send(200, { keys: [jwk] });
    if (url.pathname === '/realms/test/protocol/openid-connect/token') {
      let body = ''; for await (const c of req) body += c; const f = new URLSearchParams(body);
      if (req.headers.authorization !== 'Basic ' + Buffer.from(P.clientId + ':' + P.secret).toString('base64')) return send(401, { error: 'unauthorized_client' });
      const c = codes.get(f.get('code')); codes.delete(f.get('code'));
      if (!c) return send(400, { error: 'invalid_grant', error_description: 'Code not valid' });
      if (crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== c.challenge) return send(400, { error: 'invalid_grant', error_description: 'PKCE verification failed' });
      if (f.get('redirect_uri') !== c.redirectUri) return send(400, { error: 'invalid_grant', error_description: 'Incorrect redirect_uri' });
      const t = Math.floor(Date.now() / 1000), claims = { iss: base, aud: P.clientId, exp: t + 300, iat: t, nonce: c.nonce, ...c.claims };
      const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), head = enc({ alg: 'RS256', kid: 'k1', typ: 'JWT' }), payload = enc(claims);
      let sig = crypto.sign('sha256', Buffer.from(head + '.' + payload), privateKey).toString('base64url');
      if (P.tamper === 'sig') sig = sig.slice(0, -4) + (sig.endsWith('AAAA') ? 'BBBB' : 'AAAA');
      return send(200, { access_token: 'x', token_type: 'Bearer', id_token: head + '.' + payload + '.' + sig });
    }
    send(404, { error: 'not found' });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  P.issuer = 'http://127.0.0.1:' + srv.address().port + '/realms/test';
  return { P, codes, stop: () => srv.close() };
}

test('single sign-on', async (t) => {
  const kc = await fakeKeycloak(); t.after(() => kc.stop());
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);

  // one full round trip: CrewDesk → "Keycloak" (we play the user signing in) → CrewDesk. Returns the browser and where it landed.
  async function sso(claims, { as = new Client(srv.url), link = false, edit } = {}) {
    const h = as.cookie ? { Cookie: as.cookie } : {};
    const st = await fetch(srv.url + '/api/sso/start' + (link ? '?link=1' : ''), { headers: h, redirect: 'manual' });
    const loc = new URL(st.headers.get('location'), srv.url);
    if (!loc.href.startsWith(kc.P.issuer)) return { as, landed: loc.pathname + loc.search + loc.hash };
    const p = loc.searchParams, code = crypto.randomBytes(8).toString('hex'), ssoCookie = (st.headers.get('set-cookie') || '').match(/at_sso=[^;]+/)[0];
    kc.codes.set(code, { claims, nonce: p.get('nonce'), challenge: p.get('code_challenge'), redirectUri: p.get('redirect_uri') });
    let cb = srv.url + (as.oldCallback ? '/api/sso/callback' : '/auth/callback') + '?code=' + code + '&state=' + encodeURIComponent(p.get('state'));
    if (edit) cb = edit(cb, p);
    const r = await fetch(cb, { headers: { Cookie: [ssoCookie, as.cookie].filter(Boolean).join('; ') }, redirect: 'manual' });
    const set = r.headers.get('set-cookie') || '', m = set.match(/at_session=([^;]+)/); if (m && m[1]) as.cookie = 'at_session=' + m[1];
    const pend = set.match(/at_ssolink=([^;]+)/); if (pend && pend[1]) as.pend = 'at_ssolink=' + pend[1];
    return { as, landed: (await r.text()).match(/url=([^"]+)"/)[1], status: r.status };
  }
  // the first sign-in's page: "I have an account" (its username and password) or "I'm new"
  const answer = (as, path, body) => as.req('POST', '/api/sso/pending/' + path, body || {}, { Cookie: as.pend });
  const fresh = async (claims) => { const r = await sso(claims); assert.strictEqual(r.landed, '/?sso=choose'); assert.strictEqual((await r.as.get('/api/me')).status, 401, 'not signed in yet'); return r.as; };

  await t.test('off until an admin sets it up', async () => {
    assert.strictEqual((await new Client(srv.url).get('/api/setup')).json.sso, null);
    assert.strictEqual((await sso({ sub: 'x' })).landed, '/?sso=off');
  });

  await t.test('only admins can set it up; a wrong address is caught', async () => {
    assert.strictEqual((await W.tay.patch('/api/admin/sso', { on: true, issuer: kc.P.issuer, clientId: 'crewdesk' })).status, 403);
    const bad = await W.admin.patch('/api/admin/sso', { on: true, issuer: kc.P.issuer + '-nope', clientId: 'crewdesk' });
    assert.strictEqual(bad.status, 400);
    const ok = await W.admin.patch('/api/admin/sso', { on: true, issuer: kc.P.issuer + '/', clientId: 'crewdesk', secret: kc.P.secret, label: 'Sign in with Keycloak' });
    assert.strictEqual(ok.status, 200, ok.text);
    assert.strictEqual(ok.json.hasSecret, true);
    assert.ok(!JSON.stringify(ok.json).includes(kc.P.secret), 'the secret is never sent back');
    assert.ok(ok.json.callback.endsWith('/auth/callback'), 'the address a shared company client allows');
    assert.strictEqual(ok.json.logout, false, 'signing out of Keycloak too is off to start');
    assert.strictEqual((await new Client(srv.url).get('/api/setup')).json.sso, 'Sign in with Keycloak');
  });

  let newbie;
  await t.test('someone new gets an agent account with no team', async () => {
    await W.admin.patch('/api/admin/settings', { signup: false });   // Self sign-up being off doesn't stop it: management made the Keycloak sign-in
    const as = await fresh({ sub: 'kc-1', preferred_username: 'sam.new@corp.example', name: 'Sam New' });
    assert.deepStrictEqual((await as.req('GET', '/api/sso/pending', undefined, { Cookie: as.pend })).json, { as: 'sam.new@corp.example', name: 'Sam New', label: 'Sign in with Keycloak' });
    assert.strictEqual((await new Client(srv.url).get('/api/sso/pending')).status, 410, 'only the browser that signed in');
    const made = await answer(as, 'new'); assert.strictEqual(made.status, 200, made.text); assert.strictEqual(made.json.created, true);
    assert.strictEqual((await answer(as, 'new')).status, 410, 'once');
    const r = { as }, me = (await r.as.get('/api/me')).json.user;
    assert.deepStrictEqual([me.username, me.name, me.role, me.hasPassword, me.mustChange], ['sam.new', 'Sam New', 'agent', false, false]);
    assert.ok((await W.tay.get('/api/unassigned')).json.people.some((p) => p.name === 'Sam New'));
    newbie = r.as;
  });

  await t.test('the same person signing in again gets the same account', async () => {
    const r = await sso({ sub: 'kc-1', preferred_username: 'sam.new@corp.example' });
    assert.strictEqual(r.landed, '/');
    assert.strictEqual((await r.as.get('/api/me')).json.user.username, 'sam.new');
    assert.strictEqual((await W.admin.get('/api/admin/users')).json.users.filter((u) => u.name === 'Sam New').length, 1);
  });

  await t.test('nothing is matched by name: an existing account is linked by signing in to it once', async () => {
    const as = await fresh({ sub: 'kc-tay', preferred_username: 'TAY' });
    assert.strictEqual((await answer(as, 'link', { username: 'tay', password: 'wrong-password' })).status, 401);
    assert.strictEqual((await answer(as, 'link', { username: 'nobody', password: W.PW })).status, 401);
    assert.strictEqual((await as.get('/api/me')).status, 401);
    const ok = await answer(as, 'link', { username: 'tay', password: W.PW }); assert.strictEqual(ok.status, 200, ok.text); assert.strictEqual(ok.json.next, 'app');
    const r = { as }, me = (await r.as.get('/api/me')).json.user;
    assert.deepStrictEqual([me.username, me.role], ['tay', 'manager']);
    assert.strictEqual((await sso({ sub: 'kc-tay', preferred_username: 'renamed' })).landed, '/', 'from then on Keycloak alone signs them in');
    // an account that's already linked can't be taken by a second identity, even with its password
    const two = await fresh({ sub: 'kc-tay-2', preferred_username: 'tay' });
    assert.strictEqual((await answer(two, 'link', { username: 'tay', password: W.PW })).status, 409);
    assert.strictEqual((await two.get('/api/me')).status, 401);
    await answer(two, 'cancel'); assert.strictEqual((await answer(two, 'new')).status, 410);
    assert.strictEqual((await r.as.get('/api/teams')).json.teams.length, 1, 'same teams as before');
    assert.ok((await W.admin.get('/api/admin/users')).json.users.find((u) => u.username === 'tay').sso);
  });

  await t.test('a Keycloak name that matches someone gets nothing without their password', async () => {
    for (const name of ['admin', 'dina', 'jake']) {
      const as = await fresh({ sub: 'kc-evil-' + name, preferred_username: name });
      assert.strictEqual((await answer(as, 'link', { username: name, password: 'not-the-password' })).status, 401);
      const made = await answer(as, 'new'); assert.strictEqual(made.status, 200);
      const me = (await as.get('/api/me')).json.user;
      assert.strictEqual(me.role, 'agent'); assert.strictEqual(me.username, name + '2', 'a new account beside it, never theirs');
    }
  });

  await t.test('an account with two-step sign-in needs its code to link; a temporary password works', async () => {
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { db.prepare("UPDATE users SET totp_enabled=1, totp_secret='JBSWY3DPEHPK3PXP' WHERE username='lani'").run(); } finally { db.close(); }
    const as = await fresh({ sub: 'kc-lani', preferred_username: 'someone.else' });
    assert.deepStrictEqual((await answer(as, 'link', { username: 'lani', password: W.PW })).json, { next: 'code' });
    assert.strictEqual((await answer(as, 'link', { username: 'lani', password: W.PW, code: '000000' })).status, 401);
    assert.strictEqual((await as.get('/api/me')).status, 401, 'not linked without the code');
    const tmp = (await W.tay.post('/api/users/' + W.ids.jake + '/temp-password')).json.tempPassword;
    const j = await fresh({ sub: 'kc-jake', preferred_username: 'jacob' });
    assert.deepStrictEqual((await answer(j, 'link', { username: 'jake', password: tmp })).json, { next: 'change-password' });
    assert.strictEqual((await j.post('/api/me/password', { current: tmp, password: W.PW })).status, 200);
  });

  await t.test('an admin links their own account from Account', async () => {
    const r = await sso({ sub: 'kc-ada', preferred_username: 'ada' }, { as: W.admin, link: true });
    assert.strictEqual(r.landed, '/?sso=linked#/account');
    const fresh = await sso({ sub: 'kc-ada', preferred_username: 'ada' });
    assert.strictEqual((await fresh.as.get('/api/me')).json.user.role, 'admin');
  });

  await t.test("an identity already linked to someone else can't be linked again", async () => {
    assert.strictEqual((await sso({ sub: 'kc-tay' }, { as: W.max, link: true })).landed, '/?sso=taken#/account');
  });

  await t.test('tampered, mismatched or replayed sign-ins are refused', async () => {
    assert.strictEqual((await sso({ sub: 'kc-1' }, { edit: (u) => u.replace(/state=[^&]+/, 'state=forged') })).landed, '/?sso=expired');
    kc.P.tamper = 'sig'; assert.strictEqual((await sso({ sub: 'kc-1' })).landed, '/?sso=failed'); kc.P.tamper = null;
    assert.strictEqual((await sso({ sub: 'kc-1', aud: 'someone-else' })).landed, '/?sso=failed');
    assert.strictEqual((await sso({ sub: 'kc-1', nonce: 'wrong' })).landed, '/?sso=failed');
    assert.strictEqual((await sso({ sub: 'kc-1', exp: 1000 })).landed, '/?sso=failed');
    assert.strictEqual((await sso({ sub: 'kc-1' }, { edit: (u) => u + '&error=access_denied' })).landed, '/?sso=denied');
    const audit = (await W.admin.get('/api/admin/audit')).json.history;
    assert.ok(audit.some((h) => h.action === 'sso.failed'));
  });

  await t.test('a disabled account is refused', async () => {
    await W.admin.patch('/api/admin/users/' + W.ids.olive, { disabled: true });
    const as = await fresh({ sub: 'kc-olive', preferred_username: 'olive' });
    const no = await answer(as, 'link', { username: 'olive', password: W.PW }); assert.strictEqual(no.status, 401, no.text);   // a disabled account's password never checks out
    await W.admin.patch('/api/admin/users/' + W.ids.olive, { disabled: false });
    assert.strictEqual((await answer(as, 'link', { username: 'olive', password: W.PW })).status, 200);
    await W.admin.patch('/api/admin/users/' + W.ids.olive, { disabled: true });
    assert.strictEqual((await sso({ sub: 'kc-olive' })).landed, '/?sso=disabled', 'and a linked one');
    await W.admin.patch('/api/admin/users/' + W.ids.olive, { disabled: false });
  });

  await t.test('signing out leaves Keycloak signed in, unless an admin turns that on', async () => {
    const stay = await sso({ sub: 'kc-1' });
    assert.strictEqual((await stay.as.post('/api/logout')).json.redirect, null, 'off to start: only CrewDesk is signed out');
    assert.strictEqual((await stay.as.get('/api/me')).status, 401);
    assert.strictEqual((await W.tay.patch('/api/admin/sso', { logout: true })).status, 403, 'only admins');
    assert.strictEqual((await W.admin.patch('/api/admin/sso', { logout: true })).json.logout, true);
    const r = await sso({ sub: 'kc-1' });
    const out = (await r.as.post('/api/logout')).json.redirect;
    assert.ok(out.startsWith(kc.P.issuer + '/protocol/openid-connect/logout?'), out);
    assert.ok(new URL(out).searchParams.get('id_token_hint'));
    assert.strictEqual((await r.as.get('/api/me')).status, 401);
    assert.strictEqual((await W.jake.post('/api/logout')).json.redirect, null, 'password sign-ins just sign out of CrewDesk');
    assert.strictEqual((await W.admin.patch('/api/admin/sso', { logout: false })).json.logout, false);
    assert.strictEqual((await (await sso({ sub: 'kc-1' })).as.post('/api/logout')).json.redirect, null, 'and off again');
  });

  await t.test('Keycloak sends people back to /auth/callback; the earlier address still answers', async () => {
    const st = await fetch(srv.url + '/api/sso/start', { redirect: 'manual' });
    assert.strictEqual(new URL(st.headers.get('location')).searchParams.get('redirect_uri'), srv.url + '/auth/callback');
    assert.match(st.headers.get('set-cookie'), /at_sso=[^;]+; Path=\/;/, 'the cookie reaches the new address');
    const old = new Client(srv.url); old.oldCallback = true;
    const r = await sso({ sub: 'kc-1' }, { as: old });
    assert.strictEqual(r.landed, '/'); assert.strictEqual((await r.as.get('/api/me')).status, 200);
    assert.strictEqual((await fetch(srv.url + '/auth/callback', { method: 'POST' })).status, 404, 'only a GET');
  });

  await t.test('passwords keep working; an SSO-only account can add one, then unlink', async () => {
    assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'jake', password: W.PW })).status, 200);
    assert.strictEqual((await newbie.del('/api/me/sso')).status, 400, 'no password yet');
    assert.strictEqual((await newbie.post('/api/me/password', { password: 'newpassword1' })).status, 200);
    assert.strictEqual((await newbie.del('/api/me/sso')).status, 200);
    assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'sam.new', password: 'newpassword1' })).status, 200);
  });

  await t.test('admins see who is linked and can unlink, with Undo; nobody else', async () => {
    const L = (await W.admin.get('/api/admin/sso/links')).json.links, tay = L.find((l) => l.username === 'tay');
    assert.deepStrictEqual([tay.as, tay.role, tay.hasPassword], ['renamed', 'manager', true]);
    for (const c of [W.tay, W.dina, W.lani]) { assert.strictEqual((await c.get('/api/admin/sso/links')).status, 403); assert.strictEqual((await c.del('/api/admin/sso/links/' + W.ids.tay)).status, 403); }
    assert.ok(!(await W.admin.del('/api/admin/sso/links/' + W.ids.tay)).json.links.some((l) => l.username === 'tay'));
    assert.strictEqual((await sso({ sub: 'kc-tay' })).landed, '/?sso=choose', 'they link again with their password');
    assert.ok((await W.admin.post('/api/admin/sso/links/' + W.ids.tay + '/restore')).json.links.some((l) => l.username === 'tay'));
    assert.strictEqual((await sso({ sub: 'kc-tay' })).landed, '/');
    assert.strictEqual((await W.admin.post('/api/admin/sso/links/' + W.ids.tay + '/restore')).status, 400, 'only what was just removed');
    assert.strictEqual((await W.admin.post('/api/admin/sso/links/' + W.ids.max + '/restore')).status, 400, 'an admin can never make a link');
  });

  await t.test('a mistaken “I’m new” account is fixed by linking from the real account', async () => {
    const oops = await fresh({ sub: 'kc-max', preferred_username: 'maxine', name: 'Max Again' });
    assert.strictEqual((await answer(oops, 'new')).status, 200);
    const strayId = (await oops.get('/api/me')).json.user.id, people = async () => (await W.admin.get('/api/admin/users')).json.users.map((u) => u.username);
    assert.ok((await people()).includes('maxine'));
    // Max, signed in to his real account, links from Account: the link moves and the empty account goes
    const r = await sso({ sub: 'kc-max', preferred_username: 'maxine' }, { as: W.max, link: true });
    assert.strictEqual(r.landed, '/?sso=merged#/account');
    assert.ok(!(await people()).includes('maxine'), 'the empty account is gone');
    assert.strictEqual((await oops.get('/api/me')).status, 401, 'and signed out');
    const again = await sso({ sub: 'kc-max' }); assert.strictEqual((await again.as.get('/api/me')).json.user.username, 'max');
    void strayId;
    // an account that is in use is never taken, even one single sign-on made: this one has a planner note
    const busy = await fresh({ sub: 'kc-busy', preferred_username: 'busy.bee', name: 'Busy Bee' }); assert.strictEqual((await answer(busy, 'new')).status, 200);
    const note = await busy.post('/api/notes', { title: 'Mine', body: 'x' }); assert.ok(note.status < 300, note.text);
    assert.strictEqual((await sso({ sub: 'kc-busy' }, { as: W.dina, link: true })).landed, '/?sso=taken#/account');
    assert.strictEqual((await sso({ sub: 'kc-tay' }, { as: W.dina, link: true })).landed, '/?sso=taken#/account', 'never a real account');
    // nor one with something made outside the planner: a checklist
    const lists = await fresh({ sub: 'kc-lists', preferred_username: 'lists.lee', name: 'Lists Lee' }); assert.strictEqual((await answer(lists, 'new')).status, 200);
    const cl = await lists.post('/api/checklists', { name: 'Opening' }); assert.ok(cl.status < 300, cl.text);
    assert.strictEqual((await sso({ sub: 'kc-lists' }, { as: W.dina, link: true })).landed, '/?sso=taken#/account');
  });

  await t.test('turning it off hides the button and stops new sign-ins', async () => {
    await W.admin.patch('/api/admin/sso', { on: false });
    assert.strictEqual((await new Client(srv.url).get('/api/setup')).json.sso, null);
    assert.strictEqual((await sso({ sub: 'kc-1' })).landed, '/?sso=off');
  });
});
