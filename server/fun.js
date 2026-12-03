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

  // ---------- sudoku: one 9×9 grid a day, the same for everyone; each person's own cells are kept ----------
  db.exec('CREATE TABLE IF NOT EXISTS fun_sudoku(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, grid TEXT NOT NULL, solved INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY(user_id, day))');
  const SUDOKU = require('./sudoku.js');
  // today's row, if it's for this size of grid (one saved from the old 6×6 card, on the day of the change, is set aside)
  const sudokuRow = (user, d) => { const r = q('SELECT * FROM fun_sudoku WHERE user_id=? AND day=?').get(user.id, d); return r && r.grid.length === SUDOKU.CELLS ? r : null; };
  function sudokuOut(user) {
    const d = today(), S = SUDOKU.ofDay(d), r = sudokuRow(user, d);
    return { day: d, given: S.given, grid: r ? r.grid : S.given, solved: !!(r && r.solved) };
  }
  route('GET', '/api/fun/sudoku', ({ user }) => { noAdmin(user); return sudokuOut(user); });
  route('PUT', '/api/fun/sudoku', ({ user, body }) => {
    noAdmin(user);
    const d = today(), S = SUDOKU.ofDay(d), r = sudokuRow(user, d);
    if (r && r.solved) bad('Today’s sudoku is done. A new one comes tomorrow.');
    const g = SUDOKU.clean(S.given, body && body.grid); if (!g) bad('That grid doesn’t match today’s sudoku.');
    q('INSERT INTO fun_sudoku(user_id,day,grid,solved,at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET grid=excluded.grid, solved=excluded.solved, at=excluded.at').run(user.id, d, g, g === S.solution ? 1 : 0, now());
    return sudokuOut(user);
  });

  require('./pet.js')(x);   // the desk pet: one per person, only ever theirs
  require('./glitter.js')(x);   // glitter bombs: anonymous, a few a day, off for anyone who'd rather not
  const GAMES = require('./games.js')(x);   // the quick game cards: lights out, minesweeper, sliding tiles, make the number, typing sprint, memory match

  // ---------- badges (only ever the person's own) ----------
  // Tiers over things people do in CrewDesk. Once earned, a badge stays. Showing-up badges (agents) use the person's own
  // attendance from the last 6 months only. Nothing here is ever shown to anyone but the person.
  const count = (sql, ...a) => { try { return q(sql).get(...a).n || 0; } catch { return 0; } };
  const plusDays = (d, n) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10);
  const weekday = (d) => { const w = new Date(d + 'T12:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  const monthAfter = (m) => plusDays(m.slice(0, 7) + '-28', 4).slice(0, 7) + '-01';
  function attendance(user) {   // longest run of weekdays with no unplanned absence, whole clean months and clean Mon–Fri weeks
    if (user.role !== 'agent' || !user.person_id) return null;
    const end = plusDays(today(), -1), joined = new Date(user.created_at).toLocaleDateString('en-CA'), win = plusDays(today(), -182);
    const start = joined > win ? joined : win; if (start > end) return { run: 0, months: 0, weeks: 0 };
    const out = new Set(q("SELECT DISTINCT date FROM entries WHERE person_id=? AND deleted=0 AND cat='absent' AND date BETWEEN ? AND ?").all(user.person_id, start, end).map((r) => r.date));
    let run = 0, best = 0, months = 0, weeks = 0;
    for (let d = start; d <= end; d = plusDays(d, 1)) { if (!weekday(d)) continue; if (out.has(d)) run = 0; else best = Math.max(best, ++run); }
    for (let m = start.slice(0, 7) + '-01'; m <= end; m = monthAfter(m)) {
      const last = plusDays(monthAfter(m), -1); if (m >= start && last <= end && ![...out].some((d) => d >= m && d <= last)) months++;
    }
    for (let d = start; plusDays(d, 4) <= end; d = plusDays(d, 1)) {
      if (new Date(d + 'T12:00:00Z').getUTCDay() !== 1) continue;
      if (![0, 1, 2, 3, 4].some((i) => out.has(plusDays(d, i)))) weeks++;
    }
    return { run: best, months, weeks };
  }
  const bestRun = (days) => { let run = 0, best = 0, prev = null; for (const d of days) { run = prev && plusDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; } return best; };
  function triviaRun(uid) { let run = 0, best = 0, prev = null;
    for (const r of q('SELECT day, correct FROM fun_trivia WHERE user_id=? ORDER BY day').all(uid)) { run = r.correct ? (prev && plusDays(prev, 1) === r.day ? run + 1 : 1) : 0; best = Math.max(best, run); prev = r.correct ? r.day : null; }
    return best; }
  const FUN_CARDS = ['word', 'history', 'riddle', 'funfact', 'stretch', 'trivia', 'puzzle', 'sudoku', ...GAMES.names, 'breathe', 'pet', 'glitter', 'badges'];
  // how far along someone is on each thing badges count
  function stats(user) {
    const uid = user.id, solved = q('SELECT day, guesses FROM fun_puzzle WHERE user_id=? AND solved=1 ORDER BY day').all(uid).map((r) => ({ day: r.day, n: JSON.parse(r.guesses).length }));
    const prefs = readPrefs(user);
    return {
      tdays: count('SELECT COUNT(*) n FROM fun_trivia WHERE user_id=?', uid),
      tright: count('SELECT SUM(correct) n FROM fun_trivia WHERE user_id=?', uid),
      trun: triviaRun(uid),
      tmonth: count('SELECT MAX(c) n FROM (SELECT COUNT(*) c FROM fun_trivia WHERE user_id=? GROUP BY substr(day,1,7))', uid),
      psolved: solved.length, prun: bestRun(solved.map((s) => s.day)),
      pace: solved.filter((s) => s.n === 1).length, pquick: solved.filter((s) => s.n <= 2).length, p3: solved.filter((s) => s.n <= 3).length,
      notes: count('SELECT COUNT(*) n FROM notes WHERE user_id=?', uid),
      events: count('SELECT COUNT(*) n FROM cal_events WHERE user_id=?', uid),
      msgs: count("SELECT COUNT(*) n FROM msg_msgs WHERE user_id=? AND kind='text' AND deleted_at IS NULL", uid),
      reacts: count('SELECT COUNT(*) n FROM msg_reacts WHERE user_id=?', uid) + count('SELECT COUNT(*) n FROM team_note_reacts WHERE user_id=?', uid),
      cards: count('SELECT COUNT(*) n FROM card_signs WHERE user_id=?', uid),
      oo: user.role === 'agent' ? count('SELECT COUNT(*) n FROM oneone_entries e JOIN oneone_threads t ON t.id=e.thread_id WHERE t.agent_id=?', uid) : count('SELECT COUNT(*) n FROM oneone_entries WHERE created_by=?', uid),
      tnotes: count('SELECT COUNT(*) n FROM team_notes WHERE created_by=?', uid),
      mentions: count('SELECT COUNT(*) n FROM team_note_mentions WHERE user_id=?', uid),
      reads: count('SELECT COUNT(*) n FROM bl_reads WHERE user_id=?', uid),
      votes: count('SELECT COUNT(*) n FROM bl_votes WHERE user_id=?', uid),
      photo: count('SELECT COUNT(*) n FROM user_photos WHERE user_id=?', uid),
      files: count("SELECT COUNT(*) n FROM file_nodes WHERE created_by=? AND kind='file'", uid),
      tenure: Math.max(0, Math.floor((now() - (user.created_at || now())) / 864e5)),
      breaks: FUN_CARDS.filter((k) => hasCard(prefs, k)).length,
      ahead: user.person_id ? count("SELECT COUNT(*) n FROM entries WHERE person_id=? AND deleted=0 AND cat='planned' AND created_by=? AND date >= date(created_at/1000, 'unixepoch', '+14 days')", user.person_id, uid) : 0,
      ...(attendance(user) || {}),
    };
  }
  // [stat, group, icon, how (n => text), [[n, title], ...], agents only]
  const plural = (n, one, many) => n === 1 ? one : many.replace('#', n.toLocaleString('en-US'));
  const TIERS = [
    ['tdays', 'Trivia', 'question', (n) => plural(n, 'Answer a trivia question', 'Answer trivia on # days'), [[1, 'First answer'], [10, 'Curious mind'], [30, 'Regular'], [60, 'Devoted'], [100, 'Trivia buff'], [250, 'Fixture'], [365, 'Every day counts']]],
    ['tright', 'Trivia', 'trophy', (n) => 'Get # trivia questions right'.replace('#', n), [[10, 'Ten right'], [25, 'Sharp'], [50, 'Quiz whiz'], [100, 'Trivia legend'], [200, 'Walking encyclopedia'], [365, 'Oracle']]],
    ['trun', 'Trivia', 'sparkle', (n) => 'Get trivia right # days in a row'.replace('#', n), [[3, 'Hat trick'], [5, 'On a roll'], [10, 'Hot streak'], [15, 'Unstoppable'], [20, 'Brainiac'], [30, 'Mastermind']]],
    ['tmonth', 'Trivia', 'calendar', (n) => 'Answer trivia on # days in one month'.replace('#', n), [[10, 'Monthly regular'], [20, 'Monthly marathon']]],
    ['psolved', 'Daily puzzle', 'puzzle', (n) => plural(n, 'Solve a daily puzzle', 'Solve # daily puzzles'), [[1, 'Word finder'], [5, 'Wordsmith'], [10, 'Puzzler'], [25, 'Word nerd'], [50, 'Word master'], [100, 'Lexicon'], [200, 'Dictionary'], [365, 'Word legend']]],
    ['prun', 'Daily puzzle', 'repeat', (n) => 'Solve the puzzle # days in a row'.replace('#', n), [[3, 'Warming up'], [7, 'Daily habit'], [14, 'Two-week streak'], [30, 'Month of words'], [60, 'Word marathon']]],
    ['pace', 'Daily puzzle', 'eye', () => 'Solve a puzzle on your first guess', [[1, 'Lucky guess']]],
    ['pquick', 'Daily puzzle', 'eye', () => 'Solve a puzzle in 2 guesses or fewer', [[1, 'Sharp eye']]],
    ['p3', 'Daily puzzle', 'eye', (n) => 'Solve # puzzles in 3 guesses or fewer'.replace('#', n), [[10, 'Quick study'], [50, 'Speed reader']]],
    ['notes', 'Notes and planning', 'notes', (n) => plural(n, 'Keep a personal note', 'Keep # personal notes'), [[1, 'First note'], [10, 'Note keeper'], [25, 'Notebook'], [50, 'Archivist'], [100, 'Librarian'], [250, 'Memory palace']]],
    ['events', 'Notes and planning', 'calendar', (n) => plural(n, 'Add an event to your calendar', 'Add # events to your calendar'), [[1, 'Penciled in'], [10, 'Planner'], [25, 'Organized'], [50, 'Schedule pro'], [100, 'Master planner']]],
    ['files', 'Notes and planning', 'files', (n) => plural(n, 'Upload a file', 'Upload # files'), [[1, 'First upload'], [10, 'Filer'], [50, 'File cabinet'], [100, 'Archive keeper']]],
    ['msgs', 'Team', 'chat', (n) => plural(n, 'Send a message', 'Send # messages'), [[1, 'Hello there'], [50, 'Chatty'], [100, 'Talker'], [500, 'Conversationalist'], [1000, 'Storyteller'], [2500, 'Wordy'], [5000, 'Legend of the chat']]],
    ['reacts', 'Team', 'smile', (n) => plural(n, 'React to a message or team note', 'React to # messages or team notes'), [[1, 'First reaction'], [25, 'Cheerleader'], [100, 'Hype crew'], [250, 'Biggest fan'], [500, 'Applause machine']]],
    ['cards', 'Team', 'gift', (n) => plural(n, 'Sign a card', 'Sign # cards'), [[1, 'Kind words'], [5, 'Card signer'], [10, 'Well-wisher'], [20, 'Warm wishes'], [50, 'Heart of the team']]],
    ['oo', 'Team', 'oneones', null, [[1, 'Good talk'], [5, 'Checking in'], [10, 'Regular check-ins'], [25, 'Good listener'], [50, 'Coach']]],
    ['tnotes', 'Team', 'teamnotes', (n) => plural(n, 'Write a day’s team notes', 'Write # days of team notes'), [[1, 'Scribe'], [10, 'Note taker'], [50, 'Chronicler'], [100, 'Historian']]],
    ['mentions', 'Team', 'megaphone', (n) => plural(n, 'Get mentioned in team notes', 'Get mentioned in team notes # times'), [[1, 'Shout-out'], [5, 'Name in lights'], [10, 'Team favorite'], [25, 'Star of the notes']]],
    ['reads', 'Team', 'inbox', (n) => plural(n, 'Read an announcement', 'Read # announcements'), [[1, 'Heard it here'], [10, 'In the loop'], [25, 'Well informed'], [50, 'News hound'], [100, 'Bulletin board']]],
    ['votes', 'Team', 'checkc', (n) => plural(n, 'Answer a poll', 'Answer # polls'), [[1, 'Voice heard'], [5, 'Voter'], [10, 'Opinionated'], [20, 'Poll regular']]],
    ['photo', 'Milestones', 'image', () => 'Add a profile picture', [[1, 'Say cheese']]],
    ['breaks', 'Milestones', 'stretch', (n) => plural(n, 'Put a break card on Home', 'Put # break cards on Home'), [[1, 'Taking a break'], [3, 'Break time'], [8, 'All the fun']]],
    ['tenure', 'Milestones', 'cake', (n) => 'Be part of CrewDesk for ' + (n >= 365 ? plural(Math.round(n / 365), 'a year', '# years') : n >= 182 ? 'six months' : n >= 30 ? plural(Math.round(n / 30), 'a month', '# months') : 'a week'),
      [[7, 'First week'], [30, 'One month in'], [90, 'Three months in'], [182, 'Half a year'], [365, 'One year in'], [730, 'Two years in'], [1095, 'Three years in'], [1825, 'Five years in']]],
    ['run', 'Showing up', 'attendance', (n) => '# workdays in a row with no unplanned absence'.replace('#', n), [[5, 'Good week'], [10, 'Two good weeks'], [20, 'Steady'], [30, 'Reliable'], [60, 'Rock solid'], [90, 'Dependable'], [120, 'Iron will']], true],
    ['months', 'Showing up', 'calendar', (n) => plural(n, 'A whole month with no unplanned absence', '# whole months with no unplanned absence'), [[1, 'Full month'], [2, 'Two full months'], [3, 'Season strong'], [4, 'Four full months'], [5, 'Five full months']], true],
    ['weeks', 'Showing up', 'checkc', (n) => '# Monday-to-Friday weeks with no unplanned absence'.replace('#', n), [[4, 'Solid month'], [8, 'Two solid months'], [12, 'Quarter strong'], [20, 'Twenty good weeks']], true],
    ['ahead', 'Showing up', 'holidays', (n) => plural(n, 'Log time off at least 2 weeks before the day', 'Log time off at least 2 weeks ahead # times'), [[1, 'Planned ahead'], [3, 'Organizer'], [5, 'Planner pro'], [10, 'Always ahead']], true],
  ];
  // badges earned under the first version's names (Nov 12) carry over
  const OLD = { trivia1: 'tdays-1', trivia10: 'tright-10', trivia50: 'tright-50', triviarun: 'trun-5', puzzle1: 'psolved-1', puzzle10: 'psolved-10', puzzlequick: 'pquick-1', notes10: 'notes-10', oneone1: 'oo-1', cards5: 'cards-5', msgs100: 'msgs-100', steady30: 'run-30', steady90: 'run-90', fullmonth: 'months-1', ahead: 'ahead-1' };
  for (const [a, b] of Object.entries(OLD)) q('UPDATE OR IGNORE fun_badges SET key=? WHERE key=?').run(b, a);
  function badgeList(user) {
    const st = stats(user), agent = user.role === 'agent' && !!user.person_id, out = [];
    for (const [stat, group, icon, how, tiers, agentsOnly] of TIERS) {
      if (agentsOnly && !agent) continue;
      const text = stat === 'oo' ? (n) => user.role === 'agent' ? plural(n, 'Have your first 1x1 note', 'Have # 1x1 notes') : plural(n, 'Write your first 1x1 note', 'Write # 1x1 notes') : how;
      for (const [need, title] of tiers) out.push({ key: stat + '-' + need, title, how: text(need), icon, group, n: st[stat] || 0, need });
    }
    return out;
  }
  route('GET', '/api/fun/badges', ({ user }) => {
    noAdmin(user);
    const list = badgeList(user), have = new Map(q('SELECT key, at FROM fun_badges WHERE user_id=?').all(user.id).map((r) => [r.key, r.at]));
    const fresh = [];   // earned just now, for the pop-up
    for (const b of list) if (!have.has(b.key) && b.n >= b.need) { q('INSERT OR IGNORE INTO fun_badges(user_id,key,at) VALUES(?,?,?)').run(user.id, b.key, now()); have.set(b.key, now()); fresh.push({ key: b.key, title: b.title, how: b.how, icon: b.icon }); }
    const out = list.map(({ n, ...b }) => ({ ...b, earned: have.has(b.key), at: have.get(b.key) || null, have: Math.min(n, b.need) }));
    return { badges: out, earned: out.filter((b) => b.earned).length, fresh };
  });

  // a badge's name from its key ('tdays-10' → 'Curious mind'), for the year recap (server/recap.js)
  const badgeTitle = (key) => { const [stat, need] = String(key).split('-'), t = TIERS.find((x) => x[0] === stat), tier = t && t[4].find((x) => x[0] === +need); return tier ? tier[1] : ''; };
  return { questionOf, wordOf, marks, badgeTitle };
};
