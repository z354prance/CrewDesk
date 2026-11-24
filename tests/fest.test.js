'use strict';
// Holiday touches (public/fest.js): which holiday shows on a date, for the country of a time zone, from 3 days before to
// 3 days after; New Year's Eve and Day are one holiday; the nearer holiday wins when two windows overlap. Plus the two
// switches: each person's (Account › Look) and the admin's for everyone.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { startServer, seed } = require('./helpers');

const box = { window: { addEventListener() {} } };   // fest.js listens for resizes
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'fest.js'), 'utf8'), box);
const F = box.window.CDFEST;
const on = (date, cc) => { const [y, m, d] = date.split('-').map(Number); const h = F.pick(y, m, d, cc); return h ? h.key : null; };

test('holiday touches: the 3-day windows', () => {
  // US Thanksgiving 2026 is Thu, Nov 26: Nov 23 to Nov 29
  assert.equal(on('2026-11-22', 'US'), null); assert.equal(on('2026-11-23', 'US'), 'thanksgiving');
  assert.equal(on('2026-11-29', 'US'), 'thanksgiving'); assert.equal(on('2026-11-30', 'US'), null);
  assert.equal(on('2027-11-25', 'US'), 'thanksgiving', '4th Thursday in 2027');
  assert.equal(on('2026-10-12', 'CA'), 'thanksgiving', 'Canada: 2nd Monday of October');
  assert.equal(on('2026-11-26', 'CA'), null, 'not the US date in Canada');
  assert.equal(on('2026-10-31', 'US'), 'halloween'); assert.equal(on('2026-11-04', 'US'), null);
});

test('holiday touches: New Year’s Eve and Day are one holiday, and the nearer holiday wins', () => {
  assert.equal(on('2026-12-27', 'US'), 'christmas');
  assert.equal(on('2026-12-28', 'US'), 'newyear', 'a tie (3 days after Christmas, 3 before New Year’s Eve) goes to New Year’s');
  for (const d of ['2026-12-31', '2027-01-01', '2027-01-04']) assert.equal(on(d, 'US'), 'newyear', d);
  assert.equal(on('2027-01-05', 'US'), null);
  assert.equal(on('2026-12-29', null), 'newyear', 'a zone we don’t know still gets New Year’s');
  assert.equal(on('2026-12-25', null), null, 'and nothing else');
});

test('holiday touches: Easter moves, and each country gets its own', () => {
  assert.equal(on('2027-03-28', 'US'), 'easter'); assert.equal(on('2026-04-05', 'GB'), 'easter'); assert.equal(on('2028-04-16', 'US'), 'easter');
  assert.equal(on('2027-03-17', 'IE'), 'stpatricks'); assert.equal(on('2027-03-17', 'PH'), null);
  assert.equal(on('2027-07-04', 'US'), 'july4'); assert.equal(on('2027-07-04', 'CA'), 'canadaday', 'Canada Day, not July 4, in Canada');
  assert.equal(on('2026-10-31', 'PH'), null); assert.equal(on('2026-12-25', 'PH'), 'christmas'); assert.equal(on('2026-12-25', 'IN'), 'christmas');
  assert.equal(on('2027-02-14', 'MX'), 'valentines');
  assert.equal(F.countryOf('America/Chicago'), 'US'); assert.equal(F.countryOf('America/Toronto'), 'CA'); assert.equal(F.countryOf('Asia/Manila'), 'PH');
  assert.equal(F.countryOf('Etc/UTC'), null);
  for (const h of F.HOLIDAYS) assert.ok(F.ART[h.key] && F.ART[h.key].hat && F.ART[h.key].shelf && F.ART[h.key].hero, 'art for ' + h.key);
});

test('holiday touches: each person’s switch, and the admin’s for everyone', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  let me = (await W.lani.get('/api/me')).json.user;
  assert.equal(me.fest, true, 'on for the site to start'); assert.equal(me.prefs.nofest, undefined, 'and on for her');
  assert.equal((await W.lani.put('/api/me/prefs', { fest: false })).json.prefs.nofest, true);
  assert.equal((await W.lani.get('/api/me')).json.user.prefs.nofest, true, 'kept');
  assert.equal((await W.lani.put('/api/me/prefs', { fest: true })).json.prefs.nofest, undefined, 'back on');
  for (const who of ['tay', 'dina', 'lani']) assert.equal((await W[who].patch('/api/admin/settings', { fest: false })).status, 403, who);
  assert.equal((await W.admin.patch('/api/admin/settings', { fest: false })).json.fest, false);
  assert.equal((await W.admin.get('/api/admin/settings')).json.fest, false);
  me = (await W.lani.get('/api/me')).json.user; assert.equal(me.fest, false, 'off for everyone');
  assert.equal((await W.admin.patch('/api/admin/settings', { fest: true })).json.fest, true);
  assert.equal((await W.lani.get('/api/me')).json.user.fest, true);
});
