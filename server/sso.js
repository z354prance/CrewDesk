'use strict';
// Single sign-on with Keycloak (or any OpenID Connect provider), as an alternative to passwords.
// Authorization-code flow with PKCE, a confidential or public client, id_token signature checked against the
// provider's published keys. Roles stay in CrewDesk: SSO only proves who someone is.
//  - an SSO identity (issuer + subject) is linked to one CrewDesk account (sso_links)
//  - first sign-in: link to the account with the same username (never an admin; admins link from Account),
//    otherwise create a new agent account with no team
//  - password sign-in keeps working for everyone
const crypto = require('node:crypto');

module.exports = function setupSso(x) {
  const { db, q, now, route, bad, deny, HttpError, audit, getSetting, setSetting, str, rateLimit, clientIp, newSession, tx, baseUrl, enc, dec, requireAdmin, COOKIE_SECURE, parseCookies } = x;

  db.exec(`CREATE TABLE IF NOT EXISTS sso_links(
    issuer TEXT NOT NULL, sub TEXT NOT NULL, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    username TEXT, created INTEGER NOT NULL, last_used INTEGER, PRIMARY KEY(issuer, sub))`);
  if (!q('PRAGMA table_info(sessions)').all().some((c) => c.name === 'sso_idt')) db.exec('ALTER TABLE sessions ADD COLUMN sso_idt TEXT');

  // ---------- settings ----------
  const cfg = () => ({
    on: getSetting('sso_on', '0') === '1', issuer: getSetting('sso_issuer', ''), clientId: getSetting('sso_client_id', ''),
    secret: getSetting('sso_secret', ''), label: getSetting('sso_label', '') || 'Sign in with SSO',
  });
  const ready = () => { const c = cfg(); return c.on && c.issuer && c.clientId; };
  const secretOf = (c) => { if (!c.secret) return ''; try { return dec(c.secret); } catch { throw new Error('The saved client secret can’t be read on this server (for example after moving to a new machine). An admin needs to enter it again.'); } };
  const callbackUrl = (req) => baseUrl(req) + '/api/sso/callback';

  // ---------- talking to the provider ----------
  async function getJson(url, init = {}) {
    let r;
    try { r = await fetch(url, { ...init, redirect: 'follow', signal: AbortSignal.timeout(10e3), headers: { Accept: 'application/json', ...(init.headers || {}) } }); }
    catch (e) { throw new Error('Couldn’t reach ' + new URL(url).host + ' (' + ((e.cause && (e.cause.code || e.cause.message)) || e.message) + ').'); }
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
    if (!r.ok) throw new Error(new URL(url).host + ' answered ' + r.status + (j && (j.error_description || j.error) ? ': ' + (j.error_description || j.error) : '') + '.');
    if (!j) throw new Error(new URL(url).host + ' didn’t send JSON.');
    return j;
  }
  const trimSlash = (s) => String(s || '').trim().replace(/\/+$/, '');
  let DISC = null;   // { issuer, at, doc }
  async function discover(issuer, fresh) {
    issuer = trimSlash(issuer);
    if (!fresh && DISC && DISC.issuer === issuer && now() - DISC.at < 3600e3) return DISC.doc;
    const doc = await getJson(issuer + '/.well-known/openid-configuration');
    if (trimSlash(doc.issuer) !== issuer) throw new Error('That address belongs to the issuer “' + doc.issuer + '”. Use that exact address.');
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!doc[k]) throw new Error('The provider’s settings are missing ' + k + '.');
    DISC = { issuer, at: now(), doc }; JWKS = null;
    return doc;
  }
  let JWKS = null;   // { at, keys }
  async function keyFor(doc, kid, fresh) {
    if (fresh || !JWKS || now() - JWKS.at > 3600e3) JWKS = { at: now(), keys: (await getJson(doc.jwks_uri)).keys || [] };
    return JWKS.keys.find((k) => (kid ? k.kid === kid : true) && (!k.use || k.use === 'sig'));
  }
  const b64json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
  const HASH = { 256: 'sha256', 384: 'sha384', 512: 'sha512' };
  async function verifyIdToken(tok, doc, clientId, nonce) {
    const parts = String(tok || '').split('.'); if (parts.length !== 3) throw new Error('The provider sent a malformed sign-in token.');
    const head = b64json(parts[0]), claims = b64json(parts[1]), m = /^(RS|PS|ES)(256|384|512)$/.exec(head.alg || '');
    if (!m) throw new Error('Unsupported token signature (' + head.alg + '). Use RS256 in Keycloak.');
    let jwk = await keyFor(doc, head.kid); if (!jwk) jwk = await keyFor(doc, head.kid, true);   // keys rotate
    if (!jwk) throw new Error('The provider’s signing key wasn’t found.');
    const key = crypto.createPublicKey({ key: jwk, format: 'jwk' }), data = Buffer.from(parts[0] + '.' + parts[1]), sig = Buffer.from(parts[2], 'base64url');
    const opt = m[1] === 'PS' ? { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST } : m[1] === 'ES' ? { key, dsaEncoding: 'ieee-p1363' } : key;
    if (!crypto.verify(HASH[m[2]], data, opt, sig)) throw new Error('The sign-in token’s signature didn’t check out.');
    const aud = [].concat(claims.aud || []), t = Math.floor(now() / 1000);
    if (trimSlash(claims.iss) !== trimSlash(doc.issuer)) throw new Error('The sign-in token came from a different issuer.');
    if (!aud.includes(clientId)) throw new Error('The sign-in token was meant for a different client.');
    if (!(claims.exp > t - 60)) throw new Error('The sign-in token has expired. Check the server clock.');
    if (claims.iat && claims.iat > t + 300) throw new Error('The sign-in token is dated in the future. Check the server clock.');
    if (claims.nonce !== nonce) throw new Error('The sign-in token doesn’t match this sign-in.');
    if (!claims.sub) throw new Error('The sign-in token has no subject.');
    return claims;
  }

  // ---------- sign-ins in progress (10 minutes; lost on restart, which just means "try again") ----------
  const flows = new Map();
  const ssoCookie = (res, v, age) => res.appendHeader('Set-Cookie', ['at_sso=' + (v || ''), 'Path=/api/sso', 'HttpOnly', 'SameSite=Lax', COOKIE_SECURE ? 'Secure' : '', 'Max-Age=' + (v ? age : 0)].filter(Boolean).join('; '));
  const back = (res, to) => {   // a same-site page hop, so the new SameSite=Strict session cookie is sent on the next request
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' });
    res.end('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=' + to + '"><title>CrewDesk</title><p style="font:16px system-ui;margin:40px">Signing you in… <a href="' + to + '">Continue</a></p>');
  };
  const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };

  route('GET', '/api/sso/start', { auth: false, raw: true }, async ({ req, res, url, sess }) => {
    const link = url.searchParams.get('link') === '1' && sess && sess.s.stage === 'full' ? sess.u.id : null;
    const fail = (code) => redirect(res, link ? '/?sso=' + code + '#/account' : '/?sso=' + code);
    // a whole office signs in from one address, so this only stops floods
    try { rateLimit('sso:' + clientIp(req), 3000, 15 * 60e3); } catch { return fail('busy'); }
    if (!ready()) return fail('off');
    const c = cfg(); let doc;
    try { doc = await discover(c.issuer); } catch (e) { console.error('SSO:', e.message); audit(null, 'sso.failed', { detail: { why: e.message } }); return fail('failed'); }
    const state = crypto.randomBytes(24).toString('base64url'), nonce = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url');
    const t = now(); for (const [k, v] of flows) if (v.exp < t) flows.delete(k);
    flows.set(state, { nonce, verifier, redirectUri: callbackUrl(req), remember: url.searchParams.get('remember') === '1', link, exp: t + 10 * 60e3 });
    ssoCookie(res, state, 600);
    const a = new URL(doc.authorization_endpoint);
    a.search = new URLSearchParams({ response_type: 'code', client_id: c.clientId, redirect_uri: callbackUrl(req), scope: 'openid profile email', state, nonce,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString();
    redirect(res, a.href);
  });

  const cleanName = (s) => String(s || '').replace(/@.*$/, '').replace(/[^A-Za-z0-9._-]+/g, '.').replace(/^[._-]+|[._-]+$/g, '').slice(0, 36);
  route('GET', '/api/sso/callback', { auth: false, raw: true }, async ({ req, res, url }) => {
    const state = url.searchParams.get('state') || '', f = flows.get(state), mine = parseCookies(req.headers.cookie).at_sso;
    ssoCookie(res, '', 0);
    const to = (code) => back(res, (f && f.link ? '/?sso=' + code + '#/account' : '/?sso=' + code));
    if (!f || !mine || mine !== state || f.exp < now()) return to('expired');
    flows.delete(state);
    if (url.searchParams.get('error')) return to(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed');
    const c = cfg(); if (!ready()) return to('off');
    let claims, idt;
    try {
      const doc = await discover(c.issuer), secret = secretOf(c);
      const form = new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: f.redirectUri, code_verifier: f.verifier, client_id: c.clientId });
      const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
      if (secret) headers.Authorization = 'Basic ' + Buffer.from(encodeURIComponent(c.clientId) + ':' + encodeURIComponent(secret)).toString('base64');
      const tok = await getJson(doc.token_endpoint, { method: 'POST', headers, body: form.toString() });
      idt = tok.id_token; claims = await verifyIdToken(idt, doc, c.clientId, f.nonce);
    } catch (e) { console.error('SSO:', e.message); audit(null, 'sso.failed', { detail: { why: e.message } }); return to('failed'); }

    const iss = trimSlash(claims.iss), sub = String(claims.sub), uname = claims.preferred_username || claims.email || '';
    const linked = q('SELECT * FROM sso_links WHERE issuer=? AND sub=?').get(iss, sub);
    if (f.link) {   // signed in already, connecting this identity from Account
      if (linked && linked.user_id !== f.link) return to('taken');
      tx(() => { q('DELETE FROM sso_links WHERE user_id=?').run(f.link); q('INSERT INTO sso_links(issuer,sub,user_id,username,created,last_used) VALUES(?,?,?,?,?,?)').run(iss, sub, f.link, uname, now(), now()); });
      audit(f.link, 'sso.linked', { detail: { as: uname } });
      return to('linked');
    }
    let u = linked && q('SELECT * FROM users WHERE id=?').get(linked.user_id), created = false;
    if (!u) {   // first time: the account with the same username (not an admin, not linked elsewhere), or a new agent account
      const base = cleanName(uname) || 'user';
      const same = q(`SELECT u.* FROM users u LEFT JOIN sso_links l ON l.user_id=u.id WHERE lower(u.username)=lower(?) AND u.role<>'admin' AND l.user_id IS NULL`).get(base);
      if (same) { u = same; q('INSERT INTO sso_links(issuer,sub,user_id,username,created) VALUES(?,?,?,?,?)').run(iss, sub, u.id, uname, now()); audit(u.id, 'sso.linked', { detail: { as: uname, matched: true } }); }
      else {
        let username = base, n = 2; while (q('SELECT 1 FROM users WHERE lower(username)=lower(?)').get(username)) username = base.slice(0, 34) + n++;
        const name = (String(claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(' ') || base).trim()).slice(0, 80);
        const id = tx(() => {
          const pid = q('INSERT INTO people(team_id,name,settings,created_at) VALUES(NULL,?,?,?)').run(name, '{}', now()).lastInsertRowid;
          const uid = q('INSERT INTO users(username,name,pass_hash,role,person_id,created_at) VALUES(?,?,?,?,?,?)').run(username, name, '!', 'agent', pid, now()).lastInsertRowid;
          q('INSERT INTO sso_links(issuer,sub,user_id,username,created) VALUES(?,?,?,?,?)').run(iss, sub, uid, uname, now());
          audit(uid, 'user.created_by_sso', { person: pid, detail: { username } });
          return uid;
        });
        u = q('SELECT * FROM users WHERE id=?').get(id); created = true;
      }
    }
    if (u.disabled) return to('disabled');
    const th = newSession(res, u.id, 'full', f.remember);
    q('UPDATE sessions SET sso_idt=? WHERE token_hash=?').run(idt, th);
    q('UPDATE users SET last_login=?, failed=0, locked_until=0 WHERE id=?').run(now(), u.id);
    q('UPDATE sso_links SET last_used=?, username=? WHERE user_id=?').run(now(), uname, u.id);
    audit(u.id, 'login', { detail: { via: 'sso' } });
    return back(res, created ? '/?sso=new' : '/');
  });

  // where to send the browser after signing out, so Keycloak signs them out too
  async function logoutUrl(req, sess) {
    if (!sess || !sess.s.sso_idt || !ready()) return null;
    try {
      const c = cfg(), doc = await discover(c.issuer); if (!doc.end_session_endpoint) return null;
      const e = new URL(doc.end_session_endpoint);
      e.search = new URLSearchParams({ client_id: c.clientId, id_token_hint: sess.s.sso_idt, post_logout_redirect_uri: baseUrl(req) + '/' }).toString();
      return e.href;
    } catch { return null; }
  }

  // ---------- my account ----------
  route('GET', '/api/me/sso', ({ user }) => {
    const l = q('SELECT username, created, last_used FROM sso_links WHERE user_id=?').get(user.id);
    return { on: !!ready(), label: cfg().label, linked: l ? { as: l.username, since: l.created, lastUsed: l.last_used } : null, hasPassword: String(user.pass_hash).startsWith('scrypt$') };
  });
  route('DELETE', '/api/me/sso', ({ user }) => {
    if (!String(user.pass_hash).startsWith('scrypt$')) bad('Set a password first, or you won’t have a way to sign in.');
    q('DELETE FROM sso_links WHERE user_id=?').run(user.id); audit(user.id, 'sso.unlinked');
    return { ok: true };
  });

  // ---------- admin settings ----------
  const adminView = (req) => { const c = cfg(); return { on: c.on, issuer: c.issuer, clientId: c.clientId, hasSecret: !!c.secret, label: getSetting('sso_label', ''), callback: callbackUrl(req), home: baseUrl(req) + '/', linked: q('SELECT COUNT(*) c FROM sso_links').get().c }; };
  route('GET', '/api/admin/sso', ({ user, req }) => { requireAdmin(user); return adminView(req); });
  route('PATCH', '/api/admin/sso', async ({ user, body, req }) => {
    requireAdmin(user);
    const c = cfg(), issuer = body.issuer != null ? trimSlash(body.issuer) : c.issuer, clientId = body.clientId != null ? String(body.clientId).trim() : c.clientId;
    if (issuer && !/^https?:\/\/[^/]+/i.test(issuer)) bad('The issuer address starts with https://, like https://keycloak.example.com/realms/your-realm');
    if (clientId.length > 200 || issuer.length > 500) bad('That is too long.');
    const on = body.on != null ? !!body.on : c.on;
    if (on) {
      if (!issuer || !clientId) bad('Enter the issuer address and client ID first.');
      try { await discover(issuer, true); } catch (e) { bad(e.message); }
    }
    setSetting('sso_issuer', issuer); setSetting('sso_client_id', clientId); setSetting('sso_on', on ? '1' : '0');
    if (body.label != null) setSetting('sso_label', String(body.label).trim().slice(0, 40));
    if (body.secret != null) setSetting('sso_secret', String(body.secret) ? enc(String(body.secret)) : '');
    DISC = null; JWKS = null;
    audit(user.id, 'settings.sso', { detail: { on, issuer, clientId, secretChanged: body.secret != null } });
    return adminView(req);
  });
  route('POST', '/api/admin/sso/test', async ({ user, body }) => {
    requireAdmin(user);
    try { const d = await discover(str(body.issuer, 500, 'Issuer address'), true); return { ok: true, issuer: d.issuer, logout: !!d.end_session_endpoint }; } catch (e) { bad(e.message); }
  });

  return { ready, label: () => cfg().label, logoutUrl, linkedIds: () => new Set(q('SELECT user_id FROM sso_links').all().map((r) => r.user_id)), _test: { verifyIdToken, cleanName } };
};
