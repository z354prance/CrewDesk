'use strict';
// CARE reviews: a scored call, email, chat, ticket or website review inside an agent's 1x1. The 1x1 rule decides who sees one (the two people,
// the director read-only, a shadow the agent let in; never admins); the department's leads edit the rubrics.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

test('CARE reviews', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, A = W.teams.A, D = W.dept, today = day(0);
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, base = '/api/oneones/' + th + '/care';
  const all = (lv, extra = {}) => ({ date: today, kind: 'call', account: 'https://accounts.example.com/acct/1', noted: day(-3), done: true,
    letters: { c: { level: lv[0], picked: [0, 2, 99], comment: 'Great opening.' }, a: { level: lv[1], picked: [1] }, r: { level: lv[2], comment: 'Mention the renewal.' }, e: { level: lv[3] } }, ...extra });
  const thread = async (c) => (await c.get('/api/oneones/' + th)).json;

  await t.test('the guide gets both rubrics; the starting rubric is the crew’s own', async () => {
    const g = (await W.tay.get(base + '?date=' + today)).json;
    assert.equal(g.review, null); assert.equal(g.canRubric, true);
    assert.deepEqual(g.rubrics.call.body.letters.map((l) => l.key), ['c', 'a', 'r', 'e']);
    assert.deepEqual(g.rubrics.call.body.levels, ['Not at all', 'Transactional', 'Personable', 'Memorable']);
    assert.deepEqual(g.rubrics.email.body.levels, ['Not at all', 'Almost', 'Yes', 'Definitely']);
    assert.equal(g.rubrics.call.body.letters[0].items.length, 4); assert.equal(g.rubrics.call.version, 1);
    assert.equal(g.rubrics.call.body.tips.length, 4);
    // five rubrics: Call, Email, Chat, ATSR (tickets) and Website (builds)
    assert.deepEqual(Object.keys(g.rubrics).sort(), ['atsr', 'call', 'chat', 'email', 'website']);
    assert.deepEqual(g.rubrics.atsr.body.letters.map((l) => l.name), ['Communication', 'Accuracy', 'Resolution & ticket completion', 'Everything else']);
    assert.deepEqual(g.rubrics.atsr.body.levels, ['Not at all', 'Needs improvement', 'Acceptable', 'Excellent']);
    assert.equal(g.rubrics.chat.body.letters[0].name, 'Care about helping the client');
    assert.deepEqual(g.rubrics.website.body.letters.map((l) => l.name), ['Connect', 'Answer', 'Respond', 'Everything else']);
    for (const k of ['chat', 'atsr', 'website']) assert.equal(g.rubrics[k].version, 1);
    // the rubric page lists them all too
    const all5 = (await W.dina.get('/api/care/rubrics')).json;
    assert.ok(JSON.stringify(all5).includes('Resolution & ticket completion'));
  });

  await t.test('a chat, ticket or website review: its own rubric; pasted text for a chat or ticket, never a website', async () => {
    const d = day(-10);
    for (const kind of ['chat', 'atsr', 'website']) {
      const r = await W.tay.put(base, { ...all([2, 3, 2, 3]), date: d, kind, media: { link: 'https://tickets.example.com/' + kind, text: 'Hello there' } });
      assert.equal(r.status, 200, r.text); assert.equal(r.json.review.kind, kind); assert.equal(r.json.review.final, 2.5);
      assert.equal(r.json.review.media.link, 'https://tickets.example.com/' + kind);
      assert.equal(r.json.review.media.text, kind === 'website' ? undefined : 'Hello there');
      assert.equal((await thread(W.jake)).entries.find((e) => e.date === d).care.kind, kind, 'the agent reads it in the 1x1');
    }
    assert.equal((await W.tay.put(base, { ...all([2, 3, 2, 3]), date: d, kind: 'fax' })).status, 400);
    assert.equal((await W.admin.get(base + '?date=' + d)).status, 403, 'never admins');
    assert.equal((await W.tay.del(base + '?date=' + d)).status, 200);
  });

  await t.test('a draft can miss letters; finishing needs all four; the final score is the average', async () => {
    const d = await W.tay.put(base, all([3, null, 2, null], { done: false })); assert.equal(d.status, 200, d.text);
    assert.equal(d.json.review.draft, true); assert.equal(d.json.review.final, null);
    assert.match((await W.tay.put(base, all([3, null, 2, null]))).json.error, /Still to do: A, E/);
    assert.equal((await W.tay.put(base, all([3, 4, 2, 3]))).status, 400);
    assert.equal((await W.tay.put(base, all([3, 3, 2, 3], { account: 'javascript:alert(1)' }))).status, 400);
    assert.equal((await W.tay.put(base, all([3, 3, 2, 3], { kind: 'fax' }))).status, 400);
    assert.equal((await W.tay.put(base, all([3, 3, 2, 3], { noted: 'last week' }))).status, 400);
    assert.equal((await thread(W.jake)).entries.length, 0, 'the agent doesn’t see a draft');
    assert.equal((await thread(W.tay)).entries[0].care.draft, true, 'the writer does');
    const r = (await W.tay.put(base, all([3, 3, 2, 3]))).json.review;
    assert.equal(r.final, 2.75); assert.equal(r.draft, false); assert.equal(r.kind, 'call'); assert.equal(r.noted, day(-3));
    const c = r.letters[0]; assert.deepEqual([c.key, c.level, c.levelName, c.picked.length, c.comment], ['c', 3, 'Memorable', 2, 'Great opening.'], 'ticked lines are kept as wording; a bad index is dropped');
    assert.match(c.picked[0], /greeting/i);
  });

  await t.test('it shows in the 1x1 for the agent and the director, with or without notes that day', async () => {
    const e = (await thread(W.jake)).entries; assert.equal(e.length, 1); assert.equal(e[0].date, today); assert.equal(e[0].html, ''); assert.equal(e[0].care.final, 2.75);
    await W.tay.put('/api/oneones/' + th + '/day', { date: today, html: '<p>Wins this week</p>', version: 0 });
    const e2 = (await thread(W.jake)).entries; assert.equal(e2.length, 1); assert.match(e2[0].html, /Wins/); assert.equal(e2[0].care.letters.length, 4);
    assert.equal((await thread(W.dina)).entries[0].care.final, 2.75, 'the director reads it');
    for (const c of [W.jake, W.dina]) { assert.equal((await c.put(base, all([1, 1, 1, 1]))).status, 403, 'read-only'); assert.equal((await c.del(base + '?date=' + today)).status, 403); assert.equal((await c.get(base + '?date=' + today)).status, 403); }
  });

  await t.test('never admins, other agents, or managers outside the thread', async () => {
    for (const c of [W.admin, W.lani, W.max, W.olive]) {
      assert.equal((await c.get(base + '?date=' + today)).status, 403); assert.equal((await c.put(base, all([0, 0, 0, 0]))).status, 403);
      assert.equal((await c.del(base + '?date=' + today)).status, 403); assert.equal((await c.get(base + '/rubric?date=' + today)).status, 403);
      assert.equal((await c.post(base + '/restore', { date: today })).status, 403);
    }
    const log = JSON.stringify((await W.admin.get('/api/admin/audit')).json.history);
    assert.ok(!log.includes('care'), 'not in the admin’s activity log');
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'), { readOnly: true }); let rows; try { rows = db.prepare("SELECT detail FROM audit WHERE action LIKE 'oneone.care%'").all(); } finally { db.close(); }
    assert.ok(rows.length >= 1); assert.ok(!JSON.stringify(rows).match(/Great opening|accounts\.example/), 'the audit log never holds what a review says');
  });

  await t.test('the readable rubric: everyone in the 1x1, with the review’s scores', async () => {
    for (const c of [W.jake, W.tay, W.dina]) {
      const r = (await c.get(base + '/rubric?date=' + today)).json;
      assert.equal(r.kind, 'call'); assert.deepEqual(r.scores, { c: 3, a: 3, r: 2, e: 3 }); assert.equal(r.rubrics.call.body.letters.length, 4); assert.equal(r.rubrics.email.body.letters.length, 4);
      assert.equal(r.mine, c === W.jake);
    }
  });

  await t.test('the department’s leads edit the rubric; a finished review keeps its wording', async () => {
    const mine = (await W.tay.get('/api/care/rubrics')).json.depts; assert.deepEqual(mine.map((d) => d.id), [D]);
    const body = mine[0].call.body; body.letters[0].name = 'Care, really'; body.letters[0].items[3] = ['Only line now', '  '];
    const r = await W.tay.put('/api/care/rubrics', { dept: D, kind: 'call', body }); assert.equal(r.status, 200, r.text);
    assert.equal(r.json.rubric.version, 2); assert.deepEqual(r.json.rubric.body.letters[0].items[3], ['Only line now']);
    assert.equal((await W.tay.put('/api/care/rubrics', { dept: D, kind: 'call', body: r.json.rubric.body })).json.rubric.version, 2, 'nothing changed: no new version');
    assert.equal((await W.dina.put('/api/care/rubrics', { dept: D, kind: 'email', body: mine[0].email.body })).status, 200);
    body.letters[1].name = ''; assert.equal((await W.tay.put('/api/care/rubrics', { dept: D, kind: 'call', body })).status, 400);
    for (const c of [W.max, W.jake, W.lani, W.admin]) { if (c !== W.max) assert.deepEqual((await c.get('/api/care/rubrics')).json, { depts: [] }); else assert.ok(!(await c.get('/api/care/rubrics')).json.depts.some((d) => d.id === D)); assert.equal((await c.put('/api/care/rubrics', { dept: D, kind: 'call', body: mine[0].call.body })).status, 403); }
    const seen = (await W.jake.get(base + '/rubric?date=' + today)).json;
    assert.equal(seen.rubrics.call.version, 1, 'the version it was scored with'); assert.equal(seen.rubrics.call.newer, true);
    assert.match((await thread(W.jake)).entries[0].care.letters[0].picked[0], /greeting/i);
    // editing that review keeps its rubric; a new day uses the new one
    const g = (await W.tay.get(base + '?date=' + today)).json; assert.equal(g.rubrics.call.version, 1);
    assert.equal((await W.tay.get(base + '?date=' + day(-7))).json.rubrics.call.version, 2);
    const older = (await W.tay.put(base, all([2, 2, 2, 3], { date: day(-7), letters: { c: { level: 3, picked: [0] }, a: { level: 2 }, r: { level: 2 }, e: { level: 3 } } }))).json.review;
    assert.deepEqual(older.letters[0].picked, ['Only line now']); assert.equal(older.letters[0].name, 'Care, really');
  });

  await t.test('the scores can be renamed; a team outside a department keeps its own rubric', async () => {
    const mine = (await W.tay.get('/api/care/rubrics')).json.depts[0], body = mine.call.body;
    body.levels = ['Missed', 'Okay', 'Good', '  Great  '];
    const r = await W.tay.put('/api/care/rubrics', { dept: D, kind: 'call', body }); assert.equal(r.status, 200, r.text); assert.deepEqual(r.json.rubric.body.levels, ['Missed', 'Okay', 'Good', 'Great']);
    body.levels = ['Missed', '', 'Good', 'Great']; assert.equal((await W.tay.put('/api/care/rubrics', { dept: D, kind: 'call', body })).status, 400);
    const nd = (await W.tay.put(base, all([3, 3, 3, 3], { date: day(-9) }))).json.review; assert.equal(nd.letters[0].levelName, 'Great');
    assert.equal((await W.tay.del(base + '?date=' + day(-9))).status, 200);
    // Max's team B is in no department: he edits its own copy, and nobody else's
    const mx = (await W.max.get('/api/care/rubrics')).json.depts; assert.deepEqual(mx.map((d) => [d.id, d.team]), [[-W.teams.B, true]]);
    const mb = mx[0].email.body; mb.letters[3].question = 'Was everything else right?';
    const ok = await W.max.put('/api/care/rubrics', { dept: -W.teams.B, kind: 'email', body: mb }); assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.rubric.version, 2);
    assert.equal((await W.tay.put('/api/care/rubrics', { dept: -W.teams.B, kind: 'email', body: mb })).status, 403);
    assert.equal((await W.max.put('/api/care/rubrics', { dept: D, kind: 'email', body: mb })).status, 403);
    assert.equal((await W.max.put('/api/care/rubrics', { dept: 0, kind: 'email', body: mb })).status, 403);
    const oth = (await W.max.post('/api/oneones', { agentId: I.olive })).json.id;
    assert.equal((await W.max.get('/api/oneones/' + oth + '/care?date=' + today)).json.rubrics.email.body.letters[3].question, 'Was everything else right?');
    assert.equal((await W.max.get('/api/oneones/' + oth + '/care?date=' + today)).json.canRubric, true);
  });

  await t.test('a finished review on a day the agent already read shows as new; the thread shows this month’s average', async () => {
    const before = (await thread(W.jake)).entries.find((x) => x.date === today); await W.jake.post('/api/oneones/' + th + '/seen', { ids: [before.id] });
    assert.equal((await thread(W.jake)).entries.find((x) => x.date === today).unseen, false);
    const r = await W.tay.put(base, all([3, 3, 2, 3])); assert.equal(r.json.entryVersion, before.version + 1);
    const after = (await thread(W.jake)).entries.find((x) => x.date === today); assert.equal(after.unseen, true, 'new for the agent'); assert.equal(after.version, before.version + 1);
    assert.equal((await thread(W.tay)).entries.find((x) => x.date === today).unseen, false, 'not for whoever wrote it');
    assert.equal((await W.tay.put(base, all([3, 3, 2, 3], { done: false }))).json.entryVersion, after.version, 'a draft changes nothing');
    await W.tay.put(base, all([3, 3, 2, 3]));
    const m = (await thread(W.jake)).care; assert.ok(m && m.n >= 1 && m.avg > 0, JSON.stringify(m));
    assert.deepEqual((await thread(W.dina)).care, m);
    const mine = (await W.jake.get('/api/oneones/mine')).json.threads.find((x) => x.id === th); assert.deepEqual(mine.care, m);
  });

  await t.test('remove, Undo, and moving the day', async () => {
    assert.equal((await W.tay.del(base + '?date=' + day(-7))).status, 200);
    assert.equal((await thread(W.jake)).entries.length, 1);
    assert.equal((await W.tay.post(base + '/restore', { date: day(-7) })).json.review.final, 2.5);
    assert.equal((await thread(W.jake)).entries.length, 2);
    const e = (await thread(W.tay)).entries.find((x) => x.date === today);
    assert.equal((await W.tay.post('/api/oneones/' + th + '/move', { from: today, to: day(-1), version: e.version })).status, 200);
    const after = (await thread(W.jake)).entries.find((x) => x.date === day(-1)); assert.equal(after.care.final, 2.75, 'the review goes with its notes');
    assert.equal((await W.tay.post('/api/oneones/' + th + '/move', { from: day(-1), to: today, version: after.version })).status, 200);
  });

  await t.test('Team overview: this month’s average, only for who can read the 1x1', async () => {
    const m = (await W.tay.get('/api/teams/' + A + '/care')).json; assert.equal(m.month, today.slice(0, 7));
    const mine = Object.values(m.avg); assert.ok(mine.length === 1 && mine[0].n >= 1, JSON.stringify(m));
    const want = today.slice(0, 7) === day(-7).slice(0, 7) ? 2.6 : 2.8; assert.equal(m.avg[I.jakePerson].avg, want);
    assert.deepEqual((await W.dina.get('/api/teams/' + A + '/care')).json.avg, m.avg, 'the director');
    for (const c of [W.max, W.jake, W.lani, W.admin]) assert.deepEqual((await c.get('/api/teams/' + A + '/care')).json.avg, {});
    // the column is off until it's ticked under Columns, and that choice is kept on the account
    assert.equal((await W.tay.get('/api/me')).json.user.prefs.att?.care, undefined);
    assert.equal((await W.tay.put('/api/me/prefs', { att: { care: true } })).json.prefs.att.care, true);
    assert.equal((await W.tay.put('/api/me/prefs', { att: { care: false } })).json.prefs.att.care, undefined);
    // a manager the team is fully shared with reads attendance, not 1x1s
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: D });
    assert.equal((await W.tay.post('/api/teams/' + A + '/shares', { userId: I.max, level: 'full' })).status, 200);
    assert.deepEqual((await W.max.get('/api/teams/' + A + '/care')).json.avg, {});
    await W.tay.del('/api/teams/' + A + '/shares/' + I.max); await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: null });
  });

  await t.test('a shadow the agent let in writes a review, labeled', async () => {
    await W.tay.put('/api/teams/' + A + '/shadow/' + I.lani, { on: true, mods: { oneones: { level: 'write' } } });
    assert.equal((await W.lani.put(base, all([1, 1, 1, 1], { date: day(-2) }))).status, 403, 'not until Jake says so');
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: I.lani })).status, 200);   // the manager asks; the agent says yes
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow', { shadowId: I.lani, days: 7 })).status, 200);
    const r = await W.lani.put(base, all([2, 2, 2, 2], { date: day(-2) })); assert.equal(r.status, 200, r.text); assert.equal(r.json.review.shadow, true);
    assert.equal((await thread(W.jake)).entries.find((x) => x.date === day(-2)).care.shadow, true);
    assert.equal((await W.tay.put(base, all([2, 2, 2, 3], { date: day(-2) }))).json.review.shadow, true, 'stays labeled after the manager edits it');
    assert.equal((await W.lani.put('/api/care/rubrics', { dept: D, kind: 'call', body: {} })).status, 403, 'never the rubric');
  });

  await t.test('not in a director’s 1x1 with a manager; gone with the 1x1', async () => {
    const dth = (await W.dina.post('/api/oneones', { agentId: I.tay })).json.id;
    assert.equal((await W.dina.put('/api/oneones/' + dth + '/care', all([3, 3, 3, 3]))).status, 400);
    assert.equal((await W.tay.del('/api/oneones/' + th)).status, 200);
    const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db'), { readOnly: true }); let n; try { n = db.prepare('SELECT COUNT(*) c FROM care_reviews').get().c; } finally { db.close(); }
    assert.equal(n, 0);
  });
});

test('a finished CARE review counts as holding the 1x1', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids;
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, last = async (c) => ((await c.get('/api/oneones')).json.threads.find((x) => x.id === th) || {}).last;
  const body = (date, done) => ({ date, kind: 'call', done, letters: { c: { level: 3 }, a: { level: 2 }, r: { level: 2 }, e: { level: 3 } } });
  assert.equal(await last(W.tay), null);
  await W.tay.put('/api/oneones/' + th + '/care', body(day(-2), false)); assert.equal(await last(W.tay), null, 'a draft doesn’t count');
  await W.tay.put('/api/oneones/' + th + '/care', body(day(-2), true)); assert.equal(await last(W.tay), day(-2), 'a finished review does, with no notes that day');
  assert.equal(await last(W.jake), day(-2)); assert.equal((await W.dina.get('/api/oneones')).status, 200);
  await W.tay.put('/api/oneones/' + th + '/day', { date: day(-5), html: '<p>Older notes</p>', version: 0 }); assert.equal(await last(W.tay), day(-2), 'the later of the two');
  await W.tay.put('/api/oneones/' + th + '/day', { date: day(-1), html: '<p>Newer notes</p>', version: 0 }); assert.equal(await last(W.tay), day(-1));
  await W.tay.del('/api/oneones/' + th + '/care?date=' + day(-2)); const e = (await W.tay.get('/api/oneones/' + th)).json.entries.find((x) => x.date === day(-1)); await W.tay.del('/api/oneones/' + th + '/entries/' + e.id);
  assert.equal(await last(W.tay), day(-5), 'a removed review stops counting');
});
