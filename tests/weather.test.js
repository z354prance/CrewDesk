'use strict';
// The Weather card (server/weather.js): the admin switch and the two National Weather Service addresses it adds to the
// Content-Security-Policy, each person's ZIP (checked against the shipped Census list) and that nobody else sees it.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('weather card', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const csp = async () => (await fetch(srv.url + '/')).headers.get('content-security-policy');

  await t.test('on to start: browsers may reach exactly the two NWS addresses', async () => {
    assert.strictEqual((await W.lani.get('/api/me')).json.user.weather, true);
    const c = await csp();
    assert.match(c, /connect-src 'self' https:\/\/api\.weather\.gov;/);
    assert.match(c, /img-src 'self' data: https:\/\/radar\.weather\.gov;/);
    assert.match(c, /script-src 'self';/, 'scripts stay CrewDesk only');
  });

  await t.test('each person sets their own ZIP; it must be a ZIP on the Census list', async () => {
    for (const zip of ['123', 'abcde', '00000']) assert.strictEqual((await W.lani.put('/api/me/prefs', { wx: { zip, unit: 'f' } })).status, 400, zip);
    const r = await W.lani.put('/api/me/prefs', { wx: { zip: '60540', unit: 'c' } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.prefs.wx, { zip: '60540', lat: 41.765, lon: -88.144, unit: 'c' });
    assert.strictEqual((await W.lani.put('/api/me/prefs', { wx: { zip: '99501', unit: 'x' } })).json.prefs.wx.unit, 'f', 'anything but c is °F');
    await W.lani.put('/api/me/prefs', { wx: { zip: '60540', unit: 'f' } });
    assert.deepStrictEqual((await W.lani.get('/api/me')).json.user.prefs.wx.zip, '60540');
    assert.strictEqual((await W.lani.put('/api/me/prefs', { size: 100 })).json.prefs.wx.zip, '60540', 'other settings leave it alone');
  });

  await t.test('nobody else sees a ZIP: not the manager, the director or an admin', async () => {
    for (const [who, p] of [['tay', '/api/teams/' + W.teams.A], ['dina', '/api/teams/' + W.teams.A], ['admin', '/api/admin/users'], ['admin', '/api/admin/audit']]) {
      const r = await W[who].get(p); assert.strictEqual(r.status, 200, who + ' ' + p);
      assert.ok(!r.text.includes('60540'), who + ' ' + p);
    }
  });

  await t.test('an admin turns it off: the policy is CrewDesk only again; ZIPs are kept', async () => {
    assert.strictEqual((await W.tay.patch('/api/admin/settings', { weather: false })).status, 403);
    assert.strictEqual((await W.admin.patch('/api/admin/settings', { weather: false })).json.weather, false);
    const c = await csp();
    assert.ok(!c.includes('weather.gov'));
    assert.match(c, /img-src 'self' data:;/); assert.match(c, /connect-src 'self';/);
    const me = (await W.lani.get('/api/me')).json.user;
    assert.strictEqual(me.weather, false); assert.strictEqual(me.prefs.wx.zip, '60540');
    assert.strictEqual((await W.admin.patch('/api/admin/settings', { weather: true })).json.weather, true);
    assert.match(await csp(), /api\.weather\.gov/);
  });

  await t.test('clearing it', async () => {
    const r = await W.lani.put('/api/me/prefs', { wx: null });
    assert.strictEqual(r.status, 200); assert.ok(!('wx' in r.json.prefs));
  });
});
