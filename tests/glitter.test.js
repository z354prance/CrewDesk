'use strict';
// Glitter bombs: anyone sends anyone one, anonymously and without a note; 3 a day; anyone can turn off receiving them;
// admins neither send nor get them. A waiting bomb is handed over once and deleted. Nothing is audited, and the server
// never keeps who sent one.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('glitter bombs', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };

  await t.test('anyone to anyone, 3 a day; admins out', async () => {
    const g = (await W.jake.get('/api/fun/glitter')).json; assert.equal(g.left, 3); assert.equal(g.off, false);
    assert.ok(g.people.some((p) => p.id === I.olive), 'another team'); assert.ok(g.people.some((p) => p.id === I.dina), 'a director');
    assert.ok(!g.people.some((p) => p.id === I.jake || p.id === I.admin), 'not yourself, never admins');
    assert.equal((await W.jake.post('/api/fun/glitter', { to: I.admin })).status, 400);
    assert.equal((await W.jake.post('/api/fun/glitter', { to: I.jake })).status, 400);
    assert.equal((await W.admin.post('/api/fun/glitter', { to: I.lani })).status, 400);
    for (const to of [I.lani, I.olive, I.lani]) assert.equal((await W.jake.post('/api/fun/glitter', { to })).status, 200);
    const r = await W.jake.post('/api/fun/glitter', { to: I.tay }); assert.equal(r.status, 400); assert.match(r.json.error, /tomorrow/);
    assert.equal((await W.jake.get('/api/fun/glitter')).json.left, 0);
  });

  await t.test('waiting bombs go off once, and nothing says who sent them', async () => {
    assert.deepEqual((await W.lani.post('/api/fun/glitter/open')).json, { n: 2 });
    assert.deepEqual((await W.lani.post('/api/fun/glitter/open')).json, { n: 0 }, 'gone once shown');
    assert.deepEqual((await W.admin.post('/api/fun/glitter/open')).json, { n: 0 });
    assert.deepEqual(Object.keys(sql('SELECT * FROM fun_glitter')[0]).sort(), ['at', 'id', 'to_id'], 'no sender kept');
    assert.equal(sql("SELECT COUNT(*) c FROM audit WHERE action LIKE '%glitter%'")[0].c, 0);
  });

  await t.test('turning them off: nobody can send one, and what was waiting is dropped', async () => {
    await W.lani.post('/api/fun/glitter', { to: I.olive });
    const off = await W.olive.put('/api/fun/glitter/off', { off: true }); assert.equal(off.status, 200); assert.equal(off.json.off, true);
    assert.deepEqual((await W.olive.post('/api/fun/glitter/open')).json, { n: 0 });
    const r = await W.lani.post('/api/fun/glitter', { to: I.olive }); assert.equal(r.status, 400); assert.match(r.json.error, /turned off/);
    assert.ok(!(await W.lani.get('/api/fun/glitter')).json.people.some((p) => p.id === I.olive));
    await W.olive.put('/api/fun/glitter/off', { off: false });
    assert.equal((await W.lani.post('/api/fun/glitter', { to: I.olive })).status, 200);
  });
});
