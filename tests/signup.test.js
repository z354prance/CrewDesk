'use strict';
// Self sign-up asks for a full name: first and last.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');

test('sign-up takes a first and last name', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url); await W.admin.patch('/api/admin/settings', { signup: true });
  const c = () => new Client(srv.url), pw = 'longenoughpw1';
  assert.match((await c().post('/api/signup', { first: 'Sam', last: '', username: 'sam', password: pw })).json.error, /last name/);
  assert.match((await c().post('/api/signup', { first: ' ', last: 'Lee', username: 'sam', password: pw })).json.error, /first name/);
  assert.match((await c().post('/api/signup', { name: 'Sammy', username: 'sam', password: pw })).json.error, /first and last/);
  const s = c(); assert.strictEqual((await s.post('/api/signup', { first: 'Sam', last: 'Lee', username: 'sam', password: pw })).status, 200);
  assert.strictEqual((await s.get('/api/me')).json.user.name, 'Sam Lee');
});
