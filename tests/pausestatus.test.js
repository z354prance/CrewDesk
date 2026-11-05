'use strict';
// Team status with Website builds: a status the manager added can pause running builds, like Away, Break, Lunch and Offline.
// A change to the setting applies from each agent's next status change.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed } = require('./helpers');

test('custom statuses that pause builds', async (t) => {
  const srv = await startServer({ TZ: 'America/Chicago' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, base = '/api/teams/' + A + '/status', bb = '/api/teams/' + A + '/builds';
  await W.tay.put('/api/teams/' + A + '/modules', { status: true });
  await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true });
  for (const n of ['Builds', 'Meeting', 'Training']) await W.tay.post(base + '/types', { name: n, color: '#2F5BEA' });
  const types = (await W.tay.get(base + '/settings')).json.types, T = (n) => types.find((x) => x.name === n).id;
  const me = async (c) => (await c.get('/api/status/me')).json;
  const pick = async (c, n) => { const m = await me(c); return c.put('/api/status/me', { typeId: m.types.find((x) => x.name === n).id }); };
  const running = async (id) => (await W.lani.get(bb + '/' + id)).json.running;
  let id;

  await t.test('only the team’s manager sets it, and only on statuses they added', async () => {
    for (const c of [W.lani, W.dina, W.max, W.admin]) assert.strictEqual((await c.patch(base + '/types/' + T('Meeting'), { pauses: true })).status, 403);
    assert.strictEqual((await W.tay.patch(base + '/types/' + T('Available'), { pauses: true })).status, 400, 'built-in statuses stay as they are');
    assert.strictEqual((await W.tay.patch(base + '/types/' + T('Away'), { pauses: false })).status, 400);
    const r = await W.tay.patch(base + '/types/' + T('Builds'), { pauses: true });
    assert.strictEqual(r.status, 400, 'the status for building can’t pause builds'); assert.match(r.json.error, /building/);
    assert.strictEqual((await W.tay.patch(base + '/types/' + T('Meeting'), { pauses: true })).status, 200);
    const s = (await W.tay.get(base + '/settings')).json.types;
    assert.strictEqual(s.find((x) => x.name === 'Meeting').pauses, true); assert.strictEqual(s.find((x) => x.name === 'Training').pauses, false);
    assert.strictEqual(s.find((x) => x.name === 'Lunch').pauses, true); assert.strictEqual(s.find((x) => x.name === 'Available').pauses, false);
    assert.strictEqual((await me(W.lani)).types.find((x) => x.name === 'Meeting').pauses, true, 'agents’ menus say so');
  });

  await t.test('a pausing status can’t become the status for building', async () => {
    const r = await W.tay.put(base + '/options', { buildType: T('Meeting') });
    assert.strictEqual(r.status, 400); assert.match(r.json.error, /pauses builds/);
    assert.strictEqual((await W.tay.put(base + '/options', { buildType: T('Builds') })).status, 200);
  });

  await t.test('going on it pauses running builds; coming back resumes them', async () => {
    id = (await W.lani.post(bb, { site: 'pause-site.com', typeId: (await W.lani.get(bb)).json.types[0].id })).json.id;
    assert.strictEqual((await me(W.lani)).current.name, 'Builds');
    await pick(W.lani, 'Meeting');
    const d = (await W.lani.get(bb + '/' + id)).json; assert.strictEqual(d.running, false); assert.strictEqual(d.timeline.at(-1).reason, 'status:Meeting');
    await pick(W.lani, 'Lunch'); assert.strictEqual(await running(id), false, 'still paused on Lunch');
    await pick(W.lani, 'Training'); assert.strictEqual(await running(id), true, 'a status that doesn’t pause resumes it');
    // a build she paused herself stays paused
    await W.lani.post(bb + '/' + id + '/pause'); await pick(W.lani, 'Meeting'); await pick(W.lani, 'Available');
    assert.strictEqual(await running(id), false);
    await W.lani.post(bb + '/' + id + '/resume'); assert.strictEqual(await running(id), true);
  });

  await t.test('changing the setting applies from the next status change', async () => {
    await pick(W.lani, 'Meeting'); assert.strictEqual(await running(id), false);
    await W.tay.patch(base + '/types/' + T('Meeting'), { pauses: false });
    assert.strictEqual(await running(id), false, 'nothing changes for someone already on it');
    await pick(W.lani, 'Training'); assert.strictEqual(await running(id), true, 'her next change resumes it');
    await pick(W.lani, 'Meeting'); assert.strictEqual(await running(id), true, 'Meeting doesn’t pause anymore');
    await W.tay.patch(base + '/types/' + T('Meeting'), { pauses: true });
    assert.strictEqual(await running(id), true, 'turned back on: still running until she changes');
    await pick(W.lani, 'Training'); await pick(W.lani, 'Meeting'); assert.strictEqual(await running(id), false);
  });

  await t.test('team backups carry it', async () => {
    const st = (await W.tay.get('/api/teams/' + A + '/backup?parts=builds')).json.teamStatus;
    assert.strictEqual(st.types.find((x) => x.name === 'Meeting').pauses, true); assert.strictEqual(st.types.find((x) => x.name === 'Training').pauses, false);
    assert.strictEqual(st.types.find((x) => x.name === 'Lunch').pauses, false, 'built-in ones aren’t stored');
  });

  await t.test('the admin’s log never shows it', async () => {
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json.history).includes('status.'));
  });
});
