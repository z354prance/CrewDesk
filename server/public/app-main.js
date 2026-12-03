'use strict';
// Routing, team modules, shared notes and the User guide; then start-up. Loaded last.
// Part of the front end; shares names with the other app*.js files (see app.js).
// ---------- routing ----------
// the device's time zone, kept on the account for when the person hasn't chosen one (so others see their shifts in their time)
async function recordDeviceZone() { let z = null; try { z = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {} if (z && S.me && S.me.prefs && S.me.prefs.devTz !== z) await api('PUT', '/api/me/prefs', { devTz: z }).then((r) => { if (S.me) S.me.prefs = r.prefs; }).catch(() => {}); }
// everyone is signed out 12 hours after signing in: a heads-up ten minutes before, so nothing half-written is lost
let signOutTimer = null;
function signOutWarn(ms) { clearTimeout(signOutTimer); if (!(ms > 0)) return; const at = Date.now() + ms;
  signOutTimer = setTimeout(() => { if (S.me) toast('You’ll be signed out at ' + timeOf(zd(at)) + ', 12 hours after you signed in. Save anything you’re writing, then sign in again.'); }, Math.max(0, ms - 10 * 60e3)); }
async function loadMe() { const r = await api('GET', '/api/me'); S.me = r.user; if (r.lines) Object.assign(TH, r.lines); signOutWarn(r.signOutIn); applyLook(); await recordDeviceZone(); if (!S.me.mustChange) { const h = await api('GET', '/api/holidays'); S.holidays = h.holidays; startAlerts(); refreshAlerts(); await loadNav(); recapCheck(); petCheck(); wxCheck(); glitterCheck(); } }
// The desk pet roams every page, so its script loads at sign-in for anyone with the Desk pet card on Home (pet.js)
// An agent with a Weather ZIP: their browser watches for National Weather Service Warnings and tells their leads (weather.js)
function wxCheck() { if (S.me.role === 'agent' && S.me.weather && S.me.prefs && S.me.prefs.wx) needJs('weather').then(() => window.CDWEATHER.watch()).catch(() => {}); }
// Glitter bombs waiting for me: set off at sign-in, and when the live connection says one just arrived (glitter.js)
function glitterCheck() { if (S.me && S.me.role !== 'admin' && !S.me.mustChange) api('POST', '/api/fun/glitter/open').then((r) => { if (r && r.n) needJs('glitter').then(() => window.CDGLITTER.play(r.n)); }).catch(() => {}); }
document.addEventListener('cd:glitter', () => glitterCheck());
function petCheck() { if (S.me.role !== 'admin' && homeOn(homeLayout(), 'pet')) needJs('pet').then(() => window.CDPET.boot()).catch(() => {}); }
// Your year in CrewDesk (recap.js, server/recap.js): in January, the person's own look back slides up once; the server decides
function recapCheck() {
  if (S.me.role === 'admin' || ![11, 0].includes(new Date().getMonth())) return;   // the server works in their zone; this only skips the call the rest of the year
  api('GET', '/api/recap').then((r) => { if (r && r.show) return needJs('recap').then(() => window.CDRECAP.show(r)); }).catch(() => {});
}
let routing = 0;
// soft gray placeholders shown while a page's information loads
function skeleton(h) {
  const b = (cls) => '<div class="skel ' + (cls || '') + '"></div>';
  if (/^#\/home|^$/.test(h)) return '<div class="dhome" aria-busy="true" aria-label="Loading">' + b('sk-hero') + '<div class="dsmall" style="--n:3">' + b('sk-card') + b('sk-card') + b('sk-card') + '</div></div>';
  return '<div aria-busy="true" aria-label="Loading" style="display:flex;flex-direction:column;gap:20px">' + b('sk-title') + b('sk-line') + b('sk-card') + b('sk-card sk-tall') + '</div>';
}
// initials in a colored circle, the same color for the same name everywhere
const avHue = (nm) => { let h = 0; for (const c of String(nm)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
// profile pictures (from /api/photos): by account id, or by name when only the name is known and it belongs to one person
async function loadPhotos() { try { const r = await api('GET', '/api/photos'); const byId = new Map(), byName = new Map(); for (const p of r.photos) { byId.set(p.id, p.v); const k = String(p.name).toLowerCase(); byName.set(k, byName.has(k) ? null : p); } S.photos = { byId, byName }; } catch { S.photos = null; } }
const photoOf = (nm, uid) => { const P = S.photos; if (!P) return null; if (uid != null && P.byId.has(+uid)) return '/api/photos/' + uid + '?v=' + P.byId.get(+uid); if (uid != null) return null; const p = P.byName.get(String(nm).toLowerCase()); return p ? '/api/photos/' + p.id + '?v=' + p.v : null; };
const av = (nm, cls, uid) => { const ph = photoOf(nm, uid); return '<span class="av' + (cls ? ' ' + cls : '') + (ph ? ' ph' : '') + '" style="--h:' + avHue(nm) + '" aria-hidden="true">' + (ph ? '<img src="' + ph + '" alt="" loading="lazy">' : esc(String(nm).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?')) + '</span>'; };
// ---------- team modules: the Modules window on a team's dashboard (its manager or director) ----------
ACT.teamModules = async (el) => {
  const tid = +el.dataset.team, r = await api('GET', '/api/teams/' + tid + '/modules');
  const ob = r.department ? await api('GET', '/api/outage/modules').catch(() => ({ departments: [] })) : { departments: [] }, od = ob.allowed === false ? null : ob.departments.find((x) => x.id === r.department);   // the Outage board is the department's, so it's offered here too
  const m = modal('<h2>Modules</h2><p class="sub" style="font-size:13px;margin-top:-4px">Extra features for this team. Turn on only what your team uses. Turning one off hides it and keeps everything in it.</p>' +
    (r.modules.length ? '<div class="lookrows" style="margin-top:12px">' + r.modules.map((x) => modRow(x, tid, '')).join('') + '</div>'
      : '<p class="sub">An admin has turned off every module for now.</p>') +
    (od ? '<h3 style="margin:20px 0 0;font-size:15px">Whole department <span class="muted" style="font-size:13px;font-weight:400">' + esc(od.name) + '</span></h3><div class="lookrows" data-obback="' + tid + '" style="margin-top:8px">' + obModCard(od, tid) + '</div>' : '') +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-act="closeModal">Done</button></div>');
  return m;
};
// one module's switch for one team; Department files is the director's, so its manager sees it locked
const modRow = (x, tid, tname) => '<div class="lookrow"><div><b>' + esc(x.name) + '</b><p class="sub">' + esc(x.about) + (x.locked ? (x.needed ? ' Stays on while ' + esc(x.needed) + ' is on.' : x.gate ? ' Your director or an admin turns this on for the teams that need it. Files comes with it.' : ' Your director turns this on or off.') : '') + '</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="teamModule" data-team="' + tid + '" data-mod="' + x.id + '"' + (x.on ? ' checked' : '') + (x.locked ? ' disabled' : '') + ' aria-label="' + esc(x.name) + (tname ? ' for ' + esc(tname) : '') + '"></label></div>';
CHANGE.teamModule = async (el) => {
  try { await api('PUT', '/api/teams/' + el.dataset.team + '/modules', { [el.dataset.mod]: el.checked }); await loadNav(); route(); toast(el.checked ? 'Turned on for the team.' : 'Turned off. Everything in it is kept.'); }
  catch (e) { el.checked = !el.checked; toast(e.message); }
};

// the Outage board's card in a team's Modules window: its switch, and once it's on, Report an issue, how long history is kept and the Outage team (the same rows are in the board's Settings)
const OB_CREW = (c) => { const t = c.teams.map((x) => x.name), n = c.users.length; return !t.length && !n ? 'Just you and your managers for now.' : t.join(', ') + (t.length && n ? ' and ' : '') + (n ? n + (n === 1 ? ' person' : ' people') : ''); };
function obSettingsRows(x, back) {
  return '<div class="lookrow"><div><b>Report an issue</b><p class="sub">Lets anyone in the department flag a problem. You and the Outage team see who reported, and can turn a report into an outage.</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="obReports" data-dept="' + x.id + '"' + (x.reports ? ' checked' : '') + ' aria-label="Report an issue"></label></div>' +
    '<div class="lookrow"><div><b>Outage summaries</b><p class="sub">When an outage closes, a one-page timeline of it for you and the other leads: how bad it got, how long, every update and who made it.</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="obSummaries" data-dept="' + x.id + '"' + (x.summaries ? ' checked' : '') + ' aria-label="Outage summaries"></label></div>' +
    '<div class="lookrow"><div><b>History</b><p class="sub">How long finished outages stay on the board.</p></div><select data-change="obKeep" data-dept="' + x.id + '" aria-label="How long to keep history">' + [7, 14, 30].map((n) => '<option value="' + n + '"' + (x.keepDays === n ? ' selected' : '') + '>' + n + ' days</option>').join('') + '</select></div>' +
    '<div class="lookrow"><div><b>Outage team</b><p class="sub">' + esc(OB_CREW(x.crew)) + (x.crew.teams.length || x.crew.users.length ? '.' : '') + ' They can add services and set states along with you.</p></div><button class="btn" data-act="obCrew" data-dept="' + x.id + '"' + (back ? ' data-back="' + back + '"' : '') + '>Choose…</button></div>';
}
const obModCard = (d, back) => '<div class="lookrow"><div><b>Outage board</b><p class="sub">A status board of the services your department relies on, like Hosting, Email and Phone. You and the Outage team mark one Degraded, Down or in Maintenance with what’s happening and what to do; everyone in the department sees it, and a card shows on Home while something is out.' + (d.on ? ' <a href="#/outage/' + d.id + '">Open the board</a>' : '') + '</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="obModule" data-dept="' + d.id + '"' + (d.on ? ' checked' : '') + ' aria-label="Outage board for ' + esc(d.name) + '"></label></div>' + (d.on ? obSettingsRows(d, back) : '');
// ---------- My department: who's who in your department (names and teams only; a status dot where you'd see it anyway) ----------
async function viewOrg() {
  let d; try { d = await api('GET', '/api/org'); } catch (e) { return shell('org', '<h1>My department</h1><div class="card pad emptyc"><p class="sub">' + esc(e.message) + '</p></div>'); }
  const me = (p) => (p.id === S.me.id ? ' <span class="muted">(you)</span>' : '');
  // their Team status as a ring around the picture (teams that use Team status), with its name on hover
  const pic = (p, size) => (p.status && p.status.color ? '<span class="orgav on" style="--st:' + esc(p.status.color) + '" title="' + esc(p.name + ': ' + p.status.name) + '">' : '<span class="orgav">') + av(p.name, size, p.id) + '</span>';
  // contact details: only sent for the teams the viewer runs or directs
  const ct = (p) => { const c = p.contact; const v = c ? [c.ext && 'Ext ' + c.ext, c.city, c.hours].filter(Boolean) : []; return v.length ? '<small class="muted orgct">' + esc(v.join(' · ')) + '</small>' : ''; };
  const who = (p, role) => '<div class="orgp' + (p.id === S.me.id ? ' me' : '') + '">' + pic(p, 'sm') + '<span class="orgn"><b>' + esc(p.name) + me(p) + '</b>' + (role ? '<small class="muted">' + role + '</small>' : '') + ct(p) + '</span></div>';
  const n = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
  // the director at the top, a line down into the department's frame, and in each team the manager with a line down to the agents
  const body = d.orgs.length ? d.orgs.map((o) => {
    const agents = o.teams.reduce((k, t) => k + t.agents.length, 0), label = esc(o.name) + ' · ' + n(o.teams.length, 'team') + ' · ' + n(agents, 'agent');
    return '<section class="orgdept">' + (o.director ? '<div class="orghead"><div class="orgboss' + (o.director.id === S.me.id ? ' me' : '') + '">' + av(o.director.name, 'lg', o.director.id) + '<span class="orgn"><b>' + esc(o.director.name) + me(o.director) + '</b><small class="muted">Director, ' + esc(o.name) + '</small></span></div><span class="orgstem" aria-hidden="true"></span></div>' : '') +
      '<div class="orgframe"><span class="orglabel">' + label + '</span><div class="orggrid">' + o.teams.map((t) => '<section class="card pad orgteam"><h3>' + esc(t.name) + '</h3><p class="muted orgcount">' + n(t.agents.length, 'agent') + '</p>' +
        (t.manager ? who(t.manager, 'Manager') : '<p class="sub orgnomgr">No manager yet</p>') + (t.agents.length ? '<div class="orgagents">' + t.agents.map((a) => who(a)).join('') + '</div>' : '') + '</section>').join('') + '</div></div></section>';
  }).join('') : '<div class="card pad">' + emptyBlock('users', 'You’re not on a team yet, so there’s no one to show.') + '</div>';
  shell('org', '<header><h1>My department' + helpLink('org-chart') + '</h1><p class="sub">Who’s who in your department: names and teams.</p></header>' + body);
}
// ---------- shared notes (team module): saved notes for the team, by month and in folders ----------
const SN = { team: null, d: null, cur: null, view: 'all', q: '', preview: true, timer: null };
const snMonth = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const snMonthName = (k) => MONTHS[+k.slice(5) - 1] + ' ' + k.slice(0, 4);
async function viewSharedNotes(tid, nid) {
  flushShared();
  const ts = S.nav.snotes || [];
  if (!ts.length) return shell('snotes', '<h1>Shared notes</h1><div class="card pad emptyc"><span class="emptyart">' + ic('snotes') + '</span><p class="sub">None of your teams use Shared notes. A team’s manager can turn them on under <b>Team overview › Actions › Modules</b>.</p></div>');
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === SN.team) || ts[0];
  if (SN.team !== team.id) Object.assign(SN, { team: team.id, cur: null, view: 'all', q: '' });
  SN.d = await api('GET', '/api/teams/' + team.id + '/shared-notes');
  if (nid) SN.cur = +nid;
  if (SN.cur && !SN.d.notes.some((n) => n.id === SN.cur)) SN.cur = null;
  const W = SN.d.canWrite, C = SN.d.canCreate;
  shell('snotes', notesKind('shared') + '<header class="between"><div><h1>Shared notes' + helpLink(C ? 'shared-notes-write' : 'shared-notes-read') + '</h1><p class="sub">Saved notes for <b>' + esc(team.name) + '</b>, kept by month and in folders. ' + (W ? 'Everyone on the team can read them and start their own.' : C ? 'Anyone on the team can start a note. You can change the ones you started.' : 'The team keeps them.') + '</p></div>' +
    '<div class="row">' + (ts.length > 1 ? '<select data-change="snTeam" aria-label="Team" style="height:40px">' + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '') +
      (SN.d.canManage ? '<button class="btn" data-act="snWriters">Who can write</button>' : '') + (W ? '<button class="btn" data-act="snImport" data-team="' + team.id + '" data-folders="' + esc(JSON.stringify(SN.d.folders)) + '">Import notes</button>' + nbinBtn('/api/teams/' + team.id + '/shared-notes', SN.d.bin) : '') + (C ? '<button class="btn primary" data-act="snNew">' + ic('plus') + ' New note</button>' : '') + '</div></header>' +
    '<div class="notesgrid withfp' + (SN.cur ? ' editing' : '') + '" id="snGrid"><section class="card fpane" id="snfpane" aria-label="Folders"></section><section class="card nlist"><div class="nsearch"><input id="snq" type="search" placeholder="Search shared notes" aria-label="Search shared notes" value="' + esc(SN.q) + '"></div>' +
      '<div id="snselbar"></div><div id="snItems"></div></section>' +
    '<section class="card neditor" id="snEditor"></section></div>');
  let tm; $('#snq').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => { SN.q = e.target.value.trim(); snList(); }, 150); });
  snList(); snEditor();
}
function snShown() {
  const q = SN.q.toLowerCase(), v = SN.view;
  return SN.d.notes.filter((n) => (!q || (n.title + ' ' + n.body).toLowerCase().includes(q)) && (v === 'tpl' ? n.template : !n.template) &&
    (v === 'all' || v === 'tpl' || (v === 'pinned' && n.pinned) || (v === 'none' && !n.folderId) || (v[0] === 'f' && n.folderId === +v.slice(1)) || (v[0] === 'm' && snMonth(n.createdAt) === v.slice(1))));
}
// the folder pane's view of shared notes (app-planner.js has the pane itself)
function snFP() {
  const d = SN.d, months = [...new Set(d.notes.map((n) => snMonth(n.createdAt)))].sort().reverse();
  return (FPA.sn = Object.assign(FPA.sn || {}, {
    key: 'sn', box: '#snfpane', base: '/api/teams/' + SN.team + '/shared-notes', canWrite: d.canWrite, api, folders: d.folders, view: SN.view, allIcon: 'snotes',
    notes: d.notes.map((n) => ({ id: n.id, folderId: n.folderId || null, pinned: !!n.pinned, template: !!n.template })),
    months: months.map((k) => ({ k, label: snMonthName(k), n: d.notes.filter((n) => snMonth(n.createdAt) === k).length })),
    setView: (v) => { SN.view = v; snList(); }, reload: () => { flushShared(); return snReload(); }, list: () => snList(), shown: () => snShown(),
    order: () => d.notes.map((n) => n.id), canArrange: () => !SN.q && SN.view[0] !== 'm',   // arranging isn't for search results or the by-month lists
  }));
}
function snList() {
  const d = SN.d;
  if (SN.view[0] === 'f' && !d.folders.some((f) => 'f' + f.id === SN.view)) SN.view = 'all';
  const A = snFP(); fpPaint('sn'); const bar = $('#snselbar'); if (bar) bar.innerHTML = fpSelBar(A);
  const list = snShown(), fname = new Map(d.folders.map((f) => [f.id, fpPath(d.folders, f.id)]));
  const item = (n) => '<div class="nitemw' + (A.selecting ? ' sel' : '') + '"' + fpItemAttrs(A, n.id) + '>' + fpItemTick(A, n.id) + '<button class="nitem' + (SN.cur === n.id ? ' on' : '') + '" data-act="' + (A.selecting ? 'fpTickRow' : 'snOpen') + '" data-id="' + n.id + '"><b>' + (n.pinned ? ic('pin') + ' ' : '') + esc(noteTitle(n)) + '</b><span class="muted">' + esc(notePlain(n.body).replace(/- \[[ x]\] |[#*>`]|^\s*\d+\. /gm, '').replace(/\s+/g, ' ').trim().slice(0, 110)) + '</span>' +
    '<span class="muted" style="font-size:11px">' + (n.folderId ? ic('folder') + ' ' + esc(fname.get(n.folderId) || '') + ' · ' : '') + 'edited ' + when(n.updatedAt) + '</span></button></div>';
  let html = '';
  if (!list.length) html = emptyBlock('snotes', SN.q ? 'No shared notes match.' : d.notes.length ? 'Nothing here.' : SN.d.canCreate ? 'No shared notes yet. Click <b>New note</b> to start one.' : 'No shared notes yet.');
  else if (SN.view === 'all' && !SN.q) {   // pinned first, then month by month (or in the order someone arranged them)
    const pins = list.filter((n) => n.pinned), rest = list.filter((n) => !n.pinned);
    if (pins.length) html += '<p class="snhead">Pinned</p>' + pins.map(item).join('');
    if (d.arranged) { html += (pins.length ? '<p class="snhead">Notes</p>' : '') + rest.map(item).join(''); $('#snItems').innerHTML = html; return; }
    let last = null; for (const n of rest) { const k = snMonth(n.createdAt); if (k !== last) { html += '<p class="snhead">' + snMonthName(k) + '</p>'; last = k; } html += item(n); }
  } else html = list.map(item).join('');
  $('#snItems').innerHTML = html;
}
function snEditor() {
  const box = $('#snEditor'), n = SN.d.notes.find((x) => x.id === SN.cur), T = SN.d.canWrite, W = !!(n && n.canEdit);   // T: the team's writers (pins, templates); W: can change this note
  if (!n) { box.innerHTML = emptyBlock('snotes', SN.d.notes.length ? 'Pick a note to read it.' : SN.d.canCreate ? 'Start the first note with <b>New note</b>.' : 'Nothing here yet.'); return; }
  const hist = n.history ? ' · <button class="linkbtn" data-act="histOpen" data-kind="shared" data-url="/api/teams/' + SN.team + '/shared-notes/' + n.id + '/history">Earlier versions</button>' : '';
  const meta = '<p class="muted snmeta">' + (n.by ? 'By ' + esc(n.by) + ' · ' : '') + 'started ' + MON[new Date(n.createdAt).getMonth()] + ' ' + new Date(n.createdAt).getDate() + ', ' + new Date(n.createdAt).getFullYear() + (n.editedBy && n.updatedAt > n.createdAt + 60e3 ? ' · last edited by ' + esc(n.editedBy) + ' ' + when(n.updatedAt) : '') + hist + '</p>';
  if (!W) { box.innerHTML = '<div class="nbar snro"><button class="btn sm nback" data-act="snBack">‹ Shared notes</button>' + (n.template && SN.d.canCreate ? '<button class="btn sm primary" data-act="snFromTpl">' + ic('copy') + ' Use this template</button>' : '') + '</div><h2 class="snread">' + esc(noteTitle(n)) + '</h2>' + meta + '<div class="nprev">' + md(n.body) + '</div>'; return; }
  const edit = !SN.preview;
  box.innerHTML = '<div class="nbar"><button class="btn sm nback" data-act="snBack">‹ Shared notes</button>' + (n.template ? '<button class="btn sm primary" data-act="snFromTpl">' + ic('copy') + ' Use this template</button>' : T ? '<button class="btn sm" data-act="snPin">' + (n.pinned ? 'Unpin' : ic('pin') + ' Pin') + '</button>' : '') +
    (T ? '<button class="btn sm" data-act="snTpl">' + (n.template ? 'Not a template' : 'Save as template') + '</button>' : '') +
    '<button class="btn sm" data-act="snPreview">' + (edit ? 'Done' : 'Edit') + '</button>' + (edit ? '<button class="btn sm" data-act="snPic" title="Add a picture (or paste one into the note)">' + ic('image') + ' Picture</button>' : '') + '<span class="muted" id="snState" style="font-size:12px;margin-left:auto"></span><button class="btn sm danger" data-act="snDelete">Delete</button></div>' +
    (edit ? '<input id="snTitle" class="ntitle" placeholder="Title" aria-label="Title" value="' + esc(n.title) + '">' : '<h2 class="snread">' + esc(noteTitle(n)) + '</h2>') +
    '<div class="row" style="padding:0 20px;align-items:center;font-size:13px"><span class="muted">Folder</span><select data-change="snFolder" style="height:32px" aria-label="Folder"><option value="">No folder</option>' + fpOptions(SN.d.folders, n.folderId) + '</select></div>' + meta +
    (edit ? fmtBar('snBody') + '<textarea id="snBody" class="nbody" aria-label="Note" placeholder="Write here…">' + esc(n.body) + '</textarea>' : '<div class="nprev">' + md(n.body) + '</div>');
  const sched = () => { $('#snState').textContent = 'Saving…'; clearTimeout(SN.timer); SN.timer = setTimeout(saveShared, 700); };
  if ($('#snTitle')) { $('#snTitle').addEventListener('input', sched); $('#snBody').addEventListener('input', sched); notePicWire($('#snBody'), snPicWhere); }
}
function flushShared() { if (SN.timer) { clearTimeout(SN.timer); saveShared(); } }
async function saveShared(extra) {
  SN.timer = null; const n = SN.d && SN.d.notes.find((x) => x.id === SN.cur); if (!n) return;
  const body = Object.assign($('#snTitle') ? { title: $('#snTitle').value, body: $('#snBody').value } : {}, extra || {});
  try {
    await api('PATCH', '/api/teams/' + SN.team + '/shared-notes/' + n.id, body);
    Object.assign(n, body.title !== undefined ? { title: body.title, body: body.body } : {}, 'pinned' in body ? { pinned: !!body.pinned } : {}, 'folderId' in body ? { folderId: body.folderId } : {}, { updatedAt: Date.now(), editedBy: S.me.name });
    const st = $('#snState'); if (st) st.textContent = 'Saved'; snList();
  } catch (e) { const st = $('#snState'); if (st) st.textContent = e.message; else toast(e.message); }
}
ACT.snOpen = (el) => { flushShared(); SN.cur = +el.dataset.id; SN.preview = true; $('#snGrid').classList.add('editing'); snList(); snEditor(); };
ACT.snBack = () => { flushShared(); SN.cur = null; $('#snGrid').classList.remove('editing'); snList(); snEditor(); };
// pictures in a shared note go to the team's Files (its manager or director can turn Files on from here)
const snPicWhere = () => ({ kind: 'team', id: SN.team });
ACT.snPic = () => notePicPick($('#snBody'), snPicWhere());
ACT.snPreview = () => { flushShared(); SN.preview = !SN.preview; snEditor(); };
ACT.snPin = async () => { flushShared(); const n = SN.d.notes.find((x) => x.id === SN.cur); await saveShared({ pinned: !n.pinned }); snEditor(); };
CHANGE.snFolder = async (el) => { flushShared(); await saveShared({ folderId: el.value ? +el.value : null }); };
CHANGE.snTeam = (el) => { location.hash = '#/shared-notes/' + el.value; };
// the team's templates: kept to start new shared notes from
ACT.snTpl = async () => { const n = SN.d.notes.find((x) => x.id === SN.cur); if (!n) return; flushShared(); const on = !n.template;
  await api('PATCH', '/api/teams/' + SN.team + '/shared-notes/' + n.id, { template: on }); SN.d = await api('GET', '/api/teams/' + SN.team + '/shared-notes'); SN.view = on ? 'tpl' : 'all'; snList(); snEditor();
  toast(on ? 'Saved as a template for the team. It’s under Templates.' : 'It’s a regular note again.'); };
ACT.snFromTpl = async () => { const t = SN.d.notes.find((x) => x.id === SN.cur); if (!t) return; flushShared();
  const r = await api('POST', '/api/teams/' + SN.team + '/shared-notes', { title: t.title, body: t.body, folderId: t.folderId || null });
  SN.d = await api('GET', '/api/teams/' + SN.team + '/shared-notes'); SN.cur = r.id; SN.preview = false; SN.view = 'all'; snList(); snEditor(); toast('New note from the template.'); };
ACT.snNew = async () => {
  flushShared();
  const fid = SN.view[0] === 'f' ? +SN.view.slice(1) : null, r = await api('POST', '/api/teams/' + SN.team + '/shared-notes', { title: '', body: '', folderId: fid });
  SN.d = await api('GET', '/api/teams/' + SN.team + '/shared-notes'); SN.cur = r.id; SN.preview = false; if (SN.view[0] === 'm' || SN.view === 'pinned') SN.view = 'all';
  $('#snGrid').classList.add('editing'); snList(); snEditor(); const t = $('#snTitle'); if (t) t.focus();
};
ACT.snDelete = async () => {
  const n = SN.d.notes.find((x) => x.id === SN.cur); if (!n) return;
  clearTimeout(SN.timer); SN.timer = null;
  const team = SN.team, r = await api('DELETE', '/api/teams/' + team + '/shared-notes/' + n.id); SN.d.notes = SN.d.notes.filter((x) => x !== n); SN.cur = null; $('#snGrid').classList.remove('editing');
  if (r.bin) { SN.d.bin = (SN.d.bin || 0) + 1; nbinPaint(SN.d.bin); }
  snList(); snEditor();
  toast('Note moved to the recycle bin.', r.bin ? { label: 'Undo', fn: async () => { const b = await api('POST', '/api/teams/' + team + '/shared-notes/bin/' + r.bin + '/restore'); SN.d = await api('GET', '/api/teams/' + team + '/shared-notes'); SN.cur = b.id; snList(); snEditor(); nbinPaint(SN.d.bin); toast('Note put back.'); } } : null);
};
const snReload = async () => { SN.d = await api('GET', '/api/teams/' + SN.team + '/shared-notes'); if (SN.cur && !SN.d.notes.some((n) => n.id === SN.cur)) SN.cur = null; snList(); snEditor(); };
// the manager chooses which agents can write
ACT.snWriters = () => {
  const d = SN.d, on = new Set(d.writers || []);
  modal('<h2>Who can write</h2><p class="sub" style="font-size:13px;margin-top:-4px">Everyone on the team can read shared notes, start their own and change the ones they started. Choose agents who can also change everyone’s notes, pin them, keep templates, arrange folders and use the recycle bin.</p>' +
    '<form data-form="snWritersSave">' + (d.agents.length ? '<div class="checklist">' + d.agents.map((a) => '<label><input type="checkbox" name="u" value="' + a.id + '"' + (on.has(a.id) ? ' checked' : '') + '> ' + esc(a.name) + '</label>').join('') + '</div>' : '<p class="sub">No agents with a sign-in are on this team yet.</p>') +
    '<div class="row" style="justify-content:flex-end;margin-top:16px"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
};
FORM.snWritersSave = async (d, f) => {
  const ids = [...f.querySelectorAll('input[name=u]:checked')].map((x) => +x.value);
  const r = await api('PUT', '/api/teams/' + SN.team + '/shared-notes/writers', { userIds: ids }); SN.d.writers = r.writers; closeModal(); toast(ids.length ? ids.length + (ids.length === 1 ? ' agent can' : ' agents can') + ' change all shared notes.' : 'Only you can change everyone’s shared notes.');
};
// pinned files at the top of Team notes and department notes (Files module); filled in once the page is drawn
function pinsSlot() {
  if (!S.nav.files) return '';   // pinned files: a team's, a department's, or (Leadership notes) its Leadership files
  const q = TN.kind === 'dept' ? 'dept=' + TN.dept : TN.kind === 'lead' ? 'lead=' + TN.dept : 'team=' + TN.team;
  setTimeout(async () => {
    const box = $('#tnPins'); if (!box) return;
    const r = await api('GET', '/api/files/pins?' + q).catch(() => ({ pins: [] })); if (!r.pins.length) { box.remove(); return; }
    box.innerHTML = '<span class="tnpinsk">' + ic('pin') + ' Pinned files</span>' + r.pins.map((f) => '<a class="tnpin" href="/api/files/node/' + f.id + '/download' + (f.inline ? '?inline=1" target="_blank" rel="noopener' : '') + '">' + esc(f.name) + '</a>').join('') +
      (r.can ? '<a class="linkbtn tnpinsedit" href="#/files/' + r.space + '">Change in Files</a>' : '');
  }, 0);
  return '<div class="tnpins card noprint" id="tnPins"></div>';
}
// Attach from Files (team notes and 1x1 editors): a link that only opens for people who can already see the file
ACT.edAttach = async (b) => {
  const id = b.dataset.ed;
  const pick = async (term) => (await api('GET', '/api/files/pick' + (term ? '?q=' + encodeURIComponent(term) : ''))).items;
  const list = (items) => items.length ? items.map((f) => '<button type="button" class="nitem" data-act="edAttachPick" data-ed="' + id + '" data-id="' + f.id + '" data-inline="' + (f.inline ? 1 : '') + '" data-name="' + esc(f.name) + '"><b>' + ic('clip') + ' ' + esc(f.name) + '</b><span class="muted" style="font-size:12px">' + esc(f.from) + (f.where ? ' / ' + esc(f.where) : '') + ' · ' + when(f.updated_at) + '</span></button>').join('') : '<p class="sub" style="padding:8px">No files match.</p>';
  modal('<h2>Attach from Files</h2><p class="sub">The link only opens for people who can already see the file in Files.</p><input id="edAttQ" type="search" placeholder="Search file names" aria-label="Search file names" style="width:100%;margin:8px 0"><div id="edAttList" class="edattlist">' + list(await pick('')) + '</div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button></div>');
  let tm; $('#edAttQ').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(async () => { $('#edAttList').innerHTML = list(await pick(e.target.value.trim())); }, 250); });
};
ACT.edAttachPick = (b) => {
  const id = b.dataset.ed; closeModal(); restoreRange(id);
  document.execCommand('insertHTML', false, '<a href="/api/files/node/' + (+b.dataset.id) + '/download' + (b.dataset.inline ? '?inline=1' : '') + '">' + ic('clip') + ' ' + esc(b.dataset.name) + '</a>&nbsp;');
  ED[id].body.dispatchEvent(new Event('input'));
};
// ---------- Feedback (the sidebar button an admin turns on; admins read it on Home) ----------
// A description and, if the person likes, one screenshot (picked, dropped or pasted). Big pictures are shrunk here first.
const FB_MAX = 2.5 * 1024 * 1024;
function fbShotHtml() {
  return S.fbShot ? '<div class="fbprev"><img src="' + S.fbShot + '" alt="Your screenshot"><button type="button" class="btn sm" data-act="fbUnshot">' + ic('close') + ' Remove</button></div>'
    : (fbCanGrab() ? '<button type="button" class="btn sm primary" data-act="fbGrab">' + ic('eye') + ' Take a screenshot of this page</button>' : '') +
      '<label class="btn sm">' + ic('image') + ' Attach a screenshot<input type="file" accept="image/png,image/jpeg,image/webp" data-change="fbPick" hidden></label><span class="muted">or paste one here with Ctrl+V</span>';
}
// "Take a screenshot of this page": the browser's own screen capture. The browser asks first (Share this tab?); the feedback
// window steps aside while one frame is taken, then comes back with the picture attached. Needs https (or localhost).
const fbCanGrab = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
ACT.fbGrab = async () => {
  const ov = $('#modal'); let stream = null; ov.hidden = true;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' });
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play();
    await new Promise((r) => setTimeout(r, 400));   // let the browser's sharing bar settle so the window isn't in the picture
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
    let out = c.toDataURL('image/png'); if (out.length * 0.75 > FB_MAX) out = await fbShrink(out, 'image/jpeg');
    S.fbShot = out;
  } catch (e) { if (!e || e.name !== 'NotAllowedError') toast('Couldn’t take the screenshot. Try Attach a screenshot instead.'); }   // Cancel in the browser's prompt says nothing
  finally { if (stream) stream.getTracks().forEach((t) => t.stop()); ov.hidden = false; const box = $('#fbShot'); if (box) box.innerHTML = fbShotHtml(); }
};
const fbPageName = () => { const h = $('#main .page>header h1') || $('#main .page>h1'), on = $('nav.side a.on'); return h ? h.textContent.replace('?', '').trim() : on ? on.title : ''; };   // the page's title, else the sidebar's open link
ACT.fbOpen = () => {
  if (!S.me.feedback || S.me.fbNew) return ACT.fbMine();   // with the button off, it only shows up for replies; a new reply opens first
  S.fbShot = null; S.fbFrom = { hash: location.hash || '#/home', name: fbPageName() };
  modal('<div class="between" style="align-items:baseline"><h2>Send feedback</h2><button type="button" class="linkbtn" data-act="fbMine">Your feedback and replies</button></div><p class="sub">Tell us what went wrong or what would make CrewDesk better. Admins read what you send, screenshot included, so leave out anything private.</p>' +
    '<form data-form="fbSend" class="fbform"><label class="f">What happened?<textarea name="text" rows="6" maxlength="4000" required placeholder="What you were doing, what you expected, and what happened instead"></textarea></label>' +
    '<div class="fbshot" id="fbShot">' + fbShotHtml() + '</div>' +
    '<p class="muted fbfrom">' + ic('link') + ' Sent with the page you’re on: <b>' + esc(S.fbFrom.name || S.fbFrom.hash) + '</b></p><p class="err" role="alert"></p>' +
    '<div class="row" style="gap:8px"><button class="btn primary" type="submit">Send</button><button type="button" class="btn" data-act="closeModal">Cancel</button></div></form>');
};
function fbShrink(src, type) {
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
      let out = c.toDataURL(type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
      if (out.length * 0.75 > FB_MAX) out = c.toDataURL('image/jpeg', 0.8);   // a big PNG goes as a JPEG
      ok(out);
    };
    img.onerror = () => no(new Error('That file isn’t a picture CrewDesk can show.'));
    img.src = src;
  });
}
async function fbTake(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('Attach a PNG, JPG or WebP picture.');
  try {
    const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('Couldn’t read that picture. Try again.')); r.readAsDataURL(file); });
    S.fbShot = file.size > FB_MAX ? await fbShrink(src, file.type) : src;
    if (S.fbShot.length * 0.75 > 3 * 1024 * 1024) { S.fbShot = null; return toast('That screenshot is too big. Try a smaller one.'); }
  } catch (e) { return toast(e.message); }
  const box = $('#fbShot'); if (box) box.innerHTML = fbShotHtml();
}
CHANGE.fbPick = (el) => fbTake(el.files && el.files[0]);
ACT.fbUnshot = () => { S.fbShot = null; const box = $('#fbShot'); if (box) box.innerHTML = fbShotHtml(); };
document.addEventListener('paste', (e) => {
  if (!$('#fbShot') || $('#modal').hidden) return;
  const it = [...((e.clipboardData && e.clipboardData.items) || [])].find((x) => x.kind === 'file' && /^image\//.test(x.type));
  if (it) { e.preventDefault(); fbTake(it.getAsFile()); }
});
document.addEventListener('dragover', (e) => { if (e.target.closest && e.target.closest('.fbform')) e.preventDefault(); });
document.addEventListener('drop', (e) => { if (!e.target.closest || !e.target.closest('.fbform')) return; e.preventDefault(); fbTake(e.dataTransfer.files[0]); });
FORM.fbSend = async (d) => {
  const f = S.fbFrom || {};
  await api('POST', '/api/feedback', { text: d.text, shot: S.fbShot || null, page: (f.name ? f.name + ' · ' : '') + (f.hash || ''), agent: navigator.userAgent + ' · ' + innerWidth + 'x' + innerHeight + ' · ' + themeNow() });
  S.fbShot = null; closeModal(); toast('Thanks! Your feedback was sent.');
};
// ---------- your own feedback and the admins' replies (back and forth until an admin marks it done) ----------
function fbBadge(n) {
  S.me.fbNew = n; const b = $('#bFb'); if (b) { b.hidden = !n; b.textContent = n || ''; }
  const h = $('#fbHomeNote'); if (h && typeof fbNoteHtml === 'function') h.outerHTML = fbNoteHtml(n);
}
const fbThread = (x, mine) => (x.replies || []).map((r) => {
  const me = mine ? !r.admin : r.admin;
  return '<div class="fbrep' + (me ? ' me' : '') + '">' + av(r.name, 'sm', r.userId) + '<div><span class="fbrwho"><b>' + esc(mine && !r.admin ? 'You' : r.name) + '</b>' + (r.admin ? ' <span class="muted">Admin</span>' : '') + ' · ' + when(r.at) + '</span><div class="fbrtext">' + esc(r.text) + '</div></div></div>';
}).join('');
const fbReplyForm = (id, admin) => '<form class="fbreply" data-form="' + (admin ? 'fbAdminReply' : 'fbMyReply') + '" data-id="' + id + '"><textarea name="text" rows="3" maxlength="4000" required placeholder="' + (admin ? 'Write a reply. Only this person and admins see it.' : 'Write back to the admins') + '"></textarea><p class="err" role="alert"></p>' +
  '<div class="row" style="gap:8px;align-items:center"><button class="btn sm primary" type="submit">' + 'Send reply</button>' + (admin ? '<label class="fbdonecb"><input type="checkbox" name="done" value="1"> Mark done after sending</label>' : '') + '</div></form>';
ACT.fbMine = async () => {
  let r; try { r = await api('GET', '/api/feedback/mine'); } catch (e) { return toast(e.message); }
  const items = r.items, fresh = items.filter((x) => x.newReply);
  const one = (x) => '<section class="fbmine' + (x.newReply ? ' new' : '') + '"><div class="between" style="align-items:baseline"><span class="muted">' + when(x.at) + (x.page ? ' · ' + esc(x.page.split(' · ')[0]) : '') + '</span>' +
    (x.doneAt ? '<span class="pill ok">Done</span>' : x.newReply ? '<span class="pill info">New reply</span>' : x.replies.length ? '<span class="pill neu">Open</span>' : '<span class="pill neu">Sent</span>') + '</div>' +
    '<div class="fbtext sm">' + esc(x.text) + '</div>' + (x.shot ? '<p class="muted" style="font-size:12px">' + ic('image') + ' Screenshot attached</p>' : '') + fbThread(x, true) +
    (x.replies.length && !x.doneAt ? fbReplyForm(x.id, false) : x.doneAt && x.replies.length ? '<p class="muted" style="font-size:13px">An admin marked this done. Send new feedback if there’s more.</p>' : '') + '</section>';
  modal('<div class="between" style="align-items:baseline"><h2>Your feedback</h2>' + (r.on ? '<button type="button" class="linkbtn" data-act="fbOpenNew">Send new feedback</button>' : '') + '</div>' +
    '<p class="sub">What you sent with the Feedback button, and what the admins wrote back. Only you and the admins see these.</p>' +
    (items.length ? '<div class="fbmines">' + items.map(one).join('') + '</div>' : '<div class="emptyc"><span class="emptyart">' + ic('feedback') + '</span><p class="sub">You haven’t sent any feedback yet.</p></div>') +
    '<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="closeModal">Close</button></div>', true);
  let n = S.me.fbNew; for (const x of fresh) { try { n = (await api('POST', '/api/feedback/' + x.id + '/seen')).n; } catch {} }
  fbBadge(n);
};
ACT.fbOpenNew = () => { S.me.fbNew = 0; ACT.fbOpen(); };
FORM.fbMyReply = async (d, f) => {
  await api('POST', '/api/feedback/' + f.dataset.id + '/replies', { text: d.text });
  toast('Reply sent.'); await ACT.fbMine();
};
// ---------- live updates for Feedback ----------
// Feedback events ride on Messages' live connection when you have Messages; admins (and anyone without Messages) get
// one small /api/live connection instead, so a tab never holds two. An event is just "feedback N changed": the open
// card, conversation, badge and Home notice re-read it, keeping whatever you've typed in a reply box.
let LIVE = null, fbLiveT = 0;
function liveConnect() {
  const msgOn = !!(window.CDMSG && window.CDMSG.on());
  if (LIVE && (msgOn || !S.me)) { LIVE.close(); LIVE = null; }
  if (LIVE || !S.me || S.me.mustChange || msgOn || typeof EventSource === 'undefined') return;
  const es = LIVE = new EventSource('/api/live');
  es.addEventListener('feedback', () => fbLive());
  es.addEventListener('glitter', () => glitterCheck());   // someone sent me a glitter bomb
  es.addEventListener('pwreq', (e) => { let d = {}; try { d = JSON.parse(e.data); } catch {} document.dispatchEvent(new CustomEvent('cd:pwreq', { detail: d })); });   // a password request came in or was handled
  es.addEventListener('hello', () => { if (es.hadHello) fbLive(); es.hadHello = true; });   // back after a drop: catch up
  es.onerror = () => { if (!S.me && LIVE === es) { es.close(); LIVE = null; } };
}
document.addEventListener('cd:feedback', () => fbLive());   // the same event, from Messages' connection
function fbLive() { clearTimeout(fbLiveT); fbLiveT = setTimeout(() => fbLiveRun().catch(() => {}), 250); }
const fbKeep = async (paint) => {   // redraw a Feedback window without losing a half-written reply
  const drafts = [...document.querySelectorAll('#modal .fbreply')].map((f) => [f.dataset.id, f.querySelector('textarea').value, f.querySelector('textarea') === document.activeElement]);
  await paint();
  for (const [id, v, focus] of drafts) { const t = document.querySelector('#modal .fbreply[data-id="' + id + '"] textarea'); if (t) { t.value = v; if (focus) { t.focus(); t.setSelectionRange(v.length, v.length); } } }
};
async function fbLiveRun() {
  if (!S.me) return;
  const open = !$('#modal').hidden;
  if (isAdmin()) {
    const F = await api('GET', '/api/admin/feedback'), card = $('.dfb');
    if (card && typeof fbCard === 'function') card.outerHTML = fbCard(F); else S.fbItems = F.items;
    if (open && S.fbOpenId && $('#modal .fbreply[data-form="fbAdminReply"], #modal .fbtext')) {
      if (F.items.some((x) => x.id === S.fbOpenId)) await fbKeep(() => ACT.fbView({ dataset: { id: S.fbOpenId } }));
    }
    return;
  }
  if (open && $('#modal .fbmines')) return fbKeep(() => ACT.fbMine());
  fbBadge((await api('GET', '/api/feedback/new')).n);
}
// ---------- user guide (text in guide.js) ----------
// Shows only the topics for the reader's role and the features in use. Managers and directors can switch to the agent view.
const GUIDE = () => window.CREWDESK_GUIDE || { areas: [], topics: [], news: [] };
const helpLink = (id) => '<a class="helpq noprint" href="#/guide/' + id + '" title="Help with this page" aria-label="Help with this page">?</a>';
const gMd = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((#\/guide\/[a-z0-9-]+)\)/g, '<a href="$2">$1</a>');
function guideFits(x, role) {
  const have = { dept: !!(S.nav.depts && S.nav.depts.length) || role === 'director', sso: !!S.sso, signup: !!S.signup, 'module:sharednotes': !!(S.nav.snotes && S.nav.snotes.length), 'module:builds': !!(S.nav.builds && S.nav.builds.length), 'module:metrics': !!(S.nav.metrics && S.nav.metrics.length), 'module:mymetrics': !!(S.nav.mymx && S.nav.mymx.length), 'module:games': !!(S.nav.games && S.nav.games.length), 'module:status': !!(S.nav.status && S.nav.status.length), 'module:schedules': !!(S.nav.schedules && S.nav.schedules.length), 'module:messages': !!S.nav.msg, 'module:outage': !!(S.nav.outage && S.nav.outage.length), 'module:commitments': !!(S.nav.commit && (S.nav.commit.self || S.nav.commit.teams.length)), 'module:tasks': !!(S.nav.tasks && (S.nav.tasks.self || S.nav.tasks.teams.length)), feedback: !!S.me.feedback };
  return x.roles.includes(role) && (x.needs || []).every((n) => have[n]);
}
const guideRole = () => (S.guideAs && isMgr() ? 'agent' : S.me.role);
async function viewGuide(id) {
  if (!window.CREWDESK_GUIDE) await needJs('guide');   // the guide's text loads the first time it's opened
  if (!S.nav.depts && !isAdmin()) S.nav.depts = (await api('GET', '/api/dept-notes').catch(() => ({ departments: [] }))).departments;
  const G = GUIDE(), role = guideRole(), q = (S.guideQ || '').trim().toLowerCase();
  const topics = G.topics.filter((x) => guideFits(x, role)), news = G.news.filter((x) => guideFits(x, role));
  const text = (x) => [x.title, x.intro].concat(x.steps, x.tips || []).join(' ').toLowerCase();
  const shown = q ? topics.filter((x) => text(x).includes(q)) : topics;
  const cur = id === 'whats-new' ? 'whats-new' : topics.find((x) => x.id === id) || null;
  if (id && !cur) { location.replace('#/guide'); return; }
  const list = G.areas.filter((a) => a !== 'What’s new').map((a) => { const ts = shown.filter((x) => x.area === a); return ts.length ? '<div class="ggrp"><p>' + esc(a) + '</p>' + ts.map((x) => '<a href="#/guide/' + x.id + '"' + (cur === x ? ' class="on" aria-current="page"' : '') + '>' + esc(x.title) + '</a>').join('') + '</div>' : ''; }).join('') +
    (!q && news.length ? '<div class="ggrp"><p>What’s new</p><a href="#/guide/whats-new"' + (cur === 'whats-new' ? ' class="on"' : '') + '>Recent changes</a></div>' : '') +
    (q && !shown.length ? '<p class="sub" style="padding:8px 4px">Nothing matches “' + esc(S.guideQ.trim()) + '”. Try a shorter word.</p>' : '');
  let art;
  if (cur === 'whats-new') art = '<h2>What’s new</h2>' + (news.length ? '<ul class="gnews">' + news.map((x) => '<li><span class="sub">' + niceY(x.date) + '</span>' + gMd(x.text) + '</li>').join('') + '</ul>' : '<p class="sub">Nothing new for you lately.</p>');
  else if (cur) {
    const near = topics.filter((x) => x.area === cur.area && x !== cur);
    art = '<p class="garea">' + esc(cur.area) + '</p><h2>' + esc(cur.title) + '</h2><p>' + gMd(cur.intro) + '</p>' +
      '<ol class="gsteps">' + cur.steps.map((s) => '<li>' + gMd(s) + '</li>').join('') + '</ol>' +
      (cur.tips && cur.tips.length ? '<div class="gtips"><b>Good to know</b><ul>' + cur.tips.map((s) => '<li>' + gMd(s) + '</li>').join('') + '</ul></div>' : '') +
      (near.length ? '<p class="sub gnear">Also in ' + esc(cur.area) + ': ' + near.map((x) => '<a href="#/guide/' + x.id + '">' + esc(x.title) + '</a>').join(' · ') + '</p>' : '');
  } else art = '<h2>Welcome to the guide</h2><p>Choose a topic, or search for what you want to do. You only see what applies to you' + (role !== S.me.role ? ' (right now, what an agent sees)' : '') + '.</p>' +
      '<div class="gstart">' + topics.filter((x) => x.area === 'Getting started').map((x) => '<a class="card pad" href="#/guide/' + x.id + '"><b>' + esc(x.title) + '</b><span class="sub">' + gMd(x.intro) + '</span></a>').join('') + '</div>' +
      (news.length ? '<p class="sub" style="margin-top:16px"><a href="#/guide/whats-new">What’s new</a>: ' + gMd(news[0].text) + '</p>' : '');
  shell('guide', '<header class="between"><div><h1>User guide</h1><p class="sub">How to do things in CrewDesk' + (isMgr() ? ', as ' + (role === 'agent' ? 'an agent sees it' : 'a ' + S.me.role) : '') + '.</p></div>' +
    (isMgr() ? '<label class="gas"><input type="checkbox" data-change="guideAs"' + (S.guideAs ? ' checked' : '') + '>See what agents see</label>' : '') + '</header>' +
    '<div class="guide' + (cur ? ' hasart' : '') + '"><aside class="glist card pad"><input type="search" id="gq" placeholder="Search the guide" value="' + esc(S.guideQ || '') + '" autocomplete="off">' + list + '</aside>' +
    '<article class="gart card pad">' + (cur ? '<a href="#/guide" class="gback">← All topics</a>' : '') + art + '</article></div>');
  const box = $('#gq'); let tm;
  box.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(async () => { S.guideQ = box.value; const at = box.selectionStart; await viewGuide(id); const b = $('#gq'); b.focus(); b.setSelectionRange(at, at); }, 200); });
}
CHANGE.guideAs = (el) => { S.guideAs = el.checked; const r = location.hash.match(/^#\/guide\/(.+)$/); const id = r && r[1]; viewGuide(id && GUIDE().topics.some((x) => x.id === id && guideFits(x, guideRole())) ? id : null); };
async function route() {
  const h = location.hash || '', n = ++routing;
  if (!S.me) return;
  if (S.me.mustChange) return viewChangePassword();
  const m = (re) => h.match(re);
  if (!/^#\/today\/\d+\/wall$/.test(h)) document.body.classList.remove('wall');   // the wallboard hides the sidebar only while it's open
  if (!$('#main')) shell('', skeleton(h));   // first paint: the layout right away
  setTimeout(() => { if (n === routing && S.painted !== n && $('#main .page')) $('#main .page').innerHTML = skeleton(h); }, 160);
  try {
    let r;
    if ((r = m(/^#\/person\/(\d+)/))) await viewPerson(r[1]);
    else if (h === '#/me' && (isMgr() || isAdmin())) { location.replace('#/attendance'); return; }
    else if (h === '#/me' && S.me.personId) await viewPerson(S.me.personId);
    else if ((r = m(/^#\/account(?:\/(security|look|calendars))?$/))) await viewAccount(r[1]);
    else if ((r = m(/^#\/guide(?:\/([a-z0-9-]+))?$/))) await viewGuide(r[1]);
    else if (h === '#/team-notes/others') await viewTeamNotesPicker('others');
    else if ((r = m(/^#\/dept-notes(?:\/(\d+))?(?:\/print\/(\d{4}-\d{2}))?$/))) await viewDeptNotes(r[1], r[2] ? { print: r[2] } : null);
    else if ((r = m(/^#\/lead-notes(?:\/(\d+))?(?:\/print\/(\d{4}-\d{2}))?$/))) await viewDeptNotes(r[1], r[2] ? { print: r[2] } : null, true);
    else if ((r = m(/^#\/team-notes(?:\/(\d+))?(?:\/print\/(\d{4}-\d{2}))?$/))) await viewTeamNotes(r[1], r[2] ? { print: r[2] } : null);
    else if ((r = m(/^#\/oneones\/practice(?:\/(\d+|new))?$/)) && window.CDSHADOW) await window.CDSHADOW.viewPractice(r[1]);   // Manager shadow: practice 1x1s
    else if ((r = m(/^#\/oneones(?:\/(\d+))?$/))) await viewOneOnes(r[1]);
    else if ((r = m(/^#\/search(?:\/(.*))?$/))) await viewSearch(r[1] ? decodeURIComponent(r[1]) : '');
    else if (h === '#/calendar') await viewCalendar();
    else if (h === '#/notes') await viewNotes();
    else if (h === '#/checklists') await window.CDLISTS.view();   // Checklists: your own lists, any time or on a schedule
    // module switches live in Team overview › Actions › Modules; #/modules (Getting set up, Search, old links) opens that window
    else if (isMgr() && (r = m(/^#\/modules(?:\/(\d+))?$/))) { S.modsFor = +r[1] || ((await api('GET', '/api/modules/teams')).teams[0] || {}).id || null; location.replace('#/attendance'); return; }
    else if ((r = m(/^#\/files(?:\/(\d+|shared)(?:\/f\/(\d+)|\/(bin))?)?$/))) await window.CDFILES.viewFiles(r[1], r[2], r[3]);
    else if ((r = m(/^#\/today(?:\/(\d+))?(?:\/(wall|history|settings))?$/))) await window.CDSCHED.viewToday(r[1], r[2] === 'wall', r[2] === 'wall' ? null : r[2]);
    else if ((r = m(/^#\/schedule(?:\/(\d+))?(?:\/(\d{4}-\d{2}-\d{2}))?(?:\/(week|coverage|adherence))?$/))) await window.CDSCHED.viewSchedule(r[1], r[2], r[3]);
    else if ((r = m(/^#\/status(?:\/(\d+))?(?:\/(board|history|settings))?$/))) await window.CDSTATUS.viewStatus(r[1], r[2]);
    else if ((r = m(/^#\/messages(?:\/(\d+))?$/))) await window.CDMSG.viewMessages(r[1]);
    else if ((r = m(/^#\/cards(?:\/(\d+))?$/)) && !isAdmin()) await window.CDCARDS.view(r[1]);
    else if (h === '#/org' && !isAdmin()) await viewOrg();
    else if ((r = m(/^#\/bulletin(?:\/(polls|links|archive))?$/)) && !isAdmin() && window.CDBULLETIN) await window.CDBULLETIN.view(r[1] || 'news');
    else if ((r = m(/^#\/pulse\/(\d+)$/)) && isMgr()) { await needJs('pulse'); await window.CDPULSE.view(r[1]); }   // Team pulse (the team's own manager)
    else if ((r = m(/^#\/crosstrain(?:\/(\d+))?$/)) && (isMgr() || shMod('crosstrain'))) { await needJs('crosstrain'); await window.CDXT.view(r[1]); }   // Crosstrain Matrix (leads, and a shadow given that part)
    else if ((r = m(/^#\/care\/rubric\/(\d+)\/(\d{4}-\d{2}-\d{2})(?:\/(call|email|chat|atsr|website))?$/)) && !isAdmin()) { await needJs('care'); await window.CDCARE.viewRubric(r[1], r[2], r[3]); }   // the CARE rubric to read, from a review in a 1x1
    else if ((r = m(/^#\/care\/rubrics(?:\/(\d+))?(?:\/(call|email|chat|atsr|website))?$/)) && isMgr()) { await needJs('care'); await window.CDCARE.viewEdit(r[1], r[2]); }   // a department's leads edit its CARE rubrics
    else if ((r = m(/^#\/outage(?:\/(\d+))?$/)) && !isAdmin()) { await needJs('outage'); await window.CDOUTAGE.view(r[1]); }   // Outage board (department module)
    else if ((r = m(/^#\/metrics(?:\/(\d+|dept))?(?:\/(\d{4}-\d{2}-\d{2}))?$/))) { await needJs('metrics'); await window.CDMETRICS.viewMetrics(r[1], r[2]); }
    else if ((r = m(/^#\/games(?:\/(\d+))?$/))) { await needJs('play'); await (r[1] ? window.CDPLAY.viewRoom(r[1]) : window.CDPLAY.viewGames()); }   // Games: the page, or one room (a visitor arrives by its link)
    else if ((r = m(/^#\/my-metrics(?:\/(\d+))?(?:\/(\d{4}-\d{2}-\d{2}))?$/))) { await needJs('metrics'); await window.CDMETRICS.viewMine(r[1], r[2]); }   // an agent's own numbers
    else if ((r = m(/^#\/builds(?:\/(\d+))?(?:\/(active|done|dash|settings))?(?:\/b\/(\d+))?$/))) await window.CDBUILDS.viewBuilds(r[1], r[2], r[3]);
    else if ((r = m(/^#\/shared-notes(?:\/(\d+))?(?:\/n\/(\d+))?$/))) await viewSharedNotes(r[1], r[2]);
    else if (isAdmin() && h === '#/admin/users') await viewUsers();
    else if (isAdmin() && (r = m(/^#\/admin\/teams(?:\/(\d+))?/))) await viewTeams(r[1]);
    else if (isAdmin() && h === '#/admin/dev') await viewDev();
    else if (isAdmin() && h === '#/admin/holidays') await viewHolidays();
    else if (isAdmin() && h === '#/admin/activity') await viewActivity();
    else if (isAdmin() && (r = m(/^#\/admin\/storage(?:\/(backups|files|keeping))?$/))) await viewStorage(r[1]);
    else if (isAdmin() && h === '#/admin/health') await viewHealth();
    else if (isMgr() && (r = m(/^#\/report\/(\d+)(?:\/(\d{4}-\d{2}))?/))) await viewReport(r[1], r[2]);
    else if ((isMgr() || shMod('attendance')) && (r = m(/^#\/team\/(\d+)(?:\/p\/(\d+))?/))) await viewHome(r[1], r[2]);
    else if (isDir() && h === '#/attendance') await viewDirector();
    else if (isDir() && h === '#/director') await viewDirectorAdmin();
    else if ((isMgr() || shMod('attendance')) && h === '#/attendance') await viewHome(S.homeTeam);   // a manager's shadow given Team overview
    else if (!isAdmin() && h === '#/catch-up') await viewCatchUp();
    else if (h === '#/home') await viewDashboard();
    else { location.replace(homeHash()); return; }
    if (S.modsFor && h === '#/attendance' && n === routing) { const t = S.modsFor; S.modsFor = null; ACT.teamModules({ dataset: { team: t } }); }
  } catch (e) { if (n === routing && S.me) shell('', '<div class="banner err">' + esc(e.message) + '</div>'); }
  if (n === routing) window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => { if (location.hash !== '#/login') { flushShared(); S.tab = S.tab || 'entries'; route(); } });
async function boot() {
  try {
    const s = await api('GET', '/api/setup'); S.signup = s.signup; S.sso = s.sso; if (s.needed) return viewSetup();
    await loadMe();
    if (location.hash === '#/login' || !location.hash) location.hash = homeHash();
    route();
    if (ssoNote && ssoNote !== 'choose') toast(SSO_MSG[ssoNote]);
  } catch { if (ssoNote === 'choose') return viewSsoChoose();   // first single sign-on: link an account or make one
    viewLogin(); const e = ssoNote && document.querySelector('.auth .err'); if (e) e.textContent = SSO_MSG[ssoNote]; }
}
window.addEventListener('hashchange', () => { if (location.hash === '#/login' && !S.me) viewLogin(); });
// the few helpers that add-on files (noteimport.js) use
lazyHandlers('weather', { ACT: ['wxAck'] });   // a lead's Got it on a severe weather Warning (Home or the Today board)
lazyHandlers('care', { ACT: ['careSelf', 'careShow', 'careStart', 'careEdit', 'careRemove', 'careFollow', 'careStep', 'careLevel', 'careKind', 'careNext', 'careBack', 'careDraft', 'careDone', 'careOpenAll', 'careTab', 'careLetter', 'careLineAdd', 'careLineDel', 'careSave'], CHANGE: ['careDept'] });   // CARE reviews and rubrics: loaded when first used
lazyHandlers('tasks', { ACT: ['tkAdd', 'tkEdit', 'tkDone', 'tkDel'] });   // Team tasks: loaded when first used
lazyHandlers('commitments', { ACT: ['cmAdd', 'cmEdit', 'cmDone', 'cmDel', 'cmKind', 'cmQuick', 'cmWait', 'cmPlay'], CHANGE: ['cmHand', 'cmSound', 'cmDueIn'] });   // Commitments: loaded when first used
lazyHandlers('pulse', { ACT: ['puAnswer', 'puSkip', 'puOpen', 'puSendNow'], CHANGE: ['puSched'] });   // Team pulse: loaded when first used
lazyHandlers('crosstrain', { ACT: ['xtAdd', 'xtSkill', 'xtRetire', 'xtMove', 'xtBack'], CHANGE: ['xtLevel', 'xtDept'] });   // the Crosstrain Matrix: loaded when first used
lazyHandlers('outage', { ACT: ['obSet', 'obUpd', 'obSvcAdd', 'obSvcEdit', 'obSvcDel', 'obMove', 'obReport', 'obRepHandle', 'obRepOutage', 'obSettings', 'obCrew', 'obReopen'], CHANGE: ['obModule', 'obReports', 'obKeep', 'obState'] });   // the Outage board: loaded when first used
lazyHandlers('noteimport', { ACT: ['niGo', 'niGuess', 'niPasted', 'niPeek', 'niReopen', 'ooImport', 'snImport', 'tnImport', 'nfOpen', 'nfGo'], CHANGE: ['niDate', 'niFile', 'niOn', 'nfFiles', 'nfOn'] });   // importing notes: loaded when first used
window.CD = Object.freeze({ av, smallestPicture, ACT, CHANGE, FORM, TN, OO, $, modal, closeModal, toast, api, esc, iso, parse, nice, route, todayD, addDays, shell, ask, S, loadNav, when, helpLink, md });
boot();
