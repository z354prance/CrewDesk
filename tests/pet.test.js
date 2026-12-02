'use strict';
// The desk pet: one per person and only ever theirs; time passes only while its person has CrewDesk open (short gaps between
// check-ins count, longer ones don't); looking after it; Start over with Undo. Admins never have one.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('the desk pet', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).run(...a); } finally { db.close(); } };
  const raw = (uid) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare('SELECT * FROM fun_pet WHERE user_id=?').get(uid); } finally { db.close(); } };
  const act = (c, a, extra) => c.post('/api/fun/pet/act', { act: a, ...extra });

  await t.test('adopting: a pet from the list and a name; one each; never admins', async () => {
    assert.strictEqual((await W.admin.get('/api/fun/pet')).status, 403);
    assert.strictEqual((await W.admin.post('/api/fun/pet', { kind: 'cat', name: 'Tabby' })).status, 403);
    const none = (await W.lani.get('/api/fun/pet')).json; assert.strictEqual(none.pet, null); assert.ok(none.kinds.includes('raccoon') && none.kinds.includes('sasquatch'));
    assert.strictEqual((await W.lani.post('/api/fun/pet', { kind: 'turtle', name: 'Shelly' })).status, 400, 'not on the list');
    assert.strictEqual((await W.lani.post('/api/fun/pet', { kind: 'raccoon', name: '  ' })).status, 400, 'needs a name');
    assert.strictEqual((await W.lani.post('/api/fun/pet', { kind: 'raccoon', name: 'x'.repeat(25) })).status, 400, 'name too long');
    const r = await W.lani.post('/api/fun/pet', { kind: 'raccoon', name: ' Ember  Jr ' }); assert.strictEqual(r.status, 200);
    assert.deepStrictEqual([r.json.pet.kind, r.json.pet.name, r.json.pet.stage, r.json.pet.roam, r.json.pet.mood], ['raccoon', 'Ember Jr', 'Baby', true, 'happy']);
    assert.strictEqual((await W.lani.post('/api/fun/pet', { kind: 'cat', name: 'Two' })).status, 400, 'one pet each');
  });

  await t.test('only ever your own', async () => {
    assert.strictEqual((await W.jake.get('/api/fun/pet')).json.pet, null, 'a teammate doesn’t see it');
    assert.strictEqual((await W.tay.get('/api/fun/pet')).json.pet, null, 'nor the manager');
    assert.strictEqual((await act(W.jake, 'feed')).status, 400, 'nothing to look after without your own');
  });

  await t.test('time passes only while CrewDesk is open', async () => {
    sql('UPDATE fun_pet SET food=50, fun=50, energy=50, last_tick=? WHERE user_id=?', Date.now() - 60e3, W.ids.lani);
    await W.lani.post('/api/fun/pet/tick', {}); const r1 = raw(W.ids.lani);
    assert.ok(r1.food < 50 && r1.food > 49.8 && r1.fun < r1.food && r1.energy < 50 && r1.energy > r1.food, 'a minute open: a little hungrier, more bored, more tired');
    let p;
    sql('UPDATE fun_pet SET food=50, fun=50, energy=50, last_tick=? WHERE user_id=?', Date.now() - 3 * 3.6e6, W.ids.lani);
    p = (await W.lani.post('/api/fun/pet/tick', {})).json.pet;
    assert.deepStrictEqual([p.food, p.fun, p.energy], [50, 50, 50], 'three hours away: paused');
    sql('UPDATE fun_pet SET active_ms=? WHERE user_id=?', 12 * 3.6e6, W.ids.lani);
    assert.strictEqual((await W.lani.get('/api/fun/pet')).json.pet.stage, 'Young', 'grows with looked-after time');
    sql('UPDATE fun_pet SET active_ms=? WHERE user_id=?', 61 * 3.6e6, W.ids.lani);
    assert.strictEqual((await W.lani.get('/api/fun/pet')).json.pet.stage, 'Grown');
  });

  await t.test('looking after it', async () => {
    sql('UPDATE fun_pet SET food=20, fun=50, energy=50, asleep=0 WHERE user_id=?', W.ids.lani);
    assert.strictEqual((await W.lani.get('/api/fun/pet')).json.pet.mood, 'hungry');
    let p = (await act(W.lani, 'feed')).json.pet; assert.strictEqual(p.food, 50);
    p = (await act(W.lani, 'feed')).json.pet; p = (await act(W.lani, 'feed')).json.pet; assert.strictEqual(p.food, 100, 'never past full');
    assert.strictEqual((await act(W.lani, 'feed')).status, 400, 'full');
    p = (await act(W.lani, 'play')).json.pet; assert.deepStrictEqual([p.fun, p.energy], [75, 45]);
    p = (await act(W.lani, 'pet')).json.pet; assert.strictEqual(p.fun, 83);
    p = (await act(W.lani, 'sleep')).json.pet; assert.deepStrictEqual([p.asleep, p.mood], [true, 'asleep']);
    assert.strictEqual((await act(W.lani, 'play')).status, 400, 'asleep');
    sql('UPDATE fun_pet SET energy=99.9, last_tick=? WHERE user_id=?', Date.now() - 60e3, W.ids.lani);
    p = (await W.lani.post('/api/fun/pet/tick', {})).json.pet; assert.strictEqual(p.asleep, false, 'wakes up rested');
    sql('UPDATE fun_pet SET energy=5 WHERE user_id=?', W.ids.lani);
    assert.strictEqual((await act(W.lani, 'play')).status, 400, 'too sleepy to play');
    p = (await act(W.lani, 'home')).json.pet; assert.strictEqual(p.roam, false);
    p = (await act(W.lani, 'roam')).json.pet; assert.strictEqual(p.roam, true);
    p = (await act(W.lani, 'rename', { name: 'Sparky' })).json.pet; assert.strictEqual(p.name, 'Sparky');
    assert.strictEqual((await act(W.lani, 'dance')).status, 400);
  });

  await t.test('Start over, with Undo; then a new pet', async () => {
    assert.strictEqual((await W.lani.del('/api/fun/pet')).status, 200);
    assert.strictEqual((await W.lani.get('/api/fun/pet')).json.pet, null);
    const back = await W.lani.post('/api/fun/pet/restore', {}); assert.strictEqual(back.status, 200); assert.strictEqual(back.json.pet.name, 'Sparky');
    assert.strictEqual((await W.lani.post('/api/fun/pet/restore', {})).status, 400, 'nothing set aside');
    await W.lani.del('/api/fun/pet');
    const n = await W.lani.post('/api/fun/pet', { kind: 'sasquatch', name: 'Big Steve' }); assert.strictEqual(n.status, 200);
    assert.deepStrictEqual([n.json.pet.kind, n.json.pet.stage, n.json.pet.food], ['sasquatch', 'Baby', 80]);
    assert.strictEqual((await W.lani.post('/api/fun/pet/restore', {})).status, 400, 'the old one is gone once a new one comes');
  });

  await t.test('nothing about the pet in the audit log', async () => {
    const h = (await W.admin.get('/api/admin/audit')).json.history;
    assert.ok(!h.some((x) => /pet/i.test(x.action)));
  });
});
