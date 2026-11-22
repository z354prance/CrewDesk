'use strict';
// Games (team module): rooms a team plays in together. Who can open, see and join a room; visitors ask and the opener
// decides; never admins; an outsider learns nothing about a room; nobody is shown what they shouldn't see yet; nothing
// is stored or logged but "a room was opened".
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, seed, Client } = require('./helpers');

test('games rooms', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, PW = W.PW, I = W.ids;
  const mkUser = async (name, username, role, teamId) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role, teamId, createPerson: role === 'agent' })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return { id: c.id, s };
  };
  const kim = await mkUser('Kim Kay', 'kim', 'agent', A);
  const R = (id) => '/api/play/rooms/' + id, view = async (c, id) => (await c.get(R(id))).json.room;

  await t.test('off until the team’s manager turns it on; never admins', async () => {
    for (const c of [W.tay, W.jake, W.admin]) assert.deepEqual((await c.get('/api/play')).json.teams, []);
    assert.equal((await W.jake.post('/api/play/rooms', { teamId: A, game: 'closest' })).status, 403);
    assert.equal((await W.jake.put('/api/teams/' + A + '/modules', { games: true })).status, 403, 'not an agent');
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { games: true })).status, 200);
    for (const c of [W.tay, W.jake, W.lani, kim.s]) assert.deepEqual((await c.get('/api/play')).json.teams.map((x) => x.id), [A]);
    for (const c of [W.admin, W.max, W.olive, W.dina]) assert.deepEqual((await c.get('/api/play')).json.teams, [], 'not on the team');
    assert.deepEqual((await W.jake.get('/api/play')).json.games.map((g) => g.id), ['closest', 'story', 'trivia', 'bluff', 'grid', 'draw', 'sketch', 'whowrote', 'outsider', 'yesno', 'rankit', 'inorder', 'popular', 'letters', 'code', 'fleet']);
  });

  let rid;
  await t.test('anyone on the team opens a room; the team sees it and walks in', async () => {
    for (const c of [W.admin, W.max, W.olive, W.dina]) assert.equal((await c.post('/api/play/rooms', { teamId: A, game: 'closest' })).status, 403);
    assert.equal((await W.jake.post('/api/play/rooms', { teamId: A, game: 'nope' })).status, 400);
    const r = await W.jake.post('/api/play/rooms', { teamId: A, game: 'closest' }); assert.equal(r.status, 200); rid = r.json.id; assert.ok(rid >= 100000000);
    assert.equal((await W.jake.post('/api/play/rooms', { teamId: A, game: 'story' })).status, 400, 'one room at a time');
    for (const c of [W.tay, W.lani]) assert.deepEqual((await c.get('/api/play')).json.rooms.map((x) => [x.id, x.gameName, x.host, x.players, x.mine]), [[rid, 'Closest guess', 'Jake P', 1, false]]);
    for (const c of [W.max, W.olive, W.dina, W.admin]) assert.deepEqual((await c.get('/api/play')).json.rooms, [], 'other people don’t see it listed');
    assert.equal((await W.lani.post(R(rid) + '/join')).json.room.players.length, 2);
    assert.equal((await W.tay.post(R(rid) + '/join')).json.room.players.length, 3, 'the manager plays too');
  });

  await t.test('a visitor with the link asks; the opener decides; an outsider learns nothing', async () => {
    const out = await view(W.olive, rid); assert.deepEqual(out, { id: rid, outside: true, asked: false, canJoin: false });
    assert.equal((await W.admin.get(R(rid))).status, 403); assert.equal((await W.admin.post(R(rid) + '/join')).status, 403, 'never an admin');
    assert.equal((await W.olive.post(R(rid) + '/act', { guess: 5 })).status, 403);
    assert.deepEqual((await W.olive.post(R(rid) + '/join')).json.room, { id: rid, outside: true, asked: true, canJoin: false });
    assert.deepEqual((await view(W.jake, rid)).asks, [{ id: I.olive, name: 'Olive O' }]); assert.equal((await view(W.lani, rid)).asks, undefined, 'only the opener sees who’s asking');
    assert.equal((await W.lani.post(R(rid) + '/admit', { userId: I.olive, ok: true })).status, 403);
    assert.equal((await W.jake.post(R(rid) + '/admit', { userId: I.olive, ok: true })).status, 200);
    const v = await view(W.olive, rid); assert.equal(v.players.length, 4); assert.equal(v.players.find((p) => p.me).visitor, true); assert.equal(v.team.name, 'Team A');
    assert.equal((await W.dina.post(R(rid) + '/join')).json.room.asked, true); assert.equal((await W.jake.post(R(rid) + '/admit', { userId: I.dina, ok: false })).status, 200);
    assert.equal((await view(W.dina, rid)).outside, true, 'turned away');
    assert.equal((await W.olive.get('/api/play')).json.rooms.length, 1, 'a room you’re in is on your Games page');
  });

  await t.test('only people in the room get its live connection', async () => {
    const open = (c) => new Promise((ok) => { const u = new URL(srv.url + '/api/play/stream?room=' + rid); const req = http.get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { Cookie: c.cookie } }, (res) => { const got = []; res.on('data', (d) => got.push(String(d))); ok({ status: res.statusCode, got, req }); }); });
    for (const c of [W.max, W.admin, W.dina]) { const s = await open(c); assert.equal(s.status, 403); s.req.destroy(); }
    const s = await open(W.lani); assert.equal(s.status, 200);
    await W.jake.post(R(rid) + '/host', { game: 'closest' }); await new Promise((r) => setTimeout(r, 200)); s.req.destroy();
    const text = s.got.join(''); assert.match(text, /event: room/); assert.ok(!/Jake|guess|question/i.test(text), 'the stream only says that something changed');
  });

  await t.test('Closest guess: guesses stay hidden until everyone’s in; the closest wins', async () => {
    assert.equal((await W.lani.post(R(rid) + '/host', { start: true })).status, 403, 'only the opener starts');
    assert.equal((await W.jake.post(R(rid) + '/host', { start: true, options: { rounds: 5 } })).status, 200);
    let v = await view(W.lani, rid); assert.equal(v.state, 'play'); assert.deepEqual([v.g.round, v.g.rounds, v.g.phase], [1, 5, 'guess']); assert.ok(v.g.question && v.g.answer === undefined);
    assert.equal((await W.lani.post(R(rid) + '/act', { guess: 'lots' })).status, 400);
    await W.lani.post(R(rid) + '/act', { guess: '1,000' }); await W.tay.post(R(rid) + '/act', { guess: 5 }); await W.olive.post(R(rid) + '/act', { guess: 7 });
    v = await view(W.tay, rid); assert.equal(v.g.mine, 5); assert.equal(v.g.answered.length, 3); assert.equal(v.g.answer, undefined); assert.equal(v.g.rows, undefined, 'nobody sees a guess early');
    assert.ok(!JSON.stringify(v).includes('1000'), 'not even in passing');
    assert.equal((await W.lani.post(R(rid) + '/host', { skip: true })).status, 403);
    v = (await W.jake.post(R(rid) + '/host', { skip: true })).json.room;   // the opener hasn't guessed: skip shows the answer
    assert.equal(v.g.phase, 'reveal'); assert.equal(typeof v.g.answer, 'number'); assert.equal(v.g.rows.length, 3); assert.equal(v.g.rows.filter((r) => r.won).length >= 1, true);
    assert.equal(v.g.rows[0].won, true, 'closest first'); assert.equal(v.g.scores.reduce((n, s) => n + s.score, 0) >= 1, true);
    assert.equal((await W.lani.post(R(rid) + '/act', { next: true })).status, 403); assert.equal((await W.jake.post(R(rid) + '/act', { next: true })).json.room.g.round, 2);
    for (let i = 2; i <= 5; i++) { for (const c of [W.jake, W.lani, W.tay, W.olive]) await c.post(R(rid) + '/act', { guess: i }); const x = await view(W.jake, rid); assert.equal(x.g.phase, 'reveal', 'everyone in: the answer shows'); v = (await W.jake.post(R(rid) + '/act', { next: true })).json.room; }
    assert.equal(v.state, 'done'); assert.equal(v.g.scores.length, 4);
  });

  await t.test('the opener removes a player, and the room passes on when the opener leaves', async () => {
    assert.equal((await W.lani.post(R(rid) + '/host', { kick: I.olive })).status, 403);
    assert.equal((await W.jake.post(R(rid) + '/host', { kick: I.olive })).json.room.players.length, 3); assert.equal((await view(W.olive, rid)).outside, true);
    assert.equal((await W.jake.post(R(rid) + '/leave')).status, 200);
    const v = await view(W.lani, rid); assert.equal(v.host, true, 'the next player has the room'); assert.equal(v.players.length, 2);
    assert.equal((await W.jake.post(R(rid) + '/join')).json.room.players.length, 3, 'back in as a player');
  });

  await t.test('Story chain: you only ever see the line before yours', async () => {
    assert.equal((await W.lani.post(R(rid) + '/host', { game: 'story' })).status, 200);
    await W.jake.post(R(rid) + '/leave'); assert.equal((await W.lani.post(R(rid) + '/host', { start: true })).status, 400, 'three players at least');
    await W.jake.post(R(rid) + '/join'); await kim.s.post(R(rid) + '/join');
    assert.equal((await W.lani.post(R(rid) + '/host', { start: true, options: { lines: 4 } })).status, 200);
    const P = { lani: W.lani, tay: W.tay, jake: W.jake, kim: kim.s };
    for (let r = 1; r <= 4; r++) {
      for (const [n, c] of Object.entries(P)) {
        const v = await view(c, rid); assert.deepEqual([v.g.phase, v.g.round, v.g.rounds], ['write', r, 4]);
        if (r === 1) { assert.equal(v.g.prev, null); assert.ok(v.g.starter, 'a starter is offered'); } else { assert.match(v.g.prev, new RegExp('^line ' + (r - 1) + ' by (lani|tay|jake|kim)$')); assert.ok(!v.g.prev.includes('by ' + n), 'someone else’s line'); }
        assert.equal(JSON.stringify(v.g).split('line ').length - 1, r === 1 ? 0 : 1, 'one earlier line and no more');
        assert.equal((await c.post(R(rid) + '/act', { line: '   ' })).status, 400);
        assert.equal((await c.post(R(rid) + '/act', { line: 'line ' + r + ' by ' + n })).status, 200);
      }
    }
    let v = await view(W.jake, rid); assert.deepEqual([v.g.phase, v.g.show, v.g.of], ['reveal', 1, 4]); assert.equal(v.g.story.length, 4);
    assert.deepEqual(v.g.story.map((l) => l.text.slice(0, 6)), ['line 1', 'line 2', 'line 3', 'line 4']); assert.equal(new Set(v.g.story.map((l) => l.by)).size, 4, 'four different writers, named at the end');
    assert.equal((await W.jake.post(R(rid) + '/act', { next: true })).status, 403);
    for (let i = 0; i < 4; i++) v = (await W.lani.post(R(rid) + '/act', { next: true })).json.room;
    assert.equal(v.state, 'done'); assert.equal(v.g.stories.length, 4);
    assert.equal((await W.lani.post(R(rid) + '/host', { again: true })).json.room.state, 'lobby');
  });

  await t.test('nothing is stored or logged but that a room was opened', async () => {
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(require('node:path').join(srv.dir, 'crewdesk.db'));
    const rows = db.prepare("SELECT action, detail FROM audit WHERE action LIKE 'play.%'").all();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'play%' OR name LIKE 'room%')").all(); db.close();
    assert.deepEqual(rows.map((r) => r.action), ['play.opened']); assert.ok(!/line|guess|Jake/i.test(JSON.stringify(rows))); assert.deepEqual(tables, []);
    assert.ok(!JSON.stringify((await W.admin.get('/api/admin/audit')).json).includes('play.'), 'admins don’t see it');
  });

  await t.test('closing the room ends it for everyone; turning Games off hides it', async () => {
    assert.equal((await W.jake.post(R(rid) + '/host', { close: true })).status, 403); assert.equal((await W.lani.post(R(rid) + '/host', { close: true })).status, 200);
    assert.equal((await W.tay.get(R(rid))).status, 404); assert.deepEqual((await W.tay.get('/api/play')).json.rooms, []);
    const r2 = (await W.jake.post('/api/play/rooms', { teamId: A, game: 'story' })).json.id; assert.ok(r2);
    assert.equal((await W.tay.put('/api/teams/' + A + '/modules', { games: false })).status, 200);
    assert.deepEqual((await W.jake.get('/api/play')).json.teams, []); assert.equal((await W.lani.post('/api/play/rooms', { teamId: A, game: 'story' })).status, 403);
  });
});

test('games: Trivia, Bluff the answer and Word grid', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, PW = W.PW;
  const mkUser = async (name, username) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role: 'agent', teamId: A, createPerson: true })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return Object.assign(s, { uid: c.id });
  };
  const kim = await mkUser('Kim Kay', 'kim'), ned = await mkUser('Ned Nash', 'ned');
  await W.tay.put('/api/teams/' + A + '/modules', { games: true });
  const rid = (await W.jake.post('/api/play/rooms', { teamId: A, game: 'trivia' })).json.id, R = '/api/play/rooms/' + rid;
  const all = [W.jake, W.lani, kim, ned]; for (const c of all.slice(1)) await c.post(R + '/join');
  const view = async (c) => (await c.get(R)).json.room, host = (b) => W.jake.post(R + '/host', b);

  await t.test('the libraries are the size that was agreed, and well formed', async () => {
    const T = { ...require('../server/play-trivia-1.js'), ...require('../server/play-trivia-2.js') }, D = require('../server/play-words.js');
    assert.equal(Object.keys(T).length, 10); for (const rows of Object.values(T)) { assert.equal(rows.length, 60); for (const r of rows) { assert.equal(r.length, 5); assert.equal(new Set(r.slice(1)).size, 4, r[0]); } }
    assert.equal(new Set(Object.values(T).flat().map((r) => r[0])).size, 600, 'no question twice');
    assert.equal(D.BLUFF.length, 200); assert.ok(D.WORDS.length >= 400); assert.equal(new Set(D.WORDS).size, D.WORDS.length); assert.ok(D.WORDS.every((w) => /^[a-z]+$/.test(w)));
  });

  await t.test('Trivia: the right answer is never sent before everyone has picked', async () => {
    assert.equal((await host({ start: true, options: { rounds: '10', category: 'Music' } })).status, 200);
    let v = await view(W.lani); assert.deepEqual([v.g.round, v.g.rounds, v.g.phase, v.g.category, v.g.choices.length], [1, 10, 'pick', 'Music', 4]); assert.equal(v.g.right, undefined); assert.equal(v.g.rows, undefined);
    const T = require('../server/play-trivia-2.js').Music, row = T.find((r) => r[0] === v.g.question); assert.ok(row, 'from the chosen category');
    const right = v.g.choices.indexOf(row[1]), wrong = (right + 1) % 4;
    assert.equal((await W.lani.post(R + '/act', { pick: 7 })).status, 400);
    await W.lani.post(R + '/act', { pick: right }); await kim.post(R + '/act', { pick: wrong }); await ned.post(R + '/act', { pick: wrong });
    v = await view(kim); assert.equal(v.g.mine, wrong); assert.equal(v.g.right, undefined, 'still hidden'); assert.equal(v.g.answered.length, 3);
    v = (await W.jake.post(R + '/act', { pick: right })).json.room; assert.equal(v.g.phase, 'reveal'); assert.equal(v.g.right, right);
    assert.deepEqual(v.g.scores.map((s) => [s.name, s.score]), [['Jake P', 1], ['Lani K', 1], ['Kim Kay', 0], ['Ned Nash', 0]]);
    assert.equal((await host({ end: true })).json.room.state, 'done');
  });

  await t.test('Bluff the answer: fakes are mixed with the real one; fooling people scores', async () => {
    await host({ again: true }); await host({ game: 'bluff' }); assert.equal((await host({ start: true, options: { rounds: 5 } })).status, 200);
    let v = await view(W.jake); assert.deepEqual([v.g.phase, v.g.round, v.g.rounds], ['write', 1, 5]); assert.equal(v.g.answer, undefined);
    const real = require('../server/play-words.js').BLUFF.find((r) => r[0] === v.g.question)[1];
    assert.equal((await W.jake.post(R + '/act', { answer: real.toUpperCase() + '!' })).status, 400, 'the real answer isn’t a bluff');
    await W.jake.post(R + '/act', { answer: 'A wobbleton' }); await W.lani.post(R + '/act', { answer: 'a wobbleton' }); await kim.post(R + '/act', { answer: 'A fizzgig' });
    v = await view(kim); assert.equal(v.g.phase, 'write'); assert.ok(!JSON.stringify(v.g).includes('wobbleton'), 'nobody sees a fake early');
    v = (await ned.post(R + '/act', { answer: 'A snorkelwhack' })).json.room; assert.equal(v.g.phase, 'vote');
    assert.equal(v.g.list.length, 4, 'two people wrote the same fake: it shows once'); assert.ok(v.g.list.some((x) => x.text === real)); assert.equal(v.g.answer, undefined); assert.ok(v.g.list.every((x) => x.real === undefined && x.by === undefined));
    const idx = (vv, text) => vv.g.list.findIndex((x) => x.text.toLowerCase() === text.toLowerCase());
    assert.equal(v.g.list[idx(v, 'A snorkelwhack')].mine, true);
    assert.equal((await ned.post(R + '/act', { vote: idx(v, 'A snorkelwhack') })).status, 400, 'not your own');
    await ned.post(R + '/act', { vote: idx(v, 'A wobbleton') }); await kim.post(R + '/act', { vote: idx(v, real) }); await W.jake.post(R + '/act', { vote: idx(v, 'A fizzgig') });
    v = (await W.lani.post(R + '/act', { vote: idx(v, real) })).json.room; assert.equal(v.g.phase, 'reveal'); assert.equal(v.g.answer, real);
    const sc = Object.fromEntries(v.g.scores.map((s) => [s.name, s.score]));
    assert.deepEqual(sc, { 'Kim Kay': 3, 'Lani K': 3, 'Jake P': 1, 'Ned Nash': 0 }, 'two for the real one, one for each person fooled (shared fakes both score)');
    assert.deepEqual(v.g.list.find((x) => x.real).votes.sort(), ['Kim Kay', 'Lani K']); assert.deepEqual(v.g.list.find((x) => /wobbleton/i.test(x.text)).by.sort(), ['Jake P', 'Lani K']);
    await host({ end: true });
  });

  await t.test('Word grid: only the clue-givers see the key', async () => {
    await host({ again: true }); await host({ game: 'grid' });
    await ned.post(R + '/leave'); assert.equal((await host({ start: true })).status, 400, 'four players at least'); await ned.post(R + '/join');
    assert.equal((await host({ start: true })).status, 200);
    {   // until the first clue, whoever opened the room (and nobody else) can draw the teams and the board again
      const v0 = await Promise.all(all.map(view)), opener = all[v0.findIndex((v) => v.host)], other = all[v0.findIndex((v) => !v.host)]; assert.ok(v0.every((v) => v.g.fresh));
      assert.equal((await other.post(R + '/act', { reshuffle: true })).status, 403);
      const seen = new Set([v0[0].g.words.join()]); for (let i = 0; i < 3; i++) { const r = await opener.post(R + '/act', { reshuffle: true }); assert.equal(r.status, 200); seen.add(r.json.room.g.words.join()); assert.deepEqual(r.json.room.g.teams.map((x) => x.members.length), [2, 2]); }
      assert.equal(seen.size, 4, 'a new board each time, because the clue-givers saw the old key');
    }
    const vs = await Promise.all(all.map(view)), g0 = vs[0].g;
    assert.equal(g0.words.length, 25); assert.deepEqual(g0.teams.map((x) => x.members.length), [2, 2]); assert.deepEqual(g0.teams.map((x) => x.left).sort(), [8, 9]); assert.equal(g0.teams[g0.turn].left, 9, 'the team that starts has one more');
    const givers = vs.filter((v) => v.g.you.giver), others = vs.filter((v) => !v.g.you.giver); assert.equal(givers.length, 2);
    for (const v of givers) { assert.equal(v.g.key.length, 25); assert.equal(v.g.key.filter((k) => k === 'x').length, 1); assert.equal(v.g.key.filter((k) => k === 'n').length, 7); }
    for (const v of others) { assert.equal(v.g.key, undefined); assert.ok(v.g.open.every((o) => o === null), 'guessers see covered cards only'); }
    const who = (pred) => all[vs.findIndex(pred)], T = g0.turn;
    const giver = who((v) => v.g.you.giver && v.g.you.team === T), guesser = who((v) => !v.g.you.giver && v.g.you.team === T), otherGuesser = who((v) => !v.g.you.giver && v.g.you.team !== T), otherGiver = who((v) => v.g.you.giver && v.g.you.team !== T);
    const key = givers[0].g.key, mine = key.map((k, i) => (k === T ? i : -1)).filter((i) => i >= 0), theirs = key.indexOf(1 - T), trap = key.indexOf('x');
    assert.equal((await guesser.post(R + '/act', { card: mine[0] })).status, 400, 'no picking before a clue');
    assert.equal((await otherGiver.post(R + '/act', { clue: 'nope', count: 1 })).status, 400, 'not their turn');
    assert.equal((await giver.post(R + '/act', { clue: 'two words', count: 1 })).status, 400); assert.equal((await giver.post(R + '/act', { clue: g0.words[mine[0]].toUpperCase(), count: 1 })).status, 400, 'not a word on the board');
    assert.equal((await giver.post(R + '/act', { clue: 'things', count: 2 })).status, 200);
    { const vv = await Promise.all(all.map(view)), opener = all[vv.findIndex((v) => v.host)]; assert.ok(vv.every((v) => !v.g.fresh)); assert.equal((await opener.post(R + '/act', { reshuffle: true })).status, 400, 'not once a clue is out'); }
    assert.equal((await giver.post(R + '/act', { card: mine[0] })).status, 400, 'the clue-giver doesn’t pick'); assert.equal((await otherGuesser.post(R + '/act', { card: mine[0] })).status, 400);
    let v = (await guesser.post(R + '/act', { card: mine[0] })).json.room; assert.equal(v.g.open[mine[0]], T); assert.equal(v.g.turn, T, 'right: keep going'); assert.equal(v.g.teams[T].left, 8);
    assert.equal(v.g.open.filter((o) => o !== null).length, 1, 'only what’s been picked is shown');
    v = (await guesser.post(R + '/act', { card: theirs })).json.room; assert.equal(v.g.turn, 1 - T, 'the other team’s word ends the turn'); assert.equal(v.g.teams[1 - T].left, 7); assert.equal(v.g.phase, 'clue');
    assert.equal((await otherGiver.post(R + '/act', { clue: 'danger', count: 1 })).status, 200);
    v = (await otherGuesser.post(R + '/act', { card: trap })).json.room; assert.equal(v.state, 'done'); assert.equal(v.g.winner, T, 'picking the trap loses'); assert.equal(v.g.key.length, 25, 'the key shows at the end');
    assert.ok(v.g.log.some((l) => l.clue === 'things' && l.picks.length === 2));
  });
});
