'use strict';
// Staying signed in: a tab that keeps checking in renews the session and the browser's cookie, so nobody is signed out
// while CrewDesk is open; a session left alone still ends after 8 hours.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('an open tab keeps people signed in', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const db = () => new DatabaseSync(path.join(srv.dir, fs.readdirSync(srv.dir).find((f) => f.endsWith('.db'))));
  const age = (ms) => { const d = db(); d.prepare("UPDATE sessions SET last_seen=last_seen-?, expires=expires-? WHERE stage='full'").run(ms, ms); d.close(); };
  // 7 hours after the last check-in (the cookie the browser got at sign-in is nearly used up): still signed in, renewed
  age(7 * 3600e3);
  const r = await W.tay.req('GET', '/api/team-notes');
  assert.strictEqual((await W.tay.get('/api/me')).status, 200);
  const set = r.headers.get('set-cookie') || '';
  assert.match(set, /at_session=[^;]+;/, 'the cookie is sent again'); assert.match(set, /Max-Age=28800/, 'for another 8 hours');
  const d = db(), s = d.prepare("SELECT expires FROM sessions WHERE stage='full' ORDER BY last_seen DESC LIMIT 1").get(); d.close();
  assert.ok(s.expires > Date.now() + 7.9 * 3600e3, 'and the session runs 8 hours from now');
  // left alone for more than 8 hours: signed out
  age(9 * 3600e3);
  assert.strictEqual((await W.lani.get('/api/me')).status, 401);
});
