'use strict';
// Games, the drawing games. Draw and guess: only the artist draws and knows the word; a guesser gets it only by guessing
// it; the turn ends on the server's clock. Sketch chain: you only ever get the step before yours, without its author.
// A drawing is checked before it is kept.
const test = require('node:test'), assert = require('node:assert/strict');
const { startServer, seed, Client } = require('./helpers');
const { DRAW, SKETCH } = require('../server/play-draw.js');

const setup = async (t, env) => {
  const srv = await startServer(env); t.after(() => srv.stop());
  const W = await seed(srv.url), A = W.teams.A;
  const c = (await W.admin.post('/api/admin/users', { name: 'Kim Kay', username: 'kim', role: 'agent', teamId: A, createPerson: true })).json;
  const kim = await new Client(srv.url).login('kim', c.tempPassword); await kim.post('/api/me/password', { current: c.tempPassword, password: W.PW });
  await W.tay.put('/api/teams/' + A + '/modules', { games: true });
  const open = async (game, options) => {
    const id = (await W.tay.post('/api/play/rooms', { teamId: A, game })).json.id, R = '/api/play/rooms/' + id;
    for (const p of [W.jake, W.lani, kim]) await p.post(R + '/join');
    assert.equal((await W.tay.post(R + '/host', { start: true, options })).status, 200);
    return R;
  };
  return { W, kim, open, all: { tay: W.tay, jake: W.jake, lani: W.lani, kim } };
};
const view = async (c, R) => (await c.get(R)).json.room;
const LINE = { c: 1, w: 1, p: [10, 10, 500, 300, 990, 620] };

test('the drawing libraries', () => {
  assert.ok(DRAW.length >= 300, 'about 300 things to draw'); assert.equal(new Set(DRAW.map((w) => w.toLowerCase())).size, DRAW.length, 'no repeats');
  for (const w of DRAW) assert.match(w, /^[a-z][a-z’ -]{1,24}$/, w);
  assert.ok(SKETCH.length >= 60); assert.equal(new Set(SKETCH).size, SKETCH.length); for (const s of SKETCH) assert.ok(s.length <= 60, s);
});

test('Draw and guess', async (t) => {
  const { W, kim, open, all } = await setup(t);
  const R = await open('draw', { turns: 1, seconds: 60 });
  const who = async () => { const out = { guessers: [] }; for (const [n, c] of Object.entries(all)) { const v = await view(c, R); if (v.g.you.artist) { out.artist = c; out.name = n; } else out.guessers.push(c); } return out; };

  await t.test('only the artist gets the three words, and picks one', async () => {
    const { artist, guessers } = await who();
    const v = await view(artist, R); assert.equal(v.g.phase, 'choose'); assert.equal(v.g.picks.length, 3); assert.equal(v.g.turns, 4);
    for (const c of guessers) { const g = (await view(c, R)).g; assert.equal(g.picks, undefined); assert.equal(g.word, undefined); for (const w of v.g.picks) assert.ok(!JSON.stringify(g).includes('"' + w + '"')); }
    assert.equal((await guessers[0].post(R + '/act', { word: 0 })).status, 400, 'not the artist');
    assert.equal((await artist.post(R + '/act', { word: 7 })).status, 400);
    assert.equal((await artist.post(R + '/act', { stroke: LINE })).status, 400, 'no drawing before a word is picked');
    const r = (await artist.post(R + '/act', { word: 1 })).json.room; assert.equal(r.g.phase, 'draw'); assert.equal(r.g.word, v.g.picks[1]); assert.ok(r.g.left > 55000 && r.g.left <= 60000);
  });

  await t.test('only the artist draws, and a drawing is checked', async () => {
    const { artist, guessers } = await who();
    assert.equal((await guessers[0].post(R + '/act', { stroke: LINE })).status, 400); assert.equal((await guessers[0].post(R + '/act', { clear: true })).status, 400);
    for (const bad of [null, 'x', {}, { c: 0, w: 0, p: [1] }, { c: 0, w: 0, p: [1, 2, 3] }, { c: 6, w: 0, p: [1, 2] }, { c: 0, w: 3, p: [1, 2] }, { c: 0, w: 0, p: [1, 1001] }, { c: 0, w: 0, p: [-1, 5] }, { c: 0, w: 0, p: ['<b>', 5] }, { c: '0;x', w: 0, p: [1, 2] }, { c: 0, w: 0, p: Array(2002).fill(5) }])
      assert.equal((await artist.post(R + '/act', { stroke: bad })).status, 400, JSON.stringify(bad).slice(0, 40));
    assert.equal((await artist.post(R + '/act', { stroke: { ...LINE, extra: '<script>', p: [10.4, 10, 500, 300, 990, 620] } })).status, 200);
    assert.equal((await artist.post(R + '/act', { stroke: { c: 0, w: 2, p: [5, 5] } })).status, 200);
    let g = (await view(guessers[0], R)).g; assert.deepEqual(g.strokes, [LINE, { c: 0, w: 2, p: [5, 5] }], 'kept clean, nothing extra');
    await artist.post(R + '/act', { undo: true }); g = (await view(guessers[1], R)).g; assert.equal(g.strokes.length, 1);
    await artist.post(R + '/act', { clear: true }); assert.equal((await view(guessers[1], R)).g.strokes.length, 0);
    await artist.post(R + '/act', { stroke: LINE });
  });

  await t.test('a guesser sees dashes until they get it; right guesses stay hidden from the others', async () => {
    const { artist, guessers, name } = await who(); const word = (await view(artist, R)).g.word;
    const hidden = (g) => { assert.equal(g.word, undefined); assert.equal(g.hint, word.replace(/[a-z0-9]/gi, '_')); assert.ok(!JSON.stringify(g).toLowerCase().includes(word.toLowerCase()), 'the word is nowhere in the view'); };
    for (const c of guessers) hidden((await view(c, R)).g);
    assert.equal((await artist.post(R + '/act', { guess: word })).status, 400, 'the artist doesn’t guess');
    assert.equal((await guessers[0].post(R + '/act', { guess: '  ' })).status, 400);
    let r = (await guessers[0].post(R + '/act', { guess: 'a <b>wrong</b> one' })).json.room; hidden(r.g); assert.equal(r.g.feed.at(-1).text, 'a <b>wrong</b> one'); assert.equal(r.g.you.got, false);
    r = (await guessers[0].post(R + '/act', { guess: ' ' + word.toUpperCase().replace(/ /g, '') + '! ' })).json.room; assert.equal(r.g.word, word, 'case, spaces and punctuation don’t matter'); assert.equal(r.g.you.got, true);
    assert.deepEqual(r.g.feed.at(-1), { name: r.players.find((p) => p.me).name, ok: true }, 'the room hears "got it", not the word');
    hidden((await view(guessers[1], R)).g);
    assert.equal((await guessers[0].post(R + '/act', { guess: word })).status, 400, 'already got it');
    await guessers[1].post(R + '/act', { guess: word }); r = (await view(guessers[2], R)); assert.equal(r.g.phase, 'draw'); hidden(r.g);
    r = (await guessers[2].post(R + '/act', { guess: word })).json.room; assert.equal(r.g.phase, 'reveal', 'everyone has it'); assert.equal(r.g.word, word);
    const score = Object.fromEntries(r.g.scores.map((s) => [s.id, s.score])), id = async (c) => (await view(c, R)).players.find((p) => p.me).id;
    assert.deepEqual([score[await id(guessers[0])], score[await id(guessers[1])], score[await id(guessers[2])], score[await id(artist)]], [3, 2, 2, 3], 'three for the first, two after, one to the artist for each');
    assert.equal((await artist.post(R + '/act', { stroke: LINE })).status, 400, 'the drawing is finished'); assert.ok(name);
  });

  await t.test('whoever opened the room moves it on; everyone draws once; an artist who leaves is skipped', async () => {
    assert.equal((await W.jake.post(R + '/act', { next: true })).status, 403);
    let r = (await W.tay.post(R + '/act', { next: true })).json.room; assert.deepEqual([r.g.phase, r.g.turn], ['choose', 2]);
    const second = await who();
    if (second.artist !== W.tay) { await second.artist.post(R + '/leave'); r = await view(W.tay, R); assert.deepEqual([r.g.phase, r.g.turn], ['choose', 3], 'on to the next artist'); await second.artist.post(R + '/join'); }
    for (let i = 0; i < 6 && r.state === 'play'; i++) { r = (await W.tay.post(R + '/host', { skip: true })).json.room; }
    assert.equal(r.state, 'done'); assert.equal(r.g.phase, 'done'); assert.equal(r.g.scores.length, 4);
  });

  await t.test('never admins or people outside the room', async () => {
    assert.equal((await W.admin.get(R)).status, 403); assert.equal((await W.admin.post(R + '/act', { guess: 'cat' })).status, 403);
    const o = await view(W.olive, R); assert.deepEqual(Object.keys(o).sort(), ['asked', 'canJoin', 'id', 'outside']); assert.equal((await W.olive.post(R + '/act', { guess: 'cat' })).status, 403);
    assert.ok(kim);
  });
});

test('Draw and guess: the turn ends on the server’s clock', async (t) => {
  const { W, open, all } = await setup(t, { PLAY_DRAW_SECONDS: '1' });
  const R = await open('draw', {});
  let artist; for (const c of Object.values(all)) if ((await view(c, R)).g.you.artist) artist = c;
  const word = (await artist.post(R + '/act', { word: 0 })).json.room.g.word, guesser = Object.values(all).find((c) => c !== artist);
  await new Promise((ok) => setTimeout(ok, 1300));
  assert.equal((await guesser.post(R + '/act', { guess: word })).status, 400, 'too late');
  const r = await view(guesser, R); assert.equal(r.g.phase, 'reveal'); assert.equal(r.g.word, word); assert.ok(r.g.scores.every((s) => s.score === 0)); assert.ok(W);
});

test('Sketch chain', async (t) => {
  const { W, open, all } = await setup(t);
  const R = await open('sketch', { steps: 4 });
  const mark = (n, r) => ({ c: 0, w: 0, p: [Object.keys(all).indexOf(n) * 10 + r, 7] });   // a drawing that says who made it and when

  await t.test('write, draw, describe, draw: each step shows only the one before it, without its author', async () => {
    for (let r = 1; r <= 4; r++) {
      for (const [n, c] of Object.entries(all)) {
        const g = (await view(c, R)).g; assert.deepEqual([g.phase, g.round, g.rounds, g.kind], ['play', r, 4, r % 2 ? 'write' : 'draw']);
        assert.ok(!JSON.stringify(g).includes('"by"'), 'no names while playing');
        if (r === 1) { assert.equal(g.prev, null); assert.ok(g.starter); }
        else if (g.kind === 'draw') { assert.match(g.prev.text, new RegExp('^words ' + (r - 1) + ' by (tay|jake|lani|kim)$')); assert.ok(!g.prev.text.endsWith(n)); assert.equal(JSON.stringify(g).split('words ').length - 1, 1, 'one earlier step and no more'); }
        else { assert.equal(g.prev.strokes.length, 1); assert.equal(g.prev.strokes[0].p[0] % 10, r - 1); assert.notEqual(Math.floor(g.prev.strokes[0].p[0] / 10), Object.keys(all).indexOf(n)); assert.ok(!JSON.stringify(g).includes('words '), 'the words behind the drawing stay hidden'); }
        if (g.kind === 'draw') {
          assert.equal((await c.post(R + '/act', { line: 'words instead' })).status, 400, 'this step is a drawing'); assert.equal((await c.post(R + '/act', { strokes: [] })).status, 400);
          assert.equal((await c.post(R + '/act', { strokes: [{ c: 9, w: 0, p: [1, 2] }] })).status, 400); assert.equal((await c.post(R + '/act', { strokes: Array(501).fill(LINE) })).status, 400);
          assert.equal((await c.post(R + '/act', { strokes: [mark(n, r)] })).status, 200);
        } else {
          assert.equal((await c.post(R + '/act', { strokes: [LINE] })).status, 400, 'this step is words'); assert.equal((await c.post(R + '/act', { line: 'x'.repeat(121) })).status, 400);
          assert.equal((await c.post(R + '/act', { line: 'words ' + r + ' by ' + n })).status, 200);
        }
      }
    }
  });

  await t.test('the chains are shown one at a time with who made each step, then all of them', async () => {
    let r = await view(W.jake, R); assert.deepEqual([r.g.phase, r.g.show, r.g.of], ['reveal', 1, 4]);
    assert.deepEqual(r.g.chain.map((s) => (s.text != null ? 'text' : 'strokes')), ['text', 'strokes', 'text', 'strokes']); assert.equal(new Set(r.g.chain.map((s) => s.by)).size, 4);
    assert.equal((await W.jake.post(R + '/act', { next: true })).status, 403);
    for (let i = 0; i < 4; i++) r = (await W.tay.post(R + '/act', { next: true })).json.room;
    assert.equal(r.state, 'done'); assert.equal(r.g.chains.length, 4); assert.ok(r.g.chains.every((c) => c.length === 4));
  });

  await t.test('whoever opened the room can move on without waiting, or end the game early', async () => {
    await W.tay.post(R + '/host', { again: true }); await W.tay.post(R + '/host', { start: true, options: { steps: 6 } });
    await W.jake.post(R + '/act', { line: 'only one' });
    let r = (await W.tay.post(R + '/host', { skip: true })).json.room; assert.deepEqual([r.g.phase, r.g.round, r.g.rounds], ['play', 2, 6]);
    const kinds = []; for (const c of Object.values(all)) kinds.push((await view(c, R)).g.kind);
    assert.deepEqual(kinds.sort(), ['draw', 'write', 'write', 'write'], 'a chain nobody started gets words first');
    r = (await W.tay.post(R + '/host', { end: true })).json.room; assert.equal(r.g.phase, 'reveal', 'ending early still shows what was made');
  });
});
