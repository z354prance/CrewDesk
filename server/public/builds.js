'use strict';
// Website builds (a team module): the builds in progress, the Completed builds library, the manager's dashboard and settings.
// The server (server/builds.js) decides who sees what; this page only shows what it's given.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, ask, S, loadNav, helpLink } = window.CD;
const WB = { team: null, tab: 'active', d: null, q: '', type: '', agent: '', month: '', open: null, dash: null, range: 'month', timer: null };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dur = (ms) => { const m = Math.round((ms || 0) / 60e3); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); };
const tm = (t) => { const d = new Date(t), h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };
const day = (t) => { const d = new Date(t); return WD[d.getDay()] + ', ' + MON[d.getMonth()] + ' ' + d.getDate() + (d.getFullYear() !== new Date().getFullYear() ? ', ' + d.getFullYear() : ''); };
const at = (t) => day(t) + ', ' + tm(t);
const monthName = (k) => MON[+k.slice(5) - 1] + ' ' + k.slice(0, 4);
const isMgrOf = () => WB.d && WB.d.role === 'manager', isLead = () => WB.d && (WB.d.role === 'manager' || WB.d.role === 'director');
const base = () => '/api/teams/' + WB.team + '/builds';
const hm = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
const toLocalInput = (t) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 60e3); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v) => (v ? new Date(v).getTime() : 0);
const siteLink = (b) => '<a href="' + esc(b.site) + '" target="_blank" rel="noopener noreferrer">' + esc(b.name) + ' ↗</a>';
const clockPill = (b) => b.status === 'done' ? '<span class="pill ok">Complete</span>' : b.needsAgent ? '<span class="pill bad">Needs an agent</span>' : b.running ? '<span class="pill wbrun">● Running</span>' : '<span class="pill">Paused</span>';

async function viewBuilds(tid, tab, bid) {
  clearInterval(WB.timer); WB.timer = null;
  const ts = (S.nav.builds || []);
  if (!ts.length) return shell('builds', '<h1>Website builds</h1><div class="card pad emptyc"><span class="emptyart">' + ic('builds') + '</span><p class="sub">None of your teams use Website builds. An admin or your director turns it on for the teams that need it.</p></div>');
  const team = ts.find((t) => t.id === +tid) || ts.find((t) => t.id === WB.team) || ts[0];
  if (WB.team !== team.id) Object.assign(WB, { team: team.id, q: '', type: '', agent: '', month: '' });
  const lead = team.role === 'manager' || team.role === 'director', sh = team.role === 'agent' && !!shMod('builds') && S.me.shadow.team === team.id;   // a manager's shadow sees every build and the Dashboard
  WB.tab = ['active', 'done', 'dash', 'settings'].includes(tab) && (lead || (sh && tab === 'dash') || !['dash', 'settings'].includes(tab)) ? tab : 'active';
  const qs = WB.tab === 'done' ? '?view=done' + (WB.q ? '&q=' + encodeURIComponent(WB.q) : '') + (WB.type ? '&type=' + WB.type : '') + (WB.agent ? '&agent=' + WB.agent : '') + (WB.month ? '&month=' + WB.month : '') : '';
  WB.d = await api('GET', base() + qs);
  const d = WB.d, tb = (k, label) => '<a href="#/builds/' + team.id + '/' + k + '" class="' + (WB.tab === k ? 'on' : '') + '"' + (WB.tab === k ? ' aria-current="page"' : '') + '>' + label + '</a>';
  shell('builds', '<header class="between"><div><h1>Website builds' + helpLink(d.role === 'agent' ? 'builds-agent' : 'builds-manager') + '</h1><p class="sub">' +
      (d.shadow ? ic('learn') + ' You’re shadowing your manager: every build on <b>' + esc(team.name) + '</b> shows here' + (d.shadow === 'write' ? ', and you can reassign them' : '') + '. Your own builds work as always. ' : '') + (d.role === 'agent' ? 'Start a build when you begin working on a site, pause it when you step away, and complete it when it’s live. Finished builds go into the team’s library.' : d.role === 'manager' ? 'Builds for <b>' + esc(team.name) + '</b>: who’s working on what, the library of finished sites, and how long builds take.' : 'Builds for <b>' + esc(team.name) + '</b>. You can read everything here.') + '</p></div>' +
    '<div class="row">' + (ts.length > 1 ? '<select data-change="wbTeam" aria-label="Team" style="height:40px">' + ts.map((t) => '<option value="' + t.id + '"' + (t.id === team.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '') +
      (d.role === 'agent' ? '<button class="btn primary" data-act="wbNew">' + ic('plus') + ' New build</button>' : '') + '</div></header>' +
    '<nav class="wbtabs" aria-label="Website builds">' + tb('active', (d.role === 'agent' && !d.shadow ? 'My builds' : 'In progress') + ' <span class="muted">' + d.counts.active + '</span>') + tb('done', 'Completed builds <span class="muted">' + d.counts.done + '</span>') +
      (lead ? tb('dash', 'Dashboard') + tb('settings', 'Settings') : sh ? tb('dash', 'Dashboard') : '') + '</nav><div id="wbBody"></div>');
  if (WB.tab === 'active') paintActive(); else if (WB.tab === 'done') paintDone(); else if (WB.tab === 'dash') await paintDash(); else await paintSettings();
  if (WB.tab === 'active' && d.builds.some((b) => b.running)) WB.timer = setInterval(async () => { if (!$('#wbBody') || WB.tab !== 'active') { clearInterval(WB.timer); return; } try { WB.d = await api('GET', base()); paintActive(); } catch {} }, 60e3);
  if (bid) openBuild(+bid);
}
// ---------- in progress ----------
function paintActive() {
  const d = WB.d, agent = d.role === 'agent' && !d.shadow;
  const row = (b) => '<div class="wbrow" data-act="wbOpen" data-id="' + b.id + '" role="button" tabindex="0"><div class="wbmain"><b>' + esc(b.name) + '</b><span class="sub">' + esc(b.type.name) + (agent ? '' : ' · ' + esc(b.agent.name)) + ' · started ' + day(b.createdAt) + (b.reopened ? ' · <span class="tag warn">Reopened</span>' : '') + (b.link ? ' · linked to an earlier build' : '') + '</span></div>' +
    '<div class="wbside"><span class="wbtime" title="Working time so far">' + dur(b.workMs) + '</span>' + clockPill(b) +
    (b.mine ? (b.running ? '<button class="btn sm" data-act="wbClock" data-id="' + b.id + '" data-k="pause">Pause</button>' : '<button class="btn sm primary" data-act="wbClock" data-id="' + b.id + '" data-k="resume">Resume</button>') + '<button class="btn sm" data-act="wbComplete" data-id="' + b.id + '"' + (d.requireZip && !b.files ? ' disabled title="Attach the zip first"' : '') + '>Complete</button>' : '') + '</div></div>';
  const waiting = d.builds.filter((b) => b.needsAgent);
  $('#wbBody').innerHTML = (waiting.length && (isMgrOf() || d.shadow === 'write') ? '<div class="banner warn">' + waiting.length + (waiting.length === 1 ? ' build is' : ' builds are') + ' waiting for an agent: whoever had ' + (waiting.length === 1 ? 'it' : 'them') + ' isn’t on the team any more. Open ' + (waiting.length === 1 ? 'it' : 'one') + ' to reassign it.</div>' : '') +
    '<section class="card">' + (d.builds.length ? d.builds.map(row).join('') : emptyBlock('builds', agent ? 'You’re not working on a build right now. Click <b>New build</b> when you start one.' : 'Nobody is working on a build right now.')) + '</section>';
}
// ---------- the library ----------
function paintDone() {
  const d = WB.d;
  const filters = '<form class="row wbfilters" data-form="wbFilter"><input name="q" type="search" placeholder="Search site, note, agent or type" aria-label="Search completed builds" value="' + esc(WB.q) + '" style="flex:1 1 220px">' +
    '<select name="type" data-change="wbFilter" aria-label="Type"><option value="">All types</option>' + d.types.map((t) => '<option value="' + t.id + '"' + (String(t.id) === WB.type ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' +
    '<select name="agent" data-change="wbFilter" aria-label="Agent"><option value="">Everyone</option>' + d.doneBy.map((a) => '<option value="' + a.id + '"' + (String(a.id) === WB.agent ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') + '</select>' +
    '<select name="month" data-change="wbFilter" aria-label="Month"><option value="">Any month</option>' + d.months.map((m) => '<option value="' + m + '"' + (m === WB.month ? ' selected' : '') + '>' + monthName(m) + '</option>').join('') + '</select><button class="btn">Search</button></form>';
  const row = (b) => '<div class="wbrow" data-act="wbOpen" data-id="' + b.id + '" role="button" tabindex="0">' + (b.snapshot.has ? '<img class="wbthumb" src="' + base() + '/' + b.id + '/snapshot" alt="" loading="lazy">' : '<span class="wbthumb wbnoimg" aria-hidden="true">' + ic('globe') + '</span>') +
    '<div class="wbmain"><b>' + esc(b.name) + '</b><span class="sub">' + esc(b.type.name) + ' · ' + esc(b.completedBy || b.agent.name) + ' · ' + day(b.completedAt) + (b.reopened ? ' · <span class="tag warn">Reopened</span>' : '') + '</span>' + (b.note ? '<span class="sub wbnote">' + esc(b.note) + '</span>' : '') + '</div>' +
    '<div class="wbside"><span class="wbtime" title="Working time">' + dur(b.workMs) + '</span>' + (b.files ? '<span class="muted" title="Files">' + ic('archive') + ' ' + b.files + '</span>' : '') + '</div></div>';
  $('#wbBody').innerHTML = filters + '<section class="card">' + (d.builds.length ? d.builds.map(row).join('') : emptyBlock('builds', WB.q || WB.type || WB.agent || WB.month ? 'No completed builds match.' : 'No completed builds yet. They show up here for the whole team when they’re finished.')) + '</section>' +
    (d.builds.length >= 300 ? '<p class="sub">Showing the newest 300. Search or filter to find older ones.</p>' : '');
}
FORM.wbFilter = (v) => { WB.q = (v.q || '').trim(); window.CD.route(); };
CHANGE.wbFilter = (el) => { WB[el.name] = el.value; window.CD.route(); };
CHANGE.wbTeam = (el) => { location.hash = '#/builds/' + el.value + '/' + WB.tab; };

// ---------- one build ----------
async function openBuild(id) {
  let b; try { b = await api('GET', base() + '/' + id); } catch (e) { toast(e.message); return; }
  WB.open = b; const C = b.can, M = b.role === 'manager';
  const kinds = { start: 'Started', pause: 'Paused', resume: 'Resumed', complete: 'Completed', reassign: 'Reassigned', handoff: 'Handed off' };
  const ev = (e) => '<li class="' + (e.removed ? 'wbgone' : '') + '"><span class="wbwhen">' + at(e.at) + '</span><span><b>' + kinds[e.kind] + '</b>' +
      (e.kind === 'start' && e.by ? ' by ' + esc(e.by) : '') + (e.kind === 'reassign' ? ' from ' + esc(e.from || 'someone') + ' to ' + esc(e.to) + (e.by ? ' by ' + esc(e.by) : '') : '') +
      (e.kind === 'handoff' ? ' from ' + esc(e.from) + ' to ' + esc(e.to) + (e.reason ? ': “' + esc(e.reason) + '”' : '') : '') + (e.reason === 'left' ? ' (they left the team)' : '') + (/^status:/.test(e.reason || '') ? ' (for ' + esc(e.reason.slice(7).toLowerCase()) + ')' : '') + (e.reason === 'status' ? ' (back from a break)' : '') +
      (e.added ? ' <span class="tag warn">Added by ' + esc(e.by || 'the manager') + '</span>' : '') + (e.edited ? ' <span class="tag warn">Moved from ' + tm(e.edited.from) + ' by ' + esc(e.edited.by) + '</span>' : '') + (e.removed ? ' <span class="tag">Undone</span>' : '') + '</span>' +
      (C.timeline ? '<span class="wbevacts">' + (!e.removed ? '<button class="linkbtn" data-act="wbMove" data-ev="' + e.id + '" data-at="' + e.at + '" title="Change this time">Edit</button>' : '') + (e.added || e.edited ? ' <button class="linkbtn" data-act="wbUndo" data-ev="' + e.id + '">' + (e.removed ? 'Put back' : 'Undo') + '</button>' : '') + '</span>' : '') + '</li>';
  const snap = b.status !== 'done' ? '' : '<section class="wbsec"><h3>Picture of the finished site</h3>' +
    (b.snapshot.has ? '<a href="' + base() + '/' + b.id + '/snapshot" target="_blank" rel="noopener"><img class="wbsnap" src="' + base() + '/' + b.id + '/snapshot?v=' + Date.now() + '" alt="The finished site"></a>' + (b.snapshot.kind === 'screenshot' ? '<p class="sub">A screenshot someone uploaded.</p>' : '')
      : b.snapshot.state === 'taking' ? '<p class="sub">Taking the picture… it can take up to a minute. <button class="linkbtn" data-act="wbOpen" data-id="' + b.id + '">Check again</button></p>'
      : b.snapshot.state === 'failed' ? '<p class="sub">The picture didn’t work: ' + esc(b.snapshot.msg) + '</p>' : (C.snapshot ? '<p class="sub">No picture yet.</p>' : '<p class="sub">No picture was taken.</p>')) +
    (C.snapshot ? '<div class="row">' + (b.snapshotsOn ? '<button class="btn sm" data-act="wbSnap">' + (b.snapshot.state === 'failed' ? 'Try again' : 'Take the picture') + '</button>' : '') + '<label class="btn sm">Upload a screenshot<input type="file" accept="image/png,image/jpeg,image/webp" data-change="wbShot" hidden></label></div>' : '') + '</section>';
  const files = '<section class="wbsec"><h3>Files</h3>' + (b.files.length ? '<ul class="wbfiles">' + b.files.map((f) => '<li>' + (f.deleted ? ic('archive') + ' ' + esc(f.name) + ' <span class="muted">(deleted from Files)</span>' : '<a href="' + base() + '/' + b.id + '/files/' + f.id + '">' + ic('archive') + ' ' + esc(f.name) + '</a> <span class="muted">' + Math.max(1, Math.round(f.size / 1024 / 1024)) + ' MB · ' + day(f.at) + (f.by ? ' · ' + esc(f.by) : '') + '</span>') + '</li>').join('') + '</ul>' : '<p class="sub">' + (b.status === 'done' ? 'No files were attached.' : 'Attach the build’s zip (a WordPress export, say). It’s saved in the team’s Files.') + '</p>') +
    (C.attach ? '<label class="btn sm">Attach a file<input type="file" data-change="wbAttach" hidden></label><span class="sub" id="wbUp" style="margin-left:8px">' + (b.status === 'done' ? 'Forgot the zip? Attach it here. The build stays completed.' : '') + '</span>' : (C.work || M) && b.status === 'active' ? '<p class="sub">Attaching needs the team’s Files. ' + (M ? 'Turn it on under Team overview › Actions › Modules.' : 'Ask your manager to turn it on.') + '</p>' : '') + '</section>';
  const hist = b.history.length ? '<section class="wbsec"><h3>This site’s history</h3><ul class="wbhist">' + b.history.map((h) => '<li><button class="linkbtn" data-act="wbOpen" data-id="' + h.id + '">' + esc(h.type) + '</button> · ' + (h.status === 'done' ? 'completed ' + day(h.completedAt) : 'started ' + day(h.createdAt)) + ' · ' + esc(h.agent || '') + (h.reopened ? ' · reopened' : '') + (h.linked ? ' · <b>linked</b>' : '') + '</li>').join('') + '</ul></section>' : '';
  const acts = [];
  if (C.work) acts.push(b.running ? '<button class="btn" data-act="wbClock" data-id="' + b.id + '" data-k="pause">Pause</button>' : '<button class="btn primary" data-act="wbClock" data-id="' + b.id + '" data-k="resume">Resume</button>');
  const stepsLeft = b.steps ? b.steps.filter((s) => !s.done).length : 0;
  if (C.complete) acts.push('<button class="btn primary" data-act="wbComplete" data-id="' + b.id + '"' + (b.requireZip && !b.hasZip ? ' disabled title="Attach the zip first"' : stepsLeft ? ' disabled title="Tick every step of the checklist first"' : '') + '>Complete</button>');
  if (C.handoff) acts.push('<button class="btn" data-act="wbHand">Hand off</button>');
  if (C.reassign) acts.push('<button class="btn" data-act="wbReassign">Reassign</button>');
  if (C.edit) acts.push('<button class="btn" data-act="wbEdit">Edit</button>');
  if (C.reopen) acts.push('<button class="btn" data-act="wbReopen">Reopen</button>');
  if (C.del) acts.push('<button class="btn danger" data-act="wbDelete">Delete</button>');
  const fact = (l, v, sub) => '<div class="wbfact"><span class="l">' + l + '</span><b>' + v + '</b>' + (sub ? '<span class="sub">' + sub + '</span>' : '') + '</div>';
  // a panel down the right side: the header and the buttons stay put, the rest scrolls
  modal('<div class="wbdhead"><div class="wbdtitle"><h2>' + esc(b.name) + '</h2>' + clockPill(b) + '<button class="wbdx" data-act="wbClose" aria-label="Close">' + ic('close') + '</button></div>' +
      '<p class="sub">' + siteLink(b) + ' · ' + esc(b.type.name) + (b.reopened ? ' · <span class="tag warn">Reopened</span>' : '') + '</p></div>' +
    '<div class="wbdbody">' +
      '<div class="wbfacts">' + fact(b.status === 'done' ? 'Completed by' : 'Agent', esc(b.status === 'done' ? b.completedBy || b.agent.name : b.agent.name || '')) +
        fact('Working time', dur(b.workMs), b.perAgent.length > 1 ? b.perAgent.map((p) => esc(p.name.split(' ')[0]) + ' ' + dur(p.ms)).join(' · ') : '') +
        fact(b.status === 'done' ? 'Finished' : 'Started', day(b.status === 'done' ? b.completedAt : b.createdAt)) + '</div>' +
      (b.needsAgent ? '<div class="banner warn">' + esc(b.agent.name || 'The agent') + ' isn’t on the team any more, so the clock stopped. ' + (C.reassign ? 'Reassign it to keep it going.' : '') + '</div>' : '') +
      (b.note ? '<p class="wbnotefull">' + esc(b.note) + '</p>' : '') +
      (b.link ? '<p class="sub" style="font-size:13px">Linked to the earlier <button class="linkbtn" data-act="wbOpen" data-id="' + b.link.id + '">' + esc(b.link.type) + '</button>' + (b.link.completedAt ? ' completed ' + day(b.link.completedAt) : '') + '.</p>' : '') +
      (C.complete && b.requireZip && !b.hasZip ? '<div class="banner info">Attach the build’s zip under Files before you complete it. Your manager asks for one on every build.</div>' : '') +
      stepsHtml(b) + snap + files +
      '<section class="wbsec"><div class="wbsechead"><h3>Timeline</h3>' + (C.timeline ? '<button class="linkbtn" data-act="wbAddPause">' + ic('plus') + ' Add a pause</button>' : '') + '</div><ul class="wbtl">' + b.timeline.map(ev).join('') + '</ul>' +
        '<p class="sub wbfine">Working time leaves out time outside working hours' + (b.role === 'agent' ? '' : ' (set under Settings)') + '. A reassign or hand-off pauses the clock until the new agent resumes it.' + (C.timeline ? ' Your changes are marked and the agent can see them.' : '') + '</p></section>' +
      hist + '</div>' +
    '<div class="wbdfoot">' + acts.join('') + '<button class="btn wbdclose" data-act="wbClose">Close</button></div>');
  $('#modal').classList.add('wbdrawer'); if (document.activeElement && document.activeElement.classList.contains('wbdx')) document.activeElement.blur();   // no focus ring on × when it opens
  const h = '#/builds/' + WB.team + '/' + WB.tab + '/b/' + b.id; if (location.hash !== h) history.replaceState(null, '', h);
}
// starting or resuming a build can change the agent's own status (to Builds): the pill in the sidebar catches up
const stRefresh = () => (window.CDSTATUS && window.CDSTATUS.refresh ? window.CDSTATUS.refresh().catch(() => {}) : null);
const reload = async (keepOpen) => { const id = WB.open && WB.open.id; stRefresh(); await viewBuilds(WB.team, WB.tab); if (keepOpen && id) await openBuild(id); };
ACT.wbOpen = (el) => openBuild(+el.dataset.id);
ACT.wbClose = () => closeModal();
// however the window closes (Close, Escape or a click outside it), the address goes back to the list
document.addEventListener('modalclosed', () => { if (/^#\/builds\/\d+\/\w+\/b\/\d+$/.test(location.hash)) history.replaceState(null, '', '#/builds/' + WB.team + '/' + WB.tab); WB.open = null; });
document.addEventListener('keydown', (e) => { const r = e.target.closest && e.target.closest('.wbrow[data-act]'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openBuild(+r.dataset.id); } });
ACT.wbClock = async (el) => { try { await api('POST', base() + '/' + el.dataset.id + '/' + el.dataset.k); toast(el.dataset.k === 'pause' ? 'Paused. Resume when you’re back on it.' : 'Running again.'); await reload(!!WB.open && !$('#modal').hidden); } catch (e) { toast(e.message); } };
ACT.wbComplete = async (el) => {
  if (!(await ask('Mark this build complete? ' + (WB.d.snapshots ? 'CrewDesk takes a picture of the live site, and ' : '') + 'it goes into the team’s Completed builds library.', 'Complete'))) return;
  try { await api('POST', base() + '/' + el.dataset.id + '/complete'); toast('Completed. It’s in the library now.'); WB.open = { id: +el.dataset.id }; await reload(true); } catch (e) { toast(e.message); }
};
ACT.wbSnap = async () => { try { await api('POST', base() + '/' + WB.open.id + '/snapshot'); toast('Taking the picture…'); await openBuild(WB.open.id); setTimeout(() => { if (WB.open && !$('#modal').hidden) openBuild(WB.open.id); }, 15000); } catch (e) { toast(e.message); } };
const upload = (path, file, onp) => new Promise((ok, no) => {
  const x = new XMLHttpRequest(); x.open('POST', path); x.setRequestHeader('X-Requested-With', 'AbsenceTracker'); x.setRequestHeader('Content-Type', 'application/octet-stream');
  x.upload.onprogress = (e) => { if (e.lengthComputable && onp) onp(Math.round(e.loaded / e.total * 100)); };
  x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} if (x.status === 200) ok(j); else no(new Error(j.error || 'The upload didn’t work.')); };
  x.onerror = () => no(new Error('The upload didn’t finish. Check your connection and try again.')); x.send(file);
});
// a screenshot is saved small, like the rest of CrewDesk's pictures: WebP, at most 1,600 pixels wide (kept as it is if that isn't smaller)
const smallShot = (file) => new Promise((ok) => {
  const fr = new FileReader(); fr.onerror = () => ok(file);
  fr.onload = () => { const img = new Image(); img.onerror = () => ok(file); img.onload = () => {
    const k = Math.min(1, 1600 / img.width), w = Math.round(img.width * k), h = Math.round(img.height * k), c = document.createElement('canvas'); c.width = w; c.height = Math.min(16000, h);
    c.getContext('2d').drawImage(img, 0, 0, w, h); c.toBlob((b) => ok(b && b.type === 'image/webp' && b.size < file.size ? b : file), 'image/webp', 0.82);
  }; img.src = fr.result; };
  fr.readAsDataURL(file);
});
CHANGE.wbShot = async (el) => { const f = el.files[0]; if (!f) return; try { await upload(base() + '/' + WB.open.id + '/screenshot', await smallShot(f)); toast('Screenshot saved.'); await openBuild(WB.open.id); } catch (e) { toast(e.message); } };
CHANGE.wbAttach = async (el) => {
  const f = el.files[0]; if (!f) return; const st = $('#wbUp');
  try { const r = await upload(base() + '/' + WB.open.id + '/files?name=' + encodeURIComponent(f.name), f, (p) => { if (st) st.textContent = 'Uploading… ' + p + '%'; }); toast(r.file.replaced ? 'Saved. The earlier copy is kept as a version in Files.' : r.file.same ? 'That file is already here.' : 'Attached, and saved in the team’s Files.'); await openBuild(WB.open.id); }
  catch (e) { if (st) st.textContent = ''; toast(e.message); }
};
// someone else takes over
const agentOpts = (list, none) => '<option value="">' + none + '</option>' + list.map((a) => '<option value="' + a.id + '">' + esc(a.name) + '</option>').join('');
ACT.wbHand = () => {
  const b = WB.open; if (!b.agents.length) { toast('There’s nobody else on the team to hand it to.'); return; }
  modal('<h2>Hand off this build</h2><p class="sub">For when your manager isn’t around. It moves straight away; ' + esc(b.name) + ' leaves your list, and your manager sees it.</p><form data-form="wbHand"><label class="f">Hand it to<select name="toId" required>' + agentOpts(b.agents, 'Choose a teammate…') + '</select></label>' +
    '<label class="f">Completed work<textarea name="completed" maxlength="70"></textarea></label><label class="f">Remaining work<textarea name="remaining" maxlength="70" required></textarea></label><label class="f">Blockers<textarea name="blockers" maxlength="70"></textarea></label><label class="f">Why<input name="reason" required maxlength="35" placeholder="Out sick tomorrow"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="wbBack">Cancel</button><button class="btn primary" type="submit">Hand off</button></div></form>');
};
FORM.wbHand = async (v) => { const r = await api('POST', base() + '/' + WB.open.id + '/handoff', { toId: +v.toId, reason: ['Completed: ' + (v.completed || 'Not specified'), 'Remaining: ' + v.remaining, 'Blockers: ' + (v.blockers || 'None'), 'Reason: ' + v.reason].join('\n') }); closeModal(); WB.open = null; toast('Handed to ' + r.to + '.'); await reload(); };
ACT.wbReassign = () => {
  const b = WB.open; if (!b.agents.length) { toast('There’s nobody else on the team to give it to.'); return; }
  modal('<h2>Reassign this build</h2><p class="sub">' + esc(b.name) + ' moves to another agent. ' + esc(b.agent.name || 'The current agent') + ' won’t see it any more. Their time so far stays theirs.</p><form data-form="wbReassign"><label class="f">Give it to<select name="toId" required>' + agentOpts(b.agents, 'Choose an agent…') + '</select></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="wbBack">Cancel</button><button class="btn primary" type="submit">Reassign</button></div></form>');
};
FORM.wbReassign = async (v) => { const r = await api('POST', base() + '/' + WB.open.id + '/reassign', { toId: +v.toId }); toast('Reassigned to ' + r.to + '.'); await reload(true); };
ACT.wbBack = () => openBuild(WB.open.id);
ACT.wbReopen = () => {
  const b = WB.open, M = b.role === 'manager';
  modal('<h2>Reopen this build</h2><p class="sub">Starts a new build for ' + esc(b.name) + ', linked to this one. This one stays complete, with its time and picture.</p><form data-form="wbReopen">' +
    (M ? '<label class="f">Who works on it<select name="agentId" required>' + agentOpts(WB.d.agents, 'Choose an agent…') + '</select></label>' : '') + '<label class="f">What needs doing<textarea name="note" rows="3" maxlength="2000"></textarea></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="wbBack">Cancel</button><button class="btn primary" type="submit">Reopen</button></div></form>');
};
FORM.wbReopen = async (v) => { const r = await api('POST', base() + '/' + WB.open.id + '/reopen', { agentId: v.agentId ? +v.agentId : undefined, note: v.note }); toast('Reopened. The clock is running.'); WB.open = { id: r.id }; WB.tab = 'active'; location.hash = '#/builds/' + WB.team + '/active/b/' + r.id; };
ACT.wbDelete = async () => {
  if (!(await ask('Delete this build of ' + WB.open.name + '? Its timeline goes. Its files stay in the team’s Files.', 'Delete build', true))) return;
  await api('DELETE', base() + '/' + WB.open.id); closeModal(); WB.open = null; toast('Build deleted.'); await reload();
};
// new and edit: site link, type and note (no title)
const typeOpts = (cur) => WB.d.types.filter((t) => !t.retired || t.id === cur).map((t) => '<option value="' + t.id + '"' + (t.id === cur ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('');
function buildForm(form, b) {
  return '<form class="wbform" data-form="' + form + '"><label class="f">Site link<input name="site" id="wbSite" required maxlength="500" placeholder="https://example.com" value="' + esc(b ? b.site : '') + '" autocomplete="off"></label><div id="wbMatch"></div>' +
    '<label class="f">Type of build<select name="typeId" required><option value="">Choose…</option>' + typeOpts(b ? b.type.id : null) + '</select></label>' +
    '<label class="f">Note<textarea name="note" rows="3" maxlength="2000" placeholder="Anything the team should know">' + esc(b ? b.note : '') + '</textarea></label><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="' + (b ? 'wbBack' : 'closeModal') + '">Cancel</button><button class="btn primary" type="submit">' + (b ? 'Save' : 'Start the build') + '</button></div></form>';
}
// while the link is typed: the site's earlier builds, the newest one picked to link to
function watchSite(cur) {
  const box = $('#wbMatch'), inp = $('#wbSite'); let tmo, last = '';
  const look = async () => {
    const v = inp.value.trim(); if (v === last) return; last = v; if (v.length < 4) { box.innerHTML = ''; return; }
    const r = await api('GET', base() + '/match?site=' + encodeURIComponent(v)).catch(() => ({ earlier: [] }));
    const list = r.earlier.filter((x) => !cur || x.id !== cur.id); if (!list.length) { box.innerHTML = ''; return; }
    const sel = cur ? (cur.link ? cur.link.id : '') : list[0].id;
    box.innerHTML = '<div class="wbmatch"><b>' + esc(r.name) + ' has ' + list.length + ' earlier build' + (list.length === 1 ? '' : 's') + '.</b> Link this one to:' + list.map((x) => '<label><input type="radio" name="linkId" value="' + x.id + '"' + (x.id === sel ? ' checked' : '') + '> ' + esc(x.type) + ', completed ' + day(x.completedAt) + ' by ' + esc(x.by || '') + (x.reopened ? ' (reopened)' : '') + '</label>').join('') +
      '<label><input type="radio" name="linkId" value=""' + (sel === '' ? ' checked' : '') + '> Don’t link it</label></div>';
  };
  inp.addEventListener('input', () => { clearTimeout(tmo); tmo = setTimeout(look, 350); }); look();
}
ACT.wbNew = () => { modal('<h2>New build</h2><p class="sub">The clock starts when you save. Pause it whenever you step away.</p>' + buildForm('wbNew')); watchSite(null); };
FORM.wbNew = async (v) => { const r = await api('POST', base(), { site: v.site, typeId: +v.typeId, note: v.note, linkId: v.linkId ? +v.linkId : null }); toast('Started. The clock is running.'); stRefresh(); WB.open = { id: r.id }; WB.tab = 'active'; location.hash = '#/builds/' + WB.team + '/active/b/' + r.id; };
ACT.wbEdit = () => { const b = WB.open; modal('<h2>Edit build</h2>' + buildForm('wbEdit', b)); watchSite(b); };
FORM.wbEdit = async (v) => { await api('PATCH', base() + '/' + WB.open.id, { site: v.site, typeId: +v.typeId, note: v.note, linkId: v.linkId !== undefined ? (v.linkId ? +v.linkId : null) : undefined }); toast('Saved.'); await reload(true); };
// the manager fixes the timeline
ACT.wbMove = (el) => modal('<h2>Change the time</h2><p class="sub">The original time is kept, so you can undo this. The agent sees that it was changed.</p><form data-form="wbMove"><input type="hidden" name="ev" value="' + el.dataset.ev + '"><label class="f">New time<input type="datetime-local" name="at" required value="' + toLocalInput(+el.dataset.at) + '"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="wbBack">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
FORM.wbMove = async (v) => { await api('PATCH', base() + '/' + WB.open.id + '/timeline/' + v.ev, { at: fromLocalInput(v.at) }); toast('Time changed.'); await openBuild(WB.open.id); };
ACT.wbUndo = async (el) => { try { await api('POST', base() + '/' + WB.open.id + '/timeline/' + el.dataset.ev + '/undo'); await openBuild(WB.open.id); } catch (e) { toast(e.message); } };
ACT.wbAddPause = () => modal('<h2>Add a pause</h2><p class="sub">For when ' + esc(WB.open.agent.name || 'the agent') + ' forgot to pause. Leave Resumed empty if they didn’t start again.</p><form data-form="wbAddPause"><label class="f">Paused at<input type="datetime-local" name="pauseAt" required></label><label class="f">Resumed at<input type="datetime-local" name="resumeAt"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="wbBack">Cancel</button><button class="btn primary" type="submit">Add pause</button></div></form>');
FORM.wbAddPause = async (v) => { await api('POST', base() + '/' + WB.open.id + '/timeline', { pauseAt: fromLocalInput(v.pauseAt), resumeAt: v.resumeAt ? fromLocalInput(v.resumeAt) : null }); toast('Pause added.'); await openBuild(WB.open.id); };

// ---------- the dashboard ----------
async function paintDash() {
  const D = WB.dash = await api('GET', base() + '/dashboard?range=' + WB.range), T = D.team;
  const RANGE = { month: 'This month', quarter: 'The last 3 months', year: 'This year', all: 'All time' };
  const stat = (l, v, s) => '<div class="stat"><span class="l">' + l + '</span><span class="v">' + v + '</span>' + (s ? '<span class="s">' + s + '</span>' : '') + '</div>';
  $('#wbBody').innerHTML = '<div class="wbkpis">' + stat('Completed today', T.today) + stat('This week', T.week) + stat('This month', T.month) + stat('Average time', T.count ? dur(T.avgMs) : '–', RANGE[D.range].toLowerCase()) + stat('Typical time', T.count ? dur(T.medianMs) : '–', 'the median') + '</div>' +
    '<section class="card"><div class="cardhead"><h2>Working on now</h2><span class="muted" style="font-size:12px">' + D.now.length + '</span></div>' + (D.now.length ? '<div class="scroll"><table><thead><tr><th>Site</th><th>Type</th><th>Agent</th><th>Started</th><th class="num">So far</th><th></th></tr></thead><tbody>' +
      D.now.map((b) => '<tr class="wbtr" data-act="wbOpen" data-id="' + b.id + '"><td><b>' + esc(b.name) + '</b></td><td>' + esc(b.type.name) + '</td><td>' + esc(b.agent.name || '') + '</td><td class="nowrap">' + day(b.createdAt) + '</td><td class="num">' + dur(b.workMs) + '</td><td>' + clockPill(b) + '</td></tr>').join('') + '</tbody></table></div>' : emptyBlock('builds', 'Nobody is working on a build right now.')) + '</section>' +
    '<section class="card"><div class="cardhead"><h2>By agent</h2><select data-change="wbRange" aria-label="Time period" style="height:34px">' + Object.entries(RANGE).map(([k, l]) => '<option value="' + k + '"' + (k === D.range ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></div>' +
      (D.agents.length ? '<div class="scroll"><table><thead><tr><th>Agent</th><th class="num">Today</th><th class="num">This week</th><th class="num">This month</th>' + (D.range === 'month' ? '' : '<th class="num">' + RANGE[D.range] + '</th>') + '<th class="num">Average</th><th class="num">Typical</th><th class="num" title="Their completed builds that were reopened">Reopened</th></tr></thead><tbody>' +
        D.agents.map((a) => '<tr><td>' + esc(a.name) + (a.onTeam ? '' : ' <span class="muted">(left the team)</span>') + (a.working ? ' <span class="muted">· working on ' + a.working + '</span>' : '') + '</td><td class="num">' + a.today + '</td><td class="num">' + a.week + '</td><td class="num">' + a.month + '</td>' + (D.range === 'month' ? '' : '<td class="num">' + a.inRange + '</td>') + '<td class="num">' + (a.inRange ? dur(a.avgMs) : '–') + '</td><td class="num">' + (a.inRange ? dur(a.medianMs) : '–') + '</td><td class="num">' + a.reopens + '</td></tr>').join('') +
        '<tr class="wbtot"><td><b>Team</b></td><td class="num">' + T.today + '</td><td class="num">' + T.week + '</td><td class="num">' + T.month + '</td>' + (D.range === 'month' ? '' : '<td class="num">' + T.count + '</td>') + '<td class="num">' + (T.count ? dur(T.avgMs) : '–') + '</td><td class="num">' + (T.count ? dur(T.medianMs) : '–') + '</td><td class="num">' + T.reopens + '</td></tr></tbody></table></div>' : '<p class="empty">No agents on the team yet.</p>') + '</section>' +
    '<section class="card"><div class="cardhead"><h2>By type</h2><span class="muted" style="font-size:12px">' + RANGE[D.range] + '</span></div>' + (D.byType.length ? '<div class="scroll"><table><thead><tr><th>Type</th><th class="num">Completed</th><th class="num">Average</th><th class="num">Typical</th><th>By agent</th></tr></thead><tbody>' +
      D.byType.map((t) => '<tr><td>' + esc(t.name) + '</td><td class="num">' + t.count + '</td><td class="num">' + dur(t.avgMs) + '</td><td class="num">' + dur(t.medianMs) + '</td><td class="sub" style="font-size:13px">' + t.agents.map((a) => esc(a.name.split(' ')[0]) + ': ' + a.count + ', avg ' + dur(a.avgMs)).join(' · ') + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="empty">No builds completed in this period.</p>') + '</section>' +
    '<section class="card"><div class="cardhead"><h2>Reassigns, hand-offs and reopens</h2><span class="muted" style="font-size:12px">Last 14 days</span></div>' + (D.moves.length || D.reopens.length ? '<ul class="wbmoves">' +
      D.moves.map((m) => '<li><span class="wbwhen">' + at(m.at) + '</span><span><button class="linkbtn" data-act="wbOpen" data-id="' + m.id + '">' + esc(m.name) + '</button> ' + (m.kind === 'handoff' ? 'handed from ' + esc(m.from) + ' to ' + esc(m.to) + (m.reason ? ': “' + esc(m.reason) + '”' : '') : 'reassigned from ' + esc(m.from || 'someone') + ' to ' + esc(m.to) + ' by ' + esc(m.by)) + '</span></li>').join('') +
      D.reopens.map((r) => '<li><span class="wbwhen">' + at(r.at) + '</span><span><button class="linkbtn" data-act="wbOpen" data-id="' + r.id + '">' + esc(r.name) + '</button> reopened for ' + esc(r.agent || '') + '</span></li>').join('') + '</ul>' : '<p class="empty">None lately.</p>') + '</section>';
}
CHANGE.wbRange = (el) => { WB.range = el.value; paintDash(); };

// a build's checklist (when the manager turned checklists on and its type has steps)
function stepsHtml(b) {
  if (!b.steps) return '';
  const n = b.steps.filter((s) => s.done).length;
  return '<section class="wbsec"><div class="wbsechead"><h3>Checklist</h3><span class="muted">' + n + ' of ' + b.steps.length + ' done</span></div><div class="dchk">' + b.steps.map((s, i) => '<label class="dchkrow' + (s.done ? ' done' : '') + '"><input type="checkbox" data-change="wbStep" data-i="' + i + '"' + (s.done ? ' checked' : '') + (b.canTick ? '' : ' disabled') + '><span><i class="onbt">' + esc(s.t) + '</i>' +
    (s.done && s.by ? '<small class="muted">' + esc(s.by) + (s.at ? ' · ' + day(s.at) : '') + '</small>' : '') + '</span></label>').join('') + '</div>' + (n < b.steps.length && b.canTick && b.status === 'active' ? '<p class="sub wbfine">Complete waits until every step is ticked.</p>' : '') + '</section>';
}
CHANGE.wbStep = async (el) => {
  const b = WB.open; if (!b) return;
  try { await api('POST', base() + '/' + b.id + '/steps/' + el.dataset.i, { done: el.checked }); } catch (e) { el.checked = !el.checked; return toast(e.message); }
  await openBuild(b.id);
};
// ---------- settings: build types and working hours ----------
async function paintSettings() {
  const st = WB.st = await api('GET', base() + '/settings'), E = st.canEdit;
  const types = st.types.map((t, i) => '<div class="wbtype' + (t.retired ? ' retired' : '') + '"><input value="' + esc(t.name) + '" maxlength="60" aria-label="Type name" data-tid="' + t.id + '"' + (E ? '' : ' disabled') + '>' +
    '<span class="muted wbused">' + t.used + ' build' + (t.used === 1 ? '' : 's') + (t.retired ? ' · not offered' : '') + '</span>' +
    (E && st.checklists ? '<button class="btn sm" data-act="wbSteps" data-tid="' + t.id + '">' + ic('checkc') + ' Steps' + (t.steps.length ? ' (' + t.steps.length + ')' : '') + '</button>' : !E && st.checklists && t.steps.length ? '<span class="muted">' + t.steps.length + ' steps</span>' : '') +
    (E ? '<button class="btn sm" data-act="wbTypeSave" data-tid="' + t.id + '">Rename</button><button class="btn sm" data-act="wbTypeMove" data-i="' + i + '" data-d="-1"' + (i ? '' : ' disabled') + ' aria-label="Move up">↑</button><button class="btn sm" data-act="wbTypeMove" data-i="' + i + '" data-d="1"' + (i < st.types.length - 1 ? '' : ' disabled') + ' aria-label="Move down">↓</button>' +
      '<button class="btn sm" data-act="wbTypeRetire" data-tid="' + t.id + '" data-r="' + (t.retired ? 0 : 1) + '">' + (t.retired ? 'Offer again' : 'Stop offering') + '</button>' : '') + '</div>').join('');
  const grid = (days, key, dis) => '<div class="wbhours" data-key="' + key + '">' + [1, 2, 3, 4, 5, 6, 0].map((i) => { const w = days[i]; return '<label class="wbday"><input type="checkbox" data-day="' + i + '"' + (w ? ' checked' : '') + (dis ? ' disabled' : '') + '> ' + WD[i] + '</label><input type="time" data-from="' + i + '" value="' + hm(w ? w[0] : 480) + '"' + (dis ? ' disabled' : '') + ' aria-label="' + WD[i] + ' start"><span class="muted">to</span><input type="time" data-to="' + i + '" value="' + hm(w ? w[1] : 1020) + '"' + (dis ? ' disabled' : '') + ' aria-label="' + WD[i] + ' end">'; }).join('') + '</div>';
  $('#wbBody').innerHTML = '<section class="card pad"><h2>Completing a build</h2><label class="wbopt"><input type="checkbox" data-change="wbReqZip"' + (st.requireZip ? ' checked' : '') + (E && (st.filesOn || st.requireZip) ? '' : ' disabled') + '><span><b>A zip has to be attached before a build can be completed</b><br><span class="sub" style="font-size:13px">' + (st.filesOn ? 'Agents see Complete greyed out until the build has a file attached.' : 'Needs the team’s Files turned on (Team overview › Actions › Modules).') + '</span></span></label>' +
      '<label class="wbopt"><input type="checkbox" data-change="wbChecklists"' + (st.checklists ? ' checked' : '') + (E ? '' : ' disabled') + '><span><b>A checklist for each build type</b><br><span class="sub" style="font-size:13px">Give each type its steps (under Build types, below). The agent ticks them off on the build, and Complete waits until every step is ticked.</span></span></label></section>' +
    '<section class="card pad"><h2>Build types</h2><p class="sub" style="font-size:13px;margin:4px 0 12px">What agents choose from when they start a build. A type you stop offering stays on the builds that have it, and in the filters.</p><div class="wbtypes">' + types + '</div>' +
      (E ? '<form class="row" data-form="wbTypeAdd" style="margin-top:12px"><input name="name" placeholder="New type" maxlength="60" required style="flex:1 1 200px"><button class="btn primary">Add type</button></form>' : '') + '</section>' +
    '<section class="card pad"><h2>Working hours</h2><p class="sub" style="font-size:13px;margin:4px 0 12px">Build time only counts during these hours, so nights and weekends don’t add up while a build sits unpaused. Changes count from today on; earlier days keep the hours they had.</p>' +
      '<h3 class="wbh3">The team</h3>' + grid(st.hours, '0', !E) + (E ? '<button class="btn primary" data-act="wbHoursSave" data-key="0" style="margin-top:12px">Save team hours</button>' : '') +
      (st.agents.length ? '<h3 class="wbh3" style="margin-top:20px">Agents on another shift</h3>' + st.agents.map((a) => '<div class="wbagent"><div class="between" style="align-items:center"><b>' + esc(a.name) + '</b>' +
        (E ? '<select data-change="wbOwnHours" data-uid="' + a.id + '" style="height:34px"><option value="team"' + (a.hours ? '' : ' selected') + '>Team hours</option><option value="own"' + (a.hours ? ' selected' : '') + '>Their own hours</option></select>' : '<span class="muted">' + (a.hours ? 'Their own hours' : 'Team hours') + '</span>') + '</div>' +
        (a.hours ? grid(a.hours, String(a.id), !E) + (E ? '<button class="btn sm primary" data-act="wbHoursSave" data-key="' + a.id + '" style="margin-top:8px">Save ' + esc(a.name.split(' ')[0]) + '’s hours</button>' : '') : '') + '</div>').join('') : '') + '</section>' +
    '<section class="card pad"><h2>Files</h2><p class="sub" style="font-size:13px;margin-top:4px">' + (st.filesOn ? 'On. Zips attached to builds are saved in the team’s Files under <b>Website builds</b>, one folder per site. That folder starts as managers only; agents download zips from the build, and everyone on the team can once it’s complete.' : 'The team’s Files is off, so builds can’t have zips attached. ' + (E ? 'Turn it on under <b>Team overview › Actions › Modules</b>.' : '')) + '</p></section>';
}
const readGrid = (key) => { const g = document.querySelector('.wbhours[data-key="' + key + '"]'), m = (v) => { const [h, mm] = v.split(':').map(Number); return h * 60 + mm; };
  return [0, 1, 2, 3, 4, 5, 6].map((i) => g.querySelector('[data-day="' + i + '"]').checked ? [m(g.querySelector('[data-from="' + i + '"]').value || '08:00'), m(g.querySelector('[data-to="' + i + '"]').value || '17:00')] : null); };
CHANGE.wbChecklists = async (el) => { try { await api('PUT', base() + '/options', { checklists: el.checked }); toast(el.checked ? 'Checklists are on. Add steps to each build type.' : 'Checklists are off. Builds complete without them.'); await paintSettings(); } catch (e) { el.checked = !el.checked; toast(e.message); } };
ACT.wbSteps = (el) => {
  const t = WB.st.types.find((x) => x.id === +el.dataset.tid); if (!t) return;
  modal('<h2>Steps for ' + esc(t.name) + '</h2><p class="sub">One step per line, in order. A build keeps the ticks of steps whose wording you keep.</p><form data-form="wbStepsSave" data-tid="' + t.id + '" class="cdform"><textarea name="steps" class="ta" rows="10" placeholder="Check the contact form\nTest on a phone\nSend the client the link">' + esc(t.steps.join('\n')) + '</textarea><div class="err"></div><div class="row end"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save steps</button></div></form>');
};
FORM.wbStepsSave = async (d, f) => { await api('PATCH', base() + '/types/' + f.dataset.tid, { steps: String(d.steps || '').split('\n') }); closeModal(); toast('Steps saved.'); await paintSettings(); };
CHANGE.wbReqZip = async (el) => { try { await api('PUT', base() + '/options', { requireZip: el.checked }); toast(el.checked ? 'A zip is now needed to complete a build.' : 'Builds can be completed without a zip.'); } catch (e) { el.checked = !el.checked; toast(e.message); } };
ACT.wbHoursSave = async (el) => { try { await api('PUT', base() + '/hours', { userId: +el.dataset.key, days: readGrid(el.dataset.key) }); toast('Working hours saved. They count from today.'); } catch (e) { toast(e.message); } };
CHANGE.wbOwnHours = async (el) => { try { await api('PUT', base() + '/hours', { userId: +el.dataset.uid, days: el.value === 'own' ? WB.st.hours : null }); await paintSettings(); toast(el.value === 'own' ? 'Set their hours below.' : 'They use the team’s hours now.'); } catch (e) { toast(e.message); } };
FORM.wbTypeAdd = async (v, f) => { await api('POST', base() + '/types', { name: v.name }); f.reset(); await paintSettings(); toast('Type added.'); };
ACT.wbTypeSave = async (el) => { try { await api('PATCH', base() + '/types/' + el.dataset.tid, { name: document.querySelector('.wbtypes input[data-tid="' + el.dataset.tid + '"]').value }); await paintSettings(); toast('Renamed.'); } catch (e) { toast(e.message); } };
ACT.wbTypeRetire = async (el) => { try { await api('PATCH', base() + '/types/' + el.dataset.tid, { retired: el.dataset.r === '1' }); await paintSettings(); } catch (e) { toast(e.message); } };
ACT.wbTypeMove = async (el) => { const ids = WB.st.types.map((t) => t.id), i = +el.dataset.i, j = i + +el.dataset.d; [ids[i], ids[j]] = [ids[j], ids[i]]; await api('PUT', base() + '/types/order', { ids }); await paintSettings(); };

// ---------- Home: builds handed to you, builds waiting for an agent ----------
async function homeRows() {
  if (!(S.nav.builds || []).length) return [];
  const r = await api('GET', '/api/builds/notices').catch(() => null); if (!r) return [];
  return r.handed.map((h) => ({ icon: 'builds', text: '<b>' + esc(h.kind === 'handoff' ? h.from : h.by) + '</b> ' + (h.kind === 'handoff' ? 'handed you a build' : 'gave you a build') + ': <b>' + esc(h.name) + '</b>' + (h.reason ? ' (“' + esc(h.reason) + '”)' : ''), acts: '<a class="btn sm" href="#/builds/' + h.team + '/active/b/' + h.build + '" data-act="wbSeen" data-ev="' + h.id + '">Open</a>' }))
    .concat(r.waiting.map((w) => ({ icon: 'builds', text: '<b>' + w.count + ' website build' + (w.count === 1 ? '' : 's') + '</b> on ' + esc(w.name) + ' need' + (w.count === 1 ? 's' : '') + ' an agent', acts: '<a class="btn sm" href="#/builds/' + w.team + '/active">Reassign</a>' })));
}
ACT.wbSeen = (el) => { api('POST', '/api/builds/notices/seen', { ids: [+el.dataset.ev] }).catch(() => {}); location.hash = el.getAttribute('href'); };
window.CDBUILDS = { viewBuilds, homeRows };
})();
