'use strict';
// Bulletin (Team › Bulletin): announcements with "read by", one-question polls and quick links, posted by a team's
// manager or director to the team or the whole department. Plus a new agent's onboarding checklist: set up on the
// agent's record, ticked off by the agent on Home. The server (server/bulletin.js) decides who sees and posts.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, S, helpLink, av, ask, route, md, parse, nice, todayD } = window.CD;
const B = { d: null, tab: 'news' };
const TABS = [['news', 'Announcements'], ['polls', 'Polls'], ['links', 'Quick links'], ['archive', 'Archive']];
const whenTxt = (ms) => { const d = new Date(ms); return atTxt(ms) + ', ' + timeOf(d); };
const yr = (s) => parse(s).getFullYear() !== todayD().getFullYear() ? ', ' + parse(s).getFullYear() : '';
const dayTxt = (s) => nice(parse(s)) + yr(s);
const atTxt = (ms) => { const d = new Date(ms), s = d.toLocaleDateString('en-CA'); return dayTxt(s); };
const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };
const ONB_STARTER = ['Set up your computer, headset and sign-ins', 'Read the team guidelines in Files', 'Shadow a teammate for a shift', 'Take your first tickets with a buddy', 'First 1x1 with your manager'];

async function load() {
  if (isAdmin()) return false;
  try { B.d = await api('GET', '/api/bulletin'); } catch { B.d = null; return false; }
  S.nav.bullN = count(B.d);
  return !!(B.d.posts.length || B.d.canPost.length || S.me.role === 'agent');
}
// the sidebar badge: announcements you haven't read and open polls you haven't answered
const count = (d) => d.posts.filter((p) => !p.mine && ((p.kind === 'announce' && !p.read) || (p.kind === 'poll' && !p.closed && p.myChoice == null))).length;

// ---------- the page ----------
async function view(tab) {
  B.tab = TABS.some((t) => t[0] === tab) ? tab : B.tab || 'news';
  try { B.d = await api('GET', '/api/bulletin'); } catch (e) { return shell('bulletin', '<h1>Bulletin</h1><div class="card pad emptyc"><p class="sub">' + esc(e.message) + '</p></div>'); }
  S.nav.bullN = count(B.d); paintBadges();
  const d = B.d, can = d.canPost.length > 0, of = (k) => d.posts.filter((p) => p.kind === k);
  const n = { news: of('announce').filter((p) => !p.read && !p.mine).length, polls: of('poll').filter((p) => !p.closed && p.myChoice == null && !p.mine).length, links: 0, archive: 0 };
  const tabs = bullTabs(B.tab, n);
  const lead = d.canPost.some((x) => !x.shadow), canHere = B.tab === 'archive' ? false : B.tab === 'links' ? lead : can;   // a manager's shadow posts announcements and polls, never links
  const add = canHere ? '<button class="btn primary" data-act="blNew" data-kind="' + ({ news: 'announce', polls: 'poll', links: 'link' })[B.tab] + '">' + ic(B.tab === 'links' ? 'link' : B.tab === 'polls' ? 'chart' : 'megaphone') + ' ' + ({ news: 'New announcement', polls: 'New poll', links: 'Add a link' })[B.tab] + '</button>' : '';
  let body;
  if (B.tab === 'news') { const xs = of('announce'); body = xs.length ? xs.map(newsHtml).join('') : empty('megaphone', can ? 'Post news for your team or the whole department. You’ll see who has read it.' : 'Announcements from your manager and director show up here.'); }
  else if (B.tab === 'polls') { const xs = of('poll').sort((a, b) => a.closed - b.closed || b.at - a.at); body = xs.length ? xs.map(pollHtml).join('') : empty('chart', can ? 'Ask your team one quick question, like where to go for the team lunch. Votes are anonymous: everyone sees the totals when it closes.' : 'Polls from your manager and director show up here.'); }
  else if (B.tab === 'links') body = linksHtml(of('link'), can);
  else { let A = null; try { A = await api('GET', '/api/bulletin/archive'); } catch { /* shown empty */ }
    body = A && A.posts.length ? '<p class="sub" style="font-size:13px;margin:0">Announcements past their end date and polls closed over a week ago move here on their own.</p>' + A.posts.map((p) => (p.kind === 'poll' ? pollHtml(p) : newsHtml(p)).replace(/<button class="btn sm primary" data-act="blRead"[^>]*>.*?<\/button>/, '')).join('') : empty('archive', 'Announcements past their end date and polls closed over a week ago move here on their own.'); }
  shell('bulletin', '<header class="between"><h1>Bulletin' + helpLink('bulletin') + '</h1><div class="row">' + add + '</div></header>' + tabs + '<div class="blwrap">' + body + '</div>');
}
const empty = (i, t) => '<div class="card pad emptyc"><span class="emptyart">' + ic(i) + '</span><p class="sub">' + t + '</p></div>';
const meta = (p) => '<span class="blmeta">' + esc(p.where) + ' · ' + shName(p.by || 'Someone', p.byShadow ? [p.by] : null) + ' · ' + atTxt(p.at) + '</span>';
const tools = (p, extra) => p.canEdit ? '<span class="bltools">' + (extra || '') + '<button class="linkbtn" data-act="blEdit" data-id="' + p.id + '">Edit</button><button class="linkbtn danger" data-act="blDel" data-id="' + p.id + '">Remove</button></span>' : '';

function newsHtml(p) {
  const rb = p.readBy ? p.readBy.filter((r) => r.read).length : 0;
  return '<article class="card pad blpost' + (!p.read && !p.mine ? ' unread' : '') + (p.must ? ' blmust' : '') + '"><div class="between"><h2>' + esc(p.title) + (p.must ? ' <span class="pill warn">Must read</span>' : '') + (!p.read && !p.mine ? ' <span class="pill ok">New</span>' : '') + (p.later ? ' <span class="pill">' + ic('calendar') + ' Posts ' + esc(whenTxt(p.later)) + '</span>' : '') + '</h2>' + tools(p) + '</div>' + meta(p) +
    (p.body ? '<div class="nprev blbody">' + md(p.body) + '</div>' : '') +
    '<div class="blfoot">' + (p.until ? '<span class="muted">Shows until ' + dayTxt(p.until) + '</span>' : '') + '<span class="cdgrow"></span>' +
    (p.readBy && !p.later ? '<button class="linkbtn" data-act="blReaders" data-id="' + p.id + '">' + ic('eye') + ' Read by ' + rb + ' of ' + p.readBy.length + (p.must && p.notRead ? ' · <b class="oolate">' + p.notRead + ' haven’t</b>' : '') + '</button>' : '') +
    (p.quizStats && p.quizStats[0] && p.quizStats[0].of ? '<button class="linkbtn" data-act="blQuizStats" data-id="' + p.id + '">' + ic('checkc') + ' Check: ' + p.quizStats.map((s) => Math.round(s.right / s.of * 100) + '%').join(' · ') + ' right</button>' : '') +
    (!p.read && !p.mine ? readBtn(p, true) : p.mine ? '' : '<span class="cdsigned">' + ic('checkc') + (p.quiz ? ' Read and passed' : ' Read') + '</span>') + '</div></article>';
}
function bars(p) {
  const tot = p.results.reduce((a, b) => a + b, 0), top = Math.max(...p.results);
  return '<div class="blres">' + p.options.map((o, i) => { const pct = tot ? Math.round(p.results[i] * 100 / tot) : 0;
    return '<div class="blbar' + (p.results[i] === top && tot ? ' top' : '') + (p.myChoice === i ? ' mine' : '') + '"><span class="blfill" style="width:' + pct + '%"></span><span class="bllab">' + esc(o) + (p.myChoice === i ? ' <small>(you)</small>' : '') + '</span><b>' + p.results[i] + '</b></div>'; }).join('') + '</div>';
}
function pollHtml(p) {
  const open = !p.closed;
  const choices = open ? '<div class="blopts">' + p.options.map((o, i) => '<button class="blopt' + (p.myChoice === i ? ' on' : '') + '" data-act="blVote" data-id="' + p.id + '" data-i="' + i + '">' + '<span class="blradio"></span>' + esc(o) + '</button>').join('') + '</div>' : '';
  const when = open ? (p.until ? 'Closes ' + dayTxt(p.until) : 'Open until ' + (p.mine ? 'you close it' : 'it’s closed')) : 'Closed';
  const res = p.results && (!open || p.canEdit) ? (open ? '<p class="blsee">Results so far. Only you and the other leads see these until the poll closes.</p>' : '') + bars(p) : '';
  return '<article class="card pad blpost blpoll' + (open ? '' : ' closed') + '"><div class="between"><h2>' + esc(p.question || p.title) + (p.later ? ' <span class="pill">' + ic('calendar') + ' Posts ' + esc(whenTxt(p.later)) + '</span>' : '') + '</h2>' + tools(p, p.canEdit ? '<button class="linkbtn" data-act="blClose" data-id="' + p.id + '" data-open="' + (open ? 1 : 0) + '">' + (open ? 'Close poll' : 'Reopen') + '</button>' : '') + '</div>' + meta(p) +
    (p.body ? '<div class="nprev blbody">' + md(p.body) + '</div>' : '') + choices + res +
    '<div class="blfoot"><span class="muted">' + when + ' · ' + p.voters + ' of ' + p.audience + ' answered · anonymous</span></div></article>';
}
function linksHtml(xs, can) {
  if (!xs.length) return empty('link', can ? 'Keep the links your team opens every day in one place: the ticket queue, the wiki, the phone system. They show on Home and in search.' : 'Links your manager adds for the team show up here and on Home.');
  const groups = new Map(); xs.forEach((p) => { if (!groups.has(p.scope)) groups.set(p.scope, []); groups.get(p.scope).push(p); });
  return [...groups.values()].map((g) => '<section class="card pad"><h2>' + esc(g[0].where) + '</h2><div class="bllinks" data-scope="' + esc(g[0].scope) + '">' + g.map((p) =>
    '<div class="bllink"' + (p.canEdit ? ' draggable="true"' : '') + ' data-id="' + p.id + '">' + (p.canEdit ? '<span class="bldrag" title="Drag to reorder">' + ic('menu') + '</span>' : '') +
    '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + ic('link') + '<span><b>' + esc(p.title) + '</b><small>' + esc(p.body || host(p.url)) + '</small></span></a>' + tools(p) + '</div>').join('') + '</div></section>').join('') +
    (can && xs.some((p) => p.canEdit) ? '<p class="muted" style="font-size:13px">Drag a link up or down to change the order everyone sees.</p>' : '');
}

// ---------- reading, voting ----------
// a must-read with a knowledge check is read by passing it
const readBtn = (p, big) => (p.quiz ? '<button class="btn sm primary" data-act="blQuiz" data-id="' + p.id + '">' + ic('checkc') + ' Take the check (' + p.quiz.length + ')</button>'
  : '<button class="btn sm primary" data-act="blRead" data-id="' + p.id + '">' + (big ? ic('checkc') + (p.must ? ' I’ve read this' : ' Got it') : 'Got it') + '</button>');
const quizPost = (id) => (B.d && B.d.posts.find((x) => x.id === +id)) || (B.home && B.home.posts.find((x) => x.id === +id));
ACT.blQuiz = (b) => {
  const p = quizPost(b.dataset.id); if (!p || !p.quiz) return;
  modal('<h2>' + esc(p.title) + '</h2><p class="sub">A quick check that it’s clear. Get them all right to mark it read.</p>' + (p.body ? '<details class="blqread"><summary>Read it again</summary><div class="nprev blbody">' + md(p.body) + '</div></details>' : '') +
    '<form data-form="blQuiz" data-id="' + p.id + '" class="cdform">' + p.quiz.map((x, i) => '<fieldset class="blq" id="blq' + i + '"><legend>' + (i + 1) + '. ' + esc(x.q) + '</legend>' + x.options.map((o, j) => '<label class="radio"><input type="radio" name="q' + i + '" value="' + j + '" required> ' + esc(o) + '</label>').join('') + '<p class="blqwrong" hidden>Not quite. Have another look.</p></fieldset>').join('') +
    '<div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Later</button><button class="btn primary">Check my answers</button></div></form>');
};
FORM.blQuiz = async (d, f) => {
  const p = quizPost(f.dataset.id), r = await api('POST', '/api/bulletin/' + p.id + '/answer', { answers: p.quiz.map((_, i) => +d['q' + i]) });
  if (r.passed) { closeModal(); toast('All right. It’s marked read.'); afterChange(); return; }
  p.quiz.forEach((_, i) => { const fs = $('#blq' + i); fs.classList.toggle('wrong', r.wrong.includes(i)); fs.querySelector('.blqwrong').hidden = !r.wrong.includes(i); });
  f.querySelector('.err').textContent = (r.wrong.length === 1 ? 'One answer isn’t right' : r.wrong.length + ' answers aren’t right') + '. Change ' + (r.wrong.length === 1 ? 'it' : 'them') + ' and check again.';
};
// the poster: how many got each question right the first time
ACT.blQuizStats = (b) => {
  const p = quizPost(b.dataset.id); if (!p || !p.quizStats) return;
  modal('<h2>The check</h2><p class="sub">' + esc(p.title) + ' · how many got each question right on their first try</p><ol class="blqstats">' + p.quiz.map((x, i) => { const s = p.quizStats[i], pc = s.of ? Math.round(s.right / s.of * 100) : 0;
    return '<li><b>' + esc(x.q) + '</b><span class="blqbar"><i style="width:' + pc + '%"></i></span><span class="muted">' + s.right + ' of ' + s.of + ' (' + pc + '%) · the answer: ' + esc(x.options[p.quizAnswers ? p.quizAnswers[i] : 0]) + '</span></li>'; }).join('') + '</ol>' +
    '<p class="muted" style="font-size:13px">Who hasn’t passed yet is under <b>Read by</b>.</p><div class="row end"><button class="btn" data-act="closeModal">Close</button></div>');
};
ACT.blRead = async (b) => { try { await api('POST', '/api/bulletin/' + b.dataset.id + '/read'); } catch (e) { return toast(e.message); } afterChange(); };
ACT.blVote = async (b) => {
  const p = B.d && B.d.posts.find((x) => x.id === +b.dataset.id), i = +b.dataset.i, same = p && p.myChoice === i;
  try { await api('PUT', '/api/bulletin/' + b.dataset.id + '/vote', { choice: same ? null : i }); } catch (e) { return toast(e.message); }
  toast(same ? 'Vote taken back.' : 'Vote saved. You can change it until the poll closes.'); afterChange();
};
ACT.blReaders = (b) => {
  const p = B.d.posts.find((x) => x.id === +b.dataset.id); if (!p) return;
  const yes = p.readBy.filter((r) => r.read), no = p.readBy.filter((r) => !r.read), li = (r) => '<li>' + av(r.name, 'sm', r.id) + esc(r.name) + '</li>';
  modal('<h2>Who’s read it</h2><p class="sub">' + esc(p.title) + '</p><div class="cdwho"><div><h3>Read (' + yes.length + ')</h3><ul>' + (yes.map(li).join('') || '<li class="muted">Nobody yet</li>') + '</ul></div><div><h3>Not yet (' + no.length + ')</h3><ul>' + (no.map(li).join('') || '<li class="muted">Everyone’s read it</li>') + '</ul></div></div><div class="row end"><button class="btn" data-act="closeModal">Close</button></div>');
};
ACT.blClose = async (b) => { try { await api('PATCH', '/api/bulletin/' + b.dataset.id, b.dataset.open === '1' ? { close: true } : { reopen: true }); } catch (e) { return toast(e.message); } toast(b.dataset.open === '1' ? 'Poll closed. Everyone can see the results now.' : 'Poll reopened.'); afterChange(); };
ACT.blDel = async (b) => {
  const p = B.d.posts.find((x) => x.id === +b.dataset.id); if (!p) return;
  if (!await ask('Remove this ' + ({ announce: 'announcement', poll: 'poll', link: 'link' })[p.kind] + '? ' + (p.kind === 'link' ? 'It comes off everyone’s Home.' : p.kind === 'poll' ? 'Its votes go with it.' : 'Who read it goes with it.'), 'Remove', true)) return;
  try { await api('DELETE', '/api/bulletin/' + p.id); } catch (e) { return toast(e.message); }
  toast('Removed.'); afterChange();
};
function afterChange() { route(); load().then(paintBadges); }

// ---------- posting ----------
ACT.blNew = (b) => form(b.dataset.kind);
ACT.blEdit = (b) => { const p = B.d.posts.find((x) => x.id === +b.dataset.id); if (p) form(p.kind, p); };
function form(kind, p) {
  const d = B.d, sc = d.canPost.filter((x) => kind !== 'link' || !x.shadow), L = { announce: ['announcement', 'Title', 'What do people need to know?'], poll: ['poll', 'Question', 'Where should we go for the team lunch?'], link: ['link', 'Name', 'Ticket queue'] }[kind];
  const where = (p ? '<p class="sub">For ' + esc(p.where) + '</p>' : '<label class="f">Post to<select name="scope" required>' + sc.map((s) => '<option value="' + esc(s.scope) + '">' + esc(s.name) + (s.kind === 'department' ? ' (whole department)' : '') + (s.shadow && s.drafts ? ' (for your manager to review)' : '') + '</option>').join('') + '</select></label>') +
    (!p && sc.length && sc.every((s) => s.shadow && s.drafts) ? '<p class="banner info" style="margin:0 0 8px">' + ic('learn') + ' You’re shadowing your manager: this goes to them to review and publish.</p>' : '');
  const opts = kind === 'poll' ? (() => { const o = p ? p.options : ['', '', '']; const locked = p && p.voters > 0;
    return '<div class="f"><span>Answers' + (locked ? ' <small class="muted">locked: people have voted</small>' : '') + '</span><div class="blofields" id="blOpts">' + o.map((v, i) => '<input name="o' + i + '" maxlength="100" placeholder="Answer ' + (i + 1) + '" value="' + esc(v) + '"' + (locked ? ' disabled' : '') + '>').join('') + '</div>' +
      (locked ? '' : '<button type="button" class="linkbtn" data-act="blOptAdd">' + ic('plus') + ' Add an answer</button>') + '</div>'; })() : '';
  const until = kind === 'link' ? '' : '<label class="f">' + (kind === 'poll' ? 'Closes on <small class="muted">(optional; you can close it yourself)</small>' : 'Show until <small class="muted">(optional)</small>') + '<input type="date" name="until" min="' + d.today + '" value="' + esc(p && p.until || '') + '"></label>';
  modal('<h2>' + (p ? 'Edit the ' : kind === 'link' ? 'Add a ' : 'New ') + L[0] + '</h2><form data-form="blSave" class="cdform" data-kind="' + kind + '"' + (p ? ' data-id="' + p.id + '"' : '') + '>' + where +
    '<label class="f">' + L[1] + '<input name="title" maxlength="160" required placeholder="' + esc(L[2]) + '" value="' + esc(p ? p.title : '') + '"></label>' +
    (kind === 'link' ? '<label class="f">Web address<input name="url" type="url" required placeholder="https://" value="' + esc(p ? p.url : '') + '"></label><label class="f">Note <small class="muted">(optional)</small><input name="body" maxlength="200" value="' + esc(p ? p.body : '') + '"></label>'
      : '<div class="f"><span>' + (kind === 'poll' ? 'More about it <small class="muted">(optional)</small>' : 'Message') + '</span>' + fmtBar('blBody', true) + '<textarea id="blBody" name="body" class="ta" rows="' + (kind === 'poll' ? 2 : 6) + '">' + esc(p ? p.body : '') + '</textarea></div>') +
    opts + until + (kind === 'announce' ? '<label class="cdcheck"><input type="checkbox" name="must" data-change="blMust"' + (p && p.must ? ' checked' : '') + '> <span><b>Must read</b>: everyone it’s for is asked to say they’ve read it, and you see who hasn’t</span></label>' + quizEditor(p) : '') +
    (kind !== 'link' && (!p || p.later) && !(sc.length && sc.every((s) => s.shadow)) ? '<label class="f">Post it later <small class="muted">(optional; leave empty to post now)</small><input type="datetime-local" name="later" value="' + (p && p.later ? localDT(p.later) : '') + '"></label>' : '') + (kind === 'announce' && !p ? '<p class="muted" style="font-size:13px;margin:0">Everyone it’s for sees it on Home until they click <b>Got it</b>. You’ll see who has.</p>' : kind === 'poll' && !p ? '<p class="muted" style="font-size:13px;margin:0">Votes are anonymous. You see the totals as they come in; everyone else sees them once it closes.</p>' : '') +
    '<div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (p ? 'Save' : kind === 'link' ? 'Add link' : 'Post') + '</button></div></form>');
}
// the knowledge check on a must-read: up to 3 questions, 2 to 4 answers, the right one ticked
function quizEditor(p) {
  const qz = p && p.quiz ? p.quiz.map((x, i) => ({ ...x, correct: p.quizAnswers ? p.quizAnswers[i] : 0 })) : [], locked = !!(p && p.quizStats && p.quizStats[0] && p.quizStats[0].of);
  return '<div class="blqed" id="blQuizEd"' + (p && p.must ? '' : ' hidden') + '><div class="between"><b>Knowledge check <small class="muted">(optional)</small></b>' + (locked ? '<small class="muted">locked: people have answered</small>' : '<button type="button" class="linkbtn" data-act="blQAdd">' + ic('plus') + ' Add a question</button>') + '</div>' +
    '<p class="muted" style="font-size:13px;margin:2px 0 6px">Up to 3 questions. Reading it means getting them all right; people see which ones to look at again, never the answers.</p><div id="blQs">' + qz.map((x, i) => qBlock(i, x, locked)).join('') + '</div></div>';
}
const qBlock = (i, x, locked) => '<div class="blqe" data-q="' + i + '"><input name="qq' + i + '" maxlength="200" placeholder="Question ' + (i + 1) + '" value="' + esc(x ? x.q : '') + '"' + (locked ? ' disabled' : '') + '>' +
  [0, 1, 2, 3].map((j) => '<label class="blqo"><input type="radio" name="qc' + i + '" value="' + j + '"' + ((x ? x.correct : 0) === j ? ' checked' : '') + (locked ? ' disabled' : '') + ' aria-label="The right answer"><input name="qo' + i + '_' + j + '" maxlength="100" placeholder="' + (j < 2 ? 'Answer ' + (j + 1) : 'Answer ' + (j + 1) + ' (optional)') + '" value="' + esc(x && x.options[j] || '') + '"' + (locked ? ' disabled' : '') + '></label>').join('') +
  (locked ? '' : '<button type="button" class="linkbtn danger" data-act="blQDel" data-q="' + i + '">Remove this question</button>') + '</div>';
CHANGE.blMust = (el) => { const e = $('#blQuizEd'); if (e) e.hidden = !el.checked; };
ACT.blQAdd = () => { const box = $('#blQs'), n = box.querySelectorAll('.blqe').length; if (n >= 3) return toast('Up to 3 questions.'); box.insertAdjacentHTML('beforeend', qBlock(n)); box.lastElementChild.querySelector('input').focus(); };
ACT.blQDel = (b) => { const box = $('#blQs'); b.closest('.blqe').remove(); const keep = [...box.querySelectorAll('.blqe')].map((e) => readQ(e)); box.innerHTML = keep.map((x, i) => qBlock(i, x)).join(''); };
const readQ = (e) => { const i = e.dataset.q, v = (n) => (e.querySelector('[name="' + n + '"]') || {}).value || '', opts = [0, 1, 2, 3].map((j) => v('qo' + i + '_' + j).trim()), c = +((e.querySelector('[name="qc' + i + '"]:checked') || {}).value || 0);
  const kept = opts.map((o, j) => [o, j]).filter(([o]) => o); return { q: v('qq' + i).trim(), options: kept.map(([o]) => o), correct: Math.max(0, kept.findIndex(([, j]) => j === c)) }; };
ACT.blOptAdd = () => { const box = $('#blOpts'), n = box.querySelectorAll('input').length; if (n >= 8) return toast('A poll can have up to 8 answers.');
  box.insertAdjacentHTML('beforeend', '<input name="o' + n + '" maxlength="100" placeholder="Answer ' + (n + 1) + '">'); box.lastElementChild.focus(); };
const localDT = (ms) => { const x = new Date(ms), p = (n) => String(n).padStart(2, '0'); return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate()) + 'T' + p(x.getHours()) + ':' + p(x.getMinutes()); };
FORM.blSave = async (d, f) => {
  const kind = f.dataset.kind, id = f.dataset.id, b = { title: d.title, body: d.body || '' };
  if (kind === 'link') b.url = d.url; else b.until = d.until || null;
  if (kind === 'announce') b.must = !!f.querySelector('input[name=must]:checked');
  if (kind === 'announce' && b.must && !f.querySelector('#blQs input[disabled]')) b.quiz = [...f.querySelectorAll('#blQs .blqe')].map(readQ).filter((x) => x.q || x.options.length);
  if (f.querySelector('input[name=later]')) b.later = d.later ? new Date(d.later).getTime() : null;
  if (kind === 'poll' && !f.querySelector('#blOpts input[disabled]')) b.options = Object.keys(d).filter((k) => /^o\d$/.test(k)).sort().map((k) => d[k]);
  const r = id ? await api('PATCH', '/api/bulletin/' + id, b) : await api('POST', '/api/bulletin', Object.assign(b, { kind, scope: d.scope }));
  if (r && r.draft) { closeModal(); toast('Sent to your manager to review. It’s on your Shadow tasks card.'); return; }   // a manager's shadow, drafts first
  closeModal(); toast(b.later ? 'Saved. It posts ' + whenTxt(b.later) + '; only you see it until then.' : id ? 'Saved.' : kind === 'link' ? 'Link added.' : 'Posted.');
  if (!id && location.hash.startsWith('#/bulletin')) location.hash = '#/bulletin' + ({ announce: '', poll: '/polls', link: '/links' })[kind]; afterChange();
};

// quick links: drag to reorder within a team's list
let drag = null;
document.addEventListener('dragstart', (e) => { const r = e.target.closest && e.target.closest('.bllink[draggable]'); if (!r) return; drag = r; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.dataset.id); });
document.addEventListener('dragover', (e) => { if (!drag) return; const r = e.target.closest && e.target.closest('.bllink'); if (!r || r === drag || r.parentNode !== drag.parentNode) return; e.preventDefault();
  const box = r.getBoundingClientRect(); r.parentNode.insertBefore(drag, e.clientY > box.top + box.height / 2 ? r.nextSibling : r); });
document.addEventListener('dragend', async () => { if (!drag) return; const r = drag; drag = null; r.classList.remove('dragging');
  const ids = [...r.parentNode.querySelectorAll('.bllink')].map((x) => +x.dataset.id);
  try { await api('POST', '/api/bulletin/links/order', { ids }); toast('Links reordered.'); } catch (e) { toast(e.message); route(); } });

// ---------- a new agent's checklist ----------
// on the agent's record (managers and directors), and on Home: the agent's own list, and leads' "New agents" progress
async function personPaint(person) {
  const box = $('#pOnb'); if (!box) return;
  let r; try { r = await api('GET', '/api/onboarding/' + person.userId); } catch { return box.remove(); }
  if (!r.canEdit && !(shMod('checklist') && r.list)) return box.remove();   // a manager's shadow with Read sees a list that's there
  const l = r.list, first = esc(person.name.split(' ')[0]); box.hidden = false; box.dataset.user = person.userId; box.dataset.name = person.name;
  box.innerHTML = '<div class="between" style="align-items:baseline"><h2>New-agent checklist</h2>' + (l && r.canEdit ? '<span class="row"><button class="btn sm" data-act="onbEdit">Edit steps</button>' + (r.canRemove ? '<button class="linkbtn danger" data-act="onbDel">Remove</button>' : '') + '</span>' : '') + '</div>' +
    (l ? progress(l) + (r.canEdit ? checklist(l, person.userId) : checklist(l, person.userId).replace(/<input /g, '<input disabled ')) : '<p class="sub" style="font-size:13px">Give ' + first + ' a list of first steps. It shows on their Home, they tick steps off as they go, and you see how far along they are.</p><button class="btn" data-act="onbEdit">' + ic('checkc') + ' Set up a checklist</button>');
}
const progress = (l) => '<div class="onbprog"><span class="wkbar"><i class="ok" style="width:' + Math.round(l.done * 100 / (l.items.length || 1)) + '%"></i></span><span class="muted">' + l.done + ' of ' + l.items.length + ' done</span></div>';
const checklist = (l, uid) => '<div class="dchk">' + l.items.map((i) => '<label class="dchkrow' + (i.done ? ' done' : '') + '"><input type="checkbox" data-change="onbTick" data-user="' + uid + '" data-id="' + i.id + '"' + (i.done ? ' checked' : '') + '><span><i class="onbt">' + esc(i.text) + '</i>' +
  (i.done && i.doneAt ? '<small class="muted">' + atTxt(i.doneAt) + (i.doneBy ? ' · ' + esc(i.doneBy) : '') + '</small>' : '') + '</span></label>').join('') + '</div>';
ACT.onbEdit = async () => {
  const box = $('#pOnb'), uid = box.dataset.user; let r; try { r = await api('GET', '/api/onboarding/' + uid); } catch (e) { return toast(e.message); }
  const lines = r.list ? r.list.items.map((i) => i.text) : ONB_STARTER;
  modal('<h2>' + (r.list ? 'Edit the checklist' : 'Set up a checklist') + '</h2><p class="sub">For ' + esc(box.dataset.name) + '. One step per line. Steps already ticked stay ticked if you keep their wording.</p><form data-form="onbSave" class="cdform"><textarea name="items" class="ta" rows="9">' + esc(lines.join('\n')) + '</textarea><div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>');
};
FORM.onbSave = async (d) => { const box = $('#pOnb'); await api('PUT', '/api/onboarding/' + box.dataset.user, { items: String(d.items || '').split('\n') }); closeModal(); toast('Checklist saved. It’s on their Home now.'); personPaint({ userId: box.dataset.user, name: box.dataset.name }); };
ACT.onbDel = async () => {
  const box = $('#pOnb'); if (!await ask('Remove ' + box.dataset.name.split(' ')[0] + '’s checklist? The steps and ticks go with it.', 'Remove', true)) return;
  try { await api('DELETE', '/api/onboarding/' + box.dataset.user); } catch (e) { return toast(e.message); } toast('Checklist removed.'); personPaint({ userId: box.dataset.user, name: box.dataset.name });
};
CHANGE.onbTick = async (el) => {
  try { await api('PATCH', '/api/onboarding/' + el.dataset.user + '/items/' + el.dataset.id, { done: el.checked }); } catch (e) { el.checked = !el.checked; return toast(e.message); }
  el.closest('.dchkrow').classList.toggle('done', el.checked);
  if ($('#pOnb') && $('#pOnb').dataset.user === el.dataset.user) personPaint({ userId: el.dataset.user, name: $('#pOnb').dataset.name });
  else { const all = el.closest('.dchk'), n = all.querySelectorAll('input:checked').length, t = all.querySelectorAll('input').length; const pr = el.closest('section').querySelector('.onbprog'); if (pr) pr.outerHTML = progress({ done: n, items: { length: t } });
    if (n === t) toast('All done. Nice work!'); }
};

// ---------- Home ----------
const homeData = () => Promise.all([api('GET', '/api/bulletin').catch(() => null), api('GET', '/api/onboarding').catch(() => null)]).then(([b, o]) => ({ b, o }));
function homeTiles(R) {
  if (!R) return [];
  const out = [], b = R.b, o = R.o, card = (title, link, body, cls) => '<section class="card pad dash' + (cls ? ' ' + cls : '') + '"><div class="between"><h2>' + title + '</h2>' + link + '</div>' + body + '</section>';
  if (b) {
    B.d = b; S.nav.bullN = count(b);
    const news = b.posts.filter((p) => p.kind === 'announce' && !p.read && !p.mine).slice(0, 3), polls = b.posts.filter((p) => p.kind === 'poll' && !p.closed && p.myChoice == null && !p.mine).slice(0, 2);
    const justClosed = b.posts.filter((p) => p.kind === 'poll' && p.closed && p.results).slice(0, 1);
    // the latest announcements already read (or posted by you) under what's new, so the card always shows the Bulletin
    const recent = b.posts.filter((p) => p.kind === 'announce' && (p.read || p.mine)).slice(0, 6);
    const rows = news.map((p) => '<div class="blhn"><div class="between"><b>' + esc(p.title) + '</b>' + readBtn(p) + '</div><span class="blmeta">' + esc(p.by || '') + ' · ' + esc(p.where) + '</span>' +
        (p.body ? '<div class="nprev blbody blclip">' + md(p.body) + '</div>' : '') + '</div>').join('') +
      polls.map((p) => '<div class="blhn"><b>' + esc(p.title) + '</b><span class="blmeta">Poll · ' + esc(p.where) + (p.until ? ' · closes ' + dayTxt(p.until) : '') + '</span><div class="blopts sm">' + p.options.map((x, i) => '<button class="blopt" data-act="blVote" data-id="' + p.id + '" data-i="' + i + '"><span class="blradio"></span>' + esc(x) + '</button>').join('') + '</div></div>').join('') +
      justClosed.map((p) => '<div class="blhn"><b>' + esc(p.title) + '</b><span class="blmeta">Poll results · ' + p.voters + ' answered</span>' + bars(p) + '</div>').join('') +
      (recent.length && (news.length || polls.length || justClosed.length) ? '<h3 class="blh3">Earlier</h3>' : '') +
      recent.map((p) => '<a class="blrow" href="#/bulletin"><span><b>' + esc(p.title) + '</b><span class="blmeta">' + esc(p.by || 'Someone') + ' · ' + atTxt(p.at) + '</span></span>' +
        (p.mine && p.readBy ? '<span class="muted">' + ic('eye') + ' Read by ' + p.readBy.filter((r) => r.read).length + ' of ' + p.readBy.length + '</span>' : '') + '</a>').join('');
    // always there, even with nothing posted: a quiet empty state instead of the card disappearing
    const none = '<div class="emptyc"><span class="emptyart">' + ic('megaphone') + '</span><p class="sub">' + (b.canPost.length ? 'No announcements right now. Post one from the <a href="#/bulletin">Bulletin</a> and your team sees it here.' : 'No announcements right now. When your manager or director posts one, it shows up here.') + '</p></div>';
    out.push({ k: 'bulletin', label: 'Bulletin', html: card('Bulletin', '<a class="dashlink" href="#/bulletin">Open Bulletin</a>', rows || none, 'dbull') });
  }
  if (o && o.mine && o.mine.done < o.mine.items.length) out.push({ k: 'onboard', label: 'Getting started', html: card('Getting started', '<span class="muted" style="font-size:13px">From ' + esc(o.mine.by || 'your manager') + '</span>', progress(o.mine) + checklist(o.mine, S.me.id), 'donb') });
  if (o && o.people && o.people.length && !out.some((x) => x.k === 'onboard')) out.push({ k: 'onboard', label: 'New agents', html: card('New agents', '', o.people.map((p) => '<a class="blrow" href="#/person/' + p.personId + '"><span class="blwho">' + av(p.name, 'sm', p.id) + '<b>' + esc(p.name) + '</b></span>' + progress(p.list) + '</a>').join(''), 'donb') });
  return out;
}

window.CDBULLETIN = { load, view, homeData, homeTiles, personPaint };
})();
