'use strict';
// Single sign-on against a stand-in Keycloak: linking, new accounts, roles staying in CrewDesk, token checks, sign-out.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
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
    let cb = srv.url + '/api/sso/callback?code=' + code + '&state=' + encodeURIComponent(p.get('state'));
    if (edit) cb = edit(cb, p);
    const r = await fetch(cb, { headers: { Cookie: [ssoCookie, as.cookie].filter(Boolean).join('; ') }, redirect: 'manual' });
    const m = (r.headers.get('set-cookie') || '').match(/at_session=([^;]+)/); if (m && m[1]) as.cookie = 'at_session=' + m[1];
    return { as, landed: (await r.text()).match(/url=([^"]+)"/)[1], status: r.status };
  }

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
    assert.ok(ok.json.callback.endsWith('/api/sso/callback'));
    assert.strictEqual((await new Client(srv.url).get('/api/setup')).json.sso, 'Sign in with Keycloak');
  });

  let newbie;
  await t.test('someone new gets an agent account with no team', async () => {
    const r = await sso({ sub: 'kc-1', preferred_username: 'sam.new@corp.example', name: 'Sam New' });
    assert.strictEqual(r.landed, '/?sso=new');
    const me = (await r.as.get('/api/me')).json.user;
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

  await t.test('an existing account is matched by username, and keeps its role', async () => {
    const r = await sso({ sub: 'kc-tay', preferred_username: 'TAY' });
    const me = (await r.as.get('/api/me')).json.user;
    assert.deepStrictEqual([me.username, me.role], ['tay', 'manager']);
    assert.strictEqual((await r.as.get('/api/teams')).json.teams.length, 1, 'same teams as before');
    assert.ok((await W.admin.get('/api/admin/users')).json.users.find((u) => u.username === 'tay').sso);
  });

  await t.test('admin accounts are never matched automatically', async () => {
    const r = await sso({ sub: 'kc-evil', preferred_username: 'admin' });
    const me = (await r.as.get('/api/me')).json.user;
    assert.strictEqual(me.role, 'agent'); assert.notStrictEqual(me.username, 'admin');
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
    assert.strictEqual((await sso({ sub: 'kc-olive', preferred_username: 'olive' })).landed, '/?sso=disabled');
    await W.admin.patch('/api/admin/users/' + W.ids.olive, { disabled: false });
  });

  await t.test('signing out also signs out of Keycloak', async () => {
    const r = await sso({ sub: 'kc-1' });
    const out = (await r.as.post('/api/logout')).json.redirect;
    assert.ok(out.startsWith(kc.P.issuer + '/protocol/openid-connect/logout?'), out);
    assert.ok(new URL(out).searchParams.get('id_token_hint'));
    assert.strictEqual((await r.as.get('/api/me')).status, 401);
    assert.strictEqual((await W.jake.post('/api/logout')).json.redirect, null, 'password sign-ins just sign out of CrewDesk');
  });

  await t.test('passwords keep working; an SSO-only account can add one, then unlink', async () => {
    assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'jake', password: W.PW })).status, 200);
    assert.strictEqual((await newbie.del('/api/me/sso')).status, 400, 'no password yet');
    assert.strictEqual((await newbie.post('/api/me/password', { password: 'newpassword1' })).status, 200);
    assert.strictEqual((await newbie.del('/api/me/sso')).status, 200);
    assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'sam.new', password: 'newpassword1' })).status, 200);
  });

  await t.test('turning it off hides the button and stops new sign-ins', async () => {
    await W.admin.patch('/api/admin/sso', { on: false });
    assert.strictEqual((await new Client(srv.url).get('/api/setup')).json.sso, null);
    assert.strictEqual((await sso({ sub: 'kc-1' })).landed, '/?sso=off');
  });
});
