'use strict';
// Games (team module "games"): rooms a team plays in together. Loaded when first needed (needJs('play')). The server
// (server/play.js) decides who sees and does what, and keeps rooms in memory only. A room tab holds one live connection
// that only says "the room changed"; the tab then reads its own view, so typing is kept while the page repaints.
window.CDPLAY = (() => {
const { ACT, CHANGE, FORM, $, toast, api, esc, shell, helpLink, av, nice, todayD, S } = window.CD;
const P = { room: null, id: null, es: null, poll: 0, until: 0, clock: 0 };
const BACK = '<a href="#/games" style="font-size:13px;text-decoration:none" class="noprint">← Games</a>';
const num = (v, unit) => (Number.isInteger(v) && !unit && Math.abs(v) < 10000 ? String(v) : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }));   // a year stays 1969, a distance reads 238,855
const R = (path) => '/api/play/rooms/' + P.id + (path || '');
const stop = () => { if (P.es) { P.es.close(); P.es = null; } clearTimeout(P.poll); P.poll = 0; clearInterval(P.clock); P.clock = 0; P.until = 0; };
const inRoomPage = () => /^#\/games\/\d+$/.test(location.hash) && +location.hash.split('/')[2] === P.id;
window.addEventListener('hashchange', () => { if (!inRoomPage()) stop(); });

// ---------- the Games page ----------
async function viewGames() {
  stop();
  const d = await api('GET', '/api/play'), head = '<h1>Games' + helpLink('games') + '</h1>';
  if (!d.teams.length && !d.rooms.length) return shell('games', head + '<div class="card pad emptyc"><span class="emptyart">' + ic('dice') + '</span><p class="sub">Games isn’t on for your team. Your manager can turn it on under <b>Modules</b>. If a teammate sent you a link to a game, open the link to ask to join.</p></div>');
  const mine = d.rooms.find((r) => r.mine);
  const rooms = d.rooms.length ? '<ul class="pglist">' + d.rooms.map((r) => '<li><span class="pgwhat"><b>' + esc(r.gameName) + '</b><span class="muted">' + esc(r.team) + ' · opened by ' + esc(r.host) + ' · ' + r.players + (r.players === 1 ? ' player' : ' players') + '</span></span>' +
      '<span class="pill' + (r.state === 'play' ? ' warn' : r.state === 'done' ? '' : ' ok') + '">' + (r.state === 'play' ? 'Playing' : r.state === 'done' ? 'Finished' : 'Getting ready') + '</span><a class="btn sm' + (r.mine ? '' : ' primary') + '" href="#/games/' + r.id + '">' + (r.mine ? 'Back to it' : 'Join') + '</a></li>').join('') + '</ul>'
    : '<div class="emptyc"><span class="emptyart">' + ic('dice') + '</span><p class="sub">No game is open right now. Open a room below and share its link.</p></div>';
  const open = !d.teams.length ? '' : '<section class="card pad"><h3>Open a room</h3>' + (mine ? '<p class="sub">You already have a room open. <a href="#/games/' + mine.id + '">Go back to it</a>, or close it to open another.</p>' :
    (d.teams.length > 1 ? '<label class="f" style="max-width:280px">For which team<select id="pgTeam">' + d.teams.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select></label>' : '<input type="hidden" id="pgTeam" value="' + d.teams[0].id + '">') +
    '<div class="pggames">' + d.games.map((g) => '<div class="pggame"><b>' + esc(g.name) + '</b><p class="sub">' + esc(g.about) + '</p><span class="muted">' + g.min + ' or more players</span><button class="btn sm primary" data-act="pgOpen" data-game="' + esc(g.id) + '">Open a room</button></div>').join('') + '</div>' +
    '<p class="sub" style="font-size:13px;margin:12px 0 0">Your team sees the room here. Someone outside the team can ask to join with the room’s link. Nothing from a game is kept once the room closes.</p>') + '</section>';
  shell('games', head + '<p class="sub">Games your team plays together, like in a team meeting.</p><section class="card pad"><h3>Open games</h3>' + rooms + '</section>' + open);
}
ACT.pgOpen = async (b) => { try { const r = await api('POST', '/api/play/rooms', { teamId: +$('#pgTeam').value, game: b.dataset.game }); location.hash = '#/games/' + r.id; } catch (e) { toast(e.message); } };

// ---------- a room ----------
async function viewRoom(id) {
  stop(); P.id = +id; P.room = null;
  let d;
  try { d = await api('GET', R()); } catch (e) { return shell('games', BACK + '<h1>Games</h1><div class="card pad emptyc"><span class="emptyart">' + ic('dice') + '</span><p class="sub">' + esc(/closed/.test(e.message) ? 'That game room is closed.' : e.message) + '</p><a class="btn" href="#/games">Games</a></div>'); }
  if (d.room.outside && d.room.canJoin) { try { d = await api('POST', R('/join')); } catch (e) { toast(e.message); } }   // it's your team's room: walk in
  shell('games', '<div id="pgRoom"></div>');
  take(d.room);
}
function take(room) {
  if (!inRoomPage()) return;
  P.room = room;
  if (room.outside) { stop(); if (room.asked) P.poll = setTimeout(refresh, 4000); }   // waiting to be let in: no live connection yet, so look again shortly
  else if (!P.es && typeof EventSource !== 'undefined') {
    const es = P.es = new EventSource('/api/play/stream?room=' + P.id);
    es.addEventListener('room', (e) => { if (!P.room || +e.data !== P.room.rev) refresh(); });
    es.addEventListener('closed', () => { stop(); refresh(); });
  }
  paint();
}
async function refresh() {
  if (!inRoomPage()) return stop();
  try { take((await api('GET', R())).room); } catch (e) { stop(); const el = $('#pgRoom'); if (el) el.innerHTML = BACK + '<h1>Games</h1><div class="card pad emptyc"><span class="emptyart">' + ic('dice') + '</span><p class="sub">This game room has closed.</p><a class="btn" href="#/games">Games</a></div>'; }
}
const act = async (path, body) => { try { take((await api('POST', R(path), body || {})).room || P.room); } catch (e) { toast(e.message); if (/closed/.test(e.message)) refresh(); } };
// repaint without losing what someone is typing
function paint() {
  const el = $('#pgRoom'); if (!el) return;
  if (D.down) { D.late = true; return; }   // mid-line on the drawing board: repaint when the pen lifts
  RO.clear(); P.until = 0;
  const keep = [...el.querySelectorAll('[data-keep]')].map((i) => [i.dataset.keep, i.value, i === document.activeElement, i.selectionStart]);
  el.innerHTML = roomHtml(P.room);
  for (const [k, v, focus, at] of keep) { const i = el.querySelector('[data-keep="' + k + '"]'); if (i) { if (v) i.value = v; if (focus) { i.focus(); try { i.setSelectionRange(at, at); } catch {} } } }
  boards();
  if (P.until && !P.clock) P.clock = setInterval(tickClock, 500);
}
function roomHtml(r) {
  if (r.outside) return BACK + '<h1>Games</h1><div class="card pad emptyc"><span class="emptyart">' + ic('dice') + '</span>' + (r.asked ? '<p class="sub"><b>You’ve asked to join.</b> Whoever opened the room will let you in. This page updates by itself.</p><button class="btn" data-act="pgLeave">Never mind</button>'
    : '<p class="sub">This game room belongs to another team. You can ask to join, and whoever opened it decides.</p><button class="btn primary" data-act="pgJoin">Ask to join</button>') + '</div>';
  const link = location.origin + '/#/games/' + r.id, me = r.players.find((p) => p.me);
  const players = '<ul class="pgplayers">' + r.players.map((p) => '<li>' + av(p.name, 'sm') + '<span>' + esc(p.name) + (p.me ? ' <span class="muted">(you)</span>' : '') + '</span>' + (p.host ? '<span class="pill">Opened it</span>' : '') + (p.visitor ? '<span class="pill">Visitor</span>' : '') +
    (answered(r, p.id) ? '<span class="pgin" title="Done for this round">' + ic('check') + '</span>' : '') + (r.host && !p.me ? '<button class="ibtn del" data-act="pgKick" data-id="' + p.id + '" data-name="' + esc(p.name) + '" aria-label="Remove ' + esc(p.name) + '" title="Remove from the room">' + ic('close') + '</button>' : '') + '</li>').join('') + '</ul>';
  const asks = r.host && r.asks && r.asks.length ? '<div class="pgasks">' + r.asks.map((a) => '<div class="row"><span><b>' + esc(a.name) + '</b> is asking to join</span><button class="btn sm primary" data-act="pgAdmit" data-id="' + a.id + '" data-ok="1">Let in</button><button class="btn sm" data-act="pgAdmit" data-id="' + a.id + '">Not now</button></div>').join('') + '</div>' : '';
  const side = '<aside class="card pad pgside"><h3>In the room <span class="muted">' + r.players.length + '</span></h3>' + asks + players +
    '<label class="f" style="margin-top:16px">Link to this room<span class="row" style="gap:6px"><input readonly value="' + esc(link) + '" id="pgLink"><button class="btn sm" data-act="pgCopy">Copy</button></span></label><p class="sub" style="font-size:12px;margin:6px 0 0">' + esc(r.team ? r.team.name : 'The team') + ' can walk in. Anyone else with the link asks to join.</p>' +
    '<div class="pgsideacts">' + (r.host ? (r.state === 'play' ? '<button class="btn sm" data-act="pgHost" data-do="end">End this game</button>' : '') + '<button class="btn sm danger" data-act="pgHost" data-do="close">Close the room</button>' : '<button class="btn sm" data-act="pgLeave">Leave</button>') + '</div></aside>';
  const body = r.state === 'lobby' ? lobby(r) : ({ closest, story, trivia, bluff, grid, draw, sketch, whowrote, outsider, yesno, rankit, inorder, popular, letters, code, fleet })[r.game](r);
  return BACK + '<h1>' + esc(r.gameName) + ' <span class="pill' + (r.state === 'play' ? ' warn' : r.state === 'done' ? '' : ' ok') + '">' + (r.state === 'play' ? 'Playing' : r.state === 'done' ? 'Finished' : 'Getting ready') + '</span></h1><div class="pgroom"><div class="pgmain">' + body + '</div>' + side + '</div>' + (me ? '' : '');
}
const answered = (r, uid) => r.state === 'play' && r.g && r.g.answered && r.g.phase !== 'reveal' && r.g.answered.includes(uid);
function lobby(r) {
  const G = r.games.find((g) => g.id === r.game), short = r.players.length < r.min;
  if (!r.host) return '<section class="card pad pgcenter"><span class="emptyart">' + ic('dice') + '</span><h3>' + esc(r.gameName) + '</h3><p class="sub">' + esc(r.about) + '</p><p class="sub"><b>Waiting for ' + esc(r.hostName) + ' to start.</b></p></section>';
  return '<section class="card pad"><h3>Get ready</h3><label class="f" style="max-width:320px">Game<select data-change="pgGame">' + r.games.map((g) => '<option value="' + esc(g.id) + '"' + (g.id === r.game ? ' selected' : '') + '>' + esc(g.name) + '</option>').join('') + '</select></label><p class="sub">' + esc(G.about) + '</p>' +
    G.options.map((o) => '<label class="f" style="max-width:320px">' + esc(o.label) + '<select class="pgopt" data-opt="' + esc(o.id) + '" data-keep="opt-' + esc(r.game) + '-' + esc(o.id) + '">' + o.choices.map((c) => '<option' + (c === o.def ? ' selected' : '') + '>' + esc(String(c)) + '</option>').join('') + '</select></label>').join('') +
    '<div class="row" style="margin-top:16px"><button class="btn primary" data-act="pgStart"' + (short ? ' disabled' : '') + '>Start the game</button>' + (short ? '<span class="muted">' + esc(G.name) + ' needs at least ' + G.min + ' players. Share the link.</span>' : '<span class="muted">Everyone in the room plays.</span>') + '</div></section>';
}
const hostNext = (r, label) => (r.host ? '<button class="btn primary" data-act="pgNext">' + label + '</button>' : '<span class="muted">' + esc(r.hostName) + ' moves it on.</span>');
const after = (r) => (r.host ? '<div class="row" style="margin-top:16px"><button class="btn primary" data-act="pgHost" data-do="again">Play again</button><span class="muted">or pick another game after that</span></div>' : '<p class="sub" style="margin-top:16px">' + esc(r.hostName) + ' can start another game.</p>');
// ----- Closest guess -----
function closest(r) {
  const g = r.g, sc = '<div class="pgscores"><h3>Score</h3><ol>' + g.scores.map((s) => '<li><span>' + esc(s.name) + '</span><b>' + s.score + '</b></li>').join('') + '</ol></div>';
  if (r.state === 'done') { const top = g.scores[0] ? g.scores[0].score : 0, win = g.scores.filter((s) => s.score === top && top > 0).map((s) => s.name);
    return '<section class="card pad pgcenter"><span class="emptyart">' + ic('trophy') + '</span><h3>' + (win.length ? esc(win.join(' and ')) + (win.length === 1 ? ' wins' : ' tie') + ' with ' + top + '</h3>' : 'Game over</h3>') + '<p class="sub">These scores disappear when the room closes.</p>' + after(r) + '</section><section class="card pad">' + sc + '</section>'; }
  const head = '<p class="pgstep">Question ' + g.round + ' of ' + g.rounds + '</p><p class="pgq">' + esc(g.question) + '</p>';
  if (g.phase === 'guess') return '<section class="card pad">' + head + '<form data-form="pgGuess" class="row pgguess"><input name="guess" inputmode="decimal" autocomplete="off" placeholder="Your guess" data-keep="guess-' + g.round + '" aria-label="Your guess"' + (g.mine != null ? ' value="' + esc(String(g.mine)) + '"' : '') + '>' + (g.unit ? '<span class="muted">' + esc(g.unit) + '</span>' : '') +
      '<button class="btn primary">' + (g.mine != null ? 'Change my guess' : 'Lock it in') + '</button><div class="err"></div></form><p class="sub">' + (g.mine != null ? 'You guessed <b>' + num(g.mine, g.unit) + '</b>. ' : '') + g.answered.length + ' of ' + r.players.length + ' are in. The answer shows when everyone is.</p>' +
      (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Show the answer now</button>' : '') + '</section><section class="card pad">' + sc + '</section>';
  return '<section class="card pad">' + head + '<p class="pganswer">' + num(g.answer, g.unit) + (g.unit ? ' <span>' + esc(g.unit) + '</span>' : '') + '</p>' +
    (g.rows.length ? '<ul class="pgrows">' + g.rows.map((x) => '<li class="' + (x.won ? 'won' : '') + '"><span>' + esc(x.name) + (x.me ? ' <span class="muted">(you)</span>' : '') + '</span><b>' + num(x.guess, g.unit) + '</b>' + (x.won ? '<span class="pill ok">Closest</span>' : '<span class="muted">off by ' + num(Math.abs(x.guess - g.answer), 'x') + '</span>') + '</li>').join('') + '</ul>' : '<p class="sub">Nobody guessed this one.</p>') +
    '<div class="row" style="margin-top:16px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next question') + '</div></section><section class="card pad">' + sc + '</section>';
}
// ----- Story chain -----
const storyHtml = (s, i) => '<div class="pgstory" data-story="' + i + '">' + s.map((l) => '<p>' + esc(l.text) + ' <span class="muted">' + esc(l.by) + '</span></p>').join('') + '<button class="btn sm noprint" data-act="pgImage" data-i="' + i + '">' + ic('download') + ' Download as a picture</button></div>';
function story(r) {
  const g = r.g;
  if (g.phase === 'done') return '<section class="card pad"><h3>The stories</h3><p class="sub">Download the ones you want to keep. They’re gone when the room closes.</p>' + (g.stories.length ? g.stories.map(storyHtml).join('') : '<p class="sub">Nothing was written.</p>') + after(r) + '</section>';
  if (g.phase === 'reveal') return '<section class="card pad"><p class="pgstep">Story ' + g.show + ' of ' + g.of + '</p>' + (g.story.length ? storyHtml(g.story, 0) : '<p class="sub">Nobody wrote on this one.</p>') + '<div class="row" style="margin-top:16px">' + hostNext(r, g.show === g.of ? 'Finish' : 'Next story') + '</div></section>';
  if (!g.playing) return '<section class="card pad pgcenter"><span class="emptyart">' + ic('dice') + '</span><p class="sub">This game started before you came in. You’ll see the stories when they’re read out, and you’re in for the next game.</p></section>';
  return '<section class="card pad"><p class="pgstep">Line ' + g.round + ' of ' + g.rounds + '</p>' +
    (g.first ? '<p class="pgq">Start a story.</p><p class="sub">One or two sentences. The next person only sees what you write here.</p>' : '<p class="sub">The line before yours:</p><blockquote class="pgprev">' + esc(g.prev || '(Nobody wrote the line before this one. Take it anywhere.)') + '</blockquote><p class="sub">' + (g.last ? '<b>This is the last line.</b> Wrap the story up.' : 'Keep it going. The next person only sees your line.') + '</p>') +
    '<form data-form="pgLine"><textarea name="line" class="ooggta" maxlength="240" rows="3" data-keep="line-' + g.round + '" placeholder="Write your line…" aria-label="Your line">' + esc(g.mine || '') + '</textarea><div class="row" style="margin-top:8px"><button class="btn primary">' + (g.mine ? 'Change my line' : 'Send it') + '</button>' +
    (g.first && g.starter ? '<button type="button" class="btn sm" data-act="pgStarter" data-text="' + esc(g.starter) + '">Use a starter</button>' : '') + '<span class="muted">' + (g.mine ? 'Sent. ' : '') + g.answered.length + ' of ' + g.waiting + ' are done.</span></div><div class="err"></div></form>' +
    (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:12px">Move on without waiting</button>' : '') + '</section>';
}
// ----- shared by the scoring games -----
const scoreBox = (g) => '<div class="pgscores"><h3>Score</h3><ol>' + g.scores.map((s) => '<li><span>' + esc(s.name) + '</span><b>' + s.score + '</b></li>').join('') + '</ol></div>';
function finalBox(r) { const g = r.g, top = g.scores[0] ? g.scores[0].score : 0, win = g.scores.filter((s) => s.score === top && top > 0).map((s) => s.name);
  return '<section class="card pad pgcenter"><span class="emptyart">' + ic('trophy') + '</span><h3>' + (win.length ? esc(win.join(' and ')) + (win.length === 1 ? ' wins' : ' tie') + ' with ' + top : 'Game over') + '</h3><p class="sub">These scores disappear when the room closes.</p>' + after(r) + '</section><section class="card pad">' + scoreBox(g) + '</section>'; }
const inCount = (r) => r.g.answered.length + ' of ' + r.players.length;
// ----- Trivia -----
function trivia(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const shown = g.phase === 'reveal', who = (k) => (shown ? g.rows.filter((x) => x.pick === k).map((x) => x.name) : []);
  return '<section class="card pad"><p class="pgstep">Question ' + g.round + ' of ' + g.rounds + ' · ' + esc(g.category) + '</p><p class="pgq">' + esc(g.question) + '</p><div class="pgchoices">' +
    g.choices.map((c, k) => '<button class="pgchoice' + (g.mine === k ? ' mine' : '') + (shown ? (k === g.right ? ' right' : g.mine === k ? ' wrong' : '') : '') + '"' + (shown ? ' disabled' : ' data-act="pgPick" data-k="' + k + '"') + '><b>' + 'ABCD'[k] + '</b><span>' + esc(c) + (shown && who(k).length ? '<small>' + esc(who(k).join(', ')) + '</small>' : '') + '</span>' + (shown && k === g.right ? ic('check') : '') + '</button>').join('') + '</div>' +
    (shown ? '<div class="row" style="margin-top:16px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next question') + '</div>'
      : '<p class="sub" style="margin-top:12px">' + (g.mine != null ? 'You picked <b>' + 'ABCD'[g.mine] + '</b>. You can change it. ' : '') + inCount(r) + ' are in. The answer shows when everyone is.</p>' + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Show the answer now</button>' : '')) +
    '</section><section class="card pad">' + scoreBox(g) + '</section>';
}
// ----- Bluff the answer -----
function bluff(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const head = '<p class="pgstep">Question ' + g.round + ' of ' + g.rounds + '</p><p class="pgq">' + esc(g.question) + '</p>';
  let body;
  if (g.phase === 'write') body = '<p class="sub">Make up an answer that sounds real. Everyone’s answers get mixed in with the real one.</p><form data-form="pgBluff" class="row pgguess"><input name="answer" maxlength="60" autocomplete="off" placeholder="Your made-up answer" data-keep="bluff-' + g.round + '" aria-label="Your made-up answer" style="width:320px"' + (g.mine ? ' value="' + esc(g.mine) + '"' : '') + '><button class="btn primary">' + (g.mine ? 'Change it' : 'Send it') + '</button><div class="err"></div></form>' +
    '<p class="sub">' + (g.mine ? 'Sent: <b>' + esc(g.mine) + '</b>. ' : '') + inCount(r) + ' are in.</p>' + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Go to the vote now</button>' : '');
  else if (g.phase === 'vote') body = '<p class="sub">Which one is real?</p><div class="pgchoices one">' + g.list.map((it, k) => '<button class="pgchoice' + (g.voted === k ? ' mine' : '') + '"' + (it.mine ? ' disabled title="That one is yours"' : ' data-act="pgVote" data-k="' + k + '"') + '><span>' + esc(it.text) + (it.mine ? '<small>Yours</small>' : '') + '</span></button>').join('') + '</div>' +
    '<p class="sub" style="margin-top:12px">' + inCount(r) + ' have voted.</p>' + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Show the answer now</button>' : '');
  else body = '<div class="pgchoices one">' + g.list.map((it) => '<div class="pgchoice' + (it.real ? ' right' : '') + '"><span>' + esc(it.text) + '<small>' + (it.real ? 'The real answer' : 'Made up by ' + esc(it.by.join(' and '))) + (it.votes.length ? ' · picked by ' + esc(it.votes.join(', ')) : ' · nobody picked it') + '</small></span>' + (it.real ? ic('check') : '') + '</div>').join('') + '</div><div class="row" style="margin-top:16px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next question') + '</div>';
  return '<section class="card pad">' + head + body + '</section><section class="card pad">' + scoreBox(g) + '</section>';
}
// ----- Word grid -----
const TEAM = ['Team One', 'Team Two'];   // named by number: the colors change with the theme and the color-blind setting
function grid(r) {
  const g = r.g, done = r.state === 'done', me = g.you, myTurn = !done && me.team === g.turn, canPick = myTurn && !me.giver && g.phase === 'guess', canClue = myTurn && me.giver && g.phase === 'clue';
  const cls = (i) => { const o = g.open[i], k = g.key ? g.key[i] : null; return 'pgcard' + (o != null ? ' open k' + o : '') + (o == null && k != null ? ' key k' + k : ''); };
  const board = '<div class="pgboard">' + g.words.map((w, i) => '<button class="' + cls(i) + '"' + (canPick && g.open[i] == null ? ' data-act="pgCard" data-i="' + i + '"' : ' disabled') + '>' + esc(w) + '</button>').join('') + '</div>';
  const teams = '<div class="pgteams">' + g.teams.map((t, s) => '<div class="pgteam t' + s + (g.turn === s && !done ? ' turn' : '') + '"><b>' + TEAM[s] + '</b><span class="pgleft">' + t.left + ' to find</span><span class="muted">' + t.members.map((m) => esc(m.name) + (m.giver ? ' (clues)' : '')).join(', ') + '</span></div>').join('') + '</div>';
  const status = done ? '<p class="pgq">' + (g.winner == null ? 'Game over' : TEAM[g.winner] + ' wins') + '</p>' + after(r)
    : g.phase === 'clue' ? (canClue ? '<form data-form="pgClue" class="row pgguess"><input name="clue" maxlength="24" autocomplete="off" placeholder="One-word clue" data-keep="clue" aria-label="Your clue"><select name="count" aria-label="How many words" data-keep="count">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => '<option value="' + n + '">' + (n === 0 ? '0 (none of ours)' : n) + '</option>').join('') + '</select><button class="btn primary">Give the clue</button><div class="err"></div></form><p class="sub">The colored cards are the key. Only you and the other clue-giver see it. Don’t say anything but the clue.</p>'
        : '<p class="pgq">' + TEAM[g.turn] + ': waiting for a clue' + (me.team === g.turn ? ' from your clue-giver' : '') + '</p>')
    : '<p class="pgq">' + TEAM[g.turn] + ' · clue: <span class="pgclue">' + esc(g.clue.word) + ' ' + g.clue.count + '</span></p><p class="sub">' + (canPick ? 'Pick a word. ' + (g.left == null ? 'Pick as many as you like.' : g.left + (g.left === 1 ? ' pick' : ' picks') + ' left.') + ' <button class="btn sm" data-act="pgPass">End our turn</button>' : me.team === g.turn ? 'Your team is picking.' : 'The other team is picking.') + '</p>';
  const key = { 0: 'Team One’s', 1: 'Team Two’s', n: 'neutral', x: 'the trap' };
  const log = g.log.length ? '<div class="pglog"><h3>Clues so far</h3>' + g.log.slice().reverse().map((l) => '<p><span class="pgdot t' + l.team + '"></span><b>' + esc(l.clue) + ' ' + l.count + '</b> ' + (l.picks.length ? l.picks.map((p) => esc(p.word) + ' <span class="muted">(' + key[p.k] + ')</span>').join(', ') : '<span class="muted">no picks yet</span>') + '</p>').join('') + '</div>' : '';
  return '<section class="card pad">' + teams + '<div class="pgstatus">' + status + '</div>' + board + (me.team == null && !done ? '<p class="sub">This game started before you came in. You’re watching, and you’re in for the next one.</p>' : '') +
    (r.host && !done ? '<div class="row" style="margin-top:12px">' + (g.fresh ? '<button class="btn sm" data-act="pgReshuffle">' + ic('repeat') + ' Reshuffle the teams</button><span class="muted">New teams, clue-givers and words. Only until the first clue.</span>' : '<button class="btn sm" data-act="pgHost" data-do="skip">Pass the turn</button>') + '</div>' : '') + '</section>' + (log ? '<section class="card pad">' + log + '</section>' : '');
}
ACT.pgPick = (b) => act('/act', { pick: +b.dataset.k });
ACT.pgVote = (b) => act('/act', { vote: +b.dataset.k });
ACT.pgCard = (b) => act('/act', { card: +b.dataset.i });
ACT.pgPass = () => act('/act', { pass: true });
ACT.pgReshuffle = () => act('/act', { reshuffle: true });
FORM.pgBluff = async (d) => { const r = await api('POST', R('/act'), { answer: d.answer }); const i = $('#pgRoom input[name=answer]'); if (i) i.value = ''; take(r.room); };
FORM.pgClue = async (d) => { const r = await api('POST', R('/act'), { clue: d.clue, count: +d.count }); const i = $('#pgRoom input[name=clue]'); if (i) i.value = ''; take(r.room); };
ACT.pgJoin = () => act('/join');
ACT.pgLeave = async () => { try { await api('POST', R('/leave')); } catch {} stop(); location.hash = '#/games'; };
ACT.pgCopy = () => { const v = $('#pgLink').value; Promise.resolve().then(() => navigator.clipboard.writeText(v)).then(() => toast('Link copied.'), () => { $('#pgLink').select(); toast('Press Ctrl+C to copy the link.'); }); };
ACT.pgAdmit = (b) => act('/admit', { userId: +b.dataset.id, ok: !!b.dataset.ok });
ACT.pgKick = async (b) => { await act('/host', { kick: +b.dataset.id }); toast(b.dataset.name + ' was removed from the room. They can ask to join again.'); };
ACT.pgStart = () => { const options = {}; for (const s of document.querySelectorAll('#pgRoom .pgopt')) options[s.dataset.opt] = s.value; act('/host', { start: true, options }); };
ACT.pgHost = async (b) => { const what = b.dataset.do; if (what === 'close') { try { await api('POST', R('/host'), { close: true }); } catch (e) { toast(e.message); } stop(); location.hash = '#/games'; toast('Room closed.'); return; } act('/host', { [what]: true }); };
ACT.pgNext = () => act('/act', { next: true });
ACT.pgStarter = (b) => { const t = $('#pgRoom [name=line]'); if (t) { t.value = b.dataset.text; t.focus(); } };
CHANGE.pgGame = (el) => act('/host', { game: el.value });
FORM.pgGuess = async (d) => { const r = await api('POST', R('/act'), { guess: d.guess }); const i = $('#pgRoom input[name=guess]'); if (i) i.value = ''; take(r.room); };
FORM.pgLine = async (d) => { const r = await api('POST', R('/act'), { line: d.line }); const t = $('#pgRoom [name=line]'); if (t) t.value = ''; take(r.room); };
// a finished story as a picture: drawn here in the browser, in the theme's own colors; nothing is sent anywhere
ACT.pgImage = (b) => {
  const g = P.room && P.room.g, s = g && (g.phase === 'done' ? g.stories[+b.dataset.i] : g.story); if (!s || !s.length) return;
  const css = getComputedStyle(document.documentElement), col = (n) => css.getPropertyValue(n).trim(), font = getComputedStyle(document.body).fontFamily;
  const W = 1000, pad = 56, c = document.createElement('canvas'), x = c.getContext('2d');
  const wrap = (text, f, max) => { x.font = f; const out = []; let line = ''; for (const w of text.split(' ')) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > max && line) { out.push(line); line = w; } else line = t; } if (line) out.push(line); return out; };
  const F = { title: '600 30px ' + font, sub: '400 17px ' + font, text: '400 24px ' + font, by: '400 16px ' + font };
  const blocks = s.map((l) => ({ lines: wrap(l.text, F.text, W - pad * 2), by: l.by }));
  const H = pad + 44 + 34 + 26 + blocks.reduce((n, bl) => n + bl.lines.length * 34 + 22 + 22, 0) + pad - 16;
  c.width = W * 2; c.height = H * 2; x.scale(2, 2);
  x.fillStyle = col('--panel'); x.fillRect(0, 0, W, H); x.fillStyle = col('--accent'); x.fillRect(0, 0, W, 8);
  x.textBaseline = 'top'; let y = pad;
  x.fillStyle = col('--ink'); x.font = F.title; x.fillText('Story chain', pad, y); y += 44;
  x.fillStyle = col('--muted'); x.font = F.sub; x.fillText((P.room.team ? P.room.team.name + ' · ' : '') + nice(todayD()), pad, y); y += 34 + 26;
  for (const bl of blocks) { x.fillStyle = col('--ink'); x.font = F.text; for (const ln of bl.lines) { x.fillText(ln, pad, y); y += 34; } x.fillStyle = col('--muted'); x.font = F.by; x.fillText(bl.by, pad, y); y += 22 + 22; }
  c.toBlob((blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'story-chain-' + (+b.dataset.i + (g.phase === 'done' ? 1 : g.show)) + '.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png');
};
// ----- the drawing board (Draw and guess, Sketch chain) -----
// A drawing is a list of strokes on a 1000 by 625 board: { c: pen 0-5, w: width 0-2, p: [x, y, x, y...] }. Pens are theme colors, so a
// drawing follows each viewer's own theme. The board being drawn on lives in D, so it survives every repaint of the room.
const PENS = ['--ink', '--red', '--c2', '--c1', '--green', '--accent'], PEN_NAMES = ['Ink', 'Red', 'Orange', 'Yellow', 'Green', 'Accent'], WIDTHS = [4, 9, 20];
const D = { key: null, strokes: [], c: 0, w: 1, cur: null, down: false, live: false, late: false, q: Promise.resolve() };
const RO = new Map();   // read-only drawings on the page, by the canvas's data-ro
function ink(x, strokes, scale) {
  const css = getComputedStyle(document.documentElement);
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (const s of strokes) { const p = s.p; x.strokeStyle = x.fillStyle = css.getPropertyValue(PENS[s.c]).trim(); x.lineWidth = WIDTHS[s.w] * scale;
    if (p.length === 2) { x.beginPath(); x.arc(p[0] * scale, p[1] * scale, WIDTHS[s.w] * scale / 2, 0, Math.PI * 2); x.fill(); continue; }
    x.beginPath(); x.moveTo(p[0] * scale, p[1] * scale); for (let i = 2; i < p.length; i += 2) x.lineTo(p[i] * scale, p[i + 1] * scale); x.stroke(); }
}
function boards() {
  for (const c of document.querySelectorAll('#pgRoom canvas.pgcanvas')) { const x = c.getContext('2d'); x.clearRect(0, 0, 1000, 625);
    ink(x, c.dataset.live ? (D.cur ? D.strokes.concat([D.cur]) : D.strokes) : RO.get(c.dataset.ro) || [], 1); }
}
const roBoard = (id, strokes, cls) => { RO.set(id, strokes || []); return '<canvas class="pgcanvas' + (cls ? ' ' + cls : '') + '" width="1000" height="625" data-ro="' + esc(id) + '"></canvas>'; };
// the board you draw on; "live" sends each line as it is finished (Draw and guess), otherwise it is sent whole (Sketch chain)
function liveBoard(key, from, live) {
  if (D.key !== key) { D.key = key; D.strokes = (from || []).slice(); D.cur = null; D.down = false; }
  D.live = live;
  return '<div class="pgtools noprint">' + PENS.map((v, i) => '<button type="button" class="pgpen p' + i + (D.c === i ? ' on' : '') + '" data-act="pgPen" data-c="' + i + '" title="' + PEN_NAMES[i] + '" aria-label="' + PEN_NAMES[i] + '"></button>').join('') + '<span class="pgsep"></span>' +
    WIDTHS.map((v, i) => '<button type="button" class="pgwide w' + i + (D.w === i ? ' on' : '') + '" data-act="pgWide" data-w="' + i + '" title="' + ['Thin', 'Medium', 'Thick'][i] + ' line" aria-label="' + ['Thin', 'Medium', 'Thick'][i] + ' line"><i></i></button>').join('') + '<span class="pgsep"></span>' +
    '<button type="button" class="btn sm" data-act="pgUndo">Undo</button><button type="button" class="btn sm" data-act="pgClear">Clear</button></div><canvas class="pgcanvas live" width="1000" height="625" data-live="1"></canvas>';
}
const post = (body) => { D.q = D.q.then(() => api('POST', R('/act'), body)).catch((e) => { toast(e.message); refresh(); }); };   // one at a time, so lines land in the order they were drawn
const spot = (c, e) => { const b = c.getBoundingClientRect(); return [Math.max(0, Math.min(1000, Math.round((e.clientX - b.left) / b.width * 1000))), Math.max(0, Math.min(625, Math.round((e.clientY - b.top) / b.height * 625)))]; };
document.addEventListener('pointerdown', (e) => { const c = e.target.closest && e.target.closest('canvas[data-live]'); if (!c || e.button) return;
  e.preventDefault(); try { c.setPointerCapture(e.pointerId); } catch {} D.down = true; D.cur = { c: D.c, w: D.w, p: spot(c, e) }; boards(); });
document.addEventListener('pointermove', (e) => { if (!D.down || !D.cur) return; const c = document.querySelector('#pgRoom canvas[data-live]'); if (!c) return;
  const [x, y] = spot(c, e), p = D.cur.p, n = p.length; if (n >= 1800 || Math.abs(x - p[n - 2]) + Math.abs(y - p[n - 1]) < 3) return; p.push(x, y); boards(); });
const lift = () => { if (!D.down) return; D.down = false; const s = D.cur; D.cur = null;
  if (s && D.strokes.length < 500) { D.strokes.push(s); if (D.live) post({ stroke: s }); } else if (s) toast('That’s a lot of lines. Clear the board to draw more.');
  if (D.late) { D.late = false; paint(); } else boards(); };
document.addEventListener('pointerup', lift); document.addEventListener('pointercancel', lift);
ACT.pgPen = (b) => { D.c = +b.dataset.c; paint(); };
ACT.pgWide = (b) => { D.w = +b.dataset.w; paint(); };
ACT.pgUndo = () => { if (!D.strokes.length) return; D.strokes.pop(); if (D.live) post({ undo: true }); boards(); };
ACT.pgClear = () => { if (!D.strokes.length) return; const was = D.strokes, key = D.key, live = D.live; D.strokes = []; if (live) post({ clear: true }); boards();
  toast('Board cleared.', { label: 'Undo', fn: () => { if (D.key !== key || D.strokes.length) return; D.strokes = was; if (live) for (const s of was) post({ stroke: s }); boards(); } }); };
// ----- Draw and guess -----
const clock = (ms) => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function tickClock() { const el = $('#pgClock'); if (!el || !P.until) return; const ms = P.until - Date.now(); el.textContent = clock(Math.max(0, ms)); el.classList.toggle('low', ms < 10000); if (ms <= 0) { P.until = 0; refresh(); } }
function draw(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const me = g.you, head = '<p class="pgstep">Drawing ' + g.turn + ' of ' + g.turns + ' · ' + (me.artist ? 'you’re drawing' : esc(g.artist.name) + ' is drawing') + '</p>';
  if (g.phase === 'choose') return '<section class="card pad">' + head + (me.artist ? '<p class="pgq">Pick a word to draw.</p><div class="row" style="gap:10px;flex-wrap:wrap">' + g.picks.map((w, i) => '<button class="btn primary" data-act="pgWord" data-i="' + i + '">' + esc(w) + '</button>').join('') + '</div><p class="sub" style="margin-top:12px">No letters or numbers in the drawing. The clock starts when you pick.</p>'
    : '<p class="pgq">' + esc(g.artist.name) + ' is picking a word.</p>' + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Skip this turn</button>' : '')) + '</section><section class="card pad">' + scoreBox(g) + '</section>';
  const feed = '<div class="pgfeed">' + (g.feed.length ? g.feed.map((f) => (f.ok ? '<p class="ok">' + ic('check') + '<b>' + esc(f.name) + '</b> got it</p>' : '<p><b>' + esc(f.name) + '</b> ' + esc(f.text) + '</p>')).join('') : '<p class="muted">Guesses show here.</p>') + '</div>';
  if (g.phase === 'reveal') return '<section class="card pad">' + head + '<p class="pgq">It was <span class="pgclue">' + esc(g.word) + '</span></p>' + roBoard('draw', g.strokes) + '<p class="sub" style="margin-top:12px">' + (g.answered.length ? g.answered.length + ' of ' + (r.players.length - 1) + ' got it.' : 'Nobody got it.') + '</p><div class="row" style="margin-top:12px">' + hostNext(r, g.turn === g.turns ? 'See the final score' : 'Next drawing') + '</div></section><section class="card pad">' + scoreBox(g) + '</section>';
  P.until = Date.now() + g.left;
  const top = '<div class="pgdrawhead">' + (g.word ? '<p class="pgq">' + (me.artist ? 'Draw: ' : 'You got it: ') + '<span class="pgclue">' + esc(g.word) + '</span></p>' : '<p class="pgq pghint">' + esc(g.hint) + '</p>') + '<span class="pgclock" id="pgClock">' + clock(g.left) + '</span></div>';
  const mid = me.artist ? liveBoard('draw-' + g.turn, g.strokes, true) : roBoard('draw', g.strokes);
  const under = me.artist ? '<p class="sub" style="margin-top:12px">' + g.answered.length + ' of ' + (r.players.length - 1) + ' have it.</p>'
    : me.got ? '<p class="sub" style="margin-top:12px">Nice. Keep it to yourself while the others guess.</p>'
    : '<form data-form="pgDrawGuess" class="row pgguess" style="margin-top:12px"><input name="guess" maxlength="40" autocomplete="off" placeholder="What is it?" data-keep="dguess-' + g.turn + '" aria-label="Your guess" style="width:280px"><button class="btn primary">Guess</button><div class="err"></div></form>';
  return '<section class="card pad">' + head + top + mid + under + feed + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:12px">End this drawing now</button>' : '') + '</section><section class="card pad">' + scoreBox(g) + '</section>';
}
ACT.pgWord = (b) => act('/act', { word: +b.dataset.i });
FORM.pgDrawGuess = async (d) => { const r = await api('POST', R('/act'), { guess: d.guess }); const i = $('#pgRoom input[name=guess]'); if (i) i.value = ''; take(r.room); };
// ----- Sketch chain -----
const chainHtml = (c, i) => '<div class="pgstory pgchain">' + c.map((s, j) => (s.text != null ? '<p>' + esc(s.text) + ' <span class="muted">' + esc(s.by) + '</span></p>' : '<figure>' + roBoard('ch-' + i + '-' + j, s.strokes) + '<figcaption class="muted">Drawn by ' + esc(s.by) + '</figcaption></figure>')).join('') +
  '<button class="btn sm noprint" data-act="pgChainImage" data-i="' + i + '">' + ic('download') + ' Download as a picture</button></div>';
function sketch(r) {
  const g = r.g;
  if (g.phase === 'done') return '<section class="card pad"><h3>The chains</h3><p class="sub">Download the ones you want to keep. They’re gone when the room closes.</p>' + (g.chains.length ? g.chains.map(chainHtml).join('') : '<p class="sub">Nothing was made.</p>') + after(r) + '</section>';
  if (g.phase === 'reveal') return '<section class="card pad"><p class="pgstep">Chain ' + g.show + ' of ' + g.of + '</p>' + (g.chain.length ? chainHtml(g.chain, 0) : '<p class="sub">Nobody added to this one.</p>') + '<div class="row" style="margin-top:16px">' + hostNext(r, g.show === g.of ? 'Finish' : 'Next chain') + '</div></section>';
  if (!g.playing) return '<section class="card pad pgcenter"><span class="emptyart">' + ic('dice') + '</span><p class="sub">This game started before you came in. You’ll see the chains when they’re shown, and you’re in for the next game.</p></section>';
  const count = '<span class="muted">' + (g.sent ? 'Sent. ' : '') + g.answered.length + ' of ' + g.waiting + ' are done.</span>', skip = r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:12px">Move on without waiting</button>' : '';
  const head = '<p class="pgstep">Step ' + g.round + ' of ' + g.rounds + '</p>';
  if (g.kind === 'draw') return '<section class="card pad">' + head + '<p class="sub">Draw this. No letters or numbers.</p><blockquote class="pgprev">' + esc(g.prev.text) + '</blockquote>' + liveBoard('sk-' + g.round, g.mine && g.mine.strokes, false) +
    '<div class="row" style="margin-top:12px"><button class="btn primary" data-act="pgSketchSend">' + (g.sent ? 'Send it again' : 'Send my drawing') + '</button>' + count + '</div>' + skip + '</section>';
  return '<section class="card pad">' + head + (g.prev ? '<p class="sub">What is this a drawing of? The next person draws what you write.</p>' + roBoard('prev', g.prev.strokes) : '<p class="pgq">Write something to draw.</p><p class="sub">A short phrase. The next person has to draw it, and only sees what you write here.</p>') +
    '<form data-form="pgLine" style="margin-top:12px"><input name="line" maxlength="120" autocomplete="off" data-keep="sk-' + g.round + '" placeholder="' + (g.prev ? 'It’s a…' : 'Something to draw…') + '" aria-label="Your words" style="width:100%"' + (g.mine && g.mine.text ? ' value="' + esc(g.mine.text) + '"' : '') + '><div class="row" style="margin-top:8px"><button class="btn primary">' + (g.sent ? 'Change it' : 'Send it') + '</button>' +
    (!g.prev && g.starter ? '<button type="button" class="btn sm" data-act="pgStarter" data-text="' + esc(g.starter) + '">Use a starter</button>' : '') + count + '</div><div class="err"></div></form>' + skip + '</section>';
}
// ----- Who wrote it? (crewdesk282) -----
const lateMsg = (what) => '<section class="card pad pgcenter"><span class="emptyart">' + ic('dice') + '</span><p class="sub">This ' + what + ' started before you came in. You’re watching, and you’re in for the next one.</p></section>';
function whowrote(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const head = '<p class="pgstep">Question ' + g.round + ' of ' + g.rounds + '</p><p class="pgq">' + esc(g.prompt) + '</p>', sc = '<section class="card pad">' + scoreBox(g) + '</section>';
  if (!g.playing && g.phase !== 'reveal') return lateMsg('game') + sc;
  if (g.phase === 'write') return '<section class="card pad">' + head + '<p class="sub">A few words is plenty. Nobody sees who wrote what until the end of the round, so you can try to sound like someone else.</p>' +
    '<form data-form="pgWho" class="row pgguess"><input name="answer" maxlength="80" autocomplete="off" placeholder="Your answer" data-keep="who-' + g.round + '" aria-label="Your answer" style="width:360px"' + (g.mine ? ' value="' + esc(g.mine) + '"' : '') + '><button class="btn primary">' + (g.mine ? 'Change it' : 'Send it') + '</button><div class="err"></div></form>' +
    '<p class="sub">' + (g.mine ? 'Sent: <b>' + esc(g.mine) + '</b>. ' : '') + inCount(r) + ' are in.</p>' + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Move on without waiting</button>' : '') + '</section>' + sc;
  if (g.phase === 'guess') {
    const others = g.people.filter((p) => !p.me), pick = (k) => '<select name="g' + k + '" data-keep="whog-' + g.round + '-' + k + '" aria-label="Who wrote it?"><option value="">Who wrote it?</option>' + others.map((p) => '<option value="' + p.id + '"' + (g.guessed && +g.guessed[k] === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>';
    return '<section class="card pad">' + head + '<p class="sub">Match each answer to who you think wrote it.</p><form data-form="pgWhoGuess"><div class="pgwho">' +
      g.list.map((it, k) => '<div class="pgwhorow' + (it.mine ? ' mine' : '') + '"><span class="pgwhotext">' + esc(it.text) + '</span>' + (it.mine ? '<span class="pill">Yours</span>' : pick(k)) + '</div>').join('') + '</div>' +
      '<div class="row" style="margin-top:12px"><button class="btn primary">' + (g.guessed ? 'Change my matches' : 'Lock in my matches') + '</button><span class="muted">' + inCount(r) + ' have matched.</span></div><div class="err"></div></form>' +
      (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:12px">Show who wrote what</button>' : '') + '</section>' + sc;
  }
  return '<section class="card pad">' + head + '<div class="pgwho">' + g.list.map((it) => '<div class="pgwhorow done' + (it.mine ? ' mine' : '') + '"><span class="pgwhotext">' + esc(it.text) + '<small>' + (it.mine ? 'You wrote it' : 'Written by <b>' + esc(it.by) + '</b>') +
      (it.right.length ? ' · matched by ' + esc(it.right.join(', ')) : ' · nobody matched it') + (it.fooled ? ' · fooled ' + it.fooled : '') + '</small></span>' +
      (it.you === 'right' ? '<span class="pill ok">You got it</span>' : it.you === 'wrong' ? '<span class="pill">Not you</span>' : '') + '</div>').join('') + '</div>' +
    '<div class="row" style="margin-top:16px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next question') + '</div></section>' + sc;
}
FORM.pgWho = async (d) => { const r = await api('POST', R('/act'), { answer: d.answer }); const i = $('#pgRoom input[name=answer]'); if (i) i.value = ''; take(r.room); };
FORM.pgWhoGuess = async (d) => { const guesses = {}; for (const [k, v] of Object.entries(d)) if (/^g\d+$/.test(k) && v) guesses[k.slice(1)] = +v; take((await api('POST', R('/act'), { guesses })).room); };
// ----- The outsider (crewdesk282) -----
const OUT_RESULT = { escaped: 'got away with it', caught: 'was caught', guessed: 'was caught, but guessed the word' };
function outsider(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const sc = '<section class="card pad">' + scoreBox(g) + '</section>';
  const head = '<p class="pgstep">Round ' + g.round + ' of ' + g.rounds + (g.lap ? ' · hints, lap ' + g.lap + ' of ' + g.laps : '') + '</p>';
  const secret = g.phase === 'reveal' ? '' : !g.playing ? '<p class="sub">This round started before you came in. You’re watching, and you’re in for the next one.</p>'
    : g.you.outsider ? '<div class="pgsecret out"><b>You’re the outsider.</b><span>You don’t know the word. It’s in <b>' + esc(g.category) + '</b>. Blend in.</span></div>'
    : '<div class="pgsecret"><span class="muted">' + esc(g.category) + '</span><b>' + esc(g.word) + '</b><span>Hint at it, but not so clearly the outsider works it out.</span></div>';
  const hints = '<div class="pgohints">' + (g.hints.length ? g.hints.map((h) => '<span class="pgoh' + (h.me ? ' me' : '') + '"><small>' + esc(h.name) + '</small><b>' + esc(h.word) + '</b></span>').join('') : '<span class="muted">Hints show here.</span>') + '</div>';
  let body = '';
  if (g.phase === 'hint') body = (g.you.turn ? '<form data-form="pgHint" class="row pgguess"><input name="hint" maxlength="24" autocomplete="off" placeholder="One-word hint" data-keep="hint-' + g.round + '" aria-label="Your hint"><button class="btn primary">Give my hint</button><div class="err"></div></form><p class="sub">It’s your turn. One word.</p>'
      : '<p class="sub">Waiting for <b>' + esc(g.hinter.name) + '</b> to give a hint.</p>') + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Skip ' + esc(g.hinter.me ? 'my' : g.hinter.name + '’s') + ' turn</button>' : '');
  else if (g.phase === 'vote') body = (g.playing ? '<p class="sub">Who’s the outsider?</p><div class="pgchoices one">' + g.people.filter((p) => !p.me).map((p) => '<button class="pgchoice' + (g.voted === p.id ? ' mine' : '') + '" data-act="pgOVote" data-id="' + p.id + '"><span>' + esc(p.name) + '</span></button>').join('') + '</div>' : '') +
      '<p class="sub" style="margin-top:12px">' + inCount(r) + ' have voted.</p>' + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Count the votes now</button>' : '');
  else if (g.phase === 'last') body = g.last.me ? '<p class="pgq">They caught you. Guess the word to win anyway.</p><form data-form="pgOutGuess" class="row pgguess"><input name="word" maxlength="40" autocomplete="off" placeholder="The word is…" data-keep="oguess-' + g.round + '" aria-label="Your guess"><button class="btn primary">Guess</button><div class="err"></div></form>'
      : '<p class="pgq">Caught! <b>' + esc(g.last.name) + '</b> gets one guess at the word.</p>' + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Skip the guess</button>' : '');
  else body = '<p class="pgq">' + esc(g.out.me ? 'You' : g.out.name) + ' ' + (g.result ? OUT_RESULT[g.result] : 'left, so this round ended') + '.</p><p class="sub">The word was <span class="pgclue">' + esc(g.word) + '</span>' + (g.guess && g.result ? ' · the guess was “' + esc(g.guess) + '”' : '') + '</p>' +
      (g.votes.length ? '<ul class="pgrows">' + g.votes.map((v) => '<li class="' + (v.out ? 'won' : '') + '"><span>' + esc(v.name) + (v.out ? ' <span class="muted">(the outsider)</span>' : '') + '</span><b>' + v.n + (v.n === 1 ? ' vote' : ' votes') + '</b></li>').join('') + '</ul>' : '') +
      '<div class="row" style="margin-top:16px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next round') + '</div>';
  return '<section class="card pad">' + head + secret + hints + body + '</section>' + sc;
}
FORM.pgHint = async (d) => { const r = await api('POST', R('/act'), { hint: d.hint }); const i = $('#pgRoom input[name=hint]'); if (i) i.value = ''; take(r.room); };
FORM.pgOutGuess = async (d) => take((await api('POST', R('/act'), { word: d.word })).room);
ACT.pgOVote = (b) => act('/act', { vote: +b.dataset.id });
// ----- Yes or no (crewdesk283) -----
const YN = { yes: ['ok', 'Yes'], no: ['', 'No'], sort: ['warn', 'Sort of'], skip: ['', 'Didn’t count'], wrong: ['', 'Not it'], right: ['ok', 'Got it'] };
function yesno(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const sc = '<section class="card pad">' + scoreBox(g) + '</section>', me = g.answerer.me;
  const head = '<p class="pgstep">Round ' + g.round + ' of ' + g.rounds + ' · ' + (me ? 'you’re answering' : esc(g.answerer.name) + ' is answering') + '</p>';
  const secret = g.phase === 'reveal' ? '' : me ? '<div class="pgsecret"><span class="muted">' + esc(g.category) + '</span><b>' + esc(g.word) + '</b><span>Answer their questions about this: Yes, No or Sort of.</span></div>'
    : '<div class="pgsecret"><span class="muted">' + esc(g.category) + '</span><b>What is it?</b><span>' + esc(g.answerer.name) + ' has something in <b>' + esc(g.category) + '</b>. Ask yes-or-no questions, then guess.</span></div>';
  const used = '<p class="sub">' + g.used + ' of ' + g.limit + ' questions used' + (g.waiting ? ' · ' + g.waiting + ' waiting for an answer' : '') + '</p>';
  const log = g.log.length ? '<ol class="pgqlog">' + g.log.map((l) => '<li class="' + l.kind + '"><span><small>' + esc(l.by) + (l.kind === 'guess' ? ' guessed' : '') + '</small>' + esc(l.text) + '</span>' +
      (l.a ? '<span class="pill ' + YN[l.a][0] + '">' + YN[l.a][1] + '</span>' : me && g.phase === 'ask' ? '<span class="row pgyn">' + ['yes', 'no', 'sort'].map((a) => '<button class="btn sm' + (a === 'yes' ? ' primary' : '') + '" data-act="pgAnswer" data-q="' + l.k + '" data-a="' + a + '">' + YN[a][1] + '</button>').join('') + '<button class="btn sm" data-act="pgDropQ" data-q="' + l.k + '" title="A repeat, or not a yes-or-no question. It won’t use one up.">Skip</button></span>' : '<span class="muted">waiting</span>') + '</li>').join('') + '</ol>'
    : '<p class="muted">' + (me ? 'Questions show here.' : 'Ask the first question.') + '</p>';
  let body = '';
  if (g.phase === 'ask' && !me) body = '<form data-form="pgAsk" class="row pgguess"><input name="ask" maxlength="120" autocomplete="off" placeholder="Is it bigger than a shoebox?" data-keep="ask-' + g.round + '" aria-label="Your question" style="width:340px"' + (g.mineWaiting >= 2 ? ' disabled' : '') + '><button class="btn"' + (g.mineWaiting >= 2 ? ' disabled' : '') + '>Ask</button><div class="err"></div></form>' +
      '<form data-form="pgYnGuess" class="row pgguess"><input name="guess" maxlength="40" autocomplete="off" placeholder="Is it a…" data-keep="yng-' + g.round + '" aria-label="Your guess" style="width:340px"><button class="btn primary">Guess</button><div class="err"></div></form><p class="sub">A wrong guess uses up a question.' + (g.mineWaiting >= 2 ? ' Wait for an answer before asking more.' : '') + '</p>';
  if (g.phase === 'ask' && r.host) body += '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:8px">End this round</button>';
  if (g.phase === 'reveal') body = '<p class="pgq">' + (g.result === 'got' ? esc(g.winner) + ' got it' : g.result === 'stumped' ? 'Nobody got it' : 'Round over') + ': <span class="pgclue">' + esc(g.word) + '</span></p>' +
      '<p class="sub">' + (g.result === 'got' ? 'Two points to ' + esc(g.winner) + ', one to ' + esc(g.answerer.name) + '.' : g.result === 'stumped' ? 'Two points to ' + esc(g.answerer.name) + ' for stumping everyone.' : 'No points this round.') + '</p><div class="row" style="margin-top:12px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next round') + '</div>';
  return '<section class="card pad">' + head + secret + used + log + body + '</section>' + sc;
}
FORM.pgAsk = async (d) => { const r = await api('POST', R('/act'), { ask: d.ask }); const i = $('#pgRoom input[name=ask]'); if (i) i.value = ''; take(r.room); };
FORM.pgYnGuess = async (d) => { const r = await api('POST', R('/act'), { guess: d.guess }); const i = $('#pgRoom input[name=guess]'); if (i) i.value = ''; take(r.room); };
ACT.pgAnswer = (b) => act('/act', { q: +b.dataset.q, answer: b.dataset.a });
ACT.pgDropQ = (b) => act('/act', { q: +b.dataset.q, drop: true });
// ----- Rank it (crewdesk283) -----
const RK = { key: null, order: [0, 1, 2, 3, 4] };   // your order while you arrange it, kept across repaints
const andList = (a) => (a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const nth = (n) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
function rankit(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const sc = '<section class="card pad">' + scoreBox(g) + '</section>', head = '<p class="pgstep">List ' + g.round + ' of ' + g.rounds + '</p><p class="pgq">' + esc(g.title) + '</p>';
  if (g.phase === 'rank') {
    if (!g.playing) return '<section class="card pad">' + head + '<p class="sub">This game started before you came in. You’ll see how the room ranked it, and you’re in for the next one.</p></section>' + sc;
    const key = 'rk-' + g.round; if (RK.key !== key) { RK.key = key; RK.order = g.mine ? g.mine.slice() : [0, 1, 2, 3, 4]; }
    return '<section class="card pad">' + head + '<p class="sub">Use the arrows to put them in order, top first.</p><ol class="pgrank">' + RK.order.map((k, p) => '<li><span class="pgrankn">' + (p + 1) + '</span><span class="pgrankt">' + esc(g.items[k]) + '</span>' +
        '<button class="ibtn" data-act="pgRankMove" data-p="' + p + '" data-d="-1"' + (p === 0 ? ' disabled' : '') + ' aria-label="Move up" title="Move up">' + ic('chevup') + '</button><button class="ibtn" data-act="pgRankMove" data-p="' + p + '" data-d="1"' + (p === 4 ? ' disabled' : '') + ' aria-label="Move down" title="Move down">' + ic('chevdown') + '</button></li>').join('') + '</ol>' +
      '<div class="row" style="margin-top:12px"><button class="btn primary" data-act="pgRankSend">' + (g.mine ? 'Change my order' : 'Lock in my order') + '</button><span class="muted">' + (g.mine ? 'Sent. ' : '') + inCount(r) + ' are in.</span></div>' +
      (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:12px">Show the results now</button>' : '') + '</section>' + sc;
  }
  return '<section class="card pad">' + head + '<h3 class="lookh">The room’s order</h3><ol class="pgrank done">' + g.room.map((x, p) => '<li><span class="pgrankn">' + (p + 1) + '</span><span class="pgrankt">' + esc(x.item) + '</span><span class="muted">average ' + x.avg + '</span></li>').join('') + '</ol>' +
    (g.split ? '<div class="pgsplit">' + ic('alert') + '<span><b>Most split: ' + esc(g.split.item) + '.</b> ' + esc(andList(g.split.hi)) + ' put it ' + nth(g.split.top) + '; ' + esc(andList(g.split.lo)) + ' put it ' + nth(g.split.bottom) + '.</span></div>' : '') +
    '<h3 class="lookh">Everyone’s order</h3><div class="pgranks">' + g.rows.map((x) => '<div class="pgrankrow' + (x.me ? ' me' : '') + '"><b>' + esc(x.name) + (x.me ? ' <span class="muted">(you)</span>' : '') + '</b><span class="muted">' + x.order.map(esc).join(' › ') + '</span><span class="pill' + (x.pts >= 3 ? ' ok' : '') + '">' + x.pts + (x.pts === 1 ? ' point' : ' points') + '</span></div>').join('') + '</div>' +
    '<div class="row" style="margin-top:16px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next list') + '</div></section>' + sc;
}
ACT.pgRankMove = (b) => { const p = +b.dataset.p, q = p + +b.dataset.d; if (q < 0 || q > 4) return; [RK.order[p], RK.order[q]] = [RK.order[q], RK.order[p]]; paint(); };
ACT.pgRankSend = () => act('/act', { order: RK.order.slice() });
// ----- In order (crewdesk284) -----
function inorder(r) {
  const g = r.g, done = r.state === 'done', myTurn = !done && g.turn && g.turn.me;
  const slot = (k) => (myTurn ? '<li class="pgslotli"><button class="pgslot" data-act="pgPlace" data-k="' + k + '">' + ic('plus') + ' Put it here</button></li>' : '');
  const line = '<ol class="pgline">' + slot(0) + g.line.map((e, k) => '<li class="pgev' + (e.ok === true ? ' ok' : e.ok === false ? ' off' : '') + '"><b class="pgyear">' + e.year + '</b><span>' + esc(e.text) +
      '<small>' + (e.by ? esc(e.by) + (e.ok ? ' put it in the right spot' : ' missed it; it slid here') : 'Where the timeline starts') + '</small></span>' + (e.ok === true ? ic('check') : e.ok === false ? ic('close') : '') + '</li>' + slot(k + 1)).join('') + '</ol>';
  const last = g.last ? '<p class="pglast ' + (g.last.ok ? 'ok' : '') + '">' + (g.last.ok === true ? ic('check') + '<span><b>' + esc(g.last.by) + '</b> got it: ' + esc(g.last.text) + ', <b>' + g.last.year + '</b>.</span>'
      : g.last.ok === false ? ic('close') + '<span><b>' + esc(g.last.by) + '</b> missed: ' + esc(g.last.text) + ' was <b>' + g.last.year + '</b>.</span>' : '<span>' + esc(g.last.by) + '’s turn was skipped.</span>') + '</p>' : '';
  if (done) return finalBox(r) + '<section class="card pad"><h3>The timeline</h3>' + line + '</section>';
  const head = '<p class="pgstep">Card ' + (g.placed + 1) + ' of ' + g.total + ' · ' + (myTurn ? 'your turn' : esc(g.turn.name) + '’s turn') + '</p>';
  const card = '<div class="pgsecret"><span class="muted">' + (myTurn ? 'Where does this go?' : esc(g.turn.name) + ' is placing') + '</span><b>' + esc(g.card) + '</b><span>' +
    (myTurn ? 'Pick the spot on the timeline below. Older is at the top.' : g.playing ? 'You have ' + g.mine.left + (g.mine.left === 1 ? ' card' : ' cards') + ' left.' : 'This game started before you came in. You’re watching, and you’re in for the next one.') + '</span></div>';
  return '<section class="card pad">' + head + last + card + (r.host ? '<button class="btn sm" data-act="pgHost" data-do="skip">Skip this turn</button>' : '') + line + '</section><section class="card pad">' + scoreBox(g) + '</section>';
}
ACT.pgPlace = (b) => act('/act', { place: +b.dataset.k });
// ----- Popular answers (crewdesk284) -----
function popular(r) {
  const g = r.g, done = r.state === 'done', me = g.you.team;
  const teams = '<div class="pgteams">' + g.teams.map((t, s) => '<div class="pgteam t' + s + (g.phase === 'guess' && g.turn === s && !done ? ' turn' : '') + '"><b>' + TEAM[s] + ' <span class="pgpts">' + t.score + '</span></b>' +
    (g.phase === 'guess' ? '<span class="pgmiss" title="Misses">' + [0, 1, 2].map((k) => '<i class="' + (k < g.misses[s] ? 'on' : '') + '">' + ic('close') + '</i>').join('') + '</span>' : '') +
    '<span class="muted">' + t.members.map((m) => esc(m.name) + (m.me ? ' (you)' : '')).join(', ') + '</span></div>').join('') + '</div>';
  if (done) { const [a, b] = g.totals, win = a === b ? null : a > b ? 0 : 1;
    return '<section class="card pad pgcenter"><span class="emptyart">' + ic('trophy') + '</span><h3>' + (win == null ? 'It’s a tie at ' + a : TEAM[win] + ' wins, ' + Math.max(a, b) + ' to ' + Math.min(a, b)) + '</h3><p class="sub">These scores disappear when the room closes.</p>' + after(r) + '</section><section class="card pad">' + teams + '</section>'; }
  const head = '<p class="pgstep">Question ' + g.round + ' of ' + g.rounds + (me != null ? ' · you’re on ' + TEAM[me] : '') + '</p><p class="pgq">' + esc(g.prompt) + '</p>';
  if (g.phase === 'answer') {
    return '<section class="card pad">' + teams + head + (me == null ? '<p class="sub">This game started before you came in. You’re watching, and you’re in for the next one.</p>'
      : '<p class="sub">Answer in a word or two. Nobody sees who said what. The most common answers go on the board.</p><form data-form="pgPop" class="row pgguess"><input name="answer" maxlength="40" autocomplete="off" placeholder="Your answer" data-keep="pop-' + g.round + '" aria-label="Your answer"><button class="btn primary">' + (g.mine ? 'Change my answer' : 'Send it') + '</button><div class="err"></div></form>') +
      '<p class="sub">' + (g.mine ? 'You said <b>' + esc(g.mine) + '</b>. ' : '') + g.answered.length + ' of ' + g.waiting + ' are in. Guessing starts when everyone is.</p>' +
      (r.host ? '<div class="row" style="margin-top:8px">' + (g.fresh ? '<button class="btn sm" data-act="pgReshuffle">' + ic('repeat') + ' Reshuffle the teams</button>' : '') + '<button class="btn sm" data-act="pgHost" data-do="skip">Start guessing now</button></div>' : '') + '</section>';
  }
  const shown = g.phase === 'reveal';
  const board = '<ol class="pgpop">' + g.board.map((x) => (x.text != null ? '<li class="open' + (x.team != null ? ' t' + x.team : ' left') + (shown && g.myRow === x.p ? ' mine' : '') + '"><span class="pgrankn">' + (x.p + 1) + '</span><span>' + esc(x.text) + '</span><b>' + x.n + '</b></li>' : '<li><span class="pgrankn">' + (x.p + 1) + '</span><span class="muted">?</span></li>')).join('') + '</ol>';
  const log = g.log.length ? '<ol class="pgqlog">' + g.log.slice().reverse().map((l) => '<li><span><small><span class="pgdot t' + l.team + '"></span>' + esc(l.by) + '</small>' + esc(l.text) + '</span><span class="pill' + (l.hit ? ' ok' : '') + '">' + (l.hit ? '+' + l.hit : l.said ? 'Said, but not on the board' : 'Miss') + '</span></li>').join('') + '</ol>' : '';
  const myTurn = !shown && me === g.turn;
  const status = shown ? '<p class="sub">This round: ' + TEAM[0] + ' ' + g.pts[0] + ', ' + TEAM[1] + ' ' + g.pts[1] + '.' + (g.mine ? ' You said <b>' + esc(g.mine) + '</b>' + (g.myRow >= 0 ? ', number ' + (g.myRow + 1) + ' on the board.' : ', which didn’t make the board.') : '') + '</p><div class="row" style="margin-top:12px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next question') + '</div>'
    : myTurn ? '<p class="sub"><b>Your team’s turn.</b> Anyone on ' + TEAM[g.turn] + ' can name one answer. Three misses and your team is out for this question.</p><form data-form="pgPopGuess" class="row pgguess"><input name="guess" maxlength="40" autocomplete="off" placeholder="A popular answer" data-keep="popg-' + g.round + '" aria-label="Your team’s guess"><button class="btn primary">Guess</button><div class="err"></div></form>'
    : '<p class="sub"><b>' + TEAM[g.turn] + '’s turn</b> to name an answer.</p>';
  return '<section class="card pad">' + teams + head + board + status + (r.host && !shown ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:8px">End this question</button>' : '') + log + '</section>';
}
FORM.pgPop = async (d) => { const r = await api('POST', R('/act'), { answer: d.answer }); const i = $('#pgRoom input[name=answer]'); if (i) i.value = ''; take(r.room); };
FORM.pgPopGuess = async (d) => { const r = await api('POST', R('/act'), { guess: d.guess }); const i = $('#pgRoom input[name=guess]'); if (i) i.value = ''; take(r.room); };
// ----- Missing letters (crewdesk285) -----
function letters(r) {
  const g = r.g; if (r.state === 'done') return finalBox(r);
  const shown = g.phase === 'reveal', myTurn = !shown && g.turn.me, sc = '<section class="card pad">' + scoreBox(g) + '</section>';
  const words = []; let w = []; for (const ch of g.board) { if (ch === ' ') { words.push(w); w = []; } else w.push(ch); } words.push(w);
  const board = '<div class="pgml">' + words.map((wd) => '<span class="pgmlw">' + wd.map((ch) => (ch === null ? '<span class="pgmlt"></span>' : /[A-Z]/.test(ch) ? '<span class="pgmlt on">' + ch + '</span>' : '<span class="pgmlp">' + esc(ch) + '</span>')).join('') + '</span>').join('') + '</div>';
  const inPhrase = new Set(g.board.filter((c) => c && /[A-Z]/.test(c)));
  const keys = '<div class="pgkeys">' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => { const used = g.called.includes(c);
    return '<button class="pgkey' + ('AEIOU'.includes(c) ? ' vowel' : '') + (used ? (inPhrase.has(c) ? ' hit' : ' miss') : '') + '"' + (myTurn && !used ? ' data-act="pgLetter" data-c="' + c + '"' : ' disabled') + '>' + c + '</button>'; }).join('') + '</div>';
  const log = g.log.length ? '<ol class="pgqlog">' + g.log.slice().reverse().map((l) => '<li><span><small>' + esc(l.by) + '</small>' + '<span>' + (l.solve != null ? 'Tried to solve: ' + esc(l.solve) : 'Called <b>' + l.letter + '</b>') + '</span>' + '</span><span class="pill' + (l.right || l.n ? ' ok' : '') + '">' +
      (l.solve != null ? (l.right ? 'Solved +' + l.pts : 'Not it') : l.n ? (l.n === 1 ? 'One' : l.n + ' of them') + (l.pts ? ', +' + l.pts : '') : 'None') + '</span></li>').join('') + '</ol>' : '';
  const head = '<p class="pgstep">Phrase ' + g.round + ' of ' + g.rounds + ' · ' + (shown ? 'done' : myTurn ? 'your turn' : esc(g.turn.name) + '’s turn') + '</p><p class="pgcat"><span class="pill">' + esc(g.category) + '</span>' + (shown ? '' : '<span class="muted">' + g.hidden + ' letters to go</span>') + '</p>';
  const body = shown ? '<p class="pgq">' + (g.solver ? esc(g.solver) + ' solved it' : 'All the letters are up') + '</p><div class="row" style="margin-top:12px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next phrase') + '</div>'
    : myTurn ? '<p class="sub"><b>Your turn.</b> Call a letter: each consonant that’s there scores a point for every time it shows. Vowels score nothing. A letter that’s there keeps your turn. Or solve it: 5 points plus one for each letter still hidden.</p>' + keys +
        '<form data-form="pgSolve" class="row pgguess"><input name="solve" maxlength="60" autocomplete="off" placeholder="Solve the whole phrase" data-keep="solve-' + g.round + '" aria-label="Solve the phrase" style="width:340px"><button class="btn">Solve</button><div class="err"></div></form>'
    : keys + '<p class="sub">' + esc(g.turn.name) + ' is picking a letter.' + (g.playing ? '' : ' This game started before you came in; you’re in for the next one.') + '</p>';
  return '<section class="card pad">' + head + board + body + (r.host && !shown ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:8px">Skip this turn</button>' : '') + log + '</section>' + sc;
}
ACT.pgLetter = (b) => act('/act', { letter: b.dataset.c });
FORM.pgSolve = async (d) => { const r = await api('POST', R('/act'), { solve: d.solve }); const i = $('#pgRoom input[name=solve]'); if (i) i.value = ''; take(r.room); };
// ----- Crack the code (crewdesk285) -----
const CG = { key: null, guess: [] };   // the guess you're putting together, kept across repaints
const peg = (c, extra) => '<span class="pgpeg pk' + c + (extra || '') + '">' + (c + 1) + '</span>';
const marks = (row, n) => '<span class="pgmarks" title="' + row.exact + ' right, ' + row.near + ' right color, wrong spot">' + Array.from({ length: n }, (_, k) => '<i class="' + (k < row.exact ? 'x' : k < row.exact + row.near ? 'n' : '') + '"></i>').join('') + '</span>';
function code(r) {
  const g = r.g; if (r.state === 'done' && !g.together) return finalBox(r);
  const shown = g.phase === 'reveal' || r.state === 'done', sc = '<section class="card pad">' + scoreBox(g) + '</section>';
  const key = 'cg-' + g.round + '-' + g.rows.length; if (CG.key !== key) { CG.key = key; CG.guess = []; }
  const canGo = !shown && g.playing && !g.done && (!g.together || g.turn.me);
  const rowHtml = (x, k) => '<li><span class="pgrowno">' + (k + 1) + '</span><span class="pgpegs">' + x.guess.map((c) => peg(c)).join('') + '</span>' + marks(x, g.pegs) + '<span class="muted pgrowtxt">' + x.exact + ' right' + (x.near ? ', ' + x.near + ' close' : '') + (g.together ? ' · ' + esc(x.by) : '') + '</span></li>';
  const rows = '<ol class="pgcode">' + g.rows.map(rowHtml).join('') +
    (canGo ? '<li class="now"><span class="pgrowno">' + (g.rows.length + 1) + '</span><span class="pgpegs">' + Array.from({ length: g.pegs }, (_, k) => (CG.guess[k] != null ? '<button class="pgpegb" data-act="pgPegOut" data-k="' + k + '" title="Take it out">' + peg(CG.guess[k]) + '</button>' : '<span class="pgpeg empty"></span>')).join('') + '</span>' +
      '<button class="btn sm primary" data-act="pgCodeSend"' + (CG.guess.filter((c) => c != null).length < g.pegs ? ' disabled' : '') + '>Check it</button></li>' : '') + '</ol>';
  const palette = canGo ? '<div class="pgpalette">' + Array.from({ length: g.colors }, (_, c) => '<button class="pgpegb" data-act="pgPegIn" data-c="' + c + '" aria-label="Color ' + (c + 1) + '">' + peg(c, ' big') + '</button>').join('') + '<span class="muted">Pick four. Colors can repeat.</span></div>' : '';
  const head = '<p class="pgstep">Code ' + g.round + ' of ' + g.rounds + ' · ' + (g.together ? (shown ? 'together' : g.turn.me ? 'your turn' : esc(g.turn.name) + '’s turn') : 'race') + '</p>';
  const secret = '<div class="pgsecretcode"><span class="muted">The code</span><span class="pgpegs">' + (g.secret ? g.secret.map((c) => peg(c, ' big')).join('') : Array.from({ length: g.pegs }, () => '<span class="pgpeg big hide">?</span>').join('')) + '</span></div>';
  const legend = '<p class="sub pglegend"><span class="pgmarks"><i class="x"></i></span> right color, right spot <span class="pgmarks"><i class="n"></i></span> right color, wrong spot · ' + g.tries + ' guesses</p>';
  let status = '';
  if (shown) status = '<p class="pgq">' + (g.together ? (g.cracked ? esc(g.cracked) + ' cracked it in ' + g.rows.length : 'The code held') : 'Here’s the code') + '</p>' + (g.together && g.cracked ? '<p class="sub">' + (g.tries + 1 - g.rows.length) + ' points to everyone.</p>' : '') +
    (!g.together ? '<div class="pgothers">' + g.others.map((o) => '<div><b>' + esc(o.name) + '</b> <span class="muted">' + (o.cracked ? 'cracked it in ' + o.tries : 'didn’t crack it') + '</span>' + (o.rows || []).map((x) => '<span class="pgmini">' + x.guess.map((c) => peg(c, ' sm')).join('') + marks(x, g.pegs) + '</span>').join('') + '</div>').join('') + '</div>' : '') +
    (r.state === 'done' ? after(r) : '<div class="row" style="margin-top:12px">' + hostNext(r, g.round === g.rounds ? 'See the final score' : 'Next code') + '</div>');
  else if (!g.together) status = (g.done ? '<p class="sub"><b>' + (g.rows.some((x) => x.exact === g.pegs) ? 'Cracked in ' + g.rows.length + '!' : 'Out of guesses.') + '</b> Waiting for the rest.</p>' : '') +
    '<div class="pgothers">' + g.others.map((o) => '<span class="pill' + (o.cracked ? ' ok' : '') + '">' + esc(o.name) + ': ' + (o.cracked ? 'cracked in ' + o.tries : o.tries + (o.tries === 1 ? ' guess' : ' guesses')) + '</span>').join('') + '</div>';
  else if (!g.turn.me) status = '<p class="sub">' + esc(g.turn.name) + ' is putting a guess together.</p>';
  return '<section class="card pad">' + head + secret + rows + palette + legend + status + (r.host && !shown ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:8px">Show the code now</button>' : '') + '</section>' + (g.together ? '' : sc);
}
ACT.pgPegIn = (b) => { const k = CG.guess.findIndex((c) => c == null), at = k < 0 ? CG.guess.length : k; if (at >= 4) return; CG.guess[at] = +b.dataset.c; paint(); };
ACT.pgPegOut = (b) => { CG.guess[+b.dataset.k] = null; paint(); };
ACT.pgCodeSend = () => act('/act', { guess: CG.guess.slice(0, 4) });
// ----- Sink the fleet (crewdesk285) -----
function fleetBoard(g, side, target) {
  const B = g.boards[side], N = g.N, shot = new Map(B.shots), seg = new Map();
  for (const s of B.ships) s.cells.forEach((i, k) => seg.set(i, { s, part: (k === 0 ? 's' : k === s.cells.length - 1 ? 'e' : 'm') + (s.across ? 'a' : 'd') }));
  const canFire = target && g.phase === 'battle' && g.you.team === g.turn && g.you.team !== side;
  let h = '<div class="pgsea n' + N + '"><span></span>' + Array.from({ length: N }, (_, c) => '<span class="pgax">' + (c + 1) + '</span>').join('');
  for (let r0 = 0; r0 < N; r0++) {
    h += '<span class="pgax">' + 'ABCDEFGHIJ'[r0] + '</span>';
    for (let c = 0; c < N; c++) {
      const i = r0 * N + c, x = seg.get(i), st = shot.get(i), cls = 'pgsq' + (x ? ' ship ' + x.part + (x.s.sunk ? ' sunk' : '') : '') + (st === 1 ? ' hit' : st === 0 ? ' miss' : '');
      h += canFire && st == null ? '<button class="' + cls + ' aim" data-act="pgFire" data-i="' + i + '" aria-label="Fire at ' + 'ABCDEFGHIJ'[r0] + (c + 1) + '"></button>' : '<span class="' + cls + '"></span>';
    }
  }
  return h + '</div>';
}
function fleetRoster(g, side) {
  return '<ul class="pgroster">' + g.boards[side].roster.map((s) => '<li class="' + (s.sunk ? 'sunk' : '') + '"><span class="pghull">' + Array.from({ length: s.len }, (_, k) => '<i class="' + (s.hits != null && k < s.hits ? 'hit' : s.sunk ? 'hit' : '') + '"></i>').join('') + '</span><span>' + esc(s.name) + '</span>' + (s.sunk ? '<span class="pill">Sunk</span>' : '') + '</li>').join('') + '</ul>';
}
function fleet(r) {
  const g = r.g, done = r.state === 'done', me = g.you.team, them = me == null ? 1 : 1 - me, mine = me == null ? 0 : me;
  const teams = '<div class="pgteams">' + g.teams.map((t, s) => '<div class="pgteam t' + s + (g.phase === 'battle' && g.turn === s ? ' turn' : '') + '"><b>' + TEAM[s] + (me === s ? ' <span class="muted">(yours)</span>' : '') + ' <span class="pgpts">' + t.left + (t.left === 1 ? ' ship' : ' ships') + ' afloat</span></b>' +
    '<span class="muted">' + t.members.map((m) => esc(m.name) + (m.me ? ' (you)' : '')).join(', ') + '</span>' + (g.phase === 'setup' ? '<span class="pill' + (g.ready[s] ? ' ok' : '') + '">' + (g.ready[s] ? 'Ready' : 'Placing ships') + '</span>' : '') + '</div>').join('') + '</div>';
  if (g.phase === 'setup') {
    if (me == null) return '<section class="card pad">' + teams + '<p class="sub" style="margin-top:12px">The teams are placing their ships. You’re watching, and you’re in for the next game.</p></section>';
    return '<section class="card pad">' + teams + '<h3 class="lookh" style="margin-top:16px">Your fleet</h3><p class="sub">Ships are placed at random. Anyone on your team can shuffle them until you’re ready. The other team never sees a ship until it’s sunk.</p>' +
      '<div class="pgfleetset">' + fleetBoard(g, me, false) + fleetRoster(g, me) + '</div><div class="row" style="margin-top:12px"><button class="btn" data-act="pgShuffle"' + (g.ready[me] ? ' disabled' : '') + '>' + ic('repeat') + ' Shuffle our ships</button>' +
      '<button class="btn ' + (g.ready[me] ? '' : 'primary') + '" data-act="pgReady" data-v="' + (g.ready[me] ? '' : '1') + '">' + (g.ready[me] ? 'Not ready yet' : 'We’re ready') + '</button><span class="muted">' + (g.ready[1 - me] ? TEAM[1 - me] + ' is ready.' : 'Waiting on ' + TEAM[1 - me] + '.') + '</span></div>' +
      (r.host ? '<div class="row" style="margin-top:12px"><button class="btn sm" data-act="pgReshuffle">' + ic('repeat') + ' Reshuffle the teams</button><span class="muted">New teams and new fleets. Only until the battle starts.</span></div>' : '') + '</section>';
  }
  const last = g.log[g.log.length - 1];
  const status = done ? '<p class="pgq">' + (g.winner == null ? 'Game over' : TEAM[g.winner] + ' sank the whole fleet') + '</p>' + after(r)
    : '<p class="pgq">' + (last ? '<span class="pgshot ' + (last.hit ? 'hit' : 'miss') + '">' + esc(last.by) + ' called ' + last.cell + ': ' + (last.sunk ? 'sunk the ' + esc(last.sunk) + '!' : last.hit ? 'hit!' : 'miss') + '</span> ' : '') + '</p><p class="sub">' +
      (me === g.turn ? '<b>Your team’s turn.</b> Anyone on ' + TEAM[me] + ' can call a square on their grid. A hit fires again.' : '<b>' + TEAM[g.turn] + '’s turn.</b>') + '</p>';
  const log = g.log.length ? '<ol class="pgqlog pgfleetlog">' + g.log.slice(0, -1).reverse().map((l) => '<li><span><small><span class="pgdot t' + l.team + '"></span>' + esc(l.by) + '</small>' + l.cell + '</span><span class="pill' + (l.hit ? ' bad' : '') + '">' + (l.sunk ? 'Sunk the ' + esc(l.sunk) : l.hit ? 'Hit' : 'Miss') + '</span></li>').join('') + '</ol>' : '';
  return '<section class="card pad">' + teams + '<div class="pgstatus">' + status + '</div><div class="pgfleets"><div><h3 class="lookh">' + (me == null ? TEAM[them] + '’s waters' : 'Their waters') + '</h3>' + fleetBoard(g, them, true) + fleetRoster(g, them) + '</div>' +
    '<div><h3 class="lookh">' + (me == null ? TEAM[mine] + '’s waters' : 'Your fleet') + '</h3>' + fleetBoard(g, mine, false) + fleetRoster(g, mine) + '</div></div>' + (r.host && !done ? '<button class="btn sm" data-act="pgHost" data-do="skip" style="margin-top:12px">Pass the turn</button>' : '') + log + '</section>';
}
ACT.pgFire = (b) => act('/act', { fire: +b.dataset.i });
ACT.pgShuffle = () => act('/act', { shuffle: true });
ACT.pgReady = (b) => act('/act', { ready: !!b.dataset.v });
ACT.pgSketchSend = () => { if (!D.strokes.length) return toast('Draw something first.'); act('/act', { strokes: D.strokes }); };
// a finished chain as a picture: words and drawings in turn, drawn here in the browser in the theme's own colors
ACT.pgChainImage = (b) => {
  const g = P.room && P.room.g, ch = g && (g.phase === 'done' ? g.chains[+b.dataset.i] : g.chain); if (!ch || !ch.length) return;
  const css = getComputedStyle(document.documentElement), col = (n) => css.getPropertyValue(n).trim(), font = getComputedStyle(document.body).fontFamily;
  const W = 1000, pad = 56, BW = 640, BH = 400, c = document.createElement('canvas'), x = c.getContext('2d');
  const wrap = (text, f, max) => { x.font = f; const out = []; let line = ''; for (const w of text.split(' ')) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > max && line) { out.push(line); line = w; } else line = t; } if (line) out.push(line); return out; };
  const F = { title: '600 30px ' + font, sub: '400 17px ' + font, text: '400 24px ' + font, by: '400 16px ' + font };
  const blocks = ch.map((s) => (s.text != null ? { lines: wrap(s.text, F.text, W - pad * 2), by: s.by } : { strokes: s.strokes, by: 'Drawn by ' + s.by }));
  const H = pad + 44 + 34 + 26 + blocks.reduce((n, bl) => n + (bl.lines ? bl.lines.length * 34 : BH + 10) + 22 + 22, 0) + pad - 16;
  c.width = W * 2; c.height = H * 2; x.scale(2, 2);
  x.fillStyle = col('--panel'); x.fillRect(0, 0, W, H); x.fillStyle = col('--accent'); x.fillRect(0, 0, W, 8);
  x.textBaseline = 'top'; let y = pad;
  x.fillStyle = col('--ink'); x.font = F.title; x.fillText('Sketch chain', pad, y); y += 44;
  x.fillStyle = col('--muted'); x.font = F.sub; x.fillText((P.room.team ? P.room.team.name + ' · ' : '') + nice(todayD()), pad, y); y += 34 + 26;
  for (const bl of blocks) {
    if (bl.lines) { x.fillStyle = col('--ink'); x.font = F.text; for (const ln of bl.lines) { x.fillText(ln, pad, y); y += 34; } }
    else { x.save(); x.translate(pad, y); x.strokeStyle = col('--line'); x.lineWidth = 1; x.strokeRect(.5, .5, BW, BH); ink(x, bl.strokes, BW / 1000); x.restore(); y += BH + 10; }
    x.fillStyle = col('--muted'); x.font = F.by; x.fillText(bl.by, pad, y); y += 22 + 22;
  }
  c.toBlob((blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'sketch-chain-' + (+b.dataset.i + (g.phase === 'done' ? 1 : g.show)) + '.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png');
};
return { viewGames, viewRoom, _stop: stop };
})();
