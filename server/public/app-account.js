'use strict';
// Account: password, two-step sign-in, personalization, my own backups, single sign-on link, connected calendars.
// Part of the front end; shares names with the other app*.js files (see app.js).
// ---------- my account ----------
// ---------- profile picture: optional; shown instead of your initials, to everyone signed in ----------
function photoBox() {
  const has = !!photoOf(S.me.name, S.me.id);
  return '<div class="phrow">' + av(S.me.name, 'xl', S.me.id) + '<div><h2>Profile picture</h2><p class="sub" style="font-size:13px;margin:4px 0 10px">' + (has ? 'People see your picture next to your name around CrewDesk.' : 'Optional. Without one, people see your initials.') + '</p>' +
    '<div class="row" style="gap:8px"><label class="btn sm">' + (has ? 'Change picture' : 'Add a picture') + '<input type="file" accept="image/png,image/jpeg,image/webp" data-change="photoPick" hidden></label>' + (has ? '<button class="btn sm danger" data-act="photoDel">Remove</button>' : '') + '</div></div></div>';
}
// the picture is cropped to a square and shrunk in the browser before it's sent (a small WebP)
CHANGE.photoPick = async (el) => {
  const f = el.files && el.files[0]; if (!f) return;
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('That file isn’t a picture CrewDesk can read.')); i.src = URL.createObjectURL(f); });
    const n = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = c.height = 256;
    c.getContext('2d').drawImage(img, (img.naturalWidth - n) / 2, (img.naturalHeight - n) / 2, n, n, 0, 0, 256, 256); URL.revokeObjectURL(img.src);
    let data = c.toDataURL('image/webp', 0.85); if (!/^data:image\/webp/.test(data)) data = c.toDataURL('image/jpeg', 0.85);
    await api('PUT', '/api/me/photo', { data }); await loadPhotos(); toast('Picture saved.'); route();
  } catch (e) { toast(e.message); }
};
ACT.photoDel = async () => { await api('DELETE', '/api/me/photo'); await loadPhotos(); toast('Picture removed. People see your initials.'); route(); };
// Account, in tabs: Profile (picture, birthday, your own modules, your data) · Sign-in & security · Look · Calendars
const ACC_TABS = [['', 'Profile'], ['security', 'Sign-in & security'], ['look', 'Look'], ['calendars', 'Calendars']];
async function viewAccount(tab) {
  const pw = S.me.hasPassword, T = ACC_TABS.some((x) => x[0] === (tab || '')) ? tab || '' : '';
  const tabs = '<div class="tabs" role="tablist">' + ACC_TABS.map(([k, l]) => '<a role="tab" class="' + (T === k ? 'on' : '') + '" href="#/account' + (k ? '/' + k : '') + '">' + l + '</a>').join('') + '</div>';
  const body = T === 'security' ? '<div class="cols"><section class="card pad main" style="max-width:520px"><h2 style="margin-bottom:12px">' + (pw ? 'Change password' : 'Set a password') + '</h2>' +
      (pw ? '' : '<p class="sub" style="font-size:13px;margin:-4px 0 12px">You sign in with single sign-on. A password is optional: it lets you sign in with your username too, for example if single sign-on is down.</p>') +
      '<form data-form="changePw" style="display:flex;flex-direction:column;gap:12px">' +
      (pw ? '<label class="f">Current password<input name="current" type="password" required autocomplete="current-password"></label>' : '') + '<label class="f">New password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label>' +
      '<label class="f">Confirm new password<input name="password2" type="password" required autocomplete="new-password"></label><div class="err"></div><button class="btn primary" type="submit" style="align-self:flex-start">' + (pw ? 'Change password' : 'Set password') + '</button></form>' +
      (pw ? '<p class="sub" style="font-size:13px;margin-top:12px">Changing your password signs you out on your other devices.</p>' : '') + '</section>' +
    '<section class="card pad aside" id="tfaBox">' + tfaBox() + '</section></div>' +
    '<section class="card pad" id="sessBox"></section>' +
    (isAdmin() ? '<section class="card pad" id="recBox"></section>' : '') +
    '<section class="card pad" id="ssoBox" hidden></section>'
    : T === 'look' ? '<section class="card pad" id="lookBox"></section>'
    : T === 'calendars' ? '<section class="card pad" id="extBox" hidden></section>' +
      '<section class="card pad"><h2>Your CrewDesk calendar in another app</h2><p class="sub" style="margin:4px 0 0">To see your CrewDesk events in Outlook, on your phone or in another calendar app, open <a href="#/calendar">Calendar</a> and click <b>Connect a calendar app</b>.</p></section>'
    : '<section class="card pad" id="photoBox">' + photoBox() + '</section>' +
      (isAdmin() ? '' : '<section class="card pad" id="bdayBox"></section>') +
      (S.nav.filesOn && !isAdmin() ? '<section class="card pad" id="myModBox"></section>' : '') +
      '<section class="card pad" id="dataBox"></section>';
  shell('account', '<h1>Account' + helpLink('password') + '</h1><p class="sub">Signed in as <b>' + esc(S.me.username) + '</b>.</p>' + tabs + body);
  sessPaint(); lookPaint(); ssoPaint(); extPaint(); dataPaint(); myModPaint(); recPaint(); if (window.CDCARDS) window.CDCARDS.bdayPaint();
}
// Account › Modules: the personal ones (My files)
async function myModPaint() {
  const box = $('#myModBox'); if (!box) return;
  const fl = await api('GET', '/api/files').catch(() => ({ on: false })); if (!fl.on || !fl.me) { box.remove(); return; }
  const on = !!fl.me.id;
  box.innerHTML = '<h2>Modules</h2><p class="sub" style="font-size:13px;margin:2px 0 12px">Extra features just for you.</p><div class="lookrows"><div class="lookrow"><div><b>My files</b><p class="sub">Your own private folders and files, ' + (on ? fileSize(fl.me.used) + ' used of ' + fileSize(fl.me.quota) : fileSize(fl.me.quota)) + '. Only you can see them. Turning it off hides them and keeps everything.</p></div><label class="lookcb"><input type="checkbox" data-change="myFiles"' + (on ? ' checked' : '') + ' aria-label="My files"></label></div></div>';
}
const fileSize = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1) + ' GB' : n >= 1024 ** 2 ? Math.round(n / 1024 ** 2) + ' MB' : n > 0 ? Math.max(1, Math.round(n / 1024)) + ' KB' : 'nothing');
CHANGE.myFiles = async (el) => { try { await api('POST', '/api/files/me/enable', { on: el.checked }); await loadNav(); route(); toast(el.checked ? 'My files is on. Find it in the sidebar under Modules.' : 'My files is off. Everything in it is kept.'); } catch (e) { el.checked = !el.checked; toast(e.message); } };
// ---------- personalization: color scheme, color theme, text size, colorblind-friendly status colors ----------
// The account keeps the choice; theme.js keeps a copy in the browser so the first paint is right.
// Theme ids match PALETTES in server.js and the color themes in app.css. sw = [light accent, dark accent, sidebar].
const PALETTES = [['crewdesk', 'CrewDesk', '#2F5BEA', '#7B96FF', '#0F172A'], ['ocean', 'Ocean', '#0369A1', '#38BDF8', '#0B1E2D'], ['lagoon', 'Lagoon', '#0F766E', '#2DD4BF', '#0A1F1E'],
  ['grove', 'Grove', '#15803D', '#4ADE80', '#0D1F14'], ['ember', 'Ember', '#C2410C', '#FB923C', '#1F130D'], ['iris', 'Iris', '#6D28D9', '#A78BFA', '#1A1230'],
  ['orchid', 'Orchid', '#BE185D', '#F472B6', '#22101A'], ['slate', 'Slate', '#334155', '#CBD5E1', '#18181B'],
  ['aurora', 'Aurora', '#0E7490', '#22D3EE', '#0B1426'], ['sunset', 'Sunset', '#BE123C', '#FB7185', '#24111A']];
const TEXT_SIZES = [[90, 'Smaller'], [100, 'Standard'], [110, 'Larger'], [125, 'Largest']];
// what the account says, with anything unset falling back to CrewDesk Light
const myLook = () => { const p = (S.me && S.me.prefs) || {}; return { scheme: p.scheme || 'light', palette: p.palette || null, size: p.size || 100, cb: !!p.cb, density: p.density || null, nav: p.nav || null }; };
const applyLook = () => { if (window.AT_THEME) AT_THEME.use(myLook()); };
async function saveLook(change) {
  const before = S.me.prefs; S.me.prefs = Object.assign({}, S.me.prefs, myLook(), change); applyLook(); lookPaint(); refreshThemeBtns();
  try { S.me.prefs = (await api('PUT', '/api/me/prefs', change)).prefs; } catch (e) { S.me.prefs = before; applyLook(); lookPaint(); refreshThemeBtns(); toast(e.message); }
}
const swatch = (p) => ['lt', 'dk'].map((m, i) => '<span class="pwin ' + m + ' ' + p[0] + '" style="--a:' + p[2 + i] + ';--n:' + p[4] + '"><i></i><span><b></b><u></u><s></s></span></span>').reduce((a, b) => a + b, '<span class="pswatch">') + '</span>';
function lookPaint() {
  const box = $('#lookBox'); if (!box) return;
  const L = myLook(), cur = L.palette || 'crewdesk';
  const sch = (k, label, pic) => '<button class="schpick' + (L.scheme === k ? ' on' : '') + '" data-act="lookScheme" data-v="' + k + '" aria-pressed="' + (L.scheme === k) + '"><span class="schpic ' + pic + '"><i></i><b></b></span><span>' + label + '</span></button>';
  box.innerHTML = '<h2>Personalization</h2><p class="sub" style="font-size:13px;margin:2px 0 14px">Choose how CrewDesk looks for you, on every device you sign in on.</p>' +
    '<h3 class="lookh">Color scheme</h3><div class="schrow">' + sch('system', 'System', 'sys') + sch('light', 'Light', 'lt') + sch('dark', 'Dark', 'dk') + '</div>' +
    '<h3 class="lookh">Theme</h3><div class="palgrid">' + PALETTES.map((p) => '<button class="palpick' + (p[0] === cur ? ' on' : '') + '" data-act="lookPalette" data-v="' + p[0] + '" aria-pressed="' + (p[0] === cur) + '">' + swatch(p) + '<span>' + p[1] + (p[0] === 'crewdesk' ? '<em>Default</em>' : '') + '</span></button>').join('') + '</div>' +
    '<h3 class="lookh">Readability</h3><div class="lookrows">' +
      '<div class="lookrow"><div><b>Compact layout</b><p class="sub">Tighter spacing, so more rows fit on the screen. Good for big teams.</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="lookDensity"' + (L.density === 'compact' ? ' checked' : '') + ' aria-label="Compact layout"></label></div>' +
      '<div class="lookrow"><div><b>Three columns on Home</b><p class="sub">On very wide screens, Home shows three cards across. A full-width card takes two of the three. Edit layout still works on two columns.</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="lookHome3"' + (S.me.prefs && S.me.prefs.home3 ? ' checked' : '') + ' aria-label="Three columns on Home"></label></div>' +
      '<div class="lookrow"><div><b>Text size</b><p class="sub">Makes text and spacing larger or smaller everywhere.</p></div><select data-change="lookSize" aria-label="Text size">' + TEXT_SIZES.map((t) => '<option value="' + t[0] + '"' + (t[0] === L.size ? ' selected' : '') + '>' + t[1] + ' (' + t[0] + '%)</option>').join('') + '</select></div>' +
      (S.me.fest ? '<div class="lookrow"><div><b>Holiday touches</b><p class="sub">Around major holidays, a hat on the logo and a little decoration in the sidebar and on Home, for 3 days before and after. The holidays follow your time zone’s country.</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="lookFest"' + (S.me.prefs && S.me.prefs.nofest ? '' : ' checked') + ' aria-label="Holiday touches"></label></div>' : '') +
      '<div class="lookrow"><div><b>Colorblind-friendly status colors</b><p class="sub">Shows on-track and over-the-line in blue and orange instead of green and red.</p></div><label class="lookcb"><span class="cbdots"><i style="background:#0072B2"></i><i style="background:#E69F00"></i></span><input type="checkbox" data-change="lookCb"' + (L.cb ? ' checked' : '') + ' aria-label="Colorblind-friendly status colors"></label></div>' +
    '</div>' + tzRow() + '<div style="margin-top:16px"><button class="btn sm" data-act="lookReset">Restore defaults</button></div>';
}
// your time zone: schedules (and anything else that shows times for you) use it; Automatic follows the device you're on
function tzRow() {
  const Z = window.CDSCHED; if (!Z) return '';
  const p = (S.me && S.me.prefs) || {}, dev = Z.DEVICE_TZ;
  return '<h3 class="lookh">Time zone</h3><div class="lookrows"><div class="lookrow"><div><b>Your time zone</b><p class="sub">Your calendar and work schedule show in this time zone, and new events are made in it. Automatic uses the time zone of the device you’re on.</p></div><select data-change="lookTz" aria-label="Time zone" style="max-width:260px">' +
    '<option value=""' + (p.tz ? '' : ' selected') + '>Automatic' + (dev ? ': ' + esc(Z.tzName(dev)) : '') + '</option>' + Z.tzOptions(p.tz || '') + '</select></div></div>';
}
CHANGE.lookTz = (el) => saveLook({ tz: el.value || null });
ACT.lookScheme = (el) => saveLook({ scheme: el.dataset.v });
ACT.lookPalette = (el) => saveLook({ palette: el.dataset.v === 'crewdesk' ? null : el.dataset.v });
CHANGE.lookSize = (el) => saveLook({ size: +el.value });
CHANGE.lookCb = (el) => saveLook({ cb: el.checked });
CHANGE.lookHome3 = (el) => saveLook({ home3: el.checked });
CHANGE.lookFest = async (el) => { await saveLook({ fest: el.checked }); if (window.CDFEST) window.CDFEST.apply(); };
CHANGE.lookDensity = (el) => saveLook({ density: el.checked ? 'compact' : null });
ACT.lookReset = async () => { await saveLook({ scheme: 'light', palette: null, size: 100, cb: false, density: null, home3: false, fest: true }); if (window.CDFEST) window.CDFEST.apply(); };
// ---------- backup & restore: my own things, and (for managers) a whole team ----------
async function dataPaint() {
  const box = $('#dataBox'); if (!box) return;
  const T = isAdmin() || isDir() ? { teams: [] } : await api('GET', '/api/teams').catch(() => ({ teams: [] }));
  S.dataTeams = T.teams.filter((t) => ['owner', 'edit'].includes(t.level));
  S.dataDepts = isDir() ? (await api('GET', '/api/director').catch(() => ({ departments: [] }))).departments : [];   // a director backs up their whole department
  box.innerHTML = '<details class="databox"><summary><span><b>Backup &amp; restore</b><span class="muted" style="font-size:13px;display:block;font-weight:400">Download a copy of your ' + (S.dataTeams.length ? 'own and your team’s ' : S.dataDepts.length ? 'own and your department’s ' : '') + 'information, or bring a copy back in.</span></span></summary>' +
    '<div class="datarow"><div><b>Your calendar' + (S.me.role === 'agent' ? ', notes and absence entries' : ' and notes') + '</b><p class="sub" style="font-size:13px">Only yours. Calendar files also open in Outlook, Google Calendar and Apple Calendar.</p></div>' +
      '<span class="row" style="gap:8px"><button class="btn sm" data-act="myExport">Download</button><button class="btn sm" data-act="myImport">Import</button></span></div>' +
    (S.dataTeams.length ? '<div class="datarow"><div><b>' + (S.dataTeams.length > 1 ? 'A team' : esc(S.dataTeams[0].name)) + '</b><p class="sub" style="font-size:13px">The roster and attendance, team notes' + (S.me.role === 'manager' ? ' and your 1x1s with the team' : isDir() ? ' and your 1x1s with its manager' : '') + ', pictures included. For moving to a new CrewDesk or getting things back after a mistake.</p></div>' +
      '<span class="row" style="gap:8px">' + (S.dataTeams.length > 1 ? '<select id="dataTeam" style="height:34px" aria-label="Team">' + S.dataTeams.map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '</select>' : '') +
      '<button class="btn sm" data-act="teamExport">Download</button><button class="btn sm" data-act="teamImport">Restore</button></span></div>' : '') +
    (S.dataDepts.length ? '<div class="datarow"><div><b>' + (S.dataDepts.length > 1 ? 'A department' : esc(S.dataDepts[0].name)) + '</b><p class="sub" style="font-size:13px">Every team in the department (rosters and attendance, team notes) and your 1x1s with your managers, pictures included. For moving to a new CrewDesk or getting things back after a mistake.</p></div>' +
      '<span class="row" style="gap:8px">' + (S.dataDepts.length > 1 ? '<select id="dataDept" style="height:34px" aria-label="Department">' + S.dataDepts.map((d) => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('') + '</select>' : '') +
      '<button class="btn sm" data-act="deptExport">Download</button><button class="btn sm" data-act="deptImport">Restore</button></span></div>' : '') +
    '<p class="sub" style="font-size:12px;margin:10px 0 0">Importing only adds what’s missing. It never changes or deletes anything that’s already here, so it’s safe to run twice.</p></details>';
}
const dataDept = () => { const sel = $('#dataDept'); return S.dataDepts.find((d) => d.id === +(sel ? sel.value : S.dataDepts[0].id)); };
ACT.deptExport = () => {
  const d = dataDept();
  modal('<h2>Download ' + esc(d.name) + '</h2><form data-form="deptExport" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><fieldset class="expfmt"><legend>Include, for every team in the department</legend>' +
    '<label><input type="checkbox" name="attendance" checked><span><b>Rosters and attendance</b><br><span class="muted">Everyone on each team and all their entries, and the Crosstrain Matrix (the skills and who’s trained on them).</span></span></label>' +
    '<label><input type="checkbox" name="notes" checked><span><b>Team notes</b><br><span class="muted">Every day’s notes, with pictures.</span></span></label>' +
    '<label><input type="checkbox" name="oneones" checked><span><b>Your 1x1s with your managers</b><br><span class="muted">With pictures. Agents’ 1x1s belong to their managers and aren’t included. Keep this file somewhere private.</span></span></label>' +
    ((S.nav.builds || []).length || (S.nav.status || []).length || (S.nav.metrics || []).length ? '<label><input type="checkbox" name="builds" checked><span><b>Website builds, Team status and Agent metrics</b><br><span class="muted">Every build with its timeline, type and note, the build types, working hours and the pictures of finished sites (zips stay in Files), Team status’s statuses and history, Schedules, and Agent metrics’ weeks.</span></span></label>' : '') +
    '</fieldset><div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">Download</button><button type="button" class="btn" data-act="closeModal">Cancel</button></div></form>');
};
FORM.deptExport = (d) => {
  const parts = ['attendance', 'notes', 'oneones', 'builds'].filter((k) => d[k]); if (!parts.length) throw new Error('Choose at least one thing to include.');
  location.href = '/api/departments/' + dataDept().id + '/backup?parts=' + parts.join(','); closeModal();
};
ACT.deptImport = () => impModal('dept');
const dataTeam = () => { const sel = $('#dataTeam'); return S.dataTeams.find((t) => t.id === +(sel ? sel.value : S.dataTeams[0].id)); };
ACT.myExport = async () => {
  const cats = (await api('GET', '/api/cal/categories').catch(() => ({ categories: [] }))).categories;
  modal('<h2>Download a copy</h2><form data-form="myExport" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><fieldset class="expfmt"><legend>What to download</legend>' +
      '<label><input type="radio" name="format" value="json" checked data-change="expFmt"><span><b>Everything (.json)</b><br><span class="muted">Your calendar, notes' + (S.me.role === 'agent' ? ' and absence entries' : '') + ', to import into CrewDesk later or somewhere else.</span></span></label>' +
      '<label><input type="radio" name="format" value="ics" data-change="expFmt"><span><b>Calendar file (.ics)</b><br><span class="muted">Your events, for Outlook, Google Calendar, Apple Calendar or Thunderbird.</span></span></label>' +
      '<label><input type="radio" name="format" value="csv" data-change="expFmt"><span><b>Calendar spreadsheet (.csv)</b><br><span class="muted">Your events, for Excel or Google Sheets.</span></span></label></fieldset>' +
    (cats.length > 1 ? '<label class="f" id="expCat" hidden>Events from<select name="cat"><option value="all">All categories</option>' + cats.map((c) => '<option value="' + c.id + '">' + esc(c.name) + '</option>').join('') + '</select></label>' : '') +
    '<div class="row" style="gap:8px"><button class="btn primary" type="submit">Download</button><button type="button" class="btn" data-act="closeModal">Cancel</button></div></form>');
};
CHANGE.expFmt = (el) => { const c = $('#expCat'); if (c) c.hidden = el.value === 'json'; };
FORM.myExport = (d) => { location.href = d.format === 'json' ? '/api/me/export' : '/api/cal/export?format=' + (d.format === 'csv' ? 'csv' : 'ics') + '&cat=' + encodeURIComponent(d.cat || 'all'); closeModal(); };
ACT.teamExport = () => {
  const t = dataTeam();
  modal('<h2>Download ' + esc(t.name) + '</h2><form data-form="teamExport" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><fieldset class="expfmt"><legend>Include</legend>' +
    '<label><input type="checkbox" name="attendance" checked><span><b>Roster and attendance</b><br><span class="muted">Everyone on the team and all their entries, and their Crosstrain Matrix levels.</span></span></label>' +
    '<label><input type="checkbox" name="notes" checked><span><b>Team notes</b><br><span class="muted">Every day’s notes, with pictures.</span></span></label>' +
    (S.me.role === 'manager' ? '<label><input type="checkbox" name="oneones" checked><span><b>Your 1x1s</b><br><span class="muted">Your 1x1s with the agents on this team, with pictures. Keep this file somewhere private.</span></span></label>' : '') +
    (isDir() ? '<label><input type="checkbox" name="oneones" checked><span><b>Your 1x1s with ' + esc(t.owner || 'the manager') + '</b><br><span class="muted">With pictures. Agents’ 1x1s belong to their manager and aren’t included. Keep this file somewhere private.</span></span></label>' : '') +
    ((S.nav.builds || []).concat(S.nav.status || [], S.nav.metrics || []).some((b) => b.id === t.id && b.role !== 'agent') ? '<label><input type="checkbox" name="builds" checked><span><b>Website builds, Team status and Agent metrics</b><br><span class="muted">Every build with its timeline, type and note, the build types, working hours and the pictures of finished sites (zips stay in Files), Team status’s statuses and history, Schedules, and Agent metrics’ weeks.</span></span></label>' : '') +
    '</fieldset><div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">Download</button><button type="button" class="btn" data-act="closeModal">Cancel</button></div></form>');
};
FORM.teamExport = (d) => {
  const parts = ['attendance', 'notes', 'oneones', 'builds'].filter((k) => d[k]); if (!parts.length) throw new Error('Choose at least one thing to include.');
  location.href = '/api/teams/' + dataTeam().id + '/backup?parts=' + parts.join(','); closeModal();
};
// importing: choose a file, see what would be added, then add it
const impNum = (o, one, many) => o.add + ' ' + (o.add === 1 ? one : many) + (o.skip ? ' <span class="muted">(' + o.skip + ' already here)</span>' : '') + (o.bad ? ' <span class="muted">(' + o.bad + ' couldn’t be read)</span>' : '');
ACT.myImport = () => impModal('me');
ACT.teamImport = () => impModal('team');
function impModal(kind) {
  S.imp = { kind, team: kind === 'team' ? dataTeam() : null, dept: kind === 'dept' ? dataDept() : null, text: null };
  modal('<h2>' + (kind === 'team' ? 'Restore ' + esc(S.imp.team.name) : kind === 'dept' ? 'Restore ' + esc(S.imp.dept.name) : 'Import into your account') + '</h2><p class="sub" style="margin-bottom:12px">' +
    (kind === 'team' ? 'Choose a team file downloaded from CrewDesk (this team or another one). People are matched by username, then by name.' : kind === 'dept' ? 'Choose a department file downloaded from CrewDesk. Teams are matched by name, and a team that isn’t here yet is created in your department. People are matched by username, then by name.' : 'Choose a file you downloaded from CrewDesk (.json), or a calendar file (.ics) from Outlook, Google Calendar or another app.') +
    ' You’ll see what will be added before anything changes.</p>' +
    '<label class="f">File<input type="file" accept="' + (kind !== 'me' ? '.json' : '.json,.ics') + '" data-change="impFile" style="height:auto;padding:8px"></label><div class="err" id="impErr"></div><div id="impPrev"></div>');
}
async function impSend(dry, extra) {
  const I = S.imp, url = (I.kind === 'team' ? '/api/teams/' + I.team.id + '/backup' : I.kind === 'dept' ? '/api/departments/' + I.dept.id + '/backup' : '/api/me/import') + '?dry=' + (dry ? 1 : 0) + (extra || '');
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Requested-With': 'AbsenceTracker' }, body: I.text });
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) throw new Error(j.error || 'That file couldn’t be imported.');
  return j;
}
CHANGE.impFile = async (el) => {
  const f = el.files[0], err = $('#impErr'), prev = $('#impPrev'); err.textContent = ''; prev.innerHTML = ''; if (!f) return;
  if (f.size > (S.imp.kind !== 'me' ? 150e6 : 30e6)) { err.textContent = 'That file is too large.'; return; }
  S.imp.text = await f.text(); prev.innerHTML = '<p class="muted">Checking the file…</p>';
  let P; try { P = await impSend(true); } catch (e) { prev.innerHTML = ''; err.textContent = e.message; return; }
  S.imp.preview = P;
  const box = (name, label, on, note) => '<label><input type="checkbox" name="' + name + '"' + (on ? ' checked' : ' disabled') + '><span>' + label + (note ? '<br><span class="muted">' + note + '</span>' : '') + '</span></label>';
  let h;
  if (S.imp.kind === 'dept') {
    const sum = (k) => P.teams.reduce((a, t) => { const r = t.result && t.result[k]; return r ? { add: a.add + r.add, skip: a.skip + r.skip, bad: a.bad + r.bad } : a; }, { add: 0, skip: 0, bad: 0 });
    const tot = { attendance: sum('attendance'), notes: sum('notes'), oneones: sum('oneones'), builds: sum('builds') };
    const meet = ((P.deptNotes && P.deptNotes.add) || 0) + ((P.leadNotes && P.leadNotes.add) || 0);   // the department's and the leaders' meeting notes come with team notes
    const meetTxt = (x, name) => (x && x.add ? name + ': ' + x.add + ' meeting' + (x.add === 1 ? '' : 's') + ' too. ' : '');
    const line = (t) => { const r = t.result;
      if (t.conflict) return '<span class="muted">Can’t be created: a team called ' + esc(t.from) + ' already exists outside your department.</span>';
      const pl = (n, one, many) => (n ? n + ' ' + (n === 1 ? one : many) : '');
      const bits = [pl(r.attendance.add, 'attendance entry', 'attendance entries'), pl(r.notes.add, 'day of notes', 'days of notes'), pl(r.oneones.add, 'day of 1x1 notes', 'days of 1x1 notes'), pl(r.builds ? r.builds.add : 0, 'website build', 'website builds')].filter(Boolean).join(', ');
      return '<span class="muted">' + (t.create ? 'New team' + (t.manager ? ', managed by ' + esc(t.manager) : ', no manager yet') + '. ' : '') + (bits ? 'Adds ' + bits + '.' : 'Nothing new.') +
        (r.oneones.manager && !r.oneones.manager.matched && r.has.oneones ? ' Your 1x1s with ' + esc(r.oneones.manager.from) + ' are left out: they don’t manage this team here.' : '') + (r.elsewhere.length ? ' Left out (on another team): ' + r.elsewhere.map(esc).join(', ') + '.' : '') + '</span>'; };
    h = '<p style="margin:12px 0 6px"><b>From “' + esc(P.department.from) + '”</b>' + (P.exported ? ', downloaded ' + esc(nice(parse(P.exported.slice(0, 10)))) : '') + (P.by ? ' by ' + esc(P.by) : '') + '.</p>' +
      '<form data-form="impGo" style="display:flex;flex-direction:column;gap:12px;margin-top:8px"><fieldset class="expfmt imteams"><legend>Teams</legend>' +
      P.teams.map((t, i) => '<label><input type="checkbox" name="team' + i + '" data-team="' + esc(t.from) + '"' + (t.conflict ? ' disabled' : ' checked') + '><span><b>' + esc(t.from) + '</b><br>' + line(t) + '</span></label>').join('') + '</fieldset>' +
      '<fieldset class="expfmt"><legend>Add</legend>' + box('attendance', impNum(tot.attendance, 'attendance entry', 'attendance entries'), tot.attendance.add > 0) + box('notes', impNum(tot.notes, 'day of team notes', 'days of team notes'), tot.notes.add + meet > 0, [meetTxt(P.deptNotes, 'Department notes'), meetTxt(P.leadNotes, 'Leadership notes')].filter(Boolean).join(' ') + 'Days that already have notes here are left as they are.') +
      box('oneones', impNum(tot.oneones, 'day of 1x1 notes', 'days of 1x1 notes'), tot.oneones.add > 0, 'Added as your 1x1s with each team’s manager.') +
      (tot.builds.add || tot.builds.skip ? box('builds', impNum(tot.builds, 'website build', 'website builds'), tot.builds.add > 0, 'People are matched by username. Teams that used Website builds get it turned on.') : '') + '</fieldset>';
  } else if (S.imp.kind === 'team') {
    const pp = P.people, who = [pp.matched ? pp.matched + ' matched to people on the team' : '', pp.unassigned ? pp.unassigned + ' unassigned ' + (pp.unassigned === 1 ? 'person' : 'people') + ' added to the team' : '', pp.created ? pp.created + ' new ' + (pp.created === 1 ? 'record' : 'records') + ' without a sign-in (an admin can link them to accounts later)' : ''].filter(Boolean).join(', ');
    h = '<p style="margin:12px 0 6px"><b>From “' + esc(P.team.from) + '”</b>' + (P.exported ? ', downloaded ' + esc(nice(parse(P.exported.slice(0, 10)))) : '') + (P.by ? ' by ' + esc(P.by) : '') + '.</p>' +
      (who ? '<p class="sub" style="font-size:13px">People: ' + who + '.</p>' : '') +
      (P.elsewhere.length ? '<p class="banner warn" style="font-size:13px">Left out because their account is on another team or isn’t an agent: ' + P.elsewhere.map(esc).join(', ') + '.</p>' : '') +
      '<form data-form="impGo" style="display:flex;flex-direction:column;gap:12px;margin-top:12px"><fieldset class="expfmt"><legend>Add</legend>' +
      (P.has.attendance ? box('attendance', impNum(P.attendance, 'attendance entry', 'attendance entries'), P.attendance.add > 0) : '') +
      (P.has.notes ? box('notes', impNum(P.notes, 'day of team notes', 'days of team notes'), P.notes.add > 0, 'Days that already have notes here are left as they are.') : '') +
      (P.has.oneones ? box('oneones', impNum(P.oneones, 'day of 1x1 notes', 'days of 1x1 notes'), ['manager', 'director'].includes(S.me.role) && P.oneones.add > 0,
        isDir() ? (P.oneones.manager ? (P.oneones.manager.matched ? 'Added as your 1x1s with ' + esc(P.oneones.manager.here) + '.' : 'These are 1x1s with ' + esc(P.oneones.manager.from) + ', who doesn’t manage this team here' + (P.oneones.manager.here ? ' (' + esc(P.oneones.manager.here) + ' does)' : '') + '.') : 'These are a manager’s 1x1s with agents. Only that team’s manager can restore them.')
          : S.me.role === 'manager' ? (P.oneones.manager ? 'Added as your 1x1s. 1x1s a director held with the manager are left for the director to restore.' : 'Added as your 1x1s. Agents need a sign-in on this team.') : 'Only managers and directors can import 1x1s.') : '') +
      (P.has.builds ? box('builds', impNum(P.builds, 'website build', 'website builds'), P.builds.allowed && P.builds.add > 0, P.builds.allowed ? 'People are matched by username; anyone who isn’t here shows as a former member.' : 'Only the team’s manager or its director can restore website builds.') : '') + '</fieldset>';
  } else {
    h = '<p style="margin:12px 0 6px"><b>' + (P.kind === 'ics' ? 'Calendar file' + (P.calName ? ' “' + esc(P.calName) + '”' : '') : 'CrewDesk export' + (P.from && P.from.name ? ' from ' + esc(P.from.name) : '')) + '</b></p>' +
      '<form data-form="impGo" style="display:flex;flex-direction:column;gap:12px"><fieldset class="expfmt"><legend>Add</legend>' + box('events', impNum(P.events, 'event', 'events'), P.events.add > 0, P.newCategories.length ? 'New calendar categories: ' + P.newCategories.map(esc).join(', ') + '.' : '') +
      (P.kind === 'crewdesk' ? box('notes', impNum(P.notes, 'note', 'notes'), P.notes.add > 0) + ((P.absences.add || P.absences.skip || P.absences.bad) ? box('absences', P.absences.allowed ? impNum(P.absences, 'absence entry', 'absence entries') : 'Absence entries', P.absences.allowed && P.absences.add > 0, P.absences.allowed ? 'Added to your own attendance record. Your manager sees them as entries you added.' : 'Only agents with an attendance record can import absence entries.') : '') : '') + '</fieldset>' +
      (P.kind === 'ics' ? '<label class="f">Add events to<select name="cat">' + (await api('GET', '/api/cal/categories')).categories.map((c) => '<option value="' + c.id + '">' + esc(c.name) + '</option>').join('') + '</select></label>' : '');
  }
  const any = /<input type="checkbox" name="\w+" checked/.test(h);
  prev.innerHTML = h + (any ? '<div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">Import</button><button type="button" class="btn" data-act="closeModal">Cancel</button></div>'
    : '<p class="banner ok" style="font-size:13px">Everything in this file is already here. There’s nothing to add.</p><div class="row"><button class="btn" type="button" data-act="closeModal">Close</button></div>') + '</form>';
};
FORM.impGo = async (d, f) => {
  const parts = [...f.querySelectorAll('fieldset:not(.imteams) input[type=checkbox]')].filter((c) => c.checked && !c.disabled).map((c) => c.name);
  const teams = [...f.querySelectorAll('.imteams input[type=checkbox]')].filter((c) => c.checked && !c.disabled).map((c) => c.dataset.team);
  if (S.imp.kind === 'dept' && !teams.length) throw new Error('Choose at least one team.');
  if (!parts.length) throw new Error('Choose at least one thing to add.');
  f.querySelector('[type=submit]').disabled = true; f.querySelector('[type=submit]').textContent = 'Importing…';
  let r; try { r = await impSend(false, '&parts=' + parts.join(',') + (d.cat ? '&cat=' + encodeURIComponent(d.cat) : '') + (S.imp.kind === 'dept' ? '&teams=' + teams.map((n) => encodeURIComponent(encodeURIComponent(n))).join(',') : '')); } catch (e) { f.querySelector('[type=submit]').disabled = false; f.querySelector('[type=submit]').textContent = 'Import'; throw e; }
  if (S.imp.kind === 'dept') { const sum = (k) => r.teams.reduce((a, t) => a + (t.result && !t.skipped && parts.includes(k) ? t.result[k].add : 0), 0), mt = parts.includes('notes') ? ((r.deptNotes && r.deptNotes.add) || 0) + ((r.leadNotes && r.leadNotes.add) || 0) : 0; r = { attendance: { add: sum('attendance') }, notes: { add: sum('notes') + mt }, oneones: { add: sum('oneones') }, builds: { add: sum('builds') } }; }
  const got = S.imp.kind !== 'me' ? [['attendance', 'attendance entry', 'attendance entries'], ['notes', 'day of notes', 'days of notes'], ['oneones', 'day of 1x1 notes', 'days of 1x1 notes'], ['builds', 'website build', 'website builds']] : [['events', 'event', 'events'], ['notes', 'note', 'notes'], ['absences', 'absence entry', 'absence entries']];
  const msg = got.filter(([k]) => parts.includes(k) && r[k] && r[k].add).map(([k, one, many]) => r[k].add + ' ' + (r[k].add === 1 ? one : many)).join(', ');
  closeModal(); toast(msg ? 'Added ' + msg + '.' : 'Nothing new to add. Everything in the file is already here.');
  S.imp = null;
};
// ---------- single sign-on (Keycloak) link on my account ----------
async function ssoPaint() {
  const box = $('#ssoBox'); if (!box) return;
  const M = await api('GET', '/api/me/sso').catch(() => null); if (!M || (!M.on && !M.linked)) return;
  box.hidden = false;
  box.innerHTML = '<div class="between" style="align-items:center;gap:16px;flex-wrap:wrap"><div><h2>Single sign-on</h2><p class="sub" style="font-size:13px;margin-top:4px">' +
    (M.linked ? 'Linked as <b>' + esc(M.linked.as || 'your company account') + '</b>' + (M.linked.lastUsed ? ', last used ' + when(M.linked.lastUsed).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase()) : '') + '. You can use “' + esc(M.label) + '” on the sign-in page' + (M.hasPassword ? ' or your password.' : '.') + (M.on ? '' : ' Single sign-on is turned off right now.')
      : 'Link your company sign-in so you can use “' + esc(M.label) + '” instead of your password. Your password keeps working.') + '</p></div>' +
    (M.linked ? (M.hasPassword ? '<button class="btn sm" data-act="ssoUnlink">Unlink</button>' : '') : '<button class="btn sm primary" data-act="ssoLink">Link my account</button>') + '</div>';
}
ACT.ssoLink = () => { location.href = '/api/sso/start?link=1'; };
ACT.ssoUnlink = async () => { if (!(await ask('Unlink single sign-on? You’ll sign in with your username and password until you link it again.', 'Unlink', true))) return; await api('DELETE', '/api/me/sso'); toast('Single sign-on unlinked.'); ssoPaint(); };
// ---------- connected calendars (any CalDAV server), read-only, per person ----------
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : Math.round(m / 1440) + ' days ago'; };
const hostOf = (u) => { try { return new URL(u).host; } catch { return u; } };
async function extPaint() {
  const box = $('#extBox'); if (!box) return;
  const E = await api('GET', '/api/extcal').catch(() => null); if (!E) return;
  S.ext = E; box.hidden = false;
  box.innerHTML = '<h2>Connected calendars</h2><p class="sub" style="margin:4px 0 12px">Show events from another calendar (work, Nextcloud, iCloud, Fastmail or any CalDAV server) in CrewDesk’s Calendar and on Home, read-only. Only you see them. CrewDesk checks for changes every 15 minutes and never changes anything there.</p>' +
    (E.cals.length ? '<div class="extlist">' + E.cals.map((c) => '<div class="extrow"><input type="color" value="' + esc(c.color) + '" data-change="extColor" data-id="' + c.id + '" aria-label="Color for ' + esc(c.name) + '">' +
      '<span class="extinfo"><b>' + esc(c.name) + '</b> <span class="muted" style="font-size:12px">' + esc(hostOf(c.url)) + ' · ' + esc(c.username) + '</span>' +
      '<span class="' + (c.error ? 'exterr' : 'muted') + '" style="font-size:12px;display:block">' + (c.error ? esc(c.error) : c.lastOk ? 'Updated ' + ago(c.lastOk) + ' · ' + c.events + ' event' + (c.events === 1 ? '' : 's') : 'Not updated yet') + '</span></span>' +
      '<span class="extacts"><label class="row" style="gap:6px;font-size:13px;align-items:center"><input type="checkbox" data-change="extShow" data-id="' + c.id + '"' + (c.enabled ? ' checked' : '') + '>Show</label>' +
      (c.error && /password/i.test(c.error) ? '<button class="btn sm" data-act="extPw" data-id="' + c.id + '">Update password</button>' : '') +
      '<button class="btn sm" data-act="extSync" data-id="' + c.id + '">Update now</button><button class="ibtn del" data-act="extDel" data-id="' + c.id + '" aria-label="Remove ' + esc(c.name) + '">' + ic('close') + '</button></span></div>').join('') + '</div>' : '') +
    '<details class="extadd"' + (E.cals.length ? '' : ' open') + '><summary>' + (E.cals.length ? 'Connect another calendar' : 'Connect a calendar') + '</summary>' +
      '<form data-form="extFind" class="extform"><label class="f">Calendar server address<input name="url" required placeholder="https://calendar.example.com/" autocomplete="off"></label>' +
      '<p class="sub" style="font-size:12px;margin:-6px 0 0">The CalDAV address from your calendar provider, for example <code>https://cloud.example.com/remote.php/dav</code> for Nextcloud or <code>https://caldav.icloud.com</code> for iCloud. A single calendar’s own address works too.</p>' +
      '<div class="row"><label class="f" style="flex:1 1 200px">Username<input name="username" required autocomplete="off"></label><label class="f" style="flex:1 1 200px">Password<input name="password" type="password" required autocomplete="off"></label></div>' +
      '<div class="err"></div><button class="btn primary" type="submit">Find my calendars</button><p class="sub" style="font-size:12px;margin:0">If your provider offers app passwords (iCloud, Fastmail, Google Workspace, Nextcloud), use one here. Your password is stored encrypted on this server and only used to read your calendars.</p></form><div id="extPick"></div></details>';
}
FORM.extFind = async (d) => {
  const r = await api('POST', '/api/extcal/discover', { url: d.url, username: d.username, password: d.password });
  S.extFound = { username: d.username, password: d.password, cals: r.calendars };
  const have = new Set((S.ext.cals || []).map((c) => c.url));
  $('#extPick').innerHTML = r.calendars.length ? '<form data-form="extAdd" class="extform"><p style="margin:8px 0 0"><b>Choose the calendars to show</b></p>' + r.calendars.map((c, i) => '<label class="extpick"><input type="checkbox" name="c' + i + '"' + (have.has(c.url) ? '' : ' checked') + '><input type="color" name="k' + i + '" value="' + esc(c.color) + '" aria-label="Color"><span>' + esc(c.name) + (have.has(c.url) ? ' <span class="muted">(already shown)</span>' : '') + '</span></label>').join('') +
    '<div class="err"></div><button class="btn primary" type="submit">Show these calendars</button></form>' : '<p class="muted">No calendars with events were found for that account.</p>';
};
FORM.extAdd = async (d, f) => {
  const F = S.extFound, pick = F.cals.map((c, i) => (f.elements['c' + i].checked ? { ...c, color: f.elements['k' + i].value } : null)).filter(Boolean);
  if (!pick.length) throw new Error('Choose at least one calendar.');
  f.querySelector('[type=submit]').textContent = 'Getting your events…';
  const r = await api('POST', '/api/extcal', { username: F.username, password: F.password, calendars: pick }); S.extFound = null;
  const bad = r.results.filter((x) => x.error), n = r.results.reduce((a, x) => a + (x.events || 0), 0);
  toast(bad.length ? 'Connected, but ' + bad.length + ' calendar' + (bad.length === 1 ? '' : 's') + ' couldn’t be read yet.' : 'Connected: ' + n + ' event' + (n === 1 ? '' : 's') + ' will show in your Calendar.'); extPaint();
};
CHANGE.extColor = async (el) => { await api('PATCH', '/api/extcal/' + el.dataset.id, { color: el.value }); toast('Color saved.'); };
CHANGE.extShow = async (el) => { await api('PATCH', '/api/extcal/' + el.dataset.id, { enabled: el.checked }); toast(el.checked ? 'Shown in your Calendar.' : 'Hidden from your Calendar.'); };
ACT.extSync = async (b) => { b.disabled = true; b.textContent = 'Updating…'; try { const r = await api('POST', '/api/extcal/' + b.dataset.id + '/sync'); toast('Updated: ' + r.events + ' events.'); } catch (e) { toast(e.message); } extPaint(); };
ACT.extDel = async (b) => { const c = S.ext.cals.find((x) => x.id === +b.dataset.id); if (!(await ask('Stop showing ' + c.name + '? Its events leave your CrewDesk calendar and the saved password is deleted. Nothing changes on the calendar itself.', 'Remove', true))) return; await api('DELETE', '/api/extcal/' + c.id); extPaint(); };
ACT.extPw = (b) => modal('<h2>Update your work password</h2><form data-form="extPw"><input type="hidden" name="id" value="' + b.dataset.id + '"><label class="f">Work password<input name="password" type="password" required autocomplete="off"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save and update</button></div></form>');
FORM.extPw = async (d) => { await api('PATCH', '/api/extcal/' + d.id, { password: d.password }); try { await api('POST', '/api/extcal/' + d.id + '/sync'); toast('Updated.'); } catch (e) { toast(e.message); } closeModal(); extPaint(); };
function tfaBox() {
  return '<h2>Two-step sign-in <span class="pill ' + (S.me.totp ? 'ok' : '') + '">' + (S.me.totp ? 'On' : 'Off') + '</span></h2><p class="sub">' + (S.me.totp ? 'You’ll be asked for a code from your authenticator app each time you sign in.' : 'Optional. Adds a 6-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator, Authy) after your password.') + '</p>' +
    (S.me.totp ? '<button class="btn danger" data-act="tfaOff" style="align-self:flex-start">Turn off</button>' : '<button class="btn primary" data-act="tfaStart" style="align-self:flex-start">Set up</button>');
}
FORM.changePw = async (d, f) => { if (d.password !== d.password2) throw new Error('The new passwords don’t match.'); await api('POST', '/api/me/password', d); f.reset(); if (!S.me.hasPassword) { await loadMe(); toast('Password set.'); return viewAccount(); } toast('Password changed.'); };
ACT.tfaStart = async () => {
  const r = await api('POST', '/api/me/totp/start');
  $('#tfaBox').innerHTML = '<h2>Set up two-step sign-in</h2><ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:10px"><li>In your authenticator app, choose <b>add account</b> → <b>enter a setup key</b>, and enter this key (time-based):<div class="codes mono" style="grid-template-columns:1fr;margin-top:8px;word-break:break-all">' + r.secret.replace(/(.{4})/g, '$1 ').trim() + '</div><a href="' + esc(r.uri) + '" style="font-size:13px">Or open it in an authenticator app on this computer</a></li>' +
    '<li>Enter the 6-digit code it shows:<form data-form="tfaConfirm" class="row" style="margin-top:8px"><label class="sr" for="tfacode">Code</label><input id="tfacode" name="code" inputmode="numeric" autocomplete="one-time-code" required style="width:140px;letter-spacing:.2em"><button class="btn primary" type="submit">Turn on</button><div class="err" style="flex-basis:100%"></div></form></li></ol>';
};
FORM.tfaConfirm = async (d) => {
  const r = await api('POST', '/api/me/totp/confirm', d); S.me.totp = true; $('#tfaBox').innerHTML = tfaBox();
  modal('<h2>Save your backup codes</h2><p>Each code works once if you can’t use your phone. Keep them somewhere safe, like a password manager.</p><div class="codes mono">' + r.backupCodes.map((c) => '<span>' + c + '</span>').join('') + '</div><div class="acts"><button class="btn" data-act="copyCodes">Copy</button><button class="btn primary" data-act="closeModal">I’ve saved them</button></div>');
  S.codes = r.backupCodes.join('\n');
};
// admins: printed one-time recovery codes, for when they can't sign in (nobody else can reset the last admin)
// Where you're signed in: every open sign-in on this account, with a way to end the others
async function sessPaint(list) {
  const box = $('#sessBox'); if (!box) return;
  const L = list || ((await api('GET', '/api/me/sessions').catch(() => null)) || {}).sessions; if (!L || !$('#sessBox')) return;
  const low = (w) => w.replace(/^(Today|Yesterday)/, (x) => x.toLowerCase());
  box.innerHTML = '<div class="between" style="align-items:flex-start;gap:16px"><div><h2>Where you’re signed in</h2><p class="sub" style="font-size:13px;margin-top:4px">Every browser signed in to your account right now. Sign out any you don’t recognize, then change your password.</p></div>' +
    (L.length > 1 ? '<button class="btn sm" data-act="sessOthers" style="flex:none">Sign out everywhere else</button>' : '') + '</div><div class="sesslist">' +
    L.map((s) => '<div class="sessrow"><span class="sessic" aria-hidden="true">' + ic('monitor') + '</span><span class="sesswho"><span class="sessname"><b>' + esc(s.device) + '</b>' + (s.current ? '<span class="pill ok">This one</span>' : '') + '</span>' +
      '<span class="sub">Signed in ' + low(when(s.created)) + ' · last active ' + low(when(s.lastSeen)) + (s.until ? ' · signs out by ' + low(when(s.until)) : '') + '</span></span>' +
      (s.current ? '' : '<button class="btn sm" data-act="sessEnd" data-id="' + s.id + '">Sign out</button>') + '</div>').join('') + '</div>';
}
ACT.sessEnd = async (b) => { try { const r = await api('DELETE', '/api/me/sessions/' + b.dataset.id); toast('Signed out there.'); sessPaint(r.sessions); } catch (e) { toast(e.message); sessPaint(); } };
ACT.sessOthers = async () => { try { const r = await api('POST', '/api/me/sessions/others', {}); toast(r.ended ? 'Signed out everywhere else.' : 'Nothing else was signed in.'); sessPaint(r.sessions); } catch (e) { toast(e.message); } };
async function recPaint() {
  const box = $('#recBox'); if (!box) return; const r = await api('GET', '/api/me/recovery').catch(() => null); if (!r || !$('#recBox')) return;
  box.innerHTML = '<div class="between" style="align-items:flex-start;gap:16px"><div><h2>Recovery codes <span class="pill ' + (r.left > 2 ? 'ok' : r.left ? 'warn' : 'bad') + '">' + (r.left ? r.left + ' left' : 'None') + '</span></h2>' +
    '<p class="sub" style="font-size:13px;margin-top:4px">If you forget your password (or lose your two-step phone too), one of these codes lets you set a new password from the sign-in page. Nobody else can reset the last admin, so print them or keep them in a password manager, away from this computer.' + (r.made ? ' Made ' + nice(new Date(r.made)) + '.' : '') + '</p></div>' +
    '<button class="btn ' + (r.left ? '' : 'primary') + '" data-act="recMake" style="flex:none">' + (r.made ? 'Make new codes' : 'Make recovery codes') + '</button></div>';
}
ACT.recMake = () => modal('<h2>Make recovery codes</h2><p class="sub">You get 10 new codes. Any codes you made before stop working.</p><form data-form="recMake"><label class="f">Your password<input name="password" type="password" required autocomplete="current-password"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Make codes</button></div></form>');
FORM.recMake = async (d) => {
  const r = await api('POST', '/api/me/recovery', d); S.codes = 'CrewDesk recovery codes for ' + S.me.username + ' (' + location.host + ')\nEach works once, on the sign-in page under “use a recovery code”.\n\n' + r.codes.join('\n') + '\n';
  modal('<h2>Save your recovery codes</h2><p>Each code works once. Keep them somewhere safe and away from this computer: printed, or in a password manager. You won’t see them again.</p><div class="codes mono">' + r.codes.map((c) => '<span>' + c + '</span>').join('') + '</div>' +
    '<div class="acts"><button class="btn" data-act="copyCodes">Copy</button><button class="btn" data-act="recDownload">Download</button><button class="btn primary" data-act="recDone">I’ve saved them</button></div>');
};
ACT.recDownload = () => download('crewdesk-recovery-codes-' + S.me.username + '.txt', S.codes, 'text/plain');
ACT.recDone = async () => { closeModal(); S.codes = ''; await loadMe(); recPaint(); };
ACT.copyCodes = () => { navigator.clipboard.writeText(S.codes || '').then(() => toast('Copied.')); };
ACT.tfaOff = () => modal('<h2>Turn off two-step sign-in?</h2><form data-form="tfaOff"><label class="f">Your password<input name="password" type="password" required autocomplete="current-password"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn danger" type="submit">Turn off</button></div></form>');
FORM.tfaOff = async (d) => { await api('POST', '/api/me/totp/disable', d); S.me.totp = false; closeModal(); $('#tfaBox').innerHTML = tfaBox(); toast('Two-step sign-in is off.'); };

