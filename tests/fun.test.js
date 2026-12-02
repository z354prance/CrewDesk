'use strict';
// Home break cards: daily trivia (scored across the department, only for people with the card on Home), the daily word
// puzzle, and badges (only ever your own). Admins get none of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, seed } = require('./helpers');
const { TRIVIA, WORDS, questionOf, wordOf } = require('../server/fundata.js');

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const addCard = (c, ...keys) => c.put('/api/me/prefs', { home: { order: [], hidden: [], added: keys } });

test('fun: built-in data is well formed', () => {
  assert.ok(TRIVIA.length >= 100);
  for (const [qq, ch, a] of TRIVIA) { assert.ok(qq.length > 5); assert.equal(ch.length, 4); assert.ok(a >= 0 && a < 4); assert.equal(new Set(ch).size, 4, qq); }
  assert.ok(WORDS.length >= 200); assert.ok(WORDS.every((w) => /^[a-z]{5}$/.test(w))); assert.equal(new Set(WORDS).size, WORDS.length);
  assert.notEqual(wordOf('2026-11-12'), wordOf('2026-11-13'));
});

test('fun: trivia answers once a day, and the board counts only card holders in the department', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), qn = questionOf(today()), right = TRIVIA[qn][2], wrong = (right + 1) % 4;

  for (const p of ['/api/fun/trivia', '/api/fun/puzzle', '/api/fun/badges']) assert.equal((await s.admin.get(p)).status, 403, 'admins don’t get ' + p);
  assert.equal((await s.admin.post('/api/fun/trivia', { choice: 0 })).status, 403);

  let r = (await s.lani.get('/api/fun/trivia')).json;
  assert.equal(r.question, TRIVIA[qn][0]); assert.equal(r.mine, null); assert.equal(r.answer, undefined, 'the answer isn’t sent before you answer');
  assert.deepEqual(r.board.rows, [], 'nobody has the card on Home yet');

  assert.equal((await s.lani.post('/api/fun/trivia', { choice: 9 })).status, 400);
  r = (await s.lani.post('/api/fun/trivia', { choice: right })).json;
  assert.deepEqual(r.mine, { choice: right, correct: true, answer: right });
  assert.equal((await s.lani.post('/api/fun/trivia', { choice: wrong })).status, 400, 'one answer a day');
  assert.equal((await s.jake.post('/api/fun/trivia', { choice: wrong })).json.mine.correct, false);
  assert.equal((await s.olive.post('/api/fun/trivia', { choice: right })).status, 200);

  // the board: people in Lani's department with the card on Home
  assert.equal((await addCard(s.lani, 'trivia')).status, 200);
  await addCard(s.jake, 'trivia'); await addCard(s.olive, 'trivia');
  r = (await s.lani.get('/api/fun/trivia')).json;
  assert.deepEqual(r.board.rows.map((x) => [x.name, x.right, x.me]), [['Lani K', 1, true], ['Jake P', 0, false]]);
  assert.ok(!r.board.rows.some((x) => x.name.startsWith('Olive')), 'another team outside the department isn’t on it');
  const dina = (await s.dina.get('/api/fun/trivia')).json;
  assert.equal(dina.board.rows.length, 2, 'the director sees the department’s board');
  await s.jake.put('/api/me/prefs', { home: { order: [], hidden: ['trivia'], added: ['trivia'] } });
  assert.deepEqual((await s.lani.get('/api/fun/trivia')).json.board.rows.map((x) => x.name), ['Lani K'], 'a hidden card isn’t counted');
  // a team with no department plays on its own
  const ol = (await s.olive.get('/api/fun/trivia')).json.board;
  assert.deepEqual(ol.rows.map((x) => [x.me, x.right]), [[true, 1]], 'only Olive has the card on Team B');
});

test('fun: the daily puzzle', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), w = wordOf(today()), other = WORDS.filter((x) => x !== w);
  let r = (await s.lani.get('/api/fun/puzzle')).json;
  assert.deepEqual([r.guesses, r.done, r.answer], [[], false, null]);
  assert.equal((await s.lani.post('/api/fun/puzzle', { word: 'abc' })).status, 400);
  assert.equal((await s.lani.post('/api/fun/puzzle', { word: 'ab1de' })).status, 400);
  r = (await s.lani.post('/api/fun/puzzle', { word: other[0].toUpperCase() })).json;
  assert.equal(r.guesses.length, 1); assert.equal(r.answer, null, 'the word stays hidden until the end');
  assert.ok(r.guesses[0].marks.every((m) => [0, 1, 2].includes(m)));
  assert.equal((await s.lani.post('/api/fun/puzzle', { word: other[0] })).status, 400, 'no repeats');
  r = (await s.lani.post('/api/fun/puzzle', { word: w })).json;
  assert.deepEqual([r.solved, r.done, r.answer, r.guesses[1].marks], [true, true, w, [2, 2, 2, 2, 2]]);
  assert.equal((await s.lani.post('/api/fun/puzzle', { word: other[1] })).status, 400, 'done for the day');
  // six misses ends it and shows the word
  for (let i = 0; i < 6; i++) r = (await s.jake.post('/api/fun/puzzle', { word: other[i] })).json;
  assert.deepEqual([r.solved, r.done, r.answer], [false, true, w]);
  assert.equal((await s.lani.get('/api/fun/puzzle')).json.guesses.length, 2, 'each person has their own');
});

test('fun: badges are your own and stay once earned', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url), qn = questionOf(today());
  let b = (await s.lani.get('/api/fun/badges')).json;
  assert.equal(b.earned, 0);
  assert.ok(b.badges.some((x) => x.key === 'run-30'), 'agents get the showing-up badges');
  const tay = (await s.tay.get('/api/fun/badges')).json.badges;
  assert.ok(!tay.some((x) => x.key === 'run-30'), 'managers don’t');
  assert.ok(tay.length >= 100 && b.badges.length >= 120, 'at least 100 badges for everyone, more for agents');
  assert.equal(new Set(b.badges.map((x) => x.key)).size, b.badges.length); assert.equal(new Set(b.badges.map((x) => x.title)).size, b.badges.length, 'every badge has its own name');
  await s.lani.post('/api/fun/trivia', { choice: TRIVIA[qn][2] });
  b = (await s.lani.get('/api/fun/badges')).json;
  assert.deepEqual(b.badges.filter((x) => x.earned).map((x) => x.key), ['tdays-1']);
  assert.deepEqual(b.fresh.map((x) => x.key), ['tdays-1'], 'just earned, for the pop-up');
  assert.deepEqual((await s.lani.get('/api/fun/badges')).json.fresh, [], 'only once');
  await s.lani.post('/api/fun/puzzle', { word: wordOf(today()) });
  b = (await s.lani.get('/api/fun/badges')).json;
  assert.deepEqual(b.badges.filter((x) => x.earned).map((x) => x.key).sort(), ['pace-1', 'pquick-1', 'psolved-1', 'tdays-1']);
  assert.equal((await s.jake.get('/api/fun/badges')).json.earned, 0, 'someone else’s badges never show');
  await addCard(s.lani, 'badges', 'trivia', 'puzzle');
  b = (await s.lani.get('/api/fun/badges')).json;
  assert.ok(['breaks-1', 'breaks-3'].every((k) => b.badges.find((x) => x.key === k).earned), 'break cards on Home count');
  assert.equal(b.badges.find((x) => x.key === 'tright-10').have, 1, 'progress shows how far along');
  // there is no way to ask for another person's badges
  assert.equal((await s.tay.get('/api/fun/badges?user=' + s.ids.lani)).json.earned, 0);
});

test('fun: Home keeps all the new cards in the layout', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url);
  const keys = ['attention', 'celebrate', 'bulletin', 'onboard', 'catchup', 'reminders', 'teamtoday', 'status', 'week', 'mgrs', 'timers', 'adherence', 'metrics', 'coverage', 'teamcards', 'timeoff', 'myatt',
    'timehol', 'myshout', 'checklist', 'pins', 'upnext', 'weekahead', 'month', 'word', 'history', 'riddle', 'funfact', 'stretch', 'trivia', 'puzzle', 'badges'];
  assert.equal((await s.lani.put('/api/me/prefs', { home: { order: keys, hidden: [], added: keys } })).status, 200);
  const home = (await s.lani.get('/api/me')).json.user.prefs.home;
  assert.deepEqual(home.order, keys, 'more than 30 cards fit'); assert.deepEqual(home.added, keys);
});

test('fun: the daily sudoku (9×9)', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url);
  const S = require(require('node:path').join(__dirname, '..', 'server', 'sudoku.js'));
  const a = (await s.lani.get('/api/fun/sudoku')).json;
  assert.equal(a.given.length, 81); assert.equal(a.grid, a.given); assert.equal(a.solved, false);
  assert.equal((await s.jake.get('/api/fun/sudoku')).json.given, a.given, 'the same grid for everyone that day');
  assert.equal([...a.given].filter((c) => c !== '0').length, 32);
  const P = S.ofDay(a.day); assert.equal(P.given, a.given);
  assert.equal(S._test.count([...P.given].map(Number), 3), 1, 'one answer only');
  assert.notEqual(S.ofDay('2026-01-05').given, S.ofDay('2026-01-06').given, 'a new grid each day');
  // filling it in: the given cells stay; each person's own cells are kept
  const first = a.given.indexOf('0'), half = a.given.slice(0, first) + P.solution[first] + a.given.slice(first + 1);
  assert.equal((await s.lani.put('/api/fun/sudoku', { grid: half })).json.grid, half);
  assert.equal((await s.lani.get('/api/fun/sudoku')).json.grid, half); assert.equal((await s.jake.get('/api/fun/sudoku')).json.grid, a.given, 'only yours');
  const g1 = a.given.search(/[1-9]/), broke = a.given.slice(0, g1) + (a.given[g1] === '1' ? '2' : '1') + a.given.slice(g1 + 1);
  assert.equal((await s.lani.put('/api/fun/sudoku', { grid: broke })).status, 400, 'a given cell can’t be changed');
  for (const bad of ['123', a.given.replace(/0/, 'x'), null, P.solution + '1', P.solution.slice(0, 36)]) assert.equal((await s.lani.put('/api/fun/sudoku', { grid: bad })).status, 400);
  const wrong = P.solution.slice(0, first) + (P.solution[first] === '1' ? '2' : '1') + P.solution.slice(first + 1);
  assert.equal((await s.lani.put('/api/fun/sudoku', { grid: wrong })).json.solved, false, 'full but not right');
  const done = await s.lani.put('/api/fun/sudoku', { grid: P.solution }); assert.equal(done.json.solved, true);
  assert.equal((await s.lani.put('/api/fun/sudoku', { grid: a.given })).status, 400, 'done for today');
  assert.equal((await s.admin.get('/api/fun/sudoku')).status, 403); assert.equal((await s.admin.put('/api/fun/sudoku', { grid: P.solution })).status, 403);
  // a 6×6 grid saved before the card became 9×9 (even a solved one) is set aside: they start today's 9×9 fresh
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(require('node:path').join(srv.dir, 'crewdesk.db'));
  db.prepare("INSERT INTO fun_sudoku(user_id,day,grid,solved,at) VALUES(?,?,?,1,0)").run(s.ids.jake, a.day, '1'.repeat(36)); db.close();
  const j = (await s.jake.get('/api/fun/sudoku')).json; assert.equal(j.grid, a.given); assert.equal(j.solved, false);
  assert.equal((await s.jake.put('/api/fun/sudoku', { grid: P.solution })).json.solved, true);
});

test('fun: the quick game cards', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url);
  const B = require(require('node:path').join(__dirname, '..', 'server', 'games.js')).boards;
  const NAMES = ['lights', 'mines', 'tiles', 'number', 'typing', 'memory'];
  await t.test('never admins; the daily boards are the same for everyone', async () => {
    for (const g of NAMES) { assert.equal((await s.admin.get('/api/fun/' + g)).status, 403, g); assert.equal((await s.admin.post('/api/fun/' + g, {})).status, 403, g); }
    for (const g of ['lights', 'tiles']) assert.equal((await s.lani.get('/api/fun/' + g)).json.cells, (await s.jake.get('/api/fun/' + g)).json.cells, g);
    const a = (await s.lani.get('/api/fun/number')).json, b = (await s.jake.get('/api/fun/number')).json; assert.deepEqual([a.target, a.nums], [b.target, b.nums]);
    assert.deepEqual((await s.lani.get('/api/fun/mines')).json.cells, (await s.jake.get('/api/fun/mines')).json.cells);
    assert.notEqual(B.tilesOf('2026-01-05').start, B.tilesOf('2026-01-06').start);
  });
  const day = (await s.lani.get('/api/fun/lights')).json.day;
  await t.test('lights out', async () => {
    const L = B.lightsOf(day); let r = (await s.lani.get('/api/fun/lights')).json; assert.equal(r.cells, L.start); assert.equal(r.par, L.presses.length);
    assert.equal((await s.lani.post('/api/fun/lights', { press: 25 })).status, 400); assert.equal((await s.lani.post('/api/fun/lights', { press: 1.5 })).status, 400);
    r = (await s.lani.post('/api/fun/lights', { press: 3 })).json; assert.equal(r.moves, 1);
    r = (await s.lani.post('/api/fun/lights', { reset: true })).json; assert.deepEqual([r.cells, r.moves], [L.start, 0]);
    for (const i of L.presses) r = (await s.lani.post('/api/fun/lights', { press: i })).json;
    assert.equal(r.done, true); assert.equal(r.cells, '0'.repeat(25)); assert.deepEqual(r.stats, { best: L.presses.length, wins: 1, streak: 1 });
    assert.equal((await s.lani.post('/api/fun/lights', { press: 0 })).status, 400, 'done for today'); assert.equal((await s.lani.post('/api/fun/lights', { reset: true })).status, 400);
    assert.deepEqual((await s.jake.get('/api/fun/lights')).json.stats, { best: null, wins: 0, streak: 0 }, 'only your own');
  });
  await t.test('mini minesweeper', async () => {
    const M = B.minesOf(day); let r = (await s.lani.get('/api/fun/mines')).json;
    assert.equal(typeof r.cells[M.first], 'number', 'starts with a safe patch open'); assert.ok(!r.cells.includes('m') && !r.cells.includes('x'), 'mines stay hidden');
    const mine = [...M.mines][0]; r = (await s.lani.post('/api/fun/mines', { flag: mine })).json; assert.equal(r.cells[mine], 'f'); assert.equal(r.flags, 1);
    r = (await s.lani.post('/api/fun/mines', { open: mine })).json; assert.equal(r.lost, false, 'a flagged square doesn’t open');
    for (let i = 0; i < 36 && !r.done; i++) if (!M.mines.has(i)) r = (await s.lani.post('/api/fun/mines', { open: i })).json;   // a patch that opens the rest ends the game early
    assert.equal(r.done, true); assert.equal(r.cells.filter((c) => c === 'm').length, 6); assert.equal(r.stats.wins, 1);
    r = (await s.jake.post('/api/fun/mines', { open: mine })).json; assert.equal(r.lost, true); assert.equal(r.cells[mine], 'x'); assert.equal(r.stats.wins, 0);
    assert.equal((await s.jake.post('/api/fun/mines', { open: 0 })).status, 400); assert.equal((await s.lani.post('/api/fun/mines', { open: 36 })).status, 400);
  });
  await t.test('sliding tiles', async () => {
    const T = B.tilesOf(day), seen = new Map([[T.start, null]]), todo = [T.start]; let end = null;   // find a way home
    for (let h = 0; h < todo.length && !end; h++) { const c = todo[h]; for (let i = 0; i < 9; i++) { const n = B.tilesMove(c, i); if (n && !seen.has(n)) { seen.set(n, [c, i]); if (n === '123456780') { end = n; break; } todo.push(n); } } }
    const path = []; for (let c = end; seen.get(c); c = seen.get(c)[0]) path.unshift(seen.get(c)[1]);
    const far = [...T.start].findIndex((ch, i) => ch !== '0' && !B.tilesMove(T.start, i)); assert.equal((await s.lani.post('/api/fun/tiles', { move: far })).status, 400, 'not next to the gap');
    let r; for (const i of path) r = (await s.lani.post('/api/fun/tiles', { move: i })).json;
    assert.equal(r.done, true); assert.equal(r.moves, path.length); assert.equal(r.stats.best, path.length); assert.equal((await s.lani.post('/api/fun/tiles', { move: 5 })).status, 400);
  });
  await t.test('make the number', async () => {
    const N = B.numberOf(day); let r = (await s.lani.get('/api/fun/number')).json; assert.equal(r.nums.length, 6); assert.ok(r.target >= 101 && r.target <= 999);
    assert.equal((await s.lani.post('/api/fun/number', { a: 0, b: 0, op: '+' })).status, 400); assert.equal((await s.lani.post('/api/fun/number', { a: 0, b: 1, op: '^' })).status, 400); assert.equal((await s.lani.post('/api/fun/number', { a: 0, b: 9, op: '+' })).status, 400);
    r = (await s.lani.post('/api/fun/number', { a: 0, b: 1, op: '+' })).json; assert.equal(r.nums.length, 5); assert.equal(r.steps.length, 1);
    r = (await s.lani.post('/api/fun/number', { reset: true })).json; assert.deepEqual(r.nums, N.nums);
    for (const [x, op, y] of N.how) { const a = r.nums.lastIndexOf(x), b = r.nums.findIndex((v, i) => v === y && i !== a); assert.ok(a >= 0 && b >= 0); r = (await s.lani.post('/api/fun/number', { a, op, b })).json; }
    assert.equal(r.done, true); assert.equal(r.stats.best, N.how.length); assert.equal((await s.lani.post('/api/fun/number', { reset: true })).status, 400);
  });
  await t.test('typing sprint and memory match keep the day’s best and can be played again', async () => {
    let r = (await s.lani.get('/api/fun/typing')).json; assert.ok(r.words.length >= 60 && r.words.every((w) => /^[a-z]+$/.test(w))); assert.equal(r.today, null);
    for (const b of [{ wpm: 400, acc: 90 }, { wpm: 40, acc: 101 }, { wpm: 'fast', acc: 90 }, {}]) assert.equal((await s.lani.post('/api/fun/typing', b)).status, 400);
    r = (await s.lani.post('/api/fun/typing', { wpm: 52, acc: 96 })).json; assert.deepEqual(r.today, { best: 52, acc: 96, plays: 1 });
    r = (await s.lani.post('/api/fun/typing', { wpm: 41, acc: 100 })).json; assert.deepEqual(r.today, { best: 52, acc: 96, plays: 2 }); assert.equal(r.stats.best, 52);
    assert.equal((await s.lani.post('/api/fun/memory', { moves: 7 })).status, 400);
    r = (await s.lani.post('/api/fun/memory', { moves: 14 })).json; r = (await s.lani.post('/api/fun/memory', { moves: 11 })).json; r = (await s.lani.post('/api/fun/memory', { moves: 19 })).json;
    assert.deepEqual(r.today, { best: 11, plays: 3 }); assert.equal(r.stats.best, 11);
    assert.equal((await s.jake.get('/api/fun/memory')).json.today, null); assert.equal((await s.jake.get('/api/fun/typing')).json.stats.best, null);
  });
});

test('fun: solitaire, merge tiles and the word ladder', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url);
  const L = require(require('node:path').join(__dirname, '..', 'server', 'ladder.js'));
  for (const g of ['solitaire', 'merge', 'ladder']) { assert.equal((await s.admin.get('/api/fun/' + g)).status, 403, g); assert.equal((await s.admin.post('/api/fun/' + g, {})).status, 403, g); }

  // solitaire: wins and games are counted; the fewest moves to win is kept
  assert.equal((await s.lani.post('/api/fun/solitaire', { won: true, moves: 10 })).status, 400, 'can’t win in fewer than 52 moves');
  let r = (await s.lani.post('/api/fun/solitaire', { won: false })).json; assert.deepEqual([r.today.wins, r.today.games], [0, 1]);
  r = (await s.lani.post('/api/fun/solitaire', { won: true, moves: 140 })).json; r = (await s.lani.post('/api/fun/solitaire', { won: true, moves: 120 })).json;
  assert.deepEqual([r.today.wins, r.today.games, r.today.best, r.total, r.stats.best], [2, 3, 120, 2, 120]);
  assert.equal((await s.jake.get('/api/fun/solitaire')).json.today, null, 'only yours');

  // merge tiles: the day's best score and biggest tile
  for (const bad of [{ score: -1, top: 8 }, { score: 100, top: 12 }, { score: 1.5, top: 8 }]) assert.equal((await s.lani.post('/api/fun/merge', bad)).status, 400);
  await s.lani.post('/api/fun/merge', { score: 900, top: 128 }); r = (await s.lani.post('/api/fun/merge', { score: 400, top: 64 })).json;
  assert.deepEqual([r.today.best, r.today.top, r.today.plays, r.stats.best], [900, 128, 2, 900]);

  // word ladder: one a day for everyone; one letter at a time, words on the list, no repeats
  const a = (await s.lani.get('/api/fun/ladder')).json, D = L.ofDay(a.day);
  assert.deepEqual([a.from, a.to, a.chain, a.par, a.best], [D.from, D.to, [D.from], D.best.length - 1, null], 'the best way stays hidden until it’s done');
  assert.ok(a.par >= 4 && a.par <= 5); assert.equal((await s.jake.get('/api/fun/ladder')).json.to, a.to, 'the same for everyone');
  const step = (w) => s.lani.post('/api/fun/ladder', { word: w });
  assert.equal((await step('ab')).status, 400, 'four letters');
  const far = [...L.WORDS4].find((w) => [...w].filter((ch, i) => ch !== D.from[i]).length === 2); assert.equal((await step(far)).status, 400, 'only one letter');
  const fake = 'q' + D.from.slice(1); if (!L.WORDS4.has(fake)) assert.equal((await step(fake)).status, 400, 'must be on the list');
  r = (await step(D.best[1])).json; assert.deepEqual(r.chain, [D.from, D.best[1]]);
  assert.equal((await step(D.from)).status, 400, 'no going back to a word already used');
  r = (await s.lani.post('/api/fun/ladder', { undo: true })).json; assert.deepEqual(r.chain, [D.from]);
  for (const w of D.best.slice(1)) r = (await step(w)).json;
  assert.deepEqual([r.done, r.chain.length - 1, r.best], [true, a.par, D.best]);
  assert.equal((await step('test')).status, 400, 'done for today');
  assert.equal(L.shortest(D.from, D.to).length - 1, a.par);
});
