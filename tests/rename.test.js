'use strict';
// A manager fixes an agent's name (signed up as a nickname or just a first name): the record and the account both change.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('a manager edits an agent’s name', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), P = '/api/people/' + W.ids.laniPerson;
  assert.strictEqual((await W.lani.patch(P, { name: 'Lani Kealoha' })).status, 403, 'not the agent');
  assert.strictEqual((await W.max.patch(P, { name: 'Lani Kealoha' })).status, 403, 'not another team’s manager');
  assert.strictEqual((await W.tay.patch(P, { name: '  ' })).status, 400);
  assert.strictEqual((await W.tay.patch(P, { name: 'Lani Kealoha' })).status, 200);
  assert.strictEqual((await W.tay.get(P)).json.person.name, 'Lani Kealoha');
  assert.strictEqual((await W.lani.get('/api/me')).json.user.name, 'Lani Kealoha', 'their account follows');
  assert.strictEqual((await W.lani.get('/api/me')).json.user.username, 'lani', 'they still sign in the same way');
  assert.strictEqual((await W.dina.patch('/api/people/' + W.ids.jakePerson, { name: 'Jacob P' })).status, 200, 'the director too');
  assert.strictEqual((await W.jake.get('/api/me')).json.user.name, 'Jacob P');
});
