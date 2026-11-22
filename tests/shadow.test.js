'use strict';
// Manager shadow: a team's manager lets an agent on their home team help with chosen parts of the job. Who sets it up, what
// each level opens (and what it never opens), drafts, labels, 1x1 grants (the agent's own choice) and practice 1x1s.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed } = require('./helpers');

const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const today = day(0);

test('manager shadow', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, B = W.teams.B, sh = (u) => '/api/teams/' + A + '/shadow/' + W.ids[u];
  const set = (mods, extra = {}) => W.tay.put(sh('lani'), { on: true, mods, ...extra });
  const mine = async () => (await W.lani.get('/api/me')).json.user.shadow;
  const auditRows = () => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'), { readOnly: true }); try { return db.prepare('SELECT action, detail FROM audit').all(); } finally { db.close(); } };

  await t.test('only the team’s manager sets it up, and only for agents on their team', async () => {
    assert.equal(await mine(), null);
    for (const c of [W.max, W.dina, W.admin, W.lani, W.jake]) assert.equal((await c.put(sh('lani'), { on: true, mods: { notes: { level: 'write' } } })).status, 403);
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.olive, { on: true })).status, 400, 'Olive isn’t on Team A');
    assert.equal((await W.tay.put('/api/teams/' + A + '/shadow/' + W.ids.max, { on: true })).status, 400, 'managers can’t be shadows');
    assert.equal((await W.tay.put(sh('lani'), { on: true, ends: day(-1) })).status, 400, 'an end date in the past');
    const g = (await W.tay.get(sh('lani'))).json;
    assert.equal(g.on, false);
    assert.deepEqual(g.modules.map((m) => m.id), ['notes', 'dnotes', 'bulletin', 'attendance', 'checklist', 'crosstrain', 'oneones', 'practice'], 'modules that are off for the team aren’t offered; never Leadership notes');
    const r = await set({ notes: { level: 'write', drafts: true }, bulletin: { level: 'read' }, attendance: { level: 'read' }, checklist: { level: 'write' }, leadnotes: { level: 'write' }, metrics: { level: 'bogus' } });
    assert.equal(r.status, 200, r.text);
    const m = await mine();
    assert.equal(m.team, A); assert.equal(m.manager, 'Tay Rivers');
    assert.deepEqual(Object.keys(m.mods).sort(), ['attendance', 'bulletin', 'checklist', 'notes']);
    assert.deepEqual(m.mods.notes, { level: 'write', drafts: true });
    assert.equal((await W.jake.get('/api/me')).json.user.shadow, null, 'only Lani');
  });

  await t.test('the manager and the director see who’s shadowing; nobody else', async () => {
    assert.deepEqual((await W.tay.get('/api/teams/' + A + '/shadows')).json.shadows.map((x) => x.name), ['Lani K']);
    assert.deepEqual((await W.dina.get('/api/teams/' + A)).json.shadows.map((x) => x.name), ['Lani K'], 'the director’s chip');
    for (const c of [W.max, W.lani, W.admin]) assert.equal((await c.get('/api/teams/' + A + '/shadows')).status, 403);
    assert.equal((await W.tay.get('/api/people/' + W.ids.laniPerson)).json.person.canShadow, true);
    assert.equal((await W.dina.get('/api/people/' + W.ids.laniPerson)).json.person.canShadow, false);
  });

  await t.test('team notes, drafts first: it waits for the manager, who publishes it as the shadow', async () => {
    const base = '/api/teams/' + A + '/notes';
    const r = await W.lani.put(base + '/day', { date: today, html: '<p>Queue was quiet</p>', version: 0 });
    assert.equal(r.status, 200, r.text); assert.ok(r.json.draft);
    assert.equal((await W.jake.get(base)).json.notes.length, 0, 'nothing posted yet');
    assert.equal((await W.lani.put(base + '/template', { html: '<p>x</p>' })).status, 403, 'a shadow never manages the notes');
    const rev = (await W.tay.get('/api/shadow/review')).json;
    assert.equal(rev.drafts.length, 1); assert.equal(rev.drafts[0].kind, 'tnote'); assert.equal(rev.drafts[0].by, 'Lani K');
    for (const c of [W.lani, W.jake, W.max, W.dina, W.admin]) assert.equal((await c.post('/api/shadow/drafts/' + r.json.draft + '/publish')).status, 403);
    for (const c of [W.jake, W.max, W.admin]) assert.equal((await c.get('/api/shadow/drafts/' + r.json.draft)).status, 403);
    assert.equal((await W.tay.post('/api/shadow/drafts/' + r.json.draft + '/publish')).status, 200);
    const n = (await W.jake.get(base)).json.notes[0];
    assert.match(n.html, /Queue was quiet/); assert.deepEqual(n.shadows, ['Lani K'], 'labeled');
    // sent back, with a note
    const d2 = (await W.lani.put(base + '/day', { date: today, html: '<p>More</p>', version: n.version })).json.draft;
    assert.equal((await W.tay.post('/api/shadow/drafts/' + d2 + '/send-back', { comment: 'Add the numbers' })).status, 200);
    const my = (await W.lani.get('/api/shadow/mine')).json;
    assert.equal(my.drafts.find((x) => x.id === d2).state, 'back'); assert.equal(my.drafts.find((x) => x.id === d2).comment, 'Add the numbers');
    assert.equal((await W.tay.post('/api/shadow/drafts/' + d2 + '/publish')).status, 400, 'already handled');
    // deleted, with Undo
    assert.equal((await W.lani.del('/api/shadow/drafts/' + d2)).status, 200);
    assert.ok(!(await W.lani.get('/api/shadow/mine')).json.drafts.some((x) => x.id === d2));
    assert.equal((await W.lani.post('/api/shadow/drafts/' + d2 + '/restore')).status, 200);
    assert.ok((await W.lani.get('/api/shadow/mine')).json.drafts.some((x) => x.id === d2));
    // drafts first off: saved straight away, still labeled
    await set({ notes: { level: 'write', drafts: false }, bulletin: { level: 'read' }, attendance: { level: 'read' }, checklist: { level: 'write' } });
    const cur = (await W.jake.get(base)).json.notes[0];
    const w = await W.lani.put(base + '/day', { date: today, html: cur.html + '<p>Direct</p>', version: cur.version });
    assert.equal(w.status, 200); assert.ok(w.json.note); assert.deepEqual(w.json.note.shadows, ['Lani K']);
    assert.ok((await W.tay.get('/api/teams/' + A + '/shadow/' + W.ids.lani + '/activity')).json.activity.some((a) => a.what === 'notes'), 'in Shadow activity');
    assert.equal((await W.jake.get('/api/teams/' + A + '/shadow/' + W.ids.lani + '/activity')).status, 403);
    // department notes: the same, for the department their home team is in; never the header, imports or Leadership notes
    const db = '/api/departments/' + W.dept + '/notes';
    assert.equal((await W.lani.put(db + '/day', { date: today, html: '<p>Agenda</p>', version: 0 })).status, 403);
    await set({ dnotes: { level: 'write', drafts: true } });
    const dd = (await W.lani.put(db + '/day', { date: today, html: '<p>Agenda</p>', version: 0 })).json.draft; assert.ok(dd);
    assert.equal((await W.lani.put('/api/departments/' + W.dept + '/board', { blurb: 'x' })).status, 403);
    assert.equal((await W.lani.put('/api/leadnotes/' + W.dept + '/notes/day', { date: today, html: '<p>x</p>', version: 0 })).status, 403, 'never Leadership notes');
    assert.equal((await W.lani.get('/api/leadnotes/' + W.dept + '/notes')).status, 403);
    assert.equal((await W.tay.post('/api/shadow/drafts/' + dd + '/publish')).status, 200);
    const dn = (await W.jake.get(db)).json.notes[0]; assert.match(dn.html, /Agenda/); assert.deepEqual(dn.shadows, ['Lani K']);
  });

  await t.test('bulletin: Read shows the lead’s view; Read-write posts (drafts or direct); never links', async () => {
    const tA = 't' + A;
    await set({ bulletin: { level: 'read' } });
    const id = (await W.tay.post('/api/bulletin', { kind: 'announce', scope: tA, title: 'Macros' })).json.id;
    assert.ok((await W.lani.get('/api/bulletin')).json.posts.find((p) => p.id === id).readBy, 'Read: who read it');
    assert.equal((await W.jake.get('/api/bulletin')).json.posts.find((p) => p.id === id).readBy, undefined);
    assert.equal((await W.lani.post('/api/bulletin', { kind: 'announce', scope: tA, title: 'Hi' })).status, 403, 'Read doesn’t post');
    await set({ bulletin: { level: 'write', drafts: true } });
    const r = await W.lani.post('/api/bulletin', { kind: 'announce', scope: tA, title: 'Lunch at noon' });
    assert.ok(r.json.draft); assert.ok(!(await W.jake.get('/api/bulletin')).json.posts.some((p) => p.title === 'Lunch at noon'));
    assert.equal((await W.lani.post('/api/bulletin', { kind: 'link', scope: tA, title: 'Wiki', url: 'https://example.com' })).status, 403, 'never links');
    assert.equal((await W.lani.post('/api/bulletin', { kind: 'announce', scope: 'd' + W.dept, title: 'Dept' })).status, 403, 'never the department');
    assert.equal((await W.lani.patch('/api/bulletin/' + id, { title: 'Changed' })).status, 404, 'never someone else’s post');
    assert.equal((await W.tay.post('/api/shadow/drafts/' + r.json.draft + '/publish', { data: { title: 'Lunch at 12:30' } })).status, 200);
    const p = (await W.jake.get('/api/bulletin')).json.posts.find((x) => x.title === 'Lunch at 12:30');
    assert.ok(p); assert.equal(p.by, 'Lani K'); assert.equal(p.byShadow, true);
    await set({ bulletin: { level: 'write', drafts: false } });
    const d = await W.lani.post('/api/bulletin', { kind: 'poll', scope: tA, title: 'Pizza?', options: ['Yes', 'No'] });
    assert.ok(d.json.id); assert.ok((await W.jake.get('/api/bulletin')).json.posts.find((x) => x.id === d.json.id).byShadow);
  });

  await t.test('team overview: Read sees teammates’ attendance, Read-write logs it, never their own through it', async () => {
    await set({ attendance: { level: 'read' } });
    const teams = (await W.lani.get('/api/teams')).json.teams;
    assert.deepEqual(teams.map((x) => [x.id, x.level, x.shadow]), [[A, 'shadow', 'read']]);
    assert.equal((await W.lani.get('/api/teams/' + A)).status, 200);
    assert.equal((await W.lani.get('/api/teams/' + B)).status, 403);
    assert.equal((await W.lani.get('/api/people/' + W.ids.olivePerson)).status, 403, 'another team');
    const jp = (await W.lani.get('/api/people/' + W.ids.jakePerson)).json.person;
    assert.equal(jp.canEdit, false); assert.equal(jp.shadowView, 'read');
    const e = { date: today, hours: 8, cat: 'absent', type: 'Sick' };
    assert.equal((await W.lani.post('/api/people/' + W.ids.jakePerson + '/entries', e)).status, 403);
    await set({ attendance: { level: 'write' } });
    const r = await W.lani.post('/api/people/' + W.ids.jakePerson + '/entries', e); assert.equal(r.status, 200);
    const ent = (await W.tay.get('/api/people/' + W.ids.jakePerson)).json.entries.find((x) => x.id === r.json.id);
    assert.equal(ent.shadow_by, 'Lani K'); assert.equal(ent.agent_touched, 0);
    assert.equal((await W.lani.patch('/api/people/' + W.ids.jakePerson, { name: 'J' })).status, 403, 'not the record itself');
    assert.equal((await W.lani.post('/api/teams/' + A + '/people', { name: 'New' })).status, 403);
    const own = await W.lani.post('/api/people/' + W.ids.laniPerson + '/entries', e);
    assert.equal(own.status, 200, 'their own record works as always');
    const oe = (await W.tay.get('/api/people/' + W.ids.laniPerson)).json.entries.find((x) => x.id === own.json.id);
    assert.equal(oe.shadow_by, null, 'and isn’t a shadow change'); assert.equal(oe.agent_touched, 1);
    assert.equal((await W.lani.del('/api/entries/' + r.json.id)).status, 200);
  });

  await t.test('new-agent checklists: Read sees, Read-write ticks and edits; only the manager removes', async () => {
    await W.tay.put('/api/onboarding/' + W.ids.jake, { items: ['Headset', 'Wiki'] });
    await set({ checklist: { level: 'read' } });
    const g = (await W.lani.get('/api/onboarding/' + W.ids.jake)).json; assert.equal(g.canEdit, false); assert.equal(g.list.items.length, 2);
    assert.equal((await W.lani.patch('/api/onboarding/' + W.ids.jake + '/items/' + g.list.items[0].id, { done: true })).status, 403);
    assert.equal((await W.lani.get('/api/onboarding/' + W.ids.olive)).status, 404);
    assert.deepEqual((await W.lani.get('/api/onboarding')).json.people.map((p) => p.name), ['Jake P']);
    await set({ checklist: { level: 'write' } });
    assert.equal((await W.lani.patch('/api/onboarding/' + W.ids.jake + '/items/' + g.list.items[0].id, { done: true })).status, 200);
    assert.equal((await W.lani.put('/api/onboarding/' + W.ids.jake, { items: ['Headset', 'Wiki', 'Queue'] })).status, 200);
    assert.equal((await W.lani.del('/api/onboarding/' + W.ids.jake)).status, 403);
    await set({});
    assert.equal((await W.lani.get('/api/onboarding/' + W.ids.jake)).status, 404, 'gone once it’s off');
  });

  await t.test('modules: Schedules, Agent metrics, the Today board and Website builds', async () => {
    await W.tay.put('/api/teams/' + A + '/modules', { schedules: true, metrics: true });
    await W.admin.put('/api/admin/teams/' + A + '/modules', { module: 'builds', on: true });
    assert.deepEqual((await W.tay.get(sh('lani'))).json.modules.map((m) => m.id), ['notes', 'dnotes', 'bulletin', 'schedules', 'metrics', 'today', 'attendance', 'checklist', 'crosstrain', 'builds', 'oneones', 'practice']);
    const sb = '/api/teams/' + A + '/schedule', wk = (() => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('en-CA'); })();
    // schedules
    assert.equal((await W.lani.get(sb + '?week=' + wk)).json.role, 'agent', 'without it: their own week');
    await set({ schedules: { level: 'read' } });
    const r1 = (await W.lani.get(sb + '?week=' + wk)).json; assert.equal(r1.role, 'shadow'); assert.equal(r1.canPlan, false); assert.ok(r1.agents);
    const dayB = { userId: W.ids.jake, day: today, start: 480, end: 960, blocks: [] };
    assert.equal((await W.lani.put(sb + '/day', dayB)).status, 403);
    await set({ schedules: { level: 'write', drafts: true } });
    assert.equal((await W.lani.put(sb + '/day', dayB)).status, 200);
    assert.equal((await W.lani.post(sb + '/publish', { week: wk })).status, 403, 'drafts first: the manager publishes');
    assert.equal((await W.lani.put(sb + '/tz', { tz: 'America/New_York' })).status, 403, 'never the schedule’s settings');
    assert.ok((await W.tay.get('/api/shadow/review')).json.drafts.some((d) => d.kind === 'schedule' && d.week === wk));
    assert.equal((await W.tay.post(sb + '/publish', { week: wk })).status, 200);
    assert.ok(!(await W.tay.get('/api/shadow/review')).json.drafts.some((d) => d.kind === 'schedule'), 'publishing settles it');
    await set({ schedules: { level: 'write', drafts: false } });
    assert.equal((await W.lani.put(sb + '/day', { ...dayB, start: 540 })).status, 200);
    assert.equal((await W.lani.post(sb + '/publish', { week: wk })).status, 200, 'direct: the shadow publishes');
    // metrics: own team only, Read reads, Read-write imports
    const mb = '/api/teams/' + A + '/metrics';
    assert.equal((await W.lani.get(mb)).status, 403);
    await set({ metrics: { level: 'read' } });
    const m1 = (await W.lani.get(mb)).json; assert.equal(m1.role, 'shadow'); assert.equal(m1.canImport, false);
    assert.equal((await W.lani.post(mb + '/preview', { files: [{ name: 'x.csv', text: 'a' }] })).status, 403);
    assert.deepEqual((await W.lani.get('/api/metrics')).json.teams.map((x) => [x.id, x.dept]), [[A, null]], 'no department view');
    await set({ metrics: { level: 'write' } });
    assert.notEqual((await W.lani.post(mb + '/preview', { files: [{ name: 'x.csv', text: 'a' }] })).status, 403);
    assert.equal((await W.jake.get(mb)).status, 403, 'other agents still never see it');
    // the Today board: the lead's view; Read-write changes settings, never anyone's status
    const stb = '/api/teams/' + A + '/status';
    assert.equal((await W.lani.get(stb + '/settings')).status, 403);
    await set({ today: { level: 'read' } });
    assert.equal((await W.lani.get(stb)).json.canHistory, true);
    assert.equal((await W.lani.get(stb + '/settings')).json.canEdit, false);
    assert.equal((await W.lani.put(stb + '/options', { breakLimit: 20 })).status, 403);
    assert.ok((await W.lani.get('/api/status/teams')).json.teams.find((x) => x.id === A).shadow);
    assert.equal((await W.lani.get(sb + '?lead=1&week=' + wk)).json.role, 'shadow', 'Today reads the lead’s week');
    assert.equal((await W.lani.get(sb + '?week=' + wk)).json.role, 'agent', 'but My schedule stays theirs');
    await set({ today: { level: 'write' } });
    assert.equal((await W.lani.put(stb + '/options', { breakLimit: 20 })).status, 200);
    const tid = (await W.lani.post(stb + '/types', { name: 'Email', color: '#2F5BEA' })).json.id;
    assert.equal((await W.lani.patch(stb + '/types/' + tid, { retired: true })).status, 403, 'retiring moves people off it: the manager’s call');
    // builds: Read sees every build, Read-write reassigns
    const bb = '/api/teams/' + A + '/builds', typeId = (await W.jake.get(bb)).json.types[0].id;
    const b1 = (await W.jake.post(bb, { site: 'https://acme.example.com', typeId })).json.id;
    assert.equal((await W.lani.get(bb)).json.builds.length, 0, 'without it: their own builds only');
    await set({ builds: { level: 'read' } });
    assert.deepEqual((await W.lani.get(bb)).json.builds.map((x) => x.id), [b1]);
    assert.equal((await W.lani.get(bb + '/dashboard')).status, 200);
    assert.equal((await W.lani.post(bb + '/' + b1 + '/reassign', { toId: W.ids.lani })).status, 403);
    await set({ builds: { level: 'write' } });
    assert.equal((await W.lani.post(bb + '/' + b1 + '/reassign', { toId: W.ids.lani })).status, 200);
    assert.equal((await W.lani.put(bb + '/options', { requireZip: false })).status, 403, 'never the settings');
  });

  await t.test('1x1s: the teammate lets them in, for a while, and can stop it', async () => {
    const th = (await W.tay.post('/api/oneones', { agentId: W.ids.jake })).json.id;
    await W.tay.put('/api/oneones/' + th + '/day', { date: today, html: '<p>Private goals</p>', version: 0 });
    await set({});
    assert.equal((await W.lani.get('/api/oneones/' + th)).status, 403);
    assert.deepEqual((await W.jake.get('/api/oneones/' + th + '/shadow')).json.offer, [], 'no offer while the manager has 1x1s off');
    await set({ oneones: { level: 'write' } });
    // nothing is offered until the manager asks this agent
    assert.deepEqual((await W.jake.get('/api/oneones/' + th + '/shadow')).json.offer, [], 'not visible all the time any more');
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow', { shadowId: W.ids.lani, days: 7 })).status, 400, 'not without a request');
    for (const c of [W.jake, W.lani, W.dina, W.admin, W.max]) assert.ok([403, 200].includes((await c.post('/api/oneones/' + th + '/shadow-ask', { shadowId: W.ids.lani })).status) && (await W.jake.get('/api/oneones/' + th + '/shadow')).json.offer.length === 0, 'only the 1x1’s manager asks');
    assert.deepEqual((await W.tay.get('/api/oneones/' + th + '/shadow-ask')).json.shadows.map((x) => [x.name, x.state, x.canAsk]), [['Lani K', 'none', true]]);
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: W.ids.olive })).status, 400);
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: W.ids.lani })).json.shadow.state, 'asked');
    assert.deepEqual((await W.jake.get('/api/oneones/asks')).json.asks.map((x) => [x.thread, x.by, x.shadow]), [[th, 'Tay Rivers', 'Lani K']]); assert.deepEqual((await W.lani.get('/api/oneones/asks')).json.asks, []);
    // the agent says no: nobody gets in, and the manager waits a week to ask again
    assert.equal((await W.lani.post('/api/oneones/' + th + '/shadow/decline', { shadowId: W.ids.lani })).status, 403);
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow/decline', { shadowId: W.ids.lani })).status, 200);
    assert.deepEqual((await W.jake.get('/api/oneones/' + th + '/shadow')).json.offer, []); assert.deepEqual((await W.jake.get('/api/oneones/asks')).json.asks, []);
    const no = (await W.tay.get('/api/oneones/' + th + '/shadow-ask')).json.shadows[0]; assert.deepEqual([no.state, no.canAsk, !!no.again], ['no', false, true]);
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: W.ids.lani })).status, 400);
    { const { DatabaseSync } = require('node:sqlite'), d = new DatabaseSync(require('node:path').join(srv.dir, 'crewdesk.db')); d.prepare('UPDATE oneone_asks SET answered_at=answered_at-?').run(8 * 86400e3); d.close(); }
    // a week on: ask, withdraw, ask again
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: W.ids.lani })).json.shadow.state, 'asked');
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: W.ids.lani, withdraw: true })).json.shadow.state, 'none'); assert.deepEqual((await W.jake.get('/api/oneones/asks')).json.asks, []);
    await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: W.ids.lani });
    const o = (await W.jake.get('/api/oneones/' + th + '/shadow')).json; assert.deepEqual(o.offer.map((x) => [x.name, x.by]), [['Lani K', 'Tay Rivers']]);
    assert.equal((await W.lani.get('/api/oneones/' + th)).status, 403, 'still closed until Jake says so');
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow', { shadowId: W.ids.lani, days: 7 })).status, 403, 'only the agent chooses');
    assert.equal((await W.lani.post('/api/oneones/' + th + '/shadow', { shadowId: W.ids.lani, days: 7 })).status, 403);
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow', { shadowId: W.ids.olive, days: 7 })).status, 400);
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow', { shadowId: W.ids.lani, days: 3 })).status, 400);
    const g = (await W.jake.post('/api/oneones/' + th + '/shadow', { shadowId: W.ids.lani, days: 7 })).json.grant;
    const v = (await W.lani.get('/api/oneones/' + th)).json; assert.equal(v.thread.role, 'shadow'); assert.match(v.entries[0].html, /Private goals/);
    assert.ok((await W.lani.get('/api/oneones')).json.threads.some((x) => x.id === th && x.role === 'shadow'));
    const w = await W.lani.put('/api/oneones/' + th + '/day', { date: today, html: '<p>Private goals</p><p>Added by shadow</p>', version: v.entries[0].version });
    assert.equal(w.status, 200); assert.deepEqual(w.json.entry.shadows, ['Lani K']);
    assert.equal((await W.lani.post('/api/oneones/' + th + '/followups', { text: 'Check in Friday' })).status, 200);
    assert.equal((await W.lani.del('/api/oneones/' + th)).status, 403, 'never deletes the 1x1');
    assert.equal((await W.lani.post('/api/oneones/' + th + '/import', { entries: [{ date: today, html: '<p>x</p>' }] })).status, 403);
    assert.equal((await W.dina.get('/api/oneones/' + th)).json.entries[0].shadows[0], 'Lani K', 'the director still reads it, labeled');
    assert.equal((await W.admin.get('/api/oneones/' + th)).status, 403);
    assert.equal((await W.olive.get('/api/oneones/' + th)).status, 403);
    // Jake stops it, then Undo, then the manager turns 1x1s off: every grant ends
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow/stop', { grantId: g.id })).status, 200);
    assert.equal((await W.lani.get('/api/oneones/' + th)).status, 403);
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow/stop', { grantId: g.id, undo: true })).status, 200);
    assert.equal((await W.lani.get('/api/oneones/' + th)).status, 200);
    await set({});
    assert.equal((await W.lani.get('/api/oneones/' + th)).status, 403);
    await set({ oneones: { level: 'write' } });
    assert.equal((await W.lani.get('/api/oneones/' + th)).status, 403, 'turning 1x1s back on doesn’t reopen anything');
    // the audit log never holds 1x1 text
    const log = JSON.stringify(auditRows());
    assert.ok(/oneone.shadow_granted/.test(log) && !/Private goals|Added by shadow|Check in Friday/.test(log), 'the audit log holds the action, never the text');
  });

  await t.test('practice 1x1s: only the shadow, then the manager once it’s sent; never the director', async () => {
    assert.equal((await W.lani.post('/api/practice', { html: '<p>x</p>' })).status, 403, 'off');
    await set({ practice: { level: 'write' } });
    assert.equal((await W.lani.post('/api/practice', { html: '<p>x</p>', aboutId: W.ids.olive })).status, 400, 'a teammate or a made-up situation');
    const id = (await W.lani.post('/api/practice', { title: 'Weekly', html: '<p>Practice goals for Jake</p>', aboutId: W.ids.jake })).json.id;
    for (const c of [W.tay, W.jake, W.dina, W.admin, W.max]) assert.equal((await c.get('/api/practice/' + id)).status, 403, 'a draft is the shadow’s alone');
    assert.equal((await W.lani.post('/api/practice/' + id + '/submit')).status, 200);
    assert.equal((await W.tay.get('/api/practice/' + id)).json.lead, true);
    assert.deepEqual((await W.tay.get('/api/shadow/review')).json.practice.map((p) => p.id), [id]);
    for (const c of [W.jake, W.dina, W.admin, W.max]) assert.equal((await c.get('/api/practice/' + id)).status, 403);
    assert.equal((await W.jake.post('/api/practice/' + id + '/feedback', { feedback: 'x' })).status, 403);
    assert.equal((await W.tay.post('/api/practice/' + id + '/feedback', { feedback: 'Good structure' })).status, 200);
    assert.equal((await W.lani.get('/api/shadow/mine')).json.practice.feedback[0].feedback, 'Good structure');
    assert.equal((await W.tay.get('/api/shadow/review')).json.practice.length, 0);
    assert.equal((await W.lani.get('/api/practice/' + id)).json.practice.feedback, 'Good structure');
    assert.equal((await W.lani.get('/api/shadow/mine')).json.practice.feedback.length, 0, 'seen');
    const log = JSON.stringify(auditRows());
    assert.ok(/shadow.practice_submitted/.test(log) && !/Practice goals|Good structure|Weekly/.test(log), 'never in the audit log');
  });

  await t.test('a practice 1x1 has its own CARE review: the shadow’s, then the manager’s to read; never the teammate’s, never an average', async () => {
    const id = (await W.lani.post('/api/practice', { title: 'Call practice', html: '<p>Notes</p><p><span class="stat stat-ch-email">Email <b>12</b> · 2.4 a day</span></p>', aboutId: W.ids.jake })).json.id, care = '/api/practice/' + id + '/care';
    assert.match((await W.lani.get('/api/practice/' + id)).json.practice.html, /stat-ch-email/, 'the Week’s numbers pills are kept');
    const body = (lv, extra) => ({ kind: 'call', account: 'https://crm.example/acct/9', letters: Object.fromEntries(['c', 'a', 'r', 'e'].map((k, i) => [k, { level: lv[i], picked: [0], comment: 'Practice comment ' + k }])), ...extra });
    for (const c of [W.tay, W.jake, W.dina, W.admin, W.max]) { assert.equal((await c.get(care)).status, 403); assert.equal((await c.put(care, body([3, 3, 3, 3], { done: true }))).status, 403); }
    const g = (await W.lani.get(care)).json; assert.equal(g.review, null); assert.equal(g.rubrics.call.body.letters.length, 4); assert.ok(g.rubrics.email);
    assert.equal((await W.lani.put(care, body([3, 2, null, 1], { done: true }))).status, 400, 'every letter first');
    const d = (await W.lani.put(care, body([3, 2, null, 1]))).json.review; assert.equal(d.draft, true); assert.equal(d.final, null);
    await W.lani.post('/api/practice/' + id + '/submit');
    assert.equal((await W.tay.get('/api/practice/' + id)).json.practice.care, null, 'a draft review isn’t sent along');
    const r = (await W.lani.put(care, body([3, 2, 2, 1], { done: true }))).json.review; assert.equal(r.final, 2); assert.equal(r.letters[0].comment, 'Practice comment c');
    assert.equal((await W.tay.get('/api/practice/' + id)).json.practice.care.final, 2, 'the manager reads it with the practice 1x1');
    assert.equal((await W.tay.put(care, body([0, 0, 0, 0], { done: true }))).status, 403, 'and can’t change it');
    // it is practice: nothing in Jake's real 1x1, nothing in the team's CARE average
    const th = (await W.tay.post('/api/oneones', { agentId: W.ids.jake })).json.id;
    assert.ok(!JSON.stringify((await W.jake.get('/api/oneones/' + th)).json).includes('Practice comment'));
    assert.deepEqual((await W.tay.get('/api/teams/' + W.teams.A + '/care')).json.avg, {});
    assert.equal((await W.lani.del(care)).status, 200); assert.equal((await W.lani.get('/api/practice/' + id)).json.practice.care, null);
    assert.equal((await W.lani.post(care + '/restore')).json.review.final, 2);
    await set({ practice: { level: 'off' } }); assert.equal((await W.lani.put(care, body([1, 1, 1, 1], { done: true }))).status, 403, 'off with practice 1x1s'); await set({ practice: { level: 'write' } });
    assert.ok(!/Practice comment|crm\.example/.test(JSON.stringify(auditRows())), 'never in the audit log');
  });

  await t.test('turning it off, and an end date, take effect at once; what they wrote stays labeled', async () => {
    const before = (await W.tay.get(sh('lani'))).json;
    const r = await W.tay.put(sh('lani'), { on: false, mods: {} }); assert.equal(r.status, 200); assert.equal(r.json.before.on, true);
    assert.equal(await mine(), null);
    assert.equal((await W.lani.get('/api/teams/' + A)).status, 403);
    assert.deepEqual((await W.jake.get('/api/teams/' + A + '/notes')).json.notes[0].shadows, ['Lani K'], 'the label stays');
    assert.equal((await W.dina.get('/api/teams/' + A)).json.shadows.length, 0, 'no chip');
    await W.tay.put(sh('lani'), { on: true, ends: today, mods: { attendance: { level: 'read' } } });
    assert.equal((await W.lani.get('/api/teams/' + A)).status, 200, 'through the end date');
    assert.ok((await W.tay.get('/api/shadow/review')).json.ending.some((e) => e.name === 'Lani K'), 'the manager is reminded');
    assert.ok(before.modules.length);
    // moving to another team ends it too: shadowing is on the home team
    await W.admin.post('/api/people/' + W.ids.laniPerson + '/move', { teamId: B });
    assert.equal(await mine(), null);
  });
});
