'use strict';
(() => {
// ---------- basics ----------
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { me: null, holidays: [], teams: [], showTrue: false, filter: 'all', tab: 'entries', cat: 'absent' };
const ACT = {}, FORM = {}, CHANGE = {};

async function api(method, path, body) {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AbsenceTracker' }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  if (r.status === 401 && !/^\/api\/(login|setup)/.test(path)) { S.me = null; location.hash = '#/login'; throw new Error(j.error || 'Please sign in.'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong.');
  return j;
}
let toastTimer;
function toast(msg, action) {
  const t = $('#toast'); t.innerHTML = esc(msg) + (action ? ' <button class="linkbtn" style="color:#93C5FD;margin-left:10px" data-act="toastAction">' + esc(action.label) + '</button>' : '');
  ACT.toastAction = () => { t.hidden = true; action && action.fn(); };
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 4000);
}
function modal(html, wide) { $('#modal .modal').style.maxWidth = wide ? '820px' : ''; $('#modalBody').innerHTML = html; $('#modal').hidden = false; const f = $('#modalBody').querySelector('input,select,button'); if (f) f.focus(); }
function closeModal() { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }
ACT.closeModal = closeModal;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });
function formData(form) { const o = {}; new FormData(form).forEach((v, k) => { o[k] = v; }); form.querySelectorAll('input[type=checkbox]').forEach((c) => { o[c.name] = c.checked; }); return o; }
function showErr(form, msg) { const e = form.querySelector('.err'); if (e) e.textContent = msg; else toast(msg); }
document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && ACT[b.dataset.act]) { e.preventDefault(); ACT[b.dataset.act](b, e); } });
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]'); if (!f || !FORM[f.dataset.form]) return;
  e.preventDefault(); const btn = f.querySelector('[type=submit]'); if (btn) btn.disabled = true;
  Promise.resolve(FORM[f.dataset.form](formData(f), f)).catch((err) => showErr(f, err.message)).finally(() => { if (btn) btn.disabled = false; });
});
document.addEventListener('change', (e) => { const el = e.target.closest('[data-change]'); if (el && CHANGE[el.dataset.change]) CHANGE[el.dataset.change](el, e); });

// ---------- dates & the absenteeism calculation ----------
const pad = (n) => (n < 10 ? '0' : '') + n;
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = (s) => { const p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
const fmt = (s) => { const d = typeof s === 'string' ? parse(s) : s; return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + '/' + d.getFullYear(); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const nice = (d) => WD[d.getDay()].slice(0, 3) + ', ' + MON[d.getMonth()] + ' ' + d.getDate();
const todayD = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const edate = (d, m) => { const last = new Date(d.getFullYear(), d.getMonth() + m + 1, 0).getDate(); return new Date(d.getFullYear(), d.getMonth() + m, Math.min(d.getDate(), last)); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const DEFAULTS = { weeks: 26, days: 5, hours: 8, months: 6, includeFuture: true };
function holidayDate(h, y) {
  let d;
  if (h.kind === 'fixed') d = new Date(y, h.month - 1, h.day);
  else if (h.kind === 'nth') {
    if (h.nth === 5) { d = new Date(y, h.month, 0); while (d.getDay() !== h.weekday) d.setDate(d.getDate() - 1); }
    else { d = new Date(y, h.month - 1, 1); while (d.getDay() !== h.weekday) d.setDate(d.getDate() + 1); d.setDate(d.getDate() + 7 * (h.nth - 1)); }
  } else { if (+h.date.slice(0, 4) !== y) return null; d = parse(h.date); }
  if (h.shift) { const w = d.getDay(); if (w === 6) d = addDays(d, -1); else if (w === 0) d = addDays(d, 1); }
  return d;
}
function holidaysBetween(a, b, list) {
  const out = [];
  (list || S.holidays).forEach((h) => {
    for (let y = a.getFullYear() - 1; y <= b.getFullYear() + 1; y++) {
      const d = holidayDate(h, y); if (!d || d < a || d > b) continue;
      const s = iso(d); if (s < h.active_from || (h.active_until && s > h.active_until)) continue;
      out.push({ name: h.name, date: d, hours: h.hours });
    }
  });
  return out.sort((x, y) => x.date - y.date);
}
function calc(settings, entries, asOf, keepFuture) {
  const s = Object.assign({}, DEFAULTS, settings || {}), t = asOf || todayD(), start = edate(t, -s.months);
  const hol = holidaysBetween(start, t), holHrs = hol.reduce((a, h) => a + h.hours, 0);
  const scheduled = s.weeks * s.days * s.hours - holHrs, ts = iso(t), ss = iso(start);
  const active = entries.filter((e) => e.date >= ss && (e.date <= ts || (s.includeFuture && (!asOf || keepFuture))));
  const sum = (c) => active.filter((e) => e.cat === c).reduce((a, e) => a + e.hours, 0);
  const missed = sum('absent'), pto = sum('planned');
  const rv = scheduled - pto > 0 ? missed / (scheduled - pto) : 0, tv = scheduled > 0 ? missed / scheduled : 0;
  let next = null;
  active.forEach((e) => { const f = fallOff(e.date, s.months); if (f > t && (!next || f < next)) next = f; });
  return { s, start, end: t, hol, holHrs, scheduled, missed, pto, rv, tv, next, active };
}
// When will the % drop below each threshold if no more time is missed?
function projection(settings, entries, maxDays) {
  const key = S.showTrue ? 'tv' : 'rv', t = todayD(), now = calc(settings, entries), ths = [0.06, 0.05, 0.04].filter((x) => now[key] >= x), out = [];
  for (let i = 1; i <= (maxDays || 760) && ths.length; i++) { const d = addDays(t, i), v = calc(settings, entries, d, true)[key]; while (ths.length && v < ths[0]) out.push({ th: ths.shift(), date: d, v }); }
  return { v: now[key], next: now.next, out };
}
const band = (v) => (v >= 0.06 ? 2 : v >= 0.04 ? 1 : 0), BAND = ['under 4%', 'At risk', 'Critical'];
function workdays(from, to, settings) {
  const s = Object.assign({}, DEFAULTS, settings || {}), a = parse(from), b = parse(to), hol = new Set(holidaysBetween(a, b).map((h) => iso(h.date))), out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) { const w = d.getDay(); if ((s.days <= 5 && (w === 0 || w === 6)) || (s.days === 6 && w === 0) || hol.has(iso(d))) continue; out.push(iso(d)); }
  return out;
}
const fallOff = (date, months) => addDays(edate(parse(date), months), 1);
const lv = (v) => (v >= 0.06 ? 3 : v >= 0.05 ? 2 : v >= 0.04 ? 1 : 0);
const pct = (v) => (v * 100).toFixed(2) + '%';
const hrs = (v) => (Math.round(v * 100) / 100).toLocaleString();
function trendPoints(settings, entries) {
  const out = [], t = todayD();
  for (let k = 5; k >= 0; k--) { const d = k ? new Date(t.getFullYear(), t.getMonth() - k + 1, 0) : t, c = k ? calc(settings, entries, d) : calc(settings, entries); out.push({ d, v: (S.showTrue ? c.tv : c.rv) * 100 }); }
  return out;
}
const trend = (settings, entries) => trendPoints(settings, entries).map((p) => p.v);
function trendChart(pts) {
  const W = 1000, H = 230, L = 70, R = 30, T = 24, B = 34, max = Math.max(7, Math.ceil(Math.max(...pts.map((p) => p.v)) + 1));
  const x = (i) => L + i * ((W - L - R) / (pts.length - 1)), y = (v) => T + (H - T - B) * (1 - v / max);
  const col = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)'];
  let g = '';
  for (let v = 0; v <= max; v += max > 10 ? 2 : 1) g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" style="stroke:var(--line2)"/><text x="' + (L - 10) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="12" style="fill:var(--faint)">' + v + '%</text>';
  g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(6) + '" y2="' + y(6) + '" style="stroke:var(--c3)" stroke-dasharray="5 5"/><text x="' + (L + 6) + '" y="' + (y(6) - 6) + '" text-anchor="start" font-size="11" font-weight="600" style="fill:var(--c3)">Critical 6%</text>';
  const line = pts.map((p, i) => x(i).toFixed(1) + ',' + y(p.v).toFixed(1)).join(' ');
  g += '<polygon points="' + x(0) + ',' + y(0) + ' ' + line + ' ' + x(pts.length - 1) + ',' + y(0) + '" style="fill:var(--accent)" opacity=".08"/><polyline points="' + line + '" fill="none" style="stroke:var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
  pts.forEach((p, i) => {
    g += '<circle cx="' + x(i) + '" cy="' + y(p.v) + '" r="5" stroke-width="2.5" style="fill:var(--panel);stroke:' + col[lv(p.v / 100)] + '"/>' +
      '<text x="' + (i === 0 ? x(i) + 8 : x(i)) + '" y="' + (y(p.v) - 11) + '" text-anchor="' + (i === 0 ? 'start' : 'middle') + '" font-size="12" font-weight="600" style="fill:' + col[lv(p.v / 100)] + '">' + p.v.toFixed(2) + '%</text>' +
      '<text x="' + x(i) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="12" style="fill:var(--faint)">' + (i === pts.length - 1 ? 'Today' : MON[p.d.getMonth()]) + '</text>';
  });
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Absent by month: ' + pts.map((p, i) => (i === pts.length - 1 ? 'today' : MON[p.d.getMonth()]) + ' ' + p.v.toFixed(2) + '%').join(', ') + '">' + g + '</svg>';
}
function spark(vals) {
  const max = Math.max(7, ...vals);
  return '<svg width="120" height="28" viewBox="0 0 120 28" role="img" aria-label="6-month trend ' + vals.map((v) => v.toFixed(1)).join(', ') + '%"><polyline points="' +
    vals.map((v, i) => (4 + i * 22.4).toFixed(1) + ',' + (26 - (v / max) * 24).toFixed(1)).join(' ') + '" fill="none" style="stroke:var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>';
}
const TYPES = { absent: ['UPTO', 'Sick', 'Tardy', 'Left early', 'No call/no show', 'Other'], planned: ['PTO', 'Birthday', 'FMLA/ADA', 'Vacation', 'Appointment', 'Bereavement', 'Jury duty', 'Other'] };

// ---------- layout ----------
const isAdmin = () => S.me && S.me.role === 'admin';
const isMgr = () => S.me && (S.me.role === 'manager' || S.me.role === 'admin');
function shell(active, inner) {
  const a = (href, label, key) => '<a href="' + href + '"' + (active === key ? ' class="on" aria-current="page"' : '') + '>' + label + '</a>';
  const roleName = { agent: 'Agent', manager: 'Manager', admin: 'Admin' }[S.me.role];
  $('#app').innerHTML = '<div class="shell"><nav class="side noprint" aria-label="Main"><img src="/logo-dark.svg" alt="Absence Tracker">' +
    '<div class="grp"><p>' + (isMgr() ? 'Manage' : 'Me') + '</p>' + (isMgr() ? a('#/home', 'Home', 'home') : '') + (S.me.personId ? a('#/me', 'My own record', 'me') : '') + a('#/account', 'Account', 'account') + '</div>' +
    (isAdmin() ? '<div class="grp"><p>Admin</p>' + a('#/admin/users', 'Users &amp; roles', 'users') + a('#/admin/teams', 'Teams &amp; access', 'teams') + a('#/admin/holidays', 'Holidays', 'holidays') + a('#/admin/activity', 'Activity &amp; backups', 'activity') + '</div>' : '') +
    '<div class="me"><button class="themebtn" data-act="theme" aria-pressed="' + (themeNow() === 'dark') + '">' + themeLabel() + '</button><b>' + esc(S.me.name) + '</b><span>' + roleName + ' · ' + esc(S.me.username) + '</span><button data-act="logout">Sign out</button></div></nav>' +
    '<main class="content" id="main">' + inner + '</main></div>';
}
ACT.logout = async () => { await api('POST', '/api/logout').catch(() => {}); S.me = null; location.hash = '#/login'; };
const themeNow = () => (window.AT_THEME ? AT_THEME.get() : 'light');
const themeLabel = () => (themeNow() === 'dark' ? '\u2600\ufe0e Light mode' : '\u263e Dark mode');
ACT.theme = () => { AT_THEME.set(themeNow() === 'dark' ? 'light' : 'dark'); document.querySelectorAll('[data-act=theme]').forEach((x) => { x.textContent = themeLabel(); x.setAttribute('aria-pressed', themeNow() === 'dark'); }); };
function authPage(inner) {
  $('#app').innerHTML = '<button class="themebtn auththeme" data-act="theme">' + themeLabel() + '</button><div class="auth"><section class="brand"><img src="/logo-dark.svg" alt="Absence Tracker"><div><h1>Attendance, kept current.</h1><p>A rolling six-month view of absent and pre-planned time for every agent, with the company’s holidays already counted.</p></div><p style="font-size:13px">Access is limited to your company’s accounts.</p></section><main class="formside"><div class="box">' + inner + '</div></main></div>';
  const f = $('#app input'); if (f) f.focus();
}

// ---------- sign in ----------
function viewSetup() {
  authPage('<form data-form="setup"><div><h2 style="font-size:24px">Welcome</h2><p class="sub">Create the first admin account. You can add everyone else after.</p></div>' +
    '<label class="f">Your name<input name="name" required autocomplete="name"></label><label class="f">Username<input name="username" required autocomplete="username"></label>' +
    '<label class="f">Password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Confirm password<input name="password2" type="password" required autocomplete="new-password"></label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Create admin account</button></form>');
}
FORM.setup = async (d) => { if (d.password !== d.password2) throw new Error('The passwords don’t match.'); await api('POST', '/api/setup', d); await boot(); };
function viewLogin() {
  authPage('<form data-form="login"><div><h2 style="font-size:24px">Sign in</h2><p class="sub">Use the username your admin gave you.</p></div>' +
    '<label class="f">Username<input name="username" required autocomplete="username"></label><label class="f">Password<input name="password" type="password" required autocomplete="current-password"></label>' +
    '<label style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="remember">Keep me signed in on this computer</label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Sign in</button><p class="sub" style="font-size:13px">Forgot your password? Your admin can give you a temporary one.</p>' +
    (S.signup ? '<p class="sub" style="font-size:14px;border-top:1px solid var(--line);padding-top:16px">New here? <button type="button" class="linkbtn" data-act="toSignup">Create an account</button></p>' : '') + '</form>');
}
ACT.toSignup = () => viewSignup();
function viewSignup() {
  authPage('<form data-form="signup"><div><h2 style="font-size:24px">Create your account</h2><p class="sub">Track your own attendance. A manager can add you to their team later.</p></div>' +
    '<label class="f">Your name<input name="name" required autocomplete="name"></label><label class="f">Choose a username<input name="username" required autocomplete="username"></label>' +
    '<label class="f">Password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label><label class="f">Confirm password<input name="password2" type="password" required autocomplete="new-password"></label>' +
    '<div class="err"></div><button class="btn primary" type="submit">Create account</button><button class="linkbtn" type="button" data-act="toLogin" style="align-self:flex-start">← Back to sign in</button></form>');
}
FORM.signup = async (d) => { if (d.password !== d.password2) throw new Error('The passwords don\u2019t match.'); await api('POST', '/api/signup', d); await loadMe(); location.hash = homeHash(); route(); toast('Welcome! Your account is ready.'); };
FORM.login = async (d) => { const r = await api('POST', '/api/login', d); if (r.next === 'totp') return viewTotp(); await afterLogin(r.next); };
function viewTotp() {
  authPage('<form data-form="totp"><div><h2 style="font-size:24px">Two-step check</h2><p class="sub">Enter the 6-digit code from your authenticator app, or one of your backup codes.</p></div>' +
    '<label class="f">Code<input name="code" class="code" required autocomplete="one-time-code" inputmode="numeric"></label><div class="err"></div><button class="btn primary" type="submit">Verify and continue</button>' +
    '<button class="linkbtn" type="button" data-act="toLogin" style="align-self:flex-start">← Back</button></form>');
}
ACT.toLogin = () => viewLogin();
FORM.totp = async (d) => { const r = await api('POST', '/api/login/totp', d); await afterLogin(r.next); };
async function afterLogin(next) { await loadMe(); if (next === 'change-password' || S.me.mustChange) return viewChangePassword(); location.hash = homeHash(); route(); }
function viewChangePassword() {
  authPage('<form data-form="mustChange"><div><h2 style="font-size:24px">Choose your password</h2><p class="sub">You signed in with a temporary password. Pick your own to continue.</p></div>' +
    '<label class="f">Temporary password<input name="current" type="password" required autocomplete="current-password"></label><label class="f">New password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label>' +
    '<label class="f">Confirm new password<input name="password2" type="password" required autocomplete="new-password"></label><div class="err"></div><button class="btn primary" type="submit">Save and continue</button></form>');
}
FORM.mustChange = async (d) => { if (d.password !== d.password2) throw new Error('The passwords don’t match.'); await api('POST', '/api/me/password', d); await loadMe(); toast('Password saved.'); location.hash = homeHash(); route(); };

// ---------- home (managers) ----------
const homeHash = () => (isMgr() ? '#/home' : S.me.personId ? '#/me' : '#/account');
async function viewHome(teamId) {
  const [{ teams }, un] = await Promise.all([api('GET', '/api/teams'), api('GET', '/api/unassigned')]); S.teams = teams; S.unassigned = un.people;
  if (!teams.length) return shell('home', '<h1>Welcome, ' + esc(S.me.name.split(' ')[0]) + '</h1><div class="card pad"><p class="sub">You don’t have any teams yet. ' + (isAdmin() ? 'Create one under <a href="#/admin/teams">Teams &amp; access</a>.' : 'An admin can assign you a team, or another manager can share theirs with you.') + '</p></div>' +
    (S.unassigned.length ? '<div class="card pad"><p class="sub">' + S.unassigned.length + ' ' + (S.unassigned.length === 1 ? 'person is' : 'people are') + ' tracking without a team. Once you have a team you can add them from here.</p></div>' : ''));
  const team = teams.find((t) => t.id === +teamId) || teams.find((t) => t.level === 'owner') || teams[0];
  const [{ people }, { changes }] = await Promise.all([api('GET', '/api/teams/' + team.id), api('GET', '/api/changes')]);
  const key = S.showTrue ? 'tv' : 'rv';
  const rows = people.map((p) => { const c = calc(p.settings, p.entries); return { p, c, v: c[key], was: calc(p.settings, p.entries, addDays(todayD(), -14))[key], edited: p.entries.some((e) => e.agent_touched), tr: trend(p.settings, p.entries), proj: projection(p.settings, p.entries, 30) }; }).sort((a, b) => b.v - a.v);
  S.homePeople = people;
  const any = calc({}, []), avg = rows.length ? rows.reduce((a, r) => a + r.v, 0) / rows.length : 0, canManage = ['admin', 'owner', 'edit'].includes(team.level);
  const upcoming = holidaysBetween(todayD(), addDays(todayD(), 120)).slice(0, 4);
  const hello = new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening';
  shell('home',
    '<header class="between"><div><h1>' + hello + ', ' + esc(S.me.name.split(' ')[0]) + '</h1><p class="sub">' + (any ? 'Rolling window ' + fmt(any.start) + ' – ' + fmt(any.end) + ' · ' + hrs(any.holHrs) + ' holiday hours counted' : '') + '</p></div>' +
    '<div class="row noprint"><a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="#/report/' + team.id + '">Monthly report</a>' + (canManage ? '<button class="btn" data-act="importTeam" data-id="' + team.id + '">Import</button><button class="btn primary" data-act="addPerson" data-id="' + team.id + '">Add person</button>' : '') + '</div></header>' +
    '<div class="teamtabs" role="tablist" aria-label="Teams">' + teams.map((t) => '<button role="tab" aria-selected="' + (t.id === team.id) + '" class="' + (t.id === team.id ? 'on' : '') + '" data-act="pickTeam" data-id="' + t.id + '">' + esc(t.name) + '<small>' + ({ owner: 'Yours', admin: 'Admin', edit: 'Shared · edit', view: 'Shared · view' }[t.level]) + '</small></button>').join('') + '</div>' +
    (team.grant ? '<p class="banner info" style="margin:0">Shared with you by <b>' + esc(team.owner || 'its manager') + '</b> · ' + (team.grant.level === 'edit' ? 'edit' : 'view-only') + ' access' + (team.grant.until ? ' until ' + fmt(team.grant.until) : '') + '.</p>' : '') +
    '<section class="stats" style="--n:5">' +
      stat('Agents', rows.length, esc(team.name)) +
      stat('At risk', '<span style="color:' + (rows.some((r) => r.v >= 0.04 && r.v < 0.06) ? 'var(--c2)' : 'inherit') + '">' + rows.filter((r) => r.v >= 0.04 && r.v < 0.06).length + '</span>', '4% up to 6%') +
      stat('Critical', '<span style="color:' + (rows.some((r) => r.v >= 0.06) ? 'var(--red)' : 'inherit') + '">' + rows.filter((r) => r.v >= 0.06).length + '</span>', '6% or higher') +
      stat('Team average absent', pct(avg), S.showTrue ? 'true (missed ÷ scheduled)' : 'as reported') + stat('Hours scheduled', any ? hrs(any.scheduled) : '—', any ? '(' + any.s.weeks + '×' + any.s.days + '×' + any.s.hours + ') − ' + hrs(any.holHrs) + ' holiday' : '') +
    '</section>' +
    '<div class="cols"><section class="card main"><div class="cardhead"><h2>' + esc(team.name) + ' · ' + rows.length + (rows.length === 1 ? ' agent' : ' agents') + '</h2><span class="muted" style="font-size:12px">Highest first</span></div>' +
      (rows.length ? (canManage ? '<div class="bulkbar" id="bulkbar" hidden></div>' : '') + '<div class="scroll"><table><thead><tr>' + (canManage ? '<th class="chk"><input type="checkbox" data-change="selAll" aria-label="Select all"></th>' : '') + '<th>Agent</th><th><button class="linkbtn" style="color:inherit;cursor:default;font-weight:600" data-act="flipMetric">' + (S.showTrue ? 'Absent (true)' : 'Absent') + '</button></th><th class="num">Missed hrs</th><th class="num">Pre-planned hrs</th><th>6-month trend</th><th>Next fall-off</th></tr></thead><tbody>' +
        rows.map((r) => '<tr>' + (canManage ? '<td class="chk"><input type="checkbox" data-change="sel" value="' + r.p.id + '" aria-label="Select ' + esc(r.p.name) + '"' + (S.sel.has(r.p.id) ? ' checked' : '') + '></td>' : '') + '<td><a href="#/person/' + r.p.id + '" style="color:inherit;font-weight:600;text-decoration:none">' + esc(r.p.name) + '</a>' + (r.edited ? '<span class="tag agent" title="Changed by the agent">agent edit</span>' : '') + '</td>' +
          '<td><span class="badge lv' + lv(r.v) + '">' + pct(r.v) + '</span></td><td class="num">' + hrs(r.c.missed) + '</td><td class="num">' + hrs(r.c.pto) + '</td><td>' + spark(r.tr) + '</td><td class="muted">' + (r.c.next ? MON[r.c.next.getMonth()] + ' ' + r.c.next.getDate() : '—') + '</td></tr>').join('') +
        '</tbody></table></div>' : '<p class="empty">No one on this team yet.' + (canManage ? ' Use <b>Add person</b> or <b>Import</b>.' : '') + '</p>') + '</section>' +
      '<aside class="aside">' + attentionCard(rows) + unassignedCard(teams) + '<section class="card pad"><h2 style="margin-bottom:8px">Recent agent changes</h2><div class="list">' + (changes.length ? changes.slice(0, 6).map((c) => '<div><b>' + esc(c.who) + '</b> ' + describe(c) + '<div class="muted" style="font-size:12px">' + when(c.at) + '</div></div>').join('') : '<div class="muted">No changes by agents yet.</div>') + '</div></section>' +
      '<section class="card pad"><h2 style="margin-bottom:8px">Upcoming holidays</h2><div class="list">' + (upcoming.length ? upcoming.map((h) => '<div class="between" style="align-items:center"><span>' + esc(h.name) + '</span><span class="muted">' + nice(h.date) + '</span></div>').join('') : '<div class="muted">None in the next 4 months.</div>') + '</div></section></aside></div>');
  if (S.homeTeam !== team.id) S.sel.clear();
  S.homeTeam = team.id; bulkBar();
}
function bulkBar() {
  const b = $('#bulkbar'); if (!b) return; const n = S.sel.size; b.hidden = !n;
  b.innerHTML = '<b>' + n + ' selected</b><button class="btn sm" data-act="bulkSettings">Edit settings</button>' + (isAdmin() ? '<label class="sr" for="bulkMove">Move selected to</label><select id="bulkMove" data-change="bulkMove" style="height:32px"><option value="">Move to team…</option>' + S.teams.filter((t) => t.id !== S.homeTeam).map((t) => '<option value="' + t.id + '">' + esc(t.name) + '</option>').join('') + '<option value="none">No team</option></select>' : '') + '<button class="linkbtn" data-act="selClear">Clear</button>';
  const all = document.querySelector('[data-change=selAll]'), boxes = document.querySelectorAll('[data-change=sel]'); if (all) all.checked = boxes.length > 0 && n === boxes.length;
}
S.sel = new Set();
CHANGE.sel = (el) => { el.checked ? S.sel.add(+el.value) : S.sel.delete(+el.value); bulkBar(); };
CHANGE.selAll = (el) => { document.querySelectorAll('[data-change=sel]').forEach((c) => { c.checked = el.checked; el.checked ? S.sel.add(+c.value) : S.sel.delete(+c.value); }); bulkBar(); };
ACT.selClear = () => { S.sel.clear(); document.querySelectorAll('[data-change=sel]').forEach((c) => { c.checked = false; }); bulkBar(); };
ACT.bulkSettings = () => {
  const n = (k, l, st) => '<label class="f">' + l + '<input name="' + k + '" type="number" step="' + st + '" placeholder="unchanged"></label>';
  modal('<h2>Edit settings for ' + S.sel.size + ' ' + (S.sel.size === 1 ? 'person' : 'people') + '</h2><p class="sub" style="font-size:13px">Only the fields you fill in are changed. Everything else stays as each person has it.</p><form data-form="bulkSettings"><div class="row">' + n('weeks', 'Weeks in report', 1) + n('days', 'Days in week', 1) + n('hours', 'Hours in day', 0.25) + n('months', 'Window (months)', 1) + '</div>' +
    '<label class="f">Count future-dated entries<select name="includeFuture"><option value="">unchanged</option><option value="1">Yes</option><option value="0">No</option></select></label><div class="err"></div>' +
    '<div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Apply to ' + S.sel.size + '</button></div></form>');
};
FORM.bulkSettings = async (d) => {
  const ch = {}; ['weeks', 'days', 'hours', 'months'].forEach((k) => { if (d[k] !== '') ch[k] = +d[k]; }); if (d.includeFuture !== '') ch.includeFuture = d.includeFuture === '1';
  if (!Object.keys(ch).length) throw new Error('Fill in at least one setting to change.');
  for (const id of S.sel) { const p = S.homePeople.find((x) => x.id === id); if (p) await api('PATCH', '/api/people/' + id, { settings: Object.assign({}, DEFAULTS, p.settings, ch) }); }
  closeModal(); toast('Updated ' + S.sel.size + ' ' + (S.sel.size === 1 ? 'person' : 'people') + '.'); S.sel.clear(); route();
};
CHANGE.bulkMove = async (el) => {
  if (!el.value) return; const to = el.value === 'none' ? null : +el.value, n = S.sel.size;
  for (const id of S.sel) await api('POST', '/api/people/' + id + '/move', { teamId: to });
  toast('Moved ' + n + ' ' + (n === 1 ? 'person' : 'people') + (to ? '' : ' off the team') + '. Their history went with them.'); S.sel.clear(); route();
};
function attentionCard(rows) {
  const up = rows.filter((r) => band(r.v) > band(r.was)), down = rows.map((r) => ({ r, o: r.proj.out.find((o) => o.th !== 0.05) })).filter((x) => x.o);
  if (!up.length && !down.length) return '';
  const link = (r) => '<a href="#/person/' + r.p.id + '" style="color:inherit;font-weight:600;text-decoration:none">' + esc(r.p.name) + '</a>';
  return '<section class="card pad"><h2 style="margin-bottom:8px">Needs attention</h2><div class="list">' +
    up.map((r) => '<div>' + link(r) + ' moved into <b style="color:' + (band(r.v) === 2 ? 'var(--red)' : 'var(--c2)') + '">' + BAND[band(r.v)] + '</b><div class="muted" style="font-size:12px">' + pct(r.was) + ' two weeks ago → ' + pct(r.v) + ' now</div></div>').join('') +
    down.map(({ r, o }) => '<div>' + link(r) + ' drops under ' + Math.round(o.th * 100) + '% on ' + nice(o.date) + '<div class="muted" style="font-size:12px">' + (o.th === 0.06 ? 'Leaves Critical' : 'Leaves At risk') + ' if no more time is missed</div></div>').join('') +
    '</div></section>';
}
function unassignedCard(teams) {
  const mine = teams.filter((t) => ['owner', 'admin', 'edit'].includes(t.level));
  if (!S.unassigned.length || !mine.length) return '';
  return '<section class="card pad"><h2>Not on a team <span class="pill warn">' + S.unassigned.length + '</span></h2><p class="sub" style="font-size:13px;margin:4px 0 8px">These people track their own attendance. Add them to a team to see their numbers here.</p><div class="list">' +
    S.unassigned.slice(0, 8).map((p) => '<form class="between" style="align-items:center;gap:8px" data-form="claim"><input type="hidden" name="id" value="' + p.id + '"><span style="min-width:0"><b>' + esc(p.name) + '</b><div class="muted" style="font-size:12px">' + (p.username ? esc(p.username) + ' · ' : '') + 'joined ' + when(p.created_at) + '</div></span>' +
      '<span class="nowrap" style="display:flex;gap:6px"><label class="sr" for="cl' + p.id + '">Team for ' + esc(p.name) + '</label>' + (mine.length > 1 ? '<select id="cl' + p.id + '" name="teamId" style="height:32px;max-width:130px">' + mine.map((t) => '<option value="' + t.id + '"' + (t.id === S.homeTeam ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' : '<input type="hidden" name="teamId" value="' + mine[0].id + '">') +
      '<button class="btn sm" type="submit">Add' + (mine.length > 1 ? '' : ' to ' + esc(mine[0].name)) + '</button></span></form>').join('') +
    (S.unassigned.length > 8 ? '<div class="muted" style="font-size:12px">and ' + (S.unassigned.length - 8) + ' more</div>' : '') + '</div></section>';
}
FORM.claim = async (d) => { const p = S.unassigned.find((x) => x.id === +d.id); await api('POST', '/api/people/' + d.id + '/claim', { teamId: +d.teamId }); toast((p ? p.name : 'They') + ' added to the team.'); location.hash = '#/team/' + d.teamId; route(); };
const stat = (l, v, s) => '<div class="stat"><span class="l">' + l + '</span><span class="v">' + v + '</span><span class="s">' + s + '</span></div>';
ACT.pickTeam = (b) => { location.hash = '#/team/' + b.dataset.id; };
ACT.flipMetric = () => { S.showTrue = !S.showTrue; route(); };
ACT.addPerson = (b) => modal('<h2>Add a person</h2><form data-form="addPerson"><input type="hidden" name="team" value="' + b.dataset.id + '"><label class="f">Name<input name="name" required></label>' +
  '<label class="f">Username for their own sign-in (optional)<input name="username" placeholder="e.g. jsmith" autocomplete="off"></label><p class="sub" style="font-size:13px">With a username, they get a login and a temporary password to see and edit their own record.</p>' +
  '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Add</button></div></form>');
FORM.addPerson = async (d) => {
  if (d.username) { const r = await api('POST', '/api/admin/users', { name: d.name, username: d.username, role: 'agent', teamId: +d.team }); showTemp(d.name, d.username, r.tempPassword); }
  else { await api('POST', '/api/teams/' + d.team + '/people', { name: d.name }); closeModal(); toast(d.name + ' added.'); }
  route();
};
function showTemp(name, username, temp) {
  modal('<h2>Account ready</h2><p>Give <b>' + esc(name) + '</b> these details privately. The temporary password works once; they choose their own at first sign-in.</p>' +
    '<div class="codes" style="grid-template-columns:auto 1fr"><span class="muted">Username</span><b class="mono">' + esc(username) + '</b><span class="muted">Temporary password</span><b class="mono">' + esc(temp) + '</b></div><div class="acts"><button class="btn primary" data-act="closeModal">Done</button></div>');
}

// ---------- monthly report ----------
async function viewReport(teamId, ym) {
  const t = todayD(), months = []; for (let k = 0; k < 12; k++) { const d = new Date(t.getFullYear(), t.getMonth() - k, 1); months.push(d.getFullYear() + '-' + pad(d.getMonth() + 1)); }
  ym = months.includes(ym) ? ym : months[t.getDate() < 8 ? 1 : 0];
  const [y, m] = ym.split('-').map(Number), first = new Date(y, m - 1, 1), last = new Date(y, m, 0), end = last > t ? t : last, prevEnd = new Date(y, m - 1, 0);
  const { team, people } = await api('GET', '/api/teams/' + teamId);
  const key = S.showTrue ? 'tv' : 'rv', fs = iso(first), es = iso(end);
  const rows = people.map((p) => { const c = calc(p.settings, p.entries, end), pc = calc(p.settings, p.entries, prevEnd), inM = (cat) => p.entries.filter((e) => e.cat === cat && e.date >= fs && e.date <= es).reduce((a, e) => a + e.hours, 0);
    return { p, v: c[key], pv: pc[key], missed: inM('absent'), planned: inM('planned'), win: c.missed }; }).sort((a, b) => b.v - a.v);
  const avg = (f) => rows.length ? rows.reduce((a, r) => a + f(r), 0) / rows.length : 0, title = esc(team.name) + ' · ' + MONTHS[m - 1] + ' ' + y;
  const delta = (r) => { const d = (r.v - r.pv) * 100; return Math.abs(d) < 0.005 ? '<span class="muted">—</span>' : '<span style="color:' + (d > 0 ? 'var(--red)' : 'var(--green)') + ';font-weight:600">' + (d > 0 ? '▲ +' : '▼ ') + d.toFixed(2) + '</span>'; };
  S.report = { title: team.name + ' ' + MONTHS[m - 1] + ' ' + y, rows, end };
  shell('home', '<a href="#/team/' + team.id + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(team.name) + '</a>' +
    '<header class="between"><div><h1>Monthly report</h1><p class="sub">' + title + ' · as of ' + fmt(end) + (end < last ? ' (month in progress)' : '') + '</p></div><div class="row noprint">' +
    '<label class="sr" for="repMonth">Month</label><select id="repMonth" data-change="repMonth" data-team="' + team.id + '" style="height:40px">' + months.map((x) => { const [yy, mm] = x.split('-'); return '<option value="' + x + '"' + (x === ym ? ' selected' : '') + '>' + MONTHS[mm - 1] + ' ' + yy + '</option>'; }).join('') + '</select>' +
    '<button class="btn" data-act="reportCsv">Export CSV</button><button class="btn primary" data-act="print">Print</button></div></header>' +
    '<section class="stats" style="--n:5">' + stat('Agents', rows.length, esc(team.name)) + stat('At risk', rows.filter((r) => band(r.v) === 1).length, '4% up to 6%') + stat('Critical', rows.filter((r) => band(r.v) === 2).length, '6% or higher') +
      stat('Team average absent', pct(avg((r) => r.v)), 'Last month ' + pct(avg((r) => r.pv))) + stat('Hours missed this month', hrs(rows.reduce((a, r) => a + r.missed, 0)), hrs(rows.reduce((a, r) => a + r.planned, 0)) + ' hrs pre-planned') + '</section>' +
    '<section class="card"><div class="scroll"><table><thead><tr><th>Agent</th><th>' + (S.showTrue ? 'Absent (true)' : 'Absent') + ' at month end</th><th class="num">Change from last month</th><th class="num">Missed this month</th><th class="num">Pre-planned this month</th><th class="num">Missed in 6-month window</th></tr></thead><tbody>' +
    (rows.length ? rows.map((r) => '<tr><td><b>' + esc(r.p.name) + '</b></td><td><span class="badge lv' + lv(r.v) + '">' + pct(r.v) + '</span></td><td class="num">' + delta(r) + '</td><td class="num">' + hrs(r.missed) + '</td><td class="num">' + hrs(r.planned) + '</td><td class="num">' + hrs(r.win) + '</td></tr>').join('') : '<tr><td colspan="6" class="muted">No one on this team.</td></tr>') +
    '</tbody></table></div></section><p class="sub" style="font-size:12px">Change is in percentage points, compared with ' + fmt(prevEnd) + '. Generated ' + fmt(t) + ' by ' + esc(S.me.name) + '.</p>');
}
CHANGE.repMonth = (el) => { location.hash = '#/report/' + el.dataset.team + '/' + el.value; };
ACT.reportCsv = () => {
  const R = S.report, lines = [['Report', R.title], ['As of', fmt(R.end)], [], ['Agent', 'Absent at month end', 'Last month', 'Change (pts)', 'Missed this month', 'Pre-planned this month', 'Missed in window']];
  R.rows.forEach((r) => lines.push([r.p.name, pct(r.v), pct(r.pv), ((r.v - r.pv) * 100).toFixed(2), r.missed, r.planned, r.win]));
  download(R.title.replace(/[^\w\- ]/g, '') + '.csv', lines.map((r) => r.map((v) => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n'), 'text/csv');
};

// ---------- person ----------
async function viewPerson(id) {
  const [{ person, entries }, hist] = await Promise.all([api('GET', '/api/people/' + id), api('GET', '/api/people/' + id + '/history')]);
  const c = calc(person.settings, entries), v = S.showTrue ? c.tv : c.rv, own = person.own && !isMgr();
  const ss = iso(c.start), inWin = entries.filter((e) => e.date >= ss), old = entries.filter((e) => e.date < ss);
  const col = (cat, title) => { const list = inWin.filter((e) => e.cat === cat); return '<section class="card"><div class="cardhead"><h2>' + title + '</h2><span class="muted">' + hrs(list.reduce((a, e) => a + e.hours, 0)) + ' hrs</span></div>' +
    (list.length ? '<div class="scroll"><table><thead><tr><th>Date</th><th class="num">Hours</th><th>Type</th><th>Falls off</th>' + (person.canEdit ? '<th><span class="sr">Actions</span></th>' : '') + '</tr></thead><tbody>' + list.map((e) => entryRow(e, person, c)).join('') + '</tbody></table></div>' : '<p class="empty">No entries in the current window.</p>') + '</section>'; };
  const typeOpts = TYPES[S.cat].map((t) => '<option>' + esc(t) + '</option>').join('');
  shell(person.own ? 'me' : 'home',
    (person.team && isMgr() && !person.own ? '<a href="#/team/' + person.team.id + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + esc(person.team.name) + '</a>' : '') +
    '<header class="between"><div><h1>' + (own ? 'My attendance' : esc(person.name)) + '</h1><p class="sub">' + (own ? (person.team ? 'Changes you make are saved right away and your manager can see them. ' : 'Changes you make are saved right away. You\u2019re not on a team yet; a manager can add you. ') : (person.username ? 'Signs in as <b>' + esc(person.username) + '</b> · ' : 'No sign-in yet · ') + (person.team ? '' : 'Not on a team · ')) + 'window ' + fmt(c.start) + ' – ' + fmt(c.end) + '</p></div>' +
    '<div class="row noprint">' + (person.canEdit ? '<button class="btn" data-act="paycom">Import from Paycom</button>' : '') + '<button class="btn" data-act="exportCsv">Export CSV</button><button class="btn" data-act="print">Print</button>' + (person.canManage ? '<button class="btn" data-act="personSettings">Settings</button>' : '') + '</div></header>' +
    '<section class="stats" style="--n:5">' + stat('Hours scheduled', hrs(c.scheduled), '(' + c.s.weeks + '×' + c.s.days + '×' + c.s.hours + ') − ' + hrs(c.holHrs) + ' holiday') +
      stat('Holidays in window', hrs(c.holHrs) + ' hrs', c.hol.length ? c.hol.map((h) => esc(h.name)).join(', ') : 'None') +
      stat('Hours missed', '<span style="color:var(--red)">' + hrs(c.missed) + '</span>', 'Absent time in window') + stat('Pre-planned', '<span style="color:var(--green)">' + hrs(c.pto) + '</span>', 'PTO and planned') +
      '<button type="button" class="stat lv' + lv(v) + '" data-act="flipMetric" aria-label="' + (S.showTrue ? 'Absent, true: ' : 'Absent: ') + pct(v) + '"><span class="l">' + (S.showTrue ? 'Absent (true)' : 'Absent') + '</span><span class="v">' + pct(v) + '</span><span class="s">' + (S.showTrue ? 'missed ÷ scheduled' : 'missed ÷ (scheduled − PTO)') + '</span></button></section>' +
    (person.canEdit ? '<form class="card pad quick noprint" data-form="addEntry"><input type="hidden" name="pid" value="' + person.id + '"><div class="seg" role="group" aria-label="Category"><button type="button" class="' + (S.cat === 'absent' ? 'on absent' : '') + '" data-act="cat" data-v="absent">Absent</button><button type="button" class="' + (S.cat === 'planned' ? 'on planned' : '') + '" data-act="cat" data-v="planned">Pre-planned</button></div>' +
      '<label class="f">Hours<input name="hours" type="number" step="0.25" min="0.25" max="24" value="8" required></label><label class="f">Date<input name="date" type="date" value="' + iso(todayD()) + '" required></label>' +
      '<label class="f">Through (optional)<input name="through" type="date"></label>' +
      '<label class="f">Type<select name="type">' + typeOpts + '</select></label><label class="f note">Note (optional)<input name="note" maxlength="200"></label><button class="btn primary" type="submit">Add entry</button><div class="err" style="grid-column:1/-1"></div><div class="whatif" id="whatif" aria-live="polite"></div></form>' : '') +
    '<section class="card pad"><div class="between" style="align-items:baseline;margin-bottom:6px"><h2>6-month trend</h2><span class="muted" style="font-size:12px">Absent at the end of each month</span></div>' + trendChart(trendPoints(person.settings, entries)) + outlook(person.settings, entries, own) + '</section>' +
    '<div class="tabs noprint" role="tablist"><button role="tab" class="' + (S.tab === 'entries' ? 'on' : '') + '" data-act="tab" data-v="entries">Entries</button><button role="tab" class="' + (S.tab === 'history' ? 'on' : '') + '" data-act="tab" data-v="history">History</button></div>' +
    (S.tab === 'entries' ? '<div class="grid2">' + col('absent', 'Hours missed') + col('planned', 'Pre-planned hours') + '</div>' +
      (old.length ? '<details class="card pad"><summary style="cursor:pointer;font-weight:600">Fallen off (' + old.length + ' older entries)</summary><div class="scroll" style="margin-top:8px"><table><tbody>' + old.map((e) => '<tr><td>' + fmt(e.date) + '</td><td>' + (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + '</td><td>' + esc(e.type) + '</td><td class="num">' + hrs(e.hours) + '</td></tr>').join('') + '</tbody></table></div></details>' : '')
      : '<section class="card pad"><div class="list">' + (hist.history.length ? hist.history.map((h) => '<div class="between" style="align-items:center"><div><b>' + esc(h.who || 'System') + '</b> ' + describe(h) + '<div class="muted" style="font-size:12px">' + when(h.at) + '</div></div>' +
        (h.action === 'entry.removed' && h.entry_deleted && person.canEdit ? '<button class="btn sm" data-act="restore" data-id="' + h.entry_id + '">Restore</button>' : '') + '</div>').join('') : '<div class="muted">No history yet.</div>') + '</div></section>'));
  S.person = { person, entries, c };
  if (person.canEdit) whatIf();
}
function outlook(settings, entries, own) {
  const p = projection(settings, entries), you = own ? 'you\u2019ll be' : 'they\u2019ll be', chip = (th, d) => '<span class="otl lv' + lv(th - 0.0001) + '">under ' + Math.round(th * 100) + '% on ' + nice(d) + (d.getFullYear() !== todayD().getFullYear() ? ', ' + d.getFullYear() : '') + '</span>';
  let body;
  if (p.v < 0.04) body = 'Under 4% now.' + (p.next ? ' Next time to fall off: ' + nice(p.next) + '.' : '');
  else if (!p.out.length) body = 'Stays at or above ' + (p.v >= 0.06 ? '6%' : '4%') + ' for at least the next two years, even with no more missed time.';
  else body = 'If no more time is missed, ' + you + ' ' + p.out.filter((o) => o.th !== 0.05).map((o) => chip(o.th, o.date)).join(' then ') + '.';
  return '<p class="outlook">' + body + '</p>';
}
function whatIf() {
  const f = document.querySelector('form[data-form=addEntry]'), box = $('#whatif'); if (!f || !box || !S.person) return;
  const d = formData(f), h = +d.hours, key = S.showTrue ? 'tv' : 'rv';
  if (!d.date || !(h > 0)) { box.innerHTML = ''; return; }
  const days = d.through && d.through > d.date ? workdays(d.date, d.through, S.person.person.settings) : [d.date];
  const extra = days.map((x) => ({ date: x, hours: h, cat: S.cat, type: d.type }));
  const before = S.person.c[key], after = calc(S.person.person.settings, S.person.entries.concat(extra))[key];
  const counted = days.filter((x) => x >= iso(S.person.c.start) && (x <= iso(todayD()) || S.person.c.s.includeFuture)).length;
  box.innerHTML = (days.length > 1 ? '<b>' + days.length + ' workdays</b> (' + hrs(days.length * h) + ' hrs, weekends and holidays skipped) · ' : days.length === 0 ? '<b>No workdays in that range.</b> · ' : '') +
    (counted ? 'Absent would go from <span class="badge lv' + lv(before) + '">' + pct(before) + '</span> to <span class="badge lv' + lv(after) + '">' + pct(after) + '</span>' + (band(after) > band(before) ? ' <b style="color:var(--red)">· moves into ' + BAND[band(after)] + '</b>' : '') : 'This date is outside the current window, so it won\u2019t change the %.');
}
document.addEventListener('input', (e) => { if (e.target.closest('form[data-form=addEntry]')) whatIf(); });
const ICON = {
  edit: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  del: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>'
};
function entryRow(e, person, c) {
  const f = fallOff(e.date, c.s.months), d = Math.round((f - todayD()) / 864e5), future = e.date > iso(todayD());
  return '<tr' + (future ? ' style="color:var(--faint)"' : '') + '><td>' + fmt(e.date) + '</td><td class="num">' + hrs(e.hours) + '</td><td><span class="typ">' + esc(e.type) + '</span>' + (e.agent_touched && isMgr() && !person.own ? '<span class="tag agent" title="Added or changed by the agent">agent</span>' : '') +
    (future ? '<span class="tag new">upcoming</span>' : d <= 14 ? '<span class="tag warn">drops in ' + d + (d === 1 ? ' day' : ' days') + '</span>' : '') + (e.note ? '<div class="muted" style="font-size:12px">' + esc(e.note) + '</div>' : '') + '</td><td class="muted">' + fmt(f) + '</td>' +
    (person.canEdit ? '<td class="acts-cell noprint"><button class="ibtn" data-act="editEntry" data-id="' + e.id + '" title="Edit" aria-label="Edit ' + fmt(e.date) + '">' + ICON.edit + '</button><button class="ibtn del" data-act="removeEntry" data-id="' + e.id + '" title="Remove" aria-label="Remove ' + fmt(e.date) + '">' + ICON.del + '</button></td>' : '') + '</tr>';
}
ACT.cat = (b) => { S.cat = b.dataset.v; route(); };
ACT.tab = (b) => { S.tab = b.dataset.v; route(); };
ACT.print = () => window.print();
FORM.addEntry = async (d) => {
  if (d.through && d.through < d.date) throw new Error('The \u201cThrough\u201d date is before the start date.');
  if (d.through && d.through > d.date) {
    const days = workdays(d.date, d.through, S.person.person.settings); if (!days.length) throw new Error('There are no workdays in that range.');
    await api('POST', '/api/people/' + d.pid + '/entries/bulk', { entries: days.map((x) => ({ date: x, hours: +d.hours, cat: S.cat, type: d.type, note: d.note })) });
    toast('Added ' + days.length + ' days (' + hrs(days.length * +d.hours) + ' hrs), ' + fmt(days[0]) + ' – ' + fmt(days[days.length - 1]) + '.');
  } else { await api('POST', '/api/people/' + d.pid + '/entries', { date: d.date, hours: +d.hours, cat: S.cat, type: d.type, note: d.note }); toast('Added ' + hrs(+d.hours) + ' hrs on ' + fmt(d.date) + '.'); }
  route();
};
ACT.removeEntry = async (b) => { const id = b.dataset.id; await api('DELETE', '/api/entries/' + id); toast('Entry removed.', { label: 'Undo', fn: async () => { await api('POST', '/api/entries/' + id + '/restore'); route(); } }); route(); };
ACT.restore = async (b) => { await api('POST', '/api/entries/' + b.dataset.id + '/restore'); toast('Entry restored.'); route(); };
ACT.editEntry = (b) => {
  const e = S.person.entries.find((x) => x.id === +b.dataset.id); if (!e) return;
  const opts = (cat) => TYPES[cat].concat(TYPES[cat].includes(e.type) ? [] : [e.type]).map((t) => '<option' + (t === e.type ? ' selected' : '') + '>' + esc(t) + '</option>').join('');
  modal('<h2>Edit entry</h2><form data-form="editEntry"><input type="hidden" name="id" value="' + e.id + '"><label class="f">Category<select name="cat" data-change="editCat"><option value="absent"' + (e.cat === 'absent' ? ' selected' : '') + '>Absent</option><option value="planned"' + (e.cat === 'planned' ? ' selected' : '') + '>Pre-planned</option></select></label>' +
    '<label class="f">Type<select name="type" id="editType">' + opts(e.cat) + '</select></label><div class="row"><label class="f">Date<input name="date" type="date" value="' + e.date + '" required></label><label class="f">Hours<input name="hours" type="number" step="0.25" min="0.25" max="24" value="' + e.hours + '" required style="width:100px"></label></div>' +
    '<label class="f">Note<input name="note" maxlength="200" value="' + esc(e.note) + '"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
};
CHANGE.editCat = (el) => { $('#editType').innerHTML = TYPES[el.value].map((t) => '<option>' + esc(t) + '</option>').join(''); };
FORM.editEntry = async (d) => { await api('PATCH', '/api/entries/' + d.id, { date: d.date, hours: +d.hours, cat: d.cat, type: d.type, note: d.note }); closeModal(); toast('Saved.'); route(); };
ACT.mergeInto = async () => {
  const p = S.person.person, at = await api('GET', '/api/admin/teams');
  const opt = (x) => x.id === p.id ? '' : '<option value="' + x.id + '">' + esc(x.name) + (x.username ? ' (' + esc(x.username) + ')' : '') + '</option>';
  modal('<h2>Merge a duplicate into ' + esc(p.name) + '</h2><p class="sub" style="font-size:13px">Use this when the same person ended up with two records, for example after signing up themselves. The duplicate\u2019s entries move here (exact repeats are skipped), its sign-in is linked to this record, and the duplicate is removed.</p>' +
    '<form data-form="merge"><label class="f">Duplicate record<select name="fromId" required><option value="">Choose…</option>' + at.teams.map((t) => '<optgroup label="' + esc(t.name) + '">' + t.people.map(opt).join('') + '</optgroup>').join('') + (at.unassigned.length ? '<optgroup label="Not on a team">' + at.unassigned.map(opt).join('') + '</optgroup>' : '') + '</select></label>' +
    '<div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Merge</button></div></form>');
};
FORM.merge = async (d) => { if (!d.fromId) throw new Error('Choose the duplicate record.'); const r = await api('POST', '/api/people/' + S.person.person.id + '/merge', { fromId: +d.fromId }); closeModal(); toast('Merged: ' + r.moved + ' entries moved' + (r.dup ? ', ' + r.dup + ' repeats skipped' : '') + '.'); route(); };
ACT.personSettings = () => {
  const p = S.person.person, s = Object.assign({}, DEFAULTS, p.settings), n = (k, l, st) => '<label class="f">' + l + '<input name="' + k + '" type="number" step="' + st + '" value="' + s[k] + '"></label>';
  modal('<h2>Settings for ' + esc(p.name) + '</h2><form data-form="personSettings"><label class="f">Name<input name="name" value="' + esc(p.name) + '" required></label><div class="row">' + n('weeks', 'Weeks in report', 1) + n('days', 'Days in week', 1) + n('hours', 'Hours in day', 0.25) + n('months', 'Window (months)', 1) + '</div>' +
    '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="includeFuture"' + (s.includeFuture ? ' checked' : '') + '>Count future-dated entries (e.g. upcoming PTO)</label><div class="err"></div>' +
    (isAdmin() ? '<p style="margin:4px 0 0"><button type="button" class="linkbtn" data-act="mergeInto">Merge a duplicate record into this one…</button></p>' : '') +
    '<div class="acts" style="justify-content:space-between"><button type="button" class="btn danger" data-act="removePerson">Remove person</button><span><button type="button" class="btn" data-act="closeModal">Cancel</button> <button class="btn primary" type="submit">Save</button></span></div></form>');
};
FORM.personSettings = async (d) => { await api('PATCH', '/api/people/' + S.person.person.id, { name: d.name, settings: { weeks: +d.weeks, days: +d.days, hours: +d.hours, months: +d.months, includeFuture: d.includeFuture } }); closeModal(); toast('Settings saved.'); route(); };
ACT.removePerson = async () => { const p = S.person.person; if (!confirm('Remove ' + p.name + ' from the team? Their history is kept and an admin can still see it in the activity log.')) return; await api('DELETE', '/api/people/' + p.id); closeModal(); toast(p.name + ' removed.'); location.hash = p.team ? '#/team/' + p.team.id : '#/home'; };
ACT.exportCsv = () => {
  const { person, entries, c } = S.person;
  const lines = [['Person', person.name], ['Window', fmt(c.start) + ' - ' + fmt(c.end)], ['Hours Scheduled', c.scheduled], ['Hours Missed', c.missed], ['PTO Taken', c.pto], ['Absent', pct(c.rv)], [], ['Date', 'Category', 'Hours', 'Type', 'Note', 'Falls Off']];
  entries.forEach((e) => lines.push([fmt(e.date), e.cat === 'absent' ? 'Absent' : 'Pre-planned', e.hours, e.type, e.note, fmt(fallOff(e.date, c.s.months))]));
  download(person.name.replace(/[^\w\- ]/g, '') + ' absence ' + iso(todayD()) + '.csv', lines.map((r) => r.map((v) => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n'), 'text/csv');
};
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

// ---------- Paycom timesheet import ----------
const PAYCOM = {
  PTO: ['ask', 'PTO'], BIR: ['planned', 'Birthday'], VAC: ['ask', 'Vacation'], FML: ['planned', 'FMLA/ADA'], FMLA: ['planned', 'FMLA/ADA'], ADA: ['planned', 'FMLA/ADA'],
  BRV: ['planned', 'Bereavement'], BER: ['planned', 'Bereavement'], BRE: ['planned', 'Bereavement'], JRY: ['planned', 'Jury duty'], JUR: ['planned', 'Jury duty'], JURY: ['planned', 'Jury duty'],
  UPP: ['ask', 'UPTO'],
  WLN: ['planned', null],
  HOL: ['skip', 'Holiday']
};
ACT.paycom = () => {
  modal('<h2>Import from Paycom</h2><p class="sub" style="font-size:13px;margin-bottom:6px">What to get from Paycom:</p><ol class="sub" style="font-size:13px;margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px">' +
    '<li>In Paycom, open your <b>Web Time Sheet</b>. Not the time-off history; it only shows payroll dates.</li>' +
    '<li>Pick a <b>pay period</b> from the Selected Pay Period list.</li>' +
    '<li>Press <b>Ctrl+P</b>, choose <b>Microsoft Print to PDF</b> and save it. Repeat for each pay period you want, all into one folder.</li>' +
    '<li>Drop all the PDFs below. They\u2019re read on this computer and never uploaded.</li></ol>' +
    '<label class="drop" id="pcDrop"><input type="file" accept=".pdf,application/pdf" multiple id="pcFiles" data-change="pcPick"><b>Drop timesheet PDFs here</b><span>or click to choose (Ctrl+A selects every file in a folder)</span><em id="pcPicked"></em></label>' +
    '<label class="f" style="margin-top:10px">or paste the timesheet<textarea id="pcText" rows="4" style="font:12px ui-monospace,monospace;border:1px solid var(--input);border-radius:8px;padding:8px" placeholder="Selected Pay Period 03/29/2026 - 04/11/2026&#10;Mon 03/30   12:00 PM ... 8.00"></textarea></label>' +
    '<label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:14px"><input type="checkbox" id="pcGaps" checked>Count scheduled hours with no punches or pay code as Absent (UPTO)</label>' +
    '<div class="err"></div><div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="paycomRead">Read timesheet</button></div>');
};
CHANGE.pcPick = (el) => { const n = el.files.length; $('#pcPicked').textContent = n ? n + ' file' + (n === 1 ? '' : 's') + ' selected' : ''; };
['dragover', 'dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
  const z = e.target.closest && e.target.closest('#pcDrop'); if (!z) return; e.preventDefault();
  z.classList.toggle('over', ev === 'dragover');
  if (ev === 'drop') { const inp = $('#pcFiles'), dt = new DataTransfer(); [...e.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf').forEach((f) => dt.items.add(f)); inp.files = dt.files; CHANGE.pcPick(inp); }
}));
ACT.paycomRead = async () => {
  const files = [...($('#pcFiles').files || [])], text = $('#pcText').value.trim(), gaps = $('#pcGaps').checked, err = $('#modalBody .err');
  if (!files.length && !text) { err.textContent = 'Choose a PDF or paste the timesheet first.'; return; }
  if (files.length && typeof DecompressionStream === 'undefined') { err.textContent = 'This browser can\u2019t read PDFs here. Use Chrome or Edge, or paste the table instead.'; return; }
  err.textContent = 'Reading\u2026';
  const sheets = [], failed = [];
  for (let i = 0; i < files.length; i++) {
    err.textContent = 'Reading ' + (i + 1) + ' of ' + files.length + '\u2026';
    try { const sh = await Paycom.readPdf(await files[i].arrayBuffer()); if (sh.days.length) sheets.push(sh); else failed.push(files[i].name); } catch { failed.push(files[i].name); }
  }
  if (text) { const sh = Paycom.readText(text); if (sh.days.length) sheets.push(sh); else failed.push('pasted text'); }
  sheets.sort((a, b) => ((a.days[0] || {}).date < (b.days[0] || {}).date ? -1 : 1));
  const { person, entries } = S.person, st = Object.assign({}, DEFAULTS, person.settings), today = iso(todayD()), rows = [], seen = new Set();
  sheets.forEach((sh) => sh.days.forEach((d) => {
    if (seen.has(d.date)) return; seen.add(d.date);
    let paid = 0;
    d.codes.forEach((c) => { paid += c.hours; const m = PAYCOM[c.code] || ['skip', c.name || c.code]; rows.push({ date: d.date, hours: c.hours, cat: m[0], type: m[1] || c.name || c.code, what: '[' + c.code + '] ' + c.name, known: !!PAYCOM[c.code] }); });
    if (gaps && d.date < today && workdays(d.date, d.date, st).length) { const miss = Math.round((st.hours - d.worked - paid) * 100) / 100; if (miss >= 0.25) rows.push({ date: d.date, hours: miss, cat: 'absent', type: 'UPTO', what: d.worked || paid ? 'Short day: ' + hrs(d.worked + paid) + ' of ' + hrs(st.hours) + ' hrs' : 'No punches or pay code', known: true, gap: true }); }
  }));
  if (!rows.length) { err.textContent = sheets.length ? 'No time off or missing time found in ' + (sheets.length === 1 ? 'that timesheet' : 'those ' + sheets.length + ' timesheets') + '.' + (failed.length ? ' Couldn\u2019t read: ' + failed.join(', ') : '') : 'No timesheet days found. Make sure these are Paycom Web Time Sheets printed to PDF.'; return; }
  rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  rows.forEach((r) => { r.dupe = entries.some((e) => e.date === r.date && e.cat === r.cat && Math.abs(e.hours - r.hours) < 0.01); r.overlap = !r.dupe && entries.some((e) => e.date === r.date && e.cat === r.cat); r.on = r.cat !== 'skip' && r.cat !== 'ask' && !r.dupe && !r.overlap; });
  const asks = rows.filter((r) => r.cat === 'ask').length;
  S.pc = rows;
  const ps = [...new Set(sheets.map((x) => x.period && x.period.from + '|' + x.period.to).filter(Boolean))].sort(), dupP = sheets.filter((x) => x.period).length - ps.length;
  const span = ps.length ? fmt(ps[0].split('|')[0]) + ' \u2013 ' + fmt(ps[ps.length - 1].split('|')[1]) : '';
  modal('<h2>Review Paycom import</h2><p class="sub" style="font-size:13px">' + (ps.length ? '<b>' + ps.length + ' pay period' + (ps.length === 1 ? '' : 's') + '</b>, ' + span + (dupP ? ' (' + dupP + ' repeated file' + (dupP === 1 ? '' : 's') + ' ignored)' : '') + '. ' : '') + 'Uncheck anything you don\u2019t want. Rows you already have are unchecked.</p>' +
    (failed.length ? '<div class="banner err" style="margin:8px 0">Couldn\u2019t read ' + failed.length + ' file' + (failed.length === 1 ? '' : 's') + ': ' + failed.map(esc).join(', ') + '. Everything else is below.</div>' : '') +
    (asks ? '<div class="banner warn" style="margin:8px 0">Paycom codes PTO (and UPP, unpaid time when PTO runs short) the same whether the time was approved ahead or was a call-out. Choose <b>Absent</b> or <b>Pre-planned</b> for the ' + asks + ' ' + (asks === 1 ? 'row' : 'rows') + ' marked <b>Choose\u2026</b>. <span style="white-space:nowrap">Set all: <button class="linkbtn" data-act="pcAll" data-v="planned">Pre-planned</button> \u00b7 <button class="linkbtn" data-act="pcAll" data-v="absent">Absent</button></span></div>' : '') +
    '<div class="scroll" style="max-height:50vh;overflow:auto;margin:10px -24px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)"><table><thead><tr><th class="chk"><span class="sr">Include</span></th><th>Date</th><th>From Paycom</th><th class="num">Hours</th><th>Add as</th></tr></thead><tbody>' +
    rows.map((r, i) => '<tr' + (r.on ? '' : ' style="color:var(--faint)"') + '><td class="chk"><input type="checkbox" data-change="pcOn" data-i="' + i + '"' + (r.on ? ' checked' : '') + ' aria-label="Include ' + fmt(r.date) + '"></td><td class="nowrap">' + nice(parse(r.date)) + '</td><td>' + esc(r.what) +
      (r.dupe ? '<span class="tag new">already entered</span>' : r.overlap ? '<span class="tag warn">you have other ' + (r.cat === 'absent' ? 'absent' : 'pre-planned') + ' time this day</span>' : '') + (!r.known ? '<span class="tag warn">unknown code</span>' : '') + '</td><td class="num">' + hrs(r.hours) + '</td>' +
      '<td><label class="sr" for="pcc' + i + '">Add as</label><select id="pcc' + i + '" data-change="pcCat" data-i="' + i + '" style="height:32px' + (r.cat === 'ask' ? ';border-color:var(--c1);background:var(--warnbg)' : '') + '">' + (r.cat === 'ask' ? '<option value="ask" selected>Choose\u2026</option>' : '') + '<option value="absent"' + (r.cat === 'absent' ? ' selected' : '') + '>Absent \u00b7 ' + esc(r.cat === 'absent' ? r.type : 'UPTO') + '</option><option value="planned"' + (r.cat === 'planned' ? ' selected' : '') + '>Pre-planned \u00b7 ' + esc(r.cat === 'planned' ? r.type : 'PTO') + '</option><option value="skip"' + (r.cat === 'skip' ? ' selected' : '') + '>Don\u2019t track</option></select></td></tr>').join('') +
    '</tbody></table></div><div class="err"></div><div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="paycomAdd" id="pcAdd"></button></div>', true);
  pcCount();
};
function pcCount() { const n = S.pc.filter((r) => r.on && r.cat !== 'skip' && r.cat !== 'ask'), left = S.pc.filter((r) => r.cat === 'ask').length; const b = $('#pcAdd'); if (b) { b.textContent = n.length ? 'Add ' + n.length + ' ' + (n.length === 1 ? 'entry' : 'entries') + ' (' + hrs(n.reduce((a, r) => a + r.hours, 0)) + ' hrs)' : 'Nothing to add'; if (left) b.textContent += ' \u00b7 ' + left + ' still to choose'; b.disabled = !n.length; } }
CHANGE.pcOn = (el) => { const r = S.pc[+el.dataset.i]; if (el.checked && r.cat === 'ask') { el.checked = false; toast('Choose Absent or Pre-planned for that row first.'); return; } r.on = el.checked; el.closest('tr').style.color = el.checked ? '' : 'var(--faint)'; pcCount(); };
function pcSet(i, v) {
  const r = S.pc[i], wasAsk = r.cat === 'ask';
  if (v !== 'skip' && v !== 'ask' && v !== r.cat && !wasAsk) r.type = v === 'absent' ? 'UPTO' : 'PTO';
  r.cat = v; r.on = v !== 'skip' && v !== 'ask' && !r.dupe && !r.overlap ? true : v === 'skip' || v === 'ask' ? false : r.on;
  const sel = $('#pcc' + i); if (sel) { sel.value = v; if (v !== 'ask') { sel.style.borderColor = ''; sel.style.background = ''; const o = sel.querySelector('option[value=ask]'); if (o) o.remove(); } const tr = sel.closest('tr'); tr.querySelector('input').checked = r.on; tr.style.color = r.on ? '' : 'var(--faint)'; }
}
CHANGE.pcCat = (el) => { pcSet(+el.dataset.i, el.value); pcCount(); };
ACT.pcAll = (b) => { S.pc.forEach((r, i) => { if (r.cat === 'ask') pcSet(i, b.dataset.v); }); pcCount(); };
ACT.paycomAdd = async () => {
  const add = S.pc.filter((r) => r.on && r.cat !== 'skip' && r.cat !== 'ask').map((r) => ({ date: r.date, hours: r.hours, cat: r.cat, type: r.type, note: 'From Paycom' + (r.gap ? ' (not worked)' : '') }));
  if (!add.length) return; const pid = S.person.person.id;
  for (let i = 0; i < add.length; i += 60) await api('POST', '/api/people/' + pid + '/entries/bulk', { entries: add.slice(i, i + 60) });
  closeModal(); toast('Added ' + add.length + ' ' + (add.length === 1 ? 'entry' : 'entries') + ' from Paycom.'); route();
};

// history wording
const when = (t) => { const d = new Date(t), td = todayD(); const day = d >= td ? 'Today' : d >= addDays(td, -1) ? 'Yesterday' : MON[d.getMonth()] + ' ' + d.getDate(); return day + ', ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
const entryText = (e) => e ? MON[parse(e.date).getMonth()] + ' ' + parse(e.date).getDate() + ' · ' + hrs(e.hours) + ' hrs · ' + (e.cat === 'absent' ? 'Absent' : 'Pre-planned') + ' · ' + esc(e.type) : '';
function describe(h) {
  const d = h.detail || {}, who = h.person && !d.byOwner ? ' for ' + esc(h.person) : '';
  switch (h.action) {
    case 'entry.added': return 'added ' + entryText(d.after) + who;
    case 'entry.removed': return 'removed ' + entryText(d.before) + who;
    case 'entry.restored': return 'restored ' + entryText(d.after) + who;
    case 'entry.changed': { const ch = []; ['date', 'hours', 'cat', 'type', 'note'].forEach((k) => { if (d.before && d.after && d.before[k] !== d.after[k]) ch.push(k + ' ' + esc(d.before[k]) + ' → ' + esc(d.after[k])); }); return 'changed ' + entryText(d.before) + who + (ch.length ? ' (' + ch.join(', ') + ')' : ''); }
    case 'person.created': return 'added ' + esc(d.name || h.person) + ' to the team';
    case 'person.updated': return 'updated settings for ' + esc(h.person);
    case 'person.removed': return 'removed ' + esc(d.name || h.person);
    case 'person.moved': return 'moved ' + esc(h.person) + ' to another team';
    case 'team.imported': return 'imported ' + d.added + ' entries (' + d.created + ' new people)';
    case 'team.deleted': return 'deleted the team ' + esc(d.name) + (d.moved ? ' (' + d.moved + ' moved to no team)' : '');
    case 'person.merged': return 'merged the duplicate record \u201c' + esc(d.from) + '\u201d into ' + esc(h.person) + ' (' + d.moved + ' entries)';
    case 'user.signed_up': return 'created their own account (' + esc(d.username) + ')';
    case 'person.assigned': return 'added ' + esc(d.name || h.person) + ' to ' + esc(d.team);
    case 'user.created': return 'created the account ' + esc(d.username) + ' (' + esc(d.role) + ')';
    default: return esc(h.action.replace(/[._]/g, ' ')) + (d.user ? ' · ' + esc(d.user) : '') + (d.name ? ' · ' + esc(d.name) : '');
  }
}

// ---------- import (CSV or backup) ----------
ACT.importTeam = (b) => {
  S.importTeam = +b.dataset.id;
  modal('<h2>Import into this team</h2><p class="sub">Choose a CSV (a single person’s export, or a sheet with a Name column) or a backup file from the earlier versions of the tracker. Entries that already exist are skipped.</p>' +
    '<label class="f" style="margin-top:12px">File<input type="file" accept=".csv,.json,.txt" data-change="importFile" style="height:auto;padding:8px"></label><div id="importPreview"></div>');
};
CHANGE.importFile = (el) => {
  const f = el.files[0]; if (!f) return;
  f.text().then((text) => {
    let people, note = '';
    try { const r = /\.json$/i.test(f.name) || /^\s*\{/.test(text) ? parseBackup(text) : parseCsv(text); people = r.people; note = r.note || ''; }
    catch (e) { $('#importPreview').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
    const n = people.reduce((a, p) => a + p.entries.length, 0);
    S.importData = { people, source: f.name };
    $('#importPreview').innerHTML = '<div class="banner info" style="margin:12px 0">' + people.length + (people.length === 1 ? ' person' : ' people') + ' and ' + n + ' entries found: ' + people.slice(0, 8).map((p) => esc(p.name)).join(', ') + (people.length > 8 ? '…' : '') + '.' + (note ? '<br>' + esc(note) : '') + '</div>' +
      '<div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="doImport">Import</button></div>';
  });
};
ACT.doImport = async () => { const r = await api('POST', '/api/teams/' + S.importTeam + '/import', S.importData); closeModal(); toast('Imported ' + r.added + ' entries, ' + r.created + ' new people' + (r.dup ? ', ' + r.dup + ' already there' : '') + (r.skipped ? ', ' + r.skipped + ' skipped' : '') + '.'); route(); };
function parseBackup(text) {
  const j = JSON.parse(text), out = []; let locked = 0;
  const add = (list) => (list || []).forEach((p) => out.push({ name: p.name, settings: p.settings, entries: (p.entries || []).map((e) => ({ date: e.date, hours: +e.hours, cat: e.cat, type: e.type, note: e.note || '' })) }));
  if (Array.isArray(j.people)) add(j.people);
  (j.teams || []).forEach((t) => { if (Array.isArray(t.people)) add(t.people); else if (t.data) locked++; });
  if (Array.isArray(j.legacyPeople)) add(j.legacyPeople);
  if (!out.length) throw new Error(locked ? 'This backup only holds PIN-protected teams. Open it in the desktop edition with the PIN, then export a CSV.' : 'That file isn’t a tracker backup.');
  return { people: out, note: locked ? locked + ' PIN-protected part(s) were skipped.' : '' };
}
function csvRows(text) {
  text = text.replace(/^﻿/, ''); const rows = []; let row = [], f = '', qt = false;
  for (let i = 0; i < text.length; i++) { const ch = text[i];
    if (qt) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else qt = false; } else f += ch; }
    else if (ch === '"') qt = true; else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += ch; }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
function toIso(v) {
  v = String(v || '').trim(); let m;
  if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
  if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + pad(+m[1]) + '-' + pad(+m[2]);
  if (/^\d{5}$/.test(v)) return iso(new Date(1899, 11, 30 + +v));
  return null;
}
function parseCsv(text) {
  const rows = csvRows(text); let hi = rows.findIndex((r) => r.some((c) => /^date$/i.test(c.trim())) && r.some((c) => /^(hours?|hrs)$/i.test(c.trim())));
  if (hi < 0) throw new Error('Couldn’t find the Date and Hours columns in that file.');
  let defName = ''; rows.slice(0, hi).forEach((r) => { if (/^(person|name|employee)$/i.test((r[0] || '').trim()) && (r[1] || '').trim()) defName = r[1].trim(); });
  const H = rows[hi].map((h) => h.trim().toLowerCase()), col = (re) => H.findIndex((h) => re.test(h));
  const cN = col(/^(name|employee|employee name|person|agent)$/), cD = col(/^date$/), cH = col(/^(hours?|hrs)$/), cC = col(/^categ/), cT = col(/^(type|reason|code)$/), cNo = col(/^note/);
  const map = new Map(); let bad = 0;
  rows.slice(hi + 1).forEach((r) => {
    const name = (cN >= 0 ? r[cN] : '') || defName; const date = toIso(r[cD]), hours = parseFloat(r[cH]);
    if (!name || !date || !(hours > 0)) { bad++; return; }
    const type = (cT >= 0 && r[cT] ? r[cT] : '').trim() || 'UPTO', cv = (cC >= 0 ? r[cC] : '').toLowerCase();
    const cat = /pre|plan|pto/.test(cv) ? 'planned' : /abs|miss/.test(cv) ? 'absent' : (/pto|birthday|vacation|fmla|ada|bereave|jury|appoint|holiday/i.test(type) && !/upto/i.test(type) ? 'planned' : 'absent');
    if (!map.has(name.toLowerCase())) map.set(name.toLowerCase(), { name: name.trim(), entries: [] });
    map.get(name.toLowerCase()).entries.push({ date, hours, cat, type, note: cNo >= 0 ? (r[cNo] || '').trim() : '' });
  });
  if (!map.size) throw new Error('No rows with a name, date and hours were found.');
  return { people: [...map.values()], note: bad ? bad + ' row(s) couldn’t be read and will be skipped.' : '' };
}

// ---------- my account ----------
async function viewAccount() {
  shell('account', '<h1>Account</h1><p class="sub">Signed in as <b>' + esc(S.me.username) + '</b>.</p>' +
    '<div class="cols"><section class="card pad main" style="max-width:520px"><h2 style="margin-bottom:12px">Change password</h2><form data-form="changePw" style="display:flex;flex-direction:column;gap:12px">' +
      '<label class="f">Current password<input name="current" type="password" required autocomplete="current-password"></label><label class="f">New password (10+ characters)<input name="password" type="password" required autocomplete="new-password"></label>' +
      '<label class="f">Confirm new password<input name="password2" type="password" required autocomplete="new-password"></label><div class="err"></div><button class="btn primary" type="submit" style="align-self:flex-start">Change password</button></form>' +
      '<p class="sub" style="font-size:13px;margin-top:12px">Changing your password signs you out on your other devices.</p></section>' +
    '<section class="card pad aside" id="tfaBox">' + tfaBox() + '</section></div>');
}
function tfaBox() {
  return '<h2>Two-step sign-in <span class="pill ' + (S.me.totp ? 'ok' : '') + '">' + (S.me.totp ? 'On' : 'Off') + '</span></h2><p class="sub">' + (S.me.totp ? 'You’ll be asked for a code from your authenticator app each time you sign in.' : 'Optional. Adds a 6-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator, Authy) after your password.') + '</p>' +
    (S.me.totp ? '<button class="btn danger" data-act="tfaOff" style="align-self:flex-start">Turn off</button>' : '<button class="btn primary" data-act="tfaStart" style="align-self:flex-start">Set up</button>');
}
FORM.changePw = async (d, f) => { if (d.password !== d.password2) throw new Error('The new passwords don’t match.'); await api('POST', '/api/me/password', d); f.reset(); toast('Password changed.'); };
ACT.tfaStart = async () => {
  const r = await api('POST', '/api/me/totp/start');
  $('#tfaBox').innerHTML = '<h2>Set up two-step sign-in</h2><ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:10px"><li>In your authenticator app, choose <b>add account</b> → <b>enter a setup key</b>, and enter this key (time-based):<div class="codes mono" style="grid-template-columns:1fr;margin-top:6px;word-break:break-all">' + r.secret.replace(/(.{4})/g, '$1 ').trim() + '</div><a href="' + esc(r.uri) + '" style="font-size:13px">Or open it in an authenticator app on this computer</a></li>' +
    '<li>Enter the 6-digit code it shows:<form data-form="tfaConfirm" class="row" style="margin-top:6px"><label class="sr" for="tfacode">Code</label><input id="tfacode" name="code" inputmode="numeric" autocomplete="one-time-code" required style="width:140px;letter-spacing:.2em"><button class="btn primary" type="submit">Turn on</button><div class="err" style="flex-basis:100%"></div></form></li></ol>';
};
FORM.tfaConfirm = async (d) => {
  const r = await api('POST', '/api/me/totp/confirm', d); S.me.totp = true; $('#tfaBox').innerHTML = tfaBox();
  modal('<h2>Save your backup codes</h2><p>Each code works once if you can’t use your phone. Keep them somewhere safe, like a password manager.</p><div class="codes mono">' + r.backupCodes.map((c) => '<span>' + c + '</span>').join('') + '</div><div class="acts"><button class="btn" data-act="copyCodes">Copy</button><button class="btn primary" data-act="closeModal">I’ve saved them</button></div>');
  S.codes = r.backupCodes.join('\n');
};
ACT.copyCodes = () => { navigator.clipboard.writeText(S.codes || '').then(() => toast('Copied.')); };
ACT.tfaOff = () => modal('<h2>Turn off two-step sign-in?</h2><form data-form="tfaOff"><label class="f">Your password<input name="password" type="password" required autocomplete="current-password"></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn danger" type="submit">Turn off</button></div></form>');
FORM.tfaOff = async (d) => { await api('POST', '/api/me/totp/disable', d); S.me.totp = false; closeModal(); $('#tfaBox').innerHTML = tfaBox(); toast('Two-step sign-in is off.'); };

// ---------- admin: users ----------
async function viewUsers() {
  const [{ users }, at, st] = await Promise.all([api('GET', '/api/admin/users'), api('GET', '/api/admin/teams'), api('GET', '/api/admin/settings')]); S.adminTeams = at;
  const shown = users.filter((u) => S.filter === 'all' || u.role === S.filter), count = (r) => users.filter((u) => r === 'all' || u.role === r).length;
  shell('users', '<header class="between"><div><h1>Users &amp; roles</h1><p class="sub">Everyone signs in with their own account. Only admins can change roles.</p></div><button class="btn primary" data-act="newUser">New user</button></header>' +
    '<div class="row">' + [['all', 'All'], ['admin', 'Admins'], ['manager', 'Managers'], ['agent', 'Agents']].map(([k, l]) => '<button class="btn sm" style="border-radius:999px;' + (S.filter === k ? 'background:var(--ink);color:#fff;border-color:var(--ink)' : '') + '" data-act="filter" data-v="' + k + '">' + l + ' <span style="opacity:.7">' + count(k) + '</span></button>').join('') + '</div>' +
    '<section class="card scroll"><table><thead><tr><th>Name</th><th>Role</th><th>Team</th><th>Two-step</th><th>Status</th><th>Last sign-in</th><th class="right">Actions</th></tr></thead><tbody>' +
    shown.map((u) => '<tr' + (u.disabled ? ' style="opacity:.6"' : '') + '><td><b>' + esc(u.name) + '</b><div class="muted" style="font-size:12px">' + esc(u.username) + '</div></td>' +
      '<td><label class="sr" for="r' + u.id + '">Role for ' + esc(u.name) + '</label><select id="r' + u.id + '" data-change="role" data-id="' + u.id + '" style="height:34px">' + ['agent', 'manager', 'admin'].map((r) => '<option value="' + r + '"' + (u.role === r ? ' selected' : '') + '>' + r[0].toUpperCase() + r.slice(1) + '</option>').join('') + '</select></td>' +
      '<td class="muted">' + (u.team ? esc(u.team) : u.person_id ? '—' : '<button class="linkbtn" data-act="linkPerson" data-id="' + u.id + '" style="font-weight:500">Link to a person</button>') + '</td>' +
      '<td>' + (u.totp_enabled ? '<span class="pill ok">On</span>' : '<span class="pill">Off</span>') + '</td>' +
      '<td>' + (u.disabled ? '<span class="pill bad">Disabled</span>' : u.locked ? '<span class="pill warn">Locked</span>' : u.must_change ? '<span class="pill warn">Must change password</span>' : '<span class="pill">Active</span>') + '</td>' +
      '<td class="muted">' + (u.last_login ? when(u.last_login) : 'Never') + '</td>' +
      '<td class="right nowrap"><button class="btn sm" data-act="resetPw" data-id="' + u.id + '">Reset password</button>' + (u.totp_enabled ? ' <button class="btn sm" data-act="resetTfa" data-id="' + u.id + '">Reset 2-step</button>' : '') +
      ' <button class="btn sm ' + (u.disabled ? '' : 'danger') + '" data-act="toggleUser" data-id="' + u.id + '" data-v="' + (u.disabled ? 0 : 1) + '">' + (u.disabled ? 'Enable' : 'Disable') + '</button></td></tr>').join('') +
    '</tbody></table></section>' +
    '<section class="card pad between" style="align-items:center"><div><h2>Self sign-up</h2><p class="sub" style="font-size:13px">' + (st.signup ? 'Anyone who can reach the site can create an agent account. They only ever see their own record until a manager adds them to a team.' : 'Off. Only admins and managers can create accounts.') + '</p></div>' +
    '<label style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" data-change="signupToggle"' + (st.signup ? ' checked' : '') + '>Allow</label></section>' +
    '<p class="sub" style="font-size:13px">Disabling someone signs them out everywhere at once. Their teams become unowned until you hand them over. The last remaining admin can’t be disabled or demoted.</p>');
  S.users = users;
}
ACT.filter = (b) => { S.filter = b.dataset.v; route(); };
CHANGE.signupToggle = async (el) => { await api('PATCH', '/api/admin/settings', { signup: el.checked }); toast(el.checked ? 'People can now create their own accounts.' : 'Self sign-up is off.'); route(); };
const uname = (id) => (S.users.find((u) => u.id === +id) || {}).name;
CHANGE.role = async (el) => { try { await api('PATCH', '/api/admin/users/' + el.dataset.id, { role: el.value }); toast(uname(el.dataset.id) + ' is now ' + (el.value === 'admin' ? 'an admin' : 'a ' + el.value) + '.'); } catch (e) { toast(e.message); } route(); };
ACT.resetPw = async (b) => { if (!confirm('Give ' + uname(b.dataset.id) + ' a temporary password? They’ll be signed out and must choose a new one.')) return; const r = await api('POST', '/api/admin/users/' + b.dataset.id + '/reset-password'); const u = S.users.find((x) => x.id === +b.dataset.id); showTemp(u.name, u.username, r.tempPassword); route(); };
ACT.resetTfa = async (b) => { if (!confirm('Turn off two-step sign-in for ' + uname(b.dataset.id) + '? They can set it up again.')) return; await api('POST', '/api/admin/users/' + b.dataset.id + '/reset-totp'); toast('Two-step sign-in reset.'); route(); };
ACT.toggleUser = async (b) => { const off = b.dataset.v === '1'; if (off && !confirm('Disable ' + uname(b.dataset.id) + '? They’ll be signed out everywhere.')) return; try { await api('PATCH', '/api/admin/users/' + b.dataset.id, { disabled: off }); toast(off ? uname(b.dataset.id) + ' was disabled. Hand over their teams under Teams & access.' : uname(b.dataset.id) + ' can sign in again.'); } catch (e) { toast(e.message); } route(); };
const teamOpts = (sel) => S.adminTeams.teams.map((t) => '<option value="' + t.id + '"' + (+sel === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('');
const peopleOpts = () => S.adminTeams.teams.map((t) => '<optgroup label="' + esc(t.name) + '">' + t.people.filter((p) => !p.username).map((p) => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('') + '</optgroup>').join('');
ACT.newUser = () => modal('<h2>New user</h2><form data-form="newUser"><label class="f">Full name<input name="name" required></label><label class="f">Username<input name="username" required autocomplete="off"></label>' +
  '<label class="f">Role<select name="role"><option value="agent">Agent</option><option value="manager">Manager</option><option value="admin">Admin</option></select></label>' +
  '<label class="f">Their attendance record<select name="link"><option value="new">Create a new record</option><option value="existing">Link to someone already in the tracker</option><option value="none">None (managers and admins who aren’t tracked)</option></select></label>' +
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
  const t = at.teams.find((x) => x.id === +sel) || at.teams[0];
  const mgrOpts = (cur) => at.managers.map((m) => '<option value="' + m.id + '"' + (m.id === cur ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('');
  shell('teams', '<header class="between"><div><h1>Teams &amp; access</h1><p class="sub">Hand teams over, share them with other managers, and move people between teams. History always moves with the person.</p></div><button class="btn primary" data-act="newTeam">New team</button></header>' +
    (at.teams.length ? '<div class="cols"><section class="aside" style="flex:1 1 280px" aria-label="Teams">' + at.teams.map((x) => '<button class="card pad" style="text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:4px;font:inherit;' + (x.id === t.id ? 'border:2px solid var(--accent)' : '') + '" data-act="selTeam" data-id="' + x.id + '"><span class="between" style="align-items:center;width:100%"><b>' + esc(x.name) + '</b><span class="muted" style="font-size:13px">' + x.people.length + ' people</span></span>' +
      '<span style="font-size:13px;' + (x.owner ? '' : 'color:var(--c2)') + '">' + (x.owner ? 'Owner: ' + esc(x.owner) : 'No owner') + '</span><span class="muted" style="font-size:12px">' + (x.access.length ? 'Shared with ' + x.access.map((a) => esc(a.name)).join(', ') : 'Not shared') + '</span></button>').join('') + '</section>' +
    '<section class="main" style="display:flex;flex-direction:column;gap:16px">' +
      '<form class="card pad between" data-form="teamOwner"><input type="hidden" name="id" value="' + t.id + '"><div><span class="stat" style="border:0;padding:0"><span class="l">Team</span></span><h2 style="font-size:22px">' + esc(t.name) + ' <button type="button" class="linkbtn" style="font-size:13px;font-weight:500" data-act="renameTeam" data-id="' + t.id + '">Rename</button> <button type="button" class="linkbtn" style="font-size:13px;font-weight:500;color:var(--red)" data-act="deleteTeam" data-id="' + t.id + '">Delete team</button></h2></div>' +
        '<div class="row"><label class="f">Owner<select name="ownerId" style="min-width:200px"><option value="">No owner</option>' + mgrOpts(t.owner_id) + '</select></label><button class="btn dark" type="submit">Hand over team</button></div><div class="err" style="flex-basis:100%"></div></form>' +
      '<div class="card"><div class="cardhead"><h2>Shared with</h2><span class="muted" style="font-size:12px">Access can end on a date by itself</span></div>' +
        (t.access.length ? t.access.map((a) => '<div class="between" style="align-items:center;padding:12px 20px;border-top:1px solid var(--line2)"><span><b>' + esc(a.name) + '</b> · ' + (a.level === 'edit' ? 'Can edit' : 'Can view') + ' · ' + (a.until ? (a.until < iso(todayD()) ? 'Ended ' : 'Until ') + fmt(a.until) : 'No end date') + '</span><button class="btn sm danger" data-act="revoke" data-team="' + t.id + '" data-id="' + a.user_id + '">Remove access</button></div>').join('') : '<p class="empty">Not shared with anyone.</p>') +
        '<form class="row" data-form="grant" style="padding:14px 20px;background:var(--panel2);border-top:1px solid var(--line)"><input type="hidden" name="team" value="' + t.id + '"><label class="f">Manager<select name="userId">' + mgrOpts() + '</select></label><label class="f">Access<select name="level"><option value="view">Can view</option><option value="edit">Can edit</option></select></label><label class="f">Until (optional)<input type="date" name="until"></label><button class="btn primary" type="submit">Grant access</button><div class="err" style="flex-basis:100%"></div></form></div>' +
      '<div class="card"><div class="cardhead"><h2>People on this team</h2></div>' + (t.people.length ? t.people.map((p) => moveRow(p, at.teams.filter((x) => x.id !== t.id), true)).join('') : '<p class="empty">No one yet.</p>') + '</div>' +
    '</section></div>' : '<div class="card pad"><p class="sub">No teams yet. Create the first one.</p></div>') +
    (at.unassigned.length ? '<div class="card"><div class="cardhead"><h2>Not on a team</h2><span class="muted" style="font-size:12px">' + at.unassigned.length + ' tracking on their own</span></div>' + at.unassigned.map((p) => moveRow(p, at.teams, false)).join('') + '</div>' : ''));
  S.selTeam = t && t.id;
}
const moveRow = (p, teams, canUnassign) => '<div class="between" style="align-items:center;padding:10px 20px;border-top:1px solid var(--line2)"><span><a href="#/person/' + p.id + '" style="color:inherit;text-decoration:none;font-weight:600">' + esc(p.name) + '</a>' + (p.username ? ' <span class="muted" style="font-size:12px">' + esc(p.username) + '</span>' : '') + '</span>' +
  '<label style="display:flex;gap:8px;align-items:center;font-size:13px" class="muted">' + (canUnassign ? 'Move to' : 'Add to') + '<select data-change="move" data-id="' + p.id + '" style="height:34px"><option value="">Choose a team…</option>' + teams.map((x) => '<option value="' + x.id + '">' + esc(x.name) + '</option>').join('') + (canUnassign ? '<option value="none">No team</option>' : '') + '</select></label></div>';
ACT.selTeam = (b) => { location.hash = '#/admin/teams/' + b.dataset.id; };
ACT.newTeam = () => modal('<h2>New team</h2><form data-form="newTeam"><label class="f">Team name<input name="name" required></label><label class="f">Owner<select name="ownerId"><option value="">No owner yet</option>' + S.adminTeams.managers.map((m) => '<option value="' + m.id + '">' + esc(m.name) + '</option>').join('') + '</select></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Create team</button></div></form>');
FORM.newTeam = async (d) => { const r = await api('POST', '/api/admin/teams', { name: d.name, ownerId: d.ownerId ? +d.ownerId : null }); closeModal(); location.hash = '#/admin/teams/' + r.id; };
ACT.renameTeam = (b) => { const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); modal('<h2>Rename team</h2><form data-form="renameTeam"><input type="hidden" name="id" value="' + t.id + '"><label class="f">Team name<input name="name" value="' + esc(t.name) + '" required></label><div class="err"></div><div class="acts"><button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>'); };
ACT.deleteTeam = (b) => {
  const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); if (!t) return;
  modal('<h2>Delete ' + esc(t.name) + '?</h2><p>' + (t.people.length ? 'Its <b>' + t.people.length + ' ' + (t.people.length === 1 ? 'person' : 'people') + '</b> will be set to <b>No team</b>. They keep their sign-ins and full history, and can be added to another team any time.' : 'No one is on this team.') + (t.access.length ? ' Sharing with ' + t.access.map((a) => esc(a.name)).join(', ') + ' ends.' : '') + '</p>' +
    '<div class="acts"><button class="btn" data-act="closeModal">Cancel</button><button class="btn danger" data-act="confirmDeleteTeam" data-id="' + t.id + '">Delete team</button></div>');
};
ACT.confirmDeleteTeam = async (b) => { const t = S.adminTeams.teams.find((x) => x.id === +b.dataset.id); const r = await api('DELETE', '/api/admin/teams/' + b.dataset.id); closeModal(); toast(t.name + ' deleted. ' + r.moved + ' ' + (r.moved === 1 ? 'person is' : 'people are') + ' now on no team.'); if (S.homeTeam === +b.dataset.id) S.homeTeam = null; location.hash = '#/admin/teams'; route(); };
FORM.renameTeam = async (d) => { await api('PATCH', '/api/teams/' + d.id, { name: d.name }); closeModal(); route(); };
FORM.teamOwner = async (d) => { await api('PATCH', '/api/teams/' + d.id, { ownerId: d.ownerId ? +d.ownerId : null }); toast('Team handed over, with all its people and history.'); route(); };
FORM.grant = async (d) => { await api('POST', '/api/teams/' + d.team + '/access', { userId: +d.userId, level: d.level, until: d.until || null }); toast('Access granted.'); route(); };
ACT.revoke = async (b) => { await api('DELETE', '/api/teams/' + b.dataset.team + '/access/' + b.dataset.id); toast('Access removed.'); route(); };
CHANGE.move = async (el) => { if (!el.value) return; await api('POST', '/api/people/' + el.dataset.id + '/move', { teamId: el.value === 'none' ? null : +el.value }); toast(el.value === 'none' ? 'Removed from the team. They keep tracking on their own.' : 'Moved. Their full history went with them.'); route(); };

// ---------- admin: holidays ----------
async function viewHolidays() {
  const { holidays } = await api('GET', '/api/holidays'); S.holidays = holidays;
  const rule = (h) => h.kind === 'fixed' ? MONTHS[h.month - 1] + ' ' + h.day + ', every year' : h.kind === 'nth' ? ['', '1st', '2nd', '3rd', '4th', 'Last'][h.nth] + ' ' + WD[h.weekday] + ' of ' + MONTHS[h.month - 1] : 'Once: ' + fmt(h.date);
  const t = todayD(), prev = holidaysBetween(t, addDays(edate(t, 12), -1)), tdy = iso(t);
  shell('holidays', '<header class="between"><div><h1>Holidays</h1><p class="sub">Company-wide. Holiday hours come out of everyone’s scheduled hours. A change only applies from its start date, so past windows keep their numbers.</p></div><button class="btn primary" data-act="holidayForm">Add holiday</button></header>' +
    '<div class="cols"><section class="card scroll main"><table><thead><tr><th>Holiday</th><th>Date rule</th><th>Weekends</th><th class="num">Hours</th><th>Active</th><th class="right"><span class="sr">Actions</span></th></tr></thead><tbody>' +
      holidays.map((h) => { const retired = h.active_until && h.active_until < tdy; return '<tr' + (retired ? ' style="opacity:.55"' : '') + '><td><b>' + esc(h.name) + '</b></td><td>' + rule(h) + '</td><td>' + (h.kind === 'once' ? '—' : h.shift ? 'Nearest weekday' : 'No shift') + '</td><td class="num">' + hrs(h.hours) + '</td>' +
        '<td class="muted">' + (h.active_from > '2000-01-01' ? 'From ' + fmt(h.active_from) : 'Always') + (h.active_until ? (retired ? ' · ended ' : ' · until ') + fmt(h.active_until) : '') + '</td>' +
        '<td class="right nowrap"><button class="btn sm" data-act="holidayForm" data-id="' + h.id + '">Edit</button> ' + (h.active_until ? '<button class="btn sm" data-act="unretire" data-id="' + h.id + '">Restore</button>' : '<button class="btn sm" data-act="retire" data-id="' + h.id + '">Retire</button>') + '</td></tr>'; }).join('') +
    '</tbody></table></section><aside class="aside"><section class="card pad"><h2 style="margin-bottom:8px">Next 12 months</h2><div class="list">' + (prev.length ? prev.map((p) => '<div class="between" style="align-items:center"><span><b>' + esc(p.name) + '</b></span><span class="muted">' + nice(p.date) + ', ' + p.date.getFullYear() + ' · ' + hrs(p.hours) + ' hrs</span></div>').join('') : '<div class="muted">None.</div>') +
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
ACT.retire = async (b) => { await api('PATCH', '/api/admin/holidays/' + b.dataset.id, { active_until: iso(addDays(todayD(), -1)) }); toast('Retired from today. Past windows still count it.'); route(); };
ACT.unretire = async (b) => { await api('PATCH', '/api/admin/holidays/' + b.dataset.id, { active_until: null }); toast('Holiday restored.'); route(); };
ACT.deleteHoliday = async (b) => { if (!confirm('Delete this holiday completely? Past windows will no longer count it. To stop it going forward instead, use Retire.')) return; await api('DELETE', '/api/admin/holidays/' + b.dataset.id); closeModal(); toast('Deleted.'); route(); };

// ---------- admin: activity & backups ----------
async function viewActivity() {
  const { history } = await api('GET', '/api/admin/audit');
  shell('activity', '<header class="between"><div><h1>Activity &amp; backups</h1><p class="sub">Every change, sign-in and admin action. The server also saves a copy of the database every night at 2:15 AM and keeps 30 days.</p></div><a class="btn primary" href="/api/admin/backup" style="display:inline-flex;align-items:center;text-decoration:none">Download backup now</a></header>' +
    '<section class="card pad"><div class="list">' + history.map((h) => '<div><b>' + esc(h.who || 'System') + '</b> ' + describe(h) + '<div class="muted" style="font-size:12px">' + when(h.at) + '</div></div>').join('') + '</div></section>');
}

// ---------- routing ----------
async function loadMe() { const r = await api('GET', '/api/me'); S.me = r.user; if (!S.me.mustChange) { const h = await api('GET', '/api/holidays'); S.holidays = h.holidays; } }
let routing = 0;
async function route() {
  const h = location.hash || '', n = ++routing;
  if (!S.me) return;
  if (S.me.mustChange) return viewChangePassword();
  const m = (re) => h.match(re);
  try {
    let r;
    if ((r = m(/^#\/person\/(\d+)/))) await viewPerson(r[1]);
    else if (h === '#/me' && S.me.personId) await viewPerson(S.me.personId);
    else if (h === '#/account') await viewAccount();
    else if (isAdmin() && h === '#/admin/users') await viewUsers();
    else if (isAdmin() && (r = m(/^#\/admin\/teams(?:\/(\d+))?/))) await viewTeams(r[1]);
    else if (isAdmin() && h === '#/admin/holidays') await viewHolidays();
    else if (isAdmin() && h === '#/admin/activity') await viewActivity();
    else if (isMgr() && (r = m(/^#\/report\/(\d+)(?:\/(\d{4}-\d{2}))?/))) await viewReport(r[1], r[2]);
    else if (isMgr() && (r = m(/^#\/team\/(\d+)/))) await viewHome(r[1]);
    else if (isMgr() && h === '#/home') await viewHome(S.homeTeam);
    else { location.replace(homeHash()); return; }
  } catch (e) { if (n === routing && S.me) shell('', '<div class="banner err">' + esc(e.message) + '</div>'); }
  if (n === routing) window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => { if (location.hash !== '#/login') { S.tab = S.tab || 'entries'; route(); } });
async function boot() {
  try {
    const s = await api('GET', '/api/setup'); S.signup = s.signup; if (s.needed) return viewSetup();
    await loadMe();
    if (location.hash === '#/login' || !location.hash) location.hash = homeHash();
    route();
  } catch { viewLogin(); }
}
window.addEventListener('hashchange', () => { if (location.hash === '#/login' && !S.me) viewLogin(); });
boot();
})();
