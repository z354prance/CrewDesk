'use strict';
// Crosstrain Matrix: a department's skills and who's trained on them. Leads only: the director and the managers who own a
// team in the department; never agents (a shadow included), managers outside it, or admins.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, Client, day } = require('./helpers');

test('Crosstrain Matrix', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, A = W.teams.A, D = W.dept;
  // Cora runs Team C in the same department; Max's Team B (with Olive) stays outside it
  const mk = async (name, username, role, teamId) => { const r = await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' }); const c = await new Client(srv.url).login(username, r.json.tempPassword); await c.post('/api/me/password', { current: r.json.tempPassword, password: W.PW }); I[username] = r.json.id; return c; };
  const cora = await mk('Cora Coach', 'cora', 'manager'); const C = (await W.admin.post('/api/admin/teams', { name: 'Team C', ownerId: I.cora, departmentId: D })).json.id;
  const cara = await mk('Cara C', 'cara', 'agent', C); I.caraPerson = (await cara.get('/api/me')).json.user.personId;
  const get = async (c) => (await c.get('/api/crosstrain')).json, lvl = (c, sid, pid, level, at) => c.put('/api/crosstrain/skills/' + sid + '/people/' + pid, { level, at });
  let billing, chat;

  await t.test('the department’s leads keep one list of skills', async () => {
    const r = await W.tay.post('/api/crosstrain/' + D + '/skills', { name: '  Billing ', cover: true }); assert.equal(r.status, 200, r.text); billing = r.json.id;
    chat = (await W.dina.post('/api/crosstrain/' + D + '/skills', { name: 'Chat' })).json.id;
    assert.match((await cora.post('/api/crosstrain/' + D + '/skills', { name: 'billing' })).json.error, /already a skill called/);
    assert.equal((await cora.post('/api/crosstrain/' + D + '/skills', { name: '' })).status, 400);
    const d = (await get(cora)).depts[0];
    assert.deepEqual(d.skills, [{ id: billing, name: 'Billing', cover: true }, { id: chat, name: 'Chat', cover: false }]);
    assert.deepEqual(d.teams.map((x) => [x.name, x.canSet, x.people.map((p) => p.name)]), [['Team C', true, ['Cara C']], ['Team A', false, ['Jake P', 'Lani K']]], 'every team in the department, your own first; you set your own');
    assert.equal((await cora.post('/api/crosstrain/' + D + '/order', { ids: [chat, billing] })).status, 200);
    assert.deepEqual((await get(W.tay)).depts[0].skills.map((s) => s.name), ['Chat', 'Billing']);
    assert.equal((await W.tay.patch('/api/crosstrain/skills/' + chat, { name: 'Live chat' })).status, 200);
  });

  await t.test('an agent’s own manager and the director set levels; the other managers read', async () => {
    assert.equal((await lvl(W.tay, billing, I.laniPerson, 2)).status, 200);
    assert.equal((await lvl(W.dina, chat, I.laniPerson, 3)).status, 200);
    assert.equal((await lvl(W.tay, billing, I.jakePerson, 1)).status, 200);
    assert.equal((await lvl(cora, billing, I.laniPerson, 3)).status, 403, 'not another team’s agent');
    assert.equal((await lvl(W.tay, billing, I.caraPerson, 2)).status, 403);
    assert.equal((await lvl(W.tay, billing, I.olivePerson, 2)).status, 403, 'not someone outside the department');
    assert.equal((await lvl(W.tay, billing, I.laniPerson, 4)).status, 400);
    const lani = (await get(cora)).depts[0].teams.find((x) => x.name === 'Team A').people.find((p) => p.name === 'Lani K');
    assert.deepEqual([lani.levels[billing].level, lani.levels[chat].level], [2, 3], 'the department’s other managers see it');
    assert.ok(Math.abs(lani.levels[billing].at - Date.now()) < 60e3, 'with the date it was set');
    // clearing, and Undo putting the level and its date back
    const at = lani.levels[billing].at - 5 * 864e5;
    assert.equal((await lvl(W.tay, billing, I.laniPerson, 0)).json.level, null);
    assert.deepEqual((await lvl(W.tay, billing, I.laniPerson, 2, at)).json.level, { level: 2, at });
  });

  await t.test('leads only: never agents, a shadow, managers outside the department, or admins', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + I.lani, { on: true, mods: { attendance: { level: 'write' }, notes: { level: 'write', drafts: false } } })).status, 200);
    for (const c of [W.lani, W.jake, W.olive, W.max, W.admin]) {
      assert.deepEqual(await get(c), { depts: [] });
      assert.equal((await c.post('/api/crosstrain/' + D + '/skills', { name: 'Phones' })).status, 403);
      assert.equal((await c.patch('/api/crosstrain/skills/' + chat, { name: 'x' })).status, 403);
      assert.equal((await lvl(c, billing, I.laniPerson, 3)).status, 403);
      assert.equal((await c.post('/api/crosstrain/' + D + '/order', { ids: [billing, chat] })).status, 403);
    }
    const all = JSON.stringify((await W.admin.get('/api/admin/audit')).json.history);
    assert.ok(!all.includes('crosstrain.'), 'not in the admin’s activity log');
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'), { readOnly: true }); let rows; try { rows = db.prepare("SELECT detail FROM audit WHERE action LIKE 'crosstrain.%'").all(); } finally { db.close(); }
    assert.ok(rows.length >= 5 && !/Billing|Chat|Lani|Jake/.test(JSON.stringify(rows)), 'recorded without skills or names');
  });

  await t.test('the schedule flags a day with people on it but nobody trained on an every-day skill', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { schedules: true })).status, 200);
    const base = '/api/teams/' + A + '/schedule', mon = day(7 - ((new Date().getDay() + 6) % 7)), d = (n) => { const x = new Date(mon + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };
    const put = (uid, dy, o) => W.tay.put(base + '/day', { userId: uid, day: dy, start: 480, end: 1020, blocks: [], ...o });
    await put(I.lani, d(0)); await put(I.jake, d(0));   // Monday: Lani (Trained) is on
    await put(I.jake, d(1));                            // Tuesday: only Jake (In training)
    await put(I.lani, d(2), { off: true }); await put(I.jake, d(2));   // Wednesday: Lani has the day off
    const g = (await W.tay.get(base + '?week=' + mon)).json;
    assert.deepEqual(g.uncovered, { [d(1)]: ['Billing'], [d(2)]: ['Billing'] }, 'Chat isn’t an every-day skill; days nobody is scheduled aren’t flagged');
    assert.deepEqual((await W.dina.get(base + '?week=' + mon)).json.uncovered, g.uncovered, 'the director sees it too');
    // an agent never gets it, even as a shadow planning the schedule
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + I.lani, { on: true, mods: { schedules: { level: 'write', drafts: false } } })).status, 200);
    const sh = (await W.lani.get(base + '?week=' + mon)).json; assert.equal(sh.role, 'shadow'); assert.deepEqual(sh.uncovered, {});
    // a team with nobody trained on it at all doesn't cover it: no flags
    assert.equal((await lvl(W.tay, billing, I.laniPerson, 1)).status, 200);
    assert.deepEqual((await W.tay.get(base + '?week=' + mon)).json.uncovered, {});
    assert.equal((await lvl(W.tay, billing, I.laniPerson, 2)).status, 200);
  });

  await t.test('retiring a skill keeps who was trained on it, and Bring back restores it', async () => {
    assert.equal((await W.tay.patch('/api/crosstrain/skills/' + billing, { retired: true })).status, 200);
    let d = (await get(W.tay)).depts[0]; assert.deepEqual(d.skills.map((s) => s.name), ['Live chat']); assert.deepEqual(d.retired.map((s) => s.name), ['Billing']);
    assert.equal((await lvl(W.tay, billing, I.laniPerson, 3)).status, 400, 'a retired skill can’t be set');
    assert.equal((await cora.patch('/api/crosstrain/skills/' + billing, { retired: false })).status, 200);
    d = (await get(W.tay)).depts[0]; assert.equal(d.teams[0].people.find((p) => p.name === 'Lani K').levels[billing].level, 2);
  });
});

test('Crosstrain Matrix: a manager’s shadow, Coverage and backups', async (t) => {
  const srv = await startServer(), srv2 = await startServer(); t.after(() => { srv.stop(); srv2.stop(); });
  const W = await seed(srv.url), V = await seed(srv2.url), I = W.ids, A = W.teams.A, D = W.dept;
  const get = async (c) => (await c.get('/api/crosstrain')).json, lvl = (c, sid, pid, level) => c.put('/api/crosstrain/skills/' + sid + '/people/' + pid, { level });
  const billing = (await W.tay.post('/api/crosstrain/' + D + '/skills', { name: 'Billing', cover: true })).json.id, chat = (await W.tay.post('/api/crosstrain/' + D + '/skills', { name: 'Chat' })).json.id;
  await lvl(W.tay, billing, I.laniPerson, 3); await lvl(W.tay, chat, I.jakePerson, 2);
  const part = (o) => W.tay.put('/api/teams/' + A + '/shadow/' + I.lani, { on: true, mods: o });

  await t.test('the shadow part: Read sees their own team’s table; Read-write sets teammates, never themselves or the skills', async () => {
    assert.ok((await W.tay.get('/api/teams/' + A + '/shadow/' + I.lani)).json.modules.some((m) => m.id === 'crosstrain'), 'offered to a team in a department');
    assert.equal((await part({ crosstrain: { level: 'read' } })).status, 200);
    let d = (await get(W.lani)).depts[0];
    assert.deepEqual([d.shadow, d.canSkills, d.retired, d.teams.map((x) => [x.name, x.canSet])], [true, false, [], [['Team A', false]]]);
    assert.equal(d.teams[0].people.find((p) => p.name === 'Lani K').own, true);
    assert.equal((await lvl(W.lani, chat, I.jakePerson, 3)).status, 403, 'Read only');
    assert.deepEqual(await get(W.jake), { depts: [] }, 'a teammate who isn’t the shadow sees nothing');
    assert.equal((await part({ crosstrain: { level: 'write' } })).status, 200);
    const r = await lvl(W.lani, billing, I.jakePerson, 1); assert.equal(r.status, 200, r.text); assert.equal(r.json.level.shadow, true, 'labeled');
    assert.equal((await lvl(W.lani, chat, I.laniPerson, 3)).status, 403, 'never their own row');
    assert.equal((await W.lani.post('/api/crosstrain/' + D + '/skills', { name: 'Phones' })).status, 403);
    assert.equal((await W.lani.patch('/api/crosstrain/skills/' + chat, { retired: true })).status, 403);
    assert.equal((await W.tay.get('/api/crosstrain')).json.depts[0].teams[0].people.find((p) => p.name === 'Jake P').levels[billing].shadow, true, 'the manager sees who set it');
    assert.ok((await W.tay.get('/api/teams/' + A + '/shadow/' + I.lani + '/activity')).json.activity.some((x) => x.what === 'crosstrain'), 'on the Shadow activity list');
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json.history).match(/shadow\.|crosstrain\./), 'admins see none of it');
    assert.equal((await lvl(W.tay, billing, I.jakePerson, 2)).json.level.shadow, undefined, 'the manager setting it again clears the label');
    assert.equal((await part({})).status, 200);
    assert.deepEqual(await get(W.lani), { depts: [] }, 'part off: gone');
  });

  await t.test('Coverage gets the skills someone on the team is Trained on, and who', async () => {
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { schedules: true })).status, 200);
    const base = '/api/teams/' + A + '/schedule', g = (await W.tay.get(base + '?week=' + day(0))).json;
    assert.deepEqual(g.crosstrain, { skills: [{ id: billing, name: 'Billing' }, { id: chat, name: 'Chat' }], trained: { [billing]: [I.lani, I.jake].sort((a, b) => a - b), [chat]: [I.jake] } });
    assert.equal((await part({ schedules: { level: 'write', drafts: false } })).status, 200);
    assert.ok(!('crosstrain' in (await W.lani.get(base + '?week=' + day(0))).json), 'a shadow without the Crosstrain Matrix part plans without it');
    assert.equal((await part({ schedules: { level: 'write', drafts: false }, crosstrain: { level: 'read' } })).status, 200);
    assert.ok((await W.lani.get(base + '?week=' + day(0))).json.crosstrain.skills.length, 'with the part, they get it');
    assert.ok(!('crosstrain' in (await W.jake.get(base + '?week=' + day(0))).json) && !('uncovered' in (await W.jake.get(base + '?week=' + day(0))).json), 'an agent’s own week never does');
  });

  await t.test('backups: a team’s levels and the department’s skills come back, adding only what’s missing', async () => {
    await W.tay.patch('/api/crosstrain/skills/' + chat, { cover: false }); await W.tay.post('/api/crosstrain/' + D + '/skills', { name: 'Phones', cover: true });
    const f = (await W.tay.get('/api/teams/' + A + '/backup')).json;
    assert.deepEqual(f.crosstrain.skills, [{ name: 'Billing', cover: true }, { name: 'Chat', cover: false }], 'only skills someone has a level on');
    assert.deepEqual(f.crosstrain.levels.map((l) => [l.name, l.skill, l.level]).sort(), [['Jake P', 'Billing', 2], ['Jake P', 'Chat', 2], ['Lani K', 'Billing', 3]]);
    assert.equal((await W.tay.get('/api/teams/' + A + '/backup?parts=notes')).json.crosstrain, undefined, 'it rides with Roster and attendance');
    // onto the second install's Team A: Jake already has Billing there, which stays as it is
    const VB = (await V.tay.post('/api/crosstrain/' + V.dept + '/skills', { name: 'billing' })).json.id;
    await V.tay.put('/api/crosstrain/skills/' + VB + '/people/' + V.ids.jakePerson, { level: 1 });
    const imp = (dry) => V.tay.req('POST', '/api/teams/' + V.teams.A + '/backup?dry=' + dry, JSON.stringify(f), { 'Content-Type': 'text/plain' });
    const pre = await imp(1); assert.equal(pre.status, 200, pre.text); assert.deepEqual(pre.json.crosstrain, { add: 2, skip: 1, bad: 0 });
    assert.deepEqual((await get(V.tay)).depts[0].skills.map((s) => s.name), ['billing'], 'a preview changes nothing');
    assert.deepEqual((await imp(0)).json.crosstrain, { add: 2, skip: 1, bad: 0 });
    const d = (await get(V.tay)).depts[0], sk = Object.fromEntries(d.skills.map((s) => [s.name, s.id])), row = (n) => d.teams[0].people.find((p) => p.name === n).levels;
    assert.deepEqual(d.skills.map((s) => [s.name, s.cover]), [['billing', false], ['Chat', false]]);
    assert.deepEqual([row('Jake P')[sk.billing].level, row('Jake P')[sk.Chat].level, row('Lani K')[sk.billing].level], [1, 2, 3]);
    assert.deepEqual((await imp(0)).json.crosstrain, { add: 0, skip: 3, bad: 0 }, 'nothing twice');
    assert.equal((await V.max.req('POST', '/api/teams/' + V.teams.A + '/backup?dry=1', JSON.stringify(f), { 'Content-Type': 'text/plain' })).status, 403);
    // the director's department backup carries the whole skill list
    const df = (await W.dina.get('/api/departments/' + D + '/backup')).json;
    assert.deepEqual(df.crosstrain.skills.map((s) => s.name), ['Billing', 'Chat', 'Phones']);
    const r = (await V.dina.req('POST', '/api/departments/' + V.dept + '/backup?dry=0', JSON.stringify(df), { 'Content-Type': 'text/plain' })).json;
    assert.deepEqual(r.crosstrain, { add: 1, skip: 2, bad: 0 }, 'Phones, which nobody had a level on');
    assert.deepEqual((await get(V.dina)).depts[0].skills.map((s) => [s.name, s.cover]), [['billing', false], ['Chat', false], ['Phones', true]]);
  });
});
