'use strict';
// Games, round 5 (crewdesk283): Yes or no and Rank it. The secret thing only reaches the answerer until the round ends;
// questions, answers and guesses; scoring. Nobody's order is shown before everyone's in; the room's order and points.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client } = require('./helpers');

test('games: Yes or no and Rank it', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, PW = W.PW;
  const mkUser = async (name, username) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role: 'agent', teamId: A, createPerson: true })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return Object.assign(s, { uid: c.id, nm: name });
  };
  const kim = await mkUser('Kim Kay', 'kim');
  Object.assign(W.jake, { uid: W.ids.jake, nm: 'Jake P' }); Object.assign(W.lani, { uid: W.ids.lani, nm: 'Lani K' });
  await W.tay.put('/api/teams/' + A + '/modules', { games: true });
  const all = [W.jake, W.lani, kim];
  const room = async (game) => { const rid = (await W.jake.post('/api/play/rooms', { teamId: A, game })).json.id, R = '/api/play/rooms/' + rid; for (const c of all.slice(1)) await c.post(R + '/join'); return R; };

  await t.test('the libraries are the size that was agreed, and well formed', () => {
    const { THINGS } = require('../server/play-more.js'), { RANK } = require('../server/play-rank.js');
    const things = Object.values(THINGS).flat(); assert.equal(things.length, 300); assert.equal(new Set(things.map((w) => w.toLowerCase())).size, 300);
    assert.equal(RANK.length, 150); assert.equal(new Set(RANK.map((r) => r[0])).size, 150);
    for (const [title, items] of RANK) { assert.ok(title.length > 5); assert.equal(items.length, 5, title); assert.equal(new Set(items).size, 5, title); }
  });

  await t.test('Yes or no: only the answerer knows; questions, answers, guesses and points', async () => {
    const R = await room('yesno'), view = async (c) => (await c.get(R)).json.room.g, host = (b) => W.jake.post(R + '/host', b);
    assert.equal((await host({ start: true, options: { rounds: 3, questions: 10 } })).status, 200);
    const vs = {}; for (const c of all) vs[c.uid] = await view(c);
    const ans = all.find((c) => vs[c.uid].answerer.me), others = all.filter((c) => c !== ans), word = vs[ans.uid].word;
    assert.ok(word); for (const c of others) { assert.ok(!('word' in vs[c.uid]), 'only the answerer is sent it'); assert.ok(!JSON.stringify((await c.get(R)).json).includes('"' + word + '"')); assert.equal(vs[c.uid].category, vs[ans.uid].category); }
    // questions wait for the answerer; two waiting at most per person
    assert.equal((await others[0].post(R + '/act', { ask: 'Is it alive' })).status, 200);
    assert.equal((await others[0].post(R + '/act', { ask: 'Is it big?' })).status, 200);
    assert.equal((await others[0].post(R + '/act', { ask: 'Is it red?' })).status, 400, 'wait for answers first');
    assert.equal((await others[1].post(R + '/act', { answer: 'yes', q: 0 })).status, 400, 'only the answerer answers');
    let g = await view(others[1]); assert.deepEqual(g.log.map((l) => [l.text, l.a]), [['Is it alive?', null], ['Is it big?', null]]); assert.equal(g.used, 0);
    assert.equal((await ans.post(R + '/act', { q: 0, answer: 'maybe' })).status, 400);
    await ans.post(R + '/act', { q: 0, answer: 'no' }); await ans.post(R + '/act', { q: 1, drop: true });
    g = await view(others[1]); assert.deepEqual(g.log.map((l) => l.a), ['no', 'skip']); assert.equal(g.used, 1, 'a skipped question doesn’t count');
    // a wrong guess uses one up; a right one (any capitals, "a", a plural) ends the round
    await others[1].post(R + '/act', { guess: 'a nothing at all' }); g = await view(kim); assert.equal(g.used, 2); assert.equal(g.log[2].a, 'wrong');
    await others[1].post(R + '/act', { guess: 'The ' + word.toUpperCase() });
    g = await view(others[0]); assert.equal(g.phase, 'reveal'); assert.equal(g.result, 'got'); assert.equal(g.winner, others[1].nm); assert.equal(g.word, word);
    let sc = Object.fromEntries(g.scores.map((s) => [s.name, s.score])); assert.equal(sc[others[1].nm], 2); assert.equal(sc[ans.nm], 1); assert.equal(sc[others[0].nm], 0);
    // round 2: a new answerer; nobody gets it in 10 questions, so the answerer scores 2
    await W.jake.post(R + '/act', { next: true });
    for (const c of all) vs[c.uid] = await view(c);
    const ans2 = all.find((c) => vs[c.uid].answerer.me); assert.notEqual(ans2, ans, 'the answerer takes turns');
    const asker = all.find((c) => c !== ans2);
    for (let i = 0; i < 9; i++) { await asker.post(R + '/act', { ask: 'Question ' + i }); await ans2.post(R + '/act', { q: i, answer: 'no' }); }
    await asker.post(R + '/act', { guess: 'zzz' });
    g = await view(kim); assert.equal(g.phase, 'reveal'); assert.equal(g.result, 'stumped'); sc = Object.fromEntries(g.scores.map((s) => [s.name, s.score])); assert.equal(sc[ans2.nm] >= 2, true);
    await host({ close: true });
  });

  await t.test('Rank it: nobody’s order shows before everyone’s in; a point for each one where the room put it', async () => {
    const R = await room('rankit'), view = async (c) => (await c.get(R)).json.room.g;
    await W.jake.post(R + '/host', { start: true, options: { rounds: 3 } });
    const g0 = await view(kim); assert.equal(g0.items.length, 5); assert.equal(g0.phase, 'rank');
    assert.equal((await kim.post(R + '/act', { order: [0, 1, 2, 3] })).status, 400); assert.equal((await kim.post(R + '/act', { order: [0, 0, 1, 2, 3] })).status, 400);
    await W.jake.post(R + '/act', { order: [0, 1, 2, 3, 4] }); await W.lani.post(R + '/act', { order: [0, 1, 2, 4, 3] });
    const mid = await view(kim); assert.ok(!('rows' in mid) && !('room' in mid), 'nobody’s order before everyone’s in'); assert.equal(mid.answered.length, 2);
    await kim.post(R + '/act', { order: [4, 1, 2, 3, 0] });
    const g = await view(kim); assert.equal(g.phase, 'reveal');
    // averages: item0 (0,0,4)=1.33, item1 1, item2 2, item3 (3,4,3)=3.33, item4 (4,3,0)=2.33 -> room: 1, 0, 2, 4, 3
    assert.deepEqual(g.room.map((x) => x.item), [1, 0, 2, 4, 3].map((k) => g0.items[k]));
    const pts = Object.fromEntries(g.rows.map((x) => [x.name, x.pts])); assert.deepEqual(pts, { 'Jake P': 1, 'Lani K': 3, 'Kim Kay': 1 }, 'Lani matches the room in 3 places (3rd, 4th, 5th)');
    assert.equal(g.split.item, g0.items[0]); assert.deepEqual([g.split.top, g.split.bottom], [1, 5]); assert.deepEqual(g.split.lo, ['Kim Kay']);
    await W.jake.post(R + '/act', { next: true }); assert.equal((await view(kim)).phase, 'rank');
    await W.jake.post(R + '/host', { close: true });
  });
});
