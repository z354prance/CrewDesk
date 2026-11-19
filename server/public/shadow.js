'use strict';
// Manager shadow (front end): the manager's setup on an agent's record (Actions › Manager shadow…), Shadow activity, reviewing
// a shadow's drafts (from Needs your attention), and the shadow's own Shadow tasks card on Home. The server
// (server/shadow.js) decides who can do what; this only draws it.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, S, route, when, nice, parse, helpLink, shell } = window.CD;
const KIND = { tnote: 'Team notes', dnote: 'Department notes', bulletin: 'Bulletin post', schedule: 'Schedule' };
const LEVEL = { off: 'Off', read: 'Read', write: 'Read-write' };
const WHAT = {
  on: 'Shadowing turned on', off: 'Shadowing turned off', changed: 'What they can do changed', ended: 'Shadowing ended (end date)',
  notes: 'Wrote in team notes', dnotes: 'Wrote in department notes', bulletin: 'Posted to Bulletin', schedules: 'Planned the schedule', schedule_publish: 'Published the schedule',
  metrics_import: 'Imported a week of Agent metrics', metrics_remove: 'Removed a week of Agent metrics', today: 'Changed Today settings', attendance: 'Logged or changed a teammate’s attendance',
  checklist: 'Worked on a new-agent checklist', builds: 'Reassigned a build', crosstrain: 'Set a teammate’s Crosstrain Matrix level',
  draft_tnote: 'Sent team notes to review', draft_dnote: 'Sent department notes to review', draft_bulletin: 'Sent a Bulletin post to review', draft_schedule: 'Planned a week for you to publish',
  published_tnote: 'Their team notes were published', published_dnote: 'Their department notes were published', published_bulletin: 'Their Bulletin post was published',
  sent_back_tnote: 'Team notes sent back', sent_back_dnote: 'Department notes sent back', sent_back_bulletin: 'Bulletin post sent back',
  grant: 'A teammate let them help with 1x1s', grant_stop: 'A teammate stopped their 1x1 help', oneone: 'Wrote in a teammate’s 1x1',
  practice: 'Sent a practice 1x1 for feedback', practice_feedback: 'You gave feedback on a practice 1x1',
};
const first = (n) => String(n || '').split(' ')[0];
const dayTxt = (s) => (s ? nice(parse(s)) : '');
const draftTitle = (d) => KIND[d.kind] + (d.kind === 'schedule' ? ', week of ' + dayTxt(d.week) : d.date ? ' for ' + dayTxt(d.date) : '') + (d.title ? ': ' + d.title : '') + (d.dept ? ' (' + d.dept + ')' : '');
const PILL = { waiting: ['', 'Waiting'], published: ['ok', 'Published'], back: ['warn', 'Sent back'] };

// ---------- the agent's record: the manager's Manager shadow card ----------
async function personPaint(person) {
  const box = $('#pShadow'); if (!box || !person.team) return;
  let d; try { d = await api('GET', '/api/teams/' + person.team.id + '/shadow/' + person.userId); } catch { box.hidden = true; return; }
  const on = d.modules.filter((m) => m.level !== 'off');
  box.hidden = false;
  box.innerHTML = '<div class="between" style="align-items:baseline"><h2>' + ic('learn') + ' Manager shadow</h2>' + (d.on ? '<span class="pill ok">Shadowing' + (d.ends ? ' until ' + dayTxt(d.ends) : '') + '</span>' : d.ended ? '<span class="pill">Ended ' + dayTxt(d.ends) + '</span>' : '') + '</div>' +
    (d.on && on.length ? '<div class="shmods">' + on.map((m) => '<span class="shmod"><b>' + esc(m.name) + '</b> ' + (m.onoff ? 'On' : LEVEL[m.level]) + (m.drafts && m.level === 'write' && m.draftsOn ? ' · drafts first' : '') + '</span>').join('') + '</div>'
      : '<p class="sub" style="font-size:13px;margin:4px 0 10px">Let ' + esc(first(d.name)) + ' help with parts of your job, to learn it: team notes, Bulletin, the schedule and more. You pick what, and whether their work waits for you first.</p>') +
    '<div class="row" style="gap:8px;margin-top:8px"><button class="btn sm' + (d.on ? '' : ' primary') + '" data-act="shSetup" data-team="' + person.team.id + '" data-user="' + person.userId + '">' + (d.on ? 'Change' : 'Set up shadowing') + '</button>' +
    '<button class="btn sm" data-act="shActivity" data-team="' + person.team.id + '" data-user="' + person.userId + '">Shadow activity</button></div>';
}
const repaintPerson = () => { if (S.person && S.person.person && $('#pShadow')) personPaint(S.person.person); };

// ---------- setting it up ----------
let SETUP = null;
function levelSeg(m) {
  const opts = m.onoff ? [['off', 'Off'], ['write', 'On']] : [['off', 'Off'], ['read', 'Read'], ['write', 'Read-write']];
  return '<span class="seg shseg" role="radiogroup" aria-label="' + esc(m.name) + '">' + opts.map(([v, l]) => '<button type="button" role="radio" aria-checked="' + (m.level === v) + '" class="' + (m.level === v ? 'on' : '') + '" data-act="shLevel" data-mod="' + m.id + '" data-v="' + v + '">' + l + '</button>').join('') + '</span>';
}
function setupRows() {
  return SETUP.modules.map((m) => '<div class="shrow"><div class="shname"><b>' + esc(m.name) + '</b><span class="muted">' + esc(m.level === 'read' ? m.read : m.level === 'write' ? m.write : m.onoff ? m.write : 'Not given') + '</span>' +
    (m.drafts && m.level === 'write' ? '<label class="shdraft"><input type="checkbox" data-change="shDrafts" data-mod="' + m.id + '"' + (m.draftsOn ? ' checked' : '') + '> Drafts first' + (m.draftNote ? ' <span class="muted">(' + esc(m.draftNote) + ')</span>' : ' <span class="muted">(their work waits for you to publish it)</span>') + '</label>' : '') +
    '</div>' + levelSeg(m) + '</div>').join('');
}
ACT.shSetup = async (b) => {
  const team = b.dataset.team, user = b.dataset.user;
  let d; try { d = await api('GET', '/api/teams/' + team + '/shadow/' + user); } catch (e) { return toast(e.message); }
  SETUP = { team, user, ...d, on: d.on || !d.ended };
  if (!d.on && !d.modules.some((m) => m.level !== 'off')) SETUP.modules.forEach((m) => { if (['notes', 'bulletin', 'checklist'].includes(m.id)) m.level = 'read'; });   // a gentle start
  modal('<h2>Manager shadow: ' + esc(d.name) + '</h2><p class="sub" style="margin-bottom:12px">' + esc(first(d.name)) + ' helps with the parts you pick, to learn the job. Everything they write is labeled “shadow”, and you see it under <b>Shadow activity</b>. Leadership notes are never shared, and agents still set only their own status.</p>' +
    '<form data-form="shSave" class="shform"><label class="row" style="gap:8px;align-items:center;font-weight:600"><input type="checkbox" name="on"' + (SETUP.on ? ' checked' : '') + '> Shadowing is on</label>' +
    '<label class="f" style="max-width:240px">Ends (optional)<input type="date" name="ends" value="' + esc(d.ends && !d.ended ? d.ends : '') + '" min="' + iso(todayD()) + '"></label>' +
    '<div class="shrows" id="shRows">' + setupRows() + '</div><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>', 'wide');
};
ACT.shLevel = (b) => { const m = SETUP && SETUP.modules.find((x) => x.id === b.dataset.mod); if (!m) return; m.level = b.dataset.v; $('#shRows').innerHTML = setupRows(); };
CHANGE.shDrafts = (el) => { const m = SETUP && SETUP.modules.find((x) => x.id === el.dataset.mod); if (m) m.draftsOn = el.checked; };
const payload = (x) => ({ on: !!x.on, ends: x.ends || null, mods: Object.fromEntries(x.modules.map((m) => [m.id, { level: m.level, drafts: m.draftsOn !== false }])) });
FORM.shSave = async (d) => {
  const P = SETUP, r = await api('PUT', '/api/teams/' + P.team + '/shadow/' + P.user, payload({ ...P, on: !!d.on, ends: d.ends }));
  closeModal(); repaintPerson();
  const was = r.before;
  toast(r.setup.on ? first(P.name) + ' is shadowing you' + (r.setup.ends ? ' until ' + dayTxt(r.setup.ends) : '') + '.' : 'Shadowing is off for ' + first(P.name) + '.', { label: 'Undo', fn: async () => {
    try { await api('PUT', '/api/teams/' + P.team + '/shadow/' + P.user, payload({ ...was, on: was.on })); repaintPerson(); } catch (e) { toast(e.message); } } });
};

// ---------- Shadow activity (the manager) ----------
ACT.shActivity = async (b) => {
  let d; try { d = await api('GET', '/api/teams/' + b.dataset.team + '/shadow/' + b.dataset.user + '/activity'); } catch (e) { return toast(e.message); }
  const row = (a) => '<div class="between shact"><span>' + esc(WHAT[a.what] || a.what) + (a.link ? ' <a href="' + esc(a.link) + '" data-act="closeModal">Open</a>' : '') + '</span><span class="muted">' + when(a.at) + '</span></div>';
  modal('<h2>Shadow activity</h2><p class="sub" style="margin-bottom:12px">What they did with what you gave them, newest first. Only you see this.</p>' +
    (d.drafts.length ? '<h3 class="shh">Drafts</h3><div class="list">' + d.drafts.map(draftRow).join('') + '</div>' : '') +
    '<h3 class="shh">Activity</h3>' + (d.activity.length ? '<div class="list">' + d.activity.map(row).join('') + '</div>' : '<p class="muted">Nothing yet.</p>') +
    '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
const draftRow = (d) => '<div class="between shact"><span>' + esc(draftTitle(d)) + ' <span class="pill ' + PILL[d.state][0] + '">' + PILL[d.state][1] + '</span>' + (d.comment ? '<span class="aprep">' + esc(d.comment) + '</span>' : '') + '</span>' +
  (d.kind === 'schedule' ? '<a class="btn sm" href="#/schedule/' + d.team + '/' + d.week + '" data-act="closeModal">Open</a>' : '<button class="btn sm" data-act="shDraft" data-id="' + d.id + '">Open</button>') + '</div>';

// ---------- a draft: the manager reviews it (Publish, Send back); the shadow reads it ----------
ACT.shDraft = async (b) => {
  let r; try { r = await api('GET', '/api/shadow/drafts/' + b.dataset.id); } catch (e) { return toast(e.message); }
  const d = r.draft, x = d.data || {}, can = r.canDecide;
  const body = d.kind === 'bulletin'
    ? (can ? '<label class="f">' + (x.kind === 'poll' ? 'Question' : 'Title') + '<input name="title" maxlength="160" value="' + esc(x.title) + '"></label><label class="f">' + (x.kind === 'poll' ? 'More about it (optional)' : 'Message') + '<textarea name="body" class="ta" rows="5" maxlength="5000">' + esc(x.body || '') + '</textarea></label>' +
        (x.kind === 'poll' ? '<p class="sub" style="font-size:13px">Answers: ' + (JSON.parse(x.options || '[]')).map(esc).join(' · ') + '</p>' : '')
      : '<h3>' + esc(x.title) + '</h3><div class="rich">' + esc(x.body || '').replace(/\n/g, '<br>') + '</div>')
    : '<div class="rich shprev">' + (x.html || '') + '</div>' + (d.kind !== 'bulletin' && x.base ? '<p class="muted" style="font-size:13px">If the day changed since ' + esc(first(d.by)) + ' started, this goes below what’s there.</p>' : '');
  modal('<h2>' + esc(draftTitle(d)) + '</h2><p class="sub" style="margin-bottom:12px">From <b>' + esc(d.by) + '</b> ' + when(d.at) + ' · <span class="pill ' + PILL[d.state][0] + '">' + PILL[d.state][1] + '</span>' + (d.comment ? '<span class="aprep">' + esc(d.comment) + '</span>' : '') + '</p>' +
    '<form data-form="shPublish" data-id="' + d.id + '">' + body +
    (can ? '<label class="f">Note for ' + esc(first(d.by)) + ' (if you send it back)<textarea name="comment" class="ta" rows="2" maxlength="1000" placeholder="What to change, or a thank-you"></textarea></label>' : '') + '<div class="err"></div>' +
    '<div class="acts" style="justify-content:space-between"><button type="button" class="btn danger" data-act="shDraftDel" data-id="' + d.id + '">' + (can || d.state === 'waiting' ? 'Delete draft' : 'Clear') + '</button><span class="row" style="gap:8px">' +
    (can ? '<button type="button" class="btn" data-act="shSendBack" data-id="' + d.id + '">Send back</button><button class="btn primary" type="submit">Publish</button>' : '<button type="button" class="btn" data-act="closeModal">Close</button>') + '</span></div></form>', 'wide');
};
FORM.shPublish = async (d, form) => {
  const body = {}; if (d.title != null) body.data = { title: d.title, body: d.body };
  const r = await api('POST', '/api/shadow/drafts/' + form.dataset.id + '/publish', body);
  closeModal(); toast('Published.', r.link ? { label: 'Open', fn: () => { location.hash = r.link; } } : undefined); route();
};
ACT.shSendBack = async (b) => {
  const c = (b.closest('form').querySelector('[name=comment]') || {}).value || '';
  try { await api('POST', '/api/shadow/drafts/' + b.dataset.id + '/send-back', { comment: c }); } catch (e) { return toast(e.message); }
  closeModal(); toast('Sent back. They’ll see your note on their Home.'); route();
};
ACT.shDraftDel = async (b) => {
  const id = b.dataset.id; try { await api('DELETE', '/api/shadow/drafts/' + id); } catch (e) { return toast(e.message); }
  closeModal(); route(); toast('Draft deleted.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/shadow/drafts/' + id + '/restore'); route(); } catch (e) { toast(e.message); } } });
};

// ---------- Home ----------
// Needs your attention: for the manager, drafts to review, practice 1x1s waiting and shadowing that ends soon; for the shadow, drafts sent back
async function homeRows() {
  const out = [];
  if (S.me.role === 'manager') {
    const r = await api('GET', '/api/shadow/review');
    for (const d of r.drafts) out.push(d.kind === 'schedule'
      ? { icon: 'learn', text: '<b>' + esc(d.by) + '</b> planned the week of ' + dayTxt(d.week) + ' for you to check and publish', acts: '<a class="btn sm" href="#/schedule/' + d.team + '/' + d.week + '">Open schedule</a>', team: d.teamName }
      : { icon: 'learn', text: '<b>' + esc(d.by) + '</b> sent ' + esc(draftTitle(d).replace(/^./, (c) => c.toLowerCase())) + ' to review', acts: '<button class="btn sm primary" data-act="shDraft" data-id="' + d.id + '">Review</button>', team: d.teamName });
    for (const p of r.practice || []) out.push({ icon: 'learn', text: '<b>' + esc(p.by) + '</b> sent a practice 1x1 for your feedback', acts: '<a class="btn sm primary" href="#/oneones/practice/' + p.id + '">Read</a>' });
    for (const e of r.ending) out.push({ icon: 'learn', text: '<b>' + esc(e.name) + '</b>’s shadowing ends ' + dayTxt(e.ends), acts: '<button class="btn sm" data-act="shSetup" data-team="' + e.team + '" data-user="' + e.userId + '">Change</button>' });
  }
  if (S.me.role === 'agent') {   // your manager asked you to let their shadow help with your 1x1s
    const r = await api('GET', '/api/oneones/asks').catch(() => ({ asks: [] }));
    for (const a of r.asks) out.push({ icon: 'learn', text: '<b>' + esc(first(a.by)) + '</b> asked if <b>' + esc(a.shadow) + '</b> can help with your 1x1s<span class="aprep">It’s your choice. Nobody gets in unless you say so.</span>', acts: '<a class="btn sm primary" href="#/oneones">Answer</a>' });
  }
  return out;
}
// the shadow's own card: what they've been given, their drafts, feedback, and 1x1s teammates opened to them
async function homeCard() {
  if (!S.me.shadow) return null;
  const r = await api('GET', '/api/shadow/mine'); if (!r.shadow) return null;
  const sh = r.shadow, mods = Object.entries(sh.mods), name = (id) => ({ notes: 'Team notes', dnotes: 'Department notes', bulletin: 'Bulletin', schedules: 'Schedules', metrics: 'Agent metrics', today: 'Today board', attendance: 'Team overview', checklist: 'New-agent checklists', builds: 'Website builds', crosstrain: 'Crosstrain Matrix', oneones: '1x1s', practice: 'Practice 1x1s' }[id] || id);
  const link = { notes: '#/team-notes', dnotes: '#/dept-notes', bulletin: '#/bulletin', schedules: '#/schedule', metrics: '#/metrics', today: '#/today', attendance: '#/attendance', builds: '#/builds', crosstrain: '#/crosstrain', practice: '#/oneones', oneones: '#/oneones' };
  const fb = (r.practice && r.practice.feedback) || [];
  const html = '<section class="card pad dash shcard"><div class="between"><h2>Shadow tasks</h2><span class="muted" style="font-size:12px">' + (sh.ends ? 'Until ' + dayTxt(sh.ends) : 'Helping ' + esc(first(sh.manager) || 'your manager')) + '</span></div>' +
    '<p class="sub" style="font-size:13px;margin:2px 0 8px">You’re helping ' + esc(sh.manager || 'your manager') + ' run <b>' + esc(sh.teamName) + '</b>. What you write is labeled “shadow”.</p>' +
    '<div class="shmods">' + mods.map(([k, v]) => (link[k] ? '<a class="shmod" href="' + link[k] + '">' : '<span class="shmod">') + '<b>' + esc(name(k)) + '</b> ' + (k === 'oneones' || k === 'practice' ? '' : v.level === 'write' ? (v.drafts ? 'Drafts' : 'Read-write') : 'Read') + (link[k] ? '</a>' : '</span>')).join('') + '</div>' +
    (r.drafts.length ? '<div class="list" style="margin-top:8px">' + r.drafts.slice(0, 6).map((d) => '<div class="between shact"><span>' + esc(draftTitle(d)) + ' <span class="pill ' + PILL[d.state][0] + '">' + PILL[d.state][1] + '</span>' + (d.comment ? '<span class="aprep">' + esc(first(d.decidedBy)) + ': ' + esc(d.comment) + '</span>' : '') + '</span>' +
      (d.kind === 'schedule' ? '' : '<button class="btn sm ghost" data-act="shDraft" data-id="' + d.id + '">Open</button>') + '</div>').join('') + '</div>' : '') +
    (fb.length ? '<div class="list" style="margin-top:8px">' + fb.slice(0, 3).map((p) => '<a class="arow" href="#/oneones/practice/' + p.id + '"><span class="atext"><b>Feedback on your practice 1x1</b>' + (p.about ? ' about ' + esc(p.about) : '') + '<span class="aprep">' + esc(p.feedback.slice(0, 140)) + '</span></span></a>').join('') + '</div>' : '') +
    ((r.grants || []).length ? '<p class="sub" style="font-size:13px;margin:8px 0 0">' + r.grants.map((g) => '<a href="#/oneones/' + g.thread + '">' + esc(first(g.name)) + '</a> until ' + dayTxt(g.ends)).join(', ') + ' let you help with their 1x1s.</p>' : '') +
    '</section>';
  return html;
}

// ---------- 1x1s: the agent lets a shadow help; the shadow's list of 1x1s they help with; Practice ----------
async function oneOnesPaint(M) {
  const box = $('#ooShadow'); if (!box) return;
  const offers = await Promise.all((M.threads || []).map((t) => api('GET', '/api/oneones/' + t.id + '/shadow').then((r) => ({ t, r })).catch(() => null)));
  const L = await api('GET', '/api/oneones').catch(() => ({ threads: [] })), helping = L.threads.filter((x) => x.role === 'shadow');
  const parts = [];
  for (const o of offers.filter((x) => x && x.r.offer.length)) {
    const days = o.r.days || [1, 7, 14, 30], DL = { 1: '1 day', 7: '1 week', 14: '2 weeks', 30: '30 days' };
    parts.push(o.r.offer.map((p) => { const g = o.r.grants.find((x) => x.shadow.id === p.id);
      return g ? '<div class="between shact"><span>' + ic('learn') + ' <b>' + esc(p.name) + '</b> can read and write in your 1x1 with ' + esc(o.t.with.name) + ' until ' + nice(new Date(g.until)) + '.</span><button class="btn sm" data-act="shGrantStop" data-t="' + o.t.id + '" data-g="' + g.id + '" data-name="' + esc(p.name) + '">Stop</button></div>'
        : '<form class="between shact" data-form="shGrant" data-t="' + o.t.id + '" data-s="' + p.id + '" data-name="' + esc(p.name) + '"><span>' + ic('learn') + ' <b>' + esc(first(p.by || o.t.with.name)) + '</b> asked if <b>' + esc(p.name) + '</b>, who is shadowing them, can read and write in your 1x1s for a while. It’s your choice, and you can stop it any time.</span>' +
          '<span class="row" style="gap:6px;flex:none"><label class="sr" for="shD' + p.id + '">For how long</label><select id="shD' + p.id + '" name="days" style="height:32px">' + days.map((d) => '<option value="' + d + '"' + (d === 7 ? ' selected' : '') + '>' + DL[d] + '</option>').join('') + '</select><button class="btn sm primary" type="submit">Let ' + esc(first(p.name)) + ' help</button><button class="btn sm" type="button" data-act="shGrantNo" data-t="' + o.t.id + '" data-s="' + p.id + '">No thanks</button></span></form>'; }).join(''));
  }
  const pr = shMod('practice') ? await api('GET', '/api/practice').catch(() => null) : null;
  box.innerHTML = (parts.length ? '<section class="card pad"><h3 style="margin:0 0 4px">Help with your 1x1s</h3>' + parts.join('') + '</section>' : '') +
    (helping.length || pr ? '<section class="card pad"><div class="between" style="align-items:baseline"><h3 style="margin:0">' + ic('learn') + ' Shadowing</h3>' + (pr ? '<a class="btn sm" href="#/oneones/practice">Practice 1x1s' + (pr.practice.some((x) => x.newFeedback) ? ' <span class="nbadge">' + pr.practice.filter((x) => x.newFeedback).length + '</span>' : '') + '</a>' : '') + '</div>' +
      (helping.length ? '<div class="list" style="margin-top:8px">' + helping.map((h) => '<a class="between shact" href="#/oneones/' + h.id + '" style="text-decoration:none;color:inherit"><span><b>' + esc(h.with.name) + '</b> let you help with their 1x1' + (h.unread ? ' <span class="nbadge">' + h.unread + '</span>' : '') + '</span><span class="muted">until ' + nice(new Date(h.until)) + '</span></a>').join('') + '</div>'
        : '<p class="sub" style="font-size:13px;margin:4px 0 0">Practice writing 1x1s and send them to ' + esc((pr && pr.manager) || 'your manager') + ' for feedback.</p>') + '</section>' : '');
}
ACT.shGrantNo = async (b) => { try { await api('POST', '/api/oneones/' + b.dataset.t + '/shadow/decline', { shadowId: +b.dataset.s }); toast('Okay. Nobody was let in.'); route(); } catch (e) { toast(e.message); } };
// the manager, in their 1x1 with an agent: ask the agent to let a shadow help, and see where that stands
async function askPaint(threadId, agentName) {
  const r = await api('GET', '/api/oneones/' + threadId + '/shadow-ask'), box = $('#ooAsk'); if (!box) return;
  const who = esc(first(agentName));
  box.innerHTML = r.shadows.length ? '<section class="card pad shask">' + r.shadows.map((x) => { const at = ' data-t="' + threadId + '" data-s="' + x.id + '" data-name="' + esc(x.name) + '"';
    return '<div class="between shact"><span>' + ic('learn') + ' ' + (x.state === 'in' ? who + ' lets <b>' + esc(x.name) + '</b> help with this 1x1 until ' + nice(new Date(x.until)) + '.'
      : x.state === 'asked' ? 'You asked ' + who + ' to let <b>' + esc(x.name) + '</b> help with this 1x1. Waiting for their answer (asked ' + when(x.at).replace(/^(Today|Yesterday)/, (m) => m.toLowerCase()) + ').'
      : x.state === 'no' ? who + ' said no to letting <b>' + esc(x.name) + '</b> help.' + (x.again ? ' You can ask again ' + nice(new Date(x.again)) + '.' : '')
      : '<b>' + esc(x.name) + '</b> is shadowing you. They only get into this 1x1 if ' + who + ' agrees.') + '</span>' +
      (x.state === 'asked' ? '<button class="btn sm" data-act="shAskOff"' + at + '>Withdraw</button>' : x.canAsk ? '<button class="btn sm primary" data-act="shAsk"' + at + '>Ask ' + who + '</button>' : '') + '</div>'; }).join('') + '</section>' : '';
}
ACT.shAsk = async (b) => { try { await api('POST', '/api/oneones/' + b.dataset.t + '/shadow-ask', { shadowId: +b.dataset.s }); toast('Asked. They’ll see it on Home and in their 1x1s.'); route(); } catch (e) { toast(e.message); } };
ACT.shAskOff = async (b) => { try { await api('POST', '/api/oneones/' + b.dataset.t + '/shadow-ask', { shadowId: +b.dataset.s, withdraw: true }); toast('Request withdrawn.'); route(); } catch (e) { toast(e.message); } };
FORM.shGrant = async (d, f) => {
  await api('POST', '/api/oneones/' + f.dataset.t + '/shadow', { shadowId: +f.dataset.s, days: +d.days });
  toast(first(f.dataset.name) + ' can help with your 1x1s now.'); route();
};
ACT.shGrantStop = async (b) => {
  const t = b.dataset.t, g = b.dataset.g;
  try { await api('POST', '/api/oneones/' + t + '/shadow/stop', { grantId: +g }); } catch (e) { return toast(e.message); }
  route(); toast(first(b.dataset.name) + ' can’t open your 1x1s any more.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/oneones/' + t + '/shadow/stop', { grantId: +g, undo: true }); route(); } catch (e) { toast(e.message); } } });
};

// Practice 1x1s: a mode in the shadow's 1x1s tab (#/oneones/practice), and the manager's feedback (#/oneones/practice/<id>)
const PR = { cur: null };
async function viewPractice(id) {
  const head = (sub, back) => '<a href="' + (back || '#/oneones') + '" class="noprint" style="font-size:13px;text-decoration:none">← ' + (back ? 'Practice 1x1s' : '1x1s') + '</a><header class="between"><div><h1>Practice 1x1s' + helpLink('manager-shadow') + '</h1><p class="sub">' + sub + '</p></div></header>';
  if (!id) {
    const r = await api('GET', '/api/practice');
    return shell('oneones', head('Practice writing 1x1s: goals, wins, things to work on, follow-ups. Only you see them, until you send one to ' + esc(r.manager || 'your manager') + ' for feedback. The teammate you write about never sees it.') +
      (r.can ? '<div class="row noprint" style="margin-bottom:12px"><a class="btn primary" href="#/oneones/practice/new">' + ic('pencil') + ' New practice 1x1</a></div>' : '') +
      (r.practice.length ? '<section class="card">' + r.practice.map((p) => '<a class="wbrow" href="#/oneones/practice/' + p.id + '" style="text-decoration:none;color:inherit"><div class="wbmain"><b>' + esc(p.title || (p.about ? 'About ' + p.about : 'A made-up situation')) + '</b><span class="sub">' + esc(p.snip || '') + '</span></div><div class="wbside">' +
        (p.newFeedback ? '<span class="pill ok">New feedback</span>' : p.feedback ? '<span class="pill">Feedback</span>' : p.submitted ? '<span class="pill">Sent for feedback</span>' : '<span class="pill">Draft</span>') + '<span class="muted">' + when(p.at) + '</span></div></a>').join('') + '</section>'
        : '<div class="card pad emptyc"><span class="emptyart">' + ic('learn') + '</span><p class="sub">' + (r.can ? 'No practice 1x1s yet. Start one about a made-up situation or a teammate.' : 'Practice 1x1s are on while your manager has them on for you.') + '</p></div>'));
  }
  const isNew = id === 'new', r = isNew ? { practice: { title: '', html: '', aboutId: null }, mine: true, canEdit: true, teammates: (await api('GET', '/api/practice')).teammates } : await api('GET', '/api/practice/' + id), p = r.practice;
  PR.cur = isNew ? null : p.id;
  if (r.lead) {   // the manager reading a practice 1x1 sent to them
    shell('oneones', '<a href="#/home" class="noprint" style="font-size:13px;text-decoration:none">← Home</a><header><h1>Practice 1x1 from ' + esc(p.by) + '</h1><p class="sub">' + esc(p.about ? 'About ' + p.about + ' (they never see this)' : 'A made-up situation') + ' · sent ' + when(p.submitted) + '</p></header>' +
      '<section class="card pad">' + (p.title ? '<h2>' + esc(p.title) + '</h2>' : '') + '<div class="rich">' + p.html + '</div></section>' + (p.care ? careBlock(p.care, 'p' + p.id, false) : '') +
      '<form class="card pad" data-form="prFeedback"><label class="f">Your feedback for ' + esc(first(p.by)) + '<textarea name="feedback" class="ta" rows="5" maxlength="4000" placeholder="What worked, what to try next time">' + esc(p.feedback || '') + '</textarea></label><div class="err"></div><div class="row end"><button class="btn primary">' + (p.feedback ? 'Update feedback' : 'Send feedback') + '</button></div></form>');
    return;
  }
  const ed = r.canEdit;
  shell('oneones', head(isNew ? 'Write it the way you would a real 1x1. Save as you go, then send it for feedback.' : (p.submitted ? 'Sent for feedback ' + when(p.submitted) + '.' : 'A draft. Only you see it.'), '#/oneones/practice') +
    (p.feedback ? '<section class="card pad shfb"><h3 style="margin:0 0 4px">' + ic('chat') + ' Feedback from ' + esc(p.feedbackBy || 'your manager') + ' <span class="muted" style="font-weight:400;font-size:13px">' + when(p.feedbackAt) + '</span></h3><div>' + esc(p.feedback).replace(/\n/g, '<br>') + '</div></section>' : '') +
    (ed ? '<form class="card pad" data-form="prSave"><div class="grid2" style="gap:10px"><label class="f">Title (optional)<input name="title" maxlength="120" value="' + esc(p.title || '') + '" placeholder="Weekly check-in"></label>' +
        '<label class="f">About<select name="aboutId" data-change="prAbout"><option value="">A made-up situation</option>' + (r.teammates || []).map((x) => '<option value="' + x.id + '"' + (x.id === p.aboutId ? ' selected' : '') + '>' + esc(x.name) + ' (they never see this)</option>').join('') + '</select></label></div>' +
        editorHtml('prEd', { label: 'Practice 1x1', placeholder: 'Goals, wins, things to work on, follow-ups…', pills: true, tables: true, nums: true, care: {} }) + '<div class="err"></div>' +
        '<div class="row" style="justify-content:space-between;margin-top:12px"><span><button type="button" class="btn danger prsaved" data-act="prDel"' + (isNew ? ' hidden' : '') + '>Delete</button></span><span class="row" style="gap:8px"><button class="btn" type="submit">Save</button><button type="button" class="btn primary prsaved" data-act="prSubmit"' + (isNew ? ' hidden' : '') + '>' + (p.submitted ? 'Send again for feedback' : 'Send for feedback') + '</button></span></div></form><div id="prCare"></div>'
      : '<section class="card pad">' + (p.title ? '<h2>' + esc(p.title) + '</h2>' : '') + '<div class="rich">' + p.html + '</div></section>' + (p.care ? careBlock(p.care, 'p' + p.id, false) : '')));
  if (ed) { mountEditor('prEd', { html: p.html || '', tables: true }); practiceCare(p.care || null); weekNumsFill('prEd', p.aboutId ? 'user=' + p.aboutId : ''); }
}
// the practice CARE review under the editor (redrawn after it's saved or removed, without touching what's being typed)
async function practiceCare(c) {
  if (!$('#prCare')) return;
  if (c === undefined) { if (!PR.cur) return; try { c = (await api('GET', '/api/practice/' + PR.cur)).practice.care; } catch { return; } }
  if ($('#prCare')) $('#prCare').innerHTML = c ? careBlock(c, 'p' + PR.cur, true) : '';
}
const prBody = () => { const d = Object.fromEntries(new FormData(document.querySelector('[data-form=prSave]'))); return { title: d.title, aboutId: d.aboutId ? +d.aboutId : null, html: editorValue('prEd') }; };
// a CARE review belongs to a saved practice 1x1: a new one is saved first, quietly, and the page stays as it is
async function practiceId() {
  if (PR.cur) return PR.cur;
  try { PR.cur = (await api('POST', '/api/practice', prBody())).id; } catch (e) { toast(e.message); return null; }
  history.replaceState(null, '', '#/oneones/practice/' + PR.cur); document.querySelectorAll('.prsaved').forEach((x) => { x.hidden = false; });
  return PR.cur;
}
// the Week's numbers menu follows who the practice is about (their numbers, when you have Agent metrics)
CHANGE.prAbout = (el) => weekNumsFill('prEd', el.value ? 'user=' + el.value : '');
FORM.prSave = async (d) => {
  const body = prBody();
  if (PR.cur) { await api('PUT', '/api/practice/' + PR.cur, body); toast('Saved.'); } else { const r = await api('POST', '/api/practice', body); toast('Saved. Send it for feedback when it’s ready.'); location.hash = '#/oneones/practice/' + r.id; }
};
ACT.prSubmit = async () => {
  const f = document.querySelector('[data-form=prSave]'), d = Object.fromEntries(new FormData(f));
  try { await api('PUT', '/api/practice/' + PR.cur, { title: d.title, aboutId: d.aboutId ? +d.aboutId : null, html: editorValue('prEd') }); await api('POST', '/api/practice/' + PR.cur + '/submit'); } catch (e) { return toast(e.message); }
  toast('Sent for feedback. It’s on your manager’s Home.'); route();
};
ACT.prDel = async () => {
  const id = PR.cur; try { await api('DELETE', '/api/practice/' + id); } catch (e) { return toast(e.message); }
  location.hash = '#/oneones/practice'; toast('Practice 1x1 deleted.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/practice/' + id + '/restore'); location.hash = '#/oneones/practice/' + id; } catch (e) { toast(e.message); } } });
};
FORM.prFeedback = async (d) => { await api('POST', '/api/practice/' + PR.cur + '/feedback', { feedback: d.feedback }); toast('Feedback sent. It’s on their Home.'); route(); };

window.CDSHADOW = { personPaint, homeRows, homeCard, oneOnesPaint, askPaint, viewPractice, practiceCare, practiceId };
})();
