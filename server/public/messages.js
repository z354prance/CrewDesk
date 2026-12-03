'use strict';
// Messages (department-wide chat): the Messages page (chats on the left, the open chat on the right), the sidebar badge and the
// live stream. There's no Home card: the badge is the notice. The server (server/messages.js) decides who sees what; this page shows what it's given.
// Live: one event stream while the tab is in use; after sleep, a dropped connection or a hidden tab it catches up with
// /changes?since=, so nothing is missed or shown twice. Messages show the moment they're sent and are matched up after.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, S, helpLink, av } = window.CD;
const M = { on: false, convs: [], unread: 0, mentions: 0, at: null, attach: [], jump: null, cur: null, d: null, rev: 0, es: null, hello: false, pend: [], firstUnread: null, pinsOpen: false, editing: null, find: '', loadingOld: false, hideT: null, pollT: null, listT: null, readT: null, pick: null };
const onPage = () => !!$('#mgChat');
const DRAFT = (id) => 'cd.msgdraft.' + (S.me ? S.me.id : 0) + '.' + id;

// ---------- times: "2pm", "Yesterday", "Mon, Nov 2" in the person's own zone ----------
const tm = (t) => { const d = zd(t), h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };
const dayOf = (t) => { const d = zd(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const dayLabel = (t) => { const d = dayOf(t), td = todayD(); return +d === +td ? 'Today' : +d === +addDays(td, -1) ? 'Yesterday' : nice(d); };
const listTime = (t) => { const d = dayOf(t), td = todayD(); return +d === +td ? tm(t) : +d === +addDays(td, -1) ? 'Yesterday' : d > addDays(td, -7) ? WD[d.getDay()].slice(0, 3) : MON[d.getMonth()] + ' ' + d.getDate(); };
// links in a message open in a new tab; everything else is plain text
function linkify(text) {
  const re = /\bhttps?:\/\/[^\s<>"']+/g; let out = '', at = 0, m;
  while ((m = re.exec(text))) { let u = m[0]; const trail = (u.match(/[.,!?;:)\]]+$/) || [''])[0]; if (trail) u = u.slice(0, -trail.length);
    out += esc(text.slice(at, m.index)) + '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + '</a>'; at = m.index + u.length; }
  return out + esc(text.slice(at));
}
const dot = (s) => (s && s.color ? '<span class="stdot" style="--st:' + esc(s.color) + '" title="' + esc(s.name) + '" aria-hidden="true"></span>' : '');
const otherOf = (c) => (c && c.kind === 'direct' ? c.members.find((p) => !p.me) : null);
const convAv = (c, cls) => { const o = otherOf(c); return o ? av(o.name, cls, o.id) : c.kind === 'direct' ? av(S.me.name, cls, S.me.id) : '<span class="av mggrp' + (c.kind === 'team' ? ' mgteam' : '') + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + ic(c.kind === 'team' ? 'teams' : 'users') + '</span>'; };
// a message's text: links open in a new tab, and @mentions stand out (yours most of all)
function richText(m) {
  const toks = (m.mentions || []).map((x) => ({ t: x.token.toLowerCase(), me: x.id === S.me.id })).sort((a, b) => b.t.length - a.t.length);
  if (!toks.length) return linkify(m.body);
  const re = /\bhttps?:\/\/[^\s<>"']+/g, body = m.body; let out = '', at = 0, u;
  const plain = (txt) => { let o = '', i = 0; const low = txt.toLowerCase();
    while (i < txt.length) { const k = toks.find((x) => low.startsWith(x.t, i) && !(i && /[\p{L}\p{N}_]/u.test(txt[i - 1]))); if (k) { o += '<span class="mgat' + (k.me ? ' me' : '') + '">' + esc(txt.slice(i, i + k.t.length)) + '</span>'; i += k.t.length; } else { o += esc(txt[i]); i++; } }
    return o; };
  while ((u = re.exec(body))) { let x = u[0]; const tr = (x.match(/[.,!?;:)\]]+$/) || [''])[0]; if (tr) x = x.slice(0, -tr.length); out += plain(body.slice(at, u.index)) + '<a href="' + esc(x) + '" target="_blank" rel="noopener noreferrer">' + esc(x) + '</a>'; at = u.index + x.length; }
  return out + plain(body.slice(at));
}
// reactions: a few icons (no emoji in the interface)
const REACT = [['like', 'thumb', 'Thumbs up'], ['check', 'checkc', 'Done'], ['thanks', 'heart', 'Thanks'], ['laugh', 'smile', 'Ha'], ['eyes', 'eye', 'Looking'], ['party', 'sparkle', 'Nice']];
const fileChip = (f) => (f.hidden ? '<span class="mgfile off" title="It’s in Files, somewhere you can’t open">' + ic('clip') + ' A file you can’t open</span>'
  : '<a class="mgfile" href="/api/files/node/' + (+f.id) + '/download' + (f.inline ? '?inline=1' : '') + '" target="_blank" rel="noopener">' + ic('clip') + ' ' + esc(f.name) + '</a>');
const mentionsMe = (m) => (m.mentions || []).some((x) => x.id === S.me.id);

// ---------- the badge and the list ----------
function setUnread(n, at) { M.unread = n; if (at !== undefined) M.mentions = at; S.nav.unread.msg = n; S.nav.unread.msgAt = M.mentions; if (typeof paintBadges === 'function') paintBadges(); }
async function load() {   // from loadNav: is Messages on for me, and how many are unread
  try { const r = await api('GET', '/api/messages/unread'); M.on = !!r.on; M.off = !!r.off; setUnread(r.unread || 0, r.mentions || 0); } catch { M.on = false; }
  if (M.on) connect(); else stop();
  return M.on;
}
async function refreshList() {
  try { const r = await api('GET', '/api/messages'); M.on = r.on; M.off = !!r.off; M.convs = r.convs; M.rev = Math.max(M.rev, r.rev || 0); setUnread(r.unread, r.mentions || 0); if (onPage()) paintList(); }
  catch {}
}
const soonList = () => { clearTimeout(M.listT); M.listT = setTimeout(refreshList, 250); };
function convRow(c) {
  const last = c.last ? (c.last.sys ? c.last.body : (c.last.mine ? 'You: ' : c.kind !== 'direct' && c.last.by ? c.last.by.split(' ')[0] + ': ' : '') + c.last.body) : (c.kind === 'direct' ? 'Say hello' : 'No messages yet');
  const o = otherOf(c);
  return '<a class="mgrow' + (c.id === M.cur ? ' on' : '') + (c.unread && !c.muted ? ' unread' : '') + (c.muted ? ' muted' : '') + '" href="#/messages/' + c.id + '"' + (c.id === M.cur ? ' aria-current="page"' : '') + '>' + (o && o.status && o.status.color ? '<span class="avring" style="--st:' + esc(o.status.color) + '">' + convAv(c, 'mgav') + '</span>' : convAv(c, 'mgav')) +
    '<span class="mgrtext"><span class="mgrtop"><b>' + (o ? dot(o.status) : '') + esc(c.name) + (c.muted ? ' <span class="mgmuted" title="Muted">' + ic('belloff') + '</span>' : '') + '</b><time>' + (c.last ? listTime(c.last.at) : '') + '</time></span><span class="mgrlast">' + esc(last) + '</span></span>' +
    (c.mentions ? '<span class="nbadge at" title="You’re mentioned">@' + (c.mentions > 1 ? c.mentions : '') + '</span>' : '') + (c.unread ? '<span class="nbadge' + (c.muted ? ' mute' : '') + '">' + c.unread + '</span>' : '') + '</a>';
}
function paintList() {
  const box = $('#mgConvs'); if (!box) return;
  const f = M.find.trim().toLowerCase(), list = f ? M.convs.filter((c) => c.name.toLowerCase().includes(f) || c.members.some((p) => p.name.toLowerCase().includes(f))) : M.convs;
  const top = box.scrollTop;
  const teams = list.filter((c) => c.kind === 'team'), chats = list.filter((c) => c.kind !== 'team');
  const html = list.length ? (teams.length ? '<p class="mgsec">Team channels</p>' + teams.map(convRow).join('') + '<p class="mgsec">Chats</p>' : '') + (chats.length ? chats.map(convRow).join('') : teams.length ? '<p class="sub mgnone">No chats yet. Click <b>New message</b> to start one.</p>' : '') : '<p class="sub mgnone">' + (f ? 'No chats match “' + esc(M.find.trim()) + '”.' : 'No chats yet. Click <b>New message</b> to start one.') + '</p>';
  if (M.listBox === box && M.listHtml === html) return;   // nothing changed: leave it alone (no flicker)
  box.innerHTML = html; M.listBox = box; M.listHtml = html;
  box.scrollTop = top;
}

// ---------- the page ----------
async function viewMessages(id) {
  if (!M.on) await load();
  if (!M.on) return shell('messages', '<h1>Messages</h1><div class="card pad emptyc"><span class="emptyart">' + ic('chat') + '</span><p class="sub">' + (M.off ? 'Messages is turned off for everyone right now. Your chats are kept and come back when an admin turns it on again.' : isMgr() ? 'You don’t run a team yet, so there’s nobody to message.' : 'You’re not on a team yet. Once a manager adds you, you can message anyone in your department.') + '</p></div>');
  const was = M.cur; M.cur = id ? +id : null;
  if (was !== M.cur) { M.d = null; M.pend = []; M.editing = null; M.pinsOpen = false; }
  await refreshList();
  shell('messages', '<div class="mgwrap card' + (M.cur ? ' hasconv' : '') + '"><aside class="mglist" aria-label="Chats"><div class="mglhead"><h1>Messages' + helpLink('messages') + ' <span id="mgConnection" class="mgconn" role="status"></span></h1><button class="btn sm primary" data-act="mgNew" title="New message" aria-label="New message">' + ic('pencil') + '<span class="mgbl"> New message</span></button></div>' +
    '<input type="search" class="mgfind" id="mgFind" placeholder="Find a chat" aria-label="Find a chat" value="' + esc(M.find) + '" autocomplete="off"><div class="mgconvs" id="mgConvs"></div></aside>' +
    '<section class="mgchat" id="mgChat" aria-label="Chat"></section></div>');
  paintConnection(); paintList();
  if (!M.cur) { paintChat(); return; }
  try { await openConv(M.cur); }
  catch (e) { M.cur = null; M.d = null; paintChat(); toast(e.status === 403 ? 'You’re not in that chat.' : e.message); history.replaceState(null, '', '#/messages'); }
}
async function openConv(id) {
  const d = await api('GET', '/api/messages/convs/' + id); if (M.cur !== id) return;
  M.d = d; M.rev = Math.max(M.rev, d.rev);
  // the "New" line sits above the first message that came in since you last read, and stays there while the chat is open
  M.openRead = d.conv.readId; const fu = d.messages.find((m) => m.id > d.conv.readId && !m.mine && m.kind === 'text'); M.firstUnread = fu ? fu.id : null;
  paintChat();
  const el = M.firstUnread && $('#mgUnread'), sc = $('#mgScroll');
  if (el && sc) sc.scrollTop = Math.max(0, el.offsetTop - 60); else toBottom();
  if (M.jump) {   // from Search: scroll back to that message, loading older ones if it's further up
    const want = M.jump; M.jump = null;
    for (let i = 0; i < 20 && !$('#mg' + want) && M.d && M.d.more; i++) await loadOlder();
    const t = $('#mg' + want); if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1800); } else toast('That message isn’t here any more.');
  }
  const ta = $('#mgText'); if (ta) { ta.value = lsGet(DRAFT(id), ''); grow(ta); ta.focus(); }
  markRead(); laterLoad(id);
}
// ---------- send later: messages waiting for their time (only their writer sees them) ----------
const pad2 = (n) => String(n).padStart(2, '0'), localDT = (ms) => { const x = new Date(ms); return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate()) + 'T' + pad2(x.getHours()) + ':' + pad2(x.getMinutes()); };
async function laterLoad(id) { try { const r = await api('GET', '/api/messages/convs/' + id + '/later'); if (M.cur === id) laterPaint(r.later); } catch { /* none */ } }
function laterPaint(list) {
  M.later = list || []; const bar = $('#mgLaterBar'); if (!bar) return; bar.hidden = !M.later.length;
  bar.innerHTML = M.later.map((l) => '<div class="mglrow">' + ic('calendar') + '<span><b>Sends ' + esc(dayLabel(l.at) + ' at ' + tm(l.at)) + ':</b> ' + esc(l.body.length > 80 ? l.body.slice(0, 80) + '…' : l.body || (l.files + ' file' + (l.files === 1 ? '' : 's'))) + '</span><button type="button" class="linkbtn" data-act="mgLaterCancel" data-id="' + l.id + '">Cancel</button></div>').join('');
}
ACT.mgLater = () => {
  const ta = $('#mgText'), text = (ta.value || '').trim(); if (!text && !M.attach.length) return toast('Write the message first, then pick when it goes.');
  const soon = new Date(Date.now() + 60 * 60e3); soon.setMinutes(0, 0, 0);
  modal('<h2>Send later</h2><p class="sub">It goes out at that time as if you sent it then. Until it does, only you see it, here under the box.</p><form data-form="mgLaterSave"><label class="f">When<input type="datetime-local" name="at" required value="' + localDT(soon.getTime()) + '"></label><div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Schedule it</button></div></form>');
};
FORM.mgLaterSave = async (d) => {
  const ta = $('#mgText'), conv = M.d.conv.id, at = new Date(d.at).getTime();
  const r = await api('POST', '/api/messages/convs/' + conv + '/later', { body: (ta.value || '').trim(), files: M.attach.map((f) => f.id), at });
  closeModal(); ta.value = ''; grow(ta); lsSet(DRAFT(conv), ''); M.attach = []; paintAttach(); laterPaint(r.later); toast('It sends ' + dayLabel(at) + ' at ' + tm(at) + '.');
};
ACT.mgLaterCancel = async (b) => {
  try { const r = await api('DELETE', '/api/messages/later/' + b.dataset.id); laterPaint(r.later); const ta = $('#mgText'); if (ta && !ta.value.trim()) { ta.value = r.body; grow(ta); ta.focus(); } toast('Cancelled. The message is back in the box.'); } catch (e) { toast(e.message); }
};
function paintChat() {
  const box = $('#mgChat'); if (!box) return;
  if (!M.cur || !M.d) { box.innerHTML = M.cur ? '<div class="mgempty"><p class="sub">Loading…</p></div>' : '<div class="mgempty emptyc"><span class="emptyart">' + ic('chat') + '</span><p class="sub">' + (M.convs.length ? 'Choose a chat on the left, or start a new one.' : 'Message anyone in your department. Start with <b>New message</b> and type a name.') + '</p><button class="btn primary" data-act="mgNew">New message</button></div>'; return; }
  const c = M.d.conv, o = otherOf(c), np = M.d.pins.length;
  const sub = o ? (o.status ? o.status.name : 'Direct message') : c.kind === 'team' ? 'Team channel · ' + c.members.length + ' people' : c.members.length + ' people: ' + c.members.map((p) => (p.me ? 'you' : p.name.split(' ')[0])).join(', ');
  box.innerHTML = '<header class="mghead"><a class="btn sm mgback" href="#/messages" title="All chats" aria-label="All chats">‹</a>' + convAv(c, 'mgav') + '<div class="mghname"><h2>' + (o ? dot(o.status) : '') + esc(c.name) + (c.muted ? ' <span class="mgmuted" title="Muted: new messages don’t add to your count">' + ic('belloff') + '</span>' : '') + '</h2><span class="sub">' + esc(sub) + '</span></div>' +
    '<span class="mghbtns"><button class="btn sm' + (M.pinsOpen ? ' on' : '') + '" data-act="mgPins" aria-pressed="' + M.pinsOpen + '" title="Pinned messages" aria-label="Pinned messages">' + ic('pin') + '<span class="mgbl"> Pinned</span>' + (np ? ' <span class="mgcount">' + np + '</span>' : '') + '</button><button class="btn sm" data-act="mgPeople" title="' + (c.kind === 'direct' ? 'Options' : 'People') + '" aria-label="' + (c.kind === 'direct' ? 'Options' : 'People') + '">' + ic('users') + '<span class="mgbl"> ' + (c.kind === 'direct' ? 'Options' : 'People') + '</span></button></span></header>' +
    '<div class="mgbodywrap"><div class="mgmain"><div class="mgscroll" id="mgScroll"><div class="mglistm" id="mgMsgs">' + msgsHtml() + '</div></div>' +
    '<button type="button" class="mgjump" id="mgJump" data-act="mgJump" hidden>New messages ↓</button>' +
    '<div class="mgattach" id="mgAttach"></div><form class="mgcompose" data-form="mgSend">' + (S.nav.files ? '<button type="button" class="btn mgclip" data-act="mgAttach" title="Attach from Files" aria-label="Attach from Files">' + ic('clip') + '</button>' : '') + '<textarea id="mgText" name="body" rows="1" maxlength="4000" placeholder="Message ' + esc(o ? o.name.split(' ')[0] : c.name) + '" aria-label="Write a message"></textarea><button type="button" class="btn mgclip" data-act="mgLater" title="Send later" aria-label="Send later">' + ic('calendar') + '</button><button class="btn primary" type="submit" aria-label="Send">Send</button></form><div class="mglater" id="mgLaterBar" hidden></div>' +
    '<div class="mgatpop" id="mgAtPop" role="listbox" hidden></div><p class="mghint">Enter sends · Shift+Enter for a new line · @ mentions someone · ↑ edits your last message</p></div>' + (M.pinsOpen ? pinsHtml() : '') + '</div>';
  const sc = $('#mgScroll'); sc.addEventListener('scroll', onScroll, { passive: true });
}
// ---------- messages ----------
function msgsHtml() {
  const d = M.d, list = d.messages.concat(M.pend); let out = d.more ? '<p class="mgolder sub" id="mgOlder">Loading older messages…</p>' : '<p class="mgstart sub">' + (d.conv.kind === 'team' ? 'This is the start of the ' + esc(d.conv.name) + ' channel, for you. Everyone on the team is here.' : d.conv.kind === 'group' ? 'This is the start of the group, for you.' : 'This is the start of your messages with ' + esc(d.conv.name) + '.') + ' Messages are kept 30 days unless they’re pinned.</p>';
  let prev = null;
  for (const m of list) {
    if (!prev || +dayOf(prev.at) !== +dayOf(m.at)) out += '<div class="mgday"><span>' + dayLabel(m.at) + '</span></div>';
    if (m.id && m.id === M.firstUnread) out += '<div class="mgnew" id="mgUnread"><span>New</span></div>';
    out += msgHtml(m, prev); prev = m;
  }
  return out;
}
function msgHtml(m, prev) {
  if (m.kind === 'sys') return '<div class="mgsys" data-id="' + m.id + '">' + esc(m.body) + ' · ' + tm(m.at) + '</div>';
  const cont = prev && prev.kind !== 'sys' && prev.by && m.by && prev.by.id === m.by.id && m.at - prev.at < 5 * 60e3 && +dayOf(prev.at) === +dayOf(m.at) && m.id !== M.firstUnread;
  const editing = M.editing && m.id && M.editing.id === m.id;
  const pinBtn = M.d.conv.canPin ? '<button type="button" data-act="mgPin" data-id="' + m.id + '" title="' + (m.pinned ? 'Unpin' : 'Pin') + '" aria-label="' + (m.pinned ? 'Unpin' : 'Pin') + '">' + ic('pin') + '</button>' : '';
  const acts = m.pending || m.failed ? '' : '<span class="mgacts" role="group" aria-label="Message actions"><button type="button" data-act="mgReactMenu" data-id="' + m.id + '" title="React" aria-label="React">' + ic('smile') + '</button>' + pinBtn +
    (m.mine ? '<button type="button" data-act="mgEdit" data-id="' + m.id + '" title="Edit" aria-label="Edit">' + ic('pencil') + '</button><button type="button" data-act="mgDel" data-id="' + m.id + '" title="Delete" aria-label="Delete">' + ic('close') + '</button>' : '') + '</span>';
  const body = editing ? '<form class="mgedit" data-form="mgEditSave" data-id="' + m.id + '"><textarea id="mgEditText" name="body" maxlength="4000" aria-label="Edit your message">' + esc(M.editing.text) + '</textarea><span class="row" style="gap:6px"><button class="btn sm primary" type="submit">Save</button><button type="button" class="btn sm" data-act="mgEditCancel">Cancel</button><span class="sub" style="font-size:12px">Enter saves · Esc cancels</span></span></form>'
    : (m.body ? '<div class="mgtext">' + richText(m) + (m.edited ? ' <span class="mgedited" title="Edited ' + esc(dayLabel(m.edited) + ' at ' + tm(m.edited)) + '">(edited)</span>' : '') + '</div>' : '') +
      ((m.files || []).length ? '<div class="mgfiles">' + m.files.map(fileChip).join('') + '</div>' : '') +
      ((m.reactions || []).length ? '<div class="mgreacts">' + m.reactions.map((r) => { const R = REACT.find((x) => x[0] === r.kind) || [r.kind, 'smile', r.kind]; return '<button type="button" class="mgreact' + (r.mine ? ' on' : '') + '" data-act="mgReact" data-id="' + m.id + '" data-k="' + r.kind + '" title="' + esc(R[2] + ': ' + r.names.join(', ')) + '" aria-pressed="' + r.mine + '">' + ic(R[1]) + '<b>' + r.count + '</b></button>'; }).join('') + '</div>' : '');
  return '<div class="mgmsg' + (cont ? ' cont' : '') + (m.mine ? ' mine' : '') + (m.pending ? ' pending' : '') + (m.failed ? ' failed' : '') + (m.pinned ? ' pinned' : '') + (!m.mine && mentionsMe(m) ? ' atme' : '') + '"' + (m.id ? ' data-id="' + m.id + '" id="mg' + m.id + '"' : ' data-nonce="' + esc(m.nonce) + '"') + '>' +
    (cont ? '<span class="mgside"><time>' + tm(m.at) + '</time></span>' : '<span class="mgside">' + av(m.by ? m.by.name : '?', 'sm', m.by && m.by.id) + '</span>') +
    '<div class="mgc">' + (cont ? '' : '<div class="mgwho"><b>' + esc(m.by ? m.by.name : 'Former coworker') + '</b><time>' + tm(m.at) + '</time>' + (m.pinned ? '<span class="mgpinned">' + ic('pin') + ' Pinned</span>' : '') + '</div>') +
    (cont && m.pinned ? '<span class="mgpinned">' + ic('pin') + ' Pinned</span>' : '') + body +
    (m.failed ? '<p class="mgfail">Not sent. ' + esc(m.failed) + ' <button type="button" class="linkbtn" data-act="mgRetry" data-nonce="' + esc(m.nonce) + '">Try again</button> · <button type="button" class="linkbtn danger" data-act="mgDrop" data-nonce="' + esc(m.nonce) + '">Remove</button></p>' : '') + '</div>' + (editing ? '' : acts) + '</div>';
}
const atBottom = () => { const sc = $('#mgScroll'); return !sc || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80; };
const toBottom = () => { const sc = $('#mgScroll'); if (sc) sc.scrollTop = sc.scrollHeight; const j = $('#mgJump'); if (j) j.hidden = true; };
// redraw the messages, keeping the scroll where it was (or at the bottom, if that's where you were)
function repaintMsgs(forceBottom) {
  const box = $('#mgMsgs'), sc = $('#mgScroll'); if (!box || !M.d) return;
  const stick = forceBottom || atBottom(), top = sc.scrollTop, editFocus = document.activeElement && document.activeElement.id === 'mgEditText';
  if (M.editing && $('#mgEditText')) M.editing.text = $('#mgEditText').value;
  box.innerHTML = msgsHtml();
  if (stick) toBottom(); else sc.scrollTop = top;
  if (editFocus) { const t = $('#mgEditText'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
}
// redraw the whole chat (its header changed: people, name, pins) without losing the scroll, the draft or an edit in progress
function repaintAll() {
  const sc = $('#mgScroll'), stick = atBottom(), top = sc ? sc.scrollTop : 0, ta = $('#mgText'), v = ta ? ta.value : null, focus = document.activeElement && document.activeElement.id;
  if (M.editing && $('#mgEditText')) M.editing.text = $('#mgEditText').value;
  paintChat();
  const t = $('#mgText'); if (t && v !== null) { t.value = v; grow(t); }
  const s2 = $('#mgScroll'); if (s2) { if (stick) toBottom(); else s2.scrollTop = top; }
  const f = focus && document.getElementById(focus); if (f && f.focus) f.focus();
}
function onScroll() {
  const sc = $('#mgScroll'); if (!sc || !M.d) return;
  if (atBottom()) { const j = $('#mgJump'); if (j) j.hidden = true; markRead(); }
  if (sc.scrollTop < 120 && M.d.more && !M.loadingOld) loadOlder();
}
async function loadOlder() {
  const d = M.d, first = d.messages[0]; if (!first) return;
  M.loadingOld = true;
  try {
    const r = await api('GET', '/api/messages/convs/' + d.conv.id + '?before=' + first.id); if (M.d !== d) return;
    const sc = $('#mgScroll'), h = sc.scrollHeight, have = new Set(d.messages.map((m) => m.id));
    d.messages = r.messages.filter((m) => !have.has(m.id)).concat(d.messages); d.more = r.more;
    const fu = d.messages.find((m) => m.id > (M.openRead || 0) && !m.mine && m.kind === 'text'); if (fu && M.firstUnread) M.firstUnread = fu.id;   // the "New" line moves up to the first one you hadn't read
    $('#mgMsgs').innerHTML = msgsHtml(); sc.scrollTop += sc.scrollHeight - h;
  } catch {} finally { M.loadingOld = false; }
}
ACT.mgJump = () => { toBottom(); markRead(); };
// read up to the newest message while the chat is open, the tab is in front and you're at the bottom
function markRead() {
  clearTimeout(M.readT); M.readT = setTimeout(async () => {
    if (!M.d || !onPage() || document.visibilityState !== 'visible' || !atBottom()) return;
    const c = M.d.conv, last = M.d.messages.length ? M.d.messages[M.d.messages.length - 1].id : 0;
    if (last <= c.readId) return;
    c.readId = last; const row = M.convs.find((x) => x.id === c.id); if (row && (row.unread || row.mentions)) { setUnread(Math.max(0, M.unread - (row.muted ? 0 : row.unread)), Math.max(0, M.mentions - (row.mentions || 0))); row.unread = 0; row.mentions = 0; paintList(); }
    try { await api('POST', '/api/messages/convs/' + c.id + '/read', { id: last }); } catch {}
  }, 350);
}
// one message from the server (sent, edited, deleted, pinned): put it in its place, once
function upsert(m, nonce) {
  if (!M.d || m.conv !== M.d.conv.id) return;
  if (nonce) M.pend = M.pend.filter((p) => p.nonce !== nonce);
  const list = M.d.messages, i = list.findIndex((x) => x.id === m.id);
  if (m.deleted) { if (i >= 0) list.splice(i, 1); }
  else if (i >= 0) list[i] = m;
  else if (list.length && m.id < list[0].id && M.d.more) return;   // older than what's loaded: it shows when you scroll up
  else { list.push(m); list.sort((a, b) => a.id - b.id); }
  M.d.pins = M.d.pins.filter((p) => p.id !== m.id); if (m.pinned && !m.deleted) { M.d.pins.push(m); M.d.pins.sort((a, b) => b.pinned.at - a.pinned.at); }
}
function afterChange(isNew) {
  if (!onPage() || !M.d) return;
  const stick = atBottom();
  repaintMsgs(); paintPins();
  if (isNew && !stick) { const j = $('#mgJump'); if (j) j.hidden = false; }
  markRead();
}

// ---------- sending ----------
const grow = (ta) => { ta.style.height = 'auto'; ta.style.height = Math.min(200, ta.scrollHeight) + 'px'; };
FORM.mgSend = async (d, form) => {
  const ta = $('#mgText'), text = (ta.value || '').trim(), files = M.attach.slice(); if ((!text && !files.length) || !M.d) return;
  const conv = M.d.conv.id, p = { nonce: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), body: text, files, mine: true, pending: true, kind: 'text', conv, at: Date.now(), by: { id: S.me.id, name: S.me.name } };
  M.attach = []; paintAttach();
  atClose(); M.pend.push(p); ta.value = ''; grow(ta); lsSet(DRAFT(conv), ''); repaintMsgs(true); ta.focus();
  await post(p);
};
async function post(p) {
  try { const r = await api('POST', '/api/messages/convs/' + p.conv + '/messages', { body: p.body, nonce: p.nonce, files: (p.files || []).map((f) => f.id) }); M.rev = Math.max(M.rev, r.rev); upsert(r.message, p.nonce); if (M.d && M.d.conv.id === p.conv) { M.d.conv.readId = Math.max(M.d.conv.readId, r.message.id); repaintMsgs(true); } soonList(); }
  catch (e) { p.failed = e.message; p.pending = false; if (M.d && M.d.conv.id === p.conv) repaintMsgs(); }
}
ACT.mgRetry = (b) => { const p = M.pend.find((x) => x.nonce === b.dataset.nonce); if (!p) return; p.failed = null; p.pending = true; repaintMsgs(); post(p); };
ACT.mgDrop = (b) => { M.pend = M.pend.filter((x) => x.nonce !== b.dataset.nonce); repaintMsgs(); };
// @ in the box: a short list of the people in this chat to pick from (arrows, then Enter or Tab)
let AT = { open: false, list: [], i: 0, start: 0 };
function atCheck(ta) {
  const pos = ta.selectionStart, m = /(^|[\s(])@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/u.exec(ta.value.slice(0, pos));
  if (!m || !M.d) return atClose();
  const q = m[2].toLowerCase(), list = M.d.conv.members.filter((p) => !p.me && (p.name.toLowerCase().startsWith(q) || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)))).slice(0, 8);
  if (!list.length) return atClose();
  AT = { open: true, list, i: Math.min(AT.open ? AT.i : 0, list.length - 1), start: pos - m[2].length - 1 }; atPaint();
}
function atPaint() { const pop = $('#mgAtPop'); if (!pop) return; pop.hidden = !AT.open; if (!AT.open) return;
  pop.innerHTML = AT.list.map((p, i) => '<button type="button" role="option" aria-selected="' + (i === AT.i) + '" class="' + (i === AT.i ? 'on' : '') + '" data-act="mgAtPick" data-i="' + i + '">' + av(p.name, 'sm', p.id) + '<span>' + dot(p.status) + esc(p.name) + '</span></button>').join(''); }
function atClose() { if (!AT.open) return; AT = { open: false, list: [], i: 0, start: 0 }; atPaint(); }
function atPick(i) {
  const ta = $('#mgText'), p = AT.list[i]; if (!ta || !p) return atClose();
  const pos = ta.selectionStart, ins = '@' + p.name + ' ';
  ta.value = ta.value.slice(0, AT.start) + ins + ta.value.slice(pos); const c = AT.start + ins.length; ta.setSelectionRange(c, c); ta.focus(); atClose(); grow(ta);
}
ACT.mgAtPick = (b) => atPick(+b.dataset.i);
document.addEventListener('keydown', (e) => {
  if (e.target.id === 'mgText' && AT.open) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); AT.i = (AT.i + (e.key === 'ArrowDown' ? 1 : AT.list.length - 1)) % AT.list.length; return atPaint(); }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); return atPick(AT.i); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return atClose(); }
  }
  if (e.target.id === 'mgText') {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
    else if (e.key === 'ArrowUp' && !e.target.value && M.d) { const mine = M.d.messages.filter((m) => m.mine && m.kind === 'text'); const last = mine[mine.length - 1]; if (last) { e.preventDefault(); startEdit(last.id); } }
  } else if (e.target.id === 'mgEditText') {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ACT.mgEditCancel(); }
  }
}, true);
let draftT;
document.addEventListener('input', (e) => {
  if (e.target.id === 'mgText') { grow(e.target); atCheck(e.target); const id = M.d && M.d.conv.id, v = e.target.value; clearTimeout(draftT); draftT = setTimeout(() => { if (id) lsSet(DRAFT(id), v); }, 300); }
  else if (e.target.id === 'mgFind') { M.find = e.target.value; paintList(); }
  else if (e.target.id === 'mgPick') pickSearch(e.target.value);
});

// ---------- edit, delete, pin ----------
// ---------- reactions ----------
function closeReactPop() { const el = $('#mgReactPop'); if (el) el.remove(); }
ACT.mgReactMenu = (b) => {
  const had = $('#mgReactPop'); closeReactPop(); if (had && had.dataset.id === b.dataset.id) return;
  const pop = document.createElement('div'); pop.id = 'mgReactPop'; pop.className = 'mgreactpop'; pop.dataset.id = b.dataset.id; pop.setAttribute('role', 'menu');
  pop.innerHTML = REACT.map(([k, icn, label]) => '<button type="button" role="menuitem" data-act="mgReact" data-id="' + b.dataset.id + '" data-k="' + k + '" title="' + label + '" aria-label="' + label + '">' + ic(icn) + '</button>').join('');
  document.body.appendChild(pop); const r = b.getBoundingClientRect(), z = parseFloat(document.documentElement.style.zoom) || 1;
  pop.style.top = Math.max(8, r.top / z - 46) + 'px'; pop.style.left = Math.max(8, Math.min(window.innerWidth / z - 250, r.right / z - 230)) + 'px';
};
document.addEventListener('click', (e) => { if (!e.target.closest('#mgReactPop') && !e.target.closest('[data-act=mgReactMenu]')) closeReactPop(); });
ACT.mgReact = async (b) => {
  closeReactPop(); if (!M.d) return;
  try { const r = await api('PUT', '/api/messages/convs/' + M.d.conv.id + '/messages/' + b.dataset.id + '/react', { kind: b.dataset.k }); upsert(r.message); afterChange(false); } catch (e) { toast(e.message); }
};

// ---------- attaching files from Files (they only open for people who can already see them there) ----------
function paintAttach() { const box = $('#mgAttach'); if (!box) return; box.innerHTML = M.attach.map((f) => '<span class="mgchip mgfilechip">' + ic('clip') + esc(f.name) + '<button type="button" data-act="mgUnattach" data-id="' + f.id + '" aria-label="Remove ' + esc(f.name) + '">' + ic('close') + '</button></span>').join(''); }
ACT.mgUnattach = (b) => { M.attach = M.attach.filter((f) => f.id !== +b.dataset.id); paintAttach(); };
ACT.mgAttach = async () => {
  const pick = async (term) => (await api('GET', '/api/files/pick' + (term ? '?q=' + encodeURIComponent(term) : ''))).items;
  const list = (items) => (items.length ? items.map((f) => '<button type="button" class="nitem" data-act="mgAttachPick" data-id="' + f.id + '" data-inline="' + (f.inline ? 1 : '') + '" data-name="' + esc(f.name) + '"><b>' + ic('clip') + ' ' + esc(f.name) + '</b><span class="muted" style="font-size:12px">' + esc(f.from) + (f.where ? ' / ' + esc(f.where) : '') + '</span></button>').join('') : '<p class="sub" style="padding:8px">No files match.</p>');
  modal('<h2>Attach from Files</h2><p class="sub">People in the chat who can’t open the file in Files see only that there’s a file, not its name. Up to 5 a message.</p><input id="mgAttQ" type="search" placeholder="Search file names" aria-label="Search file names" style="width:100%;margin:8px 0"><div id="mgAttList" class="edattlist">' + list(await pick('')) + '</div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button></div>');
  let t; $('#mgAttQ').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(async () => { const l = $('#mgAttList'); if (l) l.innerHTML = list(await pick(e.target.value.trim())); }, 250); });
};
ACT.mgAttachPick = (b) => {
  closeModal(); const id = +b.dataset.id;
  if (M.attach.length >= 5) return toast('Attach up to 5 files to a message.');
  if (!M.attach.some((f) => f.id === id)) M.attach.push({ id, name: b.dataset.name, inline: !!b.dataset.inline });
  paintAttach(); const ta = $('#mgText'); if (ta) ta.focus();
};

// ---------- muting ----------
ACT.mgMute = async () => {
  const c = M.d && M.d.conv; if (!c) return; const on = !c.muted;
  try { await api('PUT', '/api/messages/convs/' + c.id + '/mute', { muted: on }); c.muted = on; closeModal(); repaintAll(); await refreshList();
    toast(on ? 'Muted. New messages here won’t add to your count, but an @mention still will.' : 'Unmuted.', { label: 'Undo', fn: async () => { await api('PUT', '/api/messages/convs/' + c.id + '/mute', { muted: !on }).catch(() => {}); if (M.d && M.d.conv.id === c.id) { M.d.conv.muted = !on; repaintAll(); } refreshList(); } }); }
  catch (e) { toast(e.message); }
};
const muteRow = (c) => '<div class="lookrow"><div><b>' + (c.muted ? 'Unmute this chat' : 'Mute this chat') + '</b><p class="sub">' + (c.muted ? 'New messages here add to your unread count again.' : 'New messages here won’t add to your unread count. You still see them, and an @mention still counts.') + '</p></div><button class="btn sm" data-act="mgMute">' + ic('belloff') + ' ' + (c.muted ? 'Unmute' : 'Mute') + '</button></div>';

function startEdit(id) { const m = M.d && M.d.messages.find((x) => x.id === id); if (!m) return; M.editing = { id, text: m.body }; repaintMsgs(); const t = $('#mgEditText'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); grow(t); } }
ACT.mgEdit = (b) => startEdit(+b.dataset.id);
ACT.mgEditCancel = () => { M.editing = null; repaintMsgs(); const ta = $('#mgText'); if (ta) ta.focus(); };
FORM.mgEditSave = async (d, form) => {
  const id = +form.dataset.id, text = String(d.body || '').trim(); if (!text) throw new Error('Write something, or delete the message instead.');
  const r = await api('PATCH', '/api/messages/convs/' + M.d.conv.id + '/messages/' + id, { body: text });
  M.editing = null; upsert(r.message); repaintMsgs(); const ta = $('#mgText'); if (ta) ta.focus();
};
ACT.mgDel = async (b) => {
  const id = +b.dataset.id, conv = M.d.conv.id;
  try { await api('DELETE', '/api/messages/convs/' + conv + '/messages/' + id); } catch (e) { return toast(e.message); }
  upsert({ id, conv, deleted: true }); afterChange(false); soonList();
  toast('Message deleted.', { label: 'Undo', fn: async () => { try { const r = await api('POST', '/api/messages/convs/' + conv + '/messages/' + id + '/restore'); upsert(r.message); afterChange(false); soonList(); } catch (e) { toast(e.message); } } });
};
async function pin(conv, id, on) { const r = await api('PUT', '/api/messages/convs/' + conv + '/messages/' + id + '/pin', { pinned: on }); if (M.d && M.d.conv.id === conv) { const m = M.d.messages.find((x) => x.id === id); if (m) m.pinned = on ? { at: Date.now(), by: S.me.name } : null; M.d.pins = r.pins; afterChange(false); paintChatHead(); } return r; }
ACT.mgPin = async (b) => {
  const id = +b.dataset.id, conv = M.d.conv.id, m = M.d.messages.find((x) => x.id === id) || M.d.pins.find((x) => x.id === id), on = !(m && m.pinned);
  try {
    const r = await pin(conv, id, on);
    toast(on ? 'Pinned. It’s kept until someone unpins it.' : r.old ? 'Unpinned. It’s more than 30 days old, so it’ll be removed soon.' : 'Unpinned.', { label: 'Undo', fn: () => pin(conv, id, !on).catch((e) => toast(e.message)) });
  } catch (e) { toast(e.message); }
};
// the Pinned panel beside the chat
function pinsHtml() {
  const p = M.d.pins;
  return '<aside class="mgpins" id="mgPins" aria-label="Pinned messages"><div class="between"><h3>' + ic('pin') + ' Pinned</h3><button class="linkbtn" data-act="mgPins">Close</button></div>' +
    (p.length ? p.map((m) => '<div class="mgpin"><div class="mgwho"><b>' + esc(m.by ? m.by.name : 'Former coworker') + '</b><time>' + esc(dayLabel(m.at)) + '</time></div><div class="mgtext">' + richText(m) + '</div><p class="sub">Pinned by ' + esc(m.pinned.by) + ' · <button class="linkbtn" data-act="mgShow" data-id="' + m.id + '">Show in chat</button>' + (M.d.conv.canPin ? ' · <button class="linkbtn" data-act="mgPin" data-id="' + m.id + '">Unpin</button>' : '') + '</p></div>').join('')
      : '<p class="sub">Nothing pinned yet. ' + (M.d.conv.kind === 'team' ? 'The team’s manager and director pin messages here to keep them past the 30 days.' : 'Pin a message to keep it here, and past the 30 days. Anyone in the chat can pin.') + '</p>') + '</aside>';
}
const paintPins = () => { const el = $('#mgPins'); if (el && M.d) el.outerHTML = pinsHtml(); };
const paintChatHead = () => { const b = document.querySelector('[data-act=mgPins].btn'); if (b && M.d) { const n = M.d.pins.length; b.innerHTML = ic('pin') + '<span class="mgbl"> Pinned</span>' + (n ? ' <span class="mgcount">' + n + '</span>' : ''); } };
ACT.mgPins = () => { M.pinsOpen = !M.pinsOpen; repaintAll(); };
ACT.mgShow = (b) => { const el = $('#mg' + b.dataset.id); if (!el) return toast('That one is further back. Scroll up in the chat to find it.'); el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); };

// ---------- choosing people: New message, and Add people ----------
// type a name (two letters or more); there's no list of everyone
function pickerModal(mode, preset) {
  M.pick = { mode, chosen: (preset || []).slice(), found: [], q: '', seq: 0 };
  const c = M.d && M.d.conv;
  modal('<h2>' + (mode === 'add' ? 'Add people to ' + esc(c.name) : 'New message') + '</h2><p class="sub" style="margin-top:-4px">' + (mode === 'add' ? 'They’ll see messages from now on, not what came before.' : 'Type a name. Choose one person for a direct message, or more for a group (up to 12).') + '</p>' +
    '<div class="mgpick"><div class="mgchips" id="mgChips"></div><input id="mgPick" type="search" placeholder="Type a name" aria-label="Type a name" autocomplete="off"><div class="mgfound" id="mgFound" role="listbox"></div></div>' +
    (mode === 'new' ? '<label class="f" id="mgTitleL" hidden>Group name (optional)<input id="mgTitle" maxlength="60" placeholder="Like Thursday handoff"></label>' : '') +
    '<div class="err"></div><div class="row" style="justify-content:flex-end;margin-top:16px;gap:8px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="mgPickGo" id="mgPickGo" disabled>' + (mode === 'add' ? 'Add' : 'Start chat') + '</button></div>');
  paintPick(); const i = $('#mgPick'); if (i) i.focus();
}
function paintPick() {
  const P = M.pick; if (!P || !$('#mgChips')) return;
  $('#mgChips').innerHTML = P.chosen.map((p) => '<span class="mgchip">' + av(p.name, 'sm', p.id) + esc(p.name) + '<button type="button" data-act="mgPickDrop" data-id="' + p.id + '" aria-label="Remove ' + esc(p.name) + '">' + ic('close') + '</button></span>').join('');
  const have = new Set(P.chosen.map((p) => p.id).concat(P.mode === 'add' && M.d ? M.d.conv.members.map((p) => p.id) : []));
  const list = P.found.filter((p) => !have.has(p.id));
  $('#mgFound').innerHTML = P.q.length < 2 ? (P.chosen.length ? '' : '<p class="sub">Type at least two letters of a name.</p>') : list.length ? list.map((p) => '<button type="button" role="option" class="mgfoundrow" data-act="mgPickAdd" data-id="' + p.id + '" data-name="' + esc(p.name) + '">' + av(p.name, 'sm', p.id) + '<span class="mgpn"><b>' + dot(p.status) + esc(p.name) + '</b><small>' + esc({ agent: 'Agent', manager: 'Manager', director: 'Director' }[p.role] || '') + (p.status ? ' · ' + esc(p.status.name) : '') + '</small></span></button>').join('') : '<p class="sub">Nobody in your department matches “' + esc(P.q) + '”.</p>';
  const tl = $('#mgTitleL'); if (tl) tl.hidden = P.chosen.length < 2;
  const go = $('#mgPickGo'); if (go) { go.disabled = !P.chosen.length; if (P.mode === 'new') go.textContent = P.chosen.length > 1 ? 'Start group' : 'Start chat'; }
}
let pickT;
function pickSearch(v) {
  const P = M.pick; if (!P) return; P.q = v.trim(); clearTimeout(pickT);
  if (P.q.length < 2) { P.found = []; return paintPick(); }
  const n = ++P.seq; pickT = setTimeout(async () => { try { const r = await api('GET', '/api/messages/people?q=' + encodeURIComponent(P.q)); if (M.pick === P && n === P.seq) { P.found = r.people; paintPick(); } } catch {} }, 180);
}
ACT.mgPickAdd = (b) => { const P = M.pick; if (!P) return; const max = P.mode === 'add' ? 12 - M.d.conv.members.length : 11; if (P.chosen.length >= max) return toast('A group can have up to 12 people.'); P.chosen.push({ id: +b.dataset.id, name: b.dataset.name }); const i = $('#mgPick'); if (i) { i.value = ''; P.q = ''; P.found = []; i.focus(); } paintPick(); };
ACT.mgPickDrop = (b) => { const P = M.pick; if (!P) return; P.chosen = P.chosen.filter((p) => p.id !== +b.dataset.id); paintPick(); };
ACT.mgPickGo = async () => {
  const P = M.pick, err = document.querySelector('#modalBody .err'); if (!P || !P.chosen.length) return;
  try {
    if (P.mode === 'add') { await api('POST', '/api/messages/convs/' + M.d.conv.id + '/members', { userIds: P.chosen.map((p) => p.id) }); closeModal(); toast('Added ' + P.chosen.map((p) => p.name.split(' ')[0]).join(', ') + '.'); await syncOpen(); soonList(); return; }
    const t = $('#mgTitle'), r = await api('POST', '/api/messages/convs', { userIds: P.chosen.map((p) => p.id), title: t ? t.value : '' });
    closeModal(); M.pick = null; location.hash = '#/messages/' + r.id;
  } catch (e) { if (err) err.textContent = e.message; else toast(e.message); }
};
ACT.mgNew = () => pickerModal('new');

// ---------- people in the chat: add, remove, leave, rename ----------
ACT.mgPeople = () => {
  const c = M.d && M.d.conv; if (!c) return;
  const o = otherOf(c);
  if (c.kind === 'team') return modal('<h2>People in ' + esc(c.name) + '</h2><p class="sub" style="margin-top:-4px">Everyone on the team, its manager and its director: ' + c.members.length + ' people. People join and leave the channel with the team.</p><div class="mgpeople">' + c.members.map(personRow).join('') + '</div><div class="lookrows" style="margin-top:16px">' + muteRow(c) + '</div>' +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn primary" data-act="closeModal">Done</button></div>');
  if (c.kind === 'direct') return modal('<h2>' + esc(c.name) + '</h2><div class="mgpeople">' + c.members.map(personRow).join('') + '</div>' +
    '<div class="lookrows" style="margin-top:16px"><div class="lookrow"><div><b>Add people</b><p class="sub">Starts a new group with ' + esc(o ? o.name.split(' ')[0] : 'them') + ' and whoever you add. This chat stays just between you two.</p></div><button class="btn sm" data-act="mgDmGroup">Start a group</button></div>' +
    muteRow(c) + '<div class="lookrow"><div><b>Hide this chat</b><p class="sub">It comes back, with its messages, when either of you writes again.</p></div><button class="btn sm" data-act="mgLeave">Hide</button></div></div>' +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-act="closeModal">Done</button></div>');
  modal('<h2>People in ' + esc(c.name) + '</h2><p class="sub" style="margin-top:-4px">' + c.members.length + ' of 12. ' + (c.owner ? 'You started this group, so you can remove people.' : 'Anyone can add people. Only the person who started the group removes them.') + '</p>' +
    '<div class="mgpeople">' + c.members.map(personRow).join('') + '</div><div class="lookrows" style="margin-top:12px">' + muteRow(c) + '</div>' +
    '<form data-form="mgRename" class="mgrename"><label class="f">Group name<input name="title" maxlength="60" value="' + esc(c.title) + '" placeholder="' + esc(c.members.map((p) => p.name.split(' ')[0]).join(', ')) + '"></label><button class="btn" type="submit">Save name</button></form><div class="err"></div>' +
    '<div class="row" style="justify-content:space-between;margin-top:16px;gap:8px"><button class="btn danger" data-act="mgLeave">Leave group</button><span class="row" style="gap:8px">' + (c.members.length < 12 ? '<button class="btn" data-act="mgAdd">' + ic('userplus') + ' Add people</button>' : '') + '<button class="btn primary" data-act="closeModal">Done</button></span></div>');
};
const personRow = (p) => '<div class="mgperson">' + av(p.name, 'sm', p.id) + '<span class="mgpn"><b>' + dot(p.status) + esc(p.name) + (p.me ? ' <span class="muted">(you)</span>' : '') + '</b><small>' + (p.owner ? 'Started the group, removes people' : p.status ? esc(p.status.name) : '') + '</small></span>' +
  (M.d.conv.kind === 'group' && M.d.conv.owner && !p.me ? '<button class="btn sm danger" data-act="mgRemove" data-id="' + p.id + '" data-name="' + esc(p.name) + '">Remove</button>' : '') + '</div>';
ACT.mgAdd = () => pickerModal('add');
ACT.mgDmGroup = () => { const o = otherOf(M.d.conv); pickerModal('new', o ? [{ id: o.id, name: o.name }] : []); };
FORM.mgRename = async (d) => { await api('PATCH', '/api/messages/convs/' + M.d.conv.id, { title: d.title }); closeModal(); toast(d.title.trim() ? 'Renamed.' : 'The group goes by its people’s names now.'); await syncOpen(); soonList(); };
ACT.mgRemove = async (b) => {
  const conv = M.d.conv.id, uid = +b.dataset.id, name = b.dataset.name;
  try { await api('DELETE', '/api/messages/convs/' + conv + '/members/' + uid); } catch (e) { return toast(e.message); }
  closeModal(); await syncOpen(); soonList();
  toast(name + ' was removed. They can’t see this chat any more.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/messages/convs/' + conv + '/members/' + uid + '/restore'); await syncOpen(); soonList(); } catch (e) { toast(e.message); } } });
};
ACT.mgLeave = async () => {
  const c = M.d.conv, conv = c.id, direct = c.kind === 'direct';
  try { await api('DELETE', '/api/messages/convs/' + conv + '/members/' + S.me.id); } catch (e) { return toast(e.message); }
  closeModal(); lsSet(DRAFT(conv), ''); M.cur = null; M.d = null; location.hash = '#/messages';
  toast(direct ? 'Chat hidden. It comes back when someone writes.' : 'You left ' + c.name + '.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/messages/convs/' + conv + '/members/' + S.me.id + '/restore'); location.hash = '#/messages/' + conv; } catch (e) { toast(e.message); } } });
};

// ---------- live updates ----------
async function syncOpen() {   // catch the open chat up with everything since the last change we saw
  if (!M.d || !onPage()) return;
  const d = M.d;
  try {
    const r = await api('GET', '/api/messages/convs/' + d.conv.id + '/changes?since=' + (d.rev || 0)); if (M.d !== d) return;
    if (r.full) return openConv(d.conv.id);
    // only redraw what changed: a reconnect or coming back to the tab usually finds nothing new, and redrawing the whole chat
    // then (pictures and all) looks like the page reloading
    const sig = (c) => JSON.stringify(Object.assign({}, c, { readId: 0, unread: 0, mentions: 0, last: null }));
    const headWas = sig(d.conv) + JSON.stringify(d.pins), msgsWas = JSON.stringify(d.messages);
    d.conv = Object.assign(r.conv, { readId: Math.max(r.conv.readId, d.conv.readId) }); let fresh = false;
    for (const m of r.messages) { if (!d.messages.some((x) => x.id === m.id) && !m.deleted) fresh = true; upsert(m); }
    d.pins = r.pins; d.rev = r.rev; M.rev = Math.max(M.rev, r.rev);
    const stick = atBottom();
    if (sig(d.conv) + JSON.stringify(d.pins) !== headWas) repaintAll(); else if (JSON.stringify(d.messages) !== msgsWas) repaintMsgs();
    if (fresh && !stick) { const j = $('#mgJump'); if (j) j.hidden = false; }
    markRead();
  } catch (e) { if (e.status === 403 || e.status === 404) { M.cur = null; M.d = null; if (onPage()) { location.hash = '#/messages'; toast('You’re not in that chat any more.'); } } }
}
function onMsg(e) {
  let x; try { x = JSON.parse(e.data); } catch { return; }
  M.rev = Math.max(M.rev, x.rev || 0);
  const m = x.message;
  if (M.d && m.conv === M.d.conv.id && onPage()) {
    const isNew = !M.d.messages.some((y) => y.id === m.id) && !m.deleted && !(x.nonce && M.pend.some((p) => p.nonce === x.nonce));
    upsert(m, x.nonce); M.d.rev = Math.max(M.d.rev || 0, x.rev || 0);
    if (m.pinned !== undefined) paintChatHead();
    afterChange(isNew && !m.mine);
  }
  soonList();   // the list (and the badge) catch up too
}
function onConv(e) {
  let x; try { x = JSON.parse(e.data); } catch { return; }
  if (x.gone && M.cur === x.id) { M.cur = null; M.d = null; if (onPage()) { location.hash = '#/messages'; toast('You’re not in that chat any more.'); } }
  else if (M.d && M.d.conv.id === x.id && !x.read) syncOpen();
  soonList();
}
function connectionText(state) {
  return ({ connecting: 'Connecting live updates…', live: 'Live updates connected', reconnecting: 'Reconnecting… Messages may be out of date.', paused: 'Live updates paused while this tab was inactive.', unavailable: 'Live updates aren’t supported in this browser. Refresh messages to check for updates.' })[state] || 'Connecting live updates…';
}
function paintConnection(state) {
  if (state) M.connection = state;
  const el = $('#mgConnection'); if (!el) return;
  const bad = M.connection === 'reconnecting' || M.connection === 'unavailable';   // a dot when all is well; words only when something's wrong
  el.className = 'mgconn ' + (M.connection || 'connecting') + (bad ? ' bad' : ''); el.title = connectionText(M.connection);
  el.innerHTML = '<i aria-hidden="true"></i>' + (bad ? '<span>' + esc(connectionText(M.connection)) + ' <button class="linkbtn" data-act="mgReconnect">Refresh</button></span>' : '<span class="sr">' + esc(connectionText(M.connection)) + '</span>');
}
ACT.mgReconnect = async () => { stop(); connect(); await Promise.all([refreshList(), syncOpen()]); };
function connect() {
  if (M.es || !M.on || !S.me || document.visibilityState === 'hidden') return;
  if (typeof EventSource === 'undefined') { paintConnection('unavailable'); return; }
  paintConnection(M.hello ? 'reconnecting' : 'connecting');
  clearTimeout(M.pollT);
  const es = new EventSource('/api/messages/stream'); M.es = es;
  es.addEventListener('hello', () => { if (M.es !== es) return; paintConnection('live'); if (M.hello) { refreshList(); syncOpen(); } M.hello = true; });   // a reconnect: catch up on what happened meanwhile
  es.addEventListener('msg', onMsg); es.addEventListener('conv', onConv);
  es.addEventListener('glitter', () => document.dispatchEvent(new CustomEvent('cd:glitter')));   // a glitter bomb for me: app-main.js sets it off
  es.addEventListener('feedback', () => document.dispatchEvent(new CustomEvent('cd:feedback')));   // Feedback changed: app-main.js refreshes what's open
  es.addEventListener('status', () => { if (window.CDSTATUS && window.CDSTATUS.live) window.CDSTATUS.live(); });   // Team status: someone's status changed
  es.addEventListener('pwreq', (e) => { let d = {}; try { d = JSON.parse(e.data); } catch {} document.dispatchEvent(new CustomEvent('cd:pwreq', { detail: d })); });   // a locked-out password request came in or was handled
  es.onerror = () => {
    if (M.es !== es) return; paintConnection('reconnecting');
    if (es.readyState !== 2) return;   // the browser is reconnecting by itself
    // closed for good (signed out, or taken off every team): check again in a bit, and look for anything new meanwhile
    if (M.es === es) M.es = null;
    clearTimeout(M.pollT); M.pollT = setTimeout(async () => { if (!S.me) return; await load(); refreshList(); syncOpen(); }, 20e3);
  };
}
function stop() { if (M.es) { M.es.close(); M.es = null; } clearTimeout(M.pollT); M.hello = false; paintConnection('paused'); }
// a tab in the background lets go of its connection after a minute (browsers allow only a few), and catches up when it's back
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { clearTimeout(M.hideT); M.hideT = setTimeout(() => { if (document.visibilityState === 'hidden') stop(); }, 60e3); }
  else { clearTimeout(M.hideT); if (M.on && !M.es) { connect(); refreshList(); syncOpen(); } else markRead(); }
});
{ const out = ACT.logout; ACT.logout = async () => { stop(); Object.assign(M, { on: false, convs: [], unread: 0, cur: null, d: null, pend: [], rev: 0 }); return out(); }; }

window.CDMSG = { load, viewMessages, unread: () => M.unread, on: () => M.on, jump: (id) => { M.jump = +id; if (M.d) M.d = null; } };
})();
