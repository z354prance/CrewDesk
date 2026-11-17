'use strict';
// Account › Where you're signed in: your own open sign-ins, and signing the others out.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client } = require('./helpers');

test('where you’re signed in: only your own sign-ins, and you can end the others', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
  const b = new Client(srv.url); assert.equal((await b.req('POST', '/api/login', { username: 'lani', password: W.PW, remember: true }, { 'User-Agent': UA })).status, 200);
  const c = await new Client(srv.url).login('lani', W.PW);
  let L = (await W.lani.get('/api/me/sessions')).json.sessions;
  assert.equal(L.length, 3); assert.equal(L[0].current, true, 'the one you’re using comes first'); assert.equal(L.filter((s) => s.current).length, 1);
  const win = L.find((s) => s.device === 'Chrome on Windows'); assert.ok(win, JSON.stringify(L)); assert.equal(win.remember, true);
  assert.ok(!JSON.stringify(L).includes('token') && !JSON.stringify(L).includes('Mozilla'), 'no tokens or raw browser strings');

  await t.test('never anyone else’s', async () => {
    assert.equal((await W.jake.get('/api/me/sessions')).json.sessions.length, 1);
    for (const who of [W.jake, W.tay, W.admin]) assert.equal((await who.del('/api/me/sessions/' + win.id)).status, 404, 'someone else can’t end it');
    assert.equal((await b.get('/api/me')).status, 200);
  });

  await t.test('sign out one, then everywhere else; never the one you’re on this way', async () => {
    assert.equal((await W.lani.del('/api/me/sessions/' + L[0].id)).status, 400);
    const r = await W.lani.del('/api/me/sessions/' + win.id); assert.equal(r.status, 200); assert.equal(r.json.sessions.length, 2);
    assert.equal((await b.get('/api/me')).status, 401, 'that browser is signed out');
    assert.equal((await W.lani.del('/api/me/sessions/' + win.id)).status, 404, 'already ended');
    const o = await W.lani.post('/api/me/sessions/others'); assert.equal(o.json.ended, 1); assert.equal(o.json.sessions.length, 1);
    assert.equal((await c.get('/api/me')).status, 401); assert.equal((await W.lani.get('/api/me')).status, 200, 'still signed in here');
    assert.equal((await W.lani.post('/api/me/sessions/others')).json.ended, 0);
  });
});
