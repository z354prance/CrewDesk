'use strict';
// "Forgot your password?" from a locked sign-in (crewdesk277): only for a sign-in that's actually locked; the same answer for
// any username; it tells the person's manager, director and the admins (never another team's manager or agents), live;
// the first one to give a temporary password closes it for everyone, and a second try is told who did it. Giving one any
// other way, or signing in after all, closes it too.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client } = require('./helpers');

const lockOut = async (url, username) => { let r; for (let i = 0; i < 5; i++) r = await new Client(url).post('/api/login', { username, password: 'not-it-' + i }); return r; };
const reqs = async (c) => (await c.get('/api/password-requests')).json.requests;
// the live stream: resolves with the first event of that kind
function listen(url, c, kind) {
  const ctl = new AbortController();
  const got = (async () => {
    const r = await fetch(url + '/api/live', { headers: { Cookie: c.cookie, 'X-Requested-With': 'AbsenceTracker' }, signal: ctl.signal });
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) { const { value, done } = await rd.read(); if (done) return null; buf += dec.decode(value); const m = buf.match(new RegExp('event: ' + kind + '\\ndata: (.*)\\n')); if (m) return JSON.parse(m[1]); }
  })();
  return { got, stop: () => ctl.abort() };
}

test('forgot my password, from a locked sign-in', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), anon = new Client(srv.url);
  const sql = (s, ...a) => { const d = new DatabaseSync(path.join(srv.dir, 'absence.db')); try { return d.prepare(s).run(...a); } finally { d.close(); } };

  await t.test('the sign-in says it’s locked on the fifth wrong password, with a flag for the link', async () => {
    const one = await anon.post('/api/login', { username: 'lani', password: 'nope' }); assert.strictEqual(one.status, 401); assert.ok(!one.json.locked);
    const r = await lockOut(srv.url, 'lani'); assert.strictEqual(r.status, 423); assert.strictEqual(r.json.locked, true); assert.match(r.json.error, /locked/);
    assert.strictEqual((await anon.post('/api/login', { username: 'lani', password: W.PW })).json.locked, true, 'still locked, even with the right one');
  });

  await t.test('the same answer for any username, and nothing for one that isn’t locked', async () => {
    for (const username of ['nobody-here', 'jake', '']) { const r = await anon.post('/api/login/forgot', { username }); assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.json, { ok: true }); }
    assert.deepStrictEqual(await reqs(W.tay), [], 'jake isn’t locked, so nobody is told');
  });

  let id;
  await t.test('a locked agent: their manager, director and the admins are told, live; nobody else', async () => {
    const live = listen(srv.url, W.tay, 'pwreq');
    await new Promise((ok) => setTimeout(ok, 200));
    assert.deepStrictEqual((await anon.post('/api/login/forgot', { username: 'lani' })).json, { ok: true });
    const ev = await Promise.race([live.got, new Promise((ok) => setTimeout(() => ok('timeout'), 5000))]); live.stop();
    assert.ok(ev && ev.id, 'the manager hears about it right away: ' + JSON.stringify(ev));
    for (const c of [W.tay, W.dina, W.admin]) { const r = await reqs(c); assert.deepStrictEqual(r.map((x) => [x.name, x.role]), [['Lani K', 'agent']]); id = r[0].id; }
    for (const c of [W.max, W.jake, W.olive]) assert.deepStrictEqual(await reqs(c), [], 'not another team’s manager, and never agents');
    await anon.post('/api/login/forgot', { username: 'lani' });
    assert.strictEqual((await reqs(W.tay)).length, 1, 'asking again doesn’t make a second one');
    assert.ok((await W.admin.get('/api/admin/audit')).text.includes('login.password_help_asked'));
  });

  await t.test('the first one to give a temporary password closes it; the next is told who did it', async () => {
    assert.strictEqual((await W.max.post('/api/password-requests/' + id + '/fulfill')).status, 403, 'not their person');
    assert.strictEqual((await W.jake.post('/api/password-requests/' + id + '/fulfill')).status, 403);
    const live = listen(srv.url, W.dina, 'pwreq'); await new Promise((ok) => setTimeout(ok, 200));
    const r = await W.tay.post('/api/password-requests/' + id + '/fulfill'); assert.strictEqual(r.status, 200, r.text);
    assert.ok(r.json.tempPassword); assert.strictEqual(r.json.name, 'Lani K');
    const ev = await Promise.race([live.got, new Promise((ok) => setTimeout(() => ok('timeout'), 5000))]); live.stop();
    assert.deepStrictEqual(ev, { id, done: true }, 'the others hear it’s done');
    for (const c of [W.tay, W.dina, W.admin]) assert.deepStrictEqual(await reqs(c), []);
    for (const c of [W.dina, W.admin]) { const x = await c.post('/api/password-requests/' + id + '/fulfill'); assert.strictEqual(x.status, 409); assert.strictEqual(x.json.handled, true); assert.match(x.json.error, /^Tay Rivers already gave Lani K a temporary password at \d/); }
    const again = new Client(srv.url); assert.strictEqual((await again.post('/api/login', { username: 'lani', password: r.json.tempPassword })).json.next, 'change-password', 'the lock is cleared and the temporary password works');
    assert.ok(!(await W.admin.get('/api/admin/audit')).text.includes(r.json.tempPassword), 'never in the log');
  });

  await t.test('giving one the usual way closes it too', async () => {
    await lockOut(srv.url, 'olive'); await anon.post('/api/login/forgot', { username: 'olive' });
    assert.strictEqual((await reqs(W.max)).length, 1); assert.deepStrictEqual(await reqs(W.dina), [], 'Team B isn’t in Dina’s department');
    assert.strictEqual((await W.admin.post('/api/admin/users/' + W.ids.olive + '/reset-password', {})).status, 200);
    assert.deepStrictEqual(await reqs(W.max), []); assert.deepStrictEqual(await reqs(W.admin), []);
  });

  await t.test('remembering it and signing in closes it', async () => {
    await lockOut(srv.url, 'jake'); await anon.post('/api/login/forgot', { username: 'jake' });
    const jid = (await reqs(W.tay))[0].id;
    sql('UPDATE users SET locked_until=0 WHERE username=?', 'jake');   // (the 15 minutes passed)
    assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'jake', password: W.PW })).status, 200);
    assert.deepStrictEqual(await reqs(W.tay), []);
    assert.match((await W.tay.post('/api/password-requests/' + jid + '/fulfill')).json.error, /remembered their password/);
  });
});
