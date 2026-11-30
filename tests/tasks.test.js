'use strict';
// Team tasks: one-off jobs a team's manager gives someone on the team, with a due date. The person sees their own on the
// Today board and marks them done; the team's director reads them; never a shared manager, a shadow, another agent or an
// admin. Done ones go after 30 days. A task stays with the team when the person moves.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

test('Team tasks', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, A = W.teams.A, base = '/api/teams/' + A + '/tasks';
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  const run = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).run(...a); } finally { db.close(); } };

  await t.test('off until the team’s manager turns it on (it brings Team status)', async () => {
    assert.equal((await W.tay.post(base, { userId: I.lani, title: 'Update the returns how-to', due: day(3) })).status, 403);
    assert.equal((await W.lani.get('/api/tasks/mine')).json.on, false);
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { tasks: true })).status, 200);
    const mods = (await W.tay.get('/api/teams/' + A + '/modules')).json.modules;
    assert.ok(mods.find((m) => m.id === 'tasks').on); assert.ok(mods.find((m) => m.id === 'status').on, 'Team status comes with it');
    assert.deepEqual((await W.lani.get('/api/tasks/teams')).json, { teams: [], self: true });
    assert.deepEqual((await W.tay.get('/api/tasks/teams')).json.teams.map((x) => [x.id, x.role]), [[A, 'manager']]);
    assert.deepEqual((await W.dina.get('/api/tasks/teams')).json.teams.map((x) => [x.id, x.role]), [[A, 'director']]);
    assert.equal((await W.olive.get('/api/tasks/mine')).json.on, false, 'another team without it');
    assert.equal((await W.max.get('/api/tasks/teams')).json.teams.length, 0);
  });

  let k1, k2;
  await t.test('the manager gives a task to someone on the team', async () => {
    assert.equal((await W.tay.post(base, { userId: I.lani, due: day(3) })).status, 400, 'needs a title');
    assert.equal((await W.tay.post(base, { userId: I.lani, title: 'x'.repeat(121), due: day(3) })).status, 400);
    assert.equal((await W.tay.post(base, { userId: I.lani, title: 'Fix it', due: 'soon' })).status, 400, 'a real date');
    assert.equal((await W.tay.post(base, { userId: I.lani, title: 'Fix it', due: day(400) })).status, 400, 'within a year');
    assert.equal((await W.tay.post(base, { userId: I.olive, title: 'Fix it', due: day(3) })).status, 400, 'only someone on the team');
    assert.equal((await W.tay.post(base, { userId: I.tay, title: 'Fix it', due: day(3) })).status, 400, 'not the manager themselves');
    const r = await W.tay.post(base, { userId: I.lani, title: '  Update the   returns how-to ', note: 'The refund steps changed.\nCheck with billing.', due: day(3) });
    assert.equal(r.status, 200, r.text); k1 = r.json.task;
    assert.deepEqual([k1.title, k1.note, k1.due, k1.user.id, k1.from, k1.done], ['Update the returns how-to', 'The refund steps changed.\nCheck with billing.', day(3), I.lani, 'Tay Rivers', null]);
    k2 = (await W.tay.post(base, { userId: I.jake, title: 'Test the new phone menu', due: day(-1) })).json.task;
  });

  await t.test('the person sees only their own, and marks them done (Undo)', async () => {
    const lani = (await W.lani.get('/api/tasks/mine')).json; assert.deepEqual(lani.open.map((k) => k.id), [k1.id]); assert.equal(lani.done.length, 0);
    assert.deepEqual((await W.jake.get('/api/tasks/mine')).json.open.map((k) => k.id), [k2.id]);
    assert.equal((await W.jake.post('/api/tasks/' + k1.id + '/done')).status, 403, 'not someone else’s');
    assert.equal((await W.lani.patch('/api/tasks/' + k1.id, { title: 'Easier' })).status, 403, 'only the manager changes it');
    assert.equal((await W.lani.del('/api/tasks/' + k1.id)).status, 403);
    assert.equal((await W.lani.get(base)).status, 403, 'agents never see the team’s list');
    const d = (await W.lani.post('/api/tasks/' + k1.id + '/done')).json.task; assert.ok(d.done);
    let mine = (await W.lani.get('/api/tasks/mine')).json; assert.equal(mine.open.length, 0); assert.deepEqual(mine.done.map((k) => k.id), [k1.id]);
    await W.lani.post('/api/tasks/' + k1.id + '/done', { done: false });
    mine = (await W.lani.get('/api/tasks/mine')).json; assert.deepEqual(mine.open.map((k) => k.id), [k1.id], 'Undo');
  });

  await t.test('the manager sees, changes and removes (Undo); the director only reads', async () => {
    const mgr = (await W.tay.get(base)).json; assert.equal(mgr.canEdit, true);
    assert.deepEqual(mgr.open.map((k) => k.id), [k2.id, k1.id], 'earliest due first'); assert.deepEqual(mgr.agents.map((a) => a.id).sort(), [I.jake, I.lani].sort());
    const ch = (await W.tay.patch('/api/tasks/' + k1.id, { title: 'Update the refunds how-to', userId: I.jake, due: day(5) })).json.task;
    assert.deepEqual([ch.title, ch.user.id, ch.due], ['Update the refunds how-to', I.jake, day(5)]);
    assert.equal((await W.lani.get('/api/tasks/mine')).json.open.length, 0, 'given to someone else');
    const dir = (await W.dina.get(base)).json; assert.equal(dir.canEdit, false); assert.equal(dir.open.length, 2);
    assert.equal((await W.dina.post(base, { userId: I.lani, title: 'From the director', due: day(3) })).status, 403);
    assert.equal((await W.dina.patch('/api/tasks/' + k1.id, { title: 'x' })).status, 403);
    assert.equal((await W.dina.post('/api/tasks/' + k1.id + '/done')).status, 403);
    assert.equal((await W.dina.del('/api/tasks/' + k1.id)).status, 403);
    assert.equal((await W.tay.del('/api/tasks/' + k2.id)).status, 200);
    assert.equal((await W.jake.get('/api/tasks/mine')).json.open.length, 1);
    assert.equal((await W.tay.post('/api/tasks/' + k2.id + '/restore')).status, 200);
    assert.equal((await W.jake.get('/api/tasks/mine')).json.open.length, 2, 'Undo puts it back');
    assert.equal((await W.tay.post('/api/tasks/' + k2.id + '/done')).status, 200, 'the manager can mark it done too');
    await W.tay.post('/api/tasks/' + k2.id + '/done', { done: false });
  });

  await t.test('never a shared manager, a shadow, another team’s manager or an admin', async () => {
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });   // sharing needs the same department
    assert.equal((await W.tay.post('/api/teams/' + A + '/shares', { userId: I.max, level: 'full' })).status, 200);
    assert.equal((await W.max.get(base)).status, 403); assert.equal((await W.max.post(base, { userId: I.lani, title: 'x', due: day(1) })).status, 403);
    assert.equal((await W.max.post('/api/tasks/' + k1.id + '/done')).status, 403);
    await W.tay.del('/api/teams/' + A + '/shares/' + I.max);
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + I.lani, { on: true, mods: { attendance: { level: 'write' }, today: { level: 'write' } } })).status, 200);
    assert.equal((await W.lani.get(base)).status, 403, 'a shadow sees only their own');
    assert.equal((await W.lani.post(base, { userId: I.jake, title: 'x', due: day(1) })).status, 403);
    await W.tay.put('/api/teams/' + A + '/shadow/' + I.lani, { on: false });
    for (const c of [W.admin, W.olive]) { assert.equal((await c.get(base)).status, 403); assert.equal((await c.post('/api/tasks/' + k1.id + '/done')).status, 403); }
    assert.equal((await W.admin.post(base, { userId: I.lani, title: 'x', due: day(1) })).status, 403);
  });

  await t.test('a task stays with the team when the person moves; turning it off hides it', async () => {
    const k3 = (await W.tay.post(base, { userId: I.lani, title: 'Clean up the macros list', due: day(2) })).json.task;
    assert.equal((await W.admin.post('/api/people/' + I.laniPerson + '/move', { teamId: W.teams.B })).status, 200);
    assert.equal((await W.lani.get('/api/tasks/mine')).json.on, false);
    assert.equal((await W.lani.post('/api/tasks/' + k3.id + '/done')).status, 403, 'no longer on the team');
    const g = (await W.tay.get(base)).json.open.find((k) => k.id === k3.id); assert.equal(g.gone, true, 'the manager sees it’s waiting for someone new');
    assert.equal((await W.tay.patch('/api/tasks/' + k3.id, { userId: I.jake })).status, 200);
    await W.admin.post('/api/people/' + I.laniPerson + '/move', { teamId: A });
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { tasks: false })).status, 200);
    assert.equal((await W.jake.get('/api/tasks/mine')).json.on, false); assert.equal((await W.tay.get(base)).status, 403);
    assert.ok(sql('SELECT COUNT(*) n FROM team_tasks')[0].n >= 3, 'off hides, never deletes');
    await W.tay.put('/api/teams/' + A + '/modules', { tasks: true });
  });

  await t.test('done ones go after 30 days; the log has no text, and the admin’s log none of it', async () => {
    run('UPDATE team_tasks SET done_at=? WHERE id=?', Date.now() - 31 * 86400e3, k2.id);
    await W.tay.get(base);
    assert.equal(sql('SELECT COUNT(*) n FROM team_tasks WHERE id=?', k2.id)[0].n, 0);
    const rows = sql("SELECT detail FROM audit WHERE action LIKE 'tasks.%'"); assert.ok(rows.length >= 4);
    assert.ok(!JSON.stringify(rows).includes('how-to') && !JSON.stringify(rows).includes('macros'));
    assert.ok(!(await W.admin.get('/api/admin/audit')).json.history.some((h) => /^tasks\./.test(h.action)));
  });
});
