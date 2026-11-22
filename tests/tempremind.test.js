'use strict';
// Needs your attention: a temporary password nobody has used that runs out within 3 days, or already has.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');
const DAY = 86400e3;

test('whoever can give someone a new temporary password is reminded before it runs out', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids;
  const setUntil = (id, ms) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { db.exec('PRAGMA busy_timeout=5000'); db.prepare('UPDATE users SET temp_until=? WHERE id=?').run(ms, id); } finally { db.close(); } };
  const list = async (c) => (await c.get('/api/temp-passwords')).json;
  assert.deepEqual(await list(W.olive), { people: [], count: 0 }, 'agents get nothing');
  assert.equal((await W.tay.post('/api/users/' + I.lani + '/temp-password')).status, 200);
  assert.equal((await W.tay.post('/api/users/' + I.jake + '/temp-password')).status, 200);
  assert.equal((await W.admin.post('/api/admin/users/' + I.olive + '/reset-password')).status, 200);
  assert.deepEqual((await list(W.tay)).people, [], 'a week left: nothing yet');
  setUntil(I.lani, Date.now() + 2 * DAY); setUntil(I.jake, Date.now() - 1000); setUntil(I.olive, Date.now() + DAY);

  const tay = await list(W.tay);
  assert.deepEqual(tay.people.map((p) => [p.name, p.expired]), [['Jake P', true], ['Lani K', false]], 'their own agents, the expired one first');
  assert.deepEqual((await list(W.dina)).people.map((p) => p.name), ['Jake P', 'Lani K'], 'the director: the department’s people (Team B is outside it)');
  assert.deepEqual((await list(W.max)).people.map((p) => p.name), ['Olive O'], 'another manager: only their own');
  const adm = await list(W.admin); assert.deepEqual([adm.people, adm.count, adm.expired], [[], 3, 1], 'an admin gets a count for Users & roles, no names here');

  // a new temporary password, or signing in and choosing a password, clears it
  const r = await W.tay.post('/api/users/' + I.jake + '/temp-password'); assert.equal(r.status, 200);
  assert.deepEqual((await list(W.tay)).people.map((p) => p.name), ['Lani K']);
});
