'use strict';
// Admin (the back end only): users, sign-in options, teams, holidays, storage and backups, Health, activity.
// Part of the front end; shares names with the other app*.js files (see app.js).
// "just now", "5 min ago", "3 hr ago", "2 days ago" for a moment in the past (Health's backup check)
const timeAgo = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : Math.round(m / 1440) + ' days ago'; };
// ---------- admin: users ----------
async function viewUsers() {
  let rest = null; try { rest = JSON.parse(lsGet('at.restored', 'null')); localStorage.removeItem('at.restored'); } catch {}
  const [{ users }, at, st] = await Promise.all([api('GET', '/api/admin/users'), api('GET', '/api/admin/teams'), api('GET', '/api/admin/settings')]);
  S.adminTeams = at; S.users = users.filter((u) => !u.demo); S.devOn = !!S.me.dev; S.signupOn = !!st.signup; S.msgOn = st.messages !== false; S.wxOn = st.weather !== false;   // demo accounts are on the Dev page
  S.utab = S.utab || 'people'; S.filter = S.filter || 'all'; S.ustatus = S.ustatus || 'any'; S.uq = S.uq || '';
  const tab = (k, l) => '<button role="tab" class="' + (S.utab === k ? 'on' : '') + '" data-act="uTab" data-v="' + k + '" aria-selected="' + (S.utab === k) + '">' + l + '</button>';
  shell('users', '<header class="between"><div><h1>Users &amp; roles' + helpLink('admin-users') + '</h1><p class="sub">Accounts and what each person can do. Admins run the back end and never see team data.</p></div><button class="btn primary" data-act="newUser">New user</button></header>' +
    (rest ? '<p class="banner ok">Imported ' + rest.users + ' account' + (rest.users === 1 ? '' : 's') + ', ' + rest.people + ' attendance record' + (rest.people === 1 ? '' : 's') + ', ' + rest.teams + ' team' + (rest.teams === 1 ? '' : 's') + (rest.pictures ? ' and ' + rest.pictures + ' picture' + (rest.pictures === 1 ? '' : 's') : '') + '. Your account ' + esc(rest.you || 'is an admin') + '. Check the roles below: admins from the backup are still admins here.</p>' : '') +
    '<div class="utabs" role="tablist">' + tab('people', 'People <span class="muted">' + S.users.length + '</span>') + tab('signin', 'Sign-in options') + '</div><div id="uBody"></div>');
  if (S.utab === 'signin') return usersSignin();
  usersPeople();
}
const ROLE_LABEL = { admin: 'Admins', director: 'Directors', manager: 'Managers', agent: 'Agents' };
const uWhere = (u) => (u.role === 'director' ? (u.directs.length ? 'Director of ' + esc(u.directs.join(', ')) : '<span class="muted">No department yet</span>') : u.role === 'manager' ? (u.manages.length ? 'Manages ' + esc(u.manages.join(', ')) : '<span class="muted">No team yet</span>') : u.role === 'admin' ? '<span class="muted">Back end</span>' : u.team ? esc(u.team) : u.person_id ? '<span class="muted">Not on a team</span>' : '<span class="muted">No attendance record</span>');
const uState = (u) => (u.disabled ? 'disabled' : u.locked ? 'locked' : u.must_change ? (u.tempExpired ? 'expired' : 'temp') : !u.last_login ? 'never' : 'active');
const U_STATUS = { active: ['', 'Active'], never: ['', 'Never signed in'], temp: ['warn', 'Temporary password'], expired: ['warn', 'Temporary password expired'], locked: ['warn', 'Locked'], disabled: ['bad', 'Disabled'] };
function usersPeople() {
  const users = S.users, body = $('#uBody'), n = (f) => users.filter(f).length;
  const attn = [['locked', 'locked', (u) => uState(u) === 'locked'], ['temp', 'with a temporary password', (u) => uState(u) === 'temp'], ['expired', 'with an expired temporary password', (u) => uState(u) === 'expired'], ['never', 'never signed in', (u) => uState(u) === 'never'], ['disabled', 'disabled', (u) => u.disabled]].map(([k, l, f]) => [k, l, n(f)]).filter((x) => x[2]);
  body.innerHTML = '<div class="utools"><input type="search" id="uSearch" placeholder="Search by name or username" value="' + esc(S.uq) + '" aria-label="Search people">' +
      '<div class="uchips">' + [['all', 'Everyone']].concat(Object.entries(ROLE_LABEL)).map(([k, l]) => '<button class="uchip' + (S.filter === k ? ' on' : '') + '" data-act="filter" data-v="' + k + '">' + l + ' <span>' + n((u) => k === 'all' || u.role === k) + '</span></button>').join('') + '</div>' +
      '<label class="sr" for="uStatus">Status</label><select id="uStatus" data-change="uStatus"><option value="any">Any status</option>' + Object.entries(U_STATUS).map(([k, [, l]]) => '<option value="' + k + '"' + (S.ustatus === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></div>' +
    (attn.length ? '<p class="uattn">Needs a look: ' + attn.map(([k, l, c]) => '<button class="linkbtn" data-act="uAttn" data-v="' + k + '">' + c + ' ' + l + '</button>').join(' · ') + '</p>' : '') +
    '<section class="card scroll"><table class="utable"><thead><tr><th>Person</th><th>Role</th><th>Team or department</th><th>Last sign-in</th><th>Status</th><th class="right"><span class="sr">Manage</span></th></tr></thead><tbody id="uRows"></tbody></table></section>' +
    '<p class="sub" style="font-size:13px">Click a person to reset their password or two-step sign-in, disable their account or delete it. The last remaining admin can’t be disabled, demoted or deleted.</p>';
  $('#uSearch').addEventListener('input', (e) => { S.uq = e.target.value; paintUserRows(); });
  paintUserRows();
}
function paintUserRows() {
  const q = S.uq.trim().toLowerCase(), rows = S.users.filter((u) => (S.filter === 'all' || u.role === S.filter) && (S.ustatus === 'any' || uState(u) === S.ustatus || (S.ustatus === 'disabled' && u.disabled)) && (!q || u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q)));
  const row = (u) => { const [cls, lab] = U_STATUS[uState(u)];
    return '<tr class="urow' + (u.disabled ? ' off' : '') + '"><td><span class="whoav">' + av(u.name, '', u.id) + '<span><button class="linkbtn uname" data-act="uManage" data-id="' + u.id + '">' + esc(u.name) + '</button><span class="muted ubadges">' + esc(u.username) + (u.sso ? ' <span class="pill">SSO</span>' : '') + (u.totp_enabled ? ' <span class="pill ok">2-step</span>' : '') + '</span></span></span></td>' +
      '<td><label class="sr" for="r' + u.id + '">Role for ' + esc(u.name) + '</label><select id="r' + u.id + '" data-change="role" data-id="' + u.id + '" style="height:34px">' + ['agent', 'manager', 'director', 'admin'].map((r) => '<option value="' + r + '"' + (u.role === r ? ' selected' : '') + '>' + r[0].toUpperCase() + r.slice(1) + '</option>').join('') + '</select></td>' +
      '<td>' + uWhere(u) + '</td><td class="muted nowrap">' + (u.last_login ? when(u.last_login) : 'Never') + '</td><td><span class="pill' + (cls ? ' ' + cls : '') + '">' + lab + '</span></td>' +
      '<td class="right"><button class="btn sm" data-act="uManage" data-id="' + u.id + '">Manage</button></td></tr>'; };
  $('#uRows').innerHTML = rows.length ? uGrouped(rows, row) : '<tr><td colspan="6" class="muted" style="padding:18px">No one matches.</td></tr>';
}
// People grouped like Teams & access: each department (its director first, then each team with its manager and agents),
// then teams with no department, then anyone not on a team yet, then admins.
const U_RANK = { director: 0, manager: 1, agent: 2, admin: 3 };
function uGrouped(rows, row) {
  const at = S.adminTeams, teamOf = new Map(); at.teams.forEach((t) => t.people.forEach((p) => teamOf.set(p.id, t)));
  const place = (u) => {   // → [department id, or 'none' / 'admin'; team id or null]
    if (u.role === 'admin') return ['admin', null];
    if (u.role === 'director') { const d = at.departments.find((x) => x.director_id === u.id); return [d ? d.id : 'none', null]; }
    const t = u.role === 'manager' ? at.teams.find((x) => x.owner_id === u.id) : u.person_id && teamOf.get(u.person_id);
    return t ? [t.department_id || 'none', t.id] : ['none', null];
  };
  const by = new Map(); for (const u of rows) { const [d, t] = place(u), k = d + '|' + (t || ''); if (!by.has(k)) by.set(k, []); by.get(k).push(u); }
  const sorted = (g) => g.slice().sort((a, b) => U_RANK[a.role] - U_RANK[b.role] || a.name.localeCompare(b.name));
  const count = (d) => [...by.entries()].filter(([k]) => k.split('|')[0] === String(d)).reduce((n, [, g]) => n + g.length, 0);
  const group = (label, sub, n) => '<tr class="ugroup"><td colspan="6">' + label + ' <span class="muted">' + n + '</span>' + (sub ? '<span class="ugsub">' + sub + '</span>' : '') + '</td></tr>';
  const team = (d, t) => { const g = by.get(d + '|' + t.id); return g ? '<tr class="usub"><td colspan="6">' + esc(t.name) + ' <span class="muted">' + g.length + '</span></td></tr>' + sorted(g).map(row).join('') : ''; };
  let h = '';
  for (const d of at.departments) {
    const n = count(d.id); if (!n) continue;
    const top = by.get(d.id + '|') || [];
    h += group(esc(d.name), d.director ? 'Director: ' + esc(d.director) : 'No director', n) + sorted(top).map(row).join('') + at.teams.filter((t) => t.department_id === d.id).map((t) => team(d.id, t)).join('');
  }
  const loose = by.get('none|') || [], nn = count('none');
  if (nn) h += group('No department', '', nn) + at.teams.filter((t) => !t.department_id).map((t) => team('none', t)).join('') +
    (loose.length ? '<tr class="usub"><td colspan="6">Not on a team or department yet <span class="muted">' + loose.length + '</span></td></tr>' + sorted(loose).map(row).join('') : '');
  const ad = by.get('admin|'); if (ad) h += group('Admins', 'Back end only', ad.length) + sorted(ad).map(row).join('');
  return h;
}

function usersSignin() {
  $('#uBody').innerHTML = '<section class="card pad between" style="align-items:center"><div><h2>Self sign-up</h2><p class="sub" style="font-size:13px">' + (S.signupOn ? 'Anyone who can reach the site can create an agent account. They only ever see their own record until a manager adds them to a team.' : 'Off. Only admins and managers can create accounts.') + '</p></div>' +
    '<label class="tgl" style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" role="switch" data-change="signupToggle"' + (S.signupOn ? ' checked' : '') + '>Allow</label></section>' +
    '<section class="card pad between" style="align-items:center"><div><h2>Messages</h2><p class="sub" style="font-size:13px">' + (S.msgOn ? 'On. People in a department can chat with each other.' : 'Off for everyone. Nobody can open, send or search messages. Chats are kept, and messages set to send later wait until it’s back on.') + '</p></div>' +
    '<label class="tgl" style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" role="switch" data-change="msgToggle"' + (S.msgOn ? ' checked' : '') + '>On</label></section>' +
    '<section class="card pad between" style="align-items:center"><div><h2>Weather</h2><p class="sub" style="font-size:13px">' + (S.wxOn ? 'On. People can add a Weather card to Home for their own ZIP code. Each person’s browser gets the forecast, warnings and radar straight from the National Weather Service (api.weather.gov and radar.weather.gov); CrewDesk’s server doesn’t fetch anything.' : 'Off. Nobody sees the Weather card or weather warnings, and browsers aren’t allowed to reach the National Weather Service from CrewDesk. People’s ZIP codes are kept for when it’s back on.') + '</p></div>' +
    '<label class="tgl" style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" role="switch" data-change="wxToggle"' + (S.wxOn ? ' checked' : '') + '>On</label></section>' +
    '<section class="card pad between" style="align-items:center"><div><h2>Dev environment</h2><p class="sub" style="font-size:13px">' + (S.devOn ? 'On. <b>Dev</b> in the sidebar has a demo department with a director, two managers and six agents, all made up. Open any of them to see CrewDesk the way they do.' : 'A demo department with made-up people and data, so you can see what directors, managers and agents see without asking anyone to share their screen. It’s kept apart from your real teams, and you can only ever open the demo accounts.') + '</p></div>' +
    '<label class="tgl" style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" role="switch" data-change="devToggle"' + (S.devOn ? ' checked' : '') + '>On</label></section>' +
    '<section class="card pad" id="ssoAdmin"></section>';
  ssoAdminPaint();
}
CHANGE.devToggle = async (el) => {
  const on = el.checked; el.disabled = true; if (on) toast('Making the demo department. This takes a few seconds…');
  try { const r = await api('PUT', '/api/admin/dev', { on }); S.me.dev = r.on; toast(on ? 'The dev environment is on. Open it from Dev in the sidebar.' : 'The dev environment is off. Its data is kept for next time.'); if (on) { location.hash = '#/admin/dev'; } route(); }
  catch (e) { el.checked = !on; el.disabled = false; toast(e.message); }
};
// ---------- Dev: the demo department's accounts, to open one at a time ----------
async function viewDev() {
  const d = await api('GET', '/api/admin/dev'); S.me.dev = d.on;
  const ROLE = { director: 'Director', manager: 'Managers', agent: 'Agents' };
  const card = (u) => '<div class="card pad devacct"><span class="whoav">' + av(u.name, 'lg', u.id) + '<span><b>' + esc(u.name) + '</b><span class="muted" style="display:block;font-size:13px">' + esc(u.username) + (u.team ? ' · ' + esc(u.team) : '') + '</span></span></span>' +
    '<button class="btn sm primary" data-act="devOpen" data-id="' + u.id + '" data-name="' + esc(u.name) + '"' + (d.on ? '' : ' disabled') + '>Open</button></div>';
  shell('dev', '<header class="between"><div><h1>Dev' + helpLink('admin-dev') + '</h1><p class="sub">A made-up department to see CrewDesk as a director, a manager or an agent. Opening an account signs you in as that person in this browser; <b>Back to admin</b>, at the top of every page, brings you back here.</p></div>' +
      '<div class="row">' + (d.made ? '<button class="btn" data-act="devReset">Make the demo again</button><button class="btn danger" data-act="devRemove">Remove the demo</button>' : '') + '</div></header>' +
    (!d.on ? '<div class="card pad emptyc"><span class="emptyart">' + ic('modules') + '</span><p class="sub">The dev environment is off. Turn it on under <a href="#/admin/users">Users &amp; roles</a> › Sign-in options.</p></div>' :
      !d.made ? '<div class="card pad emptyc"><span class="emptyart">' + ic('modules') + '</span><p class="sub">There’s no demo department yet.</p><button class="btn primary" data-act="devReset">Make the demo</button></div>' :
      '<p class="sub" style="margin:0">In <b>' + esc(d.department) + '</b>. The data is made up and kept apart from your real teams: none of your people can see these accounts, and these accounts can’t see anyone real.</p>' +
      ['director', 'manager', 'agent'].map((r) => { const xs = d.accounts.filter((u) => u.role === r); return xs.length ? '<h2 style="font-size:16px;margin:14px 0 -2px">' + ROLE[r] + '</h2><div class="devgrid">' + xs.map(card).join('') + '</div>' : ''; }).join('')));
}
ACT.devOpen = async (b) => { b.disabled = true; try { await api('POST', '/api/admin/dev/open/' + b.dataset.id); location.hash = '#/home'; location.reload(); } catch (e) { b.disabled = false; toast(e.message); } };
ACT.devReset = async (b) => {
  const again = !b.closest('.emptyc');   // remake it, or make it the first time
  if (again && !(await ask('Make the demo department again from scratch? Anything changed in the demo accounts is lost.', 'Make it again'))) return;
  b.disabled = true; toast('Making the demo department. This takes a few seconds…');
  try { const r = again ? await api('POST', '/api/admin/dev/reset') : await api('PUT', '/api/admin/dev', { on: true }); toast('The demo department is ready.' + (r.notes && r.notes.length ? ' A few parts were skipped (' + r.notes.length + ').' : '')); route(); } catch (e) { b.disabled = false; toast(e.message); }
};
ACT.devRemove = async () => {
  if (!(await ask('Remove the demo department, its teams and the nine demo accounts, and turn the dev environment off? Your real teams aren’t touched.', 'Remove the demo', true))) return;
  await api('POST', '/api/admin/dev/remove'); S.me.dev = false; toast('The demo is removed.'); location.hash = '#/admin/users'; route();
};
ACT.uTab = (b) => { S.utab = b.dataset.v; route(); };
CHANGE.uStatus = (el) => { S.ustatus = el.value; paintUserRows(); };
ACT.uAttn = (b) => { S.ustatus = b.dataset.v; S.filter = 'all'; S.uq = ''; usersPeople(); };
// one person: everything an admin can do to their account, in one place
ACT.uManage = (b) => {
  const u = S.users.find((x) => x.id === +b.dataset.id); if (!u) return;
  const [cls, lab] = U_STATUS[uState(u)], me = u.id === S.me.id;
  const fact = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
  modal('<div class="whoav" style="gap:12px;margin-bottom:8px">' + av(u.name, 'lg', u.id) + '<span><h2 style="margin:0">' + esc(u.name) + '</h2><span class="muted">' + esc(u.username) + ' · ' + esc(u.role[0].toUpperCase() + u.role.slice(1)) + '</span></span></div>' +
    '<dl class="ufacts">' + fact('Status', '<span class="pill' + (cls ? ' ' + cls : '') + '">' + lab + '</span>') + fact('Team or department', uWhere(u)) + fact('Last sign-in', u.last_login ? when(u.last_login) : 'Never') +
      fact('Signs in with', ['Password', u.sso ? 'single sign-on' : '', u.totp_enabled ? 'two-step codes' : ''].filter(Boolean).join(', ')) + '</dl>' +
    '<div class="uacts"><button class="btn" data-act="resetPw" data-id="' + u.id + '">Give a temporary password</button>' + (u.totp_enabled ? '<button class="btn" data-act="resetTfa" data-id="' + u.id + '">Turn off two-step</button>' : '') +
      (u.role === 'agent' && !u.person_id ? '<button class="btn" data-act="linkPerson" data-id="' + u.id + '">Link to an attendance record</button>' : '') +
      (me ? '' : '<button class="btn ' + (u.disabled ? '' : 'danger') + '" data-act="toggleUser" data-id="' + u.id + '" data-v="' + (u.disabled ? 0 : 1) + '">' + (u.disabled ? 'Enable account' : 'Disable account') + '</button>') + '</div>' +
    (me ? '<p class="sub" style="font-size:13px">This is your own account. Another admin can disable or delete it.</p>' : '<div class="udanger"><div><b>Delete account</b><p class="sub" style="font-size:13px">Removes the sign-in for good. Use <b>Disable</b> instead if they might come back.</p></div><button class="btn danger" data-act="uDelete" data-id="' + u.id + '">Delete…</button></div>') +
    '<div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
ACT.uDelete = async (b) => {
  const P = await api('GET', '/api/admin/users/' + b.dataset.id + '/delete');
  const li = (t) => '<li>' + t + '</li>';
  modal('<h2>Delete ' + esc(P.name) + '?</h2><p class="sub">This can’t be undone. Their sign-in is removed for good, along with:</p><ul class="ulist">' +
      li('their personal calendar and notes') + (P.oneones ? li('their 1x1s (' + P.oneones + '), for both people in each') : '') + (P.myFiles ? li('their My files (' + P.myFiles + (P.myFiles === 1 ? ' file' : ' files') + ')') : '') +
      (P.teams.length ? li('them as manager of ' + esc(P.teams.join(', ')) + '. The team' + (P.teams.length === 1 ? ' stays' : 's stay') + ', with no manager until you choose one') : '') +
      (P.departments.length ? li('them as director of ' + esc(P.departments.join(', ')) + '. The department' + (P.departments.length === 1 ? ' stays' : 's stay') + ' without a director') : '') + '</ul>' +
    '<form data-form="uDelete" style="display:flex;flex-direction:column;gap:12px"><input type="hidden" name="id" value="' + P.id + '">' +
      (P.record ? '<label class="expfmt" style="display:block"><span style="display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line);border-radius:10px;padding:10px 12px"><input type="checkbox" name="record" style="margin-top:4px"><span><b>Also erase their attendance record</b><br><span class="muted">Otherwise it stays' + (P.record.team ? ' on ' + esc(P.record.team) : '') + ' without a sign-in, so the team’s history isn’t lost. Erasing removes every entry on it.</span></span></span></label>' : '') +
      '<label class="f"><span>Type <b>' + esc(P.username) + '</b> to confirm</span><input name="confirm" autocomplete="off" autocapitalize="off" spellcheck="false" required></label><div class="err"></div>' +
      '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn danger solid" type="submit">Delete for good</button></div></form>');
};
FORM.uDelete = async (d) => {
  const u = S.users.find((x) => x.id === +d.id), r = await api('POST', '/api/admin/users/' + d.id + '/delete', { confirm: d.confirm, record: !!d.record });
  closeModal(); toast((u ? u.name : 'The account') + ' was deleted.' + (r.recordKept ? ' Their attendance record stays on the team.' : '')); route();
};
// ---------- admin: single sign-on (Keycloak or another OpenID Connect provider) ----------
async function ssoAdminPaint(edit) {
  const box = $('#ssoAdmin'); if (!box) return;
  const C = S.ssoCfg = await api('GET', '/api/admin/sso');
  const copy = (v) => '<code class="ssocopy">' + esc(v) + '</code>';
  const head = '<div class="between" style="align-items:center;gap:12px;flex-wrap:wrap"><div><h2>Single sign-on (Keycloak)</h2><p class="sub" style="font-size:13px;margin-top:4px">' +
    (C.on ? 'On. The sign-in page shows “' + esc(C.label || 'Sign in with SSO') + '” under the password form. ' + (C.linked ? C.linked + ' account' + (C.linked === 1 ? ' is' : 's are') + ' linked to it.' : 'No one has used it yet.')
      : 'Off. Let people sign in with your company’s Keycloak (or any OpenID Connect provider) as well as their password.') + '</p></div>' +
    (C.on && !edit ? '<span class="row" style="gap:8px"><button class="btn sm" data-act="ssoEdit">Change</button><button class="btn sm danger" data-act="ssoOff">Turn off</button></span>' : '') + '</div>';
  if (C.on && !edit) { box.innerHTML = head + ssoOnlyRow(C) + '<div id="ssoLinks"></div>'; ssoLinksPaint(); return; }
  box.innerHTML = head + '<form data-form="ssoSave" class="ssoform">' +
    '<label class="f">Issuer address<input name="issuer" value="' + esc(C.issuer) + '" placeholder="https://keycloak.example.com/realms/your-realm" autocomplete="off" required></label>' +
    '<div class="row"><label class="f" style="flex:1 1 200px">Client ID<input name="clientId" value="' + esc(C.clientId) + '" placeholder="crewdesk" autocomplete="off" required></label>' +
    '<label class="f" style="flex:1 1 200px">Client secret<input name="secret" type="password" autocomplete="off" placeholder="' + (C.hasSecret ? 'Saved (leave blank to keep it)' : 'Blank for a client with no secret') + '"></label></div>' +
    '<label class="f">Button text<input name="label" value="' + esc(C.label) + '" placeholder="Sign in with SSO" maxlength="40"></label>' +
    '<label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" name="logout"' + (C.logout ? ' checked' : '') + ' style="margin-top:4px"><span>Signing out of CrewDesk also signs the person out of Keycloak<br><span class="muted" style="font-size:12px">Leave this off when Keycloak signs people in to other company sites too, or they’re signed out of all of them.</span></span></label>' +
    '<div class="ssohelp"><div><b>In Keycloak</b>, use an OpenID Connect client with the <i>Standard flow</i> (your own with <i>Client authentication</i> on, or a shared company client with no secret). It needs:</div>' +
      '<div>Valid redirect URI: ' + copy(C.callback) + '</div><div>Web origin: ' + copy(C.home.replace(/\/$/, '')) + '</div><div>Valid post logout redirect URI, only for the sign-out switch above: ' + copy(C.home) + '</div></div>' +
    '<p class="sub" style="font-size:12px;margin:0">Roles stay in CrewDesk. The first time someone signs in this way, CrewDesk asks whether they already have an account. If they do, they sign in to it once with their CrewDesk password and the two are linked. If they don’t, they get a new agent account with no team. Nothing is matched by name.</p>' +
    '<div class="err"></div><div class="row" style="gap:8px"><button class="btn primary" type="submit">' + (C.on ? 'Save' : 'Turn on single sign-on') + '</button><button class="btn" type="button" data-act="ssoTest">Test the address</button>' + (edit ? '<button type="button" class="btn" data-act="ssoCancel">Cancel</button>' : '') + '</div></form>';
}
// "only through single sign-on": linked accounts (not admins) can't sign in with their CrewDesk password
const ssoOnlyRow = (C) => '<label class="ssoonly"><input type="checkbox" data-change="ssoOnly"' + (C.only ? ' checked' : '') + '><span><b>Linked accounts sign in only with “' + esc(C.label || 'Sign in with SSO') + '”</b>' +
  '<span class="sub">Their CrewDesk password stops working, so turning someone off in Keycloak locks them out of CrewDesk too. Admins keep their password, in case Keycloak is down. Calendar apps keep working until you turn the account off here. Accounts that aren’t linked yet keep their password until they link.</span></span></label>';
CHANGE.ssoOnly = async (el) => {
  const on = el.checked;
  try { await api('PUT', '/api/admin/sso/only', { on }); } catch (e) { el.checked = !on; return toast(e.message); }
  toast(on ? 'Linked accounts now sign in only through single sign-on.' : 'Linked accounts can use their CrewDesk password again.', { label: 'Undo', fn: async () => { await api('PUT', '/api/admin/sso/only', { on: !on }); ssoAdminPaint(); } });
};
// who is linked to which single sign-on name; Unlink makes them link again with their CrewDesk password
async function ssoLinksPaint(list) {
  const box = $('#ssoLinks'); if (!box) return;
  const L = list || (await api('GET', '/api/admin/sso/links').catch(() => ({ links: [] }))).links;
  box.innerHTML = !L.length ? '' : '<details class="ssolinks"' + (S.ssoLinksOpen ? ' open' : '') + '><summary data-act="ssoLinksTog">Who’s linked (' + L.length + ')</summary><div class="scroll"><table><thead><tr><th>Person</th><th>CrewDesk username</th><th>Signs in as</th><th>Linked</th><th>Last used</th><th></th></tr></thead><tbody>' +
    L.map((l) => '<tr><td><b>' + esc(l.name) + '</b> <span class="muted" style="font-size:12px">' + esc(l.role) + '</span></td><td>' + esc(l.username) + '</td><td>' + esc(l.as || '') + '</td><td class="muted">' + niceY(zd(l.since)) + '</td><td class="muted">' + (l.lastUsed ? when(l.lastUsed) : 'Not yet') + '</td>' +
      '<td class="right"><button class="btn sm danger" data-act="ssoUnlinkOne" data-id="' + l.id + '" data-name="' + esc(l.name) + '" data-pw="' + (l.hasPassword ? 1 : 0) + '">Unlink</button></td></tr>').join('') + '</tbody></table></div></details>';
}
ACT.ssoLinksTog = (el) => { const d = el.parentNode; d.open = !d.open; S.ssoLinksOpen = d.open; };
ACT.ssoUnlinkOne = async (b) => {
  const id = b.dataset.id, name = b.dataset.name;
  try { const r = await api('DELETE', '/api/admin/sso/links/' + id); ssoLinksPaint(r.links);
    toast('Unlinked ' + name + '. ' + (b.dataset.pw === '1' ? 'They link again with their CrewDesk password.' : 'They have no CrewDesk password: give them a temporary one so they can link again.'), { label: 'Undo', fn: async () => { try { const x = await api('POST', '/api/admin/sso/links/' + id + '/restore'); ssoLinksPaint(x.links); toast('Put back.'); } catch (e) { toast(e.message); } } });
  } catch (e) { toast(e.message); }
};
ACT.ssoEdit = () => ssoAdminPaint(true);
ACT.ssoCancel = () => ssoAdminPaint();
ACT.ssoTest = async (b) => {
  const f = b.closest('form'), err = f.querySelector('.err'); err.textContent = ''; b.disabled = true;
  try { const r = await api('POST', '/api/admin/sso/test', { issuer: f.elements.issuer.value }); toast('Found ' + r.issuer + (r.logout ? '.' : '. It doesn’t offer sign-out, so the sign-out switch won’t do anything.')); }
  catch (e) { err.textContent = e.message; } b.disabled = false;
};
FORM.ssoSave = async (d) => {
  const body = { on: true, issuer: d.issuer, clientId: d.clientId, label: d.label, logout: !!d.logout };
  if (d.secret) body.secret = d.secret;
  await api('PATCH', '/api/admin/sso', body); toast('Single sign-on is on.'); ssoAdminPaint();
};
ACT.ssoOff = async () => { if (!(await ask('Turn off single sign-on? People sign in with their passwords. Accounts created by single sign-on have no password until an admin resets it.', 'Turn off', true))) return; await api('PATCH', '/api/admin/sso', { on: false }); toast('Single sign-on is off.'); ssoAdminPaint(); };
ACT.filter = (b) => { S.filter = b.dataset.v; usersPeople(); };
async function modAdminPaint() {
  const box = $('#modAdmin'); if (!box) return; const r = await api('GET', '/api/admin/modules');
  box.innerHTML = '<h2>Team modules for everyone</h2><p class="sub" style="font-size:13px">Which modules teams can use at all. Switch them for one team above, in the team’s <b>Modules for this team</b>. Switch one off here to turn it off for every team; what’s in it is kept. You see how many teams use each, never what’s in it.</p>' +
    '<div class="lookrows" style="margin-top:12px">' + r.modules.map((x) => '<div class="lookrow"><div><b>' + esc(x.name) + '</b><p class="sub">' + esc(x.about) + ' · ' + (x.departments ? (x.teams === 1 ? '1 department uses it' : x.teams + ' departments use it') : x.teams === 1 ? '1 team uses it' : x.teams + ' teams use it') + '</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="modAllow" data-mod="' + x.id + '"' + (x.allowed ? ' checked' : '') + ' aria-label="Offer ' + esc(x.name) + '"></label></div>').join('') + '</div>';
}
CHANGE.modAllow = async (el) => { await api('PUT', '/api/admin/modules', { module: el.dataset.mod, allowed: el.checked }); toast(el.checked ? 'Managers can turn it on for their teams.' : 'Turned off for every team. Nothing in it was deleted.'); if (S.selTeam && $('#teamGated')) paintTeamGated(S.selTeam); };
CHANGE.wxToggle = async (el) => { const r = await api('PATCH', '/api/admin/settings', { weather: el.checked }); S.me.weather = r.weather; toast(r.weather ? 'Weather is on.' : 'Weather is off for everyone.', { label: 'Undo', fn: async () => { const u = await api('PATCH', '/api/admin/settings', { weather: !r.weather }); S.me.weather = u.weather; route(); } }); route(); };
CHANGE.msgToggle = async (el) => { const r = await api('PATCH', '/api/admin/settings', { messages: el.checked }); toast(r.messages ? 'Messages is on.' : 'Messages is off for everyone. Nothing in it was deleted.'); route(); };
CHANGE.signupToggle = async (el) => { await api('PATCH', '/api/admin/settings', { signup: el.checked }); toast(el.checked ? 'People can now create their own accounts.' : 'Self sign-up is off.'); route(); };
const uname = (id) => (S.users.find((u) => u.id === +id) || {}).name;
CHANGE.role = async (el) => { try { await api('PATCH', '/api/admin/users/' + el.dataset.id, { role: el.value }); toast(uname(el.dataset.id) + ' is now ' + (el.value === 'admin' ? 'an admin' : 'a ' + el.value) + '.'); } catch (e) { toast(e.message); } route(); };
ACT.resetPw = async (b) => { if (!(await ask('Give ' + uname(b.dataset.id) + ' a temporary password? They’ll be signed out and must choose a new one.', 'Give a temporary password', false))) return; const r = await api('POST', '/api/admin/users/' + b.dataset.id + '/reset-password'); const u = S.users.find((x) => x.id === +b.dataset.id); showTemp(u.name, u.username, r.tempPassword, true); route(); };
ACT.resetTfa = async (b) => { if (!(await ask('Turn off two-step sign-in for ' + uname(b.dataset.id) + '? They can set it up again.', 'Turn off two-step sign-in', true))) return; await api('POST', '/api/admin/users/' + b.dataset.id + '/reset-totp'); closeModal(); toast('Two-step sign-in reset.'); route(); };
ACT.toggleUser = async (b) => { const off = b.dataset.v === '1'; if (off && !(await ask('Disable ' + uname(b.dataset.id) + '? They’ll be signed out everywhere.', 'Disable', true))) return; try { await api('PATCH', '/api/admin/users/' + b.dataset.id, { disabled: off }); closeModal(); toast(off ? uname(b.dataset.id) + ' was disabled. Hand over their teams under Teams & access.' : uname(b.dataset.id) + ' can sign in again.'); } catch (e) { toast(e.message); } route(); };
const teamOpts = (sel) => S.adminTeams.teams.map((t) => '<option value="' + t.id + '"' + (+sel === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('');
const peopleOpts = () => S.adminTeams.teams.map((t) => '<optgroup label="' + esc(t.name) + '">' + t.people.filter((p) => !p.username).map((p) => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('') + '</optgroup>').join('');
ACT.newUser = () => modal('<h2>New user</h2><form data-form="newUser"><label class="f">Full name<input name="name" required></label><label class="f">Username<input name="username" required autocomplete="off"></label>' +
  '<label class="f">Role<select name="role"><option value="agent">Agent</option><option value="manager">Manager</option><option value="director">Director</option><option value="admin">Admin</option></select></label>' +
  '<label class="f">Their attendance record<select name="link"><option value="new">Create a new record</option><option value="existing">Link to someone already in the tracker</option><option value="none">None (managers, directors and admins aren’t tracked)</option></select></label>' +
  '<label class="f">Team (for a new record)<select name="teamId"><option value="">No team for now</option>' + teamOpts() + '</select></label><label class="f">Existing person<select name="personId"><option value="">—</option>' + peopleOpts() + '</select></label>' +
  '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create account</button></div></form>');
FORM.newUser = async (d) => {
  const body = { name: d.name, username: d.username, role: d.role };
  if (d.link === 'existing') { if (!d.personId) throw new Error('Choose the existing person.'); body.personId = +d.personId; }
  if (d.link === 'new') { body.createPerson = true; if (d.teamId) body.teamId = +d.teamId; }
  const r = await api('POST', '/api/admin/users', body);
  showTemp(d.name, d.username, r.tempPassword); route();
};
ACT.linkPerson = (b) => modal('<h2>Link ' + esc(uname(b.dataset.id)) + ' to a record</h2><p class="sub">They’ll see that person’s attendance as their own.</p><form data-form="linkPerson"><input type="hidden" name="uid" value="' + b.dataset.id + '"><label class="f">Person<select name="personId" required><option value="">Choose…</option>' + peopleOpts() + '</select></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Link</button></div></form>');
FORM.linkPerson = async (d) => { await api('PATCH', '/api/admin/users/' + d.uid, { personId: +d.personId }); closeModal(); toast('Linked.'); route(); };

// ---------- admin: teams & access ----------
async function viewTeams(sel) {
  const at = await api('GET', '/api/admin/teams'); S.adminTeams = at;
  const shown = at.departments.flatMap((d) => at.teams.filter((x) => x.department_id === d.id)).concat(at.teams.filter((x) => !x.department_id));   // the order of the list on the left
  const t = at.teams.find((x) => x.id === +sel) || shown[0];
  const mgrOpts = (cur) => at.managers.map((m) => '<option value="' + m.id + '"' + (m.id === cur ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('');
  shell('teams', '<header class="between"><div><h1>Teams &amp; access' + helpLink('admin-teams') + '</h1><p class="sub">Group teams into departments (a department’s director oversees its teams), set each team’s manager, and move people between teams. Managers and directors share teams with each other themselves. History always moves with the person.</p></div><div class="row"><button class="btn" data-act="newDept">New department</button><button class="btn primary" data-act="newTeam">New team</button></div></header>' +
    (at.teams.length || at.departments.length ? '<div class="cols"><section class="aside adepts" aria-label="Departments and teams">' + adminDeptList(at, t) + '</section>' +
    (t ?     '<section class="main" style="display:flex;flex-direction:column;gap:16px">' +
      '<form class="card pad between" data-form="teamOwner"><input type="hidden" name="id" value="' + t.id + '"><div><span class="stat" style="border:0;padding:0"><span class="l">Team</span></span><h2 style="font-size:22px">' + esc(t.name) + ' <button type="button" class="linkbtn sm" data-act="renameTeam" data-id="' + t.id + '">Rename</button> <button type="button" class="linkbtn sm danger" data-act="deleteTeam" data-id="' + t.id + '">Delete team</button></h2></div>' +
        '<div class="row"><label class="f">Department<select name="departmentId" style="min-width:180px"><option value="">No department</option>' + at.departments.map((d) => '<option value="' + d.id + '"' + (d.id === t.department_id ? ' selected' : '') + '>' + esc(d.name) + '</option>').join('') + '</select></label><label class="f">Manager<select name="ownerId" style="min-width:180px"><option value="">No manager</option>' + mgrOpts(t.owner_id) + '</select></label><button class="btn dark" type="submit">Save</button></div><div class="err" style="flex-basis:100%"></div></form>' +
      '<div class="card pad" id="teamGated" data-team="' + t.id + '" hidden></div>' +
      '<div class="card"><div class="cardhead"><h2>People on this team</h2></div>' + (t.people.length ? t.people.map((p) => moveRow(p, at.teams.filter((x) => x.id !== t.id), true, false)).join('') : '<p class="empty">No one yet.</p>') + '</div>' +
      adminAlsoOn(t, at) +
    '</section>' : '<section class="main"><div class="card pad"><p class="sub">No teams yet. Click <b>New team</b> to create the first one.</p></div></section>') + '</div>' : '<div class="card pad"><p class="sub">No teams yet. Create the first one.</p></div>') +
    (at.unassigned.length ? '<div class="card"><div class="cardhead"><h2>Not on a team</h2><span class="muted" style="font-size:12px">' + at.unassigned.length + ' tracking on their own</span></div>' + at.unassigned.map((p) => moveRow(p, at.teams, false, false)).join('') + '</div>' : '') +
    '<section class="card pad" id="modAdmin"></section>');   // which modules are offered to teams at all
  S.selTeam = t && t.id;
  if (t) paintTeamGated(t.id);
  modAdminPaint();
}
// the left column: each department with its director and its teams, then the teams with no department
function adminDeptList(at, sel) {
  const tile = (x) => '<button class="ateam' + (sel && x.id === sel.id ? ' on' : '') + '" data-act="selTeam" data-id="' + x.id + '"' + (sel && x.id === sel.id ? ' aria-current="true"' : '') + '><span class="between"><b>' + esc(x.name) + '</b><span class="muted">' + x.people.length + (x.people.length === 1 ? ' person' : ' people') + '</span></span>' +
    '<span class="' + (x.owner ? 'muted' : 'ateamwarn') + '">' + (x.owner ? 'Manager: ' + esc(x.owner) : 'No manager') + '</span></button>';
  const box = (head, teams, empty) => '<div class="card adept">' + head + '<div class="ateams">' + (teams.length ? teams.map(tile).join('') : '<p class="empty" style="padding:6px 4px">' + empty + '</p>') + '</div></div>';
  const loose = at.teams.filter((x) => !x.department_id);
  return at.departments.map((d) => box('<div class="adepthd"><div><h2>' + esc(d.name) + '</h2><span class="' + (d.director ? 'muted' : 'ateamwarn') + '">' + (d.director ? 'Director: ' + esc(d.director) : 'No director') + '</span></div><button class="linkbtn" data-act="editDept" data-id="' + d.id + '">Edit</button></div>',
      at.teams.filter((x) => x.department_id === d.id), 'No teams yet. Open a team and choose this department.')).join('') +
    (loose.length || !at.departments.length ? box('<div class="adepthd"><div><h2>No department</h2><span class="muted">' + (at.departments.length ? 'Teams without a director' : 'Departments are optional: add one when a director should oversee a group of teams.') + '</span></div></div>', loose, 'None.') : '');
}
ACT.editDept = (b) => { const d = S.adminTeams.departments.find((x) => x.id === +b.dataset.id);
  modal('<h2>Edit ' + esc(d.name) + '</h2><form data-form="editDept"><input type="hidden" name="id" value="' + d.id + '"><label class="f">Department name<input name="name" value="' + esc(d.name) + '" required maxlength="80"></label>' +
    '<label class="f">Director<select name="directorId"><option value="">No director</option>' + S.adminTeams.directors.map((m) => '<option value="' + m.id + '"' + (m.id === d.director_id ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select></label>' +
    (S.adminTeams.directors.length ? '' : '<p class="sub" style="font-size:13px">No directors yet: make someone a director under Users &amp; roles.</p>') +
    '<div class="err"></div><div class="acts" style="justify-content:space-between"><button type="button" class="linkbtn danger" data-act="delDept" data-id="' + d.id + '">Delete department</button><span class="row"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></span></div></form>'); };
FORM.editDept = async (d) => { await api('PATCH', '/api/admin/departments/' + d.id, { name: d.name, directorId: d.directorId ? +d.directorId : null }); closeModal(); toast('Saved.'); route(); };
// the team's modules: a switch for each, as the team's manager and director have under Team overview › Actions › Modules. Never what's in them.
async function paintTeamGated(tid) {
  const box = $('#teamGated'); if (!box) return;
  const r = await api('GET', '/api/admin/teams/' + tid + '/modules').catch(() => ({ modules: [] })); if (!$('#teamGated')) return;
  const ms = r.modules.filter((m) => m.allowed), off = r.modules.filter((m) => !m.allowed);
  box.innerHTML = '<h2>Modules for this team</h2><p class="sub" style="font-size:13px;margin:4px 0 10px">Extra features this team uses. The team’s manager runs them' + (ms.some((m) => !m.gate) ? ', and can switch most of them too' : '') + '. Turning one off hides it and keeps everything in it. You never see what’s in them.</p>' +
    (ms.length ? '<div class="lookrows">' + ms.map((m) => '<div class="lookrow"><div><b>' + esc(m.name) + '</b>' + (m.gate ? ' <span class="pill">Admin or director</span>' : '') + '<p class="sub">' + esc(m.about) + (m.locked ? ' <b>Stays on while ' + esc(m.needed) + ' is on.</b>' : '') + '</p></div><label class="lookcb tgl"><input type="checkbox" role="switch" data-change="teamGated" data-team="' + tid + '" data-mod="' + m.id + '"' + (m.on ? ' checked' : '') + (m.locked ? ' disabled' : '') + ' aria-label="' + esc(m.name) + '"></label></div>').join('') + '</div>' : '') +
    (off.length ? '<p class="sub" style="font-size:13px;margin:10px 0 0">Turned off for everyone: ' + off.map((m) => esc(m.name)).join(', ') + '. Turn them back on under <b>Team modules for everyone</b> at the bottom of this page.</p>' : '');
  box.hidden = false;
}
CHANGE.teamGated = async (el) => { try { await api('PUT', '/api/admin/teams/' + el.dataset.team + '/modules', { module: el.dataset.mod, on: el.checked }); toast(el.checked ? 'Turned on for this team.' : 'Turned off. Everything in it is kept.'); paintTeamGated(el.dataset.team); } catch (e) { el.checked = !el.checked; toast(e.message); } };
// agents from other teams in the department who are also on this one (up to two extra teams each); their records stay with their home team
function adminAlsoOn(t, at) {
  const same = at.teams.filter((x) => x.id !== t.id && t.department_id && x.department_id === t.department_id), on = new Set(t.extras.map((x) => x.id));
  const cands = same.flatMap((x) => x.people.filter((p) => !on.has(p.id) && p.extraCount < at.maxExtra).map((p) => ({ ...p, home: x.name }))).sort((a, b) => a.name.localeCompare(b.name));
  return '<div class="card"><div class="cardhead"><h2>Also on this team</h2><span class="muted" style="font-size:12px">Cross-trained agents, up to ' + at.maxExtra + ' extra teams each</span></div>' +
    (t.extras.length ? t.extras.map((p) => '<div class="between" style="align-items:center;padding:10px 20px;border-top:1px solid var(--line2)"><span><b>' + esc(p.name) + '</b>' + (p.username ? ' <span class="muted" style="font-size:12px">' + esc(p.username) + '</span>' : '') + ' <span class="pill">Home: ' + esc(p.home) + '</span></span>' +
      '<button type="button" class="linkbtn danger" data-act="extraRemove" data-pid="' + p.id + '" data-tid="' + t.id + '" data-tname="' + esc(t.name) + '" data-name="' + esc(p.name) + '">Remove</button></div>').join('') : '<p class="empty">No one from other teams.</p>') +
    (!t.department_id ? '<p class="sub" style="font-size:13px;padding:0 20px 14px">Put this team in a department to add agents from its other teams.</p>' : cands.length ? '<div style="padding:10px 20px 14px;border-top:1px solid var(--line2)"><label class="row muted" style="gap:8px;align-items:center;font-size:13px">Add an agent from another team<select data-change="extraAdd2" data-tid="' + t.id + '" data-tname="' + esc(t.name) + '" style="height:34px"><option value="">Choose…</option>' +
      cands.map((c) => '<option value="' + c.id + '" data-name="' + esc(c.name) + '">' + esc(c.name) + ' (' + esc(c.home) + ')</option>').join('') + '</select></label></div>' : '') + '</div>';
}
const moveRow = (p, teams, canUnassign, link) => '<div class="between" style="align-items:center;padding:10px 20px;border-top:1px solid var(--line2)"><span>' + (link ? '<a href="#/person/' + p.id + '" style="color:inherit;text-decoration:none;font-weight:600">' + esc(p.name) + '</a>' : '<b>' + esc(p.name) + '</b>') + (p.username ? ' <span class="muted" style="font-size:12px">' + esc(p.username) + '</span>' : '') + '</span>' +
  '<span class="row" style="gap:14px;align-items:center"><button type="button" class="linkbtn" style="font-size:13px;font-weight:500" data-act="mergeAdmin" data-id="' + p.id + '" data-name="' + esc(p.name) + '">Merge a duplicate in…</button>' +
  '<label style="display:flex;gap:8px;align-items:center;font-size:13px" class="muted">' + (canUnassign ? 'Move to' : 'Add to') + '<select data-change="move" data-id="' + p.id + '" style="height:34px"><option value="">Choose a team…</option>' + teams.map((x) => '<option value="' + x.id + '">' + esc(x.name) + '</option>').join('') + (canUnassign ? '<option value="none">No team</option>' : '') + '</select></label></span></div>';
ACT.selTeam = (b) => { location.hash = '#/admin/teams/' + b.dataset.id; };
ACT.newDept = () => modal('<h2>New department</h2><form data-form="newDept"><label class="f">Department name<input name="name" required maxlength="80" placeholder="Customer Support"></label><label class="f">Director<select name="directorId"><option value="">Choose later</option>' + S.adminTeams.directors.map((m) => '<option value="' + m.id + '">' + esc(m.name) + '</option>').join('') + '</select></label>' +
  (S.adminTeams.directors.length ? '' : '<p class="sub" style="font-size:13px">No directors yet: make someone a director under Users &amp; roles.</p>') + '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create department</button></div></form>');
FORM.newDept = async (d) => { await api('POST', '/api/admin/departments', { name: d.name, directorId: d.directorId ? +d.directorId : null }); closeModal(); toast(d.name + ' created. Put teams in it from each team’s settings below.'); route(); };
ACT.delDept = async (b) => { const d = S.adminTeams.departments.find((x) => x.id === +b.dataset.id); closeModal(); if (!(await ask('Delete ' + d.name + '? Its ' + d.teams + ' team' + (d.teams === 1 ? '' : 's') + ' stay as they are, with their managers, just without a department or director. Its department notes are deleted with it; a director can download them first from Account › Backup & restore.', 'Delete department', true))) return; await api('DELETE', '/api/admin/departments/' + d.id); toast(d.name + ' deleted.'); route(); };
ACT.mergeAdmin = (b) => { S.person = { person: { id: +b.dataset.id, name: b.dataset.name } }; ACT.mergeInto(); };
ACT.newTeam = () => modal('<h2>New team</h2><form data-form="newTeam"><label class="f">Team name<input name="name" required></label><label class="f">Department<select name="departmentId"><option value="">No department</option>' + S.adminTeams.departments.map((d) => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('') + '</select></label><label class="f">Manager<select name="ownerId"><option value="">No manager yet</option>' + S.adminTeams.managers.map((m) => '<option value="' + m.id + '">' + esc(m.name) + '</option>').join('') + '</select></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create team</button></div></form>');
FORM.newTeam = async (d) => { const r = await api('POST', '/api/admin/teams', { name: d.name, ownerId: d.ownerId ? +d.ownerId : null, departmentId: d.departmentId ? +d.departmentId : null }); closeModal(); location.hash = '#/admin/teams/' + r.id; };
ACT.renameTeam = (b) => { const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); modal('<h2>Rename team</h2><form data-form="renameTeam"><input type="hidden" name="id" value="' + t.id + '"><label class="f">Team name<input name="name" value="' + esc(t.name) + '" required></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>'); };
ACT.deleteTeam = (b) => {
  const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); if (!t) return;
  modal('<h2>Delete ' + esc(t.name) + '?</h2><p>' + (t.people.length ? 'Its <b>' + t.people.length + ' ' + (t.people.length === 1 ? 'person' : 'people') + '</b> will be set to <b>No team</b>. They keep their sign-ins and full history, and can be added to another team any time.' : 'No one is on this team.') + '</p>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn danger" data-act="confirmDeleteTeam" data-id="' + t.id + '">Delete team</button></div>');
};
ACT.confirmDeleteTeam = async (b) => { const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); const r = await api('DELETE', '/api/admin/teams/' + b.dataset.id); closeModal(); toast(t.name + ' deleted. ' + r.moved + ' ' + (r.moved === 1 ? 'person is' : 'people are') + ' now on no team.' + extrasNote(r)); if (S.homeTeam === +b.dataset.id) S.homeTeam = null; location.hash = '#/admin/teams'; route(); };
FORM.renameTeam = async (d) => { await api('PATCH', '/api/teams/' + d.id, { name: d.name }); closeModal(); route(); };
FORM.teamOwner = async (d) => { const r = await api('PATCH', '/api/teams/' + d.id, { ownerId: d.ownerId ? +d.ownerId : null, departmentId: d.departmentId ? +d.departmentId : null }); toast('Saved. The team keeps all its people and history.' + extrasNote(r)); route(); };
// after a move or a department change: extra teams that no longer fit came off
const extrasNote = (r) => (r && r.extrasRemoved ? ' ' + r.extrasRemoved + (r.extrasRemoved === 1 ? ' extra team was' : ' extra teams were') + ' removed because ' + (r.extrasRemoved === 1 ? 'it’s' : 'they’re') + ' no longer in the same department as the agent’s home team.' : '');
CHANGE.move = async (el) => { if (!el.value) return; const r = await api('POST', '/api/people/' + el.dataset.id + '/move', { teamId: el.value === 'none' ? null : +el.value }); toast((el.value === 'none' ? 'Removed from the team. They keep tracking on their own.' : 'Moved. Their full history went with them.') + extrasNote(r)); route(); };

// ---------- admin: holidays ----------
async function viewHolidays() {
  const [{ holidays }, al, pd] = await Promise.all([api('GET', '/api/holidays'), api('GET', '/api/admin/att-lines'), api('GET', '/api/admin/payday').catch(() => ({ anchor: null, next: [] }))]); S.holidays = holidays;
  const L = al.lines, num = (k, label) => '<label class="f">' + label + '<span class="row" style="gap:6px;align-items:center"><input name="' + k + '" type="number" min="0.01" max="50" step="0.01" value="' + L[k] + '" required style="width:90px">%</span></label>';
  const rule = (h) => h.kind === 'fixed' ? MONTHS[h.month - 1] + ' ' + h.day + ', every year' : h.kind === 'nth' ? ['', '1st', '2nd', '3rd', '4th', 'Last'][h.nth] + ' ' + WD[h.weekday] + ' of ' + MONTHS[h.month - 1] : 'Once: ' + fmt(h.date);
  const t = todayD(), prev = holidaysBetween(t, addDays(edate(t, 12), -1)), tdy = iso(t);
  shell('holidays', '<header class="between"><div><h1>Holidays' + helpLink('admin-holidays') + '</h1><p class="sub">Company-wide. Holiday hours come out of everyone’s scheduled hours. A change only applies from its start date, so past windows keep their numbers.</p></div><button class="btn primary" data-act="holidayForm">Add holiday</button></header>' +
    '<div class="cols"><section class="card scroll main"><table><thead><tr><th>Holiday</th><th>Date rule</th><th>Weekends</th><th class="num">Hours</th><th>Active</th><th class="right"><span class="sr">Actions</span></th></tr></thead><tbody>' +
      holidays.map((h) => { const retired = h.active_until && h.active_until < tdy; return '<tr' + (retired ? ' style="opacity:.55"' : '') + '><td><b>' + esc(h.name) + '</b></td><td>' + rule(h) + '</td><td>' + (h.kind === 'once' ? '—' : h.shift ? 'Nearest weekday' : 'No shift') + '</td><td class="num">' + hrs(h.hours) + '</td>' +
        '<td class="muted">' + (h.active_from > '2000-01-01' ? 'From ' + niceY(h.active_from) : 'Always') + (h.active_until ? (retired ? ' · ended ' : ' · until ') + niceY(h.active_until) : '') + '</td>' +
        '<td class="right nowrap"><button class="btn sm" data-act="holidayForm" data-id="' + h.id + '">Edit</button> ' + (h.active_until ? '<button class="btn sm" data-act="unretire" data-id="' + h.id + '">Restore</button>' : '<button class="btn sm" data-act="retire" data-id="' + h.id + '">Retire</button>') + '</td></tr>'; }).join('') +
    '</tbody></table></section><aside class="aside"><section class="card pad"><h2 style="margin-bottom:4px">Attendance lines</h2><p class="sub" style="margin-bottom:12px">Company-wide. Where someone’s absent % turns at risk, passes the middle line and turns critical, everywhere in CrewDesk. You set the numbers only; you don’t see anyone’s attendance.</p>' +
      '<form data-form="attLines" class="row" style="gap:12px;flex-wrap:wrap;align-items:flex-end">' + num('risk', 'At risk') + num('mid', 'Middle line') + num('crit', 'Critical') + '<button class="btn">Save</button><div class="err"></div></form>' +
      (L.risk !== al.defaults.risk || L.mid !== al.defaults.mid || L.crit !== al.defaults.crit ? '<p class="muted" style="margin-top:8px;font-size:12px">The starting lines were ' + al.defaults.risk + '%, ' + al.defaults.mid + '% and ' + al.defaults.crit + '%.</p>' : '') + '</section>' + paydayCard(pd) + '<section class="card pad"><h2 style="margin-bottom:8px">Next 12 months</h2><div class="list">' + (prev.length ? prev.map((p) => '<div class="between" style="align-items:center"><span><b>' + esc(p.name) + '</b></span><span class="muted">' + nice(p.date) + ', ' + p.date.getFullYear() + ' · ' + hrs(p.hours) + ' hrs</span></div>').join('') : '<div class="muted">None.</div>') +
      '</div><p class="sub" style="margin-top:8px;font-size:13px">Total ' + hrs(prev.reduce((a, p) => a + p.hours, 0)) + ' hrs.</p></section></aside></div>');
}
ACT.holidayForm = (b) => {
  const h = S.holidays.find((x) => x.id === +(b.dataset.id || 0)) || { name: '', kind: 'fixed', month: 1, day: 1, nth: 1, weekday: 1, date: iso(todayD()), hours: 8, shift: 1, active_from: iso(todayD()), active_until: null };
  const o = (arr, cur) => arr.map(([v, l]) => '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + l + '</option>').join('');
  modal('<h2>' + (h.id ? 'Edit holiday' : 'Add a holiday') + '</h2><form data-form="holiday"><input type="hidden" name="id" value="' + (h.id || '') + '"><label class="f">Name<input name="name" value="' + esc(h.name) + '" required></label>' +
    '<label class="f">How the date is set<select name="kind" data-change="hkind">' + o([['fixed', 'Same date every year'], ['nth', 'Nth weekday of a month'], ['once', 'One time only']], h.kind) + '</select></label>' +
    '<div class="row" data-k="fixed"><label class="f">Month<select name="month">' + o(MONTHS.map((m, i) => [i + 1, m]), h.month) + '</select></label><label class="f">Day<input name="day" type="number" min="1" max="31" value="' + (h.day || 1) + '" style="width:80px"></label></div>' +
    '<div class="row" data-k="nth"><label class="f">Which<select name="nth">' + o([[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [5, 'Last']], h.nth) + '</select></label><label class="f">Weekday<select name="weekday">' + o(WD.map((w, i) => [i, w]), h.weekday) + '</select></label><label class="f">of<select name="nthMonth">' + o(MONTHS.map((m, i) => [i + 1, m]), h.month) + '</select></label></div>' +
    '<div class="row" data-k="once"><label class="f">Date<input name="date" type="date" value="' + (h.date || iso(todayD())) + '"></label></div>' +
    '<div class="row"><label class="f">Hours<input name="hours" type="number" step="0.5" min="0.5" max="24" value="' + h.hours + '" style="width:90px"></label><label class="f">Active from<input name="active_from" type="date" value="' + (h.active_from > '2000-01-01' ? h.active_from : '') + '"></label><label class="f">Until (optional)<input name="active_until" type="date" value="' + (h.active_until || '') + '"></label></div>' +
    '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="shift"' + (h.shift ? ' checked' : '') + '>Move to the nearest weekday when it falls on a weekend</label><div class="err"></div>' +
    '<div class="acts" style="justify-content:space-between">' + (h.id ? '<button type="button" class="btn danger" data-act="deleteHoliday" data-id="' + h.id + '">Delete</button>' : '<span></span>') + '<span><button type="button" class="btn" data-act="closeModal">Cancel</button> <button class="btn primary" type="submit">Save</button></span></div></form>');
  CHANGE.hkind($('#modalBody select[name=kind]'));
};
CHANGE.hkind = (el) => { document.querySelectorAll('#modalBody [data-k]').forEach((r) => { r.hidden = r.dataset.k !== el.value; }); };
FORM.holiday = async (d) => {
  const body = { name: d.name, kind: d.kind, hours: +d.hours, shift: d.shift, active_from: d.active_from || '2000-01-01', active_until: d.active_until || null, month: d.kind === 'nth' ? +d.nthMonth : +d.month, day: +d.day, nth: +d.nth, weekday: +d.weekday, date: d.date };
  await api(d.id ? 'PATCH' : 'POST', d.id ? '/api/admin/holidays/' + d.id : '/api/admin/holidays', body); closeModal(); toast('Holiday saved.'); route();
};
// paydays: every other week, counted 14 days at a time from one payday. Everyone sees them on their Calendar.
function paydayCard(pd) {
  return '<section class="card pad"><h2 style="margin-bottom:4px">Paydays</h2><p class="sub" style="margin-bottom:12px">Every other week, for the whole company. Pick any one payday and CrewDesk marks every 14 days from it on everyone’s Calendar. A payday on a weekend or holiday is shown on that day.</p>' +
    '<form data-form="payday" class="row" style="gap:12px;flex-wrap:wrap;align-items:flex-end"><label class="f">A payday<input type="date" name="anchor" value="' + esc(pd.anchor || '') + '"></label><button class="btn">Save</button>' + (pd.anchor ? '<button type="button" class="btn" data-act="paydayClear">Clear</button>' : '') + '<div class="err"></div></form>' +
    (pd.next && pd.next.length ? '<p class="muted" style="margin-top:8px;font-size:12px">Next: ' + pd.next.map((d) => nice(parse(d))).join(', ') + '</p>' : '<p class="muted" style="margin-top:8px;font-size:12px">Not set: no paydays show.</p>') + '</section>';
}
async function paydaySet(anchor, before) {
  await api('PUT', '/api/admin/payday', { anchor }); route();
  toast(anchor ? 'Paydays saved. Everyone sees them on their Calendar.' : 'Paydays cleared.', { label: 'Undo', fn: async () => { await api('PUT', '/api/admin/payday', { anchor: before || '' }); route(); toast('Put back.'); } });
}
FORM.payday = async (d) => { if (!d.anchor) throw new Error('Pick a payday, or use Clear.'); const before = (await api('GET', '/api/admin/payday')).anchor; await paydaySet(d.anchor, before); };
ACT.paydayClear = async () => { const before = (await api('GET', '/api/admin/payday')).anchor; await paydaySet('', before); };
FORM.attLines = async (d) => {
  const before = (await api('GET', '/api/admin/att-lines')).lines, r = await api('PUT', '/api/admin/att-lines', { risk: +d.risk, mid: +d.mid, crit: +d.crit });
  Object.assign(TH, { risk: r.lines.risk / 100, mid: r.lines.mid / 100, crit: r.lines.crit / 100 }); route();
  toast('Attendance lines saved: ' + r.lines.risk + '%, ' + r.lines.mid + '% and ' + r.lines.crit + '%. Everyone sees them the next time a page loads.', { label: 'Undo', fn: async () => {
    const b = await api('PUT', '/api/admin/att-lines', before); Object.assign(TH, { risk: b.lines.risk / 100, mid: b.lines.mid / 100, crit: b.lines.crit / 100 }); route(); toast('Put back.'); } });
};
ACT.retire = async (b) => { await api('PATCH', '/api/admin/holidays/' + b.dataset.id, { active_until: iso(addDays(todayD(), -1)) }); toast('Retired from today. Past windows still count it.'); route(); };
ACT.unretire = async (b) => { await api('PATCH', '/api/admin/holidays/' + b.dataset.id, { active_until: null }); toast('Holiday restored.'); route(); };
ACT.deleteHoliday = async (b) => { if (!(await ask('Delete this holiday completely? Past windows will no longer count it. To stop it going forward instead, use Retire.', 'Delete holiday', true))) return; await api('DELETE', '/api/admin/holidays/' + b.dataset.id); closeModal(); toast('Deleted.'); route(); };

// ---------- admin: activity & backups ----------
// ---------- admin: storage & backups ----------
const bytesTxt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' bytes');
// ---------- admin: Health ----------
const hState = (lvl, txt) => '<span class="hstate ' + lvl + '">' + txt + '</span>';
const hRow = (label, state, detail) => '<div class="hrow"><b>' + label + '</b><div>' + state + (detail ? '<p class="sub">' + detail + '</p>' : '') + '</div></div>';
// Health > Server settings: what a host used to give CrewDesk as environment variables. One the host still gives wins, and is locked here.
function srvSetCard(V) {
  const lock = (h) => (h ? ' disabled' : ''), byHost = (h) => (h ? ' <span class="muted" style="font-weight:400">(set by the host)</span>' : ''), note = (t) => '<span class="sub" style="font-size:12px">' + t + '</span>';
  let zones = []; try { zones = Intl.supportedValuesOf('timeZone'); } catch {}
  const picked = V.tz.host || V.tz.saved ? V.tz.value : ''; if (picked && !zones.includes(picked)) zones.unshift(picked);
  const num = (k, label, max) => '<label class="f" style="flex:1 1 120px">' + label + byHost(V.keep[k].host) + '<input type="number" name="' + k + '" min="1" max="' + max + '" value="' + V.keep[k].value + '"' + lock(V.keep[k].host) + ' required></label>';
  const C = V.certs, certs = C.list.length ? '<div class="sub" style="font-size:13px">Trusted now: ' + C.list.map((c) => '<b>' + esc(c.name) + '</b>' + (c.expires ? ' (until ' + niceY(new Date(c.expires)) + ')' : '')).join(', ') + '.</div>' : '';
  return '<section class="card pad"><h2>Server settings</h2><p class="sub" style="font-size:13px;margin-top:4px">What CrewDesk needs to know about where it runs. A setting the host gives CrewDesk itself is locked here.</p>' +
    '<form data-form="srvSave" class="ssoform">' +
    '<label class="f">Time zone' + byHost(V.tz.host) + '<select name="tz"' + lock(V.tz.host) + '>' + (V.tz.host ? '' : '<option value=""' + (picked ? '' : ' selected') + '>Not set</option>') + zones.map((z) => '<option' + (z === picked ? ' selected' : '') + '>' + esc(z) + '</option>').join('') + '</select>' +
      note('Decides what “today” is, when the nightly backup runs, and the zone for anyone who hasn’t picked their own. Set it once: changing it later moves calendar entries that were saved without a zone.') + '</label>' +
    '<label class="f">CrewDesk’s address' + byHost(V.address.host) + '<input name="address" value="' + esc(V.address.value) + '" placeholder="' + esc(V.address.seen) + '" autocomplete="off"' + lock(V.address.host) + '>' +
      note('Leave it blank unless single sign-on shows the wrong return address. Blank means the address people came in on, right now ' + esc(V.address.seen) + '.') + '</label>' +
    '<label class="f">Proxies in front of CrewDesk' + byHost(V.hops.host) + '<select name="hops"' + lock(V.hops.host) + '>' + [1, 2, 3, 4, 5].map((n) => '<option' + (n === V.hops.value ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
      note('Usually 1. What CrewDesk sees, above, says when this needs changing.') + '</label>' +
    '<label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" name="sharedAddr"' + (V.sharedAddr ? ' checked' : '') + ' style="margin-top:4px"><span>Everyone reaches CrewDesk from the same address<br>' +
      note('Only when the host hides people’s own addresses, so What CrewDesk sees shows the same one for everyone whatever Proxies in front is set to. It raises the limits on wrong sign-ins, recovery codes, calendar apps and new accounts that count per address, so one person’s mistakes can’t lock out everyone. Each account still locks after 5 wrong passwords.') + '</span></label>' +
    '<div><div class="row">' + num('keepDaily', 'Nightly backups kept', 60) + num('keepWeekly', 'Weekly', 52) + num('keepMonthly', 'Monthly', 36) + '</div>' + note('The last so many nights, then one a week, then one a month.') + '</div>' +
    '<label class="f">Company certificates' + (C.host ? ' <span class="muted" style="font-weight:400">(the host gives CrewDesk some too)</span>' : '') + '<textarea name="certs" rows="4" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----"' + lock(!C.can) + ' style="font-family:ui-monospace,monospace;font-size:12px">' + esc(C.pem) + '</textarea>' +
      note(C.can ? 'Only if single sign-on or Nextcloud uses your company’s own certificate authority: paste its certificate here as text. Clear the box to remove them.' : 'This needs Node 24.5 or newer. Until then the host gives CrewDesk the certificate file.') + '</label>' + certs +
    '<div class="row"><button class="btn primary">Save</button></div></form></section>';
}
FORM.srvSave = async (d) => {
  const body = {}; for (const k of ['tz', 'address', 'certs']) if (d[k] != null) body[k] = d[k];
  for (const k of ['hops', 'keepDaily', 'keepWeekly', 'keepMonthly']) if (d[k] != null) body[k] = +d[k];
  body.sharedAddr = !!d.sharedAddr;
  await api('PATCH', '/api/admin/server-settings', body); toast('Saved.'); viewHealth();
};
// ---------- Server load: CPU, memory and network, live while the Health page is open ----------
let HLOAD_T = null;
function hSpark(series, max, cls) {   // the last 15 minutes as a small line; newest on the right
  const W = 180, Hh = 40, n = Math.max(2, series.length), pts = [];   // (less than 15 minutes since a restart: stretched over what there is)
  series.forEach((v, i) => { if (v == null) return; const x = W - (series.length - 1 - i) * (W / (n - 1)), y = Hh - 2 - (max > 0 ? Math.min(1, v / max) : 0) * (Hh - 4); pts.push(x.toFixed(1) + ',' + y.toFixed(1)); });
  return pts.length > 1 ? '<polyline class="' + cls + '" points="' + pts.join(' ') + '"/>' : '';
}
async function healthLoad() {
  clearTimeout(HLOAD_T);
  const box = $('#hload .hload'); if (!box) return;
  let L; try { L = await api('GET', '/api/admin/health/load'); } catch { L = null; }
  if (!$('#hload .hload')) return;   // left the page meanwhile
  if (L) {
    const H = L.history, cpu = H.map((p) => p[1]), mem = H.map((p) => p[2]), rx = H.map((p) => p[3]), tx = H.map((p) => p[4]);
    const svg = (inner) => '<svg class="hspark" viewBox="0 0 180 40" preserveAspectRatio="none" aria-hidden="true">' + inner + '</svg>';
    const pc = L.now ? L.now.cpu : null, mu = L.memory.used / L.memory.limit * 100, rate = (v) => (v == null ? '—' : v < 1000 ? Math.round(v) + ' B/s' : bytesTxt(v) + '/s');
    const netMax = Math.max(1, ...rx.filter((v) => v != null), ...tx.filter((v) => v != null));
    const cores = (L.cores % 1 ? L.cores.toFixed(1) : L.cores) + (L.cores === 1 ? ' core' : ' cores');
    const tile = (label, big, sub, chart, lvl) => '<div class="hlt' + (lvl ? ' ' + lvl : '') + '"><span class="hltk">' + label + '</span><b class="hltv">' + big + '</b><span class="sub">' + sub + '</span>' + chart + '</div>';
    const lv = (p) => (p == null ? '' : p >= 90 ? 'bad' : p >= 75 ? 'warn' : '');
    box.innerHTML = '<div class="hlts">' +
      tile('CPU', pc == null ? '—' : Math.round(pc) + '%', 'of ' + cores + (L.coresLimited ? ' (this container’s limit)' : ''), svg(hSpark(cpu, 100, 'l0')), lv(pc)) +
      tile('Memory', bytesTxt(L.memory.used), 'of ' + bytesTxt(L.memory.limit) + (L.memory.limited ? ' limit' : ' on this machine') + ' (' + Math.round(mu) + '%) · the app itself ' + bytesTxt(L.app.rss), svg(hSpark(mem, L.memory.limit, 'l1')), lv(mu)) +
      (L.net ? tile('Network', '<span class="hin">In ' + rate(L.now && L.now.rx) + '</span><span class="hout">Out ' + rate(L.now && L.now.tx) + '</span>', 'Busiest in the last 15 minutes: ' + rate(netMax), svg(hSpark(rx, netMax, 'l2') + hSpark(tx, netMax, 'l3'))) : tile('Network', '—', 'CrewDesk can’t read network numbers here.', '')) +
      '</div><p class="sub hlnote">Updates every ' + L.every + ' seconds; the lines show the last 15 minutes' + (H.length < 180 ? ', or since CrewDesk started if that was more recent' : '') + '. ' +
      (L.source === 'process' ? 'CrewDesk isn’t in a container here, so CPU is this program alone and memory is the whole machine’s.' : 'These are the whole container’s, so the virus scanner and snapshot helper count too.') + '</p>';
  } else box.innerHTML = '<p class="sub">CrewDesk couldn’t read its load just now.</p>';
  HLOAD_T = setTimeout(() => { if (document.hidden) { HLOAD_T = setTimeout(healthLoad, 5000); return; } healthLoad(); }, 5000);
}
async function viewHealth() {
  const [H, V, SU, SS] = await Promise.all([api('GET', '/api/admin/health'), api('GET', '/api/admin/server-settings'), api('GET', '/api/admin/setup'), api('GET', '/api/admin/sso/stale')]); if (S.me.admin) S.me.admin.alerts = H.alerts;
  const d = H.disk, B = H.backups, ck = B.check, st = B.status, F = H.files, O = H.offsite, hp = H.helpers || {};
  const diskRow = d ? hRow('Drive', hState(d.level, d.level === 'ok' ? 'Plenty of room' : d.level === 'warn' ? 'Filling up' : 'Almost full'),
    '<b>' + bytesTxt(d.free) + '</b> free of ' + bytesTxt(d.total) + ' (' + d.used + '% used).' + (d.level !== 'ok' ? ' Free up room under <a href="#/admin/storage">Storage &amp; backups › Space</a> (old pictures, fewer backups kept), or move CrewDesk to a bigger drive.' : '') +
    '<span class="hbar"><i class="' + d.level + '" style="width:' + Math.min(100, d.used) + '%"></i></span>') : hRow('Drive', hState('warn', 'Unknown'), 'CrewDesk couldn’t read the drive’s size.');
  const used = H.data, bkRow = hRow('Nightly backup', !B.last ? hState('bad', 'None yet') : st && !st.ok ? hState('bad', 'Last one failed') : B.last < iso(addDays(todayD(), -1)) ? hState('warn', 'Overdue') : hState('ok', 'Up to date'),
    (B.last ? 'Last backup <b>' + nice(parse(B.last)) + '</b>, ' + B.count + ' kept. ' : '') + 'Runs every night at ' + B.nightly + '.' + (st && !st.ok ? ' It stopped with: ' + esc(st.error) + '.' : ''));
  const ckRow = hRow('Restore check', !ck ? hState('warn', 'Not checked yet') : ck.ok ? hState('ok', 'Passed') : hState('bad', 'Found a problem'),
    (ck ? (ck.backup ? 'Checked the backup from <b>' + nice(parse(ck.backup)) + '</b> ' + timeAgo(ck.at) + '. ' : '') + (ck.ok ? 'Its database opens, passes SQLite’s integrity check, and has ' + (ck.counts.users || 0) + ' accounts, ' + (ck.counts.entries || 0) + ' attendance entries, ' + (ck.counts.pictures || 0) + ' pictures' + (ck.counts.files != null ? ' and ' + ck.counts.files + ' files' : '') + ' in it.' + (ck.counts.onNextcloud ? ' ' + ck.counts.onNextcloud + ' files are kept on Nextcloud, not in the nightly backup.' : '') : esc(ck.problems.join(' '))) + ' ' : '') +
    'CrewDesk checks the newest backup once a week by opening a throwaway copy of it. ' + '<button class="btn sm" data-act="healthCheck">Check now</button>');
  const X = H.encryption, encRow = X ? hRow('Encryption', X.state === 'off' ? hState('off', 'Off') : X.state === 'on' ? hState('ok', 'On') : hState('bad', X.state === 'missing' ? 'Key missing' : 'Wrong key'),
    X.state === 'off' ? 'Files, pictures and backups (here, on Nextcloud and downloaded) aren’t encrypted. Turn it on under <a href="#/admin/storage/keeping">Storage &amp; backups</a>.' : X.state === 'on' ? 'Files, pictures and their backups here, Files on Nextcloud, the off-site copy and downloaded backups are encrypted. The key is in ' + esc(X.keyDir) + '.' : 'Put the key back with the recovery key under <a href="#/admin/storage">Storage &amp; backups</a>.') : '';
  const offRow = O ? hRow('Off-site copy', !O.on ? hState('off', 'Off') : O.last && O.last.ok ? hState('ok', 'Up to date') : O.last ? hState('bad', 'Last copy failed') : hState('warn', 'Waiting for tonight'), O.text) : '';
  const fRow = F ? hRow('Files storage', F.failed ? hState('bad', F.failed + ' need a look') : F.waiting ? hState('warn', 'Moving ' + F.waiting) : hState('ok', F.backend === 'nc' ? 'On Nextcloud' : 'On this server'),
    F.total + ' stored files.' + (F.backend === 'nc' ? ' ' + F.onNextcloud + ' on Nextcloud.' : '') + ' Details under <a href="#/admin/storage/files">Storage &amp; backups</a>.') : '';
  const hl = (x, name) => (!x ? '' : hRow(name, x.state === 'off' ? hState('off', 'Off') : x.state === 'ready' ? hState('ok', 'Running') : x.state === 'missing' ? hState('bad', 'Not installed') : /error/.test(x.state) ? hState('bad', 'Needs a look') : hState('warn', x.state === 'downloading' ? 'Downloading' : x.state === 'outdated' ? 'Outdated' : 'Starting'), esc(x.msg || '')));
  // what CrewDesk sees of this very request: the address it takes for you, and the proxy headers it came with
  const sn = H.seen, fwd = sn ? sn.forwarded.split(',').map((s) => s.trim()).filter(Boolean) : [], code = (s) => '<code>' + esc(s) + '</code>';
  const snLevel = !sn ? '' : fwd.length && !sn.trust ? 'warn' : sn.trust && !fwd.length ? 'warn' : sn.trust && fwd.length < sn.hops ? 'warn' : sn.trust && fwd.length > sn.hops ? 'warn' : 'ok';
  const snWhy = !sn ? '' : fwd.length && !sn.trust ? ' A proxy is passing addresses along, but <code>TRUST_PROXY</code> is off, so everyone looks like the proxy. Sign-in limits then count the whole office as one address.'
    : sn.trust && !fwd.length ? ' No proxy header came with this request. If CrewDesk is reached directly, set <code>TRUST_PROXY=false</code>.'
    : sn.trust && fwd.length < sn.hops ? ' <b>Proxies in front of CrewDesk</b> is ' + sn.hops + ', but only ' + fwd.length + ' address' + (fwd.length === 1 ? '' : 'es') + ' came with this request. Lower it to ' + fwd.length + ' under Server settings below.'
    : sn.trust && fwd.length > sn.hops ? ' ' + fwd.length + ' addresses came with this request and CrewDesk trusts the last ' + sn.hops + '. That’s right if the others were added before your proxy; if you have ' + fwd.length + ' proxies of your own in front, set <b>Proxies in front of CrewDesk</b> to ' + fwd.length + ' under Server settings below.' : '';
  const snRow = !sn ? '' : hRow('What CrewDesk sees', hState(snLevel, snLevel === 'ok' ? 'Looks right' : 'Worth a look'), 'Your address, as CrewDesk takes it: <b>' + esc(sn.address) + '</b>. It should be this computer’s address, not the proxy’s.' + snWhy + (V.sharedAddr ? ' <b>Everyone reaches CrewDesk from the same address</b> is on, under Server settings.' : ' If no setting of Proxies in front shows your own address, the host hides it: turn on <b>Everyone reaches CrewDesk from the same address</b> under Server settings.') +
    '<br>Connection from ' + code(sn.socket || 'unknown') + ' · X-Forwarded-For ' + (fwd.length ? code(sn.forwarded) : 'none') + (sn.proto ? ' · X-Forwarded-Proto ' + code(sn.proto) : '') + ' · Host ' + code(sn.host) + ' · ' + (sn.trust ? 'trusting ' + sn.hops + (sn.hops === 1 ? ' proxy' : ' proxies') : 'not trusting proxy headers') + '. Only for this request of yours; nothing is kept.');
  shell('health', '<header class="between"><div><h1>Health' + helpLink('admin-health') + '</h1><p class="sub">Everything that keeps CrewDesk running, at a glance. Sizes and dates only, never anyone’s data.</p></div><button class="btn noprint" data-act="healthRefresh">Refresh</button></header>' +
    (H.alerts.length ? '<div class="banner ' + (H.alerts.some((x) => x.level === 'bad') ? 'err' : 'warn') + '">' + H.alerts.map((x) => esc(x.text)).join(' ') + '</div>' : '<div class="banner ok">All good.</div>') +
    setupCard(SU.steps) + ssoStaleCard(SS) +
    '<section class="card pad" id="hload"><h2>Server load</h2><div class="hload"><p class="sub">Measuring…</p></div></section>' +
    '<section class="card pad"><div class="between"><h2>Space</h2><a class="dashlink" href="#/admin/storage">Storage › Space</a></div><div class="hrows">' + diskRow + hRow('CrewDesk’s data', '<span>' + bytesTxt(used.db + used.images + used.files) + '</span>', 'Database ' + bytesTxt(used.db) + ' · pictures ' + bytesTxt(used.images) + ' · files ' + bytesTxt(used.files) + ' · backups ' + bytesTxt(used.backups) + ' (unchanged pictures and files cost nothing extra in backups).') + '</div></section>' +
    '<section class="card pad"><div class="between"><h2>Backups</h2><a class="dashlink" href="#/admin/storage/backups">Storage › Backups</a></div><div class="hrows">' + bkRow + ckRow + offRow + encRow + '</div></section>' +
    '<section class="card pad"><h2>Running</h2><div class="hrows">' + fRow + hl(hp.scanning, 'Virus scanning') + hl(hp.snapshots, 'Website snapshots') +
      hRow('Version', '<span>' + esc(H.version) + '</span>', 'Running since ' + when(H.started).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase()) + '. Only admins see this.') + snRow + '</div></section>' + srvSetCard(V));
  healthLoad();
}
// Health › Getting CrewDesk set up: ticks itself off as each thing is done; gone once all six are (or after Hide)
function setupCard(D) {
  const L = [
    ['tz', 'Set the company’s time zone', 'Under <b>Server settings</b> below. Teams can still plan schedules in their own zone.', '#/admin/health'],
    ['holidays', 'Check the company holidays', 'CrewDesk starts with the usual US holidays. Change them, or <button class="linkbtn" data-act="holidaysOk">they’re right</button>.', '#/admin/holidays'],
    ['signin', 'Choose how people sign in', 'Turn on single sign-on (Keycloak), or have every admin use a two-step code.', '#/admin/users', 'goSignin'],
    ['offsite', 'Copy backups off this server', 'A nightly copy to Nextcloud, so a dead drive doesn’t take the backups with it.', '#/admin/storage/backups'],
    ['encryption', 'Turn on encryption', 'Files, pictures and backups are encrypted, here and on Nextcloud.', '#/admin/storage/keeping'],
    ['recovery', 'Print recovery codes for every admin', 'Each admin makes them under <b>Account</b>. Nobody inside CrewDesk can reset the last admin.', '#/account/security'],
  ], left = L.filter((x) => !D[x[0]]).length;
  if (!left || lsGet('cd.setupHide.' + S.me.id) === '1') return '';
  return '<section class="card pad dsetup"><div class="between"><h2>Getting CrewDesk set up</h2><span class="row" style="gap:10px;align-items:center"><span class="muted" style="font-size:13px">' + (L.length - left) + ' of ' + L.length + ' done</span><button class="linkbtn" style="font-size:13px" data-act="setupCardHide">Hide</button></span></div>' +
    '<div class="dsbar"><i style="width:' + ((L.length - left) / L.length * 100) + '%"></i></div><ol class="dsteps">' +
    L.map(([k, t, sub, href, act]) => '<li class="' + (D[k] ? 'done' : '') + '"><span class="dsck" aria-hidden="true">' + (D[k] ? ic('checkc') : '') + '</span><div><a href="' + href + '"' + (act ? ' data-act="' + act + '"' : '') + '><b>' + t + '</b></a><p>' + sub + '</p></div></li>').join('') + '</ol></section>';
}
ACT.holidaysOk = async () => { await api('POST', '/api/admin/setup/holidays-ok'); toast('Holidays ticked off.'); route(); };
ACT.setupCardHide = () => { lsSet('cd.setupHide.' + S.me.id, '1'); toast('Hidden.', { label: 'Undo', fn: () => { lsSet('cd.setupHide.' + S.me.id, ''); route(); } }); route(); };
ACT.goSignin = (a, e) => { if (e) e.preventDefault(); S.utab = 'signin'; if (location.hash === '#/admin/users') route(); else location.hash = '#/admin/users'; };
// Health › Single sign-on: linked accounts not seen through the provider for 30 days (only while single sign-on is on)
function ssoStaleCard(X) {
  if (!X || !X.on) return '';
  const role = { agent: 'Agent', manager: 'Manager', director: 'Director', admin: 'Admin' };
  return '<section class="card pad"><h2>Single sign-on</h2><div class="hrows">' + hRow('Linked accounts', X.people.length ? hState('warn', X.people.length + ' not seen lately') : hState('ok', 'All seen lately'),
    X.linked + ' account' + (X.linked === 1 ? ' is' : 's are') + ' linked to the company sign-in. ' + (X.people.length ? 'These haven’t signed in through it for ' + X.days + ' days. Someone who left is usually turned off in Keycloak first, and CrewDesk can’t hear that, so check them and turn off the accounts of people who left under <a href="#/admin/users">Users &amp; roles</a>. A password still signs them in until you do.' : 'Everyone has signed in through it in the last ' + X.days + ' days.')) + '</div>' +
    (X.people.length ? '<table style="margin-top:12px"><thead><tr><th>Name</th><th>Role</th><th>Signs in as</th><th>Last seen</th></tr></thead><tbody>' + X.people.map((p) => '<tr><td><b>' + esc(p.name) + '</b> <span class="muted">' + esc(p.username) + '</span></td><td>' + (role[p.role] || '') + '</td><td>' + esc(p.as || '') + '</td><td class="nowrap">' + esc(nice(new Date(p.lastUsed))) + '</td></tr>').join('') + '</tbody></table>' : '') + '</section>';
}
ACT.healthRefresh = () => viewHealth();
ACT.healthCheck = async (b) => { b.disabled = true; b.textContent = 'Checking…'; try { const r = await api('POST', '/api/admin/health/check'); toast(r.ok ? 'The newest backup passed.' : 'The check found a problem: ' + r.problems.join(' ')); } catch (e) { toast(e.message); } viewHealth(); };
// What CrewDesk keeps and for how long (the list lives in server/retention.js)
async function keepPaint() {
  const el = $('#keepAdmin'); if (!el) return; const { items } = await api('GET', '/api/admin/retention');
  el.innerHTML = '<h2 style="margin-bottom:4px">What CrewDesk keeps</h2><p class="sub" style="margin-bottom:12px">How long each kind of thing stays before CrewDesk clears it out on its own. Anything not here stays until someone deletes it.</p>' +
    '<table><thead><tr><th>What</th><th>Kept</th><th>Where to change it</th></tr></thead><tbody>' + items.map((x) => '<tr><td><b>' + esc(x.what) + '</b>' + (x.note ? '<div class="muted" style="font-size:12px">' + esc(x.note) + '</div>' : '') + '</td><td class="nowrap">' + esc(x.keep) + '</td><td class="muted">' + (x.change ? esc(x.change) : 'Fixed') + '</td></tr>').join('') + '</tbody></table>';
}
// Storage & backups, in tabs: Space (the drive, pictures, tidying) · Backups (the nightly ones, an off-site copy, moving
// to a new server) · Files (Files' own limits, where they're kept, scanning, website snapshots) · Keeping & encryption
const STO_TABS = [['', 'Space'], ['backups', 'Backups'], ['files', 'Files'], ['keeping', 'Keeping & encryption']];
async function viewStorage(tab) {
  const T = STO_TABS.some((x) => x[0] === (tab || '')) ? tab || '' : '', on = (k) => T === k;
  const st = await api('GET', '/api/admin/storage'), P = st.pictures, bk = st.backups, bkExtra = bk.reduce((n, b) => n + b.extra, 0);
  const crew = st.db + P.bytes + bkExtra, opt = P.toOptimize;
  const seg = (n, cls, label) => (st.disk && n > 0 ? '<i class="' + cls + '" style="width:' + Math.max(0.6, (n / st.disk.total) * 100) + '%" title="' + label + ': ' + bytesTxt(n) + '"></i>' : '');
  const other = st.disk ? Math.max(0, st.disk.total - st.disk.free - crew) : 0;
  shell('storage', '<header class="between"><div><h1>Storage &amp; backups' + helpLink('admin-storage') + '</h1><p class="sub">Nothing here ever removes a picture that’s in a post.</p></div><a class="btn primary" href="/api/admin/backup" style="display:inline-flex;align-items:center;text-decoration:none">Download a backup</a></header>' +
    '<div class="tabs" role="tablist">' + STO_TABS.map(([k, l]) => '<a role="tab" class="' + (T === k ? 'on' : '') + '" href="#/admin/storage' + (k ? '/' + k : '') + '">' + l.replace('&', '&amp;') + '</a>').join('') + '</div>' +
    (on('') && st.disk ? '<section class="card pad"><div class="between" style="align-items:baseline"><h2>Drive</h2><span class="muted">' + bytesTxt(st.disk.free) + ' free of ' + bytesTxt(st.disk.total) + '</span></div>' +
      '<div class="sbar">' + seg(st.db, 's-db', 'Database') + seg(P.bytes, 's-pic', 'Pictures') + seg(bkExtra, 's-bk', 'Backups') + seg(other, 's-oth', 'Everything else on the drive') + '</div>' +
      '<div class="slegend"><span><i class="s-db"></i>Database ' + bytesTxt(st.db) + '</span><span><i class="s-pic"></i>Pictures ' + bytesTxt(P.bytes) + '</span><span><i class="s-bk"></i>Backups ' + bytesTxt(bkExtra) + '</span><span><i class="s-oth"></i>Everything else on the drive ' + bytesTxt(other) + '</span><span><i class="s-free"></i>Free ' + bytesTxt(st.disk.free) + '</span></div>' +
      '<p class="muted" style="margin:8px 0 0;font-size:13px">CrewDesk uses ' + bytesTxt(crew) + ' in total.</p></section>' : '') +
    (on('') ? '<div class="sgrid">' +
      '<section class="card pad dash"><h2>Pictures</h2><div class="sbig">' + P.files + '<span> picture file' + (P.files === 1 ? '' : 's') + ', ' + bytesTxt(P.bytes) + '</span></div>' +
        '<p class="dsent">Each picture is stored once, even when it’s in several posts or every backup.</p>' +
        (P.teams.length || P.oneones.n ? '<table class="stbl"><tbody>' + P.teams.map((t) => '<tr><td>' + esc(t.name) + '</td><td class="num">' + t.n + '</td><td class="num">' + bytesTxt(t.bytes || 0) + '</td></tr>').join('') +
          (P.oneones.n ? '<tr><td>All 1x1s <span class="muted">(private, totals only)</span></td><td class="num">' + P.oneones.n + '</td><td class="num">' + bytesTxt(P.oneones.bytes) + '</td></tr>' : '') + '</tbody></table><p class="muted" style="font-size:12px;margin:6px 0 0">Sizes above count each picture where it’s used. A picture used in more than one place is stored once, so the total at the top is what’s really on disk.</p>' : '<p class="muted">No pictures yet.</p>') + '</section>' +
      '<section class="card pad dash"><h2>Tidy up</h2>' +
        '<div class="stask"><div><b>Unused pictures</b><p>' + (P.unused.pictures || P.unused.files ? P.unused.pictures + ' picture' + (P.unused.pictures === 1 ? '' : 's') + ' (' + bytesTxt(P.unused.bytes) + ') aren’t in any post any more.' : 'None right now.') + ' Pictures that stay out of every post for 7 days are removed automatically each night.</p></div>' +
          '<button class="btn" data-act="stClean"' + (P.unused.pictures || P.unused.files ? '' : ' disabled') + '>Clean up now</button></div>' +
        '<div class="stask"><div><b>Optimize pictures</b><p>' + (opt.n ? opt.n + ' team picture' + (opt.n === 1 ? ' is' : 's are') + ' saved as PNG or JPEG (' + bytesTxt(opt.bytes) + '). Converting to WebP usually saves 30–60% with no visible change. 1x1 pictures stay private, so they aren’t included; new ones are already saved small.' : 'All team pictures are already optimized. New pictures are saved small automatically.') + '</p><div class="sprog" id="stProg" hidden></div></div>' +
          '<button class="btn" data-act="stOpt"' + (opt.n ? '' : ' disabled') + '>Optimize pictures</button></div></section></div>' : '') +
    (on('backups') ? '<div class="sgrid">' + '<section class="card pad dash"><h2>Move or hand over</h2><p class="dsent"><b>Download a backup</b> gives you one file with everything: accounts, teams, attendance, notes, 1x1s, calendars and pictures. On the new CrewDesk, create an admin account, then import the file here.</p>' +
        '<div class="stask"><div><b>Import from a backup</b><p>Replaces all data here with a backup’s. You stay an admin and signed in; everyone else signs in again. The current data is kept on the server.</p></div><button class="btn danger" data-act="restoreOpen">Import…</button></div></section>' +
      // full width, its list in columns: a full set (17 with the default keep) no longer leaves a tall card beside two empty columns
      '<section class="card pad dash sbkcard"><div class="between"><h2>Backups</h2><button class="btn" data-act="bkNow">' + ic('archive') + ' Back up now</button></div><div class="sbig">' + bk.length + '<span> backup' + (bk.length === 1 ? '' : 's') + ', ' + bytesTxt(bkExtra) + ' of extra space</span></div>' +
        '<p class="dsent">Saved every night at ' + esc(st.nightly) + '. Kept: the last ' + st.keep.daily + ' days, one a week for ' + st.keep.weekly + ' weeks, and one a month for ' + st.keep.monthly + ' months. Ones made with <b>Back up now</b> stay until you remove them. Pictures in backups are shared with the live copy, so they take no extra space.</p>' +
        '<div class="sbklist">' + bk.filter((b, i) => i < 20 || b.manual).map((b) => '<div class="sbkr"><span>' + nice(parse(b.date)) + ', ' + b.date.slice(0, 4) + bkMade(b.name) + (b.old ? ' <span class="pill">older format</span>' : '') + '</span><span class="num">' + bytesTxt(b.extra) + (b.manual ? ' <button class="ibtn del" data-act="bkRemove" data-n="' + esc(b.name) + '" title="Remove this backup" aria-label="Remove this backup">' + ic('trash') + '</button>' : '') + '</span></div>').join('') + '</div>' +
        (bk.some((b) => b.old) ? '<p class="muted" style="font-size:12px;margin:6px 0 0">Older-format backups hold a full copy of everything, pictures included. They age out on the new schedule.</p>' : '') + '</section>' +
    '</div><section class="card pad" id="offsiteAdmin"></section>' : '') +
    (on('files') ? '<section class="card pad" id="filesAdmin"></section><section class="card pad" id="filesStore"></section><section class="card pad" id="filesScan"></section><section class="card pad" id="snapAdmin"></section>' : '') +
    (on('keeping') ? '<section class="card pad" id="keepAdmin"></section><section class="card pad" id="encAdmin"></section>' : ''));
  keepPaint(); encPaint(); offsitePaint(); filesAdminPaint(); filesStorePaint(); filesScanPaint(); snapPaint();
}
// Files: limits, blocked file types and how much each space uses (sizes only, never names or contents)
async function filesAdminPaint() {
  const box = $('#filesAdmin'); if (!box) return; const r = await api('GET', '/api/admin/files'), G = 1024 ** 3, M = 1024 ** 2;
  box.innerHTML = '<h2>Files</h2><p class="sub" style="font-size:13px">' + (r.on ? 'On. Teams turn it on under Modules; people turn on My files under Account.' : 'Off for everyone. Turn it on under Teams &amp; access › Team modules.') + ' Stored files use ' + fileSize(r.onDisk) + '. You see sizes only, never names or contents.</p>' +
    '<form data-form="filesAdmin" class="flagrid"><label class="f">Largest file (MB)<input name="maxFile" type="number" min="1" max="10240" value="' + Math.round(r.maxFile / M) + '"></label>' +
      '<label class="f">My files, each person (GB)<input name="userQuota" type="number" min="0.01" step="0.01" value="' + +(r.userQuota / G).toFixed(2) + '"></label>' +
      '<label class="f">Each team (GB)<input name="teamQuota" type="number" min="0.1" step="0.1" value="' + +(r.teamQuota / G).toFixed(2) + '"></label>' +
      '<label class="f">Each department (GB)<input name="deptQuota" type="number" min="0.1" step="0.1" value="' + +(r.deptQuota / G).toFixed(2) + '"></label>' +
      '<label class="f" style="grid-column:1/-1">Blocked file types (they can run programs)<textarea name="blocked" rows="2">' + esc(r.blocked.join(', ')) + '</textarea><span class="sub" style="font-weight:400">Separate them with commas. Zip files are allowed unless you add zip. <button type="button" class="linkbtn" data-act="filesBlockedReset">Use the standard list</button></span></label>' +
      '<div class="err" style="grid-column:1/-1"></div><div style="grid-column:1/-1"><button class="btn primary">Save</button></div></form>' +
    (r.spaces.length ? '<table class="stbl" style="margin-top:16px"><thead><tr><th>Space</th><th class="num">Used</th><th class="num">Limit</th><th></th></tr></thead><tbody>' + r.spaces.map((x) => '<tr><td>' + esc(x.name) + (x.on ? '' : ' <span class="muted">(off)</span>') + '</td><td class="num">' + fileSize(x.used) + '</td><td class="num">' + fileSize(x.quota) + (x.custom ? ' <span class="muted">(custom)</span>' : '') + '</td><td><button class="btn sm" data-act="filesQuota" data-id="' + x.id + '" data-gb="' + +(x.quota / G).toFixed(2) + '" data-custom="' + (x.custom ? 1 : '') + '">Change limit</button></td></tr>').join('') + '</tbody></table>' : '');
  S.filesStd = r.blockedDefault;
}
// Encryption of what CrewDesk sends away (Files on Nextcloud, the off-site copy, Download a backup) and of Files' contents and
// pictures on this server's disk, with their nightly backups. The key lives in its
// own folder on the server; the recovery key is shown here, behind the admin's password, to print and keep.
let ENCTIMER = null;
async function encPaint() {
  const box = $('#encAdmin'); if (!box) { clearTimeout(ENCTIMER); return; }
  const r = await api('GET', '/api/admin/encryption'), N = r.nextcloud, O = r.offsite, H = r.here;
  const pwf = (form, label, cls, extra) => '<form data-form="' + form + '" class="row" style="margin-top:12px;align-items:flex-end;flex-wrap:wrap">' + (extra || '') + '<label class="f" style="min-width:220px">Your password<input name="password" type="password" required autocomplete="current-password"></label><button class="btn ' + cls + '">' + label + '</button><div class="err" style="flex-basis:100%"></div></form>';
  const left = (x) => (r.on ? x.plain : x.encrypted), done = (x) => (r.on ? x.encrypted : x.plain), any = (x) => x.encrypted + x.plain;
  const hereAll = H ? { encrypted: H.files.encrypted + H.pictures.encrypted + H.backups.encrypted, plain: H.files.plain + H.pictures.plain + H.backups.plain } : { encrypted: 0, plain: 0 };
  const prog = [left(hereAll) ? 'On this server: ' + done(hereAll) + ' of ' + any(hereAll) + ' files, pictures and backup copies ' + (r.on ? 'encrypted' : 'plain') + '.' : '', any(N) ? 'Files on Nextcloud: ' + done(N) + ' of ' + any(N) + ' ' + (r.on ? 'encrypted' : 'plain') + '.' : '', any(O) ? 'Off-site copy: ' + done(O) + ' of ' + any(O) + ' files ' + (r.on ? 'encrypted' : 'plain') + (left(O) ? ' (the rest follow after the nightly copies)' : '') + '.' : ''].filter(Boolean).join(' ');
  let body;
  if (r.state === 'missing' || r.state === 'wrong') {
    body = '<p class="banner err" style="margin-top:12px">' + (r.state === 'missing' ? 'Encryption is on, but CrewDesk can’t find its key in ' + esc(r.keyDir) + '. Encrypted copies can’t be opened, and nothing new is sent to Nextcloud, until it’s back.' : 'The key in ' + esc(r.keyDir) + ' isn’t the one CrewDesk’s data was encrypted with.') + ' Nothing has been deleted. Enter the recovery key to put the right one back.</p>' +
      pwf('encUse', 'Use this recovery key', 'primary', '<label class="f" style="flex:1;min-width:320px">Recovery key<input name="recoveryKey" required placeholder="CDK1-…" autocomplete="off" spellcheck="false" class="mono"></label>');
  } else if (r.on) {
    body = '<p style="font-size:13px;margin:8px 0 0">' + ic('checkc') + ' On.' + (prog ? ' ' + prog : '') + (r.shownAt ? ' The recovery key was last shown ' + nice(new Date(r.shownAt)) + '.' : '') + '</p>' +
      '<div class="row" style="margin-top:12px"><button class="btn" data-act="encShow">Show the recovery key</button><button class="btn" data-act="encOffOpen">Turn off…</button></div><div id="encOffBox"></div>';
  } else {
    body = (prog ? '<p style="font-size:13px;margin:8px 0 0">' + ic('hourglass') + ' Turning copies back: ' + prog + '</p>' : '') +
      (r.placeProblem ? '<p class="banner warn" style="margin-top:12px">' + esc(r.placeProblem) + '</p>' :
        '<p class="sub" style="font-size:13px;margin-top:8px">Turning it on makes a key in its own folder on the server (' + esc(r.keyDir) + ') and shows you its <b>recovery key</b>. Print it or keep it in a password manager, away from the backups: an encrypted backup can’t be opened anywhere without it.</p>' +
        pwf('encOn', r.keyHere ? 'Turn on encryption' : 'Turn on and make the key', 'primary'));
  }
  box.innerHTML = '<h2>Encryption</h2><p class="sub" style="font-size:13px">Encrypts what CrewDesk sends away: Files kept on Nextcloud, the off-site copy and <b>Download a backup</b>. Whoever runs that Nextcloud, or finds a downloaded backup, sees only scrambled data. It also encrypts Files’ contents, pictures and recordings on this server’s disk, and their nightly backups. Copies already there are converted in the background, each checked before the old one is removed. People see no difference in CrewDesk. The database itself stays as it is.</p>' + body;
  clearTimeout(ENCTIMER); if (left(N) || left(hereAll)) ENCTIMER = setTimeout(encPaint, 3000);
}
function encKeyModal(rk, isNew) {
  S.encKey = 'CrewDesk recovery key (' + location.host + ')\nNeeded to import an encrypted backup on another CrewDesk, or to put the key back if the keys folder is ever lost.\n\n' + rk + '\n';
  modal('<h2>' + (isNew ? 'Save your recovery key' : 'Your recovery key') + '</h2><p>Keep it somewhere safe and away from the backups: printed, or in a password manager. Anyone with this key and a backup can read the backup, so don’t send the two together.' + (isNew ? ' You can show it again here with your password.' : '') + '</p>' +
    '<div class="codes mono" style="grid-template-columns:repeat(5,auto);justify-content:start;gap:6px 12px">' + rk.split('-').map((c) => '<span>' + esc(c) + '</span>').join('') + '</div>' +
    '<div class="acts"><button class="btn" data-act="encCopy">Copy</button><button class="btn" data-act="encDownload">Download</button><button class="btn primary" data-act="encDone">' + (isNew ? 'I’ve saved it' : 'Done') + '</button></div>');
}
FORM.encOn = async (d) => { const r = await api('POST', '/api/admin/encryption', { on: true, password: d.password }); if (r.recoveryKey) encKeyModal(r.recoveryKey, true); else toast('Encryption is on. Copies already here and on Nextcloud are being encrypted.'); encPaint(); };
ACT.encShow = () => modal('<h2>Show the recovery key</h2><form data-form="encShow"><label class="f">Your password<input name="password" type="password" required autocomplete="current-password"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Show it</button></div></form>');
FORM.encShow = async (d) => { const r = await api('POST', '/api/admin/encryption/recovery-key', { password: d.password }); encKeyModal(r.recoveryKey, false); encPaint(); };
ACT.encOffOpen = () => { const b = $('#encOffBox'); b.innerHTML = b.innerHTML ? '' : '<p class="sub" style="font-size:13px;margin-top:12px">Turning it off turns every encrypted copy back into a plain one, in the background, each checked first. The key stays where it is, and older encrypted downloads still need the recovery key.</p>' + '<form data-form="encOff" class="row" style="align-items:flex-end"><label class="f" style="min-width:220px">Your password<input name="password" type="password" required autocomplete="current-password"></label><button class="btn danger">Turn off encryption</button><div class="err" style="flex-basis:100%"></div></form>'; };
FORM.encOff = async (d) => { await api('POST', '/api/admin/encryption', { on: false, password: d.password }); toast('Encryption is off. Encrypted copies are being turned back.'); encPaint(); };
FORM.encUse = async (d) => { await api('POST', '/api/admin/encryption/use-key', { recoveryKey: d.recoveryKey, password: d.password }); toast('The key is back.'); encPaint(); };
ACT.encCopy = () => { navigator.clipboard.writeText(S.encKey || '').then(() => toast('Copied.')); };
ACT.encDownload = () => download('crewdesk-recovery-key.txt', S.encKey, 'text/plain');
ACT.encDone = () => { closeModal(); S.encKey = ''; };
// off-site copies: each nightly backup on Nextcloud (encrypted while Encryption is on)
let OSTIMER = null;
async function offsitePaint() {
  const box = $('#offsiteAdmin'); if (!box) { clearTimeout(OSTIMER); return; }
  const r = await api('GET', '/api/admin/offsite'), L = r.last, R = r.restoring;
  const form = (on) => '<form data-form="offsiteOn" class="flagrid" style="margin-top:12px">' +
    (r.filesNextcloud ? '<label class="f" style="grid-column:1/-1;flex-direction:row;align-items:center;gap:8px;font-weight:500"><input type="checkbox" name="useFiles" data-change="osUseFiles"' + (!on || (r.url === r.filesNextcloud.url && r.username === r.filesNextcloud.username) ? ' checked' : '') + '> Use the Nextcloud that Files is connected to (' + esc(r.filesNextcloud.url) + ')</label>' : '') +
    '<div class="osconn flagrid" style="grid-column:1/-1;margin:0"' + (r.filesNextcloud && (!on || r.url === r.filesNextcloud.url) ? ' hidden' : '') + '><label class="f">Nextcloud address<input name="url" placeholder="https://cloud.example.com" value="' + esc(r.url || '') + '"></label><label class="f">Username<input name="username" value="' + esc(r.username || '') + '" autocomplete="off"></label>' +
      '<label class="f" style="grid-column:1/-1">App password<input name="password" type="password" placeholder="' + (on ? 'Leave empty to keep the saved one' : 'From Nextcloud › Settings › Security') + '" autocomplete="new-password"></label></div>' +
    '<label class="f">Folder in Nextcloud<input name="folder" value="' + esc(r.folder || 'CrewDesk backups') + '"></label>' +
    '<div class="err" style="grid-column:1/-1"></div><div style="grid-column:1/-1" class="row"><button class="btn primary">' + (on ? 'Save' : 'Turn on off-site copies') + '</button>' + (on ? '<button type="button" class="btn" data-act="osCancel">Cancel</button>' : '') + '</div></form>';
  box.innerHTML = '<div class="between" style="align-items:flex-start;gap:16px"><div><h2>Off-site copy</h2><p class="sub" style="font-size:13px">Each night after the backup, CrewDesk copies it to Nextcloud: the database and pictures as one .tar file (the same one <b>Download a backup</b> gives), and each file in Files once. It keeps them by the same 7 days, 4 weeks and 6 months rule.</p></div>' +
    (r.on ? '<label class="lookcb"><input type="checkbox" data-change="osOff" checked aria-label="Off-site copy"></label>' : '') + '</div>' +
    (r.on ? '<p style="font-size:13px;margin:8px 0 0">' + (L ? (L.ok ? ic('checkc') + ' ' : ic('alert') + ' ') : ic('hourglass') + ' ') + r.text + '</p>' +
      '<div class="row" style="margin-top:12px"><button class="btn" data-act="osRun">Copy now</button><button class="btn" data-act="osEdit">Change settings</button></div><div id="osEditBox"></div>' : form(false)) +
    '<details style="margin-top:16px"><summary style="cursor:pointer;font-weight:600;font-size:14px">Restoring from the off-site copy</summary><div style="font-size:13px" class="sub"><p>1. On the new machine, install CrewDesk and create your admin account. 2. Download the newest <b>crewdesk-<i>date</i>.tar</b> (<b>.tar.enc</b> when Encryption is on) from the Nextcloud folder, then use <b>Import from a backup</b> above, with the recovery key for a .tar.enc. 3. Back here, bring Files’ contents back:</p></div>' +
      (R && R.running ? '<p style="font-size:13px">Bringing files back: ' + R.done + ' of ' + R.total + (R.failed ? ', ' + R.failed + ' failed' : '') + '…</p>'
        : (R ? '<p style="font-size:13px">' + (R.failed ? ic('alert') + ' Brought back ' + R.done + ' of ' + R.total + ' files; ' + R.failed + ' couldn’t be (' + esc(R.lastError || '') + ').' : '' + ic('checkc') + ' Brought back all ' + R.done + ' files.') + '</p>' : '') +
          '<form data-form="osRestore" class="flagrid"><label class="f">Nextcloud address<input name="url" value="' + esc(r.url || '') + '" required></label><label class="f">Username<input name="username" value="' + esc(r.username || '') + '" required autocomplete="off"></label><label class="f">App password<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Folder<input name="folder" value="' + esc(r.folder || 'CrewDesk backups') + '"></label><div class="err" style="grid-column:1/-1"></div><div style="grid-column:1/-1"><button class="btn">Bring back files</button></div></form>') + '</details>';
  S.osForm = form;
  clearTimeout(OSTIMER); if (R && R.running) OSTIMER = setTimeout(offsitePaint, 2000);
}
CHANGE.osUseFiles = (el) => { const c = el.form.querySelector('.osconn'); if (c) c.hidden = el.checked; };
FORM.offsiteOn = async (v) => { await api('PUT', '/api/admin/offsite', { on: true, useFiles: !!v.useFiles, url: v.url, username: v.username, password: v.password, folder: v.folder }); toast('Off-site copies are on. The first one goes up after tonight’s backup, or click Copy now.'); offsitePaint(); };
ACT.osEdit = () => { const b = $('#osEditBox'); b.innerHTML = b.innerHTML ? '' : S.osForm(true); };
ACT.osCancel = () => { $('#osEditBox').innerHTML = ''; };
CHANGE.osOff = async (el) => { if (!(await ask('Turn off off-site copies? What’s already on Nextcloud stays there.', 'Turn off'))) { el.checked = true; return; } await api('PUT', '/api/admin/offsite', { on: false }); toast('Off-site copies are off.'); offsitePaint(); };
ACT.osRun = async (b) => { b.disabled = true; b.textContent = 'Copying…'; try { const r = await api('POST', '/api/admin/offsite/run'); toast(r.ran && r.ran.ok ? 'Copied to Nextcloud.' : 'The copy didn’t finish: ' + ((r.ran && r.ran.error) || 'try again')); } catch (e) { toast(e.message); } offsitePaint(); };
FORM.osRestore = async (v) => { const r = await api('POST', '/api/admin/offsite/restore-files', v); toast(r.total ? 'Bringing back ' + r.total + ' files in the background.' : 'No files are missing.'); offsitePaint(); };
// where files are kept: CrewDesk's disk or Nextcloud, with the background move's progress
let FSTIMER = null;
async function filesStorePaint() {
  const box = $('#filesStore'); if (!box) { clearTimeout(FSTIMER); return; }
  const r = await api('GET', '/api/admin/files/storage'), nc = r.nextcloud, moving = r.waiting > 0;
  const pct = r.total ? Math.round(((r.backend === 'nc' ? r.onNextcloud : r.local) / r.total) * 100) : 100;
  box.innerHTML = '<h2>Where files are kept</h2>' +
    (r.backend === 'nc' ? '<p class="sub" style="font-size:13px">On <b>Nextcloud</b> (' + esc(nc.url) + ', folder <b>' + esc(nc.folder) + '</b>, as ' + esc(nc.username) + '). Nextcloud only holds the bytes; folders, names, access, versions and the recycle bin stay in CrewDesk. Nextcloud’s own backups cover the files; CrewDesk’s backups cover the rest.</p>'
      : '<p class="sub" style="font-size:13px">On this server’s drive' + (nc ? ', moving back from Nextcloud' : '') + '. Nightly backups include them.</p>') +
    (r.total ? '<div class="flmeter" style="margin:10px 0"><div class="flbar"><i style="width:' + pct + '%"></i></div><div class="flmeta"><b>' + (moving ? (r.backend === 'nc' ? 'Moving to Nextcloud: ' : 'Bringing files home: ') + r.waiting + ' left (' + fileSize(r.waitingBytes) + ')' : r.backend === 'nc' ? 'All ' + r.total + ' files are on Nextcloud' : 'All ' + r.total + ' files are on this server') + '</b>' +
      (r.backend === 'nc' && r.local && !moving ? '<span class="sub"> Copies stay on this server until ' + monDay(zd(r.graceUntil)) + ', just in case.</span>' : '') + '<span class="sub"> Nobody has to wait: people keep using Files while it runs.</span></div></div>' : '') +
    (r.failed.length || r.retrying ? '<p class="banner warn" style="margin:8px 0">' + (r.failed.length ? r.failed.map((f) => f.c + (f.c === 1 ? ' file' : ' files') + ': ' + esc(f.error)).join('<br>') : r.retrying + ' to try again soon.') + ' <button class="linkbtn" data-act="fsRetry">Try again now</button></p>' : '') +
    (r.backend === 'nc' ? '<div class="row" style="margin-top:12px"><button class="btn" data-act="fsLocal">Move files back to this server</button></div>'
      : '<form data-form="fsNc" class="flagrid"><label class="f">Nextcloud address<input name="url" placeholder="https://cloud.example.com" value="' + esc(nc ? nc.url : '') + '" required></label><label class="f">Username (a service account)<input name="username" value="' + esc(nc ? nc.username : '') + '" required autocomplete="off"></label>' +
        '<label class="f">App password<input name="password" type="password" placeholder="' + (nc ? 'Leave empty to keep the saved one' : 'From Nextcloud › Settings › Security') + '" autocomplete="new-password"></label><label class="f">Folder in Nextcloud<input name="folder" value="' + esc(nc ? nc.folder : 'CrewDesk') + '"></label>' +
        '<div class="err" style="grid-column:1/-1"></div><div style="grid-column:1/-1" class="row"><button class="btn primary">Connect and move files to Nextcloud</button>' + (nc && !moving ? '<button type="button" class="btn" data-act="fsForget">Forget this Nextcloud</button>' : '') + '</div>' +
        '<p class="sub" style="grid-column:1/-1;font-size:12px;margin:0">CrewDesk checks it can sign in and make the folder first. Every file is copied and checked, then this server keeps its copies 30 more days. Use a separate account (or an app password) just for CrewDesk.</p></form>');
  clearTimeout(FSTIMER); if (moving) FSTIMER = setTimeout(filesStorePaint, 3000);
}
FORM.fsNc = async (v) => { await api('POST', '/api/admin/files/storage/nextcloud', v); toast('Connected. Files are moving to Nextcloud in the background.'); filesStorePaint(); };
ACT.fsLocal = async () => { if (!(await ask('Move every file back to this server? It runs in the background; Nextcloud’s copies stay until you forget Nextcloud.', 'Move files back'))) return; await api('POST', '/api/admin/files/storage/local'); filesStorePaint(); };
ACT.fsForget = async () => { if (!(await ask('Forget this Nextcloud? CrewDesk stops using it. Its copies of the files stay on Nextcloud for you to delete there.', 'Forget it', true))) return; await api('POST', '/api/admin/files/storage/forget'); filesStorePaint(); };
ACT.fsRetry = async () => { await api('POST', '/api/admin/files/storage/retry'); filesStorePaint(); };
// virus scanning (optional): a ClamAV scanner next to CrewDesk
// the scanner's own version and the definitions': with Update now, and a note when ClamAV itself is outdated
const AV_STALE_DAYS = 3;
function avVersionHtml(r) {
  const V = r.version, F = r.fresh || {}, days = V && V.defsAt ? Math.floor((Date.now() - V.defsAt) / 864e5) : null;
  const defs = V && V.defs ? 'Definitions <b>' + V.defs + '</b>' + (V.defsAt ? ' from ' + when(V.defsAt).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase()) : '') : 'Definitions loaded';
  const checked = F.updating ? ic('hourglass') + ' Checking for new definitions…' : F.manual && F.manual.at >= (F.checked || 0) - 1000
    ? (F.manual.ok ? ic('checkc') + (F.manual.updated ? ' Updated ' : ' Already up to date ') + when(F.manual.at).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase()) + '.' : ic('alert') + ' The update didn’t work: ' + esc(F.manual.msg))
    : F.checked ? (F.ok ? 'Last checked ' + when(F.checked).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase()) + '.' : ic('alert') + ' The last check didn’t work: ' + esc(F.msg)) : 'It checks for new definitions 4 times a day.';
  return '<div class="avver"><div class="avverl"><span>ClamAV <b>' + esc(V ? V.engine : '?') + '</b> · ' + defs + (days != null && days >= AV_STALE_DAYS ? ' <span class="pill warn">' + days + ' days old</span>' : '') + '</span><span class="sub">' + checked + '</span></div>' +
    '<button class="btn sm" data-act="avUpdate"' + (F.updating ? ' disabled' : '') + '>' + ic('download') + ' Update now</button></div>' +
    (F.outdated ? '<div class="banner warn" style="margin-top:12px">ClamAV itself is outdated: this is ' + esc(F.outdated.local) + ', and ClamAV recommends ' + esc(F.outdated.recommended) + '. The definitions still update, but the program comes with CrewDesk’s Docker image, so it can’t be updated from here. Redeploy with the install script: it now fetches the newest packages each time. If it’s still outdated after that, the Alpine release CrewDesk is built on doesn’t have the newer version yet.</div>' : '');
}
ACT.avUpdate = async (b) => { b.disabled = true; try { await api('POST', '/api/admin/files/scan/update'); toast('Checking for new virus definitions…'); } catch (e) { b.disabled = false; return toast(e.message); } filesScanPaint(); };
async function filesScanPaint() {
  const box = $('#filesScan'); if (!box) return; const r = await api('GET', '/api/admin/files/scan');
  const st = !r.on ? 'Off.' : r.ok ? '' + ic('checkc') + ' On. Every upload waits for the scan; anything flagged is set aside and never saved.' : r.state === 'missing' ? ic('alert') + ' ' + esc(r.msg) : ic('hourglass') + ' ' + esc(r.msg || 'Starting…');
  box.innerHTML = '<div class="between" style="align-items:flex-start;gap:16px"><div><h2>Virus scanning</h2><p class="sub" style="font-size:13px">ClamAV comes with CrewDesk and runs next to it while this is on. The first time, it downloads its virus definitions (about 300 MB) and keeps them up to date. It uses about 1 to 1.5 GB of memory, so turn it on only if the server has that much to spare.</p><p style="font-size:13px;margin:6px 0 0">' + st + '</p></div>' +
    '<label class="lookcb"><input type="checkbox" data-change="fsScanOn"' + (r.on && r.builtin ? ' checked' : '') + ' aria-label="Virus scanning"></label></div>' +
    (r.on && r.builtin && r.ok ? avVersionHtml(r) : '') +
    (r.on ? '<label class="f" style="max-width:320px;margin-top:12px">If the scanner isn’t ready<select data-change="fsScanDown"><option value="allow">Let uploads through</option><option value="refuse"' + (r.onDown === 'refuse' ? ' selected' : '') + '>Pause uploads</option></select></label>' : '') +
    (r.quarantine.length ? '<h3 class="lookh">Set aside (' + r.quarantine.length + ')</h3><table class="stbl"><tbody>' + r.quarantine.map((x) => '<tr><td>' + when(x.at) + '</td><td>' + esc(x.finding) + '</td><td class="muted">' + esc(x.where) + '</td><td class="num">' + fileSize(x.size) + '</td><td><button class="btn sm danger" data-act="fsQDrop" data-id="' + x.id + '">Delete</button></td></tr>').join('') + '</tbody></table>' : '');
  clearTimeout(S.scanT); if (r.on && ((!r.ok && r.state !== 'missing') || (r.fresh && r.fresh.updating))) S.scanT = setTimeout(() => { if ($('#filesScan')) filesScanPaint(); }, r.fresh && r.fresh.updating ? 2000 : 4000);
}
// Website snapshots: the helper that takes a full-page picture of a finished website (for Website builds)
async function snapPaint() {
  const box = $('#snapAdmin'); if (!box) return; const r = await api('GET', '/api/admin/snapshot');
  const st = !r.on ? 'Off.' : r.ok ? ic('checkc') + ' On and ready.' : r.state === 'missing' ? ic('alert') + ' ' + esc(r.msg) : ic('hourglass') + ' ' + esc(r.msg || 'Starting…');
  box.innerHTML = '<div class="between" style="align-items:flex-start;gap:16px"><div><h2>Website snapshots</h2><p class="sub" style="font-size:13px">Website builds uses this to take a picture of each finished website. It comes with CrewDesk and runs next to it while this is on. It only opens public websites, and its browser only runs while it’s taking a picture (about 300 to 500 MB of memory each).' + (r.locked ? ' <b>It stays on while a team uses Website builds.</b>' : ' It turns on by itself when a team turns on Website builds.') + '</p><p style="font-size:13px;margin:6px 0 0">' + st + '</p></div>' +
    '<label class="lookcb"><input type="checkbox" data-change="snapOn"' + (r.on ? ' checked' : '') + (r.locked ? ' disabled' : '') + ' aria-label="Website snapshots"></label></div>' +
    (r.on && r.ok ? '<form data-form="snapTest" class="row" style="margin-top:16px;gap:8px;flex-wrap:wrap"><input name="url" placeholder="https://example.com" style="flex:1;min-width:220px" required><button class="btn">Take a test picture</button></form><div id="snapOut"></div>' : '');
  clearTimeout(S.snapT); if (r.on && !r.ok && r.state !== 'missing') S.snapT = setTimeout(() => { if ($('#snapAdmin')) snapPaint(); }, 2000);
}
CHANGE.snapOn = async (el) => { await api('PUT', '/api/admin/snapshot', { on: el.checked }); toast(el.checked ? 'Website snapshots are on.' : 'Website snapshots are off.'); snapPaint(); };
FORM.snapTest = async (v, f) => {
  const out = $('#snapOut'), btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Taking the picture…'; out.innerHTML = '';
  try { const r = await api('POST', '/api/admin/snapshot/test', { url: v.url }); out.innerHTML = '<p class="sub" style="font-size:13px;margin:10px 0 6px"><b>' + esc(r.title || r.finalUrl) + '</b> · ' + fileSize(r.bytes) + ' · ' + (r.ms ? (r.ms / 1000).toFixed(1) + ' seconds' : '') + (r.fullHeight > r.height ? ' · cut off at ' + r.height + ' px of ' + r.fullHeight : '') + '</p><div class="snapprev"><img src="' + r.image + '" alt="Test picture of the website"></div>'; }
  catch (e) { out.innerHTML = '<p class="err" style="margin-top:8px">' + esc(e.message) + '</p>'; }
  btn.disabled = false; btn.textContent = 'Take a test picture';
};
CHANGE.fsScanOn = async (el) => { await api('PUT', '/api/admin/files/scan', { builtin: el.checked }); toast(el.checked ? 'Starting the virus scanner.' : 'Virus scanning is off.'); filesScanPaint(); };
CHANGE.fsScanDown = async (el) => { await api('PUT', '/api/admin/files/scan', { onDown: el.value }); toast('Saved.'); };
ACT.fsQDrop = async (el) => { if (!(await ask('Delete this flagged file for good?', 'Delete', true))) return; await api('DELETE', '/api/admin/files/scan/quarantine/' + el.dataset.id); filesScanPaint(); };
FORM.filesAdmin = async (v) => { const G = 1024 ** 3; await api('PATCH', '/api/admin/files', { maxFile: Math.round(+v.maxFile * 1024 ** 2), userQuota: Math.round(+v.userQuota * G), teamQuota: Math.round(+v.teamQuota * G), deptQuota: Math.round(+v.deptQuota * G), blocked: v.blocked }); toast('Files settings saved.'); filesAdminPaint(); };
ACT.filesBlockedReset = () => { const t = document.querySelector('#filesAdmin textarea[name=blocked]'); if (t && S.filesStd) t.value = S.filesStd.join(', '); };
ACT.filesQuota = (el) => modal('<h2>Change this limit</h2><form data-form="filesQuota" data-id="' + el.dataset.id + '"><label class="f">Limit (GB)<input name="gb" type="number" min="0.01" step="0.01" value="' + el.dataset.gb + '"></label><label class="nicb"><input type="checkbox" name="std"' + (el.dataset.custom ? '' : ' checked') + '> Use the standard limit</label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>');
FORM.filesQuota = async (v, f) => { await api('PATCH', '/api/admin/files/space/' + f.dataset.id, { quota: v.std ? null : Math.round(+v.gb * 1024 ** 3) }); closeModal(); filesAdminPaint(); };
// a backup an admin made with Back up now is named YYYY-MM-DD-HHMM: shown with its time and a "Made by hand" tag
const bkMade = (name) => { const m = /^\d{4}-\d{2}-\d{2}-(\d{2})(\d{2})$/.exec(name || ''); if (!m) return ''; const h = +m[1]; return ', ' + ((h % 12) || 12) + (m[2] === '00' ? '' : ':' + m[2]) + (h < 12 ? 'am' : 'pm') + ' <span class="pill">made by hand</span>'; };
ACT.bkNow = async (b) => {
  b.disabled = true; b.textContent = 'Backing up…';
  try { await api('POST', '/api/admin/backup/now'); toast('Backed up. It’s at the top of the list, and it stays until you remove it.'); } catch (e) { toast(e.message); }
  route();
};
// a hand-made backup goes at once, with Undo (it's deleted for good 15 minutes later)
ACT.bkRemove = async (b) => {
  const r = await api('POST', '/api/admin/backup/remove', { name: b.dataset.n });
  toast('Backup removed.', { label: 'Undo', fn: async () => { await api('POST', '/api/admin/backup/restore-removed', { undo: r.undo }); toast('Put back.'); route(); } });
  route();
};
ACT.stClean = async (b) => {
  b.disabled = true; b.textContent = 'Cleaning up…';
  try { const r = await api('POST', '/api/admin/storage/cleanup'); toast('Removed ' + r.pictures + ' unused picture' + (r.pictures === 1 ? '' : 's') + ', freeing ' + bytesTxt(r.bytes) + '.'); } catch (e) { toast(e.message); }
  route();
};
ACT.stOpt = async (b) => {
  const { images } = await api('GET', '/api/admin/images'), prog = $('#stProg'); if (!images.length) return toast('Nothing to optimize.');
  b.disabled = true; prog.hidden = false; let saved = 0, done = 0, smaller = 0;
  for (const im of images) {
    if (!$('#stProg')) return;   // left the page
    prog.innerHTML = 'Optimizing ' + (done + 1) + ' of ' + images.length + '… saved ' + bytesTxt(saved) + ' so far.<span style="width:' + (done / images.length) * 100 + '%"></span>';
    try {
      const blob = await (await fetch('/api/teams/' + im.team + '/images/' + im.id, { credentials: 'same-origin' })).blob();
      const small = await smallestPicture(await readAsDataUrl(blob));
      if (small.length * 0.75 < im.size * 0.95) { const r = await api('POST', '/api/admin/images/' + im.id + '/replace', { data: small }); if (!r.kept) { saved += r.before - r.size; smaller++; } }
    } catch {}
    done++;
  }
  toast('Optimized ' + smaller + ' picture' + (smaller === 1 ? '' : 's') + ', saving ' + bytesTxt(saved) + '. The old copies are cleared out at the next nightly cleanup.');
  route();
};
async function viewActivity() {
  const { history } = await api('GET', '/api/admin/audit');
  shell('activity', '<header><h1>Activity' + helpLink('admin-activity') + '</h1><p class="sub">Every change, sign-in and admin action. Backups are under <a href="#/admin/storage/backups">Storage &amp; backups</a>.</p></header>' +
    '<section class="card pad"><div class="list">' + actGroups(history).map(actRow).join('') + '</div></section>');
}
// the same thing done by the same person several times in a row (turning on modules one by one, say) is one row:
// "… · 9 times", with each time listed when it's opened
function actGroups(list) {
  const out = [];
  for (const h of list) { const text = describe(h), last = out[out.length - 1];
    if (last && last.who === (h.who || 'System') && last.text === text) last.at.push(h.at); else out.push({ who: h.who || 'System', text, at: [h.at] }); }
  return out;
}
const actRow = (g) => g.at.length === 1 ? '<div><b>' + esc(g.who) + '</b> ' + g.text + '<div class="muted" style="font-size:12px">' + when(g.at[0]) + '</div></div>'
  : '<details class="actgrp"><summary><b>' + esc(g.who) + '</b> ' + g.text + ' <span class="pill">' + g.at.length + ' times</span><div class="muted" style="font-size:12px">' + when(g.at[g.at.length - 1]) + ' to ' + when(g.at[0]) + '</div></summary>' +
    '<ul class="actat">' + g.at.map((t) => '<li>' + when(t) + '</li>').join('') + '</ul></details>';

