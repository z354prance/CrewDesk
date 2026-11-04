'use strict';
// Crewdesk Files (a module): Personal (My files), Team and Department levels under one page, with a switch at the top.
// The server (server/files.js) decides who can see and change what; this page only shows what it's given.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, route, shell, ask, S, loadNav, when, helpLink } = window.CD;
const FL = { lv: null, sp: null, folder: null, d: null, q: '', bin: false, queue: [], busy: false };
const GB = 1024 ** 3, MB = 1024 ** 2;
const size = (n) => (n >= GB ? (n / GB).toFixed(n >= 10 * GB ? 0 : 1) + ' GB' : n >= MB ? (n / MB).toFixed(n >= 100 * MB ? 0 : 1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' bytes');
const ICON = (it) => it.kind === 'folder' ? '📁' : /^image\//.test(it.mime) ? '🖼️' : it.mime === 'application/pdf' ? '📕' : /^video\//.test(it.mime) ? '🎬' : /^audio\//.test(it.mime) ? '🎵' : /\.zip$/i.test(it.name) ? '🗜️' : /\.(xlsx?|csv|ods)$/i.test(it.name) ? '📊' : /\.(docx?|odt|rtf)$/i.test(it.name) ? '📝' : /\.(pptx?|odp|key)$/i.test(it.name) ? '📽️' : '📄';
const hashFor = (sp, folder, bin) => '#/files/' + sp + (bin ? '/bin' : folder ? '/f/' + folder : '');

// the levels this person has: My files, their teams' files, their departments' files
const allSpaces = () => { const L = FL.lv || {}; return [].concat(L.me && L.me.id ? [L.me] : [], L.teams || [], (L.depts || []).filter((d) => d.id)); };
async function viewFiles(sp, folder, bin) {
  FL.lv = await api('GET', '/api/files');
  if (!FL.lv.on) return shell('files', '<h1>Files</h1><div class="card pad"><p class="sub">An admin has turned Files off for now.</p></div>');
  const spaces = allSpaces();
  if (!sp) {   // land on the team's files when there are some, then the department's, then My files
    const first = (FL.lv.teams[0] || (FL.lv.depts || []).find((d) => d.id) || (FL.lv.me && FL.lv.me.id ? FL.lv.me : null));
    if (first) { location.replace(hashFor(first.id)); return; }
    if (FL.lv.shared) { location.replace('#/files/shared'); return; }
    return paintOff();
  }
  if (sp === 'shared') return viewShared();
  if (!spaces.some((s) => s.id === +sp) && !folder) { location.replace('#/files'); return; }
  if (FL.sp !== +sp) FL.q = '';
  if (!FL.busy) FL.queue = FL.queue.filter((j) => j.state === 'error' && j.sp === +sp && j.folder === (folder ? +folder : null));   // finished uploads don't follow you around
  Object.assign(FL, { sp: +sp, folder: folder ? +folder : null, bin: !!bin });
  FL.d = bin ? await api('GET', '/api/files/space/' + sp + '/bin') : await api('GET', '/api/files/space/' + sp + (FL.folder ? '?folder=' + FL.folder : '') + (FL.q ? (FL.folder ? '&' : '?') + 'q=' + encodeURIComponent(FL.q) : ''));
  paint();
}
// nothing to show yet: say how each level gets turned on
function paintOff() {
  const L = FL.lv, dOff = (L.depts || []).filter((d) => !d.id && d.canToggle);
  shell('files', '<header><h1>Files' + helpLink('files') + '</h1><p class="sub">Folders and files at three levels: your own, your team’s and your department’s.</p></header>' +
    '<div class="card pad flintro">' + (L.me ? '<div><b>My files</b><p class="sub">Private to you, ' + size(L.me.quota) + '. Turn it on here or under Account.</p><button class="btn primary" data-act="flMyOn">Turn on My files</button></div>' : '') +
      '<div><b>Team files</b><p class="sub">' + (S.me.role === 'manager' || S.me.role === 'director' ? 'Turn on the Files module for your team under <a href="#/modules">Modules › Choose modules</a>.' : 'Your manager turns these on for your team.') + '</p></div>' +
      dOff.map((d) => '<div><b>' + esc(d.name) + ' department files</b><p class="sub">Shared with every team in your department. You run them.</p><button class="btn" data-act="flDeptOn" data-id="' + d.department + '">Turn on department files</button></div>').join('') + '</div>');
}
ACT.flMyOn = async () => { FL.lv = await api('POST', '/api/files/me/enable', { on: true }); await loadNav(); toast('My files is on.'); location.hash = hashFor(FL.lv.me.id); };
ACT.flDeptOn = async (el) => { FL.lv = await api('POST', '/api/files/departments/' + el.dataset.id + '/enable', { on: true }); await loadNav(); const d = FL.lv.depts.find((x) => x.department === +el.dataset.id); toast('Department files are on.'); location.hash = hashFor(d.id); };

function meter(s) {
  const pct = s.quota ? Math.min(100, (s.used / s.quota) * 100) : 0, cls = pct >= 95 ? 'red' : pct >= 80 ? 'amber' : '';
  return '<div class="flmeter ' + cls + '"><div class="flbar"><i style="width:' + pct.toFixed(1) + '%"></i></div><div class="flmeta"><b>' + size(s.used) + ' used of ' + size(s.quota) + '</b> · ' + size(Math.max(0, s.quota - s.used)) + ' left' +
    '<span class="sub"> Counts everything, including the recycle bin' + (s.bin ? ' (' + size(s.bin) + ')' : '') + ' and old versions.</span>' +
    (pct >= 80 && s.can.bin ? ' <button class="linkbtn" data-act="flFree">Free up space</button>' : '') + '</div></div>';
}
function levelSwitch(s) {
  const L = FL.lv, me = L.me && L.me.id ? L.me : null, team = L.teams || [], dep = (L.depts || []).filter((d) => d.id);
  const cur = s.kind, tab = (k, label, to) => (to ? '<a role="tab" href="' + hashFor(to.id) + '" class="' + (cur === k ? 'on' : '') + '" aria-selected="' + (cur === k) + '">' + label + '</a>' : '');
  const pick = (list) => (list.length > 1 && list.some((x) => x.id === s.id) ? '<select data-change="flSpace" aria-label="Which one" style="height:36px">' + list.map((x) => '<option value="' + x.id + '"' + (x.id === s.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>' : '');
  const n = [me, team[0], dep[0], L.shared ? 1 : 0].filter(Boolean).length;
  const sh = L.shared ? '<a role="tab" href="#/files/shared" class="' + (cur === 'shared' ? 'on' : '') + '" aria-selected="' + (cur === 'shared') + '">Shared with me</a>' : '';
  return '<div class="row" style="align-items:center;gap:10px;flex-wrap:wrap">' + (n > 1 ? '<div class="lvlswitch" role="tablist" aria-label="Level">' + tab('user', 'Personal', me) + tab('team', 'Team', team.find((x) => x.id === s.id) || team[0]) + tab('dept', 'Department', dep.find((x) => x.id === s.id) || dep[0]) + sh + '</div>' : '') +
    pick(s.kind === 'team' ? team : s.kind === 'dept' ? dep : []) + '</div>';
}
CHANGE.flSpace = (el) => { location.hash = hashFor(el.value); };
function paint() {
  const d = FL.d, s = FL.bin ? allSpaces().find((x) => x.id === FL.sp) : d.space;
  const title = s.kind === 'shared' ? esc(s.name) : s.kind === 'user' ? 'My files' : s.kind === 'team' ? esc(s.name) + ' files' : esc(s.name) + ' department files';
  const who = s.kind === 'shared' ? (d.shared.can === 'edit' ? 'Shared with you. You can add and change things here.' : 'Shared with you to look at.') : s.kind === 'user' ? 'Only you, and anyone you share something with, can see these.' : s.kind === 'team' ? (s.role === 'member' ? 'Everyone on the team can see these and add files. You can change what you upload.' : s.role === 'manage' ? 'Everyone on the team can see these and add files.' : 'You can read these.') : (s.role === 'manage' ? 'Every team in the department can read these. You add and change them.' : 'Your director keeps these for the department.');
  const head = '<header class="between"><div><h1>' + title + helpLink('files') + '</h1><p class="sub">' + who + '</p></div>' + levelSwitch(s) + '</header>' + (s.kind === 'shared' ? '' : meter(FL.bin ? { ...s, used: d.used, bin: d.bin } : s));
  if (FL.bin) return paintBin(head, s);
  const can = d.can, crumbs = !d.crumbs.length ? '' : '<nav class="flcrumbs" aria-label="Folders">' + (s.kind === 'shared' ? '<a href="#/files/shared">Shared with me</a>' : '<a href="' + hashFor(s.id) + '">' + title + '</a>') + d.crumbs.map((c) => ' <span>›</span> <a href="' + hashFor(s.id, c.id) + '">' + esc(c.name) + '</a>').join('') + '</nav>';
  const row = (it) => '<tr data-id="' + it.id + '"><td class="flname"><span class="flico">' + ICON(it) + '</span>' +
      (it.kind === 'folder' ? '<a href="' + hashFor(s.id, it.id) + '">' + esc(it.name) + '</a>' : '<a href="/api/files/node/' + it.id + '/download' + (it.inline ? '?inline=1" target="_blank" rel="noopener' : '') + '">' + esc(it.name) + '</a>') +
      (it.pinned ? '<span class="flbadge">📌 Pinned to ' + (s.kind === 'dept' ? 'department notes' : 'team notes') + '</span>' : '') + badge(it, s) + (it.where ? '<span class="sub flwhere">in ' + (esc(it.where) || 'the top folder') + '</span>' : '') + '</td>' +
    '<td class="num sub">' + (it.kind === 'folder' ? it.items + (it.items === 1 ? ' item' : ' items') : size(it.size)) + '</td>' +
    '<td class="sub flwhen">' + when(it.updated_at) + (it.updated_by ? ' · ' + esc(it.updated_by) : '') + (it.versions ? ' · <button class="linkbtn" data-act="flVersions" data-id="' + it.id + '">' + it.versions + (it.versions === 1 ? ' earlier version' : ' earlier versions') + '</button>' : '') + '</td>' +
    '<td class="flacts">' + (it.kind === 'file' ? '<a class="btn sm" href="/api/files/node/' + it.id + '/download" title="Download">Download</a>' : '<a class="btn sm" href="/api/files/node/' + it.id + '/zip" title="Download as a zip">Zip</a>') +
      (it.kind === 'file' && d.canOpens ? '<button class="btn sm" data-act="flOpens" data-id="' + it.id + '" title="Who opened this">Opened by</button>' : '') +
      (it.kind === 'file' && s.kind !== 'user' && s.kind !== 'shared' && it.can && it.can.manage ? '<button class="btn sm" data-act="flPin" data-id="' + it.id + '" data-on="' + (it.pinned ? '' : 1) + '">' + (it.pinned ? 'Unpin' : 'Pin') + '</button>' : '') +
      (it.can && it.can.manage && (s.kind === 'user' || it.kind === 'folder') ? '<button class="btn sm" data-act="flAccess" data-id="' + it.id + '">' + (s.kind === 'user' ? 'Share' : 'Access') + '</button>' : '') +
      (it.can && it.can.change ? '<button class="btn sm" data-act="flRename" data-id="' + it.id + '">Rename</button><button class="btn sm" data-act="flMove" data-id="' + it.id + '">Move</button><button class="btn sm danger" data-act="flDelete" data-id="' + it.id + '">Delete</button>' : '') + '</td></tr>';
  shell('files', head +
    '<div class="card fltool"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><input id="flq" type="search" placeholder="Search names in ' + (s.kind === 'user' ? 'My files' : 'these files') + '" aria-label="Search files" value="' + esc(FL.q) + '" style="flex:1;min-width:180px">' +
      (can.add ? '<label class="btn primary">Upload files<input type="file" multiple data-change="flPick" hidden></label><label class="btn">Upload a folder<input type="file" webkitdirectory multiple data-change="flPick" hidden></label><button class="btn" data-act="flNewFolder">New folder</button>' : '') +
      (s.kind === 'shared' ? '' : '<button class="btn" data-act="flRecent">Recently changed</button><a class="btn" href="' + hashFor(s.id, null, true) + '">Recycle bin</a>') +
      (d.folder ? '<button class="btn" data-act="flFollow" data-id="' + d.folder.id + '" data-on="' + (d.following ? '' : 1) + '" title="Get a note on Home when something new lands here">' + (d.following ? '✓ Following' : 'Follow this folder') + '</button>' : '') + '</div>' + crumbs + '</div>' +
    '<div class="card fldrop' + (can.add ? ' canadd' : '') + '" id="flDrop">' + (d.items.length ? '<table class="fltable"><thead><tr><th>Name</th><th class="num">Size</th><th>Changed</th><th></th></tr></thead><tbody>' + d.items.map(row).join('') + '</tbody></table>'
      : '<div class="empty" style="padding:40px 20px;text-align:center">' + (d.search ? 'No names match “' + esc(d.search) + '”.' : can.add ? 'Nothing here yet. Drop files or a whole folder here, or use <b>Upload files</b>.' : 'Nothing here yet.') + '</div>') +
      (can.add ? '<p class="fldroptip sub">Drop files or folders anywhere here to upload them' + (d.folder ? ' into ' + esc(d.folder.name) : '') + '. Up to ' + size(FL.lv.maxFile) + ' each.</p>' : '') + '</div><div id="flQueue"></div>');
  let tm; $('#flq').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(async () => { FL.q = e.target.value.trim(); await viewFiles(FL.sp, FL.folder); const b = $('#flq'); b.focus(); b.setSelectionRange(b.value.length, b.value.length); }, 300); });
  if (can.add) dropZone($('#flDrop'));
  paintQueue();
}
function paintBin(head, s) {
  const d = FL.d;
  shell('files', head + '<div class="card fltool"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><a class="btn" href="' + hashFor(s.id) + '">← Back to files</a><span class="sub" style="flex:1">Deleted things wait here ' + d.days + ' days, then they’re removed for good.' + (d.can.empty ? '' : ' You see what you deleted.') + '</span>' +
      (d.can.empty && d.items.length ? '<button class="btn danger" data-act="flEmpty">Empty the recycle bin</button>' : '') + '</div></div>' +
    '<div class="card">' + (d.items.length ? '<table class="fltable"><thead><tr><th>Name</th><th class="num">Size</th><th>Deleted</th><th></th></tr></thead><tbody>' + d.items.map((it) => '<tr><td class="flname"><span class="flico">' + ICON(it) + '</span>' + esc(it.name) + '</td><td class="num sub">' + size(it.size) + '</td>' +
      '<td class="sub">' + when(it.deleted_at) + (it.deleted_by ? ' · ' + esc(it.deleted_by) : '') + ' · gone ' + new Date(it.purgeAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '</td>' +
      '<td class="flacts"><button class="btn sm" data-act="flRestore" data-id="' + it.id + '">Restore</button>' + (d.can.empty ? '<button class="btn sm danger" data-act="flPurge" data-id="' + it.id + '">Delete for good</button>' : '') + '</td></tr>').join('') + '</tbody></table>'
      : '<div class="empty" style="padding:40px 20px;text-align:center">The recycle bin is empty.</div>') + '</div>');
}
const reload = () => viewFiles(FL.sp, FL.folder, FL.bin);
ACT.flPin = async (el) => { await api('POST', '/api/files/node/' + el.dataset.id + '/pin', { on: !!el.dataset.on }); toast(el.dataset.on ? 'Pinned to the top of the ' + (FL.d.space.kind === 'dept' ? 'department notes.' : 'team notes.') : 'Unpinned.'); reload(); };
ACT.flFollow = async (el) => { await api('POST', '/api/files/node/' + el.dataset.id + '/follow', { on: !!el.dataset.on }); toast(el.dataset.on ? 'Following. Home lets you know when something new lands here.' : 'Not following any more.'); reload(); };
ACT.flOpens = async (el) => {
  const it = item(el.dataset.id), r = await api('GET', '/api/files/node/' + it.id + '/opens');
  modal('<h2>Who opened “' + esc(it.name) + '”</h2>' + (r.opens.length ? '<table class="fltable"><tbody>' + r.opens.map((o) => '<tr><td><b>' + esc(o.name) + '</b></td><td class="sub">last ' + when(o.last_at) + '</td><td class="sub num">' + o.times + (o.times === 1 ? ' time' : ' times') + '</td></tr>').join('') + '</tbody></table>' : '<p class="sub">Nobody has opened or downloaded it yet.</p>') +
    '<p class="sub" style="font-size:12px">Opening it in the browser or downloading it counts. Kept for a year.</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
ACT.flRecent = async () => {
  const r = await api('GET', '/api/files/space/' + FL.sp + '/recent');
  modal('<h2>Recently changed</h2><p class="sub">Files added or updated in the last 7 days.</p>' + (r.items.length ? '<table class="fltable"><tbody>' + r.items.map((it) => '<tr><td class="flname"><span class="flico">' + ICON(it) + '</span><a href="/api/files/node/' + it.id + '/download' + (it.inline ? '?inline=1" target="_blank" rel="noopener' : '') + '">' + esc(it.name) + '</a><span class="sub flwhere">in ' + (esc(it.where) || 'the top folder') + '</span></td><td class="sub">' + when(it.updated_at) + (it.updated_by ? ' · ' + esc(it.updated_by) : '') + '</td></tr>').join('') + '</tbody></table>' : '<p class="sub">Nothing’s changed this week.</p>') +
    '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>', true);
};
// a folder's own setting, shown beside its name
function badge(it, s) {
  if (s.kind === 'user') return it.people ? '<span class="flbadge">👥 Shared with ' + it.people + '</span>' : '';
  const v = it.view === 'managers' ? (s.kind === 'team' ? '🔒 Managers only' : '🔒 Department managers') : it.view === 'people' ? '🔒 ' + (it.people || 0) + (it.people === 1 ? ' person' : ' people') : it.view === 'team' ? (s.kind === 'team' ? '👥 Whole team' : '👥 Whole department') : '';
  const a = it.adds === 'lead' ? (s.kind === 'team' ? 'Only the manager adds' : 'Only the director adds') : it.adds === 'team' ? 'Everyone adds' : '';
  return v || a ? '<span class="flbadge">' + [v, a].filter(Boolean).join(' · ') + '</span>' : '';
}
// Shared with me: what other people shared from their My files
async function viewShared() {
  const r = await api('GET', '/api/files/shared'), s = { kind: 'shared' };
  shell('files', '<header class="between"><div><h1>Shared with me' + helpLink('files') + '</h1><p class="sub">Files and folders people you work with shared from their My files.</p></div>' + levelSwitch(s) + '</header>' +
    '<div class="card">' + (r.items.length ? '<table class="fltable"><thead><tr><th>Name</th><th>From</th><th>Changed</th><th></th></tr></thead><tbody>' + r.items.map((it) => '<tr><td class="flname"><span class="flico">' + ICON(it) + '</span>' +
      (it.kind === 'folder' ? '<a href="' + hashFor(it.space, it.id) + '">' + esc(it.name) + '</a>' : '<a href="/api/files/node/' + it.id + '/download' + (it.inline ? '?inline=1" target="_blank" rel="noopener' : '') + '">' + esc(it.name) + '</a>') +
      '<span class="flbadge">' + (it.share === 'edit' ? 'Can change' : 'Can look') + '</span></td><td class="sub">' + esc(it.from) + '</td><td class="sub flwhen">' + when(it.updated_at) + '</td>' +
      '<td class="flacts">' + (it.kind === 'file' ? '<a class="btn sm" href="/api/files/node/' + it.id + '/download">Download</a>' : '<a class="btn sm" href="/api/files/node/' + it.id + '/zip">Zip</a>') + '</td></tr>').join('') + '</tbody></table>'
      : '<div class="empty" style="padding:40px 20px;text-align:center">Nothing’s been shared with you yet.</div>') + '</div>');
}
// Access (team and department folders) and Share (My files)
ACT.flAccess = async (el) => {
  const A = await api('GET', '/api/files/node/' + el.dataset.id + '/access'), mine = A.kind === 'user', on = new Map(A.people.map((p) => [p.id, p.can]));
  const where = A.kind === 'team' ? 'team' : 'department', lead = A.kind === 'team' ? 'the manager' : 'the director';
  const viewName = (v) => (v === 'managers' ? (A.kind === 'team' ? 'managers only' : 'the department’s managers') : v === 'people' ? 'chosen people' : 'everyone in the ' + where);
  const people = A.options.length ? '<div class="checklist flppl">' + A.options.map((o) => '<label><input type="checkbox" name="p" value="' + o.id + '"' + (on.has(o.id) ? ' checked' : '') + '> <span style="flex:1">' + esc(o.name) + '</span>' +
      (mine ? '<select name="can' + o.id + '" style="height:30px"><option value="view">Can look</option><option value="edit"' + (on.get(o.id) === 'edit' ? ' selected' : '') + '>Can change</option></select>' : '') + '</label>').join('') + '</div>'
    : '<p class="sub">' + (mine ? 'Nobody you work with to share with yet.' : 'Nobody to choose yet.') + '</p>';
  if (mine) return modal('<h2>Share “' + esc(A.item.name) + '”</h2><p class="sub">Pick people you work with. They’ll find it under Files › <b>Shared with me</b>. Only signed-in people you choose can open it; there are no public links.</p><form data-form="flAccess" data-id="' + A.item.id + '" data-kind="user">' + people +
    '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>', true);
  const radio = (name, v, label, cur) => '<label class="nicb"><input type="radio" name="' + name + '" value="' + v + '"' + (cur === v ? ' checked' : '') + '> ' + label + '</label>';
  modal('<h2>Who can see “' + esc(A.item.name) + '”</h2><p class="sub">Folders inside follow this one unless they have their own setting. ' + (A.kind === 'team' ? 'You and the director always see everything.' : 'You always see everything.') + '</p><form data-form="flAccess" data-id="' + A.item.id + '" data-kind="' + A.kind + '">' +
    '<fieldset class="flfs"><legend>Who can see it</legend>' + radio('view', '', 'Same as the folder it’s in (' + viewName(A.inherited.view) + ')', A.view || '') + radio('view', 'team', 'Everyone in the ' + where, A.view) + radio('view', 'managers', A.kind === 'team' ? 'Managers only' : 'The department’s managers', A.view) + radio('view', 'people', 'Chosen people', A.view) +
      '<div id="flPick"' + (A.view === 'people' ? '' : ' hidden') + '>' + people + '</div></fieldset>' +
    '<fieldset class="flfs"><legend>Who can add files</legend>' + radio('adds', '', 'Same as the folder it’s in (' + (A.inherited.adds === 'lead' ? 'only ' + lead : 'everyone who can see it') + ')', A.adds || '') + radio('adds', 'team', 'Everyone who can see it', A.adds) + radio('adds', 'lead', 'Only ' + lead, A.adds) + '</fieldset>' +
    '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>', true);
  document.querySelectorAll('#modalBody input[name=view]').forEach((r) => r.addEventListener('change', () => { $('#flPick').hidden = document.querySelector('#modalBody input[name=view]:checked').value !== 'people'; }));
};
FORM.flAccess = async (v, f) => {
  const ids = [...f.querySelectorAll('input[name=p]:checked')].map((x) => +x.value), mine = f.dataset.kind === 'user';
  const people = ids.map((id) => ({ id, can: mine ? (f.querySelector('select[name=can' + id + ']') || {}).value : 'view' }));
  const body = mine ? { people } : { view: (f.querySelector('input[name=view]:checked') || {}).value || null, adds: (f.querySelector('input[name=adds]:checked') || {}).value || null, people };
  await api('PUT', '/api/files/node/' + f.dataset.id + '/access', body); closeModal(); toast(mine ? (ids.length ? 'Shared with ' + ids.length + (ids.length === 1 ? ' person.' : ' people.') : 'Not shared with anyone.') : 'Saved.'); reload();
};
const item = (id) => FL.d.items.find((x) => x.id === +id);
ACT.flNewFolder = () => modal('<h2>New folder</h2><form data-form="flNewFolder"><label class="f">Name<input name="name" required maxlength="200" autocomplete="off"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Make folder</button></div></form>');
FORM.flNewFolder = async (v) => { await api('POST', '/api/files/space/' + FL.sp + '/folder', { name: v.name, parent: FL.folder }); closeModal(); reload(); };
ACT.flRename = (el) => { const it = item(el.dataset.id); modal('<h2>Rename</h2><form data-form="flRename" data-id="' + it.id + '"><label class="f">Name<input name="name" required maxlength="200" value="' + esc(it.name) + '" autocomplete="off"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Rename</button></div></form>'); };
FORM.flRename = async (v, f) => { await api('PATCH', '/api/files/node/' + f.dataset.id, { name: v.name }); closeModal(); reload(); };
ACT.flMove = async (el) => {
  const it = item(el.dataset.id), r = await api('GET', '/api/files/space/' + FL.sp + '/folders');
  const opts = r.folders.filter((f) => f.id !== it.id && !(it.kind === 'folder' && f.path.startsWith(pathOf(it) + ' / '))).map((f) => '<option value="' + f.id + '"' + (f.id === it.parent ? ' disabled' : '') + '>' + esc(f.path) + '</option>');
  if (!opts.length && !r.top) return toast('There’s nowhere else you can move this to.');
  modal('<h2>Move “' + esc(it.name) + '”</h2><form data-form="flMove" data-id="' + it.id + '"><label class="f">To<select name="to">' + (r.top ? '<option value=""' + (!it.parent ? ' disabled' : '') + '>The top folder</option>' : '') + opts.join('') + '</select></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Move</button></div></form>');
};
const pathOf = (it) => FL.d.crumbs.map((c) => c.name).concat(it.name).join(' / ');
FORM.flMove = async (v, f) => { await api('PATCH', '/api/files/node/' + f.dataset.id, { parent: v.to ? +v.to : null }); closeModal(); toast('Moved.'); reload(); };
ACT.flDelete = async (el) => { const it = item(el.dataset.id); if (!(await ask('Move “' + it.name + '” to the recycle bin? You can restore it for 30 days.', 'Move to recycle bin', true))) return; await api('DELETE', '/api/files/node/' + it.id); toast('Moved to the recycle bin.'); reload(); };
ACT.flRestore = async (el) => { const r = await api('POST', '/api/files/node/' + el.dataset.id + '/restore'); toast(r.movedToTop ? 'Restored to the top folder (its folder was deleted).' : 'Restored.'); reload(); };
ACT.flPurge = async (el) => { if (!(await ask('Delete this for good? This can’t be undone.', 'Delete for good', true))) return; await api('DELETE', '/api/files/node/' + el.dataset.id + '/purge'); reload(); };
ACT.flEmpty = async () => { if (!(await ask('Empty the recycle bin? Everything in it is deleted for good. This can’t be undone.', 'Empty the recycle bin', true))) return; await api('POST', '/api/files/space/' + FL.sp + '/bin/empty'); toast('Recycle bin emptied.'); reload(); };
ACT.flFree = () => modal('<h2>Free up space</h2><p class="sub">Deleted files and earlier versions of files count toward the limit until they’re gone.</p><div class="acts" style="justify-content:flex-start;flex-wrap:wrap"><a class="btn" href="' + hashFor(FL.sp, null, true) + '" data-act="closeModal">Open the recycle bin</a><button class="btn danger" data-act="flClearVersions">Remove every earlier version</button></div><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
ACT.flClearVersions = async () => { if (!(await ask('Remove every earlier version of every file here? The current files stay. This can’t be undone.', 'Remove earlier versions', true))) return; const r = await api('POST', '/api/files/space/' + FL.sp + '/versions/clear'); closeModal(); toast(r.removed + (r.removed === 1 ? ' earlier version' : ' earlier versions') + ' removed.'); reload(); };
ACT.flVersions = async (el) => {
  const id = +el.dataset.id, it = item(id), v = await api('GET', '/api/files/node/' + id + '/versions');
  modal('<h2>Versions of “' + esc(it.name) + '”</h2><p class="sub">Uploading a file with the same name keeps the old one here. The last ' + v.keep.count + ', and anything from the last ' + v.keep.days + ' days, are kept.</p>' +
    '<table class="fltable"><tbody><tr><td><b>Current</b></td><td class="sub">' + size(v.current.size) + '</td><td class="sub">' + when(v.current.at) + (v.current.by ? ' · ' + esc(v.current.by) : '') + '</td><td></td></tr>' +
    v.versions.map((x) => '<tr><td>Earlier</td><td class="sub">' + size(x.size) + '</td><td class="sub">' + when(x.at) + (x.by ? ' · ' + esc(x.by) : '') + '</td><td class="flacts"><a class="btn sm" href="/api/files/node/' + id + '/download?version=' + x.id + '">Download</a>' + (it.can.change ? '<button class="btn sm" data-act="flVerRestore" data-id="' + id + '" data-v="' + x.id + '">Restore</button>' : '') + '</td></tr>').join('') + '</tbody></table>' +
    '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>', true);
};
ACT.flVerRestore = async (el) => { await api('POST', '/api/files/node/' + el.dataset.id + '/versions/' + el.dataset.v + '/restore'); closeModal(); toast('Restored. The version you replaced is kept too.'); reload(); };

// ---------- uploading: picked files, a picked folder, or anything dropped (folders keep their shape) ----------
CHANGE.flPick = (el) => { const list = [...el.files].map((f) => ({ file: f, path: (f.webkitRelativePath || '').split('/').slice(0, -1).join('/') })); el.value = ''; enqueue(list); };
function dropZone(el) {
  el.addEventListener('dragover', (e) => { if (![...e.dataTransfer.types].includes('Files')) return; e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', async (e) => {
    e.preventDefault(); el.classList.remove('over');
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!entries.length) return enqueue([...e.dataTransfer.files].map((f) => ({ file: f, path: '' })));
    const list = [];
    const walk = (entry, dir) => new Promise((done) => {
      if (entry.isFile) entry.file((f) => { list.push({ file: f, path: dir }); done(); }, done);
      else { const r = entry.createReader(), all = []; const more = () => r.readEntries(async (batch) => { if (batch.length) { all.push(...batch); more(); } else { for (const c of all) await walk(c, dir ? dir + '/' + entry.name : entry.name); done(); } }, done); more(); }
    });
    for (const en of entries) await walk(en, '');
    enqueue(list);
  });
}
function enqueue(list) {
  const max = FL.lv.maxFile, blocked = FL.lv.blocked || [];
  for (const x of list) {
    const ext = ((x.file.name.match(/\.([^.\s]{1,12})$/) || [])[1] || '').toLowerCase();
    const err = x.file.size > max ? 'larger than ' + size(max) : blocked.includes(ext) ? '.' + ext + ' files are blocked' : '';
    FL.queue.push({ ...x, sp: FL.sp, folder: FL.folder, state: err ? 'error' : 'waiting', error: err, pct: 0 });
  }
  paintQueue(); pump();
}
async function pump() {
  if (FL.busy) return; FL.busy = true;
  let job; while ((job = FL.queue.find((j) => j.state === 'waiting'))) {
    job.state = 'uploading'; paintQueue();
    try { await send(job); job.state = 'done'; } catch (e) { job.state = 'error'; job.error = e.message; }
    paintQueue();
  }
  FL.busy = false;
  if (FL.queue.some((j) => j.state === 'done')) { if (location.hash.startsWith('#/files/' + FL.sp) && !FL.bin) reload(); loadNav(); }
}
function send(job) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest(), qs = new URLSearchParams({ name: job.file.name }); if (job.folder) qs.set('parent', job.folder); if (job.path) qs.set('path', job.path);
    x.open('POST', '/api/files/space/' + job.sp + '/upload?' + qs); x.setRequestHeader('X-Requested-With', 'AbsenceTracker'); x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) { job.pct = Math.round((e.loaded / e.total) * 100); const b = document.querySelector('[data-job="' + FL.queue.indexOf(job) + '"] i'); if (b) b.style.width = job.pct + '%'; } };
    x.onload = () => { let r = {}; try { r = JSON.parse(x.responseText); } catch {} if (x.status >= 200 && x.status < 300) { job.replaced = r.replaced; ok(r); } else no(new Error(r.error || 'That didn’t upload. Try again.')); };
    x.onerror = () => no(new Error('The connection dropped. Try again.'));
    x.send(job.file);
  });
}
function paintQueue() {
  const box = $('#flQueue'); if (!box) return;
  const live = FL.queue.filter((j) => j.state !== 'done' || !j.seen); if (!FL.queue.length) { box.innerHTML = ''; return; }
  const done = FL.queue.filter((j) => j.state === 'done').length, errs = FL.queue.filter((j) => j.state === 'error'), left = FL.queue.filter((j) => j.state === 'waiting' || j.state === 'uploading').length;
  box.innerHTML = '<div class="card pad flqueue"><div class="between"><b>' + (left ? 'Uploading ' + (done + 1) + ' of ' + FL.queue.length + '…' : done + ' of ' + FL.queue.length + ' uploaded') + '</b>' + (left ? '' : '<button class="btn sm" data-act="flQueueClear">Clear</button>') + '</div>' +
    FL.queue.map((j, i) => (j.state === 'uploading' || j.state === 'error') ? '<div class="flq ' + j.state + '" data-job="' + i + '"><span>' + esc((j.path ? j.path + '/' : '') + j.file.name) + '</span>' + (j.state === 'error' ? '<em>' + esc(j.error) + '</em>' : '<span class="flbar"><i style="width:' + j.pct + '%"></i></span>') + '</div>' : '').join('') + '</div>';
  void live; void errs;
}
ACT.flQueueClear = () => { FL.queue = []; paintQueue(); };
window.addEventListener('beforeunload', (e) => { if (FL.busy) { e.preventDefault(); e.returnValue = ''; } });

window.CDFILES = { viewFiles };
})();
