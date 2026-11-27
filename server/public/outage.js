'use strict';
// Outage board (a department module): the services your department tracks, what's up and what's out, with the reason and what to do,
// a timeline for each outage, planned maintenance, Report an issue, and History. Plus the Home card that shows while something is out.
// Loaded when first needed (needJs('outage')). The server (server/outage.js) decides who sees and does what.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, S, helpLink, route, iso } = window.CD;
const OB = { d: null, timer: null, sig: '', tab: 'now' };
const STATE = { up: ['Up', 'ok'], degraded: ['Degraded', 'warn'], down: ['Down', 'bad'], maintenance: ['Maintenance', 'info'] };
const pill = (s) => '<span class="pill ' + STATE[s][1] + '">' + STATE[s][0] + '</span>';
const REPORT = { open: 'Sent', seen: 'Seen by the team', outage: 'Turned into an outage', dismissed: 'Reviewed: no outage' };
const KIND = { start: 'Started', update: 'Update', resolve: 'Back up', cancel: 'Cancelled' };

// ---------- times, in the person's own zone ----------
const p2 = (n) => String(n).padStart(2, '0');
const dayOf = (ms) => iso(zd(ms));
const hmOf = (ms) => { const d = zd(ms); return p2(d.getHours()) + ':' + p2(d.getMinutes()); };
const whenTxt = (ms) => { const d = zd(ms), t = zd(Date.now()); return (iso(d) === iso(t) ? 'today' : nice(d)) + ', ' + timeOf(d); };
const span = (a, b) => { const x = zd(a), y = zd(b); return (iso(x) === iso(y) ? nice(x) : nice(x) + ', ' + timeOf(x) + ' to ' + nice(y)) + (iso(x) === iso(y) ? ', ' + timeOf(x) + '–' + timeOf(y) : ', ' + timeOf(y)); };
const dur = (m) => (m < 1 ? 'under a minute' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : Math.floor(m / 1440) + ' day' + (m >= 2880 ? 's' : '') + (Math.floor((m % 1440) / 60) ? ' ' + Math.floor((m % 1440) / 60) + ' hr' : ''));
const nl = (t) => esc(t).replace(/\n/g, '<br>');
const svcIcon = (n) => '<span class="obico" aria-hidden="true">' + ic(n || 'globe') + '</span>';

// ---------- the page ----------
async function view(deptId) {
  let boards = S.nav.outage || [];
  if (!boards.length) { try { boards = S.nav.outage = (await api('GET', '/api/outage')).boards; } catch { boards = []; } }
  if (!boards.length) return shell('outage', '<header><h1>Outage board' + helpLink('outage-board') + '</h1></header><div class="card pad">' + emptyBlock('alert', 'The outage board isn’t on for your department.' + (isMgr() ? ' Turn it on under <a href="#/modules">Choose modules</a>.' : ' Your manager or director can turn it on.')) + '</div>');
  const b = boards.find((x) => x.dept === +deptId) || boards.find((x) => x.dept === +lsGet('at.obDept', '')) || boards[0];
  lsSet('at.obDept', String(b.dept));
  let d; try { d = await api('GET', '/api/outage/' + b.dept); } catch (e) { return shell('outage', '<h1>Outage board</h1><div class="card pad emptyc"><p class="sub">' + esc(e.message) + '</p></div>'); }
  OB.d = d; OB.sig = sig(d); watch();
  const out = d.services.filter((s) => s.state !== 'up'), worst = out.some((s) => s.state === 'down') ? 'err' : out.some((s) => s.state === 'degraded') ? 'warn' : 'info';
  const tabs = boards.length > 1 ? '<div class="tabs noprint" role="tablist">' + boards.map((x) => '<a role="tab" href="#/outage/' + x.dept + '"' + (x.dept === b.dept ? ' class="on"' : '') + '>' + esc(x.name) + '</a>').join('') + '</div>' : '';
  const actions = '<div class="row noprint">' + (d.reports ? '<button class="btn" data-act="obReport">' + ic('megaphone') + ' Report an issue</button>' : '') +
    (d.lead ? '<button class="btn" data-act="obSettings">Settings</button>' : '') + (d.run ? '<button class="btn primary" data-act="obSvcAdd">' + ic('plus') + ' Add a service</button>' : '') + '</div>';
  const banner = !d.services.length ? '' : out.length ? '<p class="banner obbanner ' + worst + '" style="margin:0">' + ic('alert') + '<span><b>' + out.length + ' of ' + d.services.length + ' service' + (d.services.length === 1 ? '' : 's') + '</b> ' + (worst === 'info' ? 'in maintenance.' : 'need' + (out.length === 1 ? 's' : '') + ' attention.') + '</span></p>' : '<p class="banner obbanner ok" style="margin:0">' + ic('checkc') + '<span>All services are up.</span></p>';
  const list = d.services.length ? '<div class="obgrid">' + d.services.map((s, i) => svcHtml(s, i, d)).join('') + '</div>' :
    '<div class="card pad">' + emptyBlock('alert', d.run ? 'No services yet. Add the ones your department relies on, like Hosting, Email or Phone, and mark them down when they’re out.' : 'No services are being tracked yet. When your leads add some, you’ll see which are up here.') + '</div>';
  const waiting = d.run ? (d.reportsOpen || []).length : 0, hasRep = d.reports && (d.run || (d.myReports || []).length);
  const tabIds = ['now'].concat(hasRep ? ['reports'] : [], ['history']);
  if (!tabIds.includes(OB.tab)) OB.tab = 'now';
  const names = { now: 'Board', reports: 'Reports', history: 'History' };
  const sub = '<div class="tabs noprint" role="tablist">' + tabIds.map((t) => '<button type="button" role="tab" data-act="obTab" data-tab="' + t + '"' + (OB.tab === t ? ' class="on" aria-selected="true"' : '') + '>' + names[t] + (t === 'reports' && waiting ? ' <span class="nbadge">' + waiting + '</span>' : '') + '</button>').join('') + '</div>';
  const pane = OB.tab === 'reports' ? reportsHtml(d) : OB.tab === 'history' ? historyHtml(d) : banner + list;
  shell('outage', '<header class="between"><div><h1>Outage board' + helpLink('outage-board') + '</h1><p class="sub">What’s up and what’s out for <b>' + esc(d.dept.name) + '</b>.' + (d.run ? ' You can mark services down and back up.' : '') + '</p></div>' + actions + '</header>' + tabs + sub + pane);
}
ACT.obTab = (b) => { OB.tab = b.dataset.tab; route(); };
ACT.obOpen = (b) => {
  const d = OB.d, s = d && d.services.find((x) => x.id === +b.dataset.id); if (!s) return;
  const inc = s.incident, live = inc && !inc.planned, todo = inc ? (inc.todo || s.instructions) : '';
  const sec = (h, x) => '<section class="obsec"><h3>' + h + '</h3>' + x + '</section>';
  let now = '';
  if (live) now = sec('What’s happening', '<p class="obbig">' + nl(inc.what) + '</p>') + (todo ? sec('What to do', '<div class="obdo obbigdo"><p>' + nl(todo) + '</p></div>') : '') + callRow(inc) +
    '<p class="muted obmeta">' + (s.state === 'maintenance' ? 'Started ' + whenTxt(inc.startsAt) + (inc.endsAt ? ' · ends ' + whenTxt(inc.endsAt) : '') : 'Since ' + whenTxt(inc.startsAt)) + (inc.by ? ' · set by ' + esc(inc.by) : '') + (inc.fromReport ? ' · from a report' : '') + '</p>';
  else if (inc) now = sec('Planned maintenance', '<p class="obbig">' + esc(span(inc.startsAt, inc.endsAt)) + '<br>' + nl(inc.what) + '</p>' + (todo ? '<div class="obdo obbigdo"><b>What to do</b><p>' + nl(todo) + '</p></div>' : ''));
  else now = '<p class="obbig muted">All clear. Nothing is out right now.</p>' + (s.instructions ? sec('If it goes down', '<div class="obdo obbigdo"><p>' + nl(s.instructions) + '</p></div>') : '');
  const row = (u) => '<li><span class="obtlt">' + esc(whenTxt(u.at)) + '</span><span class="obtlb"><b>' + (u.kind === 'resolve' && u.by == null ? 'Ended on schedule' : KIND[u.kind] || 'Update') + '</b>' + (u.state && u.kind !== 'resolve' && u.kind !== 'cancel' ? ' ' + pill(u.state) : '') +
    (u.what && !(u.kind === 'resolve' && u.by == null) ? '<br>' + nl(u.what) : '') + (u.todo ? '<br><span class="muted">What to do: ' + esc(u.todo) + '</span>' : '') + (u.by ? '<br><span class="muted">' + esc(u.by) + '</span>' : '') + '</span></li>';
  const newest = (a) => a.slice().sort((x, y) => y.at - x.at);
  const cur = inc && inc.updates && inc.updates.length ? '<h4>' + (live ? 'This outage' : 'Planned') + '</h4><ol class="obhl">' + newest(inc.updates).map(row).join('') + '</ol>' : '';
  const past = d.history.filter((h) => h.service === s.id).map((h) => '<h4>' + (h.cancelled ? 'Cancelled' : pill(h.state)) + ' ' + esc(h.planned ? span(h.startsAt, h.endsAt || h.resolvedAt) : whenTxt(h.startsAt) + ' · ' + (h.cancelled ? 'cancelled' : dur(h.minutes))) + '</h4><ol class="obhl">' + newest(h.updates).map(row).join('') + '</ol>').join('');
  modal('<div class="obmodh">' + svcIcon(s.icon) + '<h2>' + esc(s.name) + '</h2>' + (live ? pill(s.state) : '<span class="pill ok">Up</span>') + '</div>' + now +
    sec('History, newest first', (cur + past) || '<p class="sub">Nothing has happened here in the last ' + d.keepDays + ' days.</p>') + '<div class="obmfoot">' + (d.run ? svcActs(s, d) + svcTools(s, d.services.indexOf(s), d) : '') + '<span class="cdgrow"></span><button type="button" class="btn" data-act="closeModal">Close</button></div>');
  const box = $('#modal .modal'); box.style.maxWidth = '1100px'; box.classList.add('obmodal');
};
// "I got a call about this": count a customer call about an outage that's going on. Everyone sees the total, never who.
const callsTxt = (n) => (n === 1 ? '1 call so far' : n + ' calls so far');
const callRow = (inc) => '<div class="obcall noprint"><button type="button" class="btn" data-act="obCall" data-inc="' + inc.id + '">' + ic('phoneout') + ' I got a call about this</button><span class="muted" data-calls="' + inc.id + '">' + callsTxt(inc.calls || 0) + '</span></div>';
ACT.obCall = async (b) => {
  const id = +b.dataset.inc, paint = (n) => { document.querySelectorAll('[data-calls="' + id + '"]').forEach((el) => { el.textContent = el.dataset.short ? (n === 1 ? '1 call' : n + ' calls') : callsTxt(n); el.hidden = !n && !!el.dataset.short; }); };
  try {
    const r = await api('POST', '/api/outage/incidents/' + id + '/call'); paint(r.calls);
    toast('Counted. ' + callsTxt(r.calls) + '.', { label: 'Undo', fn: async () => { const u = await api('POST', '/api/outage/incidents/' + id + '/call/undo'); paint(u.calls); } });
  } catch (e) { toast(e.message); }
};
function svcTools(s, i, d) {
  return !d.run ? '' : '<span class="obtools noprint"><button class="ibtn" data-act="obMove" data-id="' + s.id + '" data-dir="-1" title="Move up" aria-label="Move ' + esc(s.name) + ' up"' + (i === 0 ? ' disabled' : '') + '>' + ic('arrowup') + '</button><button class="ibtn" data-act="obMove" data-id="' + s.id + '" data-dir="1" title="Move down" aria-label="Move ' + esc(s.name) + ' down"' + (i === d.services.length - 1 ? ' disabled' : '') + '>' + ic('arrowdown') + '</button><button class="ibtn" data-act="obSvcEdit" data-id="' + s.id + '" title="Edit ' + esc(s.name) + '" aria-label="Edit ' + esc(s.name) + '">' + ic('pencil') + '</button></span>';
}
function svcActs(s, d) {
  const inc = s.incident, live = inc && !inc.planned;
  return !d.run ? '' : '<div class="obacts noprint">' + (live ? '<button class="btn sm primary" data-act="obSet" data-id="' + s.id + '" data-state="up">' + ic('checkc') + ' Mark ' + (s.state === 'maintenance' ? 'done' : 'Up') + '</button><button class="btn sm" data-act="obUpd" data-id="' + s.id + '">Post an update</button>' + (s.state === 'maintenance' ? '' : '<button class="btn sm" data-act="obSet" data-id="' + s.id + '">Change status</button>')
    : inc ? '<button class="btn sm" data-act="obSet" data-id="' + s.id + '" data-state="up">Cancel the maintenance</button>' : '<button class="btn sm" data-act="obSet" data-id="' + s.id + '">Set status…</button>') + '</div>';
}
function svcHtml(s, i, d) {
  const inc = s.incident, live = inc && !inc.planned, cls = live ? ' st-' + s.state : inc ? ' st-maintenance' : '';
  const todo = inc ? (inc.todo || s.instructions) : '';
  const msg = inc ? nl(inc.what) : 'All clear.';
  const meta = live ? (s.state === 'maintenance' ? 'Until ' + (inc.endsAt ? whenTxt(inc.endsAt) : 'further notice') : 'Since ' + whenTxt(inc.startsAt)) : inc ? span(inc.startsAt, inc.endsAt) : '';
  return '<article class="card obsvc obtile' + cls + '" data-act="obOpen" data-id="' + s.id + '" tabindex="0" title="Open ' + esc(s.name) + '"><div class="obtitle">' + svcIcon(s.icon) + '<h2>' + esc(s.name) + '</h2></div>' +
    (live ? pill(s.state) : inc ? pill('maintenance') : '<span class="pill ok">Up</span>') + '<p class="obclamp' + (inc ? '' : ' muted') + '">' + msg + '</p>' + (meta ? '<p class="muted obmeta">' + esc(meta) + (live && inc.calls ? ' · <span data-calls="' + inc.id + '" data-short="1">' + (inc.calls === 1 ? '1 call' : inc.calls + ' calls') + '</span>' : '') + '</p>' : '') + '</article>';
}
const tl = (ups, label) => (label ? '<details class="obtl"><summary>' + esc(label) + '</summary>' : '<div class="obtl">') + '<ol>' + ups.map((u) => '<li><span class="obtlt">' + esc(whenTxt(u.at)) + '</span><span class="obtlb"><b>' + (u.kind === 'resolve' && u.by == null ? 'Ended on schedule' : KIND[u.kind] || 'Update') + '</b>' + (u.state && u.kind !== 'resolve' && u.kind !== 'cancel' ? ' ' + pill(u.state) : '') +
  (u.what && !(u.kind === 'resolve' && u.by == null) ? '<br>' + nl(u.what) : '') + (u.todo ? '<br><span class="muted">What to do: ' + esc(u.todo) + '</span>' : '') + (u.by ? '<br><span class="muted">' + esc(u.by) + '</span>' : '') + '</span></li>').join('') + '</ol>' + (label ? '</details>' : '</div>');

function historyHtml(d) {
  const rows = d.history.map((h) => '<div class="obhist"><div class="obhrow">' + svcIcon(h.icon) + '<b>' + esc(h.name) + '</b> ' + (h.cancelled ? '<span class="pill">Cancelled</span>' : pill(h.state)) + '<span class="cdgrow"></span><span class="muted">' + (h.cancelled ? esc(whenTxt(h.resolvedAt)) : esc(h.planned ? span(h.startsAt, h.endsAt || h.resolvedAt) : whenTxt(h.startsAt) + ' · ' + dur(h.minutes))) + '</span>' +
    (h.canUndo ? '<button class="linkbtn" data-act="obReopen" data-id="' + h.id + '">Undo</button>' : '') + (d.summaries ? '<button class="btn sm" data-act="obSummary" data-id="' + h.id + '">Summary</button>' : '') + '</div><p class="obwhat">' + nl(h.what) + '</p>' + (h.updates.length > 1 ? tl(h.updates, 'Timeline · ' + h.updates.length + ' updates') : '') + '</div>').join('');
  return '<section class="card pad"><div class="between"><h2>History</h2><span class="muted" style="font-size:13px">The last ' + d.keepDays + ' days</span></div>' + (rows || '<p class="sub" style="margin:8px 0 0">Nothing has been out in the last ' + d.keepDays + ' days.</p>') + '</section>';
}
function reportsHtml(d) {
  if (!d.reports) return '';
  if (d.run) {
    const open = d.reportsOpen || [], done = d.reportsDone || [];
    const grp = open.map((g) => '<div class="obrep"><div class="obhrow"><b>' + esc(g.name) + '</b>' + (g.count > 1 ? ' <span class="pill warn">' + g.count + ' reports</span>' : '') + (g.seen ? ' <span class="pill">Seen</span>' : '') + '<span class="cdgrow"></span>' +
      (g.seen ? '' : '<button class="btn sm" data-act="obRepHandle" data-do="seen" data-ids="' + g.ids.join(',') + '">Seen</button>') + (g.service ? '<button class="btn sm primary" data-act="obRepOutage" data-ids="' + g.ids.join(',') + '" data-service="' + g.service + '">Make it an outage…</button>' : '') +
      '<button class="btn sm" data-act="obRepHandle" data-do="dismiss" data-ids="' + g.ids.join(',') + '">Dismiss</button></div>' +
      g.items.map((i) => '<p class="obrepi"><b>' + esc(i.by || 'Someone') + '</b> <span class="muted">' + esc(whenTxt(i.at)) + '</span>' + (i.note ? '<br>' + nl(i.note) : '') + '</p>').join('') + '</div>').join('');
    return '<section class="card pad"><div class="between"><h2>Reports</h2><span class="muted" style="font-size:13px">' + (open.length ? open.length + ' waiting' : 'Nothing waiting') + '</span></div>' + (grp || '<p class="sub" style="margin:8px 0 0">When someone reports a problem, it shows here. You can mark it seen, make it an outage, or dismiss it.</p>') +
      (done.length ? '<details class="obtl"><summary>Handled recently · ' + done.length + '</summary><ol>' + done.map((r) => '<li><span class="obtlt">' + esc(whenTxt(r.handledAt || r.at)) + '</span><span class="obtlb"><b>' + esc(r.service || 'Something else') + '</b> · ' + esc(REPORT[r.state]) + '<br><span class="muted">' + esc(r.by || 'Someone') + (r.handledBy ? ' · handled by ' + esc(r.handledBy) : '') + '</span></span></li>').join('') + '</ol></details>' : '') + '</section>';
  }
  const mine = d.myReports || []; if (!mine.length) return '';
  return '<section class="card pad"><h2>Your reports</h2>' + mine.map((r) => '<p class="obrepi"><b>' + esc(r.service || 'Something else') + '</b> · ' + esc(REPORT[r.state]) + ' <span class="muted">' + esc(whenTxt(r.at)) + '</span>' + (r.note ? '<br>' + nl(r.note) : '') + '</p>').join('') + '</section>';
}

// refresh the page when something changes while it's open
const sig = (d) => JSON.stringify([d.services.map((s) => [s.id, s.state, s.incident && s.incident.id, s.incident && s.incident.updates && s.incident.updates.length]), d.history.length, (d.reportsOpen || []).map((g) => [g.key, g.count, g.seen]), (d.myReports || []).map((r) => [r.id, r.state])]);
function watch() {
  clearInterval(OB.timer);
  OB.timer = setInterval(async () => {
    if (!location.hash.startsWith('#/outage') || document.hidden) { if (!location.hash.startsWith('#/outage')) clearInterval(OB.timer); return; }
    if (!$('#modal').hidden || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName))) return;
    try { const d = await api('GET', '/api/outage/' + OB.d.dept.id); if (sig(d) !== OB.sig) route(); } catch {}
  }, 30e3);
}
const svc = (id) => OB.d && OB.d.services.find((s) => s.id === +id);
const done = (msg, undo) => { closeModal(); toast(msg, undo); S.nav.outage = null; window.CD.loadNav().then(() => { route(); }); };

// ---------- set a status ----------
ACT.obSet = (b) => {
  const s = svc(b.dataset.id); if (!s) return; const inc = s.incident, live = inc && !inc.planned;
  const opts = live ? (s.state === 'maintenance' ? ['up'] : ['degraded', 'down', 'up']) : inc ? ['up'] : ['degraded', 'down', 'maintenance'];
  const pick = b.dataset.state && opts.includes(b.dataset.state) ? b.dataset.state : live ? s.state : opts[0] === 'degraded' ? 'down' : opts[0];
  const now = Date.now(), later = now + 2 * 3600e3, label = { up: live ? (s.state === 'maintenance' ? 'Done: back to normal' : 'Up: it’s fixed') : 'Cancel the maintenance', degraded: 'Degraded: slow or partly working', down: 'Down: not working', maintenance: 'Maintenance: planned work' };
  modal('<h2>' + esc(s.name) + '</h2><form data-form="obSet" class="cdform" data-id="' + s.id + '" id="obForm">' +
    '<div class="f"><span>Status</span><div class="obpicks">' + opts.map((o) => '<label class="obpick st-' + o + '"><input type="radio" name="state" value="' + o + '" data-change="obState"' + (o === pick ? ' checked' : '') + '><span>' + pill(o) + ' ' + esc(label[o].split(': ')[1] || label[o]) + '</span></label>').join('') + '</div></div>' +
    '<label class="f" data-for="degraded down maintenance"><span>What’s happening <small class="muted">(everyone in your department sees this)</small></span><textarea name="what" class="ta" rows="3" maxlength="1000" placeholder="The data center lost power.">' + (live && inc ? esc(inc.what) : '') + '</textarea></label>' +
    '<label class="f" data-for="up" hidden><span>' + (inc && inc.planned ? 'Why <small class="muted">(optional)</small>' : 'What changed <small class="muted">(optional)</small>') + '</span><textarea name="whatUp" class="ta" rows="2" maxlength="1000" placeholder="Power is back and everything restarted."></textarea></label>' +
    '<label class="f" data-for="degraded down maintenance"><span>What to do <small class="muted">(what agents should do while it’s out)</small></span><textarea name="todo" class="ta" rows="3" maxlength="1000" placeholder="Use the backup phone line.">' + esc((live && inc && inc.todo) || s.instructions || '') + '</textarea></label>' +
    '<div class="obwhenbox" data-for="maintenance" hidden><div class="f"><span>Starts</span><div class="row"><input type="date" name="startDay" value="' + dayOf(now) + '"><input type="time" name="startTime" value="' + hmOf(now) + '"></div></div><div class="f"><span>Ends</span><div class="row"><input type="date" name="endDay" value="' + dayOf(later) + '"><input type="time" name="endTime" value="' + hmOf(later) + '"></div></div><p class="muted" style="font-size:13px;margin:0">Times are in your time zone. A start in the future plans it ahead; it ends on its own.</p></div>' +
    '<div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>');
  CHANGE.obState($('#obForm input[name=state]:checked'));
};
CHANGE.obState = (el) => { const f = el && el.closest('form'); if (!f) return; const v = (f.querySelector('input[name=state]:checked') || {}).value;
  f.querySelectorAll('[data-for]').forEach((x) => { x.hidden = !x.dataset.for.split(' ').includes(v); }); };
FORM.obSet = async (d, f) => {
  const s = svc(f.dataset.id), inc = s && s.incident, planned = inc && inc.planned, up = d.state === 'up';
  const body = { state: d.state, what: up ? d.whatUp || '' : d.what || '', todo: up ? '' : d.todo || '', startDay: d.startDay, startTime: d.startTime, endDay: d.endDay, endTime: d.endTime };
  if (d.state !== 'maintenance') { delete body.startDay; delete body.startTime; delete body.endDay; delete body.endTime; }
  if (!up && d.state !== 'maintenance' && !String(d.todo || '').trim() && s.instructions) body.todo = s.instructions;
  const r = await api('POST', '/api/outage/services/' + s.id + '/set', body);
  const msg = { resolved: s.name + ' is back up.', cancelled: 'Maintenance cancelled.', started: s.name + (d.state === 'maintenance' ? ' is in maintenance.' : ' is ' + d.state + '.'), planned: 'Maintenance planned for ' + s.name + '.', updated: 'Updated.' }[r.kind];
  done(msg, r.kind === 'resolved' ? { label: 'Undo', fn: async () => { try { await api('POST', '/api/outage/incidents/' + r.id + '/reopen'); await window.CD.loadNav(); route(); } catch (e) { toast(e.message); } } } : undefined);
  void planned;
};
ACT.obReopen = async (b) => { try { await api('POST', '/api/outage/incidents/' + b.dataset.id + '/reopen'); toast('Put back.'); await window.CD.loadNav(); route(); } catch (e) { toast(e.message); } };

// ---------- a note on an outage ----------
ACT.obUpd = (b) => {
  const s = svc(b.dataset.id); if (!s || !s.incident) return; const inc = s.incident, m = s.state === 'maintenance';
  modal('<h2>Post an update</h2><p class="sub" style="margin-top:-4px">' + esc(s.name) + ' · ' + pill(s.state) + '</p><form data-form="obUpd" class="cdform" data-id="' + inc.id + '">' +
    '<label class="f"><span>What’s new</span><textarea name="what" class="ta" rows="3" maxlength="1000" placeholder="Power is back; servers are restarting." required></textarea></label>' +
    '<label class="f"><span>What to do <small class="muted">(change it if agents should do something different)</small></span><textarea name="todo" class="ta" rows="3" maxlength="1000">' + esc(inc.todo || s.instructions || '') + '</textarea></label>' +
    (m ? '<div class="f"><span>New end time <small class="muted">(optional)</small></span><div class="row"><input type="date" name="endDay"><input type="time" name="endTime"></div></div>' : '') +
    '<div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Post</button></div></form>');
};
FORM.obUpd = async (d, f) => {
  const body = { what: d.what, todo: d.todo }; if (d.endDay && d.endTime) { body.endDay = d.endDay; body.endTime = d.endTime; }
  await api('POST', '/api/outage/incidents/' + f.dataset.id + '/update', body); done('Update posted.');
};

// ---------- services ----------
function svcForm(s) {
  const icons = OB.d.icons, cur = s ? s.icon : 'globe';
  modal('<h2>' + (s ? 'Edit ' + esc(s.name) : 'Add a service') + '</h2><form data-form="obSvc" class="cdform"' + (s ? ' data-id="' + s.id + '"' : '') + '>' +
    '<label class="f"><span>Name</span><input name="name" maxlength="60" required placeholder="Hosting" value="' + esc(s ? s.name : '') + '"></label>' +
    '<div class="f"><span>Icon</span><div class="obicons">' + icons.map((i) => '<label class="obicon" title="' + esc(i) + '"><input type="radio" name="icon" value="' + i + '"' + (i === cur ? ' checked' : '') + '><span>' + ic(i) + '</span></label>').join('') + '</div></div>' +
    '<label class="f"><span>What to do when it’s out <small class="muted">(optional; pre-fills the instructions agents see)</small></span><textarea name="instructions" class="ta" rows="3" maxlength="1000" placeholder="Use the backup phone line.">' + esc(s ? s.instructions : '') + '</textarea></label>' +
    '<div class="err"></div><div class="row end">' + (s ? '<button type="button" class="btn danger" data-act="obSvcDel" data-id="' + s.id + '" style="margin-right:auto">Remove</button>' : '') + '<button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (s ? 'Save' : 'Add service') + '</button></div></form>');
}
ACT.obSvcAdd = () => svcForm(null);
ACT.obSvcEdit = (b) => { const s = svc(b.dataset.id); if (s) svcForm(s); };
FORM.obSvc = async (d, f) => {
  const body = { name: d.name, icon: d.icon, instructions: d.instructions || '' };
  if (f.dataset.id) await api('PATCH', '/api/outage/services/' + f.dataset.id, body); else await api('POST', '/api/outage/' + OB.d.dept.id + '/services', body);
  done(f.dataset.id ? 'Saved.' : 'Service added.');
};
ACT.obSvcDel = async (b) => {
  const id = +b.dataset.id, s = svc(id);
  try { await api('DELETE', '/api/outage/services/' + id); } catch (e) { return toast(e.message); }
  done((s ? s.name : 'The service') + ' removed.', { label: 'Undo', fn: async () => { try { await api('POST', '/api/outage/services/' + id + '/restore'); await window.CD.loadNav(); route(); } catch (e) { toast(e.message); } } });
};
ACT.obMove = async (b) => {
  closeModal();
  const ids = OB.d.services.map((s) => s.id), i = ids.indexOf(+b.dataset.id), j = i + +b.dataset.dir; if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  try { await api('POST', '/api/outage/' + OB.d.dept.id + '/order', { ids }); route(); } catch (e) { toast(e.message); }
};

// ---------- Report an issue ----------
ACT.obReport = () => {
  const d = OB.d;
  modal('<h2>Report an issue</h2><p class="sub" style="margin-top:-4px">Tell the team something isn’t working. They’ll look at it and, if it’s real, mark it on the board.</p><form data-form="obReport" class="cdform">' +
    '<label class="f"><span>What’s not working?</span><select name="service"><option value="">Something else</option>' + d.services.map((s) => '<option value="' + s.id + '">' + esc(s.name) + '</option>').join('') + '</select></label>' +
    '<label class="f"><span>What are you seeing? <small class="muted">(optional if you picked a service)</small></span><textarea name="note" class="ta" rows="3" maxlength="500" placeholder="Pages won’t load for customers."></textarea></label>' +
    '<div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Send</button></div></form>');
};
FORM.obReport = async (d) => { await api('POST', '/api/outage/' + OB.d.dept.id + '/reports', { service: d.service || null, note: d.note || '' }); closeModal(); toast('Sent. Thank you: the team will take a look.'); route(); };
ACT.obRepHandle = async (b) => {
  try { await api('POST', '/api/outage/' + OB.d.dept.id + '/reports/handle', { ids: b.dataset.ids.split(',').map(Number), action: b.dataset.do }); toast(b.dataset.do === 'seen' ? 'Marked seen.' : 'Dismissed.'); await window.CD.loadNav(); route(); } catch (e) { toast(e.message); }
};
ACT.obRepOutage = (b) => {
  const s = svc(b.dataset.service), g = (OB.d.reportsOpen || []).find((x) => x.ids.join(',') === b.dataset.ids); if (!s) return;
  modal('<h2>Make it an outage</h2><p class="sub" style="margin-top:-4px">' + esc(s.name) + (g ? ' · ' + g.count + ' report' + (g.count === 1 ? '' : 's') : '') + '</p><form data-form="obRepOutage" class="cdform" data-ids="' + esc(b.dataset.ids) + '">' +
    '<div class="f"><span>Status</span><div class="obpicks">' + ['degraded', 'down'].map((o, i) => '<label class="obpick st-' + o + '"><input type="radio" name="state" value="' + o + '"' + (i ? ' checked' : '') + '><span>' + pill(o) + ' ' + (o === 'down' ? 'Not working' : 'Slow or partly working') + '</span></label>').join('') + '</div></div>' +
    '<label class="f"><span>What’s happening</span><textarea name="what" class="ta" rows="3" maxlength="1000" required>' + esc(g && g.items[0] ? g.items[0].note : '') + '</textarea></label>' +
    '<label class="f"><span>What to do</span><textarea name="todo" class="ta" rows="3" maxlength="1000">' + esc(s.instructions || '') + '</textarea></label>' +
    '<div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Put it on the board</button></div></form>');
};
FORM.obRepOutage = async (d, f) => { await api('POST', '/api/outage/' + OB.d.dept.id + '/reports/handle', { ids: f.dataset.ids.split(',').map(Number), action: 'outage', state: d.state, what: d.what, todo: d.todo || '' }); done('It’s on the board.'); };

// ---------- settings: the page's button, and the same rows in a team's Modules window ----------
ACT.obSettings = async () => {
  const id = OB.d.dept.id, r = await api('GET', '/api/outage/modules'), x = r.departments.find((y) => y.id === id); if (!x) return;
  modal('<h2>Outage board settings</h2><p class="sub" style="margin-top:-4px">For ' + esc(x.name) + '. You can also change these under Team overview › Actions › Modules.</p>' + obSettingsRows(x) + '<div class="row end" style="margin-top:12px"><button class="btn" data-act="closeModal">Done</button></div>');
};
const redo = async () => { await window.CD.loadNav(); route(); };
const back = (el) => { const bx = $('#modal .modal'); OB.top = bx ? bx.scrollTop : 0; const w = el && el.closest && el.closest('[data-obback]'); return w ? w.dataset.obback : (el && el.dataset && el.dataset.back) || ''; };   // changed from a team's Modules window: come back to it
const after = async (tid) => { await redo(); if (tid) { await ACT.teamModules({ dataset: { team: tid } }); const bx = $('#modal .modal'); if (bx) bx.scrollTop = OB.top || 0; } };
CHANGE.obModule = async (el) => { const tid = back(el); try { await api('PUT', '/api/outage/' + el.dataset.dept + '/module', { on: el.checked }); toast(el.checked ? 'The outage board is on for the department.' : 'Turned off. Everything in it is kept.'); closeModal(); await after(tid); } catch (e) { el.checked = !el.checked; toast(e.message); } };
CHANGE.obReports = async (el) => { const tid = back(el); try { await api('PUT', '/api/outage/' + el.dataset.dept + '/settings', { reports: el.checked }); toast(el.checked ? 'People can report an issue.' : 'Report an issue is off.'); closeModal(); await after(tid); } catch (e) { el.checked = !el.checked; toast(e.message); } };
CHANGE.obSummaries = async (el) => { const tid = back(el); try { await api('PUT', '/api/outage/' + el.dataset.dept + '/settings', { summaries: el.checked }); toast(el.checked ? 'Finished outages have a summary under History, for the leads.' : 'Outage summaries are off.'); closeModal(); await after(tid); } catch (e) { el.checked = !el.checked; toast(e.message); } };
// one finished outage on one page, for the leads: printable
ACT.obSummary = async (b) => {
  let s; try { s = await api('GET', '/api/outage/incidents/' + b.dataset.id + '/summary'); } catch (e) { return toast(e.message); }
  modal('<div class="obsum"><h2>' + svcIcon(s.icon) + ' ' + esc(s.service) + ': ' + (s.cancelled ? 'cancelled' : 'outage summary') + '</h2><p class="sub">' + esc(s.dept) + '</p>' +
    '<div class="wbfacts">' + [['Worst it got', s.cancelled ? 'Cancelled' : pill(s.state)], ['Started', esc(whenTxt(s.startsAt))], ['Back up', esc(whenTxt(s.resolvedAt))], ['How long', s.cancelled ? '–' : esc(dur(s.minutes))], ['Reports that led to it', String(s.reports)], ['Customer calls logged', String(s.calls || 0)]].map(([l, v]) => '<div class="wbfact"><span class="l">' + l + '</span><b>' + v + '</b></div>').join('') + '</div>' +
    '<h3>What happened</h3><p>' + nl(s.what) + '</p>' + (s.todo ? '<h3>What agents were told to do</h3><p>' + nl(s.todo) + '</p>' : '') +
    '<h3>Timeline</h3><table><thead><tr><th>When</th><th>What</th><th>Who</th></tr></thead><tbody>' + s.updates.map((u) => '<tr><td class="nowrap">' + esc(whenTxt(u.at)) + '</td><td>' + (KIND[u.kind] || esc(u.kind)) + (STATE[u.state] ? ' ' + pill(u.state) : '') + (u.what ? '<br>' + nl(u.what) : '') + '</td><td>' + esc(u.by || '') + '</td></tr>').join('') + '</tbody></table>' +
    '<p class="sub" style="font-size:12px;margin-top:12px">Put on the board by ' + esc(s.by || 'someone') + (s.resolvedBy ? '; marked up by ' + esc(s.resolvedBy) : '') + '. Only the department’s leads see summaries.</p></div>' +
    '<div class="row end noprint"><button class="btn" data-act="obSumPrint">Print</button><button class="btn primary" data-act="closeModal">Done</button></div>', true);
};
ACT.obSumPrint = () => window.print();
CHANGE.obKeep = async (el) => { const tid = back(el); try { await api('PUT', '/api/outage/' + el.dataset.dept + '/settings', { keepDays: +el.value }); toast('History is kept for ' + el.value + ' days.'); closeModal(); await after(tid); } catch (e) { toast(e.message); route(); } };
ACT.obCrew = async (b) => {
  const id = +b.dataset.dept; let d; try { d = await api('GET', '/api/outage/' + id); } catch (e) { return toast(e.message); }
  if (!d.lead) return;
  const on = new Set(d.crew.teams.map((t) => t.id));
  modal('<h2>Outage team</h2><p class="sub" style="margin-top:-4px">People who can define services and set states, along with you and your managers. Choose whole teams, people, or both. Everyone else in the department just reads the board.</p><form data-form="obCrew" class="cdform" data-dept="' + id + '" data-back="' + esc(b.dataset.back || '') + '">' +
    (d.teams.length ? '<div class="f"><span>Whole teams</span>' + d.teams.map((t) => '<label class="obchk"><input type="checkbox" name="t' + t.id + '"' + (on.has(t.id) ? ' checked' : '') + '> ' + esc(t.name) + '</label>').join('') + '</div>' : '') +
    '<div class="f"><span>People</span><input type="search" id="obPeopleQ" placeholder="Search people" aria-label="Search people" autocomplete="off"><div class="obpeople" id="obPeople">' + (d.people.length ? d.people.map((p) => '<label class="obchk" data-q="' + esc(p.name.toLowerCase()) + '"><input type="checkbox" name="u' + p.id + '"' + (p.on ? ' checked' : '') + '> ' + esc(p.name) + '</label>').join('') : '<p class="sub">No agents in this department yet.</p>') + '</div></div>' +
    '<div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>');
};
document.addEventListener('input', (e) => { if (!e.target || e.target.id !== 'obPeopleQ') return; const v = e.target.value.trim().toLowerCase();
  document.querySelectorAll('#obPeople .obchk').forEach((l) => { l.hidden = !!v && !l.dataset.q.includes(v); }); });
FORM.obCrew = async (d, f) => {
  const users = Object.keys(d).filter((k) => /^u\d+$/.test(k) && d[k]).map((k) => +k.slice(1)), teams = Object.keys(d).filter((k) => /^t\d+$/.test(k) && d[k]).map((k) => +k.slice(1));
  await api('PUT', '/api/outage/' + f.dataset.dept + '/crew', { users, teams }); closeModal(); toast('Outage team saved.'); await after(f.dataset.back);
};

// ---------- the Home card: only while something is out or about to be ----------
function homeCard(r) {
  const rows = [];
  for (const b of r.boards) {
    const soon = b.planned.filter((p) => p.since - r.now <= 24 * 3600e3);
    for (const a of b.active) rows.push({ b, a, kind: 'active' });
    for (const p of soon) rows.push({ b, a: p, kind: 'planned' });
  }
  if (!rows.length) return { html: '', empty: true };
  const many = r.boards.length > 1;
  const html = card('<span class="obhomeh">' + ic('alert') + ' Outage board</span>', '<a href="#/outage">Open</a>', rows.map(({ b, a, kind }) =>
    '<a class="arow obrow st-' + (kind === 'planned' ? 'maintenance' : a.state) + '" href="#/outage/' + b.dept + '"><span class="aic" aria-hidden="true">' + ic(a.icon || 'globe') + '</span><span class="atext"><b>' + esc(a.name) + '</b> ' + (kind === 'planned' ? '<span class="pill info">Planned maintenance</span>' : pill(a.state)) + (many ? ' <span class="muted">' + esc(b.name) + '</span>' : '') +
    '<span class="aprep">' + nl(a.what) + '</span>' + (a.todo ? '<span class="aprep obtodo"><b>What to do:</b> ' + esc(a.todo) + '</span>' : '') +
    '<span class="aprep muted">' + (kind === 'planned' ? esc(span(a.since, a.until || a.since)) : 'Since ' + esc(whenTxt(a.since)) + (a.until ? ' · ends ' + esc(whenTxt(a.until)) : '')) + '</span></span></a>' +
    (kind === 'active' ? '<div class="obhomecall">' + callRow({ id: a.id, calls: a.calls }) + '</div>' : '')).join(''), 'dattn outcard');
  return { html, empty: false, top: true };
}

window.CDOUTAGE = { view, homeCard };
})();
