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

test('fun: the mini sudoku', async (t) => {
  const srv = await startServer(); t.after(() => srv.stop());
  const s = await seed(srv.url);
  const S = require(require('node:path').join(__dirname, '..', 'server', 'sudoku.js'));
  const a = (await s.lani.get('/api/fun/sudoku')).json;
  assert.equal(a.given.length, 36); assert.equal(a.grid, a.given); assert.equal(a.solved, false);
  assert.equal((await s.jake.get('/api/fun/sudoku')).json.given, a.given, 'the same grid for everyone that day');
  assert.equal([...a.given].filter((c) => c !== '0').length, 14);
  const P = S.ofDay(a.day); assert.equal(P.given, a.given);
  assert.equal(S._test.count([...P.given].map(Number), 3), 1, 'one answer only');
  assert.notEqual(S.ofDay('2026-01-05').given, S.ofDay('2026-01-06').given, 'a new grid each day');
  // filling it in: the given cells stay; each person's own cells are kept
  const first = a.given.indexOf('0'), half = a.given.slice(0, first) + P.solution[first] + a.given.slice(first + 1);
  assert.equal((await s.lani.put('/api/fun/sudoku', { grid: half })).json.grid, half);
  assert.equal((await s.lani.get('/api/fun/sudoku')).json.grid, half); assert.equal((await s.jake.get('/api/fun/sudoku')).json.grid, a.given, 'only yours');
  const g1 = a.given.indexOf(a.given.match(/[1-6]/)[0]), broke = (a.given[g1] === '1' ? '2' : '1') + a.given.slice(1);
  if (g1 === 0) assert.equal((await s.lani.put('/api/fun/sudoku', { grid: broke })).status, 400, 'a given cell can’t be changed');
  for (const bad of ['123', a.given.replace(/0/, '7'), null, P.solution + '1']) assert.equal((await s.lani.put('/api/fun/sudoku', { grid: bad })).status, 400);
  const wrong = P.solution.slice(0, first) + (P.solution[first] === '1' ? '2' : '1') + P.solution.slice(first + 1);
  assert.equal((await s.lani.put('/api/fun/sudoku', { grid: wrong })).json.solved, false, 'full but not right');
  const done = await s.lani.put('/api/fun/sudoku', { grid: P.solution }); assert.equal(done.json.solved, true);
  assert.equal((await s.lani.put('/api/fun/sudoku', { grid: a.given })).status, 400, 'done for today');
  assert.equal((await s.admin.get('/api/fun/sudoku')).status, 403); assert.equal((await s.admin.put('/api/fun/sudoku', { grid: P.solution })).status, 403);
});
