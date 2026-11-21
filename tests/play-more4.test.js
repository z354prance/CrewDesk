'use strict';
// Games (crewdesk285): Missing letters, Crack the code and Sink the fleet. The phrase, the code and the other team's
// fleet are never sent before they should be; turns, scoring and the end of each game.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client } = require('./helpers');
const { PHRASES } = require('../server/play-phrases.js');

test('games: Missing letters, Crack the code and Sink the fleet', async (t) => {
  const srv = await startServer({ PLAY_LETTERS_FIRST: 'Better late than never' }); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A, PW = W.PW;
  const mkUser = async (name, username) => {
    const c = (await W.admin.post('/api/admin/users', { name, username, role: 'agent', teamId: A, createPerson: true })).json;
    const s = await new Client(srv.url).login(username, c.tempPassword); await s.post('/api/me/password', { current: c.tempPassword, password: PW });
    return Object.assign(s, { uid: c.id, nm: name });
  };
  const kim = await mkUser('Kim Kay', 'kim'), ray = await mkUser('Ray Q', 'rayq');
  Object.assign(W.jake, { uid: W.ids.jake, nm: 'Jake P' }); Object.assign(W.lani, { uid: W.ids.lani, nm: 'Lani K' });
  await W.tay.put('/api/teams/' + A + '/modules', { games: true });
  const room = async (game, who, options) => { const rid = (await who[0].post('/api/play/rooms', { teamId: A, game })).json.id, R = '/api/play/rooms/' + rid; for (const c of who.slice(1)) await c.post(R + '/join');
    assert.equal((await who[0].post(R + '/host', { start: true, options: options || {} })).status, 200); return R; };
  const view = async (c, R) => (await c.get(R)).json.room.g;

  await t.test('the phrase library is well formed', () => {
    const all = Object.values(PHRASES).flat(); assert.ok(all.length >= 250); assert.equal(new Set(all).size, all.length);
    for (const p of all) { assert.match(p, /^[A-Za-z’' -]+$/, p); assert.ok(p.length <= 40, p); }
  });

  await t.test('Missing letters: the phrase stays hidden; letters, turns, solving and points', async () => {
    const who = [W.jake, W.lani, kim], R = await room('letters', who, { rounds: 3 });
    let g = await view(W.jake, R); const turnOf = async () => { for (const c of who) if ((await view(c, R)).turn.me) return c; };
    assert.ok(g.board.every((ch) => ch === null || !/[A-Za-z]/.test(ch)), 'no letter is sent before it’s called');
    const phrase = 'Better late than never'; assert.equal(g.board.length, phrase.length); assert.ok(!JSON.stringify((await W.lani.get(R)).json).includes(phrase));
    let cur = await turnOf(), other = who.find((c) => c !== cur);
    assert.equal((await other.post(R + '/act', { letter: 'E' })).status, 400, 'not their turn');
    const up = phrase.toUpperCase(), hitC = [...new Set(up.replace(/[^A-Z]/g, ''))].find((c) => !'AEIOU'.includes(c)), missC = 'QZXJKVWYBFGPMHCDLNRST'.split('').find((c) => !up.includes(c));
    const n = up.split('').filter((c) => c === hitC).length;
    await cur.post(R + '/act', { letter: hitC.toLowerCase() }); g = await view(W.jake, R);
    assert.equal(g.turn.name, cur.nm, 'a hit keeps the turn'); assert.ok(g.board.includes(hitC)); assert.equal(g.scores.find((s) => s.name === cur.nm).score, n);
    assert.equal((await cur.post(R + '/act', { letter: hitC })).status, 400, 'already called');
    if (missC) { await cur.post(R + '/act', { letter: missC }); g = await view(W.jake, R); assert.notEqual(g.turn.name, cur.nm, 'a miss passes the turn'); cur = await turnOf(); }
    // a wrong solve passes; a right one scores 5 plus the letters still hidden
    await cur.post(R + '/act', { solve: 'nothing like it' }); g = await view(W.jake, R); assert.notEqual(g.turn.name, cur.nm); assert.equal(g.phase, 'play');
    cur = await turnOf(); const before = g.scores.find((s) => s.name === cur.nm).score, hidden = g.hidden;
    await cur.post(R + '/act', { solve: '  ' + phrase.toLowerCase().replace(/[’'-]/g, '') + ' ' });
    g = await view(other, R); assert.equal(g.phase, 'reveal'); assert.equal(g.solver, cur.nm); assert.equal(g.scores.find((s) => s.name === cur.nm).score, before + 5 + hidden);
    assert.ok(g.board.every((ch) => ch !== null));
    assert.equal((await W.lani.post(R + '/act', { next: true })).status, 403);
    await W.jake.post(R + '/act', { next: true }); g = await view(W.jake, R); assert.equal(g.round, 2); assert.deepEqual(g.called, []);
    await W.jake.post(R + '/host', { close: true });
  });

  await t.test('Crack the code: race boards stay private; marks; points; together takes turns', async () => {
    const who = [W.jake, W.lani, kim], R = await room('code', who, { mode: 'Race', rounds: 1 });
    let g = await view(W.lani, R); assert.ok(!('secret' in g)); assert.equal(g.together, false);
    assert.equal((await W.lani.post(R + '/act', { guess: [0, 1, 2] })).status, 400);
    assert.equal((await W.lani.post(R + '/act', { guess: [0, 1, 2, 6] })).status, 400);
    await W.lani.post(R + '/act', { guess: [0, 0, 1, 1] });
    g = await view(W.lani, R); assert.equal(g.rows.length, 1); const m = g.rows[0]; assert.ok(m.exact + m.near <= 4);
    let j = await view(W.jake, R); assert.equal(j.rows.length, 0); assert.equal(j.others.find((o) => o.name === 'Lani K').tries, 1); assert.ok(!('rows' in j.others[0]), 'only counts before the code shows');
    // find the code from the marks (brute force over 1296 codes) and crack it
    const mark = (s, q) => { const ex = q.filter((c, k) => c === s[k]).length; let cm = 0; for (let c = 0; c < 6; c++) cm += Math.min(s.filter((x) => x === c).length, q.filter((x) => x === c).length); return [ex, cm - ex]; };
    const all = []; for (let a = 0; a < 1296; a++) all.push([a % 6, Math.floor(a / 6) % 6, Math.floor(a / 36) % 6, Math.floor(a / 216)]);
    const crack = async (c) => { let cand = all.slice(); for (let k = 0; k < 10; k++) { const v = await view(c, R); if (v.done) return v; cand = cand.filter((s) => v.rows.every((r) => { const [e, n] = mark(s, r.guess); return e === r.exact && n === r.near; })); await c.post(R + '/act', { guess: cand[0] }); } return view(c, R); };
    g = await crack(W.lani); assert.ok(g.done); const tries = g.rows.length; assert.equal(g.rows[tries - 1].exact, 4);
    assert.equal(g.scores.find((s) => s.name === 'Lani K').score, 11 - tries);
    assert.equal((await W.lani.post(R + '/act', { guess: [0, 0, 0, 0] })).status, 400, 'done with this code');
    assert.equal(g.phase, 'play', 'the others are still going');
    await crack(W.jake); await crack(kim);
    g = await view(W.jake, R); assert.equal(g.phase, 'reveal'); assert.equal(g.secret.length, 4); assert.ok(g.others.every((o) => Array.isArray(o.rows)));
    await W.jake.post(R + '/host', { close: true });
    // together: one shared board, in turns
    const R2 = await room('code', who, { mode: 'Together', rounds: 1 });
    g = await view(W.jake, R2); assert.equal(g.together, true);
    let cur = who.find((c) => c.nm === g.turn.name); const nxt = who.find((c) => c !== cur);
    if (!(await view(nxt, R2)).turn.me) assert.equal((await nxt.post(R2 + '/act', { guess: [1, 1, 1, 1] })).status, 400);
    await cur.post(R2 + '/act', { guess: [1, 2, 3, 4] }); g = await view(kim, R2); assert.equal(g.rows.length, 1); assert.equal(g.rows[0].by, cur.nm); assert.notEqual(g.turn.name, cur.nm);
    await W.jake.post(R2 + '/host', { skip: true }); g = await view(kim, R2); assert.equal(g.phase, 'reveal'); assert.ok(g.secret);
    await W.jake.post(R2 + '/host', { close: true });
  });

  await t.test('Sink the fleet: fleets stay hidden until sunk; setup, turns, hits fire again, the win', async () => {
    const who = [W.jake, W.lani, kim, ray], R = await room('fleet', who, { size: '8 by 8' });
    const vs = {}; for (const c of who) vs[c.uid] = await view(c, R);
    const on = (s) => who.filter((c) => vs[c.uid].you.team === s); assert.equal(on(0).length, 2);
    const a = on(0)[0], b = on(1)[0], va = vs[a.uid];
    assert.equal(va.phase, 'setup'); assert.equal(va.boards[0].ships.length, 4, 'my team’s fleet'); assert.equal(va.boards[1].ships.length, 0, 'never the other fleet');
    assert.ok(va.boards[1].roster.every((s) => s.hits === null));
    const cellsB = (await view(b, R)).boards[1].ships.flatMap((s) => s.cells);
    assert.ok(!JSON.stringify((await a.get(R)).json.room.g.boards[1]).includes('cells'));
    assert.equal((await a.post(R + '/act', { fire: 0 })).status, 400, 'not until both are ready');
    await a.post(R + '/act', { shuffle: true }); assert.notDeepEqual((await view(a, R)).boards[0].ships, va.boards[0].ships);
    assert.equal((await W.lani.post(R + '/act', { reshuffle: true })).status, W.lani === who[0] ? 200 : 403);
    await a.post(R + '/act', { ready: true }); await b.post(R + '/act', { ready: true });
    let g = await view(a, R); assert.equal(g.phase, 'battle');
    assert.equal((await a.post(R + '/act', { shuffle: true })).status, 400, 'the ships are set');
    // play it out: each team fires at the other's ships (the test peeks at both fleets via each team's own view)
    const fleetOf = async (s) => (await view(on(s)[0], R)).boards[s].ships.flatMap((x) => x.cells);
    const targets = [await fleetOf(1), await fleetOf(0)];
    const misses = [[], []]; for (const s of [0, 1]) for (let i = 0; i < 64 && misses[s].length < 3; i++) if (!targets[s].includes(i)) misses[s].push(i);
    g = await view(a, R); let T = g.turn;
    assert.equal((await on(1 - T)[0].post(R + '/act', { fire: 0 })).status, 400, 'the other team’s turn');
    await on(T)[0].post(R + '/act', { fire: targets[T][0] }); g = await view(a, R); assert.equal(g.turn, T, 'a hit fires again'); assert.equal(g.log[0].hit, true);
    assert.equal((await on(T)[1].post(R + '/act', { fire: targets[T][0] })).status, 400, 'already called');
    await on(T)[1].post(R + '/act', { fire: misses[T][0] }); g = await view(a, R); assert.equal(g.turn, 1 - T, 'a miss passes');
    T = 1 - T; await on(T)[0].post(R + '/act', { fire: misses[T][0] }); T = 1 - T;
    // sink one ship: it then shows to the other team
    const viewT = await view(on(T)[0], R), enemy = (await view(on(1 - T)[0], R)).boards[1 - T].ships, ship = enemy.find((s) => !s.cells.includes(targets[T][0])) || enemy[0];
    for (const i of ship.cells) if (!new Map(viewT.boards[1 - T].shots).has(i)) await on(T)[0].post(R + '/act', { fire: i });
    g = await view(on(T)[0], R); assert.ok(g.boards[1 - T].ships.some((s) => s.name === ship.name && s.sunk), 'a sunk ship shows'); assert.equal(g.boards[1 - T].ships.length, 1 + (enemy.find((s) => s.cells.includes(targets[T][0]) && s !== ship && s.cells.every((i) => new Map(g.boards[1 - T].shots).has(i))) ? 1 : 0));
    assert.ok(g.log[g.log.length - 1].sunk);
    for (const i of targets[T]) { const v = await view(on(T)[0], R); if (v.phase !== 'battle') break; if (!new Map(v.boards[1 - T].shots).has(i)) await on(T)[0].post(R + '/act', { fire: i }); }
    const r = (await a.get(R)).json.room; assert.equal(r.state, 'done'); assert.equal(r.g.winner, T); assert.equal(r.g.boards[1 - r.g.you.team].ships.length, 4, 'both fleets show at the end');
    assert.ok(cellsB.length >= 0);
    await who[0].post(R + '/host', { close: true });
  });
});
