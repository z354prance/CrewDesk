'use strict';
// The recycle bin for days of Team notes, Department notes, Leadership notes and 1x1s: a removed day waits 30 days and can be
// put back. Whoever manages the notes sees their bin; a 1x1's bin is only its manager's (never the agent, director or admins).
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

test('recycle bin for days of notes', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, A = W.teams.A, D = W.dept;
  const spaces = [['/api/teams/' + A, W.tay, [W.jake, W.max, W.admin]], ['/api/departments/' + D, W.dina, [W.jake, W.max, W.admin]], ['/api/leadnotes/' + D, W.dina, [W.jake, W.lani, W.max, W.admin]]];

  for (const [base, lead, others] of spaces) await t.test('removed days wait in the bin: ' + base, async () => {
    const put = (date, html) => lead.put(base + '/notes/day', { date, html, force: true });
    const idOf = async (date) => (await lead.get(base + '/notes/days')).json.days.find((x) => x.date === date).id;
    const one = (await put(day(-3), '<p>Queue was busy</p>')).json.note, two = (await put(day(-2), '<p>New macro for refunds</p>')).json.note;
    const rm = await lead.post(base + '/notes/remove', { ids: [one.id, two.id] }); assert.equal(rm.status, 200, rm.text);
    const bin = (await lead.get(base + '/notes/bin')).json; assert.equal(bin.days, 30); assert.equal(bin.items.length, 2);
    const it = bin.items.find((x) => /Queue was busy/.test(x.snippet)); assert.ok(it && it.title && it.by && it.purgeAt > it.deletedAt);
    for (const c of others) { assert.equal((await c.get(base + '/notes/bin')).status, 403); assert.equal((await c.post(base + '/notes/bin/' + it.id + '/restore')).status, 403); assert.equal((await c.del(base + '/notes/bin/' + it.id)).status, 403); assert.equal((await c.del(base + '/notes/bin')).status, 403); }
    assert.equal((await lead.post(base + '/notes/bin/' + it.id + '/restore')).status, 200);
    const back = (await lead.get(base + '/notes/day?date=' + day(-3))).json.note; assert.match(back.html, /Queue was busy/); assert.equal(await idOf(day(-3)), one.id, 'the same day, as it was');
    assert.equal((await lead.post(base + '/notes/bin/' + it.id + '/restore')).status, 403, 'once');
    // a day that has been written again isn't overwritten
    await put(day(-2), '<p>Written again</p>');
    const other = (await lead.get(base + '/notes/bin')).json.items[0];
    assert.equal((await lead.post(base + '/notes/bin/' + other.id + '/restore')).status, 400);
    assert.match((await lead.get(base + '/notes/day?date=' + day(-2))).json.note.html, /Written again/);
    // delete for good, and empty
    await lead.post(base + '/notes/remove', { ids: [await idOf(day(-3))] });
    const left = (await lead.get(base + '/notes/bin')).json.items; assert.equal(left.length, 1);
    assert.equal((await lead.del(base + '/notes/bin/' + left[0].id)).status, 200); assert.equal((await lead.get(base + '/notes/bin')).json.items.length, 0);
    await lead.post(base + '/notes/remove', { ids: [await idOf(day(-2))] });
    assert.equal((await lead.del(base + '/notes/bin')).status, 200); assert.equal((await lead.get(base + '/notes/bin')).json.items.length, 0);
  });

  await t.test('a 1x1 day goes to its manager’s bin with its CARE review, and comes back whole', async () => {
    const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, base = '/api/oneones/' + th, d = day(-1);
    await W.tay.put(base + '/day', { date: d, html: '<p>Talked about hold times</p>', version: 0 });
    await W.tay.put(base + '/care', { date: d, kind: 'call', done: true, letters: { c: { level: 3, comment: 'Kind and clear' }, a: { level: 2 }, r: { level: 2 }, e: { level: 3 } } });
    const e = (await W.tay.get(base)).json.entries[0]; assert.equal(e.care.final, 2.5);
    const del = await W.tay.del(base + '/entries/' + e.id); assert.equal(del.status, 200); assert.ok(del.json.bin);
    assert.equal((await W.jake.get(base)).json.entries.length, 0, 'gone for the agent, review and all');
    const bin = (await W.tay.get(base + '/bin')).json; assert.equal(bin.items.length, 1); assert.match(bin.items[0].snippet, /hold times.*CARE review/);
    for (const c of [W.jake, W.dina, W.lani, W.max, W.admin]) { assert.equal((await c.get(base + '/bin')).status, 403, 'only the 1x1’s manager'); assert.equal((await c.post(base + '/bin/' + del.json.bin + '/restore')).status, 403); assert.equal((await c.del(base + '/bin/' + del.json.bin)).status, 403); assert.equal((await c.del(base + '/bin')).status, 403); }
    assert.equal((await W.tay.post(base + '/bin/' + del.json.bin + '/restore')).status, 200);
    const back = (await W.jake.get(base)).json.entries[0]; assert.match(back.html, /hold times/); assert.equal(back.care.final, 2.5); assert.equal(back.care.letters[0].comment, 'Kind and clear');
    assert.equal((await W.tay.get(base + '/bin')).json.items.length, 0);
    // deleting the 1x1 empties its bin; nothing about a removed day reaches the admin's log
    await W.tay.del(base + '/entries/' + (await W.tay.get(base)).json.entries[0].id);
    assert.equal((await W.tay.del(base)).status, 200);
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'), { readOnly: true }); let n; try { n = db.prepare("SELECT COUNT(*) c FROM notes_removed WHERE scope='oneone'").get().c; } finally { db.close(); }
    assert.equal(n, 0);
    assert.ok(!/hold times|Queue was busy/.test(JSON.stringify((await W.admin.get('/api/admin/audit')).json.history)));
  });
});
