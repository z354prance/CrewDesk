'use strict';
// Home break cards that need the server: daily trivia (one question a day for everyone, scored across the department
// among the people who have the Trivia card on Home), the daily word puzzle, and badges.
// Badges are private: only the person themselves ever sees theirs (never their manager, director, teammates or admins).
// Admins don't get any of these. Nothing here goes in the audit log.
const { TRIVIA, questionOf, wordOf } = require('./fundata.js');

module.exports = function setupFun(x) {
  const { db, q, now, route, bad, deny, today, MSG, readPrefs } = x;
  db.exec(`
  CREATE TABLE IF NOT EXISTS fun_trivia(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, qn INTEGER NOT NULL,
    choice INTEGER NOT NULL, correct INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user_id, day));
  CREATE TABLE IF NOT EXISTS fun_puzzle(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, guesses TEXT NOT NULL DEFAULT '[]',
    solved INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY(user_id, day));
  CREATE TABLE IF NOT EXISTS fun_badges(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user_id, key));
  `);
  const MAX_GUESSES = 6;
  const noAdmin = (user) => { if (!user || user.role === 'admin') deny(); };
  const hasCard = (prefs, k) => { const h = prefs && prefs.home; return !!h && h.added.includes(k) && !h.hidden.includes(k); };

  // ---------- trivia ----------
  // the scoreboard: this month's right answers for everyone in the person's department (or team, when it has no
  // department) who has the Trivia card on Home. Names and scores only.
  function board(user, day) {
    const c = MSG().circles(user).sort()[0]; if (!c) return null;
    const label = c[0] === 'd' ? (q('SELECT name FROM departments WHERE id=?').get(+c.slice(1)) || {}).name : (q('SELECT name FROM teams WHERE id=?').get(+c.slice(1)) || {}).name;
    const from = day.slice(0, 8) + '01', rows = [];
    for (const p of MSG().inCircle(c)) {
      const u = q('SELECT id, name, prefs FROM users WHERE id=?').get(p.id); if (!u || !hasCard(readPrefs(u), 'trivia')) continue;
      const s = q('SELECT COUNT(*) n, COALESCE(SUM(correct),0) r FROM fun_trivia WHERE user_id=? AND day BETWEEN ? AND ?').get(u.id, from, day);
      rows.push({ name: u.name, right: s.r, answered: s.n, me: u.id === user.id });
    }
    rows.sort((a, b) => b.right - a.right || b.answered - a.answered || a.name.localeCompare(b.name));
    return { name: label || '', rows };
  }
  function triviaOut(user) {
    const d = today(), qn = questionOf(d), t = TRIVIA[qn], mine = q('SELECT * FROM fun_trivia WHERE user_id=? AND day=?').get(user.id, d);
    return { day: d, question: t[0], choices: t[1], mine: mine ? { choice: mine.choice, correct: !!mine.correct, answer: t[2] } : null, board: board(user, d) };
  }
  route('GET', '/api/fun/trivia', ({ user }) => { noAdmin(user); return triviaOut(user); });
  route('POST', '/api/fun/trivia', ({ user, body }) => {
    noAdmin(user);
    const d = today(), qn = questionOf(d), c = Number(body && body.choice);
    if (!Number.isInteger(c) || c < 0 || c >= TRIVIA[qn][1].length) bad('Pick one of the answers.');
    if (q('SELECT 1 FROM fun_trivia WHERE user_id=? AND day=?').get(user.id, d)) bad('You’ve already answered today’s question. A new one comes tomorrow.');
    q('INSERT INTO fun_trivia(user_id,day,qn,choice,correct,at) VALUES(?,?,?,?,?,?)').run(user.id, d, qn, c, c === TRIVIA[qn][2] ? 1 : 0, now());
    return triviaOut(user);
  });

  // ---------- daily word puzzle ----------
  // marks for a guess: 2 = right letter, right spot; 1 = in the word, another spot; 0 = not in the word
  function marks(guess, answer) {
    const out = [0, 0, 0, 0, 0], left = {};
    for (let i = 0; i < 5; i++) { if (guess[i] === answer[i]) out[i] = 2; else left[answer[i]] = (left[answer[i]] || 0) + 1; }
    for (let i = 0; i < 5; i++) if (out[i] !== 2 && left[guess[i]]) { out[i] = 1; left[guess[i]]--; }
    return out;
  }
  function puzzleOut(user) {
    const d = today(), w = wordOf(d), r = q('SELECT * FROM fun_puzzle WHERE user_id=? AND day=?').get(user.id, d);
    const guesses = r ? JSON.parse(r.guesses) : [], solved = !!(r && r.solved), done = solved || guesses.length >= MAX_GUESSES;
    return { day: d, length: 5, max: MAX_GUESSES, guesses: guesses.map((g) => ({ word: g, marks: marks(g, w) })), solved, done, answer: done ? w : null };
  }
  route('GET', '/api/fun/puzzle', ({ user }) => { noAdmin(user); return puzzleOut(user); });
  route('POST', '/api/fun/puzzle', ({ user, body }) => {
    noAdmin(user);
    const g = String((body && body.word) || '').trim().toLowerCase();
    if (!/^[a-z]{5}$/.test(g)) bad('Type a five-letter word.');
    const d = today(), w = wordOf(d), r = q('SELECT * FROM fun_puzzle WHERE user_id=? AND day=?').get(user.id, d), gs = r ? JSON.parse(r.guesses) : [];
    if ((r && r.solved) || gs.length >= MAX_GUESSES) bad('Today’s puzzle is done. A new one comes tomorrow.');
    if (gs.includes(g)) bad('You already tried that one.');
    gs.push(g);
    q('INSERT INTO fun_puzzle(user_id,day,guesses,solved,at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET guesses=excluded.guesses, solved=excluded.solved, at=excluded.at')
      .run(user.id, d, JSON.stringify(gs), g === w ? 1 : 0, now());
    return puzzleOut(user);
  });

  // ---------- badges (only ever the person's own) ----------
  // Once earned, a badge stays. Showing-up badges use the person's own attendance from the last 6 months only.
  const count = (sql, ...a) => { try { return q(sql).get(...a).n || 0; } catch { return 0; } };
  const plusDays = (d, n) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10);
  const weekday = (d) => { const w = new Date(d + 'T12:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  function attendance(user) {   // longest run of weekdays with no unplanned absence, and whole clean months
    if (user.role !== 'agent' || !user.person_id) return null;
    const end = plusDays(today(), -1), joined = new Date(user.created_at).toLocaleDateString('en-CA'), win = plusDays(today(), -182);
    const start = joined > win ? joined : win; if (start > end) return { best: 0, months: 0 };
    const out = new Set(q("SELECT DISTINCT date FROM entries WHERE person_id=? AND deleted=0 AND cat='absent' AND date BETWEEN ? AND ?").all(user.person_id, start, end).map((r) => r.date));
    let run = 0, best = 0, months = 0;
    for (let d = start; d <= end; d = plusDays(d, 1)) { if (!weekday(d)) continue; if (out.has(d)) run = 0; else best = Math.max(best, ++run); }
    // a whole calendar month that started after they joined and has ended, with no unplanned absence
    for (let m = start.slice(0, 7) + '-01'; m <= end; m = plusDays(m.slice(0, 7) + '-28', 4).slice(0, 7) + '-01') {
      const last = plusDays(plusDays(m.slice(0, 7) + '-28', 4).slice(0, 7) + '-01', -1);
      if (m >= start && last <= end && ![...out].some((d) => d >= m && d <= last)) months++;
    }
    return { best, months };
  }
  function trivRun(uid) { let run = 0, best = 0, prev = null;
    for (const r of q('SELECT day, correct FROM fun_trivia WHERE user_id=? ORDER BY day').all(uid)) { run = r.correct && prev && plusDays(prev, 1) === r.day ? run + 1 : r.correct ? 1 : 0; best = Math.max(best, run); prev = r.day; }
    return best; }
  // key, title, how to earn it, icon, and how far along someone is: [have, need]
  function badgeList(user) {
    const uid = user.id, right = count('SELECT SUM(correct) n FROM fun_trivia WHERE user_id=?', uid), answered = count('SELECT COUNT(*) n FROM fun_trivia WHERE user_id=?', uid);
    const solved = count('SELECT COUNT(*) n FROM fun_puzzle WHERE user_id=? AND solved=1', uid);
    const quick = q('SELECT guesses FROM fun_puzzle WHERE user_id=? AND solved=1').all(uid).some((r) => JSON.parse(r.guesses).length <= 2) ? 1 : 0;
    const notes = count('SELECT COUNT(*) n FROM notes WHERE user_id=?', uid);
    const oo = user.role === 'agent' ? count('SELECT COUNT(*) n FROM oneone_entries e JOIN oneone_threads t ON t.id=e.thread_id WHERE t.agent_id=?', uid)
      : count('SELECT COUNT(*) n FROM oneone_entries WHERE created_by=?', uid);
    const signed = count('SELECT COUNT(*) n FROM card_signs WHERE user_id=?', uid), sent = count("SELECT COUNT(*) n FROM msg_msgs WHERE user_id=? AND kind='text' AND deleted_at IS NULL", uid);
    const ahead = user.person_id ? count("SELECT COUNT(*) n FROM entries WHERE person_id=? AND deleted=0 AND cat='planned' AND created_by=? AND date >= date(created_at/1000, 'unixepoch', '+14 days')", user.person_id, uid) : 0;
    const a = attendance(user), run = trivRun(uid);
    const list = [
      ['trivia1', 'First answer', 'Answer a trivia question', 'sparkle', answered, 1],
      ['trivia10', 'Ten right', 'Get 10 trivia questions right', 'trophy', right, 10],
      ['trivia50', 'Quiz whiz', 'Get 50 trivia questions right', 'trophy', right, 50],
      ['triviarun', 'On a roll', 'Get trivia right 5 days in a row', 'sparkle', run, 5],
      ['puzzle1', 'Word finder', 'Solve a daily puzzle', 'puzzle', solved, 1],
      ['puzzle10', 'Puzzler', 'Solve 10 daily puzzles', 'puzzle', solved, 10],
      ['puzzlequick', 'Sharp eye', 'Solve a puzzle in 2 guesses or fewer', 'eye', quick, 1],
      ['notes10', 'Note keeper', 'Keep 10 personal notes', 'notes', notes, 10],
      ['oneone1', 'Good talk', user.role === 'agent' ? 'Have your first 1x1 note' : 'Write your first 1x1 note', 'oneones', oo, 1],
      ['cards5', 'Kind words', 'Sign 5 cards', 'gift', signed, 5],
      ['msgs100', 'Chatty', 'Send 100 messages', 'chat', sent, 100],
    ];
    if (a) list.push(
      ['steady30', 'Steady', '30 workdays in a row with no unplanned absence', 'attendance', a.best, 30],
      ['steady90', 'Rock solid', '90 workdays in a row with no unplanned absence', 'attendance', a.best, 90],
      ['fullmonth', 'Full month', 'A whole month with no unplanned absence', 'calendar', a.months, 1],
      ['ahead', 'Planned ahead', 'Log time off at least 2 weeks before the day', 'holidays', ahead, 1]);
    return list;
  }
  route('GET', '/api/fun/badges', ({ user }) => {
    noAdmin(user);
    const list = badgeList(user), have = new Map(q('SELECT key, at FROM fun_badges WHERE user_id=?').all(user.id).map((r) => [r.key, r.at]));
    for (const b of list) if (!have.has(b[0]) && b[4] >= b[5]) { q('INSERT OR IGNORE INTO fun_badges(user_id,key,at) VALUES(?,?,?)').run(user.id, b[0], now()); have.set(b[0], now()); }
    const out = list.map(([key, title, how, icon, n, need]) => ({ key, title, how, icon, earned: have.has(key), at: have.get(key) || null, have: Math.min(n, need), need }));
    return { badges: out, earned: out.filter((b) => b.earned).length };
  });

  return { questionOf, wordOf, marks };
};
