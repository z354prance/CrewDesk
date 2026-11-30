'use strict';
// Contact details on a record (extension, city, working hours): kept by the team's own manager, read by the department's
// director, never the person themselves, a teammate, a shared manager, a shadow or an admin; they move with the record.
// Paydays: one company-wide schedule an admin sets (every 14 days from one payday), shown on everyone's Calendar.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

test('contact details', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, A = W.teams.A, rec = '/api/people/' + I.laniPerson;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  const C = { ext: '4417', city: 'Boise', hours: 'Mon–Fri 8am–5pm' };

  await t.test('the team’s manager fills them in; the director reads them', async () => {
    const before = (await W.tay.get(rec)).json; assert.deepEqual(before.contact, { ext: '', city: '', hours: '', canEdit: true });
    assert.equal((await W.tay.put(rec + '/contact', { ext: '<script>', city: 'x', hours: '' })).status, 400);
    assert.equal((await W.tay.put(rec + '/contact', { ...C, city: 'x'.repeat(61) })).status, 400);
    const r = await W.tay.put(rec + '/contact', { ...C, city: '  Boise  ' }); assert.equal(r.status, 200, r.text); assert.deepEqual(r.json.contact, C);
    assert.deepEqual((await W.tay.get(rec)).json.contact, { ...C, canEdit: true });
    assert.deepEqual((await W.dina.get(rec)).json.contact, { ...C, canEdit: false });
    assert.equal((await W.dina.put(rec + '/contact', { ext: '1' })).status, 403, 'the director only reads');
  });

  await t.test('never the person, a teammate, a shared manager, a shadow or an admin', async () => {
    const own = (await W.lani.get(rec)); assert.equal(own.status, 200); assert.equal(own.json.contact, undefined, 'not on their own record');
    assert.ok(!own.text.includes('Boise'));
    assert.equal((await W.lani.put(rec + '/contact', { ext: '1' })).status, 403);
    assert.equal((await W.jake.put(rec + '/contact', { ext: '1' })).status, 403);
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });
    assert.equal((await W.tay.post('/api/teams/' + A + '/shares', { userId: I.max, level: 'full' })).status, 200);
    const sh = await W.max.get(rec); assert.equal(sh.status, 200, 'a full share sees the record'); assert.equal(sh.json.contact, undefined, 'but not the contact details');
    assert.equal((await W.max.put(rec + '/contact', { ext: '1' })).status, 403);
    await W.tay.del('/api/teams/' + A + '/shares/' + I.max);
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + I.jake, { on: true, mods: { attendance: { level: 'write' } } })).status, 200);
    const sd = await W.jake.get(rec); assert.equal(sd.status, 200, 'a shadow with Team overview sees the record'); assert.equal(sd.json.contact, undefined);
    assert.equal((await W.jake.put(rec + '/contact', { ext: '1' })).status, 403);
    await W.tay.put('/api/teams/' + A + '/shadow/' + I.jake, { on: false });
    assert.equal((await W.admin.put(rec + '/contact', { ext: '1' })).status, 403);
    const me = await W.lani.get('/api/me/export'); if (me.status === 200) assert.ok(!me.text.includes('Boise'), 'not in their own export');
  });

  await t.test('on My department, only for the viewer’s own team (manager) or department (director)', async () => {
    const pick = (o, id) => o.orgs.flatMap((x) => x.teams).flatMap((tm) => tm.agents).find((a) => a.id === id);
    assert.deepEqual(pick((await W.tay.get('/api/org')).json, I.lani).contact, C);
    assert.deepEqual(pick((await W.dina.get('/api/org')).json, I.lani).contact, C);
    for (const c of [W.lani, W.jake, W.max, W.olive]) { const o = await c.get('/api/org'); if (o.status === 200) assert.ok(!o.text.includes('Boise'), 'not for agents or other managers'); }
  });

  await t.test('they move with the record; the log has no values', async () => {
    assert.equal((await W.admin.post('/api/people/' + I.laniPerson + '/move', { teamId: W.teams.B })).status, 200);
    assert.equal((await W.tay.get(rec)).status, 403);
    assert.deepEqual((await W.max.get(rec)).json.contact, { ...C, canEdit: true }, 'the new manager has them');
    const rows = sql("SELECT action, detail FROM audit WHERE action LIKE 'contact.%'"); assert.ok(rows.length >= 1);
    assert.ok(!JSON.stringify(rows).includes('Boise') && !JSON.stringify(rows).includes('4417'));
    assert.ok(!(await W.admin.get('/api/admin/audit')).json.history.some((h) => /^contact\./.test(h.action)));
  });
});

test('paydays', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const cal = async (c, from, to) => (await c.get('/api/cal?from=' + from + '&to=' + to)).json.paydays;

  await t.test('none until an admin sets one; only admins set them', async () => {
    assert.deepEqual(await cal(W.lani, day(0), day(60)), []);
    assert.equal((await W.tay.put('/api/admin/payday', { anchor: day(0) })).status, 403);
    assert.equal((await W.dina.get('/api/admin/payday')).status, 403);
    assert.equal((await W.admin.put('/api/admin/payday', { anchor: 'Friday' })).status, 400);
  });

  await t.test('every 14 days from the payday the admin picks, both ways, weekends and holidays as they are', async () => {
    const r = await W.admin.put('/api/admin/payday', { anchor: '2026-01-02' }); assert.equal(r.status, 200, r.text);
    assert.deepEqual(await cal(W.lani, '2026-12-01', '2027-01-31'), ['2026-12-04', '2026-12-18', '2027-01-01', '2027-01-15', '2027-01-29'], 'New Year’s Day stays as it is');
    assert.deepEqual(await cal(W.tay, '2025-12-01', '2025-12-31'), ['2025-12-05', '2025-12-19'], 'before the first one too');
    assert.deepEqual(await cal(W.dina, '2026-12-18', '2026-12-18'), ['2026-12-18'], 'the range includes both ends');
    const g = (await W.admin.get('/api/admin/payday')).json; assert.equal(g.anchor, '2026-01-02'); assert.ok(g.next.length >= 1 && g.next.length <= 4);
  });

  await t.test('cleared, they’re gone', async () => {
    assert.equal((await W.admin.put('/api/admin/payday', { anchor: '' })).status, 200);
    assert.deepEqual(await cal(W.lani, '2026-12-01', '2027-01-31'), []);
  });
});
