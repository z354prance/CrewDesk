'use strict';
// Single sign-on with Keycloak (or any OpenID Connect provider), as an alternative to passwords.
// Authorization-code flow with PKCE, a confidential or public client, id_token signature checked against the
// provider's published keys. Roles stay in CrewDesk: SSO only proves who someone is.
//  - an SSO identity (issuer + subject) is linked to one CrewDesk account (sso_links)
//  - first sign-in (decided Nov 17): nothing is matched by name. The person is asked whether they already have a CrewDesk
//    account. Yes: they sign in to it once with its username and password (and two-step code), which links the two.
//    No: a new agent account with no team is made from what the provider says about them (whether or not Self sign-up is
//    on: management made the provider's sign-in). An account already linked to another identity is refused, not replaced.
//  - after that the provider alone signs them in (two-step codes are the provider's job); password sign-in keeps working,
//    unless an admin turns on "only through single sign-on" (sso_only): then a linked account that isn't an admin can't
//    sign in with its CrewDesk password, so turning someone off in Keycloak locks them out of CrewDesk too. Admins keep
//    their password (and recovery codes) so someone can always get in if the provider is down. Calendar app passwords
//    (server/dav.js) are separate and keep working until the account is turned off. Turning single sign-on off brings
//    every password back.
//  - admins see who is linked to which provider name and can unlink (with Undo); they can never link one themselves
//  - the provider sends people back to /auth/callback (the address a shared company client usually allows); the earlier
//    /api/sso/callback still answers
//  - signing out of CrewDesk leaves the provider signed in, unless an admin turns on sso_logout (a shared company
//    sign-in would otherwise be signed out of everything else too)
const crypto = require('node:crypto');

module.exports = function setupSso(x) {
  const { db, q, now, route, bad, deny, HttpError, audit, getSetting, setSetting, str, rateLimit, perAddr = (n) => n, clientIp, newSession, tx, baseUrl, enc, dec, requireAdmin, COOKIE_SECURE, parseCookies, passwordSignIn, totpCheck } = x;

  db.exec(`CREATE TABLE IF NOT EXISTS sso_links(
    issuer TEXT NOT NULL, sub TEXT NOT NULL, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    username TEXT, created INTEGER NOT NULL, last_used INTEGER, PRIMARY KEY(issuer, sub))`);
  if (!q('PRAGMA table_info(sessions)').all().some((c) => c.name === 'sso_idt')) db.exec('ALTER TABLE sessions ADD COLUMN sso_idt TEXT');

  // ---------- settings ----------
  const cfg = () => ({
    on: getSetting('sso_on', '0') === '1', issuer: getSetting('sso_issuer', ''), clientId: getSetting('sso_client_id', ''),
    secret: getSetting('sso_secret', ''), label: getSetting('sso_label', '') || 'Sign in with SSO', logout: getSetting('sso_logout', '0') === '1',
    only: getSetting('sso_only', '0') === '1',
  });
  const ready = () => { const c = cfg(); return c.on && c.issuer && c.clientId; };
  const secretOf = (c) => { if (!c.secret) return ''; try { return dec(c.secret); } catch { throw new Error('The saved client secret can’t be read on this server (for example after moving to a new machine). An admin needs to enter it again.'); } };
  const callbackUrl = (req) => baseUrl(req) + '/auth/callback';
  // "only through single sign-on": this account may not sign in with its CrewDesk password (linked, not an admin, switch on)
  const passwordBlocked = (u) => !!(u && u.role !== 'admin' && ready() && cfg().only && q('SELECT 1 FROM sso_links WHERE user_id=?').get(u.id));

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
  const ssoCookie = (res, v, age) => res.appendHeader('Set-Cookie', ['at_sso=' + (v || ''), 'Path=/', 'HttpOnly', 'SameSite=Lax', COOKIE_SECURE ? 'Secure' : '', 'Max-Age=' + (v ? age : 0)].filter(Boolean).join('; '));
  const back = (res, to) => {   // a same-site page hop, so the new SameSite=Strict session cookie is sent on the next request
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' });
    res.end('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=' + to + '"><title>CrewDesk</title><p style="font:16px system-ui;margin:40px">Signing you in… <a href="' + to + '">Continue</a></p>');
  };
  const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };

  route('GET', '/api/sso/start', { auth: false, raw: true }, async ({ req, res, url, sess }) => {
    const link = url.searchParams.get('link') === '1' && sess && sess.s.stage === 'full' ? sess.u.id : null;
    const fail = (code) => redirect(res, link ? '/?sso=' + code + '#/account' : '/?sso=' + code);
    // a whole office signs in from one address, so this only stops floods
    try { rateLimit('sso:' + clientIp(req), perAddr(3000), 15 * 60e3); } catch { return fail('busy'); }
    if (!ready()) return fail('off');
    const c = cfg(); let doc;
    try { doc = await discover(c.issuer); } catch (e) { console.error('SSO:', e.message); audit(null, 'sso.failed', { detail: { why: e.message } }); return fail('failed'); }
    const state = crypto.randomBytes(24).toString('base64url'), nonce = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url');
    const t = now(); for (const [k, v] of flows) if (v.exp < t) flows.delete(k);
    flows.set(state, { nonce, verifier, redirectUri: callbackUrl(req), link, exp: t + 10 * 60e3 });
    ssoCookie(res, state, 600);
    const a = new URL(doc.authorization_endpoint);
    a.search = new URLSearchParams({ response_type: 'code', client_id: c.clientId, redirect_uri: callbackUrl(req), scope: 'openid profile email', state, nonce,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString();
    redirect(res, a.href);
  });

  const cleanName = (s) => String(s || '').replace(/@.*$/, '').replace(/[^A-Za-z0-9._-]+/g, '.').replace(/^[._-]+|[._-]+$/g, '').slice(0, 36);
  const onCallback = async ({ req, res, url }) => {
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
      // linked to another account: refused, unless that one is the empty account made by picking "I'm new" by mistake.
      // Then the person, signed in to their real account, takes the link and the empty account goes.
      const stray = linked && linked.user_id !== f.link ? strayOf(linked.user_id) : null;
      if (linked && linked.user_id !== f.link && !stray) return to('taken');
      tx(() => { if (stray) { q('DELETE FROM sso_links WHERE user_id=?').run(stray.id); q('DELETE FROM users WHERE id=?').run(stray.id); q('DELETE FROM people WHERE id=?').run(stray.person_id); audit(f.link, 'sso.stray_removed', { detail: { username: stray.username } }); }
        q('DELETE FROM sso_links WHERE user_id=?').run(f.link); q('INSERT INTO sso_links(issuer,sub,user_id,username,created,last_used) VALUES(?,?,?,?,?,?)').run(iss, sub, f.link, uname, now(), now()); });
      audit(f.link, 'sso.linked', { detail: { as: uname } });
      if (stray) return to('merged');
      return to('linked');
    }
    const u = linked && q('SELECT * FROM users WHERE id=?').get(linked.user_id);
    if (!u) {   // first time: nothing is matched by name. They say whether they already have an account (the next page).
      const key = crypto.randomBytes(24).toString('base64url'), t = now(); for (const [k, v] of pending) if (v.exp < t) pending.delete(k);
      const base = cleanName(uname) || 'user';
      pending.set(key, { iss, sub, uname, base, name: (String(claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(' ') || base).trim()).slice(0, 80), idt, exp: t + PENDING_MS });
      pendCookie(res, key);
      return to('choose');
    }
    if (u.disabled) return to('disabled');
    finish(res, u, { idt, uname });
    return back(res, '/');
  };
  route('GET', '/auth/callback', { auth: false, raw: true }, onCallback);
  route('GET', '/api/sso/callback', { auth: false, raw: true }, onCallback);   // the older callback address

  // an account single sign-on made that nobody has used: no password, an agent with no team, and nothing of its own
  function strayOf(id) {
    const u = q("SELECT * FROM users WHERE id=? AND pass_hash='!' AND role='agent'").get(id); if (!u) return null;
    const p = u.person_id && q('SELECT * FROM people WHERE id=?').get(u.person_id); if (!p || p.team_id) return null;
    const has = (sql, ...a) => !!q(sql).get(...a);
    if (has('SELECT 1 FROM entries WHERE person_id=?', p.id) || has('SELECT 1 FROM team_members WHERE person_id=?', p.id) || has('SELECT 1 FROM notes WHERE user_id=?', u.id) || has('SELECT 1 FROM cal_events WHERE user_id=?', u.id) ||
      has('SELECT 1 FROM oneone_threads WHERE agent_id=? OR manager_id=?', u.id, u.id)) return null;
    // and nothing made anywhere else: files, checklists, messages, cards
    for (const sql of ['SELECT 1 FROM file_nodes WHERE created_by=?', 'SELECT 1 FROM file_nodes n JOIN file_spaces s ON s.id=n.space_id WHERE s.user_id=?', 'SELECT 1 FROM cl_lists WHERE user_id=?', 'SELECT 1 FROM msg_msgs WHERE user_id=?',
      'SELECT 1 FROM msg_members WHERE user_id=?', 'SELECT 1 FROM card_signs WHERE user_id=?', 'SELECT 1 FROM cards WHERE recipient_id=?']) { try { if (has(sql, u.id)) return null; } catch { return null; } }   // can't tell: keep the account
    return u;
  }

  // ---------- the first sign-in: link an existing account, or make a new one ----------
  // Held for 15 minutes in memory, under a cookie only this browser has. Nothing about the person is saved until they choose.
  const pending = new Map(), PENDING_MS = 15 * 60e3;
  const pendCookie = (res, v) => res.appendHeader('Set-Cookie', ['at_ssolink=' + (v || ''), 'Path=/api/sso', 'HttpOnly', 'SameSite=Strict', COOKIE_SECURE ? 'Secure' : '', 'Max-Age=' + (v ? PENDING_MS / 1000 : 0)].filter(Boolean).join('; '));
  const pendOf = (req) => { const k = parseCookies(req.headers.cookie).at_ssolink, p = k && pending.get(k); if (!p || p.exp < now()) { if (k) pending.delete(k); throw new HttpError(410, 'That sign-in took too long. Start again from the sign-in page.'); } return { k, p }; };
  const done = (res, k) => { pending.delete(k); pendCookie(res, ''); };
  function finish(res, u, p) {
    const th = newSession(res, u.id, 'full');
    q('UPDATE sessions SET sso_idt=? WHERE token_hash=?').run(p.idt, th);
    q('UPDATE users SET last_login=?, failed=0, locked_until=0 WHERE id=?').run(now(), u.id);
    q('UPDATE sso_links SET last_used=?, username=? WHERE user_id=?').run(now(), p.uname, u.id);
    audit(u.id, 'login', { detail: { via: 'sso' } });
  }
  route('GET', '/api/sso/pending', { auth: false }, ({ req }) => { const { p } = pendOf(req); return { as: p.uname, name: p.name, label: cfg().label }; });
  // "Yes, I have an account": its username and password (and two-step code when it has one) prove it's theirs
  route('POST', '/api/sso/pending/link', { auth: false }, async ({ req, res, body }) => {
    const { k, p } = pendOf(req); if (!ready()) bad('Single sign-on isn’t set up on this site.');
    const u = await passwordSignIn(body || {}, req);
    if (u.totp_enabled) { if (!body.code) return { next: 'code' }; totpCheck(u, String(body.code)); }
    if (q('SELECT 1 FROM sso_links WHERE user_id=?').get(u.id)) throw new HttpError(409, 'That account is already linked to a different single sign-on. Ask an admin to unlink it first.');
    if (q('SELECT 1 FROM sso_links WHERE issuer=? AND sub=?').get(p.iss, p.sub)) throw new HttpError(409, 'This single sign-on is already linked. Start again from the sign-in page.');
    q('INSERT INTO sso_links(issuer,sub,user_id,username,created) VALUES(?,?,?,?,?)').run(p.iss, p.sub, u.id, p.uname, now());
    audit(u.id, 'sso.linked', { detail: { as: p.uname, how: 'signed in' } });
    done(res, k); finish(res, u, p);
    return { next: u.must_change ? 'change-password' : 'app' };
  });
  // "No, I'm new": an agent account with no team, from what the provider says about them
  route('POST', '/api/sso/pending/new', { auth: false }, ({ req, res }) => {
    const { k, p } = pendOf(req); if (!ready()) bad('Single sign-on isn’t set up on this site.');
    if (q('SELECT 1 FROM sso_links WHERE issuer=? AND sub=?').get(p.iss, p.sub)) throw new HttpError(409, 'This single sign-on is already linked. Start again from the sign-in page.');
    let username = p.base, n = 2; while (q('SELECT 1 FROM users WHERE lower(username)=lower(?)').get(username)) username = p.base.slice(0, 34) + n++;
    const id = tx(() => {
      const pid = q('INSERT INTO people(team_id,name,settings,created_at) VALUES(NULL,?,?,?)').run(p.name, '{}', now()).lastInsertRowid;
      const uid = q('INSERT INTO users(username,name,pass_hash,role,person_id,created_at) VALUES(?,?,?,?,?,?)').run(username, p.name, '!', 'agent', pid, now()).lastInsertRowid;
      q('INSERT INTO sso_links(issuer,sub,user_id,username,created) VALUES(?,?,?,?,?)').run(p.iss, p.sub, uid, p.uname, now());
      audit(uid, 'user.created_by_sso', { person: pid, detail: { username } });
      return uid;
    });
    done(res, k); finish(res, q('SELECT * FROM users WHERE id=?').get(id), p);
    return { next: 'app', created: true };
  });
  route('POST', '/api/sso/pending/cancel', { auth: false }, ({ req, res }) => { const k = parseCookies(req.headers.cookie).at_ssolink; if (k) pending.delete(k); pendCookie(res, ''); return { ok: true }; });

  // where to send the browser after signing out, so Keycloak signs them out too: only when an admin turned that on
  async function logoutUrl(req, sess) {
    if (!sess || !sess.s.sso_idt || !ready() || !cfg().logout) return null;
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
    return { on: !!ready(), label: cfg().label, linked: l ? { as: l.username, since: l.created, lastUsed: l.last_used } : null, hasPassword: String(user.pass_hash).startsWith('scrypt$'), only: passwordBlocked(user) };
  });
  route('DELETE', '/api/me/sso', ({ user }) => {
    if (passwordBlocked(user)) bad('Your account signs in only with “' + cfg().label + '”. An admin can unlink it.');   // unlinking would bring the password back
    if (!String(user.pass_hash).startsWith('scrypt$')) bad('Set a password first, or you won’t have a way to sign in.');
    q('DELETE FROM sso_links WHERE user_id=?').run(user.id); audit(user.id, 'sso.unlinked');
    return { ok: true };
  });

  // ---------- admin settings ----------
  const adminView = (req) => { const c = cfg(); return { on: c.on, issuer: c.issuer, clientId: c.clientId, hasSecret: !!c.secret, label: getSetting('sso_label', ''), logout: c.logout, only: c.only, callback: callbackUrl(req), home: baseUrl(req) + '/', linked: q('SELECT COUNT(*) c FROM sso_links').get().c }; };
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
    if (body.logout != null) setSetting('sso_logout', body.logout ? '1' : '0');
    DISC = null; JWKS = null;
    audit(user.id, 'settings.sso', { detail: { on, issuer, clientId, secretChanged: body.secret != null, signOutThere: cfg().logout } });
    return adminView(req);
  });
  // who is linked to which provider name. An admin can unlink (the person then links again with their password); Undo puts
  // back exactly what was removed. An admin can never create a link: that would be a way into someone's account.
  const undone = new Map();   // user id -> the removed link, for 10 minutes
  const linksOut = () => q('SELECT l.user_id, l.username AS linkedAs, l.created, l.last_used, u.name, u.username, u.role, u.pass_hash FROM sso_links l JOIN users u ON u.id=l.user_id ORDER BY u.name COLLATE NOCASE').all()
    .map((r) => ({ id: r.user_id, name: r.name, username: r.username, role: r.role, as: r.linkedAs, since: r.created, lastUsed: r.last_used, hasPassword: String(r.pass_hash).startsWith('scrypt$') }));
  // Health › Single sign-on: linked accounts nobody has signed in to through the provider for 30 days. Someone who left the
  // company is usually turned off in Keycloak first; CrewDesk can't hear that (a refused person never comes back here), so
  // this list is how an admin spots accounts to turn off. Only for accounts still on.
  const STALE_DAYS = 30;
  route('GET', '/api/admin/sso/stale', ({ user }) => {
    requireAdmin(user); if (!ready()) return { on: false, days: STALE_DAYS, people: [] };
    const rows = q('SELECT l.user_id, l.username AS linkedAs, l.created, l.last_used, u.name, u.username, u.role FROM sso_links l JOIN users u ON u.id=l.user_id AND u.disabled=0 WHERE COALESCE(l.last_used, l.created)<? ORDER BY COALESCE(l.last_used, l.created)').all(now() - STALE_DAYS * 864e5);
    return { on: true, days: STALE_DAYS, linked: q('SELECT COUNT(*) c FROM sso_links l JOIN users u ON u.id=l.user_id AND u.disabled=0').get().c,
      people: rows.map((r) => ({ id: r.user_id, name: r.name, username: r.username, role: r.role, as: r.linkedAs, lastUsed: r.last_used || r.created })) };
  });
  route('GET', '/api/admin/sso/links', ({ user }) => { requireAdmin(user); return { links: linksOut() }; });
  route('DELETE', '/api/admin/sso/links/:id', ({ user, params }) => {
    requireAdmin(user); const l = q('SELECT * FROM sso_links WHERE user_id=?').get(+params.id); if (!l) deny();
    q('DELETE FROM sso_links WHERE user_id=?').run(l.user_id); undone.set(l.user_id, { l, exp: now() + 10 * 60e3 });
    audit(user.id, 'sso.unlinked_by_admin', { detail: { user: l.user_id } });
    return { links: linksOut() };
  });
  route('POST', '/api/admin/sso/links/:id/restore', ({ user, params }) => {
    requireAdmin(user); const x2 = undone.get(+params.id); undone.delete(+params.id);
    if (!x2 || x2.exp < now() || q('SELECT 1 FROM sso_links WHERE user_id=? OR (issuer=? AND sub=?)').get(x2.l.user_id, x2.l.issuer, x2.l.sub)) bad('That can’t be put back now.');
    q('INSERT INTO sso_links(issuer,sub,user_id,username,created,last_used) VALUES(?,?,?,?,?,?)').run(x2.l.issuer, x2.l.sub, x2.l.user_id, x2.l.username, x2.l.created, x2.l.last_used);
    return { links: linksOut() };
  });
  // the "only through single sign-on" switch, on its own (no trip to the provider)
  route('PUT', '/api/admin/sso/only', ({ user, body, req }) => {
    requireAdmin(user); const on = !!(body && body.on);
    if (on && !ready()) bad('Turn on single sign-on first.');
    setSetting('sso_only', on ? '1' : '0'); audit(user.id, 'settings.sso_only', { detail: { on } });
    return adminView(req);
  });
  route('POST', '/api/admin/sso/test', async ({ user, body }) => {
    requireAdmin(user);
    try { const d = await discover(str(body.issuer, 500, 'Issuer address'), true); return { ok: true, issuer: d.issuer, logout: !!d.end_session_endpoint }; } catch (e) { bad(e.message); }
  });

  return { ready, label: () => cfg().label, logoutUrl, passwordBlocked, linkedIds: () => new Set(q('SELECT user_id FROM sso_links').all().map((r) => r.user_id)), _test: { verifyIdToken, cleanName } };
};
