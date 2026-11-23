'use strict';
// The dev environment: an admin turns it on, CrewDesk makes a demo department through its own API, and the admin opens the
// demo accounts (only those) and comes back. The demo is walled off from real teams both ways.
const test = require('node:test');
const assert = require('node:assert');
const { startServer, seed, Client } = require('./helpers');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
// every table's row count, to show Remove leaves nothing of the demo behind
function counts(dir) {
  const db = new DatabaseSync(path.join(dir, 'crewdesk.db'), { readOnly: true });
  try { return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((t) => [t.name, db.prepare('SELECT COUNT(*) n FROM "' + t.name + '"').get().n])); } finally { db.close(); }
}

test('dev environment', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url);
  const adminAgain = async () => { const c = new Client(srv.url); await c.login('admin', 'correcthorse1'); return c; };
  let d;
  const before = counts(srv.dir);

  await t.test('only admins turn it on; turning it on makes the demo department', async () => {
    for (const c of [W.tay, W.dina, W.lani]) { assert.strictEqual((await c.get('/api/admin/dev')).status, 403); assert.strictEqual((await c.put('/api/admin/dev', { on: true })).status, 403); }
    assert.deepStrictEqual((await W.admin.get('/api/admin/dev')).json, { on: false, made: false, department: null, accounts: [] });
    const logBefore = (await W.admin.get('/api/admin/audit')).json.history.length;
    const r = await W.admin.put('/api/admin/dev', { on: true }); assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual((await W.admin.get('/api/admin/audit')).json.history.length, logBefore, 'making the demo leaves the activity log alone');
    d = r.json; assert.strictEqual(d.on, true); assert.strictEqual(d.made, true); assert.deepStrictEqual(d.notes, [], 'every part was made: ' + JSON.stringify(d.notes));
    assert.deepStrictEqual(d.accounts.map((u) => u.role), ['director', 'manager', 'manager', 'agent', 'agent', 'agent', 'agent', 'agent', 'agent']);
    assert.strictEqual((await W.admin.get('/api/me')).json.user.dev, true);
    assert.strictEqual((await W.admin.get('/api/admin/users')).json.users.filter((u) => u.demo).length, 9);
    // nothing of the admin's own sign-in was touched
    assert.strictEqual((await W.admin.get('/api/admin/dev')).status, 200);
  });

  let A2;
  await t.test('an admin opens a demo account, sees it as that person, and comes back', async () => {
    const mgr = d.accounts.find((u) => u.username === 'demo.morgan');
    A2 = await adminAgain();
    assert.strictEqual((await A2.post('/api/admin/dev/open/' + W.ids.tay)).status, 403, 'never a real account');
    assert.strictEqual((await A2.post('/api/admin/dev/open/' + mgr.id)).status, 200);
    assert.ok(!(await (await adminAgain()).get('/api/admin/audit')).json.history.some((h) => /^dev\./.test(h.action)), 'opening a demo account isn’t written to the activity log');
    const me = (await A2.get('/api/me')).json.user; assert.strictEqual(me.username, 'demo.morgan'); assert.strictEqual(me.devAs, true);
    // the manager's own world: their team, notes, 1x1s and schedule, all made up
    const teams = (await A2.get('/api/teams')).json.teams; assert.deepStrictEqual(teams.map((x) => x.name), ['Demo Team North']);
    const tm = (await A2.get('/api/teams/' + teams[0].id)).json; assert.strictEqual(tm.people.length, 3); assert.ok(tm.people.some((p) => p.entries.length));
    assert.ok((await A2.get('/api/teams/' + teams[0].id + '/notes')).json.notes.length >= 5);
    assert.ok((await A2.get('/api/oneones')).json.threads.length >= 3);
    assert.strictEqual((await A2.get('/api/admin/dev')).status, 403, 'the demo account isn’t an admin');
    // back to admin
    assert.strictEqual((await A2.post('/api/dev/back')).status, 200);
    const back = (await A2.get('/api/me')).json.user; assert.strictEqual(back.username, 'admin'); assert.strictEqual(back.devAs, undefined);
    assert.strictEqual((await W.tay.post('/api/dev/back')).status, 403, 'a real session can’t use it');
  });

  await t.test('the newer modules have something in them', async () => {
    const as = async (username) => { const c = await adminAgain(); await c.post('/api/admin/dev/open/' + d.accounts.find((u) => u.username === username).id); return c; };
    const mgr = await as('demo.morgan'), dir = await as('demo.director'), avery = await as('demo.avery'), north = (await mgr.get('/api/teams')).json.teams[0].id;
    const B = '/api/teams/' + north + '/builds', active = (await mgr.get(B)).json.builds;
    assert.strictEqual(active.length, 2, 'two Website builds in progress'); assert.ok(active.some((b) => !b.running), 'one of them paused');
    assert.strictEqual((await mgr.get(B + '?view=done')).json.builds.length, 1, 'one done');
    const mx = (await mgr.get('/api/teams/' + north + '/metrics')).json; assert.strictEqual(mx.weeks.length, 4, 'four weeks of Agent metrics');
    assert.strictEqual(mx.agents.rows.length, 3, 'every agent matched by name'); assert.ok(mx.agents.avg, 'the report average (its manager column is blank, as in the real export)');
    assert.ok((await avery.get('/api/me/metrics')).json.teams.length, 'My metrics');
    const xt = (await dir.get('/api/crosstrain')).json.depts[0]; assert.strictEqual(xt.skills.length, 4, 'Crosstrain skills');
    assert.ok(xt.teams[0].people.some((p) => Object.values(p.levels).some((l) => l.plan)), 'a training plan');
    const ob = (await avery.get('/api/outage')).json; assert.ok(JSON.stringify(ob).includes('degraded'), 'the Outage board');
    const bl = (await avery.get('/api/bulletin')).json; assert.ok(JSON.stringify(bl).includes('Holiday coverage plan'), 'Bulletin');
    const cd = (await mgr.get('/api/cards')).json; assert.ok(cd.started.length + cd.toSign.length >= 1, 'Cards');
    assert.strictEqual((await avery.get('/api/checklists')).json.lists.length, 2, 'Checklists');
    assert.ok((await dir.get('/api/leadnotes/' + xt.id + '/notes')).json.notes.length, 'Leadership notes');
    const one = (await avery.get('/api/oneones/mine')).json.threads[0]; assert.ok(one.goals.length, 'goals');
    const day = (await mgr.get('/api/oneones/' + one.id)).json.entries.map((e) => e.date).find(Boolean);
    assert.ok((await mgr.get('/api/oneones/' + one.id + '/care?date=' + day)).json.review, 'a CARE review');
  });

  await t.test('walled off: real people and demo people never see each other', async () => {
    const agent = d.accounts.find((u) => u.username === 'demo.avery'), dir = d.accounts.find((u) => u.role === 'director');
    const as = async (u) => { const c = await adminAgain(); await c.post('/api/admin/dev/open/' + u.id); return c; };
    const ag = await as(agent), dr = await as(dir);
    // the demo agent's Messages, teams and search reach nobody real
    assert.deepStrictEqual((await ag.get('/api/messages/people?q=Tay')).json.people || [], []);
    assert.deepStrictEqual((await ag.get('/api/search?q=Lani')).json.groups, [], 'search finds nobody real');
    assert.ok(!JSON.stringify((await dr.get('/api/teams')).json).includes('Team A'));
    assert.ok(!(await dr.get('/api/director')).json.accounts.some((a) => a.username === 'tay' || a.username === 'lani'), 'a demo director only lists demo people');
    // and the real ones reach nothing of the demo
    assert.ok(!(await W.dina.get('/api/director')).json.accounts.some((a) => a.username.startsWith('demo.')));
    assert.deepStrictEqual((await W.lani.get('/api/messages/people?q=Avery')).json.people || [], []);
    assert.ok(!JSON.stringify((await W.dina.get('/api/teams')).json).includes('Demo'));
    assert.ok(!JSON.stringify((await W.tay.get('/api/teams/' + W.teams.A + '/shares')).json).includes('demo.'));
  });

  await t.test('demo accounts can’t be signed into any other way, and turning Dev off ends their sessions', async () => {
    const mgr = d.accounts.find((u) => u.username === 'demo.riley');
    const c = await adminAgain(); await c.post('/api/admin/dev/open/' + mgr.id); assert.strictEqual((await c.get('/api/me')).status, 200);
    assert.strictEqual((await new Client(srv.url).post('/api/login', { username: 'demo.riley', password: 'anything' })).status, 401);
    assert.strictEqual((await W.admin.put('/api/admin/dev', { on: false })).json.on, false);
    assert.strictEqual((await c.get('/api/me')).status, 401, 'signed out of the demo account');
    assert.strictEqual((await A2.post('/api/admin/dev/open/' + mgr.id)).status, 400, 'Dev is off');
    assert.strictEqual((await W.admin.get('/api/admin/dev')).json.made, true, 'the data is kept');
  });

  await t.test('making it again, and removing it', async () => {
    await W.admin.put('/api/admin/dev', { on: true });
    const r = await W.admin.post('/api/admin/dev/reset'); assert.strictEqual(r.status, 200, r.text); assert.strictEqual(r.json.accounts.length, 9);
    const rm = await W.admin.post('/api/admin/dev/remove'); assert.strictEqual(rm.status, 200, rm.text); assert.deepStrictEqual([rm.json.on, rm.json.made, rm.json.accounts.length], [false, false, 0]);
    const teams = (await W.admin.get('/api/admin/teams')).json.teams; assert.ok(!teams.some((x) => /^Demo/.test(x.name)));
    assert.deepStrictEqual((await W.tay.get('/api/teams')).json.teams.map((x) => x.name), ['Team A'], 'real teams untouched');
    assert.ok((await W.tay.get('/api/teams/' + W.teams.A)).json.people.length === 2);
    // nothing of the demo is left in any table (sign-ins, settings and the log aside)
    const after = counts(srv.dir), skip = new Set(['sessions', 'app_settings', 'audit', 'login_attempts'])   // the dev switch itself is a setting;
    const left = Object.keys(after).filter((k) => !skip.has(k) && after[k] !== (before[k] || 0)).map((k) => k + ': ' + (before[k] || 0) + ' → ' + after[k]);
    assert.deepStrictEqual(left, [], 'tables that kept demo rows');
  });
});
