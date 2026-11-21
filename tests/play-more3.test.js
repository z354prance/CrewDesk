'use strict';
// Games, round 3 of the second six (crewdesk284): In order and Popular answers. The card's year isn't sent until it's
// placed; turns, right and wrong spots, skipping. Answers stay hidden (no names, no board) until guessed; teams, misses, points.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client } = require('./helpers');
const { EVENTS } = require('../server/play-order.js'), { POPULAR } = require('../server/play-popular.js');

test('games: In order and Popular answers', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, PW = W.PW;
  const mkUser = async (name, username) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role: 'agent', teamId: A, createPerson: true })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return Object.assign(s, { uid: c.id, nm: name });
  };
  const more = [await mkUser('Kim Kay', 'kim'), await mkUser('Ray Q', 'rayq'), await mkUser('Sam T', 'samt'), await mkUser('Pat V', 'patv')];
  Object.assign(W.jake, { uid: W.ids.jake, nm: 'Jake P' }); Object.assign(W.lani, { uid: W.ids.lani, nm: 'Lani K' });
  await W.tay.put('/api/teams/' + A + '/modules', { games: true });
  const room = async (game, who) => { const rid = (await who[0].post('/api/play/rooms', { teamId: A, game })).json.id, R = '/api/play/rooms/' + rid; for (const c of who.slice(1)) await c.post(R + '/join'); return R; };

  await t.test('the libraries are the size that was agreed, and well formed', () => {
    assert.ok(EVENTS.length >= 300); assert.equal(new Set(EVENTS.map((e) => e[1])).size, EVENTS.length);
    for (const [y, text] of EVENTS) { assert.ok(Number.isInteger(y) && y > 0 && y <= 2026, text); assert.ok(text.length > 8 && text.length < 90, text); }
    assert.ok(POPULAR.length >= 200); assert.equal(new Set(POPULAR).size, POPULAR.length); for (const p of POPULAR) assert.match(p, /^Name /);
  });

  await t.test('In order: turns, the year held back, right and wrong spots, skips, the end', async () => {
    const all = [W.jake, W.lani, more[0]], R = await room('inorder', all), view = async (c) => (await c.get(R)).json.room.g;
    assert.equal((await W.jake.post(R + '/host', { start: true, options: { turns: 3 } })).status, 200);
    const yearOf = (text) => EVENTS.find((e) => e[1] === text)[0];
    const whoseTurn = async () => { for (const c of all) if ((await view(c)).turn.me) return c; };
    let g = await view(W.lani); assert.equal(g.line.length, 1); assert.equal(g.total, 9); assert.equal(typeof g.card, 'string');
    // the card's year is never sent before it's placed (the start card's year is, and may match; check the field itself)
    { const y0 = yearOf(g.card), body = JSON.stringify((await W.lani.get(R)).json);
      assert.ok(!g.line.some((e) => e.text === g.card)); if (!g.line.some((e) => e.year === y0)) assert.ok(!body.includes('"year":' + y0), 'the card’s year isn’t sent'); }
    let cur = await whoseTurn(), other = all.find((c) => c !== cur);
    assert.equal((await other.post(R + '/act', { place: 0 })).status, 400, 'not their turn');
    assert.equal((await cur.post(R + '/act', { place: 7 })).status, 400, 'a spot that isn’t there');
    // the right spot scores a point
    const right = (line, y) => { for (let k = 0; k <= line.length; k++) if ((k === 0 || line[k - 1].year <= y) && (k === line.length || y <= line[k].year)) return k; };
    const wrong = (line, y) => { for (let k = 0; k <= line.length; k++) if (!((k === 0 || line[k - 1].year <= y) && (k === line.length || y <= line[k].year))) return k; return null; };
    let y = yearOf(g.card); await cur.post(R + '/act', { place: right(g.line, y) });
    g = await view(W.jake); assert.equal(g.line.length, 2); assert.equal(g.last.ok, true); assert.equal(g.last.by, cur.nm);
    assert.equal(Object.fromEntries(g.scores.map((s) => [s.name, s.score]))[cur.nm], 1);
    const next = await whoseTurn(); assert.notEqual(next, cur, 'the turn moves on');
    // a wrong spot: no point, and the card slides to where it belongs
    let tries = 0; while (wrong(g.line, yearOf(g.card)) == null && tries++ < 5) { await W.jake.post(R + '/host', { skip: true }); g = await view(W.jake); }
    const placer = await whoseTurn(), before = Object.fromEntries(g.scores.map((s) => [s.name, s.score]))[placer.nm];
    y = yearOf(g.card); await placer.post(R + '/act', { place: wrong(g.line, y) });
    g = await view(W.lani); assert.equal(g.last.ok, false); assert.equal(g.last.year, y);
    assert.deepEqual(g.line.map((e) => e.year), g.line.map((e) => e.year).slice().sort((a, b) => a - b), 'the timeline stays in order');
    assert.equal(Object.fromEntries(g.scores.map((s) => [s.name, s.score]))[placer.nm], before);
    assert.equal((await placer.post(R + '/act', { place: 0 })).status, 400, 'one card a turn');
    // skips and plays to the end: everyone gets the same number of turns
    for (let i = 0; i < 20 && (await W.jake.get(R)).json.room.state === 'play'; i++) await W.jake.post(R + '/host', { skip: true });
    const r = (await W.jake.get(R)).json.room; assert.equal(r.state, 'done'); assert.equal(r.g.card, null);
    await W.jake.post(R + '/host', { close: true });
  });

  await t.test('Popular answers: hidden answers, two teams, hits, misses and points', async () => {
    const all = [W.jake, W.lani, ...more], R = await room('popular', all), view = async (c) => (await c.get(R)).json.room.g, host = (b) => W.jake.post(R + '/host', b);
    const R5 = await room('popular', all.slice(1, 6));
    assert.equal((await host({ start: true, options: { rounds: 3 } })).status, 200);
    assert.equal((await W.lani.post(R5 + '/host', { start: true })).status, 400, 'six players at least');
    let vs = {}; for (const c of all) vs[c.uid] = await view(c);
    const side = (s) => all.filter((c) => vs[c.uid].you.team === s); assert.equal(side(0).length, 3); assert.equal(side(1).length, 3);
    assert.equal((await W.jake.post(R + '/act', { reshuffle: true })).status, 200, 'the opener can reshuffle before the first guess');
    assert.equal((await W.lani.post(R + '/act', { reshuffle: true })).status, 403);
    for (const c of all) vs[c.uid] = await view(c);
    // answers: grouped with a, the, capitals and plurals ignored; nobody sees anyone else's
    const said = ['Pizza', 'pizza', 'a pizza', 'Tacos', 'taco', 'Sushi'];
    for (let i = 0; i < 5; i++) await all[i].post(R + '/act', { answer: said[i] });
    let g = await view(all[0]); assert.equal(g.phase, 'answer'); assert.deepEqual(g.board, []); assert.equal(g.answered.length, 5); assert.equal(g.mine, 'Pizza');
    assert.ok(!JSON.stringify((await all[1].get(R)).json).includes('Tacos'), 'not sent anyone else’s answer');
    await all[5].post(R + '/act', { answer: said[5] });
    g = await view(all[0]); assert.equal(g.phase, 'guess'); assert.equal(g.board.length, 3);
    assert.ok(g.board.every((x) => !('text' in x)), 'the board starts covered');
    assert.ok(!JSON.stringify((await all[0].get(R)).json).includes('Sushi'));
    const T = g.turn, on = (s) => all.filter((c) => vs[c.uid].you.team === s);
    assert.equal((await on(1 - T)[0].post(R + '/act', { guess: 'pizza' })).status, 400, 'the other team’s turn');
    await on(T)[0].post(R + '/act', { guess: 'PIZZAS' });
    g = await view(all[2]); assert.equal(g.board[0].text.toLowerCase(), 'pizza'); assert.equal(g.board[0].n, 3); assert.equal(g.board[0].team, T); assert.ok(!('text' in g.board[1]));
    assert.equal(g.turn, 1 - T, 'one answer a turn'); assert.equal(g.totals[T], 3);
    await on(1 - T)[1].post(R + '/act', { guess: 'burgers' });
    g = await view(all[2]); assert.equal(g.misses[1 - T], 1); assert.equal(g.turn, T); assert.equal(g.log[1].hit, 0);
    assert.equal((await on(T)[1].post(R + '/act', { guess: 'pizza' })).status, 400, 'already up');
    await on(T)[1].post(R + '/act', { guess: 'the taco' });
    await on(1 - T)[2].post(R + '/act', { guess: 'sushi' });
    g = await view(all[3]); assert.equal(g.phase, 'reveal', 'the board is cleared'); assert.equal(g.totals[T], 5); assert.equal(g.totals[1 - T], 1);
    assert.deepEqual(g.pts, T === 0 ? [5, 1] : [1, 5]);
    // round 2: three misses each ends it; the team still in keeps going alone
    await W.jake.post(R + '/act', { next: true });
    assert.equal((await W.jake.post(R + '/act', { reshuffle: true })).status, 400, 'only before the game is under way');
    for (const c of all) await c.post(R + '/act', { answer: 'stapler' });
    g = await view(all[0]); const T2 = g.turn;
    for (let i = 0; i < 3; i++) { await on(T2)[0].post(R + '/act', { guess: 'nope' + i }); g = await view(all[0]); if (i < 2) { await on(1 - T2)[0].post(R + '/act', { guess: 'nah' + i }); } }
    g = await view(all[0]); assert.equal(g.misses[T2], 3); assert.equal(g.turn, 1 - T2, 'the other team keeps going');
    await on(1 - T2)[0].post(R + '/act', { guess: 'zip' }); g = await view(all[0]); assert.equal(g.phase, 'reveal');
    assert.equal(g.board[0].text, 'stapler'); assert.equal(g.board[0].team, null); assert.equal(g.myRow, 0);
    await W.jake.post(R + '/act', { next: true }); await host({ skip: true }); await host({ skip: true });
    await W.jake.post(R + '/act', { next: true });
    const r = (await W.jake.get(R)).json.room; assert.equal(r.state, 'done');
    await host({ close: true }); await W.lani.post(R5 + '/host', { close: true });
  });
});
