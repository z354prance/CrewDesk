'use strict';
// Add person: managers and directors give a first and last name; the username is the two run together in lowercase.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, seed, Client } = require('./helpers');

test('add person', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), { A, B } = W.teams;
  const add = (who, team, body) => who.post('/api/admin/users', Object.assign({ role: 'agent', teamId: team }, body));

  await t.test('first and last name are both required', async () => {
    assert.strictEqual((await add(W.tay, A, { first: 'Jordan' })).status, 400);
    assert.strictEqual((await add(W.tay, A, { last: 'Lee' })).status, 400);
    assert.strictEqual((await add(W.tay, A, { first: '  ', last: 'Lee' })).status, 400);
    // a username or a whole name alone isn't enough any more
    assert.strictEqual((await add(W.tay, A, { name: 'Jordan Lee', username: 'jlee' })).status, 400);
  });

  await t.test('the username is first and last together, lowercase, no spaces', async () => {
    const r = await add(W.tay, A, { first: ' Jordan ', last: 'Lee' });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.username, 'jordanlee');
    assert.strictEqual(r.json.name, 'Jordan Lee');
    const people = (await W.tay.get('/api/teams/' + A)).json.people.map((p) => p.name);
    assert.ok(people.includes('Jordan Lee'), people.join(','));
    // they can sign in with it
    const s = await new Client(srv.url).post('/api/login', { username: 'jordanlee', password: r.json.tempPassword });
    assert.strictEqual(s.status, 200);
  });

  await t.test('spaces, accents and punctuation drop out', async () => {
    const r = await add(W.tay, A, { first: 'Mary Ann', last: "O'Bríen-Smith" });
    assert.strictEqual(r.json.username, 'maryannobriensmith');
    assert.strictEqual(r.json.name, "Mary Ann O'Bríen-Smith");
  });

  await t.test('a taken username gets the next number', async () => {
    assert.strictEqual((await add(W.tay, A, { first: 'Jordan', last: 'Lee' })).json.username, 'jordanlee2');
    assert.strictEqual((await add(W.tay, A, { first: 'JORDAN', last: 'lee' })).json.username, 'jordanlee3');
  });

  await t.test('a name with nothing to make a username from is refused', async () => {
    assert.strictEqual((await add(W.tay, A, { first: '—', last: '!!' })).status, 400);
  });

  await t.test('directors add to their department; nobody adds to a team they don’t run', async () => {
    assert.strictEqual((await add(W.dina, A, { first: 'Devi', last: 'Dept' })).json.username, 'devidept');
    assert.strictEqual((await add(W.tay, B, { first: 'Not', last: 'Mine' })).status, 403);
    assert.strictEqual((await add(W.lani, A, { first: 'Agent', last: 'Tries' })).status, 403);
    assert.strictEqual((await W.tay.post('/api/admin/users', { first: 'Mia', last: 'Mgr', role: 'manager', teamId: A })).status, 403);
  });

  await t.test('admins still choose the username themselves', async () => {
    const r = await W.admin.post('/api/admin/users', { name: 'Ada Two', username: 'Ada.Two', role: 'manager' });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.username, 'Ada.Two');
  });

  await t.test('the dialog asks for first and last name and shows the username', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'app-attendance.js'), 'utf8');
    const i = js.indexOf('ACT.addPerson = '), dlg = js.slice(i, js.indexOf('FORM.addPerson', i));
    assert.ok(/name="first" required/.test(dlg) && /name="last" required/.test(dlg));
    assert.ok(!/name="username"/.test(dlg), 'no username box');
    assert.ok(dlg.includes('id="apUser"'));
  });
});
