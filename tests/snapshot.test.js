'use strict';
// Website snapshots: the helper ships inside CrewDesk and runs as its own process, started by CrewDesk when an admin
// turns it on. These tests run it the same way, with the Chromium installed here.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const net = require('node:net');
const { startServer, seed } = require('./helpers');

let chromePath = process.env.CHROME_PATH;
if (!chromePath) { try { chromePath = require('playwright').chromium.executablePath(); } catch {} }
const haveChrome = !!chromePath && fs.existsSync(chromePath);
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('the helper only opens public addresses', () => {
  const H = require('../helper/snapshot/server.js');
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.0.10', '100.64.0.1', '::1', 'fd12::1', 'fe80::1']) assert.ok(H.privateIp(ip), ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700::1111']) assert.ok(!H.privateIp(ip), ip);
});

test('website snapshots stay on while a team uses Website builds (Nov 13)', async (t) => {
  const srv = await startServer({ CHROME_PATH: '/nonexistent', SNAPSHOT_PORT: String(await freePort()) }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, snap = () => W.admin.get('/api/admin/snapshot').then((r) => r.json);
  assert.strictEqual((await snap()).on, false, 'off while no team uses Website builds');
  assert.strictEqual((await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true })).status, 200);
  const s1 = await snap(); assert.strictEqual(s1.on, true, 'on by itself'); assert.strictEqual(s1.locked, true);
  assert.match((await W.admin.put('/api/admin/snapshot', { on: false })).json.error, /stay on while a team uses Website builds/);
  assert.strictEqual((await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: false })).status, 200);
  const s2 = await snap(); assert.strictEqual(s2.on, false, 'off again once no team uses it'); assert.strictEqual(s2.locked, undefined);
  await W.admin.put('/api/admin/snapshot', { on: true }); assert.strictEqual((await snap()).on, true, 'the admin can still turn it on by hand');
  assert.strictEqual((await W.admin.put('/api/admin/snapshot', { on: false })).status, 200, 'and off, with no builds');
});

test('website snapshots, run by CrewDesk', { skip: !haveChrome && 'Chromium isn’t installed here' }, async (t) => {
  const site = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>Finished site</title><body style="margin:0"><div style="height:2400px;background:#2F5BEA">Done</div></body>'); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const srv = await startServer({ CHROME_PATH: chromePath, SNAPSHOT_ALLOW_PRIVATE: 'true', SNAPSHOT_PORT: String(await freePort()) }); const W = await seed(srv.url);
  t.after(async () => { await W.admin.put('/api/admin/snapshot', { on: false }).catch(() => {}); srv.stop(); site.close(); });
  const page = 'http://127.0.0.1:' + site.address().port + '/';

  await t.test('off until an admin turns it on; only admins can', async () => {
    assert.deepStrictEqual((await W.admin.get('/api/admin/snapshot')).json, { on: false, installed: true });
    assert.match((await W.admin.post('/api/admin/snapshot/test', { url: page })).json.error, /off/);
    assert.strictEqual((await W.tay.put('/api/admin/snapshot', { on: true })).status, 403);
    await W.admin.put('/api/admin/snapshot', { on: true });
    const h = await (async () => { for (let i = 0; i < 50; i++) { const r = (await W.admin.get('/api/admin/snapshot')).json; if (r.ok) return r; await new Promise((z) => setTimeout(z, 200)); } return null; })();
    assert.ok(h && h.ok, 'the helper started');
    assert.strictEqual((await W.tay.post('/api/admin/snapshot/test', { url: page })).status, 403);
  });

  await t.test('a test picture is a full-page WebP, like CrewDesk’s other pictures', async () => {
    const r = await W.admin.post('/api/admin/snapshot/test', { url: page });
    assert.strictEqual(r.status, 200, r.text);
    assert.match(r.json.image, /^data:image\/webp;base64,UklGR/);
    assert.strictEqual(r.json.title, 'Finished site'); assert.strictEqual(r.json.height, 2400);
  });

  await t.test('bad addresses are explained; turning it off stops it', async () => {
    assert.strictEqual((await W.admin.post('/api/admin/snapshot/test', { url: 'file:///etc/passwd' })).status, 400);
    assert.strictEqual((await W.admin.post('/api/admin/snapshot/test', { url: 'not a url' })).status, 400);
    await W.admin.put('/api/admin/snapshot', { on: false });
    assert.strictEqual((await W.admin.post('/api/admin/snapshot/test', { url: page })).status, 400);
  });
});

test('the built-in virus scanner says when ClamAV isn’t installed', async (t) => {
  const srv = await startServer({ PATH: '/usr/bin:/bin' }); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const r = (await W.admin.put('/api/admin/files/scan', { builtin: true })).json;
  if (r.installed) return;   // a machine with ClamAV: nothing to check here
  assert.strictEqual(r.state, 'missing'); assert.match(r.msg, /Docker image/);
  await W.admin.put('/api/admin/files/scan', { builtin: false });
});
