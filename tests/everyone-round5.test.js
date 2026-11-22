'use strict';
// Everyone, Nov 22:
//  - My department (an org chart): who's who in your department, names and teams only, with everyone's current Team status
//    (teams that use it). Everyone in the department; a team outside one shows alone; never admins
//  - your checklists on your own Calendar, on the days they're for (owner-only, like all planner data)
//  - the director's department trend is drawn in the browser from data the director already reads (no new route)
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { startServer, seed } = require('./helpers');

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };

test('org chart, checklists on the calendar', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;

  await t.test('My department: names and teams, and everyone’s status', async () => {
    const o = (await W.jake.get('/api/org')).json.orgs;
    assert.equal(o.length, 1); assert.equal(o[0].kind, 'department'); assert.equal(o[0].director.id, W.ids.dina);
    const ta = o[0].teams.find((x) => x.id === A);
    assert.ok(ta.manager && ta.manager.id === W.ids.tay);
    assert.deepEqual(ta.agents.map((a) => a.id).sort(), [W.ids.jake, W.ids.lani].sort());
    assert.ok(!o[0].teams.some((x) => x.id === W.teams.B), 'Team B isn’t in the department');
    const keys = new Set(JSON.stringify(o).match(/"[a-zA-Z]+":/g)); for (const k of ['"username":', '"email":', '"role":', '"person_id":']) assert.ok(!keys.has(k), k);
    assert.deepEqual((await W.olive.get('/api/org')).json.orgs.map((x) => [x.kind, x.teams.map((tm) => tm.id)]), [['team', [W.teams.B]]], 'a team outside a department shows alone');
    assert.equal((await W.admin.get('/api/org')).status, 403);
    // status dots: only for people who see that team's board
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { status: true })).status, 200);
    const me = (await W.lani.get('/api/status/me')).json; assert.equal((await W.lani.put('/api/status/me', { typeId: me.types.find((x) => x.base !== 'offline').id })).status, 200);
    const seen = (c) => c.get('/api/org').then((r) => r.json.orgs.flatMap((o) => o.teams).find((x) => x.id === A).agents.find((a) => a.id === W.ids.lani).status);
    assert.ok(await seen(W.jake), 'a teammate sees it'); assert.ok(await seen(W.tay), 'the manager sees it'); assert.ok(await seen(W.dina), 'the director sees it');
    // anyone in the department sees it here (the owner's call): a second team's agent too
    const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: W.ids.max })).json.id; await W.admin.patch('/api/teams/' + C, { departmentId: W.dept });
    assert.ok(await seen(W.max), 'a manager of another team in the department');
    const st = await seen(W.jake); assert.deepEqual(Object.keys(st).sort(), ['base', 'color', 'name'], 'its name and color only');
    // a manager's ring: only when they share their status
    const mgr = (c) => c.get('/api/org').then((r) => r.json.orgs.flatMap((o) => o.teams).find((x) => x.id === A).manager.status);
    assert.equal(await mgr(W.jake), null, 'not sharing: no ring');
    assert.equal((await W.tay.put('/api/presence/me', { shared: true })).status, 200); assert.equal((await W.tay.put('/api/presence/me', { state: 'meeting' })).status, 200);
    assert.deepEqual(await mgr(W.jake), { name: 'Meeting', base: 'meeting', color: '#DB2777' });
    assert.equal((await W.tay.put('/api/presence/me', { shared: false })).status, 200); assert.equal(await mgr(W.max), null, 'stopped sharing: gone');
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { status: false })).status, 200);
    assert.equal(await seen(W.jake), null, 'not for a team that doesn’t use Team status');
  });

  await t.test('checklists show on their owner’s calendar, on the days they’re for', async () => {
    const once = await W.lani.post('/api/checklists', { name: 'Quarterly review prep', sched: { kind: 'once', date: day(3), due: '15:00' }, items: ['Pull numbers', 'Draft goals'] });
    assert.equal(once.status, 200, once.text);
    const dow = new Date(); dow.setDate(dow.getDate() + 1);
    assert.equal((await W.lani.post('/api/checklists', { name: 'Close out', sched: { kind: 'days', days: [dow.getDay()], every: 1 }, items: ['Log off phones'] })).status, 200);
    assert.equal((await W.lani.post('/api/checklists', { name: 'No date', sched: { kind: 'any' }, items: ['x'] })).status, 200);
    const cal = (await W.lani.get('/api/cal?from=' + day(0) + '&to=' + day(13))).json.checklists;
    assert.deepEqual(cal.filter((x) => x.name === 'Quarterly review prep').map((x) => [x.date, x.due, x.done, x.total]), [[day(3), '15:00', 0, 2]]);
    assert.deepEqual(cal.filter((x) => x.name === 'Close out').map((x) => x.date), [day(1), day(8)], 'each day it comes up');
    assert.ok(!cal.some((x) => x.name === 'No date'));
    assert.ok(!(await W.lani.get('/api/cal?from=' + day(-14) + '&to=' + day(-1))).json.checklists.some((x) => x.name === 'Close out'), 'not before the list began');
    assert.deepEqual((await W.jake.get('/api/cal?from=' + day(0) + '&to=' + day(13))).json.checklists, [], 'nobody else’s');
    assert.deepEqual((await W.tay.get('/api/cal?from=' + day(0) + '&to=' + day(13))).json.checklists, [], 'not even their manager');
  });

  await t.test('the department trend needs nothing new from the server', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'app-attendance.js'), 'utf8');
    assert.match(src, /function deptTrend\(per, all\)/); assert.match(src, /teamOverview\(all, allPeople, 'How your teams are doing', deptTrend\(per, all\)\)/, 'one card with a toggle');
    assert.match(src, /ACT\.tovView = /); assert.ok(!src.includes('Department and teams, 6 months'), 'no second card');
    assert.ok(!/api\('GET', '\/api\/[^']*trend/.test(src), 'drawn from the teams the director already reads');
  });
});
