'use strict';
// "Suggest a status" on calendar events: an agent picks one of their own team's statuses (never Offline, never another team's)
// for an event to offer when it starts. Kept unless it's sent; never sent to calendar apps; an invitee picks their own, and the
// owner's choice never reaches them.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, day } = require('./helpers');

test('suggest a status on calendar events', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), D = day(1), cal = (c) => c.get('/api/cal?from=' + day(0) + '&to=' + day(7)).then((r) => r.json);
  await W.tay.put('/api/teams/' + W.teams.A + '/modules', { status: true }); await W.max.put('/api/teams/' + W.teams.B + '/modules', { status: true });
  const typesOf = async (c) => (await c.get('/api/status/me')).json.types;
  const laniTypes = await typesOf(W.lani), oliveTypes = await typesOf(W.olive);
  const away = laniTypes.find((x) => x.base === 'away'), offline = laniTypes.find((x) => x.base === 'offline'), lunch = laniTypes.find((x) => x.base === 'lunch');
  const oliveAway = oliveTypes.find((x) => x.base === 'away');
  const body = { title: 'Coaching', date: D, start_time: '13:00', end_time: '13:30', alerts: [] };
  let evId;

  await t.test('an agent picks one of their own team’s statuses', async () => {
    const r = await W.lani.post('/api/cal/events', { ...body, status: lunch.id }); assert.strictEqual(r.status, 200);
    evId = r.json.event.id; assert.strictEqual(r.json.event.status_id, lunch.id);
    assert.strictEqual((await cal(W.lani)).events.find((e) => e.id === evId).status_id, lunch.id);
    const plain = await W.lani.post('/api/cal/events', { ...body, title: 'No suggestion' }); assert.strictEqual(plain.json.event.status_id, null, 'none unless picked');
  });

  await t.test('never Offline, another team’s status, or for someone without Team status', async () => {
    assert.strictEqual((await W.lani.post('/api/cal/events', { ...body, status: offline.id })).status, 400, 'Offline');
    assert.strictEqual((await W.lani.post('/api/cal/events', { ...body, status: oliveAway.id })).status, 400, 'another team’s');
    assert.strictEqual((await W.lani.patch('/api/cal/events/' + evId, { status: 999999 })).status, 400);
    assert.strictEqual((await W.tay.post('/api/cal/events', { ...body, status: away.id })).status, 400, 'a manager has no Team status of their own');
    assert.strictEqual((await W.tay.post('/api/cal/events', { ...body, status: null })).status, 200, 'none is always fine');
  });

  await t.test('kept when a change doesn’t send it; changed or cleared when it does', async () => {
    await W.lani.patch('/api/cal/events/' + evId, { start_time: '14:00', end_time: '14:30' });
    assert.strictEqual((await cal(W.lani)).events.find((e) => e.id === evId).status_id, lunch.id, 'a drag keeps it');
    await W.lani.patch('/api/cal/events/' + evId, { status: away.id });
    assert.strictEqual((await cal(W.lani)).events.find((e) => e.id === evId).status_id, away.id);
    await W.lani.patch('/api/cal/events/' + evId, { status: null });
    assert.strictEqual((await cal(W.lani)).events.find((e) => e.id === evId).status_id, null);
  });

  await t.test('an invitee picks their own; the owner’s never reaches them', async () => {
    const r = await W.lani.post('/api/cal/events', { ...body, title: 'Queue review', status: away.id, invitees: [W.ids.jake, W.ids.olive] });
    const jakeEv = (await cal(W.jake)).events.find((e) => e.title === 'Queue review'); assert.strictEqual(jakeEv.status_id, null, 'not the owner’s pick');
    assert.strictEqual((await W.jake.patch('/api/cal/invites/' + jakeEv.invite.id, { alerts: [], status: lunch.id })).status, 200, 'same team: Lani’s list is Jake’s list');
    assert.strictEqual((await cal(W.jake)).events.find((e) => e.title === 'Queue review').status_id, lunch.id);
    const oliveEv = (await cal(W.olive)).events.find((e) => e.title === 'Queue review');
    assert.strictEqual((await W.olive.patch('/api/cal/invites/' + oliveEv.invite.id, { alerts: [], status: away.id })).status, 400, 'only their own team’s statuses');
    assert.strictEqual((await W.olive.patch('/api/cal/invites/' + oliveEv.invite.id, { alerts: [], status: oliveAway.id })).status, 200);
    await W.jake.patch('/api/cal/invites/' + jakeEv.invite.id, { alerts: [{ minutes: 5, sound: 'chime' }] });
    assert.strictEqual((await cal(W.jake)).events.find((e) => e.title === 'Queue review').status_id, lunch.id, 'saving alerts alone keeps it');
    assert.strictEqual((await cal(W.lani)).events.find((e) => e.id === r.json.event.id).status_id, away.id, 'the owner’s stays theirs');
  });
});
