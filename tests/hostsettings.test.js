'use strict';
// Health > Server settings: the time zone, CrewDesk's address, proxies in front, backups kept and company certificates,
// kept in the app instead of the host's environment. Admins only; what the host does set wins and can't be changed here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path'), https = require('node:https');
const { startServer, seed, Client } = require('./helpers');
const TLS = path.join(__dirname, 'fixtures', 'tls'), CA = fs.readFileSync(path.join(TLS, 'ca.pem'), 'utf8');
const P = '/api/admin/server-settings';

test('server settings kept in the app', async (t) => {
  // no TZ from the host, and no certificate file either (a test machine may have one)
  const srv = await startServer({ TZ: '', NODE_EXTRA_CA_CERTS: '', PUBLIC_URL: '', TRUST_PROXY_HOPS: '', BACKUP_KEEP_DAILY: '', BACKUP_KEEP_WEEKLY: '', BACKUP_KEEP_MONTHLY: '' }); t.after(() => srv.stop());
  const W = await seed(srv.url);

  await t.test('only admins read or change them', async () => {
    for (const c of [W.tay, W.dina, W.lani]) {
      assert.strictEqual((await c.get(P)).status, 403);
      assert.strictEqual((await c.patch(P, { hops: 2, tz: 'Asia/Tokyo' })).status, 403);
    }
    assert.strictEqual((await new Client(srv.url).get(P)).status, 401);
    const v = (await W.admin.get(P)).json;
    assert.deepStrictEqual([v.tz.saved, v.tz.host, v.address.value, v.hops.value], ['', false, '', 1]);
    assert.deepStrictEqual([v.keep.keepDaily.value, v.keep.keepWeekly.value, v.keep.keepMonthly.value], [7, 4, 6]);
    assert.deepStrictEqual(v.certs.list, []);
  });

  await t.test('what doesn’t make sense is refused, and nothing is saved', async () => {
    for (const b of [{ tz: 'Mars/Olympus' }, { address: 'crewdesk' }, { address: 'ftp://crew.example.com' }, { address: 'https://someone:pw@crew.example.com' }, { hops: 0 }, { hops: 9 }, { hops: 1.5 },
      { keepDaily: 0 }, { keepWeekly: 99 }, { keepMonthly: 'lots' }, { certs: 'not a certificate' }, { certs: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----' }])
      assert.strictEqual((await W.admin.patch(P, b)).status, 400, JSON.stringify(b));
    const v = (await W.admin.get(P)).json;
    assert.deepStrictEqual([v.tz.saved, v.address.value, v.hops.value, v.keep.keepDaily.value, v.certs.list.length], ['', '', 1, 7, 0]);
  });

  await t.test('backups kept', async () => {
    const r = await W.admin.patch(P, { keepDaily: 10, keepWeekly: 3, keepMonthly: 2 });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual((await W.admin.get('/api/admin/storage')).json.keep, { daily: 10, weekly: 3, monthly: 2 });
  });

  await t.test('CrewDesk’s address is what single sign-on returns to', async () => {
    assert.ok((await W.admin.get('/api/admin/sso')).json.callback.startsWith(srv.url + '/'));
    assert.strictEqual((await W.admin.patch(P, { address: 'https://crew.example.com/' })).json.address.value, 'https://crew.example.com');
    assert.strictEqual((await W.admin.get('/api/admin/sso')).json.callback, 'https://crew.example.com/auth/callback');
    assert.strictEqual((await W.admin.patch(P, { address: '' })).json.address.value, '');
    assert.ok((await W.admin.get('/api/admin/sso')).json.callback.startsWith(srv.url + '/'), 'blank goes back to the address people came in on');
  });

  await t.test('proxies in front decides whose address CrewDesk takes', async () => {
    const seen = async () => (await W.admin.req('GET', '/api/admin/health', undefined, { 'X-Forwarded-For': '203.0.113.5, 198.51.100.7, 192.0.2.9' })).json.seen;
    assert.strictEqual((await seen()).address, '192.0.2.9');
    assert.strictEqual((await W.admin.patch(P, { hops: 2 })).json.hops.value, 2);
    const s = await seen(); assert.strictEqual(s.address, '198.51.100.7'); assert.strictEqual(s.hops, 2);
    await W.admin.patch(P, { hops: 1 }); assert.strictEqual((await seen()).address, '192.0.2.9');
  });

  await t.test('the time zone moves “today” right away', async () => {
    const todayOn = async () => /crewdesk-(\d{4}-\d{2}-\d{2})\.tar/.exec((await W.admin.req('GET', '/api/admin/backup')).headers.get('content-disposition'))[1];
    const dayIn = (tz) => new Date().toLocaleDateString('en-CA', { timeZone: tz });
    // at the tests' 10am in Chicago, Kiritimati (14 hours ahead of UTC) and Pago Pago (11 behind) are on different days
    const r = await W.admin.patch(P, { tz: 'Pacific/Kiritimati' });
    assert.deepStrictEqual([r.json.tz.value, r.json.tz.saved], ['Pacific/Kiritimati', 'Pacific/Kiritimati']);
    assert.strictEqual(await todayOn(), dayIn('Pacific/Kiritimati'));
    assert.notStrictEqual(dayIn('Pacific/Kiritimati'), dayIn('Pacific/Pago_Pago'), 'the two zones are on different days at the tests’ 10am');
    await W.admin.patch(P, { tz: 'Pacific/Pago_Pago' });
    assert.strictEqual(await todayOn(), dayIn('Pacific/Pago_Pago'));
    assert.strictEqual((await W.admin.patch(P, { tz: '' })).json.tz.saved, '');
  });

  await t.test('a company certificate is trusted for outgoing connections once it’s saved', async () => {
    const issuer = { v: '' };
    const kc = https.createServer({ key: fs.readFileSync(path.join(TLS, 'server.key')), cert: fs.readFileSync(path.join(TLS, 'server.pem')) }, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ issuer: issuer.v, authorization_endpoint: issuer.v + '/auth', token_endpoint: issuer.v + '/token', jwks_uri: issuer.v + '/keys' }));
    });
    await new Promise((ok) => kc.listen(0, '127.0.0.1', ok)); t.after(() => { kc.closeAllConnections(); kc.close(); });
    issuer.v = 'https://localhost:' + kc.address().port;
    const tryIt = () => W.admin.post('/api/admin/sso/test', { issuer: issuer.v });
    assert.strictEqual((await tryIt()).status, 400, 'an unknown certificate authority is refused');
    const r = await W.admin.patch(P, { certs: 'some text around it\n' + CA + '\n' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.certs.list.map((c) => [c.name, c.authority]), [['CrewDesk test CA', true]]);
    const ok = await tryIt(); assert.strictEqual(ok.status, 200, ok.text); assert.strictEqual(ok.json.issuer, issuer.v);
    assert.strictEqual((await W.admin.patch(P, { certs: '' })).json.certs.list.length, 0);
  });

  await t.test('the activity log says which settings changed, never their values', async () => {
    const rows = (await W.admin.get('/api/admin/audit')).json.history.filter((h) => h.action === 'settings.server');
    assert.ok(rows.length >= 5);
    assert.ok(!/BEGIN CERTIFICATE|crew\.example\.com|Kiritimati/.test(JSON.stringify(rows)));
  });
});

test('what the host sets wins and is locked', async (t) => {
  const srv = await startServer({ PUBLIC_URL: 'https://desk.example.com', TRUST_PROXY_HOPS: '2', BACKUP_KEEP_DAILY: '9' }); t.after(() => srv.stop());   // TZ is America/Chicago, as in every other test
  const W = await seed(srv.url);
  const v = (await W.admin.get(P)).json;
  assert.deepStrictEqual([v.tz.value, v.tz.host, v.address.value, v.address.host, v.hops.value, v.hops.host], ['America/Chicago', true, 'https://desk.example.com', true, 2, true]);
  assert.deepStrictEqual([v.keep.keepDaily, v.keep.keepWeekly.host], [{ value: 9, host: true }, false]);
  for (const b of [{ tz: 'Asia/Tokyo' }, { address: 'https://other.example.com' }, { hops: 1 }, { keepDaily: 3 }]) assert.strictEqual((await W.admin.patch(P, b)).status, 400, JSON.stringify(b));
  assert.strictEqual((await W.admin.patch(P, { keepWeekly: 8 })).json.keep.keepWeekly.value, 8, 'the ones the host left alone can still be changed');
  assert.deepStrictEqual((await W.admin.get('/api/admin/storage')).json.keep, { daily: 9, weekly: 8, monthly: 6 });
  assert.strictEqual((await W.admin.get('/api/admin/sso')).json.callback, 'https://desk.example.com/auth/callback');
});

test('a saved time zone is used again after a restart', async (t) => {
  const a = await startServer({ TZ: '' });
  const W = await seed(a.url);
  await W.admin.patch(P, { tz: 'Asia/Tokyo', hops: 3 });
  const keepDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'crewdesk-test-keep-'));
  await W.admin.get('/api/me'); fs.cpSync(a.dir, keepDir, { recursive: true }); await a.stop();
  const b = await startServer({ TZ: '', DATA_DIR: keepDir }); t.after(async () => { await b.stop(); fs.rmSync(keepDir, { recursive: true, force: true }); });
  const admin = new Client(b.url); admin.cookie = W.admin.cookie;
  const v = (await admin.get(P)).json;
  assert.deepStrictEqual([v.tz.value, v.tz.saved, v.hops.value], ['Asia/Tokyo', 'Asia/Tokyo', 3]);
});

test('everyone from the same address: per-address limits go up, per-account ones stay', async (t) => {
  // every test client comes from 127.0.0.1, so this server stands for a host that hides people's own addresses
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), anon = new Client(srv.url);
  const recover = (username) => anon.post('/api/recover', { username, code: 'AAAA-BBBB-CCCC', password: 'Never-used-1234' });
  const dav = (username) => fetch(srv.url + '/dav/', { method: 'PROPFIND', headers: { Authorization: 'Basic ' + Buffer.from(username + ':wrong-app-password').toString('base64'), Depth: '0' } });

  assert.strictEqual((await W.admin.get(P)).json.sharedAddr, false, 'off to start');
  for (const c of [W.tay, W.dina]) assert.strictEqual((await c.patch(P, { sharedAddr: true })).status, 403);

  // off: ten wrong recovery codes from one address block everyone's, a real admin's included
  for (let i = 0; i < 10; i++) assert.strictEqual((await recover('nobody' + i)).status, 401);
  assert.strictEqual((await recover('admin')).status, 429);
  // and thirty wrong calendar app passwords make the next one wait too
  for (let i = 0; i < 30; i++) assert.strictEqual((await dav('nobody' + i)).status, 401);
  assert.strictEqual((await dav('someone-else')).status, 429);

  const on = await W.admin.patch(P, { sharedAddr: true });
  assert.strictEqual(on.status, 200); assert.strictEqual(on.json.sharedAddr, true);
  // on: the same address isn't blocked any more ...
  assert.strictEqual((await recover('admin')).status, 401);
  assert.strictEqual((await dav('someone-else')).status, 401);
  // ... but one account still is, after 5 wrong codes for it
  for (let i = 0; i < 4; i++) assert.strictEqual((await recover('admin')).status, 401);
  assert.strictEqual((await recover('admin')).status, 429, 'per account, as before');
  assert.strictEqual((await recover('nobody-new')).status, 401, 'while others can still try');
  // ... and the address still has a ceiling, ten times the usual
  for (let i = 0; i < 89; i++) await recover('spray' + i);
  assert.strictEqual((await recover('one-more')).status, 429);

  assert.strictEqual((await W.admin.patch(P, { sharedAddr: false })).json.sharedAddr, false);
  assert.strictEqual((await recover('another')).status, 429, 'off again: back to ten');
  const rows = (await W.admin.get('/api/admin/audit')).json.history.filter((h) => h.action === 'settings.server');
  assert.ok(rows.some((h) => JSON.stringify(h).includes('sharedAddr')));
});

test('everyone from the same address: wrong passwords from one address', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), signIn = (username, password) => new Client(srv.url).post('/api/login', { username, password });
  await W.admin.patch(P, { sharedAddr: true });
  for (let i = 0; i < 100; i++) assert.strictEqual((await signIn('nobody' + i, 'wrong-password-' + i)).status, 401);
  const r = await signIn('tay', 'wrong-password'); assert.strictEqual(r.status, 401, 'the 101st wrong one still just says wrong, instead of blocking the network');
  await W.admin.patch(P, { sharedAddr: false });
  assert.strictEqual((await signIn('tay', 'wrong-password')).status, 429, 'off: over 100 from one address blocks it');
});
