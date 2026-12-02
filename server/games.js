'use strict';
// Quick game cards on Home (break cards, all opt-in): Lights out, Mini minesweeper, Sliding tiles and Make the number are
// one board a day, the same for everyone, made from the date alone; Typing sprint and Memory match can be played again
// and keep the day's best. Everything here is private: a person only ever sees their own best and streak. No boards, no
// badges, never admins, nothing in the audit log.
const { rng, shuffle, dayNum } = require('./sudoku.js');
const { WORDS } = require('./fundata.js');
const seed = (d, salt) => rng(dayNum(d) * 2654435761 + salt);
const cache = new Map();
const daily = (name, d, make) => { const k = name + d; if (!cache.has(k)) { if (cache.size > 40) cache.clear(); cache.set(k, make(d)); } return cache.get(k); };
const isCell = (i, n) => Number.isInteger(i) && i >= 0 && i < n;
const LADDER = require('./ladder.js');

// ---------- Lights out: 5×5; pressing a light flips it and the ones beside it; turn them all off ----------
const lightsPress = (s, i) => { const a = [...s], r = Math.floor(i / 5), c = i % 5;
  for (const [y, x] of [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) if (y >= 0 && y < 5 && x >= 0 && x < 5) a[y * 5 + x] = a[y * 5 + x] === '1' ? '0' : '1';
  return a.join(''); };
const lightsOf = (d) => daily('lights', d, () => { const r = seed(d, 11), n = 5 + Math.floor(r() * 5); let s = '0'.repeat(25);
  const presses = shuffle(Array.from({ length: 25 }, (_, k) => k), r).slice(0, n); for (const i of presses) s = lightsPress(s, i);
  if (!s.includes('1')) { s = lightsPress(s, 12); presses.length = 0; presses.push(12); }   // made by pressing, so it can always be undone in that many
  return { start: s, par: presses.length, presses }; });

// ---------- Mini minesweeper: 6×6, six mines; starts with a safe patch already open ----------
const around = (i) => { const r = Math.floor(i / 6), c = i % 6, out = []; for (let y = r - 1; y <= r + 1; y++) for (let x = c - 1; x <= c + 1; x++) if ((y !== r || x !== c) && y >= 0 && y < 6 && x >= 0 && x < 6) out.push(y * 6 + x); return out; };
const minesOf = (d) => daily('mines', d, () => { const r = seed(d, 23);
  for (;;) { const mines = new Set(shuffle(Array.from({ length: 36 }, (_, k) => k), r).slice(0, 6)), count = (i) => around(i).filter((k) => mines.has(k)).length;
    const zero = shuffle(Array.from({ length: 36 }, (_, k) => k), r).find((i) => !mines.has(i) && count(i) === 0); if (zero == null) continue;
    return { mines, count, first: zero }; } });
function minesOpen(B, open, i) {   // open a cell, spreading through empty ones
  const todo = [i]; while (todo.length) { const k = todo.pop(); if (open.has(k) || B.mines.has(k)) continue; open.add(k); if (B.count(k) === 0) todo.push(...around(k)); }
}

// ---------- Sliding tiles: 3×3, put 1 to 8 in order with the gap last ----------
const TILES_DONE = '123456780';
const tilesMove = (s, i) => { const b = s.indexOf('0'), near = Math.abs(Math.floor(b / 3) - Math.floor(i / 3)) + Math.abs((b % 3) - (i % 3)) === 1; if (!near) return null; const a = [...s]; a[b] = a[i]; a[i] = '0'; return a.join(''); };
const tilesOf = (d) => daily('tiles', d, () => { const r = seed(d, 37); let s = TILES_DONE, last = -1;
  for (let n = 0; n < 60 || s === TILES_DONE; n++) { const b = s.indexOf('0'), opts = [b - 3, b + 3, b % 3 ? b - 1 : -1, b % 3 < 2 ? b + 1 : -1].filter((i) => i >= 0 && i < 9 && i !== last); last = b; s = tilesMove(s, opts[Math.floor(r() * opts.length)]); }
  return { start: s }; });

// ---------- Make the number: six numbers and + − × ÷ to reach a three-digit target (it can always be reached) ----------
const OPS = { '+': (a, b) => a + b, '-': (a, b) => (a > b ? a - b : null), '*': (a, b) => a * b, '/': (a, b) => (b > 0 && a % b === 0 ? a / b : null) };
const OPSIGN = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const numberOf = (d) => daily('number', d, () => { const r = seed(d, 51);
  for (;;) { const nums = [...shuffle([25, 50, 75, 100], r).slice(0, 2), ...Array.from({ length: 4 }, () => 1 + Math.floor(r() * 10))], order = shuffle(nums.slice(), r), how = []; let acc = order[0];
    const n = 3 + Math.floor(r() * 3);
    for (let k = 1; k < n && acc; k++) { const ok = Object.keys(OPS).map((o) => OPS[o](acc, order[k])).filter((v) => v != null && v > 0 && v < 5000); const was = acc; acc = ok[Math.floor(r() * ok.length)] || 0; how.push([was, Object.keys(OPS).find((o) => OPS[o](was, order[k]) === acc), order[k]]); }
    if (acc >= 101 && acc <= 999 && !nums.includes(acc)) return { nums: shuffle(nums, r), target: acc, how }; } });

// ---------- Typing sprint: plain, common words ----------
const TYPE_WORDS = ('the and you that was for are with his they this have from one had word but not what all were when your can said there use each which she how their will other about out many then them these some her would make like him into time has look two more write see number way could people than first water been call who oil its now find long down day did get come made may part over new sound take only little work know place year live back give most very after thing our just name good sentence man think say great where help through much before line right too mean old any same tell boy follow came want show also around form three small set put end does another well large must big even such because turn here why ask went men read need land different home move try kind hand picture again change off play spell air away animal house point page letter mother answer found study still learn should world high every near add food between own below country plant last school father keep tree never start city earth eye light thought head under story saw left few while along might close something seem next hard open example begin life always those both paper together got group often run important until children side feet car mile night walk white sea began grow took river four carry state once book hear stop without second later miss idea enough eat face watch far real almost let above girl sometimes mountain cut young talk soon list song being leave family').split(' ').concat(WORDS);
const typeWords = () => Array.from({ length: 90 }, () => TYPE_WORDS[Math.floor(Math.random() * TYPE_WORDS.length)]);

module.exports = function setupGames(x) {
  const { db, q, now, route, bad, deny, today } = x;
  db.exec('CREATE TABLE IF NOT EXISTS fun_games(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, game TEXT NOT NULL, day TEXT NOT NULL, state TEXT NOT NULL DEFAULT \'{}\', done INTEGER NOT NULL DEFAULT 0, score REAL, plays INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY(user_id, game, day))');
  const noAdmin = (user) => { if (!user || user.role === 'admin') deny(); };
  const rowOf = (user, g, d) => { const r = q('SELECT * FROM fun_games WHERE user_id=? AND game=? AND day=?').get(user.id, g, d); if (r) { try { r.state = JSON.parse(r.state); } catch { r.state = {}; } } return r; };
  const save = (user, g, d, state, done, score, plays) => q('INSERT INTO fun_games(user_id,game,day,state,done,score,plays,at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,game,day) DO UPDATE SET state=excluded.state, done=excluded.done, score=excluded.score, plays=excluded.plays, at=excluded.at')
    .run(user.id, g, d, JSON.stringify(state), done ? 1 : 0, score == null ? null : score, plays || 0, now());
  const dayBefore = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - 864e5).toISOString().slice(0, 10);
  // only ever the person's own: their best, how many they've finished, and the run of days up to today (or yesterday)
  function stats(user, g, d, high) {
    const days = new Set(q('SELECT day FROM fun_games WHERE user_id=? AND game=? AND done=1 AND day<=?').all(user.id, g, d).map((r) => r.day));
    const b = q('SELECT ' + (high ? 'MAX' : 'MIN') + '(score) v FROM fun_games WHERE user_id=? AND game=? AND done=1 AND score IS NOT NULL').get(user.id, g);
    let streak = 0, k = days.has(d) ? d : dayBefore(d); while (days.has(k)) { streak++; k = dayBefore(k); }
    return { best: b && b.v != null ? b.v : null, wins: days.size, streak };
  }
  const locked = (r) => { if (r && (r.done || r.state.lost)) bad('Today’s is done. A new one comes tomorrow.'); };

  const GAMES = {
    lights: {
      view(user, d) { const B = lightsOf(d), r = rowOf(user, 'lights', d); return { day: d, cells: r ? r.state.cells : B.start, moves: r ? r.state.moves : 0, done: !!(r && r.done), par: B.par, stats: stats(user, 'lights', d) }; },
      act(user, d, b) { const B = lightsOf(d), r = rowOf(user, 'lights', d); locked(r);
        if (b.reset) { save(user, 'lights', d, { cells: B.start, moves: 0 }, 0, null, 0); return; }
        if (!isCell(b.press, 25)) bad('Pick a light.');
        const cells = lightsPress(r ? r.state.cells : B.start, b.press), moves = (r ? r.state.moves : 0) + 1, done = !cells.includes('1');
        save(user, 'lights', d, { cells, moves }, done, done ? moves : null, 0); },
    },
    mines: {
      view(user, d) { const B = minesOf(d), r = rowOf(user, 'mines', d), st = r ? r.state : null, open = new Set(st ? st.open : []), flags = new Set(st ? st.flags : []); if (!st) minesOpen(B, open, B.first);
        const lost = !!(st && st.lost), over = lost || !!(r && r.done);
        const cells = Array.from({ length: 36 }, (_, i) => (open.has(i) ? B.count(i) : over && B.mines.has(i) ? (lost && st.hit === i ? 'x' : 'm') : flags.has(i) ? 'f' : null));
        return { day: d, cells, mines: 6, flags: flags.size, done: !!(r && r.done), lost, stats: stats(user, 'mines', d) }; },
      act(user, d, b) { const B = minesOf(d), r = rowOf(user, 'mines', d); locked(r);
        const open = new Set(r ? r.state.open : []), flags = new Set(r ? r.state.flags : []); if (!r) minesOpen(B, open, B.first);
        const i = b.flag != null ? b.flag : b.open; if (!isCell(i, 36)) bad('Pick a square.'); if (open.has(i)) return;
        let lost = false, hit = null;
        if (b.flag != null) { if (flags.has(i)) flags.delete(i); else flags.add(i); }
        else if (flags.has(i)) return;
        else if (B.mines.has(i)) { lost = true; hit = i; }
        else minesOpen(B, open, i);
        for (const k of open) flags.delete(k);
        const done = !lost && open.size === 30;
        save(user, 'mines', d, { open: [...open], flags: [...flags], ...(lost ? { lost: true, hit } : {}) }, done, null, 0); },
    },
    tiles: {
      view(user, d) { const B = tilesOf(d), r = rowOf(user, 'tiles', d); return { day: d, cells: r ? r.state.cells : B.start, moves: r ? r.state.moves : 0, done: !!(r && r.done), stats: stats(user, 'tiles', d) }; },
      act(user, d, b) { const B = tilesOf(d), r = rowOf(user, 'tiles', d); locked(r);
        if (b.reset) { save(user, 'tiles', d, { cells: B.start, moves: 0 }, 0, null, 0); return; }
        if (!isCell(b.move, 9)) bad('Pick a tile.');
        const cells = tilesMove(r ? r.state.cells : B.start, b.move); if (!cells) bad('That tile isn’t next to the gap.');
        const moves = (r ? r.state.moves : 0) + 1, done = cells === TILES_DONE; save(user, 'tiles', d, { cells, moves }, done, done ? moves : null, 0); },
    },
    number: {
      view(user, d) { const B = numberOf(d), r = rowOf(user, 'number', d); return { day: d, target: B.target, start: B.nums, nums: r ? r.state.nums : B.nums, steps: r ? r.state.steps : [], done: !!(r && r.done), stats: stats(user, 'number', d) }; },
      act(user, d, b) { const B = numberOf(d), r = rowOf(user, 'number', d); locked(r);
        if (b.reset) { save(user, 'number', d, { nums: B.nums, steps: [] }, 0, null, 0); return; }
        const nums = (r ? r.state.nums : B.nums).slice(), steps = (r ? r.state.steps : []).slice();
        if (!isCell(b.a, nums.length) || !isCell(b.b, nums.length) || b.a === b.b || !Object.hasOwn(OPS, b.op)) bad('Pick two numbers and a sign.');
        const v = OPS[b.op](nums[b.a], nums[b.b]); if (v == null) bad(b.op === '-' ? 'That would be zero or less.' : 'That doesn’t divide evenly.'); if (v > 999999) bad('That’s too big.');
        steps.push(nums[b.a] + ' ' + OPSIGN[b.op] + ' ' + nums[b.b] + ' = ' + v);
        const next = nums.filter((_, i) => i !== b.a && i !== b.b); next.push(v);
        const done = v === B.target; save(user, 'number', d, { nums: next, steps }, done, done ? steps.length : null, 0); },
    },
    typing: {
      high: true,
      view(user, d) { const r = rowOf(user, 'typing', d); return { day: d, words: typeWords(), seconds: 30, today: r ? { best: r.score, acc: r.state.acc, plays: r.plays } : null, stats: stats(user, 'typing', d, true) }; },
      act(user, d, b) { const wpm = Number(b.wpm), acc = Number(b.acc); if (!Number.isInteger(wpm) || wpm < 0 || wpm > 220 || !Number.isInteger(acc) || acc < 0 || acc > 100) bad('That score doesn’t look right.');
        const r = rowOf(user, 'typing', d), better = !r || wpm > r.score; save(user, 'typing', d, { acc: better ? acc : r.state.acc }, 1, better ? wpm : r.score, (r ? r.plays : 0) + 1); },
    },
    // Solitaire (Klondike, dealt in the browser): a game counts when it's won or given up; wins and the fewest moves to win
    solitaire: {
      view(user, d) { const r = rowOf(user, 'solitaire', d);
        const total = q("SELECT COALESCE(SUM(json_extract(state,'$.wins')),0) n FROM fun_games WHERE user_id=? AND game='solitaire'").get(user.id).n;
        return { day: d, today: r ? { wins: r.state.wins || 0, games: r.state.games || 0, best: r.score } : null, total, stats: stats(user, 'solitaire', d) }; },
      act(user, d, b) { const won = b.won === true, moves = Number(b.moves);
        if (won && (!Number.isInteger(moves) || moves < 52 || moves > 5000)) bad('That score doesn’t look right.');
        const r = rowOf(user, 'solitaire', d), st = r ? r.state : {}, wins = (st.wins || 0) + (won ? 1 : 0), best = won ? (r && r.score != null ? Math.min(r.score, moves) : moves) : (r ? r.score : null);
        save(user, 'solitaire', d, { wins, games: (st.games || 0) + 1 }, wins > 0, best, (r ? r.plays : 0) + 1); },
    },
    // Merge tiles (4×4, played in the browser): the day's best score and biggest tile
    merge: {
      high: true,
      view(user, d) { const r = rowOf(user, 'merge', d); return { day: d, today: r ? { best: r.score, top: r.state.top, plays: r.plays } : null, stats: stats(user, 'merge', d, true) }; },
      act(user, d, b) { const score = Number(b.score), top = Number(b.top);
        if (!Number.isInteger(score) || score < 0 || score > 5e6 || !Number.isInteger(top) || top < 2 || top > 131072 || (top & (top - 1))) bad('That score doesn’t look right.');
        const r = rowOf(user, 'merge', d), better = !r || score > r.score;
        save(user, 'merge', d, { top: Math.max(top, r ? r.state.top || 0 : 0) }, 1, better ? score : r.score, (r ? r.plays : 0) + 1); },
    },
    // Word ladder: one a day; each step changes one letter and must be a word on the list; fewest steps is best
    ladder: {
      view(user, d) { const L = LADDER.ofDay(d), r = rowOf(user, 'ladder', d), chain = r ? r.state.chain : [L.from], done = !!(r && r.done);
        return { day: d, from: L.from, to: L.to, chain, done, par: L.best.length - 1, best: done ? L.best : null, stats: stats(user, 'ladder', d) }; },
      act(user, d, b) { const L = LADDER.ofDay(d), r = rowOf(user, 'ladder', d); locked(r);
        let chain = r ? r.state.chain.slice() : [L.from];
        if (b.reset) chain = [L.from];
        else if (b.undo) { if (chain.length > 1) chain.pop(); }
        else {
          const w = String(b.word || '').trim().toLowerCase();
          if (!/^[a-z]{4}$/.test(w)) bad('Type a four-letter word.');
          if (!LADDER.oneApart(chain[chain.length - 1], w)) bad('Change just one letter from ' + chain[chain.length - 1].toUpperCase() + '.');
          if (chain.includes(w)) bad('You’ve already used ' + w.toUpperCase() + '.');
          if (!LADDER.WORDS4.has(w)) bad('“' + w.toUpperCase() + '” isn’t on the word list. Try another.');
          chain.push(w);
        }
        const done = chain[chain.length - 1] === L.to;
        save(user, 'ladder', d, { chain }, done, done ? chain.length - 1 : null, 0); },
    },
    memory: {
      view(user, d) { const r = rowOf(user, 'memory', d); return { day: d, pairs: 8, today: r ? { best: r.score, plays: r.plays } : null, stats: stats(user, 'memory', d) }; },
      act(user, d, b) { const moves = Number(b.moves); if (!Number.isInteger(moves) || moves < 8 || moves > 400) bad('That score doesn’t look right.');
        const r = rowOf(user, 'memory', d); save(user, 'memory', d, {}, 1, r ? Math.min(r.score, moves) : moves, (r ? r.plays : 0) + 1); },
    },
  };
  for (const [g, G] of Object.entries(GAMES)) {
    route('GET', '/api/fun/' + g, ({ user }) => { noAdmin(user); return G.view(user, today()); });
    route('POST', '/api/fun/' + g, ({ user, body }) => { noAdmin(user); const d = today(); G.act(user, d, body && typeof body === 'object' ? body : {}); return G.view(user, d); });
  }
  return { names: Object.keys(GAMES) };
};
module.exports.boards = { lightsOf, minesOf, tilesOf, tilesMove, numberOf };   // for the tests
