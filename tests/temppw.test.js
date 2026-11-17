'use strict';
// Temporary passwords: managers for their agents, directors for their department's agents and managers, admins for
// everyone, and the server-side recovery for admins.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { startServer, seed, Client, ROOT } = require('./helpers');

test('temporary passwords', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, tmp = (c, id) => c.post('/api/users/' + id + '/temp-password');
  const signsIn = async (username, pw) => (await new Client(srv.url).post('/api/login', { username, password: pw })).status === 200;

  await t.test('a manager: the agents on their own team', async () => {
    const r = await tmp(W.tay, I.lani); assert.strictEqual(r.status, 200, r.text);
    assert.ok(await signsIn('lani', r.json.tempPassword)); assert.ok(!(await signsIn('lani', W.PW)), 'the old one stops working');
    assert.strictEqual((await W.lani.get('/api/me')).status, 401, 'signed out everywhere');
    for (const id of [I.olive, I.max, I.dina, I.tay]) assert.strictEqual((await tmp(W.tay, id)).status, 403, String(id));
    assert.strictEqual((await W.tay.get('/api/people/' + I.laniPerson)).json.person.canResetPassword, true);
  });

  await t.test('agents, admins through this route, and shares can’t', async () => {
    assert.strictEqual((await tmp(W.olive, I.max)).status, 403);
    assert.strictEqual((await tmp(W.admin, I.lani)).status, 403, 'admins use Users & roles');
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });
    const share = await W.max.post('/api/teams/' + W.teams.B + '/shares', { userId: I.tay, level: 'full' }); assert.strictEqual(share.status, 200, share.text);
    assert.strictEqual((await tmp(W.tay, I.olive)).status, 403, 'a share doesn’t let you reset passwords');
  });

  await t.test('a director: agents and managers of their department’s teams, never directors or admins', async () => {
    assert.strictEqual((await W.dina.get('/api/teams/' + W.teams.A)).json.team.canResetOwner, true);
    assert.strictEqual((await tmp(W.dina, I.jake)).status, 200);
    assert.strictEqual((await tmp(W.dina, I.olive)).status, 200, 'team B is in the department now');
    assert.strictEqual((await tmp(W.dina, I.tay)).status, 200);
    const admin = (await W.admin.get('/api/me')).json.user.id;
    assert.strictEqual((await tmp(W.dina, admin)).status, 403);
    assert.strictEqual((await tmp(W.dina, I.dina)).status, 403, 'not your own');
  });

  await t.test('admins are recovered on the server', async () => {
    const run = (...a) => execFileSync(process.execPath, ['--require', path.join(__dirname, 'clock.js'), path.join(ROOT, 'server', 'recover-admin.js'), ...a], { env: { ...process.env, DATA_DIR: srv.dir }, encoding: 'utf8' });
    assert.match(run(), /admin\s+\(Ada Admin\)/);
    assert.throws(() => run('lani'), (e) => /isn’t an admin/.test(e.stdout));
    const outp = run('admin', '--two-step'), pw = (outp.match(/^ {4}(\S+)$/m) || [])[1];
    assert.ok(pw, outp); assert.ok(await signsIn('admin', pw));
    assert.strictEqual((await W.admin.get('/api/me')).status, 401, 'signed out');
    const c = await new Client(srv.url).login('admin', pw); assert.strictEqual((await c.get('/api/me')).json.user.mustChange, true);
    await c.post('/api/me/password', { current: pw, password: 'correcthorse2' });
    const log = (await c.get('/api/admin/audit')).json.history; assert.ok(JSON.stringify(log).includes('password_reset'));
  });

  await t.test('admins recover themselves in the app with printed recovery codes', async () => {
    const a = await new Client(srv.url).login('admin', 'correcthorse2');
    assert.strictEqual((await a.get('/api/me/recovery')).json.left, 0);
    assert.strictEqual((await a.get('/api/me')).json.user.admin.recoveryLeft, 0);
    assert.match((await a.post('/api/me/recovery', { password: 'nope' })).json.error, /incorrect/);
    assert.strictEqual((await W.dina.post('/api/me/recovery', { password: W.PW })).status, 403, 'admins only');
    const codes = (await a.post('/api/me/recovery', { password: 'correcthorse2' })).json.codes; assert.strictEqual(codes.length, 10);
    assert.match(codes[0], /^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    const rec = (b) => new Client(srv.url).post('/api/recover', b);
    assert.strictEqual((await rec({ username: 'admin', code: 'AAAA-BBBB-CCCC', password: 'newpassword1' })).status, 401);
    assert.strictEqual((await rec({ username: 'dina', code: codes[0], password: 'newpassword1' })).status, 401, 'not for other roles');
    const ok = await rec({ username: 'admin', code: codes[0].toLowerCase().replace(/-/g, ' '), password: 'newpassword1', twoStep: true }); assert.strictEqual(ok.status, 200, ok.text);
    assert.strictEqual(ok.json.left, 9);
    assert.strictEqual((await a.get('/api/me')).status, 401, 'signed out everywhere');
    assert.ok(await signsIn('admin', 'newpassword1'));
    assert.strictEqual((await rec({ username: 'admin', code: codes[0], password: 'newpassword2' })).status, 401, 'each code works once');
    const b = await new Client(srv.url).login('admin', 'newpassword1'); assert.strictEqual((await b.get('/api/me')).json.user.mustChange, false);
    assert.strictEqual((await b.post('/api/me/recovery', { password: 'newpassword1' })).json.codes.length, 10);
    assert.strictEqual((await rec({ username: 'admin', code: codes[1], password: 'newpassword2' })).status, 401, 'new codes replace the old ones');
    for (let i = 0; i < 6; i++) await rec({ username: 'admin', code: 'ZZZZ-ZZZZ-ZZZZ', password: 'newpassword2' });
    assert.strictEqual((await rec({ username: 'admin', code: 'ZZZZ-ZZZZ-ZZZZ', password: 'newpassword2' })).status, 429, 'tries are limited');
  });
});
