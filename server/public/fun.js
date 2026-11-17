// Home break cards (lazy-loaded with fun-data.js when one of them is on someone's Home): Word of the day, This day in
// history, Riddle of the day, Fun fact, Stretch break, Daily trivia, Daily puzzle, Badges, and This month (agents).
// Trivia, the puzzle and badges talk to the server (server/fun.js); the rest is built in. Badges are only ever your own.
(function () {
'use strict';
const D = window.CDFUNDATA;
const KEYS = ['word', 'history', 'riddle', 'funfact', 'stretch', 'trivia', 'puzzle', 'sudoku', 'lights', 'mines', 'tiles', 'number', 'typing', 'memory', 'badges', 'month'];
const LABEL = { word: 'Word of the day', history: 'This day in history', riddle: 'Riddle of the day', funfact: 'Fun fact', stretch: 'Stretch break', trivia: 'Daily trivia', puzzle: 'Daily puzzle', sudoku: 'Mini sudoku', lights: 'Lights out', mines: 'Mini minesweeper', tiles: 'Sliding tiles', number: 'Make the number', typing: 'Typing sprint', memory: 'Memory match', badges: 'Badges', month: 'This month' };
const F = { stretchAdd: 0, riddleOpen: '', data: {} };
const todayStr = () => iso(nowZ());
const dayNum = (s) => Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5);
// a fixed shuffle so the lists don't run in the order they were written
const order = (n, seed) => { const a = Array.from({ length: n }, (_, i) => i); let s = seed >>> 0; for (let i = n - 1; i > 0; i--) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const OW = order(D.WORDS.length, 11), OR = order(D.RIDDLES.length, 22), OF = order(D.FACTS.length, 33), OS = order(D.STRETCHES.length, 44);
const pick = (list, ord, n) => list[ord[((n % ord.length) + ord.length) % ord.length]];
const shortDate = (s) => { const d = new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)); return WD[d.getDay()].slice(0, 3) + ', ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate(); };
const yearTxt = (y) => (y < 0 ? -y + ' BC' : y < 1000 ? 'AD ' + y : String(y));

// ---------- the built-in ones ----------
function wordCard() {
  const [w, pos, mean, ex] = pick(D.WORDS, OW, dayNum(todayStr()));
  return card('Word of the day', '', '<div class="fnword"><b>' + esc(w) + '</b><span class="muted">' + esc(pos) + '</span></div><p class="fnmean">' + esc(mean) + '</p><p class="fnex">“' + esc(ex) + '”</p>', 'dfun');
}
function historyCard() {
  const t = nowZ(), k = String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'), h = D.HISTORY[k] || D.HISTORY['01-01'];
  return card('This day in history', '', '<div class="fnhist"><span class="fnyear">' + esc(yearTxt(h[0])) + '</span><p>' + esc(h[1]) + '</p></div><p class="muted fnsmall">' + MONTHS[t.getMonth()] + ' ' + t.getDate() + ', ' + (t.getFullYear() - h[0]) + ' years ago</p>', 'dfun');
}
function riddleCard() {
  const d = todayStr(), [qq, a] = pick(D.RIDDLES, OR, dayNum(d)), open = F.riddleOpen === d;
  return card('Riddle of the day', '', '<p class="fnq">' + esc(qq) + '</p>' + (open ? '<p class="fnans">' + ic('checkc') + ' ' + esc(a) + '</p>' : '<button class="btn sm" data-act="funRiddle">Show the answer</button>'), 'dfun');
}
function factCard() {
  const f = pick(D.FACTS, OF, dayNum(todayStr()));
  return card('Fun fact', '', '<div class="fnfact"><span class="fnart">' + ic('sparkle') + '</span><p>' + esc(f) + '</p></div>', 'dfun');
}
function stretchCard() {
  const t = nowZ(), [title, how] = pick(D.STRETCHES, OS, dayNum(todayStr()) * 24 + t.getHours() + F.stretchAdd);
  return card('Stretch break', '<button class="linkbtn" data-act="funStretch">Another one</button>', '<p class="fnst"><b>' + esc(title) + '</b></p><p>' + esc(how) + '</p>', 'dfun');
}

// ---------- trivia: one question a day, the department's score this month ----------
function triviaCard(T) {
  if (!T) return card('Daily trivia', '', '<p class="sub">Trivia couldn’t load. Try again in a bit.</p>', 'dfun');
  const m = T.mine, choices = '<div class="fnopts">' + T.choices.map((c, i) => {
    const cls = !m ? '' : i === m.answer ? ' right' : i === m.choice ? ' wrong' : ' dim';
    return m ? '<span class="fnopt' + cls + '">' + (i === m.answer ? ic('checkc') : i === m.choice ? ic('close') : '<i></i>') + esc(c) + '</span>' : '<button class="fnopt" data-act="funAnswer" data-i="' + i + '"><i></i>' + esc(c) + '</button>'; }).join('') + '</div>';
  const verdict = m ? '<p class="fnverdict ' + (m.correct ? 'ok' : 'no') + '">' + (m.correct ? 'You got it!' : 'Not this time.') + ' A new question comes tomorrow.</p>' : '';
  const b = T.board, month = MONTHS[nowZ().getMonth()];
  const board = b && b.rows.length ? '<h3 class="blh3">' + esc(b.name || 'Your department') + ' in ' + month + '</h3><div class="fnboard">' + b.rows.slice(0, 8).map((r, i) => '<div class="fnrow' + (r.me ? ' me' : '') + '"><span class="fnrank">' + (i + 1) + '</span><span class="fnname">' + esc(r.me ? 'You' : r.name) + '</span><span class="muted">' + r.right + ' right</span></div>').join('') + '</div>' +
    (b.rows.length > 8 ? '<p class="muted fnsmall">and ' + (b.rows.length - 8) + ' more</p>' : '') + '<p class="muted fnsmall">Only people with the Daily trivia card on their Home are counted.</p>' : '';
  return card('Daily trivia', '', '<p class="fnq">' + esc(T.question) + '</p>' + choices + verdict + board, 'dfun');
}

// ---------- the daily word puzzle ----------
function puzzleCard(P) {
  if (!P) return card('Daily puzzle', '', '<p class="sub">The puzzle couldn’t load. Try again in a bit.</p>', 'dfun');
  const rows = []; for (let r = 0; r < P.max; r++) { const g = P.guesses[r];
    rows.push('<div class="fnprow">' + [0, 1, 2, 3, 4].map((i) => '<span class="fnpc' + (g ? ' m' + g.marks[i] : '') + '">' + (g ? esc(g.word[i].toUpperCase()) : '') + '</span>').join('') + '</div>'); }
  const end = P.done ? '<p class="fnverdict ' + (P.solved ? 'ok' : 'no') + '">' + (P.solved ? 'Solved in ' + P.guesses.length + (P.guesses.length === 1 ? ' guess' : ' guesses') + '!' : 'The word was <b>' + esc(String(P.answer).toUpperCase()) + '</b>.') + ' A new one comes tomorrow.</p>'
    : '<form data-form="funGuess" class="fnguess"><input name="word" maxlength="5" autocomplete="off" spellcheck="false" placeholder="5 letters" aria-label="Your guess"><button class="btn sm primary">Guess</button><p class="err fnsmall" role="alert"></p></form>';
  return card('Daily puzzle', '', '<p class="muted fnsmall">Guess the five-letter word in ' + P.max + ' tries. <span class="fnkey"><i class="m2"></i>right spot <i class="m1"></i>wrong spot <i class="m0"></i>not in it</span></p><div class="fnpwrap"><div><div class="fnpgrid">' + rows.join('') + '</div>' + end + '</div>' + letterBoard(P) + '</div>', 'dfun');
}
// the letters, like the game it's modeled on: each shows the best it's done in a guess so far (right spot, wrong spot,
// not in the word). While the puzzle is open, clicking a letter types it into the guess.
function letterBoard(P) {
  const best = {};
  for (const g of P.guesses) for (let i = 0; i < 5; i++) { const ch = g.word[i], m = +g.marks[i]; if (!(ch in best) || m > best[ch]) best[ch] = m; }
  const key = (ch) => (P.done ? '<span' : '<button type="button" data-act="funKey" data-k="' + ch + '"') + ' class="fnlk' + (ch in best ? ' m' + best[ch] : '') + '">' + ch.toUpperCase() + (P.done ? '</span>' : '</button>');
  const rows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].map((r, i) => '<div class="fnlrow">' + [...r].map(key).join('') +
    (i === 2 && !P.done ? '<button type="button" class="fnlk wide" data-act="funKey" data-k="back" title="Delete a letter">' + ic('erase') + '</button>' : '') + '</div>');
  return '<div class="fnletters" aria-label="Letters used">' + rows.join('') + '</div>';
}

// ---------- badges: yours only ----------
function badgesCard(B) {
  if (!B) return card('Badges', '', '<p class="sub">Badges couldn’t load. Try again in a bit.</p>', 'dfun');
  const got = B.badges.filter((b) => b.earned).sort((a, b) => b.at - a.at);
  const chip = (b) => '<span class="fnbadge' + (b.earned ? ' on' : '') + '" title="' + esc(b.how) + '"><span class="fnbic">' + ic(b.icon) + '</span><span><b>' + esc(b.title) + '</b><small>' + (b.earned ? esc(b.how) : b.have.toLocaleString('en-US') + ' of ' + b.need.toLocaleString('en-US') + ' · ' + esc(b.how)) + '</small></span></span>';
  const mini = (b) => '<span class="fnmini" title="' + esc(b.title + ': ' + b.how) + '">' + ic(b.icon) + '<span>' + esc(b.title) + '</span></span>';
  let body;
  if (F.badgesAll) {   // every badge, grouped, earned ones first in each group
    const groups = [...new Set(B.badges.map((b) => b.group))];
    body = groups.map((g) => { const list = B.badges.filter((b) => b.group === g), n = list.filter((b) => b.earned).length;
      return '<h3 class="blh3">' + esc(g) + ' <span class="muted">' + n + ' of ' + list.length + '</span></h3><div class="fnbadges">' + list.map(chip).join('') + '</div>'; }).join('');
  } else {   // just what you've earned; the rest is under See all
    body = got.length ? '<div class="fnminis">' + got.map(mini).join('') + '</div>' : '<p class="sub">No badges yet. Answer today’s trivia or try the puzzle to earn your first, or click <b>See all</b> for ideas.</p>';
  }
  return card('Badges', '<span class="fnbhead"><span class="muted">' + got.length + (F.badgesAll ? ' of ' + B.badges.length : '') + ' earned</span><button class="linkbtn" data-act="funBadgesAll">' + (F.badgesAll ? 'Show less' : 'See all') + '</button></span>',
    body + '<p class="muted fnsmall">' + ic('lock') + ' Only you see your badges.</p>', 'dfun');
}

// ---------- mini sudoku: 6×6, boxes two rows by three columns; the same grid for everyone each day ----------
// Click a cell, then a number (or type 1 to 6; Backspace clears; the arrow keys move). A number that already sits in the
// same row, column or box turns red. Each change is saved, so it's still there on another device.
const SD = { sel: -1 };
const sdClash = (g, i) => { const v = g[i]; if (v === '0') return false; const r = Math.floor(i / 6), c = i % 6, br = r - (r % 2), bc = c - (c % 3);
  for (let k = 0; k < 36; k++) { if (k === i || g[k] !== v) continue; const y = Math.floor(k / 6), x = k % 6; if (y === r || x === c || (y - (y % 2) === br && x - (x % 3) === bc)) return true; } return false; };
function sudokuCard(P) {
  if (!P) return card('Mini sudoku', '', '<p class="sub">The sudoku couldn’t load. Try again in a bit.</p>', 'dfun');
  const g = P.grid, left = [...g].filter((ch) => ch === '0').length, bad = [...g].some((_, i) => sdClash(g, i));
  const cells = [...g].map((ch, i) => { const given = P.given[i] !== '0', cls = 'fnsdc' + (given ? ' gv' : '') + (i === SD.sel && !P.solved ? ' on' : '') + (!given && sdClash(g, i) ? ' bad' : '') + (i % 3 === 2 && i % 6 !== 5 ? ' br' : '') + (Math.floor(i / 6) % 2 === 1 && i < 30 ? ' bb' : '');
    return given || P.solved ? '<span class="' + cls + '">' + (ch === '0' ? '' : ch) + '</span>' : '<button type="button" class="' + cls + '" data-act="funSdCell" data-i="' + i + '" aria-label="Row ' + (Math.floor(i / 6) + 1) + ', column ' + (i % 6 + 1) + (ch === '0' ? ', empty' : ', ' + ch) + '">' + (ch === '0' ? '' : ch) + '</button>'; }).join('');
  const pad = P.solved ? '' : '<div class="fnsdpad">' + [1, 2, 3, 4, 5, 6].map((n) => '<button type="button" class="btn sm" data-act="funSdNum" data-n="' + n + '"' + (SD.sel < 0 ? ' disabled' : '') + '>' + n + '</button>').join('') + '<button type="button" class="btn sm" data-act="funSdNum" data-n="0"' + (SD.sel < 0 ? ' disabled' : '') + ' aria-label="Clear the cell">' + ic('close') + '</button></div>';
  const say = P.solved ? '<p class="fnverdict ok">Solved! A new one comes tomorrow.</p>' : '<p class="muted fnsmall">' + (left ? (SD.sel < 0 ? 'Click a cell, then a number. ' : '') + left + (left === 1 ? ' cell' : ' cells') + ' to go.' : bad ? 'Full, but something repeats. Fix the red ones.' : 'Full, but not quite right yet.') + '</p>';
  return card('Mini sudoku', '', '<p class="muted fnsmall">Every row, column and box has 1 to 6, once each.</p><div class="fnsdwrap"><div class="fnsd">' + cells + '</div><div class="fnsdside">' + pad + say + '</div></div>', 'dfun');
}
async function sdSet(n) {
  const P = F.data.sudoku; if (!P || P.solved || SD.sel < 0 || P.given[SD.sel] !== '0') return;
  const g = P.grid.slice(0, SD.sel) + n + P.grid.slice(SD.sel + 1); if (g === P.grid) return;
  P.grid = g; redraw('sudoku');
  try { const r = await api('PUT', '/api/fun/sudoku', { grid: g }); if (F.data.sudoku && F.data.sudoku.grid === g) { F.data.sudoku = r; if (r.solved) { SD.sel = -1; redraw('sudoku'); } } } catch (e) { toast(e.message); }
}
ACT.funSdCell = (b) => { SD.sel = SD.sel === +b.dataset.i ? -1 : +b.dataset.i; redraw('sudoku'); };
ACT.funSdNum = (b) => sdSet(String(b.dataset.n));
document.addEventListener('keydown', (e) => {
  const P = F.data.sudoku; if (SD.sel < 0 || !P || P.solved || !document.querySelector('.dtile[data-tile="sudoku"]') || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || (e.target && e.target.isContentEditable) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[1-6]$/.test(e.key)) { e.preventDefault(); sdSet(e.key); }
  else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') { e.preventDefault(); sdSet('0'); }
  else if (e.key === 'Escape') { SD.sel = -1; redraw('sudoku'); }
  else if (/^Arrow/.test(e.key)) { e.preventDefault(); const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 }[e.key]; let i = SD.sel;
    for (let k = 0; k < 36; k++) { i += d; if (i < 0 || i > 35 || (Math.abs(d) === 1 && Math.floor(i / 6) !== Math.floor((i - d) / 6))) break; if (P.given[i] === '0') { SD.sel = i; redraw('sudoku'); break; } } }
});

// ---------- quick games: lights out, mini minesweeper, sliding tiles, make the number (one a day, the same for everyone), ----------
// ---------- typing sprint and memory match (play again any time). Scores are only ever your own. ----------
const GK = ['lights', 'mines', 'tiles', 'number', 'typing', 'memory'];
const gpost = async (k, body) => { try { F.data[k] = await api('POST', '/api/fun/' + k, body); } catch (e) { toast(e.message); } redraw(k); };
const gstat = (s, unit, played) => { const p = []; if (s && s.best != null) p.push('Best: <b>' + s.best + ' ' + unit + '</b>'); if (s && s.streak > 1) p.push(s.streak + '-day streak'); if (s && s.wins) p.push(s.wins + (s.wins === 1 ? ' day' : ' days') + (played ? ' played' : ' done'));
  return '<p class="muted fnsmall fngstat">' + ic('lock') + ' ' + (p.length ? p.join(' · ') + '. ' : '') + 'Only you see your scores.</p>'; };
const gfail = (name) => card(name, '', '<p class="sub">This one couldn’t load. Try again in a bit.</p>', 'dfun');
const gover = (k) => '<button type="button" class="btn sm" data-act="funReset" data-k="' + k + '">Start over</button>';
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : (w === 'press' ? 'es' : 's'));

function lightsCard(P) {
  if (!P) return gfail('Lights out');
  const cells = [...P.cells].map((ch, i) => (P.done ? '<span class="fnglc"></span>' : '<button type="button" class="fnglc' + (ch === '1' ? ' on' : '') + '" data-act="funLight" data-i="' + i + '" aria-label="Light ' + (i + 1) + (ch === '1' ? ', on' : ', off') + '"></button>')).join('');
  const side = P.done ? '<p class="fnverdict ok">All off in ' + plural(P.moves, 'press') + '! A new board comes tomorrow.</p>' : '<p class="muted fnsmall">' + plural(P.moves, 'press') + ' so far. It can be done in ' + P.par + ' or fewer.</p>' + (P.moves ? gover('lights') : '');
  return card('Lights out', '', '<p class="muted fnsmall">Clicking a light flips it and the ones beside it. Turn them all off.</p><div class="fngwrap"><div class="fngl">' + cells + '</div><div class="fngside">' + side + '</div></div>' + gstat(P.stats, 'presses'), 'dfun');
}
const MS = { flag: false };
function minesCard(P) {
  if (!P) return gfail('Mini minesweeper');
  const over = P.done || P.lost;
  const cells = P.cells.map((v, i) => { const open = typeof v === 'number';
    const inner = open ? (v || '') : v === 'f' ? ic('pin') : v === 'm' || v === 'x' ? ic('alert') : '';
    const cls = 'fngmc' + (open ? ' op n' + v : '') + (v === 'f' ? ' fl' : '') + (v === 'm' ? ' mn' : '') + (v === 'x' ? ' hit' : '');
    return open || over ? '<span class="' + cls + '">' + inner + '</span>' : '<button type="button" class="' + cls + '" data-act="funMine" data-i="' + i + '" aria-label="Square ' + (i + 1) + (v === 'f' ? ', flagged' : '') + '">' + inner + '</button>'; }).join('');
  const side = P.done ? '<p class="fnverdict ok">Cleared! A new board comes tomorrow.</p>' : P.lost ? '<p class="fnverdict no">That was a mine. A new board comes tomorrow.</p>'
    : '<p class="muted fnsmall">' + P.mines + ' mines, ' + P.flags + ' flagged.</p><button type="button" class="btn sm' + (MS.flag ? ' primary' : '') + '" data-act="funFlagMode">' + ic('pin') + ' ' + (MS.flag ? 'Flagging: click a square' : 'Flag a mine') + '</button><p class="muted fnsmall">Right-click flags too.</p>';
  return card('Mini minesweeper', '', '<p class="muted fnsmall">Open every square that isn’t a mine. A number counts the mines touching it.</p><div class="fngwrap"><div class="fngm">' + cells + '</div><div class="fngside">' + side + '</div></div>' + gstat(P.stats, ''), 'dfun');
}
function tilesCard(P) {
  if (!P) return gfail('Sliding tiles');
  const blank = P.cells.indexOf('0'), near = (i) => Math.abs(Math.floor(blank / 3) - Math.floor(i / 3)) + Math.abs((blank % 3) - (i % 3)) === 1;
  const cells = [...P.cells].map((ch, i) => (ch === '0' ? '<span class="fngtc gap"></span>' : P.done || !near(i) ? '<span class="fngtc' + (P.done ? ' ok' : '') + '">' + ch + '</span>' : '<button type="button" class="fngtc mv" data-act="funTile" data-i="' + i + '" aria-label="Move ' + ch + '">' + ch + '</button>')).join('');
  const side = P.done ? '<p class="fnverdict ok">In order in ' + plural(P.moves, 'move') + '! A new one comes tomorrow.</p>' : '<p class="muted fnsmall">' + plural(P.moves, 'move') + ' so far.</p>' + (P.moves ? gover('tiles') : '');
  return card('Sliding tiles', '', '<p class="muted fnsmall">Click a tile next to the gap to slide it. Put 1 to 8 in order, gap last.</p><div class="fngwrap"><div class="fngt">' + cells + '</div><div class="fngside">' + side + '</div></div>' + gstat(P.stats, 'moves'), 'dfun');
}
const NB = { a: -1, op: '' };
function numberCard(P) {
  if (!P) return gfail('Make the number');
  if (NB.a >= P.nums.length) NB.a = -1;
  const nums = P.nums.map((n, i) => '<button type="button" class="fngnn' + (i === NB.a ? ' on' : '') + (n === P.target ? ' hit' : '') + '" data-act="funNum" data-i="' + i + '"' + (P.done ? ' disabled' : '') + '>' + n + '</button>').join('');
  const ops = [['+', '+'], ['-', '−'], ['*', '×'], ['/', '÷']].map(([o, s]) => '<button type="button" class="btn sm' + (NB.op === o ? ' primary' : '') + '" data-act="funOp" data-o="' + o + '"' + (P.done || NB.a < 0 ? ' disabled' : '') + ' aria-label="' + ({ '+': 'Plus', '-': 'Minus', '*': 'Times', '/': 'Divided by' })[o] + '">' + s + '</button>').join('');
  const steps = P.steps.length ? '<ol class="fngsteps">' + P.steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' : '';
  const hint = P.done ? '<p class="fnverdict ok">You made ' + P.target + ' in ' + plural(P.steps.length, 'step') + '! A new one comes tomorrow.</p>' : '<p class="muted fnsmall">' + (NB.a < 0 ? 'Pick a number.' : !NB.op ? 'Now pick a sign.' : 'Now pick the second number.') + '</p>';
  return card('Make the number', '', '<div class="fngnhead"><span class="muted">Make</span><b class="fngtarget">' + P.target + '</b></div><div class="fngnums">' + nums + '</div>' + (P.done ? '' : '<div class="fngops">' + ops + (P.steps.length ? gover('number') : '') + '</div>') + hint + steps + gstat(P.stats, 'steps'), 'dfun');
}
// typing sprint: the clock starts on the first key; a word counts when you press Space
const TY = { i: 0, good: 0, bad: 0, chars: 0, start: 0, timer: null, last: null };
const tyLeft = (P) => (TY.start ? Math.max(0, P.seconds - Math.floor((Date.now() - TY.start) / 1000)) : P.seconds);
const tyWords = (P, typed) => P.words.slice(TY.i, TY.i + 12).map((w, k) => '<span class="' + (k ? '' : 'cur' + (typed && !w.startsWith(typed) ? ' bad' : '')) + '">' + esc(w) + '</span>').join(' ');
function typingCard(P) {
  if (!P) return gfail('Typing sprint');
  const res = TY.last ? '<p class="fnverdict ok">' + TY.last.wpm + ' words a minute, ' + TY.last.acc + '% right.' + (P.today && P.today.best === TY.last.wpm && P.today.plays > 1 ? ' Your best today!' : '') + '</p>' : '';
  const today = P.today ? '<p class="muted fnsmall">Today’s best: <b>' + P.today.best + '</b> words a minute at ' + P.today.acc + '%, from ' + plural(P.today.plays, 'sprint') + '.</p>' : '';
  return card('Typing sprint', '<span class="fngclock"><b id="fntyLeft">' + tyLeft(P) + '</b>s</span>', '<p class="muted fnsmall">Type the words, with a space after each. The ' + P.seconds + ' seconds start when you do.</p><div class="fngtywords" id="fntyWords">' + tyWords(P, '') + '</div>' +
    '<input class="fngtyin" name="fnty" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (TY.last ? 'Type to go again' : 'Start typing') + '" aria-label="Type here">' + res + today + gstat(P.stats, 'words a minute', true), 'dfun');
}
async function tyEnd() {
  clearInterval(TY.timer); const typed = TY.good + TY.bad, wpm = Math.min(220, Math.round(TY.chars / 5 * 2)), acc = typed ? Math.round(TY.good / typed * 100) : 0;
  Object.assign(TY, { i: 0, good: 0, bad: 0, chars: 0, start: 0, timer: null, last: typed ? { wpm, acc } : null });
  if (typed) { try { F.data.typing = await api('POST', '/api/fun/typing', { wpm, acc }); } catch (e) { toast(e.message); } }
  redraw('typing');
}
document.addEventListener('input', (e) => {
  const inp = e.target; if (!inp || inp.name !== 'fnty') return; const P = F.data.typing; if (!P) return;
  if (!TY.start) { TY.start = Date.now(); TY.last = null; clearInterval(TY.timer);
    TY.timer = setInterval(() => { const el = document.getElementById('fntyLeft'), left = tyLeft(P); if (el) el.textContent = left; if (left <= 0 || !el) tyEnd(); }, 200); }
  let v = inp.value;
  if (/\s$/.test(v)) { const w = v.trim(); if (w) { if (w === P.words[TY.i]) { TY.good++; TY.chars += w.length + 1; } else TY.bad++; TY.i++; } inp.value = v = ''; if (TY.i >= P.words.length) return tyEnd(); }
  const box = document.getElementById('fntyWords'); if (box) box.innerHTML = tyWords(P, v);
});
// memory match: eight pairs, dealt fresh each game
const MM_ICONS = ['gift', 'cake', 'heart', 'music', 'bell', 'key', 'globe', 'sparkle'];
const MM = { deck: null, up: [], got: new Set(), moves: 0, busy: false, won: 0 };
const mmDeal = () => { const d = MM_ICONS.concat(MM_ICONS); for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } Object.assign(MM, { deck: d, up: [], got: new Set(), moves: 0, busy: false, won: 0 }); };
function memoryCard(P) {
  if (!P) return gfail('Memory match');
  if (!MM.deck) mmDeal();
  const cells = MM.deck.map((k, i) => { const got = MM.got.has(i), up = got || MM.up.includes(i);
    return up ? '<span class="fngmm up' + (got ? ' got' : '') + '">' + ic(k) + '</span>' : '<button type="button" class="fngmm" data-act="funFlip" data-i="' + i + '" aria-label="Card ' + (i + 1) + '"></button>'; }).join('');
  const side = (MM.won ? '<p class="fnverdict ok">All eight pairs in ' + plural(MM.won, 'turn') + '!</p><button type="button" class="btn sm primary" data-act="funDeal">Play again</button>' : '<p class="muted fnsmall">' + plural(MM.moves, 'turn') + ' · ' + (MM.got.size / 2) + ' of 8 pairs.</p>' + (MM.moves ? '<button type="button" class="btn sm" data-act="funDeal">Deal again</button>' : '')) +
    (P.today ? '<p class="muted fnsmall">Today’s best: <b>' + P.today.best + '</b> turns, from ' + plural(P.today.plays, 'game') + '.</p>' : '');
  return card('Memory match', '', '<p class="muted fnsmall">Turn over two cards at a time and find the pairs.</p><div class="fngwrap"><div class="fngmg">' + cells + '</div><div class="fngside">' + side + '</div></div>' + gstat(P.stats, 'turns', true), 'dfun');
}
ACT.funReset = (b) => { if (b.dataset.k === 'number') { NB.a = -1; NB.op = ''; } gpost(b.dataset.k, { reset: true }); };
ACT.funLight = (b) => gpost('lights', { press: +b.dataset.i });
ACT.funTile = (b) => gpost('tiles', { move: +b.dataset.i });
ACT.funFlagMode = () => { MS.flag = !MS.flag; redraw('mines'); };
ACT.funMine = (b) => gpost('mines', MS.flag ? { flag: +b.dataset.i } : { open: +b.dataset.i });
document.addEventListener('contextmenu', (e) => { const b = e.target.closest && e.target.closest('button.fngmc'); if (!b) return; e.preventDefault(); gpost('mines', { flag: +b.dataset.i }); });
ACT.funNum = (b) => { const i = +b.dataset.i;
  if (NB.a < 0 || !NB.op) { NB.a = NB.a === i ? -1 : i; if (NB.a < 0) NB.op = ''; return redraw('number'); }
  if (i === NB.a) { NB.a = -1; NB.op = ''; return redraw('number'); }
  const body = { a: NB.a, op: NB.op, b: i }; NB.a = -1; NB.op = ''; gpost('number', body); };
ACT.funOp = (b) => { if (NB.a < 0) return; NB.op = NB.op === b.dataset.o ? '' : b.dataset.o; redraw('number'); };
ACT.funDeal = () => { mmDeal(); redraw('memory'); };
ACT.funFlip = async (b) => {
  const i = +b.dataset.i; if (MM.busy || MM.up.includes(i) || MM.got.has(i)) return;
  MM.up.push(i); if (MM.up.length < 2) return redraw('memory');
  MM.moves++; const [x, y] = MM.up;
  if (MM.deck[x] === MM.deck[y]) { MM.got.add(x); MM.got.add(y); MM.up = [];
    if (MM.got.size === MM.deck.length) { MM.won = MM.moves; try { F.data.memory = await api('POST', '/api/fun/memory', { moves: MM.moves }); } catch (e) { toast(e.message); } }
    return redraw('memory'); }
  MM.busy = true; redraw('memory'); const deck = MM.deck;
  setTimeout(() => { if (MM.deck !== deck) return; MM.up = []; MM.busy = false; redraw('memory'); }, 800);
};

// ---------- This month (agents): holidays, your days off and team events ----------
function monthCard(C) {
  const t = nowZ(), y = t.getFullYear(), mo = t.getMonth(), first = new Date(y, mo, 1), last = new Date(y, mo + 1, 0), ts = iso(t);
  const hol = holidaysBetween(first, last), abs = (C && C.absences) || [], evs = ((C && C.events) || []).filter((e) => e.shared);
  const cells = []; for (let i = 0; i < first.getDay(); i++) cells.push('<span class="fnmd pad"></span>');
  const items = [];
  for (let d = 1; d <= last.getDate(); d++) {
    const day = new Date(y, mo, d), ds = iso(day), h = hol.find((x) => iso(x.date) === ds), off = abs.filter((a) => a.date === ds), ev = evs.filter((e) => e.occurs === ds);
    const kind = h ? 'hol' : off.length ? (off[0].cat === 'absent' ? 'abs' : 'pto') : '';
    const tip = [h && h.name, off.length && (off[0].cat === 'absent' ? 'Absent' : 'Time off') + ' · ' + hrs(off.reduce((n, a) => n + a.hours, 0)) + ' hrs', ...ev.map((e) => e.title)].filter(Boolean).join(' · ');
    cells.push('<span class="fnmd ' + kind + (ds === ts ? ' now' : '') + (day.getDay() === 0 || day.getDay() === 6 ? ' we' : '') + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + d + (ev.length ? '<i class="fnev"></i>' : '') + '</span>');
    if (ds >= ts) { if (h) items.push([ds, 'hol', h.name]); if (off.length) items.push([ds, kind, off[0].cat === 'absent' ? 'Absent' : 'Time off']); ev.forEach((e) => items.push([ds, 'ev', e.title])); }
  }
  const list = items.slice(0, 5).map(([ds, k, label]) => '<div class="fnmi"><span class="fndot ' + k + '"></span><span class="fnmdate">' + shortDate(ds) + '</span><span>' + esc(label) + '</span></div>').join('');
  return card(MONTHS[mo] + ' ' + y, '<a class="dashlink" href="#/calendar">Open calendar</a>',
    '<div class="fnmonth"><div class="fnmh">' + ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x) => '<span>' + x + '</span>').join('') + '</div><div class="fnmg">' + cells.join('') + '</div></div>' +
    (list ? '<div class="fnml">' + list + '</div>' : '<p class="muted fnsmall">Nothing else coming up this month.</p>') +
    '<p class="fnlegend"><span><i class="fndot hol"></i>Holiday</span><span><i class="fndot pto"></i>Time off</span><span><i class="fndot ev"></i>Team event</span></p>', 'dfun');
}

const RENDER = { word: wordCard, history: historyCard, riddle: riddleCard, funfact: factCard, stretch: stretchCard, trivia: () => triviaCard(F.data.trivia), puzzle: () => puzzleCard(F.data.puzzle), sudoku: () => sudokuCard(F.data.sudoku), lights: () => lightsCard(F.data.lights), mines: () => minesCard(F.data.mines), tiles: () => tilesCard(F.data.tiles), number: () => numberCard(F.data.number), typing: () => typingCard(F.data.typing), memory: () => memoryCard(F.data.memory), badges: () => badgesCard(F.data.badges), month: () => monthCard(F.data.month) };
// fetch what the cards that are on Home need
async function homeData(on) {
  const t = nowZ(), get = (k, p) => (on.includes(k) ? api('GET', p).catch(() => null) : null);
  const [trivia, puzzle, badges, sudoku, month] = await Promise.all([get('trivia', '/api/fun/trivia'), get('puzzle', '/api/fun/puzzle'), get('badges', '/api/fun/badges'), get('sudoku', '/api/fun/sudoku'),
    get('month', '/api/cal?from=' + iso(new Date(t.getFullYear(), t.getMonth(), 1)) + '&to=' + iso(new Date(t.getFullYear(), t.getMonth() + 1, 0)))]);
  Object.assign(F.data, { trivia, puzzle, badges, sudoku, month });
  const gs = await Promise.all(GK.map((k) => get(k, '/api/fun/' + k))); GK.forEach((k, i) => { if (k === 'typing' && TY.start && F.data.typing) return; F.data[k] = gs[i]; });   // a sprint under way keeps its words
  if (badges && badges.fresh && badges.fresh.length) setTimeout(() => badgePop(badges.fresh), 600);
  return on;
}
const homeTiles = (on) => KEYS.map((k) => ({ k, label: LABEL[k], html: on.includes(k) ? RENDER[k]() : ' ' }));
function redraw(k) {
  const el = document.querySelector('.dtile[data-tile="' + k + '"] > section.card'); if (el) el.outerHTML = RENDER[k]();
}
const refreshBadges = async () => { const r = await badgeCheck(true); if (r) { F.data.badges = r; redraw('badges'); } };   // also shows the pop-up for anything just earned

ACT.funKey = (b) => {
  const inp = document.querySelector('.dtile[data-tile="puzzle"] input[name=word]'); if (!inp) return;
  const k = b.dataset.k; inp.value = k === 'back' ? inp.value.slice(0, -1) : (inp.value + k).slice(0, 5); inp.focus();
};
ACT.funRiddle = () => { F.riddleOpen = todayStr(); redraw('riddle'); };
ACT.funStretch = () => { F.stretchAdd++; redraw('stretch'); };
ACT.funBadgesAll = () => { F.badgesAll = !F.badgesAll; redraw('badges'); };
ACT.funAnswer = async (b) => {
  try { F.data.trivia = await api('POST', '/api/fun/trivia', { choice: +b.dataset.i }); } catch (e) { return toast(e.message); }
  redraw('trivia'); refreshBadges();
};
FORM.funGuess = async (d) => {
  const w = String(d.word || '').trim().toLowerCase();
  if (!/^[a-z]{5}$/.test(w)) throw new Error('Type a five-letter word.');
  F.data.puzzle = await api('POST', '/api/fun/puzzle', { word: w });
  redraw('puzzle'); const inp = document.querySelector('.dtile[data-tile="puzzle"] input[name=word]'); if (inp) inp.focus();
  if (F.data.puzzle.done) refreshBadges();
};

window.CDFUN = { KEYS, LABEL, homeData, homeTiles };
})();
