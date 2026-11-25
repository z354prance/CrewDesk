'use strict';
// Commitments: what someone told a customer they'd do. An agent keeps their own; their team's own manager sees everyone's,
// adds and changes them (labeled) and hands one to a teammate. Managers and directors keep their own, private, and can hand
// one down. Never phone numbers; done ones go after 7 days; never directors (for agents' lists), shadows or admins.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

test('Commitments', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, A = W.teams.A;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  const soon = () => Date.now() + 3600e3;

  await t.test('off until the team’s manager turns it on (it brings Team status)', async () => {
    assert.equal((await W.lani.post('/api/commitments', { kind: 'call', ticket: '48213', due: soon() })).status, 403);
    assert.equal((await W.lani.get('/api/commitments/mine')).json.on, false);
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { commitments: true })).status, 200);
    const mods = (await W.tay.get('/api/teams/' + A + '/modules')).json.modules;
    assert.ok(mods.find((m) => m.id === 'status').on, 'Team status comes with it');
    assert.deepEqual((await W.lani.get('/api/commitments/teams')).json, { teams: [{ id: A, role: 'agent' }], self: true });
    assert.equal((await W.olive.get('/api/commitments/mine')).json.on, false, 'another team without it');
  });

  let c1;
  await t.test('an agent adds their own; long numbers in the note are blanked', async () => {
    assert.equal((await W.lani.post('/api/commitments', { kind: 'call', due: soon() })).status, 400, 'needs a ticket or a note');
    assert.equal((await W.lani.post('/api/commitments', { kind: 'fax', ticket: '1', due: soon() })).status, 400);
    assert.equal((await W.lani.post('/api/commitments', { ticket: '48 21 3 <b>', due: soon() })).status, 400, 'ticket is a short code');
    assert.equal((await W.lani.post('/api/commitments', { ticket: '1', due: Date.now() + 200 * 86400e3 })).status, 400, 'within 90 days');
    const r = await W.lani.post('/api/commitments', { kind: 'call', ticket: '#48213', note: 'Call them at (555) 123-4567 about the refund', due: soon() });
    assert.equal(r.status, 200, r.text); c1 = r.json.commitment;
    assert.equal(c1.ticket, '48213'); assert.equal(c1.note, 'Call them at ••• about the refund'); assert.equal(c1.late, false);
    assert.ok(!JSON.stringify(sql('SELECT * FROM commitments')).includes('4567'), 'the number is never stored');
    const late = (await W.lani.post('/api/commitments', { kind: 'email', ticket: '48390', due: Date.now() - 60e3 })).json.commitment;
    assert.equal(late.late, true);
    const mine = (await W.lani.get('/api/commitments/mine')).json; assert.equal(mine.open.length, 2); assert.equal(mine.open[0].id, late.id, 'soonest first');
  });

  await t.test('only the agent and their team’s own manager see them', async () => {
    const m = (await W.tay.get('/api/teams/' + A + '/commitments')).json.agents;
    assert.equal(m.find((a) => a.id === I.lani).open.length, 2); assert.equal(m.find((a) => a.id === I.jake).open.length, 0);
    for (const who of ['dina', 'max', 'admin', 'jake', 'olive']) assert.equal((await W[who].get('/api/teams/' + A + '/commitments')).status, 403, who);
    for (const who of ['jake', 'dina', 'max', 'admin']) {
      assert.equal((await W[who].patch('/api/commitments/' + c1.id, { note: 'x' })).status, 403, who + ' changes');
      assert.equal((await W[who].post('/api/commitments/' + c1.id + '/done')).status, 403, who + ' finishes');
      assert.equal((await W[who].del('/api/commitments/' + c1.id)).status, 403, who + ' removes');
    }
    // a manager the team is fully shared with: no
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });
    assert.equal((await W.tay.post('/api/teams/' + A + '/shares', { userId: I.max, level: 'full' })).status, 200);
    assert.equal((await W.max.get('/api/teams/' + A + '/commitments')).status, 403);
    await W.tay.del('/api/teams/' + A + '/shares/' + I.max);
    // a shadow: no
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + I.jake, { on: true, mods: { attendance: { level: 'write' } } })).status, 200);
    assert.equal((await W.jake.get('/api/teams/' + A + '/commitments')).status, 403);
    await W.tay.put('/api/teams/' + A + '/shadow/' + I.jake, { on: false });
  });

  await t.test('the manager adds and changes them for an agent (labeled) and hands one on any time', async () => {
    const add = await W.tay.post('/api/commitments', { userId: I.lani, kind: 'other', ticket: 'T-77', note: 'Check the transfer', due: soon() });
    assert.equal(add.status, 200, add.text); assert.equal(add.json.commitment.addedBy, 'Tay Rivers');
    assert.equal((await W.tay.post('/api/commitments', { userId: I.olive, ticket: '1', due: soon() })).status, 403, 'not another team’s agent');
    assert.equal((await W.lani.post('/api/commitments', { userId: I.jake, ticket: '1', due: soon() })).status, 403, 'an agent can’t add one for a teammate');
    const ch = await W.tay.patch('/api/commitments/' + c1.id, { due: soon() + 3600e3 });
    assert.equal(ch.json.commitment.changedBy, 'Tay Rivers');
    const own = await W.lani.patch('/api/commitments/' + add.json.commitment.id, { note: 'Check the domain transfer' });
    assert.equal(own.json.commitment.changedBy, undefined, 'the agent’s own change isn’t labeled'); assert.equal(own.json.commitment.addedBy, 'Tay Rivers');
    // handed to a teammate: it's theirs now, from Lani
    assert.equal((await W.lani.post('/api/commitments/' + c1.id + '/hand', { userId: I.jake })).status, 403, 'an agent can’t hand theirs on');
    assert.equal((await W.tay.post('/api/commitments/' + c1.id + '/hand', { userId: I.olive })).status, 400, 'only to the team');
    const h = await W.tay.post('/api/commitments/' + c1.id + '/hand', { userId: I.jake }); assert.equal(h.status, 200, h.text);
    const jk = (await W.jake.get('/api/commitments/mine')).json.open.find((c) => c.id === c1.id); assert.equal(jk.from, 'Lani K');
    assert.ok(!(await W.lani.get('/api/commitments/mine')).json.open.some((c) => c.id === c1.id), 'it left Lani’s list');
    assert.equal((await W.lani.patch('/api/commitments/' + c1.id, { note: 'x' })).status, 403);
    assert.equal((await W.tay.post('/api/commitments/' + c1.id + '/unhand')).status, 200, 'Undo');
    assert.equal((await W.lani.get('/api/commitments/mine')).json.open.some((c) => c.id === c1.id), true);
  });

  await t.test('done, Undo, removed, and kept 7 days', async () => {
    const d = await W.lani.post('/api/commitments/' + c1.id + '/done'); assert.ok(d.json.commitment.done);
    assert.equal((await W.lani.patch('/api/commitments/' + c1.id, { note: 'x' })).status, 400, 'done ones don’t change');
    assert.equal((await W.lani.post('/api/commitments/' + c1.id + '/done', { done: false })).json.commitment.done, null, 'Undo');
    await W.lani.post('/api/commitments/' + c1.id + '/done');
    const mine = (await W.lani.get('/api/commitments/mine')).json; assert.ok(mine.done.some((c) => c.id === c1.id));
    sql('UPDATE commitments SET done_at=? WHERE id=?', Date.now() - 8 * 86400e3, c1.id);
    assert.ok(!(await W.lani.get('/api/commitments/mine')).json.done.some((c) => c.id === c1.id), 'gone after 7 days');
    assert.equal(sql('SELECT COUNT(*) n FROM commitments WHERE id=?', c1.id)[0].n, 0);
    const x = (await W.lani.get('/api/commitments/mine')).json.open[0];
    assert.equal((await W.lani.del('/api/commitments/' + x.id)).status, 200);
    assert.ok(!(await W.lani.get('/api/commitments/mine')).json.open.some((c) => c.id === x.id));
    assert.equal((await W.lani.post('/api/commitments/' + x.id + '/restore')).status, 200, 'Undo');
  });

  await t.test('managers and directors keep their own, private; they can hand one down', async () => {
    assert.deepEqual((await W.tay.get('/api/commitments/teams')).json.self, true);
    assert.deepEqual((await W.dina.get('/api/commitments/teams')).json.self, true, 'the director, through a team in their department');
    assert.equal((await W.max.get('/api/commitments/mine')).json.on, false, 'a manager whose teams don’t have it');
    assert.equal((await W.admin.get('/api/commitments/mine')).json.on, false);
    const m = (await W.tay.post('/api/commitments', { kind: 'call', ticket: '50001', note: 'Escalation callback', due: soon() })).json.commitment;
    const d = (await W.dina.post('/api/commitments', { kind: 'email', ticket: '50002', due: soon() })).json.commitment;
    // private: not the director, not the team list, not agents
    for (const who of ['dina', 'lani', 'admin', 'max']) assert.equal((await W[who].patch('/api/commitments/' + m.id, { note: 'x' })).status, 403, who);
    for (const who of ['tay', 'lani', 'admin']) assert.equal((await W[who].post('/api/commitments/' + d.id + '/done')).status, 403, who);
    assert.ok(!JSON.stringify((await W.tay.get('/api/teams/' + A + '/commitments')).json).includes('50001'), 'not in the team list');
    // the manager hands theirs to an agent on their team
    const mine = (await W.tay.get('/api/commitments/mine')).json; assert.deepEqual(mine.handTo.map((p) => p.id).sort(), [I.lani, I.jake].sort());
    assert.equal((await W.tay.post('/api/commitments/' + m.id + '/hand', { userId: I.olive })).status, 400);
    assert.equal((await W.tay.post('/api/commitments/' + m.id + '/hand', { userId: I.lani })).status, 200);
    const got = (await W.lani.get('/api/commitments/mine')).json.open.find((c) => c.id === m.id); assert.equal(got.from, 'Tay Rivers'); assert.equal(got.addedBy, undefined);
    // the director hands theirs to a manager who runs one of their teams
    assert.deepEqual((await W.dina.get('/api/commitments/mine')).json.handTo.map((p) => p.id), [I.tay]);
    assert.equal((await W.dina.post('/api/commitments/' + d.id + '/hand', { userId: I.lani })).status, 400, 'not an agent');
    assert.equal((await W.dina.post('/api/commitments/' + d.id + '/hand', { userId: I.tay })).status, 200);
    assert.equal((await W.tay.get('/api/commitments/mine')).json.open.find((c) => c.id === d.id).from, 'Dina Director');
    assert.equal((await W.dina.post('/api/commitments/' + d.id + '/done')).status, 403, 'it’s the manager’s now');
    assert.equal((await W.dina.post('/api/commitments/' + d.id + '/unhand')).status, 200, 'Undo within 10 minutes');
    assert.ok((await W.dina.get('/api/commitments/mine')).json.open.some((c) => c.id === d.id));
    sql('UPDATE commitments SET handed_at=? WHERE id=?', Date.now() - 11 * 60e3, m.id);
    assert.equal((await W.tay.post('/api/commitments/' + m.id + '/unhand')).status, 400, 'not after 10 minutes');
  });

  await t.test('an alert rings for whoever has it; it rides along when handed on', async () => {
    assert.equal((await W.lani.post('/api/commitments', { ticket: '6001', due: soon(), alert: { minutes: 7, sound: 'chime' } })).status, 400, 'a set list of times');
    assert.equal((await W.lani.post('/api/commitments', { ticket: '6001', due: soon(), alert: { minutes: 10, sound: 'foghorn' } })).status, 400, 'a known sound');
    const c = (await W.lani.post('/api/commitments', { ticket: '6001', due: soon(), alert: { minutes: 15, sound: 'marimba' } })).json.commitment;
    assert.deepEqual(c.alert, { minutes: 15, sound: 'marimba' });
    assert.deepEqual((await W.lani.patch('/api/commitments/' + c.id, { note: 'Check the refund' })).json.commitment.alert, { minutes: 15, sound: 'marimba' }, 'kept when left out');
    assert.equal((await W.lani.patch('/api/commitments/' + c.id, { alert: null })).json.commitment.alert, null, 'turned off');
    assert.deepEqual((await W.lani.patch('/api/commitments/' + c.id, { alert: { minutes: 0, sound: 'none' } })).json.commitment.alert, { minutes: 0, sound: 'none' }, 'at the due time, silent');
    const other = (await W.tay.get('/api/teams/' + A + '/commitments')).json.agents.find((a) => a.id !== I.lani);
    assert.equal((await W.tay.post('/api/commitments/' + c.id + '/hand', { userId: other.id })).status, 200);
    const theirs = sql('SELECT user_id, alert_min, alert_sound FROM commitments WHERE id=?', c.id)[0];
    assert.deepEqual({ ...theirs }, { user_id: other.id, alert_min: 0, alert_sound: 'none' });
    assert.ok(!(await W.lani.get('/api/commitments/mine')).json.open.some((x) => x.id === c.id), 'it no longer rings for the agent who handed it on');
  });

  await t.test('an account link: a full web address, seen with the commitment', async () => {
    assert.equal((await W.lani.post('/api/commitments', { ticket: '7001', due: soon(), account: 'javascript:alert(1)' })).status, 400, 'only http and https');
    assert.equal((await W.lani.post('/api/commitments', { ticket: '7001', due: soon(), account: 'crm/acct/9' })).status, 400, 'a full address');
    const c = (await W.lani.post('/api/commitments', { ticket: '7001', due: soon(), account: 'https://crm.example.com/accounts/90817263' })).json.commitment;
    assert.equal(c.account, 'https://crm.example.com/accounts/90817263', 'digits in a link are kept');
    const seen = (await W.tay.get('/api/teams/' + A + '/commitments')).json.agents.find((a) => a.id === I.lani).open.find((x) => x.id === c.id);
    assert.equal(seen.account, c.account, 'the manager sees it');
    assert.equal((await W.lani.patch('/api/commitments/' + c.id, { account: '' })).json.commitment.account, '', 'cleared');
  });

  await t.test('the audit log has no tickets or notes, and the admin’s log has none of it', async () => {
    const rows = sql("SELECT detail FROM audit WHERE action LIKE 'commitments.%'"); assert.ok(rows.length > 3);
    assert.ok(!rows.some((r) => /48213|refund|Escalation|transfer/.test(r.detail)));
    assert.ok(!(await W.admin.get('/api/admin/audit')).json.history.some((h) => /^commitments\./.test(h.action)));
  });
});

// "When the outage is fixed": a due time that waits on an outage on the department's Outage board. It's due 1 hour after
// the fix; Undo on the fix makes it wait again; only an outage going on now, on a board its owner reads.
test('Commitments that wait on an outage', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, A = W.teams.A, base = '/api/outage/' + W.dept;
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { commitments: true })).status, 200);
  assert.equal((await W.tay.put(base + '/module', { on: true })).status, 200);
  const email = (await W.tay.post(base + '/services', { name: 'Email', icon: 'mail' })).json.service.id;
  let inc;

  await t.test('only while an outage is going on, and only on the owner’s board', async () => {
    assert.deepEqual((await W.lani.get('/api/commitments/mine')).json.outages, []);
    inc = (await W.tay.post('/api/outage/services/' + email + '/set', { state: 'down', what: 'Mail isn’t sending.' })).json.service.incident;
    const id = typeof inc === 'object' ? inc.id : inc; inc = id;
    assert.deepEqual((await W.lani.get('/api/commitments/mine')).json.outages, [{ id: inc, name: 'Email' }]);
    assert.deepEqual((await W.tay.get('/api/teams/' + A + '/commitments')).json.outages, [{ id: inc, name: 'Email' }]);
    assert.equal((await W.lani.post('/api/commitments', { kind: 'email', ticket: '7100', waitOn: 99999 })).status, 400, 'not an outage going on');
  });

  let c;
  await t.test('it waits: no due time, never late, listed last', async () => {
    const early = (await W.lani.post('/api/commitments', { kind: 'call', ticket: '7101', due: Date.now() + 2 * 3600e3 })).json.commitment;
    c = (await W.lani.post('/api/commitments', { kind: 'email', ticket: '7102', waitOn: inc, alert: { minutes: 0, sound: 'chime' } })).json.commitment;
    assert.equal(c.due, null); assert.equal(c.late, false); assert.deepEqual(c.wait, { id: inc, name: 'Email', fixed: null });
    assert.deepEqual((await W.lani.get('/api/commitments/mine')).json.open.map((x) => x.id), [early.id, c.id]);
    const forJake = await W.tay.post('/api/commitments', { userId: I.jake, ticket: '7103', waitOn: inc });
    assert.equal(forJake.status, 200, 'the manager can set it for an agent'); assert.equal(forJake.json.commitment.wait.name, 'Email');
    assert.equal((await W.lani.patch('/api/commitments/' + c.id, { note: 'Resend the invoice' })).json.commitment.wait.id, inc, 'a change keeps it waiting');
  });

  await t.test('fixed: due an hour later; Undo on the fix makes it wait again', async () => {
    const up = await W.tay.post('/api/outage/services/' + email + '/set', { state: 'up', what: 'Mail is flowing.' }); assert.equal(up.status, 200, up.text);
    let x = (await W.lani.get('/api/commitments/mine')).json.open.find((y) => y.id === c.id);
    assert.ok(x.wait.fixed); assert.equal(x.due, x.wait.fixed + 3600e3); assert.equal(x.late, false);
    assert.equal((await W.tay.post('/api/outage/incidents/' + inc + '/reopen')).status, 200);
    x = (await W.lani.get('/api/commitments/mine')).json.open.find((y) => y.id === c.id);
    assert.equal(x.wait.fixed, null); assert.equal(x.due, null);
    // fixed for good (past the 10-minute Undo): the due time settles and it turns late an hour after the fix
    await W.tay.post('/api/outage/services/' + email + '/set', { state: 'up', what: 'Mail is flowing.' });
    const fixedAt = Date.now() - 2 * 3600e3; sql('UPDATE ob_incidents SET resolved_at=? WHERE id=?', fixedAt, inc);
    x = (await W.lani.get('/api/commitments/mine')).json.open.find((y) => y.id === c.id);
    assert.equal(x.due, fixedAt + 3600e3); assert.equal(x.late, true);
    assert.equal(sql('SELECT wait_fixed FROM commitments WHERE id=?', c.id)[0].wait_fixed, fixedAt, 'settled, so it no longer depends on the outage');
    sql('DELETE FROM ob_incidents WHERE id=?', inc);   // the board's history is cleared later on
    x = (await W.lani.get('/api/commitments/mine')).json.open.find((y) => y.id === c.id);
    assert.deepEqual([x.due, x.wait.name], [fixedAt + 3600e3, 'Email']);
  });

  await t.test('picking a time stops the wait', async () => {
    const due = Date.now() + 3600e3, x = (await W.lani.patch('/api/commitments/' + c.id, { due })).json.commitment;
    assert.equal(x.wait, undefined); assert.equal(x.due, due);
  });
});
