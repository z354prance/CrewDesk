'use strict';
// CARE reviews carry the call or email itself, and a manager can ask the agent to score it first (self-review, decided
// Nov 24). Until the agent finishes, the agent sees which call it was and nothing of the manager's scores; once they
// finish, both are final and everyone who reads the 1x1 sees them side by side. Only the manager's score counts.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, seed, day } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([36, 8, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(2100, 7)]);

test('CARE: the call or email, and the agent’s own score', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), I = W.ids, today = day(0), yday = day(-1);
  const th = (await W.tay.post('/api/oneones', { agentId: I.jake })).json.id, other = (await W.tay.post('/api/oneones', { agentId: I.lani })).json.id;
  const base = '/api/oneones/' + th + '/care';
  const sql = (s, ...a) => { const db = new DatabaseSync(path.join(srv.dir, 'crewdesk.db')); try { return db.prepare(s).all(...a); } finally { db.close(); } };
  const sendAudio = async (c, id) => { const r = await fetch(srv.url + '/api/oneones/' + id + '/audio', { method: 'POST', headers: { cookie: c.cookie, 'X-Requested-With': 'AbsenceTracker', 'Content-Type': 'application/octet-stream' }, body: WAV }); return (await r.json()).url; };
  const review = (date, kind, lv, extra = {}) => ({ date, kind, account: 'https://accounts.example.com/acct/7', noted: day(-2), done: true,
    letters: { c: { level: lv[0], comment: 'Warm greeting.' }, a: { level: lv[1] }, r: { level: lv[2], comment: 'Mention the renewal.' }, e: { level: lv[3] } }, ...extra });
  const entryOf = async (c, date) => (await c.get('/api/oneones/' + th)).json.entries.find((e) => e.date === date);

  let audio, shot;
  await t.test('a call keeps its recording or link; an email its link, pasted text and screenshots', async () => {
    audio = await sendAudio(W.tay, th);
    const otherAudio = await sendAudio(W.tay, other);
    shot = (await W.tay.post('/api/oneones/' + th + '/images', { data: PNG })).json.url;
    assert.equal((await W.tay.put(base, review(yday, 'call', [3, 2, 2, 3], { media: { audio: otherAudio } }))).status, 400, 'a recording from another 1x1');
    assert.equal((await W.tay.put(base, review(yday, 'call', [3, 2, 2, 3], { media: { link: 'javascript:alert(1)' } }))).status, 400, 'a link must be a web address');
    const r = await W.tay.put(base, review(yday, 'call', [3, 2, 2, 3], { media: { audio, link: 'https://calls.example.com/rec/55', text: 'not for a call' } }));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.review.media.audio.url, audio); assert.ok(r.json.review.media.audio.until > Date.now()); assert.equal(r.json.review.media.link, 'https://calls.example.com/rec/55');
    assert.equal(r.json.review.media.text, undefined, 'pasted text is for emails');
    // an email on another day: the text and screenshots
    const e = await W.tay.put(base, review(day(-3), 'email', [2, 2, 3, 3], { media: { text: 'Hi Jordan,\nThe refund is on its way.', shots: [shot] } }));
    assert.equal(e.status, 200, e.text); assert.deepEqual(e.json.review.media.shots, [shot]); assert.match(e.json.review.media.text, /refund/);
    assert.equal((await W.tay.put(base, review(day(-3), 'email', [2, 2, 3, 3], { media: { shots: ['/api/oneones/' + other + '/images/1'] } }))).status, 400, 'a screenshot from another 1x1');
    // the agent and the director read them; never another agent, another manager or an admin
    assert.equal((await entryOf(W.jake, day(-3))).care.media.text, 'Hi Jordan,\nThe refund is on its way.');
    assert.equal((await entryOf(W.dina, yday)).care.media.audio.url, audio);
    for (const c of [W.lani, W.max, W.admin]) assert.equal((await c.get('/api/oneones/' + th)).status, 403);
    // the screenshot is kept while the review uses it, through the picture clean-up
    sql('UPDATE note_images SET created_at=created_at-?', 30 * 86400e3);
    assert.equal((await W.admin.post('/api/admin/storage/cleanup')).status, 200);
    assert.equal((await fetch(srv.url + shot, { headers: { cookie: W.jake.cookie } })).status, 200, 'still there: the review uses it');
    // nothing it says is in the audit log
    assert.ok(!sql("SELECT detail FROM audit WHERE action LIKE 'oneone.care%'").some((a) => /refund|Jordan|calls\.example/.test(a.detail)));
  });

  await t.test('asked to score it first, the agent sees which call it was and nothing of the manager’s', async () => {
    const r = await W.tay.put(base, review(today, 'call', [3, 1, 2, 3], { ask: true, media: { link: 'https://calls.example.com/rec/56' } }));
    assert.equal(r.status, 200, r.text); assert.equal(r.json.review.self.open, true); assert.equal(r.json.review.self.agent, 'Jake P');
    const c = (await entryOf(W.jake, today)).care;
    assert.equal(c.pending, true); assert.equal(c.media.link, 'https://calls.example.com/rec/56');
    for (const k of ['letters', 'final', 'by', 'draft']) assert.equal(c[k], undefined, k + ' isn’t shown');
    assert.ok(!/Warm greeting|renewal/.test(JSON.stringify(c)), 'no comments either');
    // nor through this month's line or the rubric page
    const mine = (await W.jake.get('/api/oneones/mine')).json.threads.find((x) => x.id === th), mgr = (await W.tay.get('/api/oneones/' + th)).json.care;
    assert.equal(mgr.n, mine.care ? mine.care.n + 1 : 1, 'the agent’s month line leaves it out');
    assert.deepEqual((await W.jake.get(base + '/rubric?date=' + today)).json.scores, {});
    assert.equal((await W.tay.get(base + '/rubric?date=' + today)).json.scores.c, 3);
    // the manager and the director see it waiting; the agent can't use the manager's routes
    assert.equal((await entryOf(W.dina, today)).care.self.open, true); assert.equal((await entryOf(W.dina, today)).care.final, 2.25);
    assert.equal((await W.jake.get(base + '?date=' + today)).status, 403);
    assert.equal((await W.jake.put(base, review(today, 'call', [3, 3, 3, 3]))).status, 403);
    // the self-review routes are the agent's alone
    for (const c2 of [W.tay, W.dina, W.lani, W.admin]) assert.ok([400, 403].includes((await c2.get(base + '/self?date=' + today)).status));
    const g = (await W.jake.get(base + '/self?date=' + today)).json;
    assert.equal(g.rubric.kind, 'call'); assert.equal(g.review.pending, true);
  });

  await t.test('the agent saves as they go, then finishes; both are final and shown side by side', async () => {
    const draft = await W.jake.put(base + '/self', { date: today, letters: { c: { level: 2, comment: 'I was friendly.' } } });
    assert.equal(draft.status, 200, draft.text); assert.equal((await entryOf(W.tay, today)).care.self.done, false, 'a draft is the agent’s');
    assert.ok(!JSON.stringify((await entryOf(W.tay, today)).care).includes('I was friendly'), 'the manager doesn’t see the draft');
    assert.match((await W.jake.put(base + '/self', { date: today, done: true, letters: { c: { level: 2 } } })).json.error, /Still to do/);
    // the manager can still change theirs while waiting (and the agent's draft stays)
    assert.equal((await W.tay.put(base, review(today, 'call', [3, 2, 2, 3], { ask: true }))).status, 200);
    const fin = await W.jake.put(base + '/self', { date: today, done: true, letters: { c: { level: 2, comment: 'I was friendly.' }, a: { level: 3 }, r: { level: 1, comment: 'Forgot the renewal.' }, e: { level: 3 } } });
    assert.equal(fin.status, 200, fin.text);
    for (const [who, c] of [['the agent', W.jake], ['the manager', W.tay], ['the director', W.dina]]) {
      const x = (await entryOf(c, today)).care; assert.equal(x.self.done, true, who); assert.equal(x.self.final, 2.25, who); assert.equal(x.final, 2.5, who); assert.equal(x.letters.length, 4, who);
      assert.equal(x.self.letters[0].comment, 'I was friendly.', who);
    }
    // nothing changes now: not the agent's, not the manager's
    assert.equal((await W.jake.put(base + '/self', { date: today, done: true, letters: { c: { level: 3 }, a: { level: 3 }, r: { level: 3 }, e: { level: 3 } } })).status, 400);
    assert.match((await W.tay.put(base, review(today, 'call', [0, 0, 0, 0]))).json.error, /can’t be changed/);
    assert.equal((await W.tay.del(base + '?date=' + today)).status, 400);
    assert.equal((await W.tay.post(base + '/show', { date: today })).status, 400);
    // only the manager's score counts in the averages
    const avg = (await W.tay.get('/api/teams/' + W.teams.A + '/care')).json.avg[I.jakePerson];
    const finals = sql("SELECT final FROM care_reviews WHERE thread_id=? AND state='done' AND removed_at IS NULL AND date LIKE ?", th, today.slice(0, 7) + '-%').map((r) => r.final);
    assert.equal(avg.avg, Math.round((finals.reduce((a, b) => a + b, 0) / finals.length) * 10) / 10);
    assert.ok(!sql("SELECT detail FROM audit WHERE action='oneone.care_self'").some((a) => /friendly|renewal|level/.test(a.detail)), 'the audit log has the date only');
  });

  await t.test('Show my review now drops the ask; the agent then just sees the review', async () => {
    const d = day(-5);
    await W.tay.put(base, review(d, 'call', [1, 1, 1, 1], { ask: true }));
    await W.jake.put(base + '/self', { date: d, letters: { c: { level: 3 } } });
    assert.equal((await W.jake.post(base + '/show', { date: d })).status, 403, 'not the agent');
    assert.equal((await W.tay.post(base + '/show', { date: d })).status, 200);
    const c = (await entryOf(W.jake, d)).care; assert.equal(c.pending, undefined); assert.equal(c.final, 1); assert.equal(c.self, undefined);
    assert.equal((await W.jake.get(base + '/self?date=' + d)).status, 400, 'nothing to score now');
    assert.equal(sql('SELECT self_data FROM care_reviews WHERE thread_id=? AND date=?', th, d)[0].self_data, null, 'the agent’s draft went');
  });

  await t.test('a shadow the agent let in sees a waiting review like the manager does', async () => {
    const d = day(-6);
    await W.tay.put(base, review(d, 'email', [2, 2, 2, 2], { ask: true, media: { text: 'Hello there' } }));
    assert.equal((await W.tay.put('/api/teams/' + W.teams.A + '/shadow/' + I.lani, { on: true, mods: { oneones: { level: 'write' } } })).status, 200);
    assert.equal((await W.tay.post('/api/oneones/' + th + '/shadow-ask', { shadowId: I.lani })).status, 200);
    assert.equal((await W.jake.post('/api/oneones/' + th + '/shadow', { shadowId: I.lani, days: 1 })).status, 200);
    const c = (await entryOf(W.lani, d)).care; assert.equal(c.pending, undefined); assert.equal(c.final, 2); assert.equal(c.self.open, true);
    assert.equal((await W.lani.get(base + '/self?date=' + d)).status, 403, 'the self-score is the agent’s alone');
  });

  await t.test('team backups carry the email and the agent’s finished score, not the recording', async () => {
    const file = (await W.tay.get('/api/teams/' + W.teams.A + '/backup?parts=oneones')).json;
    const care = file.oneones.flatMap((o) => o.care || []);
    const email = care.find((c) => c.date === day(-3)); assert.match(email.media.text, /refund/); assert.match(email.media.shots[0], /^crewdesk-picture:p\d+$/);
    const call = care.find((c) => c.date === yday); assert.equal(call.media.audio, undefined, 'recordings are never in backups'); assert.equal(call.media.link, 'https://calls.example.com/rec/55');
    assert.equal(care.find((c) => c.date === today).self.final, 2.25);
    // restored into an empty 1x1: the screenshot comes back as this 1x1's own picture
    sql('DELETE FROM care_reviews WHERE thread_id=?', th);
    const r = await W.tay.req('POST', '/api/teams/' + W.teams.A + '/backup?parts=oneones&dry=0', JSON.stringify(file), { 'Content-Type': 'text/plain' }); assert.equal(r.status, 200, r.text);
    const back = (await entryOf(W.tay, day(-3))).care; assert.match(back.media.shots[0], new RegExp('^/api/oneones/' + th + '/images/\\d+$')); assert.match(back.media.text, /refund/);
    assert.equal((await entryOf(W.jake, today)).care.self.final, 2.25, 'the comparison comes back');
  });

  await t.test('a move: the call or email follows; a review still waiting stops waiting', async () => {
    const d = day(-7);
    await W.tay.put(base, review(d, 'email', [2, 3, 3, 3], { ask: true, media: { shots: [shot] } }));
    await W.admin.patch('/api/teams/' + W.teams.B, { departmentId: W.dept });
    const mv = await W.tay.post('/api/people/' + I.jakePerson + '/transfer', { teamId: W.teams.B, note: 'Moving to B' }); assert.equal(mv.status, 200, mv.text);
    const nt = (await W.max.get('/api/oneones')).json.threads.find((x) => x.with.id === I.jake); assert.ok(nt, 'the new manager has the 1x1');
    const e = (await W.max.get('/api/oneones/' + nt.id)).json.entries.find((x) => x.date === d);
    assert.match(e.care.media.shots[0], new RegExp('^/api/oneones/' + nt.id + '/images/\\d+$'), 'the screenshot follows');
    assert.equal(e.care.self, undefined, 'not waiting any more');
    const j = (await W.jake.get('/api/oneones/' + nt.id)).json.entries.find((x) => x.date === d).care; assert.equal(j.pending, undefined); assert.equal(j.final, 2.75);
    assert.equal((await W.jake.get('/api/oneones/' + nt.id)).json.entries.find((x) => x.date === today).care.self.final, 2.25, 'a finished comparison rides along');
  });
});
