'use strict';
// Notes, Nov 22:
//  - Earlier versions of Team, Department and Leadership notes, 1x1 days and Shared notes: each read by exactly the people
//    who read that note, restored through the note's normal save, and never in the activity log
//  - to-do lists in notes, ticked on the page by the note's writers
//  - a 1x1's rhythm (every week, two weeks or month): the manager's alone; agents see nothing new
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const today = day(0);

test('notes: earlier versions, to-dos, 1x1 rhythm', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, D = W.dept;
  const rows = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  const auditText = () => JSON.stringify(rows('SELECT * FROM audit'));

  await t.test('team notes: one version per sitting, read by the team, restored with Undo', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/note-takers', { userIds: [W.ids.lani] })).status, 200);
    const base = '/api/teams/' + A + '/notes', put = async (c, html) => { const cur = (await c.get(base + '/day?date=' + today)).json.note; return c.put(base + '/day', { date: today, html, version: cur ? cur.version : 0 }); };
    assert.equal((await put(W.tay, '<p>Alpha plan</p>')).status, 200);
    assert.equal((await put(W.tay, '<p>Alpha plan, typed more</p>')).status, 200);
    let h = (await W.jake.get(base + '/history?date=' + today)).json;
    assert.deepEqual(h.versions, [], 'the same person within 15 minutes is one sitting');
    assert.equal(h.canRestore, false, 'an agent who isn’t a note taker reads but can’t restore');
    assert.equal((await put(W.lani, '<p>Beta plan</p>')).status, 200);
    h = (await W.tay.get(base + '/history?date=' + today)).json;
    assert.equal(h.versions.length, 1); assert.equal(h.versions[0].html, '<p>Alpha plan, typed more</p>'); assert.equal(h.versions[0].by, rows('SELECT name FROM users WHERE id=?', W.ids.tay)[0].name, 'who wrote that version'); assert.equal(h.canRestore, true);
    assert.equal((await W.tay.get(base)).json.notes.find((n) => n.date === today).history, 1, 'the page knows there’s a history');
    for (const who of ['olive', 'max', 'admin']) assert.equal((await W[who].get(base + '/history?date=' + today)).status, 403, who + ' doesn’t read Team A’s notes');
    // restore: through the normal save, keeping what it replaces even in the same sitting
    const cur = (await W.lani.get(base + '/day?date=' + today)).json.note;
    assert.equal((await W.lani.put(base + '/day', { date: today, html: h.versions[0].html, version: cur.version, restore: true })).status, 200);
    h = (await W.tay.get(base + '/history?date=' + today)).json;
    assert.deepEqual(h.versions.map((v) => v.html), ['<p>Beta plan</p>', '<p>Alpha plan, typed more</p>']);
    assert.ok(!auditText().includes('Alpha plan') && !auditText().includes('Beta plan'), 'contents never in the activity log');
  });

  await t.test('1x1 days: the 1x1’s readers only; the director and agent read, only the manager restores', async () => {
    const th = (await W.tay.post('/api/oneones', { agentId: W.ids.jake })).json.id, b = '/api/oneones/' + th;
    assert.equal((await W.tay.put(b + '/day', { date: today, html: '<p>Private first draft</p>' })).status, 200);
    const v = (await W.tay.get(b + '/day?date=' + today)).json.note.version;
    assert.equal((await W.tay.put(b + '/day', { date: today, html: '<p>Private second</p>', version: v, restore: true })).status, 200);
    const mgr = (await W.tay.get(b + '/history?date=' + today)).json;
    assert.deepEqual(mgr.versions.map((x) => x.html), ['<p>Private first draft</p>']); assert.equal(mgr.canRestore, true);
    const ag = (await W.jake.get(b + '/history?date=' + today)).json; assert.equal(ag.versions.length, 1); assert.equal(ag.canRestore, false);
    const dir = (await W.dina.get(b + '/history?date=' + today)).json; assert.equal(dir.versions.length, 1); assert.equal(dir.canRestore, false);
    for (const who of ['lani', 'max', 'olive', 'admin']) assert.ok([403, 404].includes((await W[who].get(b + '/history?date=' + today)).status), who + ' never reads a 1x1 history');
    assert.ok(!auditText().includes('Private first'), 'never in the activity log');
  });

  await t.test('department and Leadership notes follow their own readers', async () => {
    for (const [base, agentsRead] of [['/api/departments/' + D, true], ['/api/leadnotes/' + D, false]]) {
      assert.equal((await W.dina.put(base + '/notes/day', { date: today, html: '<p>Meeting one</p>', force: true })).status, 200);
      const v = (await W.dina.get(base + '/notes/day?date=' + today)).json.note.version;
      assert.equal((await W.tay.put(base + '/notes/day', { date: today, html: '<p>Meeting two</p>', version: v })).status, 200);
      assert.deepEqual((await W.tay.get(base + '/notes/history?date=' + today)).json.versions.map((x) => x.html), ['<p>Meeting one</p>'], base);
      assert.equal((await W.jake.get(base + '/notes/history?date=' + today)).status, agentsRead ? 200 : 403, base + ': agents');
      assert.equal((await W.admin.get(base + '/notes/history?date=' + today)).status, 403, base + ': admins');
    }
  });

  await t.test('shared notes keep versions for the team’s readers', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { sharednotes: true });
    const base = '/api/teams/' + A + '/shared-notes', id = (await W.tay.post(base, { title: 'How to', body: 'Step one' })).json.id;
    assert.equal((await W.tay.patch(base + '/' + id, { title: 'How to', body: 'Step one and two', restore: true })).status, 200);
    const h = (await W.jake.get(base + '/' + id + '/history')).json;
    assert.deepEqual(h.versions.map((x) => [x.title, x.html]), [['How to', 'Step one']]); assert.equal(h.canRestore, false);
    assert.equal((await W.olive.get(base + '/' + id + '/history')).status, 403);
    assert.equal((await W.admin.get(base + '/' + id + '/history')).status, 403);
    assert.equal((await W.tay.get('/api/teams/' + W.teams.B + '/shared-notes/' + id + '/history')).status, 403, 'not through another team');
  });

  await t.test('to-do lists: kept by the cleaner, ticked on the page by writers only', async () => {
    const base = '/api/teams/' + A + '/notes', date = day(-1);
    const r = await W.tay.put(base + '/day', { date, html: '<ul class="todo bogus"><li>Call the vendor</li><li class="done x">Order chairs</li></ul><ul><li>Plain</li></ul><ul class="todo"><li>Fix the printer</li></ul>' });
    assert.equal(r.status, 200);
    const html = () => rows('SELECT html FROM team_notes WHERE team_id=? AND date=?', A, date)[0].html;
    assert.equal(html(), '<ul class="todo"><li>Call the vendor</li><li class="done">Order chairs</li></ul><ul><li>Plain</li></ul><ul class="todo"><li>Fix the printer</li></ul>');
    assert.equal((await W.jake.post(base + '/todo', { date, i: 0, done: true })).status, 403, 'a reader can’t tick');
    assert.equal((await W.lani.post(base + '/todo', { date, i: 2, done: true })).status, 200, 'a note taker can');
    assert.match(html(), /<ul class="todo"><li class="done">Fix the printer<\/li><\/ul>$/, 'the plain list isn’t counted');
    assert.equal((await W.tay.post(base + '/todo', { date, i: 1, done: false })).status, 200);
    assert.match(html(), /<li>Order chairs<\/li>/);
    assert.equal((await W.tay.post(base + '/todo', { date, i: 9, done: true })).status, 400);
    assert.equal((await W.olive.post(base + '/todo', { date, i: 0, done: true })).status, 403);
  });

  await t.test('1x1 rhythm: the manager sets it; the agent sees nothing new', async () => {
    const th = (await W.max.post('/api/oneones', { agentId: W.ids.olive })).json.id, b = '/api/oneones/' + th;
    const mine = async () => (await W.max.get('/api/oneones')).json.threads.find((x) => x.id === th);
    assert.deepEqual((await mine()).due, { rhythm: 'week', state: 'due', next: null }, 'never held: due');
    assert.equal((await W.max.put(b + '/day', { date: day(-30), html: '<p>Long ago</p>' })).status, 200);
    assert.equal((await mine()).due.state, 'overdue', 'weekly, last held a month ago');
    for (const who of ['olive', 'dina', 'tay', 'admin']) assert.ok([403, 404].includes((await W[who].put(b + '/rhythm', { rhythm: 'month' })).status), who);
    assert.equal((await W.max.put(b + '/rhythm', { rhythm: 'yearly' })).status, 400);
    let r = await W.max.put(b + '/rhythm', { rhythm: '2weeks' }); assert.equal(r.status, 200); assert.equal(r.json.due.rhythm, '2weeks'); assert.equal(r.json.due.next, day(-16));
    assert.equal(r.json.due.state, 'overdue');
    assert.equal((await W.max.put(b + '/day', { date: day(-8), html: '<p>Closer</p>' })).status, 200);
    r = await W.max.put(b + '/rhythm', { rhythm: 'month' }); assert.equal(r.json.due.state, 'later', 'a month from 8 days ago is weeks away');
    const ag = (await W.olive.get('/api/oneones')).json.threads.find((x) => x.id === th);
    assert.ok(ag && !('due' in ag) && !JSON.stringify(ag).includes('month'), 'the agent sees nothing new');
    assert.equal((await W.max.put(b + '/rhythm', { rhythm: 'week' })).status, 200);
    assert.equal(rows('SELECT rhythm FROM oneone_threads WHERE id=?', th)[0].rhythm, null, 'weekly is the default, stored as empty');
  });

  await t.test('after a move to another department, only the agent reads the 1x1’s earlier versions', async () => {
    const D2 = (await W.admin.post('/api/admin/departments', { name: 'Sales' })).json.id;
    const C = (await W.admin.post('/api/admin/teams', { name: 'Team C' })).json.id; await W.admin.patch('/api/teams/' + C, { departmentId: D2 });   // a department needs a team to move into
    assert.equal((await W.tay.post('/api/people/' + W.ids.jakePerson + '/transfer', { deptId: D2 })).status, 200);
    const th = (await W.jake.get('/api/oneones/mine')).json.threads.find((x) => x.archive).id;   // their 1x1 history, kept for them alone
    const b = '/api/oneones/' + th + '/history?date=' + today;
    const mine = (await W.jake.get(b)).json; assert.equal(mine.versions.length, 1); assert.equal(mine.canRestore, false);
    for (const who of ['tay', 'dina', 'admin']) assert.equal((await W[who].get(b)).status, 403, who);
  });
});
