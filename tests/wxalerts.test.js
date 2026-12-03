'use strict';
// Severe weather for leads: an agent's browser reports the Warnings at their Weather ZIP (name and end time only). The agent's
// manager, director and a manager's shadow given the Today board see each until someone says Got it. Never other agents,
// other teams' leads or admins. Only Warnings; nothing while Weather is off.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');

test('severe weather warnings for leads', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, H = Date.now() + 3 * 3600e3;
  const seen = async (c) => (await c.get('/api/weather/leads')).json.alerts;

  await t.test('only Warnings, only from agents; the agent’s leads see them', async () => {
    assert.equal((await W.jake.post('/api/weather/warnings', { warnings: [{ event: 'Tornado Warning', ends: H }, { event: 'Wind Advisory', ends: H }, { event: 'Flood Watch' }] })).status, 200);
    await W.tay.post('/api/weather/warnings', { warnings: [{ event: 'Blizzard Warning', ends: H }] });   // a manager's own: not reported
    const a = await seen(W.tay); assert.equal(a.length, 1); assert.equal(a[0].event, 'Tornado Warning'); assert.match(a[0].name, /^Jake/); assert.equal(a[0].board, false);
    assert.equal((await seen(W.dina)).length, 1, 'the director');
    for (const c of [W.max, W.lani, W.olive, W.admin]) assert.equal((await seen(c)).length, 0);
    assert.ok(!JSON.stringify(a).match(/zip|lat|lon/i), 'no place');
  });

  await t.test('the same warning again doesn’t add another; Got it clears it for everyone, with Undo', async () => {
    await W.jake.post('/api/weather/warnings', { warnings: [{ event: 'Tornado Warning', ends: H + 3600e3 }] });
    const a = await seen(W.tay); assert.equal(a.length, 1); assert.equal(a[0].ends, H + 3600e3);
    assert.equal((await W.lani.post('/api/weather/leads/' + a[0].id + '/ack', {})).status, 403);
    assert.equal((await W.max.post('/api/weather/leads/' + a[0].id + '/ack', {})).status, 403);
    assert.equal((await W.tay.post('/api/weather/leads/' + a[0].id + '/ack', {})).status, 200);
    assert.equal((await seen(W.dina))[0].ack.by, 'Tay Rivers', 'the director sees who saw it');
    assert.equal((await W.dina.post('/api/weather/leads/' + a[0].id + '/ack', {})).status, 400, 'already seen');
    assert.equal((await W.tay.post('/api/weather/leads/' + a[0].id + '/ack', { undo: true })).status, 200);
    assert.equal((await seen(W.dina))[0].ack, undefined);
    await W.tay.post('/api/weather/leads/' + a[0].id + '/ack', {});
    await W.jake.post('/api/weather/warnings', { warnings: [{ event: 'Tornado Warning', ends: H + 3600e3 }] });
    assert.ok((await seen(W.tay))[0].ack, 'still going: not a new alert');
  });

  await t.test('a team with the Today board shows it there; a shadow given the Today board sees it', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { status: true });
    await W.jake.post('/api/weather/warnings', { warnings: [{ event: 'Flash Flood Warning', ends: H }] });
    const a = (await seen(W.tay)).find((x) => x.event === 'Flash Flood Warning'); assert.equal(a.board, true);
    assert.equal((await W.tay.get('/api/weather/leads?team=' + A)).json.alerts.length, 2);
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.lani, { on: true, mods: { today: { level: 'read' } } })).status, 200);
    assert.ok((await seen(W.lani)).some((x) => x.event === 'Flash Flood Warning'), 'the shadow');
  });

  await t.test('nothing while Weather is off', async () => {
    assert.equal((await W.admin.patch('/api/admin/settings', { weather: false })).status, 200);
    assert.equal((await seen(W.tay)).length, 0);
    await W.jake.post('/api/weather/warnings', { warnings: [{ event: 'Ice Storm Warning', ends: H }] });
    await W.admin.patch('/api/admin/settings', { weather: true });
    assert.ok(!(await seen(W.tay)).some((x) => x.event === 'Ice Storm Warning'));
  });
});
