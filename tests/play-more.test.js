'use strict';
// Games, round 4 (crewdesk282): Who wrote it? and The outsider. Nobody is sent who wrote what before the reveal; the
// outsider is never sent the word, and nobody else is told who the outsider is; votes stay hidden; scoring; the libraries.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client } = require('./helpers');

test('games: Who wrote it? and The outsider', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, PW = W.PW;
  const mkUser = async (name, username) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role: 'agent', teamId: A, createPerson: true })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return Object.assign(s, { uid: c.id, nm: name });
  };
  const kim = await mkUser('Kim Kay', 'kim'), ned = await mkUser('Ned Nash', 'ned');
  Object.assign(W.jake, { uid: W.ids.jake, nm: 'Jake P' }); Object.assign(W.lani, { uid: W.ids.lani, nm: 'Lani K' });
  await W.tay.put('/api/teams/' + A + '/modules', { games: true });
  const all = [W.jake, W.lani, kim, ned];
  const room = async (game) => { const rid = (await W.jake.post('/api/play/rooms', { teamId: A, game })).json.id, R = '/api/play/rooms/' + rid; for (const c of all.slice(1)) await c.post(R + '/join'); return R; };

  await t.test('the libraries are the size that was agreed, and well formed', () => {
    const { PROMPTS, OUTSIDER } = require('../server/play-more.js');
    assert.ok(PROMPTS.length >= 150); assert.equal(new Set(PROMPTS.map((p) => p.toLowerCase())).size, PROMPTS.length, 'no prompt twice');
    assert.ok(PROMPTS.every((p) => p.length > 10 && p.length < 90));
    assert.equal(Object.keys(OUTSIDER).length, 10); for (const ws of Object.values(OUTSIDER)) assert.equal(ws.length, 30);
    const words = Object.values(OUTSIDER).flat(); assert.equal(new Set(words.map((w) => w.toLowerCase())).size, 300, 'no word twice');
  });

  await t.test('Who wrote it?: answers come up without names; matching and fooling score', async () => {
    const R = await room('whowrote'), view = async (c) => (await c.get(R)).json.room, host = (b) => W.jake.post(R + '/host', b);
    assert.equal((await host({ start: true, options: { rounds: 3 } })).status, 200);
    const said = { [W.jake.uid]: 'Pizza with pickles', [W.lani.uid]: 'A paper airplane', [kim.uid]: 'Rainy Sundays', [ned.uid]: 'The theme park' };
    for (const c of all.slice(0, 3)) assert.equal((await c.post(R + '/act', { answer: said[c.uid] })).status, 200);
    let v = (await view(kim)).g; assert.equal(v.phase, 'write'); assert.equal(v.mine, said[kim.uid]); assert.ok(!v.list, 'nothing shown until everyone is in');
    assert.equal((await ned.post(R + '/act', { answer: '   ' })).status, 400);
    await ned.post(R + '/act', { answer: said[ned.uid] });
    // the guess phase: answers with no names, your own marked
    const lists = {}; for (const c of all) { const g = (await view(c)).g; assert.equal(g.phase, 'guess'); lists[c.uid] = g.list; assert.equal(g.list.length, 4);
      assert.ok(g.list.every((it) => Object.keys(it).every((k) => ['text', 'mine'].includes(k))), 'never who wrote it'); assert.equal(g.list.filter((it) => it.mine).length, 1); }
    const text = JSON.stringify((await W.lani.get(R)).json); for (const c of all) assert.ok(!text.includes('"by"'), 'no author anywhere in the view');
    const idx = (c, who) => lists[c.uid].findIndex((it) => it.text === said[who.uid]);
    assert.equal((await kim.post(R + '/act', { guesses: { [idx(kim, kim)]: W.jake.uid } })).status, 400, 'nothing to match but your own');
    assert.equal((await kim.post(R + '/act', { guesses: { [idx(kim, W.jake)]: kim.uid } })).status, 400, 'not yourself');
    // Jake, Lani and Kim get Ned right; Ned guesses everyone wrong
    for (const c of [W.jake, W.lani, kim]) assert.equal((await c.post(R + '/act', { guesses: { [idx(c, ned)]: ned.uid } })).status, 200);
    await ned.post(R + '/act', { guesses: { [idx(ned, W.jake)]: kim.uid, [idx(ned, W.lani)]: W.jake.uid, [idx(ned, kim)]: W.lani.uid } });
    v = (await view(ned)).g; assert.equal(v.phase, 'reveal');
    const row = (who) => v.list.find((it) => it.text === said[who.uid]);
    assert.equal(row(ned).by, 'Ned Nash'); assert.deepEqual(row(ned).right.sort(), ['Jake P', 'Kim Kay', 'Lani K']); assert.equal(row(ned).mine, true);
    assert.equal(row(W.jake).fooled, 1); assert.equal(row(W.jake).you, 'wrong');
    const sc = Object.fromEntries(v.scores.map((s) => [s.name, s.score]));
    assert.deepEqual(sc, { 'Jake P': 2, 'Lani K': 2, 'Kim Kay': 2, 'Ned Nash': 0 }, 'a point a right match; a point to the writer for each person fooled');
    assert.equal((await W.lani.post(R + '/act', { next: true })).status, 403, 'the opener moves it on');
    await W.jake.post(R + '/act', { next: true }); assert.equal((await view(kim)).g.phase, 'write');
    await host({ close: true });
  });

  await t.test('The outsider: the word never reaches the outsider; nobody else is told who it is', async () => {
    const R = await room('outsider'), view = async (c) => (await c.get(R)).json.room.g, host = (b) => W.jake.post(R + '/host', b);
    assert.equal((await host({ start: true, options: { rounds: 3, laps: 1 } })).status, 200);
    const vs = {}; for (const c of all) vs[c.uid] = await view(c);
    const out = all.find((c) => vs[c.uid].you.outsider), word = vs[all.find((c) => c !== out).uid].word;
    assert.ok(out && word); assert.equal(all.filter((c) => vs[c.uid].you.outsider).length, 1);
    assert.ok(!('word' in vs[out.uid]), 'the outsider isn’t sent the word'); assert.ok(!JSON.stringify((await out.get(R)).json).includes('"' + word + '"'));
    for (const c of all) { assert.equal(vs[c.uid].category.length > 0, true); if (c !== out) assert.equal(vs[c.uid].word, word); assert.ok(!('out' in vs[c.uid]), 'nobody is told who the outsider is'); }
    // hints in turn; one word; not the word itself
    for (let i = 0; i < 4; i++) {
      const g = await view(W.jake), turn = all.find((c) => c.nm === g.hinter.name);
      const wrong = all.find((c) => c !== turn); assert.equal((await wrong.post(R + '/act', { hint: 'Tasty' })).status, 400, 'not your turn');
      if (turn !== out) { assert.equal((await turn.post(R + '/act', { hint: word.replace(/\s.*/, '') })).status, 400, 'gives it away'); assert.equal((await turn.post(R + '/act', { hint: 'two words' })).status, 400); }
      assert.equal((await turn.post(R + '/act', { hint: 'Hint' + 'abcd'[i] })).status, 200);
    }
    let g = await view(kim); assert.equal(g.phase, 'vote'); assert.equal(g.hints.length, 4);
    // everyone votes for the outsider (the outsider votes for someone else): caught, then one guess at the word
    for (const c of all) { const target = c === out ? all.find((y) => y !== out) : out;
      assert.equal((await c.post(R + '/act', { vote: c.uid })).status, 400, 'not yourself'); assert.equal((await c.post(R + '/act', { vote: target.uid })).status, 200);
      if (c !== all[3]) assert.ok(!('votes' in (await view(c))), 'votes stay hidden until the reveal'); }
    g = await view(out); assert.equal(g.phase, 'last'); assert.equal(g.last.me, true); assert.ok(!('word' in g));
    assert.equal((await all.find((c) => c !== out).post(R + '/act', { word: word })).status, 400, 'only the outsider guesses');
    await out.post(R + '/act', { word: 'definitely not it' });
    g = await view(kim); assert.equal(g.phase, 'reveal'); assert.equal(g.result, 'caught'); assert.equal(g.word, word);
    let sc = Object.fromEntries(g.scores.map((s) => [s.name, s.score])); assert.equal(sc[out.nm], 0); for (const c of all) if (c !== out) assert.equal(sc[c.nm], 1, 'a point for each vote that caught them');
    // round 2: caught, but the outsider guesses the word, and wins anyway
    await W.jake.post(R + '/act', { next: true });
    const v2 = {}; for (const c of all) v2[c.uid] = await view(c);
    const out2 = all.find((c) => v2[c.uid].you.outsider), word2 = v2[all.find((c) => c !== out2).uid].word; assert.notEqual(out2, out, 'the outsider changes each round');
    for (let i = 0; i < 4; i++) { const nm = (await view(W.jake)).hinter.name, t2 = all.find((c) => c.nm === nm); await t2.post(R + '/act', { hint: 'Clue' + 'abcd'[i] }); }
    for (const c of all) await c.post(R + '/act', { vote: (c === out2 ? all.find((y) => y !== out2) : out2).uid });
    await out2.post(R + '/act', { word: word2.toUpperCase() });
    g = await view(kim); assert.equal(g.result, 'guessed'); sc = Object.fromEntries(g.scores.map((s) => [s.name, s.score])); assert.equal(sc[out2.nm], 1 + 2, 'last round’s catch, and two for guessing the word');
    // round 3: a tie means the outsider gets away
    await W.jake.post(R + '/act', { next: true });
    const v3 = {}; for (const c of all) v3[c.uid] = await view(c); const out3 = all.find((c) => v3[c.uid].you.outsider);
    for (let i = 0; i < 4; i++) await W.jake.post(R + '/host', { skip: true });   // the opener skips every hint
    assert.equal((await view(kim)).phase, 'vote');
    const others = all.filter((c) => c !== out3);
    await others[0].post(R + '/act', { vote: out3.uid }); await others[1].post(R + '/act', { vote: others[2].uid }); await others[2].post(R + '/act', { vote: others[1].uid }); await out3.post(R + '/act', { vote: others[0].uid });
    g = await view(kim); assert.equal(g.phase, 'reveal'); assert.equal(g.result, 'escaped');
    await W.jake.post(R + '/act', { next: true }); assert.equal((await W.jake.get(R)).json.room.state, 'done');
    await host({ close: true });
  });

  await t.test('The outsider leaving ends the round with no points', async () => {
    const R = await room('outsider'), view = async (c) => (await c.get(R)).json.room.g;
    await W.jake.post(R + '/host', { start: true, options: {} });
    const vs = {}; for (const c of all) vs[c.uid] = await view(c); const out = all.find((c) => vs[c.uid].you.outsider);
    const watcher = all.find((c) => c !== out && c !== W.jake) || W.jake;
    if (out === W.jake) { await W.jake.post(R + '/leave'); } else await out.post(R + '/leave');
    const g = await view(watcher); assert.equal(g.phase, 'reveal'); assert.equal(g.result, null); assert.ok(g.scores.every((s) => s.score === 0));
  });
});
