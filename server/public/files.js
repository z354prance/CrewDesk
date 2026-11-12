'use strict';
// CrewDesk Files (a module): Personal (My files), Team, Department and Leadership levels under one page, with a switch at the top.
// The server (server/files.js) decides who can see and change what; this page only shows what it's given.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, route, shell, ask, S, loadNav, when, helpLink, md } = window.CD;
const FL = { lv: null, sp: null, folder: null, d: null, q: '', bin: false, queue: [], busy: false, sel: new Set(), selecting: false, view: (() => { try { return localStorage.getItem('at.flview') || 'list'; } catch { return 'list'; } })() };
const GB = 1024 ** 3, MB = 1024 ** 2;
const size = (n) => (n >= GB ? (n / GB).toFixed(n >= 10 * GB ? 0 : 1) + ' GB' : n >= MB ? (n / MB).toFixed(n >= 100 * MB ? 0 : 1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + (n === 1 ? ' byte' : ' bytes'));
// each kind of file gets its icon, in a color of its own
const ICON = (it) => { const n = it.name || '', m = it.mime || '', k = it.kind === 'folder' ? ['folder', 'folder'] : /^image\//.test(m) ? ['image', 'img'] : m === 'application/pdf' ? ['files', 'pdf'] : /^video\//.test(m) ? ['film', 'vid'] : /^audio\//.test(m) ? ['music', 'aud'] : /\.zip$/i.test(n) ? ['archive', 'zip'] : /\.(xlsx?|csv|ods)$/i.test(n) ? ['table', 'sheet'] : /\.(docx?|odt|rtf)$/i.test(n) ? ['notes', 'doc'] : /\.(pptx?|odp|key)$/i.test(n) ? ['chart', 'slides'] : ['files', 'other'];
  return ic(k[0], 'ft ft-' + k[1]); };
const hashFor = (sp, folder, bin) => '#/files/' + sp + (bin ? '/bin' : folder ? '/f/' + folder : '');

// the levels this person has: My files, their teams' files, their departments' files, Leadership files
const allSpaces = () => { const L = FL.lv || {}; return [].concat(L.me && L.me.id ? [L.me] : [], L.teams || [], (L.depts || []).filter((d) => d.id), L.leads || []); };
async function viewFiles(sp, folder, bin) {
  FL.lv = await api('GET', '/api/files');
  if (!FL.lv.on) return shell('files', '<h1>Files</h1><div class="card pad emptyc"><span class="emptyart">' + ic('floppy') + '</span><p class="sub">An admin has turned Files off for now.</p></div>');
  const spaces = allSpaces();
  if (!sp) {   // agents land on My files; leads on their team's files, then the department's, then My files
    const mine = FL.lv.me && FL.lv.me.id ? FL.lv.me : null;
    const first = (S.me.role === 'agent' && mine) || (S.me.role === 'director' && (FL.lv.leads || [])[0]) || FL.lv.teams[0] || (FL.lv.depts || []).find((d) => d.id) || (FL.lv.leads || [])[0] || mine;   // a director's own team is their managers
    if (first) { location.replace(hashFor(first.id)); return; }
    if (FL.lv.shared) { location.replace('#/files/shared'); return; }
    return paintOff();
  }
  if (sp === 'shared') return viewShared();
  if (!spaces.some((s) => s.id === +sp) && !folder) { location.replace('#/files'); return; }
  if (FL.sp !== +sp) FL.q = '';
  if (!FL.busy) FL.queue = FL.queue.filter((j) => j.state === 'error' && j.sp === +sp && j.folder === (folder ? +folder : null));   // finished uploads don't follow you around
  if (FL.sp !== +sp || FL.folder !== (folder ? +folder : null) || FL.bin !== !!bin) { FL.sel = new Set(); FL.selecting = false; }
  Object.assign(FL, { sp: +sp, folder: folder ? +folder : null, bin: !!bin });
  FL.d = bin ? await api('GET', '/api/files/space/' + sp + '/bin') : await api('GET', '/api/files/space/' + sp + (FL.folder ? '?folder=' + FL.folder : '') + (FL.q ? (FL.folder ? '&' : '?') + 'q=' + encodeURIComponent(FL.q) : ''));
  paint();
  if (window.CDFILES.openAfter) { const id = window.CDFILES.openAfter; window.CDFILES.openAfter = null; const it = FL.d.items && FL.d.items.find((x) => x.id === id); if (it) { if (canPreview(it)) openViewer(id); const tr = document.querySelector('[data-id="' + id + '"]'); if (tr) { tr.classList.add('flhit'); tr.scrollIntoView({ block: 'center' }); } } }   // from Search
}
// nothing to show yet: say how each level gets turned on
function paintOff() {
  const L = FL.lv;
  shell('files', '<header><h1>Files' + helpLink('files') + '</h1><p class="sub">Folders and files at three levels: your own, your team’s and your department’s.</p></header>' +
    '<div class="card pad flintro">' + (L.me ? '<div><b>My files</b><p class="sub">Private to you, ' + size(L.me.quota) + '. Turn it on here or under Account.</p><button class="btn primary" data-act="flMyOn">Turn on My files</button></div>' : '') +
      '<div><b>Team files</b><p class="sub">' + (S.me.role === 'manager' || S.me.role === 'director' ? 'Turn on the Files module for your team under <a href="#/modules">Team overview › Actions › Modules</a>.' : 'Your manager turns these on for your team.') + '</p></div>' +
      '<div><b>Department files</b><p class="sub">Your department’s director turns these on for each team, on the team’s <b>Modules</b>.</p></div>' +
      (S.me.role === 'manager' || S.me.role === 'director' ? '<div><b>Leadership files</b><p class="sub">For a department’s director and its managers, once your team is in a department.</p></div>' : '') + '</div>');
}
ACT.flMyOn = async () => { FL.lv = await api('POST', '/api/files/me/enable', { on: true }); await loadNav(); toast('My files is on.'); location.hash = hashFor(FL.lv.me.id); };

function meter(s) {
  const pct = s.quota ? Math.min(100, (s.used / s.quota) * 100) : 0, cls = pct >= 95 ? 'red' : pct >= 80 ? 'amber' : '';
  return '<div class="flmeter ' + cls + '"><div class="flbar"><i style="width:' + pct.toFixed(1) + '%"></i></div><div class="flmeta"><b>' + size(s.used) + ' used of ' + size(s.quota) + '</b> · ' + size(Math.max(0, s.quota - s.used)) + ' left' +
    '<span class="sub"> Counts everything, including the recycle bin' + (s.bin ? ' (' + size(s.bin) + ')' : '') + ' and old versions.</span>' +
    (pct >= 80 && s.can.bin ? ' <button class="linkbtn" data-act="flFree">Free up space</button>' : '') + '</div></div>';
}
function levelSwitch(s) {
  const L = FL.lv, me = L.me && L.me.id ? L.me : null, team = L.teams || [], dep = (L.depts || []).filter((d) => d.id), lead = L.leads || [];
  const cur = s.kind, tab = (k, label, to) => (to ? '<a role="tab" href="' + hashFor(to.id) + '" class="' + (cur === k ? 'on' : '') + '" aria-selected="' + (cur === k) + '">' + label + '</a>' : '');
  const pick = (list) => (list.length > 1 && list.some((x) => x.id === s.id) ? '<select data-change="flSpace" aria-label="Which one" style="height:36px">' + list.map((x) => '<option value="' + x.id + '"' + (x.id === s.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>' : '');
  const n = [me, team[0], dep[0], lead[0], L.shared ? 1 : 0].filter(Boolean).length;
  const sh = L.shared ? '<a role="tab" href="#/files/shared" class="' + (cur === 'shared' ? 'on' : '') + '" aria-selected="' + (cur === 'shared') + '">Shared with me</a>' : '';
  return '<div class="row" style="align-items:center;gap:10px;flex-wrap:wrap">' + (n > 1 ? '<div class="lvlswitch" role="tablist" aria-label="Level">' + tab('user', 'Personal', me) + tab('team', 'Team', team.find((x) => x.id === s.id) || team[0]) + tab('dept', 'Department', dep.find((x) => x.id === s.id) || dep[0]) + tab('lead', 'Leadership', lead.find((x) => x.id === s.id) || lead[0]) + sh + '</div>' : '') +
    pick(s.kind === 'team' ? team : s.kind === 'dept' ? dep : s.kind === 'lead' ? lead : []) + '</div>';
}
CHANGE.flSpace = (el) => { location.hash = hashFor(el.value); };
function paint() {
  const d = FL.d, s = FL.bin ? allSpaces().find((x) => x.id === FL.sp) : d.space;
  const title = s.kind === 'shared' ? esc(s.name) : s.kind === 'user' ? 'My files' : s.kind === 'team' ? esc(s.name) + ' files' : s.kind === 'lead' ? esc(s.name) + ' leadership files' : esc(s.name) + ' department files';
  const who = s.kind === 'shared' ? (d.shared.can === 'edit' ? 'Shared with you. You can add and change things here.' : 'Shared with you to look at.') : s.kind === 'user' ? 'Only you, and anyone you share something with, can see these. Admins see storage totals, not file names or contents.' : s.kind === 'lead' ? 'For the department’s director and the managers of its teams. Agents and admins never see these. Every manager can add files and change their own; folder settings can limit who sees a folder.' : s.kind === 'team' ? 'Folder settings can limit who sees or adds files. The team’s manager and director can see every folder in this space.' : 'The director chooses which teams can open department files. Folder settings can further limit who sees or adds files.';
  const head = '<header class="between"><div><h1>' + title + helpLink('files') + '</h1><p class="sub">' + who + '</p></div>' + levelSwitch(s) + '</header>' + (s.kind === 'shared' ? '' : meter(FL.bin ? { ...s, used: d.used, bin: d.bin } : s));
  if (FL.bin) return paintBin(head, s);
  const can = d.can, crumbs = !d.crumbs.length ? '' : '<nav class="flcrumbs" aria-label="Folders">' + (s.kind === 'shared' ? '<a href="#/files/shared">Shared with me</a>' : '<a href="' + hashFor(s.id) + '" data-drop="">' + title + '</a>') + d.crumbs.map((c) => ' <span>›</span> <a href="' + hashFor(s.id, c.id) + '" data-drop="' + c.id + '">' + esc(c.name) + '</a>').join('') + '</nav>';
  const pick = (it) => (FL.selecting ? '<input type="checkbox" class="flsel" data-change="flSel" data-id="' + it.id + '"' + (FL.sel.has(it.id) ? ' checked' : '') + ' aria-label="Select ' + esc(it.name) + '">' : '');
  const nameLink = (it) => (it.kind === 'folder' ? '<a href="' + hashFor(s.id, it.id) + '">' + esc(it.name) + '</a>' : '<a href="/api/files/node/' + it.id + '/download' + (it.inline ? '?inline=1' : '') + '" data-act="flView" data-id="' + it.id + '">' + esc(it.name) + '</a>');
  // drag and drop: anything someone can change can be dragged onto a folder (in the list, the grid or the path above)
  const dnd = (it) => (it.can && it.can.change && s.kind !== 'shared' ? ' draggable="true" data-drag="' + it.id + '"' : '') + (it.kind === 'folder' ? ' data-drop="' + it.id + '"' : '');
  const row = (it) => '<tr data-id="' + it.id + '"' + (FL.sel.has(it.id) ? ' class="on"' : '') + dnd(it) + '><td class="flname">' + pick(it) + '<span class="flico">' + ICON(it) + '</span>' + nameLink(it) +
      (it.pinned ? '<span class="flbadge">' + ic('pin') + ' Pinned to ' + (s.kind === 'dept' ? 'department notes' : s.kind === 'lead' ? 'Leadership notes' : 'team notes') + '</span>' : '') + badge(it, s) + (it.where ? '<span class="sub flwhere">in ' + (esc(it.where) || 'the top folder') + '</span>' : '') + '</td>' +
    '<td class="num sub">' + (it.kind === 'folder' ? it.items + (it.items === 1 ? ' item' : ' items') : size(it.size)) + '</td>' +
    '<td class="sub flwhen">' + when(it.updated_at) + (it.updated_by ? ' · ' + esc(it.updated_by) : '') + (it.versions ? ' · <button class="linkbtn" data-act="flVersions" data-id="' + it.id + '">' + it.versions + (it.versions === 1 ? ' earlier version' : ' earlier versions') + '</button>' : '') + '</td>' +
    '<td class="flacts">' + (FL.selecting ? '' : rowActs(it)) + '</td></tr>';
  // each row: its main button (Download or Zip), and everything else under ⋯ so names keep their room
  const rowActs = (it) => {
    const b = (act, label, extra) => '<button class="flmi' + (act === 'flDelete' ? ' danger' : '') + '" data-act="' + act + '" data-id="' + it.id + '"' + (extra || '') + '>' + label + '</button>';
    const more = (it.kind === 'file' && d.canOpens ? b('flOpens', 'Opened by') : '') +
      (it.kind === 'file' && s.kind !== 'user' && s.kind !== 'shared' && it.can && it.can.manage ? b('flPin', it.pinned ? 'Unpin from notes' : 'Pin to notes', ' data-on="' + (it.pinned ? '' : 1) + '"') : '') +
      (it.can && it.can.manage && (s.kind === 'user' || it.kind === 'folder') ? b('flAccess', s.kind === 'user' ? 'Share' : 'Access') : '') +
      (it.versions ? b('flVersions', 'Earlier versions') : '') +
      (it.can && it.can.change ? b('flRename', 'Rename') + b('flMove', 'Move') + b('flDelete', 'Delete') : '');
    return (it.kind === 'file' ? '<a class="btn sm" href="/api/files/node/' + it.id + '/download" title="Download">Download</a>' : '<a class="btn sm" href="/api/files/node/' + it.id + '/zip" title="Download as a zip">Zip</a>') +
      (more ? '<span class="flmenu"><button class="btn sm flmbtn" data-act="flMenu" aria-haspopup="true" aria-expanded="false" aria-label="More for ' + esc(it.name) + '" title="More">⋯</button><span class="flmpop" role="menu" hidden>' + more + '</span></span>' : '');
  };
  // grid: a tile per item, pictures as thumbnails
  const tile = (it) => '<div class="fltile' + (FL.sel.has(it.id) ? ' on' : '') + '"' + dnd(it) + '>' + pick(it) +
      (it.kind === 'folder' ? '<a class="flthumb" href="' + hashFor(s.id, it.id) + '">' : '<a class="flthumb" href="/api/files/node/' + it.id + '/download" data-act="flView" data-id="' + it.id + '">') +
      (/^image\//.test(it.mime) && it.size < 8 * 1024 * 1024 ? '<img loading="lazy" src="/api/files/node/' + it.id + '/download?inline=1&thumb=1" alt="">' : '<span class="flbig">' + ICON(it) + '</span>') + '</a>' +
      '<div class="fltname" title="' + esc(it.name) + '">' + nameLink(it) + '</div><div class="sub fltmeta">' + (it.kind === 'folder' ? it.items + (it.items === 1 ? ' item' : ' items') : size(it.size)) + (it.pinned ? ' · ' + ic('pin') : '') + '</div></div>';
  shell('files', head +
    // one tidy row: search, then Select and the view switch, a ⋯ for the occasional things, and + New for adding
    '<div class="card fltool"><div class="fltrow"><input id="flq" type="search" placeholder="Search names in ' + (s.kind === 'user' ? 'My files' : 'these files') + '" aria-label="Search files" value="' + esc(FL.q) + '">' +
      '<span class="fltbtns">' + (d.items.length ? '<button class="btn' + (FL.selecting ? ' on' : '') + '" data-act="flSelect">' + (FL.selecting ? 'Done selecting' : 'Select') + '</button>' : '') +
      '<span class="seg flviews" role="group" aria-label="View"><button data-act="flViewAs" data-v="list" class="' + (FL.view === 'list' ? 'on' : '') + '" aria-pressed="' + (FL.view === 'list') + '" title="List">☰</button><button data-act="flViewAs" data-v="grid" class="' + (FL.view === 'grid' ? 'on' : '') + '" aria-pressed="' + (FL.view === 'grid') + '" title="Grid">▦</button></span>' +
      (s.kind === 'shared' && !d.folder ? '' : '<span class="flmenu"><button class="btn flmbtn" data-act="flMenu" aria-haspopup="true" aria-expanded="false" title="More">⋯</button><span class="flmpop" role="menu" hidden>' +
        (s.kind === 'shared' ? '' : '<button class="flmi" data-act="flRecent">Recently changed</button><a class="flmi" href="' + hashFor(s.id, null, true) + '">Recycle bin</a>') +
        (d.folder ? '<button class="flmi" data-act="flFollow" data-id="' + d.folder.id + '" data-on="' + (d.following ? '' : 1) + '" title="Get a note on Home when something new lands here">' + (d.following ? '✓ Following this folder' : 'Follow this folder') + '</button>' : '') + '</span></span>') +
      (can.add ? '<span class="flmenu"><button class="btn primary flmbtn" data-act="flMenu" aria-haspopup="true" aria-expanded="false">+ New</button><span class="flmpop" role="menu" hidden>' +
        '<label class="flmi">Upload files<input type="file" multiple data-change="flPick" hidden></label><label class="flmi">Upload a folder<input type="file" webkitdirectory multiple data-change="flPick" hidden></label><button class="flmi" data-act="flNewFolder">New folder</button></span></span>' : '') +
      '</span></div>' + (d.following ? '<span class="sub" style="font-size:12px">✓ You’re following this folder.</span>' : '') + crumbs + '</div>' +
    '<div class="card fldrop' + (can.add ? ' canadd' : '') + '" id="flDrop">' + (FL.selecting && d.items.length ? '<div class="flselall"><label class="nicb"><input type="checkbox" data-change="flSelAll"' + (FL.sel.size === d.items.length ? ' checked' : '') + '> Select everything here</label></div>' : '') +
      (d.items.length ? (FL.view === 'grid' ? '<div class="flgrid">' + d.items.map(tile).join('') + '</div>' : '<table class="fltable"><thead><tr><th>Name</th><th class="num">Size</th><th>Changed</th><th></th></tr></thead><tbody>' + d.items.map(row).join('') + '</tbody></table>')
      : '<div class="emptyc" style="padding:40px 20px"><span class="emptyart">' + ic('folder') + '</span><p class="sub">' + (d.search ? 'No names match “' + esc(d.search) + '”.' : can.add ? 'Nothing here yet. Drop files or a whole folder here, or use <b>Upload files</b>.' : 'Nothing here yet.') + '</div>') +
      (can.add ? '<p class="fldroptip sub">Drop files or folders anywhere here to upload them' + (d.folder ? ' into ' + esc(d.folder.name) : '') + '. Up to ' + size(FL.lv.maxFile) + ' each.</p>' : '') + '</div><div id="flQueue"></div>' + (FL.selecting ? '<div class="flbulk" id="flBulk"></div>' : ''));
  paintBulk();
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
// ---------- views and select mode ----------
ACT.flViewAs = (el) => { FL.view = el.dataset.v; try { localStorage.setItem('at.flview', FL.view); } catch {} paint(); };
ACT.flSelect = () => { FL.selecting = !FL.selecting; FL.sel = new Set(); paint(); };
CHANGE.flSel = (el) => { const id = +el.dataset.id; if (el.checked) FL.sel.add(id); else FL.sel.delete(id); const r = el.closest('tr,.fltile'); if (r) r.classList.toggle('on', el.checked); const all = document.querySelector('[data-change=flSelAll]'); if (all) all.checked = FL.sel.size === FL.d.items.length; paintBulk(); };
CHANGE.flSelAll = (el) => { FL.sel = el.checked ? new Set(FL.d.items.map((x) => x.id)) : new Set(); paint(); };
function paintBulk() {
  const box = $('#flBulk'); if (!box) return;
  const picked = FL.d.items.filter((x) => FL.sel.has(x.id)), changeable = picked.filter((x) => x.can && x.can.change);
  box.innerHTML = '<b>' + (picked.length ? picked.length + ' selected' : 'Pick files and folders') + '</b>' +
    (picked.length ? '<a class="btn sm" href="/api/files/zip?ids=' + picked.map((x) => x.id).join(',') + '">Download' + (picked.length > 1 || picked[0].kind === 'folder' ? ' as a zip' : '') + '</a>' +
      (changeable.length ? '<button class="btn sm" data-act="flBulkMove">Move' + (changeable.length < picked.length ? ' ' + changeable.length : '') + '</button><button class="btn sm danger" data-act="flBulkDelete">Delete' + (changeable.length < picked.length ? ' ' + changeable.length : '') + '</button>' : '') : '') +
    '<button class="btn sm" data-act="flSelect">Done</button>' + (picked.length && changeable.length < picked.length ? '<span class="sub" style="font-size:12px">You can only move or delete ' + (changeable.length ? 'some of these' : 'your own') + '.</span>' : '');
}
ACT.flBulkMove = async () => {
  const picked = FL.d.items.filter((x) => FL.sel.has(x.id) && x.can && x.can.change), r = await api('GET', '/api/files/space/' + FL.sp + '/folders');
  const inside = (f) => picked.some((it) => it.kind === 'folder' && (f.id === it.id || f.path.startsWith(pathOf(it) + ' / ')));
  const opts = r.folders.filter((f) => !inside(f)).map((f) => '<option value="' + f.id + '"' + (f.id === FL.folder ? ' disabled' : '') + '>' + esc(f.path) + '</option>');
  modal('<h2>Move ' + picked.length + (picked.length === 1 ? ' thing' : ' things') + '</h2><form data-form="flBulkMove"><label class="f">To<select name="to">' + (r.top ? '<option value=""' + (!FL.folder ? ' disabled' : '') + '>The top folder</option>' : '') + opts.join('') + '</select></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Move</button></div></form>');
};
FORM.flBulkMove = async (v) => {
  const picked = FL.d.items.filter((x) => FL.sel.has(x.id) && x.can && x.can.change); let ok = 0; const fails = [];
  for (const it of picked) { try { await api('PATCH', '/api/files/node/' + it.id, { parent: v.to ? +v.to : null }); ok++; } catch (e) { fails.push(it.name + ': ' + e.message); } }
  closeModal(); FL.sel = new Set(); toast('Moved ' + ok + '.' + (fails.length ? ' ' + fails.length + ' couldn’t be moved: ' + fails[0] : '')); reload();
};
ACT.flBulkDelete = async () => {
  const picked = FL.d.items.filter((x) => FL.sel.has(x.id) && x.can && x.can.change);
  let ok = 0; const fails = [], done = [];
  for (const it of picked) { try { await api('DELETE', '/api/files/node/' + it.id); ok++; done.push(it.id); } catch (e) { fails.push(it.name + ': ' + e.message); } }
  FL.sel = new Set(); toast(ok + ' moved to the recycle bin.' + (fails.length ? ' ' + fails.length + ' couldn’t be: ' + fails[0] : ''), done.length ? undoBin(done) : null); reload();
};

// ---------- the viewer: a floating window over the list ----------
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|log|json|xml|yml|yaml|ini|conf|cfg|html?|css|sql|php|py|rb|go|java|c|h|cpp|ts|sh|ps1|bat|vbs|env)$/i;
const kindOf = (it) => (/^image\//.test(it.mime) ? 'image' : it.mime === 'application/pdf' ? 'pdf' : /^video\//.test(it.mime) ? 'video' : /^audio\//.test(it.mime) ? 'audio' : /\.(docx|odt)$/i.test(it.name) ? 'docx' : /\.xlsx$/i.test(it.name) ? 'xlsx' : /\.(csv|tsv)$/i.test(it.name) ? 'sheet' : /\.(md|markdown)$/i.test(it.name) ? 'md' : it.mime === 'text/plain' || TEXT_EXT.test(it.name) ? 'text' : 'other');
const canPreview = (it) => it.kind === 'file' && kindOf(it) !== 'other';
const V = { id: null, big: false };
// clicking a file opens the preview when there is one; anything else just downloads
ACT.flView = (el, e) => {
  if (e) e.preventDefault();
  if (FL.selecting) { const c = document.querySelector('.flsel[data-id="' + el.dataset.id + '"]'); if (c) { c.checked = !c.checked; CHANGE.flSel(c); } return; }
  const it = FL.d.items.find((x) => x.id === +el.dataset.id); if (!it) return;
  if (canPreview(it)) openViewer(it.id); else location.href = '/api/files/node/' + it.id + '/download';
};
function viewList() { return FL.d.items.filter(canPreview); }
async function openViewer(id) {
  const it = FL.d.items.find((x) => x.id === id); if (!it) return;
  V.id = id;
  let box = $('#flViewer'); if (!box) { box = document.createElement('div'); box.id = 'flViewer'; box.className = 'flview-ov'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); document.body.appendChild(box); document.addEventListener('keydown', viewerKeys, true); }
  const list = viewList(), i = list.findIndex((x) => x.id === id), k = kindOf(it), src = '/api/files/node/' + it.id + '/download?inline=1';
  box.innerHTML = '<div class="flview' + (V.big ? ' big' : '') + '"><header class="flvhead"><span class="flico">' + ICON(it) + '</span><b class="flvname" title="' + esc(it.name) + '">' + esc(it.name) + '</b><span class="sub">' + size(it.size) + '</span>' +
    '<span class="flvbtns">' + (list.length > 1 ? '<button class="btn sm" data-act="flvPrev" title="Previous (←)" aria-label="Previous"' + (i <= 0 ? ' disabled' : '') + '>‹</button><button class="btn sm" data-act="flvNext" title="Next (→)" aria-label="Next"' + (i >= list.length - 1 ? ' disabled' : '') + '>›</button>' : '') +
      '<a class="btn sm" href="' + src + '" target="_blank" rel="noopener">Open in a new tab</a><a class="btn sm" href="/api/files/node/' + it.id + '/download">Download</a>' +
      '<button class="btn sm" data-act="flvBig" title="Bigger or smaller" aria-label="Bigger or smaller">' + (V.big ? ic('shrink') : ic('expand')) + '</button><button class="btn sm" data-act="flvClose" aria-label="Close">✕</button></span></header><div class="flvbody" id="flvBody"><p class="sub" style="padding:20px">Opening…</p></div></div>';
  box.onclick = (e) => { if (e.target === box) ACT.flvClose(); };
  previewInto($('#flvBody'), it, null, () => V.id === id);
}
// a file's preview (or an earlier version's, with ver) inside body; alive() says the window still wants it
async function previewInto(body, it, ver, alive) {
  const k = kindOf(it), q = ver ? '?version=' + ver : '', src = '/api/files/node/' + it.id + '/download' + (q ? q + '&' : '?') + 'inline=1', raw = '/api/files/node/' + it.id + '/download' + q;
  if (k === 'image') body.innerHTML = '<div class="flvimg"><img src="' + src + '" alt="' + esc(it.name) + '"></div>';
  else if (k === 'pdf') body.innerHTML = '<iframe class="flvpdf" src="' + src + '" title="' + esc(it.name) + '"></iframe>';
  else if (k === 'video') body.innerHTML = '<video class="flvmedia" src="' + src + '" controls' + (ver ? '' : ' autoplay') + '></video>';
  else if (k === 'audio') body.innerHTML = '<div class="flvaudio"><audio src="' + src + '" controls' + (ver ? '' : ' autoplay') + '></audio></div>';
  else if (k === 'text' || k === 'md' || k === 'sheet') {
    if (it.size > 5 * 1024 * 1024) { body.innerHTML = '<p class="sub" style="padding:20px">This file is too big to show here. Download it instead.</p>'; return; }
    const r = await fetch(raw); const txt = await r.text(); if (!alive()) return;
    if (k === 'md') body.innerHTML = '<div class="flvdoc rich mdprev">' + md(txt) + '</div>';
    else if (k === 'sheet') body.innerHTML = sheetHtml(parseCsv(txt, /\.tsv$/i.test(it.name) || (!txt.includes(',') && txt.includes('\t')) ? '\t' : ','));
    else body.innerHTML = '<pre class="flvtext">' + esc(txt) + '</pre>';
  } else if (k === 'xlsx') {
    try { const buf = await (await fetch(raw)).arrayBuffer(); if (!alive()) return; const book = await readXlsx(buf); if (body.id === 'flvBody') { V.book = book; V.sheet = 0; paintBook(); } else body.innerHTML = sheetHtml(book[0].rows); }
    catch (e) { body.innerHTML = '<p class="sub" style="padding:20px">This spreadsheet couldn’t be shown (' + esc(e.message) + '). Download it to open it in Excel.</p>'; }
  } else if (k === 'docx') {
    try { const buf = await (await fetch(raw)).arrayBuffer(); if (!alive()) return; await needJs('noteimport'); const html = window.CDDOCX ? await window.CDDOCX(buf) : ''; body.innerHTML = '<p class="flvnote">A preview of the document. To change it, download it and open it in Word or LibreOffice.</p><div class="flvdoc rich">' + (html || '<p class="sub">This document is empty.</p>') + '</div>'; }
    catch { body.innerHTML = '<p class="sub" style="padding:20px">This document couldn’t be shown. Download it to open it in Word or LibreOffice.</p>'; }
  } else body.innerHTML = '<div class="flvnone"><span class="flbig">' + ICON(it) + '</span><p>There’s no preview for this kind of file.</p><a class="btn primary" href="/api/files/node/' + it.id + '/download">Download it</a></div>';
}
function viewerKeys(e) {
  if (!$('#flViewer')) return;
  if (e.key === 'Escape') { e.stopPropagation(); ACT.flvClose(); }
  else if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
}
const step = (n) => { const list = viewList(), i = list.findIndex((x) => x.id === V.id), nx = list[i + n]; if (nx) openViewer(nx.id); };
ACT.flvPrev = () => step(-1); ACT.flvNext = () => step(1);
ACT.flvBig = () => { V.big = !V.big; const w = document.querySelector('.flview'); if (w) w.classList.toggle('big', V.big); };
ACT.flvClose = () => {
  const box = $('#flViewer'); if (box) box.remove(); document.removeEventListener('keydown', viewerKeys, true); V.id = null; V.cmp = null;
};
// ---------- spreadsheets: CSV, TSV and .xlsx, shown read-only ----------
function parseCsv(text, d) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"' && f === '') q = true; else if (c === d) { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.slice(0, 5000);
}
const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
function sheetHtml(rows) {
  const w = Math.max(1, ...rows.map((r) => r.length)), shown = rows.slice(0, 2000);
  if (!rows.length) return '<p class="sub" style="padding:20px">This spreadsheet is empty.</p>';
  return '<div class="flvsheet"><table class="flvgrid"><thead><tr><th></th>' + Array.from({ length: w }, (_, i) => '<th>' + colName(i) + '</th>').join('') + '</tr></thead><tbody>' +
    shown.map((r, ri) => '<tr><th>' + (ri + 1) + '</th>' + Array.from({ length: w }, (_, ci) => '<td>' + esc(r[ci] == null ? '' : String(r[ci])) + '</td>').join('') + '</tr>').join('') + '</tbody></table>' +
    (rows.length > shown.length ? '<p class="sub" style="padding:8px">Showing the first 2,000 rows of ' + rows.length.toLocaleString() + '.</p>' : '') + '</div>';
}
// .xlsx: every sheet's values (what Excel last calculated), read in the browser; changes are made in Excel
async function readXlsx(buf) {
  await needJs('noteimport'); const z = await window.CDUNZIP(buf), dom = (t) => new DOMParser().parseFromString(t || '', 'application/xml'), all = (d, tag) => [...d.getElementsByTagNameNS('*', tag)];
  const shared = all(dom(await z.read('xl/sharedStrings.xml', true)), 'si').map((si) => all(si, 't').map((t) => t.textContent).join(''));
  const rels = {}; all(dom(await z.read('xl/_rels/workbook.xml.rels', true)), 'Relationship').forEach((r) => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
  const sheets = all(dom(await z.read('xl/workbook.xml', true)), 'sheet').slice(0, 30);
  if (!sheets.length) throw new Error('no sheets found');
  const out = [];
  for (const sh of sheets) {
    const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'), t = (rels[rid] || '').replace(/^\/?(xl\/)?/, 'xl/');
    const doc = dom(await z.read(t, true)), rows = [];
    for (const row of all(doc, 'row').slice(0, 2000)) {
      const ri = (+row.getAttribute('r') || rows.length + 1) - 1, r = rows[ri] = rows[ri] || [];
      for (const c of all(row, 'c')) {
        const ref = c.getAttribute('r') || '', letters = ref.replace(/\d+/g, ''); let ci = 0; for (const ch of letters) ci = ci * 26 + ch.charCodeAt(0) - 64; ci = ci ? ci - 1 : r.length;
        const type = c.getAttribute('t'), v = (all(c, 'v')[0] || {}).textContent;
        r[ci] = type === 's' ? shared[+v] || '' : type === 'inlineStr' ? all(c, 't').map((x) => x.textContent).join('') : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v == null ? '' : v;
        if (ci > 200) break;
      }
    }
    for (let i = 0; i < rows.length; i++) rows[i] = rows[i] || [];
    out.push({ name: sh.getAttribute('name') || 'Sheet', rows });
  }
  return out;
}
function paintBook() {
  const B = V.book, body = $('#flvBody'); if (!body) return;
  body.innerHTML = '<p class="flvnote">Values as Excel last saved them; dates may show as numbers. To change it, download it and open it in Excel.</p>' +
    (B.length > 1 ? '<div class="flvtabs">' + B.map((s, i) => '<button class="' + (i === V.sheet ? 'on' : '') + '" data-act="xlSheet" data-i="' + i + '">' + esc(s.name) + '</button>').join('') + '</div>' : '') + sheetHtml(B[V.sheet].rows);
}
ACT.xlSheet = (el) => { V.sheet = +el.dataset.i; paintBook(); };
ACT.flPin = async (el) => { await api('POST', '/api/files/node/' + el.dataset.id + '/pin', { on: !!el.dataset.on }); toast(el.dataset.on ? 'Pinned to the top of the ' + (FL.d.space.kind === 'dept' ? 'department notes.' : FL.d.space.kind === 'lead' ? 'Leadership notes.' : 'team notes.') : 'Unpinned.'); reload(); };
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
  if (s.kind === 'user') return it.people ? '<span class="flbadge">' + ic('users') + ' Shared with ' + it.people + '</span>' : '';
  const v = it.view === 'managers' ? (s.kind === 'team' ? ic('lock') + ' Managers only' : ic('lock') + ' Department managers') : it.view === 'people' ? ic('lock') + ' ' + (it.people || 0) + (it.people === 1 ? ' person' : ' people') : it.view === 'team' ? (s.kind === 'team' ? ic('users') + ' Whole team' : s.kind === 'lead' ? ic('users') + ' All the managers' : ic('users') + ' Whole department') : '';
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
  const viewName = (v) => (v === 'managers' ? (A.kind === 'team' ? 'managers only' : 'the department’s managers') : v === 'people' ? 'chosen people' : A.kind === 'lead' ? 'all the department’s managers' : 'everyone in the ' + where);
  const people = A.options.length ? '<div class="checklist flppl">' + A.options.map((o) => '<label><input type="checkbox" name="p" value="' + o.id + '"' + (on.has(o.id) ? ' checked' : '') + '> <span style="flex:1">' + esc(o.name) + '</span>' +
      (mine ? '<select name="can' + o.id + '" style="height:30px"><option value="view">Can look</option><option value="edit"' + (on.get(o.id) === 'edit' ? ' selected' : '') + '>Can change</option></select>' : '') + '</label>').join('') + '</div>'
    : '<p class="sub">' + (mine ? 'Nobody you work with to share with yet.' : 'Nobody to choose yet.') + '</p>';
  if (mine) return modal('<h2>Share “' + esc(A.item.name) + '”</h2><p class="sub">Pick people you work with. They’ll find it under Files › <b>Shared with me</b>. Only signed-in people you choose can open it; there are no public links.</p><form data-form="flAccess" data-id="' + A.item.id + '" data-kind="user">' + people +
    '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>', true);
  const radio = (name, v, label, cur) => '<label class="nicb"><input type="radio" name="' + name + '" value="' + v + '"' + (cur === v ? ' checked' : '') + '> ' + label + '</label>';
  modal('<h2>Who can see “' + esc(A.item.name) + '”</h2><p class="sub">Folders inside follow this one unless they have their own setting. ' + (A.kind === 'team' ? 'You and the director always see everything.' : 'You always see everything.') + '</p><form data-form="flAccess" data-id="' + A.item.id + '" data-kind="' + A.kind + '">' +
    '<fieldset class="flfs"><legend>Who can see it</legend>' + radio('view', '', 'Same as the folder it’s in (' + viewName(A.inherited.view) + ')', A.view || '') + radio('view', 'team', A.kind === 'lead' ? 'All the department’s managers' : 'Everyone in the ' + where, A.view) + (A.kind === 'lead' ? '' : radio('view', 'managers', A.kind === 'team' ? 'Managers only' : 'The department’s managers', A.view)) + radio('view', 'people', 'Chosen people', A.view) +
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
// moving to the recycle bin can be taken back right away: Undo restores it
const undoBin = (ids) => ({ label: 'Undo', fn: async () => { for (const id of ids) { try { await api('POST', '/api/files/node/' + id + '/restore'); } catch {} } toast('Put back.'); reload(); } });
ACT.flDelete = async (el) => { const it = item(el.dataset.id); await api('DELETE', '/api/files/node/' + it.id); toast('“' + it.name + '” moved to the recycle bin.', undoBin([it.id])); reload(); };
ACT.flRestore = async (el) => { const r = await api('POST', '/api/files/node/' + el.dataset.id + '/restore'); toast(r.movedToTop ? 'Restored to the top folder (its folder was deleted).' : 'Restored.'); reload(); };
ACT.flPurge = async (el) => { if (!(await ask('Delete this for good? This can’t be undone.', 'Delete for good', true))) return; await api('DELETE', '/api/files/node/' + el.dataset.id + '/purge'); reload(); };
ACT.flEmpty = async () => { if (!(await ask('Empty the recycle bin? Everything in it is deleted for good. This can’t be undone.', 'Empty the recycle bin', true))) return; await api('POST', '/api/files/space/' + FL.sp + '/bin/empty'); toast('Recycle bin emptied.'); reload(); };
ACT.flFree = () => modal('<h2>Free up space</h2><p class="sub">Deleted files and earlier versions of files count toward the limit until they’re gone.</p><div class="acts" style="justify-content:flex-start;flex-wrap:wrap"><a class="btn" href="' + hashFor(FL.sp, null, true) + '" data-act="closeModal">Open the recycle bin</a><button class="btn danger" data-act="flClearVersions">Remove every earlier version</button></div><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
ACT.flClearVersions = async () => { if (!(await ask('Remove every earlier version of every file here? The current files stay. This can’t be undone.', 'Remove earlier versions', true))) return; const r = await api('POST', '/api/files/space/' + FL.sp + '/versions/clear'); closeModal(); toast(r.removed + (r.removed === 1 ? ' earlier version' : ' earlier versions') + ' removed.'); reload(); };
ACT.flVersions = async (el) => {
  const id = +el.dataset.id, it = item(id), v = await api('GET', '/api/files/node/' + id + '/versions');
  modal('<h2>Versions of “' + esc(it.name) + '”</h2><p class="sub">Uploading a file with the same name keeps the old one here. The last ' + v.keep.count + ', and anything from the last ' + v.keep.days + ' days, are kept.</p>' +
    '<table class="fltable"><tbody><tr><td><b>Current</b></td><td class="sub">' + size(v.current.size) + '</td><td class="sub">' + when(v.current.at) + (v.current.by ? ' · ' + esc(v.current.by) : '') + '</td><td></td></tr>' +
    v.versions.map((x) => '<tr><td>Earlier</td><td class="sub">' + size(x.size) + '</td><td class="sub">' + when(x.at) + (x.by ? ' · ' + esc(x.by) : '') + '</td><td class="flacts">' + (canPreview(it) ? '<button class="btn sm" data-act="flCompare" data-id="' + id + '" data-v="' + x.id + '" data-at="' + x.at + '">Compare</button>' : '') + '<a class="btn sm" href="/api/files/node/' + id + '/download?version=' + x.id + '">Download</a>' + (it.can.change ? '<button class="btn sm" data-act="flVerRestore" data-id="' + id + '" data-v="' + x.id + '">Restore</button>' : '') + '</td></tr>').join('') + '</tbody></table>' +
    '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>', true);
};
// an earlier version next to the current one; text, Markdown and CSV show what changed, line by line
ACT.flCompare = async (el) => {
  const it = item(el.dataset.id), ver = +el.dataset.v, k = kindOf(it); closeModal(); if (!it) return;
  V.id = -1; const tok = {}; V.cmp = tok; const alive = () => V.cmp === tok && !!$('#flViewer');
  let box = $('#flViewer'); if (!box) { box = document.createElement('div'); box.id = 'flViewer'; box.className = 'flview-ov'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); document.body.appendChild(box); document.addEventListener('keydown', viewerKeys, true); }
  box.innerHTML = '<div class="flview big"><header class="flvhead"><span class="flico">' + ICON(it) + '</span><b class="flvname">' + esc(it.name) + '</b><span class="sub">Earlier version and current</span><span class="flvbtns"><button class="btn sm" data-act="flvClose" aria-label="Close">✕</button></span></header>' +
    '<div class="flcmp"><div class="flcmpcol"><div class="flcmph">Earlier · ' + when(+el.dataset.at) + '</div><div class="flvbody" id="cmpA"><p class="sub" style="padding:20px">Opening…</p></div></div>' +
    '<div class="flcmpcol"><div class="flcmph">Current · ' + when(it.updated_at) + '</div><div class="flvbody" id="cmpB"><p class="sub" style="padding:20px">Opening…</p></div></div></div></div>';
  box.onclick = (e) => { if (e.target === box) ACT.flvClose(); };
  const A = $('#cmpA'), B = $('#cmpB');
  if (['text', 'md', 'sheet'].includes(k) && it.size <= 2 * 1024 * 1024) {
    const [a, b] = await Promise.all([fetch('/api/files/node/' + it.id + '/download?version=' + ver).then((r) => r.text()), fetch('/api/files/node/' + it.id + '/download').then((r) => r.text())]); if (!alive()) return;
    const d = lineDiff(a.split(/\r?\n/), b.split(/\r?\n/)), n = d.filter((x) => x.t !== '=').length;
    const side = (want) => '<pre class="flvtext fldiff">' + d.map((x) => (x.t === '=' || x.t === want ? '<span class="' + (x.t === '=' ? '' : want === '-' ? 'del' : 'add') + '">' + (esc(x.s) || ' ') + '</span>' : '<span class="gap"> </span>')).join('') + '</pre>';
    A.innerHTML = side('-'); B.innerHTML = side('+');
    box.querySelector('.flvhead .sub').textContent = n ? n + ' line' + (n === 1 ? '' : 's') + ' changed (removed on the left, added on the right)' : 'No differences';
    [A, B].forEach((p, i) => p.addEventListener('scroll', () => { const o = i ? A : B; if (Math.abs(o.scrollTop - p.scrollTop) > 2) o.scrollTop = p.scrollTop; }));   // scroll together
  } else { previewInto(A, it, ver, alive); previewInto(B, it, null, alive); }
};
// a simple line diff (longest common subsequence), enough for notes, lists and CSVs; huge files just show side by side
function lineDiff(a, b) {
  if (a.length * b.length > 4e6) return a.map((s) => ({ t: '-', s })).concat(b.map((s) => ({ t: '+', s })));
  const m = a.length, n = b.length, L = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < m && j < n) { if (a[i] === b[j]) { out.push({ t: '=', s: a[i] }); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: '-', s: a[i++] }); else out.push({ t: '+', s: b[j++] }); }
  while (i < m) out.push({ t: '-', s: a[i++] }); while (j < n) out.push({ t: '+', s: b[j++] });
  return out;
}
ACT.flVerRestore = async (el) => { await api('POST', '/api/files/node/' + el.dataset.id + '/versions/' + el.dataset.v + '/restore'); closeModal(); toast('Restored. The version you replaced is kept too.'); reload(); };

// the ⋯ menu on a row: one open at a time; any click elsewhere (or Esc) closes it
const closeMenus = (except) => document.querySelectorAll('.flmpop:not([hidden])').forEach((p) => { if (p !== except) { p.hidden = true; p.previousElementSibling.setAttribute('aria-expanded', 'false'); } });
ACT.flMenu = (el) => { const pop = el.nextElementSibling, open = pop.hidden; closeMenus(pop); pop.hidden = !open; el.setAttribute('aria-expanded', String(open)); if (open) { const r = el.getBoundingClientRect(); pop.classList.toggle('up', r.bottom + 260 > window.innerHeight); } };
document.addEventListener('click', (e) => { if (e.target.closest && (e.target.closest('.flmbtn') || e.target.closest('label.flmi'))) return; closeMenus(); }, true);   // an upload choice closes it once files are picked
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });
// ---------- moving by dragging: one item, or everything selected when a selected one is dragged ----------
const DRAG_T = 'application/x-crewdesk-files';
let dragIds = null;
document.addEventListener('dragstart', (e) => {
  const el = e.target.closest && e.target.closest('[data-drag]'); if (!el || !FL.d) return;
  const id = +el.dataset.drag; dragIds = FL.sel.has(id) && FL.sel.size > 1 ? [...FL.sel] : [id];
  e.dataTransfer.setData(DRAG_T, dragIds.join(',')); e.dataTransfer.effectAllowed = 'move';
  const n = dragIds.length; if (n > 1) { const g = document.createElement('div'); g.className = 'fldragghost'; g.textContent = 'Moving ' + n + ' items'; document.body.appendChild(g); e.dataTransfer.setDragImage(g, 12, 12); setTimeout(() => g.remove(), 0); }
  document.body.classList.add('fldragging');
});
document.addEventListener('dragend', () => { dragIds = null; document.body.classList.remove('fldragging'); document.querySelectorAll('.fldropto').forEach((x) => x.classList.remove('fldropto')); });
const dropTarget = (e) => { if (!dragIds || ![...e.dataTransfer.types].includes(DRAG_T)) return null; const t = e.target.closest && e.target.closest('[data-drop]'); if (!t) return null; const to = t.dataset.drop ? +t.dataset.drop : null; return dragIds.includes(to) ? null : { t, to }; };
document.addEventListener('dragover', (e) => { const x = dropTarget(e); if (!x) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; document.querySelectorAll('.fldropto').forEach((y) => { if (y !== x.t) y.classList.remove('fldropto'); }); x.t.classList.add('fldropto'); });
document.addEventListener('dragleave', (e) => { const t = e.target.closest && e.target.closest('.fldropto'); if (t && !t.contains(e.relatedTarget)) t.classList.remove('fldropto'); });
document.addEventListener('drop', async (e) => {
  const x = dropTarget(e); if (!x) return; e.preventDefault(); e.stopPropagation();
  const ids = dragIds.slice(), cur = FL.folder || null; dragIds = null; x.t.classList.remove('fldropto');
  if (x.to === cur) return;
  let ok = 0; const errs = [];
  for (const id of ids) { const it = item(id); if (!it) continue; if ((it.parent || null) === x.to) continue; try { await api('PATCH', '/api/files/node/' + id, { parent: x.to }); ok++; } catch (err) { errs.push(it.name + ': ' + err.message); } }
  const where = x.to ? '“' + (x.t.textContent || 'the folder').trim() + '”' : 'the top folder';
  if (ok) toast('Moved ' + (ok === 1 ? '1 item' : ok + ' items') + ' to ' + where + '.' + (errs.length ? ' ' + errs.length + ' couldn’t be moved: ' + errs[0] : ''));
  else if (errs.length) toast(errs[0]);
  FL.sel = new Set(); reload();
}, true);
// ---------- uploading: picked files, a picked folder, or anything dropped (folders keep their shape) ----------
CHANGE.flPick = (el) => { closeMenus(); const list = [...el.files].map((f) => ({ file: f, path: (f.webkitRelativePath || '').split('/').slice(0, -1).join('/') })); el.value = ''; enqueue(list); };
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

window.CDFILES = { viewFiles, openAfter: null };
})();
