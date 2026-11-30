'use strict';
// Team status (a team module): the status pill in the sidebar, the Team status page (who's on what right now, history,
// settings) and the card on Home. The server (server/status.js) decides who sees what; this page shows what it's given.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, ask, S, helpLink } = window.CD;
const ST = { me: null, team: null, tab: 'board', range: 'week', back: 0, person: null, timer: null };
const tm = (t) => { const d = zd(t), h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };
const since = (t) => { if (!t) return ''; const d = zd(t), today = todayD(); return 'since ' + (d >= today ? tm(t) : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + tm(t)); };
const dur = (ms) => { const m = Math.round((ms || 0) / 60e3); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); };
const dot = (c) => '<span class="stdot" style="--st:' + esc(c) + '" aria-hidden="true"></span>';

// ---------- my status: the pill in the sidebar ----------
// the server's clock comes with each answer, so the Break and Lunch countdown doesn't depend on this computer's clock
const gotMe = (m) => { ST.me = m; ST.skew = m && m.now ? Date.now() - m.now : 0; return m; };
async function load() {
  try { gotMe(await api('GET', '/api/status/me')); } catch { ST.me = { on: false }; }
  if (S.me && S.me.role === 'manager') { try { ST.mgr = await api('GET', '/api/presence/me'); } catch { ST.mgr = null; } } else ST.mgr = null;
  return ST.me;
}
// a manager's own status: off until they share it; then Available, Away, Break, Lunch, Meeting or Offline, seen by their agents and
// director. Break and Lunch count down from the manager's own limits, like an agent's do from the team's.
const mgrSkew = () => (ST.mgr && ST.mgr.now ? (ST.mgr._seen || (ST.mgr._seen = Date.now())) - ST.mgr.now : 0);   // the server's clock, as for agents
const mgrLeft = () => { const c = ST.mgr && ST.mgr.shared && ST.mgr.current; return c && c.limit && c.since ? c.limit * 60e3 - (Date.now() - mgrSkew() - c.since) : null; };
const mgrLeftTxt = (ms) => (ms >= 0 ? clock(ms) + ' left of ' : clock(ms) + ' over the ') + ST.mgr.current.limit + (ms >= 0 ? ' min' : ' min limit');
function mgrPill() {
  const g = ST.mgr; if (!g || !g.on) return '';
  const c = g.current, col = c ? c.color : 'var(--faint)', ms = mgrLeft();
  return '<div class="stpill mgr noprint' + (g.shared ? '' : ' unshared') + (ms != null && ms < 0 ? ' over' : '') + '" style="--st:' + esc(col) + '"><button type="button" class="stbtn" data-act="stMenu" aria-haspopup="true" title="' + (c ? 'Your status: ' + esc(c.name) : 'Your status isn’t shared') + '">' +
      '<span class="stlamp" aria-hidden="true"></span><span class="sttext"><b>' + (c ? esc(c.name) : 'Status not shared') + '</b><small>' + (ms != null ? '<span class="stleft">' + mgrLeftTxt(ms) + '</span>' : c ? since(c.since) : 'Click to share it') + '</small></span><svg class="stcaret" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg></button>' +
    '<div class="stmenu" id="stMenu" hidden role="menu">' + (g.shared ? '<p class="stmhead">Set your status</p>' + g.states.map((t) => '<button type="button" role="menuitemradio" aria-checked="' + (t.state === c.state) + '" class="' + (t.state === c.state ? 'on' : '') + '" data-act="mgrSet" data-s="' + t.state + '">' + dot(t.color) + '<span>' + esc(t.name) + '</span>' + (t.state === c.state ? '<span class="stcheck" aria-hidden="true">' + ic('check') + '</span>' : '') + '</button>').join('') +
        '<button type="button" class="stmoff" data-act="mgrShare" data-on="0">Stop sharing my status</button>'
      : '<p class="stmhead">Your status</p><p class="stmnote">Share a status (Available, Away, Break, Lunch, Meeting or Offline) with your agents and your director. You set it yourself, and you start each day Offline.</p><button type="button" class="stmoff" data-act="mgrShare" data-on="1">Share my status</button>') + '</div></div>';
}
ACT.mgrSet = async (b) => { try { ST.mgr = await api('PUT', '/api/presence/me', { state: b.dataset.s }); repaint(); toast('You’re ' + ST.mgr.current.name + '.'); live(); } catch (e) { toast(e.message); } };
// turning sharing on asks how long Break and Lunch are (15 and 30 minutes to start, then what they were last time).
// That's the only time they're set: to change them, stop sharing and share again.
function mgrLimitsForm() {
  const L = (ST.mgr && ST.mgr.limits) || { break: 15, lunch: 30 };
  modal('<h2>Share your status</h2><p class="sub">Your agents and director will see Available, Away, Break, Lunch, Meeting or Offline. On Break or Lunch, your status counts down from these, like your agents’ do. To change them later, stop sharing and share again.</p>' +
    '<form data-form="mgrShareOn"><div class="row" style="gap:12px"><label class="f">Break (minutes)<input name="breakMin" type="number" min="1" max="120" required value="' + L.break + '"></label>' +
    '<label class="f">Lunch (minutes)<input name="lunchMin" type="number" min="1" max="240" required value="' + L.lunch + '"></label></div><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Share my status</button></div></form>');
}
FORM.mgrShareOn = async (d) => {
  ST.mgr = await api('PUT', '/api/presence/me', { shared: true, breakMin: +d.breakMin, lunchMin: +d.lunchMin }); closeModal(); repaint();
  toast('Your agents and director can see your status now. Pick one from the top of the sidebar.', { label: 'Undo', fn: async () => { try { ST.mgr = await api('PUT', '/api/presence/me', { shared: false }); repaint(); } catch (e) { toast(e.message); } } });
};
ACT.mgrShare = async (b) => {
  const on = b.dataset.on === '1';
  if (on) { document.querySelectorAll('.stmenu').forEach((x) => { x.hidden = true; }); return mgrLimitsForm(); }
  try { ST.mgr = await api('PUT', '/api/presence/me', { shared: on }); repaint();
    toast(on ? 'Your agents and director can see your status now. Pick one from the top of the sidebar.' : 'Your status isn’t shared any more.', { label: 'Undo', fn: async () => { try { ST.mgr = await api('PUT', '/api/presence/me', { shared: !on }); repaint(); } catch (e) { toast(e.message); } } });
  } catch (e) { toast(e.message); }
};
// Home: the managers this person can see, with their status
// Managers who share a status: a row at the top of Team right now; their own card only for people whose Home has no Team right now
let MGRS = null, MGRS_AT = 0;
const mgrList = () => { if (!MGRS || Date.now() - MGRS_AT > 4000) { MGRS_AT = Date.now(); MGRS = api('GET', '/api/presence/managers').then((r) => r.managers).catch(() => []); } return MGRS; };
const mgrInCard = () => (S.nav.status || []).length && typeof homeOn === 'function' && homeOn(homeLayout(), 'status');
// a star on a manager's picture: gold for your own manager (your home team's), silver for the manager of an extra team you're on
const mgrStar = (m) => (m.mine || m.extra ? '<span class="stmine-star' + (m.mine ? '' : ' extra') + '">' + ic('star') + '<span class="sr">' + (m.mine ? 'Your manager' : 'Manager of your extra team') + '</span></span>' : '');
function mgrRowHtml(list) {
  if (!list.length) return '';
  // a heading line like each team's (Managers, how many are online), then the people; your own manager has a star on their picture
  const on = list.filter((m) => m.state !== 'offline').length;
  return '<div class="stmgrs"><div class="stmgrhead"><b>Managers</b><span class="sub">' + (on ? on + ' of ' + list.length + ' online' : 'Nobody’s online') + '</span></div><div class="stmgrppl">' + list.map((m) => '<span class="stmgr' + (m.state === 'offline' ? ' off' : '') + '" title="' + esc(m.name + (m.mine ? ' (your manager)' : m.extra ? ' (manager of your extra team)' : '') + ' · ' + MGRN(m) + ' ' + since(m.since) + ' · ' + m.teams.join(', ')) + '"><span class="stpp' + (m.state === 'offline' ? ' off' : '') + '" style="--st:' + esc(m.color) + '">' + window.CD.av(m.name, 'sm', m.id) + mgrStar(m) + '</span>' +
    '<span class="stmgrn"><b>' + esc(m.me ? 'You' : m.name.split(' ')[0]) + '</b><small>' + dot(m.color) + MGRN(m) + '</small></span></span>').join('') + '</div></div>';
}
async function homeManagers() {
  if (!S.me || S.me.role === 'admin' || mgrInCard()) return '';
  const r = { managers: await mgrList() }; if (!r.managers.length) return '';
  return '<section class="card pad dash"><div class="between"><h2>Managers</h2><span class="muted" style="font-size:13px">' + r.managers.filter((m) => m.state !== 'offline').length + ' of ' + r.managers.length + ' online</span></div><div class="mgrlist">' +
    r.managers.map((m) => '<div class="mgrrow' + (m.state === 'offline' ? ' off' : '') + '"' + (m.mine ? ' title="Your manager"' : m.extra ? ' title="Manager of your extra team"' : '') + '><span class="stpp' + (m.state === 'offline' ? ' off' : '') + '" style="--st:' + esc(m.color) + '">' + window.CD.av(m.name, 'sm', m.id) + mgrStar(m) + '</span><span class="mgrwho"><b>' + esc(m.name) + (m.me ? ' <span class="muted" style="font-weight:400">(you)</span>' : '') + '</b><small>' + esc(m.teams.join(', ')) + '</small></span><span class="mgrst">' + dot(m.color) + MGRN(m) + ' <small>' + since(m.since) + '</small></span></div>').join('') + '</div></section>';
}
const MGRN = (m) => ({ available: 'Available', away: 'Away', break: 'Break', lunch: 'Lunch', meeting: 'Meeting', offline: 'Offline' }[m.state] || '');
// on Break or Lunch: the time left of the team's limit, then how far over
const leftMs = () => { const c = ST.me && ST.me.on && ST.me.current; return c && c.limit && c.since ? c.limit * 60e3 - (Date.now() - (ST.skew || 0) - c.since) : null; };
const clock = (ms) => { const s = Math.abs(ms) / 1000, t = ms >= 0 ? Math.ceil(s) : Math.floor(s), m = Math.floor(t / 60); return (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(t % 60).padStart(2, '0'); };
const leftTxt = (ms) => (ms >= 0 ? clock(ms) + ' left of ' : clock(ms) + ' over the ') + ST.me.current.limit + (ms >= 0 ? ' min' : ' min limit');
// the reminder to change your status (agents only): how long past the status's "Remind after" (Break and Lunch: the limit).
// 0 or more means it's time; null means this status doesn't remind.
const remindMs = () => { const c = S.me && ST.me && ST.me.on && ST.me.current; return c && c.remind && c.since ? Date.now() - (ST.skew || 0) - c.since - c.remind * 60e3 : null; };
const remindDue = () => { const r = remindMs(); return r != null && r >= 0; };
const REMIND_TXT = 'Time to change your status?';
// the pill's small line when there's no countdown: the reminder, "By your manager, 5pm", or how long
const pillLine = (c) => (remindDue() ? REMIND_TXT : c.forcedAt ? 'By your manager, ' + timeOf(zd(c.forcedAt)) : since(c.since));
function tickPill() {
  document.querySelectorAll('.stpill').forEach((el) => {
    const mg = el.classList.contains('mgr'), ms = mg ? mgrLeft() : leftMs(), s = el.querySelector('.stleft');
    if (ms == null) { if (mg || !s) return; const due = remindDue(); el.classList.toggle('over', due); s.textContent = pillLine(ST.me.current); return; }
    el.classList.toggle('over', ms < 0); if (s) s.textContent = mg ? mgrLeftTxt(ms) : leftTxt(ms);
  });
}
setInterval(tickPill, 1000);
// the browser tab while it's time: an amber dot on the CrewDesk icon (until the status changes), and the title switching
// between "Still on Lunch? · 1h 5m" and the usual one each second while CrewDesk isn't the window you're looking at. No sound.
const RM = { svg: null, dot: false, flash: false, href: null };
function remindIcon(on) {
  const link = document.querySelector('link[rel="icon"]'); if (!link || on === RM.dot) return;
  if (RM.href == null) RM.href = link.getAttribute('href');
  if (!on) { RM.dot = false; link.setAttribute('href', RM.href); return; }
  if (!RM.svg) { if (RM.svg === null) { RM.svg = ''; fetch(RM.href).then((r) => r.text()).then((t) => { RM.svg = t; }).catch(() => { RM.svg = null; }); } return; }   // tries again next second
  const amber = getComputedStyle(document.documentElement).getPropertyValue('--amber').trim() || 'orange';
  link.setAttribute('href', 'data:image/svg+xml,' + encodeURIComponent(RM.svg.replace(/<\/svg>\s*$/, '<circle cx="49" cy="15" r="15" fill="' + amber + '"/></svg>')));
  RM.dot = true;
}
function remindTick() {
  const due = remindDue(); remindIcon(due);
  const flash = due && (document.hidden || !document.hasFocus()) ? !RM.flash : false;
  if (flash !== RM.flash || due) { RM.flash = flash; if (typeof tabTitle === 'function') tabTitle(); }
}
setInterval(remindTick, 1000);
// what the tab says on the reminder's flashing beat (empty the rest of the time)
const remindTitle = () => (RM.flash && remindDue() ? (ST.me.current.base === 'away' ? 'Still away?' : 'Still on ' + ST.me.current.name + '?') + ' · ' + dur(Date.now() - (ST.skew || 0) - ST.me.current.since) : '');
function pill() {
  const m = ST.me; if (!m || !m.on) return mgrPill();
  const ms = leftMs();
  return '<div class="stpill noprint' + ((ms != null ? ms < 0 : remindDue()) ? ' over' : '') + '" style="--st:' + esc(m.current.color) + '"><button type="button" class="stbtn" data-act="stMenu" aria-haspopup="true" title="Your status: ' + esc(m.current.name) + '" aria-label="Your status: ' + esc(m.current.name) + '. Change it">' +
      '<span class="stlamp" aria-hidden="true"></span><span class="sttext"><b>' + esc(m.current.name) + '</b><small><span class="stleft">' + (ms != null ? leftTxt(ms) : pillLine(m.current)) + '</span></small></span><svg class="stcaret" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg></button>' +
    '<div class="stmenu" id="stMenu" hidden role="menu"><p class="stmhead">Set your status</p>' + (m.breaks ? '<p class="stmleft">' + ic('hourglass') + '<span><b>' + esc(m.breaks.left) + '</b> today' + (m.breaks.window && !m.breaks.lunchTaken ? '<br>Lunch between ' + esc(m.breaks.window) : '') + '</span></p>' : '') + m.types.map((t) => '<button type="button" role="menuitemradio" aria-checked="' + (t.id === m.current.id) + '" class="' + (t.id === m.current.id ? 'on' : '') + '" data-act="stSet" data-id="' + t.id + '">' + dot(t.color) + '<span>' + esc(t.name) + '</span>' + (t.id === m.current.id ? '<span class="stcheck" aria-hidden="true">' + ic('check') + '</span>' : t.pauses && m.builds ? '<small>pauses builds</small>' : '') + '</button>').join('') + '</div></div>';
}
const repaint = () => { document.querySelectorAll('.stpill').forEach((el) => { el.outerHTML = pill(); }); tabTitle(); };
ACT.stMenu = (b) => { const menu = b.parentNode.querySelector('.stmenu'); const open = menu.hidden; document.querySelectorAll('.stmenu').forEach((x) => { x.hidden = true; }); menu.hidden = !open; };
document.addEventListener('click', (e) => { if (!e.target.closest('.stpill')) document.querySelectorAll('.stmenu').forEach((x) => { x.hidden = true; }); });
ACT.stSet = async (b) => {
  try {
    const was = ST.me.current; gotMe(await api('PUT', '/api/status/me', { typeId: +b.dataset.id })); repaint();
    const now = ST.me.current, t = ST.me.types.find((x) => x.id === now.id), w = ST.me.types.find((x) => x.id === was.id);
    toast(ST.me.builds && t.pauses && !(w && w.pauses) ? 'You’re on ' + now.name + '. Your running builds are paused.' : ST.me.builds && !t.pauses && w && w.pauses ? 'You’re ' + now.name + '. Builds paused for your ' + w.name.toLowerCase() + ' are running again.' : 'You’re on ' + now.name + '.');
    if (/^#\/builds/.test(location.hash)) window.CD.route(); else live();   // builds show paused/resumed; elsewhere just the status parts redraw
  } catch (e) { toast(e.message); }
};
// the open page checks in every 2 minutes; after 10 minutes without one, the server sets Offline
async function ping() {
  if (S.me && ST.mgr && ST.mgr.shared) { try { const open = !!document.querySelector('.stmenu:not([hidden])'); ST.mgr = await api('POST', '/api/presence/ping'); if (!open) repaint(); } catch {} }
  if (!ST.me || !ST.me.on || !S.me) return; try { const open = !!document.querySelector('.stmenu:not([hidden])'); gotMe(await api('POST', '/api/status/ping')); if (!open) repaint(); else tickPill(); } catch {} }
setInterval(ping, 120e3);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { ping(); live(); } });   // back to the tab: catch the board up

// ---------- the Team status page ----------
async function viewStatus(tid, tab) {
  clearInterval(ST.timer); ST.timer = null;
  const ts = S.nav.status || [];
  if (!ts.length) return shell('status', '<h1>Today</h1><div class="card pad emptyc"><span class="emptyart">' + ic('status') + '</span><p class="sub">None of your teams use Team status. A team’s manager turns it on under <b>Team overview › Actions › Modules</b>.</p></div>');
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === ST.team) || ts[0]; ST.team = team.id;
  const lead = team.role !== 'agent';
  // managers and directors run their teams' status from Today (Right now, History and Settings); Team status is the agents' page
  if (lead && window.CDSCHED) { location.replace('#/today/' + team.id + (tab === 'history' || tab === 'settings' ? '/' + tab : '')); return; }
  ST.tab = ['board', 'history', 'settings'].includes(tab) && (tab !== 'settings' || lead) ? tab : 'board';
  const tb = (k, l) => '<a href="#/status/' + team.id + '/' + k + '" class="' + (ST.tab === k ? 'on' : '') + '"' + (ST.tab === k ? ' aria-current="page"' : '') + '>' + l + '</a>';
  shell('status', '<header class="between"><div><h1>Today' + helpLink('team-status') + '</h1><p class="sub">' + (lead ? 'What everyone on <b>' + esc(team.name) + '</b> is on right now, and how their time adds up.' : 'What everyone on your team is on right now. Change yours from the top of the sidebar.') + '</p></div>' +
    (ts.length > 1 ? '<select data-change="stTeam" aria-label="Team" style="height:40px">' + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '') + '</header>' +
    (lead ? '<nav class="wbtabs" aria-label="Team status">' + tb('board', 'Right now') + tb('history', 'History') + tb('settings', 'Settings') + '</nav>' : todayTabs(team.id, false, ST.tab === 'board' ? 'now' : 'history')) + '<div id="stBody" class="stbody"></div>');
  if (ST.tab === 'board') { await paintBoard(); ST.timer = setInterval(() => { if ($('#stBody') && ST.tab === 'board') paintBoard().catch(() => {}); else clearInterval(ST.timer); }, 60e3); }
  else if (ST.tab === 'history') await paintHistory(); else await paintSettings();
}
CHANGE.stTeam = (el) => { location.hash = '#/status/' + el.value + '/' + ST.tab; };
// Break and Lunch: how long, and whether it's past the team's limit
const breakInfo = (p, d) => { const L = p.limits || d.limits, b = p.status.base, lim = L && (b === 'break' ? L.break : b === 'lunch' ? L.lunch : 0);   // someone on this team as an extra team has their home team's limits
  if (!p.since || (b !== 'break' && b !== 'lunch')) return null;
  const m = Math.max(0, Math.floor(((d.now || Date.now()) - p.since) / 60e3)); return { m, over: lim ? m - lim : 0, lim }; };
const board = (d, small) => {
  const counts = d.counts.filter((c) => c.count).map((c) => '<span class="stcount">' + dot(c.color) + '<b>' + c.count + '</b> ' + esc(c.name) + '</span>').join('');
  return '<div class="stcounts">' + (counts || '<span class="sub">Nobody has a status yet.</span>') + '</div>' +
    (d.people.length ? '<div class="stgrid' + (small ? ' small' : '') + '">' + d.people.map((p) => '<div class="stperson' + (p.off ? ' off' : '') + (p.me ? ' me' : '') + ((breakInfo(p, d) || {}).over > 0 ? ' over' : '') + '" style="--st:' + esc(p.status.color) + '">' + window.CD.av(p.name, 'sm', p.id) + '<div><b>' + esc(p.name) + (p.me ? ' <span class="muted">(you)</span>' : '') + (p.home ? ' <span class="muted" style="font-weight:500">· ' + esc(p.home) + '</span>' : '') + '</b><span>' + dot(p.status.color) + esc(p.status.name) + (p.since && !p.off ? ' · ' + (breakInfo(p, d) ? (breakInfo(p, d).over > 0 ? '<b class="stover">' + breakInfo(p, d).m + ' min, ' + breakInfo(p, d).over + ' over</b>' : breakInfo(p, d).m + ' min' + (breakInfo(p, d).lim ? ' of ' + breakInfo(p, d).lim : '')) : since(p.since)) : '') + '</span>' + (p.scheduled ? '<span class="stsched' + (p.scheduled.name && p.scheduled.name !== p.status.name && !p.off ? ' diff' : '') + '">Scheduled: ' + esc(p.scheduled.label) + '</span>' : '') + (p.breaks ? '<span class="stsched' + (p.breaks.outside || p.breaks.used > p.breaks.breaks ? ' diff' : '') + '">' + (p.me ? esc(p.breaks.left) + ' today' : 'Today: ' + esc(p.breaks.label)) + '</span>' : '') +
    (p.forcedAt ? '<span class="stsched">Set to Offline by a manager, from ' + timeOf(zd(p.forcedAt)) + '</span>' : '') + (p.force ? forceBtn(d, p) : '') + '</div></div>').join('') + '</div>' : emptyBlock('users', 'No agents on this team yet.'));
};
// ---------- Set to Offline (the manager, or a read-write shadow): for an agent who forgot, from the time they actually went ----------
const forceBtn = (d, p) => '<button type="button" class="linkbtn stforce" data-act="stForce" data-team="' + d.team.id + '" data-u="' + p.id + '" data-name="' + esc(p.name) + '" data-st="' + esc(p.status.name) + '" data-since="' + (p.since || 0) + '" data-end="' + (p.force.shiftEnd || 0) + '">' + ic('power') + ' Set to Offline…</button>';
// Set to Offline lets the manager say which time zone the times they type are in (their own to start; it sticks while
// the page is open). wallZ/atZ come from schedules.js (always loaded).
const offTz = () => ST.offTz || window.CDSCHED.myTz();
const zin = (ms, tz) => { const w = window.CDSCHED.wallZ(tz, ms), [y, m, d] = w.day.split('-').map(Number); return new Date(y, m - 1, d, Math.floor(w.min / 60), w.min % 60); };   // a moment as a clock in that zone
const tzPick = (act) => '<label class="f">Times are in<select name="tz" data-change="' + act + '">' + window.CDSCHED.tzOptions(offTz()) + '</select></label>';
const tzNote = (tz) => (tz === window.CDSCHED.myTz() ? '' : ' (' + window.CDSCHED.tzName(tz) + ')');
// a clock time ("17:30") in that zone as the latest moment it happened
function clockMs(v, tz) {
  const [h, m] = String(v).split(':').map(Number), Z = window.CDSCHED, w = Z.wallZ(tz, Date.now()); let r = Z.atZ(tz, w.day, h * 60 + (m || 0));
  if (r > Date.now()) { const [y, mo, d] = w.day.split('-').map(Number); r = Z.atZ(tz, new Date(Date.UTC(y, mo - 1, d - 1)).toISOString().slice(0, 10), h * 60 + (m || 0)); }
  return r;
}
// a moment as "8am", with the day when it isn't the same day as `ref` ("8am Fri")
const stamp = (ms, ref, tz) => { const a = tz ? zin(ms, tz) : zd(ms), b = tz ? zin(ref, tz) : zd(ref); return timeOf(a) + (a.toDateString() === b.toDateString() ? '' : ' ' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][a.getDay()]); };
// a datetime-local box: its value for a moment, and the moment for its value, in the zone picked
const dtVal = (ms, tz) => { const w = window.CDSCHED.wallZ(tz, ms); return w.day + 'T' + String(Math.floor(w.min / 60)).padStart(2, '0') + ':' + String(w.min % 60).padStart(2, '0'); };
const dtMs = (v, tz) => { const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(v || '')); return m ? window.CDSCHED.atZ(tz, m[1], +m[2] * 60 + +m[3]) : null; };
// ---------- Set to Offline on an earlier day (History › someone's day by day): when they went, and when it stops ----------
const PAST = { uid: null, now: false, plan: null };
ACT.stPast = async (el) => {
  const uid = ST.hist.person, base = '/api/teams/' + ST.team + '/status/people/' + uid;
  let p; try { p = await api('GET', base + '/offline-plan?day=' + el.dataset.date); } catch (e) { toast(e.message); return; }
  Object.assign(PAST, { uid, now: p.why === 'now', plan: p, base, tz: offTz() });
  const first = p.name.split(' ')[0];
  modal('<form id="stPastF" data-form="stPast"><h2>Set ' + esc(first) + ' to Offline</h2><p class="sub">For when ' + esc(first) + ' forgot to change status. Everything from when they went offline until the stop time becomes Offline. You can fix the last 7 days.</p>' +
    '<div class="row"><label class="f">Went offline<input type="datetime-local" name="at" step="60" value="' + dtVal(p.at, PAST.tz) + '" data-change="stPastTime"></label>' +
    '<label class="f">Until<input type="datetime-local" name="until" step="60" value="' + dtVal(p.until, PAST.tz) + '" data-change="stPastTime"></label></div>' + tzPick('stPastTz') +
    '<p class="sub" id="stPastWhy" style="font-size:13px"></p><div class="banner info" id="stPastPv"></div><div class="err" id="stPastErr"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Set to Offline</button></div></form>');
  paintPast();
};
function paintPast() {
  const p = PAST.plan, why = $('#stPastWhy'), pv = $('#stPastPv'); if (!why || !pv) return;
  why.textContent = PAST.now ? 'They’re still on it, so they stay Offline from then.' : p.why === 'shift' ? 'Until starts at their next shift.' : p.why === 'change' ? 'Until starts at their next status change.' : '';
  const list = p.replaced.map((r) => esc(r.name) + ' ' + timeOf(zin(r.from, PAST.tz)) + '–' + stamp(r.to, r.from, PAST.tz)).join(', ');
  pv.innerHTML = (list ? 'Becomes Offline: <b>' + list + '</b>' + (PAST.now ? ', and from now on' : '') + '.' : 'They were already Offline then.') +
    (p.builds.paused ? ' ' + p.builds.paused + ' running build' + (p.builds.paused === 1 ? ' stops' : 's stop') + ' counting for that time.' : '') +
    (p.builds.skipped ? ' ' + p.builds.skipped + ' build' + (p.builds.skipped === 1 ? ' was' : 's were') + ' worked on in that time, so ' + (p.builds.skipped === 1 ? 'it’s' : 'they’re') + ' left as ' + (p.builds.skipped === 1 ? 'it was' : 'they were') + '.' : '');
}
CHANGE.stPastTime = async (el) => {
  const f = $('#stPastF'), at = dtMs(f.at.value, PAST.tz), until = dtMs(f.until.value, PAST.tz); if (at == null || until == null) return;
  if (el.name === 'until') PAST.now = false;
  if (el.name === 'at' && PAST.plan.why !== 'picked') {   // a new start: the stop time follows it, unless the manager picked one
    try { const p = await api('GET', PAST.base + '/offline-plan?at=' + at); PAST.plan = p; PAST.now = p.why === 'now'; f.until.value = dtVal(p.until, PAST.tz); paintPast(); } catch (e) { $('#stPastErr').textContent = e.message; }
    return;
  }
  try { const p = await api('GET', PAST.base + '/offline-plan?at=' + at + '&until=' + until); PAST.plan = { ...p, why: PAST.now ? 'now' : 'picked' }; $('#stPastErr').textContent = ''; paintPast(); } catch (e) { $('#stPastErr').textContent = e.message; }
};
// another zone picked: the boxes keep the same moments, shown as that zone's clock
CHANGE.stPastTz = (el) => { const f = $('#stPastF'), at = dtMs(f.at.value, PAST.tz), until = dtMs(f.until.value, PAST.tz); PAST.tz = ST.offTz = el.value; if (at != null) f.at.value = dtVal(at, PAST.tz); if (until != null) f.until.value = dtVal(until, PAST.tz); paintPast(); };
FORM.stPast = async (fd) => {
  const at = dtMs(fd.at, PAST.tz), until = dtMs(fd.until, PAST.tz), tz = PAST.tz, err = $('#stPastErr'), first = PAST.plan.name.split(' ')[0];
  if (at == null || until == null) { err.textContent = 'Pick when they went offline and when it stops.'; return; }
  try {
    const r = await api('POST', PAST.base + '/offline', { at, until: PAST.now ? 'now' : until }), team = ST.team;
    closeModal();
    toast(first + ' is Offline ' + (r.until ? timeOf(zin(r.at, tz)) + '–' + stamp(r.until, r.at, tz) : 'from ' + timeOf(zin(r.at, tz))) + tzNote(tz) + '.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/teams/' + team + '/status/forced/' + r.id + '/undo'); toast('Put back.'); } catch (e) { toast(e.message); } paintHistory(); } });
    paintHistory();
  } catch (e) { err.textContent = e.message; }
};
const hhmm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
const FORCE = { d: null, tz: null };
const forceSince = () => 'Any time after they went on ' + esc(FORCE.d.st) + ' at ' + timeOf(zin(FORCE.d.since, FORCE.tz)) + '.';
ACT.stForce = async (el) => {
  const D = el.dataset, sinceMs = +D.since, end = +D.end, t0 = Date.now(), first = D.name.split(' ')[0];
  const def = end && end >= sinceMs && end <= t0 ? end : t0;   // their scheduled shift end, when it's after they went on this status
  FORCE.d = { team: D.team, u: D.u, first, st: D.st, since: sinceMs }; FORCE.tz = offTz();
  modal('<form id="stForceF" data-form="stForce"><h2>Set ' + esc(first) + ' to Offline</h2><p class="sub">When did ' + esc(first) + ' actually go offline? <span id="stForceSince">' + forceSince() + '</span> Their history, schedule numbers and builds count them Offline from then.</p>' +
    '<div class="row"><label class="f">Went offline at<input type="time" name="at" step="60" value="' + hhmm(zin(def, FORCE.tz)) + '" required></label>' + tzPick('stForceTz') + '</div><div class="err" id="stForceErr"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Set to Offline</button></div></form>');
};
CHANGE.stForceTz = (el) => { const f = $('#stForceF'), at = f.at.value ? clockMs(f.at.value, FORCE.tz) : null; FORCE.tz = ST.offTz = el.value; if (at != null) f.at.value = hhmm(zin(at, FORCE.tz)); $('#stForceSince').innerHTML = forceSince(); };
FORM.stForce = async (fd) => {
  const D = FORCE.d, tz = FORCE.tz, err = $('#stForceErr'); if (!fd.at) { err.textContent = 'Pick a time.'; return; }
  const at = clockMs(fd.at, tz), fl = Math.floor(D.since / 60e3) * 60e3;
  if (at < fl) { err.textContent = at + 864e5 > Date.now() && at + 864e5 >= fl ? 'Pick a time that’s already happened.' : 'Pick a time after they went on ' + D.st + ' at ' + timeOf(zin(D.since, tz)) + '.'; return; }
  try {
    const r = await api('POST', '/api/teams/' + D.team + '/status/people/' + D.u + '/offline', { at });
    closeModal();
    toast(D.first + ' is Offline from ' + timeOf(zin(r.at, tz)) + tzNote(tz) + '.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/teams/' + D.team + '/status/forced/' + r.id + '/undo'); toast('Put back.'); } catch (e) { toast(e.message); } window.CD.route(); } });
    window.CD.route();
  } catch (e) { err.textContent = e.message; }
};
async function paintBoard() { const d = await api('GET', '/api/teams/' + ST.team + '/status'); const box = $('#stBody'); if (box) box.innerHTML = '<section class="card pad">' + board(d) + '</section><div id="tkHost"></div><div id="cmHost"></div>'; taskPaint(ST.team, false); commitPaint(ST.team, false); }
async function paintHistory() {
  const d = ST.hist = await api('GET', '/api/teams/' + ST.team + '/status/history?range=' + ST.range + (ST.range === 'week' && ST.back ? '&back=' + ST.back : '') + (ST.person ? '&person=' + ST.person : '')), T = new Map(d.types.map((t) => [t.id, t]));
  const RANGE = { day: 'Today', week: 'This week', month: 'This month', last30: 'Last 30 days' };
  const bar = (by, total) => '<div class="stbar">' + by.filter((x) => T.get(x.id).base !== 'offline').map((x) => '<span style="--st:' + esc(T.get(x.id).color) + ';flex:' + x.ms + '" title="' + esc(T.get(x.id).name) + ': ' + dur(x.ms) + '"></span>').join('') + '</div>';
  // a day as a timeline: the bar runs left to right in the order things happened, and pointing at a stretch says the status, when it started and ended, and how long it lasted
  const sp = (x) => (x.spans && x.spans.length ? x.spans : null), offT = (id) => T.get(id).base === 'offline';
  const line = (x, tot) => (sp(x) ? '<div class="stbar stline">' + sp(x).map((y) => '<span' + (offT(y.id) ? ' class="stgap"' : '') + ' style="flex:' + (y.to - y.from) + (offT(y.id) ? '' : ';--st:' + esc(T.get(y.id).color)) + '" title="' + esc(T.get(y.id).name) + ', ' + timeOf(zd(y.from)) + '–' + (y.open ? 'now' : timeOf(zd(y.to))) + ': ' + dur(y.to - y.from) + '"></span>').join('') + '</div>' : bar(x.by, tot));
  const used = d.types.filter((t) => t.base !== 'offline' && d.people.some((p) => p.by.some((x) => x.id === t.id)));
  const table = d.people.length ? '<div class="scroll"><table><thead><tr><th>' + (d.mine ? 'You' : 'Agent') + '</th>' + used.map((t) => '<th class="num">' + dot(t.color) + esc(t.name) + '</th>').join('') + '<th class="num">Total</th><th style="width:30%"></th></tr></thead><tbody>' +
    d.people.map((p) => '<tr' + (d.mine ? '' : ' class="sttr" data-act="stPerson" data-id="' + p.id + '"') + '><td>' + esc(p.name) + (p.left ? ' <span class="muted">(left the team)</span>' : '') + (p.notes && !d.mine ? ' <span class="stnn" title="' + p.notes + (p.notes === 1 ? ' note' : ' notes') + ' on days in this period">' + ic('notes') + p.notes + '</span>' : '') + '</td>' + used.map((t) => { const x = p.by.find((y) => y.id === t.id); return '<td class="num">' + (x ? dur(x.ms) : '–') + '</td>'; }).join('') + '<td class="num"><b>' + dur(p.total) + '</b></td><td>' + bar(p.by, p.total) + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="empty">No history in this period.</p>';
  const who = d.person && d.people.find((p) => p.id === d.person);
  const daysBox = d.days && d.days.length ? '<section class="card"><div class="cardhead"><h2>' + (d.mine ? 'Day by day' : esc(who ? who.name : '') + ', day by day') + '</h2>' + (d.mine ? '' : '<button class="linkbtn" data-act="stPerson" data-id="">Close</button>') + '</div><div class="stdays">' +
    d.days.filter((x) => x.by.length || new Date(x.day).getDay() % 6).map((x) => { const tot = x.by.reduce((s, y) => s + y.ms, 0), dd = new Date(x.day); return '<div class="stday"><span class="sub">' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dd.getDay()] + ', ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dd.getMonth()] + ' ' + dd.getDate() + '</span>' + (tot ? line(x, tot) : '<div class="stbar empty"></div>') + '<span class="num">' + (tot ? dur(tot) : '–') + '</span>' +
      '<div class="stdnotes" id="stdn' + x.date + '">' + dayNotesHtml(x, d) + '</div></div>'; }).join('') + '</div>' +
    '<p class="sub" style="font-size:12px;padding:0 20px 14px">' + used.map((t) => dot(t.color) + esc(t.name)).join(' &nbsp; ') + '</p></section>' : '';
  // a week: this one, last week, or any week before (‹ ›)
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], md = (t) => { const x = new Date(t); return M[x.getMonth()] + ' ' + x.getDate(); };
  const wkEnd = new Date(d.from); wkEnd.setDate(wkEnd.getDate() + 6);
  const wkLabel = d.back === 0 ? 'This week' : d.back === 1 ? 'Last week' : 'Week of ' + md(d.from);
  const weekNav = d.range === 'week' ? '<span class="row sthweek" style="gap:6px;align-items:center"><button class="btn sm" data-act="stBack" data-d="1" aria-label="The week before"' + (d.back >= 56 ? ' disabled' : '') + '>‹</button><b>' + wkLabel + '</b><span class="muted" style="font-size:13px">' + md(d.from) + ' – ' + md(wkEnd) + '</span><button class="btn sm" data-act="stBack" data-d="-1" aria-label="The week after"' + (d.back ? '' : ' disabled') + '>›</button></span>' : '';
  $('#stBody').innerHTML = '<section class="card"><div class="cardhead"><h2>' + (d.mine ? 'Your time' : 'Time in each status') + '</h2><span class="row" style="gap:10px;align-items:center">' + weekNav + '<select data-change="stRange" aria-label="Period" style="height:34px">' + Object.entries(RANGE).map(([k, l]) => '<option value="' + k + '"' + (k === d.range ? ' selected' : '') + '>' + (k === 'week' ? 'By week' : l) + '</option>').join('') + '</select>' +
    (d.people.length ? '<button class="btn sm" data-act="stCsv">Download CSV</button>' : '') + '</span></div>' + table +
    (d.mine ? '' : '<p class="sub" style="font-size:13px;padding:0 20px 14px">Offline isn’t counted. Click someone to see their days.</p>') + '</section>' + daysBox;
}
// notes on a day: why the day looks the way it does (the agent's own, or the manager's), under that day's bar
const dayNotesHtml = (x, d) => (x.forced || []).map((f) => '<p class="stdnote">' + ic('power') + '<span>Set to Offline ' + (f.until ? timeOf(zd(f.at)) + '–' + stamp(f.until, f.at) : 'from ' + timeOf(zd(f.at))) + ' by ' + esc(f.by) + '</span></p>').join('') +
  (d.canForce && x.day + 864e5 > d.forceOldest ? '<button class="linkbtn stdadd stforce" data-act="stPast" data-date="' + x.date + '">' + ic('power') + ' Set to Offline…</button>' : '') + (x.notes || []).map((n) => '<p class="stdnote">' + ic('notes') + '<span><b>' + (n.mine ? 'You' : esc(n.by)) + ':</b> ' + esc(n.text) + '</span>' + (n.mine ? '<button class="ibtn del" data-act="stNoteDel" data-id="' + n.id + '" data-date="' + x.date + '" aria-label="Remove this note">' + ic('close') + '</button>' : '') + '</p>').join('') +
  (d.canNote ? '<button class="linkbtn stdadd" data-act="stNoteAdd" data-date="' + x.date + '">' + ((x.notes || []).length ? 'Add another note' : 'Add a note') + '</button>' : '');
const dayNotesSet = (date, notes) => { const x = ST.hist && ST.hist.days && ST.hist.days.find((y) => y.date === date); if (!x) return; x.notes = notes; const box = $('#stdn' + date); if (box) box.innerHTML = dayNotesHtml(x, ST.hist); };
ACT.stNoteAdd = (b) => {
  const date = b.dataset.date, dd = new Date(date + 'T12:00:00');
  modal('<h2>Note for ' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dd.getDay()] + ', ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dd.getMonth()] + ' ' + dd.getDate() + '</h2><p class="sub" style="margin-bottom:12px">' + (ST.hist.mine ? 'Say why this day looks the way it does, like a long call that ran into lunch. Your manager and director can read it.' : 'Say why this day looks the way it does. The agent and your director can read it.') + '</p>' +
    '<form data-form="stNote"><input type="hidden" name="date" value="' + esc(date) + '"><label class="f">Note<textarea name="text" rows="3" maxlength="500" required></textarea></label><p class="err"></p><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save note</button></div></form>');
};
FORM.stNote = async (fd) => {
  const date = fd.date, r = await api('POST', '/api/teams/' + ST.team + '/status/day-notes', { date, text: fd.text, person: ST.hist.person });
  closeModal(); dayNotesSet(date, r.notes); toast('Note saved.');
};
ACT.stNoteDel = async (b) => {
  const id = b.dataset.id, date = b.dataset.date, url = '/api/teams/' + ST.team + '/status/day-notes/' + id + '/remove';
  try { dayNotesSet(date, (await api('POST', url, {})).notes); toast('Note removed.', { label: 'Undo', fn: async () => { try { dayNotesSet(date, (await api('POST', url, { undo: true })).notes); } catch (e) { toast(e.message); } } }); } catch (e) { toast(e.message); }
};
CHANGE.stRange = (el) => { ST.range = el.value; ST.back = 0; paintHistory(); };
ACT.stBack = (el) => { ST.back = Math.max(0, Math.min(56, ST.back + +el.dataset.d)); paintHistory(); };
// the table as a spreadsheet: hours in each status (decimal), one row per person, the same rows the page shows
ACT.stCsv = () => {
  const d = ST.hist; if (!d) return;
  const used = d.types.filter((t) => t.base !== 'offline' && d.people.some((p) => p.by.some((x) => x.id === t.id)));
  const h = (ms) => (Math.round(ms / 36e3) / 100).toFixed(2), cell = (v) => { const x = String(v == null ? '' : v); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
  const lines = [['Agent'].concat(used.map((t) => t.name + ' (hrs)'), ['Total (hrs)'])].concat(d.people.map((p) => [p.name + (p.left ? ' (left the team)' : '')].concat(used.map((t) => { const x = p.by.find((y) => y.id === t.id); return x ? h(x.ms) : '0.00'; }), [h(p.total)])));
  const day = (t) => { const x = new Date(t); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const team = ((S.nav.status || []).find((t) => t.id === ST.team) || { name: 'team' }).name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'team';
  download('status-' + team + '-' + day(d.from) + '.csv', lines.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n', 'text/csv');
  toast('Downloaded. Times are in hours; Offline isn’t counted.');
};
ACT.stPerson = (el) => { ST.person = el.dataset.id ? +el.dataset.id : null; paintHistory(); };

// ---------- settings (the manager) ----------
async function paintSettings() {
  const st = ST.st = await api('GET', '/api/teams/' + ST.team + '/status/settings'), E = st.canEdit;
  const list = st.types.filter((t) => !t.retired), own = list.filter((t) => !t.base), gone = st.types.filter((t) => !t.base && t.retired);
  // every status can move; the built-in ones can't be renamed or removed
  const slot = (h) => '<span class="stslot">' + h + '</span>';   // fixed columns, so the arrows line up on every row
  const row = (t, i) => '<div class="strow"><input type="color" value="' + esc(t.color) + '" data-change="stColor" data-tid="' + t.id + '" aria-label="Color for ' + esc(t.name) + '"' + (E ? '' : ' disabled') + ' class="stcolor">' +
    (t.base ? '<span class="stbasename"><b>' + esc(t.name) + '</b><span class="muted">' + (t.pauses && st.builds ? 'built in · pauses builds' : 'built in') + '</span></span>' : '<input value="' + esc(t.name) + '" maxlength="30" aria-label="Status name" data-tid="' + t.id + '"' + (E ? '' : ' disabled') + '>') +
    // "Remind after": the agent's browser tab reminds them to change status (Break and Lunch use their limits; never Available or Offline)
    (t.base === 'break' || t.base === 'lunch' ? '<span class="stremind muted">Reminds at the ' + esc(t.name.toLowerCase()) + ' limit</span>' : t.remind == null ? '<span class="stremind"></span>' :
      // a status the team added has its own switch (off to start); Away just has the minutes
      '<span class="stremind' + (t.remindOn === false ? ' off' : '') + '">' + (t.remindOn !== undefined ? '<label class="stremon"><input type="checkbox" data-change="stRemindOn" data-tid="' + t.id + '"' + (t.remindOn ? ' checked' : '') + (E ? '' : ' disabled') + ' aria-label="Remind on ' + esc(t.name) + '"> Remind</label> after' : 'Remind after') +
      ' <input type="number" min="0" max="480" step="5" value="' + t.remind + '" data-change="stRemind" data-tid="' + t.id + '" aria-label="Remind after how many minutes on ' + esc(t.name) + '"' + (E && t.remindOn !== false ? '' : ' disabled') + '> min</span>') +
    // with Website builds on, a status the manager added can pause builds too (not the one for building)
    (st.builds && !t.base ? '<label class="stpause" title="' + (t.id === st.buildType ? 'This is the status for building, so it can’t pause builds' : 'Going on this status pauses the agent’s running builds') + '"><input type="checkbox" data-change="stPauses" data-tid="' + t.id + '"' + (t.pauses ? ' checked' : '') + (E && t.id !== st.buildType ? '' : ' disabled') + '> Pauses builds</label>' : st.builds ? '<span class="stpause"></span>' : '') +
    (E ? slot(t.base ? '' : '<button class="btn sm" data-act="stRename" data-tid="' + t.id + '">Rename</button>') + '<button class="btn sm" data-act="stMove" data-i="' + i + '" data-d="-1"' + (i ? '' : ' disabled') + ' aria-label="Move ' + esc(t.name) + ' up">↑</button><button class="btn sm" data-act="stMove" data-i="' + i + '" data-d="1"' + (i < list.length - 1 ? '' : ' disabled') + ' aria-label="Move ' + esc(t.name) + ' down">↓</button>' + slot(t.base ? '' : '<button class="btn sm danger" data-act="stRemove" data-tid="' + t.id + '">Remove</button>') : '') + '</div>';
  $('#stBody').innerHTML = '<section class="card pad"><h2>Statuses</h2><p class="sub" style="font-size:13px;margin:4px 0 12px">Available, Away, Break, Lunch and Offline are always there. Add what your team works on, like Builds, Email or Callbacks, and put them in the order you want: it’s the order in everyone’s status menu.</p><p class="sub" style="font-size:13px;margin:0 0 12px"><b>Remind after</b>: once an agent has been on a status this long, their CrewDesk browser tab flashes and gets an amber dot to remind them to change it. Use 0 for never. Statuses your team added only remind when you tick <b>Remind</b>. Break and Lunch remind at their limits below; Available and Offline never do. Only the agent sees it.</p>' +
      '<div class="wbtypes' + (st.builds ? ' withpause' : '') + '">' + list.map(row).join('') + '</div>' +
      (E ? '<form class="row" data-form="stAdd" style="margin-top:12px"><input type="color" name="color" value="#2F5BEA" class="stcolor" aria-label="Color"><input name="name" placeholder="New status, like Builds" maxlength="30" required style="flex:1 1 200px"><button class="btn primary">Add status</button></form>' : '') +
      (gone.length ? '<p class="sub" style="font-size:13px;margin-top:12px">Removed (kept in history): ' + gone.map((t) => esc(t.name)).join(', ') + '</p>' : '') + '</section>' +
    '<section class="card pad"><h2>Break and lunch</h2><p class="sub" style="font-size:13px;margin:4px 0 12px">The board shows how long someone has been on Break or Lunch, and turns their card amber when they go past these limits. Time over shows in Schedule › Scheduled vs actual. Use 0 for no limit.</p>' +
      '<div class="row" style="gap:14px"><label class="f" style="max-width:160px">Break (minutes)<input type="number" min="0" max="240" step="1" value="' + st.limits.break + '" data-change="stLimit" data-k="breakLimit"' + (E ? '' : ' disabled') + '></label><label class="f" style="max-width:160px">Lunch (minutes)<input type="number" min="0" max="240" step="1" value="' + st.limits.lunch + '" data-change="stLimit" data-k="lunchLimit"' + (E ? '' : ' disabled') + '></label></div></section>' +
    '<section class="card pad"><h2>On Home</h2><label class="wbopt"><input type="checkbox" data-change="stDeptBreaks"' + (st.deptBreaks ? ' checked' : '') + (E && st.department ? '' : ' disabled') + '><span><b>Count Break and Lunch across the whole department</b><br><span class="sub" style="font-size:13px">' +
      (st.department ? 'Everyone on the team sees, on Home, how many people in ' + esc(st.department) + ' are on Break and on Lunch, so they can plan theirs. Pointing at the Break or Lunch dot lists who (first name, team and how long). The other statuses, and the Team status page, stay just your team.' : 'This team isn’t in a department.') + '</span></span></label>' +
      // which of the department's teams count: some teams take their breaks separately
      (st.deptBreaks && st.deptTeams && st.deptTeams.length > 1 ? '<div class="stdeptteams"><p class="sub" style="font-size:13px;margin:10px 0 6px"><b>Teams in the count</b>. Untick a team to leave it out, for example one that takes its breaks separately.</p><div class="checklist">' +
        st.deptTeams.map((t) => '<label><input type="checkbox" data-change="stDeptTeam" value="' + t.id + '"' + (t.counted ? ' checked' : '') + (t.mine || !E ? ' disabled' : '') + '> ' + esc(t.name) + (t.mine ? ' <span class="muted">(your team, always counted)</span>' : '') + '</label>').join('') + '</div></div>' : '') + '</section>' +
    (st.builds ? '<section class="card pad"><h2>Website builds</h2><p class="sub" style="font-size:13px;margin:4px 0 12px">Starting or resuming a build puts the agent on this status. Away, Break, Lunch and Offline pause their running builds, and so does any status you tick <b>Pauses builds</b> for above. Coming back starts them again. A change to <b>Pauses builds</b> takes effect the next time each agent changes their status.</p>' +
      '<label class="f" style="max-width:320px">Status while building<select data-change="stBuildType"' + (E ? '' : ' disabled') + '><option value="">None (don’t change their status)</option>' + own.map((t) => '<option value="' + t.id + '"' + (t.id === st.buildType ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select></label>' +
      (own.length ? '' : '<p class="sub" style="font-size:13px;margin-top:8px">Add a status like Builds above first.</p>') + '</section>' : '');
}
FORM.stAdd = async (v, f) => { await api('POST', '/api/teams/' + ST.team + '/status/types', { name: v.name, color: v.color }); f.reset(); await paintSettings(); await load(); repaint(); toast('Status added.'); };
ACT.stRename = async (el) => { try { await api('PATCH', '/api/teams/' + ST.team + '/status/types/' + el.dataset.tid, { name: document.querySelector('.wbtypes input[data-tid="' + el.dataset.tid + '"]:not([type=color])').value }); await paintSettings(); toast('Renamed.'); } catch (e) { toast(e.message); } };
CHANGE.stColor = async (el) => { try { await api('PATCH', '/api/teams/' + ST.team + '/status/types/' + el.dataset.tid, { color: el.value }); await load(); repaint(); } catch (e) { toast(e.message); } };
ACT.stRemove = async (el) => { const t = ST.st.types.find((x) => x.id === +el.dataset.tid); const tm = ST.team; await api('PATCH', '/api/teams/' + tm + '/status/types/' + t.id, { retired: true }); await paintSettings(); toast(t.name + ' removed. Anyone on it went to Available.', { label: 'Undo', fn: async () => { await api('PATCH', '/api/teams/' + tm + '/status/types/' + t.id, { retired: false }); toast(t.name + ' is back.'); await paintSettings(); } }); };
ACT.stMove = async (el) => { try { const ids = ST.st.types.filter((t) => !t.retired).map((t) => t.id), i = +el.dataset.i, j = i + +el.dataset.d; [ids[i], ids[j]] = [ids[j], ids[i]]; await api('PUT', '/api/teams/' + ST.team + '/status/types/order', { ids }); await paintSettings(); await load(); repaint(); } catch (e) { toast(e.message); } };
CHANGE.stRemindOn = async (el) => {
  const tid = +el.dataset.tid, tm = ST.team, t = ST.st.types.find((x) => x.id === tid) || {}, on = el.checked;
  const save = (v) => api('PATCH', '/api/teams/' + tm + '/status/types/' + tid, { remindOn: v });
  try { await save(on); t.remindOn = on; if ($('#stBody')) await paintSettings();
    toast((t.name || 'That status') + (on ? ' reminds after ' + t.remind + ' minutes.' : ' won’t remind anyone.'), { label: 'Undo', fn: async () => { await save(!on); if (ST.team === tm && $('#stBody')) await paintSettings(); toast('Put back.'); } });
  } catch (e) { el.checked = !on; toast(e.message); }
};
CHANGE.stRemind = async (el) => {
  const tid = +el.dataset.tid, tm = ST.team, t = ST.st.types.find((x) => x.id === tid) || {}, was = t.remind, v = Math.max(0, Math.round(+el.value || 0));
  const save = (m) => api('PATCH', '/api/teams/' + tm + '/status/types/' + tid, { remind: m });
  try { await save(v); t.remind = v;
    toast(v ? (t.name || 'That status') + ' reminds after ' + v + ' minutes.' : (t.name || 'That status') + ' never reminds.', { label: 'Undo', fn: async () => { await save(was); if (ST.team === tm && $('#stBody')) await paintSettings(); toast('Put back.'); } });
  } catch (e) { el.value = was; toast(e.message); }
};
CHANGE.stLimit = async (el) => { try { await api('PUT', '/api/teams/' + ST.team + '/status/options', { [el.dataset.k]: +el.value }); toast(+el.value ? (el.dataset.k === 'breakLimit' ? 'Break' : 'Lunch') + ' limit: ' + el.value + ' minutes.' : 'No limit for ' + (el.dataset.k === 'breakLimit' ? 'Break.' : 'Lunch.')); } catch (e) { toast(e.message); } };
CHANGE.stDeptBreaks = async (el) => { try { await api('PUT', '/api/teams/' + ST.team + '/status/options', { deptBreaks: el.checked }); toast(el.checked ? 'Home now counts Break and Lunch for the whole department.' : 'Home counts just your team again.'); await paintSettings(); } catch (e) { el.checked = !el.checked; toast(e.message); } };
CHANGE.stDeptTeam = async () => { const skip = [...document.querySelectorAll('input[data-change=stDeptTeam]:not(:checked):not(:disabled)')].map((x) => +x.value); try { await api('PUT', '/api/teams/' + ST.team + '/status/options', { deptSkip: skip }); toast(skip.length ? skip.length + (skip.length === 1 ? ' team' : ' teams') + ' left out of the count.' : 'Every team in the department is counted.'); } catch (e) { toast(e.message); } };
CHANGE.stPauses = async (el) => {
  const tid = +el.dataset.tid, on = el.checked, tm = ST.team, name = (ST.st.types.find((x) => x.id === tid) || {}).name || 'That status';
  const save = (v) => api('PATCH', '/api/teams/' + tm + '/status/types/' + tid, { pauses: v });
  try { await save(on); await load(); repaint();
    toast(name + (on ? ' pauses builds now.' : ' doesn’t pause builds anymore.') + ' It applies the next time someone changes their status.', { label: 'Undo', fn: async () => { await save(!on); await load(); repaint(); if (ST.team === tm && $('#stBody')) await paintSettings(); toast('Put back.'); } });
  } catch (e) { el.checked = !on; toast(e.message); }
};
CHANGE.stBuildType = async (el) => { try { await api('PUT', '/api/teams/' + ST.team + '/status/options', { buildType: el.value ? +el.value : null }); toast(el.value ? 'Building now sets that status.' : 'Building no longer changes anyone’s status.'); } catch (e) { toast(e.message); } };

// ---------- Home: the team board, small ----------
// on Home: just how many are on each status; the people are on the Team status page
async function homeCard() {
  const ts = S.nav.status || []; if (!ts.length) return '';
  // today's shifts sit in this card too, in place of a separate Team today card: always for leads, and for agents while the
  // manager has "Agents see: the whole team" on
  const lanes = window.CDSCHED && window.CDSCHED.homeTeamParts ? (await window.CDSCHED.homeTeamParts()).filter((p) => p.whole) : [];
  const mgrs = mgrRowHtml(await mgrList());   // shown once, at the top of the card
  if (S.me.role === 'director' && ts.length > 1) return deptCard(ts.slice(0, 12), mgrs);
  const one = ts.length === 1;
  let boards = (await Promise.all(ts.slice(0, 3).map((t) => api('GET', '/api/teams/' + t.id + '/status').then((d) => ({ t, d })).catch(() => null)))).filter(Boolean);
  if (!boards.length) return '';
  // on more than one team: your home team first, and each person shows once. Anyone on your home team (you too) shows
  // only in its section; the other sections list just the people who aren't on your home team, and count only them.
  if (!one) {
    const hi = boards.findIndex((x) => x.d.people.some((p) => p.me && !p.home));
    if (hi > 0) boards.unshift(boards.splice(hi, 1)[0]);
    const homeIds = new Set(hi >= 0 ? boards[0].d.people.map((p) => p.id) : []);
    boards.forEach((x, i) => {
      if (hi >= 0 && i === 0) return;
      const drop = x.d.people.filter((p) => homeIds.has(p.id) || (p.me && p.home)); if (!drop.length) return;
      const same = (c, p) => (c.base === 'offline' ? p.off : !p.off && (c.id === p.status.id || (p.status.base && c.base === p.status.base)));
      x.d.people = x.d.people.filter((p) => !drop.includes(p)); x.alsoHome = drop.some((p) => !p.off) ? boards[0].t.name : null;
      x.d.counts = x.d.counts.map((c) => ({ ...c, count: Math.max(0, c.count - drop.filter((p) => same(c, p)).length) }));
    });
  }
  const parts = boards.map(({ t, d, alsoHome }) => {
    const tt = lanes.find((p) => p.id === t.id);
    // the team at a glance: one bar split by status, then a count for each; Offline sits apart at the end.
    // With the manager's setting on, the Break and Lunch counts are the whole department's, marked with a ringed dot.
    const D = d.dept, wide = (c) => !!D && (c.base === 'break' || c.base === 'lunch');
    const mine = d.people.find((p) => p.me);
    const team = d.counts.filter((c) => c.count && c.base !== 'offline'), off = (d.counts.find((c) => c.base === 'offline') || {}).count || 0, total = team.reduce((n, c) => n + c.count, 0);
    const shown = d.counts.filter((c) => c.base !== 'offline' && (wide(c) ? true : c.count)).map((c) => (wide(c) ? { ...c, count: D[c.base], dept: true } : c));
    const seg = team.map((c) => '<span style="--st:' + esc(c.color) + ';flex:' + c.count + '" title="' + c.count + ' ' + esc(c.name) + '"></span>').join('');
    const chip = (c) => '<span class="stchip' + (c.dept ? ' dept' : '') + '"' + (c.dept ? ' tabindex="0"' : '') + '><span class="stdot' + (c.dept ? ' ring' : '') + '" style="--st:' + esc(c.color) + '"></span><b>' + c.count + '</b>' + esc(c.name) + (c.dept ? '<span class="sr"> across ' + esc(D.name) + '</span>' + deptWho(D, c, d.now) : '') + '</span>';
    const online = total ? total + ' of ' + (total + off) + ' online' : alsoHome ? 'Everyone online is in ' + esc(alsoHome) + ' above' : 'Nobody’s online';
    // one team: its own card. Several (someone on more than one team): one card, a section for each team under one header
    // with today's schedule inside it's the one Team today card: each person's shift, with their status as the ring on their picture
    const head = one ? '<a class="sthead" href="#/status/' + t.id + '"><h2>' + (tt ? 'Team today' : 'Team right now') + '</h2><span class="sub">' + online + '</span><span class="starrow" aria-hidden="true">›</span></a>'
      : '<a class="stteamhead" href="#/status/' + t.id + '"><b>' + esc(t.name) + '</b><span class="sub">' + online + '</span><span class="starrow" aria-hidden="true">›</span></a>';
    const body = (d.people.length && !tt ? '<div class="stppl">' + d.people.slice(0, 14).map((p) => '<span class="stpp' + (p.off ? ' off' : '') + '" style="--st:' + esc(p.status.color) + '" title="' + esc(p.name + ' · ' + p.status.name) + '">' + window.CD.av(p.name, 'sm', p.id) + '</span>').join('') + (d.people.length > 14 ? '<span class="stppm">+' + (d.people.length - 14) + '</span>' : '') + '</div>' : '') + (total ? '<div class="stbar big">' + seg + '</div>' : '') + '<div class="stchips">' + shown.map(chip).join('') + (off ? '<span class="stchip off"><span class="stdot" style="--st:var(--faint)"></span><b>' + off + '</b>Offline</span>' : '') +
        '</div>' + (D ? '<p class="stdeptnote"><span class="stdot ring" aria-hidden="true"></span><span>Break and Lunch count everyone in <b>' + esc(D.name) + '</b>, not just this team.</span></p>' : '') + (mine && mine.breaks ? '<p class="stmine">' + ic('hourglass') + '<span>You: <b>' + esc(mine.breaks.left) + '</b> today' + (mine.breaks.window && !mine.breaks.lunchTaken ? ' · lunch between ' + esc(mine.breaks.window) : '') + '</span></p>' : '') +
        (tt ? '<div class="sttt"><div class="between"><h3>Today’s schedule</h3><a href="#/schedule/' + t.id + '" class="dashlink">' + 'This week' + '</a></div>' + tt.html + '</div>' : '');
    return { html: one ? '<section class="card dash sthome">' + head + '<div class="stsum">' + mgrs + body + '</div></section>' : '<div class="stteam">' + head + body + '</div>', people: d.people };
  });
  const ok = parts.filter(Boolean); if (!ok.length) return '';
  if (one) return ok[0].html;
  const seen = new Map(); for (const x of ok) for (const p of x.people) seen.set(p.id, seen.get(p.id) || !p.off);   // anyone still on two of these teams counts once
  const all = seen.size, on = [...seen.values()].filter(Boolean).length;
  return '<section class="card dash sthome stmulti"><div class="sthead"><h2>Team right now</h2><span class="sub">' + (on ? on + ' of ' + all + ' online' : 'Nobody’s online') + '</span></div>' +
    '<div class="stsum">' + mgrs + ok.map((x) => x.html).join('') + '</div></section>';
}
// who's on Break or Lunch across the department (the manager's department setting): shown when you point at the dot
function deptWho(D, c, at) {
  const list = (D.who && D.who[c.base]) || [], long = (ms) => { const m = Math.max(0, Math.round(ms / 60e3)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
  return '<span class="stwho" role="tooltip"><b>On ' + esc(c.name) + ' across ' + esc(D.name) + '</b>' +
    (list.length ? list.map((x) => '<span class="stwhorow"><span class="stdot" style="--st:' + esc(c.color) + '"></span><span>' + esc(x.name) + ' <span class="muted">· ' + esc(x.team) + '</span></span><span class="muted">' + long((at || Date.now()) - x.since) + '</span></span>').join('') : '<span class="muted">Nobody right now</span>') + '</span>';
}
// a director's Home: one "Department right now" card. The managers row, then each team on one line (its status bar and who's
// online), opened to see its counts and today's schedule. Replaces a Team right now card per team and the Team today card.
async function deptCard(ts, mgrs) {
  const lanes = window.CDSCHED && window.CDSCHED.homeTeamParts ? await window.CDSCHED.homeTeamParts() : [];
  const boards = await Promise.all(ts.map((t) => api('GET', '/api/teams/' + t.id + '/status').catch(() => null)));
  let on = 0, all = 0;
  const rows = ts.map((t, i) => {
    const d = boards[i]; if (!d) return '';
    const team = d.counts.filter((c) => c.count && c.base !== 'offline'), off = (d.counts.find((c) => c.base === 'offline') || {}).count || 0, total = team.reduce((n, c) => n + c.count, 0);
    on += total; all += total + off;
    const seg = team.map((c) => '<span style="--st:' + esc(c.color) + ';flex:' + c.count + '" title="' + c.count + ' ' + esc(c.name) + '"></span>').join('');
    const chips = team.map((c) => '<span class="stchip"><span class="stdot" style="--st:' + esc(c.color) + '"></span><b>' + c.count + '</b>' + esc(c.name) + '</span>').join('');
    const tt = lanes.find((p) => p.id === t.id);
    return '<details class="stdteam"><summary><span class="stdname"><b>' + esc(t.name) + '</b><span class="sub">' + (total ? total + ' of ' + (total + off) + ' online' : 'Nobody’s online') + '</span></span>' +
      '<span class="stbar">' + (seg || '<span class="stbar0"></span>') + '</span>' + ic('chevdown') + '</summary><div class="stdbody">' + (chips ? '<div class="stchips">' + chips + '</div>' : '') +
      (tt ? '<div class="sttt"><div class="between"><h3>Today’s schedule</h3><a href="#/schedule/' + t.id + '" class="dashlink">This week</a></div>' + tt.html + '</div>' : '') +
      '<a class="dashlink" href="#/status/' + t.id + '">' + esc(t.name) + ' right now ›</a></div></details>';
  }).join('');
  return '<section class="card dash sthome stdept"><div class="sthead"><h2>Department right now</h2><span class="sub">' + on + ' of ' + all + ' online</span></div>' +
    '<div class="stsum">' + mgrs + rows + '</div></section>';
}
// Home's Needs your attention, for managers and directors: anyone on Break or Lunch past the team's limit
async function homeRows() {
  const ts = (S.nav.status || []).slice(0, 12); if (!ts.length || S.me.role === 'agent') return [];
  const boards = await Promise.all(ts.map((t) => api('GET', '/api/teams/' + t.id + '/status').then((d) => ({ t, d })).catch(() => null)));
  const lead = boards.filter((x) => x && x.d.role !== 'agent'), tag = S.me.role === 'director' || lead.length > 1, out = [];
  for (const { t, d } of lead) for (const p of d.people) {
    const base = p.status && p.status.base, lim = base === 'break' ? d.limits.break : base === 'lunch' ? d.limits.lunch : 0;
    if (!lim || !p.since) continue; const mins = Math.floor((d.now - p.since) / 60e3);
    if (mins > lim) out.push({ icon: 'hourglass', adh: true, teamId: t.id, team: tag ? t.name : '', text: '<b>' + esc(p.name) + '</b> is past the ' + esc(p.status.name) + ' limit: ' + mins + ' min, limit ' + lim, acts: '<a class="btn sm" href="#/status/' + t.id + '">Team status</a>' });
  }
  return out;
}
// Today (schedules.js) shows these for leads: the board as cards, and the History and Settings tabs
async function paintTab(teamId, tab) { ST.team = +teamId; ST.tab = tab; if (tab === 'history') await paintHistory(); else await paintSettings(); }
// live: someone's status changed on a team this person can see (sent over the Messages stream). Redraw just what shows it:
// the Home cards, the board, or Today, never the whole page while someone's on Home.
let LIVE_T = null;
function live() { clearTimeout(LIVE_T); LIVE_T = setTimeout(() => liveNow().catch(() => {}), 400); }
async function liveNow() {
  const h = location.hash;
  if (h === '' || /^#\/(home)?$/.test(h)) return homeLive();
  if (/^#\/status/.test(h) && ST.tab === 'board' && $('#stBody')) return paintBoard();
  if (/^#\/today(\/\d+)?(\/wall)?$/.test(h) && !document.querySelector('.modal, .stmenu:not([hidden]), input:focus, select:focus, textarea:focus')) return window.CD.route();
}
async function homeLive() {
  if (S.homeEdit) return;
  MGRS = null;   // the managers' row, fresh
  const fill = async (k, make) => { const t = $('[data-tile=' + k + ']'); if (!t || t.classList.contains('folded')) return;
    const html = await make(); const t2 = $('[data-tile=' + k + ']'); if (!t2 || !html) return;
    const open = [...t2.querySelectorAll('details')].map((d) => d.open); t2.innerHTML = html;
    t2.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; }); };
  await fill('status', homeCard); await fill('mgrs', homeManagers);
}
// the department Break/Lunch list: drawn on the page itself, beside the chip, so it isn't clipped by a Home card that scrolls
function whoFloat(chip) {
  whoHide(); const src = chip && chip.querySelector('.stwho'); if (!src) return;
  const pop = src.cloneNode(true); pop.classList.add('stfloat'); pop.id = 'stWhoFloat'; pop.removeAttribute('role'); document.body.appendChild(pop);
  const r = chip.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, gap = 6;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), below = r.bottom + gap + h <= window.innerHeight - 8;
  pop.style.left = left + 'px'; pop.style.top = (below ? r.bottom + gap : Math.max(8, r.top - gap - h)) + 'px';
}
function whoHide() { const p = document.getElementById('stWhoFloat'); if (p) p.remove(); }
document.addEventListener('mouseover', (e) => { const c = e.target.closest && e.target.closest('.stchip.dept'); if (c && !(e.relatedTarget && c.contains(e.relatedTarget))) whoFloat(c); });
document.addEventListener('mouseout', (e) => { const c = e.target.closest && e.target.closest('.stchip.dept'); if (c && !(e.relatedTarget && c.contains(e.relatedTarget))) whoHide(); });
document.addEventListener('focusin', (e) => { const c = e.target.closest && e.target.closest('.stchip.dept'); if (c) whoFloat(c); });
document.addEventListener('focusout', (e) => { if (e.target.closest && e.target.closest('.stchip.dept')) whoHide(); });
document.addEventListener('scroll', whoHide, true); window.addEventListener('hashchange', whoHide);
window.CDSTATUS = { live, viewStatus, pill, load, homeCard, homeRows, homeManagers, paintTab, boardHtml: (d) => board(d), forceBtn, me: () => ST.me, remindTitle, refresh: async () => { await load(); repaint(); } };
})();
