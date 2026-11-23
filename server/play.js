'use strict';
// Games (team module "games", agreed Nov 19; front end public/play.js): games a team plays together, on their own page.
// Nothing to do with Messages (which Zulip may replace) and nothing like the one-person game cards (games.js).
//
//  - A team's manager turns the module on. Anyone on a team with it on (its agents, home or extra, and its manager) opens
//    a room for that team and picks a game. The room shows under Open games for that team.
//  - Visitors: someone outside the team who has the room's link asks to join, and the opener lets them in or not. An
//    outsider learns nothing about a room but that it exists, until they're in. Never admins.
//  - The opener can remove a player, skip the round, end the game early and close the room. If the opener leaves, the
//    room passes to the next player.
//  - ROOMS LIVE IN MEMORY ONLY. Nothing anyone writes in a game is stored, backed up or logged, and scores are gone when
//    the room closes (after two idle hours at the latest, or a restart). The log gets "a room was opened" and no more.
//  - Live: one server-sent stream per open room tab (/api/play/stream?room=N). An event only says "the room changed";
//    the tab then reads its own view of the room, so nobody is ever sent what they shouldn't see yet (other guesses,
//    the rest of a story).
//  - Each game is an entry in GAMES: start(room, opts), act(room, uid, body), skip(room), view(room, uid).
//    Optional: left(room, uid), finish(room). view() decides exactly what each player is sent.
//  - The games and their built-in libraries (all written for CrewDesk; teams don't add their own):
//      Closest guess, Story chain (play-data.js) · Trivia (play-trivia-1.js, play-trivia-2.js) · Bluff the answer,
//      Word grid (play-words.js) · Draw and guess, Sketch chain (play-draw.js; a drawing is a list of strokes) ·
//      Who wrote it?, The outsider, Yes or no (play-more.js) · Rank it (play-rank.js) · In order (play-order.js) ·
//      Popular answers (play-popular.js) · Missing letters (play-phrases.js) · Crack the code and Sink the fleet (no
//      library).
const crypto = require('node:crypto');
const { CLOSEST, STARTERS } = require('./play-data.js');
const { BLUFF, WORDS } = require('./play-words.js');
const { DRAW, SKETCH } = require('./play-draw.js');
const { PROMPTS, OUTSIDER, THINGS } = require('./play-more.js');   // Who wrote it?, The outsider and Yes or no
const { RANK } = require('./play-rank.js');   // Rank it
const { EVENTS } = require('./play-order.js');   // In order
const { POPULAR } = require('./play-popular.js');   // Popular answers
const { PHRASES } = require('./play-phrases.js');   // Missing letters
const TRIVIA = { ...require('./play-trivia-1.js'), ...require('./play-trivia-2.js') };   // ten categories, sixty questions each
module.exports = function setupPlay(x) {
  const homeFirst = x.homeFirst;   // the person's own team first (server.js)
  const { q, now, route, bad, deny, HttpError, audit, personTeams, MODS } = x;
  const IDLE_MS = 2 * 3600e3, MAX_PLAYERS = 30, MAX_ROOMS_TEAM = 12, LINE_MAX = 240;
  const rooms = new Map();   // id -> room
  const userRow = (id) => q('SELECT id, name, role, person_id, demo, disabled FROM users WHERE id=?').get(+id);
  const teamRow = (id) => q('SELECT id, name, owner_id FROM teams WHERE id=?').get(+id);
  const onTeam = (user, t) => !!t && user.role !== 'admin' && (t.owner_id === user.id || personTeams(user.person_id).includes(t.id));
  // the teams I can open a room for: mine (as an agent) or the ones I manage, with Games on
  const myTeams = (user) => (user.role === 'admin' ? [] : homeFirst(user, [...new Set(personTeams(user.person_id).concat(q('SELECT id FROM teams WHERE owner_id=?').all(user.id).map((r) => r.id)))]
    .filter((id) => MODS.isOn(id, 'games')).map(teamRow).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))))
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // a, the, capitals, punctuation and a plural don't matter: berries = berry, boxes = box, shoes = shoe, glasses = glass
  const normAns = (s) => String(s).toLowerCase().trim().replace(/^(an?|the)\s+/, '').replace(/[^a-z0-9]/g, '').replace(/ies$/, 'y').replace(/(ss|x|z|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
  const nameOf = (room, uid) => (room.players.get(uid) || room.gone.get(uid) || {}).name || 'Someone';

  // a drawing: strokes of { c: pen color 0-5, w: pen width 0-2, p: [x, y, x, y...] } on a 1000 by 625 board
  const noRead = () => bad('That drawing couldn’t be read.');
  const cleanStroke = (s) => {
    if (!s || typeof s !== 'object' || !Array.isArray(s.p) || s.p.length < 2 || s.p.length > 2000 || s.p.length % 2) noRead();
    const c = +s.c, w = +s.w; if (!Number.isInteger(c) || c < 0 || c > 5 || !Number.isInteger(w) || w < 0 || w > 2) noRead();
    return { c, w, p: s.p.map((n) => { const v = Math.round(+n); if (!(v >= 0 && v <= 1000)) noRead(); return v; }) };
  };
  const cleanDrawing = (list) => { if (!Array.isArray(list) || list.length > 500) noRead(); const out = list.map(cleanStroke); if (out.reduce((n, s) => n + s.p.length, 0) > 120000) bad('That drawing is too detailed to send. Clear some of it.'); return out; };
  // ---------- the games ----------
  const GAMES = {
    closest: {
      name: 'Closest guess', about: 'A number question comes up and everyone guesses. The closest guess wins the round.', min: 2,
      options: [{ id: 'rounds', label: 'Questions', choices: [5, 8, 12], def: 8 }],
      start(room, o) {
        const n = [5, 8, 12].includes(+o.rounds) ? +o.rounds : 8;
        room.g = { qs: shuffle(CLOSEST.slice()).slice(0, n), i: 0, phase: 'guess', guesses: new Map(), scores: new Map(), last: null };
      },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the answer first.'); this.next(room); return; }
        if (g.phase !== 'guess') bad('That question is closed.');
        const v = typeof b.guess === 'number' ? b.guess : parseFloat(String(b.guess == null ? '' : b.guess).replace(/,/g, ''));
        if (!isFinite(v) || Math.abs(v) > 1e12) bad('Type a number.');
        g.guesses.set(uid, v);
        if ([...room.players.keys()].every((id) => g.guesses.has(id))) this.reveal(room);
      },
      reveal(room) {
        const g = room.g, Q = g.qs[g.i], rows = [...g.guesses].filter(([id]) => room.players.has(id)).map(([id, v]) => ({ id, name: nameOf(room, id), guess: v, off: Math.abs(v - Q[1]) }));
        const best = rows.length ? Math.min(...rows.map((r) => r.off)) : null;
        for (const r of rows) if (r.off === best) { r.won = true; g.scores.set(r.id, (g.scores.get(r.id) || 0) + 1); }
        g.last = { rows: rows.sort((a, b) => a.off - b.off || a.name.localeCompare(b.name)) }; g.phase = 'reveal';
      },
      next(room) { const g = room.g; if (g.i + 1 >= g.qs.length) { room.state = 'done'; return; } g.i++; g.phase = 'guess'; g.guesses = new Map(); g.last = null; },
      skip(room) { const g = room.g; if (g.phase === 'guess') this.reveal(room); else this.next(room); },
      left(room) { const g = room.g; if (g.phase === 'guess' && [...room.players.keys()].some((id) => g.guesses.has(id)) && [...room.players.keys()].every((id) => g.guesses.has(id))) this.reveal(room); },
      view(room, uid) {
        const g = room.g, Q = g.qs[g.i], shown = g.phase === 'reveal' || room.state === 'done';
        return { round: g.i + 1, rounds: g.qs.length, phase: g.phase, question: Q[0], unit: Q[2], ...(shown ? { answer: Q[1], rows: g.last ? g.last.rows.map((r) => ({ name: r.name, guess: r.guess, won: !!r.won, me: r.id === uid })) : [] } : {}),
          mine: g.guesses.has(uid) ? g.guesses.get(uid) : null, answered: [...g.guesses.keys()].filter((id) => room.players.has(id)),
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    story: {
      name: 'Story chain', about: 'Everyone starts a story, then passes it on. You only see the line before yours. At the end the stories are read out whole.', min: 3,
      options: [{ id: 'lines', label: 'Lines in each story', choices: [4, 6, 8], def: 6 }],
      start(room, o) {
        const n = [4, 6, 8].includes(+o.lines) ? +o.lines : 6, order = shuffle([...room.players.keys()]);
        room.g = { order, n, r: 0, phase: 'write', stories: order.map(() => []), wrote: new Map(), show: 0, starters: shuffle(STARTERS.slice()) };
      },
      // in round r, the person at seat s writes on story (s + r) mod seats: everyone writes at once, each on a different story
      storyOf(g, uid) { const s = g.order.indexOf(uid); return s < 0 ? -1 : (s + g.r) % g.order.length; },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('The stories aren’t finished yet.'); if (g.show + 1 >= g.stories.length) room.state = 'done'; else g.show++; return; }
        if (g.phase !== 'write') bad('The writing is over.');
        const k = this.storyOf(g, uid); if (k < 0) bad('You joined after this game started. You’re in for the next one.');
        const text = String(b.line == null ? '' : b.line).replace(/\s+/g, ' ').trim(); if (!text) bad('Write a line first.'); if (text.length > LINE_MAX) bad('Keep it under ' + LINE_MAX + ' characters.');
        g.wrote.set(uid, { k, text });
        if (g.order.every((id) => g.wrote.has(id) || !room.players.has(id))) this.round(room);
      },
      round(room) {   // close the round: lines go onto their stories; whoever didn't write is skipped
        const g = room.g;
        for (const [uid, w] of g.wrote) g.stories[w.k].push({ by: nameOf(room, uid), text: w.text });
        g.wrote = new Map(); g.r++;
        if (g.r >= g.n) { g.phase = 'reveal'; g.show = 0; }
      },
      finish(room) { const g = room.g; if (g.phase === 'write') { this.round(room); g.phase = 'reveal'; g.show = 0; } else room.state = 'done'; },
      skip(room) { const g = room.g; if (g.phase === 'write') this.round(room); else if (g.show + 1 >= g.stories.length) room.state = 'done'; else g.show++; },
      left(room) { const g = room.g; if (g.phase === 'write' && g.order.some((id) => room.players.has(id)) && g.order.every((id) => g.wrote.has(id) || !room.players.has(id))) this.round(room); },
      view(room, uid) {
        const g = room.g, k = this.storyOf(g, uid), done = room.state === 'done';
        if (done) return { phase: 'done', stories: g.stories.filter((s) => s.length) };
        if (g.phase === 'reveal') return { phase: 'reveal', show: g.show + 1, of: g.stories.length, story: g.stories[g.show] };
        const prev = k >= 0 && g.stories[k].length ? g.stories[k][g.stories[k].length - 1].text : null;   // only the line before yours, never who wrote it
        return { phase: 'write', round: g.r + 1, rounds: g.n, playing: k >= 0, prev, first: g.r === 0, last: g.r === g.n - 1, mine: g.wrote.has(uid) ? g.wrote.get(uid).text : null,
          starter: g.r === 0 && k >= 0 ? g.starters[k % g.starters.length] : null, answered: [...g.wrote.keys()].filter((id) => room.players.has(id)), waiting: g.order.filter((id) => room.players.has(id)).length };
      },
    },
    trivia: {
      name: 'Trivia', about: 'Multiple-choice questions from ten categories. Everyone picks an answer; each right one is a point.', min: 2,
      options: [{ id: 'rounds', label: 'Questions', choices: [10, 15, 20], def: 10 }, { id: 'category', label: 'Category', choices: ['A mix of everything'].concat(Object.keys(TRIVIA)), def: 'A mix of everything' }],
      start(room, o) {
        const n = [10, 15, 20].includes(+o.rounds) ? +o.rounds : 10, cat = Object.prototype.hasOwnProperty.call(TRIVIA, o.category) ? o.category : null;
        const pool = Object.entries(TRIVIA).filter(([c]) => !cat || c === cat).flatMap(([c, rows]) => rows.map((r) => ({ cat: c, q: r[0], a: r[1], choices: r.slice(1) })));
        room.g = { qs: shuffle(pool).slice(0, n).map((x) => ({ ...x, choices: shuffle(x.choices.slice()) })), i: 0, phase: 'pick', picks: new Map(), scores: new Map(), last: null };
      },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the answer first.'); this.next(room); return; }
        if (g.phase !== 'pick') bad('That question is closed.');
        const k = +b.pick; if (!Number.isInteger(k) || k < 0 || k > 3) bad('Pick one of the answers.');
        g.picks.set(uid, k);
        if ([...room.players.keys()].every((id) => g.picks.has(id))) this.reveal(room);
      },
      reveal(room) {
        const g = room.g, Q = g.qs[g.i], right = Q.choices.indexOf(Q.a);
        const rows = [...g.picks].filter(([id]) => room.players.has(id)).map(([id, k]) => ({ id, name: nameOf(room, id), pick: k, won: k === right }));
        for (const r of rows) if (r.won) g.scores.set(r.id, (g.scores.get(r.id) || 0) + 1);
        g.last = { right, rows }; g.phase = 'reveal';
      },
      next(room) { const g = room.g; if (g.i + 1 >= g.qs.length) { room.state = 'done'; return; } g.i++; g.phase = 'pick'; g.picks = new Map(); g.last = null; },
      skip(room) { if (room.g.phase === 'pick') this.reveal(room); else this.next(room); },
      left(room) { const g = room.g, ids = [...room.players.keys()]; if (g.phase === 'pick' && ids.some((id) => g.picks.has(id)) && ids.every((id) => g.picks.has(id))) this.reveal(room); },
      view(room, uid) {
        const g = room.g, Q = g.qs[g.i], shown = g.phase === 'reveal' || room.state === 'done';
        return { round: g.i + 1, rounds: g.qs.length, phase: g.phase, category: Q.cat, question: Q.q, choices: Q.choices, mine: g.picks.has(uid) ? g.picks.get(uid) : null, answered: [...g.picks.keys()].filter((id) => room.players.has(id)),
          ...(shown && g.last ? { right: g.last.right, rows: g.last.rows.map((r) => ({ name: r.name, pick: r.pick, won: r.won, me: r.id === uid })) } : {}),
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    bluff: {
      name: 'Bluff the answer', about: 'A question hardly anyone can answer. Everyone makes up an answer, then votes for the one they think is real. Two points for finding the real one, one for each person your fake fools.', min: 3,
      options: [{ id: 'rounds', label: 'Questions', choices: [5, 8, 10], def: 5 }],
      norm: (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/^(a|an|the) /, '').replace(/\s+/g, ' ').trim(),
      start(room, o) {
        const n = [5, 8, 10].includes(+o.rounds) ? +o.rounds : 5;
        room.g = { qs: shuffle(BLUFF.slice()).slice(0, n), i: 0, phase: 'write', fakes: new Map(), votes: new Map(), list: null, scores: new Map(), last: null };
      },
      act(room, uid, b) {
        const g = room.g, Q = g.qs[g.i], ids = [...room.players.keys()];
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the answer first.'); this.next(room); return; }
        if (g.phase === 'write') {
          const text = String(b.answer == null ? '' : b.answer).replace(/\s+/g, ' ').trim(); if (!text) bad('Make up an answer first.'); if (text.length > 60) bad('Keep it under 60 characters.');
          if (this.norm(text) === this.norm(Q[1])) bad('That’s the real answer, or too close to it. Make one up.');
          g.fakes.set(uid, text[0].toUpperCase() + text.slice(1));   // a capital like the real one, so the typing doesn't give it away
          if (ids.every((id) => g.fakes.has(id))) this.toVote(room);
        } else if (g.phase === 'vote') {
          const item = g.list[+b.vote]; if (!item) bad('Pick one of the answers.'); if (item.owners.includes(uid)) bad('That one is yours. Pick another.');
          g.votes.set(uid, +b.vote);
          if (ids.every((id) => g.votes.has(id))) this.reveal(room);
        } else bad('That question is closed.');
      },
      toVote(room) {   // the same made-up answer from two people shows once and counts for both
        const g = room.g, Q = g.qs[g.i], by = new Map();
        for (const [uid, text] of g.fakes) { if (!room.players.has(uid)) continue; const k = this.norm(text); if (!by.has(k)) by.set(k, { text, owners: [] }); by.get(k).owners.push(uid); }
        g.list = shuffle([...by.values()].concat([{ text: Q[1], owners: [], real: true }])); g.votes = new Map(); g.phase = 'vote';
        if (g.list.length < 2) this.reveal(room);
      },
      reveal(room) {
        const g = room.g; if (!g.list) g.list = [{ text: g.qs[g.i][1], owners: [], real: true }];
        const add = (id, n) => g.scores.set(id, (g.scores.get(id) || 0) + n);
        for (const [uid, k] of g.votes) { if (!room.players.has(uid)) continue; const it = g.list[k]; if (it.real) add(uid, 2); else for (const o of it.owners) add(o, 1); }
        g.last = g.list.map((it, k) => ({ text: it.text, real: !!it.real, by: it.owners.map((o) => nameOf(room, o)), votes: [...g.votes].filter(([id, v]) => v === k && room.players.has(id)).map(([id]) => nameOf(room, id)) }));
        g.phase = 'reveal';
      },
      next(room) { const g = room.g; if (g.i + 1 >= g.qs.length) { room.state = 'done'; return; } g.i++; g.phase = 'write'; g.fakes = new Map(); g.votes = new Map(); g.list = null; g.last = null; },
      skip(room) { const g = room.g; if (g.phase === 'write') this.toVote(room); else if (g.phase === 'vote') this.reveal(room); else this.next(room); },
      left(room) { const g = room.g, ids = [...room.players.keys()]; if (g.phase === 'write' && ids.every((id) => g.fakes.has(id))) this.toVote(room); else if (g.phase === 'vote' && ids.every((id) => g.votes.has(id))) this.reveal(room); },
      view(room, uid) {
        const g = room.g, Q = g.qs[g.i], shown = g.phase === 'reveal' || room.state === 'done', inRoom = (m) => [...m.keys()].filter((id) => room.players.has(id));
        return { round: g.i + 1, rounds: g.qs.length, phase: g.phase, question: Q[0], mine: g.fakes.get(uid) || null, answered: g.phase === 'vote' ? inRoom(g.votes) : inRoom(g.fakes),
          ...(g.phase === 'vote' ? { list: g.list.map((it) => ({ text: it.text, ...(it.owners.includes(uid) ? { mine: true } : {}) })), voted: g.votes.has(uid) ? g.votes.get(uid) : null } : {}),
          ...(shown && g.last ? { answer: Q[1], list: g.last } : {}),
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    grid: {
      name: 'Word grid', about: 'Two teams and 25 words. Each team’s clue-giver knows which words are theirs and gives one-word clues; their team finds them. First team to find all of theirs wins. Pick the trap and you lose.', min: 4, options: [],
      start(room) {
        const ids = shuffle([...room.players.keys()]), team = new Map(ids.map((id, i) => [id, i % 2])), first = crypto.randomInt(2);
        const key = shuffle([].concat(Array(9).fill(first), Array(8).fill(1 - first), Array(7).fill('n'), ['x']));
        room.g = { words: shuffle(WORDS.slice()).slice(0, 25), key, open: Array(25).fill(false), team, giver: [ids[0], ids[1]], turn: first, phase: 'clue', clue: null, left: 0, log: [], winner: null };
      },
      remaining: (g, t) => g.key.filter((k, i) => k === t && !g.open[i]).length,
      pass(room) { const g = room.g; g.turn = 1 - g.turn; g.phase = 'clue'; g.clue = null; g.left = 0; },
      win(room, t) { room.g.winner = t; room.state = 'done'; },
      act(room, uid, b) {
        const g = room.g, t = g.team.get(uid), isGiver = g.giver[g.turn] === uid;
        // until the first clue, whoever opened the room can draw the teams again. The clue-givers have seen the key, so the board is drawn again too.
        if (b.reshuffle) { if (uid !== room.host) deny(); if (g.log.length || g.phase !== 'clue') bad('The game is under way. End it to draw new teams.'); this.start(room); return; }
        if (b.clue != null) {
          if (!isGiver || g.phase !== 'clue') bad('It isn’t your turn to give a clue.');
          const word = String(b.clue).trim(), count = +b.count;
          if (!/^[A-Za-z][A-Za-z'’-]{0,23}$/.test(word)) bad('A clue is one word.'); if (!Number.isInteger(count) || count < 0 || count > 9) bad('Say how many words it points to, 0 to 9.');
          if (g.words.some((w, i) => !g.open[i] && w.toLowerCase() === word.toLowerCase())) bad('A clue can’t be a word that’s still on the board.');
          g.clue = { word, count }; g.left = count === 0 ? 25 : count + 1; g.phase = 'guess'; g.log.push({ team: g.turn, clue: word, count, picks: [] });
          return;
        }
        if (g.phase !== 'guess' || t !== g.turn || isGiver) bad(isGiver ? 'The clue-giver doesn’t pick.' : 'It isn’t your team’s turn to pick.');
        if (b.pass) { this.pass(room); return; }
        const i = +b.card; if (!Number.isInteger(i) || i < 0 || i > 24 || g.open[i]) bad('Pick a word that’s still covered.');
        g.open[i] = true; const k = g.key[i]; g.log[g.log.length - 1].picks.push({ word: g.words[i], k, by: nameOf(room, uid) });
        if (k === 'x') return this.win(room, 1 - g.turn);
        for (const side of [g.turn, 1 - g.turn]) if (!this.remaining(g, side)) return this.win(room, side);
        if (k !== g.turn || --g.left <= 0) this.pass(room);
      },
      skip(room) { this.pass(room); },
      left(room) {   // a clue-giver who leaves is replaced by a teammate; a team down to one person can't play on
        const g = room.g;
        for (const side of [0, 1]) {
          const mem = [...g.team].filter(([id, tm]) => tm === side && room.players.has(id)).map(([id]) => id);
          if (mem.length < 2) { g.winner = null; room.state = 'done'; return; }
          if (!mem.includes(g.giver[side])) g.giver[side] = mem[0];
        }
      },
      view(room, uid) {
        const g = room.g, done = room.state === 'done', t = g.team.has(uid) ? g.team.get(uid) : null, giver = t != null && g.giver[t] === uid;
        return { words: g.words, open: g.open.map((o, i) => (o ? g.key[i] : null)), ...(giver || done ? { key: g.key } : {}), turn: g.turn, phase: g.phase, fresh: !done && !g.log.length && g.phase === 'clue', clue: g.clue, left: g.clue && g.clue.count === 0 ? null : g.left,
          you: { team: t, giver }, winner: g.winner, log: g.log.slice(-8),
          teams: [0, 1].map((side) => ({ left: this.remaining(g, side), members: [...g.team].filter(([id, tm]) => tm === side && room.players.has(id)).map(([id]) => ({ id, name: nameOf(room, id), giver: g.giver[side] === id })) })) };
      },
    },
    draw: {
      name: 'Draw and guess', about: 'One person draws a word while everyone else races to guess it. Two points for a right guess, three for the first, and one to the artist for each person who gets it.', min: 3,
      options: [{ id: 'turns', label: 'Drawings each', choices: [1, 2], def: 1 }, { id: 'seconds', label: 'Seconds to draw', choices: [60, 90, 120], def: 90 }],
      norm: (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''),
      start(room, o) {
        const turns = +o.turns === 2 ? 2 : 1, secs = +process.env.PLAY_DRAW_SECONDS || ([60, 90, 120].includes(+o.seconds) ? +o.seconds : 90),   // the env is for the tests
          order = shuffle([...room.players.keys()]);
        room.g = { queue: turns === 2 ? order.concat(order) : order, t: 0, secs, words: shuffle(DRAW.slice()), wi: 0, phase: 'choose', picks: [], word: null, strokes: [], got: new Map(), feed: [], until: 0, scores: new Map() };
        this.begin(room);
      },
      begin(room) {   // the next artist who is still in the room gets three words to choose from
        const g = room.g; while (g.t < g.queue.length && !room.players.has(g.queue[g.t])) g.t++;
        if (g.t >= g.queue.length) { room.state = 'done'; return; }
        if (g.wi + 3 > g.words.length) g.wi = 0;
        g.phase = 'choose'; g.picks = g.words.slice(g.wi, g.wi + 3); g.wi += 3; g.word = null; g.strokes = []; g.got = new Map(); g.feed = [];
      },
      guessers: (room) => [...room.players.keys()].filter((id) => id !== room.g.queue[room.g.t]),
      act(room, uid, b) {
        const g = room.g, artist = g.queue[g.t] === uid;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for this drawing to finish.'); g.t++; this.begin(room); return; }
        if (b.word != null) { if (!artist || g.phase !== 'choose') bad('It isn’t your turn to draw.'); const w = g.picks[+b.word]; if (!w) bad('Pick one of the words.'); g.word = w; g.phase = 'draw'; g.until = now() + g.secs * 1000; return; }
        if (g.phase !== 'draw') bad('That drawing is finished.');
        if (b.stroke != null || b.undo || b.clear) {
          if (!artist) bad('Only the artist draws.');
          if (b.clear) g.strokes = []; else if (b.undo) g.strokes.pop(); else { if (g.strokes.length >= 500) bad('That’s a lot of lines. Clear the board to draw more.'); g.strokes.push(cleanStroke(b.stroke)); }
          return;
        }
        if (artist) bad('The artist doesn’t guess.'); if (g.got.has(uid)) bad('You already got it.');
        const text = String(b.guess == null ? '' : b.guess).replace(/\s+/g, ' ').trim().slice(0, 40); if (!text) bad('Type a guess.');
        if (this.norm(text) === this.norm(g.word)) {
          const add = (id, n) => g.scores.set(id, (g.scores.get(id) || 0) + n);
          add(uid, g.got.size ? 2 : 3); add(g.queue[g.t], 1); g.got.set(uid, true); g.feed.push({ name: nameOf(room, uid), ok: true });
          if (this.guessers(room).every((id) => g.got.has(id))) g.phase = 'reveal';
        } else g.feed.push({ name: nameOf(room, uid), text });
        if (g.feed.length > 40) g.feed.splice(0, g.feed.length - 40);
      },
      sync(room) { const g = room.g; if (g.phase === 'draw' && now() > g.until) { g.phase = 'reveal'; return true; } return false; },   // time's up
      skip(room) { const g = room.g; if (g.phase === 'draw') g.phase = 'reveal'; else { g.t++; this.begin(room); } },
      left(room, uid) { const g = room.g; if (g.queue[g.t] === uid && g.phase !== 'reveal') { g.t++; this.begin(room); } else if (g.phase === 'draw' && this.guessers(room).length && this.guessers(room).every((id) => g.got.has(id))) g.phase = 'reveal'; },
      view(room, uid) {
        const g = room.g, done = room.state === 'done', scores = [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
        if (done) return { phase: 'done', scores };
        const aid = g.queue[g.t], artist = aid === uid, shown = g.phase === 'reveal' || artist || g.got.has(uid);
        return { phase: g.phase, turn: g.t + 1, turns: g.queue.length, artist: { id: aid, name: nameOf(room, aid) }, you: { artist, got: g.got.has(uid) }, ...(artist && g.phase === 'choose' ? { picks: g.picks } : {}),
          ...(g.word ? (shown ? { word: g.word } : { hint: g.word.replace(/[A-Za-z0-9]/g, '_') }) : {}), strokes: g.strokes, feed: g.feed.slice(-12), answered: [...g.got.keys()].filter((id) => room.players.has(id)),
          left: g.phase === 'draw' ? Math.max(0, g.until - now()) : null, seconds: g.secs, scores };
      },
    },
    sketch: {
      name: 'Sketch chain', about: 'Everyone writes a phrase. The next person draws it, the next describes the drawing, and so on. You only see the step before yours. At the end, watch each chain fall apart.', min: 3,
      options: [{ id: 'steps', label: 'Steps in each chain', choices: [4, 6], def: 4 }],
      start(room, o) {
        const n = +o.steps === 6 ? 6 : 4, order = shuffle([...room.players.keys()]);
        room.g = { order, n, r: 0, phase: 'play', chains: order.map(() => []), wrote: new Map(), show: 0, starters: shuffle(SKETCH.slice()) };
      },
      chainOf(g, uid) { const s = g.order.indexOf(uid); return s < 0 ? -1 : (s + g.r) % g.order.length; },
      // what you do depends on what's in front of you: words to draw, or a drawing (or nothing yet) to put into words
      kind(g, k) { const c = g.chains[k], last = c[c.length - 1]; return last && last.text != null ? 'draw' : 'write'; },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('The chains aren’t finished yet.'); if (g.show + 1 >= g.chains.length) room.state = 'done'; else g.show++; return; }
        if (g.phase !== 'play') bad('The game is over.');
        const k = this.chainOf(g, uid); if (k < 0) bad('You joined after this game started. You’re in for the next one.');
        if (this.kind(g, k) === 'draw') { const strokes = cleanDrawing(b.strokes); if (!strokes.length) bad('Draw something first.'); g.wrote.set(uid, { k, strokes }); }
        else { const text = String(b.line == null ? '' : b.line).replace(/\s+/g, ' ').trim(); if (!text) bad('Write something first.'); if (text.length > 120) bad('Keep it under 120 characters.'); g.wrote.set(uid, { k, text }); }
        if (g.order.every((id) => g.wrote.has(id) || !room.players.has(id))) this.round(room);
      },
      round(room) {
        const g = room.g;
        for (const [uid, w] of g.wrote) g.chains[w.k].push(w.text != null ? { by: nameOf(room, uid), text: w.text } : { by: nameOf(room, uid), strokes: w.strokes });
        g.wrote = new Map(); g.r++;
        if (g.r >= g.n) { g.phase = 'reveal'; g.show = 0; }
      },
      finish(room) { const g = room.g; if (g.phase === 'play') { this.round(room); g.phase = 'reveal'; g.show = 0; } else room.state = 'done'; },
      skip(room) { const g = room.g; if (g.phase === 'play') this.round(room); else if (g.show + 1 >= g.chains.length) room.state = 'done'; else g.show++; },
      left(room) { const g = room.g; if (g.phase === 'play' && g.order.some((id) => room.players.has(id)) && g.order.every((id) => g.wrote.has(id) || !room.players.has(id))) this.round(room); },
      view(room, uid) {
        const g = room.g, k = this.chainOf(g, uid);
        if (room.state === 'done') return { phase: 'done', chains: g.chains.filter((c) => c.length) };
        if (g.phase === 'reveal') return { phase: 'reveal', show: g.show + 1, of: g.chains.length, chain: g.chains[g.show] };
        const c = k >= 0 ? g.chains[k] : [], last = c[c.length - 1] || null, w = g.wrote.get(uid);
        return { phase: 'play', round: g.r + 1, rounds: g.n, playing: k >= 0, kind: k >= 0 ? this.kind(g, k) : null, prev: last ? (last.text != null ? { text: last.text } : { strokes: last.strokes }) : null,   // only the step before yours, never who made it
          sent: !!w, mine: w ? (w.text != null ? { text: w.text } : { strokes: w.strokes }) : null, starter: !last && k >= 0 ? g.starters[k % g.starters.length] : null,
          answered: [...g.wrote.keys()].filter((id) => room.players.has(id)), waiting: g.order.filter((id) => room.players.has(id)).length };
      },
    },
    // ----- Who wrote it? -----
    // Everyone answers a light prompt. The answers come up together without names; each player says who they think wrote
    // each one (never their own). A point for each right match, and a point to the writer for each person their answer fooled.
    // Nobody is sent who wrote what until the reveal.
    whowrote: {
      name: 'Who wrote it?', about: 'Everyone answers a light question. The answers come up without names, and you match each one to who you think wrote it. A point for each right match, and a point for each person your answer fools.', min: 4,
      options: [{ id: 'rounds', label: 'Questions', choices: [3, 5, 8], def: 5 }],
      start(room, o) {
        const n = [3, 5, 8].includes(+o.rounds) ? +o.rounds : 5;
        room.g = { order: [...room.players.keys()], qs: shuffle(PROMPTS.slice()).slice(0, n), i: 0, phase: 'write', answers: new Map(), list: null, guesses: new Map(), scores: new Map(), last: null };
      },
      playing: (room) => room.g.order.filter((id) => room.players.has(id)),
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the reveal first.'); this.next(room); return; }
        if (!g.order.includes(uid)) bad('You joined after this game started. You’re in for the next one.');
        if (g.phase === 'write') {
          const text = String(b.answer == null ? '' : b.answer).replace(/\s+/g, ' ').trim(); if (!text) bad('Write an answer first.'); if (text.length > 80) bad('Keep it under 80 characters.');
          g.answers.set(uid, text);
          if (this.playing(room).every((id) => g.answers.has(id))) this.toGuess(room);
        } else if (g.phase === 'guess') {
          // { guesses: { index: userId } }: who you think wrote each answer; not your own, and only people in the game
          const m = b.guesses && typeof b.guesses === 'object' ? b.guesses : null; if (!m) bad('Match the answers first.');
          const mine = new Map();
          for (const [k, v] of Object.entries(m)) {
            const it = g.list[+k]; if (!it) bad('Match the answers on the page.'); if (it.by === uid) continue; if (v == null || v === '') continue;
            if (+v === uid || !g.order.includes(+v)) bad('Pick someone in the game.'); mine.set(+k, +v);
          }
          if (!mine.size) bad('Match at least one answer.');
          g.guesses.set(uid, mine);
          if (this.playing(room).every((id) => g.guesses.has(id))) this.reveal(room);
        } else bad('That question is closed.');
      },
      toGuess(room) {   // the answers in a random order, with no names
        const g = room.g; g.list = shuffle([...g.answers].filter(([id]) => room.players.has(id)).map(([by, text]) => ({ by, text }))); g.guesses = new Map(); g.phase = 'guess';
        if (g.list.length < 2) this.reveal(room);
      },
      reveal(room) {
        const g = room.g; if (!g.list) g.list = [];
        const add = (id, n) => g.scores.set(id, (g.scores.get(id) || 0) + n);
        g.last = g.list.map((it, k) => {
          const right = [], fooled = [];
          for (const [uid, m] of g.guesses) { if (!room.players.has(uid) || !m.has(k)) continue; if (m.get(k) === it.by) { right.push(uid); add(uid, 1); } else { fooled.push(uid); add(it.by, 1); } }
          return { text: it.text, by: nameOf(room, it.by), byId: it.by, right: right.map((id) => nameOf(room, id)), fooled: fooled.length };
        });
        g.phase = 'reveal';
      },
      next(room) { const g = room.g; if (g.i + 1 >= g.qs.length) { room.state = 'done'; return; } g.i++; g.phase = 'write'; g.answers = new Map(); g.list = null; g.guesses = new Map(); g.last = null; },
      skip(room) { const g = room.g; if (g.phase === 'write') this.toGuess(room); else if (g.phase === 'guess') this.reveal(room); else this.next(room); },
      left(room) { const g = room.g, ids = this.playing(room); if (!ids.length) return; if (g.phase === 'write' && ids.every((id) => g.answers.has(id))) this.toGuess(room); else if (g.phase === 'guess' && ids.every((id) => g.guesses.has(id))) this.reveal(room); },
      view(room, uid) {
        const g = room.g, inRoom = (m) => [...m.keys()].filter((id) => room.players.has(id)), mine = g.guesses.get(uid);
        return { round: g.i + 1, rounds: g.qs.length, phase: g.phase, prompt: g.qs[g.i], playing: g.order.includes(uid), mine: g.answers.get(uid) || null,
          answered: g.phase === 'guess' ? inRoom(g.guesses) : inRoom(g.answers),
          people: g.order.filter((id) => room.players.has(id)).map((id) => ({ id, name: nameOf(room, id), me: id === uid })),
          ...(g.phase === 'guess' ? { list: g.list.map((it) => ({ text: it.text, ...(it.by === uid ? { mine: true } : {}) })), guessed: mine ? Object.fromEntries(mine) : null } : {}),   // never who wrote which, before the reveal
          ...(g.phase === 'reveal' && g.last ? { list: g.last.map((it) => ({ text: it.text, by: it.by, mine: it.byId === uid, right: it.right, fooled: it.fooled, you: mine && mine.has(g.last.indexOf(it)) ? (mine.get(g.last.indexOf(it)) === it.byId ? 'right' : 'wrong') : null })) } : {}),
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    // ----- The outsider -----
    // Everyone but one gets the same secret word; the outsider only knows the category. One-word hints in turn, then a vote.
    // Caught, the outsider gets one guess at the word to win anyway. Nobody but the outsider is told who it is; the word is
    // never sent to the outsider; votes stay hidden until the reveal.
    outsider: {
      name: 'The outsider', about: 'Everyone gets the same secret word except one person, who only knows the category. Give a one-word hint each, then vote on who the outsider is. Caught, the outsider can still win by guessing the word.', min: 4,
      options: [{ id: 'rounds', label: 'Rounds', choices: [3, 5, 8], def: 3 }, { id: 'laps', label: 'Hints each', choices: [1, 2], def: 1 }],
      norm: (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''),
      start(room, o) {
        const n = [3, 5, 8].includes(+o.rounds) ? +o.rounds : 3, laps = +o.laps === 2 ? 2 : 1;
        const pool = shuffle(Object.entries(OUTSIDER).flatMap(([cat, words]) => words.map((w) => ({ cat, word: w }))));
        room.g = { n, laps, i: 0, pool, scores: new Map(), outs: shuffle([...room.players.keys()]) };
        this.round(room);
      },
      round(room) {   // a new word and a new outsider (taking turns, in a random order), and a new hint order
        const g = room.g, ids = [...room.players.keys()];
        let out = g.outs.find((id) => room.players.has(id) && !(g.done || []).includes(id)); if (out == null) { g.done = []; out = shuffle(ids.slice())[0]; }
        g.done = (g.done || []).concat(out);
        Object.assign(g, { item: g.pool[g.i % g.pool.length], out, order: shuffle(ids.slice()), turn: 0, hints: [], votes: new Map(), phase: 'hint', guess: null, result: null, tally: null });
      },
      hinter: (g) => g.order[g.turn % g.order.length],
      moveOn(room) {   // the next person still here; after everyone's laps, the vote
        const g = room.g; do { g.turn++; } while (g.turn < g.order.length * g.laps && !room.players.has(this.hinter(g)));
        if (g.turn >= g.order.length * g.laps) { g.phase = 'vote'; g.votes = new Map(); }
      },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the reveal first.'); if (g.i + 1 >= g.n) { room.state = 'done'; return; } g.i++; this.round(room); return; }
        if (!g.order.includes(uid)) bad('You joined after this round started. You’re in for the next one.');
        if (g.phase === 'hint') {
          if (this.hinter(g) !== uid) bad('It isn’t your turn to give a hint.');
          const w = String(b.hint == null ? '' : b.hint).trim();
          if (!/^[A-Za-z][A-Za-z'’-]{0,23}$/.test(w)) bad('A hint is one word.');
          // saying the word itself would give it away; the outsider can't be stopped without telling them they hit it
          if (uid !== g.out && (this.norm(w) === this.norm(g.item.word) || g.item.word.toLowerCase().split(/\s+/).map(this.norm).some((p) => p.length > 2 && this.norm(w).includes(p)))) bad('That gives the word away. Pick another hint.');
          g.hints.push({ id: uid, name: nameOf(room, uid), word: w });
          this.moveOn(room);
        } else if (g.phase === 'vote') {
          const v = +b.vote; if (v === uid) bad('You can’t vote for yourself.'); if (!g.order.includes(v) || !room.players.has(v)) bad('Vote for someone in the round.');
          g.votes.set(uid, v);
          if (g.order.filter((id) => room.players.has(id)).every((id) => g.votes.has(id))) this.count(room);
        } else if (g.phase === 'last') {
          if (uid !== g.out) bad('Only the outsider guesses now.');
          const w = String(b.word == null ? '' : b.word).trim(); if (!w) bad('Type your guess.');
          g.guess = w.slice(0, 40); this.reveal(room, this.norm(w) === this.norm(g.item.word) ? 'guessed' : 'caught');
        } else bad('That round is over.');
      },
      count(room) {   // the outsider is caught only with more votes than anyone else
        const g = room.g, t = new Map(); for (const [, v] of g.votes) t.set(v, (t.get(v) || 0) + 1);
        const top = Math.max(0, ...t.values()), lead = [...t].filter(([, n]) => n === top).map(([id]) => id);
        g.tally = t;
        if (top > 0 && lead.length === 1 && lead[0] === g.out && room.players.has(g.out)) g.phase = 'last'; else this.reveal(room, 'escaped');
      },
      reveal(room, result) {
        const g = room.g, add = (id, n) => g.scores.set(id, (g.scores.get(id) || 0) + n);
        if (!g.tally) { g.tally = new Map(); for (const [, v] of g.votes) g.tally.set(v, (g.tally.get(v) || 0) + 1); }
        g.result = result;
        if (result === 'escaped' || result === 'guessed') add(g.out, 2);
        else if (result === 'caught') for (const [uid, v] of g.votes) if (v === g.out && room.players.has(uid)) add(uid, 1);
        g.phase = 'reveal';
      },
      skip(room) {
        const g = room.g;
        if (g.phase === 'hint') this.moveOn(room); else if (g.phase === 'vote') this.count(room); else if (g.phase === 'last') this.reveal(room, 'caught');
        else { if (g.i + 1 >= g.n) room.state = 'done'; else { g.i++; this.round(room); } }
      },
      finish(room) { const g = room.g; if (g.phase !== 'reveal') this.reveal(room, null); room.state = 'done'; },
      left(room, uid) {
        const g = room.g, ids = g.order.filter((id) => room.players.has(id));
        if (g.phase === 'reveal') return;
        if (uid === g.out) { this.reveal(room, null); return; }   // the outsider left: the round ends with no points
        if (g.phase === 'hint' && this.hinter(g) === uid) this.moveOn(room);
        else if (g.phase === 'vote' && ids.length && ids.every((id) => g.votes.has(id))) this.count(room);
      },
      view(room, uid) {
        const g = room.g, done = room.state === 'done', shown = g.phase === 'reveal' || done, outsider = uid === g.out, playing = g.order.includes(uid);
        const scores = [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
        const who = this.hinter(g);
        return { round: g.i + 1, rounds: g.n, phase: g.phase, category: g.item.cat, playing, you: { outsider: playing && outsider && !shown, turn: g.phase === 'hint' && who === uid },
          ...(playing && !outsider || shown ? { word: g.item.word } : {}),   // never sent to the outsider before the reveal
          hints: g.hints.map((h) => ({ name: h.name, word: h.word, me: h.id === uid })), hinter: g.phase === 'hint' ? { name: nameOf(room, who), me: who === uid } : null,
          lap: g.laps > 1 && g.phase === 'hint' ? Math.floor(g.turn / g.order.length) + 1 : null, laps: g.laps,
          people: g.order.filter((id) => room.players.has(id)).map((id) => ({ id, name: nameOf(room, id), me: id === uid })),
          voted: g.votes.has(uid) ? g.votes.get(uid) : null, answered: g.phase === 'vote' ? [...g.votes.keys()].filter((id) => room.players.has(id)) : g.hints.map((h) => h.id).filter((id) => room.players.has(id)),
          last: g.phase === 'last' ? { name: nameOf(room, g.out), me: outsider } : null,
          ...(shown ? { out: { name: nameOf(room, g.out), me: outsider }, result: g.result, guess: g.guess, votes: [...g.tally || []].map(([id, n]) => ({ name: nameOf(room, id), n, out: id === g.out })).sort((a, b) => b.n - a.n) } : {}),
          scores };
      },
    },
    // ----- Yes or no -----
    // One player (taking turns) gets a secret thing; everyone sees its category. The others ask yes-or-no questions and the
    // answerer clicks Yes, No or Sort of; anyone can try a guess, and a wrong guess uses up a question too. The thing is
    // only ever sent to the answerer until the round ends.
    yesno: {
      name: 'Yes or no', about: 'One player gets a secret thing. Everyone else asks yes-or-no questions and tries to guess it before the questions run out. The answerer takes turns.', min: 3,
      options: [{ id: 'rounds', label: 'Rounds', choices: [3, 5, 8], def: 5 }, { id: 'questions', label: 'Questions each round', choices: [10, 20], def: 20 }],
      norm: (s) => normAns(s),
      start(room, o) {
        const n = [3, 5, 8].includes(+o.rounds) ? +o.rounds : 5, limit = +o.questions === 10 ? 10 : 20;
        room.g = { n, limit, i: 0, order: shuffle([...room.players.keys()]), pool: shuffle(Object.entries(THINGS).flatMap(([cat, ws]) => ws.map((w) => ({ cat, word: w })))), scores: new Map() };
        this.round(room);
      },
      round(room) {   // the next answerer still here, and a new thing
        const g = room.g; let k = g.i, a; for (let t = 0; t < g.order.length; t++) { a = g.order[(k + t) % g.order.length]; if (room.players.has(a)) break; }
        Object.assign(g, { ans: a, item: g.pool[g.i % g.pool.length], log: [], phase: 'ask', result: null, winner: null });
      },
      used: (g) => g.log.filter((l) => l.a === 'yes' || l.a === 'no' || l.a === 'sort' || (l.kind === 'guess' && l.a === 'wrong')).length,
      reveal(room, result, winner) {
        const g = room.g, add = (id, n) => g.scores.set(id, (g.scores.get(id) || 0) + n);
        g.result = result; g.winner = winner || null; g.phase = 'reveal';
        if (result === 'got') { add(winner, 2); add(g.ans, 1); } else if (result === 'stumped') add(g.ans, 2);
      },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the round to end.'); if (g.i + 1 >= g.n) { room.state = 'done'; return; } g.i++; this.round(room); return; }
        if (g.phase !== 'ask') bad('That round is over.');
        if (uid === g.ans) {
          const l = g.log[+b.q]; if (!l || l.kind !== 'q' || l.a) bad('Answer one of the waiting questions.');
          if (b.drop) { l.a = 'skip'; return; }   // a repeat, or not a yes-or-no question: doesn't use one up
          if (!['yes', 'no', 'sort'].includes(b.answer)) bad('Answer yes, no or sort of.');
          l.a = b.answer;
          if (this.used(g) >= g.limit) this.reveal(room, 'stumped');
          return;
        }
        if (b.ask != null) {
          const text = String(b.ask).replace(/\s+/g, ' ').trim(); if (!text) bad('Type a question.'); if (text.length > 120) bad('Keep it under 120 characters.');
          if (g.log.filter((l) => l.id === uid && l.kind === 'q' && !l.a).length >= 2) bad('Wait for an answer to your questions first.');
          g.log.push({ id: uid, by: nameOf(room, uid), kind: 'q', text: text.endsWith('?') ? text : text + '?', a: null });
          return;
        }
        if (b.guess != null) {
          const text = String(b.guess).replace(/\s+/g, ' ').trim().slice(0, 40); if (!text) bad('Type a guess.');
          const right = this.norm(text) === this.norm(g.item.word);
          g.log.push({ id: uid, by: nameOf(room, uid), kind: 'guess', text, a: right ? 'right' : 'wrong' });
          if (right) this.reveal(room, 'got', uid); else if (this.used(g) >= g.limit) this.reveal(room, 'stumped');
          return;
        }
        bad('Ask a question or make a guess.');
      },
      skip(room) { const g = room.g; if (g.phase === 'ask') this.reveal(room, null); else if (g.i + 1 >= g.n) room.state = 'done'; else { g.i++; this.round(room); } },
      finish(room) { if (room.g.phase !== 'reveal') this.reveal(room, null); room.state = 'done'; },
      left(room, uid) { const g = room.g; if (g.phase === 'ask' && uid === g.ans) this.reveal(room, null); },
      view(room, uid) {
        const g = room.g, shown = g.phase === 'reveal' || room.state === 'done', me = uid === g.ans;
        return { round: g.i + 1, rounds: g.n, phase: g.phase, category: g.item.cat, answerer: { name: nameOf(room, g.ans), me }, ...(me || shown ? { word: g.item.word } : {}),   // only the answerer, until the round ends
          log: g.log.map((l, k) => ({ k, by: l.by, me: l.id === uid, kind: l.kind, text: l.text, a: l.a })), used: this.used(g), limit: g.limit,
          waiting: g.log.filter((l) => l.kind === 'q' && !l.a).length, mineWaiting: g.log.filter((l) => l.id === uid && l.kind === 'q' && !l.a).length,
          result: shown ? g.result : null, winner: shown && g.winner ? nameOf(room, g.winner) : null, answered: [],
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    // ----- Rank it -----
    // Everyone puts the same five things in order, in secret. The room's order is everyone's average; a point for each
    // thing you put where the room did. The reveal shows the room's order and the thing the room disagreed on most.
    rankit: {
      name: 'Rank it', about: 'Everyone puts the same five things in order. Score a point for each one you put where the room did, then see where everyone disagreed.', min: 3,
      options: [{ id: 'rounds', label: 'Lists', choices: [3, 5, 8], def: 5 }],
      start(room, o) {
        const n = [3, 5, 8].includes(+o.rounds) ? +o.rounds : 5;
        room.g = { lists: shuffle(RANK.slice()).slice(0, n).map(([title, items]) => ({ title, items: shuffle(items.slice()) })), i: 0, phase: 'rank', orders: new Map(), scores: new Map(), last: null, order: [...room.players.keys()] };
      },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for everyone first.'); if (g.i + 1 >= g.lists.length) { room.state = 'done'; return; } g.i++; g.phase = 'rank'; g.orders = new Map(); g.last = null; return; }
        if (g.phase !== 'rank') bad('That list is closed.');
        if (!g.order.includes(uid)) bad('You joined after this game started. You’re in for the next one.');
        const o = Array.isArray(b.order) ? b.order.map(Number) : null;
        if (!o || o.length !== 5 || new Set(o).size !== 5 || o.some((k) => !Number.isInteger(k) || k < 0 || k > 4)) bad('Put all five in order.');
        g.orders.set(uid, o);
        if (g.order.filter((id) => room.players.has(id)).every((id) => g.orders.has(id))) this.reveal(room);
      },
      reveal(room) {
        const g = room.g, L = g.lists[g.i], rows = [...g.orders].filter(([id]) => room.players.has(id));
        const pos = (o, k) => o.indexOf(k), avg = [0, 1, 2, 3, 4].map((k) => (rows.length ? rows.reduce((n, [, o]) => n + pos(o, k), 0) / rows.length : k));
        const roomOrder = [0, 1, 2, 3, 4].sort((a, b) => avg[a] - avg[b] || a - b);
        // the most split: the widest gap between the highest and lowest anyone put it, then the most spread out
        const spread = [0, 1, 2, 3, 4].map((k) => { const ps = rows.map(([, o]) => pos(o, k)); const m = ps.reduce((a, b) => a + b, 0) / (ps.length || 1);
          return { k, gap: ps.length ? Math.max(...ps) - Math.min(...ps) : 0, v: ps.reduce((a, p) => a + (p - m) ** 2, 0), hi: rows.filter(([, o]) => pos(o, k) === Math.min(...ps)).map(([id]) => nameOf(room, id)), lo: rows.filter(([, o]) => pos(o, k) === Math.max(...ps)).map(([id]) => nameOf(room, id)), top: Math.min(...ps) + 1, bottom: Math.max(...ps) + 1 }; })
          .sort((a, b) => b.gap - a.gap || b.v - a.v)[0];
        g.last = { room: roomOrder.map((k) => ({ item: L.items[k], avg: Math.round((avg[k] + 1) * 10) / 10 })), split: rows.length > 1 && spread.gap >= 2 ? { item: L.items[spread.k], top: spread.top, bottom: spread.bottom, hi: spread.hi, lo: spread.lo } : null,
          rows: rows.map(([id, o]) => { const pts = o.filter((k, p) => roomOrder[p] === k).length; g.scores.set(id, (g.scores.get(id) || 0) + pts); return { id, name: nameOf(room, id), order: o.map((k) => L.items[k]), pts }; }).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name)) };
        g.phase = 'reveal';
      },
      skip(room) { const g = room.g; if (g.phase === 'rank') this.reveal(room); else if (g.i + 1 >= g.lists.length) room.state = 'done'; else { g.i++; g.phase = 'rank'; g.orders = new Map(); g.last = null; } },
      left(room) { const g = room.g, ids = g.order.filter((id) => room.players.has(id)); if (g.phase === 'rank' && ids.length && ids.every((id) => g.orders.has(id))) this.reveal(room); },
      view(room, uid) {
        const g = room.g, L = g.lists[g.i], mine = g.orders.get(uid);
        return { round: g.i + 1, rounds: g.lists.length, phase: g.phase, title: L.title, items: L.items, playing: g.order.includes(uid), mine: mine || null, answered: [...g.orders.keys()].filter((id) => room.players.has(id)),
          ...(g.phase === 'reveal' && g.last ? { room: g.last.room, split: g.last.split, rows: g.last.rows.map((r) => ({ name: r.name, order: r.order, pts: r.pts, me: r.id === uid })) } : {}),   // nobody's order before everyone is in
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    // ----- In order -----
    // Players take turns placing a dated event on one shared timeline. The year shows once it's placed. Right spot: a
    // point. Wrong spot: it goes where it belongs and the next player goes. Everyone sees the card; only the year is held back.
    inorder: {
      name: 'In order', about: 'Take turns putting events on a shared timeline. Get the spot right for a point; get it wrong and it slides to where it belongs.', min: 2,
      options: [{ id: 'turns', label: 'Cards each', choices: [3, 5, 8], def: 5 }],
      start(room, o) {
        const turns = [3, 5, 8].includes(+o.turns) ? +o.turns : 5, deck = shuffle(EVENTS.slice());
        room.g = { turns, deck, di: 1, line: [{ year: deck[0][0], text: deck[0][1], by: null, ok: null }], order: shuffle([...room.players.keys()]), t: -1, count: new Map(), scores: new Map(), last: null, card: null };
        this.turn(room);
      },
      turn(room) {   // the next player still here with cards left, and a new card
        const g = room.g, n = g.order.length; let next = -1;
        for (let s = 1; s <= n && next < 0; s++) { const k = (((g.t + s) % n) + n) % n, id = g.order[k]; if (room.players.has(id) && (g.count.get(id) || 0) < g.turns) next = k; }
        if (next < 0 || g.di >= g.deck.length) { g.card = null; room.state = 'done'; return; }
        g.t = next; g.card = g.deck[g.di++];
      },
      fits: (line, k, year) => (k === 0 || line[k - 1].year <= year) && (k === line.length || year <= line[k].year),
      act(room, uid, b) {
        const g = room.g; if (!g.card) bad('The game is over.');
        if (g.order[g.t] !== uid) bad('It isn’t your turn.');
        const k = +b.place; if (!Number.isInteger(k) || k < 0 || k > g.line.length) bad('Pick a spot on the timeline.');
        const [year, text] = g.card, ok = this.fits(g.line, k, year), at = ok ? k : g.line.findIndex((e) => e.year > year), name = nameOf(room, uid);
        g.line.splice(at < 0 ? g.line.length : at, 0, { year, text, by: name, ok });
        if (ok) g.scores.set(uid, (g.scores.get(uid) || 0) + 1);
        g.count.set(uid, (g.count.get(uid) || 0) + 1); g.last = { by: name, text, year, ok };
        this.turn(room);
      },
      skip(room) { const g = room.g; if (!g.card) return; const id = g.order[g.t]; g.count.set(id, (g.count.get(id) || 0) + 1); g.last = { by: nameOf(room, id), text: g.card[1], year: g.card[0], ok: null }; this.turn(room); },   // the card goes back unplayed
      left(room, uid) { const g = room.g; if (g.card && g.order[g.t] === uid) this.turn(room); },
      view(room, uid) {
        const g = room.g, cur = g.card ? g.order[g.t] : null;
        return { line: g.line, card: g.card ? g.card[1] : null, turn: cur ? { name: nameOf(room, cur), me: cur === uid } : null, last: g.last, playing: g.order.includes(uid),
          placed: g.line.length - 1, total: g.order.length * g.turns, mine: { left: g.order.includes(uid) ? g.turns - (g.count.get(uid) || 0) : 0 }, answered: [],
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    // ----- Popular answers -----
    // Everyone answers a prompt in secret. The room's most common answers (up to six) make a hidden board. Two random teams
    // take turns naming one; a hit is worth as many points as people gave it. A team is out after three misses. Answers
    // never show with names, and nobody is sent the board before it's guessed or the round ends.
    popular: {
      name: 'Popular answers', about: 'Everyone answers a question in secret. Then two teams take turns naming the room’s most popular answers. The more people who said it, the more it’s worth.', min: 6,
      options: [{ id: 'rounds', label: 'Questions', choices: [3, 5, 8], def: 5 }],
      BOARD: 6, MISSES: 3,
      start(room, o) {
        const n = [3, 5, 8].includes(+o.rounds) ? +o.rounds : 5;
        room.g = { n, i: 0, prompts: shuffle(POPULAR.slice()).slice(0, n), team: this.draw(room), first: crypto.randomInt(2), totals: [0, 0] };
        this.round(room);
      },
      draw(room) { return new Map(shuffle([...room.players.keys()]).map((id, i) => [id, i % 2])); },
      round(room) { Object.assign(room.g, { phase: 'answer', answers: new Map(), board: [], log: [], misses: [0, 0], turn: (room.g.first + room.g.i) % 2, pts: [0, 0] }); },
      members: (room, side) => [...room.g.team].filter(([id, t]) => t === side && room.players.has(id)).map(([id]) => id),
      build(room) {   // group the answers, most common first; ties go to the one said first
        const g = room.g, groups = new Map();
        for (const [, a] of g.answers) { const k = normAns(a); if (!k) continue; const x = groups.get(k) || { text: a, n: 0, spell: new Map() }; x.n++; x.spell.set(a, (x.spell.get(a) || 0) + 1); groups.set(k, x); }
        g.board = [...groups].map(([k, x], at) => ({ k, n: x.n, at, text: [...x.spell].sort((a, b) => b[1] - a[1])[0][0], open: null })).sort((a, b) => b.n - a.n || a.at - b.at).slice(0, this.BOARD);
        g.others = [...groups.keys()].filter((k) => !g.board.some((x) => x.k === k));
        g.phase = g.board.length ? 'guess' : 'reveal';
        if (g.phase === 'guess' && !this.members(room, g.turn).length) g.turn = 1 - g.turn;
      },
      // after a guess: the other team goes if it can, else the same team, else the round is over
      pass(room) {
        const g = room.g, can = (s) => g.misses[s] < this.MISSES && this.members(room, s).length > 0;
        if (g.board.every((x) => x.open != null)) return this.end(room);
        if (can(1 - g.turn)) g.turn = 1 - g.turn; else if (!can(g.turn)) this.end(room);
      },
      end(room) { room.g.phase = 'reveal'; },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the round to end.'); if (g.i + 1 >= g.n) { room.state = 'done'; return; } g.i++; this.round(room); return; }
        if (b.reshuffle) { if (uid !== room.host) deny(); if (g.i > 0 || g.phase !== 'answer') bad('The game is under way. End it to draw new teams.'); g.team = this.draw(room); return; }
        if (!g.team.has(uid)) bad('You joined after this game started. You’re in for the next one.');
        if (b.answer != null) {
          if (g.phase !== 'answer') bad('Answers are closed for this one.');
          const text = String(b.answer).replace(/\s+/g, ' ').trim().slice(0, 40); if (!normAns(text)) bad('Type an answer.');
          g.answers.set(uid, text);
          if ([...g.team.keys()].filter((id) => room.players.has(id)).every((id) => g.answers.has(id))) this.build(room);
          return;
        }
        if (b.guess != null) {
          if (g.phase !== 'guess') bad('It isn’t time to guess.');
          if (g.team.get(uid) !== g.turn) bad('It’s the other team’s turn.');
          const text = String(b.guess).replace(/\s+/g, ' ').trim().slice(0, 40), k = normAns(text); if (!k) bad('Type a guess.');
          const hit = g.board.find((x) => x.k === k);
          if (hit && hit.open != null) bad('That one’s already up.');
          if (hit) { hit.open = g.turn; g.pts[g.turn] += hit.n; g.totals[g.turn] += hit.n; }
          else g.misses[g.turn]++;
          g.log.push({ team: g.turn, by: nameOf(room, uid), text, hit: hit ? hit.n : 0, said: !hit && g.others.includes(k) });
          this.pass(room);
          return;
        }
        bad('Type an answer.');
      },
      skip(room) { const g = room.g; if (g.phase === 'answer') this.build(room); else if (g.phase === 'guess') this.end(room); else if (g.i + 1 >= g.n) room.state = 'done'; else { g.i++; this.round(room); } },
      finish(room) { room.state = 'done'; },
      left(room) {
        const g = room.g;
        if ([0, 1].some((s) => !this.members(room, s).length)) { room.state = 'done'; return; }   // a team with nobody left: the game ends
        if (g.phase === 'answer' && [...g.team.keys()].filter((id) => room.players.has(id)).every((id) => g.answers.has(id))) this.build(room);
      },
      view(room, uid) {
        const g = room.g, shown = g.phase === 'reveal' || room.state === 'done', t = g.team.has(uid) ? g.team.get(uid) : null, mine = g.answers.get(uid);
        return { round: g.i + 1, rounds: g.n, phase: g.phase, prompt: g.prompts[g.i], you: { team: t }, mine: mine || null, turn: g.turn, misses: g.misses, MISSES: this.MISSES,
          fresh: g.i === 0 && g.phase === 'answer', answered: g.phase === 'answer' ? [...g.answers.keys()].filter((id) => room.players.has(id)) : [], waiting: [...g.team.keys()].filter((id) => room.players.has(id)).length,
          board: g.board.map((x, p) => (x.open != null || shown ? { p, text: x.text, n: x.n, team: x.open } : { p })),   // a covered answer is only its place
          myRow: shown && mine ? g.board.findIndex((x) => x.k === normAns(mine)) : null,   // where your own answer landed (-1: not on the board)
          log: g.log.slice(-12), pts: g.pts, totals: g.totals,
          teams: [0, 1].map((s) => ({ score: g.totals[s], members: this.members(room, s).map((id) => ({ id, name: nameOf(room, id), me: id === uid })) })) };
      },
    },
    // ----- Missing letters -----
    // A hidden phrase and its category. Players take turns calling a letter: a consonant scores a point for each time it
    // shows, a vowel scores nothing; either way a letter that's there keeps your turn. Solving it scores 5 plus a point
    // for each letter still hidden. Nobody is sent the phrase, only the letters called so far, until it's solved.
    letters: {
      name: 'Missing letters', about: 'A hidden phrase and its category. Take turns calling letters: each one in the phrase scores, and a hit keeps your turn. Solve it for a bonus.', min: 2,
      options: [{ id: 'rounds', label: 'Phrases', choices: [3, 5, 8], def: 5 }],
      start(room, o) {
        const n = [3, 5, 8].includes(+o.rounds) ? +o.rounds : 5;
        room.g = { n, i: 0, pool: shuffle(Object.entries(PHRASES).flatMap(([cat, ps]) => ps.map((p) => [cat, p]))).slice(0, n), order: shuffle([...room.players.keys()]), t: 0, scores: new Map() };
        if (process.env.PLAY_LETTERS_FIRST) room.g.pool[0] = ['Saying', process.env.PLAY_LETTERS_FIRST];   // the env is for the tests
        this.round(room);
      },
      round(room) { const g = room.g, [cat, text] = g.pool[g.i]; Object.assign(g, { cat, text, called: [], phase: 'play', solver: null, log: [] }); g.t = g.i % g.order.length; this.seat(room, 0); },
      seat(room, step) { const g = room.g, n = g.order.length; for (let s = step; s < step + n; s++) { const k = (g.t + s) % n; if (room.players.has(g.order[k])) { g.t = k; return; } } },
      up: (s) => String(s).toUpperCase().replace(/[^A-Z]/g, ''),
      hidden(g) { return this.up(g.text).split('').filter((c) => !g.called.includes(c)); },
      add(g, id, n) { g.scores.set(id, (g.scores.get(id) || 0) + n); },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the phrase to be solved.'); if (g.i + 1 >= g.n) { room.state = 'done'; return; } g.i++; this.round(room); return; }
        if (g.phase !== 'play') bad('That phrase is done.');
        if (g.order[g.t] !== uid) bad('It isn’t your turn.');
        const by = nameOf(room, uid);
        if (b.letter != null) {
          const c = String(b.letter).toUpperCase(); if (!/^[A-Z]$/.test(c)) bad('Pick a letter.'); if (g.called.includes(c)) bad('That letter’s been called.');
          g.called.push(c); const n = this.up(g.text).split('').filter((x) => x === c).length, pts = 'AEIOU'.includes(c) ? 0 : n;
          if (pts) this.add(g, uid, pts); g.log.push({ by, letter: c, n, pts });
          if (!this.hidden(g).length) { g.phase = 'reveal'; return; }   // the last letter filled it in
          if (!n) this.seat(room, 1);
          return;
        }
        if (b.solve != null) {
          const guess = String(b.solve).replace(/\s+/g, ' ').trim().slice(0, 60); if (!this.up(guess)) bad('Type the whole phrase.');
          const right = this.up(guess) === this.up(g.text), pts = right ? 5 + this.hidden(g).length : 0;
          g.log.push({ by, solve: guess, right, pts });
          if (right) { this.add(g, uid, pts); g.solver = uid; g.phase = 'reveal'; } else this.seat(room, 1);
          return;
        }
        bad('Call a letter or solve it.');
      },
      skip(room) { const g = room.g; if (g.phase === 'play') this.seat(room, 1); else if (g.i + 1 >= g.n) room.state = 'done'; else { g.i++; this.round(room); } },
      left(room, uid) { const g = room.g; if (g.phase === 'play' && g.order[g.t] === uid) this.seat(room, 0); },
      view(room, uid) {
        const g = room.g, shown = g.phase === 'reveal' || room.state === 'done', cur = g.order[g.t];
        // the board: each letter or null (still hidden); spaces and punctuation as they are
        const board = g.text.split('').map((ch) => (/[A-Za-z]/.test(ch) ? (shown || g.called.includes(ch.toUpperCase()) ? ch.toUpperCase() : null) : ch));
        return { round: g.i + 1, rounds: g.n, phase: g.phase, category: g.cat, board, called: g.called, hidden: shown ? 0 : this.hidden(g).length,
          turn: { name: nameOf(room, cur), me: cur === uid }, playing: g.order.includes(uid), solver: g.solver ? nameOf(room, g.solver) : null, log: g.log.slice(-10), answered: [],
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    // ----- Crack the code -----
    // A hidden code of four pegs in six colors (repeats allowed). Each guess gets back how many pegs are the right color in
    // the right spot, and how many are a right color in the wrong spot. Race: everyone cracks the same code on their own
    // board, and nobody is sent anyone else's guesses until the code shows. Together: the room shares one board and takes
    // turns. Ten guesses. Points: 11 minus the guesses it took (in Together, to everyone).
    code: {
      name: 'Crack the code', about: 'Find the hidden four-color code. Each guess tells you how many pegs are right, and how many are the right color in the wrong spot. Race the room or crack it together.', min: 2,
      options: [{ id: 'mode', label: 'Play', choices: ['Race', 'Together'], def: 'Race' }, { id: 'rounds', label: 'Codes', choices: [1, 3, 5], def: 3 }],
      PEGS: 4, COLORS: 6, TRIES: 10,
      start(room, o) {
        const n = [1, 3, 5].includes(+o.rounds) ? +o.rounds : 3;
        room.g = { n, i: 0, together: o.mode === 'Together', order: shuffle([...room.players.keys()]), t: 0, scores: new Map() };
        this.round(room);
      },
      round(room) {
        const g = room.g; Object.assign(g, { secret: Array.from({ length: this.PEGS }, () => crypto.randomInt(this.COLORS)), boards: new Map(), shared: [], phase: 'play', cracked: null });
        g.t = g.i % g.order.length; this.seat(room, 0);
      },
      seat(room, step) { const g = room.g, n = g.order.length; for (let s = step; s < step + n; s++) { const k = (g.t + s) % n; if (room.players.has(g.order[k])) { g.t = k; return; } } },
      mark(secret, guess) {
        const exact = guess.filter((c, k) => c === secret[k]).length;
        let common = 0; for (let c = 0; c < this.COLORS; c++) common += Math.min(secret.filter((x) => x === c).length, guess.filter((x) => x === c).length);
        return { exact, near: common - exact };
      },
      add(g, id, n) { g.scores.set(id, (g.scores.get(id) || 0) + n); },
      over(g, rows) { return rows.some((r) => r.exact === this.PEGS) || rows.length >= this.TRIES; },
      check(room) {   // Race: the code shows once everyone still here has cracked it or run out
        const g = room.g, ids = g.order.filter((id) => room.players.has(id));
        if (ids.every((id) => this.over(g, g.boards.get(id) || []))) g.phase = 'reveal';
      },
      act(room, uid, b) {
        const g = room.g;
        if (b.next) { if (uid !== room.host) deny(); if (g.phase !== 'reveal') bad('Wait for the code to be cracked.'); if (g.i + 1 >= g.n) { room.state = 'done'; return; } g.i++; this.round(room); return; }
        if (g.phase !== 'play') bad('That code is done.');
        if (!g.order.includes(uid)) bad('You joined after this game started. You’re in for the next one.');
        const guess = Array.isArray(b.guess) ? b.guess.map(Number) : null;
        if (!guess || guess.length !== this.PEGS || guess.some((c) => !Number.isInteger(c) || c < 0 || c >= this.COLORS)) bad('Fill all four pegs.');
        const row = { guess, ...this.mark(g.secret, guess), by: nameOf(room, uid) };
        if (g.together) {
          if (g.order[g.t] !== uid) bad('It isn’t your turn.');
          g.shared.push(row);
          if (row.exact === this.PEGS) { g.cracked = uid; for (const id of g.order) if (room.players.has(id)) this.add(g, id, this.TRIES + 1 - g.shared.length); g.phase = 'reveal'; }
          else if (g.shared.length >= this.TRIES) g.phase = 'reveal'; else this.seat(room, 1);
          return;
        }
        const rows = g.boards.get(uid) || []; if (this.over(g, rows)) bad('You’re done with this code.');
        rows.push(row); g.boards.set(uid, rows);
        if (row.exact === this.PEGS) this.add(g, uid, this.TRIES + 1 - rows.length);
        this.check(room);
      },
      skip(room) { const g = room.g; if (g.phase === 'play') g.phase = 'reveal'; else if (g.i + 1 >= g.n) room.state = 'done'; else { g.i++; this.round(room); } },
      left(room, uid) { const g = room.g; if (g.phase !== 'play') return; if (g.together) { if (g.order[g.t] === uid) this.seat(room, 0); } else this.check(room); },
      view(room, uid) {
        const g = room.g, shown = g.phase === 'reveal' || room.state === 'done', strip = (r) => ({ guess: r.guess, exact: r.exact, near: r.near, by: r.by });
        const mine = g.boards.get(uid) || [];
        const others = g.order.filter((id) => room.players.has(id) && id !== uid).map((id) => { const rows = g.boards.get(id) || [];
          return { name: nameOf(room, id), tries: rows.length, cracked: rows.some((r) => r.exact === this.PEGS), ...(shown ? { rows: rows.map(strip) } : {}) }; });   // only counts until the code shows
        return { round: g.i + 1, rounds: g.n, phase: g.phase, together: g.together, pegs: this.PEGS, colors: this.COLORS, tries: this.TRIES, playing: g.order.includes(uid),
          rows: (g.together ? g.shared : mine).map(strip), done: g.together ? shown : this.over(g, mine), others: g.together ? [] : others,
          turn: g.together ? { name: nameOf(room, g.order[g.t]), me: g.order[g.t] === uid } : null, cracked: g.cracked ? nameOf(room, g.cracked) : null,
          ...(shown ? { secret: g.secret } : {}), answered: g.together ? [] : g.order.filter((id) => room.players.has(id) && this.over(g, g.boards.get(id) || [])),
          scores: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: g.scores.get(p.id) || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
      },
    },
    // ----- Sink the fleet -----
    // Two random teams, each with a hidden fleet on a square grid. Teams take turns calling a square on the other team's
    // grid; a hit fires again, a miss passes the turn. A ship shows to the other team only once it's sunk. Sink them all
    // to win. Nobody is sent the other team's fleet until it's sunk or the game ends.
    fleet: {
      name: 'Sink the fleet', about: 'Two teams, two hidden fleets. Take turns calling squares on the other team’s grid. A hit fires again. Sink every ship to win.', min: 2,
      options: [{ id: 'size', label: 'Board', choices: ['8 by 8', '10 by 10'], def: '8 by 8' }],
      SHIPS: { 8: [['Cruiser', 4], ['Destroyer', 3], ['Submarine', 3], ['Patrol boat', 2]], 10: [['Flagship', 5], ['Cruiser', 4], ['Destroyer', 3], ['Submarine', 3], ['Patrol boat', 2]] },
      start(room, o) {
        const N = /^10/.test(String(o.size)) ? 10 : 8;
        room.g = { N, team: this.draw(room), phase: 'setup', ready: [false, false], turn: crypto.randomInt(2), shots: [new Map(), new Map()], log: [], winner: null };
        room.g.fleets = [this.place(N), this.place(N)];
      },
      draw(room) { return new Map(shuffle([...room.players.keys()]).map((id, i) => [id, i % 2])); },
      // ships at random: no overlap, and no two ships touching side to side (easier to read)
      place(N) {
        for (;;) {
          const used = new Set(), ships = [];
          const ok = this.SHIPS[N].every(([name, len]) => {
            for (let tries = 0; tries < 200; tries++) {
              const across = crypto.randomInt(2) === 1, r = crypto.randomInt(across ? N : N - len + 1), c = crypto.randomInt(across ? N - len + 1 : N);
              const cells = Array.from({ length: len }, (_, k) => (across ? r * N + c + k : (r + k) * N + c));
              const near = (i) => [i, i - N, i + N, ...(i % N ? [i - 1] : []), ...((i + 1) % N ? [i + 1] : [])];
              if (cells.some((i) => near(i).some((j) => used.has(j)))) continue;
              cells.forEach((i) => used.add(i)); ships.push({ name, cells, across }); return true;
            }
            return false;
          });
          if (ok) return ships;
        }
      },
      members: (room, side) => [...room.g.team].filter(([id, t]) => t === side && room.players.has(id)).map(([id]) => id),
      sunk: (ship, shots) => ship.cells.every((i) => shots.has(i)),
      act(room, uid, b) {
        const g = room.g;
        if (b.reshuffle) { if (uid !== room.host) deny(); if (g.phase !== 'setup') bad('The battle has started. End the game to draw new teams.'); this.start(room, { size: g.N === 10 ? '10 by 10' : '8 by 8' }); return; }
        if (!g.team.has(uid)) bad('You joined after this game started. You’re watching, and you’re in for the next one.');
        const t = g.team.get(uid);
        if (b.shuffle) { if (g.phase !== 'setup') bad('The ships are set.'); g.fleets[t] = this.place(g.N); g.ready[t] = false; return; }
        if (b.ready != null) { if (g.phase !== 'setup') bad('The battle has started.'); g.ready[t] = !!b.ready; if (g.ready[0] && g.ready[1]) g.phase = 'battle'; return; }
        if (b.fire != null) {
          if (g.phase !== 'battle') bad(g.phase === 'setup' ? 'Both teams need to be ready.' : 'The battle is over.');
          if (t !== g.turn) bad('It’s the other team’s turn.');
          const i = +b.fire; if (!Number.isInteger(i) || i < 0 || i >= g.N * g.N) bad('Pick a square on their grid.');
          const shots = g.shots[t]; if (shots.has(i)) bad('Your team already called that one.');
          const ship = g.fleets[1 - t].find((s) => s.cells.includes(i)); shots.set(i, !!ship);
          const sunk = ship && this.sunk(ship, shots) ? ship.name : null;
          g.log.push({ team: t, by: nameOf(room, uid), cell: 'ABCDEFGHIJ'[Math.floor(i / g.N)] + (i % g.N + 1), hit: !!ship, sunk });
          if (g.fleets[1 - t].every((s) => this.sunk(s, shots))) { g.winner = t; g.phase = 'over'; room.state = 'done'; return; }
          if (!ship) g.turn = 1 - t;
          return;
        }
        bad('Call a square.');
      },
      skip(room) { const g = room.g; if (g.phase === 'battle') g.turn = 1 - g.turn; },
      left(room) { const g = room.g; if ([0, 1].some((s) => !this.members(room, s).length)) { g.phase = 'over'; room.state = 'done'; } },
      view(room, uid) {
        const g = room.g, t = g.team.has(uid) ? g.team.get(uid) : null, over = room.state === 'done';
        const grid = (side) => {   // side's fleet, as the viewer may see it, and the shots fired at it
          const shots = g.shots[1 - side], mine = t === side;
          return { shots: [...shots].map(([i, hit]) => [i, hit ? 1 : 0]),
            ships: g.fleets[side].filter((s) => mine || over || this.sunk(s, shots)).map((s) => ({ name: s.name, cells: s.cells, across: s.across, sunk: this.sunk(s, shots) })),
            roster: g.fleets[side].map((s) => ({ name: s.name, len: s.cells.length, hits: mine || over ? s.cells.filter((i) => shots.has(i)).length : null, sunk: this.sunk(s, shots) })) };
        };
        return { N: g.N, phase: g.phase, you: { team: t }, turn: g.turn, ready: g.ready, winner: g.winner, log: g.log.slice(-8), fresh: g.phase === 'setup',
          boards: [grid(0), grid(1)], answered: [],
          teams: [0, 1].map((s) => ({ members: this.members(room, s).map((id) => ({ id, name: nameOf(room, id), me: id === uid })), left: g.fleets[s].filter((x) => !this.sunk(x, g.shots[1 - s])).length })) };
      },
    },
  };
  const gameList = () => Object.entries(GAMES).map(([id, G]) => ({ id, name: G.name, about: G.about, min: G.min, options: G.options }));

  // ---------- rooms ----------
  const streams = new Map();   // room id -> Set of { res, uid }
  function changed(room) { room.rev++; room.at = now(); for (const s of streams.get(room.id) || []) { try { s.res.write('event: room\ndata: ' + room.rev + '\n\n'); } catch {} } }
  function close(room) { rooms.delete(room.id); for (const s of streams.get(room.id) || []) { try { s.res.write('event: closed\ndata: 1\n\n'); s.res.end(); } catch {} } streams.delete(room.id); }
  function roomFor(id) { const r = rooms.get(+id); if (!r) throw new HttpError(404, 'That game room is closed.'); return r; }
  function inRoom(user, id) { const r = roomFor(id); if (user.role === 'admin' || !r.players.has(user.id)) deny(); return r; }
  function addPlayer(room, u) { if (room.players.size >= MAX_PLAYERS) bad('That room is full.'); room.asks.delete(u.id); room.gone.delete(u.id); room.players.set(u.id, { id: u.id, name: u.name, visitor: !onTeam(u, teamRow(room.team)) }); }
  function dropPlayer(room, uid) {
    const p = room.players.get(uid); if (!p) return; room.players.delete(uid); room.gone.set(uid, p);
    if (!room.players.size) { close(room); return; }
    if (room.host === uid) room.host = room.players.keys().next().value;   // the room passes to the next player
    if (room.state === 'play') { GAMES[room.game].left(room, uid); if (room.players.size < 2) room.state = 'done'; }
    for (const s of [...(streams.get(room.id) || [])]) if (s.uid === uid) { try { s.res.write('event: closed\ndata: 1\n\n'); s.res.end(); } catch {} streams.get(room.id).delete(s); }
    changed(room);
  }
  // what one person sees of a room. Outside it: nothing but whether they've asked.
  function view(room, user) {
    const me = room.players.get(user.id);
    if (!me) return { id: room.id, outside: true, asked: room.asks.has(user.id), canJoin: onTeam(user, teamRow(room.team)) };
    const G = GAMES[room.game], host = room.host === user.id, t = teamRow(room.team);
    return { id: room.id, rev: room.rev, game: room.game, gameName: G.name, about: G.about, min: G.min, options: G.options, team: t ? { id: t.id, name: t.name } : null, state: room.state, host,
      hostName: nameOf(room, room.host), players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, host: p.id === room.host, me: p.id === user.id, ...(p.visitor ? { visitor: true } : {}) })),
      ...(host ? { asks: [...room.asks.values()] } : {}), games: gameList(), ...(room.state !== 'lobby' ? { g: G.view(room, user.id) } : {}) };
  }

  // the Games page: my teams with Games on, and their open rooms (who opened it, the game, how many are in)
  route('GET', '/api/play', ({ user }) => {
    const teams = myTeams(user), ids = new Set(teams.map((t) => t.id));
    return { teams: teams.map((t) => ({ id: t.id, name: t.name })), games: gameList(),
      rooms: [...rooms.values()].filter((r) => ids.has(r.team) || r.players.has(user.id)).sort((a, b) => b.opened - a.opened)
        .map((r) => ({ id: r.id, game: r.game, gameName: GAMES[r.game].name, team: (teamRow(r.team) || {}).name || '', host: nameOf(r, r.host), players: r.players.size, state: r.state, mine: r.players.has(user.id) })) };
  });
  route('POST', '/api/play/rooms', ({ user, body }) => {   // { teamId, game }
    const t = myTeams(user).find((m) => m.id === +(body && body.teamId)); if (!t) deny();
    const game = body && body.game; if (!Object.prototype.hasOwnProperty.call(GAMES, game)) bad('Pick a game.');
    if ([...rooms.values()].some((r) => r.host === user.id)) bad('You already have a room open. Close it first.');
    if ([...rooms.values()].filter((r) => r.team === t.id).length >= MAX_ROOMS_TEAM) bad('That team has a lot of rooms open already.');
    let id; do { id = crypto.randomInt(100000000, 999999999); } while (rooms.has(id));   // the link: not guessable
    const room = { id, team: t.id, game, host: user.id, state: 'lobby', players: new Map(), gone: new Map(), asks: new Map(), g: null, rev: 0, opened: now(), at: now() };
    rooms.set(id, room); addPlayer(room, user);
    audit(user.id, 'play.opened', { team: t.id });   // that a room was opened, and nothing else, ever
    return { id };
  });
  // a game on a clock (Draw and guess) moves itself on when someone looks after time is up
  const sync = (room) => { const G = GAMES[room.game]; if (room.state === 'play' && G.sync && G.sync(room)) changed(room); return room; };
  route('GET', '/api/play/rooms/:id', ({ user, params }) => { if (user.role === 'admin') deny(); return { room: view(sync(roomFor(params.id)), user) }; });
  // join: someone on the room's team walks in; anyone else asks, and the opener decides
  route('POST', '/api/play/rooms/:id/join', ({ user, params }) => {
    if (user.role === 'admin') deny(); const room = roomFor(params.id), opener = userRow(room.host);
    if (room.players.has(user.id)) return { room: view(room, user) };
    if (!!user.demo !== !!(opener && opener.demo)) deny();   // the demo department stays walled off
    if (onTeam(user, teamRow(room.team))) addPlayer(room, user);
    else { if (room.asks.size >= 20) bad('A lot of people are waiting to get in. Try again in a minute.'); room.asks.set(user.id, { id: user.id, name: user.name }); }
    changed(room);
    return { room: view(room, user) };
  });
  route('POST', '/api/play/rooms/:id/admit', ({ user, params, body }) => {   // { userId, ok }: the opener lets a visitor in, or not
    const room = inRoom(user, params.id); if (room.host !== user.id) deny();
    const a = room.asks.get(+(body && body.userId)); if (!a) bad('They’re no longer waiting.');
    const u = userRow(a.id); room.asks.delete(a.id);
    if (body.ok && u && !u.disabled && u.role !== 'admin') addPlayer(room, u);
    changed(room);
    return { room: view(room, user) };
  });
  route('POST', '/api/play/rooms/:id/leave', ({ user, params }) => { const room = roomFor(params.id); room.asks.delete(user.id); dropPlayer(room, user.id); return { ok: true }; });
  // the opener: { game } picks another game in the lobby, { start, options } starts, { kick: userId }, { skip }, { end }
  // (the game stops and shows what there is), { again } (back to the lobby), { close }
  route('POST', '/api/play/rooms/:id/host', ({ user, params, body }) => {
    const room = inRoom(user, params.id), b = body || {}; if (room.host !== user.id) deny();
    const G = GAMES[room.game];
    if (b.close) { close(room); return { ok: true }; }
    if (b.kick != null) { if (+b.kick === user.id) bad('To leave, close the room or leave it.'); dropPlayer(room, +b.kick); return rooms.has(room.id) ? { room: view(room, user) } : { ok: true }; }
    if (b.game != null) { if (room.state === 'play') bad('Finish this game first.'); if (!Object.prototype.hasOwnProperty.call(GAMES, b.game)) bad('Pick a game.'); room.game = b.game; room.state = 'lobby'; room.g = null; }
    else if (b.start) { if (room.state === 'play') bad('The game is already going.'); if (room.players.size < G.min) bad(G.name + ' needs at least ' + G.min + ' players.'); G.start(room, b.options || {}); room.state = 'play'; }
    else if (b.skip) { if (room.state !== 'play') bad('No game is going.'); G.skip(room); }
    else if (b.end) { if (room.state !== 'play') bad('No game is going.'); if (G.finish) G.finish(room); else { if (G.reveal && room.g.phase !== 'reveal' && room.game !== 'closest') G.reveal(room); room.state = 'done'; } }
    else if (b.again) { if (room.state === 'play') bad('Finish this game first.'); room.state = 'lobby'; room.g = null; }
    else bad('Nothing to do.');
    changed(room);
    return { room: view(room, user) };
  });
  route('POST', '/api/play/rooms/:id/act', ({ user, params, body }) => {   // a move in the game: a guess, a line, the opener's Next
    const room = sync(inRoom(user, params.id)); if (room.state !== 'play') bad('No game is going.');
    GAMES[room.game].act(room, user.id, body || {});
    changed(room);
    return { room: view(room, user) };
  });
  // live: only "the room changed". Only for people in the room.
  route('GET', '/api/play/stream', { raw: true }, ({ user, req, res, sess, url }) => {
    if (!user) throw new HttpError(401, 'Please sign in.');
    const room = inRoom(user, url.searchParams.get('room'));
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff', Connection: 'keep-alive' });
    res.write('retry: 3000\n\nevent: room\ndata: ' + room.rev + '\n\n');
    let set = streams.get(room.id); if (!set) streams.set(room.id, (set = new Set()));
    const s = { res, uid: user.id, sess: sess.s.token_hash }; set.add(s);
    if ([...set].filter((y) => y.uid === user.id).length > 4) { const old = [...set].find((y) => y.uid === user.id); set.delete(old); try { old.res.end(); } catch {} }
    req.on('close', () => { set.delete(s); });
  });
  // every 25 seconds: keep streams open through proxies, drop a stream whose sign-in ended, and close rooms left idle
  const tick = () => {
    for (const room of [...rooms.values()]) {
      if (now() - room.at > IDLE_MS || !MODS.isOn(room.team, 'games')) { close(room); continue; }   // idle for two hours, or Games was turned off
      for (const s of [...(streams.get(room.id) || [])]) {
        const ok = q('SELECT expires FROM sessions WHERE token_hash=?').get(s.sess), u = userRow(s.uid);
        if (!ok || ok.expires < now() || !u || u.disabled) { streams.get(room.id).delete(s); try { s.res.end(); } catch {} if (u && (u.disabled || !ok)) dropPlayer(room, s.uid); continue; }
        try { s.res.write(': ping\n\n'); } catch {}
      }
    }
  };
  setInterval(tick, +process.env.MSG_PING_MS || 25e3).unref();
  return { _test: { rooms, tick, GAMES }, open: () => rooms.size };
};
