'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { startServer, Client, seed } = require('./helpers');
const setupBody = { username: 'admin', name: 'Admin', password: 'correcthorse1' };
async function gatedServer(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-password-gate-')), gate = path.join(dir, 'gate');
  const hooks = ['fixtures/password-delay.cjs', 'clock.js'].map((f) => '--require ' + JSON.stringify(path.join(__dirname, f))).join(' ');
  const srv = await startServer({ NODE_OPTIONS: hooks, CREWDESK_TEST_PASSWORD_GATE: gate });
  t.after(async () => { await srv.stop(); if (path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(dir, { recursive: true, force: true }); });
  return { ...srv, enable() { fs.rmSync(gate + '.started', { force: true }); fs.writeFileSync(gate, 'on'); }, async started() { for (let i = 0; i < 200; i++) { if (fs.existsSync(gate + '.started')) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error('Password operation did not reach the gate'); } };
}
test('simultaneous initial setup creates exactly one admin', async (t) => {
  const s = await gatedServer(t); s.enable();
  const results = await Promise.all(['first', 'second'].map((username) => new Client(s.url).post('/api/setup', { ...setupBody, username })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const db = new DatabaseSync(path.join(s.dir, 'crewdesk.db')); try { assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1); } finally { db.close(); }
});
test('concurrent signups cannot create duplicate accounts or orphan people', async (t) => {
  const s = await gatedServer(t), a = new Client(s.url); await a.post('/api/setup', setupBody); s.enable();
  const body = { first: 'Sam', last: 'Lee', username: 'sam', password: 'correcthorse2' };
  const r = await Promise.all([new Client(s.url).post('/api/signup', body), new Client(s.url).post('/api/signup', body)]);
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 400]);
  const db = new DatabaseSync(path.join(s.dir, 'crewdesk.db')); try { assert.equal(db.prepare('SELECT COUNT(*) n FROM people').get().n, 1); } finally { db.close(); }
});
test('a recovery code can succeed only once when two recoveries overlap', async (t) => {
  const s = await gatedServer(t), a = new Client(s.url); await a.post('/api/setup', setupBody);
  const code = (await a.post('/api/me/recovery', { password: setupBody.password })).json.codes[0]; s.enable();
  const r = await Promise.all(['replacementpw1', 'replacementpw2'].map((password) => new Client(s.url).post('/api/recover', { username: 'admin', code, password })));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
  const winner = r[0].status === 200 ? 'replacementpw1' : 'replacementpw2'; assert.equal((await new Client(s.url).post('/api/login', { username: 'admin', password: winner })).status, 200);
});
test('concurrent password changes cannot overwrite the winning change', async (t) => {
  const s = await gatedServer(t), a = new Client(s.url); await a.post('/api/setup', setupBody); s.enable();
  const r = await Promise.all(['replacementpw1', 'replacementpw2'].map((password) => a.post('/api/me/password', { current: setupBody.password, password })));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 401]);
  const winner = r[0].status === 200 ? 'replacementpw1' : 'replacementpw2'; assert.equal((await new Client(s.url).post('/api/login', { username: 'admin', password: winner })).status, 200);
});
test('signing out during password preparation cancels the change', async (t) => {
  const s = await gatedServer(t), a = new Client(s.url); await a.post('/api/setup', setupBody); s.enable();
  const change = a.post('/api/me/password', { current: setupBody.password, password: 'replacementpw1' }); await s.started();
  assert.equal((await a.post('/api/logout')).status, 200); assert.equal((await change).status, 401);
  assert.equal((await new Client(s.url).post('/api/login', { username: 'admin', password: setupBody.password })).status, 200);
});
test('losing management access during a temporary reset cancels it', async (t) => {
  const s = await gatedServer(t), W = await seed(s.url); s.enable();
  const reset = W.tay.post('/api/users/' + W.ids.lani + '/temp-password'); await s.started();
  assert.equal((await W.admin.patch('/api/teams/' + W.teams.A, { ownerId: W.ids.max })).status, 200);
  assert.equal((await reset).status, 403);
  assert.equal((await new Client(s.url).post('/api/login', { username: 'lani', password: W.PW })).status, 200);
});
test('password work is bounded and other requests remain available', async (t) => {
  const s = await gatedServer(t); s.enable();
  const pending = Array.from({ length: 9 }, (_, i) => new Client(s.url).post('/api/setup', { ...setupBody, username: 'admin' + i }));
  await s.started(); assert.equal((await fetch(s.url + '/healthz')).status, 200);
  const results = await Promise.all(pending), statuses = results.map((r) => r.status);
  assert.equal(statuses.filter((n) => n === 503).length, 1);
  assert.equal(statuses.filter((n) => n === 200).length, 1);
  assert.equal(statuses.filter((n) => n === 409).length, 7);
  assert.equal((await new Client(s.url).post('/api/login', { username: 'admin' + statuses.indexOf(200), password: setupBody.password })).status, 200);
});
